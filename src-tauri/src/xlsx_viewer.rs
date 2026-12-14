//! xlsx 只读查看（format-readonly-xlsx-pptx task1）：检测 + 受限解包 + 受控表格节点。
//!
//! 只读、零执行：只从 zip 中按名读取 OOXML 结构条目（`xl/workbook.xml` /
//! `xl/_rels/workbook.xml.rels` / `xl/sharedStrings.xml` / `xl/worksheets/sheetN.xml`），
//! 不解压整包到磁盘、不运行宏 / 脚本、不加载 `xl/media/*`、不发起网络请求。
//!
//! 路径安全与配额纪律复用 `docx_viewer`（`is_safe_entry_name` / `has_zip_magic` /
//! 三条 `MAX_ZIP_*` 常量）：拒绝对路径 / `..` 穿越 / symlink 条目，条目数 /
//! 单文件 / 总字节三条上限防 zip bomb。

use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::AppHandle;

use crate::docx_viewer::{
    has_zip_magic, is_safe_entry_name, MAX_ZIP_ENTRIES, MAX_ZIP_FILE_BYTES, MAX_ZIP_TOTAL_BYTES,
};
use crate::errors::AppError;

/// xlsx 工作簿条目名（OOXML 固定路径）。
const WORKBOOK_ENTRY: &str = "xl/workbook.xml";
/// sheet 关系条目：sheet 顺序 → worksheet 路径映射。
const WORKBOOK_RELS_ENTRY: &str = "xl/_rels/workbook.xml.rels";
/// 共享字符串表条目（可缺省）。
const SHARED_STRINGS_ENTRY: &str = "xl/sharedStrings.xml";
/// worksheet 条目前缀（`xl/worksheets/sheetN.xml`）。
const WORKSHEET_PREFIX: &str = "xl/worksheets/";
/// 宏工程条目：出现即视为含宏文档，拒绝（零执行铁律）。
const VBA_PROJECT_ENTRY: &str = "xl/vbaProject.bin";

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

/// 检测路径是否为 xlsx：扩展名 `.xlsx`（大小写不敏感）+ ZIP magic +
/// 含 `xl/workbook.xml` 条目，三条件全中才判 xlsx。
///
/// 扩展名命中但 magic / 结构不符 → 可读错误（不 panic）；含宏工程
/// （`xl/vbaProject.bin`）→ 拒绝（零执行）。
pub fn detect_xlsx(path: &Path) -> Result<(), AppError> {
    let ext_ok = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("xlsx"))
        .unwrap_or(false);
    let magic_ok = has_zip_magic(path)?;
    if !ext_ok || !magic_ok {
        // 扩展名与 magic 冲突时以 magic 为准：不是 ZIP 就不是 xlsx。
        return Err(validation(
            "xlsx",
            "不是有效的 Excel 表格（缺少 ZIP 文件头）",
        ));
    }

    let file = std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| zip_err("打开 zip", e))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(validation(
            "xlsx",
            format!("zip 条目数 {} 超过上限 {MAX_ZIP_ENTRIES}", archive.len()),
        ));
    }
    let mut has_workbook = false;
    let mut has_vba = false;
    for index in 0..archive.len() {
        let name = match archive.by_index(index) {
            Ok(e) => e.name().to_string(),
            Err(_) => continue,
        };
        if name == WORKBOOK_ENTRY {
            has_workbook = true;
        }
        if name == VBA_PROJECT_ENTRY {
            has_vba = true;
        }
    }
    if !has_workbook {
        return Err(validation(
            "xlsx",
            "不是有效的 Excel 表格（缺少 xl/workbook.xml）",
        ));
    }
    if has_vba {
        return Err(validation(
            "xlsx",
            "含宏的 Excel 表格已拒绝（不支持宏执行）",
        ));
    }

    Ok(())
}

/// 受限解包产物：xlsx 只读最小集。
#[derive(Debug, Default)]
pub struct XlsxParts {
    /// `xl/workbook.xml` 原文。
    pub workbook_xml: String,
    /// `xl/_rels/workbook.xml.rels` 原文（缺省为空串）。
    pub rels_xml: String,
    /// `xl/sharedStrings.xml` 原文（缺省为空串）。
    pub shared_strings_xml: String,
    /// worksheet 条目：条目名 → 原文（按 workbook 声明顺序）。
    pub worksheets: Vec<(String, String)>,
}

