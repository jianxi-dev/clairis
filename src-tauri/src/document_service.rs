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
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::errors::AppError;
use crate::evidence::{truncate_utf8, EvidenceUnit, UnitKind, MAX_EVIDENCE_UNIT_BYTES};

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
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(validation(
            "document_service",
            format!("拒绝父目录穿越：{}", path.display()),
        ));
    }
    let canonical =
        fs::canonicalize(path).map_err(|e| io(&format!("realpath {}", path.display()), e))?;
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
    let mut reg = registry()
        .lock()
        .map_err(|_| validation("document_service", "句柄注册表锁中毒"))?;
    reg.seq += 1;
    let id = format!("doc-{}", reg.seq);
    let handle = DocumentHandle {
        id: id.clone(),
        ..handle
    };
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
        let reg = registry()
            .lock()
            .map_err(|_| validation("document_service", "句柄注册表锁中毒"))?;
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
        .map_err(|e| {
            io(
                "document_open_handle task join",
                std::io::Error::other(e.to_string()),
            )
        })?
}

/// 经句柄读取文档文本（只读、只对句柄所属文档生效）。
#[tauri::command]
pub async fn document_read_handle(handle_id: String, path: String) -> Result<String, AppError> {
    let path_buf = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || read_text_via_handle(&handle_id, &path_buf))
        .await
        .map_err(|e| {
            io(
                "document_read_handle task join",
                std::io::Error::other(e.to_string()),
            )
        })?
}

/// 结构单元的内部表示：稳定 unitId + 种类 + 标题 + 定位 + 文本。
/// 由四种格式的解析结果归一而来，`outline_via_handle` / `read_units_via_handle`
/// 只消费这一种形状。
#[derive(Debug, Clone)]
struct DocUnit {
    unit_id: String,
    kind: UnitKind,
    title: String,
    heading_path: Vec<String>,
    sheet: Option<String>,
    range: Option<String>,
    text: String,
}

/// `doc_outline` 的输出项：单元引用 + 证据单元（含 sourceRef 锚点）。
/// 序列化为 camelCase；不含任何文件路径字段。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OutlineItem {
    evidence_id: String,
    unit_id: String,
    unit_kind: String,
    title: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    heading_path: Vec<String>,
    excerpt: String,
    locator: SourceLocator,
    source_ref: SourceRef,
}

/// 默认单元上限（`limit` 缺省 / 越界时用）。
const DEFAULT_STRUCTURE_LIMIT: usize = 200;
/// 单元文本进入证据前的截断上限（与证据 8KB 预算一致）。
const UNIT_TEXT_LIMIT: usize = MAX_EVIDENCE_UNIT_BYTES;

fn structure_limit(limit: Option<usize>) -> usize {
    limit
        .filter(|n| *n > 0)
        .unwrap_or(DEFAULT_STRUCTURE_LIMIT)
        .min(1000)
}

/// 由 canonical 扩展名判定结构格式（docx / xlsx / drawio / markdown）。
fn structure_kind(canonical: &Path) -> &'static str {
    match canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("docx") => "docx",
        Some("xlsx") => "xlsx",
        Some("drawio") => "drawio",
        _ => "markdown",
    }
}

fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339()
}

/// 把 `DocUnit` 转成证据单元（`ev-<n>` 进程级发号），sourceRef 用 docKey 短身份，
/// 不携带 canonical 路径。
fn unit_to_evidence(
    unit: &DocUnit,
    kind: &str,
    title: &str,
    revision: &str,
    doc_key: &str,
) -> EvidenceUnit {
    let (text, truncated) = truncate_utf8(&unit.text, UNIT_TEXT_LIMIT);
    let mut gaps = Vec::new();
    if truncated {
        gaps.push(format!(
            "truncated: text 超过 {UNIT_TEXT_LIMIT} 字节，已按 UTF-8 边界截断"
        ));
    }
    EvidenceUnit {
        evidence_id: crate::evidence::next_evidence_id(),
        source_ref: SourceRef {
            source_id: "local-doc".into(),
            doc_key: doc_key.to_string(),
            kind: kind.to_string(),
            title: title.to_string(),
            locator: SourceLocator {
                sheet: unit.sheet.clone(),
                range: unit.range.clone(),
                heading_path: (!unit.heading_path.is_empty()).then(|| unit.heading_path.clone()),
                slide: None,
                shape_id: None,
                unit_id: Some(unit.unit_id.clone()),
            },
            quote: unit.text.chars().take(200).collect(),
            revision: revision.to_string(),
            captured_at: now_iso(),
        },
        unit_kind: unit.kind,
        text,
        score: 1.0,
        gaps,
    }
}

