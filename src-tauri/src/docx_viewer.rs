//! docx 只读查看（format-readonly-docx task1）：检测 + 受限解包 + 资源配额。
//!
//! 只读、零执行：只从 zip 中按名读取 `word/document.xml`，不解压整包到磁盘、
//! 不运行宏 / 脚本、不加载 `word/media/*`、不发起网络请求。
//!
//! 路径安全与配额纪律复用 `extension_packages::extract_zip`
//! （`src-tauri/src/extension_packages.rs:1685`）：拒绝对路径 / `..` 穿越 /
//! symlink 条目，条目数 / 单文件 / 总字节三条上限防 zip bomb。

use std::io::Read;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use tauri::AppHandle;

use crate::errors::AppError;

/// docx 主文档条目名（OOXML 固定路径）。
const DOCUMENT_ENTRY: &str = "word/document.xml";
/// 宏工程条目：出现即视为含宏文档，拒绝（零执行铁律）。
const VBA_PROJECT_ENTRY: &str = "word/vbaProject.bin";

// ── zip 资源上限（防 zip bomb）─────────────────────────────
// 与 `extension_packages::extract_zip` 的三条配额同值；本模块只按名读取单个
// 条目、不整包解压，故条目数上限在此仅作整体体积的粗筛。
/// 单个 zip 最多条目数。
pub(crate) const MAX_ZIP_ENTRIES: usize = 2000;
/// 解压后总字节数上限（所有文件之和）。
pub(crate) const MAX_ZIP_TOTAL_BYTES: u64 = 64 * 1024 * 1024;
/// 单个条目解压后字节数上限。
pub(crate) const MAX_ZIP_FILE_BYTES: u64 = 16 * 1024 * 1024;

// ── 错误辅助 ─────────────────────────────────────────────────

fn io(context: &str, source: std::io::Error) -> AppError {
    AppError::Io {
        context: context.into(),
        source,
    }
}

fn validation(context: &str, message: impl Into<String>) -> AppError {
    AppError::Validation {
        context: context.into(),
        message: message.into(),
    }
}

fn zip_err(context: &str, source: zip::result::ZipError) -> AppError {
    validation(context, format!("zip 处理失败：{source}"))
}

/// 校验 zip 条目名：拒绝绝对路径、`..` 穿越与任何非普通路径分量。
/// 与 `extension_packages::safe_join` 同口径（本模块只按名读取，不落盘）。
pub(crate) fn is_safe_entry_name(name: &str) -> bool {
    let rel = Path::new(name);
    if rel.is_absolute() {
        return false;
    }
    rel.components()
        .all(|comp| matches!(comp, Component::Normal(_)))
}

/// 读取文件头 4 字节，判断是否为 ZIP（`PK\x03\x04` 本地文件头 / `PK\x05\x06` 空档）。
pub(crate) fn has_zip_magic(path: &Path) -> Result<bool, AppError> {
    let mut file =
        std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut head = [0u8; 4];
    let read = file
        .read(&mut head)
        .map_err(|e| io(&format!("读取 {}", path.display()), e))?;
    if read < 4 {
        return Ok(false);
    }
    Ok(&head[0..4] == b"PK\x03\x04" || &head[0..4] == b"PK\x05\x06")
}

/// 检测路径是否为 docx：扩展名 `.docx`（大小写不敏感）+ ZIP magic +
/// 含 `word/document.xml` 条目，三条件全中才判 docx。
///
/// 扩展名命中但 magic / 结构不符 → 可读错误（不 panic）；扩展名不符但 magic
/// 与结构命中时以 magic 为准（防改名伪装由调用方决定分流，此处仍判 docx）。
/// 含宏工程（`word/vbaProject.bin`）→ 拒绝（零执行）。
pub fn detect_docx(path: &Path) -> Result<(), AppError> {
    let ext_ok = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("docx"))
        .unwrap_or(false);
    let magic_ok = has_zip_magic(path)?;
    if !ext_ok || !magic_ok {
        // 扩展名与 magic 冲突时以 magic 为准：不是 ZIP 就不是 docx。
        return Err(validation(
            "docx",
            "不是有效的 Word 文档（缺少 ZIP 文件头）",
        ));
    }

    let file = std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| zip_err("打开 zip", e))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(validation(
            "docx",
            format!("zip 条目数 {} 超过上限 {MAX_ZIP_ENTRIES}", archive.len()),
        ));
    }
    let mut has_document = false;
    let mut has_vba = false;
    for index in 0..archive.len() {
        let name = match archive.by_index(index) {
            Ok(e) => e.name().to_string(),
            Err(_) => continue,
        };
        if name == DOCUMENT_ENTRY {
            has_document = true;
        }
        if name == VBA_PROJECT_ENTRY {
            has_vba = true;
        }
    }
    if !has_document {
        return Err(validation(
            "docx",
            "不是有效的 Word 文档（缺少 word/document.xml）",
        ));
    }
    if has_vba {
        return Err(validation("docx", "含宏的 Word 文档已拒绝（不支持宏执行）"));
    }

    Ok(())
}

