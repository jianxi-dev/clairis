//! 页签内真实浏览器：Tauri unstable 多 webview 子视图。
//!
//! 每个浏览器页签对应一个以 tabId 为 label 的子 webview，挂在主窗口上，
//! 存于模块级注册表。前端负责把 DOM 占位区矩形换算成逻辑像素后调用
//! `browser_set_bounds`；非激活页签用 `browser_hide` 隐藏（不销毁，保历史），
//! 关闭页签才 `browser_close`。

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use tauri::{AppHandle, Emitter, Manager, Webview, Wry};
use tracing::warn;

use crate::errors::AppError;

use super::browser_history;

/// 单页签自建导航栈（后退 / 当前 / 前进）。wry/tauri 无原生 goBack/canGoBack
/// API（eval("history.back()") 拿不到栈态且会话恢复后引擎栈为空），故自建：
/// 后退/前进 = 栈重放 browser_navigate。已知限制：重放丢 SPA 页内状态
/// （design.md D1，备选「在线栈走 eval + 恢复后重放」混合，真机验收后再议）。
#[derive(Default, Clone, PartialEq, Eq, Debug)]
struct BrowserNavState {
    back: Vec<String>,
    cur: String,
    forward: Vec<String>,
}

impl BrowserNavState {
    /// 主框架加载完成（最终 URL）时记录：刷新与同 URL 忽略；新导航截断 forward
    /// （标准浏览器语义）；首次加载只落 cur 不入后退栈。
    fn record(&mut self, url: &str) {
        if url == self.cur {
            return;
        }
        if !self.cur.is_empty() {
            let prev = std::mem::take(&mut self.cur);
            self.back.push(prev);
        }
        self.forward.clear();
        self.cur = url.to_string();
    }

    /// 同文档 replaceState：只替换当前条目 URL（不新增后退项，保留 forward）。
    fn replace(&mut self, url: &str) {
        self.cur = url.to_string();
    }

    /// 重放导航落地：不新增后退项、不截断 forward；仅当实际落地 URL 与目标
    /// 不同（站点重定向/URL 规范化）时替换当前条目（#2810）。
    fn finish_replay(&mut self, final_url: &str) {
        if !final_url.is_empty() && final_url != self.cur {
            self.cur = final_url.to_string();
        }
    }

    /// 同文档 popstate（站点自身 history.back/forward）：按自建栈方向同步；
    /// 目标不在栈内时只更新 cur，不制造假后退项。
    fn sync_pop(&mut self, url: &str) {
        if self.cur == url {
            return;
        }
        if self.back.last().map(String::as_str) == Some(url) {
            let prev = self.back.pop().unwrap();
            let old = std::mem::replace(&mut self.cur, prev);
            if !old.is_empty() {
                self.forward.push(old);
            }
        } else if self.forward.last().map(String::as_str) == Some(url) {
            let next = self.forward.pop().unwrap();
            let old = std::mem::replace(&mut self.cur, next);
            if !old.is_empty() {
                self.back.push(old);
            }
        } else {
            self.cur = url.to_string();
        }
    }

    /// 后退一步，返回应重放的 URL；栈空返回 None。
    fn go_back(&mut self) -> Option<String> {
        let prev = self.back.pop()?;
        let cur = std::mem::replace(&mut self.cur, prev);
        self.forward.push(cur);
        Some(self.cur.clone())
    }

    /// 前进一步，返回应重放的 URL；栈空返回 None。
    fn go_forward(&mut self) -> Option<String> {
        let next = self.forward.pop()?;
        let cur = std::mem::replace(&mut self.cur, next);
        self.back.push(cur);
        Some(self.cur.clone())
    }

    fn can_go_back(&self) -> bool {
        !self.back.is_empty()
    }

    fn can_go_forward(&self) -> bool {
        !self.forward.is_empty()
    }
}

/// 单页签状态：子 webview + 自建导航栈 + 休眠态（BR-12）。
struct BrowserTabState {
    webview: Webview<Wry>,
    nav: BrowserNavState,
    /// 隐藏起始时刻（hide 置位、show 清除）；None = 可见。
    hidden_at: Option<std::time::Instant>,
    /// 已注入暂停 JS（阈值 A 触发过）。
    suspended: bool,
    /// 已销毁等待重建（阈值 B 触发过）；webview 字段此时指向已 close 的句柄，
    /// show 时按 nav.cur 重建并替换。
    dormant: bool,
    /// 正在执行后退/前进重放导航：落地时的 URL 变化按 replace 处理，不截断 forward。
    replaying: bool,
    /// 最近一次已知 bounds（逻辑像素，open/set_bounds 更新），休眠重建用。
    bounds: (f64, f64, f64, f64),
    /// 页面缩放倍率（#3401）：0.5..=3.0，默认 1.0；休眠重建后重新应用。
    zoom: f64,
    /// 最近一次非空选区负载（#3406）：边栏输入框抢焦点清空选区后，读取选区
    /// 可用它兜底（同 URL 才命中）。
    last_selection: Option<serde_json::Value>,
}

/// 休眠动作判定（纯函数，可测）。
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
enum SleepAction {
    None,
    Suspend,
    Destroy,
}

fn sleep_action(
    hidden_secs: u64,
    suspend_mins: u32,
    destroy_hours: u32,
    suspended: bool,
    dormant: bool,
) -> SleepAction {
    // hidden_secs == 0 视作可见（hidden_at 未置位）。
    if dormant || hidden_secs == 0 {
        return SleepAction::None;
    }
    if hidden_secs >= destroy_hours as u64 * 3600 {
        return SleepAction::Destroy;
    }
    if !suspended && hidden_secs >= suspend_mins as u64 * 60 {
        return SleepAction::Suspend;
    }
    SleepAction::None
}

/// 隐藏超阈值 A：暂停页内媒体与动画（幂等，show 时 RESUME_JS 还原）。
const SUSPEND_JS: &str = "if(!window.__biaoyueSuspended){window.__biaoyueSuspended=true;document.querySelectorAll('video,audio').forEach(function(m){try{m.pause();}catch(e){}});var s=document.createElement('style');s.id='biaoyue-suspend-style';s.textContent='*{animation-play-state:paused !important}';(document.head||document.documentElement).appendChild(s);}";

/// 显示时还原动画（媒体保持暂停，交用户手动播放）。
const RESUME_JS: &str = "if(window.__biaoyueSuspended){window.__biaoyueSuspended=false;var s=document.getElementById('biaoyue-suspend-style');if(s&&s.parentNode){s.parentNode.removeChild(s);}}";

/// 休眠调度默认阈值（config 缺省回落值）。
const DEFAULT_SUSPEND_MINS: u32 = 30;
const DEFAULT_DESTROY_HOURS: u32 = 24;

/// tabId -> 页签状态注册表。
type Registry = Mutex<HashMap<String, BrowserTabState>>;

fn registry() -> &'static Registry {
    static REG: OnceLock<Registry> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 按 tabId 取子 webview 句柄（browser_probe 下沉命令用）。
pub fn webview_of(tab_id: &str) -> Option<Webview<Wry>> {
    registry()
        .lock()
        .unwrap()
        .get(tab_id)
        .map(|s| s.webview.clone())
}

/// 最近一次应用背景色（#2079 子 webview 铺底用）；默认纸色 #f7f7f6。
fn app_bg_rgb() -> &'static Mutex<(u8, u8, u8)> {
    static REG: OnceLock<Mutex<(u8, u8, u8)>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new((0xf7, 0xf7, 0xf6)))
}

/// 记录当前应用背景色（set_window_underpage_color 调用；browser_open 新建
/// 子 webview 时读它铺底）。
pub fn set_app_bg_rgb(r: u8, g: u8, b: u8) {
    *app_bg_rgb().lock().unwrap() = (r, g, b);
}

/// 当前应用背景色。
pub fn app_bg_rgb_now() -> (u8, u8, u8) {
    *app_bg_rgb().lock().unwrap()
}

/// #2079 子 webview 层栈铺底：WKWebView 新暴露区（resize 时合成器尚未提交
/// 新瓦片）显示 CALayer 默认黑。主窗口层栈已在 lib.rs 铺过，子 webview 是
/// 独立 WKWebView，必须各自铺 underPageBackgroundColor + layer 底色。
/// 不设 drawsBackground=false（页面自身背景仍由 WebKit 绘制）。
/// with_webview 自行派发主线程；调用方不得持有 registry 锁（死锁）。
pub fn paint_child_webview_layers(webview: &Webview<Wry>) {
    #[cfg(target_os = "macos")]
    {
        use cocoa::appkit::NSColor;
        use cocoa::base::id;
        use objc::sel;
        use objc::sel_impl;
        use std::ptr::null_mut;
        let (r, g, b) = app_bg_rgb_now();
        let _ = webview.with_webview(move |platform| unsafe {
            let wk: id = platform.inner() as id;
            if wk.is_null() {
                return;
            }
            let paper = NSColor::colorWithRed_green_blue_alpha_(
                null_mut(),
                r as f64 / 255.0,
                g as f64 / 255.0,
                b as f64 / 255.0,
                1.0,
            );
            let _: () = objc::msg_send![wk, setUnderPageBackgroundColor: paper];
            // CALayer setBackgroundColor: 收 CGColorRef，不是 NSColor——传
            // NSColor 是类型错误（objc 消息发送不检查类型，静默无效）。
            let cg: id = objc::msg_send![paper, CGColor];
            let _: () = objc::msg_send![wk, setWantsLayer: true];
            let layer: id = objc::msg_send![wk, layer];
            if !layer.is_null() {
                let _: () = objc::msg_send![layer, setBackgroundColor: cg];
            }
            // 容器链铺底：子 webview 与主 webview 之间的父视图未绘制区
            // （resize 暴露缝）显示各自 layer 默认黑，逐层铺色兜住。
            let mut cursor: id = wk;
            loop {
                let sup: id = objc::msg_send![cursor, superview];
                if sup.is_null() {
                    break;
                }
                let _: () = objc::msg_send![sup, setWantsLayer: true];
                let sup_layer: id = objc::msg_send![sup, layer];
                if !sup_layer.is_null() {
                    let _: () = objc::msg_send![sup_layer, setBackgroundColor: cg];
                }
                // 实时 resize 同步跟随：AppKit 按 autoresizingMask 在窗口尺寸
                // 变化时同步改子视图 frame，不必等 JS ResizeObserver→IPC 落地
                // （那段空档即黑缝来源）。分屏/布局的精确 bounds 仍由 IPC 校正。
                // NSViewAutoresizingFlexibleWidth | NSViewAutoresizingFlexibleHeight
                let _: () = objc::msg_send![sup, setAutoresizingMask: 18usize];
                cursor = sup;
            }
            let mask: usize = 2 | 16;
            let _: () = objc::msg_send![wk, setAutoresizingMask: mask];
            #[cfg(debug_assertions)]
            eprintln!("[2079] 子 webview 层栈底色已铺: #{r:02x}{g:02x}{b:02x}");
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = webview;
    }
}

/// 重铺所有存活子 webview 的层栈底色（主题切换时由 lib.rs 调用）。
/// 先克隆句柄再逐个铺——不得持 registry 锁进 with_webview。
pub fn repaint_all_child_webviews() {
    let handles: Vec<Webview<Wry>> = registry()
        .lock()
        .unwrap()
        .values()
        .map(|s| s.webview.clone())
        .collect();
    for wv in handles {
        paint_child_webview_layers(&wv);
    }
}

/// 仅允许 http/https；拒绝 file/javascript/data 等协议。
pub fn validate_url(raw: &str) -> Result<url::Url, AppError> {
    let parsed = url::Url::parse(raw).map_err(|e| AppError::Validation {
        context: "browser url".into(),
        message: format!("无法解析网址：{e}"),
    })?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err(AppError::Validation {
            context: "browser url".into(),
            message: format!("不支持的协议：{scheme}（仅允许 http/https）"),
        });
    }
    Ok(parsed)
}

/// 浏览器页签事件负载：驱动前端地址栏与后退/前进按钮态。
/// camelCase 与前端 `StatePayload` 对齐（tabId/canGoBack/canGoForward）；
/// MVP 曾缺 rename 导致 tab_id 对不上、事件回灌被前端过滤丢弃（潜伏 bug，
/// 2026-12-12 随本票修复）。
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserStateEvent {
    pub tab_id: String,
    pub url: String,
    pub title: String,
    pub loading: bool,
    pub can_go_back: bool,
    pub can_go_forward: bool,
}

fn emit_state(
    app: &AppHandle,
    tab_id: &str,
    url: String,
    title: String,
    loading: bool,
    can_go_back: bool,
    can_go_forward: bool,
) {
    let payload = BrowserStateEvent {
        tab_id: tab_id.to_string(),
        url,
        title,
        loading,
        can_go_back,
        can_go_forward,
    };
    let _ = app.emit("browser://state", payload);
}

/// 从注册表读页签栈态并 emit；页签不存在时按双 false 保守 emit。
fn emit_state_for(app: &AppHandle, tab_id: &str, url: String, title: String, loading: bool) {
    let (can_back, can_fwd) = registry()
        .lock()
        .unwrap()
        .get(tab_id)
        .map(|s| (s.nav.can_go_back(), s.nav.can_go_forward()))
        .unwrap_or((false, false));
    emit_state(app, tab_id, url, title, loading, can_back, can_fwd);
}

/// 新建子 webview 并挂到主窗口。position/size 为相对窗口的逻辑像素。
/// macOS：启用 HTML5 元素全屏（WKPreferences.elementFullscreenEnabled）。
/// WKWebView 默认该开关关闭——页面 requestFullscreen/播放器全屏按钮静默
/// 无反应（晨测五轮 #1，news.qq.com 取证）。wry 不暴露此配置，经
/// with_webview 管线用 objc 补设；respondsToSelector 防老系统缺选择器。
#[cfg(target_os = "macos")]
fn enable_element_fullscreen(webview: &Webview<Wry>) {
    let _ = webview.with_webview(move |platform| unsafe {
        use objc::runtime::{Object, BOOL, YES};
        use objc::{class, msg_send, sel, sel_impl};
        let wk = platform.inner() as *mut Object;
        if wk.is_null() {
            return;
        }
        let config: *mut Object = msg_send![wk, configuration];
        if config.is_null() {
            return;
        }
        let prefs: *mut Object = msg_send![config, preferences];
        if prefs.is_null() {
            return;
        }
        let resp: BOOL = msg_send![prefs, respondsToSelector: sel!(setElementFullscreenEnabled:)];
        if resp == YES {
            let _: () = msg_send![prefs, setElementFullscreenEnabled: YES];
        }
    });
}

#[tauri::command]
pub fn browser_open(
    app: AppHandle,
    tab_id: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), AppError> {
    // 已存在则先关掉旧的（防御重复 open）。
    if let Some(old) = registry().lock().unwrap().remove(&tab_id) {
        let _ = old.webview.close();
    }

    let target = validate_url(&url)?;
    let window = app.get_window("main").ok_or_else(|| AppError::Validation {
        context: "browser_open".into(),
        message: "主窗口不存在".into(),
    })?;

    let builder = make_builder(&app, &tab_id, target.clone());

    let position = tauri::LogicalPosition::new(x, y);
    let size = tauri::LogicalSize::new(width.max(1.0), height.max(1.0));
    let webview = window
        .add_child(builder, position, size)
        .map_err(|e| AppError::Validation {
            context: "browser_open".into(),
            message: format!("创建子 webview 失败：{e}"),
        })?;

    #[cfg(target_os = "macos")]
    enable_element_fullscreen(&webview);
    paint_child_webview_layers(&webview);
    // 新建即隐藏：add_child 默认可见，未绘制的黑子层会压在 DOM 遮罩之上
    // 一帧；show 时再原子显示 + 下沉（见 browser_show 的 sink 分支）。
    let _ = webview.hide();
    registry().lock().unwrap().insert(
        tab_id.clone(),
        BrowserTabState {
            webview,
            nav: BrowserNavState::default(),
            hidden_at: None,
            suspended: false,
            dormant: false,
            replaying: false,
            bounds: (x, y, width, height),
            zoom: BROWSER_ZOOM_DEFAULT,
            last_selection: None,
        },
    );
    emit_state_for(&app, &tab_id, target.to_string(), String::new(), true);
    Ok(())
}

/// BR-16 单通道化（晨测四轮终局）：LINK_ROUTING_JS 已整体移除——页面级
/// window.open 劫持与原生 popup 双通道齐发是一击双开的根源（统计参数导致
/// 两次 URL 不同，去重键也拦不住）；所有新窗口请求（target=_blank 与
/// window.open）统一由 on_new_window 单通道按策略分流，page:blank/blob
/// Deny、外部协议走确认条。OAuth 依赖 window.open 返回句柄的场景一并失效
/// （orca 同款折衷）。

/// JS 注入桥（browser-batch4 design D1）：guest→宿主单向消息通道。
/// tauri 2.11.3 未透传 on_ipc/with_ipc_handler（源码核实），导航通道为
/// 已验证路径（LINK_ROUTING_JS 同机制）：guest post() 把 (type, payload)
/// 编进自定义 scheme URL，on_navigation 拦截后取消导航并转发主 webview。
const BRIDGE_SCHEME: &str = "biaoyue-bridge";

/// 负载上限 64KB：选区/链接/图片元数据量级远低于此，超限视为异常直接丢弃。
const BRIDGE_PAYLOAD_MAX: usize = 64 * 1024;

const BRIDGE_JS: &str = r#"(function(){
  if (window.__biaoyueBridge) return;
  window.__biaoyueBridge = {
    post: function(type, payload) {
      try {
        var q = 't=' + encodeURIComponent(String(type)) +
                '&p=' + encodeURIComponent(JSON.stringify(payload === undefined ? null : payload));
        window.location.href = 'biaoyue-bridge://msg?' + q;
      } catch (e) { /* 桥失败不影响页面 */ }
    }
  };
})();
"#;

/// 同文档 History API 钩子（#2806）：bilibili 等 SPA 用 pushState/replaceState
/// 切页不触发主框架 didFinishNavigation；包装后经注入桥回传 history 消息，
/// 让自建导航栈与全局历史记录单页内跳转。仅主框架生效。
const HISTORY_JS: &str = r#"(function(){
  if (window.top !== window) return;
  if (window.__biaoyueHistoryHook) return;
  window.__biaoyueHistoryHook = true;
  var last = String(location.href);
  var pending = null;
  var timer = null;
  function flush() {
    timer = null;
    if (!pending) return;
    var msg = pending;
    pending = null;
    try {
      if (window.__biaoyueBridge) {
        window.__biaoyueBridge.post('history', {
          url: msg.url,
          kind: msg.kind,
          title: document.title || ''
        });
      }
    } catch (e) {}
  }
  function queue(kind) {
    var url = String(location.href);
    if (url === last && kind !== 'pop') return;
    last = url;
    if (!pending) {
      pending = { url: url, kind: kind };
    } else {
      pending.url = url;
      if (kind === 'push' || (pending.kind === 'push' && kind === 'pop')) {
        pending.kind = 'push';
      } else if (kind === 'pop') {
        pending.kind = 'pop';
      }
    }
    if (timer === null) timer = setTimeout(flush, 0);
  }
  var push = history.pushState;
  history.pushState = function() {
    var r = push.apply(this, arguments);
    queue('push');
    return r;
  };
  var replace = history.replaceState;
  history.replaceState = function() {
    var r = replace.apply(this, arguments);
    queue('replace');
    return r;
  };
  // 锚点链接（href 以 # 开头的 <a>）与 history.back/forward 都触发 popstate +
  // hashchange（WebKit 先 popstate 后 hashchange），无法按事件类型区分方向。
  // 改为点击时记录锚点目标 URL：事件落地 URL 命中目标 = push（入后退栈、
  // 截断 forward），否则 pop。两个事件各消费一次判定，后到者经 queue 合并
  // 规则保持 push；1s 超时清目标，防陈旧目标串味。
  var anchorTarget = null;
  var anchorTimer = null;
  document.addEventListener('click', function(e) {
    if (e.defaultPrevented || e.button !== 0) return;
    var t = e.target;
    var a = t && t.closest ? t.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (href.charAt(0) !== '#') return;
    try { anchorTarget = String(a.href); } catch (err) { anchorTarget = null; }
    if (anchorTimer !== null) clearTimeout(anchorTimer);
    anchorTimer = setTimeout(function() { anchorTarget = null; anchorTimer = null; }, 1000);
  });
  function navKind() {
    var hit = anchorTarget !== null && location.href === anchorTarget;
    anchorTarget = null;
    if (anchorTimer !== null) { clearTimeout(anchorTimer); anchorTimer = null; }
    return hit ? 'push' : 'pop';
  }
  window.addEventListener('popstate', function() { queue(navKind()); });
  window.addEventListener('hashchange', function() { queue(navKind()); });
})();
"#;