/// 内部：按句柄取 canonical 并复核身份（复用 `read_via_handle` 的 TOCTOU 检查），
/// 返回 (canonical, revision)。
fn resolve_canonical(handle_id: &str) -> Result<(PathBuf, String), AppError> {
    let issued = {
        let reg = registry()
            .lock()
            .map_err(|_| validation("document_service", "句柄注册表锁中毒"))?;
        reg.by_id
            .get(handle_id)
            .cloned()
            .ok_or_else(|| validation("document_service", format!("未知句柄：{handle_id}")))?
    };
    // 复用既有只读边界：canonical 归一 + 文件身份复核 + 内容读取。
    let (bytes, revision) = read_via_handle(handle_id, Path::new(&issued.handle.canonical_path))?;
    let _ = bytes;
    Ok((PathBuf::from(&issued.handle.canonical_path), revision))
}

fn parse_docx_units(path: &Path) -> Result<Vec<DocUnit>, AppError> {
    let units = crate::docx_viewer::read_docx_structure(path)?;
    Ok(units
        .into_iter()
        .map(|u| {
            let (kind, text) = match &u.body {
                crate::docx_viewer::DocxStructureBody::Paragraph { runs, .. } => (
                    UnitKind::Paragraph,
                    runs.iter().map(|r| r.text.as_str()).collect::<String>(),
                ),
                crate::docx_viewer::DocxStructureBody::Heading { runs, .. } => (
                    UnitKind::Heading,
                    runs.iter().map(|r| r.text.as_str()).collect::<String>(),
                ),
                crate::docx_viewer::DocxStructureBody::List { runs, .. } => (
                    UnitKind::List,
                    runs.iter().map(|r| r.text.as_str()).collect::<String>(),
                ),
                crate::docx_viewer::DocxStructureBody::Table(rows) => {
                    let mut text = String::new();
                    for (ri, row) in rows.iter().enumerate() {
                        if ri > 0 {
                            text.push('\n');
                        }
                        let cells: Vec<String> = row
                            .iter()
                            .map(|cell| {
                                let mut parts = Vec::new();
                                for b in &cell.blocks {
                                    parts.push(docx_block_text(b));
                                }
                                parts.join(" ")
                            })
                            .collect();
                        text.push_str(&cells.join("\t"));
                    }
                    (UnitKind::Table, text)
                }
            };
            let title = if text.is_empty() {
                u.block_key.clone()
            } else {
                text.chars().take(80).collect()
            };
            DocUnit {
                unit_id: u.block_key,
                kind,
                title,
                heading_path: u.heading_path,
                sheet: None,
                range: None,
                text,
            }
        })
        .collect())
}

/// 递归展开 `DocBlock` 文本（表格单元格内可能嵌段落 / 嵌套表格）。
fn docx_block_text(block: &crate::docx_viewer::DocBlock) -> String {
    match block {
        crate::docx_viewer::DocBlock::Paragraph { runs, .. }
        | crate::docx_viewer::DocBlock::Heading { runs, .. } => {
            runs.iter().map(|r| r.text.as_str()).collect()
        }
        crate::docx_viewer::DocBlock::List { items, .. } => items
            .iter()
            .flat_map(|para| para.iter())
            .map(docx_block_text)
            .collect::<Vec<_>>()
            .join(" "),
        crate::docx_viewer::DocBlock::Table { rows } => rows
            .iter()
            .map(|row| {
                row.iter()
                    .map(|cell| {
                        cell.iter()
                            .map(docx_block_text)
                            .collect::<Vec<_>>()
                            .join(" ")
                    })
                    .collect::<Vec<_>>()
                    .join("\t")
            })
            .collect::<Vec<_>>()
            .join("\n"),
    }
}