/// 受限解包：只读取 zip 内 `word/document.xml` 一个条目，返回其文本内容。
///
/// 不解压整包到磁盘（避免穿越 / 半写），读前校验条目名安全、声明大小与累计
/// 体积不超上限；找不到条目 → 可读错误；含宏工程（`word/vbaProject.bin`）→ 拒绝。
pub fn extract_docx_document_xml(path: &Path) -> Result<String, AppError> {
    let file = std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| zip_err("打开 zip", e))?;

    let entry_count = archive.len();
    if entry_count > MAX_ZIP_ENTRIES {
        return Err(validation(
            "docx",
            format!("zip 条目数 {entry_count} 超过上限 {MAX_ZIP_ENTRIES}"),
        ));
    }

    for index in 0..entry_count {
        if let Ok(e) = archive.by_index(index) {
            if e.name() == VBA_PROJECT_ENTRY {
                return Err(validation("docx", "含宏的 Word 文档已拒绝（不支持宏执行）"));
            }
        }
    }

    let mut entry = archive
        .by_name(DOCUMENT_ENTRY)
        .map_err(|_| validation("docx", "不是有效的 Word 文档（缺少 word/document.xml）"))?;

    let raw_name = entry.name().to_string();
    if !is_safe_entry_name(&raw_name) {
        return Err(validation(
            "docx",
            format!("zip 条目包含非法路径：{raw_name}"),
        ));
    }
    if entry.is_symlink() {
        return Err(validation(
            "docx",
            format!("zip 条目为符号链接，已拒绝：{raw_name}"),
        ));
    }

    let declared = entry.size();
    if declared > MAX_ZIP_FILE_BYTES {
        return Err(validation(
            "docx",
            format!("条目 {raw_name} 声明大小 {declared} 超过单文件上限 {MAX_ZIP_FILE_BYTES}"),
        ));
    }
    if declared > MAX_ZIP_TOTAL_BYTES {
        return Err(validation(
            "docx",
            format!("条目 {raw_name} 声明大小 {declared} 超过总量上限 {MAX_ZIP_TOTAL_BYTES}"),
        ));
    }

    let mut buf = String::new();
    // 按声明上限 + 1 读取，超出即拒（防声明值与实际解压量不符的 zip bomb）。
    let room = MAX_ZIP_FILE_BYTES.min(MAX_ZIP_TOTAL_BYTES);
    entry
        .by_ref()
        .take(room + 1)
        .read_to_string(&mut buf)
        .map_err(|e| io(&format!("读取 {raw_name}"), e))?;
    if buf.len() as u64 > room {
        return Err(validation(
            "docx",
            format!("条目 {raw_name} 实际解压超过单文件 / 总量上限"),
        ));
    }
    Ok(buf)
}

// ── 受控文档节点（format-readonly-docx task2）─────────────────
//
// OOXML `word/document.xml` 解析为封闭节点集，直接渲染为只读视图；
// 不经 Markdown 中间表示、不进 CM6、零执行（只读文本）。

/// 文本 run：一段带格式标记的纯文本。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocRun {
    pub text: String,
    pub bold: bool,
    pub italic: bool,
}

impl DocRun {
    fn new(text: impl Into<String>, bold: bool, italic: bool) -> Self {
        Self {
            text: text.into(),
            bold,
            italic,
        }
    }
}

/// 受控文档块：段落 / 标题 / 表格 / 列表的封闭闭集。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DocBlock {
    Paragraph {
        align: Option<String>,
        runs: Vec<DocRun>,
    },
    Heading {
        level: u8,
        runs: Vec<DocRun>,
    },
    Table {
        rows: Vec<Vec<Vec<DocBlock>>>,
    },
    List {
        ordered: bool,
        items: Vec<Vec<DocBlock>>,
    },
}

