use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;
use tempfile::NamedTempFile;
use tracing::info;

use crate::errors::AppError;

#[derive(Serialize)]
pub struct FileResult {
    pub content: String,
    pub path: String,
    pub file_size: u64,
}

#[derive(Serialize)]
pub struct SaveResult {
    pub path: String,
}

const SOURCE_READ_ONLY_LIMIT: u64 = 2 * 1024 * 1024; // 2MB
const SOURCE_MODE_LIMIT: u64 = 500 * 1024; // 500KB

const DOC_EXTENSIONS: &[&str] = &[
    "md",
    "markdown",
    "mdown",
    "mdwn",
    "html",
    "htm",
    "txt",
    "log",
    "css",
    "py",
    "pyw",
    "json",
    "jsonc",
    "js",
    "mjs",
    "cjs",
    "jsx",
    "ts",
    "tsx",
    "yaml",
    "yml",
    "csv",
    "sh",
    "bash",
    "zsh",
    "fish",
    "ps1",
    "docx",
    "xlsx",
    "pptx",
    "xmind",
    "excalidraw",
    "drawio",
    "vsdx",
];

const IMAGE_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "svg", "webp", "bmp", "ico", "avif", "heif", "heic",
];

const AUDIO_EXTENSIONS: &[&str] = &["mp3", "m4a", "wav", "flac", "ogg", "aac"];

const VIDEO_EXTENSIONS: &[&str] = &[
    "mp4", "mov", "webm", "m4v", "mkv", "avi", "wmv", "mpg", "mpeg",
];

const BINARY_EXTENSIONS: &[&str] = &[
    "pdf", "png", "jpg", "jpeg", "gif", "svg", "webp", "bmp", "ico", "avif", "heif", "heic", "mp4",
    "mov", "webm", "m4v", "mkv", "avi", "wmv", "mpg", "mpeg", "mp3", "m4a", "wav", "flac", "ogg",
    "aac", "docx", "xlsx", "pptx", "xmind", "vsdx",
];

fn extension_of(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
}

/// Media/binary files are opened without reading content (rendered via asset protocol).
pub fn is_binary_extension(path: &Path) -> bool {
    matches!(
        extension_of(path),
        Some(ref ext) if BINARY_EXTENSIONS.contains(&ext.as_str())
    )
}

/// #2524：打开的文档/保存目标路径加入 asset protocol 运行时作用域。
///
/// `tauri.conf.json` 的静态 scope 只放用户常规目录与 App 数据目录；从任意路径
/// （如 /opt、网络卷等）打开的文档仍要能加载同目录图片/HTML 预览相对资源，
/// 因此命中后把文件本身与所在目录（递归）加入运行时 scope —— 仅已打开目录
/// 可读，未打开目录不在白名单内。
pub(crate) fn allow_asset_scope_for_path<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    path: &Path,
) {
    use tauri::Manager;
    let path = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let scope = app.asset_protocol_scope();
    if let Err(e) = scope.allow_file(&path) {
        tracing::warn!(path = %path.display(), error = %e, "asset protocol allow_file failed");
    }
    if let Some(parent) = path.parent() {
        if let Err(e) = scope.allow_directory(parent, true) {
            tracing::warn!(path = %parent.display(), error = %e, "asset protocol allow_directory failed");
        }
    }
}

/// 应用支持的文档扩展名（与打开对话框的「文档」过滤一致）。本机最近文件扫描复用。
pub(crate) fn is_supported_document(path: &Path) -> bool {
    matches!(
        extension_of(path),
        Some(ref ext) if DOC_EXTENSIONS.contains(&ext.as_str())
    )
}

/// 把文件本身写入系统剪贴板（macOS：文件引用，可在访达 / 邮件 / 聊天窗口粘贴）。
/// 非 macOS 暂不支持，返回明确错误而不是静默失败。
#[tauri::command]
pub async fn copy_file_to_clipboard(path: String) -> Result<(), AppError> {
    let target = PathBuf::from(&path);
    if !target.is_file() {
        return Err(AppError::Io {
            context: format!("copy_file_to_clipboard: {path}"),
            source: std::io::Error::new(std::io::ErrorKind::NotFound, "路径不存在或不是文件"),
        });
    }
    copy_path(&target).map_err(|e| AppError::Io {
        context: format!("copy_file_to_clipboard: {path}: {e}"),
        source: e,
    })
}