fn parse_xlsx_units(path: &Path) -> Result<Vec<DocUnit>, AppError> {
    let sheets = crate::xlsx_viewer::parse_xlsx_document(path)?;
    let mut units = Vec::new();
    for sheet in sheets {
        let mut last_row = 0u32;
        let mut last_col = 0u32;
        let mut text = String::new();
        for (ri, row) in sheet.rows.iter().enumerate() {
            if ri > 0 {
                text.push('\n');
            }
            let cells: Vec<String> = row
                .cells
                .iter()
                .map(|c| {
                    if let (Ok(col), Ok(r)) = (
                        xlsx_col_index(c.reference.as_str()),
                        xlsx_row_index(c.reference.as_str()),
                    ) {
                        last_col = last_col.max(col);
                        last_row = last_row.max(r);
                    }
                    c.value.replace('\n', " ").replace('\t', " ")
                })
                .collect();
            text.push_str(&cells.join("\t"));
        }
        let range = if last_row == 0 || last_col == 0 {
            "A1:A1".to_string()
        } else {
            format!("A1:{}{}", xlsx_col_name(last_col), last_row)
        };
        units.push(DocUnit {
            unit_id: format!("sheet:{}:{}", sheet.name, range),
            kind: UnitKind::SheetRange,
            title: sheet.name.clone(),
            heading_path: Vec::new(),
            sheet: Some(sheet.name),
            range: Some(range),
            text,
        });
    }
    Ok(units)
}

/// 解析 `A1` 式引用为 (列号 1 起, 行号 1 起)。
fn xlsx_col_index(reference: &str) -> Result<u32, ()> {
    let col: String = reference
        .chars()
        .take_while(|c| c.is_ascii_alphabetic())
        .collect();
    if col.is_empty() {
        return Err(());
    }
    let mut n = 0u32;
    for c in col.chars() {
        n = n
            .checked_mul(26)
            .and_then(|v| v.checked_add((c.to_ascii_uppercase() as u32) - ('A' as u32) + 1))
            .ok_or(())?;
    }
    Ok(n)
}

fn xlsx_row_index(reference: &str) -> Result<u32, ()> {
    let row: String = reference
        .chars()
        .skip_while(|c| c.is_ascii_alphabetic())
        .collect();
    row.parse().map_err(|_| ())
}

/// 列号 → 列名（1 → A，27 → AA）。
fn xlsx_col_name(mut col: u32) -> String {
    let mut out = Vec::new();
    while col > 0 {
        let rem = (col - 1) % 26;
        out.push((b'A' + rem as u8) as char);
        col = (col - 1) / 26;
    }
    out.reverse();
    out.into_iter().collect()
}

fn parse_drawio_units(path: &Path) -> Result<Vec<DocUnit>, AppError> {
    let pages = crate::drawio_viewer::parse_drawio_pages_document(path)?;
    Ok(pages
        .pages
        .into_iter()
        .map(|p| {
            let mut labels: Vec<String> = Vec::new();
            for n in &p.nodes {
                if !n.label.trim().is_empty() {
                    labels.push(n.label.trim().to_string());
                }
            }
            for e in &p.edges {
                if !e.label.trim().is_empty() {
                    labels.push(e.label.trim().to_string());
                }
            }
            let text = if labels.is_empty() {
                p.name.clone()
            } else {
                format!(
                    "{}（{} 节点 / {} 连线）：{}",
                    p.name,
                    p.nodes.len(),
                    p.edges.len(),
                    labels.join("、")
                )
            };
            DocUnit {
                unit_id: if p.page_id.is_empty() {
                    format!("page:{}", p.name)
                } else {
                    format!("page:{}", p.page_id)
                },
                kind: UnitKind::Page,
                title: p.name.clone(),
                heading_path: Vec::new(),
                sheet: None,
                range: None,
                text,
            }
        })
        .collect())
}

