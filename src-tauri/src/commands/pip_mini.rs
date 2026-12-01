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

/// 迷你窗装载 URL（纯函数，可单测）：视频源百分号编码 + 起始进度 + 播放态。
pub fn pip_mini_url(url: &str, time: f64, playing: bool) -> String {
    let encoded = utf8_percent_encode(url, NON_ALPHANUMERIC).to_string();
    format!(
        "index.html?window=pip-mini&url={encoded}&time={time}&playing={}",
        if playing { 1 } else { 0 }
    )
}

#[tauri::command]
pub fn open_pip_mini(
    app: AppHandle,
    url: String,
    time: Option<f64>,
    owner_id: Option<String>,
    playing: Option<bool>,
) -> tauri::Result<PipMiniWindowInfo> {
    let start = time.unwrap_or(0.0);
    let playing = playing.unwrap_or(false);
    let source = serde_json::json!({
        "url": url,
        "time": start,
        "ownerId": owner_id,
        "playing": playing,
    });
    if let Some(win) = app.get_webview_window(PIP_MINI_LABEL) {
        let _ = win.emit("pip-mini-source", source);
        return Ok(PipMiniWindowInfo {
            reused: true,
            count: app.webview_windows().len(),
        });
    }
    WebviewWindowBuilder::new(
        &app,
        PIP_MINI_LABEL,
        WebviewUrl::App(pip_mini_url(&url, start, playing).into()),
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
pub fn close_pip_mini(
    app: AppHandle,
    time: Option<f64>,
    owner_id: Option<String>,
    playing: Option<bool>,
) -> tauri::Result<PipMiniWindowInfo> {
    if let Some(win) = app.get_webview_window(PIP_MINI_LABEL) {
        let _ = win.emit(
            "pip-mini-close",
            serde_json::json!({
                "time": time.unwrap_or(0.0),
                "ownerId": owner_id,
                "playing": playing.unwrap_or(false),
            }),
        );
        let _ = win.close();
    }
    Ok(PipMiniWindowInfo {
        reused: false,
        count: app.webview_windows().len(),
    })
}

#[cfg(test)]
mod tests {
    use super::pip_mini_url;

    #[test]
    fn pip_mini_url_encodes_source_and_time() {
        let url = pip_mini_url("media:///Users/test/a b.mp4", 12.5, true);
        assert!(url.starts_with("index.html?window=pip-mini&url="));
        assert!(url.contains("&time=12.5"));
        assert!(url.contains("&playing=1"));
        // 源 URL 被完整编码（空格/斜杠/冒号不裸奔）
        assert!(!url.contains("media://"));
        assert!(!url.contains(' '));
    }

    #[test]
    fn pip_mini_url_paused_marks_zero() {
        assert!(pip_mini_url("media:///a.mp4", 0.0, false).contains("&playing=0"));
    }
}