#[cfg(target_os = "macos")]
fn copy_path(target: &Path) -> std::io::Result<()> {
    use objc::rc::autoreleasepool;
    use objc::runtime::{Class, Object, Sel, BOOL, NO};
    use objc::{Message, MessageArguments};
    use std::any::Any;
    use std::os::raw::c_char;
    use std::ptr::null_mut;

    unsafe fn send<T: Message, A: MessageArguments, R: Any>(
        obj: *const T,
        sel: &str,
        args: A,
    ) -> std::io::Result<R> {
        objc::__send_message(obj, Sel::register(sel), args)
            .map_err(|e| std::io::Error::other(e.to_string()))
    }

    // #1112: osascript 子进程写入报成功但 generalPasteboard 为空，改为进程内 NSPasteboard。
    autoreleasepool(|| unsafe {
        let nsstring_cls = Class::get("NSString").ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::NotFound, "NSString 类不可用")
        })?;
        let path_c = std::ffi::CString::new(target.to_string_lossy().as_bytes()).map_err(|_| {
            std::io::Error::new(std::io::ErrorKind::InvalidInput, "路径含 NUL 字符")
        })?;
        let ns_path: *mut Object = send(
            nsstring_cls as *const Class,
            "stringWithUTF8String:",
            (path_c.as_ptr() as *const c_char,),
        )?;
        if ns_path.is_null() {
            return Err(std::io::Error::other(
                "NSString stringWithUTF8String 返回空",
            ));
        }

        let nsurl_cls = Class::get("NSURL")
            .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::NotFound, "NSURL 类不可用"))?;
        let ns_url: *mut Object = send(nsurl_cls as *const Class, "fileURLWithPath:", (ns_path,))?;
        if ns_url.is_null() {
            return Err(std::io::Error::other("NSURL fileURLWithPath 返回空"));
        }

        let pasteboard_cls = Class::get("NSPasteboard").ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::NotFound, "NSPasteboard 类不可用")
        })?;
        let pasteboard: *mut Object =
            send(pasteboard_cls as *const Class, "generalPasteboard", ())?;
        if pasteboard.is_null() {
            return Err(std::io::Error::other(
                "NSPasteboard generalPasteboard 返回空",
            ));
        }

        let cleared: isize = send(pasteboard, "clearContents", ())?;
        let _ = cleared;

        let nsarray_cls = Class::get("NSArray")
            .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::NotFound, "NSArray 类不可用"))?;
        let objects: *mut Object =
            send(nsarray_cls as *const Class, "arrayWithObject:", (ns_url,))?;
        if objects.is_null() {
            return Err(std::io::Error::other("NSArray arrayWithObject 返回空"));
        }

        let written: BOOL = send(pasteboard, "writeObjects:", (objects,))?;
        if written == NO {
            return Err(std::io::Error::other(
                "NSPasteboard writeObjects 返回 false",
            ));
        }

        let read_classes: *mut Object = send(
            nsarray_cls as *const Class,
            "arrayWithObject:",
            (nsurl_cls,),
        )?;
        if read_classes.is_null() {
            return Err(std::io::Error::other(
                "NSArray arrayWithObject(NSURL) 返回空",
            ));
        }
        let options: *mut Object = null_mut();
        let read: *mut Object = send(
            pasteboard,
            "readObjectsForClasses:options:",
            (read_classes, options),
        )?;
        let count: usize = if read.is_null() {
            0
        } else {
            send(read, "count", ())?
        };
        if count == 0 {
            return Err(std::io::Error::other("剪贴板读回为空"));
        }
        Ok(())
    })
}

#[cfg(not(target_os = "macos"))]
fn copy_path(_target: &Path) -> std::io::Result<()> {
    Err(std::io::Error::new(
        std::io::ErrorKind::Unsupported,
        "复制文件到剪贴板目前仅支持 macOS",
    ))
}

/// 在系统文件管理器中显示给定路径（定位）。只定位，不读取文件内容。
#[tauri::command]
pub async fn reveal_in_finder(path: String) -> Result<(), AppError> {
    let target = PathBuf::from(&path);
    reveal_path(&target).await.map_err(|e| AppError::Io {
        context: format!("reveal_in_finder: {path}"),
        source: e,
    })
}

#[cfg(target_os = "macos")]
async fn reveal_path(target: &Path) -> std::io::Result<()> {
    let status = tokio::process::Command::new("open")
        .arg("-R")
        .arg(target)
        .status()
        .await?;
    if status.success() {
        Ok(())
    } else {
        Err(std::io::Error::other(format!("open -R 退出码 {status}")))
    }
}

