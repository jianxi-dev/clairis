//! 用户图形库（user-shape-library change / design D1–D6）。
//!
//! 用户级数据：`<app_config>/user/shape-library.json` 保存自定义 SVG 图形
//! （id/label/palettes/svg）与隐藏的内置品牌 id（`hiddenBuiltins`）。内置品牌
//! 资产留在安装包内只读不改，隐藏/恢复通过清单过滤实现。
//!
//! 安全：SVG 走白名单标签/属性校验，禁脚本/事件/外链/foreignObject；单项
//! ≤48KB、最多 200 项、清单 ≤2MB。每次写入前快照旧文件到
//! `snapshots/shape-library/`（保留 10 份），写入用临时文件 + rename 原子落盘。

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use crate::errors::AppError;

pub const SCHEMA_VERSION: u32 = 1;
pub const MAX_SVG_BYTES: usize = 48 * 1024;
pub const MAX_ITEMS: usize = 200;
pub const MAX_LABEL_CHARS: usize = 40;
pub const MAX_ID_CHARS: usize = 40;
pub const MAX_DOC_BYTES: usize = 2 * 1024 * 1024;
pub const SNAPSHOT_LIMIT: usize = 10;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BuiltinBrand {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UserShape {
    pub id: String,
    pub label: String,
    pub palettes: Vec<String>,
    pub svg: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShapeLibraryDoc {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    #[serde(default)]
    pub items: Vec<UserShape>,
    #[serde(default)]
    pub hidden_builtins: Vec<String>,
}

fn default_schema_version() -> u32 {
    SCHEMA_VERSION
}

impl Default for ShapeLibraryDoc {
    fn default() -> Self {
        Self {
            schema_version: SCHEMA_VERSION,
            items: Vec::new(),
            hidden_builtins: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShapeLibraryLoad {
    pub library: ShapeLibraryDoc,
    pub builtins: Vec<BuiltinBrand>,
    pub snapshots: Vec<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PickedShapeSvg {
    pub file_name: String,
    pub svg: String,
}

/// 内置品牌清单（`resources/shape-library-builtins.json`，由 `biaoyue.html`
/// 的 `MODERN_BRANDS` 同步生成；测试锁定两者一致）。
pub fn builtin_brands() -> &'static [BuiltinBrand] {
    static BRANDS: OnceLock<Vec<BuiltinBrand>> = OnceLock::new();
    BRANDS.get_or_init(|| {
        serde_json::from_str::<Vec<BuiltinBrand>>(include_str!(
            "resources/shape-library-builtins.json"
        ))
        .unwrap_or_default()
    })
}

fn builtin_id_set() -> HashSet<String> {
    builtin_brands()
        .iter()
        .map(|brand| brand.id.clone())
        .collect()
}

fn validation(context: &str, message: impl Into<String>) -> AppError {
    AppError::Validation {
        context: context.into(),
        message: message.into(),
    }
}

pub fn shape_library_path(base: &Path) -> PathBuf {
    base.join("user").join("shape-library.json")
}

fn snapshots_dir(base: &Path) -> PathBuf {
    base.join("snapshots").join("shape-library")
}

pub fn list_snapshots(base: &Path) -> Vec<String> {
    let dir = snapshots_dir(base);
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|name| is_snapshot_name(name))
        .collect();
    names.sort();
    names
}

fn is_snapshot_name(name: &str) -> bool {
    name.ends_with(".json")
        && name.len() > 5
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':'))
}

fn snapshot_current(base: &Path) -> Result<(), AppError> {
    let source = shape_library_path(base);
    if !source.exists() {
        return Ok(());
    }
    let dir = snapshots_dir(base);
    std::fs::create_dir_all(&dir).map_err(|source| AppError::Io {
        context: "shape_library snapshot".into(),
        source,
    })?;
    let stamp = chrono::Utc::now()
        .format("%Y-%m-%dT%H-%M-%S-%6fZ")
        .to_string();
    let mut candidate = format!("{stamp}.json");
    let mut suffix = 1usize;
    while dir.join(&candidate).exists() {
        candidate = format!("{stamp}-{suffix}.json");
        suffix += 1;
    }
    std::fs::copy(&source, dir.join(&candidate)).map_err(|source| AppError::Io {
        context: "shape_library snapshot".into(),
        source,
    })?;
    let names = list_snapshots(base);
    for stale in names
        .iter()
        .take(names.len().saturating_sub(SNAPSHOT_LIMIT))
    {
        let _ = std::fs::remove_file(dir.join(stale));
    }
    Ok(())
}

pub fn validate_shape_id(id: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > MAX_ID_CHARS {
        return Err(format!("id 必须为 1–{MAX_ID_CHARS} 位小写字母/数字/短横线"));
    }
    if !id
        .chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        || !id.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
    {
        return Err("id 只能包含小写字母、数字和短横线，且以字母或数字开头".into());
    }
    Ok(())
}

pub fn validate_shape_label(label: &str) -> Result<String, String> {
    let trimmed = label.trim();
    if trimmed.is_empty() {
        return Err("label 不能为空".into());
    }
    if trimmed.chars().count() > MAX_LABEL_CHARS {
        return Err(format!("label 最多 {MAX_LABEL_CHARS} 个字符"));
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("label 不能包含控制字符".into());
    }
    Ok(trimmed.to_string())
}

pub fn validate_palettes(palettes: &[String]) -> Result<Vec<String>, String> {
    if palettes.is_empty() {
        return Err("palettes 不能为空（可选 logos / icons）".into());
    }
    let mut out = Vec::new();
    for palette in palettes {
        if palette != "logos" && palette != "icons" {
            return Err(format!("未知的 palette: {palette}（可选 logos / icons）"));
        }
        if !out.contains(palette) {
            out.push(palette.clone());
        }
    }
    Ok(out)
}

const ALLOWED_SVG_TAGS: &[&str] = &[
    "svg",
    "g",
    "path",
    "rect",
    "circle",
    "ellipse",
    "line",
    "polyline",
    "polygon",
    "defs",
    "lineargradient",
    "radialgradient",
    "stop",
    "clippath",
    "mask",
    "use",
    "title",
    "desc",
    "symbol",
    "text",
    "tspan",
    "pattern",
    "filter",
    "fegaussianblur",
    "feoffset",
    "feblend",
    "fecolormatrix",
];

/// SVG 白名单/危险内容校验（design D2）。返回 Err 为可直接展示的中文原因。
pub fn validate_svg(svg: &str) -> Result<(), String> {
    use quick_xml::events::Event;

    if svg.trim().is_empty() {
        return Err("SVG 内容为空".into());
    }
    if svg.len() > MAX_SVG_BYTES {
        return Err(format!("SVG 超过大小上限（{}KB）", MAX_SVG_BYTES / 1024));
    }
    if svg.contains('\0') {
        return Err("SVG 包含非法控制字符".into());
    }

    let mut reader = quick_xml::Reader::from_str(svg);
    reader.config_mut().trim_text(false);
    let mut stack: Vec<String> = Vec::new();
    let mut root_started = false;
    let mut root_closed = false;
    let mut element_count = 0usize;

    loop {
        let ev = reader
            .read_event()
            .map_err(|e| format!("SVG 解析失败：{e}"))?;
        match ev {
            Event::Decl(_) => {
                if root_started {
                    return Err("SVG 只能在根元素前包含 XML 声明".into());
                }
            }
            Event::Comment(_) => {}
            Event::Text(e) => {
                if !root_started {
                    let raw = e.into_inner();
                    if !raw.iter().all(|b| b.is_ascii_whitespace()) {
                        return Err("SVG 根元素之外不允许文本".into());
                    }
                }
            }
            Event::CData(e) => {
                if !root_started {
                    return Err("SVG 根元素之外不允许文本".into());
                }
                if e.into_inner().contains(&0) {
                    return Err("SVG 包含非法控制字符".into());
                }
            }
            Event::Start(e) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).to_ascii_lowercase();
                element_count += 1;
                if element_count > 2000 {
                    return Err("SVG 元素数量超过上限（2000）".into());
                }
                if !root_started {
                    if tag != "svg" {
                        return Err("SVG 根元素必须是 <svg>".into());
                    }
                    root_started = true;
                } else if !ALLOWED_SVG_TAGS.contains(&tag.as_str()) {
                    return Err(format!("SVG 包含不允许的标签：{tag}"));
                }
                validate_svg_attributes(&e)?;
                stack.push(tag);
                if stack.len() > 32 {
                    return Err("SVG 嵌套层级超过上限（32）".into());
                }
            }
            Event::Empty(e) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).to_ascii_lowercase();
                element_count += 1;
                if element_count > 2000 {
                    return Err("SVG 元素数量超过上限（2000）".into());
                }
                if !root_started {
                    if tag != "svg" {
                        return Err("SVG 根元素必须是 <svg>".into());
                    }
                    root_started = true;
                    root_closed = true;
                } else if !ALLOWED_SVG_TAGS.contains(&tag.as_str()) {
                    return Err(format!("SVG 包含不允许的标签：{tag}"));
                }
                validate_svg_attributes(&e)?;
            }
            Event::End(e) => {
                let tag = String::from_utf8_lossy(e.local_name().as_ref()).to_ascii_lowercase();
                match stack.pop() {
                    Some(open) if open == tag => {}
                    _ => return Err("SVG 标签嵌套不匹配".into()),
                }
                if stack.is_empty() {
                    root_closed = true;
                }
            }
            Event::Eof => break,
            _ => {
                return Err("SVG 包含不允许的文档结构（如 DOCTYPE/实体/处理指令）".into());
            }
        }
    }

    if !root_started {
        return Err("SVG 缺少根元素 <svg>".into());
    }
    if !root_closed || !stack.is_empty() {
        return Err("SVG 文档不完整".into());
    }
    Ok(())
}