/// 受限解包：按名只读 xlsx 只读最小集，不解压整包到磁盘。
///
/// 读前校验条目名安全、声明大小与累计体积不超上限；拒穿越 / symlink / 超限 /
/// 含宏工程。找不到 `xl/workbook.xml` → 可读错误。
pub fn extract_xlsx_parts(path: &Path) -> Result<XlsxParts, AppError> {
    let file = std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| zip_err("打开 zip", e))?;

    let entry_count = archive.len();
    if entry_count > MAX_ZIP_ENTRIES {
        return Err(validation(
            "xlsx",
            format!("zip 条目数 {entry_count} 超过上限 {MAX_ZIP_ENTRIES}"),
        ));
    }

    // 先按名定位所需条目并逐个受限读取；累计体积受总量上限约束。
    let mut total_bytes: u64 = 0;
    let mut parts = XlsxParts::default();
    let mut worksheet_names: Vec<String> = Vec::new();

    // 收集候选条目名：固定条目 + 声明的 worksheet。
    let mut wanted: Vec<String> = vec![
        WORKBOOK_ENTRY.to_string(),
        WORKBOOK_RELS_ENTRY.to_string(),
        SHARED_STRINGS_ENTRY.to_string(),
    ];
    for index in 0..entry_count {
        let name = match archive.by_index(index) {
            Ok(e) => e.name().to_string(),
            Err(_) => continue,
        };
        if name == VBA_PROJECT_ENTRY {
            return Err(validation(
                "xlsx",
                "含宏的 Excel 表格已拒绝（不支持宏执行）",
            ));
        }
        if name.starts_with(WORKSHEET_PREFIX) && name.ends_with(".xml") {
            wanted.push(name.clone());
            worksheet_names.push(name);
        }
    }

    for name in wanted {
        let mut entry = match archive.by_name(&name) {
            Ok(e) => e,
            Err(_) => {
                // 可选条目（rels / sharedStrings / worksheet）缺省跳过；
                // workbook 缺失由调用方在 detect 阶段拦截，此处亦显式拒绝。
                if name == WORKBOOK_ENTRY {
                    return Err(validation(
                        "xlsx",
                        "不是有效的 Excel 表格（缺少 xl/workbook.xml）",
                    ));
                }
                continue;
            }
        };

        let raw_name = entry.name().to_string();
        if !is_safe_entry_name(&raw_name) {
            return Err(validation(
                "xlsx",
                format!("zip 条目包含非法路径：{raw_name}"),
            ));
        }
        if entry.is_symlink() {
            return Err(validation(
                "xlsx",
                format!("zip 条目为符号链接，已拒绝：{raw_name}"),
            ));
        }

        let declared = entry.size();
        if declared > MAX_ZIP_FILE_BYTES {
            return Err(validation(
                "xlsx",
                format!("条目 {raw_name} 声明大小 {declared} 超过单文件上限 {MAX_ZIP_FILE_BYTES}"),
            ));
        }
        let new_total = total_bytes.saturating_add(declared);
        if new_total > MAX_ZIP_TOTAL_BYTES {
            return Err(validation(
                "xlsx",
                format!("zip 解压总字节 {new_total} 超过上限 {MAX_ZIP_TOTAL_BYTES}"),
            ));
        }

        let mut buf = String::new();
        // 按剩余额度 + 1 读取，超出即拒（防声明值与实际解压量不符的 zip bomb）。
        let room = MAX_ZIP_FILE_BYTES.min(MAX_ZIP_TOTAL_BYTES - total_bytes);
        entry
            .by_ref()
            .take(room + 1)
            .read_to_string(&mut buf)
            .map_err(|e| io(&format!("读取 {raw_name}"), e))?;
        if buf.len() as u64 > room {
            return Err(validation(
                "xlsx",
                format!("条目 {raw_name} 实际解压超过单文件 / 总量上限"),
            ));
        }
        total_bytes += buf.len() as u64;

        match raw_name.as_str() {
            WORKBOOK_ENTRY => parts.workbook_xml = buf,
            WORKBOOK_RELS_ENTRY => parts.rels_xml = buf,
            SHARED_STRINGS_ENTRY => parts.shared_strings_xml = buf,
            _ => parts.worksheets.push((raw_name, buf)),
        }
    }

    if parts.workbook_xml.is_empty() {
        return Err(validation(
            "xlsx",
            "不是有效的 Excel 表格（缺少 xl/workbook.xml）",
        ));
    }

    Ok(parts)
}

