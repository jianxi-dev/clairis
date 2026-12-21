//! xlsx 样式子集解析（format-fidelity-a §3.1 样式矩阵）。
//!
//! 只读解析 `xl/styles.xml`：`numFmts` / `fonts` / `fills` / `borders` /
//! `cellXfs`，产出对外 camelCase 样式结构；另含 Excel 1900 日期系统序列号
//! 换算（含 1900 闰年 bug 兼容）。零执行、只读文本。
//!
//! fail-closed：样式索引越界 / 缺失不 panic——记为显式空样式并聚合告警
//! （由调用方 `XlsxParseState` 记录），不静默降级整表为纯文本。

use serde::Serialize;

use crate::xlsx_viewer::XlsxParseState;

/// styles.xml 条目名（OOXML 固定路径）。
pub const STYLES_ENTRY: &str = "xl/styles.xml";

// ── 颜色 ──────────────────────────────────────────────────────

/// 颜色来源：RGB 直接值 / 索引色 / 主题色（含 tint）。
///
/// 序列化为内部标记形状，如 `{"type":"rgb","rgb":"FFFF0000"}`。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum XlsxColor {
    Rgb {
        rgb: String,
    },
    Indexed {
        indexed: u32,
    },
    Theme {
        theme: u32,
        #[serde(skip_serializing_if = "Option::is_none")]
        tint: Option<f64>,
    },
}

/// 从 `<color>` 属性解析颜色（rgb / indexed / theme + tint）。
fn parse_color_attrs(
    attrs: quick_xml::events::attributes::Attributes<'_>,
    _state: &mut XlsxParseState,
) -> Option<XlsxColor> {
    let mut rgb: Option<String> = None;
    let mut indexed: Option<u32> = None;
    let mut theme: Option<u32> = None;
    let mut tint: Option<f64> = None;
    for attr in attrs {
        let attr = match attr {
            Ok(a) => a,
            Err(_) => continue,
        };
        let key = attr.key.local_name();
        let raw = String::from_utf8_lossy(&attr.value).into_owned();
        match key.as_ref() {
            b"rgb" => rgb = Some(normalize_rgb(&raw)),
            b"indexed" => indexed = raw.trim().parse::<u32>().ok(),
            b"theme" => theme = raw.trim().parse::<u32>().ok(),
            b"tint" => tint = raw.trim().parse::<f64>().ok(),
            _ => {}
        }
    }
    if let Some(rgb) = rgb {
        return Some(XlsxColor::Rgb { rgb });
    }
    if let Some(indexed) = indexed {
        return Some(XlsxColor::Indexed { indexed });
    }
    if let Some(theme) = theme {
        return Some(XlsxColor::Theme { theme, tint });
    }
    None
}

/// 归一 RGB：接受 `AARRGGBB` / `RRGGBB` / 短写，输出大写原值。
///
/// 保留 ARGB 的 alpha 前缀（夹具锚点按 `FFFF0000` 形式断言），不做截断。
fn normalize_rgb(raw: &str) -> String {
    let s = raw.trim();
    let hex: String = s.chars().filter(|c| c.is_ascii_hexdigit()).collect();
    let upper = hex.to_ascii_uppercase();
    match upper.len() {
        3 => upper.chars().flat_map(|c| [c, c]).collect::<String>(),
        _ => upper,
    }
}

// ── 字体 ──────────────────────────────────────────────────────

/// 字体（名称 / 字号 / 粗体 / 斜体 / 颜色）。
#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct XlsxFont {
    pub name: String,
    pub size: Option<f64>,
    pub bold: bool,
    pub italic: bool,
    pub color: Option<XlsxColor>,
}

/// 解析单个 `<font>…</font>` 片段（含子节点 name/sz/b/i/color）。
fn parse_font(xml: &str, state: &mut XlsxParseState) -> XlsxFont {
    use quick_xml::events::Event;

    let mut font = XlsxFont::default();
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"name" => {
                    if let Some(v) = attr_str(e.attributes(), "val") {
                        font.name = v;
                    }
                }
                b"sz" => {
                    font.size = attr_str(e.attributes(), "val").and_then(|v| v.trim().parse().ok());
                }
                b"b" => font.bold = attr_flag(e.attributes(), "val").unwrap_or(true),
                b"i" => font.italic = attr_flag(e.attributes(), "val").unwrap_or(true),
                b"color" => {
                    if let Some(c) = parse_color_attrs(e.attributes(), state) {
                        font.color = Some(c);
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(err) => {
                state.warn("xml-error", format!("字体解析失败：{err}"));
                break;
            }
        }
    }
    font
}

// ── 填充 ──────────────────────────────────────────────────────

/// 图案填充类型（`<patternFill patternType>`），未知类型保留原串。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum XlsxFillPattern {
    #[default]
    None,
    Solid,
    Gray125,
    Gray0625,
    LightGray,
    DarkGray,
    MediumGray,
    LightTrellis,
    DarkTrellis,
    LightHorizontal,
    DarkHorizontal,
    LightVertical,
    DarkVertical,
    LightDown,
    DarkDown,
    LightUp,
    DarkUp,
    LightGrid,
    DarkGrid,
    LightTrellis2,
    DarkTrellis2,
    Other {
        value: String,
    },
}

