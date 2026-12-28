//! pptx 只读查看（format-readonly-xlsx-pptx task3）：检测 + 受限解包 + 受控幻灯片节点。
//!
//! 只读、零执行：只从 zip 中按名读取 OOXML 结构条目（`ppt/presentation.xml` /
//! `ppt/_rels/presentation.xml.rels` / `ppt/slides/slideN.xml`），不解压整包到磁盘、
//! 不运行宏 / 脚本、不加载 `ppt/media/*`、不发起网络请求。
//!
//! 路径安全与配额纪律复用 `docx_viewer`（`is_safe_entry_name` / `has_zip_magic` /
//! 三条 `MAX_ZIP_*` 常量）：拒绝对路径 / `..` 穿越 / symlink 条目，条目数 /
//! 单文件 / 总字节三条上限防 zip bomb。

use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use serde::Serialize;
use tauri::AppHandle;

use crate::docx_viewer::{
    has_zip_magic, is_safe_entry_name, MAX_ZIP_ENTRIES, MAX_ZIP_FILE_BYTES, MAX_ZIP_TOTAL_BYTES,
};
use crate::emf;
use crate::errors::AppError;

#[path = "pptx_render.rs"]
mod pptx_render;

/// slide 关系条目前缀（`ppt/slides/_rels/`）。
const SLIDE_RELS_PREFIX: &str = "ppt/slides/_rels/";
/// slide layout 条目前缀。
const LAYOUT_PREFIX: &str = "ppt/slideLayouts/";
/// slide layout 关系条目前缀。
const LAYOUT_RELS_PREFIX: &str = "ppt/slideLayouts/_rels/";
/// slide master 条目前缀。
const MASTER_PREFIX: &str = "ppt/slideMasters/";
/// slide master 关系条目前缀。
const MASTER_RELS_PREFIX: &str = "ppt/slideMasters/_rels/";
/// 主题条目名（颜色 / 字体方案）。
const THEME_ENTRY: &str = "ppt/theme/theme1.xml";
/// 表格样式表条目。
const TABLE_STYLES_ENTRY: &str = "ppt/tableStyles.xml";
/// 图片媒体条目前缀。
const MEDIA_PREFIX: &str = "ppt/media/";
/// 图表条目前缀（`ppt/charts/*.xml`，排除 `_rels`）。
const CHARTS_PREFIX: &str = "ppt/charts/";
/// SmartArt 图表数据条目前缀（`ppt/diagrams/*.xml`，排除 `_rels`）。
const DIAGRAMS_PREFIX: &str = "ppt/diagrams/";
/// OLE 嵌入对象条目前缀（`ppt/embeddings/*.bin` 等）。
const EMBEDDINGS_PREFIX: &str = "ppt/embeddings/";
/// 单个 OLE 嵌入对象上限（128 MB；仅提取字节，不执行）。
const MAX_PPTX_EMBEDDING_FILE_BYTES: u64 = 128 * 1024 * 1024;
/// 单张嵌入图片上限（base64 进 JSON，避免单图把响应撑爆）。
const MAX_PPTX_MEDIA_FILE_BYTES: u64 = 8 * 1024 * 1024;
/// 所有嵌入图片合计上限。
const MAX_PPTX_MEDIA_TOTAL_BYTES: u64 = 32 * 1024 * 1024;

/// pptx 演示主文档条目名（OOXML 固定路径）。
const PRESENTATION_ENTRY: &str = "ppt/presentation.xml";
/// 演示关系条目：sldId 顺序 → slide 路径映射。
const PRESENTATION_RELS_ENTRY: &str = "ppt/_rels/presentation.xml.rels";
/// slide 条目前缀（`ppt/slides/slideN.xml`）。
const SLIDE_PREFIX: &str = "ppt/slides/";
/// slide 条目后缀。
const SLIDE_SUFFIX: &str = ".xml";
/// 宏工程条目：出现即视为含宏文档，拒绝（零执行铁律）。
const VBA_PROJECT_ENTRY: &str = "ppt/vbaProject.bin";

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

/// 检测路径是否为 pptx：扩展名 `.pptx`（大小写不敏感）+ ZIP magic +
/// 含 `ppt/presentation.xml` 条目，三条件全中才判 pptx。
///
/// 扩展名命中但 magic / 结构不符 → 可读错误（不 panic）；含宏工程
/// （`ppt/vbaProject.bin`）→ 拒绝（零执行）。
pub fn detect_pptx(path: &Path) -> Result<(), AppError> {
    let ext_ok = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("pptx"))
        .unwrap_or(false);
    let magic_ok = has_zip_magic(path)?;
    if !ext_ok || !magic_ok {
        // 扩展名与 magic 冲突时以 magic 为准：不是 ZIP 就不是 pptx。
        return Err(validation("pptx", "不是有效的 PPT 演示（缺少 ZIP 文件头）"));
    }

    let file = std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| zip_err("打开 zip", e))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(validation(
            "pptx",
            format!("zip 条目数 {} 超过上限 {MAX_ZIP_ENTRIES}", archive.len()),
        ));
    }
    let mut has_presentation = false;
    let mut has_vba = false;
    for index in 0..archive.len() {
        let name = match archive.by_index(index) {
            Ok(e) => e.name().to_string(),
            Err(_) => continue,
        };
        if name == PRESENTATION_ENTRY {
            has_presentation = true;
        }
        if name == VBA_PROJECT_ENTRY {
            has_vba = true;
        }
    }
    if !has_presentation {
        return Err(validation(
            "pptx",
            "不是有效的 PPT 演示（缺少 ppt/presentation.xml）",
        ));
    }
    if has_vba {
        return Err(validation("pptx", "含宏的 PPT 演示已拒绝（不支持宏执行）"));
    }

    Ok(())
}

/// 受限解包产物：pptx 只读最小集。
#[derive(Debug, Default)]
pub struct PptxParts {
    /// `ppt/presentation.xml` 原文。
    pub presentation_xml: String,
    /// `ppt/_rels/presentation.xml.rels` 原文（缺省为空串）。
    pub rels_xml: String,
    /// slide 条目：条目名 → 原文（按 sldId 声明顺序）。
    pub slides: Vec<(String, String)>,
    /// slide 关系条目：slide 条目名 → rels XML（布局 / 图片映射）。
    pub slide_rels: HashMap<String, String>,
    /// 布局条目：条目名 → XML。
    pub layouts: HashMap<String, String>,
    /// 布局关系条目：布局条目名 → rels XML。
    pub layout_rels: HashMap<String, String>,
    /// 母版条目：条目名 → XML。
    pub masters: HashMap<String, String>,
    /// 母版关系条目。
    pub master_rels: HashMap<String, String>,
    /// 主题 XML（颜色方案）。
    pub theme_xml: Option<String>,
    /// 表格样式表 XML。
    pub table_styles_xml: Option<String>,
    /// 已读取的图片媒体：条目名 → 原始字节。
    ///
    /// 受 `MAX_PPTX_MEDIA_TOTAL_BYTES` 总预算限制，大媒体库（如 365 个媒体的
    /// 演示）按 zip 顺序读满即停，后面条目不在此表中。
    pub media: HashMap<String, Vec<u8>>,
    /// zip 内全部图片媒体条目名（零字节，仅记名）。
    ///
    /// 图片已按需加载（`resolve_pptx_image` 独立提取，不经此结构），解析期只需
    /// 知道「条目存在」即可产出 `image_entry`；存在性判据用本集合而非 `media`
    /// 字节缓存，避免 32MB 预算截断把后段图片误判为缺失（D10）。
    pub media_names: HashSet<String>,
    /// 图表 XML：条目名 → 原文（`ppt/charts/*.xml`，不含 `_rels`）。
    pub charts: HashMap<String, String>,
    /// SmartArt 图表数据 XML：条目名 → 原文（`ppt/diagrams/*.xml`，不含 `_rels`）。
    pub diagrams: HashMap<String, String>,
}

/// 受限解包：按名只读 pptx 只读最小集，不解压整包到磁盘。
///
/// 读前校验条目名安全、声明大小与累计体积不超上限；拒穿越 / symlink / 超限 /
/// 含宏工程。找不到 `ppt/presentation.xml` → 可读错误。
pub fn extract_pptx_parts(path: &Path) -> Result<PptxParts, AppError> {
    let file = std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| zip_err("打开 zip", e))?;

    let entry_count = archive.len();
    if entry_count > MAX_ZIP_ENTRIES {
        return Err(validation(
            "pptx",
            format!("zip 条目数 {entry_count} 超过上限 {MAX_ZIP_ENTRIES}"),
        ));
    }

    let mut parts = PptxParts::default();
    let mut wanted: Vec<String> = Vec::new();
    let mut media_names: Vec<String> = Vec::new();
    let mut seen: HashMap<String, ()> = HashMap::new();
    // 全部图片媒体条目名（含字节未读的）：存在性判据与字节缓存分离（D10）。
    let mut all_media_names: HashSet<String> = HashSet::new();

    for index in 0..entry_count {
        let name = match archive.by_index(index) {
            Ok(e) => e.name().to_string(),
            Err(_) => continue,
        };
        if name == VBA_PROJECT_ENTRY {
            return Err(validation("pptx", "含宏的 PPT 演示已拒绝（不支持宏执行）"));
        }
        let is_core = name == PRESENTATION_ENTRY
            || name == PRESENTATION_RELS_ENTRY
            || is_slide_entry(&name)
            || is_slide_rels_entry(&name)
            || is_layout_entry(&name)
            || is_layout_rels_entry(&name)
            || is_master_entry(&name)
            || is_master_rels_entry(&name)
            || is_theme_entry(&name)
            || is_chart_entry(&name)
            || is_diagram_entry(&name)
            || name == TABLE_STYLES_ENTRY;
        if is_core {
            if seen.insert(name.clone(), ()).is_none() {
                wanted.push(name);
            }
        } else if is_media_image(&name) && seen.insert(name.clone(), ()).is_none() {
            all_media_names.insert(name.clone());
            media_names.push(name);
        }
    }

    let mut total_bytes: u64 = 0;
    for name in wanted {
        let mut entry = match archive.by_name(&name) {
            Ok(e) => e,
            Err(_) => {
                if name == PRESENTATION_ENTRY {
                    return Err(validation(
                        "pptx",
                        "不是有效的 PPT 演示（缺少 ppt/presentation.xml）",
                    ));
                }
                continue;
            }
        };

        let raw_name = entry.name().to_string();
        if !is_safe_entry_name(&raw_name) {
            return Err(validation(
                "pptx",
                format!("zip 条目包含非法路径：{raw_name}"),
            ));
        }
        if entry.is_symlink() {
            return Err(validation(
                "pptx",
                format!("zip 条目为符号链接，已拒绝：{raw_name}"),
            ));
        }

        let declared = entry.size();
        if declared > MAX_ZIP_FILE_BYTES {
            return Err(validation(
                "pptx",
                format!("条目 {raw_name} 声明大小 {declared} 超过单文件上限 {MAX_ZIP_FILE_BYTES}"),
            ));
        }
        let new_total = total_bytes.saturating_add(declared);
        if new_total > MAX_ZIP_TOTAL_BYTES {
            return Err(validation(
                "pptx",
                format!("zip 解压总字节 {new_total} 超过上限 {MAX_ZIP_TOTAL_BYTES}"),
            ));
        }

        let mut buf = String::new();
        let room = MAX_ZIP_FILE_BYTES.min(MAX_ZIP_TOTAL_BYTES - total_bytes);
        entry
            .by_ref()
            .take(room + 1)
            .read_to_string(&mut buf)
            .map_err(|e| io(&format!("读取 {raw_name}"), e))?;
        if buf.len() as u64 > room {
            return Err(validation(
                "pptx",
                format!("条目 {raw_name} 实际解压超过单文件 / 总量上限"),
            ));
        }
        total_bytes += buf.len() as u64;

        if raw_name == PRESENTATION_ENTRY {
            parts.presentation_xml = buf;
        } else if raw_name == PRESENTATION_RELS_ENTRY {
            parts.rels_xml = buf;
        } else if is_slide_entry(&raw_name) {
            parts.slides.push((raw_name, buf));
        } else if is_slide_rels_entry(&raw_name) {
            if let Some(slide_name) = slide_entry_for_rels(&raw_name) {
                parts.slide_rels.insert(slide_name, buf);
            }
        } else if is_layout_entry(&raw_name) {
            parts.layouts.insert(raw_name, buf);
        } else if is_layout_rels_entry(&raw_name) {
            parts.layout_rels.insert(raw_name, buf);
        } else if is_master_entry(&raw_name) {
            parts.masters.insert(raw_name, buf);
        } else if is_master_rels_entry(&raw_name) {
            parts.master_rels.insert(raw_name, buf);
        } else if is_theme_entry(&raw_name)
            && (raw_name == THEME_ENTRY || parts.theme_xml.is_none())
        {
            parts.theme_xml = Some(buf);
        } else if raw_name == TABLE_STYLES_ENTRY {
            parts.table_styles_xml = Some(buf);
        } else if is_chart_entry(&raw_name) {
            parts.charts.insert(raw_name, buf);
        } else if is_diagram_entry(&raw_name) {
            parts.diagrams.insert(raw_name, buf);
        }
    }

    // 图片媒体单独限额读取：失败 / 超限跳过该图，不让整份演示失败。
    // 注意：32MB 总预算读满即停，后面条目只留名不读字节（D10）。
    let mut media_total: u64 = 0;
    for name in media_names {
        if media_total >= MAX_PPTX_MEDIA_TOTAL_BYTES {
            break;
        }
        if let Some(buf) = read_media_entry(&mut archive, &name, media_total) {
            media_total += buf.len() as u64;
            parts.media.insert(name, buf);
        }
    }

    // 定向补读背景图（D10）：master / layout / slide 的 `<p:bg>` 仍需字节做
    // base64。解析已收进 parts 的 XML，取出背景 blip 对应的媒体条目，对「在名集
    // 内但字节缺失」的条目补读——不受 32MB 总预算限制（每份演示背景图至多几个），
    // 单文件仍受 MAX_PPTX_MEDIA_FILE_BYTES 限制；只读，失败跳过。
    let bg_entries = background_media_entries(&parts);
    for name in bg_entries {
        if parts.media.contains_key(&name) {
            continue;
        }
        if !all_media_names.contains(&name) {
            continue;
        }
        if let Some(buf) = read_media_entry(&mut archive, &name, 0) {
            parts.media.insert(name, buf);
        }
    }
    parts.media_names = all_media_names;

    if parts.presentation_xml.is_empty() {
        return Err(validation(
            "pptx",
            "不是有效的 PPT 演示（缺少 ppt/presentation.xml）",
        ));
    }

    Ok(parts)
}

/// `ppt/slides/slide1.xml` → `ppt/slides/_rels/slide1.xml.rels`。
fn rels_name_for(entry: &str) -> String {
    let (dir, file) = entry.rsplit_once('/').unwrap_or(("", entry));
    format!("{dir}/_rels/{file}.rels")
}

/// 关系目标 → zip 条目名（相对 `base_dir` 解析；绝对目标去前导斜杠）。
fn resolve_rel_target_name(base_dir: &str, target: &str) -> Option<String> {
    let target = target.trim().replace('\\', "/");
    if target.starts_with('/') {
        return Some(target.trim_start_matches('/').to_string());
    }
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

/// 读单个图片媒体条目：受单文件上限约束，累计已读字节超总预算时返回 None。
fn read_media_entry(
    archive: &mut zip::ZipArchive<std::fs::File>,
    name: &str,
    media_total: u64,
) -> Option<Vec<u8>> {
    let mut entry = archive.by_name(name).ok()?;
    if !is_safe_entry_name(name) || entry.is_symlink() {
        return None;
    }
    let declared = entry.size();
    if declared > MAX_PPTX_MEDIA_FILE_BYTES {
        return None;
    }
    let room = MAX_PPTX_MEDIA_FILE_BYTES.min(MAX_PPTX_MEDIA_TOTAL_BYTES - media_total);
    let mut buf = Vec::new();
    entry.by_ref().take(room + 1).read_to_end(&mut buf).ok()?;
    (buf.len() as u64 <= room).then_some(buf)
}

/// 从已收进 parts 的 master / layout / slide XML 中收集 `<p:bg>` 引用的媒体条目名。
///
/// 只解析 XML 结构（不读字节），返回去重后的条目名集合。
fn background_media_entries(parts: &PptxParts) -> HashSet<String> {
    let mut out = HashSet::new();
    let mut collect = |xml: &str, rels: Option<&String>, entry: &str| {
        let base_dir = entry.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
        collect_bg_media_entries(xml, rels, base_dir, &mut out);
    };
    for (entry, xml) in &parts.masters {
        collect(xml, parts.master_rels.get(&rels_name_for(entry)), entry);
    }
    for (entry, xml) in &parts.layouts {
        collect(xml, parts.layout_rels.get(&rels_name_for(entry)), entry);
    }
    for (entry, xml) in &parts.slides {
        collect(xml, parts.slide_rels.get(entry), entry);
    }
    out
}

fn collect_bg_media_entries(
    xml: &str,
    rels_xml: Option<&String>,
    base_dir: &str,
    out: &mut HashSet<String>,
) {
    use quick_xml::events::Event;

    let Some(rels_xml) = rels_xml else {
        return;
    };
    let mut rels: HashMap<String, String> = HashMap::new();
    let mut reader = quick_xml::Reader::from_str(rels_xml);
    reader.config_mut().trim_text(false);
    loop {
        match reader.read_event() {
            Ok(Event::Empty(e)) if e.local_name().as_ref() == b"Relationship" => {
                let mut id = None;
                let mut target = None;
                let mut is_image = false;
                for attr in e.attributes().flatten() {
                    let key = String::from_utf8_lossy(attr.key.as_ref()).to_ascii_lowercase();
                    let value = String::from_utf8_lossy(&attr.value).into_owned();
                    match key.as_str() {
                        "id" => id = Some(value),
                        "target" => target = Some(value),
                        "type" => is_image = value.ends_with("/image"),
                        _ => {}
                    }
                }
                if let (Some(id), Some(target)) = (id, target) {
                    if is_image {
                        if let Some(path) = resolve_rel_target_name(base_dir, &target) {
                            rels.insert(id, path);
                        }
                    }
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(_) => break,
        }
    }
    if rels.is_empty() {
        return;
    }

    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    let mut bg_depth: Option<usize> = None;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = e.local_name();
                if let Some(depth) = bg_depth {
                    bg_depth = Some(depth + 1);
                    if name.as_ref() == b"blip" {
                        for attr in e.attributes().flatten() {
                            let key =
                                String::from_utf8_lossy(attr.key.as_ref()).to_ascii_lowercase();
                            if key == "r:embed" || key == "embed" {
                                let rid = String::from_utf8_lossy(&attr.value).into_owned();
                                if let Some(entry) = rels.get(&rid) {
                                    out.insert(entry.clone());
                                }
                            }
                        }
                    }
                } else if name.as_ref() == b"bg" {
                    bg_depth = Some(1);
                }
            }
            Ok(Event::End(_)) => {
                if let Some(depth) = bg_depth {
                    if depth <= 1 {
                        bg_depth = None;
                    } else {
                        bg_depth = Some(depth - 1);
                    }
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(_) => break,
        }
    }
}

fn is_slide_rels_entry(name: &str) -> bool {
    name.starts_with(SLIDE_RELS_PREFIX) && name.ends_with(".rels")
}

/// `ppt/slides/_rels/slide3.xml.rels` → `ppt/slides/slide3.xml`。
fn slide_entry_for_rels(rels_name: &str) -> Option<String> {
    let stem = rels_name
        .strip_prefix(SLIDE_RELS_PREFIX)?
        .strip_suffix(".rels")?;
    Some(format!("{SLIDE_PREFIX}{stem}"))
}

fn is_layout_entry(name: &str) -> bool {
    name.starts_with(LAYOUT_PREFIX)
        && !name.starts_with(LAYOUT_RELS_PREFIX)
        && name.ends_with(".xml")
}

fn is_layout_rels_entry(name: &str) -> bool {
    name.starts_with(LAYOUT_RELS_PREFIX) && name.ends_with(".rels")
}

fn is_master_entry(name: &str) -> bool {
    name.starts_with(MASTER_PREFIX)
        && !name.starts_with(MASTER_RELS_PREFIX)
        && name.ends_with(".xml")
}

fn is_master_rels_entry(name: &str) -> bool {
    name.starts_with(MASTER_RELS_PREFIX) && name.ends_with(".rels")
}

fn is_theme_entry(name: &str) -> bool {
    name.starts_with("ppt/theme/") && name.ends_with(".xml")
}

fn is_chart_entry(name: &str) -> bool {
    name.starts_with(CHARTS_PREFIX)
        && !name.starts_with("ppt/charts/_rels/")
        && name.ends_with(".xml")
}

fn is_diagram_entry(name: &str) -> bool {
    name.starts_with(DIAGRAMS_PREFIX)
        && !name.starts_with("ppt/diagrams/_rels/")
        && name.ends_with(".xml")
}

fn is_media_image(name: &str) -> bool {
    let Some(rest) = name.strip_prefix(MEDIA_PREFIX) else {
        return false;
    };
    if rest.is_empty() || rest.contains('/') {
        return false;
    }
    let ext = rest.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    matches!(
        ext.as_str(),
        "png" | "jpg" | "jpeg" | "gif" | "bmp" | "webp" | "svg" | "emf"
    )
}

/// 条目名是否为 slide（`ppt/slides/slideN.xml`）。
fn is_slide_entry(name: &str) -> bool {
    name.starts_with(SLIDE_PREFIX) && name.ends_with(SLIDE_SUFFIX)
}

// ── 受控幻灯片节点（format-readonly-xlsx-pptx task3）───────────
//
// OOXML 解析为封闭节点集，直接渲染为只读视图；不经 Markdown 中间表示、
// 不进 CM6、零执行（只读文本）。

/// 入场动画触发方式（`p:cTn/@nodeType` 务实子集）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PptxAnimTrigger {
    /// 点击出现（clickEffect）。
    #[default]
    OnClick,
    /// 与上一步同时（withEffect）。
    WithPrevious,
    /// 上一步之后（afterEffect，按 delay 顺延）。
    AfterPrevious,
}

/// 入场动画步骤（`p:timing` 务实子集，#2945）：目标 shape id、效果 token、
/// 触发方式与延时。效果 token 保留解析结果（appear / fade / fly / wipe / zoom
/// 或未知滤镜首词），由前端映射为受控 CSS 动画；未识别按出现处理。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxAnimationStep {
    /// 目标 shape id（`p:spTgt/@spid`，对应 `p:cNvPr/@id`）。
    pub shape_id: f64,
    /// 效果 token。
    pub effect: String,
    /// 触发方式。
    pub trigger: PptxAnimTrigger,
    /// 延时（毫秒；0 / 缺省不下发）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delay_ms: Option<f64>,
}