fn parse_markdown_units(text: &str) -> Vec<DocUnit> {
    let mut units = Vec::new();
    let mut heading_path: Vec<String> = Vec::new();
    let mut index = 0u32;
    let mut buffer: Vec<String> = Vec::new();
    let flush = |buffer: &mut Vec<String>,
                 units: &mut Vec<DocUnit>,
                 heading_path: &[String],
                 index: &mut u32| {
        let joined = buffer.join("\n").trim().to_string();
        buffer.clear();
        if joined.is_empty() {
            return;
        }
        units.push(DocUnit {
            unit_id: format!("md:{index}"),
            kind: UnitKind::Paragraph,
            title: joined.chars().take(80).collect(),
            heading_path: heading_path.to_vec(),
            sheet: None,
            range: None,
            text: joined,
        });
        *index += 1;
    };
    for line in text.split('\n') {
        if let Some(rest) = line.trim_start().strip_prefix('#') {
            let level = rest.chars().take_while(|c| *c == '#').count() + 1;
            let heading = rest.trim_start_matches('#').trim();
            if !heading.is_empty() && level <= 6 {
                flush(&mut buffer, &mut units, &heading_path, &mut index);
                heading_path.truncate(level - 1);
                heading_path.push(heading.to_string());
                units.push(DocUnit {
                    unit_id: format!("heading:{index}"),
                    kind: UnitKind::Heading,
                    title: heading.to_string(),
                    heading_path: heading_path.clone(),
                    sheet: None,
                    range: None,
                    text: heading.to_string(),
                });
                index += 1;
                continue;
            }
        }
        buffer.push(line.to_string());
    }
    flush(&mut buffer, &mut units, &heading_path, &mut index);
    units
}

/// 经句柄读取当前文档结构单元（句柄路由，绝不接受路径参数）。
fn units_via_handle(handle_id: &str) -> Result<(Vec<DocUnit>, String, String, String), AppError> {
    let (canonical, revision) = resolve_canonical(handle_id)?;
    let kind = structure_kind(&canonical);
    let units = match kind {
        "docx" => parse_docx_units(&canonical)?,
        "xlsx" => parse_xlsx_units(&canonical)?,
        "drawio" => parse_drawio_units(&canonical)?,
        _ => {
            let text = fs::read_to_string(&canonical)
                .map_err(|e| io(&format!("read {}", canonical.display()), e))?;
            parse_markdown_units(&text)
        }
    };
    let title = canonical
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "当前文档".to_string());
    Ok((units, kind.to_string(), title, revision))
}

/// `doc_outline` 的核心：句柄 → 结构单元 → 证据单元 + 引用项（不含路径）。
pub fn outline_via_handle(handle_id: &str, limit: Option<usize>) -> Result<Value, AppError> {
    let (units, kind, title, revision) = units_via_handle(handle_id)?;
    let canonical = {
        let reg = registry()
            .lock()
            .map_err(|_| validation("document_service", "句柄注册表锁中毒"))?;
        reg.by_id
            .get(handle_id)
            .map(|i| i.handle.canonical_path.clone())
            .ok_or_else(|| validation("document_service", format!("未知句柄：{handle_id}")))?
    };
    let doc_key = format!("doc:{}", sha256_hex(canonical.as_bytes()));
    let limit = structure_limit(limit);
    let mut items = Vec::new();
    let mut truncated = false;
    for unit in units.into_iter().take(limit) {
        let evidence = unit_to_evidence(&unit, &kind, &title, &revision, &doc_key);
        items.push(OutlineItem {
            unit_id: evidence
                .source_ref
                .locator
                .unit_id
                .clone()
                .unwrap_or_default(),
            unit_kind: evidence.unit_kind.as_str().to_string(),
            title: evidence.source_ref.title.clone(),
            heading_path: evidence
                .source_ref
                .locator
                .heading_path
                .clone()
                .unwrap_or_default(),
            excerpt: evidence.text.clone(),
            locator: evidence.source_ref.locator.clone(),
            source_ref: evidence.source_ref.clone(),
            evidence_id: evidence.evidence_id.clone(),
        });
    }
    if items.len() == limit {
        truncated = true;
    }
    Ok(json!({
        "citationHint": "引用时用各 unit 的 evidenceId 原值，格式 [[ev:<evidenceId>]]；禁止编造",
        "kind": kind,
        "title": title,
        "docKey": doc_key,
        "revision": revision,
        "units": items,
        "truncated": truncated,
    }))
}