/// addLibrary 深链拦截（excalidraw-editor-4 1.7 / D7b）：素材库页点
/// 「Add to Excalidraw」会改 hash 到 `#addLibrary=<url>&token=...`，excalidraw.com
/// 页面自身会 fetch 该 URL 导入它自己的画布。标月要的是导入**当前打开的白板编辑器**，
/// 故在 guest 层拦截：命中 addLibrary 参数时经既有桥上报主 webview，并把 hash
/// 还原到旧 URL（用 replaceState 不触发新的 hashchange），阻止页面自身导入。
const LIBRARY_JS: &str = r#"(function(){
  if (window.top !== window) return;
  if (window.__biaoyueLibraryHook) return;
  window.__biaoyueLibraryHook = true;
  var lastUrl = String(location.href);
  function addLibraryFromUrl(url) {
    try {
      var hash = String(url || '').split('#')[1] || '';
      if (!hash) return false;
      var params = new URLSearchParams(hash);
      var libraryUrl = params.get('addLibrary');
      if (!libraryUrl) return false;
      var idToken = params.get('token');
      if (window.__biaoyueBridge) {
        window.__biaoyueBridge.post('addLibrary', {
          libraryUrl: libraryUrl,
          idToken: idToken
        });
      }
      try {
        history.replaceState({}, '', lastUrl);
      } catch (e) {}
      return true;
    } catch (e) { return false; }
  }
  var push = history.pushState;
  history.pushState = function() {
    var r = push.apply(this, arguments);
    var url = String(location.href);
    if (addLibraryFromUrl(url)) return r;
    lastUrl = url;
    return r;
  };
  var replace = history.replaceState;
  history.replaceState = function() {
    var r = replace.apply(this, arguments);
    var url = String(location.href);
    if (addLibraryFromUrl(url)) return r;
    lastUrl = url;
    return r;
  };
  window.addEventListener('hashchange', function() {
    var url = String(location.href);
    if (addLibraryFromUrl(url)) return;
    lastUrl = url;
  });
  addLibraryFromUrl(String(location.href));
})();
"#;

/// page 模式默认窗口块数（browser-read-paging D2：与宿主 12 块上限一致）。
const EXTRACT_PAGE_DEFAULT_LIMIT: u32 = 12;
/// page 模式单窗口块数上限（D2：防止单次窗口挤爆 7500 字节回复预算）。
const EXTRACT_PAGE_MAX_LIMIT: u32 = 12;

/// 只读提取器初始化脚本（browser-agent-evidence-6a D1/D2）：暴露
/// `window.__biaoyueExtract.run(mode, requestId, opts)`，经既有注入桥回传
/// `extract` 消息（带 requestId 供宿主 pending 表关联）。只读 DOM，不点击/
/// 不输入/不导航；selection 返回选区文本 + 视口矩形，page 返回 Readability
/// 风格正文块 + 质量评分 + 缺口诊断；负载超限按字符边界截断并记 truncated。
/// page 模式按 `opts.offset` / `opts.limit` 窗口回传（D2：guest 侧先切块，
/// 避免长页被 64KB 桥上限截掉尾部块）。
const EXTRACT_JS: &str = r#"(function(){
  if (window.__biaoyueExtract) return;
  var PAYLOAD_LIMIT = 60000;
  var SKIP_TAGS = {
    SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, NAV: 1, FOOTER: 1, ASIDE: 1,
    FORM: 1, BUTTON: 1, IFRAME: 1, SVG: 1, CANVAS: 1, TEMPLATE: 1,
    SELECT: 1, TEXTAREA: 1, INPUT: 1
  };
  var INLINE_TAGS = {
    A: 1, SPAN: 1, EM: 1, STRONG: 1, B: 1, I: 1, U: 1, S: 1, SMALL: 1,
    MARK: 1, ABBR: 1, CITE: 1, Q: 1, TIME: 1, CODE: 1, SUP: 1, SUB: 1,
    BR: 1, IMG: 1, WBR: 1, KBD: 1, VAR: 1, SAMP: 1, LABEL: 1
  };
  var BLOCK_KINDS = {
    H1: 'heading', H2: 'heading', H3: 'heading', H4: 'heading',
    H5: 'heading', H6: 'heading', P: 'paragraph', LI: 'list',
    BLOCKQUOTE: 'quote', PRE: 'code', TABLE: 'table'
  };
  var TRUNCATED_GAP = 'truncated: 提取负载超过上限，已截断';

  function currentUrl() {
    try { return String(document.location.href || ''); } catch (e) { return ''; }
  }
  function currentTitle() {
    try { return String(document.title || ''); } catch (e) { return ''; }
  }
  function safeTrim(s) {
    return String(s == null ? '' : s).replace(/^\s+|\s+$/g, '');
  }
  function normalizeText(s) {
    return safeTrim(String(s == null ? '' : s).replace(/\s+/g, ' '));
  }
  function byteLength(s) {
    try { return unescape(encodeURIComponent(s)).length; } catch (e) { return s.length; }
  }
  function jsonOf(payload) {
    try { return JSON.stringify(payload); } catch (e) { return ''; }
  }
  function isHidden(el) {
    if (!el) return true;
    try { if (el.hidden) return true; } catch (e) {}
    try {
      var cs = window.getComputedStyle(el);
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return true;
    } catch (e) {}
    return false;
  }
  function rawText(el) {
    try {
      if (el && el.innerText != null) return String(el.innerText);
      if (el && el.textContent != null) return String(el.textContent);
    } catch (e) {}
    return '';
  }
  function blockText(el, kind) {
    var raw = rawText(el).replace(/\r\n/g, '\n');
    if (kind === 'code') return safeTrim(raw);
    return normalizeText(raw);
  }

  function extractSelection(requestId) {
    var title = currentTitle();
    var url = currentUrl();
    var text = '';
    var rect = { x: 0, y: 0, w: 0, h: 0 };
    try {
      var sel = window.getSelection ? window.getSelection() : null;
      if (sel) {
        text = safeTrim(String(sel.toString() || ''));
        if (text && sel.rangeCount > 0) {
          var r = sel.getRangeAt(0).getBoundingClientRect();
          if (r) {
            rect = {
              x: Math.round(Number(r.left) || 0),
              y: Math.round(Number(r.top) || 0),
              w: Math.round(Number(r.width) || 0),
              h: Math.round(Number(r.height) || 0)
            };
          }
        }
      }
    } catch (e) {}
    if (text) {
      var live = { text: text, rect: rect, title: title, url: url };
      window.__biaoyueLastSelection = live;
      return {
        requestId: requestId, ok: true, mode: 'selection', text: text,
        rect: rect, title: title, url: url, gaps: []
      };
    }
    var cached = null;
    try { cached = window.__biaoyueLastSelection; } catch (e) { cached = null; }
    if (cached && safeTrim(String(cached.text || '')) && cached.url === url) {
      var cr = cached.rect || { x: 0, y: 0, w: 0, h: 0 };
      return {
        requestId: requestId, ok: true, mode: 'selection', text: String(cached.text),
        rect: cr, title: String(cached.title == null ? title : cached.title), url: url,
        gaps: ['selection: 使用最近一次选区']
      };
    }
    return { requestId: requestId, ok: false, error: 'empty_selection', title: title, url: url };
  }

  function collectGaps(blocks) {
    var gaps = [];
    try {
      var iframes = document.getElementsByTagName('iframe');
      var iframeCount = iframes ? iframes.length : 0;
      if (iframeCount > 0) {
        gaps.push('iframe: ' + iframeCount + ' 个 iframe 内容未提取');
      }
    } catch (e) {}
    try {
      var shadowCount = 0;
      var all = document.getElementsByTagName('*');
      for (var i = 0; i < all.length; i++) {
        if (all[i] && all[i].shadowRoot) shadowCount++;
      }
      if (shadowCount > 0) {
        gaps.push('shadow-dom: ' + shadowCount + ' 个 Shadow DOM 内容未提取');
      }
    } catch (e) {}
    if (!blocks || blocks.length === 0) {
      gaps.push('empty: 未提取到正文内容');
    }
    return gaps;
  }

  function extractPage(requestId, opts) {
    var title = currentTitle();
    var url = currentUrl();
    var root = null;
    try {
      root = document.querySelector('article') || document.querySelector('main') || document.body;
    } catch (e) { root = document.body; }
    var blocks = [];
    var headingStack = [];
    var idSeq = 0;

    function pathTexts() {
      var out = [];
      for (var i = 0; i < headingStack.length; i++) out.push(headingStack[i].text);
      return out;
    }
    function pushBlock(kind, text, headingPath) {
      text = kind === 'code' ? safeTrim(text) : normalizeText(text);
      if (!text) return;
      idSeq++;
      blocks.push({
        id: 'b-' + idSeq,
        kind: kind,
        text: text,
        headingPath: headingPath.slice()
      });
    }
    function flushInline(buf) {
      if (safeTrim(buf)) pushBlock('paragraph', buf, pathTexts());
    }
    function walk(node) {
      if (!node || node.nodeType !== 1) return;
      var tag = node.tagName ? String(node.tagName).toUpperCase() : '';
      if (SKIP_TAGS[tag]) return;
      if (isHidden(node)) return;
      var kind = BLOCK_KINDS[tag];
      if (kind === 'heading') {
        var level = parseInt(tag.charAt(1), 10) || 1;
        var headingText = normalizeText(rawText(node));
        if (headingText) {
          while (headingStack.length > 0 &&
                 headingStack[headingStack.length - 1].level >= level) {
            headingStack.pop();
          }
          headingStack.push({ level: level, text: headingText });
          pushBlock('heading', headingText, pathTexts());
        }
        return;
      }
      if (kind) {
        var text = blockText(node, kind);
        if (text) pushBlock(kind, text, pathTexts());
        return;
      }
      var children = node.childNodes || [];
      var inlineBuf = '';
      for (var i = 0; i < children.length; i++) {
        var child = children[i];
        if (!child) continue;
        if (child.nodeType === 3) {
          inlineBuf += ' ' + String(child.nodeValue || '');
        } else if (child.nodeType === 1) {
          var ctag = child.tagName ? String(child.tagName).toUpperCase() : '';
          if (INLINE_TAGS[ctag]) {
            inlineBuf += ' ' + rawText(child);
          } else {
            flushInline(inlineBuf);
            inlineBuf = '';
            walk(child);
          }
        }
      }
      flushInline(inlineBuf);
    }
    if (root && root.nodeType === 1) walk(root);

    var totalChars = 0;
    for (var b = 0; b < blocks.length; b++) totalChars += blocks[b].text.length;
    var lengthScore = Math.min(totalChars / 2000, 1);
    var blockScore = Math.min(blocks.length / 8, 1);
    var noiseRatio = 0;
    try {
      var noise = document.querySelectorAll('nav, footer, aside, form');
      var noiseChars = 0;
      for (var n = 0; n < noise.length; n++) {
        noiseChars += String(noise[n].textContent || '').length;
      }
      var bodyChars = String(rawText(document.body) || '').length;
      if (bodyChars > 0) noiseRatio = Math.min(noiseChars / bodyChars, 1);
    } catch (e) {}
    var quality = 0;
    if (blocks.length > 0) {
      quality = 0.5 * lengthScore + 0.3 * blockScore + 0.2 * (1 - noiseRatio);
    }
    quality = Math.round(Math.max(0, Math.min(1, quality)) * 100) / 100;

    var total = blocks.length;
    var requestOffset = 0;
    try { requestOffset = Math.max(0, Math.floor(Number(opts && opts.offset) || 0)); } catch (e) {}
    var pageLimit = 12;
    try { if (opts && opts.limit != null) pageLimit = Math.max(1, Math.min(12, Math.floor(Number(opts.limit) || 12))); } catch (e) {}
    var start = Math.min(requestOffset, total);
    var windowBlocks = blocks.slice(start, start + pageLimit);
    var gaps = collectGaps(blocks);
    if (requestOffset >= total && requestOffset > 0) {
      gaps.push('offset: 起始块 ' + requestOffset + ' 超过正文总数 ' + total);
    }
    return {
      requestId: requestId, ok: true, mode: 'page', title: title, url: url,
      blocks: windowBlocks, totalBlocks: total, offset: start, limit: pageLimit,
      returned: windowBlocks.length, quality: quality, gaps: gaps
    };
  }

  function capPayload(payload) {
    if (!payload || typeof payload !== 'object') return payload;
    if (byteLength(jsonOf(payload)) <= PAYLOAD_LIMIT) return payload;
    if (!payload.gaps) payload.gaps = [];
    var hasTruncated = false;
    for (var g = 0; g < payload.gaps.length; g++) {
      if (String(payload.gaps[g]).indexOf('truncated') === 0) hasTruncated = true;
    }
    if (!hasTruncated) payload.gaps.push(TRUNCATED_GAP);
    function fits() { return byteLength(jsonOf(payload)) <= PAYLOAD_LIMIT; }
    function shrinkText(holder, key) {
      var s = String(holder[key] || '');
      while (s.length > 0 && !fits()) {
        var over = byteLength(jsonOf(payload)) - PAYLOAD_LIMIT;
        var drop = Math.max(1, Math.ceil(over / 3));
        var next = s.slice(0, Math.max(0, s.length - drop));
        if (next.length > 0) {
          var cc = next.charCodeAt(next.length - 1);
          if (cc >= 55296 && cc <= 56319) next = next.slice(0, next.length - 1);
        }
        s = next;
        holder[key] = s;
      }
    }
    if (payload.blocks && payload.blocks.length) {
      while (payload.blocks.length > 1 && !fits()) payload.blocks.pop();
      if (!fits()) shrinkText(payload.blocks[0], 'text');
      if (!fits()) {
        for (var b = 0; b < payload.blocks.length; b++) payload.blocks[b].headingPath = [];
      }
      if (!fits()) payload.blocks[0].text = '';
    } else if (typeof payload.text === 'string') {
      shrinkText(payload, 'text');
    }
    return payload;
  }

  function report(payload) {
    try {
      if (window.__biaoyueBridge) {
        window.__biaoyueBridge.post('extract', capPayload(payload));
      }
    } catch (e) {}
  }

  function run(mode, requestId, opts) {
    var id = String(requestId == null ? '' : requestId);
    var m = String(mode == null ? '' : mode);
    var o = opts || {};
    try {
      if (m === 'selection') report(extractSelection(id));
      else if (m === 'page') report(extractPage(id, o));
      else report({ requestId: id, ok: false, error: 'invalid_mode' });
    } catch (e) {
      report({ requestId: id, ok: false, error: 'extract_failed' });
    }
  }

  window.__biaoyueExtract = { run: run };
})();
"#;

/// 页面选区捕获初始化脚本（browser-agent-evidence-6a D5/D7）：仅主框架
/// 生效，监听 `selectionchange` / `mouseup` / `keyup`（防抖 120ms），把非空
/// 选区文本 + 视口矩形 + 标题 + URL 经既有注入桥回传 `selection` 消息；选区
/// 清空时回传 `text:""` 让宿主清除入口。相同文本/URL 不重复上报。仅读选区，
/// 不点击 / 不输入 / 不导航。
const SELECTION_JS: &str = r#"(function(){
  if (window.top !== window) return;
  if (window.__biaoyueSelectionHook) return;
  window.__biaoyueSelectionHook = true;
  var PAYLOAD_LIMIT = 60000;
  var TRUNCATED_MARKER = '…[truncated]';
  var lastText = null;
  var lastUrl = null;
  var lastNonEmpty = null;
  var savedRange = null;
  var restoring = false;
  var timer = null;
  function safeTrim(s) {
    return String(s == null ? '' : s).replace(/^\s+|\s+$/g, '');
  }
  function currentUrl() {
    try { return String(location.href || ''); } catch (e) { return ''; }
  }
  function currentTitle() {
    try { return String(document.title || ''); } catch (e) { return ''; }
  }
  function readSelection() {
    var text = '';
    var rect = null;
    try {
      var sel = window.getSelection ? window.getSelection() : null;
      if (sel && sel.rangeCount > 0) {
        text = safeTrim(String(sel.toString() || ''));
        if (text) {
          var r = sel.getRangeAt(0).getBoundingClientRect();
          if (r) {
            rect = {
              x: Math.round(Number(r.left) || 0),
              y: Math.round(Number(r.top) || 0),
              w: Math.round(Number(r.width) || 0),
              h: Math.round(Number(r.height) || 0)
            };
          }
        }
      }
    } catch (e) {}
    if (text.length > PAYLOAD_LIMIT) {
      text = text.slice(0, PAYLOAD_LIMIT - TRUNCATED_MARKER.length) + TRUNCATED_MARKER;
    }
    return { text: text, rect: rect };
  }
  function flush() {
    // 自身恢复选区触发的 selectionchange 直接忽略，避免回环
    if (restoring) return;
    timer = null;
    var url = currentUrl();
    var res = readSelection();
    var focused = true;
    try { focused = !!document.hasFocus(); } catch (e) { focused = true; }
    if (!res.text) {
      // 失焦（点击边栏输入框）导致的选区清空：用保存的 Range 立即恢复选区（保留高亮与选区语义），且不广播清空
      if (!focused && lastNonEmpty) {
        if (savedRange) {
          try {
            var s2 = window.getSelection ? window.getSelection() : null;
            if (s2) {
              restoring = true;
              s2.removeAllRanges();
              s2.addRange(savedRange);
              restoring = false;
            }
          } catch (e) { restoring = false; }
        }
        return;
      }
      // 页面内主动清空：广播空选区并清掉缓存
      lastNonEmpty = null;
      savedRange = null;
      window.__biaoyueLastSelection = null;
    } else {
      lastNonEmpty = { text: res.text, rect: res.rect, title: currentTitle(), url: url };
      window.__biaoyueLastSelection = lastNonEmpty;
      // 记录当前选区的 Range，供失焦清空后恢复
      try {
        var s = window.getSelection ? window.getSelection() : null;
        if (s && s.rangeCount > 0) savedRange = s.getRangeAt(0).cloneRange();
      } catch (e) { savedRange = null; }
    }
    if (res.text === lastText && url === lastUrl) return;
    lastText = res.text;
    lastUrl = url;
    try {
      if (window.__biaoyueBridge) {
        window.__biaoyueBridge.post('selection', {
          text: res.text,
          rect: res.text ? res.rect : null,
          title: currentTitle(),
          url: url
        });
      }
    } catch (e) {}
  }
  function schedule() {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(flush, 120);
  }
  document.addEventListener('selectionchange', schedule);
  window.addEventListener('mouseup', schedule);
  window.addEventListener('keyup', schedule);
  window.addEventListener('blur', schedule);
  window.addEventListener('focus', schedule);
})();
"#;