/// 解析 `patternType` 属性值。
fn parse_pattern_type(raw: Option<&str>) -> XlsxFillPattern {
    match raw.map(str::trim) {
        None | Some("") | Some("none") => XlsxFillPattern::None,
        Some("solid") => XlsxFillPattern::Solid,
        Some("gray125") => XlsxFillPattern::Gray125,
        Some("gray0625") => XlsxFillPattern::Gray0625,
        Some("lightGray") => XlsxFillPattern::LightGray,
        Some("darkGray") => XlsxFillPattern::DarkGray,
        Some("mediumGray") => XlsxFillPattern::MediumGray,
        Some("lightTrellis") => XlsxFillPattern::LightTrellis,
        Some("darkTrellis") => XlsxFillPattern::DarkTrellis,
        Some("lightHorizontal") => XlsxFillPattern::LightHorizontal,
        Some("darkHorizontal") => XlsxFillPattern::DarkHorizontal,
        Some("lightVertical") => XlsxFillPattern::LightVertical,
        Some("darkVertical") => XlsxFillPattern::DarkVertical,
        Some("lightDown") => XlsxFillPattern::LightDown,
        Some("darkDown") => XlsxFillPattern::DarkDown,
        Some("lightUp") => XlsxFillPattern::LightUp,
        Some("darkUp") => XlsxFillPattern::DarkUp,
        Some("lightGrid") => XlsxFillPattern::LightGrid,
        Some("darkGrid") => XlsxFillPattern::DarkGrid,
        Some("lightTrellis2") => XlsxFillPattern::LightTrellis2,
        Some("darkTrellis2") => XlsxFillPattern::DarkTrellis2,
        Some(other) => XlsxFillPattern::Other {
            value: other.to_string(),
        },
    }
}

/// 填充：图案类型 + 前景色 / 背景色。
#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct XlsxFill {
    pub pattern: XlsxFillPattern,
    pub fg_color: Option<XlsxColor>,
    pub bg_color: Option<XlsxColor>,
}

/// 解析单个 `<fill>…</fill>` 片段。
fn parse_fill(xml: &str, state: &mut XlsxParseState) -> XlsxFill {
    use quick_xml::events::Event;

    let mut fill = XlsxFill::default();
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"patternFill" => {
                    fill.pattern =
                        parse_pattern_type(attr_str(e.attributes(), "patternType").as_deref());
                }
                b"fgColor" => {
                    if let Some(c) = parse_color_attrs(e.attributes(), state) {
                        fill.fg_color = Some(c);
                    }
                }
                b"bgColor" => {
                    if let Some(c) = parse_color_attrs(e.attributes(), state) {
                        fill.bg_color = Some(c);
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(err) => {
                state.warn("xml-error", format!("填充解析失败：{err}"));
                break;
            }
        }
    }
    fill
}

// ── 边框 ──────────────────────────────────────────────────────

/// 单条边框（边线样式 + 颜色）。
#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct XlsxBorderEdge {
    pub style: String,
    pub color: Option<XlsxColor>,
}

/// 边框：四边 + 对角线。
#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct XlsxBorder {
    pub left: XlsxBorderEdge,
    pub right: XlsxBorderEdge,
    pub top: XlsxBorderEdge,
    pub bottom: XlsxBorderEdge,
    pub diagonal: XlsxBorderEdge,
}

/// 解析单个 `<border>…</border>` 片段（子节点 left/right/top/bottom/diagonal）。
fn parse_border(xml: &str, state: &mut XlsxParseState) -> XlsxBorder {
    use quick_xml::events::Event;

    let mut border = XlsxBorder::default();
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut edge_name: Option<String> = None;
    let mut edge_buf = String::new();
    let mut edge_depth: usize = 0;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                let is_edge = matches!(
                    name.as_str(),
                    "left" | "right" | "top" | "bottom" | "diagonal"
                );
                if is_edge && edge_name.is_none() {
                    edge_name = Some(name.clone());
                    edge_depth = 1;
                    edge_buf.clear();
                    edge_buf.push('<');
                    edge_buf.push_str(&name);
                    push_attrs(&e, &mut edge_buf);
                    edge_buf.push('>');
                } else if edge_name.is_some() {
                    edge_depth += 1;
                    edge_buf.push('<');
                    edge_buf.push_str(&name);
                    push_attrs(&e, &mut edge_buf);
                    edge_buf.push('>');
                }
            }
            Ok(Event::Empty(e)) => {
                if edge_name.is_some() {
                    let name = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                    edge_buf.push('<');
                    edge_buf.push_str(&name);
                    push_attrs(&e, &mut edge_buf);
                    edge_buf.push_str("/>");
                }
            }
            Ok(Event::Text(e)) => {
                if edge_name.is_some() {
                    let text = e
                        .xml_content()
                        .map(|c| c.into_owned())
                        .unwrap_or_else(|_| String::from_utf8_lossy(e.as_ref()).into_owned());
                    edge_buf.push_str(&text);
                }
            }
            Ok(Event::End(e)) => {
                if edge_name.is_some() {
                    let name = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                    edge_buf.push_str("</");
                    edge_buf.push_str(&name);
                    edge_buf.push('>');
                    edge_depth -= 1;
                    if edge_depth == 0 {
                        let edge = parse_border_edge(&edge_buf, state);
                        match edge_name.as_deref() {
                            Some("left") => border.left = edge,
                            Some("right") => border.right = edge,
                            Some("top") => border.top = edge,
                            Some("bottom") => border.bottom = edge,
                            Some("diagonal") => border.diagonal = edge,
                            _ => {}
                        }
                        edge_name = None;
                    }
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(err) => {
                state.warn("xml-error", format!("边框解析失败：{err}"));
                break;
            }
        }
    }
    border
}

