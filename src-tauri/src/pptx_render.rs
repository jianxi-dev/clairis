//! pptx 结构化版面解析（pptx_viewer 子模块）：把 slide / layout / master
//! 的受控 OOXML 节点解析为前端可渲染的绝对定位节点（形状 / 文本 / 图片 /
//! 表格 / 连线），并解析主题色与占位符继承几何。
//!
//! 只读、零执行：不写盘、不发起网络请求；图片仅从已受限解包的 `ppt/media/*`
//! 读为 data URL；未知节点跳过（不 panic）。

use base64::Engine as _;
use std::collections::HashMap;

use super::{
    PptxAnimTrigger, PptxAnimationStep, PptxBorderEdge, PptxCellBorders, PptxChart,
    PptxChartSeries, PptxDiagnostic, PptxDiagram, PptxDiagramNode, PptxFill, PptxGradientStop,
    PptxOle, PptxParagraph, PptxParts, PptxRun, PptxShadow, PptxShape, PptxSlide, PptxTable,
    PptxTableCell, PptxTableRow,
};

/// rel id → (关系类型, 目标, 是否外部 TargetMode)。
type LinkMap = HashMap<String, (String, String, bool)>;

// ── 迷你 XML DOM（只保留元素 / 属性 / 文本，忽略命名空间前缀差异）──────

#[derive(Debug, Clone, Default)]
struct XmlNode {
    name: String,
    attrs: Vec<(String, String)>,
    children: Vec<XmlNode>,
    text: String,
}

impl XmlNode {
    fn local(&self) -> &str {
        self.name
            .rsplit_once(':')
            .map(|(_, l)| l)
            .unwrap_or(&self.name)
    }

    fn is(&self, local: &str) -> bool {
        self.local() == local
    }

    fn attr(&self, name: &str) -> Option<&str> {
        let qualified = name.contains(':');
        for (k, v) in &self.attrs {
            if k.eq_ignore_ascii_case(name) {
                return Some(v.as_str());
            }
            if !qualified {
                if let Some((_, local)) = k.rsplit_once(':') {
                    if local.eq_ignore_ascii_case(name) {
                        return Some(v.as_str());
                    }
                }
            }
        }
        None
    }

    fn child(&self, local: &str) -> Option<&XmlNode> {
        self.children.iter().find(|c| c.is(local))
    }

    fn children_named<'a>(&'a self, local: &'a str) -> impl Iterator<Item = &'a XmlNode> {
        self.children.iter().filter(move |c| c.is(local))
    }

    fn full_text(&self) -> String {
        let mut out = self.text.clone();
        for c in &self.children {
            out.push_str(&c.full_text());
        }
        out
    }
}

fn find_desc<'a>(node: &'a XmlNode, local: &str) -> Option<&'a XmlNode> {
    if node.is(local) {
        return Some(node);
    }
    for c in &node.children {
        if let Some(found) = find_desc(c, local) {
            return Some(found);
        }
    }
    None
}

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

fn event_attrs(e: &quick_xml::events::BytesStart<'_>) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for attr in e.attributes().flatten() {
        let key = String::from_utf8_lossy(attr.key.as_ref()).into_owned();
        let raw = String::from_utf8_lossy(&attr.value).into_owned();
        let value = quick_xml::escape::unescape(&raw)
            .map(|c| c.into_owned())
            .unwrap_or(raw);
        out.push((key, value));
    }
    out
}

fn parse_xml(xml: &str) -> Option<XmlNode> {
    use quick_xml::events::Event;
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    let mut stack: Vec<XmlNode> = Vec::new();
    let mut root: Option<XmlNode> = None;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                let node = XmlNode {
                    name,
                    attrs: event_attrs(&e),
                    children: Vec::new(),
                    text: String::new(),
                };
                stack.push(node);
            }
            Ok(Event::Empty(e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                let node = XmlNode {
                    name,
                    attrs: event_attrs(&e),
                    children: Vec::new(),
                    text: String::new(),
                };
                if let Some(parent) = stack.last_mut() {
                    parent.children.push(node);
                } else if root.is_none() {
                    root = Some(node);
                }
            }
            Ok(Event::Text(e)) => {
                let text = e
                    .xml_content()
                    .map(|c| c.into_owned())
                    .unwrap_or_else(|_| String::from_utf8_lossy(e.as_ref()).into_owned());
                if let Some(top) = stack.last_mut() {
                    top.text.push_str(&text);
                }
            }
            Ok(Event::CData(e)) => {
                let text = String::from_utf8_lossy(e.as_ref()).into_owned();
                if let Some(top) = stack.last_mut() {
                    top.text.push_str(&text);
                }
            }
            Ok(Event::GeneralRef(e)) => {
                if let Some(top) = stack.last_mut() {
                    top.text.push_str(&general_ref_text(&e));
                }
            }
            Ok(Event::End(_)) => {
                if let Some(node) = stack.pop() {
                    if let Some(parent) = stack.last_mut() {
                        parent.children.push(node);
                    } else if root.is_none() {
                        root = Some(node);
                    }
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(_) => break,
        }
    }
    while let Some(node) = stack.pop() {
        if let Some(parent) = stack.last_mut() {
            parent.children.push(node);
        } else {
            root = Some(node);
        }
    }
    root
}

fn attr_f64(node: &XmlNode, name: &str) -> Option<f64> {
    node.attr(name)?.trim().parse::<f64>().ok()
}

fn attr_bool(node: &XmlNode, name: &str) -> bool {
    matches!(
        node.attr(name).map(|v| v.trim().to_ascii_lowercase()),
        Some(v) if v == "1" || v == "true"
    )
}

// ── 颜色 / 主题 ─────────────────────────────────────────────

#[derive(Debug, Clone, Default)]
struct Theme {
    colors: HashMap<String, String>,
}

fn normalize_hex(raw: &str) -> Option<String> {
    let t = raw.trim().trim_start_matches('#');
    if t.len() == 6 && t.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(format!("#{}", t.to_ascii_uppercase()))
    } else {
        None
    }
}

fn default_scheme_color(key: &str) -> Option<&'static str> {
    Some(match key {
        "dk1" | "tx1" => "#000000",
        "lt1" | "bg1" => "#FFFFFF",
        "dk2" | "tx2" => "#44546A",
        "lt2" | "bg2" => "#E7E6E6",
        "accent1" => "#4472C4",
        "accent2" => "#ED7D31",
        "accent3" => "#A5A5A5",
        "accent4" => "#FFC000",
        "accent5" => "#5B9BD5",
        "accent6" => "#70AD47",
        "hlink" => "#0563C1",
        "folHlink" => "#954F72",
        _ => return None,
    })
}

fn default_clr_map() -> HashMap<String, String> {
    [
        ("bg1", "lt1"),
        ("tx1", "dk1"),
        ("bg2", "lt2"),
        ("tx2", "dk2"),
        ("accent1", "accent1"),
        ("accent2", "accent2"),
        ("accent3", "accent3"),
        ("accent4", "accent4"),
        ("accent5", "accent5"),
        ("accent6", "accent6"),
        ("hlink", "hlink"),
        ("folHlink", "folHlink"),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_string(), v.to_string()))
    .collect()
}

fn parse_theme(xml: &str) -> Theme {
    let mut theme = Theme::default();
    let Some(root) = parse_xml(xml) else {
        return theme;
    };
    let Some(scheme) = find_desc(&root, "clrScheme") else {
        return theme;
    };
    for entry in &scheme.children {
        let key = entry.local().to_string();
        let Some(color_node) = entry
            .children
            .iter()
            .find(|c| matches!(c.local(), "srgbClr" | "sysClr" | "prstClr" | "scrgbClr"))
        else {
            continue;
        };
        let hex = if color_node.is("srgbClr") {
            color_node.attr("val").and_then(normalize_hex)
        } else if color_node.is("sysClr") {
            color_node
                .attr("lastClr")
                .and_then(normalize_hex)
                .or_else(|| match color_node.attr("val") {
                    Some(v) if v.eq_ignore_ascii_case("windowText") => Some("#000000".into()),
                    Some(v) if v.eq_ignore_ascii_case("window") => Some("#FFFFFF".into()),
                    _ => None,
                })
        } else if color_node.is("prstClr") {
            match color_node
                .attr("val")
                .map(|v| v.to_ascii_lowercase())
                .as_deref()
            {
                Some("black") => Some("#000000".into()),
                Some("white") => Some("#FFFFFF".into()),
                Some("red") => Some("#FF0000".into()),
                _ => None,
            }
        } else {
            None
        };
        if let Some(hex) = hex {
            theme.colors.insert(key, hex);
        }
    }
    theme
}

fn hex_to_rgb(hex: &str) -> Option<(f64, f64, f64)> {
    let t = hex.trim_start_matches('#');
    if t.len() != 6 {
        return None;
    }
    let r = u8::from_str_radix(&t[0..2], 16).ok()? as f64;
    let g = u8::from_str_radix(&t[2..4], 16).ok()? as f64;
    let b = u8::from_str_radix(&t[4..6], 16).ok()? as f64;
    Some((r, g, b))
}

fn rgb_to_hex(r: f64, g: f64, b: f64) -> String {
    let c = |v: f64| v.round().clamp(0.0, 255.0) as u8;
    format!("#{:02X}{:02X}{:02X}", c(r), c(g), c(b))
}

fn rgb_to_hsl(r: f64, g: f64, b: f64) -> (f64, f64, f64) {
    let (r, g, b) = (r / 255.0, g / 255.0, b / 255.0);
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let l = (max + min) / 2.0;
    if (max - min).abs() < 1e-9 {
        return (0.0, 0.0, l);
    }
    let d = max - min;
    let s = if l > 0.5 {
        d / (2.0 - max - min)
    } else {
        d / (max + min)
    };
    let h = if (max - r).abs() < 1e-9 {
        ((g - b) / d + if g < b { 6.0 } else { 0.0 }) / 6.0
    } else if (max - g).abs() < 1e-9 {
        ((b - r) / d + 2.0) / 6.0
    } else {
        ((r - g) / d + 4.0) / 6.0
    };
    (h, s, l)
}

fn hsl_to_rgb(h: f64, s: f64, l: f64) -> (f64, f64, f64) {
    let hue = |p: f64, q: f64, mut t: f64| -> f64 {
        if t < 0.0 {
            t += 1.0;
        }
        if t > 1.0 {
            t -= 1.0;
        }
        if t < 1.0 / 6.0 {
            p + (q - p) * 6.0 * t
        } else if t < 0.5 {
            q
        } else if t < 2.0 / 3.0 {
            p + (q - p) * (2.0 / 3.0 - t) * 6.0
        } else {
            p
        }
    };
    if s <= 1e-9 {
        let v = l * 255.0;
        return (v, v, v);
    }
    let q = if l < 0.5 {
        l * (1.0 + s)
    } else {
        l + s - l * s
    };
    let p = 2.0 * l - q;
    (
        hue(p, q, h + 1.0 / 3.0) * 255.0,
        hue(p, q, h) * 255.0,
        hue(p, q, h - 1.0 / 3.0) * 255.0,
    )
}

fn apply_color_mods(hex: String, node: &XmlNode) -> String {
    apply_color_mods_with(hex, node, false)
}

/// 双色调端点的 `a:shade` 语义与通用修饰不同：Office/WPS 在**线性光**空间
/// 按 `(1 - val/100000)` 缩放（见 MS-EMF / DrawingML 双色调实现），而通用
/// `shade` 是 sRGB 直接乘。这里只服务 `a:duotone`，避免影响其他形状。
fn apply_color_mods_with(hex: String, node: &XmlNode, duotone: bool) -> String {
    let Some((mut r, mut g, mut b)) = hex_to_rgb(&hex) else {
        return hex;
    };
    for child in &node.children {
        let Some(val) = attr_f64(child, "val") else {
            continue;
        };
        let pct = (val / 100000.0).clamp(0.0, 2.0);
        match child.local() {
            "tint" => {
                // OOXML tint：val=20000/40000（20%/40%）在 Office/WPS 表格样式
                // 中表现为约 90%/80% 向白混合；旧的直接乘 pct 会暗两倍。
                let white = (1.0 - pct * 0.5).clamp(0.0, 1.0);
                r += (255.0 - r) * white;
                g += (255.0 - g) * white;
                b += (255.0 - b) * white;
            }
            "shade" => {
                if duotone {
                    let f = (1.0 - val / 100000.0).clamp(0.0, 1.0);
                    let (nr, ng, nb) = linear_scale_srgb(r, g, b, f);
                    r = nr;
                    g = ng;
                    b = nb;
                } else {
                    r *= pct;
                    g *= pct;
                    b *= pct;
                }
            }
            "lumMod" | "lumOff" => {
                let (h, s, mut l) = rgb_to_hsl(r, g, b);
                if child.local() == "lumMod" {
                    l *= pct;
                } else {
                    l += pct;
                }
                let (nr, ng, nb) = hsl_to_rgb(h, s, l.clamp(0.0, 1.0));
                r = nr;
                g = ng;
                b = nb;
            }
            "satMod" | "satOff" => {
                let (h, mut s, l) = rgb_to_hsl(r, g, b);
                if child.local() == "satMod" {
                    s *= pct;
                } else {
                    s += pct;
                }
                let (nr, ng, nb) = hsl_to_rgb(h, s.clamp(0.0, 1.0), l);
                r = nr;
                g = ng;
                b = nb;
            }
            _ => {}
        }
    }
    rgb_to_hex(r, g, b)
}

fn srgb_to_linear(v: f64) -> f64 {
    let v = v / 255.0;
    if v <= 0.04045 {
        v / 12.92
    } else {
        ((v + 0.055) / 1.055).powf(2.4)
    }
}

fn linear_to_srgb(v: f64) -> f64 {
    let v = v.clamp(0.0, 1.0);
    let s = if v <= 0.0031308 {
        v * 12.92
    } else {
        1.055 * v.powf(1.0 / 2.4) - 0.055
    };
    (s * 255.0).clamp(0.0, 255.0)
}

fn linear_scale_srgb(r: f64, g: f64, b: f64, f: f64) -> (f64, f64, f64) {
    (
        linear_to_srgb(srgb_to_linear(r) * f),
        linear_to_srgb(srgb_to_linear(g) * f),
        linear_to_srgb(srgb_to_linear(b) * f),
    )
}

fn resolve_color_node(
    node: &XmlNode,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
) -> Option<String> {
    resolve_color_node_with(node, theme, clr_map, false)
}

fn resolve_color_node_with(
    node: &XmlNode,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
    duotone: bool,
) -> Option<String> {
    let base = match node.local() {
        "srgbClr" => node.attr("val").and_then(normalize_hex),
        "schemeClr" => {
            let val = node.attr("val")?;
            let mapped = clr_map
                .get(&val.to_ascii_lowercase())
                .map(|s| s.as_str())
                .unwrap_or(val);
            theme
                .colors
                .get(mapped)
                .cloned()
                .or_else(|| theme.colors.get(val).cloned())
                .or_else(|| default_scheme_color(mapped).map(str::to_string))
        }
        "sysClr" => {
            node.attr("lastClr")
                .and_then(normalize_hex)
                .or_else(|| match node.attr("val") {
                    Some(v) if v.eq_ignore_ascii_case("windowText") => Some("#000000".into()),
                    Some(v) if v.eq_ignore_ascii_case("window") => Some("#FFFFFF".into()),
                    _ => None,
                })
        }
        "prstClr" => match node.attr("val").map(|v| v.to_ascii_lowercase()).as_deref() {
            Some("black") => Some("#000000".into()),
            Some("white") => Some("#FFFFFF".into()),
            Some("red") => Some("#FF0000".into()),
            _ => None,
        },
        _ => None,
    }?;
    let hex = apply_color_mods_with(base, node, duotone);
    let alpha = node
        .children
        .iter()
        .find(|c| c.local() == "alpha")
        .and_then(|c| attr_f64(c, "val"))
        .map(|v| (v / 100000.0).clamp(0.0, 1.0))
        .unwrap_or(1.0);
    if alpha < 0.999 && hex.len() == 7 {
        let a = (alpha * 255.0).round().clamp(0.0, 255.0) as u8;
        Some(format!("{hex}{a:02X}"))
    } else {
        Some(hex)
    }
}