/// 渐变停止点（`a:gs`）：`pos` 已归一为 0..1（OOXML 原始值 0..100000），
/// `color` 为 CSS 颜色（`#RRGGBB`，可带 alpha）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxGradientStop {
    /// 归一化位置 0..1（`a:gs/@pos` ÷ 100000）。
    pub pos: f64,
    pub color: String,
}

/// 形状 / 背景填充：solid 或两段以上线性渐变。
/// `a:blipFill` / 图案填充不产出（None），由占位逻辑处理。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum PptxFill {
    Solid {
        color: String,
    },
    LinearGradient {
        stops: Vec<PptxGradientStop>,
        /// 渐变角度（度；`a:lin/@ang` 原始值 ÷ 60000）。
        #[serde(default, skip_serializing_if = "Option::is_none")]
        angle: Option<f64>,
    },
}

/// 受控幻灯片：标题 / 文本块（兼容旧夹具）+ 结构化版面（真实 pptx）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxSlide {
    /// 幻灯片标题（`p:title` / `p:ctrTitle` 优先，否则首个非空文本块）。
    pub title: Option<String>,
    /// 文本块（按文档顺序，已折叠空白）。
    pub blocks: Vec<String>,
    /// 幻灯片序号（从 1 起，按 `p:sldIdLst` 声明顺序；SourceRef `slide` 锚点）。
    pub index: u32,
    /// 幻灯片宽度（EMU；来自 presentation.xml `p:sldSz`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
    /// 幻灯片高度（EMU）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<f64>,
    /// 幻灯片底色（CSS 颜色；缺省由前端按白底处理）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background: Option<String>,
    /// 幻灯片渐变背景（`p:bg/p:bgPr/a:gradFill`）；无渐变时不下发。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background_fill: Option<PptxFill>,
    /// 母版 / 布局背景图（data URL；缺省按底色）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background_image: Option<String>,
    /// 结构化版面节点（为空时前端退回 title / blocks 文本视图）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub shapes: Vec<PptxShape>,
    /// 入场动画步骤（`p:timing` 务实子集；无 timing 的页不下发）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub animations: Vec<PptxAnimationStep>,
    /// 渲染级不支持项诊断（chart / SmartArt / OLE / 未知几何 / glow 等）；
    /// 空数组不下发（无诊断页零残留）。前端据此渲染原位占位卡 + 聚合徽标。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub diagnostics: Vec<PptxDiagnostic>,
}

/// 渲染级不支持项诊断：`kind` 为稳定 token，`shape_id` / `shape_name` 内联
/// `cNvPr/@id` / `@name`，`tag` 记触发诊断的原始 XML 标记，`detail` 为人类可读说明。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxDiagnostic {
    /// chart | smartart | ole | table | alternate-content | unknown-element |
    /// unsupported-geometry | unsupported-effect | media | missing-media |
    /// xml-error | slide-missing
    pub kind: String,
    /// 关联形状 id（`p:cNvPr/@id` 的字符串形式；无则 None）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shape_id: Option<String>,
    /// 关联形状名（`p:cNvPr/@name`；无则 None）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shape_name: Option<String>,
    /// 触发诊断的原始 XML 标记（如 `a:prstGeom` / `c:chart` / `p:oleObj`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tag: Option<String>,
    pub detail: String,
}

/// 文本 run（DrawingML `a:r`）。
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxRun {
    pub text: String,
    /// 字号（pt）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<f64>,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    /// CSS 颜色（`#RRGGBB`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// 字符间距（pt；OOXML `a:rPr/@spc` 1/100 pt）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub letter_spacing: Option<f64>,
}

/// 段落（DrawingML `a:p`）。
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxParagraph {
    pub runs: Vec<PptxRun>,
    /// 对齐：left / center / right / justify。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub align: Option<String>,
    /// 项目符号字符（`a:buChar`）；无则为 None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bullet: Option<String>,
    /// 段前距（pt）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub space_before: Option<f64>,
    /// 段后距（pt）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub space_after: Option<f64>,
    /// 行距倍率（1.0 = 单倍）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_spacing: Option<f64>,
    /// 固定行距（pt；`a:lnSpc/a:spcPts`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_spacing_pt: Option<f64>,
    /// 左缩进（EMU；`a:pPr/@marL`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub margin_left: Option<f64>,
    /// 首行缩进（EMU；`a:pPr/@indent`，可为负）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub indent: Option<f64>,
    /// 自定义制表位（EMU；`a:pPr/a:tabLst/a:tab/@pos`）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tabs: Vec<f64>,
    /// 空段落结束符字号（pt；用于保留段前空行高度）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_size: Option<f64>,
}

/// 表格单元格单边边框（`a:tcPr/a:lnL|lnR|lnT|lnB`）。
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxBorderEdge {
    /// 线宽（EMU）。
    pub width: f64,
    /// 颜色（`#RRGGBB`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// 虚线样式（solid / dash / dot ...）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    /// 显式无边框（`a:noFill`）。
    pub none: bool,
}

/// 表格单元格四边边框。
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxCellBorders {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub top: Option<PptxBorderEdge>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub right: Option<PptxBorderEdge>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bottom: Option<PptxBorderEdge>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub left: Option<PptxBorderEdge>,
}

/// 表格单元格。
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxTableCell {
    pub paragraphs: Vec<PptxParagraph>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    pub grid_span: u32,
    pub row_span: u32,
    /// 被合并（`hMerge` / `vMerge`）覆盖的格：不渲染。
    pub hidden: bool,
    /// 垂直对齐：top / middle / bottom。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<String>,
    /// 单元格内边距 [top, right, bottom, left]（EMU）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub padding: Option<[f64; 4]>,
    /// 单元格边框（p:xfrm 表格 `a:tcPr/ln*`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub borders: Option<PptxCellBorders>,
}

/// 表格行。
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxTableRow {
    /// 行高（EMU）。
    pub height: f64,
    pub cells: Vec<PptxTableCell>,
}

/// 表格（`a:tbl`）。
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxTable {
    /// 列宽（EMU）。
    pub col_widths: Vec<f64>,
    pub rows: Vec<PptxTableRow>,
    /// 首行填充色（表头底色，缺省由前端用主题强调色）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub header_fill: Option<String>,
    /// `tblPr firstRow`：首行是否按表头样式处理。
    #[serde(default)]
    pub first_row: bool,
    /// 表头文字颜色（来自表格样式 firstRow/tcTxStyle）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub header_text_color: Option<String>,
    /// 表头文字是否加粗。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub header_bold: Option<bool>,
}

/// 图表数据系列（`c:ser`）：名称 / 分类值 / 数值 / 单色。
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxChartSeries {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub values: Vec<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// 逐数据点覆盖色（`c:dPt` 的 `c:spPr`）；长度 = values，无 dPt 时为空。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub point_colors: Vec<Option<String>>,
}

/// 图表（`c:chart`）：kind 为 bar | line | pie。
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxChart {
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub categories: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub series: Vec<PptxChartSeries>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stacked: Option<bool>,
    /// 柱状方向：col（竖）/ bar（横）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bar_dir: Option<String>,
    /// 是否显示图例（`c:legend` 存在与否）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_legend: Option<bool>,
    /// chartSpace 根 / plotArea 是否声明可见填充或边框（有则按卡片渲染）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub framed: Option<bool>,
}

/// SmartArt 节点（`dgm:pt`）的一段文本。
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxDiagramNode {
    pub text: String,
}

/// SmartArt 图表数据（`dgm:relIds` → `ppt/diagrams/*.xml`）。
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxDiagram {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub nodes: Vec<PptxDiagramNode>,
}

/// OLE 嵌入对象（`p:oleObj`）：仅登记元数据与嵌入条目，不解析对象内容。
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxOle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prog_id: Option<String>,
    /// 嵌入条目（`ppt/embeddings/...`）；供 `resolve_pptx_embedding` 提取。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub embed_entry: Option<String>,
}

/// 形状外阴影（`a:effectLst/a:outerShdw`）。
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxShadow {
    /// 模糊半径（EMU）。
    pub blur: f64,
    /// 偏移距离（EMU）。
    pub dist: f64,
    /// 方向角（度）。
    pub dir: f64,
    /// 阴影颜色（可带 alpha：`#RRGGBBAA`）。
    pub color: String,
}

/// 版面节点（形状 / 图片 / 表格 / 连线），坐标与尺寸均为幻灯片 EMU。
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxShape {
    /// shape | image | table | line | chart | diagram | ole
    pub kind: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// 旋转角度（度）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f64>,
    /// 预设几何（rect / roundRect / ellipse / rightArrow / ...）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub geom: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<PptxFill>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<String>,
    /// 线宽（EMU）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_width: Option<f64>,
    /// 线型（`a:ln/a:prstDash/@val`；solid 或缺省为 None）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dash: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub paragraphs: Vec<PptxParagraph>,
    /// 图片 data URL（仅 image）。
    ///
    /// 序列化恒为空：图片改为按需加载（见 `image_entry`）。保留字段仅为兼容
    /// 旧模型的反序列化（e2e mock 仍下发 data URL）。
    #[serde(skip_serializing)]
    pub image: Option<String>,
    /// 图片媒体条目（`ppt/media/...`，仅 image）；前端据此调 `resolve_pptx_image`
    /// 换取本地缓存路径。空表示无图片。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_entry: Option<String>,
    /// 图片双色调（`a:blip/a:duotone`）：[暗端颜色, 亮端颜色]，各为 `#RRGGBB`。
    /// 仅 image 且成功解析两色时下发；任一色解析失败则整体为 None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duotone: Option<[String; 2]>,
    /// 文本垂直锚点：top / middle / bottom。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<String>,
    /// 内边距 [top, right, bottom, left]（EMU）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub padding: Option<[f64; 4]>,
    /// `bodyPr wrap="none"`：文本不自动换行（允许溢出形状框）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub no_wrap: Option<bool>,
    /// `bodyPr vert`：文本方向（eaVert / vert / vert270 等；horz 或缺失不输出）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vert: Option<String>,
    /// roundRect 等圆角调整值（0..0.5，相对短边比例；来自 `avLst/adj`，缺省 0.16667）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub round_adj: Option<f64>,
    /// 预设几何 avLst 调整值：guide 名 → val 原值（如 adj1=50000 / adj2=102565 / adj=110714）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adjust: Option<std::collections::BTreeMap<String, f64>>,
    /// 自定义几何（`a:custGeom`）：SVG path 数据（本地 path 坐标系）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_path: Option<String>,
    /// 自定义几何 path 的原始宽 / 高（`a:path/@w|@h`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_path_w: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_path_h: Option<f64>,
    /// 外阴影。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shadow: Option<PptxShadow>,
    /// 连线起点 / 终点箭头类型（`a:headEnd|tailEnd/@type`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub head_end: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tail_end: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub table: Option<PptxTable>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flip_h: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flip_v: Option<bool>,
    /// 超链接目标（外链 / 本地相对路径 / URL；来自 `a:hlinkClick`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub href: Option<String>,
    /// 超链接动作（例如 `ppaction://media` / `ppaction://hlinkfile`）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link_action: Option<String>,
    /// 嵌入媒体条目（`ppt/media/...`）；空表示非嵌入媒体。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_entry: Option<String>,
    /// 媒体种类：video / audio。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_kind: Option<String>,
    /// 形状 id（`p:cNvPr/@id` 原值字符串；SourceRef `shapeId` 锚点，缺失为 None）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shape_id: Option<String>,
    /// `bodyPr` 自动调整策略：`norm`（normAutofit 二分收缩）/ `sp`（spAutoFit 按形状）/ `none`。
    /// 缺失表示无自动调整（现状溢出即溢出）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub autofit: Option<String>,
    /// `normAutofit/@fontScale`（百分比，如 62500 → 62.5）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_scale: Option<f64>,
    /// `normAutofit/@lnSpcReduction`（百分比，如 10000 → 10）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ln_spc_reduction: Option<f64>,
    /// 图表数据（仅 kind=chart）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chart: Option<PptxChart>,
    /// SmartArt 数据（仅 kind=diagram）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diagram: Option<PptxDiagram>,
    /// OLE 元数据（仅 kind=ole）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ole: Option<PptxOle>,
    /// 图片裁剪区（仅 kind=image）：`a:srcRect` 的 [l, t, r, b]，
    /// 各为原图宽 / 高的分数（属性原值 ÷ 100000，缺省 0，允许负值）。
    /// 可见区域 = 原图 [l, 1-r] × [t, 1-b]；四值全 0 或缺失时为 None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub crop: Option<[f64; 4]>,
}

#[derive(Debug, Default)]
struct PptxParseState {
    diagnostics: Vec<PptxDiagnostic>,
}