/// 解析单条边片段（`<left style="thick"><color rgb="…"/></left>`）。
fn parse_border_edge(xml: &str, state: &mut XlsxParseState) -> XlsxBorderEdge {
    use quick_xml::events::Event;
    let mut edge = XlsxBorderEdge::default();
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"left" | b"right" | b"top" | b"bottom" | b"diagonal" => {
                    edge.style = attr_str(e.attributes(), "style").unwrap_or_default();
                }
                b"color" => {
                    if let Some(c) = parse_color_attrs(e.attributes(), state) {
                        edge.color = Some(c);
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(err) => {
                state.warn("xml-error", format!("边框边解析失败：{err}"));
                break;
            }
        }
    }
    edge
}

// ── 对齐 ──────────────────────────────────────────────────────

/// 水平对齐。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum XlsxHorizontalAlign {
    General,
    Left,
    Center,
    Right,
    Fill,
    Justify,
    CenterContinuous,
    Distributed,
}

/// 垂直对齐。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum XlsxVerticalAlign {
    Top,
    Center,
    Bottom,
    Justify,
    Distributed,
}

/// 对齐（水平 / 垂直 / wrap / 旋转）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxAlignment {
    pub horizontal: Option<XlsxHorizontalAlign>,
    pub vertical: Option<XlsxVerticalAlign>,
    pub wrap_text: bool,
    pub text_rotation: Option<u32>,
}

impl Default for XlsxAlignment {
    fn default() -> Self {
        Self {
            horizontal: None,
            vertical: None,
            wrap_text: false,
            text_rotation: None,
        }
    }
}

fn parse_horizontal(raw: Option<&str>) -> Option<XlsxHorizontalAlign> {
    match raw.map(str::trim) {
        Some("general") => Some(XlsxHorizontalAlign::General),
        Some("left") => Some(XlsxHorizontalAlign::Left),
        Some("center") => Some(XlsxHorizontalAlign::Center),
        Some("right") => Some(XlsxHorizontalAlign::Right),
        Some("fill") => Some(XlsxHorizontalAlign::Fill),
        Some("justify") => Some(XlsxHorizontalAlign::Justify),
        Some("centerContinuous") => Some(XlsxHorizontalAlign::CenterContinuous),
        Some("distributed") => Some(XlsxHorizontalAlign::Distributed),
        _ => None,
    }
}

fn parse_vertical(raw: Option<&str>) -> Option<XlsxVerticalAlign> {
    match raw.map(str::trim) {
        Some("top") => Some(XlsxVerticalAlign::Top),
        Some("center") => Some(XlsxVerticalAlign::Center),
        Some("bottom") => Some(XlsxVerticalAlign::Bottom),
        Some("justify") => Some(XlsxVerticalAlign::Justify),
        Some("distributed") => Some(XlsxVerticalAlign::Distributed),
        _ => None,
    }
}

/// 解析 `<alignment>` 属性。
fn parse_alignment(attrs: quick_xml::events::attributes::Attributes<'_>) -> XlsxAlignment {
    let mut alignment = XlsxAlignment::default();
    alignment.text_rotation = Some(0);
    for attr in attrs {
        let attr = match attr {
            Ok(a) => a,
            Err(_) => continue,
        };
        let key = attr.key.local_name();
        let raw = String::from_utf8_lossy(&attr.value).into_owned();
        match key.as_ref() {
            b"horizontal" => alignment.horizontal = parse_horizontal(Some(&raw)),
            b"vertical" => alignment.vertical = parse_vertical(Some(&raw)),
            b"wrapText" => alignment.wrap_text = raw == "1" || raw.eq_ignore_ascii_case("true"),
            b"textRotation" => {
                alignment.text_rotation = Some(raw.trim().parse::<u32>().unwrap_or(0));
            }
            _ => {}
        }
    }
    alignment
}

// ── 数字格式 ──────────────────────────────────────────────────

/// 数字格式分类（供前端选择渲染策略；Rust 侧不产出显示值）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum XlsxNumberFormatKind {
    General,
    Integer,
    Decimal,
    Thousands,
    Percent,
    Currency,
    Date,
    DateTime,
    Time,
    Scientific,
    Fraction,
    Text,
    Custom,
}

