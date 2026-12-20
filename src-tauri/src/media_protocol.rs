use std::collections::HashSet;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use http::{Response, StatusCode};
use unicode_normalization::UnicodeNormalization;

/// Paths the media protocol is allowed to serve (registered by the frontend
/// when a media file is opened for preview). Prevents arbitrary local file
/// reads from injected/inline scripts.
static ALLOWED_MEDIA: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);

const MEDIA_SCHEME_ORIGINS: &[&str] = &[
    "tauri://localhost",
    "http://localhost:1420",
    "http://127.0.0.1:1420",
];

/// macOS 文件名是 NFD，JS/URL 常给 NFC；`PathBuf` 精确相等比较会因归一形
/// 不同而漏判。白名单按 NFC 归一化后存储与比对（#2287）。
fn normalize_path(path: &Path) -> PathBuf {
    let nfc = path.to_string_lossy().nfc().collect::<String>();
    PathBuf::from(nfc)
}

/// Register a path for media protocol serving.
pub fn register_media_path(path: String) {
    let normalized = normalize_path(&PathBuf::from(path));
    let mut guard = ALLOWED_MEDIA.lock().unwrap();
    let set = guard.get_or_insert_with(HashSet::new);
    let inserted = set.insert(normalized.clone());
    if cfg!(debug_assertions) {
        eprintln!(
            "[media] register path={} inserted={} allowlist_len={}",
            normalized.display(),
            inserted,
            set.len()
        );
    }
}

fn allowlist_len() -> usize {
    ALLOWED_MEDIA
        .lock()
        .unwrap()
        .as_ref()
        .map(|set| set.len())
        .unwrap_or(0)
}

fn is_allowed(path: &Path) -> bool {
    let normalized = normalize_path(path);
    let guard = ALLOWED_MEDIA.lock().unwrap();
    guard
        .as_ref()
        .map(|set| set.contains(&normalized))
        .unwrap_or(false)
}

fn mime_for_path(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()) {
        Some(ext) => match ext.to_ascii_lowercase().as_str() {
            "mp4" => "video/mp4",
            "mov" => "video/quicktime",
            "m4v" => "video/x-m4v",
            "webm" => "video/webm",
            "mkv" => "video/x-matroska",
            "avi" => "video/x-msvideo",
            "wmv" => "video/x-ms-wmv",
            "mpg" | "mpeg" => "video/mpeg",
            "mp3" => "audio/mpeg",
            "m4a" => "audio/mp4",
            "wav" => "audio/wav",
            "flac" => "audio/flac",
            "ogg" => "audio/ogg",
            _ => "application/octet-stream",
        },
        None => "application/octet-stream",
    }
}

fn decode_uri_path(uri_path: &str) -> PathBuf {
    // percent-decode, restore leading slash
    let raw = uri_path.trim_start_matches('/');
    let decoded = percent_encoding::percent_decode_str(raw)
        .decode_utf8_lossy()
        .into_owned();
    PathBuf::from(format!("/{decoded}"))
}

fn read_range(file: &mut File, start: u64, end: u64) -> std::io::Result<Vec<u8>> {
    let len = (end - start + 1) as usize;
    let mut buf = vec![0u8; len];
    file.seek(SeekFrom::Start(start))?;
    file.read_exact(&mut buf)?;
    Ok(buf)
}

