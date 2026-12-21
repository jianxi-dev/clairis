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

#[path = "xlsx_styles.rs"]
mod xlsx_styles;

pub use xlsx_styles::{
    excel_serial_to_date_string, excel_serial_to_datetime_string, excel_serial_to_ymd,
    XlsxAlignment, XlsxBorder, XlsxBorderEdge, XlsxCellStyle, XlsxColor, XlsxFill, XlsxFillPattern,
    XlsxFont, XlsxHorizontalAlign, XlsxNumberFormat, XlsxNumberFormatKind, XlsxStyles,
    XlsxVerticalAlign,
};

/// xlsx 工作簿条目名（OOXML 固定路径）。
const WORKBOOK_ENTRY: &str = "xl/workbook.xml";
/// sheet 关系条目：sheet 顺序 → worksheet 路径映射。
const WORKBOOK_RELS_ENTRY: &str = "xl/_rels/workbook.xml.rels";
/// 共享字符串表条目（可缺省）。
const SHARED_STRINGS_ENTRY: &str = "xl/sharedStrings.xml";
/// worksheet 条目前缀（`xl/worksheets/sheetN.xml`）。
const WORKSHEET_PREFIX: &str = "xl/worksheets/";
const STYLES_ENTRY: &str = xlsx_styles::STYLES_ENTRY;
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
    /// `xl/styles.xml` 原文（缺省为空串）。
    pub styles_xml: String,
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
        xlsx_styles::STYLES_ENTRY.to_string(),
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
            STYLES_ENTRY => parts.styles_xml = buf,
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

impl XlsxCellKind {
    fn is_text(&self) -> bool {
        matches!(self, XlsxCellKind::Text)
    }
}

/// 受控单元格：格值字符串 + 类型标记 + 样式引用 + 公式原式。
///
/// 样式不下发对象，只带 `style_id`（`XlsxModel.styles` 的下标）；旧模型的
/// `style` 对象字段保留以兼容反序列化，但序列化时恒为空（见 `XlsxModel`）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxCell {
    /// 单元格引用（如 `A1`），缺失时为空串。
    pub reference: String,
    /// 格值文本（共享串 / 内联 / 数值原文；不重算公式）。
    pub value: String,
    /// 缺省 `text` 时不下发（前端按 text 处理），省逐格重复的 kind 串。
    #[serde(skip_serializing_if = "XlsxCellKind::is_text")]
    pub kind: XlsxCellKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub style_id: Option<usize>,
    /// 兼容旧模型的反序列化字段；序列化恒为空（样式走 `XlsxModel.styles`）。
    #[serde(skip_serializing)]
    pub style: Option<XlsxCellStyle>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub formula: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date_value: Option<String>,
}

/// 受控行：单元格序列 + 行布局。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxRow {
    pub cells: Vec<XlsxCell>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub row_index: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<f64>,
    #[serde(default)]
    pub hidden: bool,
}

/// 列布局：列号区间（1 起）+ 宽度 + 隐藏。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxColumn {
    pub min: u32,
    pub max: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
    #[serde(default)]
    pub hidden: bool,
}

/// 合并单元格 range（如 `A25:B25`）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxMerge {
    pub range: String,
}

/// 行布局：行号（1 起）+ 行高 + 隐藏。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxRowLayout {
    pub row: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<f64>,
    #[serde(default)]
    pub hidden: bool,
}

/// 冻结窗格：分割位置 + 左上角单元格。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxFreeze {
    pub x_split: Option<u32>,
    pub y_split: Option<u32>,
    pub top_left_cell: Option<String>,
}

/// 受控工作表：sheet 名 + 行 + 布局。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxSheet {
    pub name: String,
    pub rows: Vec<XlsxRow>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cols: Vec<XlsxColumn>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub row_heights: Vec<XlsxRowLayout>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub merges: Vec<XlsxMerge>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub freeze: Option<XlsxFreeze>,
}

/// 样式表 + 工作表：`styles[i]` 即 `XlsxCell.style_id == i` 的样式对象。
///
/// 同一 cellXfs 条目被成千上万个单元格共享，逐格内联样式对象会让 JSON 体积
/// 膨胀到文件字节数十倍。改为「样式去重为表 + 单元格只带 `styleId`」，前端建
/// `Map<styleId, style>` 查表，渲染结果与内联等价。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxModel {
    pub styles: Vec<XlsxCellStyle>,
    pub sheets: Vec<XlsxSheet>,
}

/// 解析告警：畸形 / 未知节点被跳过时聚合记录（不 panic、不整份失败）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct XlsxParseWarning {
    pub kind: String,
    pub detail: String,
}

