//! 方案 A「层级下沉」：把浏览器子 webview 反转到主 webview 之下，
//! 主窗口透明化，DOM 弹层（信息窗/菜单/建议下拉）天然显示在网页之上。
//!
//! 三件套：
//! 1. 层级反转：子 webview 摘下后插到主 webview 之下（NSWindowBelow = -1）。
//! 2. 透明链：NSWindow opaque=false + clearColor、主 webview drawsBackground
//!    KVC 关闭、DOM 侧 html/body/.app-root 透明（index.html sink-probe class）。
//! 3. hitTest 挖除：WKWebView hitTest: swizzle——主 webview 在已下沉页签
//!    bounds 内返回 nil，指针穿透到下层子 webview；弹层打开期间整个挖除
//!    失效（主 webview 接管指针），保证弹层可交互（browser_probe_popups）。
//!
//! 经验沉淀（backup/pre-sink-rollback 分支取证）：
//! - sink_core 不得访问 registry()——调用方（browser_set_bounds/show/hide）
//!   持有该锁，Mutex 不可重入，重入即死锁（会话恢复「始终加载中」）。
//! - NSWindowBelow 枚举值是 -1 而非 2（传 2 触发 AppKit 断言崩溃）。
//! - 下沉态按 tabId 集合跟踪（备份分支用单一 bool，多页签/幂等短路会漏反转）。
//! - 恢复只还原 opaque；drawsBackground 保持关闭由 DOM 背景兜底
//!   （backup 分支真机验证过该组合）。

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::OnceLock;

#[cfg(target_os = "macos")]
use cocoa::base::{id, nil};
#[cfg(target_os = "macos")]
use objc::sel;
#[cfg(target_os = "macos")]
use objc::sel_impl;
use tauri::AppHandle;
use tauri::Manager;
use tauri::Webview;
use tauri::Wry;

use crate::commands::browser_cmd::webview_of;
use crate::errors::AppError;

/// 挖除区登记表：tabId → 视口 rect（逻辑像素，主 webview 本地坐标）。
/// browser_set_bounds 时更新、browser_close 时移除；hitTest 挖除判断用。
pub type CutoutRect = (f64, f64, f64, f64);

fn cutouts() -> &'static Mutex<HashMap<String, CutoutRect>> {
    static REG: OnceLock<Mutex<HashMap<String, CutoutRect>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 已下沉页签集合（tabId）。透明化只在集合从空变非空时开启、清空时恢复，
/// 多页签并存时只做一次层级透明切换。
fn sunk_tabs() -> &'static Mutex<HashMap<String, ()>> {
    static REG: OnceLock<Mutex<HashMap<String, ()>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 弹层豁免源登记：source → open。任一弹层打开时 hitTest 挖除整体失效
/// （主 webview 接管指针，弹层可交互；弹层关闭后网页恢复直连）。
fn popup_sources() -> &'static Mutex<HashMap<String, bool>> {
    static REG: OnceLock<Mutex<HashMap<String, bool>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 区域豁免登记表：source → rect（视口逻辑坐标）。悬浮于内容区之上的
/// 常驻 DOM 浮层（状态栏/主题菜单/宽度面板等）覆盖区的指针不挖除，
/// 主 webview 接管——全局失效式豁免（popup_sources）会让网页在浮层
/// 打开期间整体不可点，不适合常驻浮层（晨测：状态栏图标/菜单项点不动）。
fn exempt_rects() -> &'static Mutex<HashMap<String, CutoutRect>> {
    static REG: OnceLock<Mutex<HashMap<String, CutoutRect>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 主 webview NSView 指针（swizzle 里按指针识别主 webview）。
#[cfg(target_os = "macos")]
fn main_wk_ptr() -> &'static Mutex<usize> {
    static REG: OnceLock<Mutex<usize>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(0))
}

/// 弹层挖除区登记（browser_set_bounds 内调用）。
pub fn record_cutout(tab_id: &str, rect: Option<CutoutRect>) {
    let mut map = cutouts().lock().unwrap();
    match rect {
        Some(r) => {
            map.insert(tab_id.to_string(), r);
        }
        None => {
            map.remove(tab_id);
        }
    }
}

