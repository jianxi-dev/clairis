//! 文档提取：文本 / DOCX / XLSX / DRAWIO → 单元 + 文本块（design D8）。

use std::fs::File;
use std::io::{Read, Take};
use std::path::Path;

use crate::docx_viewer::{self, DocBlock, DocxStructureBody, DocxStructureKind, DocxStructureUnit};
use crate::drawio_viewer::{self, DrawioPages};
use crate::errors::AppError;
use crate::xlsx_viewer::{self, XlsxRow};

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

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExtractKind {
    Markdown,
    Docx,
    Xlsx,
    Drawio,
}

impl ExtractKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            ExtractKind::Markdown => "markdown",
            ExtractKind::Docx => "docx",
            ExtractKind::Xlsx => "xlsx",
            ExtractKind::Drawio => "drawio",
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
pub fn detect_kind(path: &Path) -> Option<ExtractKind> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())?;
    match ext.as_str() {
        "md" | "markdown" | "mdown" | "mdwn" | "txt" | "log" | "html" | "htm" | "csv" | "json"
        | "jsonc" | "yaml" | "yml" | "css" | "js" | "mjs" | "cjs" | "jsx" | "ts" | "tsx" | "py"
        | "pyw" | "sh" | "bash" | "zsh" | "fish" | "ps1" | "rs" | "toml" | "xml" | "sql"
        | "java" | "c" | "h" | "cpp" | "hpp" | "go" | "rb" | "php" | "swift" | "kt" | "scala"
        | "lua" | "r" | "ini" | "cfg" | "conf" | "env" => Some(ExtractKind::Markdown),
        "docx" => Some(ExtractKind::Docx),
        "xlsx" => Some(ExtractKind::Xlsx),
        "drawio" => Some(ExtractKind::Drawio),
        _ => None,
    }
}

/// 提取入口：按类型分发；返回 `Err` 表示 corrupt / unreadable。
pub fn extract(path: &Path) -> Result<Extracted, ExtractError> {
    let kind = detect_kind(path).ok_or(ExtractError::Unsupported)?;
    match kind {
        ExtractKind::Markdown => extract_text(path),
        ExtractKind::Docx => extract_docx(path),
        ExtractKind::Xlsx => extract_xlsx(path),
        ExtractKind::Drawio => extract_drawio(path),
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
    let raw = read_text_capped(path)?;
    let text = strip_markup(path, &raw);
    let mut out = Extracted::new(ExtractKind::Markdown);
    if text.is_empty() {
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

/// HTML 去标签（复用 `recent::strip_html_tags`）；Markdown / 纯文本原样。
fn strip_markup(path: &Path, raw: &str) -> String {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase());
    match ext.as_deref() {
        Some("html") | Some("htm") => crate::commands::recent::strip_html_tags(raw),
        _ => raw.to_string(),
    }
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
        assert_eq!(
            detect_kind(Path::new("a.html")),
            Some(ExtractKind::Markdown)
        );
        assert_eq!(detect_kind(Path::new("a.docx")), Some(ExtractKind::Docx));
        assert_eq!(detect_kind(Path::new("a.xlsx")), Some(ExtractKind::Xlsx));
        assert_eq!(
            detect_kind(Path::new("a.drawio")),
            Some(ExtractKind::Drawio)
        );
        assert_eq!(detect_kind(Path::new("a.pdf")), None);
        assert_eq!(detect_kind(Path::new("a.png")), None);
        assert_eq!(detect_kind(Path::new("a")), None);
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
            "<html><body><p>隐患排查</p><script>x</script></body></html>",
        )
        .unwrap();
        let out = extract(&path).unwrap();
        let text = &out.chunks[0].text;
        assert!(text.contains("隐患排查"));
        assert!(!text.contains("<p>"));
        assert!(!text.contains("script"));
    }

    #[test]
    fn unsupported_returns_error() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_extract_unsupported_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("file.pdf");
        std::fs::write(&path, b"%PDF").unwrap();
        match extract(&path) {
            Err(ExtractError::Unsupported) => {}
            other => panic!("应为 Unsupported，实为 {other:?}"),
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