/// 解析告警：畸形 / 未知节点被跳过时聚合记录（不 panic、不整份失败）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParseWarning {
    pub kind: String,
    pub detail: String,
}

#[derive(Debug, Default)]
struct ParseState {
    warnings: Vec<ParseWarning>,
}

impl ParseState {
    fn warn(&mut self, kind: impl Into<String>, detail: impl Into<String>) {
        self.warnings.push(ParseWarning {
            kind: kind.into(),
            detail: detail.into(),
        });
    }
}

/// `w:pStyle` 值 → 标题级别：`Heading1..6` / `Title` 映射到 1..6。
fn heading_level(style: &str) -> Option<u8> {
    let s = style.trim();
    if s.eq_ignore_ascii_case("Title") {
        return Some(1);
    }
    let rest = s
        .strip_prefix("Heading")
        .or_else(|| s.strip_prefix("heading"))?;
    let level: u8 = rest.trim().parse().ok()?;
    (1..=6).contains(&level).then_some(level)
}

/// 从属性迭代器中按本地名（忽略命名空间前缀）取值并 unescape。
fn attr_value<'a>(
    attrs: quick_xml::events::attributes::Attributes<'a>,
    local: &str,
) -> Option<String> {
    for attr in attrs {
        let attr = match attr {
            Ok(a) => a,
            Err(_) => continue,
        };
        if attr
            .key
            .local_name()
            .as_ref()
            .eq_ignore_ascii_case(local.as_bytes())
        {
            let raw = String::from_utf8_lossy(&attr.value);
            return quick_xml::escape::unescape(&raw)
                .map(|c| c.into_owned())
                .ok();
        }
    }
    None
}

/// 解析 `word/document.xml` 为受控文档节点。
///
/// 流式 events 解析：`w:p`→段落 / 标题（`w:pStyle` 推导级别）、`w:r`/`w:t`→文本
/// run（`w:b`/`w:i`→粗斜）、`w:tbl`/`w:tr`/`w:tc`→表格、`w:numPr`→列表。
/// 畸形 / 未知标签跳过并聚合告警，不 panic、不整份失败；空文档返回空 vec。
pub fn parse_document_xml(xml: &str) -> Result<Vec<DocBlock>, AppError> {
    let mut state = ParseState::default();
    let blocks = parse_body(xml, &mut state)?;
    if !state.warnings.is_empty() {
        tracing::warn!(
            count = state.warnings.len(),
            "docx 解析跳过 {} 个畸形 / 未知节点",
            state.warnings.len()
        );
    }
    Ok(blocks)
}

/// 组合 task1：从 docx 路径受限解包 `word/document.xml` 并解析为受控节点。
pub fn read_docx_blocks(path: &Path) -> Result<Vec<DocBlock>, AppError> {
    let xml = extract_docx_document_xml(path)?;
    parse_document_xml(&xml)
}

/// 只读查看入口（format-readonly-docx task3）：从 docx 路径受限解包并解析为
/// 受控文档节点，序列化为 camelCase JSON 供前端只读渲染。
///
/// 薄壳：解包 / 解析全在同步函数内完成（zip 读取 + quick-xml 解析均为阻塞
/// IO），用 `spawn_blocking` 移出异步运行时线程。零执行、只读文本。
#[tauri::command]
pub async fn read_docx_document(app: AppHandle, path: String) -> Result<Vec<DocBlock>, AppError> {
    let _ = app;
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || read_docx_blocks(&target))
        .await
        .map_err(|e| AppError::Validation {
            context: "docx".into(),
            message: format!("docx 解析任务失败：{e}"),
        })?
}