fn first_color(node: &XmlNode, theme: &Theme, clr_map: &HashMap<String, String>) -> Option<String> {
    node.children
        .iter()
        .find_map(|c| resolve_color_node(c, theme, clr_map))
}

fn solid_or_gradient_color(
    parent: &XmlNode,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
) -> Option<String> {
    match parse_fill(parent, theme, clr_map) {
        Some(PptxFill::Solid { color }) => Some(color),
        // 渐变无单色等价：取首 stop 颜色（描边 / 文字色等仍只需单色）。
        Some(PptxFill::LinearGradient { stops, .. }) => stops.first().map(|s| s.color.clone()),
        None => None,
    }
}

/// 解析填充节点为 solid / 线性渐变。
///
/// - `a:solidFill` → `Solid`；
/// - `a:gradFill` → 逐 `a:gs` 取 pos（0..100000 归一 0..1）与颜色，≥2 stop 时
///   产 `LinearGradient`（`a:lin/@ang` 60000 分之一度 → 度）；
/// - `a:blipFill` / 图案 → None（不产出 fill，占位逻辑已有）。
fn parse_fill(
    parent: &XmlNode,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
) -> Option<PptxFill> {
    if let Some(sf) = parent.child("solidFill") {
        return first_color(sf, theme, clr_map).map(|color| PptxFill::Solid { color });
    }
    let gf = parent.child("gradFill")?;
    let gs_lst = gf.child("gsLst")?;
    let mut stops = Vec::new();
    for gs in gs_lst.children.iter().filter(|c| c.is("gs")) {
        let pos = attr_f64(gs, "pos").unwrap_or(0.0) / 100000.0;
        let color = first_color(gs, theme, clr_map)?;
        stops.push(PptxGradientStop {
            pos: pos.clamp(0.0, 1.0),
            color,
        });
    }
    if stops.len() < 2 {
        return None;
    }
    let angle = gf
        .child("lin")
        .and_then(|l| attr_f64(l, "ang"))
        .map(|ang| ang / 60000.0);
    Some(PptxFill::LinearGradient { stops, angle })
}

/// 解析形状填充；`gradFill` stop 不足时降级 solid 首色并记诊断。
fn parse_shape_fill(
    parent: &XmlNode,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
    ctx: &mut ShapeContext,
    shape_id: Option<String>,
) -> Option<PptxFill> {
    if parent.child("solidFill").is_some() || parent.child("gradFill").is_none() {
        return parse_fill(parent, theme, clr_map);
    }
    match parse_fill(parent, theme, clr_map) {
        Some(fill) => Some(fill),
        None => {
            let first = parent
                .child("gradFill")
                .and_then(|gf| gf.child("gsLst"))
                .and_then(|lst| lst.children.iter().find(|c| c.is("gs")))
                .and_then(|gs| first_color(gs, theme, clr_map));
            ctx.diagnose(PptxDiagnostic {
                kind: "unsupported-effect".into(),
                shape_id,
                shape_name: None,
                tag: Some("a:gradFill".into()),
                detail: "渐变 stop 不足（<2），已降级为纯色首色".into(),
            });
            first.map(|color| PptxFill::Solid { color })
        }
    }
}

fn parse_bg(root: &XmlNode, theme: &Theme, clr_map: &HashMap<String, String>) -> Option<String> {
    parse_bg_fill(root, theme, clr_map).and_then(|fill| match fill {
        PptxFill::Solid { color } => Some(color),
        PptxFill::LinearGradient { .. } => None,
    })
}

/// 背景填充：solid → `Solid`；gradFill → `LinearGradient`（stop 不足降级首色）。
fn parse_bg_fill(
    root: &XmlNode,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
) -> Option<PptxFill> {
    let c_sld = root.child("cSld")?;
    let bg = c_sld.child("bg")?;
    if let Some(bg_pr) = bg.child("bgPr") {
        if bg_pr.child("noFill").is_some() {
            return None;
        }
        if let Some(fill) = parse_fill(bg_pr, theme, clr_map) {
            return Some(fill);
        }
    }
    if let Some(bg_ref) = bg.child("bgRef") {
        return first_color(bg_ref, theme, clr_map).map(|color| PptxFill::Solid { color });
    }
    None
}

fn parse_bg_image(
    root: &XmlNode,
    rels: &HashMap<String, String>,
    parts: &PptxParts,
) -> Option<String> {
    let bg = root.child("cSld")?.child("bg")?;
    let bg_pr = bg.child("bgPr")?;
    let blip_fill = bg_pr.child("blipFill")?;
    let blip = find_desc(blip_fill, "blip")?;
    let rid = blip.attr("r:embed").or_else(|| blip.attr("embed"))?;
    let entry = rels.get(rid)?;
    let bytes = parts.media.get(entry)?;
    let mime = mime_for(entry)?;
    let data = base64::engine::general_purpose::STANDARD.encode(bytes);
    Some(format!("data:{mime};base64,{data}"))
}

fn read_override_clr_map(
    root: &XmlNode,
    base: &HashMap<String, String>,
) -> HashMap<String, String> {
    let Some(ov) = find_desc(root, "overrideClrMapping") else {
        return base.clone();
    };
    let mut map = base.clone();
    for (k, v) in &ov.attrs {
        let local = k.rsplit_once(':').map(|(_, l)| l).unwrap_or(k);
        map.insert(local.to_ascii_lowercase(), v.to_ascii_lowercase());
    }
    map
}

// ── 关系 / 路径 ─────────────────────────────────────────────

#[derive(Debug, Clone)]
struct Rel {
    id: String,
    kind: String,
    target: String,
    external: bool,
}

fn parse_rels(xml: &str) -> Vec<Rel> {
    let Some(root) = parse_xml(xml) else {
        return Vec::new();
    };
    root.children_named("Relationship")
        .filter_map(|node| {
            Some(Rel {
                id: node.attr("Id")?.to_string(),
                kind: node.attr("Type")?.to_string(),
                target: node.attr("Target")?.to_string(),
                external: node
                    .attr("TargetMode")
                    .map(|v| v.eq_ignore_ascii_case("External"))
                    .unwrap_or(false),
            })
        })
        .collect()
}

fn rels_name_for(entry: &str) -> String {
    let (dir, file) = entry.rsplit_once('/').unwrap_or(("", entry));
    format!("{dir}/_rels/{file}.rels")
}

fn resolve_rel(entry: &str, target: &str) -> Option<String> {
    let target = target.trim().replace('\\', "/");
    if target.starts_with('/') {
        return Some(target.trim_start_matches('/').to_string());
    }
    let base_dir = entry.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
    let mut stack: Vec<&str> = base_dir.split('/').filter(|s| !s.is_empty()).collect();
    for part in target.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                stack.pop()?;
            }
            p => stack.push(p),
        }
    }
    Some(stack.join("/"))
}

// ── 单位 / 变换 / 几何 ─────────────────────────────────────

/// 组变换累积：把子坐标系（`chOff`/`chExt` 定义的组内坐标）映射到幻灯片坐标。
///
/// 用 2×3 仿射矩阵 `([a b c] [d e f])` 表示 `x' = a*x + b*y + c`、`y' = d*x + e*y + f`，
/// 覆盖平移 / 缩放 / 旋转 / 翻转。恒等变换为 `a=e=1, b=c=d=f=0`，与旧字段
/// `sx=1, sy=1, ox=0, oy=0` 等价，因此 rot=0 / 无翻转时行为字节一致。
/// `rot` 为累积旋转角（度，顺时针、y 向下），供子形状旋转角叠加后归一化。
#[derive(Debug, Clone, Copy)]
struct Map {
    a: f64,
    b: f64,
    c: f64,
    d: f64,
    e: f64,
    f: f64,
    rot: f64,
}

/// 形状放置结果：左上角坐标、尺寸（缩放取模长，恒正）与累积旋转角。
struct Placement {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    rotation: f64,
}

impl Map {
    fn identity() -> Self {
        Self {
            a: 1.0,
            b: 0.0,
            c: 0.0,
            d: 0.0,
            e: 1.0,
            f: 0.0,
            rot: 0.0,
        }
    }

    /// 兼容旧调用：仅平移 + 等比缩放（无旋转 / 翻转）。
    fn apply(&self, x: f64, y: f64) -> (f64, f64) {
        (self.a * x + self.b * y + self.c, self.d * x + self.e * y + self.f)
    }

    fn sx(&self) -> f64 {
        self.a
    }

    fn sy(&self) -> f64 {
        self.e
    }

    fn ox(&self) -> f64 {
        self.c
    }

    fn oy(&self) -> f64 {
        self.f
    }

    /// 缩放模长（旋转不影响尺寸，取列向量长度）。
    fn scale_x(&self) -> f64 {
        self.a.hypot(self.d)
    }

    fn scale_y(&self) -> f64 {
        self.b.hypot(self.e)
    }

    /// 右乘子变换：`self ∘ child`（先 child，后 self），用于组嵌套合成。
    fn then(&self, child: &Map) -> Map {
        Map {
            a: self.a * child.a + self.b * child.d,
            b: self.a * child.b + self.b * child.e,
            c: self.a * child.c + self.b * child.f + self.c,
            d: self.d * child.a + self.e * child.d,
            e: self.d * child.b + self.e * child.e,
            f: self.d * child.c + self.e * child.f + self.f,
            rot: self.rot + child.rot,
        }
    }

    /// 把形状矩形（子坐标系下的 off/ext）映射到幻灯片坐标。
    ///
    /// 用矩形中心经完整变换求中心，再按缩放模长还原 `x = cx - w/2`、`y = cy - h/2`；
    /// 旋转角为累积角归一化到 `[0, 360)`。这样 90°/270° 旋转时长宽互换、
    /// 中心位置正确，且前端「绕形状中心旋转」的渲染方式与之一致。
    fn place(&self, x: f64, y: f64, w: f64, h: f64) -> Placement {
        let cx = x + w / 2.0;
        let cy = y + h / 2.0;
        let (pcx, pcy) = self.apply(cx, cy);
        let sw = w * self.scale_x();
        let sh = h * self.scale_y();
        Placement {
            x: pcx - sw / 2.0,
            y: pcy - sh / 2.0,
            w: sw,
            h: sh,
            rotation: normalize_deg(self.rot),
        }
    }
}

/// 角度归一化到 `[0, 360)`。
fn normalize_deg(deg: f64) -> f64 {
    let mut d = deg % 360.0;
    if d < 0.0 {
        d += 360.0;
    }
    d
}

/// 绕中心 `(cx, cy)` 顺时针旋转（y 向下）的仿射变换：
/// `x' = cos·(x-cx) - sin·(y-cy) + cx`，`y' = sin·(x-cx) + cos·(y-cy) + cy`。
fn rotation_map(deg: f64, cx: f64, cy: f64) -> Map {
    let rad = deg.to_radians();
    let cos = rad.cos();
    let sin = rad.sin();
    Map {
        a: cos,
        b: -sin,
        c: cx - cos * cx + sin * cy,
        d: sin,
        e: cos,
        f: cy - sin * cx - cos * cy,
        rot: deg,
    }
}

/// 绕中心 `(cx, cy)` 的水平 / 垂直镜像（翻转后线速度方向取反，保证行列式为正）。
fn flip_map(flip_h: bool, flip_v: bool, cx: f64, cy: f64) -> Map {
    let kx = if flip_h { -1.0 } else { 1.0 };
    let ky = if flip_v { -1.0 } else { 1.0 };
    Map {
        a: kx,
        b: 0.0,
        c: cx - kx * cx,
        d: 0.0,
        e: ky,
        f: cy - ky * cy,
        rot: 0.0,
    }
}

/// 由组 `xfrm`（`off`/`ext` 与子坐标系 `chOff`/`chExt`）与父变换合成子变换。
///
/// 子坐标 → 组盒：`u = (x - chOff.x) * (ext.cx / chExt.cx)`、`v` 同理（缩放对齐），
/// 再 `+ off` 得到组盒坐标；随后绕组盒中心 `(off + ext/2)` 顺时针旋转 `rot`，
/// 再按 `flipH`/`flipV` 关于组盒中心镜像；最后套用父（祖先）变换。
/// 祖先变换自身可能含旋转 / 缩放 / 翻转，由 `then` 统一合成，嵌套因此正确。
fn group_child_map(outer: &Map, g: &Xfrm, ch_off: (f64, f64), ch_ext: (f64, f64)) -> Map {
    let cw = ch_ext.0;
    let ch = ch_ext.1;
    if !(cw.abs() > 1e-6 && ch.abs() > 1e-6) {
        return *outer;
    }
    let sx = g.w / cw;
    let sy = g.h / ch;
    // 子坐标 → 组盒：缩放后平移到 off。
    let local = Map {
        a: sx,
        b: 0.0,
        c: g.x - ch_off.0 * sx,
        d: 0.0,
        e: sy,
        f: g.y - ch_off.1 * sy,
        rot: 0.0,
    };
    let cx = g.x + g.w / 2.0;
    let cy = g.y + g.h / 2.0;
    let mut m = local;
    if let Some(rot) = g.rot {
        if (rot % 360.0).abs() > 1e-9 {
            m = rotation_map(rot, cx, cy).then(&m);
        }
    }
    if g.flip_h || g.flip_v {
        m = flip_map(g.flip_h, g.flip_v, cx, cy).then(&m);
    }
    outer.then(&m)
}

#[derive(Debug, Clone, Default)]
struct Xfrm {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    rot: Option<f64>,
    flip_h: bool,
    flip_v: bool,
}

/// 解析 `prstGeom/avLst` 的全部 guide（`gd@name` + `fmla="val N"`）为调整值表。
/// 空表 / 无 avLst 返回 None；非 `val ` 前缀的公式（如 `adj+1`）跳过。
fn parse_adjust(sp_pr: &XmlNode) -> Option<std::collections::BTreeMap<String, f64>> {
    let av = sp_pr.child("prstGeom")?.child("avLst")?;
    let mut map = std::collections::BTreeMap::new();
    for gd in av.children_named("gd") {
        // 个别 guide 缺 name / fmla：跳过该条而非否定整张表。
        let Some(name) = gd.attr("name") else {
            continue;
        };
        let Some(fmla) = gd.attr("fmla") else {
            continue;
        };
        if let Some(raw) = fmla.trim().strip_prefix("val ") {
            if let Ok(v) = raw.trim().parse::<f64>() {
                map.insert(name.to_string(), v);
            }
        }
    }
    if map.is_empty() {
        None
    } else {
        Some(map)
    }
}

fn parse_xfrm(node: &XmlNode) -> Option<Xfrm> {
    let off = node.child("off")?;
    let ext = node.child("ext")?;
    Some(Xfrm {
        x: attr_f64(off, "x").unwrap_or(0.0),
        y: attr_f64(off, "y").unwrap_or(0.0),
        w: attr_f64(ext, "cx").unwrap_or(0.0),
        h: attr_f64(ext, "cy").unwrap_or(0.0),
        rot: attr_f64(node, "rot").map(|v| v / 60000.0),
        flip_h: attr_bool(node, "flipH"),
        flip_v: attr_bool(node, "flipV"),
    })
}

#[derive(Debug, Clone, Default)]
struct PlaceholderEntry {
    xfrm: Option<Xfrm>,
    size: Option<f64>,
    color: Option<String>,
}

type PlaceholderMap = HashMap<String, PlaceholderEntry>;

fn placeholder_keys(ph: &XmlNode) -> Vec<String> {
    let mut keys = Vec::new();
    if let (Some(t), Some(i)) = (ph.attr("type"), ph.attr("idx")) {
        keys.push(format!("t:{}:i:{}", t.to_ascii_lowercase(), i));
    }
    if let Some(i) = ph.attr("idx") {
        keys.push(format!("i:{i}"));
    }
    if let Some(t) = ph.attr("type") {
        keys.push(format!("t:{}", t.to_ascii_lowercase()));
    }
    if keys.is_empty() {
        keys.push("t:body".to_string());
    }
    keys
}