#[cfg(target_os = "windows")]
async fn reveal_path(target: &Path) -> std::io::Result<()> {
    let status = tokio::process::Command::new("explorer")
        .arg("/select,")
        .arg(target)
        .status()
        .await?;
    if status.success() {
        Ok(())
    } else {
        Err(std::io::Error::other(format!(
            "explorer /select 退出码 {status}"
        )))
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
async fn reveal_path(target: &Path) -> std::io::Result<()> {
    let dir = target.parent().unwrap_or(target);
    let status = tokio::process::Command::new("xdg-open")
        .arg(dir)
        .status()
        .await?;
    if status.success() {
        Ok(())
    } else {
        Err(std::io::Error::other(format!("xdg-open 退出码 {status}")))
    }
}

/// 用系统默认应用打开文件（不读取内容）。平台分支与 `reveal_path` 同构：
/// macOS `open`、Windows `explorer`、Linux `xdg-open`。
#[tauri::command]
pub async fn open_file_external(path: String) -> Result<(), AppError> {
    let target = PathBuf::from(&path);
    open_path_external(&target).await.map_err(|e| AppError::Io {
        context: format!("open_file_external: {path}"),
        source: e,
    })
}

#[cfg(target_os = "macos")]
async fn open_path_external(target: &Path) -> std::io::Result<()> {
    let status = tokio::process::Command::new("open")
        .arg(target)
        .status()
        .await?;
    if status.success() {
        Ok(())
    } else {
        Err(std::io::Error::other(format!("open 退出码 {status}")))
    }
}

#[cfg(target_os = "windows")]
async fn open_path_external(target: &Path) -> std::io::Result<()> {
    let status = tokio::process::Command::new("explorer")
        .arg(target)
        .status()
        .await?;
    if status.success() {
        Ok(())
    } else {
        Err(std::io::Error::other(format!("explorer 退出码 {status}")))
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
async fn open_path_external(target: &Path) -> std::io::Result<()> {
    let status = tokio::process::Command::new("xdg-open")
        .arg(target)
        .status()
        .await?;
    if status.success() {
        Ok(())
    } else {
        Err(std::io::Error::other(format!("xdg-open 退出码 {status}")))
    }
}

/// Open a file via system dialog and read its contents.
#[tauri::command]
pub async fn open_file(app: AppHandle) -> Result<FileResult, AppError> {
    let file = app
        .dialog()
        .file()
        // `.excalidraw.md` 的末段扩展名是 `md`，已含在 DOC_EXTENSIONS 中。
        .add_filter("文档", DOC_EXTENSIONS)
        .add_filter("图片", IMAGE_EXTENSIONS)
        .add_filter("视频", VIDEO_EXTENSIONS)
        .add_filter("音频", AUDIO_EXTENSIONS)
        .add_filter("PDF", &["pdf"])
        .blocking_pick_file();

    let path = match file {
        Some(p) => p.into_path().unwrap(),
        None => return Err(AppError::Cancelled),
    };
    allow_asset_scope_for_path(&app, &path);

    let path_buf = path.clone();
    let (file_size, content) = tokio::task::spawn_blocking(move || {
        let file_size = fs::metadata(&path_buf).map(|m| m.len()).unwrap_or(0);
        let content = if is_binary_extension(&path_buf) {
            String::new()
        } else {
            fs::read_to_string(&path_buf).map_err(|e| AppError::Io {
                context: "read file".into(),
                source: e,
            })?
        };
        Ok::<(u64, String), AppError>((file_size, content))
    })
    .await
    .map_err(|e| AppError::Io {
        context: "open file task join".into(),
        source: std::io::Error::other(e.to_string()),
    })??;
    info!(path = %path.display(), size = file_size, binary = content.is_empty(), "File opened");

    Ok(FileResult {
        content,
        path: path.to_string_lossy().into_owned(),
        file_size,
    })
}

/// Open a file by direct path (used for drag-and-drop).
/// Supports `~` expansion for home directory.
#[tauri::command]
pub async fn open_file_direct(app: AppHandle, path: String) -> Result<FileResult, AppError> {
    let expanded = if path.starts_with("~/") || path.starts_with("~\\") {
        if let Some(home) = dirs::home_dir() {
            home.join(&path[2..]).to_string_lossy().to_string()
        } else {
            path.clone()
        }
    } else {
        path.clone()
    };
    let path_buf = PathBuf::from(&expanded);
    allow_asset_scope_for_path(&app, &path_buf);
    let read_path = path_buf.clone();
    let (file_size, content) = tokio::task::spawn_blocking(move || {
        let file_size = fs::metadata(&read_path).map(|m| m.len()).unwrap_or(0);
        let content = if is_binary_extension(&read_path) {
            String::new()
        } else {
            fs::read_to_string(&read_path).map_err(|e| AppError::Io {
                context: "read file".into(),
                source: e,
            })?
        };
        Ok::<(u64, String), AppError>((file_size, content))
    })
    .await
    .map_err(|e| AppError::Io {
        context: "open file task join".into(),
        source: std::io::Error::other(e.to_string()),
    })??;
    info!(path = %expanded, size = file_size, binary = content.is_empty(), "File opened via direct path");

    Ok(FileResult {
        content,
        path: expanded,
        file_size,
    })
}

/// Save file to the given path atomically.
#[tauri::command]
pub async fn save_file(
    app: AppHandle,
    path: String,
    content: String,
) -> Result<SaveResult, AppError> {
    let target = PathBuf::from(&path);
    allow_asset_scope_for_path(&app, &target);

    // Ensure parent directory exists
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| AppError::Io {
            context: "create parent dir".into(),
            source: e,
        })?;
    }

    // Atomic write: write to temp file, then persist (rename)
    let dir = target.parent().unwrap_or_else(|| std::path::Path::new("."));
    let tmp = NamedTempFile::new_in(dir).map_err(|e| AppError::Io {
        context: "create temp file".into(),
        source: e,
    })?;

    fs::write(&tmp, &content).map_err(|e| AppError::Io {
        context: "write temp file".into(),
        source: e,
    })?;

    tmp.persist(&target).map_err(|e| AppError::Io {
        context: "persist temp file".into(),
        source: e.error,
    })?;

    info!(path = %path, "File saved atomically");
    Ok(SaveResult { path })
}

/// Open "Save As" dialog and write file.
#[tauri::command]
pub async fn save_as_file(
    app: AppHandle,
    content: String,
    default_name: Option<String>,
    default_dir: Option<String>,
) -> Result<SaveResult, AppError> {
    let ext = default_name
        .as_deref()
        .and_then(|name| Path::new(name).extension())
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase());
    let (label, patterns): (&str, Vec<&str>) = match ext.as_deref() {
        Some("html") | Some("htm") => ("HTML 文档", vec!["html", "htm"]),
        Some("md") | Some("markdown") | Some("mdown") | Some("mdwn") | Some("txt") => {
            ("文档", DOC_EXTENSIONS.to_vec())
        }
        _ => ("文档", DOC_EXTENSIONS.to_vec()),
    };

    let mut dialog = app.dialog().file();
    if let Some(dir) = default_dir.as_deref() {
        if !dir.is_empty() {
            dialog = dialog.set_directory(dir);
        }
    }
    if let Some(name) = default_name.as_deref() {
        dialog = dialog.set_file_name(name);
    }
    let file = dialog.add_filter(label, &patterns).blocking_save_file();

    let path = match file {
        Some(p) => p.into_path().unwrap(),
        None => return Err(AppError::Cancelled),
    };

    let path_str = path.to_string_lossy().into_owned();
    save_file(app, path_str.clone(), content).await?;

    Ok(SaveResult { path: path_str })
}

/// Write raw bytes to `target` atomically (temp file in the same dir, then rename).
fn write_bytes_atomic(target: &Path, bytes: &[u8]) -> Result<(), AppError> {
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| AppError::Io {
                context: "create parent dir".into(),
                source: e,
            })?;
        }
    }
    let dir = target.parent().unwrap_or_else(|| std::path::Path::new("."));
    let tmp = NamedTempFile::new_in(dir).map_err(|e| AppError::Io {
        context: "create temp file".into(),
        source: e,
    })?;
    fs::write(&tmp, bytes).map_err(|e| AppError::Io {
        context: "write temp file".into(),
        source: e,
    })?;
    tmp.persist(target).map_err(|e| AppError::Io {
        context: "persist temp file".into(),
        source: e.error,
    })?;
    Ok(())
}

