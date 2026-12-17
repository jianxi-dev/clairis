//! 临时文档句柄与只读边界（viewer-document-foundations 票 2.1）。
//!
//! 用户经界面打开文件时，宿主签发**临时文档句柄**：canonical 路径 + 文件身份
//! （dev/ino + mtime + size）+ 内容 sha256 revision。句柄只读、只对当前这一份
//! 文档生效。后续文档智能功能只接受句柄，不接受模型生成的绝对路径。
//!
//! 与旧命令（`open_file_direct` / `save_file` / `read_file_base64`）的区别：
//! 旧命令接受任意绝对路径、语义混杂；本模块是新增的受控读取族，签发与读取都
//! 绑定到同一份 canonical 文档，越权读被拒。
//!
//! 路径安全：realpath 归一 → 拒绝符号链接逃逸与父目录穿越 → 打开后按文件身份
//! 复核（反 TOCTOU）。

use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::errors::AppError;

/// 单份文档的只读句柄。`readonly` 恒为 `true`，序列化给前端时保持 camelCase。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentHandle {
    pub id: String,
    pub canonical_path: String,
    /// 文件身份：`dev:ino`（Unix）。非 Unix 平台为 `size:mtime` 的稳定串。
    pub identity: String,
    /// 内容 sha256（64 位十六进制）。
    pub revision: String,
    pub readonly: bool,
}

/// 引用定位器（票 2.3）：指向文档内某一具体位置。六个子字段全部可选，
/// 按文档类型取用（表格用 `sheet`/`range`，Markdown 用 `headingPath`，
/// 幻灯片用 `slide`/`shapeId`，通用单元用 `unitId`）。无定位信息时
/// `locator` 仍序列化为对象（空对象），保证前端形状稳定。
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SourceLocator {
    /// 工作表名（xlsx）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sheet: Option<String>,
    /// 单元格区间（xlsx），如 `A1:B2`。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub range: Option<String>,
    /// 标题路径（Markdown），如 `["第一章", "1.1"]`。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub heading_path: Option<Vec<String>>,
    /// 幻灯片序号（pptx，从 1 起）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slide: Option<u32>,
    /// 形状 id（pptx / drawio）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shape_id: Option<String>,
    /// 通用单元 id（docx 段落 / 其他结构化单元）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit_id: Option<String>,
}

/// 统一引用结构（票 2.3）：引用 chip / 证据卡 / 数据源分组共享的引用模型。
///
/// - `doc_key`：持久身份（source + 归一化相对路径），跨会话稳定。
/// - `revision`：内容 sha256，单独记录用于 stale 检测（与 `doc_key` 解耦）。
/// - `locator`：可选定位；无字段时序列化为空对象，形状稳定。
///
/// 字段名与前端 `src/types/index.ts` 的 `SourceRef` 接口逐一对齐（camelCase）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SourceRef {
    /// 数据源 id（如 `local` / `web` / 某连接器 id）。
    pub source_id: String,
    /// 持久身份：source + 归一化相对路径。
    pub doc_key: String,
    /// 文档类型（如 `markdown` / `xlsx` / `pptx`），与前端 `FileKind` 口径一致。
    pub kind: String,
    /// 人类可读标题。
    pub title: String,
    /// 定位器；无定位信息时为空对象。
    pub locator: SourceLocator,
    /// 引用原文摘录（可为空串）。
    pub quote: String,
    /// 内容 sha256（64 位十六进制），用于 stale 检测。
    pub revision: String,
    /// 捕获时间（ISO 8601，如 `2026-12-17T10:00:00.000Z`）。
    pub captured_at: String,
}

/// 句柄签发时记录的文件身份，用于读取时复核（反 TOCTOU）。
#[derive(Debug, Clone)]
struct Identity {
    dev: u64,
    ino: u64,
    mtime_secs: i64,
    mtime_nanos: u32,
    size: u64,
}

impl Identity {
    fn of(meta: &fs::Metadata) -> Self {
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            Self {
                dev: meta.dev(),
                ino: meta.ino(),
                mtime_secs: meta.mtime(),
                mtime_nanos: meta.mtime_nsec() as u32,
                size: meta.len(),
            }
        }
        #[cfg(not(unix))]
        {
            let modified = meta.modified().ok();
            let (secs, nanos) = modified
                .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| (d.as_secs() as i64, d.subsec_nanos()))
                .unwrap_or((0, 0));
            Self {
                dev: 0,
                ino: 0,
                mtime_secs: secs,
                mtime_nanos: nanos,
                size: meta.len(),
            }
        }
    }

    fn label(&self) -> String {
        #[cfg(unix)]
        {
            format!("{}:{}", self.dev, self.ino)
        }
        #[cfg(not(unix))]
        {
            format!("{}:{}", self.size, self.mtime_secs)
        }
    }

    fn matches(&self, other: &Identity) -> bool {
        self.dev == other.dev
            && self.ino == other.ino
            && self.mtime_secs == other.mtime_secs
            && self.mtime_nanos == other.mtime_nanos
            && self.size == other.size
    }
}