/// 数字格式：formatId + formatCode + 分类。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XlsxNumberFormat {
    pub format_id: u32,
    pub format_code: String,
    pub kind: XlsxNumberFormatKind,
}

/// 内置编号格式（0–49 常用集）→ (formatCode, kind)。
fn builtin_number_format(id: u32) -> Option<(&'static str, XlsxNumberFormatKind)> {
    Some(match id {
        0 => ("General", XlsxNumberFormatKind::General),
        1 => ("0", XlsxNumberFormatKind::Integer),
        2 => ("0.00", XlsxNumberFormatKind::Decimal),
        3 => ("#,##0", XlsxNumberFormatKind::Thousands),
        4 => ("#,##0.00", XlsxNumberFormatKind::Thousands),
        5 => ("¥#,##0", XlsxNumberFormatKind::Currency),
        6 => ("¥#,##0.00", XlsxNumberFormatKind::Currency),
        7 => ("¥#,##0.00", XlsxNumberFormatKind::Currency),
        8 => ("¥#,##0.00", XlsxNumberFormatKind::Currency),
        9 => ("0%", XlsxNumberFormatKind::Percent),
        10 => ("0.00%", XlsxNumberFormatKind::Percent),
        11 => ("0.00E+00", XlsxNumberFormatKind::Scientific),
        12 => ("# ?/?", XlsxNumberFormatKind::Fraction),
        13 => ("# ??/??", XlsxNumberFormatKind::Fraction),
        14 => ("m/d/yyyy", XlsxNumberFormatKind::Date),
        15 => ("d-mmm-yy", XlsxNumberFormatKind::Date),
        16 => ("d-mmm", XlsxNumberFormatKind::Date),
        17 => ("mmm-yy", XlsxNumberFormatKind::Date),
        18 => ("h:mm AM/PM", XlsxNumberFormatKind::Time),
        19 => ("h:mm:ss AM/PM", XlsxNumberFormatKind::Time),
        20 => ("h:mm", XlsxNumberFormatKind::Time),
        21 => ("h:mm:ss", XlsxNumberFormatKind::Time),
        22 => ("m/d/yyyy h:mm", XlsxNumberFormatKind::DateTime),
        23 => ("m/d/yyyy h:mm:ss", XlsxNumberFormatKind::DateTime),
        30 => ("m/d/yy", XlsxNumberFormatKind::Date),
        31 => ("d-mmm-yy", XlsxNumberFormatKind::Date),
        32 => ("h:mm", XlsxNumberFormatKind::Time),
        33 => ("m/d/yy h:mm", XlsxNumberFormatKind::DateTime),
        34 => ("m/d/yy h:mm:ss", XlsxNumberFormatKind::DateTime),
        35 => ("d-mmm-yy h:mm", XlsxNumberFormatKind::DateTime),
        36 => ("m/d/yy", XlsxNumberFormatKind::Date),
        37 => ("#,##0 ;(#,##0)", XlsxNumberFormatKind::Thousands),
        38 => ("#,##0 ;[Red](#,##0)", XlsxNumberFormatKind::Thousands),
        39 => ("#,##0.00;(#,##0.00)", XlsxNumberFormatKind::Thousands),
        40 => ("#,##0.00;[Red](#,##0.00)", XlsxNumberFormatKind::Thousands),
        41 => (
            "_(* #,##0_);_(* (#,##0);_(* \"-\"_);_(@_)",
            XlsxNumberFormatKind::Thousands,
        ),
        42 => (
            "_(* #,##0.00_);_(* (#,##0.00);_(* \"-\"??_);_(@_)",
            XlsxNumberFormatKind::Thousands,
        ),
        43 => (
            "_(* #,##0.00_);_(* (#,##0.00);_(* \"-\"??_);_(@_)",
            XlsxNumberFormatKind::Thousands,
        ),
        44 => (
            "_(* #,##0.00_);_(* (#,##0.00);_(* \"-\"??_);_(@_)",
            XlsxNumberFormatKind::Thousands,
        ),
        45 => ("mm:ss", XlsxNumberFormatKind::Time),
        46 => ("[h]:mm:ss", XlsxNumberFormatKind::Time),
        47 => ("mmss.0", XlsxNumberFormatKind::Time),
        48 => ("##0.0E+0", XlsxNumberFormatKind::Scientific),
        49 => ("@", XlsxNumberFormatKind::Text),
        _ => return None,
    })
}

/// 去掉格式串中的引号字面量 / `[颜色]`、`[$¥]` 等方括号段 / 反斜杠转义，
/// 避免字面量里的字母（如 `[Red]` 的 d、`"USD"` 的 d）干扰日期时间判定。
fn strip_format_literals(code: &str) -> String {
    let mut out = String::new();
    let mut in_quote = false;
    let mut in_bracket = false;
    let mut escaped = false;
    for ch in code.chars() {
        if escaped {
            escaped = false;
            continue;
        }
        match ch {
            '\\' if !in_quote => {
                escaped = true;
                continue;
            }
            '"' => {
                in_quote = !in_quote;
                continue;
            }
            '[' if !in_quote => {
                in_bracket = true;
                continue;
            }
            ']' if !in_quote && in_bracket => {
                in_bracket = false;
                continue;
            }
            _ => {}
        }
        if !in_quote && !in_bracket {
            out.push(ch);
        }
    }
    out
}

