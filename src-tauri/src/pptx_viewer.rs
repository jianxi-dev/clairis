//! pptx 只读查看（format-readonly-xlsx-pptx task3）：检测 + 受限解包 + 受控幻灯片节点。
//!
//! 只读、零执行：只从 zip 中按名读取 OOXML 结构条目（`ppt/presentation.xml` /
//! `ppt/_rels/presentation.xml.rels` / `ppt/slides/slideN.xml`），不解压整包到磁盘、
//! 不运行宏 / 脚本、不加载 `ppt/media/*`、不发起网络请求。
//!
//! 路径安全与配额纪律复用 `docx_viewer`（`is_safe_entry_name` / `has_zip_magic` /
//! 三条 `MAX_ZIP_*` 常量）：拒绝对路径 / `..` 穿越 / symlink 条目，条目数 /
//! 单文件 / 总字节三条上限防 zip bomb。

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::AppHandle;

use crate::docx_viewer::{
    has_zip_magic, is_safe_entry_name, MAX_ZIP_ENTRIES, MAX_ZIP_FILE_BYTES, MAX_ZIP_TOTAL_BYTES,
};
use crate::errors::AppError;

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

    // 先按名定位所需条目并逐个受限读取；累计体积受总量上限约束。
    let mut total_bytes: u64 = 0;
    let mut parts = PptxParts::default();
    let mut slide_names: Vec<String> = Vec::new();

    // 收集候选条目名：固定条目 + 声明的 slide。
    let mut wanted: Vec<String> = vec![
        PRESENTATION_ENTRY.to_string(),
        PRESENTATION_RELS_ENTRY.to_string(),
    ];
    for index in 0..entry_count {
        let name = match archive.by_index(index) {
            Ok(e) => e.name().to_string(),
            Err(_) => continue,
        };
        if name == VBA_PROJECT_ENTRY {
            return Err(validation("pptx", "含宏的 PPT 演示已拒绝（不支持宏执行）"));
        }
        if is_slide_entry(&name) {
            wanted.push(name.clone());
            slide_names.push(name);
        }
    }

    for name in wanted {
        let mut entry = match archive.by_name(&name) {
            Ok(e) => e,
            Err(_) => {
                // 可选条目（rels / slide）缺省跳过；presentation 缺失显式拒绝。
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
        // 按剩余额度 + 1 读取，超出即拒（防声明值与实际解压量不符的 zip bomb）。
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

        match raw_name.as_str() {
            PRESENTATION_ENTRY => parts.presentation_xml = buf,
            PRESENTATION_RELS_ENTRY => parts.rels_xml = buf,
            _ => parts.slides.push((raw_name, buf)),
        }
    }

    if parts.presentation_xml.is_empty() {
        return Err(validation(
            "pptx",
            "不是有效的 PPT 演示（缺少 ppt/presentation.xml）",
        ));
    }

    Ok(parts)
}

/// 条目名是否为 slide（`ppt/slides/slideN.xml`）。
fn is_slide_entry(name: &str) -> bool {
    name.starts_with(SLIDE_PREFIX) && name.ends_with(SLIDE_SUFFIX)
}

// ── 受控幻灯片节点（format-readonly-xlsx-pptx task3）───────────
//
// OOXML 解析为封闭节点集，直接渲染为只读视图；不经 Markdown 中间表示、
// 不进 CM6、零执行（只读文本）。

/// 受控幻灯片：每页标题 + 文本块最小集。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxSlide {
    /// 幻灯片标题（`p:title` / `p:ctrTitle` 优先，否则首个非空文本块）。
    pub title: Option<String>,
    /// 文本块（按文档顺序，已折叠空白）。
    pub blocks: Vec<String>,
}

/// 解析告警：畸形 / 未知节点被跳过时聚合记录（不 panic、不整份失败）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PptxParseWarning {
    pub kind: String,
    pub detail: String,
}

#[derive(Debug, Default)]
struct PptxParseState {
    warnings: Vec<PptxParseWarning>,
}

impl PptxParseState {
    fn warn(&mut self, kind: impl Into<String>, detail: impl Into<String>) {
        self.warnings.push(PptxParseWarning {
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
/// 标题取 `p:title` / `p:ctrTitle` 占位内的文本。
fn parse_slide(xml: &str, state: &mut PptxParseState) -> (Option<String>, Vec<String>) {
    use quick_xml::events::Event;

    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut title: Option<String> = None;
    let mut blocks: Vec<String> = Vec::new();
    let mut cur_para = String::new();
    // 标题占位深度：进入 `p:title` / `p:ctrTitle` 后，其内文本归标题。
    let mut title_depth: Option<usize> = None;
    let mut depth = 0usize;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                depth += 1;
                match e.local_name().as_ref() {
                    b"p" => cur_para.clear(),
                    b"t" => {}
                    b"title" | b"ctrTitle" => title_depth = Some(depth),
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"title" | b"ctrTitle" => {
                    if title_depth.is_none() {
                        title_depth = Some(depth);
                    }
                }
                _ => {}
            },
            Ok(Event::Text(e)) => {
                let text = e
                    .xml_content()
                    .map(|c| c.into_owned())
                    .unwrap_or_else(|_| String::from_utf8_lossy(e.as_ref()).into_owned());
                if title_depth.is_some() {
                    if let Some(t) = title.as_mut() {
                        t.push_str(&text);
                    } else {
                        title = Some(text);
                    }
                } else {
                    cur_para.push_str(&text);
                }
            }
            Ok(Event::End(e)) => {
                let name = e.local_name();
                if name.as_ref() == b"p" {
                    let block = collapse_whitespace(&cur_para);
                    if !block.is_empty() && !blocks.contains(&block) {
                        blocks.push(block);
                    }
                    cur_para.clear();
                }
                if name.as_ref() == b"title" || name.as_ref() == b"ctrTitle" {
                    title_depth = None;
                }
                depth = depth.saturating_sub(1);
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("slide 解析失败：{e}"));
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

    // slide 条目名 → 原文。
    let mut slide_xml: HashMap<String, String> = HashMap::new();
    for (name, xml) in parts.slides {
        slide_xml.insert(name, xml);
    }

    let mut slides = Vec::new();
    for entry in order {
        let xml = match slide_xml.get(&entry) {
            Some(x) => x,
            None => {
                state.warn("slide-missing", format!("缺少 slide 条目：{entry}"));
                continue;
            }
        };
        let (title, mut blocks) = parse_slide(xml, &mut state);
        // 标题缺失时退回首个文本块作标题，避免空标题页。
        let title = title.or_else(|| blocks.first().cloned());
        if let Some(t) = &title {
            blocks.retain(|b| b != t);
        }
        slides.push(PptxSlide { title, blocks });
    }

    if !state.warnings.is_empty() {
        tracing::warn!(
            count = state.warnings.len(),
            "pptx 解析跳过 {} 个畸形 / 未知节点",
            state.warnings.len()
        );
    }
    Ok(slides)
}

/// 只读查看入口（format-readonly-xlsx-pptx task4）：从 pptx 路径受限解包并
/// 解析为受控幻灯片节点，序列化为 camelCase JSON 供前端只读渲染。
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
    fn pptx_slide_serializes_to_camel_case() {
        let slides = vec![PptxSlide {
            title: Some("标题".into()),
            blocks: vec!["正文".into()],
        }];
        let json = serde_json::to_string(&slides).expect("应可序列化");
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v[0]["title"], "标题");
        assert_eq!(v[0]["blocks"][0], "正文");
    }
}
