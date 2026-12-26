//! excalidraw 只读查看（format-readonly-diagrams task3）：检测 + 读文本 + 受控静态场景节点。
//!
//! 只读、零执行：excalidraw 是**文本 JSON**（不是 zip），直接读文本，受单文件大小
//! 上限约束；不执行其中任何指令、不解析为 HTML / 不注入 DOM、不发起网络请求。
//!
//! 检测按「扩展名 `.excalidraw`（大小写不敏感）+ 内容为 JSON（含 `type:
//! "excalidraw"` 与 `elements` 数组）」判定；扩展名命中但内容不符 → 可读错误
//! （「不是有效的 Excalidraw 画布」），扩展名与内容冲突时以内容为准。
//!
//! 解析为受控节点闭集（`scene.elements[]`：`type` + `x` / `y` / `width` /
//! `height` + `text` + `points` + 描边 / 填充色最小集）；未知元素类型跳过并聚合
//! 告警，不 panic、不整份失败、不吞文本。

use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::AppHandle;

use crate::errors::AppError;

/// 原子写：同目录临时文件 + rename（与 `commands/file.rs::save_file` 同型）。
/// 临时文件落在目标同目录，rename 在同一文件系统内才是原子的。
fn write_text_atomic(target: &Path, content: &str) -> Result<(), AppError> {
    let dir = target.parent().unwrap_or_else(|| std::path::Path::new("."));
    let tmp = tempfile::NamedTempFile::new_in(dir).map_err(|e| AppError::Io {
        context: "create temp file".into(),
        source: e,
    })?;
    std::fs::write(tmp.path(), content.as_bytes()).map_err(|e| AppError::Io {
        context: "write temp file".into(),
        source: e,
    })?;
    tmp.persist(target).map_err(|e| AppError::Io {
        context: "persist temp file".into(),
        source: e.error,
    })?;
    Ok(())
}

/// 原子写字节（与 `write_text_atomic` 同型，供 `.excalidraw.md` 回写）。
fn write_bytes_atomic(target: &Path, bytes: &[u8]) -> Result<(), AppError> {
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

/// 计算文件 sha256（64 位十六进制）；复用索引扫描的同一实现。
fn sha256_of_file(path: &Path) -> Result<String, AppError> {
    crate::index::scan::sha256_file(path).map_err(|e| AppError::Io {
        context: format!("计算 {} 的 sha256", path.display()),
        source: e,
    })
}

/// 计算字节串的 sha256（64 位十六进制）。读取源码时对同一批已读字节求哈希，
/// 避免「读内容」与「再读文件求哈希」之间磁盘变化导致基线错位。
fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// 校验路径是 excalidraw 容器：`.excalidraw` / `.excalidraw.md` /
/// `.excalidraw.svg` / `.excalidraw.png`（大小写不敏感），以及**裸 `.md`**——
/// 内容命中 Obsidian Excalidraw 白板（frontmatter `excalidraw-plugin:` +
/// `## Drawing`）时按 md 容器处理（1.3 / D4）。
/// 读 / 存命令按此分流；扩展名不符且内容不命中给可读错误。
fn ensure_excalidraw_container(path: &Path) -> Result<ExcalidrawContainer, AppError> {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.to_ascii_lowercase())
        .unwrap_or_default();
    if name.ends_with(".excalidraw.md") {
        return Ok(ExcalidrawContainer::Markdown);
    }
    if let Some(format) = crate::excalidraw_image::image_format_of(path) {
        return Ok(match format {
            crate::excalidraw_image::ExcalidrawImageFormat::Svg => ExcalidrawContainer::ImageSvg,
            crate::excalidraw_image::ExcalidrawImageFormat::Png => ExcalidrawContainer::ImagePng,
        });
    }
    if path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("excalidraw"))
        .unwrap_or(false)
    {
        return Ok(ExcalidrawContainer::Native);
    }
    // 裸 `.md`：读文本做内容嗅探（读失败按错误处理，不静默降级）。
    let is_bare_markdown = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("md"))
        .unwrap_or(false);
    if is_bare_markdown && crate::excalidraw_markdown::is_excalidraw_markdown_content(&read_text_limited(path)?)
    {
        return Ok(ExcalidrawContainer::Markdown);
    }
    Err(validation(
        "excalidraw",
        "不是有效的 Excalidraw 画布（扩展名须为 .excalidraw / .excalidraw.md / .excalidraw.svg / .excalidraw.png，或内容为 Obsidian Excalidraw 的 .md）",
    ))
}

/// excalidraw 容器格式（原生 JSON / Obsidian Markdown / SVG / PNG）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ExcalidrawContainer {
    Native,
    Markdown,
    ImageSvg,
    ImagePng,
}

impl ExcalidrawContainer {
    fn format_label(self) -> &'static str {
        match self {
            Self::Native => "excalidraw",
            Self::Markdown => "excalidraw-md",
            Self::ImageSvg => "excalidraw-svg",
            Self::ImagePng => "excalidraw-png",
        }
    }
}

/// 校验文本是合法 excalidraw 场景 JSON（`type:"excalidraw"` + `elements` 数组）。
fn ensure_scene_json(text: &str) -> Result<(), AppError> {
    let value: serde_json::Value = serde_json::from_str(text)
        .map_err(|e| validation("excalidraw", format!("不是有效的 Excalidraw 画布：{e}")))?;
    let type_ok = value
        .get("type")
        .and_then(|v| v.as_str())
        .map(|t| t.eq_ignore_ascii_case("excalidraw"))
        .unwrap_or(false);
    let elements_ok = value.get("elements").map(|v| v.is_array()).unwrap_or(false);
    if !type_ok || !elements_ok {
        return Err(validation(
            "excalidraw",
            "不是有效的 Excalidraw 画布（缺少 type \"excalidraw\" 或 elements 数组）",
        ));
    }
    Ok(())
}

/// 原始源码读取结果：未改写的磁盘字节 + 读取时的 sha256（保存冲突校验基线）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExcalidrawSource {
    pub format: String,
    /// 原始 UTF-8 文本（逐字节等于磁盘内容）。
    pub content: String,
    /// 读取时磁盘字节的 sha256（64 位十六进制）。
    pub base_sha256: String,
    pub editable: bool,
}

/// 保存结果：新磁盘字节的 sha256 + 字节数。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExcalidrawSaveResult {
    pub sha256: String,
    pub bytes: usize,
}

/// excalidraw 单文件大小上限（32MB，excalidraw-editor 1.3 / A-3.1）。
/// 超限整体失败并聚合告警，不产生半开页签。
pub(crate) const MAX_DIAGRAM_TEXT_BYTES: u64 = 32 * 1024 * 1024;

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

/// 受控元素类型闭集（对外节点；未知类型跳过并聚合告警）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RawKind {
    Rectangle,
    Ellipse,
    Diamond,
    Text,
    Arrow,
    Line,
    Freedraw,
    Image,
}

impl RawKind {
    /// 从 excalidraw 元素的 `type` 字段识别受控类型；未知返回 None。
    fn from_type(t: &str) -> Option<Self> {
        match t {
            "rectangle" => Some(Self::Rectangle),
            "ellipse" => Some(Self::Ellipse),
            "diamond" => Some(Self::Diamond),
            "text" => Some(Self::Text),
            "arrow" => Some(Self::Arrow),
            "line" => Some(Self::Line),
            "freedraw" => Some(Self::Freedraw),
            "image" => Some(Self::Image),
            _ => None,
        }
    }

    /// 对外受控类型名（小写，前端按名渲染 SVG）。
    fn as_str(self) -> &'static str {
        match self {
            Self::Rectangle => "rectangle",
            Self::Ellipse => "ellipse",
            Self::Diamond => "diamond",
            Self::Text => "text",
            Self::Arrow => "arrow",
            Self::Line => "line",
            Self::Freedraw => "freedraw",
            Self::Image => "image",
        }
    }
}

/// 单个嵌入文件（scene 顶层 `files` map 的一项）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExcalidrawFile {
    pub id: String,
    pub mime_type: String,
    pub data_url: String,
}

/// 单个 freedraw 元素 pressures 数组最多保留的项数（前端变宽占位用）。
const MAX_PRESSURES_KEPT: usize = 64;

/// 从 JSON 值取字符串 Option（空串视为缺失）。
fn opt_str(value: Option<&serde_json::Value>) -> Option<String> {
    value
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// 从 JSON 值取 f64 数组 Option（截断至前 `MAX_PRESSURES_KEPT` 项）。
fn opt_pressures(value: Option<&serde_json::Value>) -> Option<Vec<f64>> {
    let arr = value.and_then(|v| v.as_array())?;
    if arr.is_empty() {
        return None;
    }
    let kept: Vec<f64> = arr
        .iter()
        .filter_map(|v| v.as_f64())
        .take(MAX_PRESSURES_KEPT)
        .collect();
    if kept.is_empty() {
        None
    } else {
        Some(kept)
    }
}

/// 渲染级不支持项诊断：`kind` 为稳定 token，`element_id` 关联元素（无则 None），
/// `detail` 为人类可读说明。空数组不下发（无诊断页零残留）；前端据此渲染原位
/// 占位卡 + 聚合徽标。与 PPTX 2.2 `PptxDiagnostic` 同构。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExcalidrawDiagnostic {
    /// unknown-element | unsupported-fill | unsupported-font |
    /// unsupported-pressures | unsupported-frame | file-invalid | file-too-large
    pub kind: String,
    /// 关联元素 id（未知 / 画框 / 填充 / 字体 / 压感；files 类无元素 id）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub element_id: Option<String>,
    pub detail: String,
}

/// 受控静态场景：元素闭集 + 嵌入文件 + SourceRef 锚点（每元素 `{elementId, kind}`）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExcalidrawScene {
    pub elements: Vec<ExcalidrawElement>,
    /// 嵌入文件（`files` map，仅 data:image/ 且 ≤上限）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<ExcalidrawFile>,
    /// 元素锚点（SourceRef `unitId` + 类型；空 id 元素跳过）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub anchors: Vec<ExcalidrawAnchor>,
    /// 渲染级不支持项诊断（未知元素 / 填充纹理 / 字体 / 压感 / 画框 / files）；
    /// 空数组不下发（无诊断页零残留）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub diagnostics: Vec<ExcalidrawDiagnostic>,
}

/// 元素锚点：元素 id + 受控类型（SourceRef `unitId` / 类型定位）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExcalidrawAnchor {
    pub element_id: String,
    pub kind: String,
}