// ── 受控表格节点（format-readonly-xlsx-pptx task1）─────────────
//
// OOXML 解析为封闭节点集，直接渲染为只读视图；不经 Markdown 中间表示、
// 不进 CM6、零执行（只读文本）。

/// 单元格类型标记（对外受控节点用；内部解析另有中间态）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum XlsxCellKind {
    /// 共享字符串 / 内联字符串。
    Text,
    /// 数值（含日期序列值，原样呈现）。
    Number,
    /// 布尔值。
    Bool,
    /// 空单元格。
    Empty,
}

/// 受控单元格：格值字符串 + 类型标记。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxCell {
    /// 单元格引用（如 `A1`），缺失时为空串。
    pub reference: String,
    /// 格值文本（共享串 / 内联 / 数值原文；不重算公式）。
    pub value: String,
    pub kind: XlsxCellKind,
}

/// 受控行：单元格序列。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxRow {
    pub cells: Vec<XlsxCell>,
}

/// 受控工作表：sheet 名 + 行。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxSheet {
    pub name: String,
    pub rows: Vec<XlsxRow>,
}

/// 解析告警：畸形 / 未知节点被跳过时聚合记录（不 panic、不整份失败）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct XlsxParseWarning {
    pub kind: String,
    pub detail: String,
}

#[derive(Debug, Default)]
struct XlsxParseState {
    warnings: Vec<XlsxParseWarning>,
}

impl XlsxParseState {
    fn warn(&mut self, kind: impl Into<String>, detail: impl Into<String>) {
        self.warnings.push(XlsxParseWarning {
            kind: kind.into(),
            detail: detail.into(),
        });
    }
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

/// 解析共享字符串表：`<sst><si><t>` 按索引还原字符串（`<si>` 内可含多 `<t>` run，拼接）。
fn parse_shared_strings(xml: &str, state: &mut XlsxParseState) -> Vec<String> {
    use quick_xml::events::Event;

    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut table = Vec::new();
    let mut cur: Option<String> = None;
    let mut in_si = false;
    let mut in_t = false;

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"si" => {
                    in_si = true;
                    cur = Some(String::new());
                }
                b"t" if in_si => in_t = true,
                _ => {}
            },
            Ok(Event::Text(e)) if in_t => {
                if let Some(buf) = cur.as_mut() {
                    let text = e
                        .xml_content()
                        .map(|c| c.into_owned())
                        .unwrap_or_else(|_| String::from_utf8_lossy(e.as_ref()).into_owned());
                    buf.push_str(&text);
                }
            }
            Ok(Event::End(e)) => {
                let name = e.local_name();
                if name.as_ref() == b"t" {
                    in_t = false;
                } else if name.as_ref() == b"si" {
                    in_si = false;
                    table.push(cur.take().unwrap_or_default());
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("共享字符串解析失败：{e}"));
                break;
            }
        }
    }
    table
}

/// workbook 声明的 sheet：名称 + worksheet 目标路径。
struct SheetDecl {
    name: String,
    target: String,
}

/// 解析 `xl/workbook.xml` 的 `<sheets><sheet name r:id>` 与 rels 的 Id→Target 映射，
/// 得出 sheet 名与 worksheet 条目路径（按声明顺序）。
fn parse_sheet_decls(workbook_xml: &str, rels_xml: &str) -> Vec<SheetDecl> {
    use quick_xml::events::Event;

    // Id → Target（rels 缺失时映射为空，退回按 rId 序号枚举）。
    let mut rel_targets: std::collections::HashMap<String, String> =
        std::collections::HashMap::new();
    if !rels_xml.is_empty() {
        let mut reader = quick_xml::Reader::from_str(rels_xml);
        reader.config_mut().trim_text(false);
        loop {
            match reader.read_event() {
                Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                    if e.local_name().as_ref() == b"Relationship" {
                        let id = attr_value(e.attributes(), "Id");
                        let target = attr_value(e.attributes(), "Target");
                        if let (Some(id), Some(target)) = (id, target) {
                            rel_targets.insert(id, target);
                        }
                    }
                }
                Ok(Event::Eof) => break,
                Ok(_) => {}
                Err(_) => break,
            }
        }
    }

    let mut reader = quick_xml::Reader::from_str(workbook_xml);
    reader.config_mut().trim_text(false);
    let mut decls = Vec::new();
    loop {
        match reader.read_event() {
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                if e.local_name().as_ref() == b"sheet" {
                    let name = attr_value(e.attributes(), "name").unwrap_or_default();
                    let rid = attr_value(e.attributes(), "id").or_else(|| {
                        // 无命名空间前缀的 r:id 也可能被解析为 "id"。
                        attr_value(e.attributes(), "id")
                    });
                    let target = rid
                        .as_deref()
                        .and_then(|r| rel_targets.get(r).cloned())
                        .unwrap_or_default();
                    decls.push(SheetDecl { name, target });
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(_) => break,
        }
    }
    decls
}

