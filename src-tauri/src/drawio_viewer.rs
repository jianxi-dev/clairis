//! drawio 只读查看（format-readonly-diagrams task4）：检测 + 解析 XML + 受控图节点。
//!
//! 只读、零执行：drawio 是**文本 XML**（`<mxGraphModel>` / `<mxCell>`），不是
//! zip，直接读文本，受单文件大小上限约束；不执行其中任何指令、不解析为 HTML /
//! 不注入 DOM、不发起网络请求。
//!
//! 检测按「扩展名 `.drawio`（大小写不敏感）+ 内容含 `mxGraphModel` 或
//! `mxCell`」判定；扩展名命中但内容不符 → 可读错误（「不是有效的 Draw.io
//! 图」），扩展名与内容冲突时以内容为准。
//!
//! 解析为受控图节点闭集（`mxCell` 区分 vertex / edge：有 `source` / `target`
//! 为连线，否则有几何 / `vertex="1"` 为顶点；`value` 属性为 label）；未知 /
//! 畸形单元格跳过并聚合告警，不 panic、不整份失败。

use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::AppHandle;

use crate::errors::AppError;

/// drawio 只读单文件大小上限（2MB，与 `MAX_DIAGRAM_TEXT_BYTES` 同量级）。
/// 超限整体失败并聚合告警，不产生半开页签。
pub(crate) const MAX_DIAGRAM_TEXT_BYTES: u64 = 2 * 1024 * 1024;

/// 编辑态单文件大小上限（16MB，探索稿 §5.1 / lindoo 数值）。
pub(crate) const MAX_EDIT_TEXT_BYTES: u64 = 16 * 1024 * 1024;
/// Visio `.vsdx`（OOXML zip）单文件大小上限：与编辑源同口径，超限整体失败。
pub(crate) const MAX_VSDX_BYTES: u64 = 16 * 1024 * 1024;
/// 编辑态压缩数据上限（8MB，探索稿 §5.1）。
pub(crate) const MAX_COMPRESSED_TEXT_BYTES: u64 = 8 * 1024 * 1024;
/// 编辑态最多页数（100，探索稿 §5.1）。
pub(crate) const MAX_EDIT_PAGES: usize = 100;
/// 编辑态最多 XML 元素数（100,000，探索稿 §5.1）。
pub(crate) const MAX_EDIT_ELEMENTS: usize = 100_000;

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

/// 受控图：节点 + 连线闭集。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawioDiagram {
    pub nodes: Vec<DrawioNode>,
    pub edges: Vec<DrawioEdge>,
}

/// 受控图节点（vertex）：id + label + 位置 / 尺寸（字段缺失容错为 0）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawioNode {
    pub id: String,
    pub label: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// 受控图连线（edge）：id + 起终点 id + label（缺失容错为空串）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawioEdge {
    pub id: String,
    pub source: String,
    pub target: String,
    pub label: String,
}

/// 解析告警：未知 / 畸形单元格被跳过时聚合记录（不 panic、不整份失败）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawioParseWarning {
    pub kind: String,
    pub detail: String,
}

/// 多页 drawio 的页清单：每页 id + 名 + 受控图节点（vertex / edge 闭集）。
///
/// `decode_failed` 标记该页是否解码失败（压缩数据损坏 / 空页等）：页条目保留
/// 在清单里（丢页数 = 0），此时 cell 结构为空，详情见聚合告警。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawioPage {
    pub page_id: String,
    pub name: String,
    pub nodes: Vec<DrawioNode>,
    pub edges: Vec<DrawioEdge>,
    pub decode_failed: bool,
}

/// 多页解码结果：页清单 + 聚合告警（未知单元格 / 解码失败页）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawioPages {
    pub pages: Vec<DrawioPage>,
    pub warnings: Vec<DrawioParseWarning>,
}

#[derive(Debug, Default)]
struct DrawioParseState {
    warnings: Vec<DrawioParseWarning>,
}

impl DrawioParseState {
    fn warn(&mut self, kind: impl Into<String>, detail: impl Into<String>) {
        self.warnings.push(DrawioParseWarning {
            kind: kind.into(),
            detail: detail.into(),
        });
    }
}

/// 受限读文本：单文件大小上限内整体读取，超限整体失败（不产生部分结果）。
fn read_text_limited(path: &Path) -> Result<String, AppError> {
    read_text_capped(path, MAX_DIAGRAM_TEXT_BYTES)
}

/// 按给定上限读取文本，超限整体失败。
fn read_text_capped(path: &Path, max: u64) -> Result<String, AppError> {
    let mut file =
        std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut buf = String::new();
    // 按上限 + 1 读取，超出即拒（防超大文本）。
    file.by_ref()
        .take(max + 1)
        .read_to_string(&mut buf)
        .map_err(|e| io(&format!("读取 {}", path.display()), e))?;
    if buf.len() as u64 > max {
        return Err(validation(
            "drawio",
            format!("Draw.io 图文本 {} 字节超过上限 {max}", buf.len()),
        ));
    }
    Ok(buf)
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

/// 取 f64 属性，缺失 / 非法 → 默认值。
fn num_attr(
    attrs: quick_xml::events::attributes::Attributes<'_>,
    local: &str,
    default: f64,
) -> f64 {
    attr_value(attrs, local)
        .and_then(|s| s.trim().parse().ok())
        .unwrap_or(default)
}

/// 检测路径是否为 drawio：扩展名 `.drawio`（大小写不敏感）+ 内容含
/// `mxGraphModel` 或 `mxCell`，两条件全中才判 drawio。
///
/// 扩展名命中但内容不符 → 可读错误（不 panic）；扩展名与内容冲突时以内容为准
/// （防改名伪装）。超限整体失败并聚合告警。
pub fn detect_drawio(path: &Path) -> Result<(), AppError> {
    let ext_ok = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("drawio"))
        .unwrap_or(false);
    if !ext_ok {
        return Err(validation(
            "drawio",
            "不是有效的 Draw.io 图（扩展名须为 .drawio）",
        ));
    }

    let text = read_text_limited(path)?;
    // 内容判定：含 mxGraphModel 或 mxCell 即视为 drawio XML（大小写不敏感）。
    let lower = text.to_ascii_lowercase();
    if !lower.contains("mxgraphmodel") && !lower.contains("mxcell") {
        return Err(validation(
            "drawio",
            "不是有效的 Draw.io 图（缺少 mxGraphModel / mxCell 结构）",
        ));
    }
    Ok(())
}

/// 从 XML 文本解析受控图节点（vertex / edge 闭集）。
///
/// 流式 events 解析：`mxCell` 有 `source` / `target` 属性 → edge；否则有
/// `mxGeometry` 子元素 / `vertex="1"` → vertex。未知 / 畸形单元格跳过并聚合
/// 告警，不 panic、不整份失败；病态 XML → 可读错误。
pub fn parse_drawio_xml(xml: &str) -> Result<DrawioDiagram, AppError> {
    let mut warnings = Vec::new();
    let diagram = parse_drawio_xml_with_warnings(xml, &mut warnings)?;
    if !warnings.is_empty() {
        tracing::warn!(
            count = warnings.len(),
            "drawio 解析跳过 {} 个未知 / 畸形单元格",
            warnings.len()
        );
    }
    Ok(diagram)
}

/// 单个 `mxCell` 的解析结果。
enum ParsedCell {
    Vertex(DrawioNode),
    Edge(DrawioEdge),
}