/// Decode base64 and write the bytes atomically. Returns the written byte count.
fn save_base64_to_path(path: &str, base64: &str) -> Result<usize, AppError> {
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64.trim())
        .map_err(|e| AppError::Validation {
            context: "save binary".into(),
            message: format!("base64 解码失败: {e}"),
        })?;
    write_bytes_atomic(Path::new(path), &bytes)?;
    Ok(bytes.len())
}

/// Open "Save As" dialog (PNG) and write decoded base64 bytes.
/// Cancel is not an error: returns `None`.
#[tauri::command]
pub async fn save_binary_as_file(
    app: AppHandle,
    base64: String,
    default_name: String,
) -> Result<Option<String>, AppError> {
    let ext = std::path::Path::new(&default_name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let (label, patterns): (&str, Vec<&str>) = match ext.as_str() {
        "docx" => ("Word 文档", vec!["docx"]),
        "png" => ("PNG 图片", vec!["png"]),
        "mdpkg" => ("MDPKG 包", vec!["mdpkg"]),
        "zip" => ("ZIP 压缩包", vec!["zip"]),
        _ => ("文件", vec!["png", "docx", "mdpkg", "zip"]),
    };
    let file = app
        .dialog()
        .file()
        .set_file_name(&default_name)
        .add_filter(label, &patterns)
        .blocking_save_file();

    let path = match file {
        Some(p) => p.into_path().map_err(|e| AppError::Validation {
            context: "save binary".into(),
            message: e.to_string(),
        })?,
        None => return Ok(None),
    };

    let path_str = path.to_string_lossy().into_owned();
    let write_path = path_str.clone();
    let written = tokio::task::spawn_blocking(move || save_base64_to_path(&write_path, &base64))
        .await
        .map_err(|e| AppError::Io {
            context: "save binary task join".into(),
            source: std::io::Error::other(e.to_string()),
        })??;

    info!(path = %path_str, bytes = written, "Binary file saved atomically");
    Ok(Some(path_str))
}

/// Move a file into `to_dir`, returning the new absolute path.
///
/// 同名冲突时追加 `-1`/`-2` 序号，不覆盖已有文件；跨设备 `rename` 失败时
/// 回退为 copy + remove。
#[tauri::command]
pub async fn move_file(from: String, to_dir: String) -> Result<String, AppError> {
    let src = PathBuf::from(&from);
    if !src.is_file() {
        return Err(AppError::Io {
            context: format!("move_file: source not a file: {from}"),
            source: std::io::Error::new(std::io::ErrorKind::NotFound, "source missing"),
        });
    }
    let dest_dir = PathBuf::from(&to_dir);
    fs::create_dir_all(&dest_dir).map_err(|e| AppError::Io {
        context: format!("move_file: create dir {to_dir}"),
        source: e,
    })?;

    let file_name = src
        .file_name()
        .map(|n| n.to_os_string())
        .ok_or_else(|| AppError::Io {
            context: "move_file: source has no file name".into(),
            source: std::io::Error::new(std::io::ErrorKind::InvalidInput, "no file name"),
        })?;

    let stem = src
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let ext = src
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();

    let mut dest = dest_dir.join(&file_name);
    let mut seq = 1;
    while dest.exists() {
        dest = dest_dir.join(format!("{stem}-{seq}{ext}"));
        seq += 1;
    }

    if fs::rename(&src, &dest).is_err() {
        fs::copy(&src, &dest).map_err(|e| AppError::Io {
            context: format!("move_file: copy to {}", dest.display()),
            source: e,
        })?;
        fs::remove_file(&src).map_err(|e| AppError::Io {
            context: format!("move_file: remove source {from}"),
            source: e,
        })?;
    }

    let dest_str = dest.to_string_lossy().into_owned();
    info!(from = %from, to = %dest_str, "file moved");
    Ok(dest_str)
}

/// Open a folder picker dialog and return the selected path.
#[tauri::command]
pub async fn pick_folder(app: AppHandle) -> Result<String, AppError> {
    let folder = app.dialog().file().blocking_pick_folder();
    match folder {
        Some(p) => Ok(p.into_path().unwrap().to_string_lossy().into_owned()),
        None => Err(AppError::Cancelled),
    }
}

/// Return the size thresholds so the frontend can decide editor mode.
#[tauri::command]
pub fn get_size_limits() -> (u64, u64) {
    (SOURCE_MODE_LIMIT, SOURCE_READ_ONLY_LIMIT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn binary_extensions_classified() {
        let cases = [
            ("a.md", false),
            ("a.markdown", false),
            ("a.html", false),
            ("a.txt", false),
            ("a.py", false),
            ("a.json", false),
            ("a.yaml", false),
            ("a.csv", false),
            ("a.png", true),
            ("a.JPG", true),
            ("a.gif", true),
            ("a.svg", true),
            ("a.pdf", true),
            ("a.mp4", true),
            ("a.MOV", true),
            ("a.mp3", true),
            ("a.xlsx", true),
            ("a.XLSX", true),
            ("a.pptx", true),
            ("a.PPTX", true),
            ("a.xmind", true),
            ("a.XMIND", true),
            ("a", false),
            ("a.foo", false),
        ];
        for (name, expected) in cases {
            assert_eq!(
                is_binary_extension(Path::new(name)),
                expected,
                "case {name}"
            );
        }
    }

    #[test]
    fn save_binary_decodes_and_writes_atomically() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("out.png");
        let path = target.to_string_lossy().into_owned();

        // "iVBORw0KGgo=" decodes to the PNG signature prefix 89 50 4E 47 0D 0A 1A.
        let written = save_base64_to_path(&path, "iVBORw0KGgo=").unwrap();
        assert_eq!(written, 8);
        assert_eq!(fs::read(&target).unwrap(), b"\x89PNG\r\n\x1a\n");

        // Overwrite is atomic and leaves no temp files behind.
        save_base64_to_path(&path, "AAECAwQ=").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"\x00\x01\x02\x03\x04");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn save_binary_rejects_invalid_base64() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("bad.png").to_string_lossy().into_owned();
        assert!(save_base64_to_path(&path, "not base64!!").is_err());
        assert!(!Path::new(&path).exists());
    }

    #[test]
    fn doc_extensions_are_not_binary() {
        // docx / xlsx / pptx / xmind / vsdx 是 ZIP 二进制，走 BINARY_EXTENSIONS 分支；
        // excalidraw / drawio 是文本（JSON / XML），留在 DOC_EXTENSIONS 走 read_to_string。
        for ext in DOC_EXTENSIONS {
            if *ext == "docx"
                || *ext == "xlsx"
                || *ext == "pptx"
                || *ext == "xmind"
                || *ext == "vsdx"
            {
                continue;
            }
            let name = format!("file.{ext}");
            let p = Path::new(&name);
            assert!(!is_binary_extension(p), "doc ext {ext} must not be binary");
        }
        assert!(is_binary_extension(Path::new("file.docx")));
        assert!(is_binary_extension(Path::new("file.xlsx")));
        assert!(is_binary_extension(Path::new("file.pptx")));
        assert!(is_binary_extension(Path::new("file.xmind")));
        assert!(is_binary_extension(Path::new("file.vsdx")));
    }

    #[test]
    fn office_extensions_are_supported_documents() {
        // xlsx / pptx 与 docx 同为受支持文档：进入最近扫描 / 检索 / 打开过滤，
        // 且因是 ZIP 二进制不走 read_to_string（BINARY_EXTENSIONS 分支）。
        for ext in ["docx", "xlsx", "pptx"] {
            let name = format!("file.{ext}");
            let p = Path::new(&name);
            assert!(is_supported_document(p), "{ext} 必须是受支持文档");
            assert!(is_binary_extension(p), "{ext} 必须是二进制扩展名");
        }
    }

    #[test]
    fn diagram_text_extensions_are_documents() {
        // excalidraw / drawio 是文本，必须留在 DOC_EXTENSIONS 且不得进 BINARY_EXTENSIONS。
        for ext in ["xmind", "excalidraw", "drawio"] {
            assert!(
                is_supported_document(Path::new(&format!("file.{ext}"))),
                "{ext} 必须是支持的文档扩展名"
            );
        }
        assert!(!is_binary_extension(Path::new("file.excalidraw")));
        assert!(!is_binary_extension(Path::new("file.drawio")));
    }

    #[test]
    fn vsdx_is_supported_binary_document() {
        // vsdx 是 Visio OOXML（ZIP 二进制）：登记为受支持文档，走 BINARY_EXTENSIONS
        // 分支（open_file / open_file_direct 不 read_to_string，字节原样保留）。
        let p = Path::new("file.vsdx");
        assert!(is_supported_document(p), "vsdx 必须是受支持文档");
        assert!(is_binary_extension(p), "vsdx 必须是二进制扩展名");
        assert!(is_supported_document(Path::new("file.VSDX")));
    }

    #[test]
    fn excalidraw_markdown_is_supported_text_document() {
        // `.excalidraw.md` 复合扩展名：末段 `md` 已被「文档」过滤与文本读取覆盖，
        // 不得被误判为二进制（拖入路径走 open_file_direct 的 read_to_string）。
        let p = Path::new("Drawing 2026-12-07 19.10.44.excalidraw.md");
        assert!(is_supported_document(p));
        assert!(!is_binary_extension(p));
        assert!(is_supported_document(Path::new("A.EXCALIDRAW.MD")));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn copy_path_writes_file_url_to_pasteboard() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("clipboard-target.md");
        fs::write(&file, b"# clipboard\n").unwrap();

        let result = copy_path(&file);
        let _ = fs::remove_file(&file);

        assert!(result.is_ok(), "copy_path 失败: {result:?}");
    }
}