/// 把 worksheet 目标路径归一为 zip 条目名（相对 `xl/`）。
fn worksheet_entry_name(target: &str) -> Option<String> {
    let t = target.trim();
    if t.is_empty() {
        return None;
    }
    // 绝对 OOXML 目标：`/xl/worksheets/sheet1.xml`。
    if let Some(rest) = t.strip_prefix('/') {
        return is_safe_entry_name(rest).then(|| rest.to_string());
    }
    // 相对 `xl/` 的目标：`worksheets/sheet1.xml`。
    if t.starts_with(WORKSHEET_PREFIX) {
        return is_safe_entry_name(t).then(|| t.to_string());
    }
    let joined = format!("xl/{t}");
    is_safe_entry_name(&joined).then_some(joined)
}

/// 解析单个 worksheet：`<sheetData><row><c r t><v>` → 受控行。
///
/// `t="s"` 按索引查共享串；`t="inlineStr"` 取 `<is><t>` 内联文本；
/// `t="str"` 取公式缓存字符串；`t="b"` 布尔；无 `t` 取数值原文。
/// 公式单元格只呈现缓存值 / 原式文本，不重算。
fn parse_worksheet(xml: &str, shared: &[String], state: &mut XlsxParseState) -> Vec<XlsxRow> {
    use quick_xml::events::Event;

    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut rows: Vec<XlsxRow> = Vec::new();
    let mut raw_kinds: Vec<Vec<RawCellKind>> = Vec::new();
    let mut cur_row: Option<Vec<XlsxCell>> = None;
    let mut cur_row_kinds: Vec<RawCellKind> = Vec::new();
    let mut cur_cell: Option<XlsxCell> = None;
    let mut cur_raw_kind: Option<RawCellKind> = None;
    let mut cell_ref = String::new();
    let mut in_value = false;
    let mut in_inline = false;
    let mut inline_text = String::new();

    macro_rules! flush_cell {
        () => {
            if let Some(mut cell) = cur_cell.take() {
                let kind = cur_raw_kind.take().unwrap_or(RawCellKind::Empty);
                if kind == RawCellKind::Inline {
                    cell.value = std::mem::take(&mut inline_text);
                    cell.kind = XlsxCellKind::Text;
                }
                if let Some(row) = cur_row.as_mut() {
                    row.push(cell);
                    cur_row_kinds.push(kind);
                }
            }
        };
    }

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"row" => {
                    flush_cell!();
                    if let Some(row) = cur_row.take() {
                        rows.push(XlsxRow { cells: row });
                        raw_kinds.push(std::mem::take(&mut cur_row_kinds));
                    }
                    cur_row = Some(Vec::new());
                }
                b"c" => {
                    flush_cell!();
                    cell_ref = attr_value(e.attributes(), "r").unwrap_or_default();
                    let t = attr_value(e.attributes(), "t");
                    cur_raw_kind = Some(match t.as_deref() {
                        Some("s") => RawCellKind::Shared,
                        Some("inlineStr") => RawCellKind::Inline,
                        Some("str") => RawCellKind::Str,
                        Some("b") => RawCellKind::Bool,
                        Some("e") => RawCellKind::Error,
                        _ => RawCellKind::Number,
                    });
                    cur_cell = Some(XlsxCell {
                        reference: cell_ref.clone(),
                        value: String::new(),
                        kind: XlsxCellKind::Empty,
                    });
                }
                b"v" => in_value = true,
                b"is" => in_inline = true,
                b"t" if in_inline => {}
                _ => {}
            },
            Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"c" => {
                    flush_cell!();
                    cell_ref = attr_value(e.attributes(), "r").unwrap_or_default();
                    cur_cell = Some(XlsxCell {
                        reference: cell_ref.clone(),
                        value: String::new(),
                        kind: XlsxCellKind::Empty,
                    });
                    cur_raw_kind = Some(RawCellKind::Empty);
                    flush_cell!();
                }
                b"v" => in_value = true,
                _ => {}
            },
            Ok(Event::Text(e)) => {
                let text = e
                    .xml_content()
                    .map(|c| c.into_owned())
                    .unwrap_or_else(|_| String::from_utf8_lossy(e.as_ref()).into_owned());
                if in_inline {
                    inline_text.push_str(&text);
                } else if in_value {
                    if let Some(cell) = cur_cell.as_mut() {
                        cell.value.push_str(&text);
                    }
                }
            }
            Ok(Event::End(e)) => {
                let name = e.local_name();
                if name.as_ref() == b"v" {
                    in_value = false;
                } else if name.as_ref() == b"is" {
                    in_inline = false;
                } else if name.as_ref() == b"c" {
                    flush_cell!();
                } else if name.as_ref() == b"row" {
                    flush_cell!();
                    if let Some(row) = cur_row.take() {
                        rows.push(XlsxRow { cells: row });
                        raw_kinds.push(std::mem::take(&mut cur_row_kinds));
                    }
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("worksheet 解析失败：{e}"));
                break;
            }
        }
    }
    flush_cell!();
    if let Some(row) = cur_row.take() {
        rows.push(XlsxRow { cells: row });
        raw_kinds.push(std::mem::take(&mut cur_row_kinds));
    }

    for (row, kinds) in rows.iter_mut().zip(raw_kinds.iter()) {
        for (cell, raw_kind) in row.cells.iter_mut().zip(kinds.iter()) {
            finalize_cell(cell, *raw_kind, shared, state);
        }
    }
    rows
}

