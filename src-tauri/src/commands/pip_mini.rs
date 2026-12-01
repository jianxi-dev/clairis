use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub const PIP_MINI_LABEL: &str = "pip-mini";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PipMiniWindowInfo {
    pub reused: bool,
    pub count: usize,
}

#[tauri::command]
pub fn open_pip_mini(
    app: AppHandle,
    url: String,
    time: Option<f64>,
) -> tauri::Result<PipMiniWindowInfo> {
    let start = time.unwrap_or(0.0);
    if let Some(win) = app.get_webview_window(PIP_MINI_LABEL) {
        let _ = win.emit(
            "pip-mini-source",
            serde_json::json!({ "url": url, "time": start }),
        );
        return Ok(PipMiniWindowInfo {
            reused: true,
            count: app.webview_windows().len(),
        });
    }
    let encoded = utf8_percent_encode(&url, NON_ALPHANUMERIC).to_string();
    WebviewWindowBuilder::new(
        &app,
        PIP_MINI_LABEL,
        WebviewUrl::App(format!("index.html?window=pip-mini&url={encoded}").into()),
    )
    .title("")
    .decorations(false)
    .always_on_top(true)
    .inner_size(480.0, 270.0)
    .min_inner_size(320.0, 180.0)
    .visible(true)
    .skip_taskbar(true)
    .build()?;
    Ok(PipMiniWindowInfo {
        reused: false,
        count: app.webview_windows().len(),
    })
}

#[tauri::command]
pub fn close_pip_mini(app: AppHandle, time: Option<f64>) -> tauri::Result<PipMiniWindowInfo> {
    if let Some(win) = app.get_webview_window(PIP_MINI_LABEL) {
        let _ = win.emit(
            "pip-mini-close",
            serde_json::json!({ "time": time.unwrap_or(0.0) }),
        );
        let _ = win.close();
    }
    Ok(PipMiniWindowInfo {
        reused: false,
        count: app.webview_windows().len(),
    })
}