impl PptxParseState {
    fn warn(&mut self, diagnostic: PptxDiagnostic) {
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

/// 按全限定键（前缀 + 本地名）取属性值并 unescape。
fn attr_qualified_value<'a>(
    attrs: quick_xml::events::attributes::Attributes<'a>,
    prefix: &[u8],
    local: &[u8],
) -> Option<String> {
    for attr in attrs {
        let attr = match attr {
            Ok(a) => a,
            Err(_) => continue,
        };
        let key = attr.key.as_ref();
        // 形如 `r:id` / `p14:val`；无前缀时 key 即本地名。
        let (key_prefix, key_local) = match key.iter().position(|b| *b == b':') {
            Some(pos) => (&key[..pos], &key[pos + 1..]),
            None => (&key[..0], key),
        };
        if key_prefix.eq_ignore_ascii_case(prefix) && key_local.eq_ignore_ascii_case(local) {
            let raw = String::from_utf8_lossy(&attr.value);
            return quick_xml::escape::unescape(&raw)
                .map(|c| c.into_owned())
                .ok();
        }
    }
    None
}

/// 解析 `ppt/_rels/presentation.xml.rels` 的 Id→Target 映射。
fn parse_rel_targets(rels_xml: &str) -> HashMap<String, String> {
    use quick_xml::events::Event;

    let mut targets = HashMap::new();
    if rels_xml.is_empty() {
        return targets;
    }
    let mut reader = quick_xml::Reader::from_str(rels_xml);
    reader.config_mut().trim_text(false);
    loop {
        match reader.read_event() {
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                if e.local_name().as_ref() == b"Relationship" {
                    let id = attr_value(e.attributes(), "Id");
                    let target = attr_value(e.attributes(), "Target");
                    if let (Some(id), Some(target)) = (id, target) {
                        targets.insert(id, target);
                    }
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(_) => break,
        }
    }
    targets
}

/// 解析 `ppt/presentation.xml` 的 `<p:sldIdLst><p:sldId r:id>` 顺序，
/// 经 rels 映射得出 slide 条目名（按声明顺序，不按文件名排序）。
fn parse_slide_order(presentation_xml: &str, rels_xml: &str) -> Vec<String> {
    use quick_xml::events::Event;

    let rel_targets = parse_rel_targets(rels_xml);

    let mut reader = quick_xml::Reader::from_str(presentation_xml);
    reader.config_mut().trim_text(false);
    let mut order = Vec::new();
    loop {
        match reader.read_event() {
            Ok(Event::Empty(e)) | Ok(Event::Start(e)) => {
                if e.local_name().as_ref() == b"sldId" {
                    // `r:id` 的本地名是 `id`、前缀是 `r`；按本地名匹配会误命中
                    // 命名空间前缀，故此处用全限定键 `r:id`。
                    if let Some(rid) = attr_qualified_value(e.attributes(), b"r", b"id") {
                        if let Some(target) = rel_targets.get(&rid) {
                            if let Some(entry) = slide_entry_name(target) {
                                order.push(entry);
                            }
                        }
                    }
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(_) => break,
        }
    }
    order
}

/// 判定 `sldId` 是否属于主幻灯片表 `p:sldIdLst`：本地名 sldId 且前缀为 p
/// （含默认命名空间下的无前缀写法）。`p14:sldId` 前缀为 p14，不属主表。
fn is_main_slide_list_id(name: &[u8]) -> bool {
    match name.iter().position(|b| *b == b':') {
        Some(pos) => &name[..pos] == b"p",
        None => true,
    }
}

/// 判定元素是否属于 `p14:sectionLst` 分区表：`p14:section` 与 `p14:sldId`
/// 本地名分别为 section / sldId，但前缀为 p14（非 p）。
fn is_section_element(name: &[u8], local: &[u8]) -> bool {
    match name.iter().position(|b| *b == b':') {
        Some(pos) => &name[pos + 1..] == local && &name[..pos] != b"p",
        None => false,
    }
}

/// PPT 分区（`ppt/presentation.xml` 的 `p14:sectionLst`）：名称 + 幻灯片序号
/// （0 基，按 `p:sldIdLst` 声明顺序）。供幻灯片浏览视图分组。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxSection {
    /// 分区名（`p14:section/@name`）。
    pub name: String,
    /// 分区内幻灯片序号（0 基；未知 id 跳过，空分区保留空表）。
    pub slide_indices: Vec<usize>,
}

/// 解析 `ppt/presentation.xml` 的分区列表（`p14:sectionLst`）。
///
/// 纯函数、零 IO：先按 `p:sldIdLst` 的 `p:sldId/@id` 声明顺序建 id→序号映射，
/// 再按 `p14:section` 声明顺序收集其 `p14:sldId/@id`。未知 id 跳过；分区顺序
/// 与分区内页序保留；无 `sectionLst` / 属性缺失 / XML 损坏一律返回空 vec（优雅
/// 降级，不 panic）。
fn parse_sections(presentation_xml: &str) -> Vec<PptxSection> {
    use quick_xml::events::Event;

    let mut reader = quick_xml::Reader::from_str(presentation_xml);
    reader.config_mut().trim_text(false);

    let mut slide_id_order: Vec<String> = Vec::new();
    // 分区暂存：名称 + 分区内 slide id（声明顺序）；末尾统一翻译为序号。
    let mut sections: Vec<(String, Vec<String>)> = Vec::new();
    let mut open_section: Option<(usize, Vec<String>)> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = e.name();
                let local = name.local_name();
                if local.as_ref() == b"sldId" && is_main_slide_list_id(name.as_ref()) {
                    // 只取无前缀的 `id`，避免属性顺序变化时误取 `r:id`。
                    if let Some(id) = attr_qualified_value(e.attributes(), b"", b"id") {
                        slide_id_order.push(id);
                    }
                } else if is_section_element(name.as_ref(), b"section") {
                    let idx = sections.len();
                    sections.push((
                        attr_value(e.attributes(), "name").unwrap_or_default(),
                        Vec::new(),
                    ));
                    open_section = Some((idx, Vec::new()));
                } else if is_section_element(name.as_ref(), b"sldId") {
                    if let Some((_, ids)) = open_section.as_mut() {
                        if let Some(id) = attr_qualified_value(e.attributes(), b"", b"id") {
                            ids.push(id);
                        }
                    }
                }
            }
            Ok(Event::Empty(e)) => {
                let name = e.name();
                if name.local_name().as_ref() == b"sldId" && is_main_slide_list_id(name.as_ref()) {
                    // 只取无前缀的 `id`，避免属性顺序变化时误取 `r:id`。
                    if let Some(id) = attr_qualified_value(e.attributes(), b"", b"id") {
                        slide_id_order.push(id);
                    }
                } else if is_section_element(name.as_ref(), b"section") {
                    sections.push((
                        attr_value(e.attributes(), "name").unwrap_or_default(),
                        Vec::new(),
                    ));
                } else if is_section_element(name.as_ref(), b"sldId") {
                    if let Some((_, ids)) = open_section.as_mut() {
                        if let Some(id) = attr_qualified_value(e.attributes(), b"", b"id") {
                            ids.push(id);
                        }
                    }
                }
            }
            Ok(Event::End(e)) => {
                if e.name().local_name().as_ref() == b"section" {
                    if let Some((idx, ids)) = open_section.take() {
                        sections[idx].1 = ids;
                    }
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(_) => break,
        }
    }
    if let Some((idx, ids)) = open_section.take() {
        sections[idx].1 = ids;
    }
    if sections.is_empty() {
        return Vec::new();
    }

    let index_of: HashMap<&str, usize> = slide_id_order
        .iter()
        .enumerate()
        .map(|(i, id)| (id.as_str(), i))
        .collect();
    sections
        .into_iter()
        .map(|(name, ids)| {
            let mut seen: HashSet<usize> = HashSet::new();
            let slide_indices = ids
                .iter()
                .filter_map(|id| index_of.get(id.as_str()).copied())
                .filter(|i| seen.insert(*i))
                .collect();
            PptxSection {
                name,
                slide_indices,
            }
        })
        .collect()
}

/// 把 slide 关系目标归一为 zip 条目名（相对 `ppt/`）。
fn slide_entry_name(target: &str) -> Option<String> {
    let t = target.trim();
    if t.is_empty() {
        return None;
    }
    // 绝对 OOXML 目标：`/ppt/slides/slide1.xml`。
    if let Some(rest) = t.strip_prefix('/') {
        return is_slide_entry(rest).then(|| rest.to_string());
    }
    // 相对 `ppt/` 的目标：`slides/slide1.xml`。
    let joined = format!("ppt/{t}");
    is_slide_entry(&joined).then_some(joined)
}

/// 解析单个 slide：`<a:t>` 文本按段落（`<a:p>`）聚合为文本块；
/// 标题取含 `<p:ph type="title"/>` / `type="ctrTitle"/>` 属性（大小写不敏感）
/// 的形状内文本。`p:title` / `p:ctrTitle` 元素名不作判据（真实 OOXML 无此元素，
/// 仅属性表达占位类型）。
fn parse_slide(xml: &str, state: &mut PptxParseState) -> (Option<String>, Vec<String>) {
    use quick_xml::events::Event;

    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut title: Option<String> = None;
    let mut blocks: Vec<String> = Vec::new();
    let mut cur_para = String::new();
    // 已进入标题形状：其后同一形状内的 `<a:t>` 归标题，直到该形状闭合。
    let mut in_title_shape = false;
    // 只收 `<a:t>` 内部文本：`<p:timing>` 里 `<p:attrName>`（style.visibility /
    // ppt_x / ppt_y）等泄漏成块文本的问题由此根除（D11）。
    let mut in_a_t = false;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"t" => in_a_t = true,
                b"p" => cur_para.clear(),
                // `<a:br>` 非空写法（罕见）：与 Empty 同样补空格。
                b"br" if !in_title_shape => cur_para.push(' '),
                b"ph" => {
                    if let Some(kind) = attr_value(e.attributes(), "type") {
                        let kind = kind.trim().to_ascii_lowercase();
                        if (kind == "title" || kind == "ctrtitle") && !in_title_shape {
                            in_title_shape = true;
                        }
                    }
                }
                _ => {}
            },
            Ok(Event::Empty(e)) => {
                let name = e.local_name();
                if name.as_ref() == b"ph" {
                    if let Some(kind) = attr_value(e.attributes(), "type") {
                        let kind = kind.trim().to_ascii_lowercase();
                        if (kind == "title" || kind == "ctrtitle") && !in_title_shape {
                            in_title_shape = true;
                        }
                    }
                }
                // `<a:br/>` 在段落内是软换行：parse_paragraphs 会产出 "\n" run，
                // 这里补一个空格，避免 blocks 与形状文本折叠后不等而被误判为未覆盖。
                if name.as_ref() == b"br" && !in_title_shape {
                    cur_para.push(' ');
                }
            }
            Ok(Event::Text(e)) if in_a_t => {
                let text = e
                    .xml_content()
                    .map(|c| c.into_owned())
                    .unwrap_or_else(|_| String::from_utf8_lossy(e.as_ref()).into_owned());
                push_slide_text(&mut title, &mut cur_para, in_title_shape, text);
            }
            // quick-xml 0.39 把 `&amp;` 等实体作为独立 Event::GeneralRef 发出，
            // 不还原会丢字符（`产品&团队` → `产品团队`，D11）。
            Ok(Event::GeneralRef(e)) if in_a_t => {
                push_slide_text(&mut title, &mut cur_para, in_title_shape, general_ref_text(&e));
            }
            Ok(Event::End(e)) => {
                let name = e.local_name();
                if name.as_ref() == b"t" {
                    in_a_t = false;
                }
                if name.as_ref() == b"p" {
                    let block = collapse_whitespace(&cur_para);
                    if !block.is_empty() && !blocks.contains(&block) {
                        blocks.push(block);
                    }
                    cur_para.clear();
                }
                // 形状闭合：标题标志清除，后续形状文本归正文。
                if matches!(name.as_ref(), b"sp" | b"pic" | b"graphicFrame") {
                    in_title_shape = false;
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(e) => {
                state.warn(PptxDiagnostic {
                    kind: "xml-error".into(),
                    shape_id: None,
                    shape_name: None,
                    tag: Some("p:sld".into()),
                    detail: format!("slide 解析失败：{e}"),
                });
                break;
            }
        }
    }

    // 收尾：段落未闭合时仍落地已聚合文本。
    let block = collapse_whitespace(&cur_para);
    if !block.is_empty() && !blocks.contains(&block) {
        blocks.push(block);
    }

    let title = title
        .map(|t| collapse_whitespace(&t))
        .filter(|t| !t.is_empty());
    (title, blocks)
}

/// 把一段 `<a:t>` 文本按当前是否标题形状分流。
fn push_slide_text(
    title: &mut Option<String>,
    cur_para: &mut String,
    in_title_shape: bool,
    text: String,
) {
    if in_title_shape {
        title.get_or_insert_with(String::new).push_str(&text);
    } else {
        cur_para.push_str(&text);
    }
}

/// 还原 `Event::GeneralRef`（`&amp;` / `&#10;` 等）为文本。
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

/// 折叠连续空白为单个空格并去首尾。
fn collapse_whitespace(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_space = false;
    for ch in raw.chars() {
        if ch.is_whitespace() {
            in_space = true;
        } else {
            if in_space && !out.is_empty() {
                out.push(' ');
            }
            in_space = false;
            out.push(ch);
        }
    }
    out
}

/// 解析 pptx 为受控幻灯片节点（每页标题 + 文本块）。
///
/// 组合：受限解包 → sldId 顺序 → 逐 slide 解析。
/// 未知元素跳过并聚合告警，不 panic、不整份失败；空演示返回空 vec。
pub fn parse_pptx_document(path: &Path) -> Result<Vec<PptxSlide>, AppError> {
    let parts = extract_pptx_parts(path)?;
    let mut state = PptxParseState::default();

    let order = parse_slide_order(&parts.presentation_xml, &parts.rels_xml);
    let (slide_width, slide_height) = pptx_render::parse_slide_size(&parts.presentation_xml);

    // slide 条目名 → 原文。
    let mut slide_xml: HashMap<String, &str> = HashMap::new();
    for (name, xml) in &parts.slides {
        slide_xml.insert(name.clone(), xml.as_str());
    }

    let mut slides = Vec::new();
    for (position, entry) in order.into_iter().enumerate() {
        let xml = match slide_xml.get(&entry) {
            Some(x) => *x,
            None => {
                state.warn(PptxDiagnostic {
                    kind: "slide-missing".into(),
                    shape_id: None,
                    shape_name: None,
                    tag: Some("p:sldId".into()),
                    detail: format!("缺少 slide 条目：{entry}"),
                });
                continue;
            }
        };
        let slide_diag_start = state.diagnostics.len();
        let (title, mut blocks) = parse_slide(xml, &mut state);
        // 标题缺失时退回首个文本块作标题，避免空标题页。
        let title = title.or_else(|| blocks.first().cloned());
        if let Some(t) = &title {
            blocks.retain(|b| b != t);
        }
        let rendered = pptx_render::parse_slide_render(&entry, xml, &parts);
        let mut diagnostics = state.diagnostics[slide_diag_start..].to_vec();
        diagnostics.extend(rendered.diagnostics);
        slides.push(PptxSlide {
            title,
            blocks,
            index: position as u32 + 1,
            width: slide_width,
            height: slide_height,
            background: rendered.background,
            background_fill: rendered.background_fill,
            background_image: rendered.background_image,
            shapes: rendered.shapes,
            animations: rendered.animations,
            diagnostics,
        });
    }

    if !state.diagnostics.is_empty() {
        tracing::warn!(
            count = state.diagnostics.len(),
            "pptx 解析跳过 {} 个畸形 / 未知节点",
            state.diagnostics.len()
        );
    }
    Ok(slides)
}

/// 支持播放 / 交给视频引擎的媒体扩展名（视频 / 音频）。
fn is_player_media_ext(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "mp4"
            | "m4v"
            | "mov"
            | "webm"
            | "mkv"
            | "avi"
            | "wmv"
            | "mpg"
            | "mpeg"
            | "mp3"
            | "m4a"
            | "wav"
            | "flac"
            | "ogg"
            | "aac"
    )
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(hi), Some(lo)) = (hi, lo) {
                out.push(((hi << 4) | lo) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// 把演示内的嵌入条目提取到临时缓存目录（按 `pptx 路径 + 条目名` 内容寻址）。
/// 只读源 pptx；图片与音视频共用同一缓存目录，避免同一条目重复落盘。
fn extract_pptx_entry(
    pptx_path: &Path,
    entry: &str,
    allowed_prefix: &str,
    max_bytes: u64,
) -> Result<String, AppError> {
    if !is_safe_entry_name(entry) || !entry.starts_with(allowed_prefix) {
        return Err(validation("pptx", format!("媒体条目非法：{entry}")));
    }
    let ext = entry.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let file = std::fs::File::open(pptx_path)
        .map_err(|e| io(&format!("打开 {}", pptx_path.display()), e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| zip_err("打开 zip", e))?;
    let mut entry_reader = archive
        .by_name(entry)
        .map_err(|_| validation("pptx", format!("演示内缺少媒体：{entry}")))?;
    if entry_reader.is_symlink() {
        return Err(validation("pptx", "媒体条目为符号链接，已拒绝"));
    }
    let declared = entry_reader.size();
    if declared == 0 {
        return Err(validation("pptx", "媒体文件为空"));
    }
    if declared > max_bytes {
        return Err(validation(
            "pptx",
            format!("媒体文件过大（{declared} 字节，上限 {max_bytes}）"),
        ));
    }
    let cache_dir = std::env::temp_dir().join("biaoyue-pptx-media");
    std::fs::create_dir_all(&cache_dir).map_err(|e| io("创建媒体缓存目录", e))?;
    let mut hasher = Sha256::new();
    hasher.update(pptx_path.to_string_lossy().as_bytes());
    hasher.update(b"\0");
    hasher.update(entry.as_bytes());
    let digest = hasher.finalize();
    let mut key = String::with_capacity(24);
    for b in digest.iter().take(12) {
        key.push_str(&format!("{b:02x}"));
    }
    let target = cache_dir.join(format!("{key}.{ext}"));
    if let Ok(meta) = std::fs::metadata(&target) {
        if meta.len() == declared {
            return Ok(target.to_string_lossy().into_owned());
        }
    }
    let tmp = cache_dir.join(format!("{key}.{ext}.part"));
    {
        let mut out = std::fs::File::create(&tmp).map_err(|e| io("写入媒体缓存", e))?;
        let copied = std::io::copy(&mut entry_reader.by_ref().take(max_bytes + 1), &mut out)
            .map_err(|e| io("提取嵌入媒体", e))?;
        if copied > max_bytes {
            let _ = std::fs::remove_file(&tmp);
            return Err(validation("pptx", "媒体实际大小超过上限"));
        }
        out.flush().map_err(|e| io("刷新媒体缓存", e))?;
    }
    std::fs::rename(&tmp, &target).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        io("落盘媒体缓存", e)
    })?;
    Ok(target.to_string_lossy().into_owned())
}

/// 把演示内的嵌入媒体提取到临时目录，或解析外链本地媒体路径。
/// 只读源 pptx；提取文件放在 `temp_dir/biaoyue-pptx-media/`，供 video 引擎通过
/// 既有 `open_file_direct → register_media_path` 通路播放。
pub fn resolve_pptx_media_sync(
    pptx_path: &Path,
    media_entry: Option<&str>,
    href: Option<&str>,
) -> Result<String, AppError> {
    if let Some(entry) = media_entry.map(str::trim).filter(|s| !s.is_empty()) {
        let ext = entry.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
        if !is_player_media_ext(&ext) {
            return Err(validation("pptx", format!("不支持的媒体格式：{entry}")));
        }
        // 单个视频上限 512 MB（流式落盘，不整段进内存）。
        return extract_pptx_entry(pptx_path, entry, MEDIA_PREFIX, 512 * 1024 * 1024);
    }

    if let Some(raw_href) = href.map(str::trim).filter(|s| !s.is_empty()) {
        if raw_href.starts_with("http://")
            || raw_href.starts_with("https://")
            || raw_href.starts_with("data:")
        {
            return Err(validation("pptx", "仅支持打开本地视频文件"));
        }
        let mut decoded = percent_decode(raw_href).replace('\\', "/");
        if let Some(rest) = decoded.strip_prefix("file://localhost") {
            decoded = rest.to_string();
        } else if let Some(rest) = decoded.strip_prefix("file://") {
            decoded = rest.to_string();
        }
        let ext = decoded
            .rsplit_once('.')
            .map(|(_, e)| e.split(['?', '#']).next().unwrap_or(e).to_ascii_lowercase())
            .unwrap_or_default();
        if !is_player_media_ext(&ext) {
            return Err(validation("pptx", format!("不支持打开该链接：{raw_href}")));
        }
        let candidate = PathBuf::from(&decoded);
        let resolved = if candidate.is_absolute() {
            candidate
        } else {
            pptx_path
                .parent()
                .unwrap_or_else(|| Path::new("."))
                .join(candidate)
        };
        if !resolved.is_file() {
            return Err(validation(
                "pptx",
                format!("视频文件不在演示同目录：{}", resolved.to_string_lossy()),
            ));
        }
        return Ok(resolved.to_string_lossy().into_owned());
    }

    Err(validation("pptx", "缺少媒体引用"))
}

/// 解析嵌入媒体 / 外链本地媒体，返回可供视频页签打开的文件路径。
#[tauri::command]
pub async fn resolve_pptx_media(
    path: String,
    media_entry: Option<String>,
    href: Option<String>,
) -> Result<String, AppError> {
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || {
        resolve_pptx_media_sync(&target, media_entry.as_deref(), href.as_deref())
    })
    .await
    .map_err(|e| AppError::Validation {
        context: "pptx".into(),
        message: format!("媒体解析任务失败：{e}"),
    })?
}

/// 按 `embedEntry`（`ppt/embeddings/...`）提取 OLE 嵌入对象字节到本地缓存路径，
/// 供外部应用打开。只读源 pptx，零执行：仅提取字节，不加载对象。
#[tauri::command]
pub async fn resolve_pptx_embedding(path: String, embed_entry: String) -> Result<String, AppError> {
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || {
        extract_pptx_entry(
            &target,
            &embed_entry,
            EMBEDDINGS_PREFIX,
            MAX_PPTX_EMBEDDING_FILE_BYTES,
        )
    })
    .await
    .map_err(|e| AppError::Validation {
        context: "pptx".into(),
        message: format!("OLE 提取任务失败：{e}"),
    })?
}

/// 只读查看入口（format-readonly-xlsx-pptx task4）：从 pptx 路径受限解包并
/// 解析为受控幻灯片节点，序列化为 camelCase JSON 供前端只读渲染。
///
/// 图片不再内联 data URL（那会让模型 JSON 膨胀到文件字节数十倍）：只下发
/// `imageEntry`，前端按需调 `resolve_pptx_image` 换本地缓存路径。
///
/// 薄壳：解包 / 解析全在同步函数内完成（zip 读取 + quick-xml 解析均为阻塞
/// IO），用 `spawn_blocking` 移出异步运行时线程。零执行、只读文本。
#[tauri::command]
pub async fn read_pptx_document(app: AppHandle, path: String) -> Result<Vec<PptxSlide>, AppError> {
    let _ = app;
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || parse_pptx_document(&target))
        .await
        .map_err(|e| AppError::Validation {
            context: "pptx".into(),
            message: format!("pptx 解析任务失败：{e}"),
        })?
}

/// 只读读取 pptx 分区（`p14:sectionLst`）：受限解包 → 解析分区名与幻灯片序号，
/// 序列化为 camelCase JSON 供幻灯片浏览视图分组。
///
/// 复用 `read_pptx_document` 的受限解包与错误映射；分区解析是纯函数，失败降级
/// 为空 vec（无分区 / 损坏都不报错）。零执行、只读文本。
#[tauri::command]
pub async fn read_pptx_sections(path: String) -> Result<Vec<PptxSection>, AppError> {
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || {
        let parts = extract_pptx_parts(&target)?;
        Ok::<Vec<PptxSection>, AppError>(parse_sections(&parts.presentation_xml))
    })
    .await
    .map_err(|e| AppError::Validation {
        context: "pptx".into(),
        message: format!("pptx 分区解析任务失败：{e}"),
    })?
}

/// 按 `imageEntry` 提取嵌入图片到本地缓存路径（模型 JSON 不再内联图片字节）。
/// EMF 矢量图元先转 SVG 再落盘（前端 `<img>` 可直接显示）。
#[tauri::command]
pub async fn resolve_pptx_image(path: String, image_entry: String) -> Result<String, AppError> {
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || {
        let ext = image_entry
            .rsplit('.')
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();
        if ext == "emf" {
            return resolve_emf_image(&target, &image_entry);
        }
        extract_pptx_entry(
            &target,
            &image_entry,
            MEDIA_PREFIX,
            MAX_PPTX_MEDIA_FILE_BYTES,
        )
    })
    .await
    .map_err(|e| AppError::Validation {
        context: "pptx".into(),
        message: format!("图片解析任务失败：{e}"),
    })?
}

/// 读取 EMF 条目并转 SVG 落盘缓存（内容寻址：pptx 路径 + 条目名）。
fn resolve_emf_image(pptx_path: &Path, entry: &str) -> Result<String, AppError> {
    let svg = emf::emf_to_svg(&read_emf_entry_bytes(pptx_path, entry)?).map_err(|e| {
        AppError::Validation {
            context: "pptx".into(),
            message: format!("EMF 图片转换失败：{e}"),
        }
    })?;
    let cache_dir = std::env::temp_dir().join("biaoyue-pptx-media");
    std::fs::create_dir_all(&cache_dir).map_err(|e| io("创建媒体缓存目录", e))?;
    let mut hasher = Sha256::new();
    hasher.update(pptx_path.to_string_lossy().as_bytes());
    hasher.update(b"\0");
    hasher.update(entry.as_bytes());
    let digest = hasher.finalize();
    let mut key = String::with_capacity(24);
    for b in digest.iter().take(12) {
        key.push_str(&format!("{b:02x}"));
    }
    let target = cache_dir.join(format!("{key}.svg"));
    std::fs::write(&target, svg.as_bytes()).map_err(|e| io("写入 EMF 缓存", e))?;
    Ok(target.to_string_lossy().into_owned())
}