/// 单元格类型中间态（解析期判定，落地为对外 `XlsxCellKind`）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RawCellKind {
    Shared,
    Inline,
    Str,
    Bool,
    Error,
    Number,
    Empty,
}

/// 依据类型标记把单元格原文转为最终格值与类型。
fn finalize_cell(
    cell: &mut XlsxCell,
    raw_kind: RawCellKind,
    shared: &[String],
    state: &mut XlsxParseState,
) {
    let raw = cell.value.trim();
    match raw_kind {
        RawCellKind::Shared => match raw.parse::<usize>() {
            Ok(idx) => match shared.get(idx) {
                Some(text) => {
                    cell.value = text.clone();
                    cell.kind = XlsxCellKind::Text;
                }
                None => {
                    state.warn(
                        "shared-string-missing",
                        format!("单元格 {} 引用共享串 #{idx} 不存在", cell.reference),
                    );
                    cell.kind = XlsxCellKind::Empty;
                }
            },
            Err(_) => {
                state.warn(
                    "shared-string-index",
                    format!("单元格 {} 共享串索引无法解析：{raw}", cell.reference),
                );
                cell.kind = XlsxCellKind::Empty;
            }
        },
        RawCellKind::Inline | RawCellKind::Str => {
            cell.kind = XlsxCellKind::Text;
        }
        RawCellKind::Bool => {
            cell.value = match raw {
                "1" => "TRUE".to_string(),
                "0" => "FALSE".to_string(),
                other => other.to_string(),
            };
            cell.kind = XlsxCellKind::Bool;
        }
        RawCellKind::Error => {
            cell.kind = XlsxCellKind::Text;
        }
        RawCellKind::Number => {
            if raw.is_empty() {
                cell.kind = XlsxCellKind::Empty;
            } else {
                cell.kind = XlsxCellKind::Number;
            }
        }
        RawCellKind::Empty => {}
    }
}