/// `doc_read_units` 的核心：句柄 + 单元 id 列表 → 证据单元（6 键）+ sourceRef 锚点。
pub fn read_units_via_handle(
    handle_id: &str,
    unit_ids: &[String],
    limit: Option<usize>,
) -> Result<Value, AppError> {
    let (units, kind, title, revision) = units_via_handle(handle_id)?;
    let canonical = {
        let reg = registry()
            .lock()
            .map_err(|_| validation("document_service", "句柄注册表锁中毒"))?;
        reg.by_id
            .get(handle_id)
            .map(|i| i.handle.canonical_path.clone())
            .ok_or_else(|| validation("document_service", format!("未知句柄：{handle_id}")))?
    };
    let doc_key = format!("doc:{}", sha256_hex(canonical.as_bytes()));
    let limit = structure_limit(limit);
    let wanted: Vec<String> = unit_ids
        .iter()
        .filter(|id| !id.is_empty())
        .cloned()
        .collect();
    let mut selected: Vec<&DocUnit> = if wanted.is_empty() {
        units.iter().take(limit).collect()
    } else {
        units
            .iter()
            .filter(|u| wanted.contains(&u.unit_id))
            .take(limit)
            .collect()
    };
    if selected.len() > limit {
        selected.truncate(limit);
    }
    let evidence: Vec<EvidenceUnit> = selected
        .iter()
        .map(|u| unit_to_evidence(u, &kind, &title, &revision, &doc_key))
        .collect();
    Ok(json!({
        "citationHint": "引用时用各 unit 的 evidenceId 原值，格式 [[ev:<evidenceId>]]；禁止编造",
        "kind": kind,
        "title": title,
        "docKey": doc_key,
        "revision": revision,
        "units": evidence,
    }))
}

/// 建议工具用：仅 Markdown 文档（.md / .markdown）返回 (docKey, revision, title)；
/// 其它格式返回 `suggestion_markdown_only`。不暴露路径。
pub fn markdown_doc_meta(handle_id: &str) -> Result<(String, String, String), AppError> {
    let (canonical, revision) = resolve_canonical(handle_id)?;
    let ext = canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if ext != "md" && ext != "markdown" {
        return Err(AppError::Validation {
            context: "suggestion_create".into(),
            message: "suggestion_markdown_only：仅支持 Markdown 文档".into(),
        });
    }
    let doc_key = format!("doc:{}", sha256_hex(canonical.to_string_lossy().as_bytes()));
    let title = canonical
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "文档".to_string());
    Ok((doc_key, revision, title))
}

/// 经句柄读取当前文档结构（`doc_outline` 后端）。不接受路径参数。
#[tauri::command]
pub async fn document_outline_handle(
    handle_id: String,
    limit: Option<usize>,
) -> Result<Value, AppError> {
    tokio::task::spawn_blocking(move || outline_via_handle(&handle_id, limit))
        .await
        .map_err(|e| {
            io(
                "document_outline_handle task join",
                std::io::Error::other(e.to_string()),
            )
        })?
}

/// 经句柄读取指定结构单元（`doc_read_units` 后端）。不接受路径参数。
#[tauri::command]
pub async fn document_read_units_handle(
    handle_id: String,
    unit_ids: Option<Vec<String>>,
    limit: Option<usize>,
) -> Result<Value, AppError> {
    let ids = unit_ids.unwrap_or_default();
    tokio::task::spawn_blocking(move || read_units_via_handle(&handle_id, &ids, limit))
        .await
        .map_err(|e| {
            io(
                "document_read_units_handle task join",
                std::io::Error::other(e.to_string()),
            )
        })?
}

/// 测试辅助：清空注册表，隔离用例。
#[cfg(test)]
pub(crate) fn reset_registry_for_test() {
    reset_registry();
}

#[cfg(test)]
fn reset_registry() {
    if let Ok(mut reg) = registry().lock() {
        reg.by_id.clear();
        reg.seq = 0;
    }
}