/// 从格式串粗判分类（自定义格式串用）。
fn classify_format_code(code: &str) -> XlsxNumberFormatKind {
    let raw_lower = code.to_ascii_lowercase();
    let lower = strip_format_literals(code).to_ascii_lowercase();
    if lower.contains('@') {
        return XlsxNumberFormatKind::Text;
    }
    // 日期标志看 y / d；m 在时间串里常表示分钟，单独出现时才当月份。
    let has_date = lower.contains('y') || lower.contains('d');
    let has_time = lower.contains('h') || lower.contains('s');
    if has_date && has_time {
        return XlsxNumberFormatKind::DateTime;
    }
    if has_date {
        return XlsxNumberFormatKind::Date;
    }
    if has_time {
        return XlsxNumberFormatKind::Time;
    }
    if lower.contains('m') {
        return XlsxNumberFormatKind::Date;
    }
    if lower.contains('%') {
        return XlsxNumberFormatKind::Percent;
    }
    // 货币符号常出现在引号或 `[$¥-804]` 里，按原串判定。
    if raw_lower.contains('¥')
        || raw_lower.contains('$')
        || raw_lower.contains('€')
        || raw_lower.contains('£')
    {
        return XlsxNumberFormatKind::Currency;
    }
    if lower.contains('e') && (lower.contains('+') || lower.contains('-')) {
        return XlsxNumberFormatKind::Scientific;
    }
    if lower.contains('/') && lower.contains('?') {
        return XlsxNumberFormatKind::Fraction;
    }
    if lower.contains('#') && lower.contains(',') {
        return XlsxNumberFormatKind::Thousands;
    }
    if lower.contains('.') {
        return XlsxNumberFormatKind::Decimal;
    }
    if lower.contains('0') {
        return XlsxNumberFormatKind::Integer;
    }
    XlsxNumberFormatKind::Custom
}

/// 数字格式表：formatId → (formatCode, kind)。
#[derive(Debug, Clone, Default)]
pub struct NumberFormatTable {
    map: std::collections::HashMap<u32, XlsxNumberFormat>,
}

impl NumberFormatTable {
    fn new() -> Self {
        Self {
            map: std::collections::HashMap::new(),
        }
    }

    fn from_xml(xml: &str, state: &mut XlsxParseState) -> Self {
        let mut table = Self::new();
        for id in 0..=49u32 {
            if let Some((code, kind)) = builtin_number_format(id) {
                table.map.insert(
                    id,
                    XlsxNumberFormat {
                        format_id: id,
                        format_code: code.to_string(),
                        kind,
                    },
                );
            }
        }
        use quick_xml::events::Event;
        let mut reader = quick_xml::Reader::from_str(xml);
        reader.config_mut().trim_text(false);
        loop {
            match reader.read_event() {
                Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                    if e.local_name().as_ref() == b"numFmt" {
                        let id = attr_str(e.attributes(), "numFmtId")
                            .and_then(|v| v.trim().parse::<u32>().ok());
                        let code = attr_str(e.attributes(), "formatCode");
                        if let (Some(id), Some(code)) = (id, code) {
                            let kind = classify_format_code(&code);
                            table.map.insert(
                                id,
                                XlsxNumberFormat {
                                    format_id: id,
                                    format_code: code,
                                    kind,
                                },
                            );
                        }
                    }
                }
                Ok(Event::Eof) => break,
                Ok(_) => {}
                Err(err) => {
                    state.warn("xml-error", format!("数字格式解析失败：{err}"));
                    break;
                }
            }
        }
        table
    }

    pub fn get(&self, id: u32) -> Option<&XlsxNumberFormat> {
        self.map.get(&id)
    }
}

// ── 单元格样式（cellXfs 解引用）──────────────────────────────

/// 单元格样式：cellXfs 的 xfId 解引用到字体 / 填充 / 边框 / 对齐 / 数字格式。
#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct XlsxCellStyle {
    pub font: Option<XlsxFont>,
    pub fill: Option<XlsxFill>,
    pub border: Option<XlsxBorder>,
    pub alignment: Option<XlsxAlignment>,
    pub number_format: Option<XlsxNumberFormat>,
}

/// cellXfs 单条（解析中间态）。
#[derive(Debug, Clone, Default)]
struct CellXf {
    num_fmt_id: u32,
    font_id: u32,
    fill_id: u32,
    border_id: u32,
    alignment: Option<XlsxAlignment>,
}

/// 样式表：fonts / fills / borders / cellXfs + 数字格式表。
#[derive(Debug, Clone, Default)]
pub struct XlsxStyles {
    fonts: Vec<XlsxFont>,
    fills: Vec<XlsxFill>,
    borders: Vec<XlsxBorder>,
    cell_xfs: Vec<CellXf>,
    formats: NumberFormatTable,
}