/// 安全读取 EMF 条目字节（复用 extract 的校验：安全名 / 前缀 / symlink / 大小上限）。
fn read_emf_entry_bytes(pptx_path: &Path, entry: &str) -> Result<Vec<u8>, AppError> {
    if !is_safe_entry_name(entry) || !entry.starts_with(MEDIA_PREFIX) {
        return Err(validation("pptx", format!("媒体条目非法：{entry}")));
    }
    let file = std::fs::File::open(pptx_path)
        .map_err(|e| io(&format!("打开 {}", pptx_path.display()), e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| zip_err("打开 zip", e))?;
    let mut reader = archive
        .by_name(entry)
        .map_err(|_| validation("pptx", format!("演示内缺少媒体：{entry}")))?;
    if reader.is_symlink() {
        return Err(validation("pptx", "媒体条目为符号链接，已拒绝"));
    }
    let declared = reader.size();
    if declared == 0 {
        return Err(validation("pptx", "媒体文件为空"));
    }
    if declared > MAX_PPTX_MEDIA_FILE_BYTES {
        return Err(validation(
            "pptx",
            format!(
                "媒体文件过大（{declared} 字节，上限 {}）",
                MAX_PPTX_MEDIA_FILE_BYTES
            ),
        ));
    }
    let mut buf = Vec::new();
    let copied = std::io::copy(
        &mut reader.by_ref().take(MAX_PPTX_MEDIA_FILE_BYTES + 1),
        &mut buf,
    )
    .map_err(|e| io("读取嵌入媒体", e))?;
    if copied > MAX_PPTX_MEDIA_FILE_BYTES {
        return Err(validation("pptx", "媒体实际大小超过上限"));
    }
    Ok(buf)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn temp_dir(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_pptx_{tag}_"))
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

    /// 最小可用 pptx：2 页（标题 + 正文文本块）。
    const PRESENTATION_XML: &str = r#"<?xml version="1.0"?>
        <p:presentation xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <p:sldIdLst>
            <p:sldId id="256" r:id="rId1"/>
            <p:sldId id="257" r:id="rId2"/>
          </p:sldIdLst>
        </p:presentation>"#;
    const RELS_XML: &str = r#"<?xml version="1.0"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Type="slide" Target="slides/slide1.xml"/>
          <Relationship Id="rId2" Type="slide" Target="slides/slide2.xml"/>
        </Relationships>"#;
    const SLIDE1_XML: &str = r#"<?xml version="1.0"?>
        <p:sld>
          <p:cSld><p:spTree>
            <p:sp><p:ph type="title"/><a:txBody><a:p><a:r><a:t>第一页标题</a:t></a:r></a:p></a:txBody></p:sp>
            <p:sp><a:txBody><a:p><a:r><a:t>正文甲</a:t></a:r></a:p><a:p><a:r><a:t>正文乙</a:t></a:r></a:p></a:txBody></p:sp>
          </p:spTree></p:cSld>
        </p:sld>"#;
    const SLIDE2_XML: &str = r#"<?xml version="1.0"?>
        <p:sld>
          <p:cSld><p:spTree>
            <p:sp><p:ph type="ctrTitle"/><a:txBody><a:p><a:r><a:t>第二页标题</a:t></a:r></a:p></a:txBody></p:sp>
            <p:sp><a:txBody><a:p><a:r><a:t>次页正文</a:t></a:r></a:p></a:txBody></p:sp>
          </p:spTree></p:cSld>
        </p:sld>"#;

    fn sample_entries() -> Vec<(&'static str, &'static [u8])> {
        vec![
            (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
            (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
            ("ppt/slides/slide1.xml", SLIDE1_XML.as_bytes()),
            ("ppt/slides/slide2.xml", SLIDE2_XML.as_bytes()),
        ]
    }

    #[test]
    fn detect_accepts_valid_pptx() {
        let dir = temp_dir("detect-ok");
        let path = dir.path().join("sample.pptx");
        build_zip(&path, &sample_entries());

        assert!(detect_pptx(&path).is_ok());
    }

    #[test]
    fn detect_rejects_non_zip() {
        let dir = temp_dir("detect-nonzip");
        let path = dir.path().join("fake.pptx");
        std::fs::write(&path, b"not a zip at all").unwrap();

        let err = detect_pptx(&path).expect_err("非 zip 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("PPT"), "got {err}");
    }

    #[test]
    fn detect_rejects_zip_without_presentation_xml() {
        let dir = temp_dir("detect-nopres");
        // 改名成 .pptx 的普通 zip：magic 命中但缺 ppt/presentation.xml。
        let path = dir.path().join("plain.pptx");
        build_zip(&path, &[("hello.txt", b"hi")]);

        let err = detect_pptx(&path).expect_err("缺 presentation.xml 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(
            err.to_string().contains("ppt/presentation.xml"),
            "got {err}"
        );
    }

    #[test]
    fn detect_rejects_macro_presentation() {
        let dir = temp_dir("detect-vba");
        let path = dir.path().join("macro.pptx");
        let mut entries = sample_entries();
        entries.push((VBA_PROJECT_ENTRY, b"macro-bytes"));
        build_zip(&path, &entries);

        let err = detect_pptx(&path).expect_err("含宏应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("宏"), "got {err}");
    }

    #[test]
    fn extract_reads_only_known_entries() {
        let dir = temp_dir("extract-ok");
        let path = dir.path().join("sample.pptx");
        let mut entries = sample_entries();
        entries.push(("ppt/media/image1.png", b"\x89PNG\r\n\x1a\n"));
        build_zip(&path, &entries);

        let parts = extract_pptx_parts(&path).expect("应解包");
        assert!(parts.presentation_xml.contains("sldIdLst"));
        assert!(!parts.rels_xml.is_empty());
        assert_eq!(parts.slides.len(), 2, "只读 slide 条目");
        assert!(
            parts.slides.iter().all(|(name, _)| is_slide_entry(name)),
            "不读 media 等其他条目"
        );
    }

    #[test]
    fn extract_rejects_missing_presentation() {
        let dir = temp_dir("extract-nopres");
        let path = dir.path().join("plain.pptx");
        build_zip(&path, &[("hello.txt", b"hi")]);

        let err = extract_pptx_parts(&path).expect_err("缺 presentation 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn extract_rejects_non_zip() {
        let dir = temp_dir("extract-nonzip");
        let path = dir.path().join("broken.pptx");
        std::fs::write(&path, b"garbage bytes").unwrap();

        assert!(extract_pptx_parts(&path).is_err(), "非 zip 应被拒");
    }

    #[test]
    fn traversal_entry_name_is_rejected() {
        assert!(!is_safe_entry_name("../evil.txt"));
        assert!(!is_safe_entry_name("/etc/passwd"));
        assert!(!is_safe_entry_name("ppt/../../evil"));
        assert!(is_safe_entry_name(PRESENTATION_ENTRY));
    }

    #[test]
    fn entry_count_over_limit_is_rejected() {
        let dir = temp_dir("too-many");
        let path = dir.path().join("toomany.pptx");
        let file = std::fs::File::create(&path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for i in 0..=MAX_ZIP_ENTRIES {
            zip.start_file(format!("f{i}.txt"), options).unwrap();
            zip.write_all(b"x").unwrap();
        }
        zip.start_file(PRESENTATION_ENTRY, options).unwrap();
        zip.write_all(b"<p:presentation/>").unwrap();
        zip.finish().unwrap();

        let err = extract_pptx_parts(&path).expect_err("条目数超限应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("条目数"), "got {err}");
    }

    #[test]
    fn entry_count_2500_is_accepted() {
        // 真实样本 2261 条目（含 1208 个 WPS `ppt/tags` 工件）曾被 2000 拒收；
        // 放宽到 8000 后 2500 个条目的合法 pptx 必须能通过条目数检查。
        let dir = temp_dir("many-entries");
        let path = dir.path().join("many.pptx");
        let file = std::fs::File::create(&path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for i in 0..2500 {
            zip.start_file(format!("ppt/tags/tag{i}.xml"), options).unwrap();
            zip.write_all(b"<tag/>").unwrap();
        }
        zip.start_file(PRESENTATION_ENTRY, options).unwrap();
        zip.write_all(b"<p:presentation/>").unwrap();
        zip.finish().unwrap();

        assert!(extract_pptx_parts(&path).is_ok(), "2500 条目应被接受");
    }

    #[test]
    fn parse_restores_slide_order_titles_and_blocks() {
        let dir = temp_dir("parse-basic");
        let path = dir.path().join("sample.pptx");
        build_zip(&path, &sample_entries());

        let slides = parse_pptx_document(&path).expect("应解析");
        assert_eq!(slides.len(), 2, "两页");
        assert_eq!(slides[0].title.as_deref(), Some("第一页标题"));
        assert_eq!(
            slides[0].blocks,
            vec!["正文甲".to_string(), "正文乙".to_string()]
        );
        assert_eq!(slides[1].title.as_deref(), Some("第二页标题"));
        assert_eq!(slides[1].blocks, vec!["次页正文".to_string()]);
    }

    #[test]
    fn parse_sections_maps_ids_to_indices_in_order() {
        let presentation = r#"<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
            xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main">
          <p:sldIdLst>
            <p:sldId id="256" r:id="rId1"/>
            <p:sldId id="257" r:id="rId2"/>
            <p:sldId id="258" r:id="rId3"/>
          </p:sldIdLst>
          <p:extLst>
            <p14:sectionLst>
              <p14:section name="1.信创背景及发展">
                <p14:sldId id="256"/>
                <p14:sldId id="257"/>
              </p14:section>
              <p14:section name="2.致远互联信创历程">
                <p14:sldId id="258"/>
              </p14:section>
            </p14:sectionLst>
          </p:extLst>
        </p:presentation>"#;

        let sections = parse_sections(presentation);
        assert_eq!(
            sections,
            vec![
                PptxSection {
                    name: "1.信创背景及发展".into(),
                    slide_indices: vec![0, 1],
                },
                PptxSection {
                    name: "2.致远互联信创历程".into(),
                    slide_indices: vec![2],
                },
            ]
        );
    }

    #[test]
    fn parse_sections_empty_without_section_lst() {
        let presentation = r#"<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
          <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>
        </p:presentation>"#;
        assert!(parse_sections(presentation).is_empty());
    }

    #[test]
    fn parse_sections_malformed_xml_returns_empty() {
        assert!(parse_sections("<p:presentation><p14:sectionLst><p14:section").is_empty());
        assert!(parse_sections("").is_empty());
    }

    #[test]
    fn parse_sections_skips_unknown_ids_keeps_empty_section_and_order() {
        let presentation = r#"<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
            xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main">
          <p:sldIdLst>
            <p:sldId id="256" r:id="rId1"/>
            <p:sldId id="257" r:id="rId2"/>
          </p:sldIdLst>
          <p:extLst>
            <p14:sectionLst>
              <p14:section name="甲"/>
              <p14:section name="乙">
                <p14:sldId id="999"/>
                <p14:sldId id="257"/>
                <p14:sldId id="256"/>
              </p14:section>
            </p14:sectionLst>
          </p:extLst>
        </p:presentation>"#;

        let sections = parse_sections(presentation);
        assert_eq!(sections.len(), 2, "分区顺序保留");
        assert_eq!(sections[0].name, "甲");
        assert!(sections[0].slide_indices.is_empty(), "空分区保留空表");
        assert_eq!(sections[1].name, "乙");
        assert_eq!(
            sections[1].slide_indices,
            vec![1, 0],
            "未知 id 跳过，页序按分区内声明顺序"
        );
    }

    #[test]
    fn parse_sections_reads_unprefixed_slide_id_regardless_of_attr_order() {
        let presentation = r#"<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
            xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <p:sldIdLst>
            <p:sldId r:id="rId1" id="256"/>
            <p:sldId r:id="rId2" id="257"/>
          </p:sldIdLst>
          <p:extLst>
            <p14:sectionLst>
              <p14:section name="分区"><p14:sldId id="257"/><p14:sldId id="256"/></p14:section>
            </p14:sectionLst>
          </p:extLst>
        </p:presentation>"#;

        let sections = parse_sections(presentation);
        assert_eq!(sections.len(), 1);
        assert_eq!(sections[0].slide_indices, vec![1, 0], "不误取 r:id");
    }

    #[test]
    fn pptx_section_serializes_to_camel_case() {
        let section = PptxSection {
            name: "甲".into(),
            slide_indices: vec![0, 2],
        };
        let json = serde_json::to_string(&section).expect("应可序列化");
        assert!(json.contains(r#""slideIndices":[0,2]"#), "got {json}");
        assert!(!json.contains("slide_indices"), "got {json}");
    }

    #[test]
    fn parse_slide_order_ignores_section_lst() {
        let presentation = r#"<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
            xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <p:sldIdLst>
            <p:sldId id="256" r:id="rId1"/>
            <p:sldId id="257" r:id="rId2"/>
          </p:sldIdLst>
          <p:extLst>
            <p14:sectionLst>
              <p14:section name="仅一页"><p14:sldId id="257"/></p14:section>
            </p14:sectionLst>
          </p:extLst>
        </p:presentation>"#;

        let order = parse_slide_order(presentation, RELS_XML);
        assert_eq!(
            order,
            vec![
                "ppt/slides/slide1.xml".to_string(),
                "ppt/slides/slide2.xml".to_string()
            ],
            "有 sectionLst 时仍按 p:sldIdLst 排序"
        );
    }

    #[test]
    fn read_pptx_sections_end_to_end_from_zip() {
        let presentation = r#"<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
            xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <p:sldIdLst>
            <p:sldId id="256" r:id="rId1"/>
            <p:sldId id="257" r:id="rId2"/>
          </p:sldIdLst>
          <p:extLst>
            <p14:sectionLst>
              <p14:section name="甲"/>
              <p14:section name="乙"><p14:sldId id="257"/><p14:sldId id="256"/></p14:section>
            </p14:sectionLst>
          </p:extLst>
        </p:presentation>"#;
        let dir = temp_dir("sections-e2e");
        let path = dir.path().join("sections.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, presentation.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slides/slide1.xml", SLIDE1_XML.as_bytes()),
                ("ppt/slides/slide2.xml", SLIDE2_XML.as_bytes()),
            ],
        );

        let parts = extract_pptx_parts(&path).expect("应解包");
        let sections = parse_sections(&parts.presentation_xml);
        assert_eq!(sections.len(), 2);
        assert_eq!(sections[0].name, "甲");
        assert!(sections[0].slide_indices.is_empty());
        assert_eq!(sections[1].name, "乙");
        assert_eq!(sections[1].slide_indices, vec![1, 0]);
    }

    #[test]
    fn parse_slide_order_follows_sld_id_list_not_filename() {
        // rels 目标乱序：rId1 → slide2.xml，rId2 → slide1.xml；
        // sldIdLst 顺序为 rId1, rId2，故第一页应取 slide2 的标题。
        let rels = r#"<?xml version="1.0"?>
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
              <Relationship Id="rId1" Type="slide" Target="slides/slide2.xml"/>
              <Relationship Id="rId2" Type="slide" Target="slides/slide1.xml"/>
            </Relationships>"#;
        let dir = temp_dir("parse-order");
        let path = dir.path().join("reorder.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, rels.as_bytes()),
                ("ppt/slides/slide1.xml", SLIDE1_XML.as_bytes()),
                ("ppt/slides/slide2.xml", SLIDE2_XML.as_bytes()),
            ],
        );

        let slides = parse_pptx_document(&path).expect("应解析");
        assert_eq!(
            slides[0].title.as_deref(),
            Some("第二页标题"),
            "顺序须按 sldIdLst 而非文件名"
        );
        assert_eq!(slides[1].title.as_deref(), Some("第一页标题"));
    }

    #[test]
    fn parse_falls_back_to_first_block_as_title() {
        // 无 title 占位：首个文本块应作标题，且不在 blocks 重复。
        let slide = r#"<p:sld><p:cSld><p:spTree>
            <p:sp><a:txBody><a:p><a:r><a:t>无占位标题</a:t></a:r></a:p><a:p><a:r><a:t>其余正文</a:t></a:r></a:p></a:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let dir = temp_dir("parse-fallback");
        let path = dir.path().join("fallback.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slides/slide1.xml", slide.as_bytes()),
            ],
        );

        let slides = parse_pptx_document(&path).expect("应解析");
        assert_eq!(slides[0].title.as_deref(), Some("无占位标题"));
        assert_eq!(slides[0].blocks, vec!["其余正文".to_string()]);
    }

    #[test]
    fn parse_truncated_xml_does_not_panic() {
        let slide = r#"<p:sld><p:cSld><p:spTree>
            <p:sp><a:txBody><a:p><a:r><a:t>半截</a:t></a:r></a:p>"#;
        let dir = temp_dir("parse-trunc");
        let path = dir.path().join("t.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slides/slide1.xml", slide.as_bytes()),
            ],
        );

        let slides = parse_pptx_document(&path).expect("截断 xml 不应 panic");
        assert_eq!(slides[0].title.as_deref(), Some("半截"), "已解析部分应保留");
    }

    #[test]
    fn parse_builds_structured_shapes_layout_and_theme() {
        let theme = r#"<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="T"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="111111"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="40BAD2"/></a:accent1></a:clrScheme></a:themeElements></a:theme>"#;
        let master = r#"<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></p:bgPr></p:bg><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="1" name="bar"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="6858000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp></p:spTree></p:cSld><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="3600"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="2000"><a:solidFill><a:srgbClr val="222222"/></a:solidFill></a:defRPr></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>"#;
        let layout = r#"<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld name="L"><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="500000" y="300000"/><a:ext cx="6000000" cy="700000"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>占位</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sldLayout>"#;
        let layout_rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>"#;
        let slide_rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>"#;
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:cNvPr id="3" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="zh-CN"/><a:t>合成标题</a:t></a:r></a:p></p:txBody></p:sp>
          <p:pic><p:nvPicPr><p:cNvPr id="4" name="pic"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/></p:blipFill><p:spPr><a:xfrm><a:off x="100000" y="100000"/><a:ext cx="200000" cy="100000"/></a:xfrm></p:spPr></p:pic>
          <p:grpSp><p:nvGrpSpPr><p:cNvPr id="5" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="1000000" y="1000000"/><a:ext cx="2000000" cy="1000000"/><a:chOff x="0" y="0"/><a:chExt cx="1000" cy="1000"/></a:xfrm></p:grpSpPr><p:sp><p:nvSpPr><p:cNvPr id="6" name="child"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="100" y="200"/><a:ext cx="300" cy="400"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></p:spPr></p:sp></p:grpSp>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="7" name="tbl"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="200000" y="300000"/><a:ext cx="4000000" cy="1000000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid><a:gridCol w="2000000"/><a:gridCol w="2000000"/></a:tblGrid><a:tr h="500000"><a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="1800"/><a:t>表头1</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc><a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="1800"/><a:t>表头2</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc></a:tr><a:tr h="500000"><a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="1200"/><a:t>值1</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc><a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="1200"/><a:t>值2</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        const presentation: &str = r#"<p:presentation xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>"#;
        let dir = temp_dir("structured");
        let path = dir.path().join("structured.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, presentation.as_bytes()),
                (PRESENTATION_RELS_ENTRY, rels.as_bytes()),
                ("ppt/slides/slide1.xml", slide.as_bytes()),
                ("ppt/slides/_rels/slide1.xml.rels", slide_rels.as_bytes()),
                ("ppt/slideLayouts/slideLayout1.xml", layout.as_bytes()),
                (
                    "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
                    layout_rels.as_bytes(),
                ),
                ("ppt/slideMasters/slideMaster1.xml", master.as_bytes()),
                ("ppt/theme/theme1.xml", theme.as_bytes()),
                ("ppt/media/image1.png", b"PNGDATA"),
            ],
        );

        let slides = parse_pptx_document(&path).expect("应解析结构化幻灯片");
        assert_eq!(slides.len(), 1);
        let slide = &slides[0];
        assert_eq!(slide.width, Some(12192000.0));
        assert_eq!(slide.height, Some(6858000.0));
        assert_eq!(slide.background.as_deref(), Some("#FFFFFF"));
        // 母版静态装饰条 + slide 的标题 / 图片 / 组合内形状 / 表格
        assert_eq!(slide.shapes.len(), 5);

        let bar = &slide.shapes[0];
        assert_eq!(
            (bar.kind.as_str(), bar.fill.clone()),
            (
                "shape",
                Some(PptxFill::Solid {
                    color: "#40BAD2".into()
                })
            )
        );
        assert_eq!(bar.w, 1000000.0);

        let title = &slide.shapes[1];
        assert_eq!(
            (title.x, title.y, title.w, title.h),
            (500000.0, 300000.0, 6000000.0, 700000.0)
        );
        let tp = title.paragraphs.first().expect("title paragraph");
        assert_eq!(tp.align.as_deref(), Some("center"));
        assert_eq!(tp.runs[0].text, "合成标题");
        assert_eq!(tp.runs[0].size, Some(36.0));
        assert_eq!(tp.runs[0].color.as_deref(), Some("#FFFFFF"));

        let pic = slide
            .shapes
            .iter()
            .find(|s| s.kind == "image")
            .expect("image shape");
        assert_eq!(
            pic.image_entry.as_deref(),
            Some("ppt/media/image1.png"),
            "图片改为按需加载，只带媒体条目"
        );
        assert_eq!(
            (pic.x, pic.y, pic.w, pic.h),
            (100000.0, 100000.0, 200000.0, 100000.0)
        );

        let grouped = slide
            .shapes
            .iter()
            .find(|s| s.x == 1200000.0)
            .expect("grouped shape");
        assert_eq!(
            (grouped.y, grouped.w, grouped.h),
            (1200000.0, 600000.0, 400000.0)
        );
        assert_eq!(grouped.geom.as_deref(), Some("roundRect"));
        assert_eq!(
            grouped.fill,
            Some(PptxFill::Solid {
                color: "#40BAD2".into()
            })
        );

        let table_shape = slide
            .shapes
            .iter()
            .find(|s| s.kind == "table")
            .expect("table");
        let table = table_shape.table.as_ref().expect("table payload");
        assert_eq!(table.col_widths, vec![2000000.0, 2000000.0]);
        assert_eq!(table.rows.len(), 2);
        assert_eq!(table.header_fill.as_deref(), Some("#40BAD2"));
        assert_eq!(table.rows[0].cells[0].paragraphs[0].runs[0].text, "表头1");
        assert_eq!(
            table.rows[1].cells[1].paragraphs[0].runs[0].size,
            Some(12.0)
        );
    }

    #[test]
    fn pptx_slide_serializes_to_camel_case() {
        let slides = vec![PptxSlide {
            title: Some("标题".into()),
            blocks: vec!["正文".into()],
            index: 1,
            width: Some(12192000.0),
            height: Some(6858000.0),
            background: None,
            background_fill: None,
            background_image: None,
            shapes: Vec::new(),
            animations: Vec::new(),
            diagnostics: Vec::new(),
        }];
        let json = serde_json::to_string(&slides).expect("应可序列化");
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v[0]["title"], "标题");
        assert_eq!(v[0]["blocks"][0], "正文");
        assert_eq!(v[0]["index"], 1, "slide 序号从 1 起");
        assert!(v[0].get("animations").is_none(), "无动画不下发字段");
        assert!(v[0].get("shapes").is_none(), "空 shapes 不下发字段");
        assert!(
            v[0].get("diagnostics").is_none(),
            "空 diagnostics 不下发字段"
        );
    }

    #[test]
    fn parse_timing_entrance_animations_ordered_steps() {
        // 两步入场动画：fade clickEffect(spid=2) → fade afterEffect(spid=3, delay=500)；
        // 同页第 2 页无 timing，不应下发 animations 字段。
        let slide1 = r#"<p:sld>
          <p:cSld><p:spTree>
            <p:sp><p:nvSpPr><p:cNvPr id="1" name="a"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="6000000" cy="800000"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>始终可见</a:t></a:r></a:p></p:txBody></p:sp>
            <p:sp><p:nvSpPr><p:cNvPr id="2" name="b"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="1000000"/><a:ext cx="6000000" cy="800000"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>动画一</a:t></a:r></a:p></p:txBody></p:sp>
            <p:sp><p:nvSpPr><p:cNvPr id="3" name="c"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="2000000"/><a:ext cx="6000000" cy="800000"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>动画二</a:t></a:r></a:p></p:txBody></p:sp>
          </p:spTree></p:cSld>
          <p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" nodeType="tmRoot"><p:childTnLst>
            <p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>
              <p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond evt="onClick" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:stCondLst><p:childTnLst>
                <p:par><p:cTn id="4" presetID="10" presetClass="entr" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>
                  <p:set><p:cBhvr><p:tgtEl><p:spTgt spid="2"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>
                  <p:animEffect transition="in" filter="fade"><p:cBhvr><p:tgtEl><p:spTgt spid="2"/></p:tgtEl></p:cBhvr></p:animEffect>
                </p:childTnLst></p:cTn></p:par>
              </p:childTnLst></p:cTn></p:par>
              <p:par><p:cTn id="5" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>
                <p:par><p:cTn id="6" presetID="10" presetClass="entr" nodeType="afterEffect"><p:stCondLst><p:cond delay="500"/></p:stCondLst><p:childTnLst>
                  <p:set><p:cBhvr><p:tgtEl><p:spTgt spid="3"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>
                  <p:animEffect transition="in" filter="fade"><p:cBhvr><p:tgtEl><p:spTgt spid="3"/></p:tgtEl></p:cBhvr></p:animEffect>
                </p:childTnLst></p:cTn></p:par>
              </p:childTnLst></p:cTn></p:par>
            </p:childTnLst></p:cTn></p:seq>
          </p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>
        </p:sld>"#;
        let dir = temp_dir("parse-timing");
        let path = dir.path().join("timing.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slides/slide1.xml", slide1.as_bytes()),
                ("ppt/slides/slide2.xml", SLIDE2_XML.as_bytes()),
            ],
        );

        let slides = parse_pptx_document(&path).expect("应解析");
        assert_eq!(slides.len(), 2);
        let anims = &slides[0].animations;
        assert_eq!(anims.len(), 2, "两步入场动画按文档序");
        assert_eq!(anims[0].shape_id, 2.0);
        assert_eq!(anims[0].effect, "fade");
        assert_eq!(anims[0].trigger, PptxAnimTrigger::OnClick);
        assert_eq!(anims[0].delay_ms, None, "0 延时不下发");
        assert_eq!(anims[1].shape_id, 3.0);
        assert_eq!(anims[1].effect, "fade");
        assert_eq!(anims[1].trigger, PptxAnimTrigger::AfterPrevious);
        assert_eq!(anims[1].delay_ms, Some(500.0));

        // shape id 贯通到形状节点（动画目标可匹配）。
        assert!(slides[0]
            .shapes
            .iter()
            .any(|s| s.shape_id.as_deref() == Some("2")));
        assert!(slides[0]
            .shapes
            .iter()
            .any(|s| s.shape_id.as_deref() == Some("3")));

        // 无 timing 的页不下发 animations。
        assert!(slides[1].animations.is_empty());
        let json = serde_json::to_string(&slides[1]).expect("应可序列化");
        assert!(!json.contains("\"animations\""));
    }

    #[test]
    fn parse_media_links_rich_paragraphs_and_table_cell_style() {
        let presentation = r#"<p:presentation xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>"#;
        let slide_rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/>
          <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/video" Target="../media/video1.mp4"/>
          <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="开箱即用场景.wmv" TargetMode="External"/>
        </Relationships>"#;
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:pic><p:nvPicPr><p:cNvPr id="2" name="video"><a:hlinkClick r:id="" action="ppaction://media"/></p:cNvPr><p:cNvPicPr/><p:nvPr><a:videoFile r:link="rId3"/></p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/></p:blipFill><p:spPr><a:xfrm><a:off x="100000" y="100000"/><a:ext cx="900000" cy="900000"/></a:xfrm></p:spPr></p:pic>
          <p:pic><p:nvPicPr><p:cNvPr id="3" name="link"><a:hlinkClick r:id="rId4" action="ppaction://hlinkfile"/></p:cNvPr><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/></p:blipFill><p:spPr><a:xfrm><a:off x="1100000" y="100000"/><a:ext cx="900000" cy="900000"/></a:xfrm></p:spPr></p:pic>
          <p:sp><p:nvSpPr><p:cNvPr id="4" name="text"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="100000" y="1200000"/><a:ext cx="3000000" cy="1000000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>
            <a:p><a:pPr marL="558800" indent="-296545"><a:lnSpc><a:spcPts val="2120"/></a:lnSpc><a:spcBef><a:spcPts val="400"/></a:spcBef><a:spcAft><a:spcPts val="200"/></a:spcAft><a:tabLst><a:tab pos="419735" algn="l"/></a:tabLst></a:pPr>
              <a:r><a:rPr sz="1300" b="1" spc="40"><a:solidFill><a:srgbClr val="0066CC"/></a:solidFill></a:rPr><a:t>	标题</a:t></a:r>
              <a:r><a:rPr sz="1300"/><a:t>内容</a:t></a:r>
            </a:p>
          </p:txBody></p:sp>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="tbl"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="3000000" cy="1000000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblGrid><a:gridCol w="3000000"/></a:tblGrid><a:tr h="1000000"><a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="1600"/><a:t>单元格</a:t></a:r></a:p></a:txBody><a:tcPr marL="0" marR="0" marT="0" marB="0" anchor="ctr"><a:lnL w="3175"><a:solidFill><a:srgbClr val="0066CC"/></a:solidFill><a:prstDash val="solid"/></a:lnL><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:tcPr></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        let dir = temp_dir("media-rich");
        let path = dir.path().join("media.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, presentation.as_bytes()),
                (PRESENTATION_RELS_ENTRY, rels.as_bytes()),
                ("ppt/slides/slide1.xml", slide.as_bytes()),
                ("ppt/slides/_rels/slide1.xml.rels", slide_rels.as_bytes()),
                ("ppt/media/image1.png", b"PNGDATA"),
                ("ppt/media/video1.mp4", b"MP4DATA"),
            ],
        );
        let slides = parse_pptx_document(&path).expect("parse");
        assert_eq!(slides.len(), 1);
        let shapes = &slides[0].shapes;
        let video = shapes
            .iter()
            .find(|s| s.media_entry.is_some())
            .expect("video shape");
        assert_eq!(video.media_entry.as_deref(), Some("ppt/media/video1.mp4"));
        assert_eq!(video.media_kind.as_deref(), Some("video"));
        assert_eq!(video.link_action.as_deref(), Some("ppaction://media"));
        let linked = shapes
            .iter()
            .find(|s| s.href.is_some())
            .expect("linked shape");
        assert_eq!(linked.href.as_deref(), Some("开箱即用场景.wmv"));
        assert_eq!(linked.link_action.as_deref(), Some("ppaction://hlinkfile"));

        let text = shapes
            .iter()
            .find(|s| !s.paragraphs.is_empty())
            .expect("text shape");
        let para = &text.paragraphs[0];
        assert_eq!(para.margin_left, Some(558800.0));
        assert_eq!(para.indent, Some(-296545.0));
        assert_eq!(para.tabs, vec![419735.0]);
        assert_eq!(para.line_spacing_pt, Some(21.2));
        assert_eq!(para.space_before, Some(4.0));
        assert_eq!(para.space_after, Some(2.0));
        assert!(para.runs[0].text.contains('\t'));
        assert_eq!(para.runs[0].letter_spacing, Some(0.4));

        let table = shapes
            .iter()
            .find(|s| s.kind == "table")
            .expect("table")
            .table
            .clone()
            .expect("table data");
        let cell = &table.rows[0].cells[0];
        assert_eq!(cell.fill.as_deref(), Some("#FFFFFF"));
        assert_eq!(cell.anchor.as_deref(), Some("middle"));
        assert_eq!(cell.padding, Some([0.0, 0.0, 0.0, 0.0]));
        let left = cell
            .borders
            .as_ref()
            .and_then(|b| b.left.as_ref())
            .expect("left border");
        assert_eq!(left.color.as_deref(), Some("#0066CC"));
        assert_eq!(left.width, 3175.0);
    }

    /// 单页 pptx：只声明 rId1 → 给定 slide xml。
    fn build_single_slide_pptx(
        tag: &str,
        slide_xml: &str,
    ) -> (tempfile::TempDir, std::path::PathBuf) {
        let presentation = r#"<p:presentation xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="slide" Target="slides/slide1.xml"/></Relationships>"#;
        let dir = temp_dir(tag);
        let path = dir.path().join("single.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, presentation.as_bytes()),
                (PRESENTATION_RELS_ENTRY, rels.as_bytes()),
                ("ppt/slides/slide1.xml", slide_xml.as_bytes()),
            ],
        );
        (dir, path)
    }

    #[test]
    fn parse_title_prefers_ph_attribute_over_body_text_order() {
        // 真实 OOXML：正文形状排在标题形状之前；标题必须取 p:ph type="title"
        // 形状内文本，正文首句不得被误当标题。
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:cNvPr id="2" name="body"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>正文首句</a:t></a:r></a:p></p:txBody></p:sp>
          <p:sp><p:nvSpPr><p:cNvPr id="3" name="title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>真实标题</a:t></a:r></a:p></p:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let (_dir, path) = build_single_slide_pptx("ph-attr-order", slide);

        let slides = parse_pptx_document(&path).expect("应解析");
        assert_eq!(slides.len(), 1);
        assert_eq!(slides[0].title.as_deref(), Some("真实标题"));
        assert_eq!(slides[0].blocks, vec!["正文首句".to_string()]);
    }

    #[test]
    fn parse_title_reads_ctr_title_ph_attribute() {
        let slide = r#"<p:sld><p:cSld><p:spTree>
          <p:sp><p:ph type="ctrTitle"/><a:txBody><a:p><a:r><a:t>居中标题</a:t></a:r></a:p></a:txBody></p:sp>
          <p:sp><a:txBody><a:p><a:r><a:t>页内正文</a:t></a:r></a:p></a:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let (_dir, path) = build_single_slide_pptx("ph-ctrtitle", slide);

        let slides = parse_pptx_document(&path).expect("应解析");
        assert_eq!(slides[0].title.as_deref(), Some("居中标题"));
        assert_eq!(slides[0].blocks, vec!["页内正文".to_string()]);
    }

    #[test]
    fn parse_title_falls_back_without_ph_attribute() {
        // 无标题占位：仍走首块兜底。
        let slide = r#"<p:sld><p:cSld><p:spTree>
          <p:sp><a:txBody><a:p><a:r><a:t>无占位首块</a:t></a:r></a:p><a:p><a:r><a:t>其余正文</a:t></a:r></a:p></a:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let (_dir, path) = build_single_slide_pptx("ph-fallback", slide);

        let slides = parse_pptx_document(&path).expect("应解析");
        assert_eq!(slides[0].title.as_deref(), Some("无占位首块"));
        assert_eq!(slides[0].blocks, vec!["其余正文".to_string()]);
    }

    #[test]
    fn parse_title_ignores_legacy_title_element_without_ph_attribute() {
        // 回归守卫：只有 p:title 元素、没有 p:ph type="title" 属性时，
        // 该文本是普通正文，不得被误判为标题。
        let slide = r#"<p:sld><p:cSld><p:spTree>
          <p:sp><a:txBody><a:p><a:r><a:t>普通正文</a:t></a:r></a:p></a:txBody><p:title>伪标题</p:title></p:sp>
          <p:sp><a:txBody><a:p><a:r><a:t>后续正文</a:t></a:r></a:p></a:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let (_dir, path) = build_single_slide_pptx("legacy-title-guard", slide);

        let slides = parse_pptx_document(&path).expect("应解析");
        assert_eq!(
            slides[0].title.as_deref(),
            Some("普通正文"),
            "无 p:ph 属性时不得取 p:title 元素文本作标题"
        );
        assert_eq!(
            slides[0].blocks,
            vec!["后续正文".to_string()],
            "p:title 元素文本不并入正文块"
        );
    }

    #[test]
    fn parse_title_reads_nested_nvpr_ph_and_stops_at_shape_end() {
        // 真实嵌套：nvSpPr > nvPr > ph；标题文本归标题，其后同形状外文本归正文，
        // 且标题形状结束后标志清除（不得吞掉后续形状文本）。
        let slide = r#"<p:sld><p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:cNvPr id="1" name="t"/><p:cNvSpPr/><p:nvPr><p:ph type="Title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>嵌套标题</a:t></a:r></a:p></p:txBody></p:sp>
          <p:sp><p:nvSpPr><p:cNvPr id="2" name="b"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:txBody><a:p><a:r><a:t>形状二正文</a:t></a:r></a:p></p:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let (_dir, path) = build_single_slide_pptx("nested-nvpr", slide);

        let slides = parse_pptx_document(&path).expect("应解析");
        assert_eq!(slides[0].title.as_deref(), Some("嵌套标题"));
        assert_eq!(slides[0].blocks, vec!["形状二正文".to_string()]);
    }

    #[test]
    fn anchors_shape_id_index_stable_and_camel_case() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:cNvPr id="5" name="t"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>锚点页</a:t></a:r></a:p></p:txBody></p:sp>
          <p:sp><p:nvSpPr><p:cNvPr id="6" name="b"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>正文</a:t></a:r></a:p></p:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let (_dir, path) = build_single_slide_pptx("anchor-basic", slide);
        let first = parse_pptx_document(&path).expect("应解析");
        let second = parse_pptx_document(&path).expect("应解析");
        assert_eq!(first[0].index, 1, "slide 序号从 1 起");
        assert_eq!(first[0].index, second[0].index, "两次解析 index 稳定");
        let ids: Vec<Option<String>> = first[0].shapes.iter().map(|s| s.shape_id.clone()).collect();
        assert_eq!(ids, vec![Some("5".to_string()), Some("6".to_string())]);
        let ids2: Vec<Option<String>> = second[0]
            .shapes
            .iter()
            .map(|s| s.shape_id.clone())
            .collect();
        assert_eq!(ids, ids2, "两次解析 shapeId 逐字段一致");

        let v: serde_json::Value =
            serde_json::from_str(&serde_json::to_string(&first).unwrap()).unwrap();
        assert_eq!(v[0]["index"], 1);
        assert_eq!(v[0]["shapes"][0]["shapeId"], "5");
        assert_eq!(v[0]["shapes"][1]["shapeId"], "6");
    }

    #[test]
    fn anchors_missing_cnvpr_is_none() {
        let slide = r#"<p:sld><p:cSld><p:spTree>
          <p:sp><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>无 cNvPr</a:t></a:r></a:p></p:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let (_dir, path) = build_single_slide_pptx("anchor-missing", slide);
        let slides = parse_pptx_document(&path).expect("应解析");
        assert_eq!(slides[0].shapes.len(), 1);
        assert_eq!(
            slides[0].shapes[0].shape_id, None,
            "缺 cNvPr 时 shapeId 为 None"
        );
    }

    #[test]
    fn slide_output_carries_no_path_fields() {
        let slides = vec![PptxSlide {
            title: Some("标题".into()),
            blocks: vec!["正文".into()],
            index: 1,
            diagnostics: Vec::new(),
            width: None,
            height: None,
            background: None,
            background_fill: None,
            background_image: None,
            shapes: Vec::new(),
            animations: Vec::new(),
        }];
        let v: serde_json::Value =
            serde_json::from_str(&serde_json::to_string(&slides).unwrap()).unwrap();
        let keys: Vec<String> = v[0].as_object().unwrap().keys().cloned().collect();
        for key in keys.iter() {
            assert!(
                !key.contains("path") && !key.contains("file"),
                "顶层键不得含路径字段：{key}"
            );
        }
    }

    #[test]
    fn resolve_pptx_media_extracts_embedded_and_resolves_local_link() {
        let dir = temp_dir("resolve-media");
        let path = dir.path().join("deck.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, b"<presentation/>"),
                ("ppt/media/media1.mp4", b"MP4-CONTENT"),
            ],
        );
        let extracted = resolve_pptx_media_sync(&path, Some("ppt/media/media1.mp4"), None)
            .expect("embedded media extracted");
        assert_eq!(std::fs::read(&extracted).unwrap(), b"MP4-CONTENT");
        let _ = std::fs::remove_file(&extracted);

        let sibling = dir.path().join("开箱 即用.wmv");
        std::fs::write(&sibling, b"WMV").unwrap();
        let resolved = resolve_pptx_media_sync(&path, None, Some("开箱%20即用.wmv"))
            .expect("local link resolved");
        assert_eq!(PathBuf::from(&resolved), sibling);
        assert!(resolve_pptx_media_sync(&path, None, Some("../escape.mp4")).is_err());
        assert!(resolve_pptx_media_sync(&path, Some("ppt/media/../evil.mp4"), None).is_err());
    }

    fn single_slide_with(slide_xml: &str) -> Vec<PptxSlide> {
        let dir = temp_dir("diag");
        let path = dir.path().join("diag.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slides/slide1.xml", slide_xml.as_bytes()),
            ],
        );
        parse_pptx_document(&path).expect("应解析")
    }

    fn kinds(slide: &PptxSlide) -> Vec<&str> {
        slide.diagnostics.iter().map(|d| d.kind.as_str()).collect()
    }

    /// 单页 pptx，附 slide rels 与额外条目（图表 / SmartArt / OLE 用）。
    fn single_slide_with_parts(
        tag: &str,
        slide_xml: &str,
        slide_rels: &str,
        extra: &[(&str, &[u8])],
    ) -> Vec<PptxSlide> {
        let dir = temp_dir(tag);
        let path = dir.path().join("single.pptx");
        let mut entries: Vec<(&str, &[u8])> = vec![
            (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
            (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
            ("ppt/slides/slide1.xml", slide_xml.as_bytes()),
            ("ppt/slides/_rels/slide1.xml.rels", slide_rels.as_bytes()),
        ];
        entries.extend_from_slice(extra);
        build_zip(&path, &entries);
        parse_pptx_document(&path).expect("应解析")
    }

    #[test]
    fn diagnostics_chart_graphic_frame_is_reported() {
        let slide = r#"<p:sld><p:cSld><p:spTree>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="销售图表"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="100" y="200"/><a:ext cx="3000" cy="2000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        let slides = single_slide_with(slide);
        assert_eq!(kinds(&slides[0]), vec!["chart"]);
        let d = &slides[0].diagnostics[0];
        assert_eq!(d.shape_id.as_deref(), Some("9"));
        assert_eq!(d.shape_name.as_deref(), Some("销售图表"));
        assert_eq!(d.tag.as_deref(), Some("c:chart"));
        assert!(d.detail.contains("销售图表"), "got {}", d.detail);
    }

    #[test]
    fn diagnostics_unknown_preset_geometry_is_reported() {
        let slide = r#"<p:sld><p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:cNvPr id="11" name="weird"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/></a:xfrm><a:prstGeom prst="weirdCustomPrst"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></p:spPr><p:txBody><a:p><a:r><a:t>x</a:t></a:r></a:p></p:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let slides = single_slide_with(slide);
        assert_eq!(kinds(&slides[0]), vec!["unsupported-geometry"]);
        let d = &slides[0].diagnostics[0];
        assert_eq!(d.shape_id.as_deref(), Some("11"));
        assert_eq!(d.shape_name.as_deref(), Some("weird"));
        assert_eq!(d.tag.as_deref(), Some("a:prstGeom"));
        assert!(d.detail.contains("weirdCustomPrst"), "got {}", d.detail);
    }

    #[test]
    fn diagnostics_glow_effect_is_reported_without_failing() {
        let slide = r#"<p:sld><p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:cNvPr id="12" name="glow"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill><a:effectLst><a:glow rad="50000"><a:srgbClr val="FFFFFF"/></a:glow></a:effectLst></p:spPr><p:txBody><a:p><a:r><a:t>g</a:t></a:r></a:p></p:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let slides = single_slide_with(slide);
        assert_eq!(kinds(&slides[0]), vec!["unsupported-effect"]);
        let d = &slides[0].diagnostics[0];
        assert!(d.detail.contains("glow"));
        assert_eq!(d.tag.as_deref(), Some("a:effectLst"));
        assert_eq!(d.shape_name.as_deref(), Some("glow"));
        assert_eq!(slides[0].shapes.len(), 1, "形状仍渲染，不整体失败");
    }

    #[test]
    fn diagnostics_known_preset_geometry_is_silent() {
        let slide = r#"<p:sld><p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:cNvPr id="13" name="ok"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="123456"/></a:solidFill></p:spPr><p:txBody><a:p><a:r><a:t>y</a:t></a:r></a:p></p:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let slides = single_slide_with(slide);
        assert!(slides[0].diagnostics.is_empty(), "已知几何不记诊断");
    }

    #[test]
    fn diagnostics_serialize_as_camel_case() {
        let json = serde_json::to_string(&PptxDiagnostic {
            kind: "chart".into(),
            shape_id: Some("9".into()),
            shape_name: Some("销售图表".into()),
            tag: Some("c:chart".into()),
            detail: "d".into(),
        })
        .unwrap();
        assert!(json.contains("\"shapeId\""), "got {json}");
        assert!(json.contains("\"kind\""), "got {json}");
        let slide_json = serde_json::to_string(&PptxSlide {
            title: None,
            blocks: vec![],
            index: 1,
            width: None,
            height: None,
            background: None,
            background_fill: None,
            background_image: None,
            shapes: vec![],
            animations: vec![],
            diagnostics: vec![PptxDiagnostic {
                kind: "chart".into(),
                shape_id: Some("9".into()),
                shape_name: Some("销售图表".into()),
                tag: Some("c:chart".into()),
                detail: "d".into(),
            }],
        })
        .unwrap();
        assert!(slide_json.contains("\"diagnostics\""), "got {slide_json}");
    }

    #[test]
    fn diagnostics_stable_across_two_parses_and_deduped() {
        let slide = r#"<p:sld><p:cSld><p:spTree>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="c"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="1" y="2"/><a:ext cx="3" cy="4"/></p:xfrm><a:graphic><a:graphicData uri="chart"><c:chart/></a:graphicData></a:graphic></p:graphicFrame>
          <p:sp><p:nvSpPr><p:cNvPr id="9" name="dup"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="10" cy="10"/></a:xfrm><a:prstGeom prst="weirdCustomPrst"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></p:spPr><p:txBody><a:p><a:r><a:t>x</a:t></a:r></a:p></p:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let dir = temp_dir("diag-stable");
        let path = dir.path().join("s.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slides/slide1.xml", slide.as_bytes()),
            ],
        );
        let a = parse_pptx_document(&path).unwrap();
        let b = parse_pptx_document(&path).unwrap();
        assert_eq!(a[0].diagnostics, b[0].diagnostics, "两次解析诊断稳定");
        let chart_count = a[0]
            .diagnostics
            .iter()
            .filter(|d| d.kind == "chart" && d.shape_id.as_deref() == Some("9"))
            .count();
        assert_eq!(chart_count, 1, "同形状同 kind 去重");
    }

    fn gradient_slide_xml(sp_pr_fill: &str) -> String {
        format!(
            r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:cNvPr id="3" name="g"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="500000"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom>{sp_pr_fill}</p:spPr><p:txBody><a:p><a:r><a:t>渐变</a:t></a:r></a:p></p:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#
        )
    }

    fn parse_single_shape_slide(slide_xml: &str) -> PptxShape {
        let dir = temp_dir("gradient");
        let path = dir.path().join("g.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slides/slide1.xml", slide_xml.as_bytes()),
            ],
        );
        let slides = parse_pptx_document(&path).expect("应解析");
        slides[0].shapes.first().expect("形状").clone()
    }

    fn pic_slide_xml(blip_fill: &str) -> String {
        format!(
            r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:pic><p:nvPicPr><p:cNvPr id="4" name="pic"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>{blip_fill}<p:spPr><a:xfrm><a:off x="100000" y="100000"/><a:ext cx="200000" cy="100000"/></a:xfrm></p:spPr></p:pic>
        </p:spTree></p:cSld></p:sld>"#
        )
    }

    fn parse_pic_slide(slide_xml: &str) -> PptxShape {
        let dir = temp_dir("pic");
        let path = dir.path().join("pic.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slides/slide1.xml", slide_xml.as_bytes()),
                (
                    "ppt/slides/_rels/slide1.xml.rels",
                    r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.emf"/></Relationships>"#.as_bytes(),
                ),
                ("ppt/media/image1.emf", b"EMFDATA"),
            ],
        );
        let slides = parse_pptx_document(&path).expect("应解析");
        slides[0].shapes.first().expect("图片形状").clone()
    }

    #[test]
    fn pic_duotone_resolves_scheme_and_prst_colors() {
        let theme = r#"<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="T"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:accent6><a:srgbClr val="00AE79"/></a:accent6></a:clrScheme></a:themeElements></a:theme>"#;
        let dir = temp_dir("pic-duotone");
        let path = dir.path().join("pic.pptx");
        let slide = pic_slide_xml(
            r#"<p:blipFill><a:blip r:embed="rId9"><a:duotone><a:schemeClr val="accent6"><a:shade val="45000"/><a:satMod val="135000"/></a:schemeClr><a:prstClr val="white"/></a:duotone></a:blip></p:blipFill>"#,
        );
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slides/slide1.xml", slide.as_bytes()),
                (
                    "ppt/slides/_rels/slide1.xml.rels",
                    r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.emf"/></Relationships>"#.as_bytes(),
                ),
                ("ppt/media/image1.emf", b"EMFDATA"),
                ("ppt/theme/theme1.xml", theme.as_bytes()),
            ],
        );
        let slides = parse_pptx_document(&path).expect("应解析");
        let shape = slides[0].shapes.first().expect("图片形状");
        let duotone = shape.duotone.as_ref().expect("应解析出 duotone");
        assert_eq!(duotone.len(), 2);
        assert_eq!(duotone[1], "#FFFFFF", "第二色为 prstClr white");
        assert_eq!(
            duotone[0], "#00855B",
            "accent6 #00AE79 + shade45000 + satMod135000（线性光 shade），got {}",
            duotone[0]
        );
    }

    #[test]
    fn pic_without_duotone_has_none() {
        let slide = pic_slide_xml(r#"<p:blipFill><a:blip r:embed="rId9"/></p:blipFill>"#);
        let shape = parse_pic_slide(&slide);
        assert!(shape.duotone.is_none(), "无 duotone 应为 None");
    }

    #[test]
    fn pic_src_rect_parses_signed_fractions() {
        let slide = pic_slide_xml(
            r#"<p:blipFill><a:blip r:embed="rId9"/><a:srcRect r="51188" b="-3611"/></p:blipFill>"#,
        );
        let shape = parse_pic_slide(&slide);
        let crop = shape.crop.expect("应解析出 crop");
        assert_eq!(crop[0], 0.0);
        assert_eq!(crop[1], 0.0);
        assert!((crop[2] - 0.51188).abs() < 1e-9);
        assert!((crop[3] - (-0.03611)).abs() < 1e-9);
    }

    #[test]
    fn pic_src_rect_left_and_right_crop() {
        let slide = pic_slide_xml(
            r#"<p:blipFill><a:blip r:embed="rId9"/><a:srcRect l="9049" r="48471"/></p:blipFill>"#,
        );
        let shape = parse_pic_slide(&slide);
        let crop = shape.crop.expect("应解析出 crop");
        assert!((crop[0] - 0.09049).abs() < 1e-9);
        assert_eq!(crop[1], 0.0);
        assert!((crop[2] - 0.48471).abs() < 1e-9);
        assert_eq!(crop[3], 0.0);
    }

    #[test]
    fn pic_without_src_rect_has_none() {
        let slide = pic_slide_xml(r#"<p:blipFill><a:blip r:embed="rId9"/></p:blipFill>"#);
        let shape = parse_pic_slide(&slide);
        assert!(shape.crop.is_none(), "无 srcRect 应为 None");
    }

    #[test]
    fn pic_zero_src_rect_has_none() {
        let slide = pic_slide_xml(
            r#"<p:blipFill><a:blip r:embed="rId9"/><a:srcRect l="0" t="0" r="0" b="0"/></p:blipFill>"#,
        );
        let shape = parse_pic_slide(&slide);
        assert!(shape.crop.is_none(), "四值全 0 视为未裁剪");
    }

    #[test]
    fn pic_src_rect_matches_real_deck_slide2() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:pic><p:nvPicPr><p:cNvPr id="5" name="图片 4"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:srcRect l="9049" r="48471"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="-8890" y="188595"/><a:ext cx="3183890" cy="6858000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>
          <p:pic><p:nvPicPr><p:cNvPr id="14" name="图片 13"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill rotWithShape="1"><a:blip r:embed="rId3"/><a:srcRect r="51188" b="-3611"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="775335" y="240665"/><a:ext cx="1026571" cy="315147"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>
        </p:spTree></p:cSld></p:sld>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image26.png"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image27.png"/></Relationships>"#;
        let slides = single_slide_with_parts(
            "real-3367",
            slide,
            rels,
            &[
                ("ppt/media/image26.png", b"PNG26"),
                ("ppt/media/image27.png", b"PNG27"),
            ],
        );
        let crops: Vec<Option<[f64; 4]>> = slides[0]
            .shapes
            .iter()
            .filter(|s| s.kind == "image")
            .map(|s| s.crop)
            .collect();
        assert_eq!(crops.len(), 2);
        let left_bg = crops[0].expect("左蓝底图应裁剪");
        assert!((left_bg[0] - 0.09049).abs() < 1e-9);
        assert!((left_bg[2] - 0.48471).abs() < 1e-9);
        let logo = crops[1].expect("LOGO 图应裁剪");
        assert!((logo[2] - 0.51188).abs() < 1e-9);
        assert!((logo[3] - (-0.03611)).abs() < 1e-9);
    }

    #[test]
    fn pic_crop_serializes_as_camel_case_field() {
        let slide = pic_slide_xml(
            r#"<p:blipFill><a:blip r:embed="rId9"/><a:srcRect r="51188" b="-3611"/></p:blipFill>"#,
        );
        let shape = parse_pic_slide(&slide);
        let json = serde_json::to_string(&shape).unwrap();
        assert!(json.contains("\"crop\""), "got {json}");
        assert!(!json.contains("\"crop\":null"), "有裁剪时不应为 null：{json}");
        let plain = pic_slide_xml(r#"<p:blipFill><a:blip r:embed="rId9"/></p:blipFill>"#);
        let plain_json = serde_json::to_string(&parse_pic_slide(&plain)).unwrap();
        assert!(!plain_json.contains("\"crop\""), "无裁剪应省略字段：{plain_json}");
    }

    #[test]
    fn dash_prst_dash_sysdash_and_solid() {
        let slide = gradient_slide_xml(
            r#"<a:ln w="12700"><a:prstDash val="sysDash"/></a:ln>"#,
        );
        let shape = parse_single_shape_slide(&slide);
        assert_eq!(shape.dash.as_deref(), Some("sysDash"), "sysDash 应下发");

        let slide = gradient_slide_xml(
            r#"<a:ln w="12700"><a:prstDash val="solid"/></a:ln>"#,
        );
        let shape = parse_single_shape_slide(&slide);
        assert_eq!(shape.dash, None, "solid 应为 None");

        let slide = gradient_slide_xml(r#"<a:ln w="12700"/>"#);
        let shape = parse_single_shape_slide(&slide);
        assert_eq!(shape.dash, None, "缺省 prstDash 应为 None");
    }

    #[test]
    fn color_mods_shade_and_sat_mod() {
        let dir = temp_dir("colormods");
        let path = dir.path().join("c.pptx");
        let slide = pic_slide_xml(
            r#"<p:blipFill><a:blip r:embed="rId9"><a:duotone><a:srgbClr val="00AE79"><a:shade val="45000"/><a:satMod val="135000"/></a:srgbClr><a:prstClr val="white"/></a:duotone></a:blip></p:blipFill>"#,
        );
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slides/slide1.xml", slide.as_bytes()),
                (
                    "ppt/slides/_rels/slide1.xml.rels",
                    r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.emf"/></Relationships>"#.as_bytes(),
                ),
                ("ppt/media/image1.emf", b"EMFDATA"),
            ],
        );
        let slides = parse_pptx_document(&path).expect("应解析");
        let shape = slides[0].shapes.first().expect("图片形状");
        let duotone = shape.duotone.as_ref().expect("srgbClr duotone");
        assert_eq!(duotone[0], "#00855B", "got {}", duotone[0]);
        assert_eq!(duotone[1], "#FFFFFF");
        let _ = dir;
    }

    #[test]
    fn gradient_two_stops_normalize_pos_and_angle() {
        let slide = gradient_slide_xml(
            r#"<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="ED7D31"/></a:gs><a:gs pos="100000"><a:srgbClr val="FFC000"/></a:gs></a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill>"#,
        );
        let shape = parse_single_shape_slide(&slide);
        match shape.fill {
            Some(PptxFill::LinearGradient { stops, angle }) => {
                assert_eq!(stops.len(), 2);
                assert_eq!(stops[0].pos, 0.0);
                assert_eq!(stops[1].pos, 1.0);
                assert_eq!(stops[0].color, "#ED7D31");
                assert_eq!(stops[1].color, "#FFC000");
                assert_eq!(angle, Some(90.0), "5400000 / 60000 = 90 度");
            }
            other => panic!("应为线性渐变， got {other:?}"),
        }
    }

    #[test]
    fn gradient_single_stop_degrades_to_solid_with_diagnostic() {
        let slide = gradient_slide_xml(
            r#"<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="ED7D31"/></a:gs></a:gsLst></a:gradFill>"#,
        );
        let dir = temp_dir("gradient-single");
        let path = dir.path().join("g.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slides/slide1.xml", slide.as_bytes()),
            ],
        );
        let slides = parse_pptx_document(&path).expect("应解析");
        let shape = slides[0].shapes.first().expect("形状").clone();
        assert_eq!(
            shape.fill,
            Some(PptxFill::Solid {
                color: "#ED7D31".into()
            }),
            "单 stop 降级纯色首色"
        );
        let diag = slides[0]
            .diagnostics
            .iter()
            .find(|d| d.kind == "unsupported-effect")
            .expect("应有 unsupported-effect 诊断");
        assert!(diag.detail.contains("stop"), "got {}", diag.detail);
        assert_eq!(diag.tag.as_deref(), Some("a:gradFill"));
    }

    #[test]
    fn solid_fill_passes_through() {
        let slide = gradient_slide_xml(r#"<a:solidFill><a:srgbClr val="4472C4"/></a:solidFill>"#);
        let shape = parse_single_shape_slide(&slide);
        assert_eq!(
            shape.fill,
            Some(PptxFill::Solid {
                color: "#4472C4".into()
            })
        );
    }

    #[test]
    fn background_gradient_parses_to_background_fill() {
        let slide = format!(
            r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:bg><p:bgPr><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="111111"/></a:gs><a:gs pos="100000"><a:srgbClr val="222222"/></a:gs></a:gsLst><a:lin ang="0" scaled="0"/></a:gradFill></p:bgPr></p:bg><p:spTree/></p:cSld></p:sld>"#
        );
        let dir = temp_dir("bg-gradient");
        let path = dir.path().join("bg.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slides/slide1.xml", slide.as_bytes()),
            ],
        );
        let slides = parse_pptx_document(&path).expect("应解析");
        match &slides[0].background_fill {
            Some(PptxFill::LinearGradient { stops, angle }) => {
                assert_eq!(stops.len(), 2);
                assert_eq!(stops[0].color, "#111111");
                assert_eq!(stops[1].color, "#222222");
                assert_eq!(*angle, Some(0.0));
            }
            other => panic!("应为渐变背景， got {other:?}"),
        }
        assert!(
            slides[0].background.is_none(),
            "渐变背景不下发纯色 background"
        );
    }

    #[test]
    fn gradient_fill_serializes_camel_case() {
        let fill = PptxFill::LinearGradient {
            stops: vec![
                PptxGradientStop {
                    pos: 0.0,
                    color: "#ED7D31".into(),
                },
                PptxGradientStop {
                    pos: 1.0,
                    color: "#FFC000".into(),
                },
            ],
            angle: Some(90.0),
        };
        let json = serde_json::to_string(&fill).expect("应可序列化");
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v["type"], "linearGradient");
        assert_eq!(v["stops"][0]["pos"], 0.0);
        assert_eq!(v["stops"][1]["color"], "#FFC000");
        assert_eq!(v["angle"], 90.0);
    }

    fn autofit_slide(body_pr: &str) -> Vec<PptxSlide> {
        let slide = format!(
            r#"<p:sld><p:cSld><p:spTree>
              <p:sp><p:nvSpPr><p:cNvPr id="21" name="af"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
              <p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2000000" cy="1000000"/></a:xfrm>
              <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
              <a:solidFill><a:srgbClr val="40BAD2"/></a:solidFill></p:spPr>
              <p:txBody>{body_pr}<a:p><a:r><a:rPr sz="2400"/><a:t>长文本</a:t></a:r></a:p></p:txBody>
              </p:sp>
            </p:spTree></p:cSld></p:sld>"#
        );
        single_slide_with(&slide)
    }

    #[test]
    fn autofit_norm_autofit_reads_font_scale_and_ln_spc_reduction() {
        let slides = autofit_slide(
            r#"<a:bodyPr><a:normAutofit fontScale="62500" lnSpcReduction="10000"/></a:bodyPr>"#,
        );
        let shape = &slides[0].shapes[0];
        assert_eq!(shape.autofit.as_deref(), Some("norm"));
        assert_eq!(shape.font_scale, Some(62.5), "62500 → 62.5%");
        assert_eq!(shape.ln_spc_reduction, Some(10.0), "10000 → 10%");
    }

    #[test]
    fn autofit_norm_autofit_without_attrs_is_norm_with_none() {
        let slides = autofit_slide(r#"<a:bodyPr><a:normAutofit/></a:bodyPr>"#);
        let shape = &slides[0].shapes[0];
        assert_eq!(shape.autofit.as_deref(), Some("norm"));
        assert_eq!(shape.font_scale, None, "无 fontScale → 前端二分收缩");
        assert_eq!(shape.ln_spc_reduction, None);
    }

    #[test]
    fn autofit_absent_body_pr_autofit_is_none() {
        let slides = autofit_slide(r#"<a:bodyPr/>"#);
        let shape = &slides[0].shapes[0];
        assert_eq!(shape.autofit, None, "无 autofit 字段 → 现状溢出即溢出");
        assert_eq!(shape.font_scale, None);
        assert_eq!(shape.ln_spc_reduction, None);
    }

    #[test]
    fn image_shape_carries_entry_not_inline_data_url() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:pic><p:nvPicPr><p:cNvPr id="2" name="pic"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId1"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="1000000"/></a:xfrm></p:spPr></p:pic>
        </p:spTree></p:cSld></p:sld>"#;
        let dir = temp_dir("image-entry");
        let path = dir.path().join("img.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slides/slide1.xml", slide.as_bytes()),
                (
                    "ppt/slides/_rels/slide1.xml.rels",
                    r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>"#
                        .as_bytes(),
                ),
                ("ppt/media/image1.png", b"PNGDATA"),
            ],
        );
        let slides = parse_pptx_document(&path).expect("应解析");
        let pic = slides[0]
            .shapes
            .iter()
            .find(|s| s.kind == "image")
            .expect("image shape");
        assert_eq!(
            pic.image_entry.as_deref(),
            Some("ppt/media/image1.png"),
            "图片只带媒体条目"
        );
        let json = serde_json::to_string(&slides).expect("应可序列化");
        assert!(
            !json.contains("data:image"),
            "模型 JSON 不再内联图片 data URL"
        );
        assert!(!json.contains("PNGDATA"), "模型 JSON 不含图片字节");
    }

    #[test]
    fn model_json_within_file_bytes_budget() {
        let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../e2e/fixtures/viewers/sample-fidelity.pptx");
        if !path.exists() {
            return;
        }
        let file_bytes = std::fs::metadata(&path).expect("夹具存在").len() as usize;
        let slides = parse_pptx_document(&path).expect("夹具应解析");
        let json = serde_json::to_string(&slides).expect("应可序列化");
        assert!(
            json.len() <= file_bytes * 8,
            "模型 JSON {} 字节应 ≤ 文件字节 {} 的 8 倍",
            json.len(),
            file_bytes
        );
    }
    #[test]
    fn diagnostics_serialize_shape_name_and_tag() {
        let json = serde_json::to_string(&PptxDiagnostic {
            kind: "ole".into(),
            shape_id: Some("7".into()),
            shape_name: Some("表格1".into()),
            tag: Some("p:oleObj".into()),
            detail: "d".into(),
        })
        .unwrap();
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v["shapeName"], "表格1");
        assert_eq!(v["tag"], "p:oleObj");
        assert_eq!(v["shapeId"], "7");
        assert!(v.get("detail").is_some());
    }

    #[test]
    fn known_preset_from_shared_json_is_silent() {
        // flowChartDocument 在共享 JSON 中，但不在旧硬编码清单里。
        let slide = r#"<p:sld><p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:cNvPr id="21" name="doc"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/></a:xfrm><a:prstGeom prst="flowChartDocument"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="4472C4"/></a:solidFill></p:spPr><p:txBody><a:p><a:r><a:t>x</a:t></a:r></a:p></p:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let slides = single_slide_with(slide);
        assert!(
            slides[0].diagnostics.is_empty(),
            "共享 JSON 内预设不记诊断，got {:?}",
            slides[0].diagnostics
        );
        assert_eq!(
            slides[0].shapes[0].geom.as_deref(),
            Some("flowChartDocument")
        );
    }

    #[test]
    fn unknown_sp_tree_child_is_reported_with_tag() {
        let slide = r#"<p:sld><p:cSld><p:spTree>
          <p:contentPart><p:nvContentPartPr><p:cNvPr id="31" name="cp"/></p:nvContentPartPr></p:contentPart>
        </p:spTree></p:cSld></p:sld>"#;
        let slides = single_slide_with(slide);
        let d = slides[0]
            .diagnostics
            .iter()
            .find(|d| d.tag.as_deref() == Some("p:contentPart"))
            .unwrap_or_else(|| panic!("应有 p:contentPart 诊断，got {:?}", slides[0].diagnostics));
        assert_eq!(d.kind, "unknown-element");
        assert_eq!(d.shape_id.as_deref(), Some("31"));
        assert_eq!(d.shape_name.as_deref(), Some("cp"));
        assert!(d.detail.contains("contentPart"), "got {}", d.detail);
    }

    #[test]
    fn structural_group_props_are_not_reported_as_unknown() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:nvGrpSpPr><p:cNvPr id="1" name="sld"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
          <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="12192000" cy="6858000"/><a:chOff x="0" y="0"/><a:chExt cx="12192000" cy="6858000"/></a:xfrm></p:grpSpPr>
          <p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="1000" y="2000"/><a:ext cx="3000" cy="4000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="112233"/></a:solidFill></p:spPr><p:txBody><a:p><a:r><a:t>文本</a:t></a:r></a:p></p:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let slides = single_slide_with(slide);
        assert!(
            slides[0].diagnostics.is_empty(),
            "结构属性不记诊断，got {:?}",
            slides[0].diagnostics
        );
        assert!(
            slides[0].shapes.iter().any(|s| s.kind == "shape"),
            "spTree 内形状仍渲染，got {:?}",
            slides[0].shapes
        );
    }

    #[test]
    fn alternate_content_fallback_renders_and_is_reported() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><p:cSld><p:spTree>
          <mc:AlternateContent Requires="p14">
            <mc:Fallback>
              <p:sp><p:nvSpPr><p:cNvPr id="41" name="fb"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="4472C4"/></a:solidFill></p:spPr><p:txBody><a:p><a:r><a:t>回退</a:t></a:r></a:p></p:txBody></p:sp>
            </mc:Fallback>
          </mc:AlternateContent>
        </p:spTree></p:cSld></p:sld>"#;
        let slides = single_slide_with(slide);
        assert_eq!(kinds(&slides[0]), vec!["alternate-content"]);
        let d = &slides[0].diagnostics[0];
        assert_eq!(d.tag.as_deref(), Some("mc:AlternateContent"));
        assert!(d.detail.contains("Requires=\"p14\""), "got {}", d.detail);
        assert_eq!(slides[0].shapes.len(), 1, "Fallback 形状仍渲染");
        assert_eq!(slides[0].shapes[0].shape_id.as_deref(), Some("41"));
    }

    #[test]
    fn chart_bar_parses_categories_series_and_title() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="51" name="销售图表"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="100" y="200"/><a:ext cx="3000" cy="2000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId10"/></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId10" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/></Relationships>"#;
        let chart = r#"<?xml version="1.0"?>
        <c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <c:chart>
            <c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>季度销售</a:t></a:r></a:p></c:rich></c:tx></c:title>
            <c:plotArea>
              <c:barChart>
                <c:barDir val="col"/>
                <c:grouping val="stacked"/>
                <c:ser>
                  <c:tx><c:strRef><c:f>Sheet1!$A$2</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>甲产品</c:v></c:pt></c:strCache></c:strRef></c:tx>
                  <c:cat><c:strRef><c:f>Sheet1!$B$1:$C$1</c:f><c:strCache><c:ptCount val="2"/><c:pt idx="0"><c:v>一月</c:v></c:pt><c:pt idx="1"><c:v>二月</c:v></c:pt></c:strCache></c:strRef></c:cat>
                  <c:val><c:numRef><c:f>Sheet1!$B$2:$C$2</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="2"/><c:pt idx="0"><c:v>12.5</c:v></c:pt><c:pt idx="1"><c:v>7</c:v></c:pt></c:numCache></c:numRef></c:val>
                </c:ser>
                <c:ser>
                  <c:tx><c:strRef><c:f>Sheet1!$A$3</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>乙产品</c:v></c:pt></c:strCache></c:strRef></c:tx>
                  <c:cat><c:strRef><c:f>Sheet1!$B$1:$C$1</c:f><c:strCache><c:ptCount val="2"/><c:pt idx="0"><c:v>一月</c:v></c:pt><c:pt idx="1"><c:v>二月</c:v></c:pt></c:strCache></c:strRef></c:cat>
                  <c:val><c:numRef><c:f>Sheet1!$B$3:$C$3</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="2"/><c:pt idx="0"><c:v>3</c:v></c:pt><c:pt idx="1"><c:v>9.25</c:v></c:pt></c:numCache></c:numRef></c:val>
                </c:ser>
              </c:barChart>
            </c:plotArea>
          </c:chart>
        </c:chartSpace>"#;
        let slides = single_slide_with_parts(
            "chart-bar",
            slide,
            rels,
            &[("ppt/charts/chart1.xml", chart.as_bytes())],
        );
        assert!(
            slides[0].diagnostics.is_empty(),
            "got {:?}",
            slides[0].diagnostics
        );
        let shape = slides[0]
            .shapes
            .iter()
            .find(|s| s.kind == "chart")
            .expect("chart shape");
        let chart = shape.chart.as_ref().expect("chart payload");
        assert_eq!(chart.kind, "bar");
        assert_eq!(chart.title.as_deref(), Some("季度销售"));
        assert_eq!(chart.bar_dir.as_deref(), Some("col"));
        assert_eq!(chart.stacked, Some(true));
        assert_eq!(
            chart.categories,
            vec!["一月".to_string(), "二月".to_string()]
        );
        assert_eq!(chart.series.len(), 2);
        assert_eq!(chart.series[0].name.as_deref(), Some("甲产品"));
        assert_eq!(chart.series[0].values, vec![12.5, 7.0]);
        assert_eq!(chart.series[1].values, vec![3.0, 9.25]);
        assert_eq!((shape.x, shape.y), (100.0, 200.0));
    }

    #[test]
    fn chart_pie_parses_and_pads_categories() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="52" name="占比图"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="2000" cy="2000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId11"/></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId11" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart2.xml"/></Relationships>"#;
        let chart = r#"<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea><c:pieChart>
          <c:ser>
            <c:cat><c:numRef><c:f>Sheet1!$B$1:$C$1</c:f><c:numCache><c:ptCount val="2"/><c:pt idx="0"><c:v>2013</c:v></c:pt><c:pt idx="1"><c:v>2014</c:v></c:pt></c:numCache></c:numRef></c:cat>
            <c:val><c:numRef><c:f>Sheet1!$B$2:$C$2</c:f><c:numCache><c:ptCount val="2"/><c:pt idx="0"><c:v>4</c:v></c:pt><c:pt idx="1"><c:v>6</c:v></c:pt></c:numCache></c:numRef></c:val>
          </c:ser>
        </c:pieChart></c:plotArea></c:chart></c:chartSpace>"#;
        let slides = single_slide_with_parts(
            "chart-pie",
            slide,
            rels,
            &[("ppt/charts/chart2.xml", chart.as_bytes())],
        );
        assert!(
            slides[0].diagnostics.is_empty(),
            "got {:?}",
            slides[0].diagnostics
        );
        let chart = slides[0].shapes[0].chart.as_ref().expect("chart");
        assert_eq!(chart.kind, "pie");
        assert_eq!(
            chart.categories,
            vec!["2013".to_string(), "2014".to_string()],
            "嵌套 numRef/numCache 分类应解析"
        );
        assert_eq!(chart.series[0].values, vec![4.0, 6.0]);
    }

    #[test]
    fn chart_missing_categories_pads_with_indices() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="54" name="无分类"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="2000" cy="2000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId13"/></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId13" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart4.xml"/></Relationships>"#;
        let chart = r#"<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea><c:pieChart>
          <c:ser><c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>4</c:v></c:pt><c:pt idx="1"><c:v>6</c:v></c:pt><c:pt idx="2"><c:v>8</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser>
        </c:pieChart></c:plotArea></c:chart></c:chartSpace>"#;
        let slides = single_slide_with_parts(
            "chart-pie-pad",
            slide,
            rels,
            &[("ppt/charts/chart4.xml", chart.as_bytes())],
        );
        assert!(
            slides[0].diagnostics.is_empty(),
            "got {:?}",
            slides[0].diagnostics
        );
        let chart = slides[0].shapes[0].chart.as_ref().expect("chart");
        assert_eq!(chart.categories, vec!["1", "2", "3"], "缺分类按序号补齐");
        assert_eq!(chart.series[0].values, vec![4.0, 6.0, 8.0]);
    }

    #[test]
    fn chart_nested_caches_and_rich_title_parse() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="55" name="真实结构"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="3000" cy="2000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId14"/></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId14" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart5.xml"/></Relationships>"#;
        let chart = r#"<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart>
          <c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>装备制造业</a:t></a:r><a:r><a:t>占比</a:t></a:r></a:p></c:rich></c:tx></c:title>
          <c:plotArea><c:lineChart><c:grouping val="standard"/><c:ser>
            <c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>甲</c:v></c:pt></c:strCache></c:strRef></c:tx>
            <c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>2015年</c:v></c:pt><c:pt idx="1"><c:v>2016年</c:v></c:pt></c:strCache></c:strRef></c:cat>
            <c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>0.318</c:v></c:pt><c:pt idx="1"><c:v>0.329</c:v></c:pt></c:numCache></c:numRef></c:val>
          </c:ser></c:lineChart></c:plotArea>
        </c:chart></c:chartSpace>"#;
        let slides = single_slide_with_parts(
            "chart-nested",
            slide,
            rels,
            &[("ppt/charts/chart5.xml", chart.as_bytes())],
        );
        assert!(
            slides[0].diagnostics.is_empty(),
            "got {:?}",
            slides[0].diagnostics
        );
        let chart = slides[0].shapes[0].chart.as_ref().expect("chart");
        assert_eq!(chart.title.as_deref(), Some("装备制造业 占比"));
        assert_eq!(chart.categories, vec!["2015年".to_string(), "2016年".to_string()]);
        assert_eq!(chart.series[0].name.as_deref(), Some("甲"));
        assert_eq!(chart.series[0].values, vec![0.318, 0.329]);
    }

    #[test]
    fn chart_empty_rich_title_is_none() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="56" name="空标题"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="2000" cy="2000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId15"/></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId15" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart6.xml"/></Relationships>"#;
        let chart = r#"<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart>
          <c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:endParaRPr lang="zh-CN"/></a:p></c:rich></c:tx><c:overlay val="1"/></c:title>
          <c:autoTitleDeleted val="0"/>
          <c:plotArea><c:pieChart><c:ser><c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>1</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:pieChart></c:plotArea>
        </c:chart></c:chartSpace>"#;
        let slides = single_slide_with_parts(
            "chart-empty-title",
            slide,
            rels,
            &[("ppt/charts/chart6.xml", chart.as_bytes())],
        );
        assert!(
            slides[0].diagnostics.is_empty(),
            "got {:?}",
            slides[0].diagnostics
        );
        let chart = slides[0].shapes[0].chart.as_ref().expect("chart");
        assert_eq!(chart.title, None, "空 rich 标题应返回 None");
    }

    #[test]
    fn unsupported_chart_family_is_reported() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="53" name="雷达图"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="2000" cy="2000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId12"/></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId12" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart3.xml"/></Relationships>"#;
        let chart = r#"<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea><c:radarChart><c:ser><c:val><c:numCache><c:pt idx="0"><c:v>1</c:v></c:pt></c:numCache></c:val></c:ser></c:radarChart></c:plotArea></c:chart></c:chartSpace>"#;
        let slides = single_slide_with_parts(
            "chart-radar",
            slide,
            rels,
            &[("ppt/charts/chart3.xml", chart.as_bytes())],
        );
        assert_eq!(kinds(&slides[0]), vec!["chart"]);
        let d = &slides[0].diagnostics[0];
        assert!(d.detail.contains("不支持的图表类型"), "got {}", d.detail);
        assert!(d.detail.contains("雷达图"), "got {}", d.detail);
        assert_eq!(d.tag.as_deref(), Some("c:chart"));
        assert!(slides[0].shapes.is_empty(), "不支持图表不产形状");
    }

    #[test]
    fn smartart_diagram_parses_nodes_and_skips_transitions() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="61" name="流程"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="3000" cy="1000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="rId20"/></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId20" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramData" Target="../diagrams/data1.xml"/></Relationships>"#;
        let diagram = r#"<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <dgm:ptLst>
            <dgm:pt type="parTrans"><dgm:t><dgm:p><dgm:r><dgm:t>跳过我</dgm:t></dgm:r></dgm:p></dgm:t></dgm:pt>
            <dgm:pt type="node"><dgm:t><dgm:p><dgm:r><dgm:t>第一步</dgm:t></dgm:r></dgm:p><dgm:p><dgm:r><dgm:t>补充说明</dgm:t></dgm:r></dgm:p></dgm:t></dgm:pt>
            <dgm:pt type="node"><dgm:t><dgm:p><dgm:r><dgm:t>第二步</dgm:t></dgm:r></dgm:p></dgm:t></dgm:pt>
          </dgm:ptLst>
        </dgm:dataModel>"#;
        let slides = single_slide_with_parts(
            "smartart",
            slide,
            rels,
            &[("ppt/diagrams/data1.xml", diagram.as_bytes())],
        );
        assert!(
            slides[0].diagnostics.is_empty(),
            "got {:?}",
            slides[0].diagnostics
        );
        let shape = slides[0]
            .shapes
            .iter()
            .find(|s| s.kind == "diagram")
            .expect("diagram shape");
        let d = shape.diagram.as_ref().expect("diagram payload");
        assert_eq!(d.nodes.len(), 2, "转换节点被跳过，got {}", d.nodes.len());
        assert_eq!(d.nodes[0].text, "第一步\n补充说明");
        assert_eq!(d.nodes[1].text, "第二步");
    }

    #[test]
    fn smartart_drawing_replaces_diagram_with_concrete_shapes() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="61" name="漏斗"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="239349" y="1288350"/><a:ext cx="11905324" cy="5376597"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="rId2" r:lo="rId3" r:qs="rId4" r:cs="rId5"/></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramData" Target="../diagrams/data1.xml"/>
          <Relationship Id="rId6" Type="http://schemas.microsoft.com/office/2007/relationships/diagramDrawing" Target="../diagrams/drawing1.xml"/>
        </Relationships>"#;
        let drawing = r#"<dsp:drawing xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <dsp:spTree>
            <dsp:sp><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr>
              <a:xfrm rot="10800000"><a:off x="0" y="0"/><a:ext cx="11905323" cy="597399"/></a:xfrm>
              <a:prstGeom prst="trapezoid"><a:avLst><a:gd name="adj" fmla="val 110714"/></a:avLst></a:prstGeom>
              <a:solidFill><a:schemeClr val="accent1"><a:hueOff val="0"/><a:satOff val="0"/><a:lumOff val="0"/><a:alphaOff val="0"/></a:schemeClr></a:solidFill>
            </dsp:spPr><dsp:txBody><a:bodyPr anchor="ctr"/><a:p><a:r><a:rPr sz="1300"/><a:t>电子政务</a:t></a:r></a:p></dsp:txBody></dsp:sp>
            <dsp:sp><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr>
              <a:xfrm><a:off x="4306" y="0"/><a:ext cx="1882950" cy="958850"/></a:xfrm>
              <a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 10000"/></a:avLst></a:prstGeom>
              <a:solidFill><a:schemeClr val="accent1"/></a:solidFill>
            </dsp:spPr><dsp:txBody><a:bodyPr anchor="ctr"/><a:p><a:r><a:rPr sz="2400"/><a:t>密级定义</a:t></a:r></a:p></dsp:txBody></dsp:sp>
          </dsp:spTree>
        </dsp:drawing>"#;
        let slides = single_slide_with_parts(
            "smartart_drawing",
            slide,
            rels,
            &[("ppt/diagrams/drawing1.xml", drawing.as_bytes())],
        );
        assert!(
            slides[0].diagnostics.is_empty(),
            "got {:?}",
            slides[0].diagnostics
        );
        assert!(
            slides[0].shapes.iter().all(|s| s.kind != "diagram"),
            "绘图已解析，不应再有 diagram 占位：{:?}",
            slides[0].shapes.iter().map(|s| &s.kind).collect::<Vec<_>>()
        );
        assert_eq!(slides[0].shapes.len(), 2);
        let trap = slides[0]
            .shapes
            .iter()
            .find(|s| s.geom.as_deref() == Some("trapezoid"))
            .expect("trapezoid");
        assert_eq!(trap.shape_id, None, "dsp:sp 的 id=0 不作形状 id");
        assert!((trap.x - 239349.0).abs() < 1.0, "x 平移，got {}", trap.x);
        assert!((trap.y - 1288350.0).abs() < 1.0, "y 平移，got {}", trap.y);
        assert!((trap.w - 11905323.0).abs() < 2.0, "w 1:1，got {}", trap.w);
        let adj = trap.adjust.as_ref().expect("adjust");
        assert_eq!(adj.get("adj"), Some(&110714.0));
        assert_eq!(
            trap.fill.as_ref().and_then(|f| match f {
                crate::pptx_viewer::PptxFill::Solid { color } => Some(color.as_str()),
                _ => None,
            }),
            Some("#4472C4"),
            "accent1 解析为具体色"
        );
        let text = trap
            .paragraphs
            .iter()
            .flat_map(|p| p.runs.iter())
            .map(|r| r.text.as_str())
            .collect::<String>();
        assert!(text.contains("电子政务"), "got {text}");
        let round = slides[0]
            .shapes
            .iter()
            .find(|s| s.geom.as_deref() == Some("roundRect"))
            .expect("roundRect");
        assert!(
            (round.x - (239349.0 + 4306.0)).abs() < 1.0,
            "got {}",
            round.x
        );
        assert_eq!(round.adjust.as_ref().unwrap().get("adj"), Some(&10000.0));
        assert!((round.round_adj.unwrap() - 0.1).abs() < 1e-9);
    }

    fn smartart_tx_xfrm_slide(drawing: &str) -> Vec<PptxSlide> {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="61" name="漏斗"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="239349" y="1288350"/><a:ext cx="11905324" cy="5376597"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="rId2"/></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramData" Target="../diagrams/data1.xml"/>
          <Relationship Id="rId6" Type="http://schemas.microsoft.com/office/2007/relationships/diagramDrawing" Target="../diagrams/drawing1.xml"/>
        </Relationships>"#;
        single_slide_with_parts(
            "smartart_tx_xfrm",
            slide,
            rels,
            &[("ppt/diagrams/drawing1.xml", drawing.as_bytes())],
        )
    }

    #[test]
    fn smartart_tx_xfrm_rot_cancels_shape_rotation() {
        let drawing = r#"<dsp:drawing xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <dsp:spTree>
            <dsp:sp><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr>
              <a:xfrm rot="10800000"><a:off x="0" y="0"/><a:ext cx="1000000" cy="500000"/></a:xfrm>
              <a:prstGeom prst="trapezoid"><a:avLst><a:gd name="adj" fmla="val 110714"/></a:avLst></a:prstGeom>
              <a:solidFill><a:schemeClr val="accent1"/></a:solidFill>
            </dsp:spPr><dsp:txXfrm rot="-10800000"><a:off x="100000" y="100000"/><a:ext cx="500000" cy="300000"/></dsp:txXfrm><dsp:txBody><a:bodyPr anchor="ctr"/><a:p><a:r><a:rPr sz="1300"/><a:t>文本</a:t></a:r></a:p></dsp:txBody></dsp:sp>
          </dsp:spTree>
        </dsp:drawing>"#;
        let slides = smartart_tx_xfrm_slide(drawing);
        let shapes = &slides[0].shapes;
        assert_eq!(shapes.len(), 2, "几何 + 文本两形状：{}", shapes.len());
        let geom = &shapes[0];
        assert_eq!(geom.geom.as_deref(), Some("trapezoid"));
        assert!(geom.paragraphs.is_empty(), "几何形状不带文本");
        assert!((geom.rotation.unwrap() - 180.0).abs() < 1e-9);
        let text = &shapes[1];
        assert_eq!(text.geom.as_deref(), Some("rect"));
        assert!(
            text.rotation.unwrap().abs() < 1e-9,
            "180 + (-180) → 0，got {}",
            text.rotation.unwrap()
        );
        // tx 矩形中心绕形状中心转 180° 后的期望矩形（bbox 归一 + 框缩放）。
        let sx = 11905324.0 / 1000000.0;
        let sy = 5376597.0 / 500000.0;
        let exp_x = 239349.0 + (650000.0 - 250000.0) * sx;
        let exp_y = 1288350.0 + (250000.0 - 150000.0) * sy;
        assert!((text.x - exp_x).abs() < 1.0, "x {} vs {exp_x}", text.x);
        assert!((text.y - exp_y).abs() < 1.0, "y {} vs {exp_y}", text.y);
        assert!((text.w - 500000.0 * sx).abs() < 1.0, "w {}", text.w);
        assert!((text.h - 300000.0 * sy).abs() < 1.0, "h {}", text.h);
        assert!(!text.paragraphs.is_empty(), "文本形状带段落");
        let content = text
            .paragraphs
            .iter()
            .flat_map(|p| p.runs.iter())
            .map(|r| r.text.as_str())
            .collect::<String>();
        assert!(content.contains("文本"));
    }

    #[test]
    fn smartart_tx_xfrm_without_rot_keeps_rect_offset() {
        let drawing = r#"<dsp:drawing xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <dsp:spTree>
            <dsp:sp><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr>
              <a:xfrm><a:off x="4306" y="0"/><a:ext cx="1882950" cy="958850"/></a:xfrm>
              <a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 10000"/></a:avLst></a:prstGeom>
              <a:solidFill><a:schemeClr val="accent1"/></a:solidFill>
            </dsp:spPr><dsp:txXfrm><a:off x="32390" y="28084"/><a:ext cx="1826782" cy="902682"/></dsp:txXfrm><dsp:txBody><a:bodyPr anchor="ctr"/><a:p><a:r><a:rPr sz="2400"/><a:t>密级定义</a:t></a:r></a:p></dsp:txBody></dsp:sp>
          </dsp:spTree>
        </dsp:drawing>"#;
        let slides = smartart_tx_xfrm_slide(drawing);
        let shapes = &slides[0].shapes;
        assert_eq!(shapes.len(), 2, "几何 + 文本两形状");
        let geom = &shapes[0];
        assert!(geom.paragraphs.is_empty());
        assert!(geom.rotation.unwrap().abs() < 1e-9);
        let text = &shapes[1];
        assert!(text.rotation.unwrap().abs() < 1e-9);
        let sx = 11905324.0 / 1882950.0;
        let sy = 5376597.0 / 958850.0;
        let exp_x = 239349.0 + (32390.0 - 4306.0) * sx;
        let exp_y = 1288350.0 + 28084.0 * sy;
        assert!((text.x - exp_x).abs() < 1.0, "x {} vs {exp_x}", text.x);
        assert!((text.y - exp_y).abs() < 1.0, "y {} vs {exp_y}", text.y);
        assert!((text.w - 1826782.0 * sx).abs() < 1.0);
        assert!((text.h - 902682.0 * sy).abs() < 1.0);
        let content = text
            .paragraphs
            .iter()
            .flat_map(|p| p.runs.iter())
            .map(|r| r.text.as_str())
            .collect::<String>();
        assert!(content.contains("密级定义"));
    }

    #[test]
    fn smartart_tx_xfrm_rotates_rect_with_shape_rotation() {
        let drawing = r#"<dsp:drawing xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <dsp:spTree>
            <dsp:sp><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr>
              <a:xfrm rot="5400000"><a:off x="0" y="0"/><a:ext cx="11905324" cy="5376597"/></a:xfrm>
              <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
              <a:solidFill><a:schemeClr val="accent1"/></a:solidFill>
            </dsp:spPr><dsp:txXfrm><a:off x="5452662" y="1438298"/><a:ext cx="1000000" cy="500000"/></dsp:txXfrm><dsp:txBody><a:bodyPr anchor="ctr"/><a:p><a:r><a:rPr sz="1300"/><a:t>文本</a:t></a:r></a:p></dsp:txBody></dsp:sp>
          </dsp:spTree>
        </dsp:drawing>"#;
        let slides = smartart_tx_xfrm_slide(drawing);
        let shapes = &slides[0].shapes;
        assert_eq!(shapes.len(), 2);
        let geom = &shapes[0];
        assert!((geom.rotation.unwrap() - 90.0).abs() < 1e-9);
        assert!(geom.paragraphs.is_empty());
        let text = &shapes[1];
        assert!(
            (text.rotation.unwrap() - 90.0).abs() < 1e-9,
            "形状 90° 传递到文本"
        );
        // 形状中心上方 d 的文本中心，随形状顺时针旋转 90° 后应位于形状中心右侧 d。
        let shape_cx = 239349.0 + 11905324.0 / 2.0;
        let shape_cy = 1288350.0 + 5376597.0 / 2.0;
        let d = shape_cy - (1288350.0 + 1438298.0 + 250000.0);
        let exp_x = shape_cx + d - 500000.0;
        let exp_y = shape_cy - 250000.0;
        assert!((text.x - exp_x).abs() < 1.0, "x {} vs {exp_x}", text.x);
        assert!((text.y - exp_y).abs() < 1.0, "y {} vs {exp_y}", text.y);
        assert!((text.w - 1000000.0).abs() < 1.0);
        assert!((text.h - 500000.0).abs() < 1.0);
    }

    #[test]
    fn smartart_drawing_fallback_kept_without_drawing_rel() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="61" name="流程"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="3000" cy="1000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="rId20"/></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId20" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramData" Target="../diagrams/data1.xml"/></Relationships>"#;
        let diagram = r#"<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <dgm:ptLst><dgm:pt type="node"><dgm:t><dgm:p><dgm:r><dgm:t>第一步</dgm:t></dgm:r></dgm:p></dgm:t></dgm:pt></dgm:ptLst>
        </dgm:dataModel>"#;
        let slides = single_slide_with_parts(
            "smartart_fallback",
            slide,
            rels,
            &[("ppt/diagrams/data1.xml", diagram.as_bytes())],
        );
        assert_eq!(
            slides[0]
                .shapes
                .iter()
                .filter(|s| s.kind == "diagram")
                .count(),
            1,
            "无绘图关系时保留 diagram 占位"
        );
    }

    #[test]
    fn preset_geometry_adjust_and_connector_adjust() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:cNvPr id="1" name="上箭头"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="2000"/></a:xfrm><a:prstGeom prst="upArrow"><a:avLst><a:gd name="adj1" fmla="val 50000"/><a:gd name="adj2" fmla="val 102565"/></a:avLst></a:prstGeom><a:solidFill><a:srgbClr val="4472C4"/></a:solidFill></p:spPr></p:sp>
          <p:sp><p:nvSpPr><p:cNvPr id="2" name="L 角"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/></a:xfrm><a:prstGeom prst="corner"><a:avLst><a:gd name="adj1" fmla="val 25000"/><a:gd name="adj2" fmla="val 50000"/></a:avLst></a:prstGeom><a:solidFill><a:srgbClr val="4472C4"/></a:solidFill></p:spPr></p:sp>
          <p:sp><p:nvSpPr><p:cNvPr id="3" name="梯形"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="4000" cy="1000"/></a:xfrm><a:prstGeom prst="trapezoid"><a:avLst><a:gd name="adj" fmla="val 110714"/></a:avLst></a:prstGeom><a:solidFill><a:srgbClr val="4472C4"/></a:solidFill></p:spPr></p:sp>
          <p:cxnSp><p:nvCxnSpPr><p:cNvPr id="4" name="弯折连接符"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2000" cy="1000"/></a:xfrm><a:prstGeom prst="bentConnector4"><a:avLst><a:gd name="adj1" fmla="val 25000"/><a:gd name="adj2" fmla="val 75000"/></a:avLst></a:prstGeom><a:ln w="12700"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln></p:spPr></p:cxnSp>
        </p:spTree></p:cSld></p:sld>"#;
        let slides = single_slide_with(slide);
        assert_eq!(kinds(&slides[0]), Vec::<&str>::new(), "已知预设不记诊断");
        let by_id = |id: &str| {
            slides[0]
                .shapes
                .iter()
                .find(|s| s.shape_id.as_deref() == Some(id))
                .unwrap_or_else(|| panic!("缺形状 {id}"))
        };
        let arrow = by_id("1");
        assert_eq!(arrow.adjust.as_ref().unwrap().get("adj1"), Some(&50000.0));
        assert_eq!(arrow.adjust.as_ref().unwrap().get("adj2"), Some(&102565.0));
        let corner = by_id("2");
        assert_eq!(corner.adjust.as_ref().unwrap().get("adj1"), Some(&25000.0));
        assert_eq!(corner.adjust.as_ref().unwrap().get("adj2"), Some(&50000.0));
        assert_eq!(
            by_id("3").adjust.as_ref().unwrap().get("adj"),
            Some(&110714.0)
        );
        assert_eq!(by_id("3").round_adj, None);
        let conn = by_id("4");
        assert_eq!(conn.kind, "line");
        assert_eq!(conn.geom.as_deref(), Some("bentConnector4"));
        assert_eq!(conn.adjust.as_ref().unwrap().get("adj1"), Some(&25000.0));
        assert_eq!(conn.adjust.as_ref().unwrap().get("adj2"), Some(&75000.0));
        let v = serde_json::to_value(arrow).expect("json");
        assert_eq!(v["adjust"]["adj2"], serde_json::json!(102565.0));
    }

    #[test]
    fn ole_object_is_reported_and_rendered_with_embed_entry() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="71" name="表格1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="10" y="20"/><a:ext cx="3000" cy="2000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/presentationml/2006/ole"><p:oleObj name="Workbook1.xlsx" progId="Excel.Sheet.12" r:id="rId30"/></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId30" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/package" Target="../embeddings/Workbook1.xlsx"/></Relationships>"#;
        let slides = single_slide_with_parts(
            "ole",
            slide,
            rels,
            &[("ppt/embeddings/Workbook1.xlsx", b"XLSXBYTES")],
        );
        assert_eq!(kinds(&slides[0]), vec!["ole"]);
        let d = &slides[0].diagnostics[0];
        assert_eq!(d.tag.as_deref(), Some("p:oleObj"));
        assert_eq!(d.shape_name.as_deref(), Some("表格1"));
        assert!(d.detail.contains("Workbook1.xlsx"), "got {}", d.detail);
        let shape = slides[0]
            .shapes
            .iter()
            .find(|s| s.kind == "ole")
            .expect("ole shape");
        let ole = shape.ole.as_ref().expect("ole payload");
        assert_eq!(ole.name.as_deref(), Some("Workbook1.xlsx"));
        assert_eq!(ole.prog_id.as_deref(), Some("Excel.Sheet.12"));
        assert_eq!(
            ole.embed_entry.as_deref(),
            Some("ppt/embeddings/Workbook1.xlsx")
        );
        assert_eq!((shape.x, shape.y), (10.0, 20.0));
    }

    #[test]
    fn table_graphic_frame_failure_is_reported_as_table() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="81" name="坏表"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="2000" cy="1000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/></a:tbl></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        let slides = single_slide_with(slide);
        assert_eq!(kinds(&slides[0]), vec!["table"]);
        let d = &slides[0].diagnostics[0];
        assert_eq!(d.tag.as_deref(), Some("a:tbl"));
        assert_eq!(d.shape_name.as_deref(), Some("坏表"));
    }

    #[test]
    fn resolve_pptx_embedding_extracts_and_rejects_bad_prefix() {
        let dir = temp_dir("ole-embed");
        let path = dir.path().join("deck.pptx");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, b"<presentation/>"),
                ("ppt/embeddings/Workbook1.xlsx", b"XLSXBYTES"),
            ],
        );
        let extracted = extract_pptx_entry(
            &path,
            "ppt/embeddings/Workbook1.xlsx",
            EMBEDDINGS_PREFIX,
            MAX_PPTX_EMBEDDING_FILE_BYTES,
        )
        .expect("应提取 OLE 嵌入");
        assert_eq!(std::fs::read(&extracted).unwrap(), b"XLSXBYTES");
        let _ = std::fs::remove_file(&extracted);

        // 前缀不符（media 条目）与路径穿越都必须拒绝。
        assert!(extract_pptx_entry(
            &path,
            "ppt/media/x.xlsx",
            EMBEDDINGS_PREFIX,
            MAX_PPTX_EMBEDDING_FILE_BYTES,
        )
        .is_err());
        assert!(extract_pptx_entry(
            &path,
            "ppt/embeddings/../evil.xlsx",
            EMBEDDINGS_PREFIX,
            MAX_PPTX_EMBEDDING_FILE_BYTES,
        )
        .is_err());
    }

    #[test]
    fn flowchart_connector_is_shape_with_fill_stroke_and_text() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:cNvPr id="91" name="连接"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="100" y="200"/><a:ext cx="1000" cy="1000"/></a:xfrm><a:prstGeom prst="flowChartConnector"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="00B050"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="005020"/></a:solidFill></a:ln></p:spPr><p:txBody><a:p><a:r><a:t>S</a:t></a:r></a:p></p:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let slides = single_slide_with(slide);
        assert_eq!(kinds(&slides[0]), Vec::<&str>::new(), "已知预设不记诊断");
        let shape = slides[0]
            .shapes
            .iter()
            .find(|s| s.shape_id.as_deref() == Some("91"))
            .expect("形状应渲染");
        assert_eq!(shape.kind, "shape", "flowChartConnector 是形状，不是连线");
        assert_eq!(shape.geom.as_deref(), Some("flowChartConnector"));
        assert_eq!(
            shape.fill,
            Some(PptxFill::Solid {
                color: "#00B050".into()
            })
        );
        assert_eq!(shape.stroke.as_deref(), Some("#005020"));
        assert_eq!(shape.stroke_width, Some(12700.0));
        assert_eq!(shape.paragraphs.len(), 1);
        assert_eq!(shape.paragraphs[0].runs[0].text, "S");
    }

    #[test]
    fn line_and_cxn_sp_presets_stay_lines() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:cNvPr id="92" name="直线"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="5000" cy="1000"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="12700"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln></p:spPr></p:sp>
          <p:sp><p:nvSpPr><p:cNvPr id="93" name="折线"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="5000" cy="2000"/></a:xfrm><a:prstGeom prst="bentConnector3"><a:avLst/></a:prstGeom><a:ln w="12700"><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></a:ln></p:spPr></p:sp>
          <p:cxnSp><p:nvCxnSpPr><p:cNvPr id="94" name="连线"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="5000" cy="2000"/></a:xfrm><a:prstGeom prst="straightConnector1"><a:avLst/></a:prstGeom><a:ln w="12700"><a:prstDash val="dash"/><a:solidFill><a:srgbClr val="0000FF"/></a:solidFill></a:ln></p:spPr></p:cxnSp>
        </p:spTree></p:cSld></p:sld>"#;
        let slides = single_slide_with(slide);
        assert_eq!(kinds(&slides[0]), Vec::<&str>::new(), "已知预设不记诊断");
        let by_id = |id: &str| {
            slides[0]
                .shapes
                .iter()
                .find(|s| s.shape_id.as_deref() == Some(id))
                .unwrap_or_else(|| panic!("缺形状 {id}，got {:?}", slides[0].shapes))
        };
        for id in ["92", "93", "94"] {
            assert_eq!(by_id(id).kind, "line", "{id} 应为连线");
        }
        assert_eq!(by_id("92").geom.as_deref(), Some("line"));
        assert_eq!(by_id("93").geom.as_deref(), Some("bentConnector3"));
        assert_eq!(by_id("94").geom.as_deref(), Some("straightConnector1"));
        assert_eq!(by_id("94").stroke.as_deref(), Some("#0000FF"));
        assert_eq!(by_id("94").dash.as_deref(), Some("dash"), "cxnSp 线型");
        assert_eq!(by_id("92").dash, None, "无 prstDash 应为 None");
    }

    #[test]
    fn chart_point_colors_legend_and_framed_parse() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="95" name="点色图"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="3000" cy="2000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId90"/></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId90" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart9.xml"/></Relationships>"#;
        let chart = r#"<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <c:chart>
            <c:legend><c:legendPos val="r"/></c:legend>
            <c:plotArea><c:pieChart><c:ser>
              <c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>1</c:v></c:pt><c:pt idx="1"><c:v>2</c:v></c:pt></c:numCache></c:numRef></c:val>
              <c:dPt><c:idx val="1"/><c:spPr><a:solidFill><a:srgbClr val="4472C4"/></a:solidFill></c:spPr></c:dPt>
            </c:ser></c:pieChart></c:plotArea>
          </c:chart>
        </c:chartSpace>"#;
        let slides = single_slide_with_parts(
            "chart-dpt",
            slide,
            rels,
            &[("ppt/charts/chart9.xml", chart.as_bytes())],
        );
        assert!(
            slides[0].diagnostics.is_empty(),
            "got {:?}",
            slides[0].diagnostics
        );
        let chart = slides[0].shapes[0].chart.as_ref().expect("chart");
        assert_eq!(chart.show_legend, Some(true));
        assert_eq!(chart.framed, Some(false), "无 spPr 填充 / 边框");
        assert_eq!(chart.series.len(), 1);
        assert_eq!(
            chart.series[0].point_colors,
            vec![None, Some("#4472C4".to_string())],
            "dPt idx=1 覆盖第二点，首点保持 None"
        );
        let json = serde_json::to_string(chart).unwrap();
        assert!(json.contains("\"pointColors\":[null,\"#4472C4\"]"), "got {json}");
        assert!(json.contains("\"showLegend\":true"), "got {json}");
        assert!(json.contains("\"framed\":false"), "got {json}");
    }

    #[test]
    fn chart_without_dpt_omits_point_colors_and_no_legend() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="96" name="无点色"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="3000" cy="2000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId91"/></a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld></p:sld>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId91" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart10.xml"/></Relationships>"#;
        let chart = r#"<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>
          <c:chart><c:plotArea><c:pieChart><c:ser>
            <c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>3</c:v></c:pt><c:pt idx="1"><c:v>4</c:v></c:pt></c:numCache></c:numRef></c:val>
          </c:ser></c:pieChart></c:plotArea></c:chart>
        </c:chartSpace>"#;
        let slides = single_slide_with_parts(
            "chart-nodpt",
            slide,
            rels,
            &[("ppt/charts/chart10.xml", chart.as_bytes())],
        );
        assert!(
            slides[0].diagnostics.is_empty(),
            "got {:?}",
            slides[0].diagnostics
        );
        let chart = slides[0].shapes[0].chart.as_ref().expect("chart");
        assert_eq!(chart.show_legend, Some(false), "无 c:legend");
        assert_eq!(chart.framed, Some(true), "chartSpace 有 solidFill");
        assert!(
            chart.series[0].point_colors.is_empty(),
            "无 dPt 时 point_colors 为空 vec"
        );
        let json = serde_json::to_string(chart).unwrap();
        assert!(!json.contains("pointColors"), "空 vec 应省略字段，got {json}");
        assert!(json.contains("\"showLegend\":false"), "got {json}");
        assert!(json.contains("\"framed\":true"), "got {json}");
    }

    // ── D10：大媒体库丢图 ─────────────────────────────────────

    fn slide_with_pic(embed: &str) -> String {
        format!(
            r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
              <p:pic>
                <p:nvPicPr><p:cNvPr id="2" name="封面"/></p:nvPicPr>
                <p:blipFill><a:blip r:embed="{embed}"/></p:blipFill>
                <p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></a:xfrm></p:spPr>
              </p:pic>
            </p:spTree></p:cSld></p:sld>"#
        )
    }

    fn slide_rels_for(embed: &str, target: &str) -> String {
        format!(
            r#"<?xml version="1.0"?>
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
              <Relationship Id="{embed}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="{target}"/>
            </Relationships>"#
        )
    }

    #[test]
    fn media_names_contains_all_media_entries_even_beyond_budget() {
        // 名集记录全部图片条目，不受 32MB 字节预算截断影响。
        let dir = temp_dir("media-names");
        let path = dir.path().join("sample.pptx");
        let mut entries = sample_entries();
        entries.push(("ppt/media/image1.png", b"\x89PNG\r\n\x1a\n"));
        entries.push(("ppt/media/image2.png", b"\x89PNG\r\n\x1a\n"));
        build_zip(&path, &entries);

        let parts = extract_pptx_parts(&path).expect("应解包");
        assert!(parts.media_names.contains("ppt/media/image1.png"));
        assert!(parts.media_names.contains("ppt/media/image2.png"));
        assert!(parts.media.contains_key("ppt/media/image1.png"));
    }

    #[test]
    fn pic_with_entry_in_name_set_but_no_bytes_still_renders() {
        // 条目在名集内但字节未读（预算截断）：仍产 image_entry，不丢形状。
        let dir = temp_dir("pic-nonbytes");
        let path = dir.path().join("sample.pptx");
        let slide = slide_with_pic("rId1");
        let rels = slide_rels_for("rId1", "../media/image9.png");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slides/slide1.xml", slide.as_bytes()),
                ("ppt/slides/_rels/slide1.xml.rels", rels.as_bytes()),
                ("ppt/media/image9.png", b"\x89PNG\r\n\x1a\n"),
            ],
        );

        let slides = parse_pptx_document(&path).expect("应解析");
        let pics: Vec<_> = slides[0]
            .shapes
            .iter()
            .filter(|s| s.kind == "image")
            .collect();
        assert_eq!(
            pics.len(),
            1,
            "图片不应因缺字节被丢：shapes={:?} diags={:?}",
            slides[0].shapes,
            slides[0].diagnostics
        );
        assert_eq!(
            pics[0].image_entry.as_deref(),
            Some("ppt/media/image9.png")
        );
        assert!(
            !slides[0]
                .diagnostics
                .iter()
                .any(|d| d.kind == "missing-media"),
            "名集内条目不应报 missing-media：{:?}",
            slides[0].diagnostics
        );
    }

    #[test]
    fn pic_with_unknown_entry_still_reports_missing_media() {
        // 条目确实不存在（名集也没有）：保留 missing-media 诊断，不静默。
        let dir = temp_dir("pic-missing");
        let path = dir.path().join("sample.pptx");
        let slide = slide_with_pic("rId1");
        let rels = slide_rels_for("rId1", "media/image_absent.png");
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slides/slide1.xml", slide.as_bytes()),
                ("ppt/slides/_rels/slide1.xml.rels", rels.as_bytes()),
            ],
        );

        let slides = parse_pptx_document(&path).expect("应解析");
        assert!(
            slides[0]
                .diagnostics
                .iter()
                .any(|d| d.kind == "missing-media"),
            "不存在的条目应报 missing-media：{:?}",
            slides[0].diagnostics
        );
    }

    #[test]
    fn bg_image_entry_beyond_budget_is_read_targeted() {
        // master 背景图条目在名集内但字节被预算截断：定向补读后仍有 data URL。
        let dir = temp_dir("bg-reread");
        let path = dir.path().join("sample.pptx");
        let master = r#"<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld>
            <p:bg><p:bgPr><a:blipFill><a:blip r:embed="rIdBg"/></a:blipFill></p:bgPr></p:bg>
          </p:cSld></p:sldMaster>"#;
        let master_rels = r#"<?xml version="1.0"?>
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
              <Relationship Id="rIdBg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/bg.png"/>
            </Relationships>"#;
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree/></p:cSld></p:sld>"#;
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slideMasters/slideMaster1.xml", master.as_bytes()),
                (
                    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
                    master_rels.as_bytes(),
                ),
                ("ppt/slides/slide1.xml", slide.as_bytes()),
                ("ppt/media/bg.png", b"\x89PNG\r\n\x1a\n"),
            ],
        );

        let parts = extract_pptx_parts(&path).expect("应解包");
        assert!(
            parts.media.contains_key("ppt/media/bg.png"),
            "背景图应被定向补读：{:?}",
            parts.media.keys().collect::<Vec<_>>()
        );
    }

    #[test]
    fn emf_image_entry_is_converted_to_svg() {
        let dir = temp_dir("emf");
        let path = dir.path().join("emf.pptx");
        // 最小 EMF：HEADER + EOF。
        let mut emf = Vec::new();
        emf.extend_from_slice(&1u32.to_le_bytes());
        emf.extend_from_slice(&108u32.to_le_bytes());
        emf.extend_from_slice(
            &[
                0i32.to_le_bytes(),
                0i32.to_le_bytes(),
                100i32.to_le_bytes(),
                100i32.to_le_bytes(),
            ]
            .concat(),
        );
        emf.extend_from_slice(
            &[
                0i32.to_le_bytes(),
                0i32.to_le_bytes(),
                1000i32.to_le_bytes(),
                1000i32.to_le_bytes(),
            ]
            .concat(),
        );
        emf.extend_from_slice(&0x464D_4520u32.to_le_bytes());
        emf.extend_from_slice(&0x10000u32.to_le_bytes());
        emf.extend_from_slice(&128u32.to_le_bytes());
        emf.extend_from_slice(&1u32.to_le_bytes());
        emf.extend_from_slice(&[0u8; 12].to_vec());
        emf.extend_from_slice(&100i32.to_le_bytes());
        emf.extend_from_slice(&100i32.to_le_bytes());
        emf.extend_from_slice(&[0u8; 32].to_vec());
        emf.extend_from_slice(&14u32.to_le_bytes());
        emf.extend_from_slice(&20u32.to_le_bytes());
        emf.extend_from_slice(&[0u8; 12].to_vec());
        build_zip(
            &path,
            &[
                (PRESENTATION_ENTRY, PRESENTATION_XML.as_bytes()),
                (PRESENTATION_RELS_ENTRY, RELS_XML.as_bytes()),
                ("ppt/slides/slide1.xml", SLIDE1_XML.as_bytes()),
                ("ppt/media/image1.emf", &emf),
            ],
        );
        let out = resolve_emf_image(&path, "ppt/media/image1.emf").expect("应转换");
        assert!(out.ends_with(".svg"), "got {out}");
        let svg = std::fs::read_to_string(&out).expect("读 svg");
        assert!(svg.starts_with("<svg"), "got {}", &svg[..svg.len().min(80)]);
        assert!(svg.ends_with("</svg>"));
    }

    #[test]
    fn emf_media_name_is_recognized() {
        assert!(is_media_image("ppt/media/image221.emf"));
        assert!(!is_media_image("ppt/media/image221.wmf"));
    }

    // ── D11：quick-xml 0.39 实体丢失 / timing 泄漏 ─────────────

    #[test]
    fn slide_text_restores_entities_and_excludes_timing_attrs() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:sp><a:txBody><a:p><a:r><a:t>产品&amp;团队</a:t></a:r></a:p></a:txBody></p:sp>
          <p:sp><a:txBody><a:p><a:r><a:t>党政-&gt;金融</a:t></a:r></a:p></a:txBody></p:sp>
        </p:spTree></p:cSld>
        <p:timing><p:tnLst><p:par><p:attrName>style.visibility</p:attrName></p:par></p:tnLst></p:timing>
        </p:sld>"#;
        let mut state = PptxParseState::default();
        let (_title, blocks) = parse_slide(slide, &mut state);
        assert!(
            blocks.iter().any(|b| b.contains('&')),
            "实体 & 应还原：{blocks:?}"
        );
        assert!(
            blocks.iter().any(|b| b.contains('>')),
            "实体 > 应还原：{blocks:?}"
        );
        assert!(
            !blocks.iter().any(|b| b.contains("style.visibility")),
            "timing attrName 不应泄漏成块文本：{blocks:?}"
        );
    }

    #[test]
    fn slide_br_matches_shape_paragraph_text() {
        // 信创 slide30 形状文本框：`<a:br/>` 两侧的 run 在 parse_paragraphs 里
        // 折叠成 "… 密级 …"（空格分隔），blocks 必须一致，否则会被当成未覆盖文本。
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:cNvPr id="4" name="文本框 4"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
            <p:txBody><a:bodyPr/><a:lstStyle/>
              <a:p><a:r><a:t>2）人员密级</a:t></a:r><a:br/><a:r><a:t>3）人员密级可访问的文件密级范围</a:t></a:r></a:p>
            </p:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let mut state = PptxParseState::default();
        let (_title, blocks) = parse_slide(slide, &mut state);
        assert_eq!(
            blocks,
            vec!["2）人员密级 3）人员密级可访问的文件密级范围".to_string()],
            "br 应补空格，got {blocks:?}"
        );
        // 与形状段落折叠文本一致（前端 uncoveredSlideText 的判据）。
        let slides = single_slide_with(slide);
        let shape = &slides[0].shapes[0];
        let full = shape
            .paragraphs
            .iter()
            .flat_map(|p| p.runs.iter())
            .map(|r| r.text.as_str())
            .collect::<String>()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        assert_eq!(full, blocks[0], "blocks 与形状全文折叠后应相等");
    }

    #[test]
    fn slide_title_text_restores_entities() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:cNvPr id="1" name="t"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></a:xfrm></p:spPr><a:txBody><a:p><a:r><a:t>A&amp;B</a:t></a:r></a:p></a:txBody></p:sp>
        </p:spTree></p:cSld></p:sld>"#;
        let mut state = PptxParseState::default();
        let (title, _blocks) = parse_slide(slide, &mut state);
        assert_eq!(title.as_deref(), Some("A&B"), "标题实体应还原");
    }

    #[test]
    fn group_rotation_composes_with_child_rotation() {
        // 组 rot=16200000（270° 顺时针），子泪滴形自身 rot=8067191（≈134.45°）。
        // 合成后应为 44.45°，且中心为子矩形中心绕组盒中心旋转 270° 后的位置。
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:grpSp><p:nvGrpSpPr><p:cNvPr id="1" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
          <p:grpSpPr><a:xfrm rot="16200000"><a:off x="533400" y="1277937"/><a:ext cx="1503363" cy="1503363"/><a:chOff x="5341142" y="1480823"/><a:chExt cx="1509711" cy="1509711"/></a:xfrm></p:grpSpPr>
          <p:sp><p:nvSpPr><p:cNvPr id="2" name="泪滴形 5"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr><a:xfrm rot="8067191"><a:off x="6000000" y="1600000"/><a:ext cx="400000" cy="300000"/></a:xfrm><a:prstGeom prst="teardrop"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="C00000"/></a:solidFill></p:spPr></p:sp>
          </p:grpSp>
        </p:spTree></p:cSld></p:sld>"#;
        let slides = single_slide_with(slide);
        let shape = slides[0]
            .shapes
            .iter()
            .find(|s| s.shape_id.as_deref() == Some("2"))
            .expect("组内泪滴形应渲染");
        let rot = shape.rotation.expect("应有旋转角");
        assert!(
            (rot - 44.45).abs() < 0.05,
            "组 270° + 子 134.45° 应合成 44.45°，got {rot}"
        );
        // 子中心（组内坐标）→ 组盒 → 绕组盒中心 (6085681.5, 2029618.5) 顺时针 270°。
        let sx = 1503363.0 / 1509711.0;
        let sy = 1503363.0 / 1509711.0;
        let cx_local = 6000000.0 + 400000.0 / 2.0;
        let cy_local = 1600000.0 + 300000.0 / 2.0;
        let gx = 533400.0 + (cx_local - 5341142.0) * sx;
        let gy = 1277937.0 + (cy_local - 1480823.0) * sy;
        let gcx = 533400.0 + 1503363.0 / 2.0;
        let gcy = 1277937.0 + 1503363.0 / 2.0;
        let dx = gx - gcx;
        let dy = gy - gcy;
        // 顺时针 270° 等价逆时针 90°：(x, y) → (y, -x)。
        let ex = gcx + dy;
        let ey = gcy - dx;
        assert!(
            (shape.x + shape.w / 2.0 - ex).abs() < 1.0 && (shape.y + shape.h / 2.0 - ey).abs() < 1.0,
            "子中心应为旋转后的 ({ex}, {ey})，got ({}, {})",
            shape.x + shape.w / 2.0,
            shape.y + shape.h / 2.0
        );
        assert!((shape.w - 400000.0 * sx).abs() < 1.0, "w 应缩放");
        assert!((shape.h - 300000.0 * sy).abs() < 1.0, "h 应缩放");
    }

    #[test]
    fn group_zero_rotation_keeps_child_position_and_rotation() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:grpSp><p:nvGrpSpPr><p:cNvPr id="1" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
          <p:grpSpPr><a:xfrm><a:off x="1000000" y="1000000"/><a:ext cx="2000000" cy="1000000"/><a:chOff x="0" y="0"/><a:chExt cx="1000" cy="1000"/></a:xfrm></p:grpSpPr>
          <p:sp><p:nvSpPr><p:cNvPr id="2" name="child"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="100" y="200"/><a:ext cx="300" cy="400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="112233"/></a:solidFill></p:spPr></p:sp>
          </p:grpSp>
        </p:spTree></p:cSld></p:sld>"#;
        let slides = single_slide_with(slide);
        let shape = &slides[0].shapes[0];
        assert_eq!((shape.x, shape.y, shape.w, shape.h), (1200000.0, 1200000.0, 600000.0, 400000.0));
        assert!(shape.rotation.unwrap().abs() < 1e-9, "零旋转组子形状旋转应为 0");
    }

    #[test]
    fn group_flip_h_mirrors_child_center_and_keeps_rotation_zero() {
        let slide = r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>
          <p:grpSp><p:nvGrpSpPr><p:cNvPr id="1" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
          <p:grpSpPr><a:xfrm flipH="1"><a:off x="1000000" y="1000000"/><a:ext cx="2000000" cy="1000000"/><a:chOff x="0" y="0"/><a:chExt cx="2000000" cy="1000000"/></a:xfrm></p:grpSpPr>
          <p:sp><p:nvSpPr><p:cNvPr id="2" name="child"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
          <p:spPr><a:xfrm><a:off x="1500000" y="250000"/><a:ext cx="300000" cy="200000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="112233"/></a:solidFill></p:spPr></p:sp>
          </p:grpSp>
        </p:spTree></p:cSld></p:sld>"#;
        let slides = single_slide_with(slide);
        let shape = &slides[0].shapes[0];
        // 子中心经 chOff/chExt 映射到组盒 (2650000, 1350000)，绕中心 (2000000,1500000) 水平镜像后 (1350000, 1350000)。
        let cx = shape.x + shape.w / 2.0;
        let cy = shape.y + shape.h / 2.0;
        assert!((cx - 1350000.0).abs() < 1.0, "flipH 应镜像中心 x，got {cx}");
        assert!((cy - 1350000.0).abs() < 1.0, "y 不变，got {cy}");
        assert!(shape.rotation.unwrap().abs() < 1e-9, "flipH 无旋转时旋转角仍为 0");
    }

}
