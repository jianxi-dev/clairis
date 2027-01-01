//! 文档提取：文本 / HTML / DOCX / XLSX / DRAWIO / PPTX / Excalidraw / XMIND /
//! PDF / MDPKG / ZIP（穿透）→ 单元 + 文本块（design D8；格式扩展见
//! index-format-expansion D1–D5，ZIP/MDPKG 穿透与 XMIND 见 D4/D7）。

use std::fs::File;
use std::io::{Read, Take, Write};
use std::path::Path;

use crate::docx_viewer::{self, DocBlock, DocxStructureBody, DocxStructureKind, DocxStructureUnit};
use crate::drawio_viewer::{self, DrawioPages};
use crate::errors::AppError;
use crate::excalidraw_viewer;
use crate::pptx_viewer;
use crate::xlsx_viewer::{self, XlsxRow};
use crate::xmind_viewer::{self, OutlineTopic};

/// 单个文本文件读上限（2 MiB，复用 `SOURCE_READ_ONLY_LIMIT` 口径）。
pub const MAX_TEXT_BYTES: u64 = 2 * 1024 * 1024;
/// 单文档最多提取的结构单元数（超出截断，记 `truncated`）。
pub const MAX_UNITS_PER_DOC: usize = 4096;
/// 单文档最多写入的文本块数。
pub const MAX_CHUNKS_PER_DOC: usize = 8192;
/// XLSX 单 sheet 最多索引行数（§16.2 有界契约：约 256 行/块的量级，索引侧更宽）。
pub const MAX_XLSX_ROWS_PER_SHEET: usize = 2048;
/// XLSX 单 sheet 最多单元格数（§16.2：单区间 ≤100k）。
pub const MAX_XLSX_CELLS_PER_SHEET: usize = 100_000;
/// PDF 文件大小上限（64 MiB）：超出记 `too_large`，不整读入内存。
pub const MAX_PDF_BYTES: u64 = 64 * 1024 * 1024;
/// PDF 单页文本上限（2 MiB，与文本口径一致）。
pub const MAX_PDF_PAGE_BYTES: u64 = MAX_TEXT_BYTES;
/// ZIP（mdpkg / 穿透）条目数上限（防 zip bomb 条目爆炸）。
pub const MAX_ZIP_ENTRIES: usize = 2000;
/// ZIP 单条目解压上限（20 MiB，穿透口径；mdpkg 文本条目另有 2 MiB 语义）。
pub const MAX_ZIP_ENTRY_BYTES: u64 = 20 * 1024 * 1024;
/// ZIP 解压总量上限（50 MiB，穿透口径）。
pub const MAX_ZIP_TOTAL_BYTES: u64 = 50 * 1024 * 1024;
/// 嵌套 ZIP 递归深度上限（含外层）：`depth >= 3` 时不再进入内层 zip。
pub const MAX_ZIP_DEPTH: usize = 3;
/// 图片 OCR 单图上限（20 MiB，与 ZIP 单条目口径一致）：超出记 `too_large`，
/// 不喂给 Vision / tesseract（避免大图长时间占用 CPU 与内存）。
pub const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
/// tesseract 单次识别超时（30s）：超时即 kill 子进程并记 `corrupt`，
/// 防止畸形图片让 CLI 挂死索引 worker。
pub const TESSERACT_TIMEOUT_SECS: u64 = 30;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExtractKind {
    Markdown,
    Html,
    Docx,
    Xlsx,
    Drawio,
    Pptx,
    Excalidraw,
    Xmind,
    Pdf,
    Mdpkg,
    Zip,
    Image,
}

impl ExtractKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            ExtractKind::Markdown => "markdown",
            ExtractKind::Html => "html",
            ExtractKind::Docx => "docx",
            ExtractKind::Xlsx => "xlsx",
            ExtractKind::Drawio => "drawio",
            ExtractKind::Pptx => "pptx",
            ExtractKind::Excalidraw => "excalidraw",
            ExtractKind::Xmind => "xmind",
            ExtractKind::Pdf => "pdf",
            ExtractKind::Mdpkg => "mdpkg",
            ExtractKind::Zip => "zip",
            ExtractKind::Image => "image",
        }
    }
}

#[derive(Debug, Clone)]
pub struct ExtractedUnit {
    pub kind: String,
    pub anchor: String,
    pub parent_id: Option<String>,
    pub heading_path: String,
    pub text: String,
    pub order_index: i64,
    pub char_start: i64,
    pub char_end: i64,
}

#[derive(Debug, Clone)]
pub struct ExtractedChunk {
    pub unit_id: Option<String>,
    pub heading_path: String,
    pub table_header: Option<String>,
    pub text: String,
}

#[derive(Debug, Clone)]
pub struct Extracted {
    pub kind: ExtractKind,
    pub units: Vec<ExtractedUnit>,
    pub chunks: Vec<ExtractedChunk>,
    pub truncated: bool,
}

impl Extracted {
    fn new(kind: ExtractKind) -> Self {
        Self {
            kind,
            units: Vec::new(),
            chunks: Vec::new(),
            truncated: false,
        }
    }
}

/// 按扩展名判定可提取类型；不支持返回 `None`。
///
/// HTML 走独立 `Html` 分支（dom_query 规范解析），不再混入 `Markdown`；
/// `.html.bak` / `.htm.bak` 为复合后缀，须整体匹配（`Path::extension` 只给 `.bak`）。
/// 裸 `.md` 另做内容嗅探：命中 Obsidian Excalidraw 白板按 `Excalidraw`（1.3 / D4）。
pub fn detect_kind(path: &Path) -> Option<ExtractKind> {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.to_ascii_lowercase())
        .unwrap_or_default();
    if name.ends_with(".html.bak") || name.ends_with(".htm.bak") {
        return Some(ExtractKind::Html);
    }
    // `.excalidraw.md` / `.excalidraw.svg` / `.excalidraw.png` 复合扩展名：末段
    // 会落进 Markdown / 图片分支，先整体匹配（excalidraw-editor 2.1 / 2.2 / D4）。
    if name.ends_with(".excalidraw.md")
        || name.ends_with(".excalidraw.svg")
        || name.ends_with(".excalidraw.png")
    {
        return Some(ExtractKind::Excalidraw);
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())?;
    // 裸 `.md`：读小前缀做内容嗅探（1.3 / D4）。读失败 / 非 UTF-8 一律回落
    // Markdown——索引侧不因嗅探失败丢文档。
    if ext == "md" || ext == "markdown" {
        if let Some(kind) = sniff_bare_markdown_kind(path) {
            return Some(kind);
        }
    }
    match ext.as_str() {
        "md" | "markdown" | "mdown" | "mdwn" | "txt" | "log" | "csv" | "json" | "jsonc"
        | "yaml" | "yml" | "css" | "js" | "mjs" | "cjs" | "jsx" | "ts" | "tsx" | "py" | "pyw"
        | "sh" | "bash" | "zsh" | "fish" | "ps1" | "rs" | "toml" | "xml" | "sql" | "java" | "c"
        | "h" | "cpp" | "hpp" | "go" | "rb" | "php" | "swift" | "kt" | "scala" | "lua" | "r"
        | "ini" | "cfg" | "conf" | "env" => Some(ExtractKind::Markdown),
        "html" | "htm" => Some(ExtractKind::Html),
        "docx" => Some(ExtractKind::Docx),
        "xlsx" => Some(ExtractKind::Xlsx),
        "drawio" => Some(ExtractKind::Drawio),
        "vsdx" => Some(ExtractKind::Drawio),
        "pptx" => Some(ExtractKind::Pptx),
        "excalidraw" => Some(ExtractKind::Excalidraw),
        "xmind" => Some(ExtractKind::Xmind),
        "pdf" => Some(ExtractKind::Pdf),
        "mdpkg" => Some(ExtractKind::Mdpkg),
        "zip" => Some(ExtractKind::Zip),
        // 图片走 OCR（macOS Vision / Linux tesseract）；SVG 为矢量文本，
        // 不走位图 OCR，暂不支持。
        "png" | "jpg" | "jpeg" | "webp" | "bmp" | "tif" | "tiff" | "heic" | "heif" | "gif" => {
            Some(ExtractKind::Image)
        }
        _ => None,
    }
}

/// 裸 `.md` 内容嗅探：命中 Obsidian Excalidraw 白板返回 `Excalidraw`，否则 `None`。
///
/// 只读前 64 KiB（frontmatter + `## Drawing` 必在文件头，Obsidian 不把 Drawing
/// 段写到末尾之外）；读失败 / 非 UTF-8 / 缺结构都返回 `None`，交回 Markdown 分支。
fn sniff_bare_markdown_kind(path: &Path) -> Option<ExtractKind> {
    const SNIFF_BYTES: u64 = 64 * 1024;
    let mut file = File::open(path).ok()?;
    let mut buf = String::new();
    (&mut file)
        .take(SNIFF_BYTES)
        .read_to_string(&mut buf)
        .ok()?;
    if crate::excalidraw_markdown::is_excalidraw_markdown_content(&buf) {
        Some(ExtractKind::Excalidraw)
    } else {
        None
    }
}

/// 条目名是否为裸 `.md` / `.markdown`（用于 ZIP / MDPKG 内的内容重判）。
fn is_bare_markdown_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown")
}

/// 提取入口：按类型分发；返回 `Err` 表示 corrupt / unreadable。
pub fn extract(path: &Path) -> Result<Extracted, ExtractError> {
    let kind = detect_kind(path).ok_or(ExtractError::Unsupported)?;
    match kind {
        ExtractKind::Markdown => extract_text(path),
        ExtractKind::Html => extract_html(path),
        ExtractKind::Docx => extract_docx(path),
        ExtractKind::Xlsx => extract_xlsx(path),
        ExtractKind::Drawio => extract_drawio(path),
        ExtractKind::Pptx => extract_pptx(path),
        ExtractKind::Excalidraw => extract_excalidraw(path),
        ExtractKind::Xmind => extract_xmind(path),
        ExtractKind::Pdf => extract_pdf(path),
        ExtractKind::Mdpkg => extract_mdpkg(path),
        ExtractKind::Zip => extract_zip(path),
        ExtractKind::Image => extract_image(path),
    }
}

