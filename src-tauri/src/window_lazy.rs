//! 辅助窗口懒创建（docx-large-doc-usability / T1，design D2）。
//!
//! `overlay`（快速捕获浮层）与 `browser-history`（全局历史原生小窗）原为
//! `lib.rs` 的 `setup` 每次启动即 `WebviewWindowBuilder::build()`，各 spawn
//! 一个 WebKit WebContent 进程，常驻 ~92MB footprint，与 docx 阅读无关却计入
//! A-1.4 口径。本模块把两者改为**首次实际使用才创建**：所有寻址这两个窗口的
//! 命令/回调统一走「取或建」helper。
//!
//! 创建协议：
//! - helper 先 `app.get_webview_window(label)` 查注册表；已存在直接返回。
//! - 不存在则按规格创建，创建后从注册表取回句柄（`build()` 返回的句柄与
//!   注册表内句柄等价，但统一回查以确认落册）。
//! - 「已创建」状态**不在内存另立标记**：Tauri 的窗口注册表（`get_webview_window`）
//!   已是唯一真相源，窗口销毁后自动失活，无需手工同步。
//! - 并发：创建在 main thread 串行（Tauri 命令与快捷键回调都在 main thread），
//!   同名窗口不会并发创建；仍用一把 `Mutex` 守护「查→建」临界区，避免两个入口
//!   同时穿透（design D2 的 `Mutex` 守护要求）。
//!
//! 创建失败：冒泡 [`AppError::Io`]（不 panic、不 unwrap）；快捷键回调记录日志
//! 不崩，主窗口与 docx 阅读不受影响。

use std::sync::Mutex;

use tauri::webview::WebviewWindowBuilder;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow};

use crate::errors::AppError;

/// 快速捕获浮层窗口标识（与 `capabilities/default.json` 的 `windows` 一致）。
pub const OVERLAY_WINDOW_LABEL: &str = "overlay";
/// 全局历史原生小窗标识（BR-8）。
pub const HISTORY_WINDOW_LABEL: &str = "browser-history";

/// overlay 加载的前端入口（查询参数约定，与前端 `main.tsx` 的 `isOverlay` 对应）。
pub const OVERLAY_WINDOW_URL: &str = "index.html?window=overlay";
/// browser-history 加载的前端入口（与前端 `main.tsx` 的 `isHistoryWindow` 对应）。
pub const HISTORY_WINDOW_URL: &str = "index.html?window=history";

/// 窗口规格（纯数据，供创建与测试共用，不触达窗口 API）。
#[derive(Debug, Clone, PartialEq)]
pub struct WindowSpec {
    pub label: &'static str,
    pub url: &'static str,
    pub title: &'static str,
    pub width: f64,
    pub height: f64,
    pub min_width: f64,
    pub min_height: f64,
    pub visible: bool,
    pub decorations: bool,
    pub always_on_top: bool,
    pub skip_taskbar: bool,
}

/// overlay 默认规格：无装饰、初始隐藏、恒在顶部、不进任务栏。
pub fn overlay_spec() -> WindowSpec {
    WindowSpec {
        label: OVERLAY_WINDOW_LABEL,
        url: OVERLAY_WINDOW_URL,
        title: "",
        width: 420.0,
        height: 500.0,
        min_width: 320.0,
        min_height: 280.0,
        visible: false,
        decorations: false,
        always_on_top: true,
        skip_taskbar: true,
    }
}

/// browser-history 默认规格：与主窗口同款 Overlay 标题栏 + 隐藏标题，
/// 初始隐藏、不进任务栏。
pub fn history_spec() -> WindowSpec {
    WindowSpec {
        label: HISTORY_WINDOW_LABEL,
        url: HISTORY_WINDOW_URL,
        title: "全局历史",
        width: 400.0,
        height: 460.0,
        min_width: 320.0,
        min_height: 360.0,
        visible: false,
        decorations: true,
        always_on_top: false,
        skip_taskbar: true,
    }
}

/// 「查→建」临界区守卫：Tauri 命令与快捷键回调都在 main thread 串行，此锁
/// 只防同线程内的重入穿透（如创建过程中回调再次进入），不跨线程。
static CREATE_GUARD: Mutex<()> = Mutex::new(());