fn register_placeholder(
    map: &mut PlaceholderMap,
    ph: &XmlNode,
    xfrm: Option<Xfrm>,
    size: Option<f64>,
    color: Option<String>,
) {
    for key in placeholder_keys(ph) {
        let entry = map.entry(key).or_default();
        if xfrm.is_some() {
            entry.xfrm = xfrm.clone();
        }
        if size.is_some() {
            entry.size = size;
        }
        if color.is_some() {
            entry.color = color.clone();
        }
    }
}

fn lookup_placeholder<'a>(map: &'a PlaceholderMap, ph: &XmlNode) -> Option<&'a PlaceholderEntry> {
    placeholder_keys(ph).iter().find_map(|k| map.get(k))
}

fn find_ph(node: &XmlNode) -> Option<&XmlNode> {
    node.child("nvSpPr")
        .and_then(|nv| nv.child("nvPr"))
        .and_then(|pr| pr.child("ph"))
        .or_else(|| {
            node.child("nvPicPr")
                .and_then(|nv| nv.child("nvPr"))
                .and_then(|pr| pr.child("ph"))
        })
}

fn first_def_rpr_size(node: &XmlNode) -> Option<f64> {
    let lst = node.child("lstStyle")?;
    let lvl = lst.child("lvl1pPr").or_else(|| find_desc(lst, "lvl1pPr"))?;
    let def = lvl.child("defRPr").or_else(|| find_desc(lvl, "defRPr"))?;
    attr_f64(def, "sz").map(|v| v / 100.0)
}

fn style_lvl1_size(style_node: &XmlNode) -> Option<f64> {
    let lvl = style_node
        .child("lvl1pPr")
        .or_else(|| find_desc(style_node, "lvl1pPr"))?;
    let def = lvl.child("defRPr").or_else(|| find_desc(lvl, "defRPr"))?;
    attr_f64(def, "sz").map(|v| v / 100.0)
}

fn style_lvl1_color(
    style_node: &XmlNode,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
) -> Option<String> {
    let lvl = style_node
        .child("lvl1pPr")
        .or_else(|| find_desc(style_node, "lvl1pPr"))?;
    let def = lvl.child("defRPr").or_else(|| find_desc(lvl, "defRPr"))?;
    solid_or_gradient_color(def, theme, clr_map)
}

fn lst_style_lvl1_color(
    node: &XmlNode,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
) -> Option<String> {
    let lst = node.child("lstStyle")?;
    let lvl = lst.child("lvl1pPr").or_else(|| find_desc(lst, "lvl1pPr"))?;
    let def = lvl.child("defRPr").or_else(|| find_desc(lvl, "defRPr"))?;
    solid_or_gradient_color(def, theme, clr_map)
}

// ── 文本解析 ────────────────────────────────────────────────

#[derive(Debug, Clone)]
struct TextDefaults {
    size: f64,
    color: Option<String>,
    align: Option<String>,
}

fn map_align(raw: &str) -> Option<String> {
    match raw.to_ascii_lowercase().as_str() {
        "l" | "left" => Some("left".into()),
        "ctr" | "center" => Some("center".into()),
        "r" | "right" => Some("right".into()),
        "just" | "dist" | "justify" => Some("justify".into()),
        _ => None,
    }
}

fn parse_bullet(ppr: Option<&XmlNode>) -> Option<String> {
    let ppr = ppr?;
    if ppr.child("buNone").is_some() {
        return None;
    }
    if let Some(ch) = ppr.child("buChar") {
        let raw = ch.attr("char").unwrap_or("•");
        let font = ppr
            .child("buFont")
            .and_then(|f| f.attr("typeface"))
            .unwrap_or("")
            .to_ascii_lowercase();
        // Wingdings/Webdings/Symbol 的私有区字符直接落到系统字体会变豆腐块；
        // 默认项目符号在视觉上就是实心圆点，统一映射为 Unicode bullet。
        if font.contains("wingdings")
            || font.contains("webdings")
            || font.contains("symbol")
            || raw.chars().any(|c| (c as u32) >= 0xE000)
        {
            return Some("●".to_string());
        }
        return Some(raw.to_string());
    }
    if ppr.child("buAutoNum").is_some() {
        return Some("●".to_string());
    }
    None
}

fn parse_run(
    node: &XmlNode,
    defaults: &TextDefaults,
    end_size: Option<f64>,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
) -> Option<PptxRun> {
    let rpr = node.child("rPr");
    let text = find_desc(node, "t")
        .map(|t| t.full_text())
        .unwrap_or_default();
    if text.is_empty() {
        return None;
    }
    let size = rpr
        .and_then(|r| attr_f64(r, "sz"))
        .map(|v| v / 100.0)
        .or(end_size)
        .or(Some(defaults.size));
    let color = rpr
        .and_then(|r| r.child("solidFill"))
        .and_then(|sf| first_color(sf, theme, clr_map))
        .or_else(|| {
            rpr.and_then(|r| r.child("gradFill"))
                .and_then(|gf| find_desc(gf, "gs"))
                .and_then(|gs| first_color(gs, theme, clr_map))
        })
        .or_else(|| defaults.color.clone());
    Some(PptxRun {
        text,
        size,
        bold: rpr.map(|r| attr_bool(r, "b")).unwrap_or(false),
        italic: rpr.map(|r| attr_bool(r, "i")).unwrap_or(false),
        underline: rpr
            .and_then(|r| r.attr("u"))
            .map(|v| !v.eq_ignore_ascii_case("none"))
            .unwrap_or(false),
        color,
        letter_spacing: rpr.and_then(|r| attr_f64(r, "spc")).map(|v| v / 100.0),
    })
}

fn parse_paragraphs(
    tx_body: &XmlNode,
    defaults: &TextDefaults,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
) -> Vec<PptxParagraph> {
    let mut out = Vec::new();
    for p in tx_body.children_named("p") {
        let ppr = p.child("pPr");
        let align = ppr
            .and_then(|pr| pr.attr("algn"))
            .and_then(map_align)
            .or_else(|| defaults.align.clone());
        let bullet = parse_bullet(ppr);
        let space_before = ppr
            .and_then(|pr| pr.child("spcBef"))
            .and_then(|sp| sp.child("spcPts"))
            .and_then(|pts| attr_f64(pts, "val"))
            .map(|v| v / 100.0);
        let space_after = ppr
            .and_then(|pr| pr.child("spcAft"))
            .and_then(|sp| sp.child("spcPts"))
            .and_then(|pts| attr_f64(pts, "val"))
            .map(|v| v / 100.0);
        let line_spacing = ppr
            .and_then(|pr| pr.child("lnSpc"))
            .and_then(|ln| ln.child("spcPct"))
            .and_then(|pct| attr_f64(pct, "val"))
            .map(|v| v / 100000.0);
        let line_spacing_pt = ppr
            .and_then(|pr| pr.child("lnSpc"))
            .and_then(|ln| ln.child("spcPts"))
            .and_then(|pts| attr_f64(pts, "val"))
            .map(|v| v / 100.0);
        let margin_left = ppr.and_then(|pr| attr_f64(pr, "marL"));
        let indent = ppr.and_then(|pr| attr_f64(pr, "indent"));
        let tabs: Vec<f64> = ppr
            .and_then(|pr| pr.child("tabLst"))
            .map(|tl| {
                tl.children_named("tab")
                    .filter_map(|t| attr_f64(t, "pos"))
                    .collect()
            })
            .unwrap_or_default();
        let end_size = p
            .child("endParaRPr")
            .and_then(|r| attr_f64(r, "sz"))
            .map(|v| v / 100.0);
        let mut runs = Vec::new();
        for child in &p.children {
            match child.local() {
                "r" | "fld" => {
                    if let Some(run) = parse_run(child, defaults, end_size, theme, clr_map) {
                        runs.push(run);
                    }
                }
                "br" => runs.push(PptxRun {
                    text: "\n".into(),
                    size: end_size.or(Some(defaults.size)),
                    bold: false,
                    italic: false,
                    underline: false,
                    color: defaults.color.clone(),
                    letter_spacing: None,
                }),
                _ => {}
            }
        }
        if runs.is_empty()
            && bullet.is_none()
            && space_before.is_none()
            && space_after.is_none()
            && line_spacing.is_none()
            && line_spacing_pt.is_none()
            && end_size.is_none()
        {
            continue;
        }
        out.push(PptxParagraph {
            runs,
            align,
            bullet,
            space_before,
            space_after,
            line_spacing,
            line_spacing_pt,
            margin_left,
            indent,
            tabs,
            end_size,
        });
    }
    out
}

/// `a:txBody` 的文本容器属性 + 段落，供 `p:sp` / `dsp:sp` 共用。
struct TextProps {
    paragraphs: Vec<PptxParagraph>,
    anchor: Option<String>,
    padding: Option<[f64; 4]>,
    no_wrap: bool,
    vert: Option<String>,
    autofit: Option<String>,
    font_scale: Option<f64>,
    ln_spc_reduction: Option<f64>,
}

fn parse_text_props(
    node: &XmlNode,
    ctx: &ShapeContext,
    ph_type: Option<&str>,
    ph_size: Option<f64>,
    ph_color: Option<String>,
) -> TextProps {
    let tx_body = node.child("txBody");
    let body_pr = tx_body.and_then(|tb| tb.child("bodyPr"));
    let anchor =
        body_pr
            .and_then(|bp| bp.attr("anchor"))
            .map(|a| match a.to_ascii_lowercase().as_str() {
                "b" | "bottom" => "bottom".to_string(),
                "ctr" | "center" | "middle" => "middle".to_string(),
                _ => "top".to_string(),
            });
    let padding = body_pr.map(|bp| {
        [
            attr_f64(bp, "tIns").unwrap_or(45720.0),
            attr_f64(bp, "rIns").unwrap_or(91440.0),
            attr_f64(bp, "bIns").unwrap_or(45720.0),
            attr_f64(bp, "lIns").unwrap_or(91440.0),
        ]
    });
    let no_wrap = body_pr
        .and_then(|bp| bp.attr("wrap"))
        .map(|w| w.eq_ignore_ascii_case("none"))
        .unwrap_or(false);
    let vert = body_pr
        .and_then(|bp| bp.attr("vert"))
        .filter(|v| !v.eq_ignore_ascii_case("horz"))
        .map(|v| v.to_string());
    // normAutofit：fontScale / lnSpcReduction 单位是百分比 × 1000（62500 → 62.5%）。
    // spAutoFit（按形状调整）与 noAutofit 无 fontScale，前端按 norm 二分收缩处理。
    let (autofit, font_scale, ln_spc_reduction) =
        match body_pr.and_then(|bp| bp.child("normAutofit")) {
            Some(na) => (
                Some("norm".to_string()),
                attr_f64(na, "fontScale").map(|v| v / 1000.0),
                attr_f64(na, "lnSpcReduction").map(|v| v / 1000.0),
            ),
            None if body_pr.and_then(|bp| bp.child("spAutoFit")).is_some() => {
                (Some("sp".to_string()), None, None)
            }
            None if body_pr.and_then(|bp| bp.child("noAutofit")).is_some() => {
                (Some("none".to_string()), None, None)
            }
            None => (None, None, None),
        };

    let own_size = tx_body.and_then(first_def_rpr_size);
    let fallback_size = match ph_type {
        Some("title") | Some("ctrtitle") => ctx.master_title_size,
        Some("body") | Some("subtitle") | Some("obj") => ctx.master_body_size,
        _ => ctx.master_other_size,
    };
    let base_size = own_size.or(ph_size).unwrap_or(fallback_size).max(1.0);
    let font_color = shape_style_color(node, "fontRef", ctx.theme, ctx.clr_map)
        .or_else(|| tx_body.and_then(|tb| lst_style_lvl1_color(tb, ctx.theme, ctx.clr_map)))
        .or(ph_color)
        .or_else(|| match ph_type {
            Some("title") | Some("ctrtitle") => ctx.master_title_color.clone(),
            Some("body") | Some("subtitle") | Some("obj") => ctx.master_body_color.clone(),
            _ => ctx.master_other_color.clone(),
        });
    let align = body_pr.and_then(|bp| bp.attr("algn")).and_then(map_align);
    let defaults = TextDefaults {
        size: base_size,
        color: font_color,
        align,
    };
    let paragraphs = tx_body
        .map(|tb| parse_paragraphs(tb, &defaults, ctx.theme, ctx.clr_map))
        .unwrap_or_default();
    TextProps {
        paragraphs,
        anchor,
        padding,
        no_wrap,
        vert,
        autofit,
        font_scale,
        ln_spc_reduction,
    }
}

// ── 形状 / 图片 / 表格 / 组合 ──────────────────────────────

struct ShapeContext<'a> {
    theme: &'a Theme,
    clr_map: &'a HashMap<String, String>,
    rels: &'a HashMap<String, String>,
    links: &'a LinkMap,
    parts: &'a PptxParts,
    placeholders: &'a PlaceholderMap,
    master_title_size: f64,
    master_body_size: f64,
    master_other_size: f64,
    master_title_color: Option<String>,
    master_body_color: Option<String>,
    master_other_color: Option<String>,
    accent: Option<String>,
    diagnostics: &'a mut Vec<PptxDiagnostic>,
}

impl ShapeContext<'_> {
    fn diagnose(&mut self, diagnostic: PptxDiagnostic) {
        let already = self.diagnostics.iter().any(|d| {
            d.kind == diagnostic.kind
                && d.shape_id == diagnostic.shape_id
                && d.shape_name == diagnostic.shape_name
                && d.tag == diagnostic.tag
                && d.detail == diagnostic.detail
        });
        if !already {
            self.diagnostics.push(diagnostic);
        }
    }

    /// 在 `cNvPr` 所在位置记诊断：自动填 `shape_id` / `shape_name`。
    fn diagnose_at(
        &mut self,
        kind: &str,
        c_nv_pr: Option<&XmlNode>,
        tag: Option<&str>,
        detail: String,
    ) {
        self.diagnose(PptxDiagnostic {
            kind: kind.into(),
            shape_id: ShapeContext::shape_id_str(c_nv_pr),
            shape_name: ShapeContext::shape_name(c_nv_pr),
            tag: tag.map(|t| t.to_string()),
            detail,
        });
    }

    fn shape_id_str(c_nv_pr: Option<&XmlNode>) -> Option<String> {
        c_nv_pr.and_then(|c| c.attr("id")).map(|s| s.to_string())
    }

    fn shape_name(c_nv_pr: Option<&XmlNode>) -> Option<String> {
        c_nv_pr.and_then(|c| c.attr("name")).map(|s| s.to_string())
    }
}

fn shape_style_color(
    node: &XmlNode,
    ref_name: &str,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
) -> Option<String> {
    let style = node.child("style")?;
    let reference = style.child(ref_name)?;
    if ref_name == "fontRef" {
        let idx = reference.attr("idx").unwrap_or("").to_ascii_lowercase();
        if idx == "0" || idx == "none" {
            return None;
        }
        return first_color(reference, theme, clr_map);
    }
    let idx = attr_f64(reference, "idx").unwrap_or(0.0);
    if idx <= 0.0 {
        return None;
    }
    first_color(reference, theme, clr_map)
}