fn validate_svg_attributes(e: &quick_xml::events::BytesStart<'_>) -> Result<(), String> {
    let mut count = 0usize;
    for attr in e.attributes() {
        let attr = attr.map_err(|err| format!("SVG 属性格式错误：{err}"))?;
        count += 1;
        if count > 128 {
            return Err("SVG 单个元素属性数量超过上限（128）".into());
        }
        let key = String::from_utf8_lossy(attr.key.as_ref()).to_ascii_lowercase();
        if key.starts_with("on")
            || matches!(key.as_str(), "src" | "srcset" | "formaction" | "action")
        {
            return Err(format!("SVG 包含不允许的属性：{key}"));
        }
        let raw_val = String::from_utf8_lossy(&attr.value);
        let value = quick_xml::escape::unescape(&raw_val)
            .map(|c| c.into_owned())
            .map_err(|err| format!("SVG 属性值无法解析：{err}"))?;
        let is_namespace = key == "xmlns" || key.starts_with("xmlns:");
        if key == "href" || key.ends_with(":href") {
            let trimmed = value.trim();
            if !trimmed.starts_with('#') || trimmed.len() < 2 {
                return Err("SVG 引用的 href 只允许 #内部锚点".into());
            }
        }
        if !is_namespace {
            check_safe_attr_value(&value)?;
        }
    }
    Ok(())
}