#[derive(Debug, Default)]
pub struct XlsxParseState {
    pub warnings: Vec<XlsxParseWarning>,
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

/// 还原 `Event::GeneralRef`（`&#10;` 等字符引用 / 预定义实体）为文本。
fn general_ref_text(e: &quick_xml::events::BytesRef<'_>) -> String {
    if let Ok(Some(ch)) = e.resolve_char_ref() {
        return ch.to_string();
    }
    let name = e.decode().map(|c| c.into_owned()).unwrap_or_default();
    match name.as_str() {
        "amp" => "&".to_string(),
        "lt" => "<".to_string(),
        "gt" => ">".to_string(),
        "quot" => "\"".to_string(),
        "apos" => "'".to_string(),
        other => quick_xml::escape::unescape(&format!("&{other};"))
            .map(|c| c.into_owned())
            .unwrap_or_default(),
    }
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
            Ok(Event::GeneralRef(e)) if in_t => {
                if let Some(buf) = cur.as_mut() {
                    buf.push_str(&general_ref_text(&e));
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

/// worksheet 布局元数据（列 / 合并 / 冻结）。
#[derive(Debug, Default)]
struct WorksheetLayout {
    cols: Vec<XlsxColumn>,
    merges: Vec<XlsxMerge>,
    freeze: Option<XlsxFreeze>,
}

/// 解析单个 worksheet：`<sheetData><row><c r t s><f><v>` → 受控行 + 布局。
///
/// 公式单元格只呈现缓存值 / 原式文本，不重算。
/// 单元格 `s` 属性记为 styleId（cellXfs 下标），由调用方解引用。
fn parse_worksheet(
    xml: &str,
    shared: &[String],
    styles: &XlsxStyles,
    state: &mut XlsxParseState,
) -> (Vec<XlsxRow>, WorksheetLayout) {
    use quick_xml::events::Event;

    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut rows: Vec<XlsxRow> = Vec::new();
    let mut raw_kinds: Vec<Vec<RawCellKind>> = Vec::new();
    let mut cur_row: Option<Vec<XlsxCell>> = None;
    let mut cur_row_kinds: Vec<RawCellKind> = Vec::new();
    let mut cur_row_meta: Option<(Option<u32>, Option<f64>, bool)> = None;
    let mut cur_cell: Option<XlsxCell> = None;
    let mut cur_raw_kind: Option<RawCellKind> = None;
    let mut cell_ref = String::new();
    let mut in_value = false;
    let mut in_inline = false;
    let mut in_formula = false;
    let mut inline_text = String::new();
    let mut formula_text = String::new();
    let mut layout = WorksheetLayout::default();

    macro_rules! flush_cell {
        () => {
            if let Some(mut cell) = cur_cell.take() {
                let kind = cur_raw_kind.take().unwrap_or(RawCellKind::Empty);
                if kind == RawCellKind::Inline {
                    cell.value = std::mem::take(&mut inline_text);
                    cell.kind = XlsxCellKind::Text;
                }
                if !formula_text.is_empty() {
                    cell.formula = Some(std::mem::take(&mut formula_text));
                }
                if let Some(row) = cur_row.as_mut() {
                    row.push(cell);
                    cur_row_kinds.push(kind);
                }
            }
            in_formula = false;
            in_value = false;
        };
    }

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"row" => {
                    flush_cell!();
                    if let Some(row) = cur_row.take() {
                        let meta = cur_row_meta.take().unwrap_or((None, None, false));
                        rows.push(XlsxRow {
                            cells: row,
                            row_index: meta.0,
                            height: meta.1,
                            hidden: meta.2,
                        });
                        raw_kinds.push(std::mem::take(&mut cur_row_kinds));
                    }
                    let r =
                        attr_value(e.attributes(), "r").and_then(|v| v.trim().parse::<u32>().ok());
                    let ht =
                        attr_value(e.attributes(), "ht").and_then(|v| v.trim().parse::<f64>().ok());
                    let hidden = attr_value(e.attributes(), "hidden")
                        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
                        .unwrap_or(false);
                    cur_row_meta = Some((r, ht, hidden));
                    cur_row = Some(Vec::new());
                }
                b"c" => {
                    flush_cell!();
                    cell_ref = attr_value(e.attributes(), "r").unwrap_or_default();
                    let t = attr_value(e.attributes(), "t");
                    let s = attr_value(e.attributes(), "s")
                        .and_then(|v| v.trim().parse::<usize>().ok());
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
                        style_id: s,
                        style: None,
                        formula: None,
                        date_value: None,
                    });
                }
                b"v" => in_value = true,
                b"f" => in_formula = true,
                b"is" => in_inline = true,
                b"t" if in_inline => {}
                b"cols" => {
                    layout.cols = parse_cols(&mut reader, state);
                }
                b"mergeCells" => {
                    layout.merges = parse_merge_cells(&mut reader, state);
                }
                b"pane" => {
                    if let Some(f) = parse_pane(&e) {
                        layout.freeze = Some(f);
                    }
                }
                _ => {}
            },
            Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"c" => {
                    flush_cell!();
                    cell_ref = attr_value(e.attributes(), "r").unwrap_or_default();
                    let s = attr_value(e.attributes(), "s")
                        .and_then(|v| v.trim().parse::<usize>().ok());
                    cur_cell = Some(XlsxCell {
                        reference: cell_ref.clone(),
                        value: String::new(),
                        kind: XlsxCellKind::Empty,
                        style_id: s,
                        style: None,
                        formula: None,
                        date_value: None,
                    });
                    cur_raw_kind = Some(RawCellKind::Empty);
                    flush_cell!();
                }
                // 自闭合 `<v/>` / `<f t="shared" si="…"/>` 无文本，不进入文本收集态，
                // 否则在下一个 `<c>` 之前会污染后续文本归属。
                b"pane" => {
                    if let Some(f) = parse_pane(&e) {
                        layout.freeze = Some(f);
                    }
                }
                _ => {}
            },
            Ok(Event::Text(e)) => {
                let text = e
                    .xml_content()
                    .map(|c| c.into_owned())
                    .unwrap_or_else(|_| String::from_utf8_lossy(e.as_ref()).into_owned());
                if in_inline {
                    inline_text.push_str(&text);
                } else if in_formula {
                    formula_text.push_str(&text);
                } else if in_value {
                    if let Some(cell) = cur_cell.as_mut() {
                        cell.value.push_str(&text);
                    }
                }
            }
            Ok(Event::GeneralRef(e)) => {
                let text = general_ref_text(&e);
                if in_inline {
                    inline_text.push_str(&text);
                } else if in_formula {
                    formula_text.push_str(&text);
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
                } else if name.as_ref() == b"f" {
                    in_formula = false;
                } else if name.as_ref() == b"is" {
                    in_inline = false;
                } else if name.as_ref() == b"c" {
                    flush_cell!();
                } else if name.as_ref() == b"row" {
                    flush_cell!();
                    if let Some(row) = cur_row.take() {
                        let meta = cur_row_meta.take().unwrap_or((None, None, false));
                        rows.push(XlsxRow {
                            cells: row,
                            row_index: meta.0,
                            height: meta.1,
                            hidden: meta.2,
                        });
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
        let meta = cur_row_meta.take().unwrap_or((None, None, false));
        rows.push(XlsxRow {
            cells: row,
            row_index: meta.0,
            height: meta.1,
            hidden: meta.2,
        });
        raw_kinds.push(std::mem::take(&mut cur_row_kinds));
    }

    for (row, kinds) in rows.iter_mut().zip(raw_kinds.iter()) {
        for (cell, raw_kind) in row.cells.iter_mut().zip(kinds.iter()) {
            finalize_cell(cell, *raw_kind, shared, state);
        }
    }
    for row in rows.iter_mut() {
        for cell in row.cells.iter_mut() {
            let sid = cell.style_id.unwrap_or(0);
            cell.style_id = Some(sid);
            let fmt = styles.cell_style(sid, state).and_then(|s| s.number_format);
            apply_date_conversion(cell, fmt);
            // 空单元格无格值可显示，`reference` 仅供 title/列号推导；其列号可由
            // 行内序号推出，故空单元格不下发引用（省 ~30KB 且不影响渲染）。
            if cell.kind == XlsxCellKind::Empty {
                cell.reference = String::new();
            }
        }
    }
    (rows, layout)
}

/// 解析 `<cols>` 段（流式 reader 已进入 `<cols>` Start，读到 `</cols>` 为止）。
fn parse_cols(
    reader: &mut quick_xml::Reader<&[u8]>,
    state: &mut XlsxParseState,
) -> Vec<XlsxColumn> {
    use quick_xml::events::Event;
    let mut cols = Vec::new();
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                if e.local_name().as_ref() == b"col" {
                    let min = attr_value(e.attributes(), "min")
                        .and_then(|v| v.trim().parse().ok())
                        .unwrap_or(1);
                    let max = attr_value(e.attributes(), "max")
                        .and_then(|v| v.trim().parse().ok())
                        .unwrap_or(min);
                    let width =
                        attr_value(e.attributes(), "width").and_then(|v| v.trim().parse().ok());
                    let hidden = attr_value(e.attributes(), "hidden")
                        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
                        .unwrap_or(false);
                    cols.push(XlsxColumn {
                        min,
                        max,
                        width,
                        hidden,
                    });
                }
            }
            Ok(Event::End(e)) => {
                if e.local_name().as_ref() == b"cols" {
                    break;
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("cols 解析失败：{e}"));
                break;
            }
        }
    }
    cols
}