/// 页签聚焦上报（#3405）：原生子 webview 内的点击不会产生宿主 DOM 事件，
/// `focusedPaneId` 无法切换；guest 在指针按下 / 聚焦时经桥上报 `focus`，宿主
/// 据此把所在窗格设为聚焦（当前页签口径）。300ms 节流防刷屏；只读事件通知，
/// 不执行任何页面动作。
const FOCUS_JS: &str = r#"(function(){
  if (window.top !== window) return;
  if (window.__biaoyueFocusHook) return;
  window.__biaoyueFocusHook = true;
  var last = 0;
  function report() {
    var now = Date.now();
    if (now - last < 300) return;
    last = now;
    try {
      if (window.__biaoyueBridge) {
        window.__biaoyueBridge.post('focus', { url: String(location.href || '') });
      }
    } catch (e) {}
  }
  document.addEventListener('mousedown', report, true);
  document.addEventListener('focusin', report, true);
  window.addEventListener('focus', report);
})();
"#;

/// 动作桥超时（与提取桥对齐的 5 秒级预算）。
const ACTION_TIMEOUT_SECS: u64 = 5;

/// 动作桥初始化脚本（browser-agent-actions-6b D2）：暴露
/// `window.__biaoyueAction.run(op, requestId, payload)`，执行结果经既有注入桥
/// 回传 `action` 消息（带 requestId 供宿主 pending 表关联）。仅执行受控动作：
/// probe / click / type / scroll / find；不读 cookie / keyring，不发起网络请求。
const ACTION_JS: &str = r#"(function(){
  if (window.top !== window) return;
  if (window.__biaoyueAction) return;
  var FALLBACK_SCROLL = 600;
  var MAX_SCROLL = 2000;
  function safeTrim(s) { return String(s == null ? '' : s).replace(/^\s+|\s+$/g, ''); }
  function currentUrl() { try { return String(location.href || ''); } catch (e) { return ''; } }
  function report(payload) {
    try { if (window.__biaoyueBridge) window.__biaoyueBridge.post('action', payload); } catch (e) {}
  }
  function findEl(selector) {
    var s = String(selector == null ? '' : selector);
    if (!s) return null;
    try { return document.querySelector(s); } catch (e) { return null; }
  }
  function fieldType(el) {
    if (!el) return 'none';
    try {
      var tag = String(el.tagName || '').toUpperCase();
      if (tag === 'INPUT') return 'input';
      if (tag === 'TEXTAREA') return 'textarea';
      if (el.isContentEditable) return 'contenteditable';
      return 'tag';
    } catch (e) { return 'none'; }
  }
  function targetUrlOf(el) {
    try {
      if (el) {
        var tag = String(el.tagName || '').toUpperCase();
        if (tag === 'A' && el.href) return String(el.href);
        var anchor = el.closest ? el.closest('a[href]') : null;
        if (anchor && anchor.href) return String(anchor.href);
      }
    } catch (e) {}
    return currentUrl();
  }
  function doProbe(payload, requestId) {
    var selector = payload && payload.selector;
    var el = findEl(selector);
    if (!el) return { requestId: requestId, op: 'probe', ok: false, error: 'target_not_found' };
    var text = '';
    try { text = safeTrim(String(el.innerText != null ? el.innerText : el.textContent || '')).slice(0, 80); } catch (e) {}
    return {
      requestId: requestId, op: 'probe', ok: true,
      selector: String(selector || ''),
      found: true,
      targetText: text,
      targetUrl: targetUrlOf(el),
      fieldType: fieldType(el),
      pageUrl: currentUrl()
    };
  }
  function doClick(payload, requestId) {
    var el = findEl(payload && payload.selector);
    if (!el) return { requestId: requestId, op: 'click', ok: false, error: 'target_not_found' };
    try { el.click(); } catch (e) { return { requestId: requestId, op: 'click', ok: false, error: 'click_failed' }; }
    return { requestId: requestId, op: 'click', ok: true, clicked: true };
  }
  function doType(payload, requestId) {
    var el = findEl(payload && payload.selector);
    if (!el) return { requestId: requestId, op: 'type', ok: false, error: 'target_not_found' };
    var text = String(payload && payload.text == null ? '' : payload.text);
    try {
      if (el.focus) el.focus();
      var tag = String(el.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        el.value = text;
      } else if (el.isContentEditable) {
        el.textContent = text;
      } else {
        return { requestId: requestId, op: 'type', ok: false, error: 'target_not_editable' };
      }
      try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
      try { el.dispatchEvent(new Event('change', { bubbles: true })); } catch (e) {}
    } catch (e) { return { requestId: requestId, op: 'type', ok: false, error: 'type_failed' }; }
    return { requestId: requestId, op: 'type', ok: true, written: text.length };
  }
  function doScroll(payload, requestId) {
    var dir = String(payload && payload.direction || 'down');
    var amount = Number(payload && payload.amount);
    if (!isFinite(amount) || amount <= 0) amount = FALLBACK_SCROLL;
    if (amount > MAX_SCROLL) amount = MAX_SCROLL;
    try {
      if (dir === 'up') window.scrollBy(0, -amount);
      else if (dir === 'down') window.scrollBy(0, amount);
      else if (dir === 'top') window.scrollTo(0, 0);
      else if (dir === 'bottom') window.scrollTo(0, document.body ? document.body.scrollHeight : 0);
      else return { requestId: requestId, op: 'scroll', ok: false, error: 'invalid_direction' };
    } catch (e) { return { requestId: requestId, op: 'scroll', ok: false, error: 'scroll_failed' }; }
    return { requestId: requestId, op: 'scroll', ok: true, direction: dir, amount: amount };
  }
  function doFind(payload, requestId) {
    var query = String(payload && payload.query || '');
    if (!query) return { requestId: requestId, op: 'find', ok: false, error: 'empty_query' };
    try {
      if (window.__biaoyueFind && window.__biaoyueFind.run) window.__biaoyueFind.run('find', query);
      else return { requestId: requestId, op: 'find', ok: false, error: 'find_unavailable' };
    } catch (e) { return { requestId: requestId, op: 'find', ok: false, error: 'find_failed' }; }
    return { requestId: requestId, op: 'find', ok: true, query: query };
  }
  function run(op, requestId, payload) {
    var id = String(requestId == null ? '' : requestId);
    var o = String(op == null ? '' : op);
    try {
      if (o === 'probe') report(doProbe(payload || {}, id));
      else if (o === 'click') report(doClick(payload || {}, id));
      else if (o === 'type') report(doType(payload || {}, id));
      else if (o === 'scroll') report(doScroll(payload || {}, id));
      else if (o === 'find') report(doFind(payload || {}, id));
      else report({ requestId: id, op: o, ok: false, error: 'invalid_op' });
    } catch (e) {
      report({ requestId: id, op: o, ok: false, error: 'action_failed' });
    }
  }
  window.__biaoyueAction = { run: run };
})();
"#;

struct HistoryEvent {
    url: String,
    kind: String,
    title: String,
}

/// 解析注入桥 history 负载：仅接受 http(s) URL，未知 kind 回落 push。
fn parse_history_event(payload: &serde_json::Value) -> Option<HistoryEvent> {
    let raw = payload.get("url")?.as_str()?;
    let parsed = url::Url::parse(raw).ok()?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return None;
    }
    let kind = match payload.get("kind").and_then(|v| v.as_str()) {
        Some("replace") => "replace",
        Some("pop") => "pop",
        _ => "push",
    }
    .to_string();
    let title = payload
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    Some(HistoryEvent {
        url: raw.to_string(),
        kind,
        title,
    })
}

/// 把 history 消息应用到自建栈，返回变更前的 cur（replaceState 更新历史用）。
fn apply_history_event(nav: &mut BrowserNavState, kind: &str, url: &str) -> String {
    let old = nav.cur.clone();
    match kind {
        "replace" => nav.replace(url),
        "pop" => nav.sync_pop(url),
        _ => nav.record(url),
    }
    old
}

/// 重放导航落地期间，页面的 pushState 视为 replace：不截断 forward 栈。
fn effective_history_kind<'a>(replaying: bool, kind: &'a str) -> &'a str {
    if replaying && kind == "push" {
        "replace"
    } else {
        kind
    }
}

/// 已解码的桥消息（payload 为 JSON 值；类型即消息用途，如 find/context）。
pub struct BridgeMessage {
    pub kind: String,
    pub payload: serde_json::Value,
}

/// 纯函数：`biaoyue-bridge://msg?t=<type>&p=<urlencoded json>` → 消息。
/// scheme/host 白名单精确匹配（其余 URL 返回 None，由调用方放行业务导航）。
fn decode_bridge_payload(url: &url::Url) -> Option<BridgeMessage> {
    if url.scheme() != BRIDGE_SCHEME || url.host_str() != Some("msg") {
        return None;
    }
    let mut kind: Option<String> = None;
    let mut payload_raw: Option<String> = None;
    for (k, v) in url.query_pairs() {
        match k.as_ref() {
            "t" => kind = Some(v.into_owned()),
            "p" => payload_raw = Some(v.into_owned()),
            _ => {}
        }
    }
    let kind = kind?;
    let payload_raw = payload_raw?;
    if kind.is_empty() || payload_raw.len() > BRIDGE_PAYLOAD_MAX {
        return None;
    }
    let payload: serde_json::Value = serde_json::from_str(&payload_raw).ok()?;
    Some(BridgeMessage { kind, payload })
}

/// 提取桥回传负载的 requestId（browser-agent-evidence-6a D1）：仅接受
/// 非空字符串；缺失 / 空串返回 None（调用方忽略该回传）。
fn extract_request_id(payload: &serde_json::Value) -> Option<String> {
    payload
        .get("requestId")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// host↔guest 提取请求 pending 表：requestId → 一次性回传通道。
type ExtractPending = Mutex<HashMap<String, tokio::sync::oneshot::Sender<serde_json::Value>>>;

fn extract_pending() -> &'static ExtractPending {
    static PENDING: OnceLock<ExtractPending> = OnceLock::new();
    PENDING.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 生成唯一提取 requestId（进程内自增）。
fn next_extract_request_id() -> String {
    static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    format!("extract-{n}")
}

/// 待处理提取请求关联：按 requestId 取出 sender 并回传 guest 负载。
/// 无 pending（未知 / 已超时 / 重复回传）时返回 false 且不产生副作用。
fn complete_extract(request_id: &str, payload: serde_json::Value) -> bool {
    let sender = extract_pending().lock().unwrap().remove(request_id);
    match sender {
        Some(tx) => tx.send(payload).is_ok(),
        None => false,
    }
}

/// 纯函数：提取模式白名单（selection / page 两项）；未知模式返回校验错误。
fn validate_extract_mode(mode: &str) -> Result<(), AppError> {
    match mode {
        "selection" | "page" => Ok(()),
        _ => Err(AppError::Validation {
            context: "browser_extract".into(),
            message: format!("不支持的提取模式: {mode}"),
        }),
    }
}

/// 纯函数：page 模式窗口参数（D2）。`offset` 缺省 0；`limit` 缺省 12 并钳制
/// 1..=12（selection 模式忽略窗口，恒为 `(0, EXTRACT_PAGE_DEFAULT_LIMIT)`）。
fn page_window(offset: Option<u32>, limit: Option<u32>) -> (u32, u32) {
    let off = offset.unwrap_or(0);
    let lim = limit
        .unwrap_or(EXTRACT_PAGE_DEFAULT_LIMIT)
        .clamp(1, EXTRACT_PAGE_MAX_LIMIT);
    (off, lim)
}

/// 纯函数：构造下发到 guest 的提取脚本。mode / requestId 经 JSON 编码为
/// JS 字面量；page 模式额外透传 `opts={"offset":..,"limit":..}` 窗口（D2）。
/// 提取器不可用（初始化脚本未注入）时经桥回传结构化错误，避免宿主干等直至超时。
fn build_extract_eval(mode: &str, request_id: &str, offset: u32, limit: u32) -> String {
    let mode_lit = serde_json::to_string(mode).unwrap_or_else(|_| "\"\"".into());
    let id_lit = serde_json::to_string(request_id).unwrap_or_else(|_| "\"\"".into());
    format!(
        "(function(){{var m={mode_lit};var id={id_lit};var opts={{\"offset\":{offset},\"limit\":{limit}}};try{{if(window.__biaoyueExtract){{window.__biaoyueExtract.run(m,id,opts);return;}}if(window.__biaoyueBridge){{window.__biaoyueBridge.post('extract',{{requestId:id,ok:false,error:\"extractor_unavailable\"}});}}}}catch(e){{try{{if(window.__biaoyueBridge){{window.__biaoyueBridge.post('extract',{{requestId:id,ok:false,error:\"extractor_error\"}});}}}}catch(e2){{}}}}}})();"
    )
}

/// 截断缺口说明（与 guest 侧文案一致前缀 `truncated`）。
const EXTRACT_TRUNCATED_GAP: &str = "truncated: 提取负载超过 64KB，已截断";

fn json_byte_len(value: &serde_json::Value) -> usize {
    serde_json::to_vec(value)
        .map(|bytes| bytes.len())
        .unwrap_or(usize::MAX)
}

fn ensure_truncated_gap(value: &mut serde_json::Value) {
    let Some(obj) = value.as_object_mut() else {
        return;
    };
    let gaps = obj.entry("gaps").or_insert_with(|| serde_json::json!([]));
    let Some(arr) = gaps.as_array_mut() else {
        return;
    };
    let already = arr.iter().any(|g| {
        g.as_str()
            .map(|s| s.starts_with("truncated"))
            .unwrap_or(false)
    });
    if !already {
        arr.push(serde_json::Value::String(EXTRACT_TRUNCATED_GAP.into()));
    }
}

/// 纯函数：把提取负载压到 `max_bytes` 字节以内（browser-agent-evidence-6a
/// D1/A-1.4）。未超限原样返回；超限时先记 `gaps=truncated`，再截断末块 /
/// 顶层 `text`（按 UTF-8 边界，经 `evidence::truncate_utf8`），必要时丢尾部
/// 块 / 清 headingPath，保证最终序列化字节数 ≤ `max_bytes`。
fn fit_extract_payload(mut value: serde_json::Value, max_bytes: usize) -> serde_json::Value {
    if json_byte_len(&value) <= max_bytes {
        return value;
    }
    ensure_truncated_gap(&mut value);

    for _ in 0..10_000 {
        let len = json_byte_len(&value);
        if len <= max_bytes {
            break;
        }
        let over = (len - max_bytes).max(1);
        let mut shrunk = false;

        if let Some(blocks_val) = value.get_mut("blocks") {
            if let Some(blocks) = blocks_val.as_array_mut() {
                if let Some(last) = blocks.last_mut().and_then(|b| b.as_object_mut()) {
                    if let Some(text) = last.get("text").and_then(|t| t.as_str()) {
                        if !text.is_empty() {
                            let new_max = text.len().saturating_sub(over);
                            let (cut, _) = crate::evidence::truncate_utf8(text, new_max);
                            last.insert("text".into(), serde_json::Value::String(cut));
                            shrunk = true;
                        }
                    }
                }
                if !shrunk {
                    for block in blocks.iter_mut() {
                        if let Some(obj) = block.as_object_mut() {
                            if let Some(path) = obj.remove("headingPath") {
                                if path.as_array().map(|a| !a.is_empty()).unwrap_or(false) {
                                    shrunk = true;
                                }
                            }
                        }
                    }
                }
                if !shrunk && blocks.len() > 1 {
                    blocks.pop();
                    shrunk = true;
                }
                if !shrunk && blocks.len() == 1 {
                    blocks.clear();
                    shrunk = true;
                }
            }
        }

        if !shrunk {
            if let Some(obj) = value.as_object_mut() {
                if let Some(text) = obj.get("text").and_then(|t| t.as_str()) {
                    if !text.is_empty() {
                        let new_max = text.len().saturating_sub(over);
                        let (cut, _) = crate::evidence::truncate_utf8(text, new_max);
                        obj.insert("text".into(), serde_json::Value::String(cut));
                        shrunk = true;
                    }
                }
            }
        }
        if !shrunk {
            break;
        }
    }
    value
}

/// linkroute 双发去重（BR-16 晨测三轮/四轮）：同页签同目标 1.5s 内重复路由
/// 视为 WebKit popup 策略双发，丢弃第二次。键 = scheme://host+path（剥
/// query/fragment——站点统计参数会导致两次 URL 不同而绕过精确匹配）。
fn linkroute_key(url: &str) -> String {
    match url::Url::parse(url) {
        Ok(u) => format!(
            "{}://{}{}",
            u.scheme(),
            u.host_str().unwrap_or(""),
            u.path()
        ),
        Err(_) => url.to_string(),
    }
}

fn linkroute_should_emit(prev: Option<&(String, u64)>, url: &str, now: u64) -> bool {
    let key = linkroute_key(url);
    !matches!(prev, Some((u, t)) if *u == key && now.saturating_sub(*t) < 1500)
}

static LAST_LINKROUTE: std::sync::OnceLock<
    std::sync::Mutex<std::collections::HashMap<String, (String, u64)>>,
> = std::sync::OnceLock::new();

fn note_linkroute(tab_id: &str, url: &str) -> bool {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let map =
        LAST_LINKROUTE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
    let mut map = map.lock().unwrap();
    let entry = map
        .entry(tab_id.to_string())
        .or_insert_with(|| (String::new(), 0));
    let key = linkroute_key(url);
    let ok = linkroute_should_emit(Some(entry), url, now);
    if ok {
        *entry = (key, now);
    }
    ok
}

/// 链接路由策略纯函数（BR-16）：None/current-tab 外一律按 new-tab。
/// validate_config 拒写非法值；手改文件出现未知值时运行时保守回落默认。
fn policy_wants_new_tab(policy: Option<&str>) -> bool {
    !matches!(policy, Some("current-tab"))
}

/// 从配置热读路由策略（每次链接事件读取，改配置即生效）。
fn link_route_new_tab(app: &AppHandle) -> bool {
    let base = crate::config::config_base(app);
    let policy = crate::config::load_config_at(&base)
        .ok()
        .and_then(|c| c.browser_link_routing)
        .and_then(|r| r.policy);
    policy_wants_new_tab(policy.as_deref())
}

/// 从 'linkroute' 桥负载提取目标 URL。
fn linkroute_url(payload: &serde_json::Value) -> Option<String> {
    let url = payload.get("url")?.as_str()?;
    if url.is_empty() {
        return None;
    }
    Some(url.to_string())
}

/// 下载类扩展名：响应头未知的 Content-Disposition 场景在导航阶段即取消，
/// 走自实现下载（页签留在原页，不再白屏转圈）。pdf 等可浏览格式不在此列。
const DOWNLOAD_EXTS: &[&str] = &[
    "exe", "dmg", "zip", "pkg", "msi", "deb", "rpm", "7z", "rar", "tar", "gz", "tgz", "iso",
    "appimage",
];

fn is_download_url(url: &url::Url) -> bool {
    let path = url.path().to_lowercase();
    DOWNLOAD_EXTS
        .iter()
        .any(|ext| path.ends_with(&format!(".{ext}")))
}

/// 百分号解码（URL path 段 → 文件名）。非法序列原样保留。
pub(crate) fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) =
                u8::from_str_radix(std::str::from_utf8(&b[i + 1..i + 3]).unwrap_or("zz"), 16)
            {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// 重名自增：（macOS 习惯近似，避免静默覆盖）。
pub(crate) fn unique_path(dir: &std::path::Path, filename: &str) -> std::path::PathBuf {
    let base = std::path::Path::new(filename);
    let stem = base
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "download".into());
    let ext = base
        .extension()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let mut candidate = dir.join(filename);
    let mut n = 1;
    while candidate.exists() {
        candidate = if ext.is_empty() {
            dir.join(format!("{stem} ({n})"))
        } else {
            dir.join(format!("{stem} ({n}).{ext}"))
        };
        n += 1;
    }
    candidate
}