/// 解析形状自身的 `a:hlinkClick`（动作 + 目标）与嵌入媒体引用。
fn shape_link_and_media(
    c_nv_pr: Option<&XmlNode>,
    nv_pr: Option<&XmlNode>,
    links: &LinkMap,
) -> (
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
) {
    let mut href = None;
    let mut link_action = None;
    if let Some(hl) = c_nv_pr.and_then(|c| c.child("hlinkClick")) {
        link_action = hl.attr("action").map(|s| s.to_string());
        let rid = hl.attr("r:id").or_else(|| hl.attr("id"));
        if let Some(rid) = rid {
            if let Some((kind, target, external)) = links.get(rid) {
                // 外部链接保留原始相对路径；包内关系解析为 zip 条目。
                if *external || kind.ends_with("/hyperlink") {
                    if !target.is_empty() {
                        href = Some(target.clone());
                    }
                } else if !target.is_empty() {
                    href = Some(target.clone());
                }
            }
        }
    }
    let mut media_entry = None;
    let mut media_kind = None;
    let media_attr = nv_pr.and_then(|nv| {
        nv.child("videoFile")
            .and_then(|v| v.attr("r:link").or_else(|| v.attr("link")))
            .map(|rid| (rid.to_string(), "video"))
            .or_else(|| {
                nv.child("audioFile")
                    .and_then(|a| a.attr("r:link").or_else(|| a.attr("link")))
                    .map(|rid| (rid.to_string(), "audio"))
            })
            .or_else(|| {
                // 某些版本把媒体 rel 挂在 p14:media 的 r:embed 上。
                find_desc(nv, "media").and_then(|m| {
                    m.attr("r:embed")
                        .or_else(|| m.attr("r:link"))
                        .map(|rid| (rid.to_string(), "video"))
                })
            })
    });
    if let Some((rid, kind)) = media_attr {
        if let Some((rel_kind, target, external)) = links.get(&rid) {
            if !*external && target.starts_with("ppt/media/") {
                media_entry = Some(target.clone());
            }
            media_kind = Some(
                if rel_kind.ends_with("/audio") || kind == "audio" {
                    "audio"
                } else {
                    "video"
                }
                .to_string(),
            );
            if href.is_none() && *external {
                href = Some(target.clone());
            }
        }
    }
    (href, link_action, media_entry, media_kind)
}

/// 解析表格单元格某一边框节点（`a:lnL` 等）。
fn parse_cell_border_edge(
    node: &XmlNode,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
) -> PptxBorderEdge {
    if node.child("noFill").is_some() {
        return PptxBorderEdge {
            width: 0.0,
            color: None,
            style: None,
            none: true,
        };
    }
    let width = attr_f64(node, "w").unwrap_or(12700.0);
    let color = solid_or_gradient_color(node, theme, clr_map);
    let style = node
        .child("prstDash")
        .and_then(|d| d.attr("val"))
        .map(|v| match v.to_ascii_lowercase().as_str() {
            "dash" | "sysdash" | "lgdash" => "dashed",
            "dot" | "sysdot" => "dotted",
            "dashdot" | "sysdashdot" | "lgdashdot" => "dashed",
            _ => "solid",
        })
        .map(|s| s.to_string());
    let none = color.is_none();
    PptxBorderEdge {
        width,
        color,
        style,
        none,
    }
}

/// 解析形状外阴影；命中 glow / reflection / pattFill 等不支持效果时返回
/// （None, Some(效果名)），由调用方记 diagnostic；outerShdw / innerShdw 正常解析。
fn parse_shadow(
    sp_pr: &XmlNode,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
) -> (Option<PptxShadow>, Option<String>) {
    let Some(effect) = sp_pr.child("effectLst") else {
        return (None, None);
    };
    let unsupported = effect.children.iter().find_map(|c| match c.local() {
        "glow" => Some("glow"),
        "reflection" => Some("reflection"),
        "pattFill" => Some("pattFill"),
        _ => None,
    });
    if unsupported.is_some() {
        return (None, unsupported.map(|s| s.to_string()));
    }
    let Some(shdw) = effect
        .children
        .iter()
        .find(|c| matches!(c.local(), "outerShdw" | "innerShdw"))
    else {
        return (None, None);
    };
    let blur = attr_f64(shdw, "blurRad").unwrap_or(0.0);
    let dist = attr_f64(shdw, "dist").unwrap_or(0.0);
    let dir = attr_f64(shdw, "dir").unwrap_or(0.0) / 60000.0;
    let color = first_color(shdw, theme, clr_map).unwrap_or_else(|| "#00000080".to_string());
    (
        Some(PptxShadow {
            blur,
            dist,
            dir,
            color,
        }),
        None,
    )
}

fn path_num(value: f64) -> String {
    if (value - value.round()).abs() < 1e-6 {
        format!("{:.0}", value.round())
    } else {
        let text = format!("{value:.3}");
        text.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

fn parse_custom_path(sp_pr: &XmlNode) -> Option<(String, f64, f64)> {
    let cg = sp_pr.child("custGeom")?;
    let path_lst = find_desc(cg, "pathLst")?;
    let mut d = String::new();
    let mut pw = 1.0f64;
    let mut ph = 1.0f64;
    for path in path_lst.children_named("path") {
        pw = attr_f64(path, "w").unwrap_or(pw).max(1.0);
        ph = attr_f64(path, "h").unwrap_or(ph).max(1.0);
        for cmd in &path.children {
            let pts: Vec<(f64, f64)> = cmd
                .children_named("pt")
                .filter_map(|pt| Some((attr_f64(pt, "x")?, attr_f64(pt, "y")?)))
                .collect();
            let local = cmd.local();
            match local {
                "moveTo" | "lnTo" if !pts.is_empty() => {
                    let (x, y) = pts[0];
                    d.push_str(if local == "moveTo" { "M" } else { "L" });
                    d.push_str(&path_num(x));
                    d.push(' ');
                    d.push_str(&path_num(y));
                    d.push(' ');
                }
                "cubicBezTo" if pts.len() >= 3 => {
                    d.push('C');
                    for (i, (x, y)) in pts.iter().take(3).enumerate() {
                        if i > 0 {
                            d.push(' ');
                        }
                        d.push_str(&path_num(*x));
                        d.push(' ');
                        d.push_str(&path_num(*y));
                    }
                    d.push(' ');
                }
                "quadBezTo" if pts.len() >= 2 => {
                    d.push('Q');
                    for (i, (x, y)) in pts.iter().take(2).enumerate() {
                        if i > 0 {
                            d.push(' ');
                        }
                        d.push_str(&path_num(*x));
                        d.push(' ');
                        d.push_str(&path_num(*y));
                    }
                    d.push(' ');
                }
                "close" => d.push_str("Z "),
                _ => {}
            }
        }
    }
    let d = d.trim().to_string();
    if d.is_empty() {
        None
    } else {
        Some((d, pw, ph))
    }
}

fn parse_line_end(ln: Option<&XmlNode>, name: &str) -> Option<String> {
    ln.and_then(|l| l.child(name))
        .and_then(|e| e.attr("type"))
        .filter(|t| !t.eq_ignore_ascii_case("none") && !t.is_empty())
        .map(|t| t.to_string())
}

fn parse_dash(ln: Option<&XmlNode>) -> Option<String> {
    let val = ln
        .and_then(|l| l.child("prstDash"))
        .and_then(|d| d.attr("val"))?
        .trim();
    if val.is_empty() || val.eq_ignore_ascii_case("solid") {
        None
    } else {
        Some(val.to_string())
    }
}

fn shape_id_of(c_nv_pr: Option<&XmlNode>) -> Option<String> {
    c_nv_pr
        .and_then(|c| c.attr("id"))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// 前端可渲染的预设几何集合：与前端共享 `src/lib/pptxPresetGeometries.json`
/// （pptx-element-coverage 起后端不再维护硬编码清单，改读共享契约）。
static KNOWN_PRESET_GEOMETRIES: std::sync::OnceLock<std::collections::HashSet<String>> =
    std::sync::OnceLock::new();

fn known_preset_geometries() -> &'static std::collections::HashSet<String> {
    KNOWN_PRESET_GEOMETRIES.get_or_init(|| {
        let raw = include_str!("../../src/lib/pptxPresetGeometries.json");
        serde_json::from_str::<Vec<String>>(raw)
            .map(|list| list.into_iter().map(|s| s.to_ascii_lowercase()).collect())
            .unwrap_or_default()
    })
}

fn is_known_preset_geometry(prst: &str) -> bool {
    known_preset_geometries().contains(prst.trim().to_ascii_lowercase().as_str())
}

/// 真连线预设：`line` / `straightConnector1` / `bentConnector2..5` / `curvedConnector2..5`。
/// `flowChartConnector` / `flowChartOffPageConnector` 名字含 "connector" 却是形状，不在此列。
fn is_line_or_connector_preset(prst: &str) -> bool {
    let p = prst.trim().to_ascii_lowercase();
    if p == "line" || p == "straightconnector1" {
        return true;
    }
    ["bentconnector", "curvedconnector"]
        .iter()
        .any(|prefix| matches!(p.strip_prefix(prefix), Some(n) if ("2"..="5").contains(&n)))
}

fn parse_sp_shape(
    node: &XmlNode,
    map: Map,
    ctx: &mut ShapeContext,
    static_shape: bool,
    group_fill: Option<&PptxFill>,
) -> Option<PptxShape> {
    if static_shape && find_ph(node).is_some() {
        return None;
    }
    parse_sp_shape_inner(node, map, ctx, group_fill)
}

/// `p:sp` 与 `dsp:sp`（SmartArt 预渲染绘图）共用形状解析：局部名一致，
/// 差别只在调用方给定的 `map`（dsp 由 graphicFrame 盒换算）。
fn parse_sp_shape_inner(
    node: &XmlNode,
    map: Map,
    ctx: &mut ShapeContext,
    group_fill: Option<&PptxFill>,
) -> Option<PptxShape> {
    let sp_pr = node.child("spPr")?;
    let own_xfrm = sp_pr.child("xfrm").and_then(parse_xfrm);
    let ph = find_ph(node);
    let mut ph_xfrm = None;
    let mut ph_size = None;
    let mut ph_color = None;
    let mut ph_type: Option<String> = None;
    if let Some(ph) = ph {
        if let Some(entry) = lookup_placeholder(ctx.placeholders, ph) {
            ph_xfrm = entry.xfrm.clone();
            ph_size = entry.size;
            ph_color = entry.color.clone();
        }
        ph_type = Some(ph.attr("type").unwrap_or("body").to_ascii_lowercase());
    }
    let xfrm = own_xfrm.or(ph_xfrm)?;
    let placed = map.place(xfrm.x, xfrm.y, xfrm.w, xfrm.h);
    let (x, y) = (placed.x, placed.y);
    let (w, h) = (placed.w, placed.h);
    // 子形状自身旋转叠加组累积旋转；无旋转的组（map.rot=0）保持原值。
    let rotation = normalize_deg(placed.rotation + xfrm.rot.unwrap_or(0.0));
    if w <= 0.0 || h <= 0.0 {
        return None;
    }

    let c_nv_pr_early = node.child("nvSpPr").and_then(|nv| nv.child("cNvPr"));
    let shape_id_early = ShapeContext::shape_id_str(c_nv_pr_early);
    let mut fill = if sp_pr.child("noFill").is_some() {
        None
    } else if sp_pr.child("grpFill").is_some() {
        group_fill.cloned()
    } else {
        parse_shape_fill(sp_pr, ctx.theme, ctx.clr_map, ctx, shape_id_early.clone())
    };
    if fill.is_none() && sp_pr.child("noFill").is_none() && sp_pr.child("grpFill").is_none() {
        fill = shape_style_color(node, "fillRef", ctx.theme, ctx.clr_map)
            .map(|color| PptxFill::Solid { color });
    }

    let ln = sp_pr.child("ln");
    let mut stroke = None;
    let mut stroke_width = None;
    if let Some(ln) = ln {
        if ln.child("noFill").is_none() {
            stroke = solid_or_gradient_color(ln, ctx.theme, ctx.clr_map);
            stroke_width = attr_f64(ln, "w");
        }
    }
    if stroke.is_none() && ln.and_then(|l| l.child("noFill")).is_none() {
        stroke = shape_style_color(node, "lnRef", ctx.theme, ctx.clr_map);
    }

    let geom = sp_pr
        .child("prstGeom")
        .and_then(|g| g.attr("prst"))
        .map(|s| s.to_string());
    if let Some(geom_name) = geom.as_deref() {
        if !is_known_preset_geometry(geom_name) {
            let c_nv_pr = node.child("nvSpPr").and_then(|nv| nv.child("cNvPr"));
            ctx.diagnose_at(
                "unsupported-geometry",
                c_nv_pr,
                Some("a:prstGeom"),
                format!("不支持的预设几何：{geom_name}（按矩形占位，形状文本保留）"),
            );
        }
    }
    let round_adj = if geom
        .as_deref()
        .map(|g| g.eq_ignore_ascii_case("roundRect"))
        .unwrap_or(false)
    {
        let adj = sp_pr
            .child("prstGeom")
            .and_then(|g| g.child("avLst"))
            .and_then(|av| {
                av.children_named("gd")
                    .find(|gd| gd.attr("name") == Some("adj"))
            })
            .and_then(|gd| gd.attr("fmla"))
            .and_then(|f| {
                f.trim()
                    .strip_prefix("val ")
                    .and_then(|v| v.trim().parse::<f64>().ok())
            })
            .unwrap_or(16667.0);
        Some((adj / 100000.0).clamp(0.0, 0.5))
    } else {
        None
    };
    // 全部 avLst 调整值（含 adj / adj1 / adj2 …）交给前端做预设几何变形；
    // roundRect 的 adj 仍另存 round_adj 供旧渲染路径使用。
    let adjust = parse_adjust(sp_pr);
    let custom = parse_custom_path(sp_pr);
    let (shadow, unsupported_effect) = parse_shadow(sp_pr, ctx.theme, ctx.clr_map);
    if let Some(effect_name) = unsupported_effect {
        let c_nv_pr = node.child("nvSpPr").and_then(|nv| nv.child("cNvPr"));
        ctx.diagnose_at(
            "unsupported-effect",
            c_nv_pr,
            Some("a:effectLst"),
            format!("不支持的效果：{effect_name}（已跳过，形状其余样式保留）"),
        );
    }
    let head_end = parse_line_end(ln, "headEnd");
    let tail_end = parse_line_end(ln, "tailEnd");

    let text_props = parse_text_props(node, ctx, ph_type.as_deref(), ph_size, ph_color);
    let paragraphs = text_props.paragraphs;

    if fill.is_none() && paragraphs.is_empty() {
        // 某些视频/外链形状用“透明矩形 + 超链接”呈现（点击区域）。
    }
    let c_nv_pr = node.child("nvSpPr").and_then(|nv| nv.child("cNvPr"));
    let nv_pr = node.child("nvSpPr").and_then(|nv| nv.child("nvPr"));
    let (href, link_action, media_entry, media_kind) =
        shape_link_and_media(c_nv_pr, nv_pr, ctx.links);
    let is_line_preset = geom
        .as_deref()
        .map(is_line_or_connector_preset)
        .unwrap_or(false);
    if fill.is_none() && stroke.is_none() && paragraphs.is_empty() && !is_line_preset {
        return None;
    }

    Some(PptxShape {
        kind: if is_line_preset {
            "line".into()
        } else {
            "shape".into()
        },
        x,
        y,
        w,
        h,
        rotation: Some(rotation),
        geom,
        fill,
        stroke,
        stroke_width,
        dash: parse_dash(ln),
        paragraphs,
        image: None,
        image_entry: None,
        duotone: None,
        anchor: text_props.anchor,
        padding: text_props.padding,
        no_wrap: text_props.no_wrap.then_some(true),
        vert: text_props.vert,
        round_adj,
        adjust,
        custom_path: custom.as_ref().map(|c| c.0.clone()),
        custom_path_w: custom.as_ref().map(|c| c.1),
        custom_path_h: custom.as_ref().map(|c| c.2),
        shadow,
        head_end,
        tail_end,
        table: None,
        flip_h: xfrm.flip_h.then_some(true),
        flip_v: xfrm.flip_v.then_some(true),
        href,
        link_action,
        media_entry,
        media_kind,
        shape_id: shape_id_of(c_nv_pr),
        autofit: text_props.autofit,
        font_scale: text_props.font_scale,
        ln_spc_reduction: text_props.ln_spc_reduction,
        chart: None,
        diagram: None,
        ole: None,
        crop: None,
    })
}

fn parse_pic_shape(node: &XmlNode, map: Map, ctx: &mut ShapeContext) -> Option<PptxShape> {
    let sp_pr = node.child("spPr")?;
    let xfrm = sp_pr.child("xfrm").and_then(parse_xfrm)?;
    let blip = find_desc(node, "blip")?;
    let embed = blip
        .attr("r:embed")
        .or_else(|| blip.attr("embed"))
        .or_else(|| blip.attr("r:link"))
        .or_else(|| blip.attr("link"))?;
    let entry = ctx.rels.get(embed)?;
    // 存在性判据用 media_names（零字节名集）而非 media 字节缓存：图片按需加载，
    // 解析期不需要字节；32MB 预算截断的后段条目仍在名集内（D10）。
    if !ctx.parts.media_names.contains(entry) {
        let c_nv_pr = node.child("nvPicPr").and_then(|nv| nv.child("cNvPr"));
        ctx.diagnose_at(
            "missing-media",
            c_nv_pr,
            Some("a:blip"),
            format!("缺少嵌入图片：{entry}（已按占位显示）"),
        );
        return None;
    }
    let placed = map.place(xfrm.x, xfrm.y, xfrm.w, xfrm.h);
    let (x, y) = (placed.x, placed.y);
    let rotation = normalize_deg(placed.rotation + xfrm.rot.unwrap_or(0.0));
    let c_nv_pr = node.child("nvPicPr").and_then(|nv| nv.child("cNvPr"));
    let nv_pr = node.child("nvPicPr").and_then(|nv| nv.child("nvPr"));
    let (href, link_action, media_entry, media_kind) =
        shape_link_and_media(c_nv_pr, nv_pr, ctx.links);
    // a:srcRect 裁剪：l/t/r/b 为原图宽 / 高的分数（原值 ÷ 100000，缺省 0，允许负值）。
    // 四值全 0 视为未裁剪（None），前端据 viewBox 映射可见区。
    let crop = find_desc(node, "srcRect").and_then(|sr| {
        let v = |name: &str| attr_f64(sr, name).unwrap_or(0.0) / 100000.0;
        let rect = [v("l"), v("t"), v("r"), v("b")];
        (rect != [0.0, 0.0, 0.0, 0.0]).then_some(rect)
    });
    let duotone = blip.child("duotone").and_then(|d| {
        let opaque = |c: &XmlNode| {
            // 双色调端点按不透明色下发：忽略 alpha 修饰返回的 #RRGGBBAA 尾缀。
            resolve_color_node_with(c, ctx.theme, ctx.clr_map, true).and_then(|hex| {
                if hex.len() == 7 {
                    Some(hex)
                } else if hex.len() == 9 {
                    Some(hex[..7].to_string())
                } else {
                    None
                }
            })
        };
        let mut colors = d
            .children
            .iter()
            .filter(|c| {
                matches!(
                    c.local(),
                    "srgbClr" | "schemeClr" | "sysClr" | "prstClr" | "scrgbClr"
                )
            })
            .filter_map(opaque);
        let dark = colors.next()?;
        let light = colors.next()?;
        if colors.next().is_some() {
            return None;
        }
        Some([dark, light])
    });
    Some(PptxShape {
        kind: "image".into(),
        x,
        y,
        w: placed.w,
        h: placed.h,
        rotation: Some(rotation),
        geom: Some("rect".into()),
        fill: None,
        stroke: None,
        stroke_width: None,
        dash: None,
        paragraphs: Vec::new(),
        image: None,
        image_entry: Some(entry.clone()),
        duotone,
        anchor: None,
        padding: None,
        no_wrap: None,
        vert: None,
        round_adj: None,
        adjust: None,
        custom_path: None,
        custom_path_w: None,
        custom_path_h: None,
        shadow: None,
        head_end: None,
        tail_end: None,
        table: None,
        flip_h: xfrm.flip_h.then_some(true),
        flip_v: xfrm.flip_v.then_some(true),
        href,
        link_action,
        media_entry,
        media_kind,
        shape_id: shape_id_of(node.child("nvPicPr").and_then(|nv| nv.child("cNvPr"))),
        autofit: None,
        font_scale: None,
        ln_spc_reduction: None,
        chart: None,
        diagram: None,
        ole: None,
        crop,
    })
}

fn mime_for(entry: &str) -> Option<&'static str> {
    let ext = entry.rsplit('.').next()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        _ => return None,
    })
}