fn check_safe_attr_value(value: &str) -> Result<(), String> {
    let lower = value.to_ascii_lowercase();
    for pat in [
        "javascript:",
        "vbscript:",
        "data:",
        "file:",
        "http:",
        "https:",
        "expression(",
        "@import",
        "-moz-binding",
        "behavior:",
    ] {
        if lower.contains(pat) {
            return Err(format!("SVG 属性值包含不允许的内容：{pat}"));
        }
    }
    let mut rest = lower.as_str();
    while let Some(pos) = rest.find("url(") {
        let after = rest[pos + 4..].trim_start_matches([' ', '\t', '\r', '\n', '"', '\'']);
        if !after.starts_with('#') {
            return Err("SVG 的 url() 只允许 #内部引用".into());
        }
        rest = &rest[pos + 4..];
    }
    Ok(())
}

fn validate_item(item: &UserShape) -> Result<UserShape, AppError> {
    validate_shape_id(&item.id).map_err(|e| validation("shape_library", e))?;
    if builtin_id_set().contains(&item.id) {
        return Err(validation(
            "shape_library",
            format!("id 与内置品牌冲突：{}", item.id),
        ));
    }
    let label = validate_shape_label(&item.label).map_err(|e| validation("shape_library", e))?;
    let palettes = validate_palettes(&item.palettes).map_err(|e| validation("shape_library", e))?;
    validate_svg(&item.svg).map_err(|e| validation("shape_library", e))?;
    Ok(UserShape {
        id: item.id.clone(),
        label,
        palettes,
        svg: item.svg.clone(),
    })
}