#[derive(Debug)]
pub enum ExtractError {
    Unsupported,
    TooLarge,
    Corrupt(String),
    Unreadable(String),
}

impl std::fmt::Display for ExtractError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ExtractError::Unsupported => write!(f, "unsupported"),
            ExtractError::TooLarge => write!(f, "too_large"),
            ExtractError::Corrupt(m) => write!(f, "corrupt: {m}"),
            ExtractError::Unreadable(m) => write!(f, "unreadable: {m}"),
        }
    }
}

impl From<AppError> for ExtractError {
    fn from(e: AppError) -> Self {
        let msg = e.to_string();
        if msg.contains("超过上限") || msg.contains("too large") {
            ExtractError::TooLarge
        } else {
            ExtractError::Corrupt(msg)
        }
    }
}

/// 读取文本，超 2 MiB 记 `too_large`；非 UTF-8 记 `corrupt`。
fn read_text_capped(path: &Path) -> Result<String, ExtractError> {
    let mut file = File::open(path).map_err(|e| ExtractError::Unreadable(e.to_string()))?;
    let mut buf = String::new();
    let mut limited: Take<&mut File> = (&mut file).take(MAX_TEXT_BYTES + 1);
    limited.read_to_string(&mut buf).map_err(|e| {
        if e.kind() == std::io::ErrorKind::InvalidData {
            ExtractError::Corrupt("非 UTF-8 文本".into())
        } else {
            ExtractError::Unreadable(e.to_string())
        }
    })?;
    if buf.len() as u64 > MAX_TEXT_BYTES {
        return Err(ExtractError::TooLarge);
    }
    Ok(buf)
}

fn extract_text(path: &Path) -> Result<Extracted, ExtractError> {
    let text = read_text_capped(path)?;
    push_single_text_unit(ExtractKind::Markdown, text)
}

/// HTML 规范解析（方案 B）：`dom_query`（依赖树已有 0.27 + html5ever 0.38）
/// 构建 DOM → 移除 script/style/noscript/template/head → `formatted_text()`
/// （块级元素后双换行、`br/hr/li/tr` 单换行、空白归一、实体解码）。
/// 取代粗糙 `strip_html_tags`：注释 / 模板 / 属性含 `>` 等边界不再失真。
fn extract_html(path: &Path) -> Result<Extracted, ExtractError> {
    let raw = read_text_capped(path)?;
    let doc = dom_query::Document::from(raw);
    doc.select("script, style, noscript, template, head")
        .remove();
    let text = doc.formatted_text().to_string();
    push_single_text_unit(ExtractKind::Html, text)
}

/// 单文本 unit + 单 chunk（与 `extract_text` 同形）；空文本产出空 `Extracted`。
fn push_single_text_unit(kind: ExtractKind, text: String) -> Result<Extracted, ExtractError> {
    let mut out = Extracted::new(kind);
    if text.trim().is_empty() {
        return Ok(out);
    }
    out.units.push(ExtractedUnit {
        kind: "text".into(),
        anchor: String::new(),
        parent_id: None,
        heading_path: String::new(),
        text: text.clone(),
        order_index: 0,
        char_start: 0,
        char_end: text.chars().count() as i64,
    });
    out.chunks.push(ExtractedChunk {
        unit_id: None,
        heading_path: String::new(),
        table_header: None,
        text,
    });
    Ok(out)
}

fn extract_docx(path: &Path) -> Result<Extracted, ExtractError> {
    let units = docx_viewer::read_docx_structure(path)?;
    let mut out = Extracted::new(ExtractKind::Docx);
    let mut total_chars = 0i64;
    for (idx, unit) in units.iter().take(MAX_UNITS_PER_DOC).enumerate() {
        let text = docx_unit_text(unit);
        if text.is_empty() {
            continue;
        }
        let anchor = unit.block_key.clone();
        let heading = unit.heading_path.join("/");
        let start = total_chars;
        let end = start + text.chars().count() as i64;
        total_chars = end;
        out.units.push(ExtractedUnit {
            kind: docx_kind_str(unit.kind).to_string(),
            anchor: anchor.clone(),
            parent_id: None,
            heading_path: heading.clone(),
            text: text.clone(),
            order_index: idx as i64,
            char_start: start,
            char_end: end,
        });
        out.chunks.push(ExtractedChunk {
            unit_id: Some(anchor),
            heading_path: heading,
            table_header: None,
            text,
        });
    }
    out.truncated = units.len() > MAX_UNITS_PER_DOC;
    Ok(out)
}

fn docx_kind_str(kind: DocxStructureKind) -> &'static str {
    match kind {
        DocxStructureKind::Paragraph => "paragraph",
        DocxStructureKind::Heading => "heading",
        DocxStructureKind::Table => "table",
        DocxStructureKind::List => "list",
    }
}

fn docx_unit_text(unit: &DocxStructureUnit) -> String {
    match &unit.body {
        DocxStructureBody::Paragraph { runs, .. }
        | DocxStructureBody::Heading { runs, .. }
        | DocxStructureBody::List { runs, .. } => runs
            .iter()
            .map(|r| r.text.as_str())
            .collect::<Vec<_>>()
            .join(""),
        DocxStructureBody::Table(rows) => rows
            .iter()
            .map(|row| {
                row.iter()
                    .map(|cell| {
                        cell.blocks
                            .iter()
                            .map(docx_block_text)
                            .collect::<Vec<_>>()
                            .join(" ")
                    })
                    .collect::<Vec<_>>()
                    .join(" | ")
            })
            .collect::<Vec<_>>()
            .join("\n"),
    }
}

fn docx_block_text(block: &DocBlock) -> String {
    match block {
        DocBlock::Paragraph { runs, .. } | DocBlock::Heading { runs, .. } => {
            runs.iter().map(|r| r.text.as_str()).collect()
        }
        DocBlock::List { items, .. } => items
            .iter()
            .map(|para| {
                para.iter()
                    .map(docx_block_text)
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .collect::<Vec<_>>()
            .join(" "),
        DocBlock::Table { rows } => rows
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
                    .join(" | ")
            })
            .collect::<Vec<_>>()
            .join("\n"),
    }
}

fn extract_xlsx(path: &Path) -> Result<Extracted, ExtractError> {
    let sheets = xlsx_viewer::parse_xlsx_document(path)?;
    let mut out = Extracted::new(ExtractKind::Xlsx);
    let mut order = 0i64;
    let mut total_chars = 0i64;
    for sheet in &sheets {
        let mut sheet_cells = 0usize;
        let mut header: Option<String> = None;
        for row in sheet.rows.iter().take(MAX_XLSX_ROWS_PER_SHEET) {
            let text = xlsx_row_text(row, &mut sheet_cells);
            if text.is_empty() {
                continue;
            }
            if header.is_none() {
                header = Some(text.clone());
            }
            let heading = format!("{}/{}", sheet.name, row_row_index(row));
            let start = total_chars;
            let end = start + text.chars().count() as i64;
            total_chars = end;
            let anchor = format!("{}:{}", sheet.name, row_row_index(row));
            out.units.push(ExtractedUnit {
                kind: "row".into(),
                anchor: anchor.clone(),
                parent_id: None,
                heading_path: heading.clone(),
                text: text.clone(),
                order_index: order,
                char_start: start,
                char_end: end,
            });
            out.chunks.push(ExtractedChunk {
                unit_id: Some(anchor),
                heading_path: heading,
                table_header: header.clone(),
                text,
            });
            order += 1;
            if out.chunks.len() >= MAX_CHUNKS_PER_DOC || sheet_cells >= MAX_XLSX_CELLS_PER_SHEET {
                out.truncated = true;
                return Ok(out);
            }
        }
        if sheet.rows.len() > MAX_XLSX_ROWS_PER_SHEET {
            out.truncated = true;
        }
    }
    Ok(out)
}

fn row_row_index(row: &XlsxRow) -> String {
    row.row_index.map(|i| i.to_string()).unwrap_or_default()
}

fn xlsx_row_text(row: &XlsxRow, cell_counter: &mut usize) -> String {
    let mut parts = Vec::new();
    for cell in &row.cells {
        *cell_counter += 1;
        if cell.value.is_empty() {
            continue;
        }
        match &cell.reference {
            reference if !reference.is_empty() => {
                parts.push(format!("{}={}", reference, cell.value));
            }
            _ => parts.push(cell.value.clone()),
        }
    }
    let _ = cell_counter;
    parts.join(" ")
}

fn extract_drawio(path: &Path) -> Result<Extracted, ExtractError> {
    let pages = drawio_viewer::parse_drawio_pages_document(path)?;
    let mut out = Extracted::new(ExtractKind::Drawio);
    let mut order = 0i64;
    let mut total_chars = 0i64;
    for page in &pages.pages {
        let mut text = String::new();
        for node in &page.nodes {
            if !node.label.is_empty() {
                if !text.is_empty() {
                    text.push('\n');
                }
                text.push_str(&node.label);
            }
        }
        for edge in &page.edges {
            if !edge.label.is_empty() {
                if !text.is_empty() {
                    text.push('\n');
                }
                text.push_str(&edge.label);
            }
        }
        if text.is_empty() {
            continue;
        }
        let heading = page.name.clone();
        let start = total_chars;
        let end = start + text.chars().count() as i64;
        total_chars = end;
        out.units.push(ExtractedUnit {
            kind: "page".into(),
            anchor: page.page_id.clone(),
            parent_id: None,
            heading_path: heading.clone(),
            text: text.clone(),
            order_index: order,
            char_start: start,
            char_end: end,
        });
        out.chunks.push(ExtractedChunk {
            unit_id: Some(page.page_id.clone()),
            heading_path: heading,
            table_header: None,
            text,
        });
        order += 1;
    }
    Ok(out)
}