impl XlsxStyles {
    /// 解析 `xl/styles.xml` 全文。
    pub fn from_xml(xml: &str, state: &mut XlsxParseState) -> Self {
        let mut styles = Self::default();
        styles.formats = NumberFormatTable::from_xml(xml, state);

        use quick_xml::events::Event;
        let mut reader = quick_xml::Reader::from_str(xml);
        reader.config_mut().trim_text(false);

        let mut section: Option<String> = None;
        let mut depth: usize = 0;
        let mut buf = String::new();
        let mut in_section = false;

        loop {
            match reader.read_event() {
                Ok(Event::Start(e)) => {
                    let name = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                    if !in_section {
                        match name.as_str() {
                            "fonts" | "fills" | "borders" | "cellXfs" => {
                                section = Some(name);
                                in_section = true;
                                depth = 1;
                                buf.clear();
                                continue;
                            }
                            _ => {}
                        }
                    } else {
                        depth += 1;
                    }
                    if in_section {
                        buf.push('<');
                        buf.push_str(&name);
                        push_attrs(&e, &mut buf);
                        buf.push('>');
                    }
                }
                Ok(Event::Empty(e)) => {
                    if in_section {
                        let name = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                        buf.push('<');
                        buf.push_str(&name);
                        push_attrs(&e, &mut buf);
                        buf.push_str("/>");
                    }
                }
                Ok(Event::Text(e)) => {
                    if in_section {
                        let text = e
                            .xml_content()
                            .map(|c| c.into_owned())
                            .unwrap_or_else(|_| String::from_utf8_lossy(e.as_ref()).into_owned());
                        buf.push_str(&text);
                    }
                }
                Ok(Event::CData(e)) => {
                    if in_section {
                        buf.push_str(&String::from_utf8_lossy(e.as_ref()));
                    }
                }
                Ok(Event::End(e)) => {
                    if in_section {
                        let name = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                        buf.push_str("</");
                        buf.push_str(&name);
                        buf.push('>');
                        depth -= 1;
                        if depth == 0 {
                            match section.as_deref() {
                                Some("fonts") => styles.fonts = parse_font_list(&buf, state),
                                Some("fills") => styles.fills = parse_fill_list(&buf, state),
                                Some("borders") => styles.borders = parse_border_list(&buf, state),
                                Some("cellXfs") => styles.cell_xfs = parse_cell_xfs(&buf, state),
                                _ => {}
                            }
                            in_section = false;
                            section = None;
                        }
                    }
                }
                Ok(Event::Eof) => break,
                Ok(_) => {}
                Err(err) => {
                    state.warn("xml-error", format!("styles.xml 解析失败：{err}"));
                    break;
                }
            }
        }
        styles
    }

    /// cellXfs 条目数（样式去重时确定原始 styleId 上界）。
    pub fn cell_xfs_len(&self) -> usize {
        self.cell_xfs.len()
    }

    /// 按 cellXfs 索引解引用样式；越界返回 `None` 并聚合告警（fail-closed，不 panic）。
    pub fn cell_style(&self, index: usize, state: &mut XlsxParseState) -> Option<XlsxCellStyle> {
        let xf = match self.cell_xfs.get(index) {
            Some(xf) => xf,
            None => {
                // 缺省样式（0）在无 styles.xml 时不告警，避免逐格刷屏。
                if index != 0 {
                    state.warn(
                        "style-index",
                        format!(
                            "单元格样式 #{} 越界（cellXfs 共 {} 项）",
                            index,
                            self.cell_xfs.len()
                        ),
                    );
                }
                return None;
            }
        };
        let font = match self.fonts.get(xf.font_id as usize) {
            Some(f) => Some(f.clone()),
            None => {
                if xf.font_id != 0 {
                    state.warn(
                        "style-index",
                        format!("cellXfs #{index} 引用字体 #{} 越界", xf.font_id),
                    );
                }
                None
            }
        };
        let fill = match self.fills.get(xf.fill_id as usize) {
            Some(f) => Some(f.clone()),
            None => {
                if xf.fill_id != 0 {
                    state.warn(
                        "style-index",
                        format!("cellXfs #{index} 引用填充 #{} 越界", xf.fill_id),
                    );
                }
                None
            }
        };
        let border = match self.borders.get(xf.border_id as usize) {
            Some(b) => Some(b.clone()),
            None => {
                if xf.border_id != 0 {
                    state.warn(
                        "style-index",
                        format!("cellXfs #{index} 引用边框 #{} 越界", xf.border_id),
                    );
                }
                None
            }
        };
        let number_format = self.formats.get(xf.num_fmt_id).cloned().or_else(|| {
            if xf.num_fmt_id != 0 {
                state.warn(
                    "style-index",
                    format!("cellXfs #{index} 引用数字格式 #{} 未定义", xf.num_fmt_id),
                );
            }
            None
        });
        Some(XlsxCellStyle {
            font,
            fill,
            border,
            alignment: xf.alignment.clone(),
            number_format,
        })
    }
}