/// Read a media file as base64 for in-app preview (videos bypass the asset
/// protocol, whose range responses are capped at 1MB and break playback).
pub const MEDIA_PREVIEW_LIMIT: u64 = 100 * 1024 * 1024; // 100MB

#[tauri::command]
pub async fn read_file_base64(path: String) -> Result<String, AppError> {
    let bytes = tokio::task::spawn_blocking(move || {
        let path_buf = PathBuf::from(&path);
        let meta = fs::metadata(&path_buf).map_err(|e| AppError::Io {
            context: "stat file".into(),
            source: e,
        })?;
        if meta.len() > MEDIA_PREVIEW_LIMIT {
            return Err(AppError::Io {
                context: "file too large for preview (>100MB)".into(),
                source: std::io::Error::new(std::io::ErrorKind::InvalidData, "too large"),
            });
        }
        fs::read(&path_buf).map_err(|e| AppError::Io {
            context: "read file".into(),
            source: e,
        })
    })
    .await
    .map_err(|e| AppError::Io {
        context: "read file task join".into(),
        source: std::io::Error::other(e.to_string()),
    })??;
    use base64::Engine as _;
    Ok(base64::engine::general_purpose::STANDARD.encode(&bytes))
}

/// `import_media_file` 的结果：写入后的绝对路径与相对文档目录的引用名。
#[derive(Serialize)]
pub struct ImportedMedia {
    pub path: String,
    pub name: String,
}

