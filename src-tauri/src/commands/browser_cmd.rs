//! 页签内真实浏览器：Tauri unstable 多 webview 子视图。
//!
//! 每个浏览器页签对应一个以 tabId 为 label 的子 webview，挂在主窗口上，
//! 存于模块级注册表。前端负责把 DOM 占位区矩形换算成逻辑像素后调用
//! `browser_set_bounds`；非激活页签用 `browser_hide` 隐藏（不销毁，保历史），
//! 关闭页签才 `browser_close`。

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use tauri::{AppHandle, Emitter, Manager, Webview, Wry};

use crate::errors::AppError;

/// tabId -> 子 webview 注册表。
fn registry() -> &'static Mutex<HashMap<String, Webview<Wry>>> {
    static REG: OnceLock<Mutex<HashMap<String, Webview<Wry>>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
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

/// 浏览器页签事件负载：驱动前端地址栏与按钮态。
#[derive(Clone, serde::Serialize)]
pub struct BrowserStateEvent {
    pub tab_id: String,
    pub url: String,
    pub title: String,
    pub loading: bool,
}

fn emit_state(app: &AppHandle, tab_id: &str, url: String, title: String, loading: bool) {
    let payload = BrowserStateEvent {
        tab_id: tab_id.to_string(),
        url,
        title,
        loading,
    };
    let _ = app.emit("browser://state", payload);
}

/// 新建子 webview 并挂到主窗口。position/size 为相对窗口的逻辑像素。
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
        let _ = old.close();
    }

    let target = validate_url(&url)?;
    let window = app
        .get_window("main")
        .ok_or_else(|| AppError::Validation {
            context: "browser_open".into(),
            message: "主窗口不存在".into(),
        })?;

    let label = tab_id.clone();
    let app_page = app.clone();
    let app_title = app.clone();
    let tab_page = tab_id.clone();
    let tab_title = tab_id.clone();
    // target=_blank / window.open 的新窗口请求：拒开新窗，改在当前页签内导航
    //（orca 是新开标签，MVP 收敛为当前页签，保住「点链接能打开」）。
    let tab_new_window = tab_id.clone();
    let app_new_window = app.clone();

    let builder = tauri::webview::WebviewBuilder::new(
        label.clone(),
        tauri::WebviewUrl::External(target.clone()),
    )
    .on_page_load(move |_webview, payload| {
        let loading = payload.event() == tauri::webview::PageLoadEvent::Started;
        // 真机取证探针（仅 dev 构建）：页面加载完成把落地 URL 路径、WebGL
        // 渲染器、MSE 支持、cookie 名单写进 document.title，经 title-changed
        // 日志回传。只取 cookie 名不取值，避免日志泄露会话 token。
        // 背景（2026-12-11）：UA 探针证实 JS 侧 UA 正确仍被 bilibili 服务端
        // 拦截，Playwright WebKit 全组合放行 → 判定依据是第三类信号，据此取证。
        #[cfg(debug_assertions)]
        if !loading {
            let _ = _webview.eval(
                "(() => { let gl='nogl'; try { const c=document.createElement('canvas'); const g=c.getContext('webgl')||c.getContext('experimental-webgl'); if (g) { const d=g.getExtension('WEBGL_debug_renderer_info'); gl=d?String(g.getParameter(d.UNMASKED_RENDERER_WEBGL)):String(g.getParameter(g.RENDERER)); } } catch(e) { gl='err'; } document.title='DBG::'+location.host+location.pathname.slice(0,40)+' |GL::'+gl.slice(0,50)+' |MSE::'+(window.MediaSource?'y':'n')+' |CK::'+document.cookie.split(';').map(s=>s.trim().split('=')[0]).slice(0,15).join(','); })()",
            );
        }
        emit_state(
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
        emit_state(&app_title, &tab_title, url, title, false);
    })
    .on_new_window(move |url, _features| {
        // 同步路径拿 app handle 发导航；当前 webview 可能已关，查不到就忽略。
        if let Some(webview) = registry().lock().unwrap().get(&tab_new_window) {
            let _ = webview.navigate(url.clone());
            emit_state(
                &app_new_window,
                &tab_new_window,
                url.to_string(),
                String::new(),
                true,
            );
        }
        tauri::webview::NewWindowResponse::Deny
    });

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
        eprintln!("[browser] browser_open tab={tab_id} url={target} ua={ua}");
        builder.user_agent(ua)
    };

    let position = tauri::LogicalPosition::new(x, y);
    let size = tauri::LogicalSize::new(width.max(1.0), height.max(1.0));
    let webview = window
        .add_child(builder, position, size)
        .map_err(|e| AppError::Validation {
            context: "browser_open".into(),
            message: format!("创建子 webview 失败：{e}"),
        })?;

    registry().lock().unwrap().insert(tab_id.clone(), webview);
    emit_state(&app, &tab_id, target.to_string(), String::new(), true);
    Ok(())
}