/// 受控静态场景元素：几何 / 颜色 / 文本最小集（字段缺失容错为默认值）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExcalidrawElement {
    /// 元素 id（绑定文字 / 容器关联用）。
    pub id: String,
    /// 受控类型：rectangle / ellipse / diamond / text / arrow / line / freedraw。
    pub kind: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub angle: f64,
    pub stroke_color: String,
    pub background_color: String,
    /// 文本元素的文字内容（其余类型为 None）。
    pub text: Option<String>,
    /// 文本字号（其余类型为 None）。
    pub font_size: Option<f64>,
    /// 连线 / 自由笔的相对点集（其余类型为空）。
    pub points: Vec<(f64, f64)>,
    /// 绑定文字所属容器元素 id（`containerId`）；决定文字在容器内居中/换行。
    pub container_id: Option<String>,
    /// 文字水平对齐（left / center / right）。
    pub text_align: Option<String>,
    /// 文字垂直对齐（top / middle / bottom）。
    pub vertical_align: Option<String>,
    /// 描边宽度（px，Excalidraw `strokeWidth`）。
    pub stroke_width: Option<f64>,
    /// 手绘粗糙度（Excalidraw `roughness`：0 建筑师 / 1 艺术家 / 2 卡通）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub roughness: Option<f64>,
    /// 手绘随机种子（Excalidraw `seed`，决定 roughjs 抖动形态）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seed: Option<f64>,
    /// 元素不透明度（0..1）。
    pub opacity: Option<f64>,
    /// 是否圆角（`roundness` 非空）。
    pub rounded: bool,
    /// 线型（`strokeStyle`：solid / dashed / dotted）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stroke_style: Option<String>,
    /// 起点箭头（`startArrowhead`：arrow / triangle / dot / bar / claw）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub arrowhead_start: Option<String>,
    /// 终点箭头（`endArrowhead`）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub arrowhead_end: Option<String>,
    /// 填充纹理（`fillStyle`：hachure / cross-hatch / solid-zigzag 等）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill_style: Option<String>,
    /// 字体族（`fontFamily`，透传给前端占位）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_family: Option<String>,
    /// 图片文件 id（`fileId`，在 `files` 里查 dataURL）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_id: Option<String>,
    /// 自由笔压感（截断至前 64 项，前端变宽占位）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pressures: Option<Vec<f64>>,
}

impl ExcalidrawElement {
    fn new(kind: RawKind) -> Self {
        Self {
            id: String::new(),
            kind: kind.as_str().to_string(),
            x: 0.0,
            y: 0.0,
            width: 0.0,
            height: 0.0,
            angle: 0.0,
            stroke_color: String::new(),
            background_color: String::new(),
            text: None,
            font_size: None,
            points: Vec::new(),
            container_id: None,
            text_align: None,
            vertical_align: None,
            stroke_width: None,
            roughness: None,
            seed: None,
            opacity: None,
            rounded: false,
            stroke_style: None,
            arrowhead_start: None,
            arrowhead_end: None,
            fill_style: None,
            font_family: None,
            image_id: None,
            pressures: None,
        }
    }
}

/// Excalidraw 默认可渲染字体族集合：`"1"` = 手写体（Virgil）、`"2"` = 正常
/// （Helvetica）、`"3"` = 等宽（Cascadia）；空串视为未指定（按默认渲染）。
/// 其余显式 fontFamily 值（如 `"Comic Shanns"` / `"Nunito"` / `"Lilita"`）不在
/// 本地字体集内 → 产 `unsupported-font` 诊断，前端按默认字体渲染。
const RENDERABLE_FONT_FAMILIES: [&str; 4] = ["", "1", "2", "3"];

/// 填充纹理可渲染值集合：仅 `solid`（纯色填充）与空（无填充）可渲染；
/// `hachure` / `cross-hatch` / `solid-zigzag` 等纹理填充暂不支持 → 产
/// `unsupported-fill` 诊断，前端渲染原位占位卡。
const RENDERABLE_FILL_STYLES: [&str; 2] = ["", "solid"];

#[derive(Debug, Default)]
struct ExcalidrawParseState {
    diagnostics: Vec<ExcalidrawDiagnostic>,
}

impl ExcalidrawParseState {
    fn warn(&mut self, diagnostic: ExcalidrawDiagnostic) {
        let already = self
            .diagnostics
            .iter()
            .any(|d| d.kind == diagnostic.kind && d.element_id == diagnostic.element_id);
        if !already {
            self.diagnostics.push(diagnostic);
        }
    }

    fn warn_element(
        &mut self,
        kind: impl Into<String>,
        element_id: Option<String>,
        detail: impl Into<String>,
    ) {
        self.warn(ExcalidrawDiagnostic {
            kind: kind.into(),
            element_id,
            detail: detail.into(),
        });
    }
}

/// 从 JSON 值取 f64（数字或数字字符串），缺失 / 非法 → 默认值。
fn num(value: Option<&serde_json::Value>, default: f64) -> f64 {
    value
        .and_then(|v| {
            v.as_f64()
                .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
        })
        .unwrap_or(default)
}

/// 从 JSON 值取字符串，缺失 → 默认串。
fn str_field(value: Option<&serde_json::Value>, default: &str) -> String {
    value
        .and_then(|v| v.as_str())
        .unwrap_or(default)
        .to_string()
}

/// 解析 `points` 数组为相对点集（`[x,y]` 二元组）；畸形点跳过。
fn parse_points(value: Option<&serde_json::Value>) -> Vec<(f64, f64)> {
    let arr = match value.and_then(|v| v.as_array()) {
        Some(a) => a,
        None => return Vec::new(),
    };
    arr.iter()
        .filter_map(|pair| {
            let x = pair.get(0)?.as_f64()?;
            let y = pair.get(1)?.as_f64()?;
            Some((x, y))
        })
        .collect()
}

/// 检测路径是否为 excalidraw：扩展名 `.excalidraw`（大小写不敏感）+ 内容为
/// JSON（含 `type: "excalidraw"` 与 `elements` 数组），三条件全中才判 excalidraw。
///
/// 扩展名命中但内容不符 → 可读错误（不 panic）；扩展名与内容冲突时以内容为准
/// （防改名伪装）。超限整体失败并聚合告警。
pub fn detect_excalidraw(path: &Path) -> Result<(), AppError> {
    let container = ensure_excalidraw_container(path)?;
    let scene_text = match container {
        ExcalidrawContainer::Native => read_text_limited(path)?,
        ExcalidrawContainer::Markdown => {
            let text = read_text_limited(path)?;
            crate::excalidraw_markdown::decode_drawing_markdown(&text)?.scene_json
        }
        ExcalidrawContainer::ImageSvg => {
            let bytes = read_bytes_limited(path)?;
            let text = String::from_utf8(bytes)
                .map_err(|_| validation("excalidraw", "不是有效的 SVG 图片（非 UTF-8）"))?;
            crate::excalidraw_image::decode_svg_scene(&text)?
        }
        ExcalidrawContainer::ImagePng => {
            let bytes = read_bytes_limited(path)?;
            crate::excalidraw_image::decode_png_scene(&bytes)?
        }
    };
    let value: serde_json::Value = serde_json::from_str(&scene_text)
        .map_err(|e| validation("excalidraw", format!("不是有效的 Excalidraw 画布：{e}")))?;

    let type_ok = value
        .get("type")
        .and_then(|v| v.as_str())
        .map(|t| t.eq_ignore_ascii_case("excalidraw"))
        .unwrap_or(false);
    let elements_ok = value.get("elements").map(|v| v.is_array()).unwrap_or(false);
    if !type_ok || !elements_ok {
        return Err(validation(
            "excalidraw",
            "不是有效的 Excalidraw 画布（缺少 type \"excalidraw\" 或 elements 数组）",
        ));
    }
    Ok(())
}

/// 受限读文本：单文件大小上限内整体读取，超限整体失败（不产生部分结果）。
fn read_text_limited(path: &Path) -> Result<String, AppError> {
    let mut file =
        std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    // 真实文件大小（读到的只有上限 + 1 字节；报错要报文件本身的大小）。
    let file_len = file.metadata().map(|m| m.len()).ok();
    let mut buf = String::new();
    // 按上限 + 1 读取，超出即拒（防超大文本）。
    file.by_ref()
        .take(MAX_DIAGRAM_TEXT_BYTES + 1)
        .read_to_string(&mut buf)
        .map_err(|e| io(&format!("读取 {}", path.display()), e))?;
    if buf.len() as u64 > MAX_DIAGRAM_TEXT_BYTES {
        let reported = file_len.unwrap_or(buf.len() as u64);
        return Err(validation(
            "excalidraw",
            format!(
                "Excalidraw 画布文本 {reported} 字节超过上限 {MAX_DIAGRAM_TEXT_BYTES}"
            ),
        ));
    }
    Ok(buf)
}