/// Rust 侧后台下载（BR-13）：GET 跟随重定向 → 流式写盘 → 事件提示结果。
/// 绕开 wry 下载 delegate 的重定向缺失（#2493）。
pub(crate) fn start_background_download(app: &AppHandle, url: String, destination: PathBuf) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let client = reqwest::Client::new();
        let outcome = match client.get(&url).send().await {
            Ok(resp) if resp.status().is_success() => {
                match tokio::fs::File::create(&destination).await {
                    Ok(mut file) => {
                        use futures_util::StreamExt;
                        use tokio::io::AsyncWriteExt;
                        let mut stream = resp.bytes_stream();
                        let mut ok = true;
                        while let Some(chunk) = stream.next().await {
                            match chunk {
                                Ok(bytes) => {
                                    if file.write_all(&bytes).await.is_err() {
                                        ok = false;
                                        break;
                                    }
                                }
                                Err(_) => {
                                    ok = false;
                                    break;
                                }
                            }
                        }
                        if file.flush().await.is_err() {
                            ok = false;
                        }
                        ok
                    }
                    Err(_) => false,
                }
            }
            Ok(resp) => {
                warn!(status = %resp.status(), url = %url, "下载响应状态异常");
                false
            }
            Err(e) => {
                warn!(error = %e, url = %url, "下载请求失败");
                false
            }
        };
        #[cfg(debug_assertions)]
        eprintln!(
            "[browser] download finished url={url} success={outcome} dest={}",
            destination.display()
        );
        let _ = app.emit(
            "browser://download",
            serde_json::json!({
                "url": url,
                "path": destination.display().to_string(),
                "success": outcome,
            }),
        );
    });
}

/// 构造浏览器子 webview 的 builder（事件回调 + UA）。browser_open 与休眠
/// 重建（BR-12 dormant）共用，保证回调语义一致。
fn make_builder(
    app: &AppHandle,
    tab_id: &str,
    target: url::Url,
) -> tauri::webview::WebviewBuilder<Wry> {
    let label = tab_id.to_string();
    let app_page = app.clone();
    let app_title = app.clone();
    let tab_page = tab_id.to_string();
    let tab_title = tab_id.to_string();
    // target=_blank / window.open 的新窗口请求：拒开新窗，改在当前页签内导航
    //（orca 是新开标签，MVP 收敛为当前页签，保住「点链接能打开」）。
    let tab_new_window = tab_id.to_string();
    let app_new_window = app.clone();
    // 外部 scheme（mailto:/tel: 等）确认路由（BR-11）。
    let tab_external = tab_id.to_string();
    let app_external = app.clone();
    // 注入桥消息转发（design D1）。
    let tab_bridge = tab_id.to_string();
    let app_bridge = app.clone();

    let builder =
        tauri::webview::WebviewBuilder::new(label, tauri::WebviewUrl::External(target.clone()))
            .on_page_load(move |webview, payload| {
                let loading = payload.event() == tauri::webview::PageLoadEvent::Started;
                // 主框架导航记录点（见 BrowserNavState 注释）：仅 Finished 记最终 URL
                // （didCommit/didFinish 仅主框架回调，不受 iframe 污染）。
                if !loading {
                    if let Ok(final_url) = webview.url() {
                        if let Some(state) = registry().lock().unwrap().get_mut(&tab_page) {
                            if state.replaying {
                                state.replaying = false;
                                state.nav.finish_replay(final_url.as_str());
                            } else {
                                state.nav.record(final_url.as_str());
                            }
                        }
                        browser_history::record(&app_page, final_url.as_str());
                    }
                }
                emit_state_for(
                    &app_page,
                    &tab_page,
                    payload.url().to_string(),
                    String::new(),
                    loading,
                );
            })
            .on_document_title_changed(move |_webview, title| {
                #[cfg(debug_assertions)]
                eprintln!("[browser] title tab={tab_title} title={title:?}");
                let url = _webview.url().map(|u| u.to_string()).unwrap_or_default();
                if !url.is_empty() {
                    browser_history::update_title(&app_title, &url, &title);
                }
                emit_state_for(&app_title, &tab_title, url, title, false);
            })
            .on_new_window(move |url, _features| {
                // target=_blank / window.open：拒开新窗。BR-16 策略分流——
                // current-tab：让当前页签自己跳过去（不能在这里调 webview.navigate：
                // Deny 返回会取消 WebKit 的 popup 流程，把紧跟着的 loadRequest 一并
                // 取消——真机取证：new-window 后无任何 title/DBG 日志，导航无声死亡。
                // 改走页面级延迟 location.href，与 popup 流程解耦）；new-tab：emit
                // 前端新开页签。
                #[cfg(debug_assertions)]
                eprintln!("[browser] new-window url={url}");
                // about:blank 是 WebKit 内部空白页（站点打印/占位流程常用）：
                // 纯 Deny，不跳转也不提示——跳转会把当前页变成空白页（quiet.md
                // 打印流程实测）。blob: 同理交 WebKit 内部处理。
                if url.scheme() == "about" || url.scheme() == "blob" {
                    return tauri::webview::NewWindowResponse::Deny;
                }
                // 外部协议（mailto/tel 等）：统一交确认条流程（BR-11），不做页签路由
                //（晨测二轮：mailto 经 linkroute 会建出无法加载的废页签）。
                if url.scheme() != "http" && url.scheme() != "https" {
                    let _ = app_new_window.emit(
                        "browser://external",
                        serde_json::json!({
                            "tabId": tab_new_window,
                            "url": url.to_string(),
                        }),
                    );
                    return tauri::webview::NewWindowResponse::Deny;
                }
                if !link_route_new_tab(&app_new_window) {
                    if let Some(state) = registry().lock().unwrap().get(&tab_new_window) {
                        // setTimeout 包一层：Deny 返回前同步执行的跳转（navigate 与
                        // 直接 eval location.href 实测都会）会被 popup 流程吞掉，延迟
                        // 到决策结束再跳才真正生效。
                        let js = format!(
                            "setTimeout(function(){{ window.location.href = {}; }}, 50);",
                            serde_json::to_string(url.as_str()).unwrap_or_default()
                        );
                        let _ = state.webview.eval(&js);
                        emit_state_for(
                            &app_new_window,
                            &tab_new_window,
                            url.to_string(),
                            String::new(),
                            true,
                        );
                    }
                } else if note_linkroute(&tab_new_window, url.as_str()) {
                    let _ = app_new_window.emit(
                        "browser://linkroute",
                        serde_json::json!({
                            "tabId": tab_new_window,
                            "url": url.to_string(),
                        }),
                    );
                }
                tauri::webview::NewWindowResponse::Deny
            })
            .on_navigation(move |url| {
                let scheme = url.scheme();
                // 注入桥消息（design D1）：取消该次「导航」，解码负载转发主 webview。
                // 放在 http/https 判定之前：桥 scheme 永远不该进业务路由。覆盖缺口
                // 说明：闭包内分支顺序无直接单测（decode 纯函数已单测白名单/负载校验），
                // 分支命中与转发由 e2e/browser-bridge.spec.ts 集成守护 + 真机探针确认。
                if scheme == BRIDGE_SCHEME {
                    match decode_bridge_payload(url) {
                        Some(msg) => {
                            #[cfg(debug_assertions)]
                            eprintln!(
                                "[browser] bridge tab={tab_bridge} type={} size={}",
                                msg.kind,
                                msg.payload.to_string().len()
                            );
                            // #3406：记住最近一次非空选区（清空选择的通知不覆盖），
                            // 边栏输入框抢焦点导致 guest 选区消失时，读取选区可兜底。
                            if msg.kind == "selection" {
                                let text = msg
                                    .payload
                                    .get("text")
                                    .and_then(|v| v.as_str())
                                    .map(str::trim)
                                    .unwrap_or("");
                                if !text.is_empty() {
                                    if let Some(state) =
                                        registry().lock().unwrap().get_mut(&tab_bridge)
                                    {
                                        state.last_selection = Some(msg.payload.clone());
                                    }
                                }
                            }
                            // 'linkroute'（BR-16）：按策略就地分流，不走通用事件——
                            // current-tab 需在 Rust 侧 eval 跳转，无前端参与。
                            if msg.kind == "linkroute" {
                                if let Some(target) = linkroute_url(&msg.payload) {
                                    if link_route_new_tab(&app_bridge)
                                        && note_linkroute(&tab_bridge, &target)
                                    {
                                        #[cfg(debug_assertions)]
                                        eprintln!("[browser] linkroute new-tab url={target}");
                                        let _ = app_bridge.emit(
                                            "browser://linkroute",
                                            serde_json::json!({
                                                "tabId": tab_bridge,
                                                "url": target,
                                            }),
                                        );
                                    } else if let Some(state) =
                                        registry().lock().unwrap().get(&tab_bridge)
                                    {
                                        #[cfg(debug_assertions)]
                                        eprintln!("[browser] linkroute current-tab url={target}");
                                        // 延迟跳转（popup 流程经验：同步跳转会被吞，#2491）。
                                        let js = format!(
                                    "setTimeout(function(){{ window.location.href = {}; }}, 50);",
                                    serde_json::to_string(&target).unwrap_or_default()
                                );
                                        let _ = state.webview.eval(&js);
                                    }
                                }
                                return false;
                            }
                            // 'extract'（browser-agent-evidence-6a D1）：host↔guest
                            // 请求-响应回传，按 requestId 关联 pending 表完成等待；
                            // 不作为通用 browser://bridge 事件转发。
                            if msg.kind == "extract" {
                                if let Some(request_id) = extract_request_id(&msg.payload) {
                                    complete_extract(&request_id, msg.payload);
                                }
                                return false;
                            }
                            // 'action'（browser-agent-actions-6b D2）：动作桥回传，
                            // 同样按 requestId 关联 pending 表完成等待。
                            if msg.kind == "action" {
                                if let Some(request_id) = extract_request_id(&msg.payload) {
                                    complete_extract(&request_id, msg.payload);
                                }
                                return false;
                            }
                            // 'history'（#2806）：同文档 History API 跳转在 Rust 侧直接
                            // 入自建栈 + 全局历史并广播状态，无需前端转发。
                            if msg.kind == "history" {
                                if let Some(ev) = parse_history_event(&msg.payload) {
                                    let (old, effective_kind, can_back, can_fwd) = {
                                        let mut reg = registry().lock().unwrap();
                                        match reg.get_mut(&tab_bridge) {
                                            Some(state) => {
                                                let effective_kind = effective_history_kind(
                                                    state.replaying,
                                                    &ev.kind,
                                                );
                                                let old = apply_history_event(
                                                    &mut state.nav,
                                                    effective_kind,
                                                    &ev.url,
                                                );
                                                (
                                                    Some(old),
                                                    effective_kind.to_string(),
                                                    state.nav.can_go_back(),
                                                    state.nav.can_go_forward(),
                                                )
                                            }
                                            None => (None, ev.kind.clone(), false, false),
                                        }
                                    };
                                    if let Some(old) = old {
                                        if effective_kind == "replace" {
                                            browser_history::replace_last(
                                                &app_bridge,
                                                &old,
                                                &ev.url,
                                                &ev.title,
                                            );
                                        } else {
                                            browser_history::record_with_title(
                                                &app_bridge,
                                                &ev.url,
                                                &ev.title,
                                            );
                                        }
                                        emit_state(
                                            &app_bridge,
                                            &tab_bridge,
                                            ev.url,
                                            ev.title,
                                            false,
                                            can_back,
                                            can_fwd,
                                        );
                                    }
                                }
                                return false;
                            }
                            let _ = app_bridge.emit(
                                "browser://bridge",
                                serde_json::json!({
                                    "tabId": tab_bridge,
                                    "type": msg.kind,
                                    "payload": msg.payload,
                                }),
                            );
                        }
                        None => {
                            #[cfg(debug_assertions)]
                            eprintln!("[browser] bridge decode failed url={url}");
                        }
                    }
                    return false;
                }
                let allow = if scheme == "http" || scheme == "https" {
                    true
                } else if matches!(scheme, "file" | "javascript" | "data") {
                    // 危险 scheme 一律拒绝且不提示（BR-11：无确认入口，防 web→本地）。
                    false
                } else if is_download_url(url) {
                    // 下载类扩展名：取消页面导航（否则页签跳去加载文件白屏转圈），
                    // 直接自实现下载；响应阶段的 DownloadEvent::Requested 不会再来。
                    let dir = dirs::download_dir().unwrap_or_else(std::env::temp_dir);
                    let filename =
                        percent_decode(url.path().rsplit('/').next().unwrap_or("download"));
                    let target = unique_path(&dir, &filename);
                    #[cfg(debug_assertions)]
                    eprintln!(
                        "[browser] nav download-ext url={url} dest={}",
                        target.display()
                    );
                    let _ = app_external.emit(
                        "browser://download-started",
                        serde_json::json!({
                            "url": url.to_string(),
                            "path": target.display().to_string(),
                        }),
                    );
                    start_background_download(&app_external, url.to_string(), target);
                    false
                } else if matches!(scheme, "about" | "blob") {
                    // WebKit 内部空白页/站点内存预览：静默取消（iframe 常态），
                    // 不弹外部确认条（quiet.md 打印流程误弹取证，2026-12-12）。
                    false
                } else {
                    // 其余 scheme（mailto:/tel: 等）取消导航并交前端确认后走系统打开。
                    // 已知限制：wry navigation_handler 不带框架信息，无法在此区分主/子框架
                    // （iframe 外链是病态场景），防刷屏由前端「同 URL 已在确认中」去重兜底。
                    let _ = app_external.emit(
                        "browser://external",
                        serde_json::json!({ "tabId": tab_external, "url": url.to_string() }),
                    );
                    false
                };
                #[cfg(debug_assertions)]
                eprintln!(
                    "[browser] nav {} {}",
                    if allow { "allow" } else { "cancel" },
                    url.as_str()
                );
                allow
            });

    // 下载处理（BR-13）：spike 结论（design D3）——阻塞式保存对话框不可在
    // 主线程调用（on_download 回调在主线程），降级为自动落盘到系统下载目录
    // （保留站点建议文件名）；保存位置对话框列后续增强。Requested 登记
    // 预期路径，Finished（macOS 不回 path）用缓存值经事件提示前端。
    // 下载处理（BR-13）：wry 下载 delegate 不处理 302 重定向（/latest 链接
    // 静默失败、直链成功的差异取证，真机 2026-12-12）——取消 WebKit 下载，
    // 改 Rust 侧 reqwest 自实现（跟随重定向、流式写盘、完成经事件提示）。
    // 阻塞式保存对话框不可在主线程调用（design D3），自动落盘到系统下载
    // 目录（保留站点建议文件名），对话框列后续增强。
    let app_download = app.clone();
    let builder = builder
        .on_download(move |_webview, event| match event {
            tauri::webview::DownloadEvent::Requested { url, destination } => {
                let dir = dirs::download_dir().unwrap_or_else(std::env::temp_dir);
                let filename = destination
                    .file_name()
                    .map(|f| f.to_os_string())
                    .unwrap_or_else(|| "download".into());
                let target = dir.join(filename);
                #[cfg(debug_assertions)]
                eprintln!(
                    "[browser] download requested url={url} dest={}",
                    target.display()
                );
                let _ = app_download.emit(
                    "browser://download-started",
                    serde_json::json!({
                        "url": url.to_string(),
                        "path": target.display().to_string(),
                    }),
                );
                start_background_download(&app_download, url.to_string(), target);
                false
            }
            // WebKit 下载已被取消，Finished 不会到来；#[non_exhaustive] 兜底放行。
            _ => true,
        })
        .initialization_script(BRIDGE_JS)
        .initialization_script(FIND_JS)
        .initialization_script(EXTRACT_JS)
        .initialization_script(ACTION_JS)
        .initialization_script(SELECTION_JS)
        .initialization_script(FOCUS_JS)
        .initialization_script(HISTORY_JS)
        .initialization_script(LIBRARY_JS);

    // WKWebView 缺省 UA 缺少 Safari/Version 令牌（形如 `...biaoyue/0.4.0`），
    // 站点 UA 解析不到浏览器名就判「浏览器版本过低」。伪装 Safari 26 后真机
    // 探针证实 navigator.userAgent 已是正确字符串，但 bilibili 仍 302 到
    // 「浏览器下载建议」拦截页（2026-12-11 真机取证：UA 正确仍被拦，判定在
    // 服务端而非 UA 解析）。本地解耦实验证实服务端既不看请求头 UA 也不看
    // JS 侧 UA；真机 DBG 探针显示 WebGL/MSE 正常，cookie 有坏 UA 时期种下的
    // buvid3/buvid4/buvid_fp 指纹。换 Chrome 桌面 UA（WebKit 引擎实测首页
    // 与视频页放行）+ `browser_clear_site_data` 清站点数据后放行（2026-12-12
    // 真机确认）：根因为服务端按 buvid 指纹 cookie 记住「低版本客户端」标记，
    // 跨会话有效，清 cookie 才解；UA 保持 Chrome 桌面形以免标记复发。
    // 已知折衷：JS 侧报 Chrome 而引擎是 WebKit，个别站点特性检测可能错位，
    // 遇到再按站点处理。版本号取实测通过组合（Chrome 131），不要凭空抬高。
    #[cfg(target_os = "macos")]
    let builder = {
        let ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
        eprintln!("[browser] builder tab={tab_id} ua={ua}");
        builder.user_agent(ua)
    };

    builder
}