/// 解析 `<mergeCells>` 段（流式 reader 已进入 Start，读到 `</mergeCells>` 为止）。
fn parse_merge_cells(
    reader: &mut quick_xml::Reader<&[u8]>,
    state: &mut XlsxParseState,
) -> Vec<XlsxMerge> {
    use quick_xml::events::Event;
    let mut merges = Vec::new();
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                if e.local_name().as_ref() == b"mergeCell" {
                    if let Some(range) = attr_value(e.attributes(), "ref") {
                        merges.push(XlsxMerge { range });
                    }
                }
            }
            Ok(Event::End(e)) => {
                if e.local_name().as_ref() == b"mergeCells" {
                    break;
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("mergeCells 解析失败：{e}"));
                break;
            }
        }
    }
    merges
}

/// 解析 `<pane>` 属性为冻结窗格。
fn parse_pane(e: &quick_xml::events::BytesStart<'_>) -> Option<XlsxFreeze> {
    let st = attr_value(e.attributes(), "state");
    if st.as_deref() != Some("frozen") {
        return None;
    }
    let x_split = attr_value(e.attributes(), "xSplit").and_then(|v| v.trim().parse::<u32>().ok());
    let y_split = attr_value(e.attributes(), "ySplit").and_then(|v| v.trim().parse::<u32>().ok());
    let top_left_cell = attr_value(e.attributes(), "topLeftCell");
    Some(XlsxFreeze {
        x_split,
        y_split,
        top_left_cell,
    })
}