/// 测试辅助：进程级序列锁。句柄注册表是单例，并行用例各自 `reset_registry` +
/// 签发会互相清表 / 抢序号，导致结构读时「未知句柄」或断言看到别人的句柄。
/// 结构读测试用本锁把「清表 + 签发 + 读」串成临界区（功能测试只签发一次，
/// 不取锁也不受影响）。
#[cfg(test)]
pub(crate) fn registry_test_lock() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(())).lock().unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("biaoyue-doc-service-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn handle_revision_matches_content_sha256() {
        let _reg_test_guard = registry_test_lock();
        reset_registry();
        let dir = temp_dir("revision");
        let file = dir.join("note.md");
        fs::write(&file, b"# hello\n").unwrap();

        let handle = issue_handle(&file, None).unwrap();
        assert_eq!(handle.revision.len(), 64, "revision 必须是 64 位十六进制");
        assert!(handle.revision.chars().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(handle.revision, sha256_hex(b"# hello\n"));
        assert!(handle.readonly);
        assert_eq!(
            handle.canonical_path,
            file.canonicalize().unwrap().to_string_lossy()
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_via_handle_returns_content() {
        let _reg_test_guard = registry_test_lock();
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
        let _reg_test_guard = registry_test_lock();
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
        let _reg_test_guard = registry_test_lock();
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
        let _reg_test_guard = registry_test_lock();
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
        let _reg_test_guard = registry_test_lock();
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
        let _reg_test_guard = registry_test_lock();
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
        let _reg_test_guard = registry_test_lock();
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
        let _reg_test_guard = registry_test_lock();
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
            vec![
                "headingPath",
                "range",
                "shapeId",
                "sheet",
                "slide",
                "unitId"
            ],
            "locator 子键集必须与前端接口逐一对齐"
        );
    }

    fn build_zip(path: &Path, entries: &[(&str, &[u8])]) {
        use std::io::Write;
        let file = fs::File::create(path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, data) in entries {
            zip.start_file(*name, options).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap();
    }

    const DOCX_XML: &str = r#"<w:document><w:body>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章</w:t></w:r></w:p>
        <w:p><w:r><w:t>正文段落</w:t></w:r></w:p>
        <w:tbl><w:tr><w:tc><w:p><w:r><w:t>甲</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
    </w:body></w:document>"#;

    #[test]
    fn docx_outline_单元定位_unit_id_等于_block_key() {
        let _reg_test_guard = registry_test_lock();
        reset_registry();
        let dir = temp_dir("docx-outline");
        let file = dir.join("a.docx");
        build_zip(&file, &[("word/document.xml", DOCX_XML.as_bytes())]);
        let handle = issue_handle(&file, None).unwrap();

        let outline = outline_via_handle(&handle.id, None).unwrap();
        let units = outline["units"].as_array().unwrap();
        assert!(units.len() >= 2, "应含标题 + 段落，got {}", units.len());
        let first = &units[0];
        assert_eq!(first["unitKind"], json!("heading"));
        assert!(first["unitId"].as_str().unwrap().starts_with("heading:"));
        assert_eq!(
            first["locator"]["unitId"].as_str().unwrap(),
            first["unitId"].as_str().unwrap(),
            "locator.unitId 必须严格等于 blockKey"
        );
        assert!(first["excerpt"].as_str().unwrap().contains("第一章"));

        let raw = outline.to_string();
        assert!(
            !raw.contains(&file.to_string_lossy().to_string()),
            "工具输出不得含 canonical 路径"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn xlsx_outline_单元含_sheet_与_range() {
        let _reg_test_guard = registry_test_lock();
        reset_registry();
        let dir = temp_dir("xlsx-outline");
        let file = dir.join("a.xlsx");
        build_zip(
            &file,
            &[
                (
                    "xl/workbook.xml",
                    r#"<workbook><sheets><sheet name="数据" sheetId="1" r:id="rId1"/></sheets></workbook>"#.as_bytes(),
                ),
                (
                    "xl/_rels/workbook.xml.rels",
                    r#"<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>"#.as_bytes(),
                ),
                (
                    "xl/worksheets/sheet1.xml",
                    r#"<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>姓名</t></is></c><c r="B1"><v>42</v></c></row></sheetData></worksheet>"#.as_bytes(),
                ),
            ],
        );
        let handle = issue_handle(&file, None).unwrap();
        let outline = outline_via_handle(&handle.id, None).unwrap();
        let units = outline["units"].as_array().unwrap();
        assert_eq!(units.len(), 1, "一个工作表一个单元");
        let u = &units[0];
        assert_eq!(u["unitKind"], json!("sheet-range"));
        assert_eq!(u["locator"]["sheet"], json!("数据"));
        assert_eq!(u["locator"]["range"], json!("A1:B1"));
        assert_eq!(u["unitId"], json!("sheet:数据:A1:B1"));
        assert!(u["excerpt"].as_str().unwrap().contains("姓名"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn drawio_outline_页单元_unit_id_非空() {
        let _reg_test_guard = registry_test_lock();
        reset_registry();
        let dir = temp_dir("drawio-outline");
        let file = dir.join("a.drawio");
        let xml = r#"<mxfile><diagram id="page1" name="第一页">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id="0"/&gt;&lt;mxCell id="1" parent="0"/&gt;&lt;mxCell id="n1" value="起点" vertex="1" parent="1"/&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>"#;
        fs::write(&file, xml).unwrap();
        let handle = issue_handle(&file, None).unwrap();
        let outline = outline_via_handle(&handle.id, None).unwrap();
        let units = outline["units"].as_array().unwrap();
        assert_eq!(units.len(), 1);
        assert_eq!(units[0]["unitKind"], json!("page"));
        assert_eq!(units[0]["unitId"], json!("page:page1"));
        assert_eq!(units[0]["locator"]["unitId"], json!("page:page1"));
        assert!(units[0]["excerpt"].as_str().unwrap().contains("起点"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn markdown_outline_按标题切分并带_heading_path() {
        let _reg_test_guard = registry_test_lock();
        reset_registry();
        let dir = temp_dir("md-outline");
        let file = dir.join("a.md");
        fs::write(&file, "# 第一章\n\n正文甲。\n\n## 1.1 节\n\n正文乙。\n").unwrap();
        let handle = issue_handle(&file, None).unwrap();
        let outline = outline_via_handle(&handle.id, None).unwrap();
        let units = outline["units"].as_array().unwrap();
        assert_eq!(units.len(), 4, "2 标题 + 2 段落，got {}", units.len());
        assert_eq!(units[0]["unitKind"], json!("heading"));
        assert_eq!(units[0]["locator"]["headingPath"], json!(["第一章"]));
        assert_eq!(
            units[2]["locator"]["headingPath"],
            json!(["第一章", "1.1 节"])
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_units_按_unit_ids_过滤且输出六键证据() {
        let _reg_test_guard = registry_test_lock();
        reset_registry();
        let dir = temp_dir("md-read");
        let file = dir.join("a.md");
        fs::write(&file, "# 标题\n\n正文。\n").unwrap();
        let handle = issue_handle(&file, None).unwrap();
        let outline = outline_via_handle(&handle.id, None).unwrap();
        let ids: Vec<String> = outline["units"]
            .as_array()
            .unwrap()
            .iter()
            .map(|u| u["unitId"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(ids.len(), 2);

        let read = read_units_via_handle(&handle.id, &ids[0..1], None).unwrap();
        let units = read["units"].as_array().unwrap();
        assert_eq!(units.len(), 1, "只读回请求的单元");
        let u = &units[0];
        let mut keys: Vec<&str> = u.as_object().unwrap().keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            vec![
                "evidenceId",
                "gaps",
                "score",
                "sourceRef",
                "text",
                "unitKind"
            ],
            "证据单元必须恰含六键"
        );
        assert!(u["evidenceId"].as_str().unwrap().starts_with("ev-"));
        assert_eq!(u["sourceRef"]["locator"]["unitId"], json!(ids[0]));
        assert_eq!(u["sourceRef"]["sourceId"], json!("local-doc"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn outline_limit_生效且_未知句柄被拒() {
        let _reg_test_guard = registry_test_lock();
        reset_registry();
        let dir = temp_dir("md-limit");
        let file = dir.join("a.md");
        let body = (0..10)
            .map(|i| format!("# H{i}\n\np{i}\n"))
            .collect::<String>();
        fs::write(&file, body).unwrap();
        let handle = issue_handle(&file, None).unwrap();
        let outline = outline_via_handle(&handle.id, Some(3)).unwrap();
        assert_eq!(outline["units"].as_array().unwrap().len(), 3);
        assert_eq!(outline["truncated"], json!(true));

        let err = outline_via_handle("doc-missing", None).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn 身份变化后结构读被拒() {
        let _reg_test_guard = registry_test_lock();
        reset_registry();
        let dir = temp_dir("struct-toctou");
        let file = dir.join("a.md");
        fs::write(&file, "# 原\n\n内容").unwrap();
        let handle = issue_handle(&file, None).unwrap();
        fs::write(&file, "# 被改\n\n内容变长").unwrap();
        let err = outline_via_handle(&handle.id, None).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        let _ = fs::remove_dir_all(&dir);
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