/// Parse a `Range: bytes=...` header. Returns (start, end) inclusive, or None when absent/invalid.
fn parse_range(header: Option<&str>, file_len: u64) -> Option<(u64, u64)> {
    let value = header?.trim();
    let spec = value.strip_prefix("bytes=")?;
    let (start_s, end_s) = spec.split_once('-')?;

    if start_s.is_empty() {
        // suffix range: last N bytes
        let n: u64 = end_s.trim().parse().ok()?;
        if n == 0 {
            return None;
        }
        let start = file_len.saturating_sub(n);
        return Some((start, file_len - 1));
    }

    let start: u64 = start_s.trim().parse().ok()?;
    if start >= file_len {
        return None;
    }
    let end = if end_s.trim().is_empty() {
        file_len - 1
    } else {
        end_s.trim().parse::<u64>().ok()?.min(file_len - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

fn response_from_bytes(bytes: Vec<u8>, status: StatusCode) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("Content-Type", "application/octet-stream")
        .body(bytes)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

/// 404/403 的可诊断日志：真机上「黑框」往往只是协议侧拒绝，前端拿不到原因
/// （#2322）。仅 debug 构建输出，release 不产生噪声。
fn debug_log_404(reason: &str, path: &Path, uri_path: &str) {
    if cfg!(debug_assertions) {
        eprintln!(
            "[media] 404 reason={} allowlist_len={} path={} uri={}",
            reason,
            allowlist_len(),
            path.display(),
            uri_path
        );
    }
}

/// Handle a `media://localhost/<urlencoded-path>` request with range support.
pub fn media_protocol_handler(request: http::Request<Vec<u8>>) -> Response<Vec<u8>> {
    let is_head = request.method() == http::Method::HEAD;

    // Origin guard: allow only main-window origins (media element requests
    // typically carry no Origin; injected cross-origin fetch would be blocked).
    if let Some(origin) = request
        .headers()
        .get("origin")
        .and_then(|v| v.to_str().ok())
    {
        if !MEDIA_SCHEME_ORIGINS.contains(&origin) {
            debug_log_404("origin_denied", Path::new(""), request.uri().path());
            return response_from_bytes(Vec::new(), StatusCode::FORBIDDEN);
        }
    }

    let uri_path = request.uri().path();
    let path = decode_uri_path(uri_path);
    if !is_allowed(&path) {
        debug_log_404("not_allowed", &path, uri_path);
        return response_from_bytes(Vec::new(), StatusCode::NOT_FOUND);
    }
    // 与白名单同一归一形落盘：macOS 文件系统是 NFD，按 NFC 打开可能 ENOENT。
    let path = normalize_path(&path);

    let file = match File::open(&path) {
        Ok(f) => f,
        Err(_) => {
            debug_log_404("enoent", &path, uri_path);
            return response_from_bytes(Vec::new(), StatusCode::NOT_FOUND);
        }
    };
    let file_len = match file.metadata() {
        Ok(m) => m.len(),
        Err(_) => {
            debug_log_404("metadata", &path, uri_path);
            return response_from_bytes(Vec::new(), StatusCode::NOT_FOUND);
        }
    };
    if file_len == 0 {
        return response_from_bytes(Vec::new(), StatusCode::OK);
    }

    let mime = mime_for_path(&path);
    let mut file = file;

    let range = parse_range(
        request.headers().get("range").and_then(|v| v.to_str().ok()),
        file_len,
    );

    if is_head {
        // HEAD：只回响应头，不带 body（WebView 探测可用性/长度时用）。
        return Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", mime)
            .header("Content-Length", file_len.to_string())
            .header("Accept-Ranges", "bytes")
            .body(Vec::new())
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    match range {
        Some((start, end)) => {
            let bytes = match read_range(&mut file, start, end) {
                Ok(b) => b,
                Err(_) => {
                    return response_from_bytes(Vec::new(), StatusCode::INTERNAL_SERVER_ERROR)
                }
            };
            Response::builder()
                .status(StatusCode::PARTIAL_CONTENT)
                .header("Content-Type", mime)
                .header("Content-Range", format!("bytes {start}-{end}/{file_len}"))
                .header("Content-Length", bytes.len().to_string())
                .header("Accept-Ranges", "bytes")
                .body(bytes)
                .unwrap_or_else(|_| Response::new(Vec::new()))
        }
        None => {
            // No range: serve whole file (small files / non-seek clients)
            let bytes = match read_range(&mut file, 0, file_len - 1) {
                Ok(b) => b,
                Err(_) => {
                    return response_from_bytes(Vec::new(), StatusCode::INTERNAL_SERVER_ERROR)
                }
            };
            Response::builder()
                .status(StatusCode::OK)
                .header("Content-Type", mime)
                .header("Content-Length", bytes.len().to_string())
                .header("Accept-Ranges", "bytes")
                .body(bytes)
                .unwrap_or_else(|_| Response::new(Vec::new()))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_range_basic() {
        assert_eq!(parse_range(Some("bytes=0-499"), 1000), Some((0, 499)));
        assert_eq!(parse_range(Some("bytes=500-"), 1000), Some((500, 999)));
        assert_eq!(parse_range(Some("bytes=-100"), 1000), Some((900, 999)));
        assert_eq!(parse_range(None, 1000), None);
        assert_eq!(parse_range(Some("bytes=2000-"), 1000), None);
        assert_eq!(parse_range(Some("bytes=5-2"), 1000), None);
    }

    #[test]
    fn decode_uri_path_handles_encoding() {
        let p = decode_uri_path("/Users/test/%E6%B5%8B%E8%AF%95%20clip.mp4");
        assert_eq!(p, PathBuf::from("/Users/test/测试 clip.mp4"));
    }

    /// macOS 文件系统以 NFD 存储文件名，而 JS/URL 常给 NFC 形式。白名单用
    /// `PathBuf` 精确相等比较，两种归一形不相等 → 已注册路径被 404 拒绝
    /// （#2287：真机视频黑框）。注册侧与请求侧都要归一化到同一形。
    ///
    /// 只断言白名单比对（`is_allowed`），不落盘：Linux 文件系统不做 NFD
    /// 归一，写出的 NFD 文件名含真结合符，按 NFC 打开会 ENOENT，与本用例
    /// 要验证的归一化比对无关。
    #[test]
    fn is_allowed_matches_nfd_query_for_nfc_registered_path() {
        let _guard = lock_media_tests();
        reset_allowlist();
        // 注册 NFC 形（JS `encodeURIComponent` 产出），请求 NFD 形（macOS 文件名）。
        let nfc = "\u{304C}"; // が
        let nfd = "\u{304B}\u{3099}"; // か + 结合浊点
        let registered = std::env::temp_dir().join(format!("biaoyue_norm_{nfc}.mp4"));
        register_media_path(registered.to_string_lossy().into_owned());

        let requested = std::env::temp_dir().join(format!("biaoyue_norm_{nfd}.mp4"));
        assert!(
            is_allowed(&requested),
            "NFD 请求应命中 NFC 注册路径（归一化后比对）"
        );
    }

    #[test]
    fn is_allowed_matches_nfc_query_for_nfd_registered_path() {
        let _guard = lock_media_tests();
        reset_allowlist();
        let nfc = "\u{304C}";
        let nfd = "\u{304B}\u{3099}";
        let registered = std::env::temp_dir().join(format!("biaoyue_norm_{nfd}.mp4"));
        register_media_path(registered.to_string_lossy().into_owned());

        let requested = std::env::temp_dir().join(format!("biaoyue_norm_{nfc}.mp4"));
        assert!(is_allowed(&requested));
    }

    /// 归一形落盘：NFC 请求按 NFC 打开（macOS 上文件系统是 NFD，由系统归一；
    /// 这里只验证 `normalize_path` 对 NFC 路径幂等，不误伤 ASCII 路径）。
    #[test]
    fn normalize_path_is_idempotent_for_ascii_and_nfc() {
        let ascii = Path::new("/Users/test/clip.mp4");
        assert_eq!(normalize_path(ascii), ascii.to_path_buf());
        let nfc = Path::new("/Users/test/\u{304C}.mp4");
        assert_eq!(normalize_path(nfc), nfc.to_path_buf());
    }

    /// Reset the allowlist so tests are hermetic (parallel tests must not
    /// leak registered paths into each other).
    fn reset_allowlist() {
        *ALLOWED_MEDIA.lock().unwrap() = None;
    }

    static MEDIA_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn lock_media_tests() -> std::sync::MutexGuard<'static, ()> {
        MEDIA_TEST_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn temp_file(content: &[u8]) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let mut p = std::env::temp_dir().join(format!(
            "biaoyue_media_test_{}_{}",
            std::process::id(),
            nanos
        ));
        p.set_extension("mp4");
        std::fs::write(&p, content).unwrap();
        p
    }

    /// Requests without a browser Origin are treated as media-element loads — allowed.
    fn handler_request(uri: &str, origin: Option<&str>) -> Response<Vec<u8>> {
        let mut builder = http::Request::builder().uri(uri);
        if let Some(o) = origin {
            builder = builder.header("origin", o);
        }
        media_protocol_handler(builder.body(vec![]).unwrap())
    }

    #[test]
    fn handler_rejects_cross_origin_fetch() {
        let _guard = lock_media_tests();
        reset_allowlist();
        let p = temp_file(b"media-data");
        register_media_path(p.to_string_lossy().into_owned());
        let uri = format!("/{}", p.to_string_lossy().trim_start_matches('/'));
        let resp = handler_request(&uri, Some("https://evil.example"));
        assert_eq!(resp.status(), StatusCode::FORBIDDEN);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn handler_serves_only_registered_paths() {
        let _guard = lock_media_tests();
        reset_allowlist();
        let p = temp_file(b"secret");
        // NOT registered → 404 even though the file exists on disk.
        let uri = format!("/{}", p.to_string_lossy().trim_start_matches('/'));
        let resp = handler_request(&uri, None);
        assert_eq!(resp.status(), StatusCode::NOT_FOUND);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn handler_serves_registered_file_full_content() {
        let _guard = lock_media_tests();
        reset_allowlist();
        let p = temp_file(b"0123456789");
        register_media_path(p.to_string_lossy().into_owned());
        let uri = format!("/{}", p.to_string_lossy().trim_start_matches('/'));
        let resp = handler_request(&uri, None);
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(resp.body(), b"0123456789");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn handler_returns_partial_content_for_range() {
        let _guard = lock_media_tests();
        reset_allowlist();
        let p = temp_file(b"0123456789");
        register_media_path(p.to_string_lossy().into_owned());
        let uri = format!("/{}", p.to_string_lossy().trim_start_matches('/'));
        let resp = media_protocol_handler(
            http::Request::builder()
                .uri(&uri)
                .header("range", "bytes=2-5")
                .body(vec![])
                .unwrap(),
        );
        assert_eq!(resp.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(resp.body(), b"2345");
        assert_eq!(resp.headers().get("content-range").unwrap(), "bytes 2-5/10");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn handler_empty_file_returns_ok() {
        let _guard = lock_media_tests();
        reset_allowlist();
        let p = temp_file(b"");
        register_media_path(p.to_string_lossy().into_owned());
        let uri = format!("/{}", p.to_string_lossy().trim_start_matches('/'));
        let resp = handler_request(&uri, None);
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(resp.body(), b"");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn handler_missing_file_returns_not_found() {
        let _guard = lock_media_tests();
        reset_allowlist();
        let missing = std::env::temp_dir().join(format!(
            "biaoyue_media_missing_{}_{}.mp4",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        register_media_path(missing.to_string_lossy().into_owned());
        let uri = format!("/{}", missing.to_string_lossy().trim_start_matches('/'));
        let resp = handler_request(&uri, None);
        assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn handler_full_content_advertises_accept_ranges() {
        let _guard = lock_media_tests();
        reset_allowlist();
        let p = temp_file(b"0123456789");
        register_media_path(p.to_string_lossy().into_owned());
        let uri = format!("/{}", p.to_string_lossy().trim_start_matches('/'));
        let resp = handler_request(&uri, None);
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(resp.headers().get("accept-ranges").unwrap(), "bytes");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn handler_head_returns_headers_without_body() {
        let _guard = lock_media_tests();
        reset_allowlist();
        let p = temp_file(b"0123456789");
        register_media_path(p.to_string_lossy().into_owned());
        let uri = format!("/{}", p.to_string_lossy().trim_start_matches('/'));
        let resp = media_protocol_handler(
            http::Request::builder()
                .method(http::Method::HEAD)
                .uri(&uri)
                .body(vec![])
                .unwrap(),
        );
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(resp.body(), b"");
        assert_eq!(resp.headers().get("content-length").unwrap(), "10");
        assert_eq!(resp.headers().get("accept-ranges").unwrap(), "bytes");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn handler_head_still_enforces_allowlist() {
        let _guard = lock_media_tests();
        reset_allowlist();
        let p = temp_file(b"0123456789");
        let uri = format!("/{}", p.to_string_lossy().trim_start_matches('/'));
        let resp = media_protocol_handler(
            http::Request::builder()
                .method(http::Method::HEAD)
                .uri(&uri)
                .body(vec![])
                .unwrap(),
        );
        assert_eq!(resp.status(), StatusCode::NOT_FOUND);
        let _ = std::fs::remove_file(&p);
    }
}