/// 数字格式为日期 / 日期时间时，把数值格值换算为 ISO 串。
fn apply_date_conversion(cell: &mut XlsxCell, fmt: Option<XlsxNumberFormat>) {
    let fmt = match fmt {
        Some(f) => f,
        None => return,
    };
    let is_date = matches!(
        fmt.kind,
        XlsxNumberFormatKind::Date | XlsxNumberFormatKind::DateTime
    );
    if !is_date {
        return;
    }
    let raw = cell.value.trim();
    if raw.is_empty() {
        return;
    }
    if let Ok(serial) = raw.parse::<f64>() {
        cell.date_value = match fmt.kind {
            XlsxNumberFormatKind::DateTime => excel_serial_to_datetime_string(serial),
            _ => excel_serial_to_date_string(serial),
        };
    }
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

/// 解析 xlsx 为样式表 + 受控表格节点。
///
/// 组合：受限解包 → 共享串表 → 样式表 → sheet 声明 → 逐 worksheet 解析。
/// 未知元素跳过并聚合告警，不 panic、不整份失败；空工作簿返回空 sheets。
pub fn parse_xlsx_model(path: &Path) -> Result<XlsxModel, AppError> {
    let parts = extract_xlsx_parts(path)?;
    let mut state = XlsxParseState::default();

    let shared = parse_shared_strings(&parts.shared_strings_xml, &mut state);
    let styles = XlsxStyles::from_xml(&parts.styles_xml, &mut state);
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
        let (rows, layout) = parse_worksheet(xml, &shared, &styles, &mut state);
        let row_heights = rows
            .iter()
            .filter_map(|row| {
                let r = row.row_index?;
                if row.height.is_none() && !row.hidden {
                    return None;
                }
                Some(XlsxRowLayout {
                    row: r,
                    height: row.height,
                    hidden: row.hidden,
                })
            })
            .collect();
        sheets.push(XlsxSheet {
            name: decl.name,
            rows,
            cols: layout.cols,
            row_heights,
            merges: layout.merges,
            freeze: layout.freeze,
        });
    }

    if !state.warnings.is_empty() {
        tracing::warn!(
            count = state.warnings.len(),
            "xlsx 解析跳过 {} 个畸形 / 未知节点",
            state.warnings.len()
        );
    }

    // 样式去重：只保留被单元格引用到的 cellXfs 条目，按首次出现顺序编号。
    // 未被任何单元格引用的样式（含 cellXfs 里的死条目）直接丢弃。
    let mut used: Vec<Option<usize>> = vec![None; styles.cell_xfs_len()];
    let mut order: Vec<usize> = Vec::new();
    for sheet in &sheets {
        for row in &sheet.rows {
            for cell in &row.cells {
                let sid = cell.style_id.unwrap_or(0);
                if sid < used.len() && used[sid].is_none() {
                    used[sid] = Some(order.len());
                    order.push(sid);
                }
            }
        }
    }
    let mut table = Vec::with_capacity(order.len());
    let mut state = XlsxParseState::default();
    for sid in order {
        let style = styles.cell_style(sid, &mut state).unwrap_or_default();
        table.push(style);
    }
    for sheet in &mut sheets {
        for row in &mut sheet.rows {
            for cell in &mut row.cells {
                if let Some(sid) = cell.style_id {
                    cell.style_id = used.get(sid).copied().flatten();
                }
            }
        }
    }

    Ok(XlsxModel {
        styles: table,
        sheets,
    })
}