/// 解析一个 `mxCell`（已读到 Start 或 Empty）。
///
/// - 有 `source` / `target` 属性（或 `edge="1"`）→ edge；
/// - 否则有 `mxGeometry` 子元素 / `vertex="1"` → vertex；
/// - 其余（含 `id="0"` / `id="1"` 根单元格）→ 跳过并聚合告警。
///
/// 读完后 reader 停在该 `mxCell` 的匹配 `</mxCell>`（Empty 则不动）。
fn parse_cell(
    is_empty: bool,
    event: &quick_xml::events::BytesStart<'_>,
    reader: &mut quick_xml::Reader<&[u8]>,
    state: &mut DrawioParseState,
) -> Result<Option<ParsedCell>, AppError> {
    use quick_xml::events::Event;

    let id = attr_value(event.attributes(), "id").unwrap_or_default();
    let value = attr_value(event.attributes(), "value").unwrap_or_default();
    let style = attr_value(event.attributes(), "style");
    let source = attr_value(event.attributes(), "source");
    let target = attr_value(event.attributes(), "target");
    let vertex_flag = attr_value(event.attributes(), "vertex")
        .map(|v| v == "1")
        .unwrap_or(false);
    let edge_flag = attr_value(event.attributes(), "edge")
        .map(|v| v == "1")
        .unwrap_or(false);

    // edge 判定优先：有 source / target 或 edge="1"。
    if edge_flag || (source.is_some() && target.is_some()) {
        return Ok(Some(ParsedCell::Edge(DrawioEdge {
            id,
            source: source.unwrap_or_default(),
            target: target.unwrap_or_default(),
            label: value,
        })));
    }

    // 读内部：mxGeometry 决定 vertex 与几何。
    let mut geometry: Option<(f64, f64, f64, f64)> = None;
    let mut saw_geometry = false;
    if !is_empty {
        loop {
            match reader.read_event() {
                Ok(Event::Eof) => break,
                Ok(Event::Start(inner)) => {
                    if inner.local_name().as_ref() == b"mxGeometry" {
                        saw_geometry = true;
                        geometry = Some((
                            num_attr(inner.attributes(), "x", 0.0),
                            num_attr(inner.attributes(), "y", 0.0),
                            num_attr(inner.attributes(), "width", 0.0),
                            num_attr(inner.attributes(), "height", 0.0),
                        ));
                    } else {
                        state.warn(
                            "unknown-cell-child",
                            format!(
                                "跳过 mxCell（id={id}）内未知子元素 {}",
                                String::from_utf8_lossy(inner.local_name().as_ref())
                            ),
                        );
                    }
                    reader
                        .read_to_end(inner.name())
                        .map_err(|e| validation("drawio", format!("XML 解析失败：{e}")))?;
                }
                Ok(Event::Empty(inner)) => {
                    if inner.local_name().as_ref() == b"mxGeometry" {
                        saw_geometry = true;
                        geometry = Some((
                            num_attr(inner.attributes(), "x", 0.0),
                            num_attr(inner.attributes(), "y", 0.0),
                            num_attr(inner.attributes(), "width", 0.0),
                            num_attr(inner.attributes(), "height", 0.0),
                        ));
                    } else {
                        state.warn(
                            "unknown-cell-child",
                            format!(
                                "跳过 mxCell（id={id}）内未知子元素 {}",
                                String::from_utf8_lossy(inner.local_name().as_ref())
                            ),
                        );
                    }
                }
                Ok(Event::End(inner)) => {
                    if inner.local_name().as_ref() == b"mxCell" {
                        break;
                    }
                }
                Ok(_) => {}
                Err(err) => {
                    state.warn("xml-error", format!("解析 mxCell 时失败：{err}"));
                    break;
                }
            }
        }
    }

    // vertex 判定：有几何，或显式 vertex="1"，或带 style 的普通单元格。
    let is_vertex = saw_geometry || vertex_flag || style.is_some();
    if is_vertex {
        let (x, y, width, height) = geometry.unwrap_or((0.0, 0.0, 0.0, 0.0));
        return Ok(Some(ParsedCell::Vertex(DrawioNode {
            id,
            label: value,
            x,
            y,
            width,
            height,
        })));
    }

    state.warn(
        "unknown-cell",
        format!("跳过未知 / 无几何的 mxCell（id={id}）"),
    );
    Ok(None)
}

/// 组合 task4：从 drawio 路径受限读文本并解析为受控图节点。
pub fn parse_drawio_document(path: &Path) -> Result<DrawioDiagram, AppError> {
    let text = read_text_limited(path)?;
    parse_drawio_xml(&text)
}

/// 单个 `<diagram>` 的解码结果：成功为 mxGraphModel XML，失败为告警。
enum DecodedDiagram {
    Xml(String),
    Failed(DrawioParseWarning),
}

/// 解码单个 `<diagram>` 文本内容为 mxGraphModel XML。
///
/// drawio 官方两种形态：
/// - uncompressed：文本直接是 `<mxGraphModel>` XML；
/// - compressed（`compressed="true"` 或内容为 URL-encoded deflate 数据）：
///   URL-decode → base64 → raw deflate（wbits=-15，无 zlib 头）→ 再 URL-decode。
///
/// 解码失败（坏 base64 / bad deflate / 解出非 XML）→ 显式告警，不 panic。
fn decode_diagram_text(raw: &str, compressed: bool) -> DecodedDiagram {
    let text = raw.trim();
    if text.is_empty() {
        return DecodedDiagram::Failed(DrawioParseWarning {
            kind: "empty-diagram".into(),
            detail: "diagram 内容为空".into(),
        });
    }
    // uncompressed：原始内容是 XML-escaped 的 mxGraphModel（`&lt;mxGraphModel&gt;`），
    // unescape 还原；已 unescape 过的直接透传。
    if !compressed {
        let unescaped = quick_xml::escape::unescape(text).unwrap_or_else(|_| text.into());
        if unescaped.contains("mxGraphModel") || unescaped.contains("mxCell") {
            return DecodedDiagram::Xml(unescaped.into_owned());
        }
        // 属性缺失但内容不像 XML → 按压缩形态尝试（官方格式 URL-encode →
        // base64 → raw deflate；有些导出器省略 compressed 属性）。
        if !unescaped.trim_start().starts_with('<') {
            return decode_compressed_diagram(text);
        }
        return DecodedDiagram::Failed(DrawioParseWarning {
            kind: "diagram-not-xml".into(),
            detail: "diagram 解码后不是 mxGraphModel XML".into(),
        });
    }

    decode_compressed_diagram(text)
}

/// 压缩 diagram 官方解码链：URL-decode → base64 → raw deflate（wbits=-15）→
/// 必要时再 URL-decode。任何一步失败 → `Failed`（带告警 kind），不 panic。
fn decode_compressed_diagram(text: &str) -> DecodedDiagram {
    use base64::Engine as _;
    let url_decoded = match percent_encoding::percent_decode_str(text).decode_utf8() {
        Ok(s) => s.into_owned(),
        Err(e) => {
            return DecodedDiagram::Failed(DrawioParseWarning {
                kind: "diagram-url-decode".into(),
                detail: format!("diagram URL 解码失败：{e}"),
            });
        }
    };
    let bytes = match base64::engine::general_purpose::STANDARD.decode(url_decoded.trim()) {
        Ok(b) => b,
        Err(e) => {
            return DecodedDiagram::Failed(DrawioParseWarning {
                kind: "diagram-base64".into(),
                detail: format!("diagram base64 解码失败：{e}"),
            });
        }
    };
    let mut inflater = flate2::read::DeflateDecoder::new(&bytes[..]);
    let mut inflated = String::new();
    if let Err(e) = inflater.read_to_string(&mut inflated) {
        return DecodedDiagram::Failed(DrawioParseWarning {
            kind: "diagram-deflate".into(),
            detail: format!("diagram raw deflate 解码失败：{e}"),
        });
    }
    // 解出内容仍可能是 URL-encoded XML（官方 viewer 的二次编码）。
    let xml = match percent_encoding::percent_decode_str(&inflated).decode_utf8() {
        Ok(s) if s.starts_with('<') => s.into_owned(),
        _ => inflated,
    };
    if !xml.contains("mxGraphModel") && !xml.contains("mxCell") {
        return DecodedDiagram::Failed(DrawioParseWarning {
            kind: "diagram-not-xml".into(),
            detail: "diagram 解码后不是 mxGraphModel XML".into(),
        });
    }
    DecodedDiagram::Xml(xml)
}