/// 解析 excalidraw 文本为受控静态场景节点（元素闭集）。
///
/// 未知元素类型跳过并聚合告警；字段缺失容错为默认值（不 panic）；病态 JSON /
/// 缺 `elements` → 可读错误。
pub fn parse_excalidraw_scene(text: &str) -> Result<ExcalidrawScene, AppError> {
    let value: serde_json::Value = serde_json::from_str(text)
        .map_err(|e| validation("excalidraw", format!("不是有效的 Excalidraw 画布：{e}")))?;

    let elements = value
        .get("elements")
        .and_then(|v| v.as_array())
        .ok_or_else(|| {
            validation(
                "excalidraw",
                "不是有效的 Excalidraw 画布（缺少 elements 数组）",
            )
        })?;

    let mut state = ExcalidrawParseState::default();
    let mut parsed = Vec::new();
    for (index, raw) in elements.iter().enumerate() {
        if raw
            .get("isDeleted")
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
        {
            continue;
        }
        let raw_type = raw.get("type").and_then(|v| v.as_str()).unwrap_or("");
        let element_id = opt_str(raw.get("id"));
        // frame 是已知但暂不渲染的类型：与「未知元素」区分，给专门诊断。
        if raw_type == "frame" {
            state.warn_element(
                "unsupported-frame",
                element_id,
                format!("第 {index} 个元素为画框（frame），暂不支持，已跳过"),
            );
            continue;
        }
        let kind = match RawKind::from_type(raw_type) {
            Some(k) => k,
            None => {
                state.warn_element(
                    "unknown-element",
                    element_id,
                    format!("第 {index} 个元素类型未知，已跳过：{raw_type}"),
                );
                continue;
            }
        };
        let mut el = ExcalidrawElement::new(kind);
        el.id = str_field(raw.get("id"), "");
        el.x = num(raw.get("x"), 0.0);
        el.y = num(raw.get("y"), 0.0);
        el.width = num(raw.get("width"), 0.0);
        el.height = num(raw.get("height"), 0.0);
        el.angle = num(raw.get("angle"), 0.0);
        el.stroke_color = str_field(raw.get("strokeColor"), "");
        el.background_color = str_field(raw.get("backgroundColor"), "");
        el.points = parse_points(raw.get("points"));
        el.container_id = raw
            .get("containerId")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        el.text_align = raw
            .get("textAlign")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        el.vertical_align = raw
            .get("verticalAlign")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        el.stroke_width = raw.get("strokeWidth").and_then(|v| v.as_f64());
        el.roughness = raw.get("roughness").and_then(|v| v.as_f64());
        el.seed = raw.get("seed").and_then(|v| v.as_f64());
        el.opacity = raw.get("opacity").and_then(|v| v.as_f64());
        el.rounded = raw.get("roundness").map(|v| !v.is_null()).unwrap_or(false);
        el.stroke_style = opt_str(raw.get("strokeStyle"));
        el.arrowhead_start = opt_str(raw.get("startArrowhead"));
        // Excalidraw 官方 restore 默认：箭头缺 `endArrowhead` 键时默认 "arrow"；
        // 显式 null 表示无箭头（保持 None）。
        el.arrowhead_end = match raw.get("endArrowhead") {
            None => (kind == RawKind::Arrow).then(|| "arrow".to_string()),
            Some(v) => opt_str(Some(v)),
        };
        el.fill_style = opt_str(raw.get("fillStyle"));
        el.font_family = opt_str(raw.get("fontFamily"));
        el.image_id = opt_str(raw.get("fileId"));
        el.pressures = opt_pressures(raw.get("pressures"));
        if kind == RawKind::Text {
            el.text = Some(str_field(raw.get("text"), ""));
            el.font_size = raw.get("fontSize").and_then(|v| {
                v.as_f64()
                    .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
            });
        }
        // 填充纹理：仅 solid / 无填充可渲染，其余（hachure / cross-hatch /
        // solid-zigzag 等）产诊断，前端渲染原位占位卡。
        if let Some(fill) = el.fill_style.as_deref() {
            if !RENDERABLE_FILL_STYLES.contains(&fill) {
                state.warn_element(
                    "unsupported-fill",
                    el.id.clone().into(),
                    format!("元素 {} 的填充纹理「{fill}」暂不支持，按纯色渲染", el.id),
                );
            }
        }
        // 字体族：仅 Excalidraw 默认可渲染集合（"1"/"2"/"3"/空）可渲染，
        // 其余显式值产诊断，前端按默认字体渲染。
        if let Some(font) = el.font_family.as_deref() {
            if !RENDERABLE_FONT_FAMILIES.contains(&font) {
                state.warn_element(
                    "unsupported-font",
                    el.id.clone().into(),
                    format!("元素 {} 的字体「{font}」暂不支持，按默认字体渲染", el.id),
                );
            }
        }
        // 压感笔迹：freedraw 带 pressures 数组时宽度变化暂不支持，产诊断。
        if kind == RawKind::Freedraw {
            if let Some(pressures) = el.pressures.as_ref() {
                if !pressures.is_empty() {
                    state.warn_element(
                        "unsupported-pressures",
                        el.id.clone().into(),
                        format!("元素 {} 的压感笔迹宽度暂不支持，按均匀描边渲染", el.id),
                    );
                }
            }
        }
        parsed.push(el);
    }

    let files = parse_files(value.get("files"), &mut state);

    if !state.diagnostics.is_empty() {
        tracing::warn!(
            count = state.diagnostics.len(),
            "excalidraw 解析跳过 {} 个未知 / 不支持元素",
            state.diagnostics.len()
        );
    }
    // 锚点与元素一一对应；空 id 元素不产锚点（无法定位）。
    let anchors = parsed
        .iter()
        .filter(|el| !el.id.is_empty())
        .map(|el| ExcalidrawAnchor {
            element_id: el.id.clone(),
            kind: el.kind.clone(),
        })
        .collect();
    Ok(ExcalidrawScene {
        elements: parsed,
        files,
        anchors,
        diagnostics: state.diagnostics,
    })
}

/// 解析 scene 顶层 `files` map：仅接受 `data:image/` 前缀且单文件 ≤ 上限；
/// 超限 / 非图片 / 畸形跳过并聚合告警。
fn parse_files(
    value: Option<&serde_json::Value>,
    state: &mut ExcalidrawParseState,
) -> Vec<ExcalidrawFile> {
    let map = match value.and_then(|v| v.as_object()) {
        Some(m) => m,
        None => return Vec::new(),
    };
    let mut files = Vec::new();
    for (id, entry) in map {
        let data_url = match entry.get("dataURL").and_then(|v| v.as_str()) {
            Some(s) => s,
            None => {
                state.warn_element(
                    "file-invalid",
                    None,
                    format!("文件 {id} 缺 dataURL，已跳过"),
                );
                continue;
            }
        };
        if !data_url.starts_with("data:image/") {
            state.warn_element(
                "file-invalid",
                None,
                format!("文件 {id} 的 dataURL 非图片（data:image/ 前缀），已跳过"),
            );
            continue;
        }
        if data_url.len() as u64 > MAX_DIAGRAM_TEXT_BYTES {
            state.warn_element(
                "file-too-large",
                None,
                format!(
                    "文件 {id} dataURL {} 字节超过上限 {MAX_DIAGRAM_TEXT_BYTES}，已跳过",
                    data_url.len()
                ),
            );
            continue;
        }
        files.push(ExcalidrawFile {
            id: id.clone(),
            mime_type: str_field(entry.get("mimeType"), ""),
            data_url: data_url.to_string(),
        });
    }
    files
}

/// 受限读字节：单文件大小上限内整体读取，超限整体失败（不产生部分结果）。
fn read_bytes_limited(path: &Path) -> Result<Vec<u8>, AppError> {
    let mut file =
        std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let file_len = file.metadata().map(|m| m.len()).ok();
    let mut buf = Vec::new();
    file.by_ref()
        .take(MAX_DIAGRAM_TEXT_BYTES + 1)
        .read_to_end(&mut buf)
        .map_err(|e| io(&format!("读取 {}", path.display()), e))?;
    if buf.len() as u64 > MAX_DIAGRAM_TEXT_BYTES {
        let reported = file_len.unwrap_or(buf.len() as u64);
        return Err(validation(
            "excalidraw",
            format!(
                "Excalidraw 画布文本 {reported} 字节超过上限 {MAX_DIAGRAM_TEXT_BYTES}"
            ),
        ));
    }
    Ok(buf)
}

/// 组合 task3：从 excalidraw 路径受限读字节并解析为受控静态场景节点。
pub fn parse_excalidraw_document(path: &Path) -> Result<ExcalidrawScene, AppError> {
    let container = ensure_excalidraw_container(path)?;
    let scene_text = match container {
        ExcalidrawContainer::Native => read_text_limited(path)?,
        ExcalidrawContainer::Markdown => {
            let text = read_text_limited(path)?;
            crate::excalidraw_markdown::decode_drawing_markdown(&text)?.scene_json
        }
        ExcalidrawContainer::ImageSvg => {
            let bytes = read_bytes_limited(path)?;
            let text = String::from_utf8(bytes)
                .map_err(|_| validation("excalidraw", "不是有效的 SVG 图片（非 UTF-8）"))?;
            crate::excalidraw_image::decode_svg_scene(&text)?
        }
        ExcalidrawContainer::ImagePng => {
            let bytes = read_bytes_limited(path)?;
            crate::excalidraw_image::decode_png_scene(&bytes)?
        }
    };
    parse_excalidraw_scene(&scene_text)
}

/// 只读查看入口（format-readonly-diagrams task3）：从 excalidraw 路径受限读文本
/// 并解析为受控静态场景节点，序列化为 camelCase JSON 供前端只读 SVG 渲染。
///
/// 薄壳：读取 / 解析全在同步函数内完成（文件读取 + JSON 解析均为阻塞 IO），
/// 用 `spawn_blocking` 移出异步运行时线程。零执行、只读文本。
#[tauri::command]
pub async fn read_excalidraw_document(
    app: AppHandle,
    path: String,
) -> Result<ExcalidrawScene, AppError> {
    let _ = app;
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || parse_excalidraw_document(&target))
        .await
        .map_err(|e| AppError::Validation {
            context: "excalidraw".into(),
            message: format!("excalidraw 解析任务失败：{e}"),
        })?
}

/// 编辑态原始源码读取（excalidraw-editor 1.2 / A-2.1）：返回磁盘原始字节 +
/// 读取时 sha256，供编辑态 `initialData` 与保存冲突校验。
#[tauri::command]
pub async fn read_excalidraw_source(
    app: AppHandle,
    path: String,
) -> Result<ExcalidrawSource, AppError> {
    let _ = app;
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || read_excalidraw_source_sync(&target))
        .await
        .map_err(|e| AppError::Validation {
            context: "excalidraw".into(),
            message: format!("excalidraw 源码读取任务失败：{e}"),
        })?
}

fn read_excalidraw_source_sync(path: &Path) -> Result<ExcalidrawSource, AppError> {
    let container = ensure_excalidraw_container(path)?;
    let raw = read_bytes_limited(path)?;
    let (scene_json, editable) = match container {
        ExcalidrawContainer::Native => {
            let content = String::from_utf8(raw.clone())
                .map_err(|_| validation("excalidraw", "不是有效的 Excalidraw 画布（非 UTF-8）"))?;
            ensure_scene_json(&content)?;
            (content, true)
        }
        ExcalidrawContainer::Markdown => {
            let content = String::from_utf8(raw.clone())
                .map_err(|_| validation("excalidraw", "不是有效的 Obsidian Excalidraw 文档（非 UTF-8）"))?;
            let decoded = crate::excalidraw_markdown::decode_drawing_markdown(&content)?;
            ensure_scene_json(&decoded.scene_json)?;
            // locked 文档只读：返回场景 JSON 供预览，但 editable=false 让前端不出编辑入口。
            (decoded.scene_json, !decoded.locked)
        }
        ExcalidrawContainer::ImageSvg => {
            let text = String::from_utf8(raw.clone())
                .map_err(|_| validation("excalidraw", "不是有效的 SVG 图片（非 UTF-8）"))?;
            let scene = crate::excalidraw_image::decode_svg_scene(&text)?;
            ensure_scene_json(&scene)?;
            (scene, true)
        }
        ExcalidrawContainer::ImagePng => {
            let scene = crate::excalidraw_image::decode_png_scene(&raw)?;
            ensure_scene_json(&scene)?;
            (scene, true)
        }
    };
    let base_sha256 = sha256_hex(&raw);
    Ok(ExcalidrawSource {
        format: container.format_label().into(),
        content: scene_json,
        base_sha256,
        editable,
    })
}