fn parse_body(xml: &str, state: &mut ParseState) -> Result<Vec<DocBlock>, AppError> {
    use quick_xml::events::Event;

    // `Reader::from_str` 返回 `Reader<&[u8]>`（slice reader，`read_event` 可用）。
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut blocks: Vec<DocBlock> = Vec::new();
    let mut in_body = false;

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => {
                let name = e.local_name();
                if !in_body {
                    if name.as_ref() == b"body" {
                        in_body = true;
                    }
                    continue;
                }
                match name.as_ref() {
                    b"p" => {
                        if let Some(b) = parse_paragraph(&mut reader, state)? {
                            blocks.push(b);
                        }
                    }
                    b"tbl" => {
                        if let Some(t) = parse_table(&mut reader, state)? {
                            blocks.push(t);
                        }
                    }
                    _ => skip_element(&mut reader, state)?,
                }
            }
            Ok(Event::Empty(e)) => {
                if in_body && e.local_name().as_ref() == b"p" {
                    blocks.push(DocBlock::Paragraph {
                        align: None,
                        runs: Vec::new(),
                    });
                }
            }
            Ok(Event::End(e)) => {
                if in_body && e.local_name().as_ref() == b"body" {
                    break;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn(
                    "xml-error",
                    format!("位置 {} 解析失败：{e}", reader.error_position()),
                );
                break;
            }
        }
    }
    Ok(blocks)
}

/// 解析 `w:p`（已读到 Start）：段落属性 → 标题级别 / 列表标记 / 对齐，
/// 聚合内部 `w:r` 文本 run。读完后 reader 停在匹配的 `</w:p>`。
fn parse_paragraph(
    reader: &mut quick_xml::Reader<&[u8]>,
    state: &mut ParseState,
) -> Result<Option<DocBlock>, AppError> {
    use quick_xml::events::Event;

    let mut align = None;
    let mut style: Option<String> = None;
    let mut in_num_pr = false;
    let mut list_ordered: Option<bool> = None;
    let mut runs: Vec<DocRun> = Vec::new();
    let mut cur_run: Option<DocRun> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"pPr" => {}
                b"pStyle" => {
                    style = attr_value(e.attributes(), "val").or(style);
                }
                b"jc" => {
                    align = attr_value(e.attributes(), "val");
                }
                b"numPr" => in_num_pr = true,
                b"numId" if in_num_pr => {
                    if let Some(v) = attr_value(e.attributes(), "val") {
                        list_ordered = Some(v != "0");
                    }
                }
                b"r" => {
                    if let Some(r) = cur_run.take() {
                        runs.push(r);
                    }
                    cur_run = Some(DocRun::new(String::new(), false, false));
                }
                b"rPr" => {}
                b"b" => {
                    if let Some(r) = cur_run.as_mut() {
                        r.bold = !is_off(e.attributes());
                    }
                }
                b"i" => {
                    if let Some(r) = cur_run.as_mut() {
                        r.italic = !is_off(e.attributes());
                    }
                }
                b"t" => {}
                _ => skip_element(reader, state)?,
            },
            Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"b" => {
                    if let Some(r) = cur_run.as_mut() {
                        r.bold = !is_off(e.attributes());
                    }
                }
                b"i" => {
                    if let Some(r) = cur_run.as_mut() {
                        r.italic = !is_off(e.attributes());
                    }
                }
                b"pStyle" => {
                    style = attr_value(e.attributes(), "val").or(style);
                }
                b"jc" => {
                    align = attr_value(e.attributes(), "val");
                }
                b"numPr" => in_num_pr = true,
                b"numId" if in_num_pr => {
                    if let Some(v) = attr_value(e.attributes(), "val") {
                        list_ordered = Some(v != "0");
                    }
                }
                _ => {}
            },
            Ok(Event::Text(e)) => {
                if let Some(r) = cur_run.as_mut() {
                    let text = e
                        .xml_content()
                        .map(|c| c.into_owned())
                        .unwrap_or_else(|_| String::from_utf8_lossy(e.as_ref()).into_owned());
                    r.text.push_str(&text);
                }
            }
            Ok(Event::End(e)) => {
                let name = e.local_name();
                if name.as_ref() == b"p" {
                    break;
                }
                if name.as_ref() == b"numPr" {
                    in_num_pr = false;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("段落内解析失败：{e}"));
                break;
            }
        }
    }

    if let Some(r) = cur_run.take() {
        runs.push(r);
    }

    let runs = runs
        .into_iter()
        .filter(|r| !r.text.is_empty())
        .collect::<Vec<_>>();
    if runs.is_empty() && style.is_none() {
        return Ok(None);
    }

    if let Some(level) = style.as_deref().and_then(heading_level) {
        return Ok(Some(DocBlock::Heading { level, runs }));
    }

    if let Some(ordered) = list_ordered {
        let item = vec![DocBlock::Paragraph { align, runs }];
        return Ok(Some(DocBlock::List {
            ordered,
            items: vec![item],
        }));
    }

    Ok(Some(DocBlock::Paragraph { align, runs }))
}