/// 按规格创建窗口（不复用注册表；调用方负责先查）。
fn build_window<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    spec: &WindowSpec,
) -> Result<WebviewWindow<R>, AppError> {
    let builder = WebviewWindowBuilder::new(app, spec.label, WebviewUrl::App(spec.url.into()))
        .title(spec.title)
        .decorations(spec.decorations)
        .always_on_top(spec.always_on_top)
        .inner_size(spec.width, spec.height)
        .min_inner_size(spec.min_width, spec.min_height)
        .visible(spec.visible)
        .skip_taskbar(spec.skip_taskbar);

    // browser-history 需要纸色底（规避 WKWebView 跨进程合成层露黑）；
    // overlay 透明无装饰，不铺底。
    let builder = if spec.label == HISTORY_WINDOW_LABEL {
        builder.background_color(tauri::window::Color(0xf7, 0xf7, 0xf6, 255))
    } else {
        builder
    };

    #[cfg(target_os = "macos")]
    let builder = if spec.label == HISTORY_WINDOW_LABEL {
        builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
    } else {
        builder
    };

    builder.build().map_err(|e| AppError::Io {
        context: format!("create {} window", spec.label),
        source: std::io::Error::other(e.to_string()),
    })
}

/// 取或建通用 helper：先查注册表，不存在则按 `spec` 创建并回查句柄。
fn get_or_create<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    spec: &WindowSpec,
) -> Result<WebviewWindow<R>, AppError> {
    if let Some(window) = app.get_webview_window(spec.label) {
        return Ok(window);
    }
    // 临界区：查→建→回查。锁在创建期间持有，避免重入穿透。
    let _guard = CREATE_GUARD.lock().map_err(|_| AppError::Io {
        context: format!("lock {} create guard", spec.label),
        source: std::io::Error::other("mutex poisoned"),
    })?;
    // 双重检查：等锁期间可能已被另一入口创建。
    if let Some(window) = app.get_webview_window(spec.label) {
        return Ok(window);
    }
    build_window(app, spec)?;
    app.get_webview_window(spec.label)
        .ok_or_else(|| AppError::Io {
            context: format!("fetch {} window after create", spec.label),
            source: std::io::Error::other("window not registered after build"),
        })
}

/// 取或建 overlay 窗口（快速捕获浮层）。
pub fn get_or_create_overlay<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<WebviewWindow<R>, AppError> {
    get_or_create(app, &overlay_spec())
}

/// 取或建 browser-history 窗口（全局历史原生小窗）。
pub fn get_or_create_history<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<WebviewWindow<R>, AppError> {
    get_or_create(app, &history_spec())
}

