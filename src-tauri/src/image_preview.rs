//! 大图后端预览（#3179）：用 macOS `sips` 生成 960px 宽 JPEG 缓存文件，
//! 前端 ImageViewer 在 100% 及以下显示该低清位图（滚动栅格化数据量降 5–16×），
//! 放大 >100% 时切回原图。非 macOS 返回 None（前端回退原图）。

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::errors::AppError;

/// 小于该体积的图片不生成预览（`sips` 启动 ~0.2s；常见小图直接原图）。
const PREVIEW_MIN_BYTES: u64 = 700_000;

fn is_image_ext(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    matches!(
        ext.as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "tif" | "tiff" | "heic" | "heif" | "avif"
    )
}

fn cache_dir() -> Option<PathBuf> {
    Some(dirs::cache_dir()?.join("biaoyue").join("image-previews"))
}

fn preview_cache_key(path: &Path, max_width: u32) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    let mtime = meta
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_nanos();
    let mut hasher = Sha256::new();
    hasher.update(path.to_string_lossy().as_bytes());
    hasher.update(mtime.to_le_bytes());
    hasher.update(meta.len().to_le_bytes());
    hasher.update(max_width.to_le_bytes());
    Some(
        hasher
            .finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect(),
    )
}

/// 为本地大图生成 / 复用 960px 宽 JPEG 预览，返回预览绝对路径。
pub fn ensure_image_preview(path: &Path, max_width: u32) -> Option<String> {
    if !is_image_ext(path) {
        return None;
    }
    let meta = std::fs::metadata(path).ok()?;
    if meta.len() < PREVIEW_MIN_BYTES {
        return None;
    }
    let dir = cache_dir()?;
    let key = preview_cache_key(path, max_width)?;
    let out = dir.join(format!("{key}.jpg"));
    if let Ok(m) = std::fs::metadata(&out) {
        if m.len() > 0 {
            return Some(out.to_string_lossy().into_owned());
        }
    }

    #[cfg(target_os = "macos")]
    {
        std::fs::create_dir_all(&dir).ok()?;
        let tmp = dir.join(format!("{key}-{}.jpg", std::process::id()));
        let status = std::process::Command::new("/usr/bin/sips")
            .arg("--resampleWidth")
            .arg(max_width.to_string())
            .arg("--setProperty")
            .arg("format")
            .arg("jpeg")
            .arg("--out")
            .arg(&tmp)
            .arg(path)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
        let ok = matches!(status, Ok(s) if s.success())
            && std::fs::metadata(&tmp)
                .map(|m| m.len() > 0)
                .unwrap_or(false);
        if !ok {
            let _ = std::fs::remove_file(&tmp);
            return None;
        }
        let _ = std::fs::remove_file(&out);
        if std::fs::rename(&tmp, &out).is_err() {
            let _ = std::fs::remove_file(&tmp);
            return None;
        }
        Some(out.to_string_lossy().into_owned())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (&dir, &key, &out);
        None
    }
}

/// 只读查看入口：返回大图预览文件路径（不存在/小图/非 macOS 返回 null）。
#[tauri::command]
pub async fn read_image_preview(
    path: String,
    max_width: Option<u32>,
) -> Result<Option<String>, AppError> {
    let target = PathBuf::from(path);
    let width = max_width.unwrap_or(960).clamp(320, 2048);
    tokio::task::spawn_blocking(move || ensure_image_preview(&target, width))
        .await
        .map_err(|e| AppError::Validation {
            context: "image preview".into(),
            message: format!("image preview task failed: {e}"),
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn non_image_and_small_files_return_none() {
        let dir = tempfile::tempdir().expect("tempdir");
        let txt = dir.path().join("note.txt");
        std::fs::write(&txt, vec![b'a'; 1_000_000]).expect("write");
        assert!(ensure_image_preview(&txt, 960).is_none());
        let small = dir.path().join("tiny.png");
        std::fs::write(&small, b"not-a-real-png").expect("write");
        assert!(ensure_image_preview(&small, 960).is_none());
    }
}