/// hitTest 挖除判断（纯函数，可测）：point 落在某个**当前已下沉**页签的
/// bounds 内才算挖除。cutouts 会保留隐藏页签的最近一次 bounds；若按全体
/// cutout 判断，只要还有一个页面在下沉（例如另一窗格的浏览器页签），已隐藏
/// 页签留下的旧挖除区仍会拦掉主 webview 命中（切回文档页签后点击/拖动失灵）。
fn in_cutout_with(
    point: (f64, f64),
    sunk: &HashMap<String, ()>,
    map: &HashMap<String, CutoutRect>,
) -> bool {
    sunk.keys().any(|tab| match map.get(tab) {
        Some((x, y, w, h)) => {
            point.0 >= *x && point.0 <= x + w && point.1 >= *y && point.1 <= y + h
        }
        None => false,
    })
}
#[cfg(target_os = "macos")]
fn in_cutout(point: (f64, f64)) -> bool {
    let sunk = sunk_tabs().lock().unwrap();
    if sunk.is_empty() {
        return false;
    }
    let map = cutouts().lock().unwrap();
    in_cutout_with(point, &sunk, &map)
}

/// 弹层豁免：任一弹层打开返回 true。
#[cfg(target_os = "macos")]
fn any_popup_open() -> bool {
    popup_sources().lock().unwrap().values().any(|v| *v)
}

/// 区域豁免：point 落在任一登记 rect 内返回 true（该点不挖除）。
#[cfg(target_os = "macos")]
fn in_exempt_rect(point: (f64, f64)) -> bool {
    exempt_rects()
        .lock()
        .unwrap()
        .values()
        .any(|(x, y, w, h)| point.0 >= *x && point.0 <= x + w && point.1 >= *y && point.1 <= y + h)
}

/// 一次性 swizzle：WKWebView 的 hitTest: 换为探针版。原实现挂到
/// bry_probeHitTest: 供回退调用。
#[cfg(target_os = "macos")]
unsafe fn swizzle_once() {
    use objc::class;
    use objc::runtime::Class;
    use objc::runtime::Imp;
    use objc::runtime::Method;
    use objc::runtime::Object;

    extern "C" fn probe_hit_test(
        this: *mut Object,
        _cmd: objc::runtime::Sel,
        point: core_graphics::geometry::CGPoint,
    ) -> *mut Object {
        unsafe {
            use core_graphics::geometry::CGPoint;
            use core_graphics::geometry::CGRect;

            // 仅主 webview 挖除（按指针识别）；子 webview 自身不受影响。
            let marked = *main_wk_ptr().lock().unwrap();
            let is_main = marked != 0 && (this as usize) == marked;
            if is_main && !sunk_tabs().lock().unwrap().is_empty() && !any_popup_open() {
                // hitTest: 的 point 在 superview 坐标系（左下原点）；挖除区
                // rect 是视口左上原点坐标（getBoundingClientRect，与
                // browser_set_bounds 同参照系）。先转本地坐标再归一到左上
                // 原点——晨测实证：直接比 point 会把挖除区 y 轴镜像到窗口
                // 顶部，地址栏点击穿透死掉、网页反而不挖。
                let superview: id = objc::msg_send![this, superview];
                let local: CGPoint = if superview != nil {
                    objc::msg_send![this, convertPoint: point fromView: superview]
                } else {
                    point
                };
                let bounds: CGRect = objc::msg_send![this, bounds];
                let flipped: bool = objc::msg_send![this, isFlipped];
                let y = if flipped {
                    local.y
                } else {
                    bounds.size.height - local.y
                };
                // 区域豁免优先于挖除：状态栏/主题菜单等 DOM 浮层覆盖区的
                // 指针留给主 webview（晨测：菜单项点不动）。
                if in_cutout((local.x, y)) && !in_exempt_rect((local.x, y)) {
                    return nil;
                }
            }
            let result: *mut Object = objc::msg_send![this, bry_probeHitTest: point];
            result
        }
    }

    extern "C" {
        fn class_getInstanceMethod(cls: *const Class, sel: objc::runtime::Sel) -> *mut Method;
        fn class_addMethod(
            cls: *const Class,
            sel: objc::runtime::Sel,
            imp: Imp,
            types: *const std::os::raw::c_char,
        ) -> bool;
    }
    let cls = class!(WKWebView) as *const Class as *mut Class;
    let sel_hit = sel!(hitTest:);
    let method: *mut Method = class_getInstanceMethod(cls as *const Class, sel_hit);
    if method.is_null() {
        return;
    }
    let orig_imp: Imp = objc::runtime::method_getImplementation(method);
    #[cfg(debug_assertions)]
    eprintln!("[sink] swizzle: orig imp acquired");
    // 原实现挂到 bry_probeHitTest:（若已加过则跳过，防重复 swizzle）
    let sel_orig = sel!(bry_probeHitTest:);
    let responded: bool = objc::msg_send![cls as id, instancesRespondToSelector: sel_orig];
    if !responded {
        let ok = class_addMethod(
            cls as *const Class,
            sel_orig,
            orig_imp,
            c"@@:{CGPoint=dd}".as_ptr() as *const std::os::raw::c_char,
        );
        #[cfg(debug_assertions)]
        eprintln!("[sink] swizzle: addMethod ok={ok}");
        if !ok {
            return;
        }
    }
    // hitTest: 的 IMP 换成探针版
    let new_imp: Imp = std::mem::transmute(
        probe_hit_test
            as extern "C" fn(
                *mut Object,
                objc::runtime::Sel,
                core_graphics::geometry::CGPoint,
            ) -> *mut Object,
    );
    objc::runtime::method_setImplementation(method, new_imp);
    #[cfg(debug_assertions)]
    eprintln!("[sink] swizzle: hitTest replaced");
}

