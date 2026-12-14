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

/// drawio 单文件大小上限（2MB，与 `MAX_DIAGRAM_TEXT_BYTES` 同量级）。
/// 超限整体失败并聚合告警，不产生半开页签。
pub(crate) const MAX_DIAGRAM_TEXT_BYTES: u64 = 2 * 1024 * 1024;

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
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DrawioParseWarning {
    pub kind: String,
    pub detail: String,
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
    let mut file =
        std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut buf = String::new();
    // 按上限 + 1 读取，超出即拒（防超大文本）。
    file.by_ref()
        .take(MAX_DIAGRAM_TEXT_BYTES + 1)
        .read_to_string(&mut buf)
        .map_err(|e| io(&format!("读取 {}", path.display()), e))?;
    if buf.len() as u64 > MAX_DIAGRAM_TEXT_BYTES {
        return Err(validation(
            "drawio",
            format!(
                "Draw.io 图文本 {} 字节超过上限 {MAX_DIAGRAM_TEXT_BYTES}",
                buf.len()
            ),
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
                _ => {}
            },
            Ok(Event::Empty(e)) => {
                if in_root && e.local_name().as_ref() == b"mxCell" {
                    match parse_cell(true, &e, &mut reader, &mut state)? {
                        Some(ParsedCell::Vertex(node)) => nodes.push(node),
                        Some(ParsedCell::Edge(edge)) => edges.push(edge),
                        None => {}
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

    if !state.warnings.is_empty() {
        tracing::warn!(
            count = state.warnings.len(),
            "drawio 解析跳过 {} 个未知 / 畸形单元格",
            state.warnings.len()
        );
    }
    Ok(DrawioDiagram { nodes, edges })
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
}