fn parse_font_list(xml: &str, state: &mut XlsxParseState) -> Vec<XlsxFont> {
    parse_children(xml, "font", |frag| parse_font(frag, state))
}

fn parse_fill_list(xml: &str, state: &mut XlsxParseState) -> Vec<XlsxFill> {
    parse_children(xml, "fill", |frag| parse_fill(frag, state))
}

fn parse_border_list(xml: &str, state: &mut XlsxParseState) -> Vec<XlsxBorder> {
    parse_children(xml, "border", |frag| parse_border(frag, state))
}

fn parse_cell_xfs(xml: &str, state: &mut XlsxParseState) -> Vec<CellXf> {
    parse_children(xml, "xf", |frag| parse_cell_xf(frag, state))
}

/// 通用：从父段 XML 中切出指定子标签片段，逐个调用 `parse`。
fn parse_children<T, F>(xml: &str, tag: &str, mut parse: F) -> Vec<T>
where
    F: FnMut(&str) -> T,
{
    use quick_xml::events::Event;
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    let mut out = Vec::new();
    let mut depth: usize = 0;
    let mut buf = String::new();
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                if depth == 0 && name == tag {
                    depth = 1;
                    buf.clear();
                    buf.push('<');
                    buf.push_str(&name);
                    push_attrs(&e, &mut buf);
                    buf.push('>');
                } else if depth > 0 {
                    depth += 1;
                    buf.push('<');
                    buf.push_str(&name);
                    push_attrs(&e, &mut buf);
                    buf.push('>');
                }
            }
            Ok(Event::Empty(e)) => {
                let name = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                if depth == 0 && name == tag {
                    let mut frag = String::from("<");
                    frag.push_str(&name);
                    push_attrs(&e, &mut frag);
                    frag.push_str("/>");
                    out.push(parse(&frag));
                } else if depth > 0 {
                    buf.push('<');
                    buf.push_str(&name);
                    push_attrs(&e, &mut buf);
                    buf.push_str("/>");
                }
            }
            Ok(Event::Text(e)) => {
                if depth > 0 {
                    let text = e
                        .xml_content()
                        .map(|c| c.into_owned())
                        .unwrap_or_else(|_| String::from_utf8_lossy(e.as_ref()).into_owned());
                    buf.push_str(&text);
                }
            }
            Ok(Event::CData(e)) => {
                if depth > 0 {
                    buf.push_str(&String::from_utf8_lossy(e.as_ref()));
                }
            }
            Ok(Event::End(e)) => {
                if depth > 0 {
                    let name = String::from_utf8_lossy(e.local_name().as_ref()).into_owned();
                    buf.push_str("</");
                    buf.push_str(&name);
                    buf.push('>');
                    depth -= 1;
                    if depth == 0 {
                        out.push(parse(&buf));
                    }
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(_) => break,
        }
    }
    out
}

fn push_attrs(e: &quick_xml::events::BytesStart<'_>, buf: &mut String) {
    for attr in e.attributes() {
        if let Ok(a) = attr {
            let key = String::from_utf8_lossy(a.key.as_ref()).into_owned();
            let val = String::from_utf8_lossy(&a.value).into_owned();
            buf.push(' ');
            buf.push_str(&key);
            buf.push_str("=\"");
            buf.push_str(&val.replace('"', "&quot;"));
            buf.push('"');
        }
    }
}

/// 解析单条 `<xf numFmtId fontId fillId borderId><alignment/></xf>`。
fn parse_cell_xf(xml: &str, state: &mut XlsxParseState) -> CellXf {
    use quick_xml::events::Event;
    let mut xf = CellXf::default();
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"xf" => {
                    xf.num_fmt_id = attr_str(e.attributes(), "numFmtId")
                        .and_then(|v| v.trim().parse().ok())
                        .unwrap_or(0);
                    xf.font_id = attr_str(e.attributes(), "fontId")
                        .and_then(|v| v.trim().parse().ok())
                        .unwrap_or(0);
                    xf.fill_id = attr_str(e.attributes(), "fillId")
                        .and_then(|v| v.trim().parse().ok())
                        .unwrap_or(0);
                    xf.border_id = attr_str(e.attributes(), "borderId")
                        .and_then(|v| v.trim().parse().ok())
                        .unwrap_or(0);
                }
                b"alignment" => {
                    xf.alignment = Some(parse_alignment(e.attributes()));
                }
                _ => {}
            },
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(err) => {
                state.warn("xml-error", format!("cellXfs 解析失败：{err}"));
                break;
            }
        }
    }
    xf
}