/// 主 webview NSView 指针（with_webview 内部自行派发，须在主线程闭包外
/// 调用——在主线程闭包内等它会死锁）。
#[cfg(target_os = "macos")]
fn main_wk_ptr_of(app: &AppHandle<Wry>) -> Result<usize, AppError> {
    let main_webview = app
        .get_webview("main")
        .ok_or_else(|| AppError::Validation {
            context: "browser_sink".into(),
            message: "主窗口 webview 不存在".into(),
        })?;
    let (tx, rx) = std::sync::mpsc::channel::<usize>();
    main_webview
        .with_webview(move |platform| {
            let _ = tx.send(platform.inner() as usize);
        })
        .map_err(|e| AppError::Validation {
            context: "browser_sink".into(),
            message: format!("主 webview 访问失败：{e}"),
        })?;
    let ptr = rx.recv().map_err(|e| AppError::Validation {
        context: "browser_sink".into(),
        message: format!("主 webview 指针获取失败：{e}"),
    })?;
    if ptr == 0 {
        return Err(AppError::Validation {
            context: "browser_sink".into(),
            message: "主 webview NSView 为空".into(),
        });
    }
    Ok(ptr)
}

/// 下沉核心。enable 缺省时按当前是否已下沉取反（toggle 兼容）。
///
/// 幂等：按 tabId 集合判断，重复调用短路（set_bounds 高频触发，重复层级
/// 操作会引发 AppKit 事件震荡）。透明三件套只在集合空↔非空切换时执行。
/// 注意：本函数不得访问 registry()——调用方持有该锁，重入即死锁。
pub fn sink_core(
    app: &AppHandle<Wry>,
    tab_id: &str,
    child_webview: Webview<Wry>,
    enable: Option<bool>,
) -> Result<bool, AppError> {
    let tab_id = tab_id.to_string();

    // 诊断：枚举所有 webview 窗口 label（主窗口 label 并非假定值时可见）
    #[cfg(debug_assertions)]
    {
        let labels: Vec<String> = app
            .webview_windows()
            .keys()
            .map(|k| k.to_string())
            .collect();
        eprintln!(
            "[sink] invoked tab={} enable={:?} windows={:?}",
            tab_id, enable, labels
        );
    }
    app.get_window("main").ok_or_else(|| AppError::Validation {
        context: "browser_sink".into(),
        message: "主窗口不存在".into(),
    })?;

    // 显式开关优先；缺省 toggle。幂等短路：已是目标状态直接返回。
    let enabling = {
        let mut sunk = sunk_tabs().lock().unwrap();
        let enable = enable.unwrap_or(!sunk.contains_key(&tab_id));
        if sunk.contains_key(&tab_id) == enable {
            return Ok(enable);
        }
        if enable {
            sunk.insert(tab_id.clone(), ());
        } else {
            sunk.remove(&tab_id);
        }
        enable
    };

    // 非 macOS：层级下沉依赖 NSView/NSWindow，直接拒绝（保持集合干净）。
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (child_webview, enabling);
        return Err(AppError::Validation {
            context: "browser_sink".into(),
            message: "下沉仅支持 macOS".into(),
        });
    }

    // swizzle 一次性安装（幂等）。诊断开关：BIAOYUE_NO_SWIZZLE=1 时跳过。
    #[cfg(target_os = "macos")]
    {
        let no_swizzle = std::env::var("BIAOYUE_NO_SWIZZLE")
            .map(|v| v == "1")
            .unwrap_or(false);
        if !no_swizzle {
            unsafe {
                swizzle_once();
            }
        }
    }

    // 子 webview NSView（先取，失败时不留半态）
    #[cfg(target_os = "macos")]
    let child_ns = {
        let (tx, rx) = std::sync::mpsc::channel::<usize>();
        child_webview
            .with_webview(move |platform| {
                let _ = tx.send(platform.inner() as usize);
            })
            .map_err(|e| AppError::Validation {
                context: "browser_sink".into(),
                message: format!("子 webview 访问失败：{e}"),
            })?;
        let child_ns = rx.recv().map_err(|e| AppError::Validation {
            context: "browser_sink".into(),
            message: format!("子 webview 指针获取失败：{e}"),
        })? as usize;
        if child_ns == 0 {
            // 回滚集合变更，避免脏态
            if enabling {
                sunk_tabs().lock().unwrap().remove(&tab_id);
            }
            return Err(AppError::Validation {
                context: "browser_sink".into(),
                message: "子 webview NSView 为空".into(),
            });
        }
        child_ns
    };

    #[cfg(target_os = "macos")]
    {
        // 先取指针（with_webview 自行派发，勿进主线程闭包——死锁）。
        let main_wk = main_wk_ptr_of(app)?;
        // objc 视图操作必须在主线程执行（真机崩溃取证：restore 分支的
        // removeFromSuperview 在非主线程触发 WKWindowVisibilityObserver
        // 断言，EXC_BREAKPOINT SIGTRAP）。
        app.run_on_main_thread(move || unsafe {
            let main_wk = main_wk as id;
            let child_ns = child_ns as id;
            let ns_window: id = objc::msg_send![main_wk, window];
            if enabling {
                *main_wk_ptr().lock().unwrap() = main_wk as usize;
                // 透明三件套之窗口层（首个下沉页签时执行）
                if sunk_tabs().lock().unwrap().len() == 1 {
                    let _: () = objc::msg_send![ns_window, setOpaque: false];
                    // 透明窗口仍铺当前主题底色：clearColor 会让网页回弹/暴露区
                    // 透出窗口服务器黑底（#2806 顶部黑区）。
                    let paper = app_bg_nscolor();
                    let _: () = objc::msg_send![ns_window, setBackgroundColor: paper];
                    // 主 webview drawsBackground 关（DOM 占位区透明由前端 CSS）
                    let no: id = objc::msg_send![objc::class!(NSNumber), numberWithBool: false];
                    let key: id = objc::msg_send![
                        objc::class!(NSString),
                        stringWithUTF8String:
                            c"drawsBackground".as_ptr() as *const std::os::raw::c_char
                    ];
                    let _: () = objc::msg_send![main_wk, setValue: no forKey: key];
                }
                // 子 webview 层级反转：重挂载到主 webview 之下（AppKit 对
                // 已有 superview 的视图自动摘挂，窗口不变无中间态）
                let content_view: id = objc::msg_send![main_wk, superview];
                // NSWindowBelow = -1（真机取证：传 2 触发 AppKit 断言崩溃）
                let _: () = objc::msg_send![
                    content_view,
                    addSubview: child_ns
                    positioned: -1i64
                    relativeTo: main_wk
                ];
                #[cfg(debug_assertions)]
                eprintln!("[sink] child webview sunk below main webview");
            } else {
                // 恢复：单次重挂载回顶层（NSWindowAbove = 1）。不用
                // removeFromSuperview——先摘挂产生无窗中间态，WebKit
                // 可见性观察者在锁屏/后台下断言崩溃（真机取证）。
                let content_view: id = objc::msg_send![main_wk, superview];
                let _: () = objc::msg_send![
                    content_view,
                    addSubview: child_ns
                    positioned: 1i64
                    relativeTo: nil
                ];
                // 全部页签恢复后还原窗口不透明（切走/关闭浏览器页签的
                // 唯一恢复点——只清前端 class 会留下永久透明窗口）。
                // 背景色一并恢复标准色：clearColor 残留会在重变不透明后
                // 的 resize 暴露区透出异常底色。
                if sunk_tabs().lock().unwrap().is_empty() {
                    let _: () = objc::msg_send![ns_window, setOpaque: true];
                    // 恢复不透明后暴露区透出窗口背景色：铺当前主题色而非系统
                    // windowBackgroundColor（深色外观下近黑）。
                    let paper = app_bg_nscolor();
                    let _: () = objc::msg_send![ns_window, setBackgroundColor: paper];
                    *main_wk_ptr().lock().unwrap() = 0;
                }
                #[cfg(debug_assertions)]
                eprintln!("[sink] child webview restored to top");
            }
        })
        .map_err(|e| AppError::Validation {
            context: "browser_sink".into(),
            message: format!("主线程派发失败：{e}"),
        })?;
        Ok(enabling)
    }
}