/// 注册表条目：句柄 + 签发时的身份 + 签发时的 revision。
#[derive(Debug, Clone)]
struct Issued {
    handle: DocumentHandle,
    identity: Identity,
}

#[derive(Default)]
struct Registry {
    by_id: HashMap<String, Issued>,
    seq: u64,
}

fn registry() -> &'static Mutex<Registry> {
    static REGISTRY: OnceLock<Mutex<Registry>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(Registry::default()))
}

fn validation(context: &str, message: impl Into<String>) -> AppError {
    AppError::Validation {
        context: context.into(),
        message: message.into(),
    }
}

fn io(context: &str, source: std::io::Error) -> AppError {
    AppError::Io {
        context: context.into(),
        source,
    }
}

/// 把路径归一为 realpath（解析符号链接、`.`、`..`）。
///
/// 拒绝：路径不存在、不是普通文件、含父目录穿越分量（归一前）、或归一后落在
/// 允许根之外。允许根为 `None` 时只拒绝符号链接逃逸（归一后必须仍是普通文件）。
fn canonicalize_document(path: &Path, root: Option<&Path>) -> Result<PathBuf, AppError> {
    if path.as_os_str().is_empty() {
        return Err(validation("document_service", "路径为空"));
    }
    // 父目录穿越：归一前就拒绝，避免 `a/../../etc/passwd` 这类输入。
    if path
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err(validation(
            "document_service",
            format!("拒绝父目录穿越：{}", path.display()),
        ));
    }
    let canonical = fs::canonicalize(path).map_err(|e| {
        io(&format!("realpath {}", path.display()), e)
    })?;
    if !canonical.is_file() {
        return Err(validation(
            "document_service",
            format!("不是普通文件：{}", canonical.display()),
        ));
    }
    if let Some(root) = root {
        let root = fs::canonicalize(root)
            .map_err(|e| io(&format!("realpath root {}", root.display()), e))?;
        if !canonical.starts_with(&root) {
            return Err(validation(
                "document_service",
                format!(
                    "拒绝越界读取：{} 不在允许根 {} 内",
                    canonical.display(),
                    root.display()
                ),
            ));
        }
    }
    Ok(canonical)
}