fn attr_str(attrs: quick_xml::events::attributes::Attributes<'_>, local: &str) -> Option<String> {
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

fn attr_flag(attrs: quick_xml::events::attributes::Attributes<'_>, local: &str) -> Option<bool> {
    attr_str(attrs, local).map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
}

// ── Excel 1900 日期系统换算 ────────────────────────────────────

/// Excel 1900 日期系统：序列号 1 = 1900-01-01。
/// 序列号 60 是不存在的 1900-02-29；> 60 减 1 天修正；< 60 不修正。
pub fn excel_serial_to_ymd(serial: f64) -> Option<(i32, u32, u32)> {
    if !serial.is_finite() || serial < 1.0 {
        return None;
    }
    let days = serial.floor() as i64;
    // 序列号 1 = 1900-01-01（0 天）。序列号 60 是不存在的 1900-02-29：
    // >= 60 再减 1 天修正（60 → 1900-02-28，61 → 1900-03-01）。
    let adjusted = if days >= 60 { days - 2 } else { days - 1 };
    civil_from_days_1900(adjusted)
}

/// 从 1900-01-01 起的天数（0 = 1900-01-01）转公历日期。
fn civil_from_days_1900(days: i64) -> Option<(i32, u32, u32)> {
    // Hinnant 算法以 1970-01-01 为基准；1900-01-01 相对它早 25567 天。
    let z = days - 25567 + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    Some((y as i32, m as u32, d as u32))
}

/// 序列号 → `YYYY-MM-DD`（日期部分）。
pub fn excel_serial_to_date_string(serial: f64) -> Option<String> {
    excel_serial_to_ymd(serial).map(|(y, m, d)| format!("{y:04}-{m:02}-{d:02}"))
}

/// 序列号 → `YYYY-MM-DD HH:MM:SS`（含小数时间部分）。
pub fn excel_serial_to_datetime_string(serial: f64) -> Option<String> {
    let (y, m, d) = excel_serial_to_ymd(serial)?;
    let frac = serial - serial.floor();
    let total_seconds = (frac * 86400.0).round() as i64;
    let hh = total_seconds / 3600;
    let mm = (total_seconds % 3600) / 60;
    let ss = total_seconds % 60;
    Some(format!("{y:04}-{m:02}-{d:02} {hh:02}:{mm:02}:{ss:02}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serial_46336_is_2026_11_10() {
        assert_eq!(
            excel_serial_to_date_string(46336.0).as_deref(),
            Some("2026-11-10")
        );
        assert_eq!(excel_serial_to_ymd(46336.0), Some((2026, 11, 10)));
    }

    #[test]
    fn serial_1_is_1900_01_01() {
        assert_eq!(
            excel_serial_to_date_string(1.0).as_deref(),
            Some("1900-01-01")
        );
    }

    #[test]
    fn serial_60_bug_boundary() {
        assert_eq!(
            excel_serial_to_date_string(60.0).as_deref(),
            Some("1900-02-28")
        );
        assert_eq!(
            excel_serial_to_date_string(61.0).as_deref(),
            Some("1900-03-01")
        );
    }

    #[test]
    fn serial_datetime_includes_time() {
        let s = excel_serial_to_datetime_string(46336.60416666666).unwrap();
        assert!(s.starts_with("2026-11-10 "), "got {s}");
        assert!(s.contains("14:30"), "got {s}");
    }

    #[test]
    fn normalize_rgb_keeps_argb_prefix() {
        assert_eq!(normalize_rgb("FFFF0000"), "FFFF0000");
        assert_eq!(normalize_rgb("ff0000"), "FF0000");
        assert_eq!(normalize_rgb("abc"), "AABBCC");
    }

    #[test]
    fn builtin_format_table_covers_common_ids() {
        let mut state = XlsxParseState::default();
        let table = NumberFormatTable::from_xml("", &mut state);
        assert_eq!(table.get(0).unwrap().format_code, "General");
        assert_eq!(table.get(1).unwrap().format_code, "0");
        assert_eq!(table.get(2).unwrap().format_code, "0.00");
        assert_eq!(table.get(9).unwrap().format_code, "0%");
        assert_eq!(table.get(14).unwrap().kind, XlsxNumberFormatKind::Date);
        assert_eq!(table.get(22).unwrap().kind, XlsxNumberFormatKind::DateTime);
        assert_eq!(table.get(49).unwrap().kind, XlsxNumberFormatKind::Text);
    }

    #[test]
    fn classify_custom_format() {
        assert_eq!(
            classify_format_code("yyyy-mm-dd"),
            XlsxNumberFormatKind::Date
        );
        assert_eq!(
            classify_format_code("\"¥\"#,##0.00"),
            XlsxNumberFormatKind::Currency
        );
        assert_eq!(classify_format_code("0.00%"), XlsxNumberFormatKind::Percent);
        assert_eq!(
            classify_format_code("yyyy-mm-dd hh:mm:ss"),
            XlsxNumberFormatKind::DateTime
        );
        // m 在时间串里是分钟，不应误判成日期 / 日期时间。
        assert_eq!(classify_format_code("h:mm:ss"), XlsxNumberFormatKind::Time);
        // 方括号颜色段 / 引号字面量里的字母不参与判定。
        assert_eq!(
            classify_format_code("#,##0;[Red]-#,##0"),
            XlsxNumberFormatKind::Thousands
        );
        assert_eq!(
            classify_format_code("#,##0.00 \"USD\""),
            XlsxNumberFormatKind::Thousands
        );
    }
}