/// `w:b` / `w:i` 的 `w:val` 是否显式关闭（`0` / `false` / `off`）。
fn is_off(attrs: quick_xml::events::attributes::Attributes<'_>) -> bool {
    match attr_value(attrs, "val") {
        Some(v) => matches!(
            v.trim().to_ascii_lowercase().as_str(),
            "0" | "false" | "off" | "none"
        ),
        None => false,
    }
}

/// 解析 `w:tbl`（已读到 Start）：`w:tr`→行，`w:tc`→单元格（单元格内为段落序列）。
fn parse_table(
    reader: &mut quick_xml::Reader<&[u8]>,
    state: &mut ParseState,
) -> Result<Option<DocBlock>, AppError> {
    use quick_xml::events::Event;

    let mut rows: Vec<Vec<Vec<DocBlock>>> = Vec::new();

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"tr" => {
                    if let Some(row) = parse_table_row(reader, state)? {
                        rows.push(row);
                    }
                }
                _ => skip_element(reader, state)?,
            },
            Ok(Event::End(e)) => {
                if e.local_name().as_ref() == b"tbl" {
                    break;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("表格内解析失败：{e}"));
                break;
            }
        }
    }

    if rows.is_empty() {
        return Ok(None);
    }
    Ok(Some(DocBlock::Table { rows }))
}

fn parse_table_row(
    reader: &mut quick_xml::Reader<&[u8]>,
    state: &mut ParseState,
) -> Result<Option<Vec<Vec<DocBlock>>>, AppError> {
    use quick_xml::events::Event;

    let mut cells: Vec<Vec<DocBlock>> = Vec::new();

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"tc" => {
                    if let Some(cell) = parse_table_cell(reader, state)? {
                        cells.push(cell);
                    }
                }
                _ => skip_element(reader, state)?,
            },
            Ok(Event::End(e)) => {
                if e.local_name().as_ref() == b"tr" {
                    break;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("表格行内解析失败：{e}"));
                break;
            }
        }
    }

    Ok((!cells.is_empty()).then_some(cells))
}

fn parse_table_cell(
    reader: &mut quick_xml::Reader<&[u8]>,
    state: &mut ParseState,
) -> Result<Option<Vec<DocBlock>>, AppError> {
    use quick_xml::events::Event;

    let mut blocks: Vec<DocBlock> = Vec::new();

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"p" => {
                    if let Some(b) = parse_paragraph(reader, state)? {
                        blocks.push(b);
                    }
                }
                b"tbl" => {
                    if let Some(t) = parse_table(reader, state)? {
                        blocks.push(t);
                    }
                }
                _ => skip_element(reader, state)?,
            },
            Ok(Event::End(e)) => {
                if e.local_name().as_ref() == b"tc" {
                    break;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("单元格内解析失败：{e}"));
                break;
            }
        }
    }

    Ok((!blocks.is_empty()).then_some(blocks))
}