/// 读取文件身份 + 内容，返回 (identity, revision, bytes)。
fn read_identity_and_bytes(path: &Path) -> Result<(Identity, String, Vec<u8>), AppError> {
    let meta = fs::metadata(path).map_err(|e| io(&format!("stat {}", path.display()), e))?;
    let identity = Identity::of(&meta);
    let bytes = fs::read(path).map_err(|e| io(&format!("read {}", path.display()), e))?;
    let revision = sha256_hex(&bytes);
    Ok((identity, revision, bytes))
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

/// 签发句柄：归一路径 → 读身份 + revision → 登记。
///
/// `root` 为 `Some` 时强制越界检查（测试用）；生产路径传 `None`（用户经界面
/// 打开的文件本就来自系统对话框 / 拖拽，无固定根）。
pub fn issue_handle(path: &Path, root: Option<&Path>) -> Result<DocumentHandle, AppError> {
    let canonical = canonicalize_document(path, root)?;
    let (identity, revision, _bytes) = read_identity_and_bytes(&canonical)?;
    let handle = DocumentHandle {
        id: String::new(),
        canonical_path: canonical.to_string_lossy().into_owned(),
        identity: identity.label(),
        revision,
        readonly: true,
    };
    let mut reg = registry().lock().map_err(|_| {
        validation("document_service", "句柄注册表锁中毒")
    })?;
    reg.seq += 1;
    let id = format!("doc-{}", reg.seq);
    let handle = DocumentHandle { id: id.clone(), ..handle };
    reg.by_id.insert(
        id,
        Issued {
            handle: handle.clone(),
            identity,
        },
    );
    Ok(handle)
}

/// 经句柄读取文档字节：校验句柄存在、目标路径与句柄 canonical 路径一致、
/// 文件身份未变（反 TOCTOU）。返回 (bytes, revision)。
pub fn read_via_handle(
    handle_id: &str,
    requested_path: &Path,
) -> Result<(Vec<u8>, String), AppError> {
    let issued = {
        let reg = registry().lock().map_err(|_| {
            validation("document_service", "句柄注册表锁中毒")
        })?;
        reg.by_id
            .get(handle_id)
            .cloned()
            .ok_or_else(|| validation("document_service", format!("未知句柄：{handle_id}")))?
    };

    let canonical = PathBuf::from(&issued.handle.canonical_path);
    let requested = canonicalize_document(requested_path, None)?;
    if requested != canonical {
        return Err(validation(
            "document_service",
            format!(
                "句柄 {} 只对 {} 生效，拒绝读取 {}",
                handle_id,
                canonical.display(),
                requested.display()
            ),
        ));
    }

    let (identity, revision, bytes) = read_identity_and_bytes(&canonical)?;
    if !issued.identity.matches(&identity) {
        return Err(validation(
            "document_service",
            format!(
                "文件身份已变化（TOCTOU）：{} 签发时 {}，现在 {}",
                canonical.display(),
                issued.identity.label(),
                identity.label()
            ),
        ));
    }
    Ok((bytes, revision))
}

/// 经句柄读取文本（UTF-8）。二进制内容返回可读错误。
pub fn read_text_via_handle(handle_id: &str, requested_path: &Path) -> Result<String, AppError> {
    let (bytes, _revision) = read_via_handle(handle_id, requested_path)?;
    String::from_utf8(bytes).map_err(|_| {
        validation(
            "document_service",
            "文档不是有效的 UTF-8 文本，无法按文本读取",
        )
    })
}

/// 经界面打开文件时签发临时只读句柄（canonical 路径 + 文件身份 + sha256 revision）。
#[tauri::command]
pub async fn document_open_handle(path: String) -> Result<DocumentHandle, AppError> {
    let path_buf = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || issue_handle(&path_buf, None))
        .await
        .map_err(|e| io("document_open_handle task join", std::io::Error::other(e.to_string())))?
}

/// 经句柄读取文档文本（只读、只对句柄所属文档生效）。
#[tauri::command]
pub async fn document_read_handle(
    handle_id: String,
    path: String,
) -> Result<String, AppError> {
    let path_buf = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || read_text_via_handle(&handle_id, &path_buf))
        .await
        .map_err(|e| io("document_read_handle task join", std::io::Error::other(e.to_string())))?
}