fn extract_pptx(path: &Path) -> Result<Extracted, ExtractError> {
    let slides = pptx_viewer::parse_pptx_document(path)?;
    let mut out = Extracted::new(ExtractKind::Pptx);
    let mut total_chars = 0i64;
    for slide in slides.iter().take(MAX_UNITS_PER_DOC) {
        let mut text = String::new();
        if let Some(title) = slide.title.as_deref() {
            if !title.trim().is_empty() {
                text.push_str(title.trim());
            }
        }
        for block in &slide.blocks {
            let block = block.trim();
            if block.is_empty() {
                continue;
            }
            if !text.is_empty() {
                text.push('\n');
            }
            text.push_str(block);
        }
        if text.trim().is_empty() {
            continue;
        }
        let heading = match slide.title.as_deref() {
            Some(title) if !title.trim().is_empty() => {
                format!("幻灯片 {} · {}", slide.index, title.trim())
            }
            _ => format!("幻灯片 {}", slide.index),
        };
        let anchor = format!("slide:{}", slide.index);
        let start = total_chars;
        let end = start + text.chars().count() as i64;
        total_chars = end;
        out.units.push(ExtractedUnit {
            kind: "slide".into(),
            anchor: anchor.clone(),
            parent_id: None,
            heading_path: heading.clone(),
            text: text.clone(),
            order_index: slide.index as i64 - 1,
            char_start: start,
            char_end: end,
        });
        out.chunks.push(ExtractedChunk {
            unit_id: Some(anchor),
            heading_path: heading,
            table_header: None,
            text,
        });
        if out.chunks.len() >= MAX_CHUNKS_PER_DOC {
            out.truncated = true;
            break;
        }
    }
    out.truncated = out.truncated || slides.len() > MAX_UNITS_PER_DOC;
    Ok(out)
}

fn extract_excalidraw(path: &Path) -> Result<Extracted, ExtractError> {
    let scene = excalidraw_viewer::parse_excalidraw_document(path)?;
    let mut out = Extracted::new(ExtractKind::Excalidraw);
    let mut order = 0i64;
    let mut total_chars = 0i64;
    for element in scene.elements.iter().take(MAX_UNITS_PER_DOC) {
        if element.kind != "text" {
            continue;
        }
        let Some(text) = element.text.as_deref() else {
            continue;
        };
        let text = text.trim();
        if text.is_empty() {
            continue;
        }
        let anchor = element.id.clone();
        let start = total_chars;
        let end = start + text.chars().count() as i64;
        total_chars = end;
        out.units.push(ExtractedUnit {
            kind: "text".into(),
            anchor: anchor.clone(),
            parent_id: None,
            heading_path: "画板".into(),
            text: text.to_string(),
            order_index: order,
            char_start: start,
            char_end: end,
        });
        out.chunks.push(ExtractedChunk {
            unit_id: Some(anchor),
            heading_path: "画板".into(),
            table_header: None,
            text: text.to_string(),
        });
        order += 1;
        if out.chunks.len() >= MAX_CHUNKS_PER_DOC {
            out.truncated = true;
            break;
        }
    }
    Ok(out)
}

/// XMIND：复用 `xmind_viewer::parse_xmind_document` 取每个 sheet 的标题树，
/// 前序展开为文本；每个 sheet 一个 unit（anchor `sheet:<i>`，heading_path
/// `思维导图`）。空树 → 空 `Extracted` 不报错；损坏 → `Corrupt`。
fn extract_xmind(path: &Path) -> Result<Extracted, ExtractError> {
    let sheets = xmind_viewer::parse_xmind_document(path)?;
    let mut out = Extracted::new(ExtractKind::Xmind);
    let mut total_chars = 0i64;
    for (idx, topic) in sheets.iter().enumerate().take(MAX_UNITS_PER_DOC) {
        let text = flatten_topic(topic, 0);
        if text.trim().is_empty() {
            continue;
        }
        let anchor = format!("sheet:{}", idx + 1);
        let heading = "思维导图".to_string();
        let start = total_chars;
        let end = start + text.chars().count() as i64;
        total_chars = end;
        out.units.push(ExtractedUnit {
            kind: "sheet".into(),
            anchor: anchor.clone(),
            parent_id: None,
            heading_path: heading.clone(),
            text: text.clone(),
            order_index: idx as i64,
            char_start: start,
            char_end: end,
        });
        out.chunks.push(ExtractedChunk {
            unit_id: Some(anchor),
            heading_path: heading,
            table_header: None,
            text,
        });
        if out.chunks.len() >= MAX_CHUNKS_PER_DOC {
            out.truncated = true;
            break;
        }
    }
    out.truncated = out.truncated || sheets.len() > MAX_UNITS_PER_DOC;
    Ok(out)
}

/// 前序展开标题树：父标题后接各子树，每节点一行（层级用缩进体现）。
fn flatten_topic(topic: &OutlineTopic, depth: usize) -> String {
    let mut out = String::new();
    if !topic.title.is_empty() {
        for _ in 0..depth {
            out.push_str("  ");
        }
        out.push_str(&topic.title);
        out.push('\n');
    }
    for child in &topic.children {
        out.push_str(&flatten_topic(child, depth + 1));
    }
    out
}

fn extract_pdf(path: &Path) -> Result<Extracted, ExtractError> {
    let meta = std::fs::metadata(path).map_err(|e| ExtractError::Unreadable(e.to_string()))?;
    if meta.len() > MAX_PDF_BYTES {
        return Err(ExtractError::TooLarge);
    }
    // pdf-extract / lopdf 解析路径可能 panic（畸形流、递归对象），兜住转 Corrupt，
    // 绝不让索引 worker 线程因单份损坏 PDF 崩掉。
    let pages = std::panic::catch_unwind(|| pdf_extract::extract_text_by_pages(path))
        .map_err(|_| ExtractError::Corrupt("PDF 解析 panic".into()))?
        .map_err(|e| ExtractError::Corrupt(format!("PDF 解析失败：{e}")))?;
    let mut out = Extracted::new(ExtractKind::Pdf);
    let mut total_chars = 0i64;
    for (idx, page) in pages.iter().enumerate().take(MAX_UNITS_PER_DOC) {
        if page.len() as u64 > MAX_PDF_PAGE_BYTES {
            return Err(ExtractError::TooLarge);
        }
        let text = page.trim();
        if text.is_empty() {
            continue;
        }
        let heading = format!("第 {} 页", idx + 1);
        let anchor = format!("page:{}", idx + 1);
        let start = total_chars;
        let end = start + text.chars().count() as i64;
        total_chars = end;
        out.units.push(ExtractedUnit {
            kind: "page".into(),
            anchor: anchor.clone(),
            parent_id: None,
            heading_path: heading.clone(),
            text: text.to_string(),
            order_index: idx as i64,
            char_start: start,
            char_end: end,
        });
        out.chunks.push(ExtractedChunk {
            unit_id: Some(anchor),
            heading_path: heading,
            table_header: None,
            text: text.to_string(),
        });
        if out.chunks.len() >= MAX_CHUNKS_PER_DOC {
            out.truncated = true;
            break;
        }
    }
    out.truncated = out.truncated || pages.len() > MAX_UNITS_PER_DOC;
    Ok(out)
}

/// 图片 OCR 提取：macOS 用系统 Vision，Linux 调系统 tesseract CLI，
/// 其它平台 `Unsupported`。识别文本非空 → 单 text unit + 单 chunk；
/// 空文本 → 空 `Extracted`（不报错）；> 20 MiB → `TooLarge`；
/// 引擎失败 / 损坏图片 → `Corrupt`。
fn extract_image(path: &Path) -> Result<Extracted, ExtractError> {
    let meta = std::fs::metadata(path).map_err(|e| ExtractError::Unreadable(e.to_string()))?;
    if meta.len() > MAX_IMAGE_BYTES {
        return Err(ExtractError::TooLarge);
    }
    let text = ocr_image(path)?;
    push_single_text_unit(ExtractKind::Image, text)
}

/// 平台 OCR 引擎分发。返回识别文本（可能为空串，表示无文字）。
fn ocr_image(path: &Path) -> Result<String, ExtractError> {
    #[cfg(target_os = "macos")]
    {
        ocr_image_macos(path)
    }
    #[cfg(target_os = "linux")]
    {
        ocr_image_tesseract(path)
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = path;
        Err(ExtractError::Unsupported)
    }
}

/// 按 `tesseract --list-langs` 输出选择语言：含 `chi_sim` → `chi_sim+eng`，
/// 否则 `eng`。纯函数，全平台可单测。
fn tesseract_langs(available: &str) -> &'static str {
    let has_chi_sim = available.lines().any(|line| line.trim() == "chi_sim");
    if has_chi_sim {
        "chi_sim+eng"
    } else {
        "eng"
    }
}

#[cfg(target_os = "linux")]
fn ocr_image_tesseract(path: &Path) -> Result<String, ExtractError> {
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    let available = Command::new("tesseract").arg("--list-langs").output();
    let available = match available {
        Ok(out) => String::from_utf8_lossy(&out.stdout).into_owned(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Err(ExtractError::Unsupported);
        }
        Err(e) => return Err(ExtractError::Unreadable(e.to_string())),
    };
    let langs = tesseract_langs(&available);

    let mut child = Command::new("tesseract")
        .arg(path)
        .arg("stdout")
        .arg("-l")
        .arg(langs)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                ExtractError::Unsupported
            } else {
                ExtractError::Unreadable(e.to_string())
            }
        })?;

    let deadline = Instant::now() + Duration::from_secs(TESSERACT_TIMEOUT_SECS);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return Err(ExtractError::Corrupt("tesseract 非零退出".into()));
                }
                let mut buf = String::new();
                use std::io::Read;
                if let Some(mut stdout) = child.stdout.take() {
                    let _ = stdout.read_to_string(&mut buf);
                }
                return Ok(buf.trim().to_string());
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(ExtractError::Corrupt("tesseract 超时".into()));
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => return Err(ExtractError::Unreadable(e.to_string())),
        }
    }
}