fn sanitize_doc(raw: ShapeLibraryDoc) -> (ShapeLibraryDoc, Vec<String>) {
    let mut warnings = Vec::new();
    if raw.schema_version != SCHEMA_VERSION {
        warnings.push(format!(
            "用户图形库 schemaVersion={} 不受支持（期望 {}），已按空库处理",
            raw.schema_version, SCHEMA_VERSION
        ));
        return (ShapeLibraryDoc::default(), warnings);
    }
    let builtin_ids = builtin_id_set();
    let mut items = Vec::new();
    let mut seen = HashSet::new();
    for item in raw.items {
        if items.len() >= MAX_ITEMS {
            warnings.push(format!("自定义图形超过上限 {MAX_ITEMS}，多余项已忽略"));
            break;
        }
        match validate_item(&item) {
            Ok(valid) if !seen.contains(&valid.id) => {
                seen.insert(valid.id.clone());
                items.push(valid);
            }
            Ok(valid) => warnings.push(format!("自定义图形 id 重复，已忽略：{}", valid.id)),
            Err(e) => warnings.push(format!("自定义图形非法，已忽略：{e}")),
        }
    }
    let mut hidden = Vec::new();
    for id in raw.hidden_builtins {
        if !builtin_ids.contains(&id) {
            warnings.push(format!("隐藏的内置品牌不存在，已忽略：{id}"));
            continue;
        }
        if !hidden.contains(&id) {
            hidden.push(id);
        }
    }
    (
        ShapeLibraryDoc {
            schema_version: SCHEMA_VERSION,
            items,
            hidden_builtins: hidden,
        },
        warnings,
    )
}

fn load_raw(base: &Path) -> (ShapeLibraryDoc, Vec<String>) {
    let path = shape_library_path(base);
    match std::fs::read(&path) {
        Ok(bytes) => match serde_json::from_slice::<ShapeLibraryDoc>(&bytes) {
            Ok(doc) => sanitize_doc(doc),
            Err(err) => (
                ShapeLibraryDoc::default(),
                vec![format!("用户图形库文件损坏，已按空库处理：{err}")],
            ),
        },
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            (ShapeLibraryDoc::default(), Vec::new())
        }
        Err(err) => (
            ShapeLibraryDoc::default(),
            vec![format!("读取用户图形库失败，已按空库处理：{err}")],
        ),
    }
}

pub fn load_shape_library_at(base: &Path) -> ShapeLibraryLoad {
    let (library, warnings) = load_raw(base);
    ShapeLibraryLoad {
        library,
        builtins: builtin_brands().to_vec(),
        snapshots: list_snapshots(base),
        warnings,
    }
}

pub fn add_shape_library_item_at(
    base: &Path,
    item: UserShape,
) -> Result<ShapeLibraryLoad, AppError> {
    let valid = validate_item(&item)?;
    let (mut doc, _) = load_raw(base);
    if let Some(existing) = doc.items.iter_mut().find(|it| it.id == valid.id) {
        *existing = valid;
    } else {
        if doc.items.len() >= MAX_ITEMS {
            return Err(validation(
                "shape_library",
                format!("自定义图形最多 {MAX_ITEMS} 个"),
            ));
        }
        doc.items.push(valid);
    }
    persist_doc(base, &doc)?;
    Ok(load_shape_library_at(base))
}

pub fn remove_shape_library_item_at(base: &Path, id: &str) -> Result<ShapeLibraryLoad, AppError> {
    if id.is_empty() {
        return Err(validation("shape_library", "id 不能为空"));
    }
    let (mut doc, _) = load_raw(base);
    let mut changed = false;
    if let Some(pos) = doc.items.iter().position(|it| it.id == id) {
        doc.items.remove(pos);
        changed = true;
    } else if builtin_id_set().contains(id) {
        if !doc.hidden_builtins.iter().any(|hidden| hidden == id) {
            doc.hidden_builtins.push(id.to_string());
            changed = true;
        }
    } else {
        return Err(validation(
            "shape_library",
            format!("未知图形 id：{id}（不是自定义图形，也不是内置品牌）"),
        ));
    }
    if changed {
        persist_doc(base, &doc)?;
    }
    Ok(load_shape_library_at(base))
}