/// 解析 xlsx 为受控表格节点（sheet 名 + 行 / 单元格格值）。
///
/// 组合：受限解包 → 共享串表 → sheet 声明 → 逐 worksheet 解析。
/// 未知元素跳过并聚合告警，不 panic、不整份失败；空工作簿返回空 vec。
pub fn parse_xlsx_document(path: &Path) -> Result<Vec<XlsxSheet>, AppError> {
    let parts = extract_xlsx_parts(path)?;
    let mut state = XlsxParseState::default();

    let shared = parse_shared_strings(&parts.shared_strings_xml, &mut state);
    let decls = parse_sheet_decls(&parts.workbook_xml, &parts.rels_xml);

    // worksheet 条目名 → 原文。
    let mut sheet_xml: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    for (name, xml) in parts.worksheets {
        sheet_xml.insert(name, xml);
    }

    let mut sheets = Vec::new();
    for decl in decls {
        let entry = match worksheet_entry_name(&decl.target) {
            Some(e) => e,
            None => {
                state.warn(
                    "worksheet-target",
                    format!("sheet「{}」目标路径非法或缺失：{}", decl.name, decl.target),
                );
                continue;
            }
        };
        let xml = match sheet_xml.get(&entry) {
            Some(x) => x,
            None => {
                state.warn(
                    "worksheet-missing",
                    format!("sheet「{}」缺少 worksheet 条目：{entry}", decl.name),
                );
                continue;
            }
        };
        let rows = parse_worksheet(xml, &shared, &mut state);
        sheets.push(XlsxSheet {
            name: decl.name,
            rows,
        });
    }

    if !state.warnings.is_empty() {
        tracing::warn!(
            count = state.warnings.len(),
            "xlsx 解析跳过 {} 个畸形 / 未知节点",
            state.warnings.len()
        );
    }
    Ok(sheets)
}