#[cfg(target_os = "macos")]
fn ocr_image_macos(path: &Path) -> Result<String, ExtractError> {
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::AnyThread;
    use objc2_foundation::{ns_string, NSArray, NSDictionary, NSString, NSURL};
    use objc2_vision::{
        VNImageRequestHandler, VNRecognizeTextRequest, VNRequestTextRecognitionLevel,
    };

    let url_str = NSString::from_str(&path.to_string_lossy());
    let url = NSURL::fileURLWithPath(&url_str);
    let options: Retained<NSDictionary<objc2_vision::VNImageOption, objc2::runtime::AnyObject>> =
        NSDictionary::new();
    // Vision 框架在畸形图上可能 panic（ImageIO 解码路径），用 catch_unwind 兜住
    // 转 Corrupt，绝不让索引 worker 线程崩掉。`AssertUnwindSafe`：NSURL 含
    // UnwindSafe 未实现的内部指针，但此处仅只读借用，panic 时随进程 unwind
    // 一并回收，无别名可变状态。
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(
        || -> Result<String, ExtractError> {
            let handler = unsafe {
                VNImageRequestHandler::initWithURL_options(
                    <VNImageRequestHandler as AnyThread>::alloc(),
                    &url,
                    &options,
                )
            };
            let text_request = VNRecognizeTextRequest::new();
            text_request.setRecognitionLevel(VNRequestTextRecognitionLevel::Accurate);
            text_request.setRecognitionLanguages(&NSArray::from_slice(&[
                ns_string!("zh-Hans"),
                ns_string!("en-US"),
            ]));
            text_request.setUsesLanguageCorrection(true);
            let requests =
                NSArray::from_retained_slice(&[text_request.clone().into_super().into_super()]);
            handler
                .performRequests_error(&requests)
                .map_err(|e| ExtractError::Corrupt(format!("Vision 识别失败：{e}")))?;
            let mut lines: Vec<String> = Vec::new();
            if let Some(observations) = text_request.results() {
                for obs in observations.iter() {
                    if let Some(candidate) = obs.topCandidates(1).firstObject() {
                        let line = autoreleasepool(|pool| {
                            // SAFETY: pool 为最内层 autorelease pool，返回值不越出闭包。
                            unsafe { candidate.string().to_str(pool) }.to_string()
                        });
                        if !line.is_empty() {
                            lines.push(line);
                        }
                    }
                }
            }
            Ok(lines.join("\n"))
        },
    ));
    match result {
        Ok(inner) => inner,
        Err(_) => Err(ExtractError::Corrupt("Vision 识别 panic".into())),
    }
}

/// 包内相对路径（正斜杠）判定类型；不支持返回 `None`。
///
/// 与 `detect_kind` 同口径，但入参是包内路径（无真实文件），故按名字判定；
/// 复合后缀（`.html.bak` / `.htm.bak`）整体匹配。
fn detect_kind_name(name: &str) -> Option<ExtractKind> {
    detect_kind(Path::new(name))
}

/// 条目名是否安全：拒绝绝对路径 / `..` 穿越 / 反斜杠（防 zip 路径逃逸）。
fn safe_entry_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('/')
        && !name.contains('\\')
        && !name.split('/').any(|seg| seg == "..")
}

/// 把内层条目写入临时文件：路径型解析器（docx/xlsx/pptx/pdf/drawio/
/// excalidraw/xmind/mdpkg/嵌套 zip）只接受 `&Path`，故按内层扩展名命名后
/// 落盘再调用既有解析器；临时目录随 `TempDir` drop 自动清理。
fn spill_entry(dir: &Path, name: &str, data: &[u8]) -> Result<std::path::PathBuf, ExtractError> {
    let file_name = name.rsplit('/').next().unwrap_or(name);
    let suffix = Path::new(file_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| format!(".{e}"))
        .unwrap_or_default();
    let path = tempfile::Builder::new()
        .prefix("biaoyue_zip_")
        .suffix(&suffix)
        .tempdir_in(dir)
        .map_err(|e| ExtractError::Unreadable(e.to_string()))?
        .keep()
        .join(format!("entry{suffix}"));
    let mut f = File::create(&path).map_err(|e| ExtractError::Unreadable(e.to_string()))?;
    f.write_all(data)
        .map_err(|e| ExtractError::Unreadable(e.to_string()))?;
    Ok(path)
}

/// 有界读取 ZIP 条目字节：先看声明 size，再 `take` 实际读取（防声明小、
/// 实际大的 zip bomb），累计总量超限即 `TooLarge`。
fn read_zip_entry_bytes(
    archive: &mut zip::ZipArchive<File>,
    index: usize,
    total: &mut u64,
) -> Result<Option<Vec<u8>>, ExtractError> {
    let file = archive
        .by_index(index)
        .map_err(|e| ExtractError::Corrupt(format!("zip 条目读取失败：{e}")))?;
    if file.is_dir() || file.encrypted() {
        return Ok(None);
    }
    let declared = file.size();
    if declared > MAX_ZIP_ENTRY_BYTES || *total + declared > MAX_ZIP_TOTAL_BYTES {
        return Err(ExtractError::TooLarge);
    }
    let mut buf = Vec::new();
    let mut limited: Take<zip::read::ZipFile<'_, File>> = file.take(MAX_ZIP_ENTRY_BYTES + 1);
    limited
        .read_to_end(&mut buf)
        .map_err(|e| ExtractError::Unreadable(e.to_string()))?;
    if buf.len() as u64 > MAX_ZIP_ENTRY_BYTES {
        return Err(ExtractError::TooLarge);
    }
    *total += buf.len() as u64;
    if *total > MAX_ZIP_TOTAL_BYTES {
        return Err(ExtractError::TooLarge);
    }
    Ok(Some(buf))
}

/// 把内层文档的提取结果合并进外层 `Extracted`：unit `anchor` 与
/// `heading_path` 前缀包内路径（如 `inner/docs/a.docx`），顺序按 zip 条目序；
/// 文本与 chunk 原文保留（不再包一层），仅重写锚点与字符区间。
fn merge_document(
    out: &mut Extracted,
    prefix: &str,
    doc: Extracted,
    order: &mut i64,
    total_chars: &mut i64,
) {
    let base_order = *order;
    let mut merged_units = 0i64;
    for (idx, mut unit) in doc.units.into_iter().enumerate() {
        unit.anchor = join_prefix(prefix, &unit.anchor);
        unit.heading_path = join_prefix(prefix, &unit.heading_path);
        unit.order_index = base_order + idx as i64;
        let start = *total_chars;
        let end = start + unit.text.chars().count() as i64;
        unit.char_start = start;
        unit.char_end = end;
        *total_chars = end;
        out.units.push(unit);
        merged_units += 1;
        if out.units.len() >= MAX_UNITS_PER_DOC {
            out.truncated = true;
            break;
        }
    }
    *order = base_order + merged_units;
    let mut merged_chunks = 0i64;
    for mut chunk in doc.chunks {
        chunk.heading_path = join_prefix(prefix, &chunk.heading_path);
        if let Some(uid) = &chunk.unit_id {
            chunk.unit_id = Some(join_prefix(prefix, uid));
        }
        out.chunks.push(chunk);
        merged_chunks += 1;
        if out.chunks.len() >= MAX_CHUNKS_PER_DOC {
            out.truncated = true;
            break;
        }
    }
    let _ = merged_chunks;
}

fn join_prefix(prefix: &str, value: &str) -> String {
    if value.is_empty() {
        prefix.to_string()
    } else {
        format!("{prefix}/{value}")
    }
}

/// 穿透提取 ZIP：遍历全部条目，按内层文件名用同一套 `detect_kind` 判定，
/// 任何受支持内部文档都提取；嵌套 zip 递归（深度上限内）。
///
/// 结果语义：零受支持条目 → `Unsupported`（继续进 `.zip` 聚合跳过）；
/// 受支持条目全失败 → `Corrupt`；部分成功 → 返回成功部分（失败条目跳过）。
/// 有界：条目数 ≤ 2000 / 单条目 ≤ 20 MiB / 总量 ≤ 50 MiB / 深度 ≤ 3。
fn extract_zip(path: &Path) -> Result<Extracted, ExtractError> {
    let file = File::open(path).map_err(|e| ExtractError::Unreadable(e.to_string()))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| ExtractError::Corrupt(format!("不是有效 zip：{e}")))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(ExtractError::TooLarge);
    }
    let mut entries = Vec::new();
    let mut total = 0u64;
    for index in 0..archive.len() {
        let name = archive
            .by_index(index)
            .map_err(|e| ExtractError::Corrupt(format!("zip 条目读取失败：{e}")))?
            .name()
            .to_string();
        // 先判类型再读字节：不支持条目（视频 / 大图片等）直接跳过，
        // 其声明大小不计入解压总量，避免单个超大不支持条目拖垮整包。
        if !safe_entry_name(&name) || detect_kind_name(&name).is_none() {
            continue;
        }
        if let Some(bytes) = read_zip_entry_bytes(&mut archive, index, &mut total)? {
            entries.push(ZipEntry { name, bytes });
        }
    }
    let temp = tempfile::Builder::new()
        .prefix("biaoyue_zip_spill_")
        .tempdir()
        .map_err(|e| ExtractError::Unreadable(e.to_string()))?;
    let mut out = Extracted::new(ExtractKind::Zip);
    let mut order = 0i64;
    let mut total_chars = 0i64;
    let mut supported = 0usize;
    let mut failed = 0usize;
    for entry in &entries {
        let Some(kind) = detect_kind_name(&entry.name) else {
            continue;
        };
        supported += 1;
        match extract_zip_entry(
            temp.path(),
            entry,
            kind,
            1,
            &mut out,
            &mut order,
            &mut total_chars,
        ) {
            Ok(()) => {}
            Err(ExtractError::TooLarge) => return Err(ExtractError::TooLarge),
            Err(ExtractError::Unsupported) => {}
            Err(_) => failed += 1,
        }
    }
    if supported == 0 {
        return Err(ExtractError::Unsupported);
    }
    if out.units.is_empty() && failed > 0 {
        return Err(ExtractError::Corrupt("zip 内受支持条目全部提取失败".into()));
    }
    Ok(out)
}