pub fn restore_shape_library_at(
    base: &Path,
    id: Option<&str>,
    snapshot: Option<&str>,
) -> Result<ShapeLibraryLoad, AppError> {
    if let Some(name) = snapshot {
        if !is_snapshot_name(name) {
            return Err(validation("shape_library", "非法快照名"));
        }
        let path = snapshots_dir(base).join(name);
        if !path.exists() {
            return Err(validation("shape_library", format!("快照不存在：{name}")));
        }
        let bytes = std::fs::read(&path).map_err(|source| AppError::Io {
            context: "shape_library snapshot restore".into(),
            source,
        })?;
        let doc: ShapeLibraryDoc =
            serde_json::from_slice(&bytes).map_err(|source| AppError::Serialization {
                context: "shape_library snapshot".into(),
                source,
            })?;
        let (sanitized, _) = sanitize_doc(doc);
        snapshot_current(base)?;
        write_doc(base, &sanitized)?;
        return Ok(load_shape_library_at(base));
    }

    if let Some(id) = id {
        if !builtin_id_set().contains(id) {
            return Err(validation(
                "shape_library",
                format!("不是内置品牌 id：{id}"),
            ));
        }
        let (mut doc, _) = load_raw(base);
        if let Some(pos) = doc.hidden_builtins.iter().position(|hidden| hidden == id) {
            doc.hidden_builtins.remove(pos);
            persist_doc(base, &doc)?;
        }
        return Ok(load_shape_library_at(base));
    }

    let (mut current, _) = load_raw(base);
    current.schema_version = SCHEMA_VERSION;
    let default = ShapeLibraryDoc::default();
    if !current.items.is_empty() || !current.hidden_builtins.is_empty() {
        persist_doc(base, &default)?;
    }
    Ok(load_shape_library_at(base))
}

fn persist_doc(base: &Path, doc: &ShapeLibraryDoc) -> Result<(), AppError> {
    snapshot_current(base)?;
    write_doc(base, doc)
}

fn write_doc(base: &Path, doc: &ShapeLibraryDoc) -> Result<(), AppError> {
    let bytes = serde_json::to_vec_pretty(doc).map_err(|source| AppError::Serialization {
        context: "shape_library".into(),
        source,
    })?;
    if bytes.len() > MAX_DOC_BYTES {
        return Err(validation(
            "shape_library",
            format!(
                "用户图形库文件超过大小上限（{}MB）",
                MAX_DOC_BYTES / 1024 / 1024
            ),
        ));
    }
    crate::config::atomic_write(&shape_library_path(base), &bytes)
}