struct TableStyleInfo {
    whole: Option<String>,
    band1h: Option<String>,
    band2h: Option<String>,
    first_row: Option<String>,
    last_row: Option<String>,
    header_text_color: Option<String>,
    header_bold: bool,
}

fn find_table_style<'a>(node: &'a XmlNode, style_id: &str) -> Option<&'a XmlNode> {
    if node.local() == "tblStyle" && node.attr("styleId") == Some(style_id) {
        return Some(node);
    }
    for child in &node.children {
        if let Some(found) = find_table_style(child, style_id) {
            return Some(found);
        }
    }
    None
}

fn table_style_fill(
    style: &XmlNode,
    section: &str,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
) -> Option<String> {
    let sec = style.child(section)?;
    let fill = sec.child("tcStyle")?.child("fill")?;
    if fill.child("noFill").is_some() {
        return None;
    }
    solid_or_gradient_color(fill, theme, clr_map)
}

fn parse_table_style(style_id: Option<&str>, ctx: &ShapeContext) -> Option<TableStyleInfo> {
    let style_xml = ctx.parts.table_styles_xml.as_deref()?;
    let root = parse_xml(style_xml)?;
    let style = find_table_style(&root, style_id?)?;
    let tx_style = style.child("firstRow").and_then(|s| s.child("tcTxStyle"));
    let header_text_color = tx_style.and_then(|tx| first_color(tx, ctx.theme, ctx.clr_map));
    let header_bold = tx_style
        .and_then(|tx| tx.attr("b"))
        .map(|v| matches!(v.to_ascii_lowercase().as_str(), "1" | "true" | "on"))
        .unwrap_or(false);
    Some(TableStyleInfo {
        whole: table_style_fill(style, "wholeTbl", ctx.theme, ctx.clr_map),
        band1h: table_style_fill(style, "band1H", ctx.theme, ctx.clr_map),
        band2h: table_style_fill(style, "band2H", ctx.theme, ctx.clr_map),
        first_row: table_style_fill(style, "firstRow", ctx.theme, ctx.clr_map),
        last_row: table_style_fill(style, "lastRow", ctx.theme, ctx.clr_map),
        header_text_color,
        header_bold,
    })
}

fn table_row_fill(
    style: &TableStyleInfo,
    row_index: usize,
    row_count: usize,
    first_row: bool,
    last_row: bool,
    band_row: bool,
) -> Option<String> {
    let picked = if first_row && row_index == 0 {
        style.first_row.clone()
    } else if last_row && row_count > 0 && row_index + 1 == row_count {
        style.last_row.clone()
    } else if band_row {
        let band_index = if first_row {
            row_index.saturating_sub(1)
        } else {
            row_index
        };
        if band_index % 2 == 0 {
            style.band1h.clone()
        } else {
            style.band2h.clone()
        }
    } else {
        None
    };
    picked.or_else(|| style.whole.clone())
}

fn parse_table_node(node: &XmlNode, map: Map, ctx: &ShapeContext) -> Option<PptxShape> {
    let xfrm = node.child("xfrm").and_then(parse_xfrm)?;
    let tbl = find_desc(node, "tbl")?;
    let placed = map.place(xfrm.x, xfrm.y, xfrm.w, xfrm.h);
    let (x, y) = (placed.x, placed.y);
    let rotation = normalize_deg(placed.rotation + xfrm.rot.unwrap_or(0.0));
    let grid = tbl.child("tblGrid")?;
    let col_widths: Vec<f64> = grid
        .children_named("gridCol")
        .filter_map(|c| attr_f64(c, "w"))
        .collect();
    let tbl_pr = tbl.child("tblPr");
    let first_row = tbl_pr.map(|pr| attr_bool(pr, "firstRow")).unwrap_or(false);
    let last_row = tbl_pr.map(|pr| attr_bool(pr, "lastRow")).unwrap_or(false);
    let band_row = tbl_pr.map(|pr| attr_bool(pr, "bandRow")).unwrap_or(false);
    let style_id = tbl_pr
        .and_then(|pr| pr.child("tableStyleId"))
        .map(|id| id.full_text().trim().to_string())
        .filter(|id| !id.is_empty());
    let table_style = parse_table_style(style_id.as_deref(), ctx);
    let row_nodes: Vec<&XmlNode> = tbl.children_named("tr").collect();
    let row_count = row_nodes.len();
    let mut rows = Vec::new();
    let cell_defaults = TextDefaults {
        size: 18.0,
        color: None,
        align: None,
    };
    for (row_index, tr) in row_nodes.into_iter().enumerate() {
        let height = attr_f64(tr, "h").unwrap_or(370840.0) * map.scale_y();
        let style_fill = table_style
            .as_ref()
            .and_then(|st| table_row_fill(st, row_index, row_count, first_row, last_row, band_row));
        let mut cells = Vec::new();
        for tc in tr.children_named("tc") {
            let tc_pr = tc.child("tcPr");
            let grid_span = attr_f64(tc, "gridSpan")
                .or_else(|| tc_pr.and_then(|p| attr_f64(p, "gridSpan")))
                .unwrap_or(1.0)
                .max(1.0) as u32;
            let row_span = attr_f64(tc, "rowSpan")
                .map(|v| v.max(1.0) as u32)
                .unwrap_or(1);
            let hidden = attr_bool(tc, "hMerge") || attr_bool(tc, "vMerge");
            let direct_fill = tc_pr.and_then(|p| {
                if p.child("noFill").is_some() {
                    None
                } else {
                    solid_or_gradient_color(p, ctx.theme, ctx.clr_map)
                }
            });
            let fill = direct_fill.or_else(|| style_fill.clone());
            let paragraphs = tc
                .child("txBody")
                .map(|tb| parse_paragraphs(tb, &cell_defaults, ctx.theme, ctx.clr_map))
                .unwrap_or_default();
            let padding = tc_pr.map(|p| {
                [
                    attr_f64(p, "marT").unwrap_or(45720.0),
                    attr_f64(p, "marR").unwrap_or(91440.0),
                    attr_f64(p, "marB").unwrap_or(45720.0),
                    attr_f64(p, "marL").unwrap_or(91440.0),
                ]
            });
            let borders = tc_pr.and_then(|p| {
                let top = p
                    .child("lnT")
                    .map(|e| parse_cell_border_edge(e, ctx.theme, ctx.clr_map));
                let right = p
                    .child("lnR")
                    .map(|e| parse_cell_border_edge(e, ctx.theme, ctx.clr_map));
                let bottom = p
                    .child("lnB")
                    .map(|e| parse_cell_border_edge(e, ctx.theme, ctx.clr_map));
                let left = p
                    .child("lnL")
                    .map(|e| parse_cell_border_edge(e, ctx.theme, ctx.clr_map));
                if top.is_none() && right.is_none() && bottom.is_none() && left.is_none() {
                    None
                } else {
                    Some(PptxCellBorders {
                        top,
                        right,
                        bottom,
                        left,
                    })
                }
            });
            // OOXML tcPr 也允许用 anchor 指定垂直对齐；兼容旧字段。
            // OOXML 表格单元格默认垂直锚点是 top；`vert` 是文字方向（horz/vert），
            // 不是垂直对齐，不能拿来当 anchor。
            let anchor = tc_pr.and_then(|p| p.attr("anchor")).map(|a| {
                match a.to_ascii_lowercase().as_str() {
                    "b" | "bottom" => "bottom".to_string(),
                    "ctr" | "center" | "middle" => "middle".to_string(),
                    _ => "top".to_string(),
                }
            });
            cells.push(PptxTableCell {
                paragraphs,
                fill,
                grid_span,
                row_span,
                hidden,
                anchor,
                padding,
                borders,
            });
        }
        rows.push(PptxTableRow { height, cells });
    }
    let table = PptxTable {
        col_widths,
        rows,
        header_fill: if first_row { ctx.accent.clone() } else { None },
        first_row,
        header_text_color: table_style
            .as_ref()
            .and_then(|s| s.header_text_color.clone()),
        header_bold: table_style.as_ref().map(|s| s.header_bold),
    };
    Some(PptxShape {
        kind: "table".into(),
        x,
        y,
        w: placed.w,
        h: placed.h,
        rotation: Some(rotation),
        geom: None,
        fill: None,
        stroke: None,
        stroke_width: None,
        dash: None,
        paragraphs: Vec::new(),
        image: None,
        image_entry: None,
        duotone: None,
        anchor: None,
        padding: None,
        no_wrap: None,
        vert: None,
        round_adj: None,
        adjust: None,
        custom_path: None,
        custom_path_w: None,
        custom_path_h: None,
        shadow: None,
        head_end: None,
        tail_end: None,
        table: Some(table),
        flip_h: None,
        flip_v: None,
        href: None,
        link_action: None,
        media_entry: None,
        media_kind: None,
        shape_id: shape_id_of(
            node.child("nvGraphicFramePr")
                .and_then(|nv| nv.child("cNvPr")),
        ),
        autofit: None,
        font_scale: None,
        ln_spc_reduction: None,
        chart: None,
        diagram: None,
        ole: None,
        crop: None,
    })
}

fn parse_line_shape(node: &XmlNode, map: Map, ctx: &ShapeContext) -> Option<PptxShape> {
    let sp_pr = node.child("spPr")?;
    let xfrm = sp_pr.child("xfrm").and_then(parse_xfrm)?;
    let placed = map.place(xfrm.x, xfrm.y, xfrm.w, xfrm.h);
    let (x, y) = (placed.x, placed.y);
    let rotation = normalize_deg(placed.rotation + xfrm.rot.unwrap_or(0.0));
    let ln = sp_pr.child("ln");
    let stroke = ln
        .and_then(|l| solid_or_gradient_color(l, ctx.theme, ctx.clr_map))
        .or_else(|| shape_style_color(node, "lnRef", ctx.theme, ctx.clr_map));
    let stroke_width = ln.and_then(|l| attr_f64(l, "w"));
    let geom = sp_pr
        .child("prstGeom")
        .and_then(|g| g.attr("prst"))
        .map(|s| s.to_string())
        .unwrap_or_else(|| "line".to_string());
    let (shadow, _) = parse_shadow(sp_pr, ctx.theme, ctx.clr_map);
    let head_end = parse_line_end(ln, "headEnd");
    let tail_end = parse_line_end(ln, "tailEnd");
    // 连接线（bentConnector3/4 等）的 adj1/adj2 决定路由，前端需要原值。
    let adjust = parse_adjust(sp_pr);
    Some(PptxShape {
        kind: "line".into(),
        x,
        y,
        w: placed.w,
        h: placed.h,
        rotation: Some(rotation),
        geom: Some(geom),
        fill: None,
        stroke,
        stroke_width,
        dash: parse_dash(ln),
        paragraphs: Vec::new(),
        image: None,
        image_entry: None,
        duotone: None,
        anchor: None,
        padding: None,
        no_wrap: None,
        vert: None,
        round_adj: None,
        adjust,
        custom_path: None,
        custom_path_w: None,
        custom_path_h: None,
        shadow,
        head_end,
        tail_end,
        table: None,
        flip_h: xfrm.flip_h.then_some(true),
        flip_v: xfrm.flip_v.then_some(true),
        href: None,
        link_action: None,
        media_entry: None,
        media_kind: None,
        shape_id: shape_id_of(node.child("nvCxnSpPr").and_then(|nv| nv.child("cNvPr"))),
        autofit: None,
        font_scale: None,
        ln_spc_reduction: None,
        chart: None,
        diagram: None,
        ole: None,
        crop: None,
    })
}