/// 页内查找引擎（BR-14，design D2）：经初始化脚本注入，host 用 eval 下发指令
/// （`__biaoyueFind.run(action, arg)`），结果经注入桥 'find' 类型回传。
/// 高亮走 CSS Custom Highlight API（WKWebView Safari 17.2+ 支持）：零 DOM 变更，
/// 满足「查找不改页面内容语义」；不支持的引擎只计数不高亮（真机验收覆盖）。
/// 虚拟化：批量高亮层上限 CAP=500 个 Range（超出部分只计数不渲染），当前项
/// 走独立 active 层恒渲染——匹配数超上限时跳转仍可用（滚动到当前项）。
const FIND_JS: &str = r#"(function(){
  if (window.__biaoyueFind) return;
  var CAP = 500;
  var state = { query: '', marks: [], total: 0, current: -1 };

  // mark 包裹引擎（2026-12-13 晨测二轮裁定）：CSS Custom Highlight API 在真机
  // WKWebView 两轮均不可见，弃用降为备选记录；mark + 内联样式零依赖、必然可见。
  // 清除 = 还原文本节点 + normalize，页面内容语义不变。
  function clearAll() {
    var parents = [];
    for (var i = 0; i < state.marks.length; i++) {
      var m = state.marks[i];
      if (m.parentNode) {
        parents.push(m.parentNode);
        m.parentNode.replaceChild(document.createTextNode(m.textContent), m);
      }
    }
    for (var k = 0; k < parents.length; k++) {
      try { parents[k].normalize(); } catch (e) {}
    }
    state.marks = [];
    state.total = 0;
    state.current = -1;
  }

  function wrap(node, start, end, cls) {
    var range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    var mark = document.createElement('mark');
    mark.className = cls;
    mark.style.backgroundColor =
      cls === 'biaoyue-find-active' ? '#5c5fee' : 'rgba(99,102,241,0.30)';
    mark.style.color = cls === 'biaoyue-find-active' ? '#ffffff' : 'inherit';
    try { range.surroundContents(mark); } catch (e) { return null; }
    return mark;
  }

  function run(action, arg) {
    try {
      if (action === 'find') {
        clearAll();
        state.query = String(arg == null ? '' : arg);
        if (!state.query || !document.body) return;
        var needle = state.query.toLowerCase();
        var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
          acceptNode: function (node) {
            var p = node.parentElement;
            if (!p) return NodeFilter.FILTER_REJECT;
            var tag = p.tagName;
            if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' ||
                tag === 'TEXTAREA' || tag === 'IFRAME') return NodeFilter.FILTER_REJECT;
            return node.nodeValue && node.nodeValue.toLowerCase().indexOf(needle) !== -1
              ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
          }
        });
        var nodes = [];
        while (walker.nextNode()) nodes.push(walker.currentNode);
        var total = 0, wrapped = 0;
        for (var i = 0; i < nodes.length; i++) {
          var lower = nodes[i].nodeValue.toLowerCase();
          var hits = [];
          var idx = lower.indexOf(needle);
          while (idx !== -1) { hits.push(idx); idx = lower.indexOf(needle, idx + needle.length); }
          total += hits.length;
          // 节点内从后往前包裹（前段偏移保持有效），节点间按文档序拼接
          //（晨测四轮：unshift 跨节点反序会让首个匹配落在页尾）。
          var local = [];
          for (var h = hits.length - 1; h >= 0 && wrapped < CAP; h--) {
            var m = wrap(nodes[i], hits[h], hits[h] + needle.length, 'biaoyue-find');
            if (m) { local.unshift(m); wrapped++; }
          }
          state.marks = state.marks.concat(local);
        }
        state.total = total;
        state.current = -1;
      } else if (action === 'goto') {
        var n = Number(arg) - 1;
        if (state.marks.length > 0 && n >= 0 && n < state.marks.length) {
          if (state.current >= 0 && state.current < state.marks.length) {
            state.marks[state.current].className = 'biaoyue-find';
            state.marks[state.current].style.backgroundColor = 'rgba(99,102,241,0.30)';
            state.marks[state.current].style.color = 'inherit';
          }
          state.current = n;
          var el = state.marks[n];
          el.className = 'biaoyue-find-active';
          el.style.backgroundColor = '#5c5fee';
          el.style.color = '#ffffff';
          // 滚动兜底：部分站点（晨测 bilibili）scrollIntoView 不滚主文档——
          // 再按视口位置差用 window.scrollBy 补一刀。
          try { el.scrollIntoView({ block: 'center' }); } catch (e) {}
          try {
            var r = el.getBoundingClientRect();
            if (r.top < 0 || r.bottom > window.innerHeight) {
              window.scrollBy(0, r.top - window.innerHeight / 2);
            }
          } catch (e) {}
        }
      } else if (action === 'clear') {
        clearAll();
      }
    } finally {
      if (window.__biaoyueBridge) {
        window.__biaoyueBridge.post('find', {
          action: 'result',
          total: state.total,
          current: state.current + 1
        });
      }
    }
  }
  // 焦点在原生子 webview 内时，宿主级快捷键到不了主界面——guest 层
  // capture 拦截后经桥上报（⌘F 晨测三轮 #3；⌘P/⌘O 晨测七轮：浏览器页
  // 里快速打开/打开文件无反应）。键值与宿主 matchAppBinding 对齐，宿主
  // 端合成同键位 KeyboardEvent 走既有分发（ctrl 由 appDispatch 归一 ⌘）。
  document.addEventListener('keydown', function (e) {
    if (e.isComposing || e.shiftKey || e.altKey || !window.__biaoyueBridge) return;
    var k = e.key ? e.key.toLowerCase() : '';
    if (!(e.metaKey || e.ctrlKey)) return;
    var hotkey = k === 'f' ? 'find'
               : k === 'p' ? 'quick-open'
               : k === 'o' ? 'file-open'
               : null;
    if (!hotkey) return;
    e.preventDefault();
    window.__biaoyueBridge.post('hotkey', { key: hotkey });
  }, true);

  window.__biaoyueFind = { run: run };
})();
"#;

/// 纯函数：查找动作+参数 → guest eval 脚本。未知动作/非法序号返回 None。
/// find 的查询词经 serde_json 编码为 JS 字符串字面量（JSON 字符串是合法
/// JS 表达式；U+2028/2029 未转义的极端场景真机再议）。
fn build_find_eval(action: &str, arg: Option<&str>) -> Option<String> {
    match action {
        "find" => {
            let literal =
                serde_json::to_string(arg.unwrap_or("")).unwrap_or_else(|_| "\"\"".into());
            Some(format!(
                "window.__biaoyueFind&&__biaoyueFind.run('find',{literal});"
            ))
        }
        "goto" => {
            let n: u32 = arg.and_then(|s| s.trim().parse().ok())?;
            if n == 0 {
                return None;
            }
            Some(format!(
                "window.__biaoyueFind&&__biaoyueFind.run('goto',{n});"
            ))
        }
        "clear" => Some("window.__biaoyueFind&&__biaoyueFind.run('clear');".into()),
        _ => None,
    }
}

/// 页内查找指令下发（BR-14）。动作：find（arg=查询词）/ goto（arg=1 起始序号）/ clear。
#[tauri::command]
pub fn browser_find(tab_id: String, action: String, arg: Option<String>) -> Result<(), AppError> {
    let reg = registry().lock().unwrap();
    let state = reg.get(&tab_id).ok_or_else(|| AppError::Validation {
        context: "browser_find".into(),
        message: "浏览器页签不存在".into(),
    })?;
    let js = build_find_eval(&action, arg.as_deref()).ok_or_else(|| AppError::Validation {
        context: "browser_find".into(),
        message: format!("未知查找动作或非法参数: {action}"),
    })?;
    let _ = state.webview.eval(&js);
    Ok(())
}

/// 提取超时（与 design D1 对齐的 5 秒级预算）。
const EXTRACT_TIMEOUT_SECS: u64 = 5;

/// 浏览器页面缩放范围（#3401）：与前端 `BROWSER_ZOOM_MIN/MAX` 对齐。
const BROWSER_ZOOM_MIN: f64 = 0.5;
const BROWSER_ZOOM_MAX: f64 = 3.0;
const BROWSER_ZOOM_DEFAULT: f64 = 1.0;

fn clamp_zoom(zoom: f64) -> f64 {
    if !zoom.is_finite() {
        BROWSER_ZOOM_DEFAULT
    } else {
        zoom.clamp(BROWSER_ZOOM_MIN, BROWSER_ZOOM_MAX)
    }
}

/// 设置浏览器子 webview 页面缩放（#3401）。未知页签返回结构化校验错误；
/// 休眠页签只记倍率，重建（browser_show）时再应用。
#[tauri::command]
pub fn browser_set_zoom(tab_id: String, zoom: f64) -> Result<f64, AppError> {
    let z = clamp_zoom(zoom);
    let mut reg = registry().lock().unwrap();
    let Some(state) = reg.get_mut(&tab_id) else {
        return Err(AppError::Validation {
            context: "browser_set_zoom".into(),
            message: "未知浏览器页签".into(),
        });
    };
    state.zoom = z;
    if !state.dormant {
        state
            .webview
            .set_zoom(z)
            .map_err(|e| AppError::Validation {
                context: "browser_set_zoom".into(),
                message: format!("设置缩放失败: {e}"),
            })?;
    }
    Ok(z)
}

/// #3406：guest 实时选区为空（`empty_selection`）时，用最近一次非空选区兜底——
/// 仅当缓存与当前页 URL 相同才命中，避免跨页误用旧选区。
fn selection_fallback_payload(
    request_id: &str,
    guest: &serde_json::Value,
    cached: Option<&serde_json::Value>,
) -> Option<serde_json::Value> {
    let ok = guest.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
    let err = guest.get("error").and_then(|v| v.as_str()).unwrap_or("");
    if ok || err != "empty_selection" {
        return None;
    }
    let cached = cached?;
    let cached_text = cached.get("text").and_then(|v| v.as_str()).unwrap_or("");
    if cached_text.trim().is_empty() {
        return None;
    }
    let cached_url = cached.get("url").and_then(|v| v.as_str()).unwrap_or("");
    let guest_url = guest.get("url").and_then(|v| v.as_str()).unwrap_or("");
    if cached_url != guest_url {
        return None;
    }
    let rect = cached
        .get("rect")
        .cloned()
        .unwrap_or_else(|| serde_json::json!({"x": 0, "y": 0, "w": 0, "h": 0}));
    let title = cached
        .get("title")
        .cloned()
        .or_else(|| guest.get("title").cloned())
        .unwrap_or(serde_json::Value::String(String::new()));
    Some(serde_json::json!({
        "requestId": request_id,
        "ok": true,
        "mode": "selection",
        "text": cached_text,
        "rect": rect,
        "title": title,
        "url": cached_url,
        "gaps": ["selection: 使用最近一次选区"]
    }))
}

/// 只读提取命令（browser-agent-evidence-6a D1/D2）：selection 返回选区文本 +
/// rect + 标题/URL；page 返回 Readability 风格正文块 + quality + gaps。
/// mode 白名单校验与未知 tabId 校验均在任何 guest 脚本下发之前完成；负载
/// 超 64KB 按 UTF-8 边界截断并记 `gaps=truncated`。
/// page 模式经 `offset` / `limit` 窗口回传（D2：缺省 offset=0、limit=12，
/// selection 忽略窗口）。
#[tauri::command]
pub async fn browser_extract(
    tab_id: String,
    mode: String,
    offset: Option<u32>,
    limit: Option<u32>,
) -> Result<serde_json::Value, AppError> {
    validate_extract_mode(&mode)?;
    let (off, lim) = if mode == "page" {
        page_window(offset, limit)
    } else {
        (0, EXTRACT_PAGE_DEFAULT_LIMIT)
    };
    let webview = {
        let reg = registry().lock().unwrap();
        match reg.get(&tab_id) {
            Some(state) if !state.dormant => state.webview.clone(),
            Some(_) => {
                return Err(AppError::Validation {
                    context: "browser_extract".into(),
                    message: "浏览器页签休眠中，无法提取".into(),
                });
            }
            None => {
                return Err(AppError::Validation {
                    context: "browser_extract".into(),
                    message: "未知浏览器页签".into(),
                });
            }
        }
    };
    let request_id = next_extract_request_id();
    let (tx, rx) = tokio::sync::oneshot::channel::<serde_json::Value>();
    extract_pending()
        .lock()
        .unwrap()
        .insert(request_id.clone(), tx);
    let js = build_extract_eval(&mode, &request_id, off, lim);
    if let Err(e) = webview.eval(&js) {
        extract_pending().lock().unwrap().remove(&request_id);
        return Err(AppError::Validation {
            context: "browser_extract".into(),
            message: format!("提取脚本下发失败: {e}"),
        });
    }
    match tokio::time::timeout(std::time::Duration::from_secs(EXTRACT_TIMEOUT_SECS), rx).await {
        Ok(Ok(payload)) => {
            if payload.get("ok").and_then(|v| v.as_bool()) == Some(false) {
                let err = payload
                    .get("error")
                    .and_then(|v| v.as_str())
                    .unwrap_or("unknown");
                if mode == "selection" && err == "empty_selection" {
                    let cached = registry()
                        .lock()
                        .unwrap()
                        .get(&tab_id)
                        .and_then(|s| s.last_selection.clone());
                    if let Some(fallback) =
                        selection_fallback_payload(&request_id, &payload, cached.as_ref())
                    {
                        return Ok(fit_extract_payload(fallback, BRIDGE_PAYLOAD_MAX));
                    }
                }
                return Err(AppError::Validation {
                    context: "browser_extract".into(),
                    message: format!("提取失败: {err}"),
                });
            }
            Ok(fit_extract_payload(payload, BRIDGE_PAYLOAD_MAX))
        }
        Ok(Err(_)) => Err(AppError::Validation {
            context: "browser_extract".into(),
            message: "提取通道中断".into(),
        }),
        Err(_) => {
            extract_pending().lock().unwrap().remove(&request_id);
            Err(AppError::Validation {
                context: "browser_extract".into(),
                message: "提取超时（页面可能受 CSP 或脚本注入限制）".into(),
            })
        }
    }
}

// ── 动作桥命令（browser-agent-actions-6b D1 / D2）──────────────────

/// 生成唯一动作 requestId（进程内自增，action- 前缀避免与 extract 冲突）。
fn next_action_request_id() -> String {
    static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    format!("action-{n}")
}

/// 动作桥 op 白名单。
fn validate_action_op(op: &str) -> Result<(), AppError> {
    match op {
        "probe" | "click" | "type" | "scroll" | "find" => Ok(()),
        _ => Err(AppError::Validation {
            context: "browser_action".into(),
            message: format!("不支持的动作: {op}"),
        }),
    }
}

/// 纯函数：构造下发给 guest 的动作脚本。op / requestId / payload 经 JSON 编码。
fn build_action_eval(op: &str, request_id: &str, payload: &serde_json::Value) -> String {
    let op_lit = serde_json::to_string(op).unwrap_or_else(|_| "\"\"".into());
    let id_lit = serde_json::to_string(request_id).unwrap_or_else(|_| "\"\"".into());
    let payload_lit = serde_json::to_string(payload).unwrap_or_else(|_| "{}".into());
    format!(
        "(function(){{var o={op_lit};var id={id_lit};var p={payload_lit};try{{if(window.__biaoyueAction){{window.__biaoyueAction.run(o,id,p);return;}}if(window.__biaoyueBridge){{window.__biaoyueBridge.post('action',{{requestId:id,op:o,ok:false,error:\"action_unavailable\"}});}}}}catch(e){{try{{if(window.__biaoyueBridge){{window.__biaoyueBridge.post('action',{{requestId:id,op:o,ok:false,error:\"action_error\"}});}}}}catch(e2){{}}}}}})();"
    )
}

async fn run_action(
    tab_id: &str,
    op: &str,
    payload: serde_json::Value,
) -> Result<serde_json::Value, AppError> {
    validate_action_op(op)?;
    let webview = {
        let reg = registry().lock().unwrap();
        match reg.get(tab_id) {
            Some(state) if !state.dormant => state.webview.clone(),
            Some(_) => {
                return Err(AppError::Validation {
                    context: "browser_action".into(),
                    message: "浏览器页签休眠中，无法执行动作".into(),
                });
            }
            None => {
                return Err(AppError::Validation {
                    context: "browser_action".into(),
                    message: "未知浏览器页签".into(),
                });
            }
        }
    };
    let request_id = next_action_request_id();
    let (tx, rx) = tokio::sync::oneshot::channel::<serde_json::Value>();
    extract_pending()
        .lock()
        .unwrap()
        .insert(request_id.clone(), tx);
    let js = build_action_eval(op, &request_id, &payload);
    if let Err(e) = webview.eval(&js) {
        extract_pending().lock().unwrap().remove(&request_id);
        return Err(AppError::Validation {
            context: "browser_action".into(),
            message: format!("动作脚本下发失败: {e}"),
        });
    }
    match tokio::time::timeout(std::time::Duration::from_secs(ACTION_TIMEOUT_SECS), rx).await {
        Ok(Ok(payload)) => {
            if payload.get("ok").and_then(|v| v.as_bool()) == Some(false) {
                let err = payload
                    .get("error")
                    .and_then(|v| v.as_str())
                    .unwrap_or("unknown");
                return Err(AppError::Validation {
                    context: "browser_action".into(),
                    message: format!("动作失败: {err}"),
                });
            }
            Ok(payload)
        }
        Ok(Err(_)) => Err(AppError::Validation {
            context: "browser_action".into(),
            message: "动作通道中断".into(),
        }),
        Err(_) => {
            extract_pending().lock().unwrap().remove(&request_id);
            Err(AppError::Validation {
                context: "browser_action".into(),
                message: "动作超时（页面可能受 CSP 或脚本注入限制）".into(),
            })
        }
    }
}

/// 目标探测（browser-agent-actions-6b D2）：读取 selector 目标的文本、链接
/// 目标 / 页面 URL、字段类型与页面 URL，供确认卡展示目标摘要。
#[tauri::command]
pub async fn browser_action_probe(
    tab_id: String,
    selector: String,
) -> Result<serde_json::Value, AppError> {
    if selector.trim().is_empty() {
        return Err(AppError::Validation {
            context: "browser_action_probe".into(),
            message: "selector 不能为空".into(),
        });
    }
    run_action(
        &tab_id,
        "probe",
        serde_json::json!({ "selector": selector }),
    )
    .await
}

/// 动作执行（browser-agent-actions-6b D2）：click / type / scroll / find 经
/// 动作桥在目标页执行；未知动作 / 非法参数 / 目标不存在 / 超时返回校验错误。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn browser_action_exec(
    tab_id: String,
    action: String,
    selector: Option<String>,
    text: Option<String>,
    direction: Option<String>,
    amount: Option<u32>,
    query: Option<String>,
) -> Result<serde_json::Value, AppError> {
    match action.as_str() {
        "click" | "type" => {
            let sel = selector.unwrap_or_default();
            if sel.trim().is_empty() {
                return Err(AppError::Validation {
                    context: "browser_action_exec".into(),
                    message: format!("动作 {action} 需要非空 selector"),
                });
            }
            let mut payload = serde_json::json!({ "selector": sel });
            if action == "type" {
                payload["text"] = serde_json::json!(text.unwrap_or_default());
            }
            run_action(&tab_id, &action, payload).await
        }
        "scroll" => {
            let dir = direction.unwrap_or_else(|| "down".into());
            if !matches!(dir.as_str(), "up" | "down" | "top" | "bottom") {
                return Err(AppError::Validation {
                    context: "browser_action_exec".into(),
                    message: format!("非法 scroll 方向: {dir}"),
                });
            }
            let amount = amount.unwrap_or(600).clamp(1, 2000);
            run_action(
                &tab_id,
                "scroll",
                serde_json::json!({ "direction": dir, "amount": amount }),
            )
            .await
        }
        "find" => {
            let q = query.unwrap_or_default();
            if q.trim().is_empty() {
                return Err(AppError::Validation {
                    context: "browser_action_exec".into(),
                    message: "find 需要非空 query".into(),
                });
            }
            run_action(&tab_id, "find", serde_json::json!({ "query": q })).await
        }
        "probe" => {
            let sel = selector.unwrap_or_default();
            if sel.trim().is_empty() {
                return Err(AppError::Validation {
                    context: "browser_action_exec".into(),
                    message: "probe 需要非空 selector".into(),
                });
            }
            run_action(&tab_id, "probe", serde_json::json!({ "selector": sel })).await
        }
        other => Err(AppError::Validation {
            context: "browser_action_exec".into(),
            message: format!("不支持的动作: {other}"),
        }),
    }
}

/// 新页签打开事件（browser_action 的 `open` 动作）：前端监听后 newBrowserTab。
pub fn emit_action_open(app: &AppHandle, url: &str) {
    let _ = app.emit("browser://action-open", serde_json::json!({ "url": url }));
}

// ── favicon 全链路（BR-18，design D1）────────────────────────

/// favicon 响应体上限：站点图标量级远低于此，超限视为异常拒绝。
const FAVICON_MAX_BYTES: usize = 1024 * 1024;