/// browser-history 的 macOS 随行全屏 Space + 隐藏交通灯按钮（BR-8 真机反馈）。
/// 每次 ⌘Y 显示前调用（幂等：同值 setCollectionBehavior / 重复 setHidden 无副作用）；
/// 失败只记日志（不影响窗口可用）。
#[cfg(target_os = "macos")]
pub fn apply_history_window_macos(app: &AppHandle) {
    use cocoa::appkit::NSWindowButton;
    use cocoa::base::id;
    use objc::sel;
    use objc::sel_impl;
    use raw_window_handle::HasWindowHandle;

    let Some(window) = app.get_webview_window(HISTORY_WINDOW_LABEL) else {
        return;
    };
    if let Ok(handle) = window.window_handle() {
        if let raw_window_handle::RawWindowHandle::AppKit(h) = handle.as_raw() {
            let ns_view: id = h.ns_view.as_ptr() as id;
            let ns_window: id = unsafe { objc::msg_send![ns_view, window] };
            if !ns_window.is_null() {
                unsafe {
                    // CanJoinAllSpaces = 1<<0，FullScreenAuxiliary = 1<<8
                    //（cocoa bitflags 常量未直接导出，按位值书写）。
                    let behavior: i64 = 1 | (1 << 8);
                    let _: () = objc::msg_send![ns_window, setCollectionBehavior: behavior];
                    #[cfg(debug_assertions)]
                    {
                        let read_back: i64 = objc::msg_send![ns_window, collectionBehavior];
                        eprintln!(
                            "[window] history collectionBehavior set={behavior:#x} read_back={read_back:#x}"
                        );
                    }
                    // Overlay 标题栏的交通灯按钮悬浮盖住搜索框，
                    // 隐藏（关闭走 Esc/清空，拖动经标题栏保留）。
                    for kind in [
                        NSWindowButton::NSWindowCloseButton,
                        NSWindowButton::NSWindowMiniaturizeButton,
                        NSWindowButton::NSWindowZoomButton,
                    ] {
                        let btn: id = objc::msg_send![ns_window, standardWindowButton: kind];
                        if !btn.is_null() {
                            let _: () = objc::msg_send![btn, setHidden: true];
                        }
                    }
                }
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub fn apply_history_window_macos(_app: &AppHandle) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 窗口规格与既有创建代码一致() {
        let overlay = overlay_spec();
        assert_eq!(overlay.label, "overlay");
        assert_eq!(overlay.url, "index.html?window=overlay");
        assert_eq!(overlay.title, "");
        assert_eq!(overlay.width, 420.0);
        assert_eq!(overlay.height, 500.0);
        assert_eq!(overlay.min_width, 320.0);
        assert_eq!(overlay.min_height, 280.0);
        assert!(!overlay.visible, "overlay 初始隐藏");
        assert!(!overlay.decorations, "overlay 无装饰");
        assert!(overlay.always_on_top);
        assert!(overlay.skip_taskbar);

        let history = history_spec();
        assert_eq!(history.label, "browser-history");
        assert_eq!(history.url, "index.html?window=history");
        assert_eq!(history.title, "全局历史");
        assert_eq!(history.width, 400.0);
        assert_eq!(history.height, 460.0);
        assert_eq!(history.min_width, 320.0);
        assert_eq!(history.min_height, 360.0);
        assert!(!history.visible, "history 初始隐藏");
        assert!(history.decorations, "history 有装饰（Overlay 标题栏）");
        assert!(!history.always_on_top);
        assert!(history.skip_taskbar);
    }

    #[test]
    fn 窗口标识与主窗口_capability_面一致() {
        let default: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        let windows: Vec<&str> = default["windows"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert_eq!(windows, vec!["main", "overlay", "browser-history"]);
        assert!(windows.contains(&OVERLAY_WINDOW_LABEL));
        assert!(windows.contains(&HISTORY_WINDOW_LABEL));
    }

    fn mock_app() -> tauri::App<tauri::test::MockRuntime> {
        tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("build mock app")
    }

    #[test]
    fn 取或建_overlay_首次创建_再次幂等返回同一窗口() {
        let app = mock_app();
        assert!(
            app.get_webview_window(OVERLAY_WINDOW_LABEL).is_none(),
            "懒创建：setup 不应预建 overlay"
        );
        let first = get_or_create_overlay(app.handle()).expect("首次创建 overlay");
        assert_eq!(first.label(), OVERLAY_WINDOW_LABEL);
        let second = get_or_create_overlay(app.handle()).expect("再次取用 overlay");
        assert_eq!(second.label(), OVERLAY_WINDOW_LABEL);
        assert_eq!(
            app.webview_windows().len(),
            1,
            "重复取或建不得产生第二个同名窗口"
        );
    }

    #[test]
    fn 取或建_history_首次创建_再次幂等() {
        let app = mock_app();
        assert!(app.get_webview_window(HISTORY_WINDOW_LABEL).is_none());
        let first = get_or_create_history(app.handle()).expect("首次创建 history");
        assert_eq!(first.label(), HISTORY_WINDOW_LABEL);
        let second = get_or_create_history(app.handle()).expect("再次取用 history");
        assert_eq!(second.label(), HISTORY_WINDOW_LABEL);
        assert_eq!(app.webview_windows().len(), 1);
    }

    #[test]
    fn 两窗相互独立_各自懒创建() {
        let app = mock_app();
        assert_eq!(app.webview_windows().len(), 0);
        get_or_create_overlay(app.handle()).unwrap();
        assert_eq!(app.webview_windows().len(), 1);
        get_or_create_history(app.handle()).unwrap();
        assert_eq!(app.webview_windows().len(), 2);
        assert!(app.get_webview_window(OVERLAY_WINDOW_LABEL).is_some());
        assert!(app.get_webview_window(HISTORY_WINDOW_LABEL).is_some());
    }
}