pub fn pick_svg_file(app: &tauri::AppHandle) -> Result<Option<PickedShapeSvg>, AppError> {
    use tauri_plugin_dialog::DialogExt;
    let picked = app
        .dialog()
        .file()
        .add_filter("SVG 图形", &["svg"])
        .blocking_pick_file();
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    let meta = std::fs::metadata(&path).map_err(|source| AppError::Io {
        context: "pick_shape_library_svg".into(),
        source,
    })?;
    if meta.len() as usize > MAX_SVG_BYTES {
        return Err(validation(
            "shape_library",
            format!("SVG 超过大小上限（{}KB）", MAX_SVG_BYTES / 1024),
        ));
    }
    let bytes = std::fs::read(&path).map_err(|source| AppError::Io {
        context: "pick_shape_library_svg".into(),
        source,
    })?;
    let svg =
        String::from_utf8(bytes).map_err(|_| validation("shape_library", "SVG 不是 UTF-8 文本"))?;
    validate_svg(&svg).map_err(|err| validation("shape_library", err))?;
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "icon.svg".into());
    Ok(Some(PickedShapeSvg { file_name, svg }))
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD_SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="4" fill="#4F46E5"/><path d="M5 12h14" stroke="#fff" fill="none"/></svg>"##;

    fn temp_base(name: &str) -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    fn item(id: &str, label: &str, palettes: &[&str]) -> UserShape {
        UserShape {
            id: id.into(),
            label: label.into(),
            palettes: palettes.iter().map(|s| s.to_string()).collect(),
            svg: GOOD_SVG.into(),
        }
    }

    #[test]
    fn builtin_resource_has_226_unique_brands() {
        let brands = builtin_brands();
        assert_eq!(brands.len(), 226);
        let mut ids = HashSet::new();
        for brand in brands {
            assert!(ids.insert(brand.id.clone()), "重复 id {}", brand.id);
            assert!(!brand.label.is_empty());
        }
    }

    #[test]
    fn svg_accepts_basic_shapes_and_rejects_unsafe() {
        assert!(validate_svg(GOOD_SVG).is_ok());
        for bad in [
            r#"<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0" onclick="alert(1)"/></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg"><use href="https://evil.example/a.svg#x"/></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg"><foreignObject></foreignObject></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://evil.example/x)</style></svg>"#,
            r#"<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg"/> "#,
            r#"<div><svg xmlns="http://www.w3.org/2000/svg"/></div>"#,
        ] {
            assert!(validate_svg(bad).is_err(), "应拒绝 {bad}");
        }
        let big = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg"><!--{}--></svg>"#,
            "x".repeat(MAX_SVG_BYTES)
        );
        assert!(validate_svg(&big).is_err());
        assert!(validate_svg(
            r#"<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(#grad)"/></svg>"#
        )
        .is_ok());
    }

    #[test]
    fn add_list_remove_user_item_and_snapshot() {
        let dir = temp_base("add");
        let base = dir.path();
        let before = load_shape_library_at(base);
        assert!(before.library.items.is_empty());
        let after =
            add_shape_library_item_at(base, item("my-icon", "我的图标", &["logos", "icons"]))
                .unwrap();
        assert_eq!(after.library.items.len(), 1);
        assert_eq!(after.library.items[0].label, "我的图标");
        assert!(shape_library_path(base).exists());
        assert_eq!(after.snapshots.len(), 0);
        let after2 =
            add_shape_library_item_at(base, item("my-icon", "更新图标", &["icons"])).unwrap();
        assert_eq!(after2.library.items.len(), 1);
        assert_eq!(after2.library.items[0].label, "更新图标");
        assert_eq!(after2.snapshots.len(), 1);
        let removed = remove_shape_library_item_at(base, "my-icon").unwrap();
        assert!(removed.library.items.is_empty());
        assert_eq!(removed.snapshots.len(), 2);
    }

    #[test]
    fn hides_and_restores_builtin_without_touching_it() {
        let dir = temp_base("hide");
        let base = dir.path();
        let out = remove_shape_library_item_at(base, "wechat").unwrap();
        assert_eq!(out.library.hidden_builtins, vec!["wechat".to_string()]);
        assert_eq!(out.library.items.len(), 0);
        let restored = restore_shape_library_at(base, Some("wechat"), None).unwrap();
        assert!(restored.library.hidden_builtins.is_empty());
        assert!(restored.snapshots.len() >= 1);
    }

    #[test]
    fn invalid_item_rejected_without_write() {
        let dir = temp_base("invalid");
        let base = dir.path();
        let mut bad = item("my-icon", "坏图标", &["icons"]);
        bad.svg =
            r#"<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>"#.into();
        assert!(add_shape_library_item_at(base, bad).is_err());
        assert!(!shape_library_path(base).exists());
        let mut badid = item("WeChat", "冲突", &["icons"]);
        badid.id = "wechat".into();
        assert!(add_shape_library_item_at(base, badid).is_err());
        assert!(!shape_library_path(base).exists());
        assert!(remove_shape_library_item_at(base, "nope").is_err());
    }

    #[test]
    fn restore_default_and_snapshot_and_corrupt_load() {
        let dir = temp_base("restore");
        let base = dir.path();
        add_shape_library_item_at(base, item("my-icon", "我的图标", &["icons"])).unwrap();
        remove_shape_library_item_at(base, "wechat").unwrap();
        let snaps_before = list_snapshots(base);
        assert!(snaps_before.len() >= 1);
        let default = restore_shape_library_at(base, None, None).unwrap();
        assert!(default.library.items.is_empty());
        assert!(default.library.hidden_builtins.is_empty());
        let snaps_after_default = list_snapshots(base);
        let snap = snaps_after_default.last().unwrap().clone();
        let restored = restore_shape_library_at(base, None, Some(&snap)).unwrap();
        assert_eq!(restored.library.items.len(), 1);
        assert_eq!(restored.library.hidden_builtins, vec!["wechat".to_string()]);
        // corrupt file -> warning + empty, not panic
        std::fs::write(shape_library_path(base), b"{not-json").unwrap();
        let corrupt = load_shape_library_at(base);
        assert!(corrupt.library.items.is_empty());
        assert!(corrupt.warnings.iter().any(|w| w.contains("损坏")));
    }
}