/// 纯函数：http(s) URL → 小写 host（无 host 返回 None）。
fn favicon_host(url: &str) -> Option<String> {
    url::Url::parse(url)
        .ok()?
        .host_str()
        .map(|h| h.trim().to_lowercase())
        .filter(|h| !h.is_empty())
}

/// 纯函数：host → 缓存文件名（ASCII 字母数字与 .-_ 白名单，其余替换 _）。
fn favicon_cache_key(host: &str) -> String {
    host.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

/// 纯函数：魔数 → MIME（ico/png/jpeg/gif/webp），非图返回 None。
fn sniff_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x00, 0x00, 0x01, 0x00]) {
        Some("image/x-icon")
    } else if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        Some("image/png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF8") {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

/// 纯函数：图字节 → data URL；空体/超 1MB/非图返回 None。
fn bytes_to_data_url(bytes: &[u8]) -> Option<String> {
    if bytes.is_empty() || bytes.len() > FAVICON_MAX_BYTES {
        return None;
    }
    let mime = sniff_image_mime(bytes)?;
    use base64::Engine as _;
    Some(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

/// favicon 缓存目录（app cache dir/favicon/）。
fn favicon_cache_dir(app: &AppHandle) -> Result<PathBuf, AppError> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| AppError::Validation {
            context: "browser_favicon".into(),
            message: format!("缓存目录不可用: {e}"),
        })?
        .join("favicon");
    Ok(dir)
}

/// 站点图标（BR-18）：缓存命中直接返回；未命中拉 `https://<host>/favicon.ico`
/// （5s 超时 / 1MB 上限 / 魔数校验），落盘后以 data URL 返回。所有失败路径
/// 返回 Ok(None)——前端按回落图标处理，不区分失败原因。
#[tauri::command]
pub async fn browser_favicon(app: AppHandle, url: String) -> Result<Option<String>, AppError> {
    let Some(host) = favicon_host(&url) else {
        return Ok(None);
    };
    let dir = favicon_cache_dir(&app)?;
    let path = dir.join(favicon_cache_key(&host));
    if let Ok(bytes) = tokio::fs::read(&path).await {
        return Ok(bytes_to_data_url(&bytes));
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(5))
        .build()
        .map_err(|e| AppError::Validation {
            context: "browser_favicon".into(),
            message: format!("HTTP 客户端构建失败: {e}"),
        })?;
    let resp = match client
        .get(format!("https://{host}/favicon.ico"))
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => return Ok(None),
    };
    let bytes = match resp.bytes().await {
        Ok(b) => b,
        Err(_) => return Ok(None),
    };
    let Some(data_url) = bytes_to_data_url(&bytes) else {
        return Ok(None);
    };
    let _ = tokio::fs::create_dir_all(&dir).await;
    let _ = tokio::fs::write(&path, &bytes).await;
    Ok(Some(data_url))
}

/// 地址栏导航；非 http(s) 被拒。栈记录交给随后的 on_page_load(Finished)。
#[tauri::command]
pub fn browser_navigate(tab_id: String, url: String) -> Result<(), AppError> {
    let target = validate_url(&url)?;
    let mut reg = registry().lock().unwrap();
    let state = reg.get_mut(&tab_id).ok_or_else(|| AppError::Validation {
        context: "browser_navigate".into(),
        message: "浏览器页签不存在".into(),
    })?;
    state.replaying = false;
    state
        .webview
        .navigate(target)
        .map_err(|e| AppError::Validation {
            context: "browser_navigate".into(),
            message: format!("导航失败：{e}"),
        })
}

/// 后退：自建栈重放（见 BrowserNavState）；栈空为无操作（按钮态已禁用，
/// 此处兜底返回 Ok）。
#[tauri::command]
pub fn browser_back(app: AppHandle, tab_id: String) -> Result<(), AppError> {
    let target = {
        let mut reg = registry().lock().unwrap();
        let state = reg.get_mut(&tab_id).ok_or_else(|| AppError::Validation {
            context: "browser_back".into(),
            message: "浏览器页签不存在".into(),
        })?;
        let Some(target) = state.nav.go_back() else {
            return Ok(());
        };
        state.replaying = true;
        target
    };
    if let Err(e) = navigate_replay(&target, &tab_id, "browser_back") {
        if let Some(state) = registry().lock().unwrap().get_mut(&tab_id) {
            state.replaying = false;
        }
        return Err(e);
    }
    emit_state_for(&app, &tab_id, target, String::new(), true);
    Ok(())
}

/// 前进：自建栈重放；栈空为无操作。
#[tauri::command]
pub fn browser_forward(app: AppHandle, tab_id: String) -> Result<(), AppError> {
    let target = {
        let mut reg = registry().lock().unwrap();
        let state = reg.get_mut(&tab_id).ok_or_else(|| AppError::Validation {
            context: "browser_forward".into(),
            message: "浏览器页签不存在".into(),
        })?;
        let Some(target) = state.nav.go_forward() else {
            return Ok(());
        };
        state.replaying = true;
        target
    };
    if let Err(e) = navigate_replay(&target, &tab_id, "browser_forward") {
        if let Some(state) = registry().lock().unwrap().get_mut(&tab_id) {
            state.replaying = false;
        }
        return Err(e);
    }
    emit_state_for(&app, &tab_id, target, String::new(), true);
    Ok(())
}

/// 栈重放的共用导航：锁外执行，避免 navigate 回调重入注册表死锁。
fn navigate_replay(target: &str, tab_id: &str, context: &str) -> Result<(), AppError> {
    let parsed = validate_url(target)?;
    let webview = {
        let reg = registry().lock().unwrap();
        reg.get(tab_id)
            .map(|s| s.webview.clone())
            .ok_or_else(|| AppError::Validation {
                context: context.into(),
                message: "浏览器页签不存在".into(),
            })?
    };
    webview.navigate(parsed).map_err(|e| AppError::Validation {
        context: context.into(),
        message: format!("导航失败：{e}"),
    })
}

#[tauri::command]
pub fn browser_reload(tab_id: String) -> Result<(), AppError> {
    let reg = registry().lock().unwrap();
    let webview = &reg
        .get(&tab_id)
        .ok_or_else(|| AppError::Validation {
            context: "browser_reload".into(),
            message: "浏览器页签不存在".into(),
        })?
        .webview;
    webview.reload().map_err(|e| AppError::Validation {
        context: "browser_reload".into(),
        message: format!("刷新失败：{e}"),
    })
}

/// 更新子 webview 的 bounds（相对主窗口逻辑像素）。
#[tauri::command]
pub fn browser_set_bounds(
    app: AppHandle,
    tab_id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), AppError> {
    let mut reg = registry().lock().unwrap();
    let state = reg.get_mut(&tab_id).ok_or_else(|| AppError::Validation {
        context: "browser_set_bounds".into(),
        message: "浏览器页签不存在".into(),
    })?;
    state.bounds = (x, y, width, height);
    let rect = tauri::Rect {
        position: tauri::Position::Logical(tauri::LogicalPosition::new(x, y)),
        size: tauri::Size::Logical(tauri::LogicalSize::new(width.max(0.0), height.max(0.0))),
    };
    state
        .webview
        .set_bounds(rect)
        .map_err(|e| AppError::Validation {
            context: "browser_set_bounds".into(),
            message: format!("设置边界失败：{e}"),
        })?;
    // 自动下沉（方案 A 转正）：bounds 同步成功 = 子 webview 已存在，此时
    // 下沉时序天然正确。仅可见页签下沉——隐藏页签（非激活 pane）set_bounds
    // 也会触发（resize 跟随），下沉会让主窗口透明悬空。
    let visible = state.hidden_at.is_none();
    let child = state.webview.clone();
    drop(reg);
    // 挖除区登记（hitTest 按 bounds 判断指针穿透）
    crate::commands::browser_probe::record_cutout(&tab_id, Some((x, y, width, height)));
    let _ = crate::commands::browser_probe::sink_core(&app, &tab_id, child, Some(visible));
    Ok(())
}

#[tauri::command]
pub fn browser_hide(app: AppHandle, tab_id: String) -> Result<(), AppError> {
    let child = {
        let mut reg = registry().lock().unwrap();
        if let Some(state) = reg.get_mut(&tab_id) {
            // 休眠计时起点（BR-12）：只在从可见转隐藏时置位，重复 hide 不重置。
            if state.hidden_at.is_none() {
                state.hidden_at = Some(std::time::Instant::now());
            }
            state.webview.hide().map_err(|e| AppError::Validation {
                context: "browser_hide".into(),
                message: format!("隐藏失败：{e}"),
            })?;
        }
        reg.get(&tab_id).map(|s| s.webview.clone())
    };
    // 下沉随页签隐藏关闭（Rust 侧恢复 NSWindow 不透明——切走浏览器页签时
    // 只清前端 class 会留下永久透明窗口，真机取证）。
    if let Some(child) = child {
        let _ = crate::commands::browser_probe::sink_core(&app, &tab_id, child, Some(false));
    }
    Ok(())
}

#[tauri::command]
pub fn browser_show(app: AppHandle, tab_id: String, sink: Option<bool>) -> Result<(), AppError> {
    let suspended = {
        let mut reg = registry().lock().unwrap();
        let state = reg.get_mut(&tab_id);
        let Some(state) = state else { return Ok(()) };
        state.hidden_at = None;
        if state.dormant {
            // 休眠销毁（BR-12 阈值 B）：按休眠时的当前 URL 重建子 webview，
            // 栈保留（重放到 cur）。必须先替换注册表句柄再操作 webview。
            let url = state.nav.cur.clone();
            let (x, y, width, height) = state.bounds;
            drop(reg);
            let target = validate_url(&url)?;
            let window = app.get_window("main").ok_or_else(|| AppError::Validation {
                context: "browser_show".into(),
                message: "主窗口不存在".into(),
            })?;
            let builder = make_builder(&app, &tab_id, target);
            let webview = window
                .add_child(
                    builder,
                    tauri::LogicalPosition::new(x, y),
                    tauri::LogicalSize::new(width.max(1.0), height.max(1.0)),
                )
                .map_err(|e| AppError::Validation {
                    context: "browser_show".into(),
                    message: format!("休眠重建失败：{e}"),
                })?;
            paint_child_webview_layers(&webview);
            {
                let mut reg = registry().lock().unwrap();
                if let Some(state) = reg.get_mut(&tab_id) {
                    state.webview = webview;
                    state.dormant = false;
                    state.suspended = false;
                    state.replaying = false;
                    // #3401：休眠重建后的新 webview 重新应用已记住的页面缩放。
                    let zoom = state.zoom;
                    let _ = state.webview.set_zoom(zoom);
                }
            }
            // 重建的 webview 由 add_child 直接可见（罕见路径，保持旧行为）；
            // 请求下沉时对新句柄执行（锁已释放，sink_core 不得持 registry）。
            if sink == Some(true) {
                let child = registry()
                    .lock()
                    .unwrap()
                    .get(&tab_id)
                    .map(|s| s.webview.clone());
                if let Some(child) = child {
                    let _ =
                        crate::commands::browser_probe::sink_core(&app, &tab_id, child, Some(true));
                }
            }
            return Ok(());
        }
        let was_suspended = state.suspended;
        if was_suspended {
            state.suspended = false;
        }
        was_suspended
    };
    // 还原动画（媒体保持暂停，交用户手动播放）。
    if suspended {
        let reg = registry().lock().unwrap();
        if let Some(state) = reg.get(&tab_id) {
            let _ = state.webview.eval(RESUME_JS);
        }
    }
    // 取出句柄后立即放锁：show 与 sink_core 都不得持 registry（死锁规则）。
    let child = registry()
        .lock()
        .unwrap()
        .get(&tab_id)
        .map(|s| s.webview.clone());
    if let Some(child) = child {
        child.show().map_err(|e| AppError::Validation {
            context: "browser_show".into(),
            message: format!("显示失败：{e}"),
        })?;
        // 原子显示 + 下沉：show 后再反转层级，子层出现在主 webview 之下，
        // 不再有一帧黑层压 DOM。sink=Some(true) 才下沉；缺省保持旧行为
        //（suppress/restore 对非激活页签调 show，不下沉）。
        if sink == Some(true) {
            let _ = crate::commands::browser_probe::sink_core(&app, &tab_id, child, Some(true));
        }
    }
    Ok(())
}

/// 关闭页签时销毁子 webview。
#[tauri::command]
pub fn browser_close(app: AppHandle, tab_id: String) -> Result<(), AppError> {
    #[cfg(debug_assertions)]
    eprintln!("[browser] close command tab={tab_id}");
    if let Some(state) = registry().lock().unwrap().remove(&tab_id) {
        // 下沉簿记清理 + 最后一个沉态页签时恢复窗口不透明。**不重挂载**
        // 子 webview——close 前重挂回顶层会产生一帧可见闪动（晨测：窗口
        // 抖动）；销毁由 wry Drop 自行 removeFromSuperview。
        let _ = crate::commands::browser_probe::sink_teardown(&app, &tab_id);
        // 先卸载页面停掉媒体：wry Drop 对 WKWebView 故意 retain 不释放，
        // 直接 close 页面仍存活继续出声（晨测：关视频页声音不消失）。
        let _ = crate::commands::browser_probe::stop_page_media(&state.webview);
        state.webview.close().map_err(|e| AppError::Validation {
            context: "browser_close".into(),
            message: format!("关闭失败：{e}"),
        })?;
    }
    Ok(())
}

/// 清空应用内所有子 webview 的浏览数据（cookie/localStorage/缓存）。
/// 诊断用途（bilibili 服务端按 buvid 指纹标记客户端、跨会话反复拦截，
/// 2026-12-12）：清掉坏 UA 时期种下的指纹 cookie 验证假设。未接入任何
/// 常规 UI 入口；前端仅 dev 构建经地址栏魔法词触发。
#[tauri::command]
pub fn browser_clear_site_data(app: AppHandle) -> Result<(), AppError> {
    // 诊断入口连带清访问历史：语义为「回到干净状态」。
    browser_history::clear(&app);
    let reg = registry().lock().unwrap();
    for (tab_id, state) in reg.iter() {
        state
            .webview
            .clear_all_browsing_data()
            .map_err(|e| AppError::Validation {
                context: "browser_clear_site_data".into(),
                message: format!("清除页签 {tab_id} 浏览数据失败：{e}"),
            })?;
    }
    Ok(())
}

/// 在系统默认浏览器/关联应用打开 URL。外部 scheme 路由（BR-11）共用：
/// 只拒绝 file/javascript/data（防 web→本地与脚本注入），mailto:/tel: 等
/// 交系统按注册关联处理。
fn validate_external_url(raw: &str) -> Result<url::Url, AppError> {
    let parsed = url::Url::parse(raw).map_err(|e| AppError::Validation {
        context: "browser_open_external".into(),
        message: format!("无法解析网址：{e}"),
    })?;
    let scheme = parsed.scheme();
    if matches!(scheme, "file" | "javascript" | "data") {
        return Err(AppError::Validation {
            context: "browser_open_external".into(),
            message: format!("不支持的协议：{scheme}"),
        });
    }
    Ok(parsed)
}

/// 休眠调度器（BR-12）：每分钟扫一遍注册表，对隐藏超阈值的页签执行
/// 暂停注入（阈值 A）或销毁（阈值 B）。webview 操作须在主线程，经
/// run_on_main_thread 派发；阈值每轮从配置文件读取（改配置热生效）。
pub fn spawn_sleep_scheduler(app: AppHandle) {
    let base = crate::config::config_base(&app);
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(60));
        let sweep_app = app.clone();
        let cb_app = sweep_app.clone();
        let base = base.clone();
        let dispatch = sweep_app.run_on_main_thread(move || sleep_sweep(&cb_app, &base));
        if dispatch.is_err() {
            return; // 应用退出
        }
    });
}

/// 单轮休眠扫描（主线程执行）。
fn sleep_sweep(app: &AppHandle, base: &Path) {
    let _ = app;
    let thresholds = crate::config::load_config_at(base)
        .ok()
        .and_then(|c| c.browser_sleep);
    let suspend_mins = thresholds
        .as_ref()
        .and_then(|s| s.suspend_after_minutes)
        .unwrap_or(DEFAULT_SUSPEND_MINS);
    let destroy_hours = thresholds
        .as_ref()
        .and_then(|s| s.destroy_after_hours)
        .unwrap_or(DEFAULT_DESTROY_HOURS);

    let mut to_suspend: Vec<String> = Vec::new();
    let mut to_destroy: Vec<String> = Vec::new();
    {
        let reg = registry().lock().unwrap();
        for (tab_id, state) in reg.iter() {
            let Some(hidden_at) = state.hidden_at else {
                continue;
            };
            let hidden_secs = hidden_at.elapsed().as_secs();
            // 首页尚未加载完成（cur 为空）的页签销毁后将无法重建，降级为仅暂停。
            let cur_empty = state.nav.cur.is_empty();
            match sleep_action(
                hidden_secs,
                suspend_mins,
                destroy_hours,
                state.suspended,
                state.dormant,
            ) {
                SleepAction::Destroy if !cur_empty => to_destroy.push(tab_id.clone()),
                SleepAction::Suspend | SleepAction::Destroy => to_suspend.push(tab_id.clone()),
                SleepAction::None => {}
            }
        }
    }
    for tab_id in to_suspend {
        let mut reg = registry().lock().unwrap();
        if let Some(state) = reg.get_mut(&tab_id) {
            if state.webview.eval(SUSPEND_JS).is_ok() {
                state.suspended = true;
                eprintln!("[browser] sleep-suspend tab={tab_id}");
            }
        }
    }
    for tab_id in to_destroy {
        let mut reg = registry().lock().unwrap();
        if let Some(state) = reg.get_mut(&tab_id) {
            #[cfg(debug_assertions)]
            eprintln!("[browser] sleep-destroy tab={tab_id}");
            if let Err(e) = state.webview.close() {
                warn!(error = %e, tab = %tab_id, "休眠销毁失败，下轮重试");
                continue;
            }
            state.dormant = true;
            state.suspended = false;
            eprintln!("[browser] dormant tab={tab_id}");
        }
    }
}

/// 定位并显示全局历史原生小窗（BR-8）：主窗口内容区中央。已显示则仅聚焦。
#[tauri::command]
pub fn browser_show_history_window(app: tauri::AppHandle) -> Result<(), AppError> {
    show_history_window(&app)
}

fn show_history_window(app: &AppHandle) -> Result<(), AppError> {
    use tauri::Manager;
    let main = app.get_window("main").ok_or_else(|| AppError::Validation {
        context: "browser_show_history_window".into(),
        message: "主窗口不存在".into(),
    })?;
    // 懒创建（T1）：⌘Y 首次寻址时建 history 窗口，创建失败冒泡 AppError。
    let history = crate::window_lazy::get_or_create_history(app)?;
    crate::window_lazy::apply_history_window_macos(app);
    // 主窗口居中定位（物理像素直算；历史窗尺寸用逻辑默认 × 主窗 scale 近似）。
    let main_pos = main
        .outer_position()
        .unwrap_or(tauri::PhysicalPosition::new(0, 0));
    let main_size = main
        .outer_size()
        .unwrap_or(tauri::PhysicalSize::new(1200, 800));
    let scale = main.scale_factor().unwrap_or(1.0);
    let hist_size = history.inner_size().unwrap_or(tauri::PhysicalSize::new(
        (400.0 * scale) as u32,
        (460.0 * scale) as u32,
    ));
    let x = main_pos.x + ((main_size.width as i32) - hist_size.width as i32) / 2;
    let y = main_pos.y + ((main_size.height as i32) - hist_size.height as i32) / 3;
    let _ = history.set_position(tauri::PhysicalPosition::new(
        x.max(main_pos.x + 16),
        y.max(main_pos.y + 16),
    ));
    let _ = history.show();
    let _ = history.set_focus();
    Ok(())
}