/// 测试辅助：清空注册表，隔离用例。
#[cfg(test)]
fn reset_registry() {
    if let Ok(mut reg) = registry().lock() {
        reg.by_id.clear();
        reg.seq = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "biaoyue-doc-service-{tag}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn handle_revision_matches_content_sha256() {
        reset_registry();
        let dir = temp_dir("revision");
        let file = dir.join("note.md");
        fs::write(&file, b"# hello\n").unwrap();

        let handle = issue_handle(&file, None).unwrap();
        assert_eq!(handle.revision.len(), 64, "revision 必须是 64 位十六进制");
        assert!(handle.revision.chars().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(handle.revision, sha256_hex(b"# hello\n"));
        assert!(handle.readonly);
        assert_eq!(handle.canonical_path, file.canonicalize().unwrap().to_string_lossy());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_via_handle_returns_content() {
        reset_registry();
        let dir = temp_dir("read");
        let file = dir.join("note.md");
        fs::write(&file, b"content").unwrap();

        let handle = issue_handle(&file, None).unwrap();
        let text = read_text_via_handle(&handle.id, &file).unwrap();
        assert_eq!(text, "content");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn reading_a_different_path_than_the_handle_is_rejected() {
        reset_registry();
        let dir = temp_dir("wrongpath");
        let a = dir.join("a.md");
        let b = dir.join("b.md");
        fs::write(&a, b"aaa").unwrap();
        fs::write(&b, b"bbb").unwrap();

        let handle = issue_handle(&a, None).unwrap();
        let err = read_text_via_handle(&handle.id, &b).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn unknown_handle_is_rejected() {
        reset_registry();
        let dir = temp_dir("unknown");
        let file = dir.join("note.md");
        fs::write(&file, b"x").unwrap();
        let err = read_text_via_handle("doc-does-not-exist", &file).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parent_traversal_is_rejected() {
        reset_registry();
        let dir = temp_dir("traversal");
        let file = dir.join("note.md");
        fs::write(&file, b"x").unwrap();
        let evil = dir.join("sub").join("..").join("note.md");
        fs::create_dir_all(dir.join("sub")).unwrap();
        let err = issue_handle(&evil, None).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn out_of_root_read_is_rejected() {
        reset_registry();
        let root = temp_dir("root");
        let outside = temp_dir("outside");
        let inside = root.join("in.md");
        let out = outside.join("out.md");
        fs::write(&inside, b"in").unwrap();
        fs::write(&out, b"out").unwrap();

        // 越界路径签发被拒
        let err = issue_handle(&out, Some(&root)).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");

        // 根内路径签发成功
        let handle = issue_handle(&inside, Some(&root)).unwrap();
        assert!(read_text_via_handle(&handle.id, &inside).is_ok());
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[cfg(unix)]
    #[test]
    fn symlink_escape_is_rejected() {
        reset_registry();
        let root = temp_dir("symlink-root");
        let outside = temp_dir("symlink-outside");
        let secret = outside.join("secret.md");
        fs::write(&secret, b"secret").unwrap();
        let link = root.join("link.md");
        std::os::unix::fs::symlink(&secret, &link).unwrap();

        // 允许根 = root：符号链接指向根外，realpath 后越界 → 拒绝
        let err = issue_handle(&link, Some(&root)).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn toctou_identity_change_is_rejected() {
        reset_registry();
        let dir = temp_dir("toctou");
        let file = dir.join("note.md");
        fs::write(&file, b"original").unwrap();

        let handle = issue_handle(&file, None).unwrap();
        // 签发后替换文件（内容 + 身份都变）
        fs::write(&file, b"tampered-longer").unwrap();

        let err = read_text_via_handle(&handle.id, &file).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn non_utf8_content_rejected_as_text() {
        reset_registry();
        let dir = temp_dir("binary");
        let file = dir.join("bin.md");
        fs::write(&file, [0xff, 0xfe, 0x00, 0x01]).unwrap();
        let handle = issue_handle(&file, None).unwrap();
        let err = read_text_via_handle(&handle.id, &file).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn source_ref_serializes_exact_camel_case_key_set() {
        let full = SourceRef {
            source_id: "local".into(),
            doc_key: "local:notes/a.md".into(),
            kind: "markdown".into(),
            title: "A".into(),
            locator: SourceLocator {
                sheet: Some("Sheet1".into()),
                range: Some("A1:B2".into()),
                heading_path: Some(vec!["第一章".into(), "1.1".into()]),
                slide: Some(3),
                shape_id: Some("shape-9".into()),
                unit_id: Some("p-12".into()),
            },
            quote: "引文".into(),
            revision: "a".repeat(64),
            captured_at: "2026-12-17T10:00:00.000Z".into(),
        };
        let value = serde_json::to_value(&full).unwrap();
        let obj = value.as_object().unwrap();
        let mut keys: Vec<&str> = obj.keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            vec![
                "capturedAt",
                "docKey",
                "kind",
                "locator",
                "quote",
                "revision",
                "sourceId",
                "title",
            ],
            "SourceRef 顶层键集必须与前端接口逐一对齐"
        );

        let loc = obj["locator"].as_object().unwrap();
        let mut loc_keys: Vec<&str> = loc.keys().map(String::as_str).collect();
        loc_keys.sort_unstable();
        assert_eq!(
            loc_keys,
            vec!["headingPath", "range", "shapeId", "sheet", "slide", "unitId"],
            "locator 子键集必须与前端接口逐一对齐"
        );
    }

    #[test]
    fn source_ref_empty_locator_serializes_as_object() {
        let bare = SourceRef {
            source_id: "local".into(),
            doc_key: "local:notes/a.md".into(),
            kind: "markdown".into(),
            title: "A".into(),
            locator: SourceLocator::default(),
            quote: String::new(),
            revision: "a".repeat(64),
            captured_at: "2026-12-17T10:00:00.000Z".into(),
        };
        let value = serde_json::to_value(&bare).unwrap();
        let loc = &value["locator"];
        assert!(loc.is_object(), "空 locator 必须序列化为对象，got {loc}");
        assert_eq!(loc.as_object().unwrap().len(), 0, "空 locator 不含任何子键");
        // 往返一致：反序列化后 locator 仍为空对象。
        let back: SourceRef = serde_json::from_value(value).unwrap();
        assert_eq!(back.locator, SourceLocator::default());
    }
}