/// 图表系列名（`c:tx` 的 `c:v` 或内联 `a:t`）。
fn chart_series_name(ser: &XmlNode) -> Option<String> {
    let tx = ser.child("tx")?;
    if let Some(v) = tx.child("v") {
        let text = v.full_text().trim().to_string();
        if !text.is_empty() {
            return Some(text);
        }
    }
    let str_ref = tx.child("strRef")?;
    let cache = str_ref.child("strCache")?;
    let pt = cache.children_named("pt").find_map(|p| {
        p.child("v")
            .map(|v| v.full_text().trim().to_string())
            .filter(|s| !s.is_empty())
    })?;
    Some(pt)
}

/// 数值点序列（`c:val` / `c:cat` 下的缓存）。
/// 真实 OOXML 把缓存嵌在引用节点里：`c:numRef/c:numCache`、`c:strRef/c:strCache`、
/// `c:multiLvlStrRef/c:multiLvlStrCache`；先查直接子节点，再按 OOXML 顺序下钻。
/// `numeric` 为 true 时按 f64 解析（失败记 0），否则取原文。
fn chart_point_values(parent: Option<&XmlNode>, numeric: bool) -> Vec<String> {
    let Some(parent) = parent else {
        return Vec::new();
    };
    let cache = parent
        .child("numCache")
        .or_else(|| parent.child("strCache"))
        .or_else(|| parent.child("multiLvlStrCache"))
        .or_else(|| parent.child("strRef").and_then(|r| r.child("strCache")))
        .or_else(|| parent.child("numRef").and_then(|r| r.child("numCache")))
        .or_else(|| {
            parent
                .child("multiLvlStrRef")
                .and_then(|r| r.child("multiLvlStrCache"))
        });
    let Some(cache) = cache else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for pt in cache.children_named("pt") {
        let idx = attr_f64(pt, "idx").unwrap_or(out.len() as f64);
        let raw = pt
            .child("v")
            .map(|v| v.full_text().trim().to_string())
            .unwrap_or_default();
        while out.len() as f64 <= idx {
            out.push(String::new());
        }
        out[idx as usize] = raw;
    }
    if numeric {
        out.into_iter()
            .map(|s| {
                if s.trim().parse::<f64>().is_ok() {
                    s
                } else {
                    "0".to_string()
                }
            })
            .collect()
    } else {
        out
    }
}

/// 深度优先收集所有名为 `local` 的后代节点（含自身）。
fn find_desc_iter<'a>(node: &'a XmlNode, local: &'a str) -> Vec<&'a XmlNode> {
    fn walk<'a>(node: &'a XmlNode, local: &str, out: &mut Vec<&'a XmlNode>) {
        if node.is(local) {
            out.push(node);
        }
        for child in &node.children {
            walk(child, local, out);
        }
    }
    let mut out = Vec::new();
    walk(node, local, &mut out);
    out
}

/// 解析图表 XML（`ppt/charts/*.xml`）为受控 `PptxChart`。
fn parse_chart_xml(
    xml: &str,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
) -> Result<PptxChart, String> {
    let root = parse_xml(xml).ok_or_else(|| "图表 XML 解析失败".to_string())?;
    // 根即 c:chartSpace 时，chart 主体是其子节点；否则整份 XML 可能直接是 c:chart。
    let chart = root
        .child("chart")
        .or_else(|| (root.local() == "chart").then_some(&root))
        .ok_or_else(|| "缺少图表主体".to_string())?;

    // 图表族：先扫到已知族则定型；遇到明确不支持的族直接报错。
    let mut kind: Option<String> = None;
    let mut bar_dir = None;
    let mut stacked = None;
    let family_source = chart
        .child("plotArea")
        .map(|p| p.children.as_slice())
        .unwrap_or(&[]);
    for child in chart.children.iter().chain(family_source.iter()) {
        let local = child.local().to_ascii_lowercase();
        let family = match local.as_str() {
            "barchart" | "bar3dchart" => Some("bar"),
            "linechart" | "line3dchart" => Some("line"),
            "piechart" | "pie3dchart" | "doughnutchart" => Some("pie"),
            "areachart" | "scatterchart" | "radarchart" | "bubblechart" | "stockchart"
            | "surfacechart" | "ofpiechart" => {
                return Err(format!("不支持的图表类型：{}", child.local()));
            }
            _ => None,
        };
        if let Some(family) = family {
            kind = Some(family.to_string());
            if let Some(dir) = child.child("barDir").and_then(|d| d.attr("val")) {
                bar_dir = Some(dir.to_ascii_lowercase());
            }
            if let Some(grouping) = child.child("grouping") {
                if let Some(val) = grouping.attr("val") {
                    let v = val.to_ascii_lowercase();
                    if v == "stacked" || v == "percentstacked" {
                        stacked = Some(true);
                    }
                }
            }
            break;
        }
    }
    let kind = kind.ok_or_else(|| "不支持的图表类型：未知".to_string())?;

    let title = chart.child("title").and_then(chart_title_text);
    let plot = chart
        .child("plotArea")
        .or_else(|| find_desc(&root, "plotArea"))
        .ok_or_else(|| "缺少图表 plotArea".to_string())?;
    // 图表族节点（c:barChart 等）位于 plotArea 内，需下钻一层。
    let family_node = plot
        .children
        .iter()
        .find(|c| {
            matches!(
                c.local().to_ascii_lowercase().as_str(),
                "barchart"
                    | "bar3dchart"
                    | "linechart"
                    | "line3dchart"
                    | "piechart"
                    | "pie3dchart"
                    | "doughnutchart"
                    | "areachart"
                    | "scatterchart"
                    | "radarchart"
                    | "bubblechart"
                    | "stockchart"
                    | "surfacechart"
                    | "ofpiechart"
            )
        })
        .unwrap_or(plot);

    let mut categories: Vec<String> = Vec::new();
    let mut series_list: Vec<PptxChartSeries> = Vec::new();
    {
        for ser in find_desc_iter(family_node, "ser") {
            let name = chart_series_name(ser);
            let cat = ser
                .child("cat")
                .map(|c| chart_point_values(Some(c), false))
                .unwrap_or_default();
            if categories.is_empty() && !cat.is_empty() {
                categories = cat.clone();
            }
            let vals_raw = ser
                .child("val")
                .map(|v| chart_point_values(Some(v), true))
                .unwrap_or_default();
            let values: Vec<f64> = vals_raw
                .iter()
                .map(|s| s.trim().parse::<f64>().unwrap_or(0.0))
                .collect();
            let color = ser
                .child("spPr")
                .and_then(|sp| solid_or_gradient_color(sp, theme, clr_map));
            let mut point_colors: Vec<Option<String>> = vec![None; values.len()];
            for d_pt in ser.children_named("dPt") {
                let idx = match d_pt.child("idx").and_then(|i| attr_f64(i, "val")) {
                    Some(v) if v >= 0.0 && (v as usize) < point_colors.len() => v as usize,
                    _ => continue,
                };
                if let Some(c) = d_pt
                    .child("spPr")
                    .and_then(|sp| solid_or_gradient_color(sp, theme, clr_map))
                {
                    point_colors[idx] = Some(c);
                }
            }
            let point_colors = point_colors
                .iter()
                .any(|c| c.is_some())
                .then_some(point_colors)
                .unwrap_or_default();
            series_list.push(PptxChartSeries {
                name,
                values,
                color,
                point_colors,
            });
        }
    }

    let max_len = series_list
        .iter()
        .map(|s| s.values.len())
        .max()
        .unwrap_or(0);
    if categories.len() < max_len {
        let start = categories.len();
        for i in start..max_len {
            categories.push(format!("{}", i + 1));
        }
    }

    let show_legend = Some(chart.child("legend").is_some());
    let framed = Some(chart_space_has_frame(&root));
    Ok(PptxChart {
        kind,
        title,
        categories,
        series: series_list,
        stacked,
        bar_dir,
        show_legend,
        framed,
    })
}

/// chartSpace 根（必要时含 plotArea）是否声明可见填充或边框。
/// `noFill` / `ln` 无填充视为无边框。
fn chart_space_has_frame(chart_space: &XmlNode) -> bool {
    let sp_prs = std::iter::once(chart_space.child("spPr"))
        .chain(chart_space.child("chart").and_then(|c| c.child("plotArea")).map(|p| p.child("spPr")))
        .flatten();
    sp_prs.into_iter().any(|sp| {
        ["solidFill", "gradFill", "blipFill", "pattFill"]
            .iter()
            .any(|fill| sp.child(fill).is_some())
            || sp.child("ln").is_some_and(|ln| {
                ["solidFill", "gradFill"]
                    .iter()
                    .any(|fill| ln.child(fill).is_some())
            })
    })
}

fn chart_title_text(title: &XmlNode) -> Option<String> {
    let mut parts: Vec<String> = Vec::new();
    for t in find_desc_iter(title, "t") {
        let text = t.full_text().trim().to_string();
        if !text.is_empty() {
            parts.push(text);
        }
    }
    if parts.is_empty() {
        for v in find_desc_iter(title, "v") {
            let text = v.full_text().trim().to_string();
            if !text.is_empty() {
                parts.push(text);
            }
        }
    }
    let out = parts.join(" ");
    (!out.is_empty()).then_some(out)
}

/// SmartArt 节点文本：`dgm:pt` 下 `dgm:t` 的段落文本（跳过转换 / 文档节点）。
fn diagram_node_text(pt: &XmlNode) -> Option<String> {
    let t = pt.child("t")?;
    let mut lines = Vec::new();
    for p in t.children_named("p") {
        let mut line = String::new();
        for r in p.children_named("r") {
            if let Some(txt) = r.child("t") {
                line.push_str(&txt.full_text());
            }
        }
        let line = line.trim().to_string();
        if !line.is_empty() {
            lines.push(line);
        }
    }
    if lines.is_empty() {
        return None;
    }
    Some(lines.join("\n"))
}

fn collect_diagram_nodes(node: &XmlNode, out: &mut Vec<PptxDiagramNode>) {
    if node.is("pt") {
        let ty = node.attr("type").unwrap_or("").to_ascii_lowercase();
        let structural = matches!(
            ty.as_str(),
            "partrans" | "sibtrans" | "doc" | "pres" | "par" | "sib"
        );
        if !structural {
            if let Some(text) = diagram_node_text(node) {
                out.push(PptxDiagramNode { text });
            }
        }
    }
    for child in &node.children {
        collect_diagram_nodes(child, out);
    }
}

fn parse_diagram_xml(xml: &str) -> PptxDiagram {
    let mut nodes = Vec::new();
    let Some(root) = parse_xml(xml) else {
        return PptxDiagram { nodes };
    };
    let data_model = find_desc(&root, "dataModel");
    let Some(data_model) = data_model else {
        return PptxDiagram { nodes };
    };
    collect_diagram_nodes(data_model, &mut nodes);
    PptxDiagram { nodes }
}