/// 在系统默认浏览器打开 URL（不经过 PathBuf，跨平台可靠）。
#[tauri::command]
pub async fn browser_open_external(url: String) -> Result<(), AppError> {
    let target = validate_external_url(&url)?;
    #[cfg(target_os = "macos")]
    let result = tokio::process::Command::new("open")
        .arg(target.as_str())
        .status()
        .await;
    #[cfg(target_os = "windows")]
    let result = {
        use std::process::Stdio;
        tokio::process::Command::new("cmd")
            .args(["/C", "start", "", target.as_str()])
            .stdin(Stdio::null())
            .status()
            .await
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = tokio::process::Command::new("xdg-open")
        .arg(target.as_str())
        .status()
        .await;

    match result {
        Ok(status) if status.success() => Ok(()),
        Ok(status) => Err(AppError::Validation {
            context: "browser_open_external".into(),
            message: format!("系统浏览器打开失败：{status}"),
        }),
        Err(e) => Err(AppError::Validation {
            context: "browser_open_external".into(),
            message: format!("系统浏览器打开失败：{e}"),
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_http_https() {
        assert!(validate_url("https://example.com").is_ok());
        assert!(validate_url("http://example.com:8080/path?q=1").is_ok());
    }

    #[test]
    fn rejects_non_http_schemes() {
        for bad in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,x",
        ] {
            assert!(validate_url(bad).is_err(), "{bad} should be rejected");
        }
    }

    #[test]
    fn rejects_garbage() {
        assert!(validate_url("not a url").is_err());
    }

    // ── 子 webview 铺底色（#2079）────────────────────────────

    #[test]
    fn app_bg_default_is_paper_and_roundtrips() {
        // 默认纸色 #f7f7f6（与 lib.rs setup 铺底一致）
        assert_eq!(app_bg_rgb_now(), (0xf7, 0xf7, 0xf6));
        set_app_bg_rgb(0x13, 0x13, 0x16);
        assert_eq!(app_bg_rgb_now(), (0x13, 0x13, 0x16));
        set_app_bg_rgb(0xf7, 0xf7, 0xf6);
    }

    // ── 休眠判定（BR-12）──────────────────────────────────────

    #[test]
    fn sleep_action_visible_or_dormant_is_none() {
        assert_eq!(sleep_action(0, 30, 24, false, false), SleepAction::None);
        assert_eq!(sleep_action(1, 30, 24, false, false), SleepAction::None);
        assert_eq!(sleep_action(99_999, 30, 24, false, true), SleepAction::None);
    }

    #[test]
    fn sleep_action_thresholds() {
        // 未超阈值（恰在阈值上仍算触发，>= 语义）
        assert_eq!(sleep_action(1_799, 30, 24, false, false), SleepAction::None);
        assert_eq!(
            sleep_action(1_800, 30, 24, false, false),
            SleepAction::Suspend
        );
        // 超阈值 A（30 分）未超 B：Suspend；已 suspended 则不重复
        assert_eq!(
            sleep_action(1_801, 30, 24, false, false),
            SleepAction::Suspend
        );
        assert_eq!(sleep_action(1_801, 30, 24, true, false), SleepAction::None);
        // 超阈值 B（24 时）：Destroy，suspended 与否无关
        assert_eq!(
            sleep_action(86_400, 30, 24, false, false),
            SleepAction::Destroy
        );
        assert_eq!(
            sleep_action(86_401, 30, 24, true, false),
            SleepAction::Destroy
        );
    }

    #[test]
    fn sleep_action_destroy_wins_over_suspend() {
        // 同时超 A 与 B：Destroy 优先
        assert_eq!(
            sleep_action(90_000, 30, 24, false, false),
            SleepAction::Destroy
        );
    }

    // ── 注入桥（design D1）───────────────────────────────────────

    fn bridge_url(t: &str, p_json: &str) -> url::Url {
        url::Url::parse(&format!(
            "biaoyue-bridge://msg?t={}&p={}",
            urlencode_component(t),
            urlencode_component(p_json)
        ))
        .unwrap()
    }

    /// 与 JS encodeURIComponent 对齐的最小编码（测试用，覆盖 JSON 常见字符）。
    fn urlencode_component(s: &str) -> String {
        let mut out = String::new();
        for b in s.as_bytes() {
            match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                    out.push(*b as char)
                }
                _ => out.push_str(&format!("%{b:02X}")),
            }
        }
        out
    }

    #[test]
    fn bridge_decode_valid_message() {
        let msg = decode_bridge_payload(&bridge_url("find", r#"{"action":"goto","index":3}"#))
            .expect("valid bridge message should decode");
        assert_eq!(msg.kind, "find");
        assert_eq!(msg.payload["action"], "goto");
        assert_eq!(msg.payload["index"], 3);
    }

    #[test]
    fn bridge_decode_rejects_wrong_scheme_or_host() {
        // 非白名单 scheme/host 返回 None：on_navigation 分支不命中，
        // 业务导航（http/https 等）不被桥拦截误伤。
        assert!(
            decode_bridge_payload(&url::Url::parse("https://example.com/x").unwrap()).is_none()
        );
        assert!(
            decode_bridge_payload(&url::Url::parse("biaoyue-bridge://evil?t=a&p=b").unwrap())
                .is_none()
        );
        assert!(
            decode_bridge_payload(&url::Url::parse("other-scheme://msg?t=a&p=b").unwrap())
                .is_none()
        );
    }

    #[test]
    fn bridge_decode_rejects_missing_or_empty_type() {
        let no_t = url::Url::parse("biaoyue-bridge://msg?p=%7B%7D").unwrap();
        assert!(decode_bridge_payload(&no_t).is_none());
        let empty_t = url::Url::parse("biaoyue-bridge://msg?t=&p=%7B%7D").unwrap();
        assert!(decode_bridge_payload(&empty_t).is_none());
    }

    #[test]
    fn bridge_decode_rejects_missing_payload() {
        let no_p = url::Url::parse("biaoyue-bridge://msg?t=find").unwrap();
        assert!(decode_bridge_payload(&no_p).is_none());
    }

    #[test]
    fn bridge_decode_rejects_invalid_json() {
        let bad = bridge_url("find", "{not-json");
        assert!(decode_bridge_payload(&bad).is_none());
    }

    #[test]
    fn bridge_decode_rejects_oversized_payload() {
        let big = "x".repeat(BRIDGE_PAYLOAD_MAX + 1);
        let url = url::Url::parse(&format!(
            "biaoyue-bridge://msg?t=find&p={}",
            urlencode_component(&format!(r#""{big}""#))
        ))
        .unwrap();
        assert!(decode_bridge_payload(&url).is_none());
    }

    #[test]
    fn bridge_decode_accepts_null_payload_and_unicode() {
        let msg = decode_bridge_payload(&bridge_url("context", "null"))
            .expect("null payload is a valid JSON value");
        assert_eq!(msg.kind, "context");
        assert_eq!(msg.payload, serde_json::Value::Null);
        let uni = decode_bridge_payload(&bridge_url("context", r#"{"text":"中文选区"}"#))
            .expect("unicode payload should survive percent round-trip");
        assert_eq!(uni.payload["text"], "中文选区");
    }

    #[test]
    fn find_eval_builds_valid_script() {
        let js = build_find_eval("find", Some("例")).unwrap();
        assert!(js.contains("__biaoyueFind.run('find'"));
        assert!(js.contains("例"));
        // 查询词含引号/反斜杠经 JSON 编码不破坏脚本
        let tricky = build_find_eval("find", Some(r#"a"b\c'"#)).unwrap();
        assert!(tricky.contains(r#"a\"b\\c'"#));
    }

    #[test]
    fn find_eval_goto_and_clear() {
        assert!(build_find_eval("goto", Some("3"))
            .unwrap()
            .contains("__biaoyueFind.run('goto',3)"));
        // 0 与非数字序号拒绝（goto 为 1 起始）
        assert!(build_find_eval("goto", Some("0")).is_none());
        assert!(build_find_eval("goto", Some("abc")).is_none());
        assert!(build_find_eval("clear", None)
            .unwrap()
            .contains("__biaoyueFind.run('clear')"));
    }

    #[test]
    fn find_eval_rejects_unknown_action() {
        assert!(build_find_eval("hack", None).is_none());
        assert!(build_find_eval("", None).is_none());
    }

    // ── 链接路由策略（BR-16）─────────────────────────────────────

    #[test]
    fn linkroute_dedupe_window_and_key() {
        // 键剥 query/fragment：统计参数变体同键去重
        assert_eq!(
            linkroute_key("https://a.com/x?from=ad&vd=1"),
            "https://a.com/x"
        );
        assert_eq!(linkroute_key("https://a.com/x#frag"), "https://a.com/x");
        let prev = ("https://a.com/x".to_string(), 1000u64);
        // 1.5s 窗口内同键去重；窗口外、不同键、无前值均放行
        assert!(!linkroute_should_emit(
            Some(&prev),
            "https://a.com/x?vd=2",
            2000
        ));
        assert!(linkroute_should_emit(
            Some(&prev),
            "https://a.com/x?vd=2",
            2600
        ));
        assert!(linkroute_should_emit(Some(&prev), "https://b.com/x", 1200));
        assert!(linkroute_should_emit(None, "https://a.com/x", 1000));
    }

    #[test]
    fn policy_defaults_to_new_tab() {
        assert!(policy_wants_new_tab(None));
        assert!(policy_wants_new_tab(Some("new-tab")));
        // 非法值（validate 拒写；手改文件场景）运行时回落默认。
        assert!(policy_wants_new_tab(Some("bogus")));
        assert!(!policy_wants_new_tab(Some("current-tab")));
    }

    #[test]
    fn linkroute_url_extract_and_reject() {
        let p = serde_json::json!({ "url": "https://example.com/x" });
        assert_eq!(linkroute_url(&p).as_deref(), Some("https://example.com/x"));
        assert!(linkroute_url(&serde_json::json!({ "url": "" })).is_none());
        assert!(linkroute_url(&serde_json::json!({ "other": 1 })).is_none());
        assert!(linkroute_url(&serde_json::json!(null)).is_none());
    }

    // ── favicon（BR-18）──────────────────────────────────────────

    #[test]
    fn favicon_host_normalizes_lowercase() {
        assert_eq!(
            favicon_host("https://Example.COM/a").as_deref(),
            Some("example.com")
        );
        assert_eq!(
            favicon_host("http://LOCALHOST:3000").as_deref(),
            Some("localhost")
        );
        assert!(favicon_host("bilibili").is_none());
        assert!(favicon_host("").is_none());
    }

    #[test]
    fn favicon_cache_key_whitelists_filename() {
        assert_eq!(favicon_cache_key("example.com"), "example.com");
        assert_eq!(favicon_cache_key("a_b-c.d"), "a_b-c.d");
        assert_eq!(favicon_cache_key("中文.com"), "__.com");
        assert_eq!(favicon_cache_key("x/y\\z"), "x_y_z");
    }

    #[test]
    fn favicon_mime_sniffing() {
        assert_eq!(
            sniff_image_mime(&[0x00, 0x00, 0x01, 0x00, 0x01]),
            Some("image/x-icon")
        );
        assert_eq!(
            sniff_image_mime(&[0x89, b'P', b'N', b'G', 0x0D]),
            Some("image/png")
        );
        assert_eq!(sniff_image_mime(b"GIF89a"), Some("image/gif"));
        assert_eq!(sniff_image_mime(b"<html>"), None);
        assert_eq!(sniff_image_mime(&[]), None);
    }

    #[test]
    fn favicon_data_url_caps_and_encodes() {
        let png = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A];
        let url = bytes_to_data_url(&png).expect("small png encodes");
        assert!(url.starts_with("data:image/png;base64,"));
        let big = vec![0x89u8; FAVICON_MAX_BYTES + 1];
        assert!(bytes_to_data_url(&big).is_none());
        assert!(bytes_to_data_url(b"<html>not an image</html>").is_none());
        assert!(bytes_to_data_url(&[]).is_none());
    }

    #[test]
    fn external_url_allows_mailto_and_rejects_dangerous() {
        assert!(validate_external_url("mailto:a@b.com").is_ok());
        assert!(validate_external_url("tel:+8612345678901").is_ok());
        assert!(validate_external_url("https://example.com").is_ok());
        assert!(validate_external_url("file:///etc/passwd").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("data:text/html,x").is_err());
    }

    // ── BrowserNavState ──────────────────────────────────────────

    fn nav_with(cur: &str, back: &[&str], forward: &[&str]) -> BrowserNavState {
        BrowserNavState {
            back: back.iter().map(|s| s.to_string()).collect(),
            cur: cur.to_string(),
            forward: forward.iter().map(|s| s.to_string()).collect(),
        }
    }

    #[test]
    fn record_initial_lands_cur_only() {
        let mut nav = BrowserNavState::default();
        nav.record("https://a.com");
        assert_eq!(nav.cur, "https://a.com");
        assert!(!nav.can_go_back());
        assert!(!nav.can_go_forward());
    }

    #[test]
    fn record_same_url_is_refresh_not_push() {
        let mut nav = nav_with("https://a.com", &[], &[]);
        nav.record("https://a.com");
        assert!(nav.back.is_empty());
        assert!(!nav.can_go_back());
    }

    #[test]
    fn record_new_page_truncates_forward() {
        let mut nav = nav_with("https://a.com", &["https://root.com"], &["https://b.com"]);
        nav.record("https://c.com");
        assert_eq!(nav.cur, "https://c.com");
        assert_eq!(nav.back, vec!["https://root.com", "https://a.com"]);
        assert!(nav.forward.is_empty());
        assert!(nav.can_go_back());
        assert!(!nav.can_go_forward());
    }

    #[test]
    fn back_forward_roundtrip() {
        let mut nav = nav_with("https://c.com", &["https://a.com", "https://b.com"], &[]);
        assert_eq!(nav.go_back().as_deref(), Some("https://b.com"));
        assert_eq!(nav.cur, "https://b.com");
        assert!(nav.can_go_forward());
        assert_eq!(nav.go_back().as_deref(), Some("https://a.com"));
        assert!(!nav.can_go_back());
        assert_eq!(nav.go_forward().as_deref(), Some("https://b.com"));
        assert_eq!(nav.go_forward().as_deref(), Some("https://c.com"));
        assert!(!nav.can_go_forward());
        assert!(nav.can_go_back());
    }

    #[test]
    fn back_on_empty_returns_none() {
        let mut nav = nav_with("https://a.com", &[], &[]);
        assert_eq!(nav.go_back(), None);
        assert_eq!(nav.go_forward(), None);
        assert_eq!(nav.cur, "https://a.com");
    }

    // ── 同文档 History API（#2806）───────────────────────────────

    #[test]
    fn history_push_records_spa_route_and_enables_back() {
        let mut nav = nav_with("https://www.bilibili.com/", &[], &[]);
        let old = apply_history_event(&mut nav, "push", "https://www.bilibili.com/video/BV1");
        assert_eq!(old, "https://www.bilibili.com/");
        assert_eq!(nav.cur, "https://www.bilibili.com/video/BV1");
        assert!(nav.can_go_back());
        assert!(!nav.can_go_forward());
        // 后退重放目标为单页内上一 URL。
        assert_eq!(nav.go_back().as_deref(), Some("https://www.bilibili.com/"));
        assert!(nav.can_go_forward());
    }

    #[test]
    fn history_replace_keeps_back_and_forward() {
        let mut nav = nav_with("https://a.com/x", &["https://a.com/"], &["https://a.com/z"]);
        apply_history_event(&mut nav, "replace", "https://a.com/y");
        assert_eq!(nav.cur, "https://a.com/y");
        assert_eq!(nav.back, vec!["https://a.com/"]);
        assert_eq!(nav.forward, vec!["https://a.com/z"]);
    }

    #[test]
    fn history_pop_syncs_stack_direction() {
        let mut nav = nav_with(
            "https://a.com/c",
            &["https://a.com/a", "https://a.com/b"],
            &["https://a.com/d"],
        );
        apply_history_event(&mut nav, "pop", "https://a.com/b");
        assert_eq!(nav.cur, "https://a.com/b");
        assert_eq!(nav.forward, vec!["https://a.com/d", "https://a.com/c"]);
        apply_history_event(&mut nav, "pop", "https://a.com/c");
        assert_eq!(nav.cur, "https://a.com/c");
        assert_eq!(nav.back, vec!["https://a.com/a", "https://a.com/b"]);
        // 不在栈内的 pop：只更新 cur。
        apply_history_event(&mut nav, "pop", "https://a.com/other");
        assert_eq!(nav.cur, "https://a.com/other");
        assert_eq!(nav.back, vec!["https://a.com/a", "https://a.com/b"]);
    }

    #[test]
    fn finish_replay_preserves_back_forward_on_url_redirect() {
        let mut nav = nav_with(
            "https://a.com/b",
            &["https://a.com/a"],
            &["https://a.com/c"],
        );
        nav.finish_replay("https://a.com/b/");
        assert_eq!(nav.cur, "https://a.com/b/");
        assert_eq!(nav.back, vec!["https://a.com/a"]);
        assert_eq!(nav.forward, vec!["https://a.com/c"]);
        assert!(nav.can_go_back());
        assert!(nav.can_go_forward());
        assert_eq!(nav.go_back().as_deref(), Some("https://a.com/a"));
        assert_eq!(nav.go_forward().as_deref(), Some("https://a.com/b/"));
        assert_eq!(nav.go_forward().as_deref(), Some("https://a.com/c"));
    }

    #[test]
    fn multi_step_back_forward_survives_redirect_on_replay() {
        let mut nav = BrowserNavState::default();
        nav.record("https://a.com/a");
        nav.record("https://a.com/b");
        nav.record("https://a.com/c");
        assert_eq!(nav.go_back().as_deref(), Some("https://a.com/b"));
        nav.finish_replay("https://a.com/b/");
        assert_eq!(nav.back, vec!["https://a.com/a"]);
        assert_eq!(nav.forward, vec!["https://a.com/c"]);
        assert!(nav.can_go_back());
        assert!(nav.can_go_forward());
        assert_eq!(nav.go_forward().as_deref(), Some("https://a.com/c"));
        nav.finish_replay("https://a.com/c/");
        assert_eq!(nav.back, vec!["https://a.com/a", "https://a.com/b/"]);
        assert!(!nav.can_go_forward());
        assert_eq!(nav.go_back().as_deref(), Some("https://a.com/b/"));
        assert_eq!(nav.go_back().as_deref(), Some("https://a.com/a"));
    }

    #[test]
    fn finish_replay_same_url_keeps_stack() {
        let mut nav = nav_with(
            "https://a.com/b",
            &["https://a.com/a"],
            &["https://a.com/c"],
        );
        nav.finish_replay("https://a.com/b");
        assert_eq!(nav.back, vec!["https://a.com/a"]);
        assert_eq!(nav.forward, vec!["https://a.com/c"]);
        assert!(nav.cur == "https://a.com/b");
    }

    #[test]
    fn effective_history_kind_downgrades_push_while_replaying() {
        assert_eq!(effective_history_kind(true, "push"), "replace");
        assert_eq!(effective_history_kind(true, "replace"), "replace");
        assert_eq!(effective_history_kind(true, "pop"), "pop");
        assert_eq!(effective_history_kind(false, "push"), "push");
    }

    #[test]
    fn parse_history_event_filters_non_http_and_normalizes_kind() {
        let ok = parse_history_event(&serde_json::json!({
            "url": "https://www.bilibili.com/video/BV1",
            "kind": "push",
            "title": "视频"
        }))
        .expect("valid http(s) history event");
        assert_eq!(ok.kind, "push");
        assert_eq!(ok.title, "视频");
        let unknown = parse_history_event(&serde_json::json!({
            "url": "https://a.com/",
            "kind": "bogus"
        }))
        .unwrap();
        assert_eq!(unknown.kind, "push");
        assert!(parse_history_event(&serde_json::json!({
            "url": "javascript:alert(1)",
            "kind": "push"
        }))
        .is_none());
        assert!(parse_history_event(&serde_json::json!({ "kind": "push" })).is_none());
    }

    // ── 只读提取桥（browser-agent-evidence-6a 1.1）──────────────

    #[test]
    fn extract_decode_payload_preserves_request_id() {
        let msg = decode_bridge_payload(&bridge_url(
            "extract",
            r#"{"requestId":"extract-7","ok":true,"mode":"selection","text":"中文选区","rect":{"x":1,"y":2,"w":3,"h":4},"title":"标题","url":"https://example.com/a","gaps":[]}"#,
        ))
        .expect("extract bridge message should decode");
        assert_eq!(msg.kind, "extract");
        assert_eq!(
            extract_request_id(&msg.payload).as_deref(),
            Some("extract-7")
        );
        assert_eq!(msg.payload["ok"], true);
        assert_eq!(msg.payload["mode"], "selection");
        assert_eq!(msg.payload["text"], "中文选区");
        assert_eq!(msg.payload["rect"]["x"], 1);
    }

    #[test]
    fn extract_request_id_rejects_missing_or_empty() {
        assert!(extract_request_id(&serde_json::json!({})).is_none());
        assert!(extract_request_id(&serde_json::json!({ "requestId": "" })).is_none());
        assert!(extract_request_id(&serde_json::json!({ "requestId": 3 })).is_none());
        assert_eq!(
            extract_request_id(&serde_json::json!({ "requestId": "extract-1" })).as_deref(),
            Some("extract-1")
        );
    }

    #[test]
    fn extract_mode_whitelist_accepts_two_and_rejects_unknown() {
        assert!(validate_extract_mode("selection").is_ok());
        assert!(validate_extract_mode("page").is_ok());
        for bad in ["source", "", "SELECTION", "page "] {
            let err = validate_extract_mode(bad).expect_err("unknown mode must be rejected");
            match err {
                AppError::Validation { context, message } => {
                    assert_eq!(context, "browser_extract");
                    assert!(message.contains("不支持的提取模式"), "message={message}");
                }
                other => panic!("expected Validation error, got {other:?}"),
            }
        }
    }

    #[test]
    fn extract_eval_escapes_mode_and_request_id() {
        let js = build_extract_eval(
            "selection",
            r#"id"quote\slash"#,
            0,
            EXTRACT_PAGE_DEFAULT_LIMIT,
        );
        assert!(js.contains("window.__biaoyueExtract"));
        assert!(js.contains("__biaoyueExtract.run(m,id,opts)"));
        assert!(js.contains("extractor_unavailable"));
        assert!(js.contains(r#"var m="selection";"#));
        // JSON 编码后的 requestId 保留转义，不破坏脚本字符串
        assert!(js.contains(r#"var id="id\"quote\\slash";"#));
    }

    #[test]
    fn extract_eval_page_透传窗口_offset_limit() {
        let js = build_extract_eval("page", "extract-1", 10, 5);
        assert!(js.contains(r#""offset":10"#), "got {js}");
        assert!(js.contains(r#""limit":5"#), "got {js}");
        assert!(js.contains("window.__biaoyueExtract.run"), "got {js}");
    }

    #[test]
    fn extract_js_含窗口切片与分页字段() {
        for key in ["totalBlocks", "windowBlocks", "returned"] {
            assert!(EXTRACT_JS.contains(key), "EXTRACT_JS 缺 {key}");
        }
        assert!(EXTRACT_JS.contains("function run(mode, requestId, opts)"));
        assert!(EXTRACT_JS.contains("extractPage(id, o)"));
    }

    #[test]
    fn page_window_默认与钳制() {
        assert_eq!(page_window(None, None), (0, 12));
        assert_eq!(page_window(Some(10), Some(99)), (10, 12));
        assert_eq!(page_window(Some(10), Some(0)), (10, 1));
        assert_eq!(page_window(Some(3), Some(5)), (3, 5));
    }

    #[test]
    fn focus_js_含点击上报与节流() {
        assert!(FOCUS_JS.contains("window.top !== window"));
        assert!(FOCUS_JS.contains("post('focus'"));
        assert!(FOCUS_JS.contains("addEventListener('mousedown'"));
        assert!(FOCUS_JS.contains("now - last < 300"));
    }

    #[test]
    fn clamp_zoom_范围与非法值() {
        assert_eq!(clamp_zoom(0.1), BROWSER_ZOOM_MIN);
        assert_eq!(clamp_zoom(9.0), BROWSER_ZOOM_MAX);
        assert_eq!(clamp_zoom(f64::NAN), BROWSER_ZOOM_DEFAULT);
        assert_eq!(clamp_zoom(f64::INFINITY), BROWSER_ZOOM_DEFAULT);
        assert_eq!(clamp_zoom(1.25), 1.25);
    }

    #[test]
    fn browser_set_zoom_未知页签返回校验错误() {
        let err =
            browser_set_zoom("missing-tab-3401".into(), 1.5).expect_err("未知页签应返回校验错误");
        match err {
            AppError::Validation { context, message } => {
                assert_eq!(context, "browser_set_zoom");
                assert!(message.contains("未知浏览器页签"), "message={message}");
            }
            other => panic!("expected Validation error, got {other:?}"),
        }
    }

    #[test]
    fn selection_fallback_payload_同URL才兜底() {
        let guest = serde_json::json!({
            "requestId": "extract-1", "ok": false, "error": "empty_selection",
            "url": "https://e.com/a", "title": "页"
        });
        let cached = serde_json::json!({
            "text": "选中的文字", "rect": {"x": 1, "y": 2, "w": 3, "h": 4},
            "title": "页", "url": "https://e.com/a"
        });
        let got =
            selection_fallback_payload("extract-1", &guest, Some(&cached)).expect("同 URL 应兜底");
        assert_eq!(got["ok"], true);
        assert_eq!(got["mode"], "selection");
        assert_eq!(got["text"], "选中的文字");
        assert_eq!(got["rect"]["x"], 1);
        assert!(got["gaps"][0].as_str().unwrap().contains("最近一次选区"));

        let other_url = serde_json::json!({"text": "选中的文字", "url": "https://e.com/b"});
        assert!(selection_fallback_payload("extract-1", &guest, Some(&other_url)).is_none());
        let ok_guest =
            serde_json::json!({"ok": true, "text": "实时选区", "url": "https://e.com/a"});
        assert!(selection_fallback_payload("extract-1", &ok_guest, Some(&cached)).is_none());
        assert!(selection_fallback_payload("extract-1", &guest, None).is_none());
        let empty = serde_json::json!({"text": "  ", "url": "https://e.com/a"});
        assert!(selection_fallback_payload("extract-1", &guest, Some(&empty)).is_none());
    }

    #[test]
    fn extract_request_ids_are_unique() {
        let a = next_extract_request_id();
        let b = next_extract_request_id();
        assert_ne!(a, b);
        assert!(a.starts_with("extract-"));
    }

    #[test]
    fn extract_pending_routes_by_request_id() {
        let rid = "test-extract-route-1";
        let (tx, mut rx) = tokio::sync::oneshot::channel::<serde_json::Value>();
        extract_pending()
            .lock()
            .unwrap()
            .insert(rid.to_string(), tx);
        let payload = serde_json::json!({ "requestId": rid, "ok": true, "mode": "page" });
        assert!(complete_extract(rid, payload.clone()));
        assert_eq!(rx.try_recv().unwrap(), payload);
        assert!(!complete_extract(rid, payload));
        assert!(!complete_extract(
            "test-extract-unknown",
            serde_json::json!({})
        ));
    }

    #[test]
    fn fit_extract_payload_small_payload_unchanged() {
        let payload = serde_json::json!({
            "mode": "selection",
            "title": "标题",
            "url": "https://example.com/a",
            "text": "选区文本",
            "rect": { "x": 1, "y": 2, "w": 3, "h": 4 },
            "gaps": []
        });
        let fitted = fit_extract_payload(payload.clone(), BRIDGE_PAYLOAD_MAX);
        assert_eq!(fitted, payload);
    }

    #[test]
    fn fit_extract_payload_truncates_large_text_to_limit() {
        let big = "中文前缀".repeat(8000);
        let payload = serde_json::json!({
            "mode": "selection",
            "title": "标题",
            "url": "https://example.com/a",
            "text": big,
            "rect": { "x": 0, "y": 0, "w": 10, "h": 20 },
            "gaps": []
        });
        assert!(json_byte_len(&payload) > BRIDGE_PAYLOAD_MAX);
        let fitted = fit_extract_payload(payload, BRIDGE_PAYLOAD_MAX);
        assert!(json_byte_len(&fitted) <= BRIDGE_PAYLOAD_MAX);
        let gaps = fitted["gaps"].as_array().expect("gaps array");
        assert!(
            gaps.iter().any(|g| g
                .as_str()
                .map(|s| s.starts_with("truncated"))
                .unwrap_or(false)),
            "gaps={gaps:?}"
        );
        let text = fitted["text"].as_str().unwrap();
        assert!(text.starts_with("中文前缀"));
        assert!(text.ends_with(crate::evidence::TRUNCATION_MARKER));
    }

    #[test]
    fn fit_extract_payload_truncates_large_blocks_to_limit() {
        let blocks: Vec<serde_json::Value> = (1..=40)
            .map(|i| {
                serde_json::json!({
                    "id": format!("b-{i}"),
                    "kind": "paragraph",
                    "text": "段落内容".repeat(600),
                    "headingPath": ["很长的标题路径".repeat(20)]
                })
            })
            .collect();
        let payload = serde_json::json!({
            "mode": "page",
            "title": "长文",
            "url": "https://example.com/long",
            "blocks": blocks,
            "quality": 0.42,
            "gaps": ["iframe: 1 个 iframe 内容未提取"]
        });
        assert!(json_byte_len(&payload) > BRIDGE_PAYLOAD_MAX);
        let fitted = fit_extract_payload(payload, BRIDGE_PAYLOAD_MAX);
        assert!(json_byte_len(&fitted) <= BRIDGE_PAYLOAD_MAX);
        let gaps = fitted["gaps"].as_array().expect("gaps array");
        assert!(gaps.iter().any(|g| g
            .as_str()
            .map(|s| s.starts_with("truncated"))
            .unwrap_or(false)));
        assert!(gaps
            .iter()
            .any(|g| g.as_str() == Some("iframe: 1 个 iframe 内容未提取")));
        // 截断后仍保留头部块并维持 b-<n> 形状
        let kept = fitted["blocks"].as_array().unwrap();
        assert!(!kept.is_empty());
        assert_eq!(kept[0]["id"], "b-1");
    }

    #[test]
    fn fit_extract_payload_preserves_utf8_boundaries() {
        let payload = serde_json::json!({
            "mode": "page",
            "title": "边界",
            "url": "https://example.com/utf8",
            "blocks": [{ "id": "b-1", "kind": "paragraph", "text": "汉字".repeat(12000) }],
            "quality": 0.5,
            "gaps": []
        });
        let fitted = fit_extract_payload(payload, BRIDGE_PAYLOAD_MAX);
        assert!(json_byte_len(&fitted) <= BRIDGE_PAYLOAD_MAX);
        let text = fitted["blocks"][0]["text"].as_str().unwrap();
        assert!(text.starts_with("汉字"));
        assert!(text.ends_with(crate::evidence::TRUNCATION_MARKER));
    }

    #[test]
    fn fit_extract_payload_adds_gap_when_missing() {
        let payload = serde_json::json!({
            "mode": "selection",
            "text": "x".repeat(70000),
            "title": "t",
            "url": "https://example.com"
        });
        let fitted = fit_extract_payload(payload, BRIDGE_PAYLOAD_MAX);
        assert!(json_byte_len(&fitted) <= BRIDGE_PAYLOAD_MAX);
        let gaps = fitted["gaps"].as_array().expect("gaps created");
        assert!(gaps.iter().any(|g| g
            .as_str()
            .map(|s| s.starts_with("truncated"))
            .unwrap_or(false)));
    }

    #[test]
    fn fit_extract_payload_恰好上限不变_超一字节截断() {
        let base = serde_json::json!({
            "mode": "selection",
            "title": "t",
            "url": "https://example.com",
            "text": "",
            "gaps": []
        });
        let pad = BRIDGE_PAYLOAD_MAX - json_byte_len(&base);
        let mut payload = base;
        payload["text"] = serde_json::Value::String("a".repeat(pad));
        assert_eq!(json_byte_len(&payload), BRIDGE_PAYLOAD_MAX, "须恰为上限");
        let fitted = fit_extract_payload(payload.clone(), BRIDGE_PAYLOAD_MAX);
        assert_eq!(fitted, payload, "恰好上限须原样返回");

        payload["text"] = serde_json::Value::String("b".repeat(pad + 1));
        assert_eq!(json_byte_len(&payload), BRIDGE_PAYLOAD_MAX + 1);
        let fitted = fit_extract_payload(payload, BRIDGE_PAYLOAD_MAX);
        assert!(json_byte_len(&fitted) <= BRIDGE_PAYLOAD_MAX);
        let gaps = fitted["gaps"].as_array().unwrap();
        assert!(gaps.iter().any(|g| g
            .as_str()
            .map(|s| s.starts_with("truncated"))
            .unwrap_or(false)));
    }

    #[test]
    fn extract_js_与_selection_js_不含越权能力() {
        for (name, js) in [("EXTRACT_JS", EXTRACT_JS), ("SELECTION_JS", SELECTION_JS)] {
            for forbidden in [
                "cookie",
                "localStorage",
                "sessionStorage",
                "indexedDB",
                "keyring",
                "navigator.clipboard",
                "fetch(",
                "XMLHttpRequest",
                "window.open",
                ".click(",
                "dispatchEvent",
                "window.location.href =",
            ] {
                assert!(
                    !js.contains(forbidden),
                    "{name} 不得含越权能力 `{forbidden}`"
                );
            }
        }
        assert_eq!(BRIDGE_PAYLOAD_MAX, 64 * 1024, "负载上限须为 64KB");
    }

    #[test]
    fn extract_js_跳过表单与脚本且不读取表单值() {
        assert!(!EXTRACT_JS.contains("document.forms"), "不得读取表单");
        for tag in ["SCRIPT", "STYLE", "FORM", "INPUT", "SELECT", "TEXTAREA"] {
            assert!(
                EXTRACT_JS.contains(&format!("{tag}: 1")),
                "SKIP_TAGS 须含 {tag}"
            );
        }
    }

    #[test]
    fn bridge_js_仅定义_post_不读取宿主数据() {
        assert!(BRIDGE_JS.contains("__biaoyueBridge"));
        assert!(BRIDGE_JS.contains("post: function"));
        for forbidden in [
            "cookie",
            "localStorage",
            "sessionStorage",
            "indexedDB",
            "keyring",
        ] {
            assert!(
                !BRIDGE_JS.contains(forbidden),
                "BRIDGE_JS 不得含 {forbidden}"
            );
        }
    }

    #[test]
    fn selection_js_含最近选区缓存与失焦保留() {
        assert!(SELECTION_JS.contains("__biaoyueLastSelection"));
        assert!(SELECTION_JS.contains("document.hasFocus"));
        assert!(SELECTION_JS.contains("!focused && lastNonEmpty"));
        assert!(SELECTION_JS.contains("addEventListener('blur'"));
        assert!(SELECTION_JS.contains("addEventListener('focus'"));
    }

    #[test]
    fn selection_js_失焦恢复选区_range() {
        assert!(SELECTION_JS.contains("savedRange"));
        assert!(SELECTION_JS.contains("restoring"));
        assert!(SELECTION_JS.contains("addRange(savedRange)"));
        assert!(SELECTION_JS.contains("cloneRange"));
        assert!(SELECTION_JS.contains("if (restoring) return;"));
        assert!(SELECTION_JS.contains("s2.removeAllRanges()"));
    }

    #[test]
    fn extract_js_选区兜底最近选区() {
        assert!(EXTRACT_JS.contains("__biaoyueLastSelection"));
        assert!(EXTRACT_JS.contains("使用最近一次选区"));
        assert!(EXTRACT_JS.contains("error: 'empty_selection'"));
    }

    #[test]
    fn selection_hook_仅主框架且经注入桥回传_防抖去重与截断() {
        assert!(SELECTION_JS.contains("window.top !== window"));
        assert!(SELECTION_JS.contains("setTimeout(flush, 120)"));
        for ev in ["selectionchange", "mouseup", "keyup"] {
            assert!(SELECTION_JS.contains(ev), "缺少事件监听 {ev}");
        }
        assert!(SELECTION_JS.contains("post('selection'"));
        for key in ["text:", "rect:", "title:", "url:"] {
            assert!(SELECTION_JS.contains(key), "缺少负载键 {key}");
        }
        assert!(SELECTION_JS.contains("res.text ? res.rect : null"));
        assert!(SELECTION_JS.contains("res.text === lastText && url === lastUrl"));
        assert!(SELECTION_JS.contains("PAYLOAD_LIMIT = 60000"));
        assert!(SELECTION_JS.contains("TRUNCATED_MARKER"));
    }
    #[test]
    fn action_js_受控动作且不读取凭据与网络() {
        assert!(ACTION_JS.contains("window.__biaoyueAction"));
        assert!(ACTION_JS.contains("post('action'"));
        for op in ["'probe'", "'click'", "'type'", "'scroll'", "'find'"] {
            assert!(ACTION_JS.contains(op), "缺动作分支 {op}");
        }
        assert!(ACTION_JS.contains("FALLBACK_SCROLL = 600"));
        assert!(ACTION_JS.contains("MAX_SCROLL = 2000"));
        assert!(
            ACTION_JS
                .contains("MAX_SCROLL = 2000;\n    if (amount > MAX_SCROLL) amount = MAX_SCROLL;")
                || ACTION_JS.contains("amount = MAX_SCROLL")
        );
        for forbidden in [
            "cookie",
            "localStorage",
            "sessionStorage",
            "indexedDB",
            "keyring",
            "navigator.clipboard",
            "fetch(",
            "XMLHttpRequest",
            "window.open",
            "window.location.href =",
        ] {
            assert!(
                !ACTION_JS.contains(forbidden),
                "ACTION_JS 不得含越权能力 `{forbidden}`"
            );
        }
        assert_eq!(ACTION_TIMEOUT_SECS, 5);
    }

    #[test]
    fn build_action_eval_转义参数并回传_action_消息() {
        let js = build_action_eval("click", "action-7", &serde_json::json!({"selector":"#buy"}));
        assert!(js.contains("var o=\"click\""));
        assert!(js.contains("var id=\"action-7\""));
        assert!(js.contains("__biaoyueAction"));
        assert!(js.contains("post('action'"));
        let bad = build_action_eval("x\"y", "id", &serde_json::json!({"a":"b\"c"}));
        assert!(bad.contains("\\\""));
    }

    #[test]
    fn validate_action_op_仅允许五项() {
        for op in ["probe", "click", "type", "scroll", "find"] {
            assert!(validate_action_op(op).is_ok(), "{op}");
        }
        for op in ["download", "navigate", "cookie", "eval", ""] {
            assert!(validate_action_op(op).is_err(), "{op} 应被拒");
        }
        assert_eq!(next_action_request_id(), "action-1");
    }
}