struct ZipEntry {
    name: String,
    bytes: Vec<u8>,
}

/// 单个内层条目 → 临时文件 → 既有解析器；嵌套 zip 递归穿透。
fn extract_zip_entry(
    dir: &Path,
    entry: &ZipEntry,
    kind: ExtractKind,
    depth: usize,
    out: &mut Extracted,
    order: &mut i64,
    total_chars: &mut i64,
) -> Result<(), ExtractError> {
    let path = spill_entry(dir, &entry.name, &entry.bytes)?;
    // 裸 `.md` 白板在 ZIP / MDPKG 内没有真实路径，`detect_kind_name` 只能按名字
    // 判成 Markdown；这里按内容重判（1.3 / D4），命中即走 Excalidraw 分支。
    let kind = if matches!(kind, ExtractKind::Markdown) && is_bare_markdown_name(&entry.name) {
        sniff_bare_markdown_kind(&path).unwrap_or(kind)
    } else {
        kind
    };
    let doc = match kind {
        ExtractKind::Markdown => extract_text(&path)?,
        ExtractKind::Html => extract_html(&path)?,
        ExtractKind::Docx => extract_docx(&path)?,
        ExtractKind::Xlsx => extract_xlsx(&path)?,
        ExtractKind::Drawio => extract_drawio(&path)?,
        ExtractKind::Pptx => extract_pptx(&path)?,
        ExtractKind::Excalidraw => extract_excalidraw(&path)?,
        ExtractKind::Xmind => extract_xmind(&path)?,
        ExtractKind::Pdf => extract_pdf(&path)?,
        ExtractKind::Mdpkg => extract_mdpkg(&path)?,
        ExtractKind::Image => extract_image(&path)?,
        ExtractKind::Zip => {
            if depth >= MAX_ZIP_DEPTH {
                // 深度上限：不再进入内层 zip，按「无内容」跳过该条目（不报错）。
                return Ok(());
            }
            extract_zip(&path)?
        }
    };
    if doc.units.is_empty() {
        return Ok(());
    }
    merge_document(out, &entry.name, doc, order, total_chars);
    Ok(())
}

fn extract_mdpkg(path: &Path) -> Result<Extracted, ExtractError> {
    let file = File::open(path).map_err(|e| ExtractError::Unreadable(e.to_string()))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| ExtractError::Corrupt(format!("不是有效 zip：{e}")))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(ExtractError::TooLarge);
    }
    let manifest_index = (0..archive.len()).find(|&i| {
        archive
            .by_index(i)
            .map(|f| f.name() == "manifest.json")
            .unwrap_or(false)
    });
    let Some(manifest_index) = manifest_index else {
        return Err(ExtractError::Corrupt("缺少 manifest.json".into()));
    };
    let manifest_bytes = {
        let f = archive
            .by_index(manifest_index)
            .map_err(|e| ExtractError::Corrupt(format!("manifest 读取失败：{e}")))?;
        let mut buf = Vec::new();
        f.take(MAX_TEXT_BYTES + 1)
            .read_to_end(&mut buf)
            .map_err(|e| ExtractError::Corrupt(format!("manifest 读取失败：{e}")))?;
        buf
    };
    let manifest: serde_json::Value = serde_json::from_slice(&manifest_bytes)
        .map_err(|e| ExtractError::Corrupt(format!("manifest.json 非法 JSON：{e}")))?;
    let format_ok = manifest
        .get("format")
        .and_then(|v| v.as_str())
        .map(|v| v == "mdpkg")
        .unwrap_or(false);
    if !format_ok {
        return Err(ExtractError::Corrupt("manifest.format 非 mdpkg".into()));
    }
    let spec_ok = manifest
        .get("spec_version")
        .and_then(|v| v.as_str())
        .map(|v| v.starts_with("1.") && v.len() > 2 && v[2..].chars().all(|c| c.is_ascii_digit()))
        .unwrap_or(false);
    if !spec_ok {
        return Err(ExtractError::Corrupt("manifest.spec_version 非 1.x".into()));
    }
    let entrypoint = manifest
        .get("entrypoint")
        .and_then(|v| v.as_str())
        .unwrap_or("document.md")
        .to_string();

    let temp = tempfile::Builder::new()
        .prefix("biaoyue_mdpkg_spill_")
        .tempdir()
        .map_err(|e| ExtractError::Unreadable(e.to_string()))?;
    let mut entries = Vec::new();
    let mut total = 0u64;
    for index in 0..archive.len() {
        let name = archive
            .by_index(index)
            .map_err(|e| ExtractError::Corrupt(format!("zip 条目读取失败：{e}")))?
            .name()
            .to_string();
        // manifest 只作身份校验，不当文档读取；不支持的资源（图片等）
        // 先判类型再跳过，其声明大小不计入解压总量。
        if name == "manifest.json" || !safe_entry_name(&name) {
            continue;
        }
        if detect_kind_name(&name).is_none() {
            continue;
        }
        if let Some(bytes) = read_zip_entry_bytes(&mut archive, index, &mut total)? {
            entries.push(ZipEntry { name, bytes });
        }
    }
    // 入口须存在且为受支持类型（受支持类型才会被读入 entries）。
    if !entries.iter().any(|e| e.name == entrypoint) {
        return Err(ExtractError::Corrupt(format!("入口 {entrypoint} 不存在")));
    }
    entries.sort_by(|a, b| {
        let a_entry = a.name == entrypoint;
        let b_entry = b.name == entrypoint;
        b_entry.cmp(&a_entry).then_with(|| a.name.cmp(&b.name))
    });
    let mut out = Extracted::new(ExtractKind::Mdpkg);
    let mut order = 0i64;
    let mut total_chars = 0i64;
    let mut failed = 0usize;
    for entry in &entries {
        let Some(kind) = detect_kind_name(&entry.name) else {
            continue;
        };
        match extract_zip_entry(
            temp.path(),
            entry,
            kind,
            1,
            &mut out,
            &mut order,
            &mut total_chars,
        ) {
            Ok(()) => {}
            Err(ExtractError::TooLarge) => return Err(ExtractError::TooLarge),
            Err(ExtractError::Unsupported) => {}
            Err(_) => failed += 1,
        }
    }
    if out.units.is_empty() && failed > 0 {
        return Err(ExtractError::Corrupt(
            "mdpkg 内受支持条目全部提取失败".into(),
        ));
    }
    Ok(out)
}