/// 从 XML 文本解析多页 drawio：`<mxfile>` 下每个 `<diagram>` 逐页解码。
///
/// 页清单 `{ pageId, name, cells }` 按文档顺序产出；压缩页解码失败 → 该页
/// 标记为解码失败 + 聚合告警，**不丢页清单条目**（页在、内容错误态）。
/// 未知 / 畸形单元格跳过并聚合告警，不 panic、不整份失败。
pub fn parse_drawio_pages_xml(xml: &str) -> Result<DrawioPages, AppError> {
    use quick_xml::events::Event;

    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut pages: Vec<DrawioPage> = Vec::new();
    let mut warnings: Vec<DrawioParseWarning> = Vec::new();

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => {
                let name = e.local_name();
                if name.as_ref() == b"diagram" {
                    let page_id = attr_value(e.attributes(), "id").unwrap_or_default();
                    let page_name = attr_value(e.attributes(), "name").unwrap_or_default();
                    let compressed = attr_value(e.attributes(), "compressed")
                        .map(|v| v.eq_ignore_ascii_case("true") || v == "1")
                        .unwrap_or(false);
                    // quick-xml 会把文本中的 &lt; / &gt; 解码成标记边界，丢失尖括号；
                    // 改从原始 XML 按 buffer_position 切片取回 diagram 原始内容。
                    let content_start = reader.buffer_position() as usize;
                    let mut content_end = content_start;
                    let mut diagram_closed = false;
                    loop {
                        match reader.read_event() {
                            Ok(Event::Eof) => break,
                            Ok(Event::End(inner)) => {
                                if inner.local_name().as_ref() == b"diagram" {
                                    let end_pos = reader.buffer_position() as usize;
                                    // 从 </diagram> 起点切内容（兼容 `</diagram >` 等空白）。
                                    if end_pos >= content_start
                                        && xml.is_char_boundary(end_pos)
                                        && xml.is_char_boundary(content_start)
                                    {
                                        if let Some(idx) = xml[content_start..end_pos].rfind("</") {
                                            content_end = content_start + idx;
                                        } else {
                                            content_end = content_start;
                                        }
                                    }
                                    diagram_closed = true;
                                    break;
                                }
                            }
                            Ok(_) => {}
                            Err(err) => {
                                return Err(validation(
                                    "drawio",
                                    format!(
                                        "不是有效的 Draw.io 图（XML 解析失败：{}，位置 {}）",
                                        err,
                                        reader.error_position()
                                    ),
                                ));
                            }
                        }
                    }
                    // 未闭合的 <diagram>（截断样本）→ 整体失败，不产出半开页。
                    if !diagram_closed {
                        return Err(validation(
                            "drawio",
                            "不是有效的 Draw.io 图（diagram 标签未闭合）",
                        ));
                    }
                    let raw: String = if content_end > content_start {
                        xml[content_start..content_end].to_string()
                    } else {
                        String::new()
                    };
                    match decode_diagram_text(&raw, compressed) {
                        DecodedDiagram::Xml(page_xml) => {
                            match parse_drawio_xml_with_warnings(&page_xml, &mut warnings) {
                                Ok(diagram) => pages.push(DrawioPage {
                                    page_id,
                                    name: page_name,
                                    nodes: diagram.nodes,
                                    edges: diagram.edges,
                                    decode_failed: false,
                                }),
                                Err(err) => {
                                    warnings.push(DrawioParseWarning {
                                        kind: "page-parse".into(),
                                        detail: format!(
                                            "页 {page_name}（id={page_id}）解析失败：{err}"
                                        ),
                                    });
                                    // 丢内容不丢页：解析失败保留错误态页条目。
                                    pages.push(DrawioPage {
                                        page_id,
                                        name: page_name,
                                        nodes: Vec::new(),
                                        edges: Vec::new(),
                                        decode_failed: true,
                                    });
                                }
                            }
                        }
                        DecodedDiagram::Failed(w) => {
                            warnings.push(DrawioParseWarning {
                                kind: w.kind.clone(),
                                detail: format!("页 {page_name}（id={page_id}）{}", w.detail),
                            });
                            // 丢内容不丢页：产出空 cell 的页条目（错误态）。
                            pages.push(DrawioPage {
                                page_id,
                                name: page_name,
                                nodes: Vec::new(),
                                edges: Vec::new(),
                                decode_failed: true,
                            });
                        }
                    }
                }
            }
            Ok(Event::Empty(e)) => {
                // 空 `<diagram .../>`：不静默丢页，产出解码失败态页条目 + 告警。
                if e.local_name().as_ref() == b"diagram" {
                    let page_id = attr_value(e.attributes(), "id").unwrap_or_default();
                    let page_name = attr_value(e.attributes(), "name").unwrap_or_default();
                    warnings.push(DrawioParseWarning {
                        kind: "empty-diagram".into(),
                        detail: format!("页 {page_name}（id={page_id}）diagram 内容为空"),
                    });
                    pages.push(DrawioPage {
                        page_id,
                        name: page_name,
                        nodes: Vec::new(),
                        edges: Vec::new(),
                        decode_failed: true,
                    });
                }
            }
            Ok(_) => {}
            Err(err) => {
                return Err(validation(
                    "drawio",
                    format!(
                        "不是有效的 Draw.io 图（XML 解析失败：{}，位置 {}）",
                        err,
                        reader.error_position()
                    ),
                ));
            }
        }
    }

    if !warnings.is_empty() {
        tracing::warn!(
            count = warnings.len(),
            "drawio 多页解析跳过 {} 个未知 / 畸形单元格或解码失败页",
            warnings.len()
        );
    }
    Ok(DrawioPages { pages, warnings })
}

/// 解析单页 mxGraphModel XML 并把告警聚合到外部列表（多页复用）。
fn parse_drawio_xml_with_warnings(
    xml: &str,
    warnings: &mut Vec<DrawioParseWarning>,
) -> Result<DrawioDiagram, AppError> {
    use quick_xml::events::Event;

    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut state = DrawioParseState::default();
    let mut nodes: Vec<DrawioNode> = Vec::new();
    let mut edges: Vec<DrawioEdge> = Vec::new();
    let mut in_root = false;

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"root" => in_root = true,
                b"mxCell" if in_root => match parse_cell(false, &e, &mut reader, &mut state)? {
                    Some(ParsedCell::Vertex(node)) => nodes.push(node),
                    Some(ParsedCell::Edge(edge)) => edges.push(edge),
                    None => {}
                },
                other if in_root => {
                    // root 下非 mxCell 的未知元素（如 object/UserObject 包装）→ 跳过并告警。
                    state.warn(
                        "unknown-element",
                        format!("跳过 root 下未知元素 {}", String::from_utf8_lossy(other)),
                    );
                    reader
                        .read_to_end(e.name())
                        .map_err(|err| validation("drawio", format!("XML 解析失败：{err}")))?;
                }
                _ => {}
            },
            Ok(Event::Empty(e)) => {
                if in_root {
                    match e.local_name().as_ref() {
                        b"mxCell" => match parse_cell(true, &e, &mut reader, &mut state)? {
                            Some(ParsedCell::Vertex(node)) => nodes.push(node),
                            Some(ParsedCell::Edge(edge)) => edges.push(edge),
                            None => {}
                        },
                        other => state.warn(
                            "unknown-element",
                            format!("跳过 root 下未知元素 {}", String::from_utf8_lossy(other)),
                        ),
                    }
                }
            }
            Ok(Event::End(e)) => {
                if e.local_name().as_ref() == b"root" {
                    in_root = false;
                }
            }
            Ok(_) => {}
            Err(err) => {
                return Err(validation(
                    "drawio",
                    format!(
                        "不是有效的 Draw.io 图（XML 解析失败：{}，位置 {}）",
                        err,
                        reader.error_position()
                    ),
                ));
            }
        }
    }

    warnings.append(&mut state.warnings);
    Ok(DrawioDiagram { nodes, edges })
}

/// 从 drawio 路径受限读文本并解析为多页清单。
pub fn parse_drawio_pages_document(path: &Path) -> Result<DrawioPages, AppError> {
    let text = read_text_limited(path)?;
    let pages = parse_drawio_pages_xml(&text)?;
    // 只读打开同样受页数 / 元素上限约束（#3432：打开 100 页+ / 10 万元素+ 整体
    // 失败，不产生半开页签）。单文件上限仍只读 2MB。
    // 只读侧数受控节点（vertex + edge），编辑侧数原始 XML 元素；未知单元格在
    // 只读被跳过，故只读计数偏小——两档口径不同，各自守自己的上限。
    if pages.pages.len() > MAX_EDIT_PAGES {
        return Err(validation(
            "drawio",
            format!("Draw.io 图页数超过上限 {MAX_EDIT_PAGES}"),
        ));
    }
    let elements: usize = pages
        .pages
        .iter()
        .map(|p| p.nodes.len() + p.edges.len())
        .sum();
    if elements > MAX_EDIT_ELEMENTS {
        return Err(element_limit_error());
    }
    Ok(pages)
}

/// 只读查看入口（format-fidelity-a 4.1）：从 drawio 路径受限读文本并解析为
/// 多页清单（页名 / 页 id / cell 结构），序列化为 camelCase JSON 供前端官方
/// viewer 沙箱渲染与页切换。零执行、只读文本。
#[tauri::command]
pub async fn read_drawio_pages(app: AppHandle, path: String) -> Result<DrawioPages, AppError> {
    let _ = app;
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || parse_drawio_pages_document(&target))
        .await
        .map_err(|e| AppError::Validation {
            context: "drawio".into(),
            message: format!("drawio 多页解析任务失败：{e}"),
        })?
}

/// 只读查看入口（format-readonly-diagrams task4）：从 drawio 路径受限读文本
/// 并解析为受控图节点，序列化为 camelCase JSON 供前端只读 SVG 渲染。
///
/// 薄壳：读取 / 解析全在同步函数内完成（文件读取 + XML 解析均为阻塞 IO），
/// 用 `spawn_blocking` 移出异步运行时线程。零执行、只读文本。
#[tauri::command]
pub async fn read_drawio_document(app: AppHandle, path: String) -> Result<DrawioDiagram, AppError> {
    let _ = app;
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || parse_drawio_document(&target))
        .await
        .map_err(|e| AppError::Validation {
            context: "drawio".into(),
            message: format!("drawio 解析任务失败：{e}"),
        })?
}

/// 编辑态原始源码：未改写的磁盘字节 + 读取时的 sha256（保存冲突校验基线）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawioSource {
    pub format: String,
    pub content: String,
    pub base_sha256: String,
    pub editable: bool,
}