/// 地址栏导航；非 http(s) 被拒。
#[tauri::command]
pub fn browser_navigate(tab_id: String, url: String) -> Result<(), AppError> {
    let target = validate_url(&url)?;
    let reg = registry().lock().unwrap();
    let webview = reg.get(&tab_id).ok_or_else(|| AppError::Validation {
        context: "browser_navigate".into(),
        message: "浏览器页签不存在".into(),
    })?;
    webview.navigate(target).map_err(|e| AppError::Validation {
        context: "browser_navigate".into(),
        message: format!("导航失败：{e}"),
    })
}

/// 后退（eval history.back；子 webview 无原生 go_back API）。
#[tauri::command]
pub fn browser_back(tab_id: String) -> Result<(), AppError> {
    let reg = registry().lock().unwrap();
    let webview = reg.get(&tab_id).ok_or_else(|| AppError::Validation {
        context: "browser_back".into(),
        message: "浏览器页签不存在".into(),
    })?;
    webview
        .eval("window.history.back()")
        .map_err(|e| AppError::Validation {
            context: "browser_back".into(),
            message: format!("后退失败：{e}"),
        })
}

#[tauri::command]
pub fn browser_forward(tab_id: String) -> Result<(), AppError> {
    let reg = registry().lock().unwrap();
    let webview = reg.get(&tab_id).ok_or_else(|| AppError::Validation {
        context: "browser_forward".into(),
        message: "浏览器页签不存在".into(),
    })?;
    webview
        .eval("window.history.forward()")
        .map_err(|e| AppError::Validation {
            context: "browser_forward".into(),
            message: format!("前进失败：{e}"),
        })
}

#[tauri::command]
pub fn browser_reload(tab_id: String) -> Result<(), AppError> {
    let reg = registry().lock().unwrap();
    let webview = reg.get(&tab_id).ok_or_else(|| AppError::Validation {
        context: "browser_reload".into(),
        message: "浏览器页签不存在".into(),
    })?;
    webview.reload().map_err(|e| AppError::Validation {
        context: "browser_reload".into(),
        message: format!("刷新失败：{e}"),
    })
}

/// 更新子 webview 的 bounds（相对主窗口逻辑像素）。
#[tauri::command]
pub fn browser_set_bounds(
    tab_id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), AppError> {
    let reg = registry().lock().unwrap();
    let webview = reg.get(&tab_id).ok_or_else(|| AppError::Validation {
        context: "browser_set_bounds".into(),
        message: "浏览器页签不存在".into(),
    })?;
    let rect = tauri::Rect {
        position: tauri::Position::Logical(tauri::LogicalPosition::new(x, y)),
        size: tauri::Size::Logical(tauri::LogicalSize::new(width.max(0.0), height.max(0.0))),
    };
    webview.set_bounds(rect).map_err(|e| AppError::Validation {
        context: "browser_set_bounds".into(),
        message: format!("设置边界失败：{e}"),
    })
}

#[tauri::command]
pub fn browser_hide(tab_id: String) -> Result<(), AppError> {
    let reg = registry().lock().unwrap();
    if let Some(webview) = reg.get(&tab_id) {
        webview.hide().map_err(|e| AppError::Validation {
            context: "browser_hide".into(),
            message: format!("隐藏失败：{e}"),
        })?;
    }
    Ok(())
}

#[tauri::command]
pub fn browser_show(tab_id: String) -> Result<(), AppError> {
    let reg = registry().lock().unwrap();
    if let Some(webview) = reg.get(&tab_id) {
        webview.show().map_err(|e| AppError::Validation {
            context: "browser_show".into(),
            message: format!("显示失败：{e}"),
        })?;
    }
    Ok(())
}

/// 关闭页签时销毁子 webview。
#[tauri::command]
pub fn browser_close(tab_id: String) -> Result<(), AppError> {
    if let Some(webview) = registry().lock().unwrap().remove(&tab_id) {
        webview.close().map_err(|e| AppError::Validation {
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
pub fn browser_clear_site_data() -> Result<(), AppError> {
    let reg = registry().lock().unwrap();
    for (tab_id, webview) in reg.iter() {
        webview
            .clear_all_browsing_data()
            .map_err(|e| AppError::Validation {
                context: "browser_clear_site_data".into(),
                message: format!("清除页签 {tab_id} 浏览数据失败：{e}"),
            })?;
    }
    Ok(())
}

/// 在系统默认浏览器打开 URL（不经过 PathBuf，跨平台可靠）。
#[tauri::command]
pub async fn browser_open_external(url: String) -> Result<(), AppError> {
    let target = validate_url(&url)?;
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
        for bad in ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,x"] {
            assert!(validate_url(bad).is_err(), "{bad} should be rejected");
        }
    }

    #[test]
    fn rejects_garbage() {
        assert!(validate_url("not a url").is_err());
    }
}