/// SmartArt 预渲染绘图（`dsp:drawing`）：把 `dsp:spTree` 的每个 `dsp:sp` 解析成
/// 具体形状，坐标从绘图本地系换算到幻灯片系（graphicFrame 盒内等比缩放 + 平移）。
/// 无绘图关系 / 解析不到形状时返回 None，调用方回退到 `kind=diagram` 占位。
fn parse_diagram_drawing(
    node: &XmlNode,
    map: Map,
    ctx: &mut ShapeContext,
) -> Option<Vec<PptxShape>> {
    // 关系类型以 `/diagramDrawing` 结尾（微软 2007 关系），目标为 ppt/diagrams/drawingN.xml。
    let drawing_entry = ctx
        .links
        .iter()
        .find(|(_, (kind, target, external))| {
            !*external
                && (kind.ends_with("/diagramDrawing") || target.starts_with("ppt/diagrams/drawing"))
        })
        .map(|(_, (_, target, _))| target.clone())?;
    let xml = ctx.parts.diagrams.get(&drawing_entry)?;
    let root = parse_xml(xml)?;
    let sp_tree = find_desc(&root, "spTree")?;
    let frame_xfrm = node.child("xfrm").and_then(parse_xfrm);
    let (fx, fy, fw, fh) = match frame_xfrm {
        Some(f) => (f.x, f.y, f.w, f.h),
        None => return None,
    };
    if !(fw.abs() > 1e-6 && fh.abs() > 1e-6) {
        return None;
    }
    // 绘图本地系包围盒：dsp:sp 的 off/ext 直接以 EMU 表示，但相对 graphicFrame 盒
    // 缩放（多数 deck 1:1；仍按包围盒归一，兼容非 1:1 的绘制）。
    let (bbox_x, bbox_y, bbox_w, bbox_h) = diagram_bbox(sp_tree);
    let mut out = Vec::new();
    collect_diagram_shapes(
        sp_tree, map, ctx, fx, fy, fw, fh, bbox_x, bbox_y, bbox_w, bbox_h, &mut out,
    );
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

/// `dsp:spTree` 内全部 `dsp:sp` 的本地系包围盒（x, y, w, h）。
fn diagram_bbox(sp_tree: &XmlNode) -> (f64, f64, f64, f64) {
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    fn walk(node: &XmlNode, min_x: &mut f64, min_y: &mut f64, max_x: &mut f64, max_y: &mut f64) {
        if node.local() == "sp" {
            if let Some(f) = node
                .child("spPr")
                .and_then(|p| p.child("xfrm"))
                .and_then(parse_xfrm)
            {
                *min_x = min_x.min(f.x);
                *min_y = min_y.min(f.y);
                *max_x = max_x.max(f.x + f.w);
                *max_y = max_y.max(f.y + f.h);
            }
        }
        for c in &node.children {
            walk(c, min_x, min_y, max_x, max_y);
        }
    }
    walk(sp_tree, &mut min_x, &mut min_y, &mut max_x, &mut max_y);
    if min_x.is_finite() && max_x > min_x && max_y > min_y {
        (min_x, min_y, max_x - min_x, max_y - min_y)
    } else {
        (0.0, 0.0, 1.0, 1.0)
    }
}

/// 递归收集 `dsp:spTree` / `dsp:grpSp` 下的 `dsp:sp`（本批 deck 只有扁平 sp，
/// 组仅做防御性递归）。
fn collect_diagram_shapes(
    container: &XmlNode,
    map: Map,
    ctx: &mut ShapeContext,
    fx: f64,
    fy: f64,
    fw: f64,
    fh: f64,
    bbox_x: f64,
    bbox_y: f64,
    bbox_w: f64,
    bbox_h: f64,
    out: &mut Vec<PptxShape>,
) {
    for child in &container.children {
        match child.local() {
            "sp" => {
                let xfrm = child
                    .child("spPr")
                    .and_then(|p| p.child("xfrm"))
                    .and_then(parse_xfrm);
                let (lx, ly, lw, lh, lrot) = match xfrm {
                    Some(f) => (f.x, f.y, f.w, f.h, f.rot.unwrap_or(0.0)),
                    None => continue,
                };
                if !(lw.abs() > 1e-6 && lh.abs() > 1e-6) {
                    continue;
                }
                let sx = fw / bbox_w.max(1.0);
                let sy = fh / bbox_h.max(1.0);
                let mut shape = match parse_sp_shape_inner(child, map, ctx, None) {
                    Some(s) => s,
                    None => continue,
                };
                // 绘图本地坐标 → graphicFrame 盒：等比缩放 + 平移；旋转叠加框旋转。
                let (px, py) = map.apply(fx + (lx - bbox_x) * sx, fy + (ly - bbox_y) * sy);
                shape.x = px;
                shape.y = py;
                shape.w = lw * sx;
                shape.h = lh * sy;
                shape.rotation = Some(normalize_deg(map.rot + lrot));
                // dsp:sp 的 cNvPr@id 全为 "0"，不能当唯一形状 id 用。
                shape.shape_id = None;

                // dsp:txXfrm：文本框在形状自身局部系内独立定位（可带反向旋转
                // 抵消形状 rot，使文字保持正向）。此时文本必须从几何形状剥离，
                // 作为紧随其后的独立文本形状下发，否则文字会随形状旋转 / 铺满整带。
                if let Some(tx_xfrm) = child.child("txXfrm").and_then(parse_xfrm) {
                    if !shape.paragraphs.is_empty() {
                        let trot = tx_xfrm.rot.unwrap_or(0.0);
                        // tx 矩形中心绕形状 xfrm 中心按形状旋转角旋转（y 向下顺时针）。
                        let (tcx, tcy) = if (lrot % 360.0).abs() < 1e-9 {
                            (tx_xfrm.x + tx_xfrm.w / 2.0, tx_xfrm.y + tx_xfrm.h / 2.0)
                        } else {
                            let (ccx, ccy) = (lx + lw / 2.0, ly + lh / 2.0);
                            let rad = lrot.to_radians();
                            let (dx, dy) = (
                                tx_xfrm.x + tx_xfrm.w / 2.0 - ccx,
                                tx_xfrm.y + tx_xfrm.h / 2.0 - ccy,
                            );
                            (
                                ccx + rad.cos() * dx - rad.sin() * dy,
                                ccy + rad.sin() * dx + rad.cos() * dy,
                            )
                        };
                        let (tpx, tpy) = map.apply(
                            fx + (tcx - tx_xfrm.w / 2.0 - bbox_x) * sx,
                            fy + (tcy - tx_xfrm.h / 2.0 - bbox_y) * sy,
                        );
                        let tx_shape = PptxShape {
                            kind: "shape".into(),
                            x: tpx,
                            y: tpy,
                            w: tx_xfrm.w * sx,
                            h: tx_xfrm.h * sy,
                            rotation: Some(normalize_deg(map.rot + lrot + trot)),
                            geom: Some("rect".into()),
                            fill: None,
                            stroke: None,
                            stroke_width: None,
                            dash: None,
                            paragraphs: std::mem::take(&mut shape.paragraphs),
                            image: None,
                            image_entry: None,
                            duotone: None,
                            anchor: shape.anchor.take(),
                            padding: shape.padding.take(),
                            no_wrap: shape.no_wrap.take(),
                            vert: shape.vert.take(),
                            round_adj: None,
                            adjust: None,
                            custom_path: None,
                            custom_path_w: None,
                            custom_path_h: None,
                            shadow: None,
                            head_end: None,
                            tail_end: None,
                            table: None,
                            flip_h: None,
                            flip_v: None,
                            href: None,
                            link_action: None,
                            media_entry: None,
                            media_kind: None,
                            shape_id: None,
                            autofit: shape.autofit.take(),
                            font_scale: shape.font_scale.take(),
                            ln_spc_reduction: shape.ln_spc_reduction.take(),
                            chart: None,
                            diagram: None,
                            ole: None,
                            crop: None,
                        };
                        out.push(shape);
                        out.push(tx_shape);
                        continue;
                    }
                }
                out.push(shape);
            }
            "grpSp" => {
                collect_diagram_shapes(
                    child, map, ctx, fx, fy, fw, fh, bbox_x, bbox_y, bbox_w, bbox_h, out,
                );
            }
            _ => {}
        }
    }
}

/// 图形框解析的对外入口：SmartArt 绘图可能返回多个形状，其余类型单形状。
fn parse_graphic_frame_all(
    node: &XmlNode,
    map: Map,
    ctx: &mut ShapeContext,
) -> Option<Vec<PptxShape>> {
    if is_diagram_frame(node) {
        if let Some(shapes) = parse_diagram_drawing(node, map, ctx) {
            return Some(shapes);
        }
    }
    parse_graphic_frame(node, map, ctx).map(|s| vec![s])
}

/// `a:graphicData/@uri` 含 diagram 或存在 `dgm:relIds` 即 SmartArt 框。
fn is_diagram_frame(node: &XmlNode) -> bool {
    let uri = find_desc(node, "graphicData")
        .and_then(|g| g.attr("uri"))
        .unwrap_or("")
        .to_ascii_lowercase();
    uri.contains("diagram") || find_desc(node, "relIds").is_some()
}

/// 图形框（`p:graphicFrame`）解析：表格优先，其余按 `a:graphicData/@uri`
/// 分派到图表 / SmartArt / OLE；未知类型记诊断。
fn parse_graphic_frame(node: &XmlNode, map: Map, ctx: &mut ShapeContext) -> Option<PptxShape> {
    let c_nv_pr = node
        .child("nvGraphicFramePr")
        .and_then(|nv| nv.child("cNvPr"));
    let name = ShapeContext::shape_name(c_nv_pr).unwrap_or_else(|| "未命名".into());

    let graphic_data = find_desc(node, "graphicData");
    let uri = graphic_data
        .and_then(|g| g.attr("uri"))
        .unwrap_or("")
        .to_ascii_lowercase();

    // 表格 URI 但结构不完整（缺 tblGrid 等）：记 table 诊断，不再落到图表分支。
    if uri.contains("table") || find_desc(node, "tbl").is_some() {
        if let Some(shape) = parse_table_node(node, map, ctx) {
            return Some(shape);
        }
        ctx.diagnose_at(
            "table",
            c_nv_pr,
            Some("a:tbl"),
            format!("表格（{name}）：结构不完整，已按原位占位"),
        );
        return None;
    }

    let xfrm = node.child("xfrm").and_then(parse_xfrm);
    let ((x, y), w, h, rotation) = match xfrm.as_ref() {
        Some(f) => {
            let placed = map.place(f.x, f.y, f.w, f.h);
            (
                (placed.x, placed.y),
                placed.w,
                placed.h,
                normalize_deg(placed.rotation + f.rot.unwrap_or(0.0)),
            )
        }
        None => ((map.ox(), map.oy()), 0.0, 0.0, 0.0),
    };

    let is_chart = uri.contains("chart") || find_desc(node, "chart").is_some();
    let is_diagram = uri.contains("diagram") || find_desc(node, "relIds").is_some();
    let is_ole = uri.contains("ole") || find_desc(node, "oleObj").is_some();

    if is_chart {
        let rid = find_desc(node, "chart").and_then(|c| {
            c.attr("r:id")
                .or_else(|| c.attr("id"))
                .or_else(|| c.attr("r:embed"))
        });
        let entry =
            rid.as_deref()
                .and_then(|r| ctx.links.get(r))
                .and_then(|(kind, target, external)| {
                    if *external || !kind.ends_with("/chart") {
                        None
                    } else {
                        Some(target.clone())
                    }
                });
        let xml = entry.as_deref().and_then(|e| ctx.parts.charts.get(e));
        let result = xml.map(|x| parse_chart_xml(x, ctx.theme, ctx.clr_map));
        match result {
            Some(Ok(chart)) => {
                return Some(base_frame_shape(
                    node,
                    "chart",
                    (x, y),
                    w,
                    h,
                    rotation,
                    xfrm.as_ref(),
                    Some(chart),
                    None,
                    None,
                ));
            }
            Some(Err(reason)) => {
                ctx.diagnose_at(
                    "chart",
                    c_nv_pr,
                    Some("c:chart"),
                    format!("图表（{name}）：{reason}，已按原位占位"),
                );
            }
            None => {
                ctx.diagnose_at(
                    "chart",
                    c_nv_pr,
                    Some("c:chart"),
                    format!("图表（{name}）：缺少图表数据或关系，已按原位占位"),
                );
            }
        }
        return None;
    }

    if is_diagram {
        let rid = find_desc(node, "relIds")
            .and_then(|r| r.attr("r:dm").or_else(|| r.attr("dm")))
            .or_else(|| {
                find_desc(node, "relIds").and_then(|r| {
                    r.attr("r:lo")
                        .or_else(|| r.attr("lo"))
                        .or_else(|| r.attr("r:qs"))
                        .or_else(|| r.attr("qs"))
                })
            });
        let entry = rid
            .as_deref()
            .and_then(|r| ctx.links.get(r))
            .map(|(_, target, _)| target.clone());
        let xml = entry.as_deref().and_then(|e| ctx.parts.diagrams.get(e));
        match xml {
            Some(diagram_xml) => {
                let diagram = parse_diagram_xml(diagram_xml);
                if diagram.nodes.is_empty() {
                    ctx.diagnose_at(
                        "smartart",
                        c_nv_pr,
                        Some("dgm:relIds"),
                        format!("SmartArt（{name}）：未解析到节点文本，已按原位占位"),
                    );
                    return None;
                }
                return Some(base_frame_shape(
                    node,
                    "diagram",
                    (x, y),
                    w,
                    h,
                    rotation,
                    xfrm.as_ref(),
                    None,
                    Some(diagram),
                    None,
                ));
            }
            None => {
                ctx.diagnose_at(
                    "smartart",
                    c_nv_pr,
                    Some("dgm:relIds"),
                    format!("SmartArt（{name}）：缺少图表数据或关系，已按原位占位"),
                );
                return None;
            }
        }
    }

    if is_ole {
        let ole_obj = find_desc(node, "oleObj");
        let (ole_name, prog_id, rid) = ole_obj
            .map(|o| {
                (
                    o.attr("name").map(|s| s.to_string()),
                    o.attr("progId").map(|s| s.to_string()),
                    o.attr("r:id")
                        .or_else(|| o.attr("id"))
                        .or_else(|| o.attr("r:embed")),
                )
            })
            .unwrap_or((None, None, None));
        let embed_entry = rid
            .as_deref()
            .and_then(|r| ctx.links.get(r))
            .map(|(_, target, _)| target.clone())
            .filter(|t| t.starts_with("ppt/embeddings/"));
        let ole = PptxOle {
            name: ole_name.clone(),
            prog_id: prog_id.clone(),
            embed_entry,
        };
        let label = ole_name
            .clone()
            .or_else(|| prog_id.clone())
            .unwrap_or_else(|| "未命名".into());
        ctx.diagnose_at(
            "ole",
            c_nv_pr,
            Some("p:oleObj"),
            format!("OLE 对象（{label}）不支持页内解析，可用外部应用打开"),
        );
        if xfrm.is_none() {
            return None;
        }
        return Some(base_frame_shape(
            node,
            "ole",
            (x, y),
            w,
            h,
            rotation,
            xfrm.as_ref(),
            None,
            None,
            Some(ole),
        ));
    }

    ctx.diagnose_at(
        "unknown-element",
        c_nv_pr,
        Some("p:graphicFrame"),
        format!("未知图形框（{name}）：uri={uri}，已跳过"),
    );
    None
}

/// 图形框兜底形状：定位 / 旋转取自 graphicFrame `xfrm`，其余字段留空。
#[allow(clippy::too_many_arguments)]
fn base_frame_shape(
    node: &XmlNode,
    kind: &str,
    xy: (f64, f64),
    w: f64,
    h: f64,
    rotation: f64,
    xfrm: Option<&Xfrm>,
    chart: Option<PptxChart>,
    diagram: Option<PptxDiagram>,
    ole: Option<PptxOle>,
) -> PptxShape {
    let c_nv_pr = node
        .child("nvGraphicFramePr")
        .and_then(|nv| nv.child("cNvPr"));
    PptxShape {
        kind: kind.into(),
        x: xy.0,
        y: xy.1,
        w,
        h,
        rotation: Some(rotation),
        geom: None,
        fill: None,
        stroke: None,
        stroke_width: None,
        dash: None,
        paragraphs: Vec::new(),
        image: None,
        image_entry: None,
        duotone: None,
        anchor: None,
        padding: None,
        no_wrap: None,
        vert: None,
        round_adj: None,
        adjust: None,
        custom_path: None,
        custom_path_w: None,
        custom_path_h: None,
        shadow: None,
        head_end: None,
        tail_end: None,
        table: None,
        flip_h: xfrm.map(|f| f.flip_h).unwrap_or(false).then_some(true),
        flip_v: xfrm.map(|f| f.flip_v).unwrap_or(false).then_some(true),
        href: None,
        link_action: None,
        media_entry: None,
        media_kind: None,
        shape_id: shape_id_of(c_nv_pr),
        autofit: None,
        font_scale: None,
        ln_spc_reduction: None,
        chart,
        diagram,
        ole,
        crop: None,
    }
}

fn walk_sp_tree(
    container: &XmlNode,
    map: Map,
    ctx: &mut ShapeContext,
    out: &mut Vec<PptxShape>,
    static_shape: bool,
    group_fill: Option<&PptxFill>,
) {
    for child in &container.children {
        // nvGrpSpPr / grpSpPr 是 spTree / grpSp 的结构属性（每页 / 每组必有），
        // 不是可渲染形状：跳过，避免每页固定 2 条 unknown-element 误报。
        if matches!(child.local(), "nvGrpSpPr" | "grpSpPr") {
            continue;
        }
        match child.local() {
            "sp" => {
                if let Some(shape) = parse_sp_shape(child, map, ctx, static_shape, group_fill) {
                    out.push(shape);
                }
            }
            "pic" if !static_shape => {
                if let Some(shape) = parse_pic_shape(child, map, ctx) {
                    out.push(shape);
                }
            }
            "pic" => {
                if let Some(shape) = parse_pic_shape(child, map, ctx) {
                    out.push(shape);
                }
            }
            "graphicFrame" => {
                // SmartArt 预渲染绘图可能产出多个具体形状，原位替换占位形状。
                if let Some(shapes) = parse_graphic_frame_all(child, map, ctx) {
                    out.extend(shapes);
                }
            }
            "AlternateContent" => {
                // mc:AlternateContent：优先渲染 Fallback 分支（无扩展时也可显示），
                // 否则退回 Choice；仍记一条诊断说明存在替代内容。
                let c_nv_pr = child
                    .child("nvGraphicFramePr")
                    .or_else(|| child.child("nvSpPr"))
                    .and_then(|nv| nv.child("cNvPr"));
                let requires = child
                    .attr("Requires")
                    .or_else(|| child.attr("requires"))
                    .unwrap_or("");
                let branch = child.child("Fallback").or_else(|| child.child("Choice"));
                let mut nested = Vec::new();
                if let Some(b) = branch {
                    walk_sp_tree(b, map, ctx, &mut nested, static_shape, group_fill);
                }
                let rendered = nested.len();
                out.extend(nested);
                ctx.diagnose_at(
                    "alternate-content",
                    c_nv_pr,
                    Some("mc:AlternateContent"),
                    format!(
                        "替代内容 mc:AlternateContent（Requires=\"{requires}\"）已按 {rendered} 个回退形状渲染"
                    ),
                );
            }
            "cxnSp" => {
                if let Some(shape) = parse_line_shape(child, map, ctx) {
                    out.push(shape);
                }
            }
            "grpSp" => {
                let group_pr = child.child("grpSpPr");
                let gxfrm = group_pr.and_then(|p| p.child("xfrm"));
                let xfrm = gxfrm.and_then(parse_xfrm);
                let ch_off = gxfrm.and_then(|x| x.child("chOff"));
                let ch_ext = gxfrm.and_then(|x| x.child("chExt"));
                let child_map = match (xfrm, ch_off, ch_ext) {
                    (Some(g), Some(co), Some(ce)) => {
                        let cw = attr_f64(ce, "cx").unwrap_or(0.0);
                        let ch = attr_f64(ce, "cy").unwrap_or(0.0);
                        let co = (attr_f64(co, "x").unwrap_or(0.0), attr_f64(co, "y").unwrap_or(0.0));
                        group_child_map(&map, &g, co, (cw, ch))
                    }
                    _ => map,
                };
                let inherited_fill = child
                    .child("grpSpPr")
                    .and_then(|p| parse_fill(p, ctx.theme, ctx.clr_map))
                    .or_else(|| group_fill.cloned());
                walk_sp_tree(
                    child,
                    child_map,
                    ctx,
                    out,
                    static_shape,
                    inherited_fill.as_ref(),
                );
            }
            other => {
                let c_nv_pr = child
                    .child("nvSpPr")
                    .or_else(|| child.child("nvPicPr"))
                    .or_else(|| child.child("nvGraphicFramePr"))
                    .or_else(|| child.child("nvGrpSpPr"))
                    .or_else(|| child.child("nvCxnSpPr"))
                    .or_else(|| child.child("nvContentPartPr"))
                    .and_then(|nv| find_desc(nv, "cNvPr"));
                let tag = child.name.clone();
                ctx.diagnose_at(
                    "unknown-element",
                    c_nv_pr,
                    Some(&tag),
                    format!("未知元素 <{other}> 暂不支持，已跳过"),
                );
            }
        }
    }
}

// ── slide / layout / master 加载 ───────────────────────────

#[derive(Debug, Default)]
struct MasterInfo {
    placeholders: PlaceholderMap,
    title_size: f64,
    body_size: f64,
    other_size: f64,
    title_color: Option<String>,
    body_color: Option<String>,
    other_color: Option<String>,
    static_shapes: Vec<PptxShape>,
    background: Option<String>,
    background_fill: Option<PptxFill>,
    background_image: Option<String>,
}

#[derive(Debug, Default)]
struct LayoutInfo {
    placeholders: PlaceholderMap,
    static_shapes: Vec<PptxShape>,
    background: Option<String>,
    background_fill: Option<PptxFill>,
    background_image: Option<String>,
    show_master: bool,
    master_entry: Option<String>,
}

fn parse_placeholder_map(
    root: &XmlNode,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
) -> PlaceholderMap {
    let mut map = PlaceholderMap::new();
    let Some(sp_tree) = find_desc(root, "spTree") else {
        return map;
    };
    for node in sp_tree.children_named("sp") {
        let Some(ph) = find_ph(node) else {
            continue;
        };
        let xfrm = node
            .child("spPr")
            .and_then(|p| p.child("xfrm"))
            .and_then(parse_xfrm);
        let tx_body = node.child("txBody");
        let size = tx_body.and_then(first_def_rpr_size);
        let color = tx_body.and_then(|tb| lst_style_lvl1_color(tb, theme, clr_map));
        register_placeholder(&mut map, ph, xfrm, size, color);
    }
    map
}

fn parse_master(
    entry: &str,
    xml: &str,
    parts: &PptxParts,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
) -> MasterInfo {
    let Some(root) = parse_xml(xml) else {
        return MasterInfo::default();
    };
    let placeholders = parse_placeholder_map(&root, theme, clr_map);
    let mut title_size = 36.0;
    let mut body_size = 20.0;
    let mut other_size = 18.0;
    let mut title_color = None;
    let mut body_color = None;
    let mut other_color = None;
    if let Some(styles) = root.child("txStyles") {
        if let Some(ts) = styles.child("titleStyle") {
            if let Some(s) = style_lvl1_size(ts) {
                title_size = s;
            }
            title_color = style_lvl1_color(ts, theme, clr_map);
        }
        if let Some(bs) = styles.child("bodyStyle") {
            if let Some(s) = style_lvl1_size(bs) {
                body_size = s;
            }
            body_color = style_lvl1_color(bs, theme, clr_map);
        }
        if let Some(os) = styles.child("otherStyle") {
            if let Some(s) = style_lvl1_size(os) {
                other_size = s;
            }
            other_color = style_lvl1_color(os, theme, clr_map);
        }
    }
    let background_fill = parse_bg_fill(&root, theme, clr_map);
    let background = background_fill.as_ref().and_then(|f| match f {
        PptxFill::Solid { color } => Some(color.clone()),
        PptxFill::LinearGradient { .. } => None,
    });
    let mut master_rels_map: HashMap<String, String> = HashMap::new();
    let empty_links: LinkMap = HashMap::new();
    if let Some(rels_xml) = parts.master_rels.get(&rels_name_for(entry)) {
        for rel in parse_rels(rels_xml) {
            if rel.kind.ends_with("/image") {
                if let Some(path) = resolve_rel(entry, &rel.target) {
                    master_rels_map.insert(rel.id, path);
                }
            }
        }
    }
    let background_image = parse_bg_image(&root, &master_rels_map, parts);
    let mut static_shapes = Vec::new();
    if let Some(sp_tree) = root.child("cSld").and_then(|c| c.child("spTree")) {
        let empty_placeholders: PlaceholderMap = HashMap::new();
        let mut ignored = Vec::new();
        let mut ctx = ShapeContext {
            theme,
            clr_map,
            rels: &master_rels_map,
            links: &empty_links,
            parts,
            placeholders: &empty_placeholders,
            master_title_size: title_size,
            master_body_size: body_size,
            master_other_size: other_size,
            master_title_color: title_color.clone(),
            master_body_color: body_color.clone(),
            master_other_color: other_color.clone(),
            accent: theme.colors.get("accent1").cloned(),
            diagnostics: &mut ignored,
        };
        walk_sp_tree(
            sp_tree,
            Map::identity(),
            &mut ctx,
            &mut static_shapes,
            true,
            None,
        );
    }
    MasterInfo {
        placeholders,
        title_size,
        body_size,
        other_size,
        title_color,
        body_color,
        other_color,
        static_shapes,
        background,
        background_fill,
        background_image,
    }
}

fn parse_layout(
    entry: &str,
    xml: &str,
    parts: &PptxParts,
    theme: &Theme,
    clr_map: &HashMap<String, String>,
    master: &MasterInfo,
) -> LayoutInfo {
    let Some(root) = parse_xml(xml) else {
        return LayoutInfo::default();
    };
    let placeholders = parse_placeholder_map(&root, theme, clr_map);
    let background_fill = parse_bg_fill(&root, theme, clr_map);
    let background = background_fill.as_ref().and_then(|f| match f {
        PptxFill::Solid { color } => Some(color.clone()),
        PptxFill::LinearGradient { .. } => None,
    });
    let show_master = root
        .attr("showMasterSp")
        .map(|v| !v.eq_ignore_ascii_case("0") && !v.eq_ignore_ascii_case("false"))
        .unwrap_or(true);
    let mut layout_rels_map: HashMap<String, String> = HashMap::new();
    let empty_links: LinkMap = HashMap::new();
    let mut master_entry = None;
    if let Some(rels_xml) = parts.layout_rels.get(&rels_name_for(entry)) {
        for rel in parse_rels(rels_xml) {
            if rel.kind.ends_with("/slideMaster") {
                master_entry = resolve_rel(entry, &rel.target);
            } else if rel.kind.ends_with("/image") {
                if let Some(path) = resolve_rel(entry, &rel.target) {
                    layout_rels_map.insert(rel.id, path);
                }
            }
        }
    }
    let background_image = parse_bg_image(&root, &layout_rels_map, parts);
    let mut static_shapes = Vec::new();
    if let Some(sp_tree) = root.child("cSld").and_then(|c| c.child("spTree")) {
        let empty_placeholders: PlaceholderMap = HashMap::new();
        let mut ignored = Vec::new();
        let mut ctx = ShapeContext {
            theme,
            clr_map,
            rels: &layout_rels_map,
            links: &empty_links,
            parts,
            placeholders: &empty_placeholders,
            master_title_size: master.title_size,
            master_body_size: master.body_size,
            master_other_size: master.other_size,
            master_title_color: master.title_color.clone(),
            master_body_color: master.body_color.clone(),
            master_other_color: master.other_color.clone(),
            accent: theme.colors.get("accent1").cloned(),
            diagnostics: &mut ignored,
        };
        walk_sp_tree(
            sp_tree,
            Map::identity(),
            &mut ctx,
            &mut static_shapes,
            true,
            None,
        );
    }
    LayoutInfo {
        placeholders,
        static_shapes,
        background,
        background_fill,
        background_image,
        show_master: show_master && master_entry.is_some(),
        master_entry,
    }
}

pub struct RenderedSlide {
    pub shapes: Vec<PptxShape>,
    pub background: Option<String>,
    pub background_fill: Option<PptxFill>,
    pub background_image: Option<String>,
    pub animations: Vec<PptxAnimationStep>,
    pub diagnostics: Vec<PptxDiagnostic>,
}

// ── 入场动画（p:timing 务实子集，#2945）─────────────────────
//
// OOXML `<p:timing>` 结构为 tmRoot(par) → mainSeq(seq) → 点击组(par) →
// 效果(par) → 行为（set / animEffect / anim / animScale）。这里不建模完整
// 时间树：按文档序深度优先收集 `cTn@nodeType ∈ clickEffect|withEffect|
// afterEffect` 的效果节点，每个效果节点产出一步（目标 spid + 效果 token +
// 触发 + 延时）；未知节点跳过，无 timing / 无 spTgt 的效果不计步。

fn parse_timing_animations(root: &XmlNode) -> Vec<PptxAnimationStep> {
    let Some(timing) = root.child("timing") else {
        return Vec::new();
    };
    let Some(tn_lst) = timing.child("tnLst") else {
        return Vec::new();
    };
    let mut steps = Vec::new();
    for top in &tn_lst.children {
        collect_anim_steps(top, &mut steps);
    }
    steps
}

fn collect_anim_steps(node: &XmlNode, out: &mut Vec<PptxAnimationStep>) {
    if node.is("cTn") {
        if let Some(step) = parse_effect_step(node) {
            out.push(step);
            // effect 节点内部只有行为（set / anim*），不再下钻。
            return;
        }
    }
    for child in &node.children {
        collect_anim_steps(child, out);
    }
}

fn parse_effect_step(ctn: &XmlNode) -> Option<PptxAnimationStep> {
    let trigger = match ctn
        .attr("nodeType")
        .map(|v| v.to_ascii_lowercase())?
        .as_str()
    {
        "clickeffect" => PptxAnimTrigger::OnClick,
        "witheffect" => PptxAnimTrigger::WithPrevious,
        "aftereffect" => PptxAnimTrigger::AfterPrevious,
        _ => return None,
    };
    let shape_id = find_desc(ctn, "spTgt").and_then(|t| attr_f64(t, "spid"))?;
    let effect = anim_effect_kind(ctn);
    let delay_ms = ctn
        .attr("delay")
        .and_then(|v| v.trim().parse::<f64>().ok())
        .or_else(|| {
            ctn.child("stCondLst")
                .map(|lst| lst.children.iter().find_map(|cond| attr_f64(cond, "delay")))
                .unwrap_or(None)
        })
        .filter(|d| *d > 0.0);
    Some(PptxAnimationStep {
        shape_id,
        effect,
        trigger,
        delay_ms,
    })
}

fn anim_effect_kind(ctn: &XmlNode) -> String {
    if let Some(ae) = find_desc(ctn, "animEffect") {
        let filter = ae.attr("filter").unwrap_or("").trim().to_ascii_lowercase();
        let token = filter.split(['(', ' ']).next().unwrap_or("").to_string();
        if !token.is_empty() {
            return token;
        }
    }
    if find_desc(ctn, "animScale").is_some() {
        return "zoom".into();
    }
    if find_desc(ctn, "anim").is_some() {
        return "fly".into();
    }
    "appear".into()
}

pub fn parse_slide_size(presentation_xml: &str) -> (Option<f64>, Option<f64>) {
    let Some(root) = parse_xml(presentation_xml) else {
        return (None, None);
    };
    let Some(sz) = root.child("sldSz") else {
        return (None, None);
    };
    (attr_f64(sz, "cx"), attr_f64(sz, "cy"))
}

pub fn parse_slide_render(slide_entry: &str, slide_xml: &str, parts: &PptxParts) -> RenderedSlide {
    let theme = parse_theme(parts.theme_xml.as_deref().unwrap_or(""));
    let default_map = default_clr_map();
    let Some(root) = parse_xml(slide_xml) else {
        return RenderedSlide {
            shapes: Vec::new(),
            background: None,
            background_fill: None,
            background_image: None,
            animations: Vec::new(),
            diagnostics: Vec::new(),
        };
    };
    let clr_map = read_override_clr_map(&root, &default_map);

    let mut slide_rels_map: HashMap<String, String> = HashMap::new();
    let mut slide_links: LinkMap = HashMap::new();
    let mut layout_entry: Option<String> = None;
    if let Some(rels_xml) = parts.slide_rels.get(slide_entry) {
        for rel in parse_rels(rels_xml) {
            if rel.kind.ends_with("/slideLayout") {
                layout_entry = resolve_rel(slide_entry, &rel.target);
            } else if rel.kind.ends_with("/image") {
                if let Some(path) = resolve_rel(slide_entry, &rel.target) {
                    slide_rels_map.insert(rel.id.clone(), path.clone());
                    slide_links.insert(rel.id, (rel.kind, path, rel.external));
                }
            } else {
                // 超链接保留原始相对路径；包内媒体解析为 zip 条目中的路径。
                let target = if rel.external {
                    rel.target.clone()
                } else {
                    resolve_rel(slide_entry, &rel.target).unwrap_or_else(|| rel.target.clone())
                };
                slide_links.insert(rel.id, (rel.kind, target, rel.external));
            }
        }
    }

    // 布局的 master 入口在 layout 自己的 rels 中。
    let mut preliminary_layout = LayoutInfo::default();
    if let Some(le) = &layout_entry {
        if let Some(xml) = parts.layouts.get(le) {
            preliminary_layout =
                parse_layout(le, xml, parts, &theme, &default_map, &MasterInfo::default());
        }
    }
    let master_info = preliminary_layout
        .master_entry
        .as_ref()
        .and_then(|me| {
            parts
                .masters
                .get(me)
                .map(|xml| parse_master(me, xml, parts, &theme, &default_map))
        })
        .unwrap_or_default();
    let layout_info = layout_entry
        .as_ref()
        .and_then(|le| {
            parts
                .layouts
                .get(le)
                .map(|xml| parse_layout(le, xml, parts, &theme, &default_map, &master_info))
        })
        .unwrap_or_default();

    let mut placeholders = master_info.placeholders.clone();
    for (k, v) in &layout_info.placeholders {
        let entry = placeholders.entry(k.clone()).or_default();
        if v.xfrm.is_some() {
            entry.xfrm = v.xfrm.clone();
        }
        if v.size.is_some() {
            entry.size = v.size;
        }
        if v.color.is_some() {
            entry.color = v.color.clone();
        }
    }

    let mut diagnostics: Vec<PptxDiagnostic> = Vec::new();
    let mut ctx = ShapeContext {
        theme: &theme,
        clr_map: &clr_map,
        rels: &slide_rels_map,
        links: &slide_links,
        parts,
        placeholders: &placeholders,
        master_title_size: master_info.title_size,
        master_body_size: master_info.body_size,
        master_other_size: master_info.other_size,
        master_title_color: master_info.title_color.clone(),
        master_body_color: master_info.body_color.clone(),
        master_other_color: master_info.other_color.clone(),
        accent: theme.colors.get("accent1").cloned(),
        diagnostics: &mut diagnostics,
    };

    let mut shapes: Vec<PptxShape> = Vec::new();
    if layout_info.show_master {
        shapes.extend(master_info.static_shapes);
    } else if layout_entry.is_none() {
        shapes.extend(master_info.static_shapes);
    }
    shapes.extend(layout_info.static_shapes);
    if let Some(sp_tree) = root.child("cSld").and_then(|c| c.child("spTree")) {
        walk_sp_tree(sp_tree, Map::identity(), &mut ctx, &mut shapes, false, None);
    }

    let own_bg = root.child("cSld").and_then(|c| c.child("bg"));
    let background_fill = parse_bg_fill(&root, &theme, &clr_map)
        .or_else(|| layout_info.background_fill.clone())
        .or_else(|| master_info.background_fill.clone());
    let background = background_fill.as_ref().and_then(|f| match f {
        PptxFill::Solid { color } => Some(color.clone()),
        PptxFill::LinearGradient { .. } => None,
    });
    let background_image = if own_bg.is_some() {
        parse_bg_image(&root, &slide_rels_map, parts)
    } else if layout_info.background.is_some() || layout_info.background_image.is_some() {
        layout_info.background_image.clone()
    } else {
        master_info.background_image.clone()
    };

    RenderedSlide {
        shapes,
        background,
        background_fill,
        background_image,
        animations: parse_timing_animations(&root),
        diagnostics,
    }
}