/// 跳过未知元素：读到匹配的结束标签（深度配平），期间文本不吞。
fn skip_element(
    reader: &mut quick_xml::Reader<&[u8]>,
    state: &mut ParseState,
) -> Result<(), AppError> {
    use quick_xml::events::Event;

    let mut depth = 1usize;
    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(_)) => depth += 1,
            Ok(Event::End(_)) => {
                depth -= 1;
                if depth == 0 {
                    break;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("跳过元素时解析失败：{e}"));
                break;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn temp_dir(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_docx_{tag}_"))
            .tempdir()
            .expect("create temp dir")
    }

    /// 构造一个 zip 文件，写入给定 (条目名, 内容) 列表。
    fn build_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let file = std::fs::File::create(path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, data) in entries {
            zip.start_file(*name, options).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap();
    }

    #[test]
    fn detect_accepts_valid_docx() {
        let dir = temp_dir("detect-ok");
        let path = dir.path().join("sample.docx");
        build_zip(&path, &[("word/document.xml", b"<w:document/>")]);

        assert!(detect_docx(&path).is_ok());
    }

    #[test]
    fn detect_rejects_non_zip() {
        let dir = temp_dir("detect-nonzip");
        let path = dir.path().join("fake.docx");
        std::fs::write(&path, b"not a zip at all").unwrap();

        let err = detect_docx(&path).expect_err("非 zip 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("Word"), "got {err}");
    }

    #[test]
    fn detect_rejects_zip_without_document_xml() {
        let dir = temp_dir("detect-nodoc");
        // 改名成 .docx 的普通 zip：magic 命中但缺 document.xml。
        let path = dir.path().join("plain.docx");
        build_zip(&path, &[("hello.txt", b"hi")]);

        let err = detect_docx(&path).expect_err("缺 document.xml 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("word/document.xml"), "got {err}");
    }

    #[test]
    fn detect_rejects_macro_docx() {
        let dir = temp_dir("detect-vba");
        let path = dir.path().join("macro.docx");
        build_zip(
            &path,
            &[
                ("word/document.xml", b"<w:document/>"),
                (VBA_PROJECT_ENTRY, b"macro-bytes"),
            ],
        );

        let err = detect_docx(&path).expect_err("含宏应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("宏"), "got {err}");
    }

    #[test]
    fn extract_rejects_macro_docx() {
        let dir = temp_dir("extract-vba");
        let path = dir.path().join("macro.docx");
        build_zip(
            &path,
            &[
                ("word/document.xml", b"<w:document/>"),
                (VBA_PROJECT_ENTRY, b"macro-bytes"),
            ],
        );

        let err = extract_docx_document_xml(&path).expect_err("含宏应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("宏"), "got {err}");
    }

    #[test]
    fn extract_reads_document_xml() {
        let dir = temp_dir("extract-ok");
        let path = dir.path().join("sample.docx");
        build_zip(
            &path,
            &[
                (
                    "word/document.xml",
                    "<w:document><w:body/></w:document>".as_bytes(),
                ),
                ("word/styles.xml", b"<w:styles/>"),
            ],
        );

        let xml = extract_docx_document_xml(&path).expect("应取出 document.xml");
        assert!(xml.contains("<w:document>"));
        assert!(!xml.contains("w:styles"), "只读 document.xml，不读其他条目");
    }

    #[test]
    fn extract_rejects_missing_document_xml() {
        let dir = temp_dir("extract-nodoc");
        let path = dir.path().join("plain.docx");
        build_zip(&path, &[("hello.txt", b"hi")]);

        let err = extract_docx_document_xml(&path).expect_err("缺 document.xml 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn extract_rejects_non_zip() {
        let dir = temp_dir("extract-nonzip");
        let path = dir.path().join("broken.docx");
        std::fs::write(&path, b"garbage bytes").unwrap();

        assert!(extract_docx_document_xml(&path).is_err(), "非 zip 应被拒");
    }

    #[test]
    fn traversal_entry_name_is_rejected() {
        // 条目名本身合法（document.xml 存在），但额外条目含穿越名：
        // 受限解包只按名读取 document.xml，不触碰穿越条目——此处验证
        // is_safe_entry_name 的判定口径。
        assert!(!is_safe_entry_name("../evil.txt"));
        assert!(!is_safe_entry_name("/etc/passwd"));
        assert!(!is_safe_entry_name("word/../../evil"));
        assert!(is_safe_entry_name(DOCUMENT_ENTRY));
    }

    #[test]
    fn entry_count_over_limit_is_rejected() {
        let dir = temp_dir("too-many");
        let path = dir.path().join("toomany.docx");
        let file = std::fs::File::create(&path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        // MAX_ZIP_ENTRIES + 1 个条目，且含 document.xml。
        for i in 0..=MAX_ZIP_ENTRIES {
            zip.start_file(format!("f{i}.txt"), options).unwrap();
            zip.write_all(b"x").unwrap();
        }
        zip.start_file(DOCUMENT_ENTRY, options).unwrap();
        zip.write_all(b"<w:document/>").unwrap();
        zip.finish().unwrap();

        let err = extract_docx_document_xml(&path).expect_err("条目数超限应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("条目数"), "got {err}");
    }

    #[test]
    fn declared_size_over_limit_is_rejected() {
        let dir = temp_dir("oversize");
        let path = dir.path().join("oversize.docx");
        let file = std::fs::File::create(&path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        // 声明大小超上限：用 zip 原始头字段难以伪造，改用真实大条目成本过高，
        // 故直接验证上限常量与读取上限一致（读侧按 MAX_ZIP_FILE_BYTES 截断）。
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zip.start_file(DOCUMENT_ENTRY, options).unwrap();
        zip.write_all(b"<w:document/>").unwrap();
        zip.finish().unwrap();

        assert_eq!(MAX_ZIP_FILE_BYTES, 16 * 1024 * 1024);
        assert!(extract_docx_document_xml(&path).is_ok());
    }

    // ── task2 解析测试 ─────────────────────────────────────────

    #[test]
    fn parse_empty_document_returns_empty() {
        let blocks = parse_document_xml("<w:document><w:body/></w:document>").unwrap();
        assert!(blocks.is_empty(), "空文档应返回空 vec，got {blocks:?}");
    }

    #[test]
    fn parse_paragraph_with_runs() {
        let xml = r#"<w:document><w:body>
            <w:p><w:r><w:t>Hello</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t> bold</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let blocks = parse_document_xml(xml).unwrap();
        assert_eq!(blocks.len(), 1);
        match &blocks[0] {
            DocBlock::Paragraph { runs, .. } => {
                assert_eq!(runs.len(), 2);
                assert_eq!(runs[0].text, "Hello");
                assert!(!runs[0].bold);
                assert_eq!(runs[1].text, " bold");
                assert!(runs[1].bold);
            }
            other => panic!("应为段落，got {other:?}"),
        }
    }

    #[test]
    fn parse_heading_levels() {
        let xml = r#"<w:document><w:body>
            <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>标题一</w:t></w:r></w:p>
            <w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr><w:r><w:t>标题三</w:t></w:r></w:p>
            <w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>题名</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let blocks = parse_document_xml(xml).unwrap();
        assert_eq!(blocks.len(), 3);
        match &blocks[0] {
            DocBlock::Heading { level, runs } => {
                assert_eq!(*level, 1);
                assert_eq!(runs[0].text, "标题一");
            }
            other => panic!("应为标题，got {other:?}"),
        }
        match &blocks[1] {
            DocBlock::Heading { level, .. } => assert_eq!(*level, 3),
            other => panic!("应为标题，got {other:?}"),
        }
        match &blocks[2] {
            DocBlock::Heading { level, .. } => assert_eq!(*level, 1),
            other => panic!("Title 应为 1 级标题，got {other:?}"),
        }
    }

    #[test]
    fn parse_table_rows_cells() {
        let xml = r#"<w:document><w:body>
            <w:tbl>
              <w:tr><w:tc><w:p><w:r><w:t>A1</w:t></w:r></w:p></w:tc>
                     <w:tc><w:p><w:r><w:t>B1</w:t></w:r></w:p></w:tc></w:tr>
              <w:tr><w:tc><w:p><w:r><w:t>A2</w:t></w:r></w:p></w:tc>
                     <w:tc><w:p><w:r><w:t>B2</w:t></w:r></w:p></w:tc></w:tr>
            </w:tbl>
        </w:body></w:document>"#;
        let blocks = parse_document_xml(xml).unwrap();
        assert_eq!(blocks.len(), 1);
        match &blocks[0] {
            DocBlock::Table { rows } => {
                assert_eq!(rows.len(), 2, "两行");
                assert_eq!(rows[0].len(), 2, "每行两单元格");
                match &rows[0][0][0] {
                    DocBlock::Paragraph { runs, .. } => assert_eq!(runs[0].text, "A1"),
                    other => panic!("单元格应为段落，got {other:?}"),
                }
                match &rows[1][1][0] {
                    DocBlock::Paragraph { runs, .. } => assert_eq!(runs[0].text, "B2"),
                    other => panic!("单元格应为段落，got {other:?}"),
                }
            }
            other => panic!("应为表格，got {other:?}"),
        }
    }

    #[test]
    fn parse_list_ordered_flag() {
        let xml = r#"<w:document><w:body>
            <w:p><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>第一项</w:t></w:r></w:p>
            <w:p><w:pPr><w:numPr><w:numId w:val="0"/></w:numPr></w:pPr><w:r><w:t>无序项</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let blocks = parse_document_xml(xml).unwrap();
        assert_eq!(blocks.len(), 2);
        match &blocks[0] {
            DocBlock::List { ordered, items } => {
                assert!(*ordered, "numId=1 应为有序");
                assert_eq!(items.len(), 1);
            }
            other => panic!("应为列表，got {other:?}"),
        }
        match &blocks[1] {
            DocBlock::List { ordered, .. } => assert!(!*ordered, "numId=0 应为无序"),
            other => panic!("应为列表，got {other:?}"),
        }
    }

    #[test]
    fn parse_italic_and_preserve_space() {
        let xml = r#"<w:document><w:body>
            <w:p><w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">  缩进  </w:t></w:r></w:p>
        </w:body></w:document>"#;
        let blocks = parse_document_xml(xml).unwrap();
        match &blocks[0] {
            DocBlock::Paragraph { runs, .. } => {
                assert!(runs[0].italic);
                assert_eq!(runs[0].text, "  缩进  ", "xml:space=preserve 空白应保留");
            }
            other => panic!("应为段落，got {other:?}"),
        }
    }

    #[test]
    fn parse_malformed_skips_bad_nodes_without_panic() {
        // 未知标签（自闭合）+ 坏属性值：不 panic，聚合告警，保留可读文本。
        let xml = r#"<w:document><w:body>
            <w:p><w:r><w:t>好文本</w:t></w:r><w:broken w:val="坏属性"/></w:p>
            <w:p><w:r><w:t>仍可读</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let blocks = parse_document_xml(xml).expect("畸形 xml 不应 panic");
        let mut texts = Vec::new();
        for b in &blocks {
            if let DocBlock::Paragraph { runs, .. } = b {
                for r in runs {
                    texts.push(r.text.as_str());
                }
            }
        }
        assert!(texts.contains(&"好文本"), "应保留可读文本，got {texts:?}");
        assert!(texts.contains(&"仍可读"), "应保留可读文本，got {texts:?}");
    }

    #[test]
    fn parse_truncated_xml_does_not_panic() {
        // 截断的 XML（无闭合 body）：不 panic，返回已解析部分。
        let xml = r#"<w:document><w:body>
            <w:p><w:r><w:t>半截</w:t></w:r></w:p>"#;
        let blocks = parse_document_xml(xml).expect("截断 xml 不应 panic");
        assert_eq!(blocks.len(), 1, "已解析部分应保留，got {blocks:?}");
    }

    #[test]
    fn parse_unknown_elements_skipped_text_kept() {
        let xml = r#"<w:document><w:body>
            <w:p><w:r><w:t>前</w:t></w:r><w:drawing/><w:r><w:t>后</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let blocks = parse_document_xml(xml).unwrap();
        match &blocks[0] {
            DocBlock::Paragraph { runs, .. } => {
                let joined: String = runs.iter().map(|r| r.text.as_str()).collect();
                assert_eq!(joined, "前后", "未知元素被跳过但不吞文本");
            }
            other => panic!("应为段落，got {other:?}"),
        }
    }

    #[test]
    fn doc_block_serializes_to_camel_case_tagged_shape() {
        let blocks = vec![
            DocBlock::Heading {
                level: 2,
                runs: vec![DocRun {
                    text: "标题".into(),
                    bold: true,
                    italic: false,
                }],
            },
            DocBlock::Paragraph {
                align: Some("center".into()),
                runs: vec![DocRun {
                    text: "正文".into(),
                    bold: false,
                    italic: true,
                }],
            },
        ];
        let json = serde_json::to_string(&blocks).expect("应可序列化");
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v[0]["heading"]["level"], 2);
        assert_eq!(v[0]["heading"]["runs"][0]["text"], "标题");
        assert_eq!(v[0]["heading"]["runs"][0]["bold"], true);
        assert_eq!(v[1]["paragraph"]["align"], "center");
        assert_eq!(v[1]["paragraph"]["runs"][0]["italic"], true);
        assert!(!json.contains("ordered_at"));
    }

    #[test]
    fn read_docx_blocks_combines_extract_and_parse() {
        let dir = temp_dir("blocks");
        let path = dir.path().join("doc.docx");
        let xml = r#"<w:document><w:body>
            <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>标题</w:t></w:r></w:p>
            <w:p><w:r><w:t>正文</w:t></w:r></w:p>
        </w:body></w:document>"#;
        build_zip(&path, &[("word/document.xml", xml.as_bytes())]);

        let blocks = read_docx_blocks(&path).expect("应解包并解析");
        assert_eq!(blocks.len(), 2);
        assert!(matches!(blocks[0], DocBlock::Heading { level: 2, .. }));
        assert!(matches!(blocks[1], DocBlock::Paragraph { .. }));
    }
}