/// 在文档同级的 `assets/` 里挑落点：同大小复用已有文件，否则退到 `名字-N.ext`。
/// 返回 (绝对路径, markdown 相对名)。
fn pick_assets_target(
    doc_path: &str,
    stem: &str,
    ext: &str,
    size: u64,
) -> Result<(PathBuf, String), AppError> {
    let doc_dir = Path::new(doc_path)
        .parent()
        .ok_or_else(|| AppError::Io {
            context: "document has no parent directory".into(),
            source: std::io::Error::new(std::io::ErrorKind::InvalidInput, "no parent"),
        })?
        .to_path_buf();
    let assets = doc_dir.join("assets");
    fs::create_dir_all(&assets).map_err(|e| AppError::Io {
        context: "create assets dir".into(),
        source: e,
    })?;

    for attempt in 0..1000u32 {
        let candidate = if attempt == 0 {
            format!("{stem}{ext}")
        } else {
            format!("{stem}-{attempt}{ext}")
        };
        let dest = assets.join(&candidate);
        if dest.exists() {
            let existing = fs::metadata(&dest).map(|m| m.len()).unwrap_or(u64::MAX);
            if existing == size {
                return Ok((dest, format!("assets/{candidate}")));
            }
            continue;
        }
        return Ok((dest, format!("assets/{candidate}")));
    }
    Err(AppError::Io {
        context: "too many files with the same name".into(),
        source: std::io::Error::new(std::io::ErrorKind::AlreadyExists, "duplicate"),
    })
}

/// 把一张媒体文件复制到文档同级的 `assets/` 下，返回可写进 markdown 的相对名。
///
/// 为什么复制而不是引用原路径：markdown 里写绝对路径在这台机器能看、换台机器
/// 就裂图；写 `assets/名字` 跟着文档走，doc 一起搬也不丢。
fn copy_into_assets(doc_path: &str, src_path: &str) -> Result<ImportedMedia, AppError> {
    let src = PathBuf::from(src_path);
    let meta = fs::metadata(&src).map_err(|e| AppError::Io {
        context: "stat media source".into(),
        source: e,
    })?;
    if !meta.is_file() {
        return Err(AppError::Io {
            context: "media source is not a file".into(),
            source: std::io::Error::new(std::io::ErrorKind::InvalidInput, "not a file"),
        });
    }

    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("asset")
        .to_string();
    let ext = src
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| format!(".{s}"))
        .unwrap_or_default();

    let (dest, name) = pick_assets_target(doc_path, &stem, &ext, meta.len())?;
    fs::copy(&src, &dest).map_err(|e| AppError::Io {
        context: "copy media into assets".into(),
        source: e,
    })?;
    Ok(ImportedMedia {
        path: dest.to_string_lossy().to_string(),
        name,
    })
}

/// 字节版的落点选择：同名同内容才复用。剪贴板图片没有源路径，不能只比大小——
/// 两张不同的图恰好等长时，按大小复用会把用户的第二张图换成第一张。
fn pick_bytes_target(
    doc_path: &str,
    stem: &str,
    ext: &str,
    bytes: &[u8],
) -> Result<(PathBuf, String), AppError> {
    let doc_dir = Path::new(doc_path)
        .parent()
        .ok_or_else(|| AppError::Io {
            context: "document has no parent directory".into(),
            source: std::io::Error::new(std::io::ErrorKind::InvalidInput, "no parent"),
        })?
        .to_path_buf();
    let assets = doc_dir.join("assets");
    fs::create_dir_all(&assets).map_err(|e| AppError::Io {
        context: "create assets dir".into(),
        source: e,
    })?;

    for attempt in 0..1000u32 {
        let candidate = if attempt == 0 {
            format!("{stem}{ext}")
        } else {
            format!("{stem}-{attempt}{ext}")
        };
        let dest = assets.join(&candidate);
        if dest.exists() {
            if fs::read(&dest)
                .map(|existing| existing == bytes)
                .unwrap_or(false)
            {
                return Ok((dest, format!("assets/{candidate}")));
            }
            continue;
        }
        return Ok((dest, format!("assets/{candidate}")));
    }
    Err(AppError::Io {
        context: "too many files with the same name".into(),
        source: std::io::Error::new(std::io::ErrorKind::AlreadyExists, "duplicate"),
    })
}