/// 编辑态原始源码读取（drawio-editing 1.1 / A-2.1）：返回磁盘原始 mxfile XML
/// + 读取时 sha256，供编辑态渲染与保存冲突校验。零执行、只读文本。
#[tauri::command]
pub async fn read_drawio_source(app: AppHandle, path: String) -> Result<DrawioSource, AppError> {
    let _ = app;
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || read_drawio_source_sync(&target))
        .await
        .map_err(|e| AppError::Validation {
            context: "drawio".into(),
            message: format!("drawio 源码读取任务失败：{e}"),
        })?
}

fn read_drawio_source_sync(path: &Path) -> Result<DrawioSource, AppError> {
    let ext_ok = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("drawio"))
        .unwrap_or(false);
    if !ext_ok {
        return Err(validation(
            "drawio",
            "不是有效的 Draw.io 图（扩展名须为 .drawio）",
        ));
    }
    // 编辑源按 16MB 口径整体读取（只读查看仍是 2MB）：先读满再校验结构 / 规模，
    // 否则 2MB 探测会先拒收，16MB 分支永远触达不到。
    let content = read_text_capped(path, MAX_EDIT_TEXT_BYTES)?;
    validate_edit_source(&content)?;
    let base_sha256 = sha256_hex(content.as_bytes());
    Ok(DrawioSource {
        format: "drawio".into(),
        content,
        base_sha256,
        editable: true,
    })
}

/// Visio `.vsdx` 源码读取（drawio-editing 2.1 / D7）：返回原始 OOXML 字节的
/// base64 + 读取时 sha256。字节经宿主传入官方 editor 的导入模块在内存中离线
/// 转换为 mxfile；Rust 侧不解 zip、不改写磁盘（原始 `.vsdx` 字节严格不变）。
#[tauri::command]
pub async fn read_vsdx_source(app: AppHandle, path: String) -> Result<DrawioSource, AppError> {
    let _ = app;
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || read_vsdx_source_sync(&target))
        .await
        .map_err(|e| AppError::Validation {
            context: "vsdx".into(),
            message: format!("vsdx 源码读取任务失败：{e}"),
        })?
}

fn read_vsdx_source_sync(path: &Path) -> Result<DrawioSource, AppError> {
    let ext_ok = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("vsdx"))
        .unwrap_or(false);
    if !ext_ok {
        return Err(validation(
            "vsdx",
            "不是有效的 Visio 图（扩展名须为 .vsdx）",
        ));
    }
    let len = std::fs::metadata(path)
        .map_err(|e| io(&format!("读取 {}", path.display()), e))?
        .len();
    if len > MAX_VSDX_BYTES {
        return Err(validation(
            "vsdx",
            format!("Visio 图 {} 字节超过上限 {MAX_VSDX_BYTES}", len),
        ));
    }
    let bytes = std::fs::read(path).map_err(|e| io(&format!("读取 {}", path.display()), e))?;
    // 内容判定：zip 魔数（OOXML 容器）。扩展名命中但非 zip → 可读错误。
    if bytes.len() < 4 || bytes[0..2] != [0x50, 0x4b] {
        return Err(validation("vsdx", "不是有效的 Visio 图（缺少 OOXML 容器）"));
    }
    use base64::Engine as _;
    let content = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let base_sha256 = sha256_hex(&bytes);
    Ok(DrawioSource {
        format: "vsdx".into(),
        content,
        base_sha256,
        editable: true,
    })
}

/// 编辑源结构 / 规模校验（drawio-editing 1.4 / A-4.1）：
/// 缺 `<mxGraphModel>` / `<mxfile>` 或 XML 畸形 → 可读错误（源文不被改写）；
/// 超 100 页 / 100,000 元素 / 压缩数据 8MB → 整体失败。
fn validate_edit_source(content: &str) -> Result<(), AppError> {
    use quick_xml::events::Event;

    let mut reader = quick_xml::Reader::from_str(content);
    reader.config_mut().trim_text(false);

    let mut pages: usize = 0;
    let mut elements: usize = 0;
    let mut saw_graph_model = false;

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"mxGraphModel" => saw_graph_model = true,
                b"diagram" => {
                    pages += 1;
                    if pages > MAX_EDIT_PAGES {
                        return Err(validation(
                            "drawio",
                            format!("Draw.io 图页数超过上限 {MAX_EDIT_PAGES}"),
                        ));
                    }
                    let raw = diagram_text(content, &mut reader).unwrap_or_default();
                    // 未压缩页的 diagram 内容是 XML-escaped 的 mxGraphModel，
                    // unescape 后才能判定结构与计数元素。
                    let decoded =
                        quick_xml::escape::unescape(&raw).unwrap_or_else(|_| raw.clone().into());
                    if decoded.contains("mxGraphModel") {
                        saw_graph_model = true;
                    }
                    elements = elements.saturating_add(1);
                    if elements > MAX_EDIT_ELEMENTS {
                        return Err(element_limit_error());
                    }
                    if raw.len() as u64 > MAX_COMPRESSED_TEXT_BYTES {
                        return Err(validation(
                            "drawio",
                            format!(
                                "Draw.io 图压缩数据 {} 字节超过上限 {MAX_COMPRESSED_TEXT_BYTES}",
                                raw.len()
                            ),
                        ));
                    }
                    elements = elements.saturating_add(count_xml_elements(&decoded));
                    if elements > MAX_EDIT_ELEMENTS {
                        return Err(element_limit_error());
                    }
                }
                _ => {
                    elements = elements.saturating_add(1);
                    if elements > MAX_EDIT_ELEMENTS {
                        return Err(element_limit_error());
                    }
                }
            },
            Ok(Event::Empty(e)) => {
                elements = elements.saturating_add(1);
                if elements > MAX_EDIT_ELEMENTS {
                    return Err(element_limit_error());
                }
            }
            Ok(_) => {}
            Err(err) => {
                return Err(validation(
                    "drawio",
                    format!(
                        "不是有效的 Draw.io 图（XML 解析失败：{}，位置 {}）",
                        err,
                        reader.error_position()
                    ),
                ));
            }
        }
    }

    if !saw_graph_model {
        return Err(validation(
            "drawio",
            "不是有效的 Draw.io 图（缺少 mxGraphModel / mxfile）",
        ));
    }
    Ok(())
}

fn element_limit_error() -> AppError {
    validation(
        "drawio",
        format!("Draw.io 图 XML 元素数超过上限 {MAX_EDIT_ELEMENTS}"),
    )
}

/// 数一段 XML 文本里的元素个数（Start + Empty 事件）。
/// 入参须为已 unescape 的文本（调用方对 diagram 原文 unescape 后传入）。
fn count_xml_elements(text: &str) -> usize {
    use quick_xml::events::Event;

    let mut reader = quick_xml::Reader::from_str(text);
    let mut count: usize = 0;
    loop {
        match reader.read_event() {
            Ok(Event::Start(_)) | Ok(Event::Empty(_)) => count += 1,
            Ok(Event::Eof) | Err(_) => break,
            Ok(_) => {}
        }
    }
    count
}

/// 从 `<diagram>` 起点切片取回原始文本内容（含压缩 base64），用于压缩数据
/// 上限校验。读完后 reader 停在该 `<diagram>` 的匹配 `</diagram>`。
fn diagram_text(content: &str, reader: &mut quick_xml::Reader<&[u8]>) -> Option<String> {
    use quick_xml::events::Event;

    let content_start = reader.buffer_position() as usize;
    let mut content_end = content_start;
    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::End(inner)) => {
                if inner.local_name().as_ref() == b"diagram" {
                    let end_pos = reader.buffer_position() as usize;
                    if end_pos >= content_start
                        && content.is_char_boundary(end_pos)
                        && content.is_char_boundary(content_start)
                    {
                        if let Some(idx) = content[content_start..end_pos].rfind("</") {
                            content_end = content_start + idx;
                        }
                    }
                    break;
                }
            }
            Ok(_) => {}
            Err(_) => break,
        }
    }
    if content_end > content_start {
        Some(content[content_start..content_end].to_string())
    } else {
        None
    }
}

/// 保存结果：新磁盘字节的 sha256 + 字节数。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawioSaveResult {
    pub sha256: String,
    pub bytes: usize,
}

/// 编辑态手动保存（drawio-editing 1.3 / A-3.1）：先校验磁盘未被外部改写
/// （sha256 != base_sha256 → 拒绝、不写盘），再把 mxfile XML 原子写回原路径。
#[tauri::command]
pub async fn save_drawio_document(
    app: AppHandle,
    path: String,
    content: String,
    base_sha256: String,
) -> Result<DrawioSaveResult, AppError> {
    let target = PathBuf::from(&path);
    // 与 `save_file` 一致：允许资源协议访问该文件 / 目录（保存后预览可读）。
    crate::commands::file::allow_asset_scope_for_path(&app, &target);
    tokio::task::spawn_blocking(move || save_drawio_sync(&target, &content, &base_sha256))
        .await
        .map_err(|e| AppError::Validation {
            context: "drawio".into(),
            message: format!("drawio 保存任务失败：{e}"),
        })?
}