#[cfg(target_os = "macos")]
unsafe fn app_bg_nscolor() -> id {
    use cocoa::appkit::NSColor;
    let (r, g, b) = crate::commands::browser_cmd::app_bg_rgb_now();
    NSColor::colorWithRed_green_blue_alpha_(
        nil,
        r as f64 / 255.0,
        g as f64 / 255.0,
        b as f64 / 255.0,
        1.0,
    )
}

/// 窗口不透明还原（最后一个沉态页签移除时调用；objc 须主线程）。
/// 背景色铺当前主题色——残留下沉时的 clearColor 会在 resize 暴露区透出异常底色。
#[cfg(target_os = "macos")]
fn restore_window_opaque(app: &AppHandle<Wry>) -> Result<(), AppError> {
    let main_wk = main_wk_ptr_of(app)?;
    app.run_on_main_thread(move || unsafe {
        let main_wk = main_wk as id;
        let ns_window: id = objc::msg_send![main_wk, window];
        let _: () = objc::msg_send![ns_window, setOpaque: true];
        let paper = app_bg_nscolor();
        let _: () = objc::msg_send![ns_window, setBackgroundColor: paper];
        *main_wk_ptr().lock().unwrap() = 0;
    })
    .map_err(|e| AppError::Validation {
        context: "browser_sink".into(),
        message: format!("主线程派发失败：{e}"),
    })
}