/// 把前端传来的字节写入文档同级 `assets/`：剪贴板没有源路径，字节经 base64 传来。
fn write_bytes_into_assets(
    doc_path: &str,
    suggested_name: &str,
    bytes: &[u8],
) -> Result<ImportedMedia, AppError> {
    let src = Path::new(suggested_name);
    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("asset")
        .to_string();
    let ext = src
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| format!(".{s}"))
        .unwrap_or_default();

    let (dest, name) = pick_bytes_target(doc_path, &stem, &ext, bytes)?;
    write_bytes_atomic(&dest, bytes)?;
    Ok(ImportedMedia {
        path: dest.to_string_lossy().to_string(),
        name,
    })
}

#[tauri::command]
pub async fn import_media_file(
    doc_path: String,
    src_path: String,
) -> Result<ImportedMedia, AppError> {
    tokio::task::spawn_blocking(move || copy_into_assets(&doc_path, &src_path))
        .await
        .map_err(|e| AppError::Io {
            context: "import media task".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

/// 把剪贴板图片（base64 字节）写入文档同级 `assets/`，返回 markdown 相对名。
#[tauri::command]
pub async fn import_media_bytes(
    doc_path: String,
    base64: String,
    suggested_name: String,
) -> Result<ImportedMedia, AppError> {
    tokio::task::spawn_blocking(move || {
        use base64::Engine as _;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(base64.trim())
            .map_err(|e| AppError::Validation {
                context: "import media bytes".into(),
                message: format!("base64 解码失败: {e}"),
            })?;
        write_bytes_into_assets(&doc_path, &suggested_name, &bytes)
    })
    .await
    .map_err(|e| AppError::Io {
        context: "import media bytes task".into(),
        source: std::io::Error::other(e.to_string()),
    })?
}

#[cfg(test)]
mod import_media_tests {
    use super::copy_into_assets;
    use std::fs;

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("biaoyue-media-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn copies_next_to_document_and_returns_relative_name() {
        let dir = temp_dir("copy");
        let doc = dir.join("note.md");
        fs::write(&doc, "# t").unwrap();
        let src = dir.join("pic.png");
        fs::write(&src, b"PNG").unwrap();

        let got = copy_into_assets(doc.to_str().unwrap(), src.to_str().unwrap()).unwrap();
        assert_eq!(got.name, "assets/pic.png");
        assert_eq!(fs::read(dir.join("assets/pic.png")).unwrap(), b"PNG");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn same_content_is_reused_and_different_content_gets_a_suffix() {
        let dir = temp_dir("dedupe");
        let doc = dir.join("note.md");
        fs::write(&doc, "# t").unwrap();
        let src = dir.join("pic.png");
        fs::write(&src, b"AAA").unwrap();

        assert_eq!(
            copy_into_assets(doc.to_str().unwrap(), src.to_str().unwrap())
                .unwrap()
                .name,
            "assets/pic.png"
        );
        // 同样大小：复用，不产生副本
        assert_eq!(
            copy_into_assets(doc.to_str().unwrap(), src.to_str().unwrap())
                .unwrap()
                .name,
            "assets/pic.png"
        );
        // 同名不同大小：退位
        fs::write(&src, b"BBBB").unwrap();
        assert_eq!(
            copy_into_assets(doc.to_str().unwrap(), src.to_str().unwrap())
                .unwrap()
                .name,
            "assets/pic-1.png"
        );
        let _ = fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod import_media_bytes_tests {
    use super::{import_media_bytes, write_bytes_into_assets};
    use std::fs;

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("biaoyue-media-bytes-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn doc_in(dir: &std::path::Path) -> String {
        let doc = dir.join("note.md");
        fs::write(&doc, "# t").unwrap();
        doc.to_string_lossy().into_owned()
    }

    #[test]
    fn writes_bytes_and_returns_relative_name() {
        let dir = temp_dir("write");
        let doc = doc_in(&dir);
        let got = write_bytes_into_assets(&doc, "pasted-image.png", b"PNGDATA").unwrap();
        assert_eq!(got.name, "assets/pasted-image.png");
        assert_eq!(
            got.path,
            dir.join("assets/pasted-image.png")
                .to_string_lossy()
                .to_string()
        );
        assert_eq!(
            fs::read(dir.join("assets/pasted-image.png")).unwrap(),
            b"PNGDATA"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn duplicate_bytes_reuse_existing_file() {
        let dir = temp_dir("dedupe");
        let doc = doc_in(&dir);
        let first = write_bytes_into_assets(&doc, "pic.png", b"AAA").unwrap();
        let second = write_bytes_into_assets(&doc, "pic.png", b"AAA").unwrap();
        assert_eq!(first.name, "assets/pic.png");
        assert_eq!(second.name, "assets/pic.png");
        assert_eq!(fs::read_dir(dir.join("assets")).unwrap().count(), 1);
        // 同名不同字节：退位，不覆盖
        let third = write_bytes_into_assets(&doc, "pic.png", b"BBBB").unwrap();
        assert_eq!(third.name, "assets/pic-1.png");
        assert_eq!(fs::read(dir.join("assets/pic.png")).unwrap(), b"AAA");
        assert_eq!(fs::read(dir.join("assets/pic-1.png")).unwrap(), b"BBBB");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn same_length_different_bytes_do_not_reuse() {
        let dir = temp_dir("samelength");
        let doc = doc_in(&dir);
        let first = write_bytes_into_assets(&doc, "pic.png", b"AAA").unwrap();
        let second = write_bytes_into_assets(&doc, "pic.png", b"BBB").unwrap();
        assert_eq!(first.name, "assets/pic.png");
        assert_eq!(second.name, "assets/pic-1.png");
        assert_eq!(fs::read(dir.join("assets/pic.png")).unwrap(), b"AAA");
        assert_eq!(fs::read(dir.join("assets/pic-1.png")).unwrap(), b"BBB");
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn command_decodes_base64_and_imports() {
        let dir = temp_dir("cmd");
        let doc = doc_in(&dir);
        let got = import_media_bytes(doc, "UE5HREFUQQ==".into(), "pasted.png".into())
            .await
            .unwrap();
        assert_eq!(got.name, "assets/pasted.png");
        assert_eq!(fs::read(dir.join("assets/pasted.png")).unwrap(), b"PNGDATA");
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn command_rejects_invalid_base64() {
        let dir = temp_dir("bad");
        let doc = doc_in(&dir);
        let err = match import_media_bytes(doc, "not base64!!".into(), "pasted.png".into()).await {
            Ok(_) => panic!("非法 base64 应被拒绝"),
            Err(e) => e,
        };
        assert!(matches!(err, crate::errors::AppError::Validation { .. }));
        assert!(!dir.join("assets").exists());
        let _ = fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod csp_asset_guard_tests {
    use super::*;
    use serde_json::Value;
    use tauri::Manager;

    fn security() -> Value {
        let conf: Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        conf["app"]["security"].clone()
    }

    fn tokens<'a>(v: &'a Value, key: &str) -> Vec<&'a str> {
        v[key].as_str().expect(key).split_whitespace().collect()
    }

    #[test]
    fn 主窗口_csp_收紧至显式白名单() {
        let sec = security();
        let csp = &sec["csp"];
        assert!(csp.is_object(), "csp 必须非 null");
        assert_eq!(csp["default-src"].as_str(), Some("'self'"));
        assert_eq!(csp["object-src"].as_str(), Some("'none'"));
        assert_eq!(csp["base-uri"].as_str(), Some("'self'"));
        assert_eq!(csp["script-src-attr"].as_str(), Some("'none'"));

        let script = tokens(csp, "script-src");
        assert!(script.contains(&"'self'"));
        assert!(script.contains(&"'unsafe-inline'"));
        assert!(script.contains(&"'wasm-unsafe-eval'"));
        assert!(!script.contains(&"'unsafe-eval'"));
        assert!(!script
            .iter()
            .any(|t| t.starts_with("http:") || t.starts_with("https:") || *t == "*"));

        assert!(tokens(csp, "style-src").contains(&"'unsafe-inline'"));
        let img = tokens(csp, "img-src");
        assert!(img.contains(&"asset:") && img.contains(&"http://asset.localhost"));
        let media = tokens(csp, "media-src");
        assert!(media.contains(&"asset:") && media.contains(&"http://asset.localhost"));
        assert!(media.contains(&"media:") && media.contains(&"http://media.localhost"));
        assert!(tokens(csp, "frame-src").contains(&"asset:"));
        assert!(tokens(csp, "connect-src").contains(&"ipc:"));
        assert!(tokens(csp, "connect-src").contains(&"http://ipc.localhost"));
        assert!(sec["dangerousDisableAssetCspModification"]
            .as_bool()
            .unwrap_or(false));
    }

    #[test]
    fn dev_csp_保留_vite_hmr_与本地脚本() {
        let sec = security();
        let dev = &sec["devCsp"];
        assert!(dev.is_object(), "devCsp 必须配置");
        let connect = tokens(dev, "connect-src");
        assert!(connect.contains(&"ws://localhost:1420"));
        assert!(connect.contains(&"http://localhost:1420"));
        assert!(connect.contains(&"ws://127.0.0.1:1420"));
        assert!(tokens(dev, "script-src").contains(&"'unsafe-inline'"));
        assert!(tokens(dev, "frame-src").contains(&"asset:"));
    }

    #[test]
    fn asset_protocol_scope_收紧且不再全盘通配() {
        let sec = security();
        let proto = &sec["assetProtocol"];
        assert_eq!(proto["enable"].as_bool(), Some(true));
        let scope = proto["scope"].as_array().expect("scope 白名单数组");
        assert!(!scope.is_empty());
        for pattern in scope {
            let p = pattern.as_str().expect("scope 项为字符串");
            assert!(!p.is_empty());
            assert!(p != "**" && p != "/**" && p != "*", "不得保留全盘通配 {p}");
        }
        let patterns: Vec<&str> = scope.iter().filter_map(Value::as_str).collect();
        assert!(patterns.contains(&"$HOME/**"));
        assert!(patterns.contains(&"$APPCONFIG/**"));
        assert!(patterns.iter().any(|p| p.starts_with("/Volumes/")));
    }

    #[test]
    fn 打开文件后运行时_asset_scope_允许文件与同目录资源() {
        let app = tauri::test::mock_app();
        let handle = app.handle().clone();
        let dir = std::env::temp_dir().join(format!("biaoyue-asset-scope-{}", std::process::id()));
        let assets = dir.join("assets");
        std::fs::create_dir_all(&assets).unwrap();
        let doc = dir.join("doc.md");
        let pic = assets.join("pic.png");
        std::fs::write(&doc, "# x").unwrap();
        std::fs::write(&pic, b"png").unwrap();
        let scope = handle.asset_protocol_scope();
        assert!(!scope.is_allowed(&pic), "未打开目录不在 scope 中");
        allow_asset_scope_for_path(&handle, &doc);
        assert!(scope.is_allowed(&doc), "已打开文档可读");
        assert!(scope.is_allowed(&pic), "同目录资源可经 asset 读取");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