fn save_drawio_sync(
    path: &Path,
    content: &str,
    base_sha256: &str,
) -> Result<DrawioSaveResult, AppError> {
    detect_drawio(path)?;
    let current = sha256_of_file(path)?;
    if current != base_sha256 {
        return Err(validation(
            "drawio",
            "文件已被外部修改，未覆盖磁盘内容；请取消后重新进入编辑再保存",
        ));
    }
    // 保存产物同样受编辑态上限约束（A-4.1：打开 / 进入编辑 / 保存整体失败）。
    validate_edit_source(content)?;
    let bytes = content.as_bytes();
    write_bytes_atomic(path, bytes)?;
    let sha256 = sha256_hex(bytes);
    Ok(DrawioSaveResult {
        sha256,
        bytes: bytes.len(),
    })
}

/// 计算文件 sha256（64 位十六进制）；复用索引扫描的同一实现。
fn sha256_of_file(path: &Path) -> Result<String, AppError> {
    crate::index::scan::sha256_file(path).map_err(|e| AppError::Io {
        context: format!("计算 {} 的 sha256", path.display()),
        source: e,
    })
}

/// 原子写字节（temp 文件 + rename，与 excalidraw 保存同型）。
fn write_bytes_atomic(target: &Path, bytes: &[u8]) -> Result<(), AppError> {
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(|e| AppError::Io {
                context: "create parent dir".into(),
                source: e,
            })?;
        }
    }
    let dir = target.parent().unwrap_or_else(|| std::path::Path::new("."));
    let tmp = tempfile::NamedTempFile::new_in(dir).map_err(|e| AppError::Io {
        context: "create temp file".into(),
        source: e,
    })?;
    std::fs::write(tmp.path(), bytes).map_err(|e| AppError::Io {
        context: "write temp file".into(),
        source: e,
    })?;
    tmp.persist(target).map_err(|e| AppError::Io {
        context: "persist temp file".into(),
        source: e.error,
    })?;
    Ok(())
}