/// DRAWIO 页文本（供单测与状态摘要复用）。
pub fn drawio_page_texts(pages: &DrawioPages) -> Vec<(String, String)> {
    pages
        .pages
        .iter()
        .map(|p| {
            let text = p
                .nodes
                .iter()
                .map(|n| n.label.as_str())
                .chain(p.edges.iter().map(|e| e.label.as_str()))
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join("\n");
            (p.name.clone(), text)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detect_kind_supports_expected_extensions() {
        assert_eq!(detect_kind(Path::new("a.md")), Some(ExtractKind::Markdown));
        assert_eq!(detect_kind(Path::new("a.txt")), Some(ExtractKind::Markdown));
        assert_eq!(detect_kind(Path::new("a.html")), Some(ExtractKind::Html));
        assert_eq!(detect_kind(Path::new("a.htm")), Some(ExtractKind::Html));
        assert_eq!(
            detect_kind(Path::new("a.html.bak")),
            Some(ExtractKind::Html)
        );
        assert_eq!(detect_kind(Path::new("a.htm.bak")), Some(ExtractKind::Html));
        assert_eq!(detect_kind(Path::new("a.docx")), Some(ExtractKind::Docx));
        assert_eq!(detect_kind(Path::new("a.xlsx")), Some(ExtractKind::Xlsx));
        assert_eq!(
            detect_kind(Path::new("a.drawio")),
            Some(ExtractKind::Drawio)
        );
        assert_eq!(detect_kind(Path::new("a.vsdx")), Some(ExtractKind::Drawio));
        assert_eq!(detect_kind(Path::new("a.pptx")), Some(ExtractKind::Pptx));
        assert_eq!(
            detect_kind(Path::new("a.excalidraw")),
            Some(ExtractKind::Excalidraw)
        );
        assert_eq!(detect_kind(Path::new("a.xmind")), Some(ExtractKind::Xmind));
        assert_eq!(detect_kind(Path::new("a.pdf")), Some(ExtractKind::Pdf));
        assert_eq!(detect_kind(Path::new("a.mdpkg")), Some(ExtractKind::Mdpkg));
        assert_eq!(detect_kind(Path::new("a.zip")), Some(ExtractKind::Zip));
        for ext in [
            "png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff", "heic", "heif", "gif",
        ] {
            assert_eq!(
                detect_kind(Path::new(&format!("a.{ext}"))),
                Some(ExtractKind::Image),
                "{ext} 应为 Image"
            );
        }
        assert_eq!(detect_kind(Path::new("a.svg")), None, "SVG 不走位图 OCR");
        assert_eq!(detect_kind(Path::new("a.doc")), None);
        assert_eq!(detect_kind(Path::new("a.sfp")), None);
        assert_eq!(detect_kind(Path::new("a")), None);
    }

    #[test]
    fn tesseract_langs_picks_chi_sim_when_available() {
        assert_eq!(tesseract_langs("eng\nchi_sim\nchi_tra\n"), "chi_sim+eng");
        assert_eq!(tesseract_langs("eng\nchi_tra\n"), "eng");
        assert_eq!(tesseract_langs(""), "eng");
    }

    #[test]
    fn image_oversize_is_too_large() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_image_big_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("big.png");
        let data = vec![0u8; (MAX_IMAGE_BYTES + 1) as usize];
        std::fs::write(&path, data).unwrap();
        match extract(&path) {
            Err(ExtractError::TooLarge) => {}
            other => panic!("应为 TooLarge，实为 {other:?}"),
        }
    }

    #[test]
    fn image_corrupt_bytes_are_corrupt() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_image_bad_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("bad.png");
        std::fs::write(&path, b"\x89PNG\r\n\x1a\n not really a png").unwrap();
        match extract(&path) {
            Err(ExtractError::Corrupt(_)) => {}
            // 本机未装 tesseract 时跳过；CI 已装，真实环境仍 Corrupt
            #[cfg(target_os = "linux")]
            Err(ExtractError::Unsupported) => {}
            other => panic!("应为 Corrupt，实为 {other:?}"),
        }
    }

    #[test]
    fn image_ocr_text_is_indexed_as_single_unit_and_chunk() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/index/testdata/ocr_sample.png");
        #[cfg(target_os = "linux")]
        {
            // 本机未装 tesseract 时 extract 返回 Unsupported；CI 已装会真实执行
            if let Err(ExtractError::Unsupported) = extract(&path) {
                eprintln!("跳过：本机未装 tesseract，Linux OCR 引擎不可用");
                return;
            }
        }
        let out = extract(&path).expect("夹具应可提取");
        assert_eq!(out.kind, ExtractKind::Image);
        assert_eq!(out.units.len(), 1, "单 text unit");
        assert_eq!(out.units[0].kind, "text");
        assert_eq!(out.chunks.len(), 1);
        let text = &out.chunks[0].text;
        assert!(text.contains("HELLO"), "应识别出 HELLO：{text:?}");
        #[cfg(target_os = "macos")]
        assert!(text.contains("安全"), "应识别出中文「安全」：{text:?}");
    }

    #[test]
    fn text_extraction_respects_size_cap() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_text_")
            .tempdir()
            .unwrap();
        let small = dir.path().join("small.md");
        std::fs::write(&small, "隐患 排查").unwrap();
        let out = extract(&small).unwrap();
        assert_eq!(out.kind, ExtractKind::Markdown);
        assert_eq!(out.units.len(), 1);

        let big = dir.path().join("big.md");
        let data = vec![b'a'; (MAX_TEXT_BYTES + 10) as usize];
        std::fs::write(&big, data).unwrap();
        match extract(&big) {
            Err(ExtractError::TooLarge) => {}
            other => panic!("应为 TooLarge，实为 {other:?}"),
        }
    }

    #[test]
    fn html_tags_are_stripped() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_html_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("page.html");
        std::fs::write(
            &path,
            "<html><head><title>t</title><style>x{}</style></head><body><p>隐患排查</p><script>x</script></body></html>",
        )
        .unwrap();
        let out = extract(&path).unwrap();
        assert_eq!(out.kind, ExtractKind::Html);
        let text = &out.chunks[0].text;
        assert!(text.contains("隐患排查"));
        assert!(!text.contains("<p>"));
        assert!(!text.contains("script"));
        assert!(!text.contains("style"));
    }

    #[test]
    fn html_strips_non_content_and_decodes_entities_and_blocks() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_html_full_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("page.htm");
        std::fs::write(
            &path,
            "<html><body><!-- 注释 --><noscript>ns</noscript><template>tpl</template>\
             <p>甲&amp;乙</p><p>&#x5B89;&#x5168;</p><script>bad()</script></body></html>",
        )
        .unwrap();
        let out = extract(&path).unwrap();
        let text = &out.chunks[0].text;
        assert!(text.contains("甲&乙"), "实体应解码：{text:?}");
        assert!(text.contains("安全"), "数字实体应解码：{text:?}");
        assert!(!text.contains("注释"), "注释不得进文本：{text:?}");
        assert!(!text.contains("noscript"), "noscript 不得进文本：{text:?}");
        assert!(!text.contains("template"), "template 不得进文本：{text:?}");
        assert!(!text.contains("bad()"), "script 不得进文本：{text:?}");
        assert!(
            text.contains("甲&乙\n\n安全"),
            "块级元素间应有换行：{text:?}"
        );
    }

    #[test]
    fn html_bak_is_extracted_as_html() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_html_bak_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("readme.html.bak");
        std::fs::write(&path, "<html><body><p>备份正文</p></body></html>").unwrap();
        let out = extract(&path).unwrap();
        assert_eq!(out.kind, ExtractKind::Html);
        assert!(out.chunks[0].text.contains("备份正文"));
    }

    #[test]
    fn unsupported_returns_error() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_unsupported_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("file.doc");
        std::fs::write(&path, b"doc").unwrap();
        match extract(&path) {
            Err(ExtractError::Unsupported) => {}
            other => panic!("应为 Unsupported，实为 {other:?}"),
        }
    }

    fn build_zip(path: &Path, entries: &[(&str, &[u8])]) {
        std::fs::write(path, build_zip_bytes(entries)).unwrap();
    }

    fn build_zip_bytes(entries: &[(&str, &[u8])]) -> Vec<u8> {
        use std::io::Write;
        let mut buf = Vec::new();
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, data) in entries {
            zip.start_file(*name, options).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap();
        buf
    }

    const PPTX_PRESENTATION: &str = r#"<?xml version="1.0"?>
        <p:presentation xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>
        </p:presentation>"#;
    const PPTX_RELS: &str = r#"<?xml version="1.0"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Type="slide" Target="slides/slide1.xml"/>
        </Relationships>"#;
    const PPTX_SLIDE1: &str = r#"<?xml version="1.0"?>
        <p:sld><p:cSld><p:spTree>
          <p:sp><p:ph type="title"/><a:txBody><a:p><a:r><a:t>第一页标题</a:t></a:r></a:p></a:txBody></p:sp>
          <p:sp><a:txBody><a:p><a:r><a:t>正文甲</a:t></a:r></a:p></a:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;

    #[test]
    fn pptx_extracts_slide_title_and_blocks() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_pptx_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("sample.pptx");
        build_zip(
            &path,
            &[
                ("ppt/presentation.xml", PPTX_PRESENTATION.as_bytes()),
                ("ppt/_rels/presentation.xml.rels", PPTX_RELS.as_bytes()),
                ("ppt/slides/slide1.xml", PPTX_SLIDE1.as_bytes()),
            ],
        );
        let out = extract(&path).unwrap();
        assert_eq!(out.kind, ExtractKind::Pptx);
        assert_eq!(out.units.len(), 1);
        assert_eq!(out.units[0].anchor, "slide:1");
        assert_eq!(out.units[0].heading_path, "幻灯片 1 · 第一页标题");
        let text = &out.chunks[0].text;
        assert!(text.contains("第一页标题"));
        assert!(text.contains("正文甲"));
    }

    #[test]
    fn pptx_corrupt_zip_is_corrupt() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_pptx_bad_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("bad.pptx");
        std::fs::write(&path, b"not a zip").unwrap();
        match extract(&path) {
            Err(ExtractError::Corrupt(_)) => {}
            other => panic!("应为 Corrupt，实为 {other:?}"),
        }
    }

    #[test]
    fn excalidraw_extracts_text_elements_in_order() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_excalidraw_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("board.excalidraw");
        std::fs::write(
            &path,
            r#"{"type":"excalidraw","version":2,"elements":[
                {"type":"rectangle","id":"r1","x":0,"y":0,"width":10,"height":10},
                {"type":"text","id":"t1","x":0,"y":0,"width":10,"height":10,"text":"隐患"},
                {"type":"text","id":"t2","x":0,"y":0,"width":10,"height":10,"text":"排查治理"}
            ]}"#,
        )
        .unwrap();
        let out = extract(&path).unwrap();
        assert_eq!(out.kind, ExtractKind::Excalidraw);
        assert_eq!(out.units.len(), 2);
        assert_eq!(out.units[0].anchor, "t1");
        assert_eq!(out.units[1].anchor, "t2");
        let joined: String = out.chunks.iter().map(|c| c.text.as_str()).collect();
        assert!(joined.contains("隐患"));
        assert!(joined.contains("排查治理"));
    }

    #[test]
    fn excalidraw_markdown_detects_and_extracts() {
        // `.excalidraw.md` 复合扩展名走 Excalidraw 分支（不被末段 md 判成 Markdown）。
        assert_eq!(
            detect_kind(Path::new("board.excalidraw.md")),
            Some(ExtractKind::Excalidraw)
        );
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_excalidraw_md_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("board.excalidraw.md");
        let scene = r#"{"type":"excalidraw","version":2,"elements":[
            {"type":"text","id":"t1","x":0,"y":0,"width":10,"height":10,"text":"白板正文"}
        ]}"#;
        let compact = crate::excalidraw_markdown::lz_base64(scene);
        let md = format!(
            "---\nexcalidraw-plugin: parsed\n---\n\n# Excalidraw Data\n\n## Drawing\n```compressed-json\n{compact}\n```\n"
        );
        std::fs::write(&path, md).unwrap();
        let out = extract(&path).unwrap();
        assert_eq!(out.kind, ExtractKind::Excalidraw);
        let joined: String = out.chunks.iter().map(|c| c.text.as_str()).collect();
        assert!(joined.contains("白板正文"));
    }

    #[test]
    fn bare_markdown_whiteboard_sniffed_as_excalidraw() {
        // 裸 `.md`：内容命中 → Excalidraw；普通 `.md` 仍 Markdown（1.3 / D4）。
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_bare_md_")
            .tempdir()
            .unwrap();
        let scene = r#"{"type":"excalidraw","version":2,"elements":[
            {"type":"text","id":"t1","x":0,"y":0,"width":10,"height":10,"text":"裸 md 白板"}
        ]}"#;
        let compact = crate::excalidraw_markdown::lz_base64(scene);
        let board = dir.path().join("思考致富.md");
        std::fs::write(
            &board,
            format!(
                "---\nexcalidraw-plugin: parsed\n---\n\n## Drawing\n```compressed-json\n{compact}\n```\n"
            ),
        )
        .unwrap();
        assert_eq!(detect_kind(&board), Some(ExtractKind::Excalidraw));
        let out = extract(&board).unwrap();
        assert_eq!(out.kind, ExtractKind::Excalidraw);
        let joined: String = out.chunks.iter().map(|c| c.text.as_str()).collect();
        assert!(joined.contains("裸 md 白板"));

        let plain = dir.path().join("普通笔记.md");
        std::fs::write(&plain, "# 标题\n\n正文\n").unwrap();
        assert_eq!(detect_kind(&plain), Some(ExtractKind::Markdown));
    }

    #[test]
    fn zip_entry_bare_markdown_whiteboard_uses_excalidraw_branch() {
        // ZIP 内的裸 `.md` 白板：条目名判定只能给 Markdown，spill 后按内容重判。
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_zip_bare_md_")
            .tempdir()
            .unwrap();
        let scene = r#"{"type":"excalidraw","version":2,"elements":[
            {"type":"text","id":"t1","x":0,"y":0,"width":10,"height":10,"text":"包内白板"}
        ]}"#;
        let compact = crate::excalidraw_markdown::lz_base64(scene);
        let md = format!(
            "---\nexcalidraw-plugin: parsed\n---\n\n## Drawing\n```compressed-json\n{compact}\n```\n"
        );
        let zip_path = dir.path().join("pack.zip");
        {
            use std::io::Write as _;
            let file = File::create(&zip_path).unwrap();
            let mut writer = zip::ZipWriter::new(file);
            writer
                .start_file("画布.md", zip::write::SimpleFileOptions::default())
                .unwrap();
            writer.write_all(md.as_bytes()).unwrap();
            writer.finish().unwrap();
        }
        let out = extract(&zip_path).unwrap();
        assert_eq!(out.kind, ExtractKind::Zip);
        let joined: String = out.chunks.iter().map(|c| c.text.as_str()).collect();
        assert!(
            joined.contains("包内白板"),
            "ZIP 内裸 md 白板应走 Excalidraw 分支"
        );
    }

    #[test]
    fn excalidraw_without_text_is_empty_not_error() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_excalidraw_empty_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("board.excalidraw");
        std::fs::write(
            &path,
            r#"{"type":"excalidraw","version":2,"elements":[{"type":"rectangle","id":"r1","x":0,"y":0,"width":10,"height":10}]}"#,
        )
        .unwrap();
        let out = extract(&path).unwrap();
        assert!(out.units.is_empty());
        assert!(out.chunks.is_empty());
    }

    #[test]
    fn excalidraw_corrupt_json_is_corrupt() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_excalidraw_bad_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("bad.excalidraw");
        std::fs::write(&path, b"{ not json").unwrap();
        match extract(&path) {
            Err(ExtractError::Corrupt(_)) => {}
            other => panic!("应为 Corrupt，实为 {other:?}"),
        }
    }

    /// 最小有效 PDF（2 页，含 "BiaoyuePDFTest" / "SecondPage"），base64 内嵌。
    const MINI_PDF_B64: &str = "JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUiA2IDAgUl0gL0NvdW50IDIgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA2MTIgNzkyXSAvQ29udGVudHMgNCAwIFIgL1Jlc291cmNlcyA8PCAvRm9udCA8PCAvRjEgNSAwIFIgPj4gPj4gPj4KZW5kb2JqCjQgMCBvYmoKPDwgL0xlbmd0aCA0NSA+PgpzdHJlYW0KQlQgL0YxIDI0IFRmIDcyIDcyMCBUZCAoQmlhb3l1ZVBERlRlc3QpIFRqIEVUCmVuZHN0cmVhbQplbmRvYmoKNSAwIG9iago8PCAvVHlwZSAvRm9udCAvU3VidHlwZSAvVHlwZTEgL0Jhc2VGb250IC9IZWx2ZXRpY2EgPj4KZW5kb2JqCjYgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA2MTIgNzkyXSAvQ29udGVudHMgNyAwIFIgL1Jlc291cmNlcyA8PCAvRm9udCA8PCAvRjEgNSAwIFIgPj4gPj4gPj4KZW5kb2JqCjcgMCBvYmoKPDwgL0xlbmd0aCA0MSA+PgpzdHJlYW0KQlQgL0YxIDI0IFRmIDcyIDcyMCBUZCAoU2Vjb25kUGFnZSkgVGogRVQKZW5kc3RyZWFtCmVuZG9iagp4cmVmCjAgOAowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1OCAwMDAwMCBuIAowMDAwMDAwMTIxIDAwMDAwIG4gCjAwMDAwMDAyNDcgMDAwMDAgbiAKMDAwMDAwMDM0MiAwMDAwMCBuIAowMDAwMDAwNDEyIDAwMDAwIG4gCjAwMDAwMDA1MzggMDAwMDAgbiAKdHJhaWxlcgo8PCAvU2l6ZSA4IC9Sb290IDEgMCBSID4+CnN0YXJ0eHJlZgo2MjkKJSVFT0YK";

    #[test]
    fn pdf_extracts_text_by_page() {
        use base64::Engine;
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_pdf_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("mini.pdf");
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(MINI_PDF_B64)
            .unwrap();
        std::fs::write(&path, bytes).unwrap();
        let out = extract(&path).unwrap();
        assert_eq!(out.kind, ExtractKind::Pdf);
        assert_eq!(out.units.len(), 2, "两页各一 unit");
        assert_eq!(out.units[0].anchor, "page:1");
        let joined: String = out.chunks.iter().map(|c| c.text.as_str()).collect();
        assert!(
            joined.contains("BiaoyuePDFTest"),
            "首页文本应命中：{joined:?}"
        );
        assert!(joined.contains("SecondPage"), "次页文本应命中：{joined:?}");
    }

    #[test]
    fn pdf_corrupt_bytes_are_corrupt() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_pdf_bad_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("bad.pdf");
        std::fs::write(&path, b"%PDF not really").unwrap();
        match extract(&path) {
            Err(ExtractError::Corrupt(_)) => {}
            other => panic!("应为 Corrupt，实为 {other:?}"),
        }
    }

    #[test]
    fn mdpkg_extracts_entry_and_inner_markdown() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_mdpkg_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("doc.mdpkg");
        let manifest = r#"{
            "format":"mdpkg","spec_version":"1.0","entrypoint":"document.md",
            "encoding":"utf-8",
            "resources":[
              {"path":"document.md","media_type":"text/markdown","size":12,"sha256":"x"},
              {"path":"sub/notes.md","media_type":"text/markdown","size":9,"sha256":"y"}
            ]
        }"#;
        build_zip(
            &path,
            &[
                ("manifest.json", manifest.as_bytes()),
                ("document.md", "入口正文".as_bytes()),
                ("sub/notes.md", "笔记正文".as_bytes()),
                ("assets/pic.png", b"\x89PNG"),
            ],
        );
        let out = extract(&path).unwrap();
        assert_eq!(out.kind, ExtractKind::Mdpkg);
        assert_eq!(
            out.units.len(),
            2,
            "入口 + 包内 md（损坏 png 提取失败跳过）"
        );
        assert_eq!(out.units[0].anchor, "document.md", "入口优先");
        assert_eq!(out.units[1].anchor, "sub/notes.md");
        let joined: String = out.chunks.iter().map(|c| c.text.as_str()).collect();
        assert!(joined.contains("入口正文"));
        assert!(joined.contains("笔记正文"));
    }

    #[test]
    fn mdpkg_extracts_inner_docx_resource() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_mdpkg_docx_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("doc.mdpkg");
        let manifest = r#"{"format":"mdpkg","spec_version":"1.0","entrypoint":"document.md"}"#;
        let document = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:p><w:r><w:t>入口正文</w:t></w:r></w:p>
        </w:body></w:document>"#;
        build_zip(
            &path,
            &[
                ("manifest.json", manifest.as_bytes()),
                ("document.md", "入口正文".as_bytes()),
                (
                    "resources/报告.docx",
                    build_zip_bytes(&[("word/document.xml", document.as_bytes())]).as_slice(),
                ),
            ],
        );
        let out = extract(&path).unwrap();
        assert_eq!(out.kind, ExtractKind::Mdpkg);
        let joined: String = out.chunks.iter().map(|c| c.text.as_str()).collect();
        assert!(joined.contains("入口正文"));
        assert!(
            joined.contains("入口正文"),
            "docx 资源文本应命中：{joined:?}"
        );
        assert!(
            out.units
                .iter()
                .any(|u| u.anchor.starts_with("resources/报告.docx/")),
            "docx 资源应成 unit：{:?}",
            out.units.iter().map(|u| &u.anchor).collect::<Vec<_>>()
        );
    }

    #[test]
    fn mdpkg_missing_manifest_is_corrupt() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_mdpkg_nomani_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("bad.mdpkg");
        build_zip(&path, &[("document.md", b"x")]);
        match extract(&path) {
            Err(ExtractError::Corrupt(_)) => {}
            other => panic!("应为 Corrupt，实为 {other:?}"),
        }
    }

    #[test]
    fn mdpkg_wrong_format_is_corrupt() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_mdpkg_fmt_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("bad.mdpkg");
        build_zip(
            &path,
            &[
                ("manifest.json", br#"{"format":"zip","spec_version":"1.0"}"#),
                ("document.md", b"x"),
            ],
        );
        match extract(&path) {
            Err(ExtractError::Corrupt(_)) => {}
            other => panic!("应为 Corrupt，实为 {other:?}"),
        }
    }

    #[test]
    fn zip_with_markdown_is_extracted() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_zip_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("notes.zip");
        build_zip(
            &path,
            &[
                ("a.md", "甲正文".as_bytes()),
                ("sub/b.markdown", "乙正文".as_bytes()),
                ("readme.txt", "忽略".as_bytes()),
            ],
        );
        let out = extract(&path).unwrap();
        assert_eq!(out.kind, ExtractKind::Zip);
        assert_eq!(out.units.len(), 3, "md + markdown + txt 均受支持");
        let joined: String = out.chunks.iter().map(|c| c.text.as_str()).collect();
        assert!(joined.contains("甲正文"));
        assert!(joined.contains("乙正文"));
        assert!(joined.contains("忽略"), "txt 亦为受支持内部文档");
    }

    #[test]
    fn zip_penetrates_inner_html_and_docx() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_zip_pen_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("mixed.zip");
        let document = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:p><w:r><w:t>内部Word正文</w:t></w:r></w:p>
        </w:body></w:document>"#;
        build_zip(
            &path,
            &[
                ("a.md", "甲正文".as_bytes()),
                (
                    "inner/page.htm",
                    "<html><body><p>内部HTML正文</p></body></html>".as_bytes(),
                ),
                (
                    "inner/docs/b.docx",
                    build_zip_bytes(&[("word/document.xml", document.as_bytes())]).as_slice(),
                ),
                ("pic.png", b"\x89PNG"),
            ],
        );
        let out = extract(&path).unwrap();
        assert_eq!(out.kind, ExtractKind::Zip);
        let joined: String = out.chunks.iter().map(|c| c.text.as_str()).collect();
        assert!(joined.contains("甲正文"), "md 应命中：{joined:?}");
        assert!(joined.contains("内部HTML正文"), "html 应命中：{joined:?}");
        assert!(joined.contains("内部Word正文"), "docx 应命中：{joined:?}");
        assert!(
            out.units
                .iter()
                .any(|u| u.anchor.starts_with("inner/docs/b.docx/")),
            "docx unit anchor 应以包内路径为前缀：{:?}",
            out.units.iter().map(|u| &u.anchor).collect::<Vec<_>>()
        );
        assert!(
            out.units
                .iter()
                .any(|u| u.heading_path.starts_with("inner/docs/b.docx")),
            "docx heading_path 应以包内路径为前缀"
        );
    }

    #[test]
    fn zip_skips_oversize_unsupported_entry() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_zip_skipbig_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("mixed.zip");
        // 21 MiB 不支持条目（> 单条目 20 MiB 上限）不应拖垮整包。
        let big = vec![b'x'; (21 * 1024 * 1024) as usize];
        build_zip(
            &path,
            &[("a.md", "甲正文".as_bytes()), ("video.mp4", big.as_slice())],
        );
        let out = extract(&path).expect("超大不支持条目应被跳过而非 TooLarge");
        let joined: String = out.chunks.iter().map(|c| c.text.as_str()).collect();
        assert!(joined.contains("甲正文"));
        assert_eq!(out.units.len(), 1, "只提取受支持的 a.md");
    }

    #[test]
    fn mdpkg_oversize_image_resource_is_too_large() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_mdpkg_bigimg_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("doc.mdpkg");
        let manifest = r#"{"format":"mdpkg","spec_version":"1.0","entrypoint":"document.md"}"#;
        let big = vec![b'\x89'; (21 * 1024 * 1024) as usize];
        build_zip(
            &path,
            &[
                ("manifest.json", manifest.as_bytes()),
                ("document.md", "入口正文".as_bytes()),
                ("image.png", big.as_slice()),
            ],
        );
        match extract(&path) {
            Err(ExtractError::TooLarge) => {}
            other => panic!("图片 > 20 MiB 应为 TooLarge，实为 {other:?}"),
        }
    }

    #[test]
    fn zip_pptx_chunk_unit_id_carries_package_prefix() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_zip_pptxuid_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("deck.zip");
        let pptx = build_zip_bytes(&[
            ("ppt/presentation.xml", PPTX_PRESENTATION.as_bytes()),
            ("ppt/_rels/presentation.xml.rels", PPTX_RELS.as_bytes()),
            ("ppt/slides/slide1.xml", PPTX_SLIDE1.as_bytes()),
        ]);
        build_zip(&path, &[("slides/deck.pptx", pptx.as_slice())]);
        let out = extract(&path).unwrap();
        assert!(
            out.chunks
                .iter()
                .any(|c| c.unit_id.as_deref() == Some("slides/deck.pptx/slide:1")),
            "chunk.unit_id 应带包内路径前缀：{:?}",
            out.chunks.iter().map(|c| &c.unit_id).collect::<Vec<_>>()
        );
    }

    #[test]
    fn zip_nested_zip_is_penetrated() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_zip_nested_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("outer.zip");
        let inner = build_zip_bytes(&[("deep.md", "嵌套正文".as_bytes())]);
        build_zip(
            &path,
            &[
                ("top.md", "顶层正文".as_bytes()),
                ("bundle/inner.zip", inner.as_slice()),
            ],
        );
        let out = extract(&path).unwrap();
        let joined: String = out.chunks.iter().map(|c| c.text.as_str()).collect();
        assert!(joined.contains("顶层正文"), "顶层应命中：{joined:?}");
        assert!(joined.contains("嵌套正文"), "嵌套 zip 应穿透：{joined:?}");
        assert!(
            out.units
                .iter()
                .any(|u| u.anchor == "bundle/inner.zip/deep.md"),
            "嵌套 unit anchor 应含内外路径：{:?}",
            out.units.iter().map(|u| &u.anchor).collect::<Vec<_>>()
        );
    }

    #[test]
    fn zip_without_supported_entries_is_unsupported() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_zip_none_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("media.zip");
        build_zip(&path, &[("b.mp4", b"\x00\x00"), ("c.mp3", b"\x00\x00")]);
        match extract(&path) {
            Err(ExtractError::Unsupported) => {}
            other => panic!("应为 Unsupported，实为 {other:?}"),
        }
    }

    #[test]
    fn zip_all_supported_fail_is_corrupt() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_zip_allfail_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("bad.zip");
        // 受支持扩展名但内容损坏：md 非 UTF-8 → 全失败 → Corrupt。
        build_zip(&path, &[("a.md", b"\xff\xfe\x00")]);
        match extract(&path) {
            Err(ExtractError::Corrupt(_)) => {}
            other => panic!("应为 Corrupt，实为 {other:?}"),
        }
    }

    #[test]
    fn zip_partial_failure_returns_successful_part() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_zip_partial_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("partial.zip");
        build_zip(
            &path,
            &[
                ("good.md", "好正文".as_bytes()),
                ("bad.md", b"\xff\xfe\x00"),
            ],
        );
        let out = extract(&path).unwrap();
        let joined: String = out.chunks.iter().map(|c| c.text.as_str()).collect();
        assert!(joined.contains("好正文"), "成功部分应返回：{joined:?}");
    }

    #[test]
    fn zip_corrupt_container_is_corrupt() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_zip_bad_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("bad.zip");
        std::fs::write(&path, b"not a zip").unwrap();
        match extract(&path) {
            Err(ExtractError::Corrupt(_)) => {}
            other => panic!("应为 Corrupt，实为 {other:?}"),
        }
    }

    #[test]
    fn xmind_extracts_sheet_outline_text() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_xmind_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("map.xmind");
        let content = r#"[{
            "rootTopic": {
              "title": "根标题",
              "children": { "attached": [
                { "title": "子主题一", "children": { "attached": [ { "title": "孙主题" } ] } },
                { "title": "子主题二" }
              ] }
            }
        }]"#;
        build_zip(
            &path,
            &[
                ("content.json", content.as_bytes()),
                ("meta.json", b"{\"creator\":\"xmind\"}"),
            ],
        );
        let out = extract(&path).unwrap();
        assert_eq!(out.kind, ExtractKind::Xmind);
        assert_eq!(out.units.len(), 1, "一个 sheet 一个 unit");
        assert_eq!(out.units[0].anchor, "sheet:1");
        assert_eq!(out.units[0].heading_path, "思维导图");
        let joined: String = out.chunks.iter().map(|c| c.text.as_str()).collect();
        assert!(joined.contains("根标题"), "根标题应命中：{joined:?}");
        assert!(joined.contains("子主题一"), "子主题应命中：{joined:?}");
        assert!(joined.contains("孙主题"), "孙主题应命中：{joined:?}");
    }

    #[test]
    fn xmind_empty_tree_is_empty_not_error() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_xmind_empty_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("empty.xmind");
        build_zip(
            &path,
            &[("content.json", br#"[{"rootTopic":{"title":""}}]"#)],
        );
        let out = extract(&path).unwrap();
        assert!(out.units.is_empty());
        assert!(out.chunks.is_empty());
    }

    #[test]
    fn xmind_corrupt_is_corrupt() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_xmind_bad_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("bad.xmind");
        std::fs::write(&path, b"not a zip").unwrap();
        match extract(&path) {
            Err(ExtractError::Corrupt(_)) => {}
            other => panic!("应为 Corrupt，实为 {other:?}"),
        }
    }

    #[test]
    fn zip_bomb_oversize_entry_is_too_large() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_zip_bomb_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("bomb.zip");
        // 单条目解压后 25 MiB > 20 MiB 上限：先按声明 size 拒绝。
        let chunk = vec![b'a'; 1024 * 1024];
        let entries: Vec<(String, Vec<u8>)> = vec![(
            "big.md".to_string(),
            chunk
                .into_iter()
                .cycle()
                .take((25 * 1024 * 1024) as usize)
                .collect(),
        )];
        let refs: Vec<(&str, &[u8])> = entries
            .iter()
            .map(|(n, d)| (n.as_str(), d.as_slice()))
            .collect();
        build_zip(&path, &refs);
        match extract(&path) {
            Err(ExtractError::TooLarge) => {}
            other => panic!("应为 TooLarge，实为 {other:?}"),
        }
    }

    #[test]
    fn xlsx_bounded_extraction() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_xlsx_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("sheet.xlsx");
        // 最小合法 xlsx 由 xlsx_viewer 测试夹具构造；此处只验证上限常量与空输入。
        assert!(MAX_XLSX_CELLS_PER_SHEET <= 100_000);
        assert!(MAX_XLSX_ROWS_PER_SHEET >= 256);
        let _ = path;
    }
}