/// 关闭页签前的下沉态清理：只清簿记 + 恢复不透明，**不重挂载子 webview**。
/// 晨测实证：close 前把子 webview 重挂回顶层会产生一帧可见闪动（用户描述
/// 为「窗口右下角向左上角抖动」）；销毁由 wry Drop 自行 removeFromSuperview。
pub fn sink_teardown(app: &AppHandle<Wry>, tab_id: &str) -> Result<(), AppError> {
    record_cutout(tab_id, None);
    let was_sunk = sunk_tabs().lock().unwrap().remove(tab_id).is_some();
    #[cfg(target_os = "macos")]
    if was_sunk && sunk_tabs().lock().unwrap().is_empty() {
        restore_window_opaque(app)?;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = was_sunk;
    Ok(())
}

/// 关闭前拆除页面停掉媒体。两道保险：
/// ① 公开 API `loadHTMLString:""` 换空文档——但它是异步加载，随后的
///    close/teardown 会取消在途加载，原页面被泄漏对象继续持有
///    （AV 探针实证：close 后 ping 仍持续）；
/// ② SPI `_close`（WKWebView Private.h，同 window.close 语义）同步拆除
///    当前页面与 WebContent 连接——泄漏的 WKWebView 对象里只剩死页，
///    定时器/媒体全停。wry `Drop for InnerWebView` 对 WKWebView 故意
///    retain 永不释放，光 close 停不了媒体（晨测：关视频页声音不消失）。
#[cfg(target_os = "macos")]
pub fn stop_page_media(webview: &Webview<Wry>) -> Result<(), AppError> {
    let (tx, rx) = std::sync::mpsc::channel::<usize>();
    webview
        .with_webview(move |platform| unsafe {
            let wk = platform.inner() as id;
            let empty: id = objc::msg_send![
                objc::class!(NSString),
                stringWithUTF8String: c"".as_ptr() as *const std::os::raw::c_char
            ];
            let _: () = objc::msg_send![wk, loadHTMLString: empty baseURL: nil];
            let _: () = objc::msg_send![wk, _close];
            let _ = tx.send(1);
            #[cfg(debug_assertions)]
            eprintln!("[sink] page unload (_close) dispatched");
        })
        .map_err(|e| AppError::Validation {
            context: "browser_sink".into(),
            message: format!("子 webview 访问失败：{e}"),
        })?;
    let _ = rx.recv();
    Ok(())
}

/// 非 macOS：WebKit 由 wry Drop 回收，无 WKWebView 私有 SPI 可用。
#[cfg(not(target_os = "macos"))]
pub fn stop_page_media(_webview: &Webview<Wry>) -> Result<(), AppError> {
    Ok(())
}

/// 前端显式开关（toggle 兼容入口）。
#[tauri::command]
pub fn browser_probe_sink(
    app: AppHandle<Wry>,
    tab_id: String,
    enable: Option<bool>,
) -> Result<bool, AppError> {
    let child_webview = webview_of(&tab_id).ok_or_else(|| AppError::Validation {
        context: "browser_sink".into(),
        message: "浏览器页签不存在".into(),
    })?;
    sink_core(&app, &tab_id, child_webview, enable)
}

/// 区域豁免登记：浮层 rect（视口逻辑坐标）注册/注销。rect 内的指针不
/// 挖除，主 webview 接管——常驻浮层（状态栏）与临时菜单（主题/宽度面板）
/// 各用独立 source，浮层 rect 变化时重复调用覆盖。
#[tauri::command]
pub fn browser_probe_exempt(
    source: String,
    active: bool,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), AppError> {
    let mut map = exempt_rects().lock().unwrap();
    if active {
        map.insert(source.clone(), (x, y, width, height));
    } else {
        map.remove(&source);
    }
    #[cfg(debug_assertions)]
    eprintln!(
        "[sink] exempt rect {:?} -> {} ({:?}) (rects: {:?})",
        source,
        active,
        (x, y, width, height),
        map.keys()
    );
    Ok(())
}

/// 弹层豁免登记：source 打开/关闭。任一弹层打开时 hitTest 挖除整体失效，
/// 主 webview 接管指针（弹层可交互）；关闭后网页恢复直连。
#[tauri::command]
pub fn browser_probe_popups(source: String, active: bool) -> Result<(), AppError> {
    let mut map = popup_sources().lock().unwrap();
    if active {
        map.insert(source.clone(), true);
    } else {
        map.remove(&source);
    }
    #[cfg(debug_assertions)]
    eprintln!(
        "[sink] popup exempt {:?} -> {} (open: {:?})",
        source,
        active,
        map.keys()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sunk(ids: &[&str]) -> HashMap<String, ()> {
        ids.iter().map(|id| ((*id).to_string(), ())).collect()
    }

    fn rects(items: &[(&str, CutoutRect)]) -> HashMap<String, CutoutRect> {
        items
            .iter()
            .map(|(id, rect)| ((*id).to_string(), *rect))
            .collect()
    }

    #[test]
    fn cutout_hits_only_currently_sunk_tabs() {
        let map = rects(&[
            ("visible", (100.0, 100.0, 400.0, 300.0)),
            ("hidden", (0.0, 0.0, 500.0, 500.0)),
        ]);
        let active = sunk(&["visible"]);
        assert!(in_cutout_with((200.0, 200.0), &active, &map));
        // 隐藏页签旧 cutout 覆盖该点，但不参与挖除。
        assert!(!in_cutout_with((50.0, 50.0), &active, &map));
        assert!(!in_cutout_with((600.0, 200.0), &active, &map));
    }

    #[test]
    fn cutout_empty_when_no_sunk_tab() {
        let map = rects(&[("hidden", (0.0, 0.0, 500.0, 500.0))]);
        assert!(!in_cutout_with((10.0, 10.0), &sunk(&[]), &map));
        // 已下沉但尚无 bounds：不挖除。
        assert!(!in_cutout_with((10.0, 10.0), &sunk(&["new"]), &map));
    }
}