/// 计算字节串的 sha256（64 位十六进制）。
fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_drawio_{tag}_"))
            .tempdir()
            .expect("create temp dir")
    }

    /// 最小可用 drawio：2 vertex + 1 edge。
    const DIAGRAM_XML: &str = r#"<mxGraphModel dx="800" dy="600">
      <root>
        <mxCell id="0"/>
        <mxCell id="1" parent="0"/>
        <mxCell id="n1" value="起点" style="rounded=1" vertex="1" parent="1">
          <mxGeometry x="100" y="100" width="120" height="40" as="geometry"/>
        </mxCell>
        <mxCell id="n2" value="终点" style="rounded=1" vertex="1" parent="1">
          <mxGeometry x="320" y="100" width="120" height="40" as="geometry"/>
        </mxCell>
        <mxCell id="e1" value="连线" style="edgeStyle=orthogonalEdgeStyle" edge="1"
                parent="1" source="n1" target="n2">
          <mxGeometry relative="1" as="geometry"/>
        </mxCell>
      </root>
    </mxGraphModel>"#;

    fn write_diagram(tag: &str, content: &str) -> std::path::PathBuf {
        let dir = temp_dir(tag);
        let path = dir.path().join("sample.drawio");
        std::fs::write(&path, content).unwrap();
        // 泄漏 TempDir：让临时目录活到测试结束（路径需长期有效）。
        std::mem::forget(dir);
        path
    }

    // ── 检测 ─────────────────────────────────────────

    #[test]
    fn detect_accepts_valid_drawio() {
        let path = write_diagram("detect-ok", DIAGRAM_XML);
        assert!(detect_drawio(&path).is_ok());
    }

    #[test]
    fn detect_rejects_non_drawio_xml() {
        // 改名成 .drawio 的普通 XML：缺 mxGraphModel / mxCell → 可读错误。
        let path = write_diagram("detect-nonxml", "<note><body>hi</body></note>");
        let err = detect_drawio(&path).expect_err("缺结构应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("Draw.io"), "got {err}");
    }

    #[test]
    fn detect_rejects_wrong_extension() {
        let dir = temp_dir("detect-ext");
        let path = dir.path().join("sample.xml");
        std::fs::write(&path, DIAGRAM_XML).unwrap();
        let err = detect_drawio(&path).expect_err("扩展名不符应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("drawio"), "got {err}");
    }

    #[test]
    fn detect_rejects_oversize_text() {
        let dir = temp_dir("detect-big");
        let path = dir.path().join("big.drawio");
        // 构造超过上限的 XML：超大 value。
        let pad = "x".repeat(MAX_DIAGRAM_TEXT_BYTES as usize);
        let content =
            format!(r#"<mxGraphModel><root><mxCell id="a" value="{pad}"/></root></mxGraphModel>"#);
        std::fs::write(&path, content).unwrap();
        let err = detect_drawio(&path).expect_err("超限应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("超过上限"), "got {err}");
    }

    #[test]
    fn readonly_pages_still_enforces_2mb_limit() {
        // 只读路径（read_drawio_pages）口径不变：2MB 上限仍生效（A-4.4）。
        let dir = temp_dir("readonly-2mb");
        let path = dir.path().join("big.drawio");
        let pad = "x".repeat(MAX_DIAGRAM_TEXT_BYTES as usize);
        let content =
            format!(r#"<mxGraphModel><root><mxCell id="a" value="{pad}"/></root></mxGraphModel>"#);
        std::fs::write(&path, content).unwrap();
        let err = parse_drawio_pages_document(&path).expect_err("只读 2MB 上限应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(
            err.to_string().contains("超过上限"),
            "只读超限应为上限错误，got {err}"
        );
    }

    // ── 解析 ─────────────────────────────────────────

    #[test]
    fn parse_builds_controlled_graph() {
        let diagram = parse_drawio_xml(DIAGRAM_XML).expect("应解析");
        assert_eq!(diagram.nodes.len(), 2, "两个 vertex");
        assert_eq!(diagram.edges.len(), 1, "一条 edge");

        let n1 = &diagram.nodes[0];
        assert_eq!(n1.id, "n1");
        assert_eq!(n1.label, "起点");
        assert_eq!(n1.x, 100.0);
        assert_eq!(n1.y, 100.0);
        assert_eq!(n1.width, 120.0);
        assert_eq!(n1.height, 40.0);

        let n2 = &diagram.nodes[1];
        assert_eq!(n2.id, "n2");
        assert_eq!(n2.label, "终点");

        let e1 = &diagram.edges[0];
        assert_eq!(e1.id, "e1");
        assert_eq!(e1.source, "n1");
        assert_eq!(e1.target, "n2");
        assert_eq!(e1.label, "连线");
    }

    #[test]
    fn parse_missing_geometry_defaults_zero() {
        // 缺 mxGeometry / 缺字段：容错为 0，不 panic。
        let xml = r#"<mxGraphModel><root>
            <mxCell id="a" value="无几何" vertex="1"/>
            <mxCell id="b" value="" vertex="1"><mxGeometry/></mxCell>
        </root></mxGraphModel>"#;
        let diagram = parse_drawio_xml(xml).expect("缺字段不应 panic");
        assert_eq!(diagram.nodes.len(), 2);
        assert_eq!(diagram.nodes[0].x, 0.0);
        assert_eq!(diagram.nodes[0].width, 0.0);
        assert_eq!(diagram.nodes[1].height, 0.0);
    }

    #[test]
    fn parse_edge_without_geometry_is_edge() {
        // 只有 source / target、无 mxGeometry → edge（不因缺几何被当 vertex）。
        let xml = r#"<mxGraphModel><root>
            <mxCell id="a" value="A" vertex="1"><mxGeometry x="0" y="0" width="10" height="10"/></mxCell>
            <mxCell id="b" value="B" vertex="1"><mxGeometry x="20" y="0" width="10" height="10"/></mxCell>
            <mxCell id="e" value="" source="a" target="b"/>
        </root></mxGraphModel>"#;
        let diagram = parse_drawio_xml(xml).expect("应解析");
        assert_eq!(diagram.nodes.len(), 2);
        assert_eq!(diagram.edges.len(), 1);
        assert_eq!(diagram.edges[0].source, "a");
        assert_eq!(diagram.edges[0].target, "b");
    }

    #[test]
    fn parse_malformed_xml_is_readable_error() {
        let err = parse_drawio_xml("<mxGraphModel><root><mxCell").expect_err("病态 XML 应报错");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("Draw.io"), "got {err}");
    }

    #[test]
    fn parse_document_combines_read_and_parse() {
        let path = write_diagram("parse-doc", DIAGRAM_XML);
        let diagram = parse_drawio_document(&path).expect("应读取并解析");
        assert_eq!(diagram.nodes.len(), 2);
        assert_eq!(diagram.edges.len(), 1);
    }

    #[test]
    fn diagram_serializes_to_camel_case() {
        let diagram = DrawioDiagram {
            nodes: vec![DrawioNode {
                id: "n1".into(),
                label: "起点".into(),
                x: 1.0,
                y: 2.0,
                width: 3.0,
                height: 4.0,
            }],
            edges: vec![DrawioEdge {
                id: "e1".into(),
                source: "n1".into(),
                target: "n2".into(),
                label: "连线".into(),
            }],
        };
        let json = serde_json::to_string(&diagram).expect("应可序列化");
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v["nodes"][0]["id"], "n1");
        assert_eq!(v["nodes"][0]["label"], "起点");
        assert_eq!(v["nodes"][0]["width"], 3.0);
        assert_eq!(v["edges"][0]["source"], "n1");
        assert_eq!(v["edges"][0]["target"], "n2");
        assert!(!json.contains("DrawioNode"));
        assert!(!json.contains("DrawioEdge"));
    }

    // ── 多页解码（format-fidelity-a 4.1 / R-8）─────────────────

    /// 夹具路径：`CARGO_MANIFEST_DIR` 相对 `e2e/fixtures/viewers/`。
    fn fixture(name: &str) -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("e2e")
            .join("fixtures")
            .join("viewers")
            .join(name)
    }

    #[test]
    fn pages_fixture_page_count_matches() {
        let path = fixture("sample-fidelity.drawio");
        let pages = parse_drawio_pages_document(&path).expect("夹具应解析");
        // A-8.1：丢页数 = 0（页清单数 == 夹具页数 2）。
        assert_eq!(pages.pages.len(), 2, "两页夹具");
        assert_eq!(pages.pages[0].page_id, "page1");
        assert_eq!(pages.pages[0].name, "Page-1");
        assert_eq!(pages.pages[1].page_id, "page2");
        assert_eq!(pages.pages[1].name, "Compressed-Page");
    }

    #[test]
    fn pages_compressed_page_decodes_cells() {
        let path = fixture("sample-fidelity.drawio");
        let pages = parse_drawio_pages_document(&path).expect("夹具应解析");
        let compressed = &pages.pages[1];
        // 压缩页解码出 cell 结构（顶点 + 连线）。
        assert!(
            compressed
                .nodes
                .iter()
                .any(|n| n.id == "11" && n.label == "Beta"),
            "压缩页应解码出 cylinder3 顶点 Beta"
        );
        assert!(compressed
            .nodes
            .iter()
            .any(|n| n.id == "12" && n.label == "Gamma"));
        assert!(
            compressed
                .edges
                .iter()
                .any(|e| e.id == "13" && e.source == "10" && e.target == "11"),
            "压缩页应解码出正交边"
        );
    }

    #[test]
    fn pages_uncompressed_page_decodes_cells() {
        let path = fixture("sample-fidelity.drawio");
        let pages = parse_drawio_pages_document(&path).expect("夹具应解析");
        let first = &pages.pages[0];
        assert!(first
            .nodes
            .iter()
            .any(|n| n.id == "2" && n.label == "Start"));
        assert!(first
            .nodes
            .iter()
            .any(|n| n.id == "3" && n.label == "Database"));
        assert!(
            first
                .edges
                .iter()
                .any(|e| e.id == "8" && e.source == "2" && e.target == "3"),
            "页 1 拐点正交边"
        );
    }

    #[test]
    fn pages_corrupt_fixture_fails_whole() {
        let path = fixture("sample-fidelity-corrupt.drawio");
        let err = parse_drawio_pages_document(&path).expect_err("损坏样本应整体失败");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("Draw.io"), "got {err}");
    }

    #[test]
    fn pages_decode_failure_keeps_page_entry() {
        // 压缩页内容损坏：页清单条目保留（空 cell），告警聚合，不丢页。
        let xml = r#"<mxfile>
          <diagram id="p1" name="Good">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id="a" value="A" vertex="1"&gt;&lt;mxGeometry x="0" y="0" width="10" height="10"/&gt;&lt;/mxCell&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram>
          <diagram id="p2" name="Broken" compressed="true">!!!not-base64!!!</diagram>
        </mxfile>"#;
        let pages = parse_drawio_pages_xml(xml).expect("坏压缩页不应整份失败");
        assert_eq!(pages.pages.len(), 2, "丢页数 = 0");
        assert_eq!(pages.pages[1].page_id, "p2");
        assert!(pages.pages[1].nodes.is_empty(), "坏页 cell 为空");
        assert!(pages.pages[1].decode_failed, "坏页标记解码失败");
        assert!(!pages.pages[0].decode_failed, "好页不标记失败");
        assert!(
            pages.warnings.iter().any(|w| w.kind == "diagram-base64"),
            "应有 base64 解码告警"
        );
    }

    #[test]
    fn pages_detects_compressed_without_attr() {
        // compressed 属性缺失但内容为 URL-encode → base64 → raw deflate：自动识别。
        use base64::Engine as _;
        use std::io::Write as _;

        let model = r#"<mxGraphModel><root><mxCell id="9" value="Auto" vertex="1"><mxGeometry x="10" y="20" width="30" height="40"/></mxCell></root></mxGraphModel>"#;
        let mut encoder =
            flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(model.as_bytes()).unwrap();
        let deflated = encoder.finish().unwrap();
        let encoded = base64::engine::general_purpose::STANDARD.encode(&deflated);
        let url_encoded: String = encoded
            .bytes()
            .map(|b| match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                    (b as char).to_string()
                }
                _ => format!("%{:02X}", b),
            })
            .collect();
        let xml =
            format!(r#"<mxfile><diagram id="p1" name="NoAttr">{url_encoded}</diagram></mxfile>"#);
        let pages = parse_drawio_pages_xml(&xml).expect("应解析");
        assert_eq!(pages.pages.len(), 1, "丢页数 = 0");
        assert!(!pages.pages[0].decode_failed);
        assert_eq!(pages.pages[0].nodes.len(), 1);
        assert_eq!(pages.pages[0].nodes[0].id, "9");
        assert_eq!(pages.pages[0].nodes[0].label, "Auto");
        assert_eq!(pages.pages[0].nodes[0].x, 10.0);
    }

    #[test]
    fn pages_unknown_child_and_root_element_warn() {
        // mxCell 内未知子元素 + root 下未知元素：跳过并聚合告警。
        let xml = r#"<mxfile>
          <diagram id="p1" name="P">&lt;mxGraphModel&gt;&lt;root&gt;
            &lt;mxCell id="a" value="A" vertex="1"&gt;
              &lt;mxGeometry x="0" y="0" width="10" height="10"/&gt;
              &lt;mxMystery/&gt;
            &lt;/mxCell&gt;
            &lt;mxMysteryRoot/&gt;
          &lt;/root&gt;&lt;/mxGraphModel&gt;</diagram>
        </mxfile>"#;
        let pages = parse_drawio_pages_xml(xml).expect("应解析");
        assert_eq!(pages.pages.len(), 1);
        assert_eq!(pages.pages[0].nodes.len(), 1);
        assert!(pages
            .warnings
            .iter()
            .any(|w| w.kind == "unknown-cell-child"));
        assert!(pages.warnings.iter().any(|w| w.kind == "unknown-element"));
    }

    #[test]
    fn pages_empty_diagram_keeps_page_entry() {
        let xml = r#"<mxfile>
          <diagram id="p1" name="Empty"/>
        </mxfile>"#;
        let pages = parse_drawio_pages_xml(xml).expect("空页不应丢");
        assert_eq!(pages.pages.len(), 1);
        assert_eq!(pages.pages[0].page_id, "p1");
        assert!(pages.pages[0].decode_failed);
        assert!(pages.warnings.iter().any(|w| w.kind == "empty-diagram"));
    }

    #[test]
    fn pages_unknown_cell_warns_not_swallowed() {
        // 未知 / 无几何 mxCell 跳过并聚合告警，不吞文本。
        let xml = r#"<mxfile>
          <diagram id="p1" name="P">&lt;mxGraphModel&gt;&lt;root&gt;
            &lt;mxCell id="0"/&gt;
            &lt;mxCell id="1" parent="0"/&gt;
            &lt;mxCell id="a" value="A" vertex="1"&gt;&lt;mxGeometry x="0" y="0" width="10" height="10"/&gt;&lt;/mxCell&gt;
            &lt;mxCell id="weird" value="未知形态"/&gt;
          &lt;/root&gt;&lt;/mxGraphModel&gt;</diagram>
        </mxfile>"#;
        let pages = parse_drawio_pages_xml(xml).expect("应解析");
        assert_eq!(pages.pages.len(), 1);
        assert_eq!(pages.pages[0].nodes.len(), 1, "未知单元格被跳过");
        assert!(
            pages.warnings.iter().any(|w| w.kind == "unknown-cell"),
            "应有 unknown-cell 告警"
        );
    }

    #[test]
    fn pages_serializes_to_camel_case() {
        let pages = DrawioPages {
            pages: vec![DrawioPage {
                page_id: "p1".into(),
                name: "Page-1".into(),
                nodes: vec![DrawioNode {
                    id: "n1".into(),
                    label: "A".into(),
                    x: 1.0,
                    y: 2.0,
                    width: 3.0,
                    height: 4.0,
                }],
                edges: vec![DrawioEdge {
                    id: "e1".into(),
                    source: "n1".into(),
                    target: "n2".into(),
                    label: "L".into(),
                }],
                decode_failed: false,
            }],
            warnings: vec![DrawioParseWarning {
                kind: "unknown-cell".into(),
                detail: "d".into(),
            }],
        };
        let json = serde_json::to_string(&pages).expect("应可序列化");
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v["pages"][0]["pageId"], "p1");
        assert_eq!(v["pages"][0]["name"], "Page-1");
        assert_eq!(v["pages"][0]["decodeFailed"], false);
        assert_eq!(v["pages"][0]["nodes"][0]["label"], "A");
        assert_eq!(v["pages"][0]["edges"][0]["source"], "n1");
        assert_eq!(v["warnings"][0]["kind"], "unknown-cell");
    }

    // ── 编辑态原始源码读取（drawio-editing 1.1 / A-2.1）─────────

    #[test]
    fn source_returns_raw_xml_and_base_sha256() {
        // 编辑源 = 原始 mxfile XML（非受控图节点）+ 读取时 sha256。
        let xml = "<mxfile><diagram id=\"p1\" name=\"Page-1\">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id=\"a\" value=\"A\" vertex=\"1\"&gt;&lt;mxGeometry x=\"0\" y=\"0\" width=\"10\" height=\"10\"/&gt;&lt;/mxCell&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>";
        let path = write_diagram("source-raw", xml);
        let src = read_drawio_source_sync(&path).expect("应读取源码");
        assert_eq!(src.content, xml, "content 为原始 mxfile XML");
        assert_eq!(src.format, "drawio");
        assert!(src.editable, "原生 .drawio 可编辑");
        // base_sha256 为磁盘字节的 sha256（64 位十六进制）。
        assert_eq!(src.base_sha256.len(), 64);
        let expected = {
            use sha2::{Digest, Sha256};
            Sha256::digest(xml.as_bytes())
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        };
        assert_eq!(src.base_sha256, expected);
    }

    #[test]
    fn source_rejects_non_drawio_extension() {
        let dir = temp_dir("source-ext");
        let path = dir.path().join("sample.xml");
        std::fs::write(&path, DIAGRAM_XML).unwrap();
        let err = read_drawio_source_sync(&path).expect_err("扩展名不符应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("drawio"), "got {err}");
    }

    #[test]
    fn source_rejects_missing_structure() {
        // 改名成 .drawio 的普通 XML：缺 mxGraphModel / mxCell → 可读错误。
        let path = write_diagram("source-nonxml", "<note><body>hi</body></note>");
        let err = read_drawio_source_sync(&path).expect_err("缺结构应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("Draw.io"), "got {err}");
    }

    // ── Visio .vsdx 源码读取（drawio-editing 2.1 / D7）─────────

    /// 构造最小 OOXML zip（visio/document.xml + visio/pages/pages.xml +
    /// visio/pages/page1.xml），返回写入的 .vsdx 路径。
    fn write_minimal_vsdx(tag: &str) -> std::path::PathBuf {
        use std::io::Write;
        use zip::write::SimpleFileOptions;
        use zip::ZipWriter;

        let dir = temp_dir(tag);
        let path = dir.path().join("sample.vsdx");
        let file = std::fs::File::create(&path).unwrap();
        let mut zip = ZipWriter::new(file);
        let opts = SimpleFileOptions::default();
        zip.start_file("[Content_Types].xml", opts).unwrap();
        zip.write_all(b"<?xml version=\"1.0\"?><Types/>").unwrap();
        zip.start_file("visio/document.xml", opts).unwrap();
        zip.write_all(
            b"<?xml version=\"1.0\"?><VisioDocument xmlns=\"http://schemas.microsoft.com/office/visio/2012/main\"><DocumentSettings/></VisioDocument>",
        )
        .unwrap();
        zip.start_file("visio/pages/pages.xml", opts).unwrap();
        zip.write_all(
            b"<?xml version=\"1.0\"?><Pages xmlns=\"http://schemas.microsoft.com/office/visio/2012/main\"><Page ID=\"0\" NameU=\"Page-1\" Name=\"Page-1\"/></Pages>",
        )
        .unwrap();
        zip.start_file("visio/pages/page1.xml", opts).unwrap();
        zip.write_all(
            b"<?xml version=\"1.0\"?><PageContents xmlns=\"http://schemas.microsoft.com/office/visio/2012/main\"><Shapes><Shape ID=\"1\" Type=\"Shape\"><Text>Hello VSDX</Text></Shape></Shapes></PageContents>",
        )
        .unwrap();
        zip.finish().unwrap();
        std::mem::forget(dir);
        path
    }

    #[test]
    fn vsdx_source_returns_bytes_base64_and_sha256() {
        let path = write_minimal_vsdx("vsdx-source");
        let bytes = std::fs::read(&path).unwrap();
        let src = read_vsdx_source_sync(&path).expect("应读取 vsdx 源码");
        assert_eq!(src.format, "vsdx");
        assert!(src.editable, "vsdx 可编辑（路由至 drawio 编辑表面）");
        // content 为原始 .vsdx 字节的 base64（导入在客户端离线转换）。
        use base64::Engine as _;
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(src.content.as_bytes())
            .expect("content 应为 base64");
        assert_eq!(decoded, bytes, "content 应为原始 vsdx 字节");
        assert_eq!(src.base_sha256.len(), 64);
        let expected = {
            use sha2::{Digest, Sha256};
            Sha256::digest(&bytes)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        };
        assert_eq!(src.base_sha256, expected);
    }

    #[test]
    fn vsdx_source_rejects_non_vsdx_extension() {
        let path = write_diagram("vsdx-ext", DIAGRAM_XML);
        let err = read_vsdx_source_sync(&path).expect_err("扩展名不符应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("vsdx"), "got {err}");
    }

    #[test]
    fn vsdx_source_rejects_non_zip_bytes() {
        // 扩展名命中但内容不是 zip（OOXML 容器）：可读错误，不静默按文本读取。
        let dir = temp_dir("vsdx-nonzip");
        let path = dir.path().join("fake.vsdx");
        std::fs::write(&path, b"not a zip").unwrap();
        let err = read_vsdx_source_sync(&path).expect_err("非 zip 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn vsdx_source_rejects_oversize() {
        let dir = temp_dir("vsdx-oversize");
        let path = dir.path().join("big.vsdx");
        let pad = vec![b'x'; (MAX_VSDX_BYTES + 1) as usize];
        std::fs::write(&path, pad).unwrap();
        let err = read_vsdx_source_sync(&path).expect_err("超限应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    // ── 编辑态安全上限（drawio-editing 1.4 / A-4.1）─────────

    #[test]
    fn source_rejects_oversize_file() {
        // 单文件 16MB 上限：超限整体失败，可读中文。
        let dir = temp_dir("source-16mb");
        let path = dir.path().join("big.drawio");
        let pad = "x".repeat(MAX_EDIT_TEXT_BYTES as usize);
        let content = format!(
            r#"<mxfile><diagram id="p1" name="P">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id="a" value="{pad}" vertex="1"/&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>"#
        );
        std::fs::write(&path, content).unwrap();
        let err = read_drawio_source_sync(&path).expect_err("16MB+ 应被拒");
        let message = err.to_string();
        assert!(
            matches!(err, AppError::Validation { .. }),
            "应为 Validation"
        );
        assert!(
            message.contains("超过上限"),
            "应为单文件上限错误：{}",
            message.chars().take(80).collect::<String>()
        );
        // 16MB 分支必须真的触达（而非被 2MB 探测先拒）：文案应出现 16MB 上限值。
        assert!(
            message.contains(&MAX_EDIT_TEXT_BYTES.to_string()),
            "错误应指明 16MB 上限：{}",
            message.chars().take(80).collect::<String>()
        );
    }

    #[test]
    fn source_accepts_between_2mb_and_16mb() {
        // 两档口径：2MB~16MB 的编辑源应可读（只读 2MB / 编辑 16MB）。
        let dir = temp_dir("source-mid");
        let path = dir.path().join("mid.drawio");
        let pad = "x".repeat(3 * 1024 * 1024);
        let content = format!(
            r#"<mxfile><diagram id="p1" name="P">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id="a" value="{pad}" vertex="1"/&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>"#
        );
        std::fs::write(&path, content).unwrap();
        assert!(
            read_drawio_source_sync(&path).is_ok(),
            "3MB 编辑源应在 16MB 口径内可读"
        );
    }

    #[test]
    fn source_rejects_oversize_compressed_data() {
        // 压缩数据 8MB 上限：base64 压缩串超限整体失败。
        let dir = temp_dir("source-8mb");
        let path = dir.path().join("compressed.drawio");
        // 8MB+1024 在 16MB 单文件内，必然由 8MB 压缩数据上限拒收。
        let pad = "A".repeat(MAX_COMPRESSED_TEXT_BYTES as usize + 1024);
        let content = format!(
            r#"<mxfile><diagram id="p1" name="P" compressed="true">{pad}</diagram></mxfile>"#
        );
        std::fs::write(&path, content).unwrap();
        let err = read_drawio_source_sync(&path).expect_err("8MB+ 压缩数据应被拒");
        let message = err.to_string();
        assert!(
            matches!(err, AppError::Validation { .. }),
            "应为 Validation"
        );
        assert!(
            message.contains("压缩数据"),
            "应指明压缩数据上限：{}",
            message.chars().take(80).collect::<String>()
        );
        assert!(
            message.contains(&MAX_COMPRESSED_TEXT_BYTES.to_string()),
            "错误应指明 8MB 上限：{}",
            message.chars().take(80).collect::<String>()
        );
    }

    #[test]
    fn source_rejects_too_many_pages() {
        // 100 页上限：101 页整体失败。
        let mut xml = String::from("<mxfile>");
        for i in 0..(MAX_EDIT_PAGES + 1) {
            xml.push_str(&format!(
                r#"<diagram id="p{i}" name="P{i}">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id="a" vertex="1"/&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram>"#
            ));
        }
        xml.push_str("</mxfile>");
        let path = write_diagram("source-pages", &xml);
        let err = read_drawio_source_sync(&path).expect_err("100 页+ 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("页数"), "got {err}");
    }

    #[test]
    fn source_rejects_too_many_elements_escaped_page() {
        // 100,000 个 XML 元素上限：未压缩页（diagram 内容 XML-escaped）也要数到。
        let mut xml = String::from("<mxfile><diagram id=\"p1\" name=\"P\">");
        xml.push_str("&lt;mxGraphModel&gt;&lt;root&gt;");
        for _ in 0..(MAX_EDIT_ELEMENTS + 1) {
            xml.push_str("&lt;mxCell vertex=&quot;1&quot;/&gt;");
        }
        xml.push_str("&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>");
        let path = write_diagram("source-elements-escaped", &xml);
        let err = read_drawio_source_sync(&path).expect_err("10 万元素+ 应被拒");
        let message = err.to_string();
        assert!(
            matches!(err, AppError::Validation { .. }),
            "应为 Validation"
        );
        assert!(
            message.contains("元素"),
            "应为元素上限错误：{}",
            message.chars().take(80).collect::<String>()
        );
    }

    #[test]
    fn source_accepts_within_limits() {
        // 边界内（1 页 + 少量元素 + 小文件）仍可读。
        let path = write_diagram("source-ok-limits", DIAGRAM_XML);
        assert!(read_drawio_source_sync(&path).is_ok());
    }

    #[test]
    fn source_rejects_malformed_xml() {
        // XML 畸形（标签未闭合）→ 可读错误，不静默当空图。
        let path = write_diagram("source-malformed", "<mxfile><diagram id=\"p1\" name=\"P\">");
        let err = read_drawio_source_sync(&path).expect_err("畸形 XML 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("Draw.io"), "got {err}");
    }

    #[test]
    fn source_rejects_missing_mxgraphmodel() {
        // 有 mxfile 但页内既无 mxGraphModel 也无 mxCell → 可读错误。
        let path = write_diagram(
            "source-no-model",
            "<mxfile><diagram id=\"p1\" name=\"P\">plain text</diagram></mxfile>",
        );
        let err = read_drawio_source_sync(&path).expect_err("缺 mxGraphModel 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("Draw.io"), "got {err}");
    }

    #[test]
    fn source_serializes_to_camel_case() {
        let src = DrawioSource {
            format: "drawio".into(),
            content: "<mxfile/>".into(),
            base_sha256: "ab".into(),
            editable: true,
        };
        let json = serde_json::to_string(&src).expect("应可序列化");
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v["format"], "drawio");
        assert_eq!(v["content"], "<mxfile/>");
        assert_eq!(v["baseSha256"], "ab");
        assert_eq!(v["editable"], true);
        assert!(!json.contains("base_sha256"));
    }

    // ── 编辑态手动保存（drawio-editing 1.3 / A-3.1）─────────

    #[test]
    fn save_writes_content_and_returns_new_sha() {
        let xml = "<mxfile><diagram id=\"p1\" name=\"Page-1\">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id=\"a\" value=\"A\" vertex=\"1\"/&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>";
        let path = write_diagram("save-ok", xml);
        let base = read_drawio_source_sync(&path)
            .expect("读取源码")
            .base_sha256;
        let next = "<mxfile><diagram id=\"p1\" name=\"Page-1\">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id=\"a\" value=\"B\" vertex=\"1\"/&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>";
        let result = save_drawio_sync(&path, next, &base).expect("应保存成功");
        assert_eq!(result.bytes, next.len());
        assert_eq!(result.sha256, sha256_hex(next.as_bytes()));
        let disk = std::fs::read_to_string(&path).unwrap();
        assert_eq!(disk, next, "磁盘字节应为保存内容");
    }

    #[test]
    fn save_rejects_external_change_without_overwrite() {
        let xml = "<mxfile><diagram id=\"p1\" name=\"Page-1\">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id=\"a\" value=\"A\" vertex=\"1\"/&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>";
        let path = write_diagram("save-conflict", xml);
        let base = read_drawio_source_sync(&path)
            .expect("读取源码")
            .base_sha256;
        // 外部改写磁盘。
        let external = "<mxfile><diagram id=\"p1\" name=\"Page-1\">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id=\"a\" value=\"外部\" vertex=\"1\"/&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>";
        std::fs::write(&path, external).unwrap();
        let next = "<mxfile><diagram id=\"p1\" name=\"Page-1\">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id=\"a\" value=\"内部\" vertex=\"1\"/&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>";
        let err = save_drawio_sync(&path, next, &base).expect_err("冲突应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("外部"), "got {err}");
        // 磁盘字节严格等于外部版本（未覆盖）。
        assert_eq!(std::fs::read_to_string(&path).unwrap(), external);
    }

    #[test]
    #[test]
    fn save_rejects_oversize_content_without_write() {
        // 保存产物同样受 16MB 上限约束（A-4.1：保存整体失败），且不写盘。
        let xml = "<mxfile><diagram id=\"p1\" name=\"Page-1\">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id=\"a\" value=\"A\" vertex=\"1\"/&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>";
        let path = write_diagram("save-oversize", xml);
        let base = read_drawio_source_sync(&path)
            .expect("读取源码")
            .base_sha256;
        let pad = "x".repeat(MAX_EDIT_TEXT_BYTES as usize);
        let oversize = format!(
            r#"<mxfile><diagram id="p1" name="P">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id="a" value="{pad}" vertex="1"/&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>"#
        );
        let err = save_drawio_sync(&path, &oversize, &base).expect_err("超限保存应被拒");
        assert!(
            matches!(err, AppError::Validation { .. }),
            "应为 Validation"
        );
        assert!(
            err.to_string().contains("超过上限"),
            "应为上限错误：{}",
            err.to_string().chars().take(80).collect::<String>()
        );
        // 磁盘字节未被改写。
        assert_eq!(std::fs::read_to_string(&path).unwrap(), xml);
    }

    #[test]
    fn save_rejects_missing_mxgraphmodel_without_write() {
        // 保存产物缺 mxGraphModel → 可读错误，不写盘（不用空图覆盖）。
        let xml = "<mxfile><diagram id=\"p1\" name=\"Page-1\">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id=\"a\" value=\"A\" vertex=\"1\"/&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>";
        let path = write_diagram("save-no-model", xml);
        let base = read_drawio_source_sync(&path)
            .expect("读取源码")
            .base_sha256;
        let invalid = "<mxfile><diagram id=\"p1\" name=\"P\">plain text</diagram></mxfile>";
        let err = save_drawio_sync(&path, invalid, &base).expect_err("缺结构保存应被拒");
        assert!(
            matches!(err, AppError::Validation { .. }),
            "应为 Validation"
        );
        assert_eq!(std::fs::read_to_string(&path).unwrap(), xml);
    }

    #[test]
    fn save_result_serializes_to_camel_case() {
        let result = DrawioSaveResult {
            sha256: "ab".into(),
            bytes: 12,
        };
        let json = serde_json::to_string(&result).expect("应可序列化");
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v["sha256"], "ab");
        assert_eq!(v["bytes"], 12);
        assert!(!json.contains("base_sha256"));
    }
}