/// 解析 xlsx 为受控表格节点（无样式表；样式内联，供 agent / 文档服务消费）。
///
/// 该路径面向文本提取（`ai_agent` / `document_service`），不需要样式，故仍
/// 返回内联样式的 `Vec<XlsxSheet>`；查看器走 `parse_xlsx_model`。
pub fn parse_xlsx_document(path: &Path) -> Result<Vec<XlsxSheet>, AppError> {
    let mut model = parse_xlsx_model(path)?;
    // 还原内联样式：把 style_id 对应的样式对象写回单元格，保持旧调用方契约。
    for sheet in &mut model.sheets {
        for row in &mut sheet.rows {
            for cell in &mut row.cells {
                cell.style = cell.style_id.and_then(|sid| model.styles.get(sid).cloned());
            }
        }
    }
    Ok(model.sheets)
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

/// 只读查看入口（format-fidelity-a §3.1）：返回样式表 + 含列宽 / 行高 / 合并 /
/// 冻结 / 公式缓存值的扩展模型。样式去重为 `styles` 表，单元格只带 `styleId`。
#[tauri::command]
pub async fn read_xlsx_model(app: AppHandle, path: String) -> Result<XlsxModel, AppError> {
    let _ = app;
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || parse_xlsx_model(&target))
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
                    style_id: None,
                    style: None,
                    formula: None,
                    date_value: None,
                }],
                row_index: Some(1),
                height: None,
                hidden: false,
            }],
            cols: vec![XlsxColumn {
                min: 1,
                max: 2,
                width: Some(12.5),
                hidden: true,
            }],
            row_heights: vec![XlsxRowLayout {
                row: 1,
                height: Some(24.0),
                hidden: false,
            }],
            merges: vec![XlsxMerge {
                range: "A1:B1".into(),
            }],
            freeze: Some(XlsxFreeze {
                x_split: None,
                y_split: Some(1),
                top_left_cell: Some("A2".into()),
            }),
        }];
        let json = serde_json::to_string(&sheets).expect("应可序列化");
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v[0]["name"], "S");
        assert_eq!(v[0]["rows"][0]["cells"][0]["reference"], "A1");
        assert!(
            v[0]["rows"][0]["cells"][0].get("kind").is_none(),
            "text 为缺省类型，不下发 kind"
        );
        assert_eq!(v[0]["cols"][0]["width"], 12.5);
        assert_eq!(v[0]["rowHeights"][0]["row"], 1);
        assert_eq!(v[0]["merges"][0]["range"], "A1:B1");
        assert_eq!(v[0]["freeze"]["ySplit"], 1);
    }

    #[test]
    fn model_serializes_styles_table_and_cell_style_ref() {
        let model = XlsxModel {
            styles: vec![XlsxCellStyle::default()],
            sheets: vec![XlsxSheet {
                name: "S".into(),
                rows: vec![XlsxRow {
                    cells: vec![XlsxCell {
                        reference: "A1".into(),
                        value: "v".into(),
                        kind: XlsxCellKind::Text,
                        style_id: Some(0),
                        style: None,
                        formula: None,
                        date_value: None,
                    }],
                    row_index: Some(1),
                    height: None,
                    hidden: false,
                }],
                cols: Vec::new(),
                row_heights: Vec::new(),
                merges: Vec::new(),
                freeze: None,
            }],
        };
        let json = serde_json::to_string(&model).expect("应可序列化");
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v["styles"].as_array().unwrap().len(), 1);
        assert_eq!(v["sheets"][0]["rows"][0]["cells"][0]["styleId"], 0);
        assert!(
            v["sheets"][0]["rows"][0]["cells"][0].get("style").is_none(),
            "单元格不再内联 style 对象"
        );
    }

    #[test]
    fn model_dedups_styles_and_drops_unused() {
        let sheets = parse_xlsx_model(&fidelity_fixture()).expect("夹具应解析");
        // 夹具 27 行样式矩阵：大量单元格共享同一 cellXfs 条目。
        let mut ids = Vec::new();
        for sheet in &sheets.sheets {
            for row in &sheet.rows {
                for cell in &row.cells {
                    if let Some(id) = cell.style_id {
                        ids.push(id);
                    }
                }
            }
        }
        let max_id = ids.iter().copied().max().unwrap_or(0);
        assert!(
            max_id < sheets.styles.len(),
            "styleId 必须落在 styles 表内：max={max_id} len={}",
            sheets.styles.len()
        );
        assert!(
            ids.iter().all(|id| *id < sheets.styles.len()),
            "无越界 styleId"
        );
        // 夹具样式矩阵里大量单元格共享同一 cellXfs 条目：去重后样式数应少于
        // 单元格数，且每个 styleId 都被引用（无死条目）。
        let cell_count = ids.len();
        assert!(
            sheets.styles.len() < cell_count,
            "去重后样式数 {} 应少于单元格数 {cell_count}",
            sheets.styles.len()
        );
        let mut used_ids: Vec<usize> = ids.clone();
        used_ids.sort_unstable();
        used_ids.dedup();
        assert_eq!(
            used_ids.len(),
            sheets.styles.len(),
            "每个样式条目都应有单元格引用（无死条目）"
        );
    }

    #[test]
    fn model_json_within_file_bytes_budget() {
        let path = fidelity_fixture();
        let file_bytes = std::fs::metadata(&path).expect("夹具存在").len() as usize;
        let model = parse_xlsx_model(&path).expect("夹具应解析");
        let json = serde_json::to_string(&model).expect("应可序列化");
        assert!(
            json.len() <= file_bytes * 8,
            "模型 JSON {} 字节应 ≤ 文件字节 {} 的 8 倍",
            json.len(),
            file_bytes
        );
    }

    fn fidelity_fixture() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../e2e/fixtures/viewers/sample-fidelity.xlsx")
    }

    #[test]
    fn fixture_two_sheets_in_order() {
        let sheets = parse_xlsx_document(&fidelity_fixture()).expect("夹具应解析");
        assert_eq!(sheets.len(), 2, "两个 sheet");
        assert_eq!(sheets[0].name, "StyleMatrix");
        assert_eq!(sheets[1].name, "SecondSheet");
        assert_eq!(sheets[1].rows[0].cells[0].value, "Second");
    }

    #[test]
    fn fixture_cols_and_row_heights() {
        let sheets = parse_xlsx_document(&fidelity_fixture()).expect("夹具应解析");
        let s = &sheets[0];
        let col_a = s.cols.iter().find(|c| c.min == 1).expect("列 A");
        let col_b = s.cols.iter().find(|c| c.min == 2).expect("列 B");
        let col_c = s.cols.iter().find(|c| c.min == 3).expect("列 C");
        let col_d = s.cols.iter().find(|c| c.min == 4).expect("列 D");
        assert_eq!(col_a.width, Some(30.0));
        assert_eq!(col_b.width, Some(12.5));
        assert_eq!(col_c.width, Some(22.0));
        assert!(col_d.hidden, "列 D 隐藏");
        assert_eq!(s.rows[0].height, Some(30.0), "行高 1");
        assert_eq!(s.rows[1].height, Some(18.0), "行高 2");
        assert_eq!(s.rows[2].height, Some(24.0), "行高 3");
        let hidden_row = s
            .rows
            .iter()
            .find(|r| r.row_index == Some(26))
            .expect("行 26");
        assert!(hidden_row.hidden, "行 26 隐藏");
    }

    #[test]
    fn fixture_merges_and_freeze() {
        let sheets = parse_xlsx_document(&fidelity_fixture()).expect("夹具应解析");
        let s = &sheets[0];
        assert!(
            s.merges.iter().any(|m| m.range == "A25:B25"),
            "合并 A25:B25"
        );
        let freeze = s.freeze.as_ref().expect("冻结窗格");
        assert_eq!(freeze.y_split, Some(1), "冻结首行");
        assert_eq!(freeze.top_left_cell.as_deref(), Some("A2"));
    }

    #[test]
    fn fixture_fonts() {
        let sheets = parse_xlsx_document(&fidelity_fixture()).expect("夹具应解析");
        let b = |n: usize| &sheets[0].rows[n].cells[1];
        let f = |c: &XlsxCell| c.style.as_ref().and_then(|s| s.font.clone());
        assert_eq!(f(b(1)).unwrap().name, "Calibri");
        assert_eq!(f(b(1)).unwrap().size, Some(11.0));
        assert!(f(b(2)).unwrap().bold, "B3 粗体");
        assert!(f(b(3)).unwrap().italic, "B4 斜体");
        assert!(
            f(b(4)).unwrap().bold && f(b(4)).unwrap().italic,
            "B5 粗斜体"
        );
        assert_eq!(
            f(b(5)).unwrap().color,
            Some(XlsxColor::Rgb {
                rgb: "FFFF0000".into()
            }),
            "B6 红色"
        );
        assert_eq!(f(b(6)).unwrap().size, Some(20.0), "B7 字号 20");
        assert_eq!(f(b(7)).unwrap().name, "Times New Roman", "B8 Times");
    }

    #[test]
    fn fixture_fills_and_border() {
        let sheets = parse_xlsx_document(&fidelity_fixture()).expect("夹具应解析");
        let b = |n: usize| &sheets[0].rows[n].cells[1];
        let fill = |c: &XlsxCell| c.style.as_ref().and_then(|s| s.fill.clone());
        assert_eq!(
            fill(b(8)).unwrap().fg_color,
            Some(XlsxColor::Rgb {
                rgb: "FFFFFF00".into()
            }),
            "B9 黄填充"
        );
        assert_eq!(
            fill(b(9)).unwrap().fg_color,
            Some(XlsxColor::Rgb {
                rgb: "FF00B050".into()
            }),
            "B10 绿填充"
        );
        let border = b(10)
            .style
            .as_ref()
            .and_then(|s| s.border.clone())
            .expect("B11 边框");
        assert_eq!(border.left.style, "thick");
        assert_eq!(border.right.style, "thick");
        assert_eq!(border.top.style, "thin");
        assert_eq!(
            border.left.color,
            Some(XlsxColor::Rgb {
                rgb: "FF0000FF".into()
            }),
            "左边框蓝色"
        );
        assert_eq!(border.top.style, "thin");
        assert_eq!(
            border.top.color,
            Some(XlsxColor::Rgb {
                rgb: "FF000000".into()
            }),
            "上边框黑色"
        );
    }

    #[test]
    fn fixture_alignment_wrap_rotation() {
        let sheets = parse_xlsx_document(&fidelity_fixture()).expect("夹具应解析");
        let b = |n: usize| &sheets[0].rows[n].cells[1];
        let align = |c: &XlsxCell| c.style.as_ref().and_then(|s| s.alignment.clone());
        let a12 = align(b(11)).expect("B12 对齐");
        assert_eq!(a12.horizontal, Some(XlsxHorizontalAlign::Center));
        assert_eq!(a12.vertical, Some(XlsxVerticalAlign::Center));
        let a13 = align(b(12)).expect("B13 对齐");
        assert_eq!(a13.horizontal, Some(XlsxHorizontalAlign::Right));
        assert_eq!(a13.vertical, Some(XlsxVerticalAlign::Bottom));
        let a14 = align(b(13)).expect("B14 对齐");
        assert!(a14.wrap_text, "B14 wrap");
        assert_eq!(a14.vertical, Some(XlsxVerticalAlign::Top));
        assert_eq!(align(b(14)).unwrap().text_rotation, Some(0), "B15 旋转 0");
        assert_eq!(align(b(15)).unwrap().text_rotation, Some(90), "B16 旋转 90");
    }

    #[test]
    fn fixture_number_formats() {
        let sheets = parse_xlsx_document(&fidelity_fixture()).expect("夹具应解析");
        let b = |n: usize| &sheets[0].rows[n].cells[1];
        let fmt = |c: &XlsxCell| c.style.as_ref().and_then(|s| s.number_format.clone());
        assert_eq!(fmt(b(16)).unwrap().format_code, "General");
        assert_eq!(fmt(b(17)).unwrap().format_code, "0");
        assert_eq!(fmt(b(18)).unwrap().format_code, "0.00");
        assert_eq!(fmt(b(19)).unwrap().format_code, "#,##0.00");
        assert_eq!(fmt(b(20)).unwrap().format_code, "0.00%");
        assert_eq!(fmt(b(21)).unwrap().format_code, "\"¥\"#,##0.00");
        assert_eq!(fmt(b(22)).unwrap().format_code, "yyyy-mm-dd");
        assert_eq!(fmt(b(23)).unwrap().format_code, "yyyy-mm-dd hh:mm:ss");
    }

    #[test]
    fn fixture_date_serial_46336_to_2026_11_10() {
        let sheets = parse_xlsx_document(&fidelity_fixture()).expect("夹具应解析");
        let cell = &sheets[0].rows[22].cells[1];
        assert_eq!(cell.value, "46336");
        assert_eq!(
            cell.date_value.as_deref(),
            Some("2026-11-10"),
            "46336 → 2026-11-10"
        );
        let dt = &sheets[0].rows[23].cells[1];
        assert!(
            dt.date_value
                .as_deref()
                .unwrap_or("")
                .starts_with("2026-11-10 "),
            "日期时间换算：{:?}",
            dt.date_value
        );
    }

    #[test]
    fn fixture_formula_cached_not_recalculated() {
        let sheets = parse_xlsx_document(&fidelity_fixture()).expect("夹具应解析");
        let cell = &sheets[0].rows[26].cells[1];
        assert_eq!(cell.value, "2468.567", "取缓存值");
        assert_eq!(cell.formula.as_deref(), Some("B18+B19"), "保留原式");
        assert_eq!(cell.kind, XlsxCellKind::Number);
    }

    #[test]
    fn fixture_row_heights_sheet_field() {
        let sheets = parse_xlsx_document(&fidelity_fixture()).expect("夹具应解析");
        let rh = &sheets[0].row_heights;
        let row1 = rh.iter().find(|r| r.row == 1).expect("行 1 布局");
        assert_eq!(row1.height, Some(30.0));
        assert!(!row1.hidden);
        let row2 = rh.iter().find(|r| r.row == 2).expect("行 2 布局");
        assert_eq!(row2.height, Some(18.0));
        let row3 = rh.iter().find(|r| r.row == 3).expect("行 3 布局");
        assert_eq!(row3.height, Some(24.0));
        let row26 = rh.iter().find(|r| r.row == 26).expect("行 26 布局");
        assert!(row26.hidden, "行 26 隐藏");
    }

    #[test]
    fn fixture_section_3_1_missing_items_zero() {
        let sheets = parse_xlsx_document(&fidelity_fixture()).expect("夹具应解析");
        let s = &sheets[0];
        let cell = |row: usize| &s.rows[row - 1].cells[1];
        let style = |row: usize| cell(row).style.as_ref();
        let mut missing: Vec<&str> = Vec::new();

        if sheets.len() != 2 || s.name != "StyleMatrix" || sheets[1].name != "SecondSheet" {
            missing.push("sheet 顺序与名称");
        }
        if s.cols.iter().find(|c| c.min == 1).and_then(|c| c.width) != Some(30.0) {
            missing.push("列宽 A");
        }
        if s.cols.iter().find(|c| c.min == 2).and_then(|c| c.width) != Some(12.5) {
            missing.push("列宽 B");
        }
        if s.cols.iter().find(|c| c.min == 3).and_then(|c| c.width) != Some(22.0) {
            missing.push("列宽 C");
        }
        if !s.cols.iter().any(|c| c.min == 4 && c.hidden) {
            missing.push("隐藏列 D");
        }
        if !s.row_heights.iter().any(|r| r.row == 26 && r.hidden) {
            missing.push("隐藏行 26");
        }
        if !s.merges.iter().any(|m| m.range == "A25:B25") {
            missing.push("合并 A25:B25");
        }
        if s.freeze.as_ref().and_then(|f| f.top_left_cell.as_deref()) != Some("A2") {
            missing.push("冻结 A2");
        }
        let f = |row: usize| style(row).and_then(|st| st.font.as_ref());
        if f(2).map(|x| x.name.as_str()) != Some("Calibri")
            || f(2).and_then(|x| x.size) != Some(11.0)
        {
            missing.push("字体名称/字号");
        }
        if !f(3).map(|x| x.bold).unwrap_or(false) {
            missing.push("粗体");
        }
        if !f(4).map(|x| x.italic).unwrap_or(false) {
            missing.push("斜体");
        }
        if !f(5).map(|x| x.bold && x.italic).unwrap_or(false) {
            missing.push("粗斜体");
        }
        if f(6).and_then(|x| x.color.clone())
            != Some(XlsxColor::Rgb {
                rgb: "FFFF0000".into(),
            })
        {
            missing.push("字体颜色");
        }
        if f(7).and_then(|x| x.size) != Some(20.0) {
            missing.push("字号 20");
        }
        if f(8).map(|x| x.name.as_str()) != Some("Times New Roman") {
            missing.push("字体 Times");
        }
        let fill = |row: usize| style(row).and_then(|st| st.fill.as_ref());
        if fill(9).and_then(|x| x.fg_color.clone())
            != Some(XlsxColor::Rgb {
                rgb: "FFFFFF00".into(),
            })
        {
            missing.push("填充黄");
        }
        if fill(10).and_then(|x| x.fg_color.clone())
            != Some(XlsxColor::Rgb {
                rgb: "FF00B050".into(),
            })
        {
            missing.push("填充绿");
        }
        let border = style(11).and_then(|st| st.border.as_ref());
        if border.map(|b| b.left.style.as_str()) != Some("thick")
            || border.map(|b| b.top.style.as_str()) != Some("thin")
        {
            missing.push("边框");
        }
        let align = |row: usize| style(row).and_then(|st| st.alignment.as_ref());
        if align(12).and_then(|a| a.horizontal) != Some(XlsxHorizontalAlign::Center)
            || align(12).and_then(|a| a.vertical) != Some(XlsxVerticalAlign::Center)
        {
            missing.push("居中");
        }
        if align(13).and_then(|a| a.horizontal) != Some(XlsxHorizontalAlign::Right)
            || align(13).and_then(|a| a.vertical) != Some(XlsxVerticalAlign::Bottom)
        {
            missing.push("右/底");
        }
        if !align(14).map(|a| a.wrap_text).unwrap_or(false)
            || align(14).and_then(|a| a.vertical) != Some(XlsxVerticalAlign::Top)
        {
            missing.push("wrap");
        }
        if align(15).and_then(|a| a.text_rotation) != Some(0) {
            missing.push("旋转 0");
        }
        if align(16).and_then(|a| a.text_rotation) != Some(90) {
            missing.push("旋转 90");
        }
        let fmt = |row: usize| {
            style(row)
                .and_then(|st| st.number_format.as_ref())
                .map(|n| n.format_code.as_str())
        };
        let expected_formats = [
            (17, "General"),
            (18, "0"),
            (19, "0.00"),
            (20, "#,##0.00"),
            (21, "0.00%"),
            (22, "\"¥\"#,##0.00"),
            (23, "yyyy-mm-dd"),
            (24, "yyyy-mm-dd hh:mm:ss"),
        ];
        for (row, code) in expected_formats {
            if fmt(row) != Some(code) {
                missing.push("数字格式");
            }
        }
        if cell(23).date_value.as_deref() != Some("2026-11-10") {
            missing.push("日期换算");
        }
        if cell(27).value != "2468.567" || cell(27).formula.as_deref() != Some("B18+B19") {
            missing.push("公式缓存值");
        }

        assert!(
            missing.is_empty(),
            "§3.1 缺失项数应为 0，实际缺失：{missing:?}"
        );
    }

    #[test]
    fn out_of_range_style_index_fails_closed_with_warning() {
        let styles_xml = r#"<styleSheet>
            <fonts count="1"><font><name val="Calibri"/></font></fonts>
            <fills count="1"><fill><patternFill/></fill></fills>
            <borders count="1"><border/></borders>
            <cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellXfs>
        </styleSheet>"#;
        let mut state = XlsxParseState::default();
        let styles = XlsxStyles::from_xml(styles_xml, &mut state);
        assert!(styles.cell_style(0, &mut state).is_some());
        assert!(
            styles.cell_style(9, &mut state).is_none(),
            "越界应 fail-closed"
        );
        assert!(
            state.warnings.iter().any(|w| w.kind == "style-index"),
            "越界应聚合告警：{:?}",
            state.warnings
        );
    }

    #[test]
    fn shared_formula_empty_tag_does_not_swallow_cached_value() {
        let sheet = r#"<worksheet><sheetData>
            <row r="1">
              <c r="A1"><v>10</v></c>
              <c r="B1"><f t="shared" si="0"/><v>10</v></c>
            </row>
        </sheetData></worksheet>"#;
        let dir = temp_dir("parse-shared-formula");
        let path = dir.path().join("sf.xlsx");
        build_zip(
            &path,
            &[
                (WORKBOOK_ENTRY, WORKBOOK_XML.as_bytes()),
                (WORKBOOK_RELS_ENTRY, RELS_XML.as_bytes()),
                ("xl/worksheets/sheet1.xml", sheet.as_bytes()),
            ],
        );
        let sheets = parse_xlsx_document(&path).expect("应解析");
        let b1 = &sheets[0].rows[0].cells[1];
        assert_eq!(b1.value, "10", "自闭合 <f/> 后缓存值仍归属 <v>");
        assert_eq!(b1.kind, XlsxCellKind::Number);
        assert!(b1.formula.is_none());
    }

    #[test]
    fn parse_char_ref_newlines_preserved() {
        let shared = r#"<sst><si><t>一、甲&#10;二、乙</t></si></sst>"#;
        let sheet = r#"<worksheet><sheetData>
          <row r="1">
            <c r="A1" t="s"><v>0</v></c>
            <c r="B1" t="inlineStr"><is><t>前&#10;后</t></is></c>
          </row>
        </sheetData></worksheet>"#;
        let dir = temp_dir("char-ref-newline");
        let path = dir.path().join("nl.xlsx");
        build_zip(
            &path,
            &[
                (WORKBOOK_ENTRY, WORKBOOK_XML.as_bytes()),
                (WORKBOOK_RELS_ENTRY, RELS_XML.as_bytes()),
                (SHARED_STRINGS_ENTRY, shared.as_bytes()),
                ("xl/worksheets/sheet1.xml", sheet.as_bytes()),
            ],
        );
        let sheets = parse_xlsx_document(&path).expect("应解析");
        let cells = &sheets[0].rows[0].cells;
        assert_eq!(cells[0].value, "一、甲\n二、乙", "共享串保留 &#10;");
        assert_eq!(cells[1].value, "前\n后", "内联串保留 &#10;");
    }

    #[test]
    fn fixture_header_fill_and_alignment() {
        let sheets = parse_xlsx_document(&fidelity_fixture()).expect("夹具应解析");
        let header = &sheets[0].rows[0].cells[0];
        let style = header.style.as_ref().expect("表头样式");
        assert_eq!(
            style.fill.as_ref().unwrap().fg_color,
            Some(XlsxColor::Rgb {
                rgb: "FF4472C4".into()
            }),
            "表头填充"
        );
        assert!(style.font.as_ref().unwrap().bold, "表头粗体");
        assert_eq!(
            style.alignment.as_ref().unwrap().horizontal,
            Some(XlsxHorizontalAlign::Center)
        );
    }
}