/// 只读查看入口（format-readonly-xlsx-pptx task2）：从 xlsx 路径受限解包并
/// 解析为受控表格节点，序列化为 camelCase JSON 供前端只读渲染。
///
/// 薄壳：解包 / 解析全在同步函数内完成（zip 读取 + quick-xml 解析均为阻塞
/// IO），用 `spawn_blocking` 移出异步运行时线程。零执行、只读文本。
#[tauri::command]
pub async fn read_xlsx_document(app: AppHandle, path: String) -> Result<Vec<XlsxSheet>, AppError> {
    let _ = app;
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || parse_xlsx_document(&target))
        .await
        .map_err(|e| AppError::Validation {
            context: "xlsx".into(),
            message: format!("xlsx 解析任务失败：{e}"),
        })?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn temp_dir(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_xlsx_{tag}_"))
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

    /// 最小可用 xlsx：1 sheet + 1 行 2 格（共享串 + 数值）。
    const WORKBOOK_XML: &str = r#"<?xml version="1.0"?>
        <workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <sheets>
            <sheet name="Sheet1" sheetId="1" r:id="rId1"/>
            <sheet name="数据表" sheetId="2" r:id="rId2"/>
          </sheets>
        </workbook>"#;
    const RELS_XML: &str = r#"<?xml version="1.0"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/>
          <Relationship Id="rId2" Type="worksheet" Target="worksheets/sheet2.xml"/>
        </Relationships>"#;
    const SHARED_XML: &str = r#"<?xml version="1.0"?>
        <sst><si><t>姓名</t></si><si><t>年龄</t></si><si><t>城市</t></si></sst>"#;
    const SHEET1_XML: &str = r#"<?xml version="1.0"?>
        <worksheet><sheetData>
          <row r="1">
            <c r="A1" t="s"><v>0</v></c>
            <c r="B1" t="s"><v>1</v></c>
          </row>
          <row r="2">
            <c r="A2" t="s"><v>2</v></c>
            <c r="B2"><v>42</v></c>
          </row>
        </sheetData></worksheet>"#;
    const SHEET2_XML: &str = r#"<?xml version="1.0"?>
        <worksheet><sheetData>
          <row r="1">
            <c r="A1" t="inlineStr"><is><t>内联文本</t></is></c>
            <c r="B1" t="b"><v>1</v></c>
          </row>
        </sheetData></worksheet>"#;

    fn sample_entries() -> Vec<(&'static str, &'static [u8])> {
        vec![
            (WORKBOOK_ENTRY, WORKBOOK_XML.as_bytes()),
            (WORKBOOK_RELS_ENTRY, RELS_XML.as_bytes()),
            (SHARED_STRINGS_ENTRY, SHARED_XML.as_bytes()),
            ("xl/worksheets/sheet1.xml", SHEET1_XML.as_bytes()),
            ("xl/worksheets/sheet2.xml", SHEET2_XML.as_bytes()),
        ]
    }

    #[test]
    fn detect_accepts_valid_xlsx() {
        let dir = temp_dir("detect-ok");
        let path = dir.path().join("sample.xlsx");
        build_zip(&path, &sample_entries());

        assert!(detect_xlsx(&path).is_ok());
    }

    #[test]
    fn detect_rejects_non_zip() {
        let dir = temp_dir("detect-nonzip");
        let path = dir.path().join("fake.xlsx");
        std::fs::write(&path, b"not a zip at all").unwrap();

        let err = detect_xlsx(&path).expect_err("非 zip 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("Excel"), "got {err}");
    }

    #[test]
    fn detect_rejects_zip_without_workbook_xml() {
        let dir = temp_dir("detect-nowb");
        // 改名成 .xlsx 的普通 zip：magic 命中但缺 xl/workbook.xml。
        let path = dir.path().join("plain.xlsx");
        build_zip(&path, &[("hello.txt", b"hi")]);

        let err = detect_xlsx(&path).expect_err("缺 workbook.xml 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("xl/workbook.xml"), "got {err}");
    }

    #[test]
    fn detect_rejects_macro_workbook() {
        let dir = temp_dir("detect-vba");
        let path = dir.path().join("macro.xlsx");
        let mut entries = sample_entries();
        entries.push((VBA_PROJECT_ENTRY, b"macro-bytes"));
        build_zip(&path, &entries);

        let err = detect_xlsx(&path).expect_err("含宏应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("宏"), "got {err}");
    }

    #[test]
    fn extract_reads_only_known_entries() {
        let dir = temp_dir("extract-ok");
        let path = dir.path().join("sample.xlsx");
        let mut entries = sample_entries();
        entries.push(("xl/media/image1.png", b"\x89PNG\r\n\x1a\n"));
        build_zip(&path, &entries);

        let parts = extract_xlsx_parts(&path).expect("应解包");
        assert!(parts.workbook_xml.contains("<sheets>"));
        assert!(!parts.rels_xml.is_empty());
        assert!(!parts.shared_strings_xml.is_empty());
        assert_eq!(parts.worksheets.len(), 2, "只读 worksheet 条目");
        assert!(
            parts
                .worksheets
                .iter()
                .all(|(name, _)| name.starts_with(WORKSHEET_PREFIX)),
            "不读 media 等其他条目"
        );
    }

    #[test]
    fn extract_rejects_missing_workbook() {
        let dir = temp_dir("extract-nowb");
        let path = dir.path().join("plain.xlsx");
        build_zip(&path, &[("hello.txt", b"hi")]);

        let err = extract_xlsx_parts(&path).expect_err("缺 workbook 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn extract_rejects_non_zip() {
        let dir = temp_dir("extract-nonzip");
        let path = dir.path().join("broken.xlsx");
        std::fs::write(&path, b"garbage bytes").unwrap();

        assert!(extract_xlsx_parts(&path).is_err(), "非 zip 应被拒");
    }

    #[test]
    fn traversal_entry_name_is_rejected() {
        assert!(!is_safe_entry_name("../evil.txt"));
        assert!(!is_safe_entry_name("/etc/passwd"));
        assert!(!is_safe_entry_name("xl/../../evil"));
        assert!(is_safe_entry_name(WORKBOOK_ENTRY));
    }

    #[test]
    fn entry_count_over_limit_is_rejected() {
        let dir = temp_dir("too-many");
        let path = dir.path().join("toomany.xlsx");
        let file = std::fs::File::create(&path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for i in 0..=MAX_ZIP_ENTRIES {
            zip.start_file(format!("f{i}.txt"), options).unwrap();
            zip.write_all(b"x").unwrap();
        }
        zip.start_file(WORKBOOK_ENTRY, options).unwrap();
        zip.write_all(b"<workbook/>").unwrap();
        zip.finish().unwrap();

        let err = extract_xlsx_parts(&path).expect_err("条目数超限应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("条目数"), "got {err}");
    }

    #[test]
    fn parse_restores_shared_strings_and_numbers() {
        let dir = temp_dir("parse-basic");
        let path = dir.path().join("sample.xlsx");
        build_zip(&path, &sample_entries());

        let sheets = parse_xlsx_document(&path).expect("应解析");
        assert_eq!(sheets.len(), 2, "两个 sheet");
        assert_eq!(sheets[0].name, "Sheet1");
        assert_eq!(sheets[1].name, "数据表");

        // Sheet1 第 1 行：共享串还原。
        assert_eq!(sheets[0].rows[0].cells[0].value, "姓名");
        assert_eq!(sheets[0].rows[0].cells[0].kind, XlsxCellKind::Text);
        assert_eq!(sheets[0].rows[0].cells[1].value, "年龄");
        // Sheet1 第 2 行：共享串 + 数值原文。
        assert_eq!(sheets[0].rows[1].cells[0].value, "城市");
        assert_eq!(sheets[0].rows[1].cells[1].value, "42");
        assert_eq!(sheets[0].rows[1].cells[1].kind, XlsxCellKind::Number);
    }

    #[test]
    fn parse_inline_string_and_bool() {
        let dir = temp_dir("parse-inline");
        let path = dir.path().join("sample.xlsx");
        build_zip(&path, &sample_entries());

        let sheets = parse_xlsx_document(&path).expect("应解析");
        let cells = &sheets[1].rows[0].cells;
        assert_eq!(cells[0].value, "内联文本", "inlineStr 取内联文本");
        assert_eq!(cells[0].kind, XlsxCellKind::Text);
        assert_eq!(cells[1].value, "TRUE", "布尔 1 → TRUE");
        assert_eq!(cells[1].kind, XlsxCellKind::Bool);
    }

    #[test]
    fn parse_formula_cell_not_recalculated() {
        // 公式单元格：只呈现缓存值 / 原式文本，不重算。
        let sheet = r#"<worksheet><sheetData>
            <row r="1"><c r="A1"><f>1+1</f><v>2</v></c></row>
        </sheetData></worksheet>"#;
        let dir = temp_dir("parse-formula");
        let path = dir.path().join("f.xlsx");
        build_zip(
            &path,
            &[
                (WORKBOOK_ENTRY, WORKBOOK_XML.as_bytes()),
                (WORKBOOK_RELS_ENTRY, RELS_XML.as_bytes()),
                ("xl/worksheets/sheet1.xml", sheet.as_bytes()),
            ],
        );

        let sheets = parse_xlsx_document(&path).expect("应解析");
        assert_eq!(sheets[0].rows[0].cells[0].value, "2", "取缓存值，不重算");
        assert_eq!(sheets[0].rows[0].cells[0].kind, XlsxCellKind::Number);
    }

    #[test]
    fn parse_unknown_elements_skipped_text_kept() {
        let sheet = r#"<worksheet><sheetData>
            <row r="1">
              <c r="A1" t="inlineStr"><is><t>前</t><foo/></is></c>
              <extLst><x/></extLst>
            </row>
        </sheetData></worksheet>"#;
        let dir = temp_dir("parse-unknown");
        let path = dir.path().join("u.xlsx");
        build_zip(
            &path,
            &[
                (WORKBOOK_ENTRY, WORKBOOK_XML.as_bytes()),
                (WORKBOOK_RELS_ENTRY, RELS_XML.as_bytes()),
                ("xl/worksheets/sheet1.xml", sheet.as_bytes()),
            ],
        );

        let sheets = parse_xlsx_document(&path).expect("未知元素不 panic");
        assert_eq!(
            sheets[0].rows[0].cells[0].value, "前",
            "未知元素被跳过但不吞文本"
        );
    }

    #[test]
    fn parse_truncated_xml_does_not_panic() {
        let sheet = r#"<worksheet><sheetData>
            <row r="1"><c r="A1" t="inlineStr"><is><t>半截</t></is></c></row>"#;
        let dir = temp_dir("parse-trunc");
        let path = dir.path().join("t.xlsx");
        build_zip(
            &path,
            &[
                (WORKBOOK_ENTRY, WORKBOOK_XML.as_bytes()),
                (WORKBOOK_RELS_ENTRY, RELS_XML.as_bytes()),
                ("xl/worksheets/sheet1.xml", sheet.as_bytes()),
            ],
        );

        let sheets = parse_xlsx_document(&path).expect("截断 xml 不应 panic");
        assert_eq!(sheets[0].rows[0].cells[0].value, "半截", "已解析部分应保留");
    }

    #[test]
    fn xlsx_sheet_serializes_to_camel_case() {
        let sheets = vec![XlsxSheet {
            name: "S".into(),
            rows: vec![XlsxRow {
                cells: vec![XlsxCell {
                    reference: "A1".into(),
                    value: "v".into(),
                    kind: XlsxCellKind::Text,
                }],
            }],
        }];
        let json = serde_json::to_string(&sheets).expect("应可序列化");
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v[0]["name"], "S");
        assert_eq!(v[0]["rows"][0]["cells"][0]["reference"], "A1");
        assert_eq!(v[0]["rows"][0]["cells"][0]["kind"], "text");
    }
}