/// 编辑态手动保存（excalidraw-editor 1.2 / A-2.2）：先校验磁盘未被外部改写
/// （sha256 != base_sha256 → 拒绝、不写盘），再校验场景 JSON 与大小上限，
/// 最后原子写回原路径。
#[tauri::command]
pub async fn save_excalidraw_document(
    app: AppHandle,
    path: String,
    content: String,
    base_sha256: String,
    format: Option<String>,
) -> Result<ExcalidrawSaveResult, AppError> {
    let target = PathBuf::from(&path);
    // 与 `save_file` 一致：允许资源协议访问该文件 / 目录（保存后预览可读）。
    crate::commands::file::allow_asset_scope_for_path(&app, &target);
    tokio::task::spawn_blocking(move || {
        save_excalidraw_sync(&target, &content, &base_sha256, format.as_deref())
    })
    .await
    .map_err(|e| AppError::Validation {
        context: "excalidraw".into(),
        message: format!("excalidraw 保存任务失败：{e}"),
    })?
}

fn save_excalidraw_sync(
    path: &Path,
    content: &str,
    base_sha256: &str,
    format: Option<&str>,
) -> Result<ExcalidrawSaveResult, AppError> {
    let container = ensure_excalidraw_container(path)?;
    // 图片容器：content 是完整图片字节的 base64（官方导出重绘 + 内嵌 scene），
    // 直接解码写盘；场景 JSON 由官方导出内嵌，Rust 不再重嵌。
    if let Some(image_format) = crate::excalidraw_image::image_format_of(path) {
        let expected = image_format.label();
        if let Some(provided) = format {
            if provided != expected {
                return Err(validation(
                    "excalidraw",
                    format!("保存格式与扩展名不符（期望 {expected}，收到 {provided}）"),
                ));
            }
        }
        use base64::Engine as _;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(content.trim())
            .map_err(|e| validation("excalidraw", format!("图片字节解码失败：{e}")))?;
        if bytes.len() as u64 > MAX_DIAGRAM_TEXT_BYTES {
            return Err(validation(
                "excalidraw",
                format!(
                    "Excalidraw 画布文本 {} 字节超过上限 {MAX_DIAGRAM_TEXT_BYTES}",
                    bytes.len()
                ),
            ));
        }
        let current = sha256_of_file(path)?;
        if current != base_sha256 {
            return Err(validation(
                "excalidraw",
                "文件已被外部修改，未覆盖磁盘内容；请取消后重新进入编辑再保存",
            ));
        }
        write_bytes_atomic(path, &bytes)?;
        let sha256 = sha256_hex(&bytes);
        return Ok(ExcalidrawSaveResult {
            sha256,
            bytes: bytes.len(),
        });
    }
    ensure_scene_json(content)?;
    if content.len() as u64 > MAX_DIAGRAM_TEXT_BYTES {
        return Err(validation(
            "excalidraw",
            format!(
                "Excalidraw 画布文本 {} 字节超过上限 {MAX_DIAGRAM_TEXT_BYTES}",
                content.len()
            ),
        ));
    }
    let current = sha256_of_file(path)?;
    if current != base_sha256 {
        return Err(validation(
            "excalidraw",
            "文件已被外部修改，未覆盖磁盘内容；请取消后重新进入编辑再保存",
        ));
    }
    let disk_bytes = match container {
        ExcalidrawContainer::Native => content.as_bytes().to_vec(),
        ExcalidrawContainer::Markdown => {
            let original = std::fs::read_to_string(path)?;
            crate::excalidraw_markdown::encode_drawing_markdown(&original, content)?.into_bytes()
        }
        // 图片容器走官方导出字节，已在前面的分支写盘返回。
        ExcalidrawContainer::ImageSvg | ExcalidrawContainer::ImagePng => {
            unreachable!("图片容器已在前面分流")
        }
    };
    if disk_bytes.len() as u64 > MAX_DIAGRAM_TEXT_BYTES {
        return Err(validation(
            "excalidraw",
            format!(
                "Excalidraw 画布文本 {} 字节超过上限 {MAX_DIAGRAM_TEXT_BYTES}",
                disk_bytes.len()
            ),
        ));
    }
    write_bytes_atomic(path, &disk_bytes)?;
    let sha256 = sha256_hex(&disk_bytes);
    Ok(ExcalidrawSaveResult {
        sha256,
        bytes: disk_bytes.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_excalidraw_{tag}_"))
            .tempdir()
            .expect("create temp dir")
    }

    /// 最小可用 excalidraw：含 rectangle / ellipse / text / arrow / line / freedraw。
    const SCENE_JSON: &str = r##"{
      "type": "excalidraw",
      "version": 2,
      "elements": [
        { "type": "rectangle", "x": 10, "y": 20, "width": 100, "height": 50,
          "angle": 0, "strokeColor": "#1e1e1e", "backgroundColor": "transparent" },
        { "type": "ellipse", "x": 200, "y": 30, "width": 80, "height": 80,
          "strokeColor": "#1971c2", "backgroundColor": "#a5d8ff" },
        { "type": "diamond", "x": 320, "y": 40, "width": 60, "height": 60 },
        { "type": "text", "x": 10, "y": 90, "width": 60, "height": 20,
          "text": "你好，标月", "fontSize": 20 },
        { "type": "arrow", "x": 50, "y": 50, "width": 100, "height": 0,
          "points": [[0, 0], [100, 0]] },
        { "type": "line", "x": 0, "y": 0, "width": 40, "height": 40,
          "points": [[0, 0], [40, 40]] },
        { "type": "freedraw", "x": 5, "y": 5, "width": 30, "height": 10,
          "points": [[0, 0], [10, 5], [30, 10]] }
      ]
    }"##;

    fn write_scene(tag: &str, content: &str) -> std::path::PathBuf {
        let dir = temp_dir(tag);
        let path = dir.path().join("sample.excalidraw");
        std::fs::write(&path, content).unwrap();
        // 泄漏 TempDir：让临时目录活到测试结束（路径需长期有效）。
        std::mem::forget(dir);
        path
    }

    // ── 检测 ─────────────────────────────────────────

    #[test]
    fn detect_accepts_valid_excalidraw() {
        let path = write_scene("detect-ok", SCENE_JSON);
        assert!(detect_excalidraw(&path).is_ok());
    }

    #[test]
    fn detect_rejects_non_excalidraw_json() {
        // 改名成 .excalidraw 的普通 JSON：缺 type / elements → 可读错误。
        let path = write_scene("detect-nonjson", r#"{"hello":"world"}"#);
        let err = detect_excalidraw(&path).expect_err("缺结构应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("Excalidraw"), "got {err}");
    }

    #[test]
    fn detect_rejects_wrong_extension() {
        let dir = temp_dir("detect-ext");
        let path = dir.path().join("sample.json");
        std::fs::write(&path, SCENE_JSON).unwrap();
        let err = detect_excalidraw(&path).expect_err("扩展名不符应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("excalidraw"), "got {err}");
    }

    #[test]
    fn detect_rejects_malformed_json() {
        let path = write_scene("detect-bad", "{ not json");
        let err = detect_excalidraw(&path).expect_err("病态 JSON 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("Excalidraw"), "got {err}");
    }

    #[test]
    fn detect_rejects_oversize_text() {
        let dir = temp_dir("detect-big");
        let path = dir.path().join("big.excalidraw");
        // 构造超过上限的 JSON：补一个超大 elements 数组。
        let pad = "x".repeat(MAX_DIAGRAM_TEXT_BYTES as usize);
        let content =
            format!(r#"{{"type":"excalidraw","elements":[{{"type":"text","text":"{pad}"}}]}}"#);
        std::fs::write(&path, content).unwrap();
        let err = detect_excalidraw(&path).expect_err("超限应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("超过上限"), "got {err}");
    }

    // ── 解析 ─────────────────────────────────────────

    #[test]
    fn parse_builds_controlled_element_set() {
        let scene = parse_excalidraw_scene(SCENE_JSON).expect("应解析");
        assert_eq!(scene.elements.len(), 7, "七种受控元素");

        let rect = &scene.elements[0];
        assert_eq!(rect.kind, "rectangle");
        assert_eq!(rect.x, 10.0);
        assert_eq!(rect.y, 20.0);
        assert_eq!(rect.width, 100.0);
        assert_eq!(rect.height, 50.0);
        assert_eq!(rect.stroke_color, "#1e1e1e");
        assert_eq!(rect.background_color, "transparent");
        assert!(rect.text.is_none());

        let ellipse = &scene.elements[1];
        assert_eq!(ellipse.kind, "ellipse");
        assert_eq!(ellipse.background_color, "#a5d8ff");

        let text = &scene.elements[3];
        assert_eq!(text.kind, "text");
        assert_eq!(text.text.as_deref(), Some("你好，标月"));
        assert_eq!(text.font_size, Some(20.0));

        let arrow = &scene.elements[4];
        assert_eq!(arrow.kind, "arrow");
        assert_eq!(arrow.points, vec![(0.0, 0.0), (100.0, 0.0)]);
        // 缺 endArrowhead 键 → 官方 restore 默认 "arrow"。
        assert_eq!(arrow.arrowhead_end.as_deref(), Some("arrow"));

        let freedraw = &scene.elements[6];
        assert_eq!(freedraw.kind, "freedraw");
        assert_eq!(freedraw.points.len(), 3);
    }

    #[test]
    fn parse_missing_fields_default() {
        // 缺字段容错为默认值，不 panic。
        let json = r#"{"type":"excalidraw","elements":[
            {"type":"rectangle"},
            {"type":"text"}]}"#;
        let scene = parse_excalidraw_scene(json).expect("缺字段不应 panic");
        assert_eq!(scene.elements.len(), 2);
        let rect = &scene.elements[0];
        assert_eq!(rect.x, 0.0);
        assert_eq!(rect.width, 0.0);
        assert_eq!(rect.stroke_color, "");
        assert_eq!(rect.points, Vec::new());
        let text = &scene.elements[1];
        assert_eq!(text.text.as_deref(), Some(""));
        assert_eq!(text.font_size, None);
    }

    #[test]
    fn parse_unknown_element_skipped_not_panic() {
        let json = r#"{"type":"excalidraw","elements":[
            {"type":"rectangle","x":1},
            {"type":"iframe","x":2},
            {"type":"text","text":"保留"}]}"#;
        let scene = parse_excalidraw_scene(json).expect("未知类型不 panic");
        assert_eq!(scene.elements.len(), 2, "未知元素被跳过");
        assert_eq!(scene.elements[1].text.as_deref(), Some("保留"), "不吞文本");
    }

    #[test]
    fn parse_malformed_json_is_readable_error() {
        let err = parse_excalidraw_scene("{ not json").expect_err("病态 JSON 应报错");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("Excalidraw"), "got {err}");
    }

    #[test]
    fn parse_missing_elements_is_rejected() {
        let err = parse_excalidraw_scene(r#"{"type":"excalidraw"}"#).expect_err("缺 elements 应拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn parse_preserves_binding_and_style_fields() {
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"rectangle","id":"box","x":10,"y":20,"width":100,"height":50,
             "strokeColor":"#1e3a5f","backgroundColor":"#a7f3d0","strokeWidth":2,
             "opacity":0.8,"roundness":{"type":3}},
            {"type":"text","id":"tb","x":60,"y":45,"width":80,"height":20,
             "text":"标题","fontSize":18,"containerId":"box","textAlign":"center",
             "verticalAlign":"middle"}]}"##;
        let scene = parse_excalidraw_scene(json).expect("应解析绑定文字字段");
        let rect = &scene.elements[0];
        assert_eq!(rect.id, "box");
        assert!(rect.rounded);
        assert_eq!(rect.stroke_width, Some(2.0));
        assert_eq!(rect.opacity, Some(0.8));
        let text = &scene.elements[1];
        assert_eq!(text.container_id.as_deref(), Some("box"));
        assert_eq!(text.text_align.as_deref(), Some("center"));
        assert_eq!(text.vertical_align.as_deref(), Some("middle"));
        let v: serde_json::Value =
            serde_json::from_str(&serde_json::to_string(&scene).unwrap()).unwrap();
        assert_eq!(v["elements"][1]["containerId"], "box");
        assert_eq!(v["elements"][1]["textAlign"], "center");
        assert_eq!(v["elements"][0]["rounded"], true);
    }

    #[test]
    fn parse_document_combines_read_and_parse() {
        let path = write_scene("parse-doc", SCENE_JSON);
        let scene = parse_excalidraw_document(&path).expect("应读取并解析");
        assert_eq!(scene.elements.len(), 7);
        assert_eq!(scene.elements[0].kind, "rectangle");
    }

    // ── 3.1 选定路径渲染：isDeleted / 线型 / 箭头 / files / image ──────────

    #[test]
    fn parse_filters_deleted_elements() {
        // isDeleted: true 的元素在解析层直接跳过：不进 elements、不计 unknown 告警。
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"rectangle","id":"keep","x":1,"y":2,"width":10,"height":10},
            {"type":"rectangle","id":"gone","x":5,"y":5,"width":5,"height":5,"isDeleted":true},
            {"type":"text","id":"t","text":"留","isDeleted":false}]}"##;
        let scene = parse_excalidraw_scene(json).expect("应解析");
        assert_eq!(scene.elements.len(), 2, "isDeleted 元素被过滤");
        assert_eq!(scene.elements[0].id, "keep");
        assert_eq!(scene.elements[1].id, "t");
        assert!(scene.elements.iter().all(|e| e.id != "gone"));
    }

    #[test]
    fn parse_reads_stroke_style_and_arrowheads() {
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"arrow","id":"a1","strokeStyle":"dashed","startArrowhead":"arrow",
             "endArrowhead":"triangle","points":[[0,0],[10,0]]},
            {"type":"line","id":"l1","strokeStyle":"dotted"},
            {"type":"freedraw","id":"f1","strokeStyle":"solid"}]}"##;
        let scene = parse_excalidraw_scene(json).expect("应解析");
        let arrow = &scene.elements[0];
        assert_eq!(arrow.stroke_style.as_deref(), Some("dashed"));
        assert_eq!(arrow.arrowhead_start.as_deref(), Some("arrow"));
        assert_eq!(arrow.arrowhead_end.as_deref(), Some("triangle"));
        assert_eq!(scene.elements[1].stroke_style.as_deref(), Some("dotted"));
        assert_eq!(scene.elements[2].stroke_style.as_deref(), Some("solid"));
    }

    #[test]
    fn parse_reads_fill_style_font_family_image_and_pressures() {
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"rectangle","id":"r1","fillStyle":"hachure","fontFamily":"Comic Shanns"},
            {"type":"image","id":"im1","fileId":"file-abc","x":1,"y":2,"width":30,"height":20},
            {"type":"freedraw","id":"f1","pressures":[0.1,0.5,0.9,0.2]}]}"##;
        let scene = parse_excalidraw_scene(json).expect("应解析");
        assert_eq!(scene.elements[0].fill_style.as_deref(), Some("hachure"));
        assert_eq!(
            scene.elements[0].font_family.as_deref(),
            Some("Comic Shanns")
        );
        assert_eq!(scene.elements[1].image_id.as_deref(), Some("file-abc"));
        assert_eq!(
            scene.elements[2].pressures.as_deref(),
            Some(&[0.1, 0.5, 0.9, 0.2][..])
        );
    }

    #[test]
    fn parse_files_map_data_url_and_skip_oversize() {
        let small = "data:image/png;base64,AAAA";
        let json = format!(
            r##"{{"type":"excalidraw","elements":[{{"type":"image","id":"im","fileId":"f1"}}],
                 "files":{{"f1":{{"mimeType":"image/png","dataURL":"{small}"}},
                          "f2":{{"mimeType":"image/png","dataURL":"data:image/png;base64,{}"}}}}}}"##,
            "B".repeat(MAX_DIAGRAM_TEXT_BYTES as usize)
        );
        let scene = parse_excalidraw_scene(&json).expect("应解析");
        assert_eq!(scene.files.len(), 1, "超限文件被跳过");
        assert_eq!(scene.files[0].id, "f1");
        assert_eq!(scene.files[0].mime_type, "image/png");
        assert_eq!(scene.files[0].data_url, small);
    }

    #[test]
    fn parse_files_reject_non_image_data_url() {
        let json = r##"{"type":"excalidraw","elements":[],
             "files":{"f1":{"mimeType":"text/plain","dataURL":"data:text/plain;base64,AAAA"}}}"##;
        let scene = parse_excalidraw_scene(json).expect("应解析");
        assert!(scene.files.is_empty(), "非 data:image/ 前缀被拒");
    }

    #[test]
    fn parse_unknown_arrowhead_value_tolerated() {
        // 未知 arrowhead 值容错：保留原值（前端按未知处理），不 panic。
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"arrow","id":"a","startArrowhead":"claw","endArrowhead":"bar"}]}"##;
        let scene = parse_excalidraw_scene(json).expect("应解析");
        assert_eq!(scene.elements[0].arrowhead_start.as_deref(), Some("claw"));
        assert_eq!(scene.elements[0].arrowhead_end.as_deref(), Some("bar"));
    }

    #[test]
    fn arrow_end_arrowhead_defaults_only_when_key_absent() {
        // 缺 endArrowhead 键 → "arrow"；显式 null → None；line 不继承默认。
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"arrow","id":"a1","points":[[0,0],[1,0]]},
            {"type":"arrow","id":"a2","endArrowhead":null,"points":[[0,0],[1,0]]},
            {"type":"line","id":"l1","points":[[0,0],[1,0]]},
            {"type":"rectangle","id":"r1"}]}"##;
        let scene = parse_excalidraw_scene(json).expect("应解析");
        assert_eq!(scene.elements[0].arrowhead_end.as_deref(), Some("arrow"));
        assert_eq!(scene.elements[1].arrowhead_end, None);
        assert_eq!(scene.elements[2].arrowhead_end, None);
        assert_eq!(scene.elements[3].arrowhead_end, None);
    }

    #[test]
    fn parse_reads_roughness_and_seed() {
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"rectangle","id":"r1","roughness":0,"seed":42},
            {"type":"rectangle","id":"r2","roughness":2,"seed":7}]}"##;
        let scene = parse_excalidraw_scene(json).expect("应解析");
        assert_eq!(scene.elements[0].roughness, Some(0.0));
        assert_eq!(scene.elements[0].seed, Some(42.0));
        assert_eq!(scene.elements[1].roughness, Some(2.0));
        assert_eq!(scene.elements[1].seed, Some(7.0));
        let v: serde_json::Value =
            serde_json::from_str(&serde_json::to_string(&scene).unwrap()).unwrap();
        assert_eq!(v["elements"][0]["roughness"], 0.0);
        assert_eq!(v["elements"][0]["seed"], 42.0);
    }

    #[test]
    fn parse_twice_is_stable() {
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"rectangle","id":"r","strokeStyle":"dashed","angle":15},
            {"type":"image","id":"im","fileId":"f"}],
             "files":{"f":{"mimeType":"image/png","dataURL":"data:image/png;base64,AA"}}}"##;
        let a = parse_excalidraw_scene(json).expect("第一次");
        let b = parse_excalidraw_scene(json).expect("第二次");
        assert_eq!(a, b, "两次解析逐字段一致");
    }

    #[test]
    fn scene_serializes_to_camel_case() {
        let scene = ExcalidrawScene {
            anchors: Vec::new(),
            diagnostics: Vec::new(),
            elements: vec![ExcalidrawElement {
                id: "rect-1".into(),
                kind: "rectangle".into(),
                x: 1.0,
                y: 2.0,
                width: 3.0,
                height: 4.0,
                angle: 0.0,
                stroke_color: "#000".into(),
                background_color: "transparent".into(),
                text: None,
                font_size: None,
                points: vec![(0.0, 0.0), (1.0, 1.0)],
                container_id: None,
                text_align: None,
                vertical_align: None,
                stroke_width: None,
                roughness: None,
                seed: None,
                opacity: None,
                rounded: false,
                stroke_style: None,
                arrowhead_start: None,
                arrowhead_end: None,
                fill_style: None,
                font_family: None,
                image_id: None,
                pressures: None,
            }],
            files: Vec::new(),
        };
        let json = serde_json::to_string(&scene).expect("应可序列化");
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v["elements"][0]["kind"], "rectangle");
        assert_eq!(v["elements"][0]["strokeColor"], "#000");
        assert_eq!(v["elements"][0]["backgroundColor"], "transparent");
        assert_eq!(v["elements"][0]["points"][0][0], 0.0);
        assert!(v["elements"][0]["text"].is_null());
        assert!(!json.contains("ExcalidrawElement"));
        assert!(v.get("diagnostics").is_none(), "空 diagnostics 不下发字段");
    }

    #[test]
    fn anchors_match_elements_and_are_stable() {
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"rectangle","id":"r1","x":1,"y":2,"width":3,"height":4},
            {"type":"text","id":"t1","text":"你好"},
            {"type":"arrow","id":"a1","points":[[0,0],[1,1]]}]}"##;
        let scene = parse_excalidraw_scene(json).expect("应解析");
        assert_eq!(scene.anchors.len(), scene.elements.len());
        for (el, anchor) in scene.elements.iter().zip(scene.anchors.iter()) {
            assert_eq!(anchor.element_id, el.id);
            assert_eq!(anchor.kind, el.kind);
        }
        let again = parse_excalidraw_scene(json).expect("应解析");
        assert_eq!(scene.anchors, again.anchors, "两次解析锚点逐字段一致");
    }

    #[test]
    fn anchors_skip_empty_id_and_serialize_camel_case() {
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"rectangle","id":"box","x":1,"y":2,"width":3,"height":4},
            {"type":"text","id":"","text":"无 id"}]}"##;
        let scene = parse_excalidraw_scene(json).expect("应解析");
        assert_eq!(scene.elements.len(), 2);
        assert_eq!(scene.anchors.len(), 1, "空 id 元素不产锚点");
        assert_eq!(scene.anchors[0].element_id, "box");
        assert_eq!(scene.anchors[0].kind, "rectangle");
        let v: serde_json::Value =
            serde_json::from_str(&serde_json::to_string(&scene).unwrap()).unwrap();
        assert_eq!(v["anchors"][0]["elementId"], "box");
        assert_eq!(v["anchors"][0]["kind"], "rectangle");
    }

    #[test]
    fn scene_output_carries_no_path_fields() {
        let scene = parse_excalidraw_scene(SCENE_JSON).expect("应解析");
        let v: serde_json::Value =
            serde_json::from_str(&serde_json::to_string(&scene).unwrap()).unwrap();
        let top: Vec<String> = v.as_object().unwrap().keys().cloned().collect();
        assert_eq!(
            top,
            vec!["elements".to_string()],
            "无锚点时不下发空 anchors"
        );
        for key in top.iter() {
            assert!(
                !key.contains("path") && !key.contains("file"),
                "顶层键不得含路径字段：{key}"
            );
        }
        let el_keys: Vec<String> = v["elements"][0]
            .as_object()
            .unwrap()
            .keys()
            .cloned()
            .collect();
        for key in el_keys.iter() {
            assert!(
                !key.contains("path") && !key.contains("file"),
                "元素键不得含路径字段：{key}"
            );
        }
    }

    // ── 3.2 支持矩阵诊断：填充 / 字体 / 压感 / 画框 / files / 去重 ──────────

    fn diag_kinds(scene: &ExcalidrawScene) -> Vec<&str> {
        scene.diagnostics.iter().map(|d| d.kind.as_str()).collect()
    }

    #[test]
    fn diagnostics_hachure_fill_reported() {
        // hachure 填充纹理暂不支持 → unsupported-fill 诊断（含 elementId）。
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"rectangle","id":"r1","fillStyle":"hachure","x":1,"y":2,"width":3,"height":4}]}"##;
        let scene = parse_excalidraw_scene(json).expect("应解析");
        let fills: Vec<_> = scene
            .diagnostics
            .iter()
            .filter(|d| d.kind == "unsupported-fill")
            .collect();
        assert_eq!(fills.len(), 1, "hachure 产 1 条填充诊断");
        assert_eq!(fills[0].element_id.as_deref(), Some("r1"));
        assert!(fills[0].detail.contains("填充纹理"));
    }

    #[test]
    fn diagnostics_solid_fill_not_reported() {
        // solid / 无填充不产诊断。
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"rectangle","id":"r1","fillStyle":"solid"},
            {"type":"rectangle","id":"r2"}]}"##;
        let scene = parse_excalidraw_scene(json).expect("应解析");
        assert!(
            !diag_kinds(&scene).contains(&"unsupported-fill"),
            "solid / 无填充不产诊断"
        );
    }

    #[test]
    fn diagnostics_font_family_reported() {
        // 非默认可渲染字体族 → unsupported-font 诊断。
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"text","id":"t1","fontFamily":"Comic Shanns","text":"hi"},
            {"type":"text","id":"t2","fontFamily":"1","text":"hand"},
            {"type":"text","id":"t3","fontFamily":"","text":"default"}]}"##;
        let scene = parse_excalidraw_scene(json).expect("应解析");
        let fonts: Vec<_> = scene
            .diagnostics
            .iter()
            .filter(|d| d.kind == "unsupported-font")
            .collect();
        assert_eq!(fonts.len(), 1, "仅 Comic Shanns 产诊断");
        assert_eq!(fonts[0].element_id.as_deref(), Some("t1"));
        assert!(fonts[0].detail.contains("字体"));
    }

    #[test]
    fn diagnostics_pressures_reported() {
        // freedraw 带 pressures 数组 → unsupported-pressures 诊断。
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"freedraw","id":"f1","pressures":[0.1,0.5,0.9],"points":[[0,0],[1,1]]},
            {"type":"freedraw","id":"f2","points":[[0,0],[2,2]]}]}"##;
        let scene = parse_excalidraw_scene(json).expect("应解析");
        let pressures: Vec<_> = scene
            .diagnostics
            .iter()
            .filter(|d| d.kind == "unsupported-pressures")
            .collect();
        assert_eq!(pressures.len(), 1, "仅带 pressures 的元素产诊断");
        assert_eq!(pressures[0].element_id.as_deref(), Some("f1"));
        assert!(pressures[0].detail.contains("压感"));
    }

    #[test]
    fn diagnostics_frame_reported_and_skipped() {
        // frame 元素：产 unsupported-frame 诊断，且不进 elements（仍跳过渲染）。
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"rectangle","id":"r1","x":1,"y":2,"width":3,"height":4},
            {"type":"frame","id":"fr1","x":5,"y":6,"width":50,"height":50},
            {"type":"text","id":"t1","text":"留"}]}"##;
        let scene = parse_excalidraw_scene(json).expect("应解析");
        assert_eq!(scene.elements.len(), 2, "frame 不进 elements");
        let frames: Vec<_> = scene
            .diagnostics
            .iter()
            .filter(|d| d.kind == "unsupported-frame")
            .collect();
        assert_eq!(frames.len(), 1, "frame 产 1 条画框诊断");
        assert_eq!(frames[0].element_id.as_deref(), Some("fr1"));
        assert!(!diag_kinds(&scene).contains(&"unknown-element"));
    }

    #[test]
    fn diagnostics_unknown_element_reported() {
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"iframe","id":"if1","x":2},
            {"type":"text","id":"t1","text":"留"}]}"##;
        let scene = parse_excalidraw_scene(json).expect("应解析");
        let unknown: Vec<_> = scene
            .diagnostics
            .iter()
            .filter(|d| d.kind == "unknown-element")
            .collect();
        assert_eq!(unknown.len(), 1);
        assert_eq!(unknown[0].element_id.as_deref(), Some("if1"));
    }

    #[test]
    fn diagnostics_files_warnings_reported() {
        // files 的 file-invalid / file-too-large 也进 diagnostics。
        let small = "data:image/png;base64,AAAA";
        let json = format!(
            r##"{{"type":"excalidraw","elements":[],
                 "files":{{"f1":{{"mimeType":"image/png","dataURL":"{small}"}},
                          "f2":{{"mimeType":"image/png","dataURL":"data:text/plain;base64,AAAA"}},
                          "f3":{{"mimeType":"image/png","dataURL":"data:image/png;base64,{}"}}}}}}"##,
            "B".repeat(MAX_DIAGRAM_TEXT_BYTES as usize)
        );
        let scene = parse_excalidraw_scene(&json).expect("应解析");
        assert_eq!(scene.files.len(), 1, "仅 f1 通过");
        assert!(diag_kinds(&scene).contains(&"file-invalid"));
        assert!(diag_kinds(&scene).contains(&"file-too-large"));
    }

    #[test]
    fn diagnostics_dedup_and_stable() {
        // 同 (kind, elementId) 去重；两次解析逐字段一致。
        let json = r##"{"type":"excalidraw","elements":[
            {"type":"rectangle","id":"r1","fillStyle":"hachure"},
            {"type":"rectangle","id":"r1","fillStyle":"hachure"},
            {"type":"frame","id":"fr1"}]}"##;
        let a = parse_excalidraw_scene(json).expect("第一次");
        let b = parse_excalidraw_scene(json).expect("第二次");
        assert_eq!(a, b, "两次解析逐字段一致");
        let fills = a
            .diagnostics
            .iter()
            .filter(|d| d.kind == "unsupported-fill" && d.element_id.as_deref() == Some("r1"))
            .count();
        assert_eq!(fills, 1, "同 (kind, elementId) 去重");
    }

    #[test]
    fn diagnostics_empty_not_serialized() {
        let scene = parse_excalidraw_scene(SCENE_JSON).expect("应解析");
        let v: serde_json::Value =
            serde_json::from_str(&serde_json::to_string(&scene).unwrap()).unwrap();
        assert!(
            v.get("diagnostics").is_none(),
            "无诊断页不下发 diagnostics 字段"
        );
    }

    // ── 1.2 编辑态源码读取 / 手动保存 ─────────────────────────────

    fn write_bytes(tag: &str, content: &str) -> std::path::PathBuf {
        let dir = temp_dir(tag);
        let path = dir.path().join("board.excalidraw");
        std::fs::write(&path, content).unwrap();
        std::mem::forget(dir);
        path
    }

    #[test]
    fn source_returns_raw_content_and_sha() {
        let path = write_bytes("source-ok", SCENE_JSON);
        let src = read_excalidraw_source_sync(&path).expect("应读取源码");
        assert_eq!(src.format, "excalidraw");
        assert!(src.editable);
        assert_eq!(src.content, SCENE_JSON, "原始字节逐字返回");
        let expected = crate::index::scan::sha256_file(&path).unwrap();
        assert_eq!(src.base_sha256, expected);
        assert_eq!(src.base_sha256.len(), 64);
    }

    #[test]
    fn source_rejects_wrong_extension() {
        let dir = temp_dir("source-ext");
        let path = dir.path().join("board.json");
        std::fs::write(&path, SCENE_JSON).unwrap();
        let err = read_excalidraw_source_sync(&path).expect_err("扩展名不符应拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("excalidraw"), "got {err}");
    }

    #[test]
    fn source_rejects_invalid_scene_json() {
        let path = write_bytes("source-bad", r#"{"hello":"world"}"#);
        let err = read_excalidraw_source_sync(&path).expect_err("缺结构应拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("Excalidraw"), "got {err}");
    }

    #[test]
    fn save_updates_content_and_returns_new_sha() {
        let path = write_bytes("save-ok", SCENE_JSON);
        let base = crate::index::scan::sha256_file(&path).unwrap();
        let next = format!("{SCENE_JSON}\n");
        let out = save_excalidraw_sync(&path, &next, &base, None).expect("应保存");
        assert_eq!(out.bytes, next.len());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), next);
        assert_eq!(
            out.sha256,
            crate::index::scan::sha256_file(&path).unwrap(),
            "返回新磁盘 sha"
        );
        assert_ne!(out.sha256, base);
    }

    #[test]
    fn save_conflict_rejects_and_leaves_disk_unchanged() {
        let path = write_bytes("save-conflict", SCENE_JSON);
        let base = crate::index::scan::sha256_file(&path).unwrap();
        // 模拟外部改写磁盘（读取之后）。
        let external = r#"{"type":"excalidraw","elements":[]}"#;
        std::fs::write(&path, external).unwrap();
        let err = save_excalidraw_sync(&path, SCENE_JSON, &base, None).expect_err("冲突应拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        let msg = err.to_string();
        assert!(msg.contains("外部修改"), "got {msg}");
        assert!(msg.contains("未覆盖"), "got {msg}");
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            external,
            "磁盘字节严格等于外部写入版本"
        );
    }

    #[test]
    fn save_rejects_invalid_scene_json() {
        let path = write_bytes("save-badjson", SCENE_JSON);
        let base = crate::index::scan::sha256_file(&path).unwrap();
        let err = save_excalidraw_sync(&path, "{ not json", &base, None).expect_err("病态 JSON 应拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), SCENE_JSON);
    }

    #[test]
    fn save_rejects_wrong_extension() {
        let dir = temp_dir("save-ext");
        let path = dir.path().join("board.json");
        std::fs::write(&path, SCENE_JSON).unwrap();
        let base = crate::index::scan::sha256_file(&path).unwrap();
        let err = save_excalidraw_sync(&path, SCENE_JSON, &base, None).expect_err("扩展名不符应拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn save_rejects_oversize_content() {
        let path = write_bytes("save-big", SCENE_JSON);
        let base = crate::index::scan::sha256_file(&path).unwrap();
        let pad = "x".repeat(MAX_DIAGRAM_TEXT_BYTES as usize);
        let content =
            format!(r#"{{"type":"excalidraw","elements":[{{"type":"text","text":"{pad}"}}]}}"#);
        let err = save_excalidraw_sync(&path, &content, &base, None).expect_err("超限应拒");
        assert!(err.to_string().contains("超过上限"), "got {err}");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), SCENE_JSON);
    }

    // ── 1.3 上限边界（32MB）：5MB 读写通过、>32MB 拒绝 ──────────────

    /// 构造一个总字节数略大于 `target_bytes` 的合法场景（单个大文本元素）。
    fn scene_of_size(tag: &str, target_bytes: usize) -> std::path::PathBuf {
        let dir = temp_dir(tag);
        let path = dir.path().join("board.excalidraw");
        // 先写占位再按目标长度回填文本，保证总字节数落在上限附近。
        let prefix = r#"{"type":"excalidraw","elements":[{"type":"text","text":""#;
        let suffix = r#""}]}"#;
        let pad = "x".repeat(target_bytes);
        let content = format!("{prefix}{pad}{suffix}");
        std::fs::write(&path, &content).unwrap();
        std::mem::forget(dir);
        path
    }

    #[test]
    fn source_accepts_5mb_board() {
        let path = scene_of_size("source-5mb", 5 * 1024 * 1024);
        let src = read_excalidraw_source_sync(&path).expect("5MB 应读取");
        assert!(src.content.len() > 5 * 1024 * 1024);
        assert!(src.editable);
    }

    #[test]
    fn save_accepts_5mb_board() {
        let path = scene_of_size("save-5mb", 5 * 1024 * 1024);
        let base = crate::index::scan::sha256_file(&path).unwrap();
        let content = std::fs::read_to_string(&path).unwrap();
        let out = save_excalidraw_sync(&path, &content, &base, None).expect("5MB 应保存");
        assert!(out.bytes > 5 * 1024 * 1024);
    }

    #[test]
    fn source_rejects_33mb_board_with_readable_message() {
        let path = scene_of_size("source-33mb", 33 * 1024 * 1024);
        let err = read_excalidraw_source_sync(&path).expect_err("33MB 应拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        let msg = err.to_string();
        assert!(msg.contains("超过上限"), "got {msg}");
        assert!(
            msg.contains(&MAX_DIAGRAM_TEXT_BYTES.to_string()),
            "got {msg}"
        );
        // 报错报真实文件大小（33MB），不是只读到的上限 + 1。
        let file_len = std::fs::metadata(&path).unwrap().len();
        assert!(msg.contains(&file_len.to_string()), "got {msg}");
    }

    #[test]
    fn save_rejects_33mb_board_with_readable_message() {
        let path = write_bytes("save-33mb", SCENE_JSON);
        let base = crate::index::scan::sha256_file(&path).unwrap();
        let pad = "x".repeat(33 * 1024 * 1024);
        let content =
            format!(r#"{{"type":"excalidraw","elements":[{{"type":"text","text":"{pad}"}}]}}"#);
        let err = save_excalidraw_sync(&path, &content, &base, None).expect_err("33MB 应拒");
        let msg = err.to_string();
        assert!(msg.contains("超过上限"), "got {msg}");
        assert!(
            msg.contains(&MAX_DIAGRAM_TEXT_BYTES.to_string()),
            "got {msg}"
        );
        assert_eq!(std::fs::read_to_string(&path).unwrap(), SCENE_JSON);
    }

    // ── 2.1 Obsidian `.excalidraw.md`：读→写→读往返 + 块外字节不变 ──────────

    /// 最小 `.excalidraw.md`（compressed-json 折行），frontmatter + 正文 + Drawing 块。
    fn md_sample(compressed: &str, plugin: &str) -> String {
        format!(
            "---\nexcalidraw-plugin: {plugin}\ntags: [excalidraw]\n---\n\n# Excalidraw Data\n\n## Text Elements\n你好 ^abc\n\n%%\n## Drawing\n```compressed-json\n{compressed}\n```\n%%\n"
        )
    }

    fn write_md(tag: &str, name: &str, content: &str) -> std::path::PathBuf {
        let dir = temp_dir(tag);
        let path = dir.path().join(name);
        std::fs::write(&path, content).unwrap();
        std::mem::forget(dir);
        path
    }

    fn write_image(tag: &str, name: &str, bytes: &[u8]) -> std::path::PathBuf {
        let dir = temp_dir(tag);
        let path = dir.path().join(name);
        std::fs::write(&path, bytes).unwrap();
        std::mem::forget(dir);
        path
    }

    fn svg_sample(scene: &str) -> String {
        let payload = crate::excalidraw_image::encode_svg_scene(
            "<svg xmlns=\"http://www.w3.org/2000/svg\"><metadata></metadata></svg>",
            scene,
        )
        .unwrap();
        payload
    }

    fn png_sample(scene: &str) -> Vec<u8> {
        // 最小合法 PNG（复用 image 模块测试口径：IHDR + IDAT + IEND）。
        let mut png = Vec::new();
        png.extend_from_slice(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]);
        let mut ihdr = Vec::new();
        ihdr.extend_from_slice(&1u32.to_be_bytes());
        ihdr.extend_from_slice(&1u32.to_be_bytes());
        ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
        crate::excalidraw_image::encode_png_scene(
            &{
                // 先拼一个最小 PNG 字节（chunk 写入用本地辅助）。
                let mut out = Vec::new();
                out.extend_from_slice(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]);
                fn chunk(out: &mut Vec<u8>, name: &[u8], data: &[u8]) {
                    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
                    let start = out.len();
                    out.extend_from_slice(name);
                    out.extend_from_slice(data);
                    let mut crc = 0xffff_ffffu32;
                    for b in &out[start..] {
                        crc ^= *b as u32;
                        for _ in 0..8 {
                            crc = if crc & 1 != 0 {
                                (crc >> 1) ^ 0xedb8_8320
                            } else {
                                crc >> 1
                            };
                        }
                    }
                    out.extend_from_slice(&(!crc).to_be_bytes());
                }
                chunk(&mut out, b"IHDR", &ihdr);
                chunk(&mut out, b"IDAT", &[0x78, 0x01, 0x00, 0x00, 0x00]);
                chunk(&mut out, b"IEND", &[]);
                out
            },
            scene,
        )
        .unwrap()
    }

    #[test]
    fn svg_source_and_save_roundtrip() {
        let path = write_image("svg-roundtrip", "board.excalidraw.svg", svg_sample(SCENE_JSON).as_bytes());
        let src = read_excalidraw_source_sync(&path).expect("应读取 SVG 源码");
        assert_eq!(src.format, "excalidraw-svg");
        assert!(src.editable);
        assert_eq!(src.content, SCENE_JSON);
        let base = crate::index::scan::sha256_file(&path).unwrap();
        // 图片容器保存传完整图片字节的 base64（官方导出重绘 + 内嵌 scene）。
        let mutated = SCENE_JSON.replace("\"width\": 100", "\"width\": 300");
        let next_image = svg_sample(&mutated);
        use base64::Engine as _;
        let payload = base64::engine::general_purpose::STANDARD.encode(next_image.as_bytes());
        save_excalidraw_sync(&path, &payload, &base, Some("excalidraw-svg")).expect("应保存");
        let src = read_excalidraw_source_sync(&path).expect("应重读");
        assert!(src.content.contains("\"width\": 300"));
        let disk = std::fs::read_to_string(&path).unwrap();
        assert!(disk.contains("<svg"));
        assert!(disk.contains("payload-start"));
    }

    #[test]
    fn png_source_and_save_roundtrip() {
        let path = write_image("png-roundtrip", "board.excalidraw.png", &png_sample(SCENE_JSON));
        let src = read_excalidraw_source_sync(&path).expect("应读取 PNG 源码");
        assert_eq!(src.format, "excalidraw-png");
        assert!(src.editable);
        assert_eq!(src.content, SCENE_JSON);
        let base = crate::index::scan::sha256_file(&path).unwrap();
        let mutated = SCENE_JSON.replace("\"width\": 100", "\"width\": 7");
        let next_image = png_sample(&mutated);
        use base64::Engine as _;
        let payload = base64::engine::general_purpose::STANDARD.encode(&next_image);
        save_excalidraw_sync(&path, &payload, &base, Some("excalidraw-png")).expect("应保存");
        let src = read_excalidraw_source_sync(&path).expect("应重读");
        assert!(src.content.contains("\"width\": 7"));
        let disk = std::fs::read(&path).unwrap();
        assert_eq!(&disk[..8], &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]);
    }

    #[test]
    fn image_without_scene_is_readable_error() {
        let dir = temp_dir("img-noscene");
        let svg_path = dir.path().join("plain.excalidraw.svg");
        std::fs::write(&svg_path, "<svg xmlns=\"http://www.w3.org/2000/svg\"><metadata></metadata></svg>")
            .unwrap();
        let err = read_excalidraw_source_sync(&svg_path).expect_err("无 scene 应拒");
        assert!(err.to_string().contains("没有内嵌"), "got {err}");
        let png_path = dir.path().join("plain.excalidraw.png");
        std::fs::write(&png_path, png_sample(SCENE_JSON)).unwrap();
        // 有 scene 的 PNG 应可读（对照）。
        assert!(read_excalidraw_source_sync(&png_path).is_ok());
    }

    #[test]
    fn markdown_source_decodes_compressed_and_marks_unlocked_editable() {
        let compact = crate::excalidraw_markdown::lz_base64(SCENE_JSON);
        let mut wrapped = String::new();
        let mut offset = 0usize;
        while offset < compact.len() {
            let end = (offset + 256).min(compact.len());
            wrapped.push_str(&compact[offset..end]);
            wrapped.push('\n');
            if end < compact.len() {
                wrapped.push('\n');
            }
            offset = end;
        }
        let path = write_md(
            "md-source",
            "board.excalidraw.md",
            &md_sample(&wrapped, "parsed"),
        );
        let src = read_excalidraw_source_sync(&path).expect("应读取 .md 源码");
        assert_eq!(src.format, "excalidraw-md");
        assert!(src.editable, "parsed 文档可编辑");
        assert_eq!(src.content, SCENE_JSON, "解码出场景 JSON");
        assert_eq!(
            src.base_sha256,
            crate::index::scan::sha256_file(&path).unwrap()
        );
    }

    #[test]
    fn markdown_source_marks_locked_not_editable() {
        let path = write_md(
            "md-locked",
            "board.excalidraw.md",
            &md_sample(&crate::excalidraw_markdown::lz_base64(SCENE_JSON), "locked"),
        );
        let src = read_excalidraw_source_sync(&path).expect("应读取 .md 源码");
        assert!(!src.editable, "locked 文档不可编辑");
    }

    // ── 裸 `.md` 内容嗅探（1.3 / D4）─────────────────────────

    #[test]
    fn bare_markdown_whiteboard_is_accepted_as_markdown_container() {
        // 扩展名是 `.md`，但 frontmatter + `## Drawing` 命中 → 按 md 容器读写。
        let path = write_md(
            "bare-md-ok",
            "思考致富.md",
            &md_sample(&crate::excalidraw_markdown::lz_base64(SCENE_JSON), "parsed"),
        );
        let src = read_excalidraw_source_sync(&path).expect("裸 .md 白板应读取");
        assert_eq!(src.format, "excalidraw-md");
        assert!(src.editable);
        assert_eq!(src.content, SCENE_JSON);
        let doc = parse_excalidraw_document(&path).expect("裸 .md 白板应解析");
        assert!(!doc.elements.is_empty());
    }

    #[test]
    fn bare_markdown_without_plugin_frontmatter_is_rejected() {
        // 普通 `.md`：无 `excalidraw-plugin:` frontmatter → 不是白板。
        let path = write_md(
            "bare-md-plain",
            "普通笔记.md",
            "---\ntags: [笔记]\n---\n\n## Drawing\n\n正文\n",
        );
        let err = read_excalidraw_source_sync(&path).expect_err("普通 .md 应拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn bare_markdown_without_drawing_section_is_rejected() {
        // 有插件 frontmatter 但缺 `## Drawing` → 不是白板。
        let path = write_md(
            "bare-md-nodrawing",
            "缺块.md",
            "---\nexcalidraw-plugin: parsed\n---\n\n# Excalidraw Data\n\n无 Drawing 段\n",
        );
        let err = read_excalidraw_source_sync(&path).expect_err("缺 Drawing 段应拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn bare_markdown_save_roundtrips_in_original_encoding() {
        let wrapped = {
            let compact = crate::excalidraw_markdown::lz_base64(SCENE_JSON);
            let mut out = String::new();
            let mut offset = 0usize;
            while offset < compact.len() {
                let end = (offset + 256).min(compact.len());
                out.push_str(&compact[offset..end]);
                out.push('\n');
                if end < compact.len() {
                    out.push('\n');
                }
                offset = end;
            }
            out
        };
        let path = write_md(
            "bare-md-save",
            "白板.md",
            &md_sample(&wrapped, "parsed"),
        );
        let base = crate::index::scan::sha256_file(&path).unwrap();
        let next = format!("{SCENE_JSON}\n");
        save_excalidraw_sync(&path, &next, &base, None).expect("裸 .md 白板应保存");
        let disk = std::fs::read_to_string(&path).unwrap();
        assert!(disk.contains("```compressed-json"), "原编码保持");
        assert!(disk.contains("你好 ^abc"), "块外字节保持");
        let src = read_excalidraw_source_sync(&path).expect("保存后应重读");
        assert_eq!(src.content, next);
    }

    #[test]
    fn markdown_source_rejects_missing_drawing_block() {
        let path = write_md(
            "md-noblock",
            "board.excalidraw.md",
            "---\nexcalidraw-plugin: parsed\n---\n# Excalidraw Data\n\n无 Drawing 段\n",
        );
        let err = read_excalidraw_source_sync(&path).expect_err("缺块应拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("Drawing"), "got {err}");
    }

    #[test]
    fn markdown_source_rejects_corrupt_compressed_block() {
        let path = write_md(
            "md-corrupt",
            "board.excalidraw.md",
            &md_sample("!!!不是-base64!!!", "parsed"),
        );
        let err = read_excalidraw_source_sync(&path).expect_err("损坏压缩块应拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("解码失败"), "got {err}");
    }

    #[test]
    fn markdown_save_roundtrip_preserves_bytes_outside_drawing() {
        let compact = crate::excalidraw_markdown::lz_base64(SCENE_JSON);
        let mut wrapped = String::new();
        let mut offset = 0usize;
        while offset < compact.len() {
            let end = (offset + 256).min(compact.len());
            wrapped.push_str(&compact[offset..end]);
            wrapped.push('\n');
            if end < compact.len() {
                wrapped.push('\n');
            }
            offset = end;
        }
        let original = md_sample(&wrapped, "parsed");
        let path = write_md("md-roundtrip", "board.excalidraw.md", &original);
        let base = crate::index::scan::sha256_file(&path).unwrap();
        // 编辑后场景：改一个元素尺寸。
        let mutated = SCENE_JSON.replace("\"width\": 100", "\"width\": 300");
        let out = save_excalidraw_sync(&path, &mutated, &base, None).expect("应保存");
        let disk = std::fs::read_to_string(&path).unwrap();
        // 块外字节逐字节不变：frontmatter / 正文 / 围栏行 / 结尾。
        let marker = "```compressed-json\n";
        let body_start = original.find(marker).unwrap() + marker.len();
        let body_end = original[body_start..].find("\n```").unwrap() + body_start;
        assert_eq!(&disk[..body_start], &original[..body_start], "块前字节不变");
        let new_body_len = out.bytes - (original.len() - (body_end - body_start));
        assert_eq!(
            &disk[body_start + new_body_len..],
            &original[body_end..],
            "块后字节不变"
        );
        // 重开解析出新增尺寸。
        let src = read_excalidraw_source_sync(&path).expect("应重读");
        assert!(src.content.contains("\"width\": 300"), "重开解析出编辑结果");
        assert_eq!(src.format, "excalidraw-md");
    }

    #[test]
    fn markdown_save_rejects_locked_document() {
        let path = write_md(
            "md-save-locked",
            "board.excalidraw.md",
            &md_sample(&crate::excalidraw_markdown::lz_base64(SCENE_JSON), "locked"),
        );
        let base = crate::index::scan::sha256_file(&path).unwrap();
        let err = save_excalidraw_sync(&path, SCENE_JSON, &base, None).expect_err("locked 应拒写");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("锁定"), "got {err}");
    }

    #[test]
    fn markdown_json_block_roundtrip() {
        let original = format!(
            "---\nexcalidraw-plugin: parsed\n---\n# Excalidraw Data\n\n## Drawing\n```json\n{SCENE_JSON}\n```\n%%\n"
        );
        let path = write_md("md-json", "board.excalidraw.md", &original);
        let base = crate::index::scan::sha256_file(&path).unwrap();
        let mutated = SCENE_JSON.replace("\"width\": 100", "\"width\": 7");
        save_excalidraw_sync(&path, &mutated, &base, None).expect("应保存");
        let src = read_excalidraw_source_sync(&path).expect("应重读");
        assert_eq!(src.content, mutated, "明文 json 块往返");
        assert!(src.editable);
    }
}
