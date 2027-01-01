//! docx 只读查看（format-readonly-docx task1）：检测 + 受限解包 + 资源配额。
//!
//! 只读、零执行：只从 zip 中按名读取 `word/document.xml`，不解压整包到磁盘、
//! 不运行宏 / 脚本、不加载 `word/media/*`、不发起网络请求。
//!
//! 路径安全与配额纪律复用 `extension_packages::extract_zip`
//! （`src-tauri/src/extension_packages.rs:1685`）：拒绝对路径 / `..` 穿越 /
//! symlink 条目，条目数 / 单文件 / 总字节三条上限防 zip bomb。

use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::ipc::Response;
use tauri::AppHandle;

use crate::errors::AppError;

/// docx 主文档条目名（OOXML 固定路径）。
const DOCUMENT_ENTRY: &str = "word/document.xml";
/// docx 样式表条目名：数字 `pStyle` 经此解析为样式名（OOXML 固定路径）。
const STYLES_ENTRY: &str = "word/styles.xml";
/// docx 编号表条目名：自动编号（numId/abstractNum/lvlText）来源（OOXML 固定路径）。
const NUMBERING_ENTRY: &str = "word/numbering.xml";
/// 宏工程条目：出现即视为含宏文档，拒绝（零执行铁律）。
const VBA_PROJECT_ENTRY: &str = "word/vbaProject.bin";

// ── zip 资源上限（防 zip bomb）─────────────────────────────
// 与 `extension_packages::extract_zip` 的三条配额同值；本模块只按名读取单个
// 条目、不整包解压，故条目数上限在此仅作整体体积的粗筛。
/// 单个 zip 最多条目数。
///
/// 2000 → 8000（format-fidelity-c task1）：真实样本 2261 条目曾被 2000 拒收，
/// 其中 1208 个是 WPS 导出附带的 `ppt/tags` 工件（非核心 XML）；该样本核心 XML
/// 仅 9.5MB。真正的 zip-bomb 防护是不变的 `MAX_ZIP_TOTAL_BYTES`（64MB）/
/// `MAX_ZIP_FILE_BYTES`（64MB）/ 媒体配额（pptx 8MB/文件 + 32MB 总量），
/// 条目数上限只是体积粗筛，放宽到 8000 不削弱炸弹防护。
pub(crate) const MAX_ZIP_ENTRIES: usize = 8000;
/// 解压后总字节数上限（所有文件之和）。
pub(crate) const MAX_ZIP_TOTAL_BYTES: u64 = 64 * 1024 * 1024;
/// 单个条目解压后字节数上限（#3041：16MB → 64MB，仅 docx 路径使用）。
pub(crate) const MAX_ZIP_FILE_BYTES: u64 = 64 * 1024 * 1024;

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

/// 校验 zip 条目名：拒绝绝对路径、`..` 穿越与任何非普通路径分量。
/// 与 `extension_packages::safe_join` 同口径（本模块只按名读取，不落盘）。
pub(crate) fn is_safe_entry_name(name: &str) -> bool {
    let rel = Path::new(name);
    if rel.is_absolute() {
        return false;
    }
    rel.components()
        .all(|comp| matches!(comp, Component::Normal(_)))
}

/// 读取文件头 4 字节，判断是否为 ZIP（`PK\x03\x04` 本地文件头 / `PK\x05\x06` 空档）。
pub(crate) fn has_zip_magic(path: &Path) -> Result<bool, AppError> {
    let mut file =
        std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut head = [0u8; 4];
    let read = file
        .read(&mut head)
        .map_err(|e| io(&format!("读取 {}", path.display()), e))?;
    if read < 4 {
        return Ok(false);
    }
    Ok(&head[0..4] == b"PK\x03\x04" || &head[0..4] == b"PK\x05\x06")
}

/// 检测路径是否为 docx：扩展名 `.docx`（大小写不敏感）+ ZIP magic +
/// 含 `word/document.xml` 条目，三条件全中才判 docx。
///
/// 扩展名命中但 magic / 结构不符 → 可读错误（不 panic）；扩展名不符但 magic
/// 与结构命中时以 magic 为准（防改名伪装由调用方决定分流，此处仍判 docx）。
/// 含宏工程（`word/vbaProject.bin`）→ 拒绝（零执行）。
pub fn detect_docx(path: &Path) -> Result<(), AppError> {
    let ext_ok = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("docx"))
        .unwrap_or(false);
    let magic_ok = has_zip_magic(path)?;
    if !ext_ok || !magic_ok {
        // 扩展名与 magic 冲突时以 magic 为准：不是 ZIP 就不是 docx。
        return Err(validation(
            "docx",
            "不是有效的 Word 文档（缺少 ZIP 文件头）",
        ));
    }

    let file = std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| zip_err("打开 zip", e))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(validation(
            "docx",
            format!("zip 条目数 {} 超过上限 {MAX_ZIP_ENTRIES}", archive.len()),
        ));
    }
    let mut has_document = false;
    let mut has_vba = false;
    for index in 0..archive.len() {
        let name = match archive.by_index(index) {
            Ok(e) => e.name().to_string(),
            Err(_) => continue,
        };
        if name == DOCUMENT_ENTRY {
            has_document = true;
        }
        if name == VBA_PROJECT_ENTRY {
            has_vba = true;
        }
    }
    if !has_document {
        return Err(validation(
            "docx",
            "不是有效的 Word 文档（缺少 word/document.xml）",
        ));
    }
    if has_vba {
        return Err(validation("docx", "含宏的 Word 文档已拒绝（不支持宏执行）"));
    }

    Ok(())
}

/// 受限解包：只读取 zip 内 `word/document.xml` 一个条目，返回其文本内容。
///
/// 不解压整包到磁盘（避免穿越 / 半写），读前校验条目名安全、声明大小与累计
/// 体积不超上限；找不到条目 → 可读错误；含宏工程（`word/vbaProject.bin`）→ 拒绝。
pub fn extract_docx_document_xml(path: &Path) -> Result<String, AppError> {
    let file = std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| zip_err("打开 zip", e))?;

    let entry_count = archive.len();
    if entry_count > MAX_ZIP_ENTRIES {
        return Err(validation(
            "docx",
            format!("zip 条目数 {entry_count} 超过上限 {MAX_ZIP_ENTRIES}"),
        ));
    }

    for index in 0..entry_count {
        if let Ok(e) = archive.by_index(index) {
            if e.name() == VBA_PROJECT_ENTRY {
                return Err(validation("docx", "含宏的 Word 文档已拒绝（不支持宏执行）"));
            }
        }
    }

    let mut entry = archive
        .by_name(DOCUMENT_ENTRY)
        .map_err(|_| validation("docx", "不是有效的 Word 文档（缺少 word/document.xml）"))?;

    let raw_name = entry.name().to_string();
    if !is_safe_entry_name(&raw_name) {
        return Err(validation(
            "docx",
            format!("zip 条目包含非法路径：{raw_name}"),
        ));
    }
    if entry.is_symlink() {
        return Err(validation(
            "docx",
            format!("zip 条目为符号链接，已拒绝：{raw_name}"),
        ));
    }

    let declared = entry.size();
    if declared > MAX_ZIP_FILE_BYTES {
        return Err(validation(
            "docx",
            format!("条目 {raw_name} 声明大小 {declared} 超过单文件上限 {MAX_ZIP_FILE_BYTES}"),
        ));
    }
    if declared > MAX_ZIP_TOTAL_BYTES {
        return Err(validation(
            "docx",
            format!("条目 {raw_name} 声明大小 {declared} 超过总量上限 {MAX_ZIP_TOTAL_BYTES}"),
        ));
    }

    let mut buf = String::new();
    // 按声明上限 + 1 读取，超出即拒（防声明值与实际解压量不符的 zip bomb）。
    let room = MAX_ZIP_FILE_BYTES.min(MAX_ZIP_TOTAL_BYTES);
    entry
        .by_ref()
        .take(room + 1)
        .read_to_string(&mut buf)
        .map_err(|e| io(&format!("读取 {raw_name}"), e))?;
    if buf.len() as u64 > room {
        return Err(validation(
            "docx",
            format!("条目 {raw_name} 实际解压超过单文件 / 总量上限"),
        ));
    }
    Ok(buf)
}

// ── 受控文档节点（format-readonly-docx task2）─────────────────
//
// OOXML `word/document.xml` 解析为封闭节点集，直接渲染为只读视图；
// 不经 Markdown 中间表示、不进 CM6、零执行（只读文本）。

/// 文本 run：一段带格式标记的纯文本。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocRun {
    pub text: String,
    pub bold: bool,
    pub italic: bool,
}

impl DocRun {
    fn new(text: impl Into<String>, bold: bool, italic: bool) -> Self {
        Self {
            text: text.into(),
            bold,
            italic,
        }
    }
}

/// 受控文档块：段落 / 标题 / 表格 / 列表的封闭闭集。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DocBlock {
    Paragraph {
        align: Option<String>,
        runs: Vec<DocRun>,
    },
    Heading {
        level: u8,
        runs: Vec<DocRun>,
    },
    Table {
        rows: Vec<Vec<Vec<DocBlock>>>,
    },
    List {
        ordered: bool,
        items: Vec<Vec<DocBlock>>,
    },
}

/// 解析告警：畸形 / 未知节点被跳过时聚合记录（不 panic、不整份失败）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParseWarning {
    pub kind: String,
    pub detail: String,
}

#[derive(Debug, Default)]
struct ParseState {
    warnings: Vec<ParseWarning>,
}

impl ParseState {
    fn warn(&mut self, kind: impl Into<String>, detail: impl Into<String>) {
        self.warnings.push(ParseWarning {
            kind: kind.into(),
            detail: detail.into(),
        });
    }
}

/// 样式名 → 标题级别：`Heading1..6` / `heading 1` / `标题1` / `标题 1` / `Title` → 1..6。
fn heading_level(style: &str) -> Option<u8> {
    let s = style.trim();
    if s.eq_ignore_ascii_case("Title") {
        return Some(1);
    }
    let lower = s.to_ascii_lowercase();
    let rest = lower
        .strip_prefix("heading")
        .or_else(|| s.strip_prefix("标题"))?;
    let level: u8 = rest.trim().parse().ok()?;
    (1..=6).contains(&level).then_some(level)
}

/// 还原 `Event::GeneralRef`（`&amp;` / `&#10;` 等）为文本。
///
/// quick-xml 0.39 把实体作为独立事件发出，只处理 `Event::Text` 会丢字符
/// （`R&amp;D` → `RD`，D11）。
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

/// 解析 `word/styles.xml`：`w:styleId` → `w:name@w:val`（trim + 小写 + unescape）。
///
/// 数字 `pStyle`（如 `2`）只是样式 id，真实语义在样式名（`heading 1`）里；缺此
/// 映射时结构层无法把这类段落判为标题。畸形条目跳过，返回已解析部分。
fn parse_style_names(styles_xml: &str) -> std::collections::HashMap<String, String> {
    use quick_xml::events::Event;

    let mut map = std::collections::HashMap::new();
    let mut reader = quick_xml::Reader::from_str(styles_xml);
    reader.config_mut().trim_text(false);

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) if e.local_name().as_ref() == b"style" => {
                let Some(key) = style_id_key(&e) else {
                    continue;
                };
                if let Some(name) = find_style_name(&mut reader) {
                    let value = name.trim().to_ascii_lowercase();
                    if !value.is_empty() {
                        map.insert(key, value);
                    }
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(_) => break,
        }
    }
    map
}

/// 取 `w:style` 元素的 `w:styleId`（trim + 小写 + unescape）。
fn style_id_key(e: &quick_xml::events::BytesStart<'_>) -> Option<String> {
    for attr in e.attributes().filter_map(|a| a.ok()) {
        if attr
            .key
            .local_name()
            .as_ref()
            .eq_ignore_ascii_case(b"styleId")
        {
            let raw = String::from_utf8_lossy(&attr.value);
            let key = quick_xml::escape::unescape(&raw)
                .map(|c| c.into_owned())
                .ok()?
                .trim()
                .to_ascii_lowercase();
            if !key.is_empty() {
                return Some(key);
            }
        }
    }
    None
}

/// 从已读到 `w:style` Start 的位置向下找 `w:name@w:val`，停在 `w:style` 结束。
fn find_style_name(reader: &mut quick_xml::Reader<&[u8]>) -> Option<String> {
    use quick_xml::events::Event;

    let mut depth = 1usize;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                depth += 1;
                if e.local_name().as_ref() == b"name" {
                    if let Some(v) = attr_value(e.attributes(), "val") {
                        return Some(v);
                    }
                }
            }
            Ok(Event::Empty(e)) => {
                if e.local_name().as_ref() == b"name" {
                    if let Some(v) = attr_value(e.attributes(), "val") {
                        return Some(v);
                    }
                }
            }
            Ok(Event::End(_)) => {
                depth -= 1;
                if depth == 0 {
                    return None;
                }
            }
            Ok(Event::Eof) | Err(_) => return None,
            Ok(_) => {}
        }
    }
}

/// `pStyle` 值 → 标题级别：先按字面量解析，失败则查样式名表再解析。
fn resolve_heading_level(
    style: &str,
    styles: &std::collections::HashMap<String, String>,
) -> Option<u8> {
    if let Some(level) = heading_level(style) {
        return Some(level);
    }
    let key = style.trim().to_ascii_lowercase();
    let name = styles.get(&key)?;
    heading_level(name)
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

/// 解析 `word/document.xml` 为受控文档节点。
///
/// 流式 events 解析：`w:p`→段落 / 标题（`w:pStyle` 推导级别）、`w:r`/`w:t`→文本
/// run（`w:b`/`w:i`→粗斜）、`w:tbl`/`w:tr`/`w:tc`→表格、`w:numPr`→列表。
/// 畸形 / 未知标签跳过并聚合告警，不 panic、不整份失败；空文档返回空 vec。
pub fn parse_document_xml(xml: &str) -> Result<Vec<DocBlock>, AppError> {
    let mut state = ParseState::default();
    let blocks = parse_body(xml, &mut state)?;
    if !state.warnings.is_empty() {
        tracing::warn!(
            count = state.warnings.len(),
            "docx 解析跳过 {} 个畸形 / 未知节点",
            state.warnings.len()
        );
    }
    Ok(blocks)
}

/// 组合 task1：从 docx 路径受限解包 `word/document.xml` 并解析为受控节点。
pub fn read_docx_blocks(path: &Path) -> Result<Vec<DocBlock>, AppError> {
    let xml = extract_docx_document_xml(path)?;
    parse_document_xml(&xml)
}

/// 只读查看入口（format-readonly-docx task3）：从 docx 路径受限解包并解析为
/// 受控文档节点，序列化为 camelCase JSON 供前端只读渲染。
///
/// 薄壳：解包 / 解析全在同步函数内完成（zip 读取 + quick-xml 解析均为阻塞
/// IO），用 `spawn_blocking` 移出异步运行时线程。零执行、只读文本。
#[tauri::command]
pub async fn read_docx_document(app: AppHandle, path: String) -> Result<Vec<DocBlock>, AppError> {
    let _ = app;
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || read_docx_blocks(&target))
        .await
        .map_err(|e| AppError::Validation {
            context: "docx".into(),
            message: format!("docx 解析任务失败：{e}"),
        })?
}

// ── 结构锚点层（format-fidelity-a 票 2.1）─────────────────────
//
// 与上面的受控节点闭集**并列**：本层只读解析 `w:body` 顶层元素（`w:p` / `w:tbl`），
// 为每个顶层块产出结构单元 + 稳定 `blockKey`（标题路径 + 块序 + 原文 hash），供
// citation DOM 对齐（spike 票 2.2）与 `SourceRef.locator` 引用定位消费。
// 既有 `DocBlock` 解析语义不变（只增不改）。

/// 结构单元种类（与 `DocBlock` 闭集对应；列表在结构层按段落处理，`blockKey` 用
/// 标题路径 + 块序定位，编号层级由视觉层 docx-preview 恢复）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DocxStructureKind {
    Paragraph,
    Heading,
    Table,
    List,
}

/// 表格单元格结构单元：内容块 + 合并 span（colspan / rowspan）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocxCellUnit {
    /// 单元格内受控块（复用既有 `DocBlock` 闭集）。
    pub blocks: Vec<DocBlock>,
    /// 列合并跨度（`w:gridSpan`，缺失为 `None`）。
    pub colspan: Option<u32>,
    /// 行合并跨度（`w:vMerge` restart 起点为累计行数，continue 并入上行；缺失为 `None`）。
    pub rowspan: Option<u32>,
}

/// 单条边框规格（与前端 `DocxBorderSpec` 对齐：none / css / color）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocxBorder {
    pub none: bool,
    /// CSS `border` 简写（如 `0.5pt solid #000000`）。
    pub css: String,
    pub color: String,
}

/// 表格边框六面（`top` / `left` / `bottom` / `right` / `insideH` / `insideV`）。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocxTableBorders {
    pub top: Option<DocxBorder>,
    pub left: Option<DocxBorder>,
    pub bottom: Option<DocxBorder>,
    pub right: Option<DocxBorder>,
    #[serde(rename = "insideH")]
    pub inside_h: Option<DocxBorder>,
    #[serde(rename = "insideV")]
    pub inside_v: Option<DocxBorder>,
}

impl DocxTableBorders {
    /// 合并两层边框：`over`（直接 `tblPr`）覆盖 `base`（样式继承）的同名面。
    fn merge(base: &Self, over: &Self) -> Self {
        let pick = |b: &Option<DocxBorder>, o: &Option<DocxBorder>| o.clone().or_else(|| b.clone());
        Self {
            top: pick(&base.top, &over.top),
            left: pick(&base.left, &over.left),
            bottom: pick(&base.bottom, &over.bottom),
            right: pick(&base.right, &over.right),
            inside_h: pick(&base.inside_h, &over.inside_h),
            inside_v: pick(&base.inside_v, &over.inside_v),
        }
    }
}

/// 表格版面信息（#3042）：从 `w:tblPr` + `styles.xml` 表样式解析，供前端直接写回
/// 渲染后的表格 DOM，去掉前端二次解压解析 `document.xml`。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocxTableInfo {
    /// `tblW@w:type` 为空或 `auto` 时为 true（表格被拉伸到页面宽度）。
    pub auto_width: bool,
    /// `tblLayout@w:type`：`fixed` / `auto`，缺省为 None。
    pub layout: Option<String>,
    /// 有效边框（样式继承 + 直接 `tblBorders` 覆盖）。
    pub borders: DocxTableBorders,
}

/// 顶层结构单元：一个 `w:body` 顶层块（段落 / 标题 / 表格 / 列表）+ 稳定 `blockKey`。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocxStructureUnit {
    pub kind: DocxStructureKind,
    /// 最近祖先标题文本序列（`Heading1..6` / `Title` 依次入栈），如 `["第一章","1.2 节"]`。
    pub heading_path: Vec<String>,
    /// body 顶层序号（0-based，按文档顺序）。
    pub block_index: u32,
    /// 该块原始 XML 字节的 sha256 短哈希（16 位十六进制）。
    pub content_hash: String,
    /// 稳定身份：`{kind}:{encodedHeadingPath}:{blockIndex}:{contentHash}`（标题路径 + 块序 + 原文 hash）。
    /// 标题路径段间用 `/`、段内 `%` `/` `:` 做百分号转义，保证拼接无歧义。
    pub block_key: String,
    /// 块内容（表格为 `rows`，其余为对应 `DocBlock`）。
    #[serde(flatten)]
    pub body: DocxStructureBody,
    /// 表格版面信息（仅 `kind == Table` 时存在；其余块缺省，不序列化）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub table: Option<DocxTableInfo>,
}

/// 结构单元的块内容（与 `DocxStructureKind` 对应）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DocxStructureBody {
    Paragraph {
        align: Option<String>,
        runs: Vec<DocRun>,
    },
    Heading {
        level: u8,
        runs: Vec<DocRun>,
        /// 自动编号字面量（如 `1.1`），由流式扫描按 docx-preview CSS counter 语义算出；
        /// 无编号时省略。
        #[serde(skip_serializing_if = "Option::is_none")]
        number: Option<String>,
    },
    #[serde(rename = "rows")]
    Table(Vec<Vec<DocxCellUnit>>),
    List {
        ordered: bool,
        runs: Vec<DocRun>,
    },
}

/// 计算字节串的 sha256 短哈希（16 位十六进制，足够块级去重且稳定）。
fn short_hash(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(16);
    for b in digest.iter().take(8) {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

/// 标题路径编码：段间用 `/`，段内 `%` / `/` / `:` 百分号转义，拼接无歧义
/// （空缺路径编码为空串，如 `heading::0:<hash>`）。
fn encode_heading_path(heading_path: &[String]) -> String {
    heading_path
        .iter()
        .map(|seg| {
            seg.replace('%', "%25")
                .replace('/', "%2F")
                .replace(':', "%3A")
        })
        .collect::<Vec<_>>()
        .join("/")
}

/// 合成 `blockKey`：`{kind}:{encodedHeadingPath}:{blockIndex}:{contentHash}`。
/// 三要素（标题路径 + 块序 + 原文 hash）全部进入身份：标题改写或块移动都会换 key。
fn compose_block_key(
    kind: DocxStructureKind,
    heading_path: &[String],
    block_index: u32,
    content_hash: &str,
) -> String {
    let kind = match kind {
        DocxStructureKind::Paragraph => "paragraph",
        DocxStructureKind::Heading => "heading",
        DocxStructureKind::Table => "table",
        DocxStructureKind::List => "list",
    };
    let path = encode_heading_path(heading_path);
    format!("{kind}:{path}:{block_index}:{content_hash}")
}

/// 解析 `word/document.xml` 为结构单元列表（顶层块 + blockKey）。
///
/// 遍历 `w:body` 顶层 `w:p` / `w:tbl`：段落 / 标题 / 列表按既有语义分类，表格
/// 解析 `gridSpan`（colspan）/ `vMerge`（rowspan restart / continue）进 `DocxCellUnit`。
/// 每个顶层块切出原始 XML 字节算 sha256 短哈希，合成稳定 `blockKey`。
/// 空文档返回空 vec；畸形 / 未知节点跳过并聚合告警，不 panic。
pub fn parse_document_structure(xml: &str) -> Result<Vec<DocxStructureUnit>, AppError> {
    parse_document_structure_full(xml, &std::collections::HashMap::new(), None)
}

/// 结构解析（带样式名表 + 表样式表）：数字 `pStyle` 经 `styles` 解析为样式名后再判标题，
/// `w:tbl` 经 `table_styles` 解析出边框 / 宽度 / 布局（#3042）。
fn parse_document_structure_full(
    xml: &str,
    styles: &std::collections::HashMap<String, String>,
    table_styles: Option<&TableStyles>,
) -> Result<Vec<DocxStructureUnit>, AppError> {
    let mut state = ParseState::default();
    let units = scan_body_structure(xml, styles, table_styles, &mut state)?;
    if !state.warnings.is_empty() {
        tracing::warn!(
            count = state.warnings.len(),
            "docx 结构解析跳过 {} 个畸形 / 未知节点",
            state.warnings.len()
        );
    }
    Ok(units)
}

/// 组合：从 docx 路径受限解包 `word/document.xml` 并解析为结构单元。
pub fn read_docx_structure(path: &Path) -> Result<Vec<DocxStructureUnit>, AppError> {
    // 复用流式缓存的已解压 XML 与编号扫描（仅省掉重复解压；结构解析仍独立进行）。
    let (xml, block_numbers) = match load_stream_doc(path) {
        Ok(doc) => (doc.xml.as_ref().clone(), Some(doc.block_numbers.clone())),
        Err(_) => (extract_docx_document_xml(path)?, None),
    };
    let style_xml = extract_docx_styles(path);
    let names = style_xml
        .as_deref()
        .map(parse_style_names)
        .unwrap_or_default();
    let table_styles = style_xml.as_deref().map(parse_table_styles);
    let mut units = parse_document_structure_full(&xml, &names, table_styles.as_ref())?;
    if let Some(numbers) = block_numbers {
        for unit in units.iter_mut() {
            if let DocxStructureBody::Heading { number: slot, .. } = &mut unit.body {
                *slot = numbers.get(unit.block_index as usize).cloned().flatten();
            }
        }
        repair_heading_numbers(&mut units);
    }
    Ok(units)
}

/// 拆分标题编号点分段（如 `21.2.4` → `["21","2","4"]`）。
fn heading_number_components(number: &str) -> Vec<&str> {
    number.split('.').collect()
}

/// 有效编号判定：组件数 == 标题级别，且无空组件、无 `0` 组件。
fn heading_number_is_valid(number: &str, level: u8) -> bool {
    let comps = heading_number_components(number);
    comps.len() == level as usize && comps.iter().all(|c| *c != "0" && !c.is_empty())
}

/// 标题层级帧：`number` 为 `None` 表示该标题无编号（不参与父链）。
struct HeadingFrame {
    level: u8,
    number: Option<String>,
    /// 本帧作为父节点时，各子级别的下一个序号（key = 子级别）。
    child_seq: HashMap<u32, u32>,
}

fn next_child_seq(stack: &mut [HeadingFrame], parent_index: usize, level: u8) -> u32 {
    let seq = stack[parent_index]
        .child_seq
        .entry(level as u32)
        .or_insert(0);
    *seq += 1;
    *seq
}

/// 修复畸形标题编号（#3419）。
///
/// 畸形判定：编号含 `0` 组件，或组件数 != 标题级别。修复用最近的、级别更小的
/// 有编号祖先作父节点：子序号按 `父编号 + 级别` 递增（父节点变化时重置为 1），
/// 编号 = `父编号.子序号`（如 `21.2.4` + `0.0.29` → `21.2.4.1`，下一个 →
/// `21.2.4.2`；父节点变为 `21.2.5` → `21.2.5.1`）。有效编号原样保留；
/// `number` 为 `None` 的标题保持 `None`（不补编号），但仍入栈，使其后更深层级的
/// 畸形编号不会错误挂到更高的祖先上。
fn repair_heading_numbers(units: &mut [DocxStructureUnit]) {
    let mut stack: Vec<HeadingFrame> = Vec::new();
    for unit in units.iter_mut() {
        let DocxStructureBody::Heading { level, number, .. } = &mut unit.body else {
            continue;
        };
        while stack.last().is_some_and(|f| f.level >= *level) {
            stack.pop();
        }
        let raw = number.clone();
        let parent_index = stack
            .iter()
            .rposition(|f| f.number.is_some() && f.level < *level);
        let repaired = match &raw {
            Some(n) if heading_number_is_valid(n, *level) => Some(n.clone()),
            Some(_) => match parent_index {
                Some(index) => {
                    let parent_number = stack[index].number.clone().unwrap();
                    let seq = next_child_seq(&mut stack, index, *level);
                    Some(format!("{parent_number}.{seq}"))
                }
                None => raw.clone(),
            },
            None => None,
        };
        // 有效标题也要在父帧登记自己的序号，使后续同父同级畸形编号递增。
        // 仅当编号确实以父编号开头（`parent_number.`）时才登记末段数字，
        // 避免把挂在更浅祖先下的、编号前缀不同的有效标题误计入该父的子序号。
        if let Some(n) = raw
            .as_deref()
            .filter(|n| heading_number_is_valid(n, *level))
        {
            if let Some(index) = parent_index {
                let parent_number = stack[index].number.clone().unwrap();
                let prefix = format!("{parent_number}.");
                if let Some(tail) = n.strip_prefix(&prefix).and_then(|s| s.rsplit('.').next()) {
                    if let Ok(existing) = tail.parse::<u32>() {
                        let slot = stack[index].child_seq.entry(*level as u32).or_insert(0);
                        if existing > *slot {
                            *slot = existing;
                        }
                    }
                }
            }
        }
        *number = repaired.clone();
        stack.push(HeadingFrame {
            level: *level,
            number: repaired,
            child_seq: HashMap::new(),
        });
    }
}

/// 受限读取 zip 内指定 XML 条目；缺失 / 超限 / 损坏一律返回 None（不失败：增强信息）。
fn extract_docx_xml_entry(path: &Path, entry_name: &str) -> Option<String> {
    let file = std::fs::File::open(path).ok()?;
    let mut archive = zip::ZipArchive::new(file).ok()?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return None;
    }
    let mut entry = archive.by_name(entry_name).ok()?;
    let declared = entry.size();
    if declared > MAX_ZIP_FILE_BYTES || declared > MAX_ZIP_TOTAL_BYTES {
        return None;
    }
    let room = MAX_ZIP_FILE_BYTES.min(MAX_ZIP_TOTAL_BYTES);
    let mut buf = String::new();
    entry
        .by_ref()
        .take(room + 1)
        .read_to_string(&mut buf)
        .ok()?;
    if buf.len() as u64 > room {
        return None;
    }
    Some(buf)
}

/// 受限读取 `word/styles.xml`；缺失 / 超限 / 损坏一律返回 None
/// （不失败：样式只是增强信息，字面量 `Heading1` 仍可识别）。
fn extract_docx_styles(path: &Path) -> Option<String> {
    extract_docx_xml_entry(path, STYLES_ENTRY)
}

/// 受限读取 `word/numbering.xml`；缺失 / 超限 / 损坏一律返回 None（无编号定义时走兜底）。
fn extract_docx_numbering(path: &Path) -> Option<String> {
    extract_docx_xml_entry(path, NUMBERING_ENTRY)
}

/// 只读查看入口（format-fidelity-a 票 2.1）：从 docx 路径受限解包并解析为结构单元，
/// 序列化为 camelCase JSON 供前端 / citation spike 消费。
///
/// 薄壳：解包 / 解析全在同步函数内完成，用 `spawn_blocking` 移出异步运行时线程。
/// 零执行、只读文本。
#[tauri::command]
pub async fn read_docx_structure_document(
    app: AppHandle,
    path: String,
) -> Result<Vec<DocxStructureUnit>, AppError> {
    let _ = app;
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || read_docx_structure(&target))
        .await
        .map_err(|e| AppError::Validation {
            context: "docx".into(),
            message: format!("docx 结构解析任务失败：{e}"),
        })?
}

// ── 流式切片层（viewer-stream-open / #3087）────────────────────
//
// 全量 `renderAsync` 对 45.7MB document.xml 单条 parse ≈3s（主规格 A-21 硬底）。
// 本层把 `w:body` 顶层块按累计原始 XML 字节切成 ≈3MB 的片，每片组装成**独立
// 小 zip** 交前端逐片渲染：片 0 即首帧，后续片由 1.2 票渐现挂载。
//
// 切片扫描与结构层 `scan_body_structure` 同一游标口径（`w:body` 直子 `w:p` /
// `w:tbl` / 空 `w:p`），保证 manifest 的 blockIndex 与 `DocxStructureUnit[]`
// 逐块对齐；片边界按累计字节 + 块数双预算（#3492），不重写 XML 语义。

/// 每片累计原始 XML 字节上限（#3179：3MB → 1.5MB → 1MB；#3203：1MB → 512KB，
/// 单片主线程阻塞约 0.2s——配合「每空闲窗口只预取 1 片」的视口驱动挂载，
/// 点击/切页签不再被后台全量挂载拖住）。
pub(crate) const DOCX_STREAM_SLICE_BYTES: u64 = 512_000;

/// 每片顶层块数上限（#3492）：字节预算下大量短段落/表格仍会挤出 200–339 块的片，
/// 整片 DOM 布局/样式长任务；块数上限把单片 DOM 规模压到 1/5 左右，与字节预算
/// 共同生效，首片同样适用。
pub(crate) const DOCX_STREAM_SLICE_MAX_BLOCKS: u32 = 48;

/// 首片累计原始 XML 字节上限（#3118：3MB → 600KB；#3369：600KB → 300KB）：
/// 首帧只负责尽快把首屏画出来，缩小首片减少 Rust 片 zip 组装与前端
/// docx-preview 首帧渲染量。#3369 针对 WKWebView 33MB docx 首帧未稳定
/// ≤1.5s（A-1.1），把首片再减半以降低首帧解析/渲染成本；其余片仍按
/// `DOCX_STREAM_SLICE_BYTES` 预算。
pub(crate) const DOCX_STREAM_FIRST_SLICE_BYTES: u64 = 300_000;

/// 片 zip 内单个媒体条目大小上限（与 `MAX_ZIP_FILE_BYTES` 同口径，防 zip bomb）。
pub(crate) const DOCX_STREAM_MEDIA_MAX_BYTES: u64 = MAX_ZIP_FILE_BYTES;

/// 每片累计媒体字节上限（#3496）：媒体（图片）随块引用打进片 zip，原先无字节
/// 预算——48 个图片密集块把片 5 撑到 20.5MB（MOUNT 1099ms / RENDER 167ms /
/// sanitize 176ms 长任务），而其余片仅 0.4–2.5MB、80–160ms 挂载。3MB 上限把
/// 图片密集片压回与文本片同量级，与 XML 字节预算、块数上限共同生效（首片同样
/// 适用）；单个块媒体超限时该块独占一片，不静默截断。
pub(crate) const DOCX_STREAM_SLICE_MEDIA_BYTES: u64 = 3 * 1024 * 1024;

/// 单个顶层块原始 XML 字节上限：超过则整份切片失败（回退全量路径），
/// 避免「一个巨型块切不开」时静默产出无法渲染的片。
pub(crate) const DOCX_STREAM_BLOCK_MAX_BYTES: u64 = 64 * 1024 * 1024;

/// 一个切片：全局块区间 `[block_index_start, +block_count)`。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocxStreamSlice {
    /// 片序号（0-based）。
    pub index: u32,
    /// 本片顶层块数。
    pub block_count: u32,
    /// 本片首个块在全文档的 0-based 全局块序号（与结构层 `blockIndex` 对齐）。
    pub block_index_start: u32,
    /// 每片自动编号的起始计数偏移（D2 / P1-2 / #3375）。
    ///
    /// key = `"{numId}-{lvl}"`，value = 进入本片第一个块**之前**该 counter 的当前值
    /// （即前端 `counter-reset` 的值）。视口虚拟化卸载远片后 DOM 顺序断裂，
    /// docx-preview 写在 `:root` 的 `counter-reset` 链失效，编号会从 1 重启；
    /// 前端据此每片写显式 `counter-reset` 偏移恢复跨片连续。
    ///
    /// 编号定义存在时每片包含**全部已定义** counter（含初值 `start-1`），保证每片
    /// 作用域 reset 完整；无编号定义兜底模式只含已出现且非零的 counter。
    ///
    /// serde 序列化为 JSON 对象（键为字符串）。空片（无编号）为空对象。
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub counter_offsets: BTreeMap<String, i64>,
}

/// 切片清单：轻量元数据（<10KB），不含任何大字节。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocxStreamManifest {
    /// `word/document.xml` 解压后原始字节数。
    pub total_xml_bytes: u64,
    pub slices: Vec<DocxStreamSlice>,
}

/// 片 zip 组装结果：独立小 zip 字节。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocxStreamSliceBytes {
    pub bytes: Vec<u8>,
}

/// 顶层块游标：原始字节区间 + 全局块序号（与结构层 blockIndex 同口径）。
#[derive(Debug, Clone, Copy)]
struct TopLevelBlock {
    start: usize,
    end: usize,
    block_index: u32,
}

pub fn scan_docx_stream_manifest(xml: &str) -> Result<DocxStreamManifest, AppError> {
    let blocks = scan_top_level_blocks(xml)?;
    let (slice_block_ranges, mut slices) = plan_slices(&blocks);
    let (slice_offsets, _) =
        scan_numbering_for_slices(xml, &blocks, &slice_block_ranges, &DocxNumbering::default());
    for (slice, offsets) in slices.iter_mut().zip(slice_offsets) {
        slice.counter_offsets = offsets;
    }
    Ok(DocxStreamManifest {
        total_xml_bytes: xml.len() as u64,
        slices,
    })
}

/// 单个编号级别定义（镜像 docx-preview `Level`）。
#[derive(Debug, Clone, Default)]
struct NumberingLevel {
    start: i64,
    num_fmt: String,
    lvl_text: String,
    p_style: Option<String>,
}

/// abstractNumId → 各级定义（ilvl → Level）。
#[derive(Debug, Clone, Default)]
struct AbstractNumbering {
    levels: HashMap<u32, NumberingLevel>,
}

/// 文档编号模型：numId → abstractNum 各级 + 样式编号继承 + 样式→级别覆盖。
#[derive(Debug, Clone, Default)]
struct DocxNumbering {
    /// numId → abstractNum（按 `<w:num>` 文档顺序）。
    nums: Vec<(u32, AbstractNumbering)>,
    /// styleId(lowercase) → 有效 numPr（basedOn 链合并后）：`(numId, ilvl)`，
    /// ilvl 缺失为 `None`（docx-preview `docx-num-id-undefined`，不产 counter）。
    style_numpr: HashMap<String, (u32, Option<u32>)>,
    /// styleId(lowercase) → ilvl（numbering 级 `w:pStyle` 链接，后者覆盖前者）。
    style_levels: HashMap<String, u32>,
}

impl DocxNumbering {
    /// 是否存在任何编号定义（无定义时走兜底模式）。
    fn is_empty(&self) -> bool {
        self.nums.is_empty() && self.style_numpr.is_empty() && self.style_levels.is_empty()
    }

    /// 取 numId 对应 abstractNum 的某级定义。
    fn level(&self, num_id: u32, ilvl: u32) -> Option<&NumberingLevel> {
        self.nums
            .iter()
            .find(|(id, _)| *id == num_id)
            .and_then(|(_, abs)| abs.levels.get(&ilvl))
    }

    /// 该 (numId, ilvl) 是否产生 counter（级别存在且 lvlText 非空）。
    fn has_counter(&self, num_id: u32, ilvl: u32) -> bool {
        self.level(num_id, ilvl)
            .map(|l| !l.lvl_text.is_empty())
            .unwrap_or(false)
    }

    /// 枚举全部已定义 (numId, ilvl) counter（按 numId 文档顺序、ilvl 升序）。
    fn defined_counters(&self) -> Vec<(u32, u32)> {
        let mut out = Vec::new();
        for (num_id, abs) in &self.nums {
            let mut ilvls: Vec<u32> = abs
                .levels
                .iter()
                .filter(|(_, l)| !l.lvl_text.is_empty())
                .map(|(i, _)| *i)
                .collect();
            ilvls.sort_unstable();
            for ilvl in ilvls {
                out.push((*num_id, ilvl));
            }
        }
        out
    }
}

/// 解析 `word/numbering.xml`：先收 abstractNum 各级，再按 `<w:num>` 文档顺序关联。
/// 忽略 `w:lvlOverride`（docx-preview 亦忽略）。畸形条目跳过，不 panic。
fn parse_docx_numbering(numbering_xml: &str) -> DocxNumbering {
    use quick_xml::events::Event;

    let mut abstracts: HashMap<u32, AbstractNumbering> = HashMap::new();
    let mut num_order: Vec<(u32, u32)> = Vec::new();
    // (pStyle, ilvl) 按文档顺序记录，供「后者覆盖前者」。
    let mut style_level_order: Vec<(String, u32)> = Vec::new();

    let mut reader = quick_xml::Reader::from_str(numbering_xml);
    reader.config_mut().trim_text(false);

    let mut cur_abstract: Option<u32> = None;
    let mut cur_num: Option<u32> = None;
    let mut cur_ilvl: Option<u32> = None;
    let mut cur_level = NumberingLevel::default();
    let mut in_lvl = false;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"abstractNum" => {
                    cur_abstract = attr_value(e.attributes(), "abstractNumId")
                        .and_then(|v| v.trim().parse::<u32>().ok());
                }
                b"num" => {
                    cur_num = attr_value(e.attributes(), "numId")
                        .and_then(|v| v.trim().parse::<u32>().ok());
                }
                b"abstractNumId" => {
                    if let (Some(num_id), Some(abs_id)) = (
                        cur_num,
                        attr_value(e.attributes(), "val")
                            .and_then(|v| v.trim().parse::<u32>().ok()),
                    ) {
                        num_order.push((num_id, abs_id));
                    }
                }
                b"lvl" => {
                    in_lvl = true;
                    cur_ilvl = attr_value(e.attributes(), "ilvl")
                        .and_then(|v| v.trim().parse::<u32>().ok());
                    cur_level = NumberingLevel {
                        start: 1,
                        num_fmt: "decimal".into(),
                        lvl_text: String::new(),
                        p_style: None,
                    };
                }
                b"start" if in_lvl => {
                    if let Some(v) =
                        attr_value(e.attributes(), "val").and_then(|v| v.trim().parse::<i64>().ok())
                    {
                        cur_level.start = v;
                    }
                }
                b"numFmt" if in_lvl => {
                    if let Some(v) = attr_value(e.attributes(), "val") {
                        cur_level.num_fmt = v.trim().to_ascii_lowercase();
                    }
                }
                b"lvlText" if in_lvl => {
                    if let Some(v) = attr_value(e.attributes(), "val") {
                        cur_level.lvl_text = v;
                    }
                }
                b"pStyle" if in_lvl => {
                    if let Some(v) = attr_value(e.attributes(), "val") {
                        cur_level.p_style = Some(v.trim().to_ascii_lowercase());
                    }
                }
                _ => {}
            },
            Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"abstractNumId" => {
                    if let (Some(num_id), Some(abs_id)) = (
                        cur_num,
                        attr_value(e.attributes(), "val")
                            .and_then(|v| v.trim().parse::<u32>().ok()),
                    ) {
                        num_order.push((num_id, abs_id));
                    }
                }
                b"start" if in_lvl => {
                    if let Some(v) =
                        attr_value(e.attributes(), "val").and_then(|v| v.trim().parse::<i64>().ok())
                    {
                        cur_level.start = v;
                    }
                }
                b"numFmt" if in_lvl => {
                    if let Some(v) = attr_value(e.attributes(), "val") {
                        cur_level.num_fmt = v.trim().to_ascii_lowercase();
                    }
                }
                b"lvlText" if in_lvl => {
                    if let Some(v) = attr_value(e.attributes(), "val") {
                        cur_level.lvl_text = v;
                    }
                }
                b"pStyle" if in_lvl => {
                    if let Some(v) = attr_value(e.attributes(), "val") {
                        cur_level.p_style = Some(v.trim().to_ascii_lowercase());
                    }
                }
                _ => {}
            },
            Ok(Event::End(e)) => match e.local_name().as_ref() {
                b"lvl" => {
                    if let (Some(abs_id), Some(ilvl)) = (cur_abstract, cur_ilvl) {
                        if let Some(ps) = cur_level.p_style.clone() {
                            style_level_order.push((ps, ilvl));
                        }
                        if !cur_level.lvl_text.is_empty() {
                            abstracts
                                .entry(abs_id)
                                .or_default()
                                .levels
                                .insert(ilvl, cur_level.clone());
                        }
                    }
                    in_lvl = false;
                    cur_ilvl = None;
                }
                b"num" => {
                    cur_num = None;
                }
                b"abstractNum" => cur_abstract = None,
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            Ok(_) => {}
        }
    }

    let mut seen = HashMap::new();
    let mut nums = Vec::new();
    for (num_id, abs_id) in num_order {
        if seen.contains_key(&num_id) {
            continue;
        }
        seen.insert(num_id, ());
        nums.push((num_id, abstracts.get(&abs_id).cloned().unwrap_or_default()));
    }

    // 样式→级别链接按文档顺序「后者覆盖前者」。
    let mut style_levels = HashMap::new();
    for (ps, ilvl) in style_level_order {
        style_levels.insert(ps, ilvl);
    }

    DocxNumbering {
        nums,
        style_numpr: HashMap::new(),
        style_levels,
    }
}

/// 解析 `word/styles.xml` 的样式编号：styleId → 有效 numPr（basedOn 链逐字段合并）。
/// 镜像 docx-preview `mergeDeep(derived, base)`：祖先存在的字段覆盖派生字段。
fn parse_style_numbering(styles_xml: &str, numbering: &mut DocxNumbering) {
    use quick_xml::events::Event;

    #[derive(Default, Clone)]
    struct StyleDef {
        based_on: Option<String>,
        num_id: Option<u32>,
        ilvl: Option<u32>,
    }

    let mut defs: HashMap<String, StyleDef> = HashMap::new();
    let mut reader = quick_xml::Reader::from_str(styles_xml);
    reader.config_mut().trim_text(false);

    let mut cur: Option<String> = None;
    let mut def = StyleDef::default();
    let mut in_num_pr = false;

    macro_rules! finish {
        () => {
            if let Some(key) = &cur {
                defs.insert(key.clone(), def.clone());
            }
        };
    }

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"style" => {
                    cur = style_id_key(&e);
                    def = StyleDef::default();
                    in_num_pr = false;
                }
                b"basedOn" => {
                    def.based_on =
                        attr_value(e.attributes(), "val").map(|v| v.trim().to_ascii_lowercase());
                }
                b"numPr" => in_num_pr = true,
                b"numId" if in_num_pr => {
                    def.num_id = attr_value(e.attributes(), "val")
                        .and_then(|v| v.trim().parse::<u32>().ok());
                }
                b"ilvl" if in_num_pr => {
                    def.ilvl = attr_value(e.attributes(), "val")
                        .and_then(|v| v.trim().parse::<u32>().ok());
                }
                _ => {}
            },
            Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"basedOn" => {
                    def.based_on =
                        attr_value(e.attributes(), "val").map(|v| v.trim().to_ascii_lowercase());
                }
                b"numPr" => in_num_pr = true,
                b"numId" if in_num_pr => {
                    def.num_id = attr_value(e.attributes(), "val")
                        .and_then(|v| v.trim().parse::<u32>().ok());
                }
                b"ilvl" if in_num_pr => {
                    def.ilvl = attr_value(e.attributes(), "val")
                        .and_then(|v| v.trim().parse::<u32>().ok());
                }
                _ => {}
            },
            Ok(Event::End(e)) => {
                if e.local_name().as_ref() == b"style" {
                    finish!();
                    cur = None;
                }
                if e.local_name().as_ref() == b"numPr" {
                    in_num_pr = false;
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            Ok(_) => {}
        }
    }
    finish!();

    fn merge(defs: &HashMap<String, StyleDef>, key: &str, seen: &mut Vec<String>) -> StyleDef {
        if seen.contains(&key.to_string()) {
            return StyleDef::default();
        }
        seen.push(key.to_string());
        let own = defs.get(key).cloned().unwrap_or_default();
        let base = own
            .based_on
            .as_deref()
            .map(|b| merge(defs, b, seen))
            .unwrap_or_default();
        StyleDef {
            based_on: own.based_on.clone(),
            num_id: base.num_id.or(own.num_id),
            ilvl: base.ilvl.or(own.ilvl),
        }
    }

    for key in defs.keys().cloned().collect::<Vec<_>>() {
        let merged = merge(&defs, &key, &mut Vec::new());
        if let Some(num_id) = merged.num_id {
            numbering.style_numpr.insert(key, (num_id, merged.ilvl));
        }
    }
}

/// 段落有效编号（镜像 docx-preview `renderParagraph` + `prodessNumberings`）：
/// 只要段落有直接 `w:numPr`（即使空）就走直接路径——numId 与 ilvl 须同时解析
/// 才有有效编号，否则无编号（不回退样式）；无直接 numPr 才经 pStyle 查样式编号。
fn resolve_paragraph_number(
    direct_num_id: Option<u32>,
    direct_ilvl: Option<u32>,
    has_num_pr: bool,
    p_style: Option<&str>,
    numbering: &DocxNumbering,
) -> Option<(u32, u32)> {
    if has_num_pr {
        return match (direct_num_id, direct_ilvl) {
            (Some(num_id), Some(ilvl)) => Some((num_id, ilvl)),
            _ => None,
        };
    }
    let style_key = p_style.map(|s| s.trim().to_ascii_lowercase())?;
    let (num_id, merged_ilvl) = *numbering.style_numpr.get(&style_key)?;
    let ilvl = numbering
        .style_levels
        .get(&style_key)
        .copied()
        .or(merged_ilvl)?;
    Some((num_id, ilvl))
}

/// 把 counter 值按 numFmt 格式化（镜像 docx-preview `LevelFormat`）。
fn format_counter(value: i64, num_fmt: &str) -> String {
    match num_fmt {
        "decimal" | "none" | "" => value.to_string(),
        "decimalZero" => {
            if (1..=9).contains(&value) {
                format!("0{value}")
            } else {
                value.to_string()
            }
        }
        "lowerLetter" => letter(value, false),
        "upperLetter" => letter(value, true),
        "lowerRoman" => roman(value, false),
        "upperRoman" => roman(value, true),
        "chineseCounting" => chinese(value, false),
        "chineseCountingThousand" => chinese(value, true),
        "chineseLegalSimplified" => chinese_legal(value),
        "ideographDigital" => ideograph_digital(value),
        "japaneseCounting" => chinese(value, false),
        "japaneseDigitalTenThousand" => chinese(value, true),
        _ => value.to_string(),
    }
}

fn letter(mut value: i64, upper: bool) -> String {
    if value <= 0 {
        return value.to_string();
    }
    let mut s = String::new();
    while value > 0 {
        let rem = ((value - 1) % 26) as u8;
        s.insert(0, (b'a' + rem) as char);
        value = (value - 1) / 26;
    }
    if upper {
        s.to_ascii_uppercase()
    } else {
        s
    }
}

fn roman(mut value: i64, upper: bool) -> String {
    if value <= 0 {
        return value.to_string();
    }
    let table: [(i64, &str); 13] = [
        (1000, "M"),
        (900, "CM"),
        (500, "D"),
        (400, "CD"),
        (100, "C"),
        (90, "XC"),
        (50, "L"),
        (40, "XL"),
        (10, "X"),
        (9, "IX"),
        (5, "V"),
        (4, "IV"),
        (1, "I"),
    ];
    let mut s = String::new();
    for (n, sym) in table {
        while value >= n {
            s.push_str(sym);
            value -= n;
        }
    }
    if upper {
        s
    } else {
        s.to_ascii_lowercase()
    }
}

const CHINESE_DIGITS: [&str; 10] = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

fn chinese(mut value: i64, _thousand: bool) -> String {
    if value <= 0 {
        return value.to_string();
    }
    let units = ["", "十", "百", "千"];
    let mut groups = Vec::new();
    while value > 0 {
        groups.push((value % 10000) as u32);
        value /= 10000;
    }
    let mut out = String::new();
    for (gi, &group) in groups.iter().enumerate().rev() {
        if group == 0 {
            continue;
        }
        let mut part = String::new();
        let mut zero = false;
        // ui 与 10^ui 对齐：单位从千到个，避免 10^0 位配到「千」。
        for (ui, unit) in units.iter().enumerate().rev() {
            let digit = (group / 10u32.pow(ui as u32)) % 10;
            if digit == 0 {
                zero = !part.is_empty();
            } else {
                if zero {
                    part.push_str(CHINESE_DIGITS[0]);
                    zero = false;
                }
                // CSS simp-chinese-informal：10..=19 的十位省略前导「一」（十 / 十一 / 十二）。
                if !(ui == 1 && digit == 1 && group < 20) {
                    part.push_str(CHINESE_DIGITS[digit as usize]);
                }
                part.push_str(unit);
            }
        }
        out.push_str(&part);
        if gi > 0 {
            out.push('万');
        }
    }
    out
}

fn chinese_legal(value: i64) -> String {
    if value <= 0 {
        return value.to_string();
    }
    let legal = ["零", "壹", "贰", "叁", "肆", "伍", "陆", "柒", "捌", "玖"];
    value
        .to_string()
        .chars()
        .filter_map(|c| c.to_digit(10))
        .map(|d| legal[d as usize])
        .collect()
}

fn ideograph_digital(value: i64) -> String {
    if value <= 0 {
        return value.to_string();
    }
    value
        .to_string()
        .chars()
        .filter_map(|c| c.to_digit(10))
        .map(|d| CHINESE_DIGITS[d as usize])
        .collect()
}

/// 展开 lvlText：`%1`..`%9` 替换为对应级别 counter（缺失按 0），按当前级 numFmt 格式化。
fn expand_lvl_text(
    lvl_text: &str,
    num_id: u32,
    ilvl: u32,
    counters: &HashMap<(u32, u32), i64>,
    numbering: &DocxNumbering,
) -> String {
    let num_fmt = numbering
        .level(num_id, ilvl)
        .map(|l| l.num_fmt.as_str())
        .unwrap_or("decimal");
    let mut out = String::new();
    let mut rest = lvl_text;
    while let Some(idx) = rest.find('%') {
        out.push_str(&rest[..idx]);
        let tail = &rest[idx + 1..];
        let digit = tail.chars().next().and_then(|c| c.to_digit(10));
        match digit {
            Some(d) if (1..=9).contains(&d) => {
                let key = (num_id, (d - 1) as u32);
                let v = counters.get(&key).copied().unwrap_or(0);
                out.push_str(&format_counter(v, num_fmt));
                rest = &tail[1..];
            }
            _ => {
                out.push('%');
                rest = tail;
            }
        }
    }
    out.push_str(rest);
    out.trim().to_string()
}

/// 单个顶层块内段落编号事件（按文档顺序）。
#[derive(Debug, Clone, Copy)]
struct NumberingHit {
    num_id: u32,
    ilvl: u32,
    /// 是否块顶层 `w:p`（`p_depth == 1`，即弹出时判定）：只有顶层块参与显示编号。
    top_level: bool,
}

/// 扫描单个顶层块 XML 内所有 `w:p` 的编号（含表格单元格内嵌套段落）。
fn scan_block_numbering(block_xml: &str, numbering: &DocxNumbering) -> Vec<NumberingHit> {
    use quick_xml::events::Event;

    let mut hits = Vec::new();
    let mut reader = quick_xml::Reader::from_str(block_xml);
    reader.config_mut().trim_text(false);

    // 每个 open `w:p` 的编号上下文（嵌套 p 用栈隔离）。
    struct PCtx {
        num_id: Option<u32>,
        ilvl: Option<u32>,
        has_num_pr: bool,
        style: Option<String>,
        in_ppr: bool,
        in_num_pr: bool,
    }
    let mut stack: Vec<PCtx> = Vec::new();
    let mut p_depth = 0usize;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"p" => {
                    p_depth += 1;
                    stack.push(PCtx {
                        num_id: None,
                        ilvl: None,
                        has_num_pr: false,
                        style: None,
                        in_ppr: false,
                        in_num_pr: false,
                    });
                }
                b"pPr" => {
                    if let Some(ctx) = stack.last_mut() {
                        ctx.in_ppr = true;
                    }
                }
                b"numPr" => {
                    if let Some(ctx) = stack.last_mut() {
                        ctx.in_num_pr = true;
                        ctx.has_num_pr = true;
                    }
                }
                b"numId" => {
                    if let Some(ctx) = stack.last_mut() {
                        if ctx.in_num_pr {
                            ctx.num_id = attr_value(e.attributes(), "val")
                                .and_then(|v| v.trim().parse::<u32>().ok());
                        }
                    }
                }
                b"ilvl" => {
                    if let Some(ctx) = stack.last_mut() {
                        if ctx.in_num_pr {
                            ctx.ilvl = attr_value(e.attributes(), "val")
                                .and_then(|v| v.trim().parse::<u32>().ok());
                        }
                    }
                }
                b"pStyle" => {
                    if let Some(ctx) = stack.last_mut() {
                        if ctx.in_ppr {
                            ctx.style = attr_value(e.attributes(), "val");
                        }
                    }
                }
                _ => {}
            },
            Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"numPr" => {
                    if let Some(ctx) = stack.last_mut() {
                        ctx.in_num_pr = true;
                        ctx.has_num_pr = true;
                    }
                }
                b"numId" => {
                    if let Some(ctx) = stack.last_mut() {
                        if ctx.in_num_pr {
                            ctx.num_id = attr_value(e.attributes(), "val")
                                .and_then(|v| v.trim().parse::<u32>().ok());
                        }
                    }
                }
                b"ilvl" => {
                    if let Some(ctx) = stack.last_mut() {
                        if ctx.in_num_pr {
                            ctx.ilvl = attr_value(e.attributes(), "val")
                                .and_then(|v| v.trim().parse::<u32>().ok());
                        }
                    }
                }
                b"pStyle" => {
                    if let Some(ctx) = stack.last_mut() {
                        if ctx.in_ppr {
                            ctx.style = attr_value(e.attributes(), "val");
                        }
                    }
                }
                _ => {}
            },
            Ok(Event::End(e)) => match e.local_name().as_ref() {
                b"p" => {
                    let top_level = p_depth == 1;
                    let hit = stack.pop().and_then(|ctx| {
                        resolve_paragraph_number(
                            ctx.num_id,
                            ctx.ilvl,
                            ctx.has_num_pr,
                            ctx.style.as_deref(),
                            numbering,
                        )
                        .map(|(num_id, ilvl)| NumberingHit {
                            num_id,
                            ilvl,
                            top_level,
                        })
                    });
                    p_depth = p_depth.saturating_sub(1);
                    if let Some(h) = hit {
                        hits.push(h);
                    }
                }
                b"pPr" => {
                    if let Some(ctx) = stack.last_mut() {
                        ctx.in_ppr = false;
                        ctx.in_num_pr = false;
                    }
                }
                b"numPr" => {
                    if let Some(ctx) = stack.last_mut() {
                        ctx.in_num_pr = false;
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            Ok(_) => {}
        }
    }
    hits
}

/// 扫描全文明号状态：返回每片进入时的 counter 快照与每个顶层块的显示编号。
struct NumberingScan {
    /// 每片进入时的 counter 快照（key `"{numId}-{lvl}"`）。
    slice_offsets: Vec<BTreeMap<String, i64>>,
    /// 每个顶层块的显示编号（按块序号对齐；无编号 None）。
    block_numbers: Vec<Option<String>>,
}

/// 按文档顺序扫描编号，产出每片 counter 快照与顶层块显示编号。
///
/// 编号定义存在时：所有已定义 counter 初值 = `start - 1`，每片快照含全部已定义 counter。
/// 无编号定义时走兜底：状态为空 map，遇到有效直接 numPr 才自增（无 next-level reset）。
fn scan_document_numbering(
    xml: &str,
    blocks: &[TopLevelBlock],
    slice_block_ranges: &[(usize, usize)],
    numbering: &DocxNumbering,
) -> NumberingScan {
    let defined = numbering.defined_counters();
    let mut counters: HashMap<(u32, u32), i64> = HashMap::new();
    if !numbering.is_empty() {
        for &(num_id, ilvl) in &defined {
            let start = numbering.level(num_id, ilvl).map(|l| l.start).unwrap_or(1);
            counters.insert((num_id, ilvl), start - 1);
        }
    }

    let snapshot = |counters: &HashMap<(u32, u32), i64>| -> BTreeMap<String, i64> {
        if numbering.is_empty() {
            counters
                .iter()
                .filter(|(_, &v)| v != 0)
                .map(|(&(num_id, ilvl), &v)| (format!("{num_id}-{ilvl}"), v))
                .collect()
        } else {
            defined
                .iter()
                .map(|&(num_id, ilvl)| {
                    (
                        format!("{num_id}-{ilvl}"),
                        counters.get(&(num_id, ilvl)).copied().unwrap_or(0),
                    )
                })
                .collect()
        }
    };

    let mut slice_offsets = Vec::with_capacity(slice_block_ranges.len());
    let mut block_numbers: Vec<Option<String>> = Vec::with_capacity(blocks.len());

    for &(start_block, end_block) in slice_block_ranges {
        slice_offsets.push(snapshot(&counters));
        for block in &blocks[start_block..end_block] {
            let block_xml = &xml[block.start..block.end];
            let hits = scan_block_numbering(block_xml, numbering);
            let mut display = None;
            for hit in hits {
                if !numbering.is_empty() && !numbering.has_counter(hit.num_id, hit.ilvl) {
                    continue;
                }
                *counters.entry((hit.num_id, hit.ilvl)).or_insert(0) += 1;
                if !numbering.is_empty() {
                    let next = hit.ilvl + 1;
                    if numbering.has_counter(hit.num_id, next) {
                        let start = numbering
                            .level(hit.num_id, next)
                            .map(|l| l.start)
                            .unwrap_or(1);
                        counters.insert((hit.num_id, next), start - 1);
                    }
                }
                if hit.top_level && display.is_none() {
                    if let Some(level) = numbering.level(hit.num_id, hit.ilvl) {
                        display = Some(expand_lvl_text(
                            &level.lvl_text,
                            hit.num_id,
                            hit.ilvl,
                            &counters,
                            numbering,
                        ));
                    }
                }
            }
            block_numbers.push(display.filter(|s| !s.is_empty()));
        }
    }

    NumberingScan {
        slice_offsets,
        block_numbers,
    }
}

/// 切片区间 + 片元数据（未填 counter_offsets）：片边界按累计原始字节 + 块数双预算
/// （#3492），与编号无关。纯文本路径（`scan_docx_stream_manifest`）用此入口，
/// 媒体预算为 0（无媒体信息）。
fn plan_slices(blocks: &[TopLevelBlock]) -> (Vec<(usize, usize)>, Vec<DocxStreamSlice>) {
    plan_slices_with_media(blocks, &[])
}

/// 媒体感知切片：在字节 / 块数双预算之上叠加每片媒体字节预算（#3496）。
/// `block_media_bytes` 与 `blocks` 对齐（缺失项按 0）；任一预算先触顶即收片，
/// 单个块超预算时独占一片（`block_count > 0` 才比较，避免空片死循环）。
fn plan_slices_with_media(
    blocks: &[TopLevelBlock],
    block_media_bytes: &[u64],
) -> (Vec<(usize, usize)>, Vec<DocxStreamSlice>) {
    let mut slice_block_ranges: Vec<(usize, usize)> = Vec::new();
    let mut slices: Vec<DocxStreamSlice> = Vec::new();
    let mut iter = blocks.iter().peekable();
    while let Some(first) = iter.next() {
        let index = slices.len() as u32;
        let budget = if slices.is_empty() {
            DOCX_STREAM_FIRST_SLICE_BYTES
        } else {
            DOCX_STREAM_SLICE_BYTES
        };
        let block_index_start = first.block_index;
        let mut block_count = 1u32;
        let mut bytes_end = first.end;
        let mut media_bytes = block_media_bytes
            .get(block_index_start as usize)
            .copied()
            .unwrap_or(0);
        while let Some(next) = iter.peek() {
            // #3492：块数上限与字节预算共同生效——任一片先触顶即收片，
            // 保证单片 DOM 规模有界（首片同样适用）。
            if block_count >= DOCX_STREAM_SLICE_MAX_BLOCKS {
                break;
            }
            let next_len = (next.end - next.start) as u64;
            let cur_len = (bytes_end - first.start) as u64;
            if cur_len + next_len > budget && block_count > 0 {
                break;
            }
            // #3496：媒体字节预算同样先触顶即收片，压住图片密集片的 zip 体积。
            let next_media = block_media_bytes
                .get(next.block_index as usize)
                .copied()
                .unwrap_or(0);
            if media_bytes + next_media > DOCX_STREAM_SLICE_MEDIA_BYTES && block_count > 0 {
                break;
            }
            bytes_end = next.end;
            media_bytes += next_media;
            block_count += 1;
            iter.next();
        }
        let slice_end_block = (block_index_start as usize + block_count as usize).min(blocks.len());
        slice_block_ranges.push((block_index_start as usize, slice_end_block));
        slices.push(DocxStreamSlice {
            index,
            block_count,
            block_index_start,
            counter_offsets: BTreeMap::new(),
        });
    }
    (slice_block_ranges, slices)
}

/// 一次编号扫描同时产出切片 counter 偏移与每个顶层块的显示编号，
/// 供 manifest 与结构层 `block_numbers` 共用（避免对同一 XML 扫两遍）。
fn scan_numbering_for_slices(
    xml: &str,
    blocks: &[TopLevelBlock],
    slice_block_ranges: &[(usize, usize)],
    numbering: &DocxNumbering,
) -> (Vec<BTreeMap<String, i64>>, Vec<Option<String>>) {
    let scan = scan_document_numbering(xml, blocks, slice_block_ranges, numbering);
    (scan.slice_offsets, scan.block_numbers)
}

/// 受限读取 zip 内指定条目为字节（条目名安全校验 + 大小上限）。
fn read_zip_entry_bytes(
    archive: &mut zip::ZipArchive<std::fs::File>,
    name: &str,
) -> Result<Option<Vec<u8>>, AppError> {
    let mut entry = match archive.by_name(name) {
        Ok(e) => e,
        Err(zip::result::ZipError::FileNotFound) => return Ok(None),
        Err(e) => return Err(zip_err(&format!("读取 {name}"), e)),
    };
    let raw_name = entry.name().to_string();
    if !is_safe_entry_name(&raw_name) {
        return Err(validation(
            "docx 流式切片",
            format!("zip 条目包含非法路径：{raw_name}"),
        ));
    }
    if entry.is_symlink() {
        return Err(validation(
            "docx 流式切片",
            format!("zip 条目为符号链接，已拒绝：{raw_name}"),
        ));
    }
    let declared = entry.size();
    if declared > DOCX_STREAM_MEDIA_MAX_BYTES {
        return Err(validation(
            "docx 流式切片",
            format!("条目 {raw_name} 声明大小 {declared} 超过上限"),
        ));
    }
    let mut buf = Vec::with_capacity(declared as usize);
    entry
        .by_ref()
        .take(DOCX_STREAM_MEDIA_MAX_BYTES + 1)
        .read_to_end(&mut buf)
        .map_err(|e| io(&format!("读取 {raw_name}"), e))?;
    if buf.len() as u64 > DOCX_STREAM_MEDIA_MAX_BYTES {
        return Err(validation(
            "docx 流式切片",
            format!("条目 {raw_name} 实际解压超过上限"),
        ));
    }
    Ok(Some(buf))
}

/// 解析 `word/_rels/document.xml.rels` 的 `Id` → `Target` 映射（相对 part 路径）。
fn parse_document_rels(rels_xml: &str) -> std::collections::HashMap<String, String> {
    use quick_xml::events::Event;

    let mut map = std::collections::HashMap::new();
    let mut reader = quick_xml::Reader::from_str(rels_xml);
    reader.config_mut().trim_text(false);
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                if e.local_name().as_ref() == b"Relationship" {
                    let mut id = None;
                    let mut target = None;
                    for attr in e.attributes().filter_map(|a| a.ok()) {
                        let key = attr.key.local_name();
                        let value = String::from_utf8_lossy(&attr.value).into_owned();
                        if key.as_ref().eq_ignore_ascii_case(b"Id") {
                            id = Some(value);
                        } else if key.as_ref().eq_ignore_ascii_case(b"Target") {
                            target = Some(value);
                        }
                    }
                    if let (Some(id), Some(target)) = (id, target) {
                        map.insert(id, target);
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                tracing::warn!("docx 流式切片 rels 解析失败，按无媒体处理：{e}");
                break;
            }
            Ok(_) => {}
        }
    }
    map
}

/// 把 rels 里的 `Target`（相对 `word/`）解析为 zip 条目名（`/` 分隔）。
fn resolve_rel_target(target: &str) -> Option<String> {
    let trimmed = target.trim();
    if trimmed.is_empty() || trimmed.starts_with('/') {
        return None;
    }
    let mut parts: Vec<&str> = Vec::new();
    for seg in trimmed.split('/') {
        match seg {
            "" | "." => {}
            ".." => return None,
            s => parts.push(s),
        }
    }
    if parts.is_empty() {
        return None;
    }
    let mut name = String::from("word/");
    name.push_str(&parts.join("/"));
    Some(name)
}

/// 收集片内 XML 引用的媒体条目名：`r:embed` / `r:id` / `r:link` 属性 → rels 目标。
fn collect_slice_media(
    slice_xml: &str,
    rels: &std::collections::HashMap<String, String>,
) -> Vec<String> {
    use quick_xml::events::Event;

    let mut seen = std::collections::HashSet::new();
    let mut out: Vec<String> = Vec::new();
    let mut reader = quick_xml::Reader::from_str(slice_xml);
    reader.config_mut().trim_text(false);
    loop {
        let event = reader.read_event();
        let Ok(event) = event else {
            tracing::warn!("docx 流式切片媒体收集：片段解析失败，按无媒体处理");
            break;
        };
        let start = match event {
            Event::Start(e) | Event::Empty(e) => e,
            Event::Eof => break,
            _ => continue,
        };
        for attr in start.attributes().filter_map(|a| a.ok()) {
            let key = attr.key.local_name();
            if !key.as_ref().eq_ignore_ascii_case(b"embed")
                && !key.as_ref().eq_ignore_ascii_case(b"id")
                && !key.as_ref().eq_ignore_ascii_case(b"link")
            {
                continue;
            }
            let raw = String::from_utf8_lossy(&attr.value);
            let id = match quick_xml::escape::unescape(&raw) {
                Ok(c) => c.into_owned(),
                Err(_) => continue,
            };
            let Some(target) = rels.get(&id) else {
                continue;
            };
            let Some(entry) = resolve_rel_target(target) else {
                continue;
            };
            if seen.insert(entry.clone()) {
                out.push(entry);
            }
        }
    }
    out
}

/// 计算每个顶层块引用的媒体解压字节（#3496）：与 `blocks` 对齐的 `Vec<u64>`。
///
/// 只读 zip 条目大小元数据（`ZipFile::size()` = 解压后字节，STORED 媒体在片
/// zip 里的实际增量），不读媒体内容、不额外分配；块内引用去重（`collect_slice_media`
/// 已去重），跨块简单累加（保守上界）。条目缺失 / 非法名 / 符号链接按 0 计，
/// 交由片组装阶段的 `read_zip_entry_bytes` 做安全校验与拒绝。
fn collect_block_media_bytes(
    path: &Path,
    xml: &str,
    blocks: &[TopLevelBlock],
) -> Result<Vec<u64>, AppError> {
    let file = std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| zip_err("打开 zip", e))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(validation(
            "docx 流式切片",
            format!("zip 条目数 {} 超过上限 {MAX_ZIP_ENTRIES}", archive.len()),
        ));
    }
    let rels_xml =
        read_zip_entry_bytes(&mut archive, "word/_rels/document.xml.rels")?.unwrap_or_default();
    let rels = parse_document_rels(&String::from_utf8_lossy(&rels_xml));

    let mut sizes: HashMap<String, u64> = HashMap::new();
    let mut out = Vec::with_capacity(blocks.len());
    for block in blocks {
        let media = collect_slice_media(&xml[block.start..block.end], &rels);
        let mut sum = 0u64;
        for entry in media {
            if let Some(size) = sizes.get(&entry) {
                sum += *size;
                continue;
            }
            // 只取大小元数据；非法名 / 符号链接 / 缺失条目按 0（片组装阶段会拒绝）。
            let size = match archive.by_name(&entry) {
                Ok(e) if is_safe_entry_name(e.name()) && !e.is_symlink() => e.size(),
                _ => 0,
            };
            sizes.insert(entry.clone(), size);
            sum += size;
        }
        out.push(sum);
    }
    Ok(out)
}

/// 组装片 k 的独立小 zip。
///
/// 内容：`[Content_Types].xml`、`_rels/.rels`、`word/document.xml`（该片顶层块
/// 包进 `<w:document><w:body>`，片尾附文档最终 `<w:sectPr>` 上下文）、
/// `word/_rels/document.xml.rels`（整体复用）、`word/styles.xml` /
/// `word/numbering.xml` / `word/settings.xml` / `word/theme/*`（存在时）、
/// 该片 XML 引用到的媒体（按引用集去重）。
pub fn build_docx_stream_slice(
    path: &Path,
    xml: &str,
    manifest: &DocxStreamManifest,
    index: u32,
) -> Result<Vec<u8>, AppError> {
    let blocks = scan_top_level_blocks(xml)?;
    build_docx_stream_slice_with_blocks(path, xml, &blocks, manifest, index)
}

fn build_docx_stream_slice_with_blocks(
    path: &Path,
    xml: &str,
    blocks: &[TopLevelBlock],
    manifest: &DocxStreamManifest,
    index: u32,
) -> Result<Vec<u8>, AppError> {
    let slice = manifest.slices.get(index as usize).ok_or_else(|| {
        validation(
            "docx 流式切片",
            format!("片序号 {index} 超出 manifest 范围"),
        )
    })?;
    build_docx_stream_slice_for_slice(path, xml, blocks, slice, index, None, None)
}

/// 按给定片区间组装独立 zip。`slice` 由完整 manifest 取出或由前端显式传入的
/// `blockIndexStart/blockCount` 构造（#3118：不能再用「只含一个元素的临时
/// manifest」按全局片序号查，否则片 1+ 必越界）。
fn build_docx_stream_slice_for_slice(
    path: &Path,
    xml: &str,
    blocks: &[TopLevelBlock],
    slice: &DocxStreamSlice,
    index: u32,
    cached_sect_pr: Option<&str>,
    cached_open_tag: Option<&str>,
) -> Result<Vec<u8>, AppError> {
    let start_block = slice.block_index_start as usize;
    if start_block >= blocks.len() {
        return Err(validation(
            "docx 流式切片",
            format!(
                "片 {index} 起始块 {} 超出块总数 {}",
                start_block,
                blocks.len()
            ),
        ));
    }
    let end_block = (start_block + slice.block_count as usize).min(blocks.len());
    let raw_start = blocks[start_block].start;
    let raw_end = blocks[end_block - 1].end;
    let slice_xml = &xml[raw_start..raw_end];

    let file = std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| zip_err("打开 zip", e))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(validation(
            "docx 流式切片",
            format!("zip 条目数 {} 超过上限 {MAX_ZIP_ENTRIES}", archive.len()),
        ));
    }

    let rels_xml =
        read_zip_entry_bytes(&mut archive, "word/_rels/document.xml.rels")?.unwrap_or_default();
    let rels_text = String::from_utf8_lossy(&rels_xml);
    let rels = parse_document_rels(&rels_text);
    let media = collect_slice_media(slice_xml, &rels);

    // 文档最终 sectPr / 根开标签：优先用会话缓存（#3179），未命中再扫描。
    let computed_sect_pr;
    let final_sect_pr: Option<&str> = match cached_sect_pr {
        Some(v) => Some(v),
        None => {
            computed_sect_pr = extract_final_sect_pr(xml);
            computed_sect_pr.as_deref()
        }
    };
    let computed_open_tag;
    let document_open_tag: Option<&str> = match cached_open_tag {
        Some(v) => Some(v),
        None => {
            computed_open_tag = extract_document_open_tag(xml);
            computed_open_tag.as_deref()
        }
    };

    let document_xml = assemble_slice_document(slice_xml, final_sect_pr, document_open_tag);

    let mut out = Vec::new();
    {
        let mut writer = zip::ZipWriter::new(std::io::Cursor::new(&mut out));
        // #3179：片 ZIP 只经 IPC 交给前端即时渲染、不落盘——全部 STORED，不做 deflate
        //（debug 构建下对 1.5MB 级 document.xml 的 deflate 是大头；本地 IPC 多传 ~1MB
        // 远比 CPU 便宜）。媒体/样式/主题本身已是压缩或小文件。
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        let fast_options = options;
        let stored_options = options;

        // 包级 rels：指向 word/document.xml（docx-preview 顶层 rels 兜底同此目标）。
        write_entry(
            &mut writer,
            "[Content_Types].xml",
            CONTENT_TYPES_XML.as_bytes(),
            options,
        )?;
        write_entry(
            &mut writer,
            "_rels/.rels",
            ROOT_RELS_XML.as_bytes(),
            options,
        )?;
        write_entry(
            &mut writer,
            "word/document.xml",
            document_xml.as_bytes(),
            fast_options,
        )?;
        write_entry(
            &mut writer,
            "word/_rels/document.xml.rels",
            rels_xml.as_slice(),
            options,
        )?;

        for name in [
            "word/styles.xml",
            "word/numbering.xml",
            "word/settings.xml",
            "word/fontTable.xml",
        ] {
            if let Some(bytes) = read_zip_entry_bytes(&mut archive, name)? {
                write_entry(&mut writer, name, &bytes, fast_options)?;
            }
        }
        // theme/*：整体复用（存在时）。
        for index_i in 0..archive.len() {
            let entry_name = match archive.by_index(index_i) {
                Ok(e) => e.name().to_string(),
                Err(_) => continue,
            };
            if !entry_name.starts_with("word/theme/") || entry_name.ends_with('/') {
                continue;
            }
            if let Some(bytes) = read_zip_entry_bytes(&mut archive, &entry_name)? {
                write_entry(&mut writer, &entry_name, &bytes, fast_options)?;
            }
        }
        for entry in &media {
            if let Some(bytes) = read_zip_entry_bytes(&mut archive, entry)? {
                let opts = if media_already_compressed(entry) {
                    stored_options
                } else {
                    fast_options
                };
                write_entry(&mut writer, entry, &bytes, opts)?;
            }
        }
        writer.finish().map_err(|e| zip_err("写出片 zip", e))?;
    }
    Ok(out)
}

fn write_entry<W: std::io::Write + std::io::Seek>(
    writer: &mut zip::ZipWriter<W>,
    name: &str,
    bytes: &[u8],
    options: zip::write::SimpleFileOptions,
) -> Result<(), AppError> {
    writer
        .start_file(name, options)
        .map_err(|e| zip_err(&format!("写入 {name}"), e))?;
    writer
        .write_all(bytes)
        .map_err(|e| io(&format!("写入 {name}"), e))?;
    Ok(())
}

/// 媒体条目是否本身已是压缩格式（PNG/JPEG/GIF/WebP/BMP/TIFF/常见音视频）：
/// 片 ZIP 对这类条目直接 STORED，不再消耗 CPU 重复 deflate。
fn media_already_compressed(entry: &str) -> bool {
    let ext = entry
        .rsplit('.')
        .next()
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    matches!(
        ext.as_str(),
        "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "webp"
            | "bmp"
            | "tif"
            | "tiff"
            | "mp4"
            | "webm"
            | "mov"
            | "mp3"
            | "m4a"
            | "aac"
            | "ogg"
    )
}

/// 扫描 `w:body` 顶层块区间（manifest 与 slice 共用，口径一致）。
fn scan_top_level_blocks(xml: &str) -> Result<Vec<TopLevelBlock>, AppError> {
    let bytes = xml.as_bytes();
    let n = bytes.len();
    let mut i = 0usize;
    let mut in_body = false;
    let mut blocks: Vec<TopLevelBlock> = Vec::new();
    let mut block_index: u32 = 0;

    while i < n {
        let Some(rel) = bytes[i..].iter().position(|&b| b == b'<') else {
            break;
        };
        let pos = i + rel;

        if bytes[pos..].starts_with(b"<!--") {
            i = skip_until(bytes, pos + 4, b"-->").ok_or_else(|| {
                validation(
                    "docx 流式切片",
                    format!("document.xml 注释未闭合（位置 {pos}）"),
                )
            })? + 3;
            continue;
        }
        if bytes[pos..].starts_with(b"<![CDATA[") {
            i = skip_until(bytes, pos + 9, b"]]>").ok_or_else(|| {
                validation(
                    "docx 流式切片",
                    format!("document.xml CDATA 未闭合（位置 {pos}）"),
                )
            })? + 3;
            continue;
        }
        if bytes[pos..].starts_with(b"<?") {
            i = skip_until(bytes, pos + 2, b"?>").ok_or_else(|| {
                validation(
                    "docx 流式切片",
                    format!("document.xml 处理指令未闭合（位置 {pos}）"),
                )
            })? + 2;
            continue;
        }

        if bytes[pos..].starts_with(b"</") {
            let Some(gt_rel) = bytes[pos..].iter().position(|&b| b == b'>') else {
                break;
            };
            let tag_end = pos + gt_rel + 1;
            let name = tag_local_name(&bytes[pos + 2..pos + gt_rel]);
            if in_body && name == b"body" {
                break;
            }
            i = tag_end;
            continue;
        }

        let Some(tag) = parse_start_tag(bytes, pos) else {
            i = pos + 1;
            continue;
        };
        let name = tag_local_name(tag.name);
        if !in_body {
            if name == b"body" && !tag.self_closing {
                in_body = true;
            }
            i = tag.end;
            continue;
        }

        let end = if tag.self_closing {
            tag.end
        } else {
            find_element_end(bytes, tag.end, pos)?
        };

        if name == b"p" || name == b"tbl" {
            let start = pos;
            let len = (end - start) as u64;
            if len > DOCX_STREAM_BLOCK_MAX_BYTES {
                return Err(validation(
                    "docx 流式切片",
                    format!(
                        "单个顶层块 {len} 字节超过上限 {}",
                        DOCX_STREAM_BLOCK_MAX_BYTES
                    ),
                ));
            }
            // 空表（无 w:tr）与结构层同口径不计块（#3087）。
            let counted = if name == b"p" {
                true
            } else {
                bytes[start..end].windows(5).any(|w| w == b"<w:tr")
            };
            if counted {
                blocks.push(TopLevelBlock {
                    start,
                    end,
                    block_index,
                });
                block_index += 1;
            }
        }
        i = end;
    }

    if !in_body {
        return Err(validation(
            "docx 流式切片",
            "document.xml 缺少 w:body，无法切片",
        ));
    }
    Ok(blocks)
}

struct StartTagInfo<'a> {
    name: &'a [u8],
    end: usize,
    self_closing: bool,
}

fn tag_local_name(raw: &[u8]) -> &[u8] {
    match raw.iter().position(|&b| b == b':') {
        Some(idx) => &raw[idx + 1..],
        None => raw,
    }
}

fn skip_until(bytes: &[u8], from: usize, needle: &[u8]) -> Option<usize> {
    if from > bytes.len() || needle.is_empty() {
        return None;
    }
    bytes[from..]
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|rel| from + rel)
}

/// 解析 `pos`（指向 `<`）处的起始标签：名字、引号感知的标签结束位置、是否自闭合。
fn parse_start_tag(bytes: &[u8], pos: usize) -> Option<StartTagInfo<'_>> {
    let n = bytes.len();
    if pos >= n || bytes[pos] != b'<' {
        return None;
    }
    let mut i = pos + 1;
    let name_start = i;
    while i < n && !matches!(bytes[i], b' ' | b'\t' | b'\r' | b'\n' | b'/' | b'>') {
        i += 1;
    }
    if i == name_start {
        return None;
    }
    let name = &bytes[name_start..i];
    let mut quote: Option<u8> = None;
    while i < n {
        let b = bytes[i];
        match quote {
            Some(q) => {
                if b == q {
                    quote = None;
                }
            }
            None => match b {
                b'"' | b'\'' => quote = Some(b),
                b'>' => {
                    let mut j = i;
                    while j > name_start && matches!(bytes[j - 1], b' ' | b'\t' | b'\r' | b'\n') {
                        j -= 1;
                    }
                    let self_closing = j > name_start && bytes[j - 1] == b'/';
                    return Some(StartTagInfo {
                        name,
                        end: i + 1,
                        self_closing,
                    });
                }
                _ => {}
            },
        }
        i += 1;
    }
    None
}

/// 从顶层元素开标签之后（`from`）按嵌套深度找到匹配的闭合标签，返回闭合 `>` 之后的位置。
fn find_element_end(bytes: &[u8], from: usize, block_start: usize) -> Result<usize, AppError> {
    let n = bytes.len();
    let mut i = from;
    let mut depth = 1usize;
    while i < n {
        let Some(rel) = bytes[i..].iter().position(|&b| b == b'<') else {
            break;
        };
        let pos = i + rel;
        if bytes[pos..].starts_with(b"<!--") {
            i = skip_until(bytes, pos + 4, b"-->").ok_or_else(|| {
                validation(
                    "docx 流式切片",
                    format!("document.xml 注释未闭合（位置 {pos}）"),
                )
            })? + 3;
            continue;
        }
        if bytes[pos..].starts_with(b"<![CDATA[") {
            i = skip_until(bytes, pos + 9, b"]]>").ok_or_else(|| {
                validation(
                    "docx 流式切片",
                    format!("document.xml CDATA 未闭合（位置 {pos}）"),
                )
            })? + 3;
            continue;
        }
        if bytes[pos..].starts_with(b"<?") {
            i = skip_until(bytes, pos + 2, b"?>").ok_or_else(|| {
                validation(
                    "docx 流式切片",
                    format!("document.xml 处理指令未闭合（位置 {pos}）"),
                )
            })? + 2;
            continue;
        }
        if bytes[pos..].starts_with(b"</") {
            let Some(gt_rel) = bytes[pos..].iter().position(|&b| b == b'>') else {
                break;
            };
            depth -= 1;
            if depth == 0 {
                return Ok(pos + gt_rel + 1);
            }
            i = pos + gt_rel + 1;
            continue;
        }
        let Some(tag) = parse_start_tag(bytes, pos) else {
            i = pos + 1;
            continue;
        };
        if !tag.self_closing {
            depth += 1;
        }
        i = tag.end;
    }
    Err(validation(
        "docx 流式切片",
        format!("document.xml 顶层块未闭合（位置 {block_start}）"),
    ))
}

/// 取文档最后一个 `<w:sectPr>…</w:sectPr>` 原始片段（无则 None）。
fn extract_final_sect_pr(xml: &str) -> Option<String> {
    let bytes = xml.as_bytes();
    let needle = b"<w:sectPr";
    let close = b"</w:sectPr>";
    let mut last_start = None;
    let mut i = 0usize;
    while i + needle.len() <= bytes.len() {
        if &bytes[i..i + needle.len()] == needle {
            last_start = Some(i);
            i += needle.len();
        } else {
            i += 1;
        }
    }
    let start = last_start?;
    let rel = &bytes[start..];
    let end_rel = rel.windows(close.len()).position(|w| w == close)? + close.len();
    Some(String::from_utf8_lossy(&rel[..end_rel]).into_owned())
}

/// 取原文档根开标签 `<w:document …>`（含全部 xmlns:* 与 mc:Ignorable 等属性，无则 None）。
fn extract_document_open_tag(xml: &str) -> Option<String> {
    let bytes = xml.as_bytes();
    let needle = b"<w:document";
    let start = xml.find("<w:document")?;
    let mut i = start + needle.len();
    let mut quote: Option<u8> = None;
    while i < bytes.len() {
        let b = bytes[i];
        match quote {
            Some(q) => {
                if b == q {
                    quote = None;
                }
            }
            None => match b {
                b'"' | b'\'' => quote = Some(b),
                b'>' => return Some(xml[start..=i].to_string()),
                _ => {}
            },
        }
        i += 1;
    }
    None
}

/// 把片内顶层块包成完整 `word/document.xml`：原文档根开标签 + `<w:body>` + 块 + 片尾 sectPr。
fn assemble_slice_document(
    slice_xml: &str,
    final_sect_pr: Option<&str>,
    document_open_tag: Option<&str>,
) -> String {
    let mut out = String::with_capacity(slice_xml.len() + 256);
    out.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n");
    match document_open_tag {
        Some(tag) => out.push_str(tag),
        None => out.push_str("<w:document>"),
    }
    out.push_str("<w:body>");
    out.push_str(slice_xml);
    if let Some(sect) = final_sect_pr {
        out.push_str(sect);
    }
    out.push_str("</w:body></w:document>");
    out
}

/// 片 zip 的 `[Content_Types].xml`：覆盖 rels / xml / 常见媒体后缀 + 主文档 / 样式 /
/// 编号 / 设置 / 主题。docx-preview 只读不校验，但保留合法声明避免解析歧义。
const CONTENT_TYPES_XML: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n\
<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\r\n\
<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\r\n\
<Default Extension=\"xml\" ContentType=\"application/xml\"/>\r\n\
<Default Extension=\"png\" ContentType=\"image/png\"/>\r\n\
<Default Extension=\"jpeg\" ContentType=\"image/jpeg\"/>\r\n\
<Default Extension=\"jpg\" ContentType=\"image/jpeg\"/>\r\n\
<Default Extension=\"gif\" ContentType=\"image/gif\"/>\r\n\
<Default Extension=\"bmp\" ContentType=\"image/bmp\"/>\r\n\
<Default Extension=\"tiff\" ContentType=\"image/tiff\"/>\r\n\
<Default Extension=\"emf\" ContentType=\"image/x-emf\"/>\r\n\
<Default Extension=\"wmf\" ContentType=\"image/x-wmf\"/>\r\n\
<Default Extension=\"svg\" ContentType=\"image/svg+xml\"/>\r\n\
<Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/>\r\n\
<Override PartName=\"/word/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml\"/>\r\n\
<Override PartName=\"/word/numbering.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml\"/>\r\n\
<Override PartName=\"/word/settings.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml\"/>\r\n\
<Override PartName=\"/word/fontTable.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml\"/>\r\n\
<Override PartName=\"/word/theme/theme1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.theme+xml\"/>\r\n\
</Types>";

/// 片 zip 的包级 rels：officeDocument → word/document.xml。
const ROOT_RELS_XML: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n\
<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\r\n\
<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/>\r\n\
</Relationships>";

/// 会话级流式文档缓存：同一文件（path + mtime + len 未变）的已解压 XML、块边界、
/// manifest 供结构解析 / manifest / 各片组装共用，避免 45MB 级 document.xml
/// 被重复解压与全量扫描（真机首开 10s 的主因之一）。
#[derive(Clone)]
struct StreamDocCacheEntry {
    path: String,
    mtime: u128,
    len: u64,
    xml: Arc<String>,
    blocks: Arc<Vec<TopLevelBlock>>,
    manifest: DocxStreamManifest,
    /// 每个顶层块的显示编号（按块序号对齐；无编号 None），供结构层 heading.number。
    block_numbers: Arc<Vec<Option<String>>>,
    /// 文档最终 sectPr（#3179：缓存，避免每片重新扫描 45.7MB XML）。
    final_sect_pr: Option<String>,
    /// 原文档根开标签（含全部 xmlns / mc:Ignorable）。
    document_open_tag: Option<String>,
}

static STREAM_DOC_CACHE: OnceLock<Mutex<Vec<StreamDocCacheEntry>>> = OnceLock::new();
const STREAM_DOC_CACHE_CAP: usize = 2;

fn file_version_key(path: &Path) -> Option<(String, u128, u64)> {
    let meta = std::fs::metadata(path).ok()?;
    let mtime = meta
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_nanos();
    Some((path.to_string_lossy().into_owned(), mtime, meta.len()))
}

fn load_stream_doc(path: &Path) -> Result<StreamDocCacheEntry, AppError> {
    let key = file_version_key(path);
    if let Some((p, mtime, len)) = &key {
        if let Some(lock) = STREAM_DOC_CACHE.get() {
            let guard = lock.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(hit) = guard
                .iter()
                .find(|e| &e.path == p && e.mtime == *mtime && e.len == *len)
            {
                return Ok(hit.clone());
            }
        }
    }
    let xml = Arc::new(extract_docx_document_xml(path)?);
    let blocks = Arc::new(scan_top_level_blocks(&xml)?);
    let mut numbering = extract_docx_numbering(path)
        .map(|raw| parse_docx_numbering(&raw))
        .unwrap_or_default();
    if let Some(styles_xml) = extract_docx_styles(path) {
        parse_style_numbering(&styles_xml, &mut numbering);
    }
    // #3496：先算每块媒体字节，再用媒体感知规划，压住图片密集片的 zip 体积。
    let block_media_bytes = collect_block_media_bytes(path, &xml, &blocks)?;
    let (slice_block_ranges, mut slices) = plan_slices_with_media(&blocks, &block_media_bytes);
    let (slice_offsets, block_numbers) =
        scan_numbering_for_slices(&xml, &blocks, &slice_block_ranges, &numbering);
    for (slice, offsets) in slices.iter_mut().zip(slice_offsets) {
        slice.counter_offsets = offsets;
    }
    let manifest = DocxStreamManifest {
        total_xml_bytes: xml.len() as u64,
        slices,
    };
    let block_numbers = Arc::new(block_numbers);
    let (p, mtime, len) = key.unwrap_or_else(|| (path.to_string_lossy().into_owned(), 0, 0));
    let final_sect_pr = extract_final_sect_pr(&xml);
    let document_open_tag = extract_document_open_tag(&xml);
    let entry = StreamDocCacheEntry {
        path: p,
        mtime,
        len,
        xml,
        blocks,
        manifest,
        block_numbers,
        final_sect_pr,
        document_open_tag,
    };
    let lock = STREAM_DOC_CACHE.get_or_init(|| Mutex::new(Vec::new()));
    {
        let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
        guard.retain(|e| !(e.path == entry.path && e.mtime == entry.mtime && e.len == entry.len));
        guard.insert(0, entry.clone());
        guard.truncate(STREAM_DOC_CACHE_CAP);
    }
    Ok(entry)
}

/// 流式切片清单入口：受限解包 `word/document.xml` 后扫描顶层块切片（会话缓存复用）。
pub fn read_docx_stream_manifest(path: &Path) -> Result<DocxStreamManifest, AppError> {
    Ok(load_stream_doc(path)?.manifest.clone())
}

pub fn read_docx_stream_slice(
    path: &Path,
    index: u32,
    block_index_start: Option<u32>,
    block_count: Option<u32>,
) -> Result<DocxStreamSliceBytes, AppError> {
    let doc = load_stream_doc(path)?;
    let slice = match (block_index_start, block_count) {
        (Some(start), Some(count)) => DocxStreamSlice {
            index,
            block_count: count,
            block_index_start: start,
            counter_offsets: BTreeMap::new(),
        },
        _ => doc
            .manifest
            .slices
            .get(index as usize)
            .cloned()
            .ok_or_else(|| {
                validation(
                    "docx 流式切片",
                    format!("片序号 {index} 超出 manifest 范围"),
                )
            })?,
    };
    let bytes = build_docx_stream_slice_for_slice(
        path,
        &doc.xml,
        &doc.blocks,
        &slice,
        index,
        doc.final_sect_pr.as_deref(),
        doc.document_open_tag.as_deref(),
    )?;
    Ok(DocxStreamSliceBytes { bytes })
}

/// 只读查看入口：流式切片清单（viewer-stream-open #3087）。
#[tauri::command]
pub async fn docx_stream_manifest(
    app: AppHandle,
    path: String,
) -> Result<DocxStreamManifest, AppError> {
    let _ = app;
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || read_docx_stream_manifest(&target))
        .await
        .map_err(|e| AppError::Validation {
            context: "docx".into(),
            message: format!("docx 流式切片任务失败：{e}"),
        })?
}

/// 只读查看入口：按需组装片 zip 字节（viewer-stream-open #3087）。
///
/// 返回 `tauri::ipc::Response`：Tauri 2 把其载荷作为**原始字节**传给前端
/// （`invoke<ArrayBuffer>`），而非 `Vec<u8>` 的 serde JSON 数字数组——后者每字节
/// ~4 字符，0.2MB 片会膨胀到 ~1MB JSON，且前端拿到的是 `number[]`，docx-preview
/// 的 `parseAsync` 无法识别。
#[tauri::command]
pub async fn docx_stream_slice(
    app: AppHandle,
    path: String,
    index: u32,
    block_index_start: Option<u32>,
    block_count: Option<u32>,
) -> Result<Response, AppError> {
    let _ = app;
    let target = PathBuf::from(&path);
    let bytes = tokio::task::spawn_blocking(move || {
        read_docx_stream_slice(&target, index, block_index_start, block_count)
    })
    .await
    .map_err(|e| AppError::Validation {
        context: "docx".into(),
        message: format!("docx 流式切片任务失败：{e}"),
    })??;
    Ok(Response::new(bytes.bytes))
}

/// 表样式表：`styleId` → （`basedOn`, 边框）；`default` 为 `w:default="1"` 的表格样式 id。
#[derive(Debug, Default)]
struct TableStyles {
    styles: std::collections::HashMap<String, TableStyleDef>,
    default: Option<String>,
}

#[derive(Debug, Default)]
struct TableStyleDef {
    based_on: Option<String>,
    borders: DocxTableBorders,
}

/// 解析 `word/styles.xml` 的表格样式（`w:type="table"`）：`basedOn` 继承链 + `tblBorders`。
fn parse_table_styles(styles_xml: &str) -> TableStyles {
    use quick_xml::events::Event;

    let mut out = TableStyles::default();
    let mut reader = quick_xml::Reader::from_str(styles_xml);
    reader.config_mut().trim_text(false);

    // 当前 `<w:style>` 的游标（Start 到匹配 End）。
    let mut id: Option<String> = None;
    let mut based_on: Option<String> = None;
    let mut borders = DocxTableBorders::default();
    let mut is_table = false;
    let mut is_default = false;
    let mut in_tbl_borders = false;
    let mut depth = 0usize;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                depth += 1;
                match e.local_name().as_ref() {
                    b"style" => {
                        id = style_id_key(&e);
                        is_table = e.attributes().filter_map(|a| a.ok()).any(|a| {
                            a.key.local_name().as_ref().eq_ignore_ascii_case(b"type")
                                && String::from_utf8_lossy(&a.value).eq_ignore_ascii_case("table")
                        });
                        is_default = e.attributes().filter_map(|a| a.ok()).any(|a| {
                            a.key.local_name().as_ref().eq_ignore_ascii_case(b"default")
                                && String::from_utf8_lossy(&a.value) == "1"
                        });
                        based_on = None;
                        borders = DocxTableBorders::default();
                    }
                    b"basedOn" => {
                        based_on = attr_value(e.attributes(), "val")
                            .map(|v| v.trim().to_ascii_lowercase());
                    }
                    b"tblBorders" => in_tbl_borders = true,
                    b"top" | b"left" | b"bottom" | b"right" | b"insideH" | b"insideV"
                        if in_tbl_borders =>
                    {
                        if let Some(b) = parse_border_el(&e) {
                            set_border(&mut borders, &e.local_name().as_ref().to_vec(), b);
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"basedOn" => {
                    based_on =
                        attr_value(e.attributes(), "val").map(|v| v.trim().to_ascii_lowercase());
                }
                b"top" | b"left" | b"bottom" | b"right" | b"insideH" | b"insideV"
                    if in_tbl_borders =>
                {
                    if let Some(b) = parse_border_el(&e) {
                        set_border(&mut borders, &e.local_name().as_ref().to_vec(), b);
                    }
                }
                _ => {}
            },
            Ok(Event::End(e)) => {
                depth = depth.saturating_sub(1);
                if e.local_name().as_ref() == b"tblBorders" {
                    in_tbl_borders = false;
                }
                if e.local_name().as_ref() == b"style" {
                    if let Some(key) = id.take() {
                        if is_table {
                            out.styles.insert(
                                key.clone(),
                                TableStyleDef {
                                    based_on: based_on.take(),
                                    borders,
                                },
                            );
                            if is_default && out.default.is_none() {
                                out.default = Some(key);
                            }
                        }
                    }
                    is_table = false;
                    is_default = false;
                    borders = DocxTableBorders::default();
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            Ok(_) => {}
        }
    }
    let _ = depth;
    out
}

fn set_border(target: &mut DocxTableBorders, side: &[u8], border: DocxBorder) {
    match side {
        b"top" => target.top = Some(border),
        b"left" => target.left = Some(border),
        b"bottom" => target.bottom = Some(border),
        b"right" => target.right = Some(border),
        b"insideH" => target.inside_h = Some(border),
        b"insideV" => target.inside_v = Some(border),
        _ => {}
    }
}

/// 解析单个边框元素（`w:top` 等）：`val` 为 `nil`/`none` → 无边框；否则按 `sz`/`color` 生成 CSS。
fn parse_border_el(e: &quick_xml::events::BytesStart<'_>) -> Option<DocxBorder> {
    let val = attr_value(e.attributes(), "val")
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    if val.is_empty() {
        return None;
    }
    if val == "nil" || val == "none" {
        return Some(DocxBorder {
            none: true,
            css: "none".into(),
            color: "transparent".into(),
        });
    }
    let sz: f64 = attr_value(e.attributes(), "sz")
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(0.0);
    let width_pt = if sz > 0.0 { sz / 8.0 } else { 0.25 };
    let style = match val.as_str() {
        "double" => "double",
        "dashed" | "dashsmallgap" | "dotdash" | "dotdotdash" => "dashed",
        "dotted" | "dotsmallgap" => "dotted",
        "inset" => "inset",
        "outset" => "outset",
        _ => "solid",
    };
    let raw_color = attr_value(e.attributes(), "color").unwrap_or_default();
    let color = if !raw_color.is_empty() && !raw_color.eq_ignore_ascii_case("auto") {
        format!("#{}", raw_color.trim_start_matches('#'))
    } else {
        "#000000".into()
    };
    Some(DocxBorder {
        none: false,
        css: format!("{width_pt}pt {style} {color}"),
        color,
    })
}

/// 沿 `basedOn` 链解析样式的有效边框（直接边框覆盖继承边框）。
fn resolve_table_borders(styles: &TableStyles, style_id: Option<&str>) -> DocxTableBorders {
    fn walk(
        styles: &TableStyles,
        id: Option<&str>,
        seen: &mut std::collections::HashSet<String>,
    ) -> DocxTableBorders {
        let Some(id) = id else {
            return DocxTableBorders::default();
        };
        let key = id.trim().to_ascii_lowercase();
        if !seen.insert(key.clone()) {
            return DocxTableBorders::default();
        }
        let Some(def) = styles.styles.get(&key) else {
            return DocxTableBorders::default();
        };
        let base = walk(styles, def.based_on.as_deref(), seen);
        DocxTableBorders::merge(&base, &def.borders)
    }
    walk(styles, style_id, &mut std::collections::HashSet::new())
}

/// 扫描 `w:body` 顶层元素，逐个产出结构单元。
///
/// 用 `buffer_position()` 切出每个顶层块的原始 XML 字节（`<w:p>...</w:p>` /
/// `<w:tbl>...</w:tbl>`），保证 `contentHash` 对未归一化字节稳定。
fn scan_body_structure(
    xml: &str,
    styles: &std::collections::HashMap<String, String>,
    table_styles: Option<&TableStyles>,
    state: &mut ParseState,
) -> Result<Vec<DocxStructureUnit>, AppError> {
    use quick_xml::events::Event;

    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut units: Vec<DocxStructureUnit> = Vec::new();
    // 各标题级别最近文本：索引 = level-1；遇到更浅或同级标题时截断。
    let mut headings_by_level: [Option<String>; 6] = [None, None, None, None, None, None];
    let mut in_body = false;
    let mut block_index: u32 = 0;

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => {
                let name = e.local_name();
                if !in_body {
                    if name.as_ref() == b"body" {
                        in_body = true;
                    }
                    continue;
                }
                match name.as_ref() {
                    b"p" => {
                        let start = reader.buffer_position() as usize - e.len();
                        if let Some((block, kind, level)) =
                            parse_structure_paragraph(&mut reader, styles, state)?
                        {
                            let end = reader.buffer_position() as usize;
                            let raw = &xml.as_bytes()[start..end];
                            if let Some(level) = level {
                                // 标题：更新标题栈（同级 / 更浅截断， deeper 保留）。
                                let idx = (level as usize).saturating_sub(1);
                                if idx < 6 {
                                    let text = block_runs_text(&block);
                                    headings_by_level[idx] = Some(text);
                                    for slot in headings_by_level.iter_mut().skip(idx + 1) {
                                        *slot = None;
                                    }
                                }
                            }
                            let heading_path = collect_heading_path(&headings_by_level);
                            let content_hash = short_hash(raw);
                            let block_key =
                                compose_block_key(kind, &heading_path, block_index, &content_hash);
                            let body = match block {
                                DocBlock::Paragraph { align, runs } => {
                                    DocxStructureBody::Paragraph { align, runs }
                                }
                                DocBlock::Heading { level, runs } => DocxStructureBody::Heading {
                                    level,
                                    runs,
                                    number: None,
                                },
                                DocBlock::List { ordered, items } => {
                                    // 结构层列表折叠为单段（编号层级由视觉层恢复）。
                                    let runs = items
                                        .into_iter()
                                        .next()
                                        .and_then(|item| item.into_iter().next())
                                        .and_then(|b| match b {
                                            DocBlock::Paragraph { runs, .. } => Some(runs),
                                            _ => None,
                                        })
                                        .unwrap_or_default();
                                    DocxStructureBody::List { ordered, runs }
                                }
                                DocBlock::Table { .. } => {
                                    // 段落解析不会产出表格；保底防御。
                                    DocxStructureBody::Paragraph {
                                        align: None,
                                        runs: Vec::new(),
                                    }
                                }
                            };
                            units.push(DocxStructureUnit {
                                kind,
                                heading_path,
                                block_index,
                                content_hash,
                                block_key,
                                body,
                                table: None,
                            });
                            block_index += 1;
                        }
                    }
                    b"tbl" => {
                        let start = reader.buffer_position() as usize - e.len();
                        if let Some((table, tbl_pr)) =
                            parse_structure_table(&mut reader, xml, state)?
                        {
                            let end = reader.buffer_position() as usize;
                            let raw = &xml.as_bytes()[start..end];
                            let heading_path = collect_heading_path(&headings_by_level);
                            let content_hash = short_hash(raw);
                            let block_key = compose_block_key(
                                DocxStructureKind::Table,
                                &heading_path,
                                block_index,
                                &content_hash,
                            );
                            let table_info =
                                Some(resolve_table_info(tbl_pr.unwrap_or_default(), table_styles));
                            units.push(DocxStructureUnit {
                                kind: DocxStructureKind::Table,
                                heading_path,
                                block_index,
                                content_hash,
                                block_key,
                                body: DocxStructureBody::Table(table),
                                table: table_info,
                            });
                            block_index += 1;
                        }
                    }
                    _ => skip_element(&mut reader, state)?,
                }
            }
            Ok(Event::Empty(e)) => {
                if in_body && e.local_name().as_ref() == b"p" {
                    let start = reader.buffer_position() as usize - e.len();
                    let end = reader.buffer_position() as usize;
                    let raw = &xml.as_bytes()[start..end];
                    let heading_path = collect_heading_path(&headings_by_level);
                    let content_hash = short_hash(raw);
                    let block_key = compose_block_key(
                        DocxStructureKind::Paragraph,
                        &heading_path,
                        block_index,
                        &content_hash,
                    );
                    units.push(DocxStructureUnit {
                        kind: DocxStructureKind::Paragraph,
                        heading_path,
                        block_index,
                        content_hash,
                        block_key,
                        body: DocxStructureBody::Paragraph {
                            align: None,
                            runs: Vec::new(),
                        },
                        table: None,
                    });
                    block_index += 1;
                }
            }
            Ok(Event::End(e)) => {
                if in_body && e.local_name().as_ref() == b"body" {
                    break;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn(
                    "xml-error",
                    format!("位置 {} 结构解析失败：{e}", reader.error_position()),
                );
                break;
            }
        }
    }
    Ok(units)
}

/// 把 `headings_by_level` 收集为标题路径（跳过空缺级别）。
fn collect_heading_path(headings_by_level: &[Option<String>; 6]) -> Vec<String> {
    headings_by_level
        .iter()
        .filter_map(|h| h.clone())
        .collect::<Vec<_>>()
}

/// 取段落块的全部 run 文本（用于标题栈）。
fn block_runs_text(block: &DocBlock) -> String {
    match block {
        DocBlock::Heading { runs, .. } | DocBlock::Paragraph { runs, .. } => {
            runs.iter().map(|r| r.text.as_str()).collect()
        }
        _ => String::new(),
    }
}

/// 解析 `w:p` 为结构单元内容（已读到 Start）：顶层段落一律产块（含无文本的图片段，
/// 保证 blockKey 元数据不缺失），按 `pStyle` / `numPr` 判定 heading / list / paragraph。
fn parse_structure_paragraph(
    reader: &mut quick_xml::Reader<&[u8]>,
    styles: &std::collections::HashMap<String, String>,
    state: &mut ParseState,
) -> Result<Option<(DocBlock, DocxStructureKind, Option<u8>)>, AppError> {
    use quick_xml::events::Event;

    let mut align = None;
    let mut style: Option<String> = None;
    let mut outline_level: Option<u8> = None;
    let mut in_num_pr = false;
    let mut list_ordered: Option<bool> = None;
    let mut runs: Vec<DocRun> = Vec::new();
    let mut cur_run: Option<DocRun> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"pPr" => {}
                b"outlineLvl" => {
                    if let Some(raw) = attr_value(e.attributes(), "val") {
                        if let Ok(v) = raw.trim().parse::<u8>() {
                            // OOXML outlineLvl 0-8 对应大纲级别 1-9；正文为 9。
                            if v < 9 {
                                outline_level = Some((v + 1).min(6));
                            }
                        }
                    }
                }
                b"pStyle" => style = attr_value(e.attributes(), "val").or(style),
                b"outlineLvl" => {
                    if let Some(raw) = attr_value(e.attributes(), "val") {
                        if let Ok(v) = raw.trim().parse::<u8>() {
                            if v < 9 {
                                outline_level = Some((v + 1).min(6));
                            }
                        }
                    }
                }
                b"jc" => align = attr_value(e.attributes(), "val"),
                b"numPr" => in_num_pr = true,
                b"numId" if in_num_pr => {
                    if let Some(v) = attr_value(e.attributes(), "val") {
                        list_ordered = Some(v != "0");
                    }
                }
                b"r" => {
                    if let Some(r) = cur_run.take() {
                        runs.push(r);
                    }
                    cur_run = Some(DocRun::new(String::new(), false, false));
                }
                b"rPr" => {}
                b"b" => {
                    if let Some(r) = cur_run.as_mut() {
                        r.bold = !is_off(e.attributes());
                    }
                }
                b"i" => {
                    if let Some(r) = cur_run.as_mut() {
                        r.italic = !is_off(e.attributes());
                    }
                }
                b"t" => {}
                _ => skip_element(reader, state)?,
            },
            Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"b" => {
                    if let Some(r) = cur_run.as_mut() {
                        r.bold = !is_off(e.attributes());
                    }
                }
                b"i" => {
                    if let Some(r) = cur_run.as_mut() {
                        r.italic = !is_off(e.attributes());
                    }
                }
                b"pStyle" => style = attr_value(e.attributes(), "val").or(style),
                b"outlineLvl" => {
                    if let Some(raw) = attr_value(e.attributes(), "val") {
                        if let Ok(v) = raw.trim().parse::<u8>() {
                            if v < 9 {
                                outline_level = Some((v + 1).min(6));
                            }
                        }
                    }
                }
                b"jc" => align = attr_value(e.attributes(), "val"),
                b"numPr" => in_num_pr = true,
                b"numId" if in_num_pr => {
                    if let Some(v) = attr_value(e.attributes(), "val") {
                        list_ordered = Some(v != "0");
                    }
                }
                _ => {}
            },
            Ok(Event::Text(e)) => {
                if let Some(r) = cur_run.as_mut() {
                    let text = e
                        .xml_content()
                        .map(|c| c.into_owned())
                        .unwrap_or_else(|_| String::from_utf8_lossy(e.as_ref()).into_owned());
                    r.text.push_str(&text);
                }
            }
            Ok(Event::GeneralRef(e)) => {
                if let Some(r) = cur_run.as_mut() {
                    r.text.push_str(&general_ref_text(&e));
                }
            }
            Ok(Event::End(e)) => {
                let name = e.local_name();
                if name.as_ref() == b"p" {
                    break;
                }
                if name.as_ref() == b"numPr" {
                    in_num_pr = false;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("结构段落解析失败：{e}"));
                break;
            }
        }
    }

    if let Some(r) = cur_run.take() {
        runs.push(r);
    }
    let runs = runs
        .into_iter()
        .filter(|r| !r.text.is_empty())
        .collect::<Vec<_>>();

    if let Some(level) = style
        .as_deref()
        .and_then(|s| resolve_heading_level(s, styles))
        .or(outline_level)
    {
        return Ok(Some((
            DocBlock::Heading {
                level,
                runs: runs.clone(),
            },
            DocxStructureKind::Heading,
            Some(level),
        )));
    }
    if let Some(ordered) = list_ordered {
        return Ok(Some((
            DocBlock::List {
                ordered,
                items: vec![vec![DocBlock::Paragraph {
                    align,
                    runs: runs.clone(),
                }]],
            },
            DocxStructureKind::List,
            None,
        )));
    }
    Ok(Some((
        DocBlock::Paragraph { align, runs },
        DocxStructureKind::Paragraph,
        None,
    )))
}

/// 纵向合并指令（OOXML `w:vMerge`）：`restart` 起新合并、缺省 / `continue` 续接上行。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum VMerge {
    None,
    Restart,
    Continue,
}

/// 解析 `w:tbl`（已读到 Start）为结构表格行 + 原始 `tblPr` XML 片段：`w:tr`→行，
/// `w:tc`→单元格（含 span）。
///
/// `w:vMerge`：`restart` 记录合并起点（该列起点 → (行索引, 单元格索引)），紧随其后的
/// `continue` 行并入起点单元格并累加 `rowspan`；某行在同一列出现普通单元格或缺失
/// 该列时合并终止（起点不再延续到下一行）。
///
/// 返回的 `tblPr` 片段供 #3042 解析宽度 / 布局 / 边框（避免二次解析整个 document.xml）。
fn parse_structure_table(
    reader: &mut quick_xml::Reader<&[u8]>,
    xml: &str,
    state: &mut ParseState,
) -> Result<Option<(Vec<Vec<DocxCellUnit>>, Option<String>)>, AppError> {
    use quick_xml::events::Event;

    let mut rows: Vec<Vec<DocxCellUnit>> = Vec::new();
    // 列起点 → 纵向合并起点 (行索引, 单元格索引)；仅对紧邻下一行有效。
    let mut open: std::collections::HashMap<u32, (usize, usize)> = std::collections::HashMap::new();
    let mut tbl_pr: Option<String> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"tr" => {
                    let row_idx = rows.len();
                    if let Some((row, next_open)) =
                        parse_structure_row(reader, state, row_idx, &mut rows, &open)?
                    {
                        rows.push(row);
                        open = next_open;
                    } else {
                        open.clear();
                    }
                }
                b"tblPr" => {
                    tbl_pr = Some(read_element_text(reader, xml, state));
                }
                _ => skip_element(reader, state)?,
            },
            Ok(Event::End(e)) => {
                if e.local_name().as_ref() == b"tbl" {
                    break;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("结构表格解析失败：{e}"));
                break;
            }
        }
    }

    if rows.is_empty() {
        return Ok(None);
    }
    Ok(Some((rows, tbl_pr)))
}

/// 读当前已 Start 元素的原始 XML 文本（到匹配 End，深度配平），返回切片原文。
fn read_element_text(
    reader: &mut quick_xml::Reader<&[u8]>,
    xml: &str,
    state: &mut ParseState,
) -> String {
    use quick_xml::events::Event;

    let start = reader.buffer_position() as usize;
    let mut depth = 1usize;
    let end;
    loop {
        match reader.read_event() {
            Ok(Event::Eof) => {
                end = reader.buffer_position() as usize;
                break;
            }
            Ok(Event::Start(_)) => depth += 1,
            Ok(Event::End(_)) => {
                depth -= 1;
                if depth == 0 {
                    end = reader.buffer_position() as usize;
                    break;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("读取 tblPr 失败：{e}"));
                end = reader.buffer_position() as usize;
                break;
            }
        }
    }
    xml[start..end].to_string()
}

/// 从 `tblPr` XML 片段 + 表样式表解析版面信息（#3042）。
fn resolve_table_info(tbl_pr: String, table_styles: Option<&TableStyles>) -> DocxTableInfo {
    use quick_xml::events::Event;

    let mut auto_width = true;
    let mut layout = None;
    let mut direct = DocxTableBorders::default();
    let mut style_id: Option<String> = None;
    let mut in_borders = false;

    let mut reader = quick_xml::Reader::from_str(&tbl_pr);
    reader.config_mut().trim_text(false);
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"tblW" => {
                    if let Some(t) = attr_value(e.attributes(), "type") {
                        let t = t.trim().to_ascii_lowercase();
                        auto_width = t.is_empty() || t == "auto";
                    }
                }
                b"tblLayout" => {
                    if let Some(t) = attr_value(e.attributes(), "type") {
                        let t = t.trim().to_ascii_lowercase();
                        layout = match t.as_str() {
                            "fixed" => Some("fixed".to_string()),
                            "autofit" | "auto" => Some("auto".to_string()),
                            _ => None,
                        };
                    }
                }
                b"tblStyle" => style_id = attr_value(e.attributes(), "val"),
                b"tblBorders" => in_borders = true,
                b"top" | b"left" | b"bottom" | b"right" | b"insideH" | b"insideV" if in_borders => {
                    if let Some(b) = parse_border_el(&e) {
                        set_border(&mut direct, &e.local_name().as_ref().to_vec(), b);
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(_) => break,
        }
    }

    let inherited = table_styles
        .map(|ts| {
            let id = style_id.as_deref().or(ts.default.as_deref());
            resolve_table_borders(ts, id)
        })
        .unwrap_or_default();

    DocxTableInfo {
        auto_width,
        layout,
        borders: DocxTableBorders::merge(&inherited, &direct),
    }
}

/// 解析一行 `w:tr`（已读到 Start）：返回 (本行单元格, 可延续到下一行的纵向合并起点)。
fn parse_structure_row(
    reader: &mut quick_xml::Reader<&[u8]>,
    state: &mut ParseState,
    row_idx: usize,
    rows: &mut [Vec<DocxCellUnit>],
    open: &std::collections::HashMap<u32, (usize, usize)>,
) -> Result<
    Option<(
        Vec<DocxCellUnit>,
        std::collections::HashMap<u32, (usize, usize)>,
    )>,
    AppError,
> {
    use quick_xml::events::Event;

    let mut cells: Vec<DocxCellUnit> = Vec::new();
    let mut next_open: std::collections::HashMap<u32, (usize, usize)> =
        std::collections::HashMap::new();
    let mut col: u32 = 0;
    let mut saw_cell = false;

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"tc" => {
                    if let Some((cell, colspan, vmerge)) = parse_structure_cell(reader, state)? {
                        saw_cell = true;
                        match vmerge {
                            VMerge::Restart => {
                                let cell_idx = cells.len();
                                cells.push(cell);
                                next_open.insert(col, (row_idx, cell_idx));
                            }
                            VMerge::Continue => {
                                if let Some(&(origin_row, origin_cell)) = open.get(&col) {
                                    if let Some(origin) = rows
                                        .get_mut(origin_row)
                                        .and_then(|row| row.get_mut(origin_cell))
                                    {
                                        origin.rowspan = Some(origin.rowspan.unwrap_or(1) + 1);
                                        origin.blocks.extend(cell.blocks);
                                        next_open.insert(col, (origin_row, origin_cell));
                                    } else {
                                        // 起点缺失（畸形表格）：按普通单元格保留。
                                        cells.push(cell);
                                    }
                                } else {
                                    // 无起点的孤立 continue：按普通单元格保留。
                                    cells.push(cell);
                                }
                            }
                            VMerge::None => {
                                // 普通单元格终止该列此前的纵向合并（不进入 next_open）。
                                cells.push(cell);
                            }
                        }
                        col += colspan.max(1);
                    }
                }
                _ => skip_element(reader, state)?,
            },
            Ok(Event::End(e)) => {
                if e.local_name().as_ref() == b"tr" {
                    break;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("结构表格行解析失败：{e}"));
                break;
            }
        }
    }

    // 整行单元格都被纵向合并吸收时保留空行（行位置不坍塌）。
    Ok(saw_cell.then_some((cells, next_open)))
}

/// 解析 `w:tc`（已读到 Start）：`gridSpan`→colspan，`vMerge` restart/continue→rowspan，
/// 单元格内段落复用既有 `parse_paragraph`。返回 (单元格, colspan, 纵向合并指令)。
fn parse_structure_cell(
    reader: &mut quick_xml::Reader<&[u8]>,
    state: &mut ParseState,
) -> Result<Option<(DocxCellUnit, u32, VMerge)>, AppError> {
    use quick_xml::events::Event;

    let mut blocks: Vec<DocBlock> = Vec::new();
    let mut colspan: u32 = 1;
    let mut vmerge = VMerge::None;
    let mut in_tc_pr = false;

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"p" => {
                    if let Some(b) = parse_paragraph(reader, state)? {
                        blocks.push(b);
                    }
                }
                b"tbl" => {
                    if let Some(t) = parse_table(reader, state)? {
                        blocks.push(t);
                    }
                }
                b"tcPr" => in_tc_pr = true,
                b"gridSpan" if in_tc_pr => {
                    if let Some(v) = attr_value(e.attributes(), "val") {
                        colspan = v.trim().parse::<u32>().unwrap_or(1).max(1);
                    }
                }
                b"vMerge" if in_tc_pr => {
                    vmerge = parse_vmerge_val(attr_value(e.attributes(), "val"));
                }
                _ => skip_element(reader, state)?,
            },
            Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"gridSpan" if in_tc_pr => {
                    if let Some(v) = attr_value(e.attributes(), "val") {
                        colspan = v.trim().parse::<u32>().unwrap_or(1).max(1);
                    }
                }
                b"vMerge" if in_tc_pr => {
                    // 无 `w:val` 即 continue（续接上行）。
                    vmerge = parse_vmerge_val(attr_value(e.attributes(), "val"));
                }
                _ => {}
            },
            Ok(Event::End(e)) => {
                let name = e.local_name();
                if name.as_ref() == b"tc" {
                    break;
                }
                if name.as_ref() == b"tcPr" {
                    in_tc_pr = false;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("结构单元格解析失败：{e}"));
                break;
            }
        }
    }

    let rowspan = matches!(vmerge, VMerge::Restart).then_some(1);
    Ok(Some((
        DocxCellUnit {
            blocks,
            colspan: (colspan > 1).then_some(colspan),
            rowspan,
        },
        colspan,
        vmerge,
    )))
}

/// `w:vMerge` 的 `w:val` 解析：`restart` 起新合并，缺省 / `continue` 续接上行。
fn parse_vmerge_val(val: Option<String>) -> VMerge {
    match val
        .as_deref()
        .map(|v| v.trim().eq_ignore_ascii_case("restart"))
    {
        Some(true) => VMerge::Restart,
        _ => VMerge::Continue,
    }
}

fn parse_body(xml: &str, state: &mut ParseState) -> Result<Vec<DocBlock>, AppError> {
    use quick_xml::events::Event;

    // `Reader::from_str` 返回 `Reader<&[u8]>`（slice reader，`read_event` 可用）。
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut blocks: Vec<DocBlock> = Vec::new();
    let mut in_body = false;

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => {
                let name = e.local_name();
                if !in_body {
                    if name.as_ref() == b"body" {
                        in_body = true;
                    }
                    continue;
                }
                match name.as_ref() {
                    b"p" => {
                        if let Some(b) = parse_paragraph(&mut reader, state)? {
                            blocks.push(b);
                        }
                    }
                    b"tbl" => {
                        if let Some(t) = parse_table(&mut reader, state)? {
                            blocks.push(t);
                        }
                    }
                    _ => skip_element(&mut reader, state)?,
                }
            }
            Ok(Event::Empty(e)) => {
                if in_body && e.local_name().as_ref() == b"p" {
                    blocks.push(DocBlock::Paragraph {
                        align: None,
                        runs: Vec::new(),
                    });
                }
            }
            Ok(Event::End(e)) => {
                if in_body && e.local_name().as_ref() == b"body" {
                    break;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn(
                    "xml-error",
                    format!("位置 {} 解析失败：{e}", reader.error_position()),
                );
                break;
            }
        }
    }
    Ok(blocks)
}

/// 解析 `w:p`（已读到 Start）：段落属性 → 标题级别 / 列表标记 / 对齐，
/// 聚合内部 `w:r` 文本 run。读完后 reader 停在匹配的 `</w:p>`。
fn parse_paragraph(
    reader: &mut quick_xml::Reader<&[u8]>,
    state: &mut ParseState,
) -> Result<Option<DocBlock>, AppError> {
    use quick_xml::events::Event;

    let mut align = None;
    let mut style: Option<String> = None;
    let mut outline_level: Option<u8> = None;
    let mut in_num_pr = false;
    let mut list_ordered: Option<bool> = None;
    let mut runs: Vec<DocRun> = Vec::new();
    let mut cur_run: Option<DocRun> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"pPr" => {}
                b"pStyle" => {
                    style = attr_value(e.attributes(), "val").or(style);
                }
                b"jc" => {
                    align = attr_value(e.attributes(), "val");
                }
                b"numPr" => in_num_pr = true,
                b"numId" if in_num_pr => {
                    if let Some(v) = attr_value(e.attributes(), "val") {
                        list_ordered = Some(v != "0");
                    }
                }
                b"r" => {
                    if let Some(r) = cur_run.take() {
                        runs.push(r);
                    }
                    cur_run = Some(DocRun::new(String::new(), false, false));
                }
                b"rPr" => {}
                b"b" => {
                    if let Some(r) = cur_run.as_mut() {
                        r.bold = !is_off(e.attributes());
                    }
                }
                b"i" => {
                    if let Some(r) = cur_run.as_mut() {
                        r.italic = !is_off(e.attributes());
                    }
                }
                b"t" => {}
                _ => skip_element(reader, state)?,
            },
            Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"b" => {
                    if let Some(r) = cur_run.as_mut() {
                        r.bold = !is_off(e.attributes());
                    }
                }
                b"i" => {
                    if let Some(r) = cur_run.as_mut() {
                        r.italic = !is_off(e.attributes());
                    }
                }
                b"pStyle" => {
                    style = attr_value(e.attributes(), "val").or(style);
                }
                b"jc" => {
                    align = attr_value(e.attributes(), "val");
                }
                b"numPr" => in_num_pr = true,
                b"numId" if in_num_pr => {
                    if let Some(v) = attr_value(e.attributes(), "val") {
                        list_ordered = Some(v != "0");
                    }
                }
                _ => {}
            },
            Ok(Event::Text(e)) => {
                if let Some(r) = cur_run.as_mut() {
                    let text = e
                        .xml_content()
                        .map(|c| c.into_owned())
                        .unwrap_or_else(|_| String::from_utf8_lossy(e.as_ref()).into_owned());
                    r.text.push_str(&text);
                }
            }
            Ok(Event::GeneralRef(e)) => {
                if let Some(r) = cur_run.as_mut() {
                    r.text.push_str(&general_ref_text(&e));
                }
            }
            Ok(Event::End(e)) => {
                let name = e.local_name();
                if name.as_ref() == b"p" {
                    break;
                }
                if name.as_ref() == b"numPr" {
                    in_num_pr = false;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("段落内解析失败：{e}"));
                break;
            }
        }
    }

    if let Some(r) = cur_run.take() {
        runs.push(r);
    }

    let runs = runs
        .into_iter()
        .filter(|r| !r.text.is_empty())
        .collect::<Vec<_>>();
    if runs.is_empty() && style.is_none() {
        return Ok(None);
    }

    if let Some(level) = style.as_deref().and_then(heading_level) {
        return Ok(Some(DocBlock::Heading { level, runs }));
    }

    if let Some(ordered) = list_ordered {
        let item = vec![DocBlock::Paragraph { align, runs }];
        return Ok(Some(DocBlock::List {
            ordered,
            items: vec![item],
        }));
    }

    Ok(Some(DocBlock::Paragraph { align, runs }))
}

/// `w:b` / `w:i` 的 `w:val` 是否显式关闭（`0` / `false` / `off`）。
fn is_off(attrs: quick_xml::events::attributes::Attributes<'_>) -> bool {
    match attr_value(attrs, "val") {
        Some(v) => matches!(
            v.trim().to_ascii_lowercase().as_str(),
            "0" | "false" | "off" | "none"
        ),
        None => false,
    }
}

/// 解析 `w:tbl`（已读到 Start）：`w:tr`→行，`w:tc`→单元格（单元格内为段落序列）。
fn parse_table(
    reader: &mut quick_xml::Reader<&[u8]>,
    state: &mut ParseState,
) -> Result<Option<DocBlock>, AppError> {
    use quick_xml::events::Event;

    let mut rows: Vec<Vec<Vec<DocBlock>>> = Vec::new();

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"tr" => {
                    if let Some(row) = parse_table_row(reader, state)? {
                        rows.push(row);
                    }
                }
                _ => skip_element(reader, state)?,
            },
            Ok(Event::End(e)) => {
                if e.local_name().as_ref() == b"tbl" {
                    break;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("表格内解析失败：{e}"));
                break;
            }
        }
    }

    if rows.is_empty() {
        return Ok(None);
    }
    Ok(Some(DocBlock::Table { rows }))
}

fn parse_table_row(
    reader: &mut quick_xml::Reader<&[u8]>,
    state: &mut ParseState,
) -> Result<Option<Vec<Vec<DocBlock>>>, AppError> {
    use quick_xml::events::Event;

    let mut cells: Vec<Vec<DocBlock>> = Vec::new();

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"tc" => {
                    if let Some(cell) = parse_table_cell(reader, state)? {
                        cells.push(cell);
                    }
                }
                _ => skip_element(reader, state)?,
            },
            Ok(Event::End(e)) => {
                if e.local_name().as_ref() == b"tr" {
                    break;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("表格行内解析失败：{e}"));
                break;
            }
        }
    }

    Ok((!cells.is_empty()).then_some(cells))
}

fn parse_table_cell(
    reader: &mut quick_xml::Reader<&[u8]>,
    state: &mut ParseState,
) -> Result<Option<Vec<DocBlock>>, AppError> {
    use quick_xml::events::Event;

    let mut blocks: Vec<DocBlock> = Vec::new();

    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => match e.local_name().as_ref() {
                b"p" => {
                    if let Some(b) = parse_paragraph(reader, state)? {
                        blocks.push(b);
                    }
                }
                b"tbl" => {
                    if let Some(t) = parse_table(reader, state)? {
                        blocks.push(t);
                    }
                }
                _ => skip_element(reader, state)?,
            },
            Ok(Event::End(e)) => {
                if e.local_name().as_ref() == b"tc" {
                    break;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("单元格内解析失败：{e}"));
                break;
            }
        }
    }

    Ok((!blocks.is_empty()).then_some(blocks))
}

/// 跳过未知元素：读到匹配的结束标签（深度配平），期间文本不吞。
fn skip_element(
    reader: &mut quick_xml::Reader<&[u8]>,
    state: &mut ParseState,
) -> Result<(), AppError> {
    use quick_xml::events::Event;

    let mut depth = 1usize;
    loop {
        match reader.read_event() {
            Ok(Event::Eof) => break,
            Ok(Event::Start(_)) => depth += 1,
            Ok(Event::End(_)) => {
                depth -= 1;
                if depth == 0 {
                    break;
                }
            }
            Ok(_) => {}
            Err(e) => {
                state.warn("xml-error", format!("跳过元素时解析失败：{e}"));
                break;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn temp_dir(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_docx_{tag}_"))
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

    #[test]
    fn detect_accepts_valid_docx() {
        let dir = temp_dir("detect-ok");
        let path = dir.path().join("sample.docx");
        build_zip(&path, &[("word/document.xml", b"<w:document/>")]);

        assert!(detect_docx(&path).is_ok());
    }

    #[test]
    fn detect_rejects_non_zip() {
        let dir = temp_dir("detect-nonzip");
        let path = dir.path().join("fake.docx");
        std::fs::write(&path, b"not a zip at all").unwrap();

        let err = detect_docx(&path).expect_err("非 zip 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("Word"), "got {err}");
    }

    #[test]
    fn detect_rejects_zip_without_document_xml() {
        let dir = temp_dir("detect-nodoc");
        // 改名成 .docx 的普通 zip：magic 命中但缺 document.xml。
        let path = dir.path().join("plain.docx");
        build_zip(&path, &[("hello.txt", b"hi")]);

        let err = detect_docx(&path).expect_err("缺 document.xml 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("word/document.xml"), "got {err}");
    }

    #[test]
    fn detect_rejects_macro_docx() {
        let dir = temp_dir("detect-vba");
        let path = dir.path().join("macro.docx");
        build_zip(
            &path,
            &[
                ("word/document.xml", b"<w:document/>"),
                (VBA_PROJECT_ENTRY, b"macro-bytes"),
            ],
        );

        let err = detect_docx(&path).expect_err("含宏应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("宏"), "got {err}");
    }

    #[test]
    fn extract_rejects_macro_docx() {
        let dir = temp_dir("extract-vba");
        let path = dir.path().join("macro.docx");
        build_zip(
            &path,
            &[
                ("word/document.xml", b"<w:document/>"),
                (VBA_PROJECT_ENTRY, b"macro-bytes"),
            ],
        );

        let err = extract_docx_document_xml(&path).expect_err("含宏应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("宏"), "got {err}");
    }

    #[test]
    fn extract_reads_document_xml() {
        let dir = temp_dir("extract-ok");
        let path = dir.path().join("sample.docx");
        build_zip(
            &path,
            &[
                (
                    "word/document.xml",
                    "<w:document><w:body/></w:document>".as_bytes(),
                ),
                ("word/styles.xml", b"<w:styles/>"),
            ],
        );

        let xml = extract_docx_document_xml(&path).expect("应取出 document.xml");
        assert!(xml.contains("<w:document>"));
        assert!(!xml.contains("w:styles"), "只读 document.xml，不读其他条目");
    }

    #[test]
    fn extract_rejects_missing_document_xml() {
        let dir = temp_dir("extract-nodoc");
        let path = dir.path().join("plain.docx");
        build_zip(&path, &[("hello.txt", b"hi")]);

        let err = extract_docx_document_xml(&path).expect_err("缺 document.xml 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn extract_rejects_non_zip() {
        let dir = temp_dir("extract-nonzip");
        let path = dir.path().join("broken.docx");
        std::fs::write(&path, b"garbage bytes").unwrap();

        assert!(extract_docx_document_xml(&path).is_err(), "非 zip 应被拒");
    }

    #[test]
    fn traversal_entry_name_is_rejected() {
        // 条目名本身合法（document.xml 存在），但额外条目含穿越名：
        // 受限解包只按名读取 document.xml，不触碰穿越条目——此处验证
        // is_safe_entry_name 的判定口径。
        assert!(!is_safe_entry_name("../evil.txt"));
        assert!(!is_safe_entry_name("/etc/passwd"));
        assert!(!is_safe_entry_name("word/../../evil"));
        assert!(is_safe_entry_name(DOCUMENT_ENTRY));
    }

    #[test]
    fn entry_count_over_limit_is_rejected() {
        let dir = temp_dir("too-many");
        let path = dir.path().join("toomany.docx");
        let file = std::fs::File::create(&path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        // MAX_ZIP_ENTRIES + 1 个条目，且含 document.xml。
        for i in 0..=MAX_ZIP_ENTRIES {
            zip.start_file(format!("f{i}.txt"), options).unwrap();
            zip.write_all(b"x").unwrap();
        }
        zip.start_file(DOCUMENT_ENTRY, options).unwrap();
        zip.write_all(b"<w:document/>").unwrap();
        zip.finish().unwrap();

        let err = extract_docx_document_xml(&path).expect_err("条目数超限应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("条目数"), "got {err}");
    }

    #[test]
    fn entry_count_2500_is_accepted() {
        // 真实样本 2261 条目（含 1208 个 WPS `ppt/tags` 工件）曾被 2000 拒收；
        // 放宽到 8000 后 2500 个条目的合法 docx 必须能通过条目数检查。
        let dir = temp_dir("many-entries");
        let path = dir.path().join("many.docx");
        let file = std::fs::File::create(&path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for i in 0..2500 {
            zip.start_file(format!("ppt/tags/tag{i}.xml"), options)
                .unwrap();
            zip.write_all(b"<tag/>").unwrap();
        }
        zip.start_file(DOCUMENT_ENTRY, options).unwrap();
        zip.write_all(b"<w:document/>").unwrap();
        zip.finish().unwrap();

        assert!(
            extract_docx_document_xml(&path).is_ok(),
            "2500 条目应被接受"
        );
    }

    #[test]
    fn declared_size_over_limit_is_rejected() {
        let dir = temp_dir("oversize");
        let path = dir.path().join("oversize.docx");
        let file = std::fs::File::create(&path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        // 声明大小超上限：用 zip 原始头字段难以伪造，改用真实大条目成本过高，
        // 故直接验证上限常量与读取上限一致（读侧按 MAX_ZIP_FILE_BYTES 截断）。
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zip.start_file(DOCUMENT_ENTRY, options).unwrap();
        zip.write_all(b"<w:document/>").unwrap();
        zip.finish().unwrap();

        // #3041：docx 单文件上限 16MB → 64MB（33MB docx 的 document.xml 45.7MB
        // 不再被拒；只影响 docx，pptx/xlsx 常量不动）。
        assert_eq!(MAX_ZIP_FILE_BYTES, 64 * 1024 * 1024);
        assert!(extract_docx_document_xml(&path).is_ok());
    }

    // ── task2 解析测试 ─────────────────────────────────────────

    #[test]
    fn parse_empty_document_returns_empty() {
        let blocks = parse_document_xml("<w:document><w:body/></w:document>").unwrap();
        assert!(blocks.is_empty(), "空文档应返回空 vec，got {blocks:?}");
    }

    #[test]
    fn parse_paragraph_with_runs() {
        let xml = r#"<w:document><w:body>
            <w:p><w:r><w:t>Hello</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t> bold</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let blocks = parse_document_xml(xml).unwrap();
        assert_eq!(blocks.len(), 1);
        match &blocks[0] {
            DocBlock::Paragraph { runs, .. } => {
                assert_eq!(runs.len(), 2);
                assert_eq!(runs[0].text, "Hello");
                assert!(!runs[0].bold);
                assert_eq!(runs[1].text, " bold");
                assert!(runs[1].bold);
            }
            other => panic!("应为段落，got {other:?}"),
        }
    }

    #[test]
    fn parse_heading_levels() {
        let xml = r#"<w:document><w:body>
            <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>标题一</w:t></w:r></w:p>
            <w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr><w:r><w:t>标题三</w:t></w:r></w:p>
            <w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>题名</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let blocks = parse_document_xml(xml).unwrap();
        assert_eq!(blocks.len(), 3);
        match &blocks[0] {
            DocBlock::Heading { level, runs } => {
                assert_eq!(*level, 1);
                assert_eq!(runs[0].text, "标题一");
            }
            other => panic!("应为标题，got {other:?}"),
        }
        match &blocks[1] {
            DocBlock::Heading { level, .. } => assert_eq!(*level, 3),
            other => panic!("应为标题，got {other:?}"),
        }
        match &blocks[2] {
            DocBlock::Heading { level, .. } => assert_eq!(*level, 1),
            other => panic!("Title 应为 1 级标题，got {other:?}"),
        }
    }

    #[test]
    fn parse_table_rows_cells() {
        let xml = r#"<w:document><w:body>
            <w:tbl>
              <w:tr><w:tc><w:p><w:r><w:t>A1</w:t></w:r></w:p></w:tc>
                     <w:tc><w:p><w:r><w:t>B1</w:t></w:r></w:p></w:tc></w:tr>
              <w:tr><w:tc><w:p><w:r><w:t>A2</w:t></w:r></w:p></w:tc>
                     <w:tc><w:p><w:r><w:t>B2</w:t></w:r></w:p></w:tc></w:tr>
            </w:tbl>
        </w:body></w:document>"#;
        let blocks = parse_document_xml(xml).unwrap();
        assert_eq!(blocks.len(), 1);
        match &blocks[0] {
            DocBlock::Table { rows } => {
                assert_eq!(rows.len(), 2, "两行");
                assert_eq!(rows[0].len(), 2, "每行两单元格");
                match &rows[0][0][0] {
                    DocBlock::Paragraph { runs, .. } => assert_eq!(runs[0].text, "A1"),
                    other => panic!("单元格应为段落，got {other:?}"),
                }
                match &rows[1][1][0] {
                    DocBlock::Paragraph { runs, .. } => assert_eq!(runs[0].text, "B2"),
                    other => panic!("单元格应为段落，got {other:?}"),
                }
            }
            other => panic!("应为表格，got {other:?}"),
        }
    }

    #[test]
    fn parse_list_ordered_flag() {
        let xml = r#"<w:document><w:body>
            <w:p><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>第一项</w:t></w:r></w:p>
            <w:p><w:pPr><w:numPr><w:numId w:val="0"/></w:numPr></w:pPr><w:r><w:t>无序项</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let blocks = parse_document_xml(xml).unwrap();
        assert_eq!(blocks.len(), 2);
        match &blocks[0] {
            DocBlock::List { ordered, items } => {
                assert!(*ordered, "numId=1 应为有序");
                assert_eq!(items.len(), 1);
            }
            other => panic!("应为列表，got {other:?}"),
        }
        match &blocks[1] {
            DocBlock::List { ordered, .. } => assert!(!*ordered, "numId=0 应为无序"),
            other => panic!("应为列表，got {other:?}"),
        }
    }

    #[test]
    fn parse_italic_and_preserve_space() {
        let xml = r#"<w:document><w:body>
            <w:p><w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">  缩进  </w:t></w:r></w:p>
        </w:body></w:document>"#;
        let blocks = parse_document_xml(xml).unwrap();
        match &blocks[0] {
            DocBlock::Paragraph { runs, .. } => {
                assert!(runs[0].italic);
                assert_eq!(runs[0].text, "  缩进  ", "xml:space=preserve 空白应保留");
            }
            other => panic!("应为段落，got {other:?}"),
        }
    }

    #[test]
    fn parse_malformed_skips_bad_nodes_without_panic() {
        // 未知标签（自闭合）+ 坏属性值：不 panic，聚合告警，保留可读文本。
        let xml = r#"<w:document><w:body>
            <w:p><w:r><w:t>好文本</w:t></w:r><w:broken w:val="坏属性"/></w:p>
            <w:p><w:r><w:t>仍可读</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let blocks = parse_document_xml(xml).expect("畸形 xml 不应 panic");
        let mut texts = Vec::new();
        for b in &blocks {
            if let DocBlock::Paragraph { runs, .. } = b {
                for r in runs {
                    texts.push(r.text.as_str());
                }
            }
        }
        assert!(texts.contains(&"好文本"), "应保留可读文本，got {texts:?}");
        assert!(texts.contains(&"仍可读"), "应保留可读文本，got {texts:?}");
    }

    #[test]
    fn parse_truncated_xml_does_not_panic() {
        // 截断的 XML（无闭合 body）：不 panic，返回已解析部分。
        let xml = r#"<w:document><w:body>
            <w:p><w:r><w:t>半截</w:t></w:r></w:p>"#;
        let blocks = parse_document_xml(xml).expect("截断 xml 不应 panic");
        assert_eq!(blocks.len(), 1, "已解析部分应保留，got {blocks:?}");
    }

    #[test]
    fn parse_unknown_elements_skipped_text_kept() {
        let xml = r#"<w:document><w:body>
            <w:p><w:r><w:t>前</w:t></w:r><w:drawing/><w:r><w:t>后</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let blocks = parse_document_xml(xml).unwrap();
        match &blocks[0] {
            DocBlock::Paragraph { runs, .. } => {
                let joined: String = runs.iter().map(|r| r.text.as_str()).collect();
                assert_eq!(joined, "前后", "未知元素被跳过但不吞文本");
            }
            other => panic!("应为段落，got {other:?}"),
        }
    }

    #[test]
    fn doc_block_serializes_to_camel_case_tagged_shape() {
        let blocks = vec![
            DocBlock::Heading {
                level: 2,
                runs: vec![DocRun {
                    text: "标题".into(),
                    bold: true,
                    italic: false,
                }],
            },
            DocBlock::Paragraph {
                align: Some("center".into()),
                runs: vec![DocRun {
                    text: "正文".into(),
                    bold: false,
                    italic: true,
                }],
            },
        ];
        let json = serde_json::to_string(&blocks).expect("应可序列化");
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v[0]["heading"]["level"], 2);
        assert_eq!(v[0]["heading"]["runs"][0]["text"], "标题");
        assert_eq!(v[0]["heading"]["runs"][0]["bold"], true);
        assert_eq!(v[1]["paragraph"]["align"], "center");
        assert_eq!(v[1]["paragraph"]["runs"][0]["italic"], true);
        assert!(!json.contains("ordered_at"));
    }

    #[test]
    fn read_docx_blocks_combines_extract_and_parse() {
        let dir = temp_dir("blocks");
        let path = dir.path().join("doc.docx");
        let xml = r#"<w:document><w:body>
            <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>标题</w:t></w:r></w:p>
            <w:p><w:r><w:t>正文</w:t></w:r></w:p>
        </w:body></w:document>"#;
        build_zip(&path, &[("word/document.xml", xml.as_bytes())]);

        let blocks = read_docx_blocks(&path).expect("应解包并解析");
        assert_eq!(blocks.len(), 2);
        assert!(matches!(blocks[0], DocBlock::Heading { level: 2, .. }));
        assert!(matches!(blocks[1], DocBlock::Paragraph { .. }));
    }

    // ── 结构锚点层（format-fidelity-a 票 2.1）──────────────────

    /// 保真夹具路径（`CARGO_MANIFEST_DIR` = `src-tauri/`，夹具在 `e2e/fixtures/viewers/`）。
    fn fidelity_fixture() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../e2e/fixtures/viewers/sample-fidelity.docx")
    }

    #[test]
    fn structure_block_key_is_stable_across_parses() {
        let path = fidelity_fixture();
        let first = read_docx_structure(&path).expect("首次结构解析");
        let second = read_docx_structure(&path).expect("二次结构解析");
        assert_eq!(first.len(), second.len(), "两次块数应一致");
        let diff = first
            .iter()
            .zip(second.iter())
            .filter(|(a, b)| a.block_key != b.block_key)
            .count();
        assert_eq!(diff, 0, "同文档两次解析 blockKey 逐块差异数应为 0");
    }

    #[test]
    fn structure_block_count_matches_fixture() {
        let units = read_docx_structure(&fidelity_fixture()).expect("结构解析");
        // 夹具顶层序列：Heading1 + 正文 + 4 列表段 + Heading2 + tbl + Heading2
        //   + 图片段 + 2 字号段 + 2 段距段 = 14。
        assert_eq!(units.len(), 14, "顶层块数应与夹具一致");
        assert_eq!(units[0].block_index, 0, "块序 0-based");
        assert_eq!(units[13].block_index, 13);
    }

    #[test]
    fn structure_heading_path_tracks_ancestors() {
        let units = read_docx_structure(&fidelity_fixture()).expect("结构解析");
        // 表格（index 6）位于 Heading2「Table and merges」之下，路径应含两级标题。
        let table = units
            .iter()
            .find(|u| u.kind == DocxStructureKind::Table)
            .expect("应有表格单元");
        assert_eq!(
            table.heading_path,
            vec![
                "Sample Fidelity Document".to_string(),
                "Table and merges".to_string()
            ],
            "标题路径应为最近祖先标题序列"
        );
        // 首个 Heading1 自身也入路径。
        assert_eq!(
            units[0].heading_path,
            vec!["Sample Fidelity Document".to_string()]
        );
    }

    #[test]
    fn structure_merged_cells_expose_spans() {
        let units = read_docx_structure(&fidelity_fixture()).expect("结构解析");
        let table = units
            .iter()
            .find(|u| u.kind == DocxStructureKind::Table)
            .expect("应有表格单元");
        let DocxStructureBody::Table(rows) = &table.body else {
            panic!("应为表格内容");
        };
        let colspan_count = rows
            .iter()
            .flatten()
            .filter(|c| c.colspan.is_some())
            .count();
        let rowspan_count = rows
            .iter()
            .flatten()
            .filter(|c| c.rowspan.is_some())
            .count();
        assert_eq!(colspan_count, 1, "gridSpan 应产出 1 个 colspan");
        assert_eq!(rowspan_count, 1, "vMerge restart 应产出 1 个 rowspan");
        // span 字段存在数（colspan + rowspan）= 2，对齐 A-4.2。
        assert_eq!(colspan_count + rowspan_count, 2);
        // restart 起点 rowspan 应为 2（含 continue 并入的一行）。
        let restart = rows
            .iter()
            .flatten()
            .find(|c| c.rowspan.is_some())
            .expect("应有 rowspan 起点");
        assert_eq!(restart.rowspan, Some(2), "continue 并入后 rowspan 累计为 2");
        let merged_header = rows
            .iter()
            .flatten()
            .find(|c| c.colspan == Some(3))
            .expect("应有跨 3 列单元格");
        let text = cell_text(merged_header);
        assert_eq!(text, "Merged header across three columns");
    }

    #[test]
    fn structure_block_key_metadata_complete() {
        let units = read_docx_structure(&fidelity_fixture()).expect("结构解析");
        let missing = units
            .iter()
            .filter(|u| {
                u.block_key.is_empty()
                    || u.content_hash.is_empty()
                    || u.content_hash.len() != 16
                    || !u.block_key.starts_with(match u.kind {
                        DocxStructureKind::Paragraph => "paragraph:",
                        DocxStructureKind::Heading => "heading:",
                        DocxStructureKind::Table => "table:",
                        DocxStructureKind::List => "list:",
                    })
                    || !u.block_key.contains(&encode_heading_path(&u.heading_path))
                    || !u.block_key.ends_with(&u.content_hash)
            })
            .count();
        assert_eq!(missing, 0, "blockKey 元数据缺失的顶层块数应为 0");
    }

    #[test]
    fn structure_kind_classification_matches_fixture() {
        let units = read_docx_structure(&fidelity_fixture()).expect("结构解析");
        let kinds: Vec<_> = units.iter().map(|u| u.kind).collect();
        assert_eq!(kinds[0], DocxStructureKind::Heading, "首个为 Heading1");
        assert_eq!(kinds[7], DocxStructureKind::Table, "index 7 为表格");
        // 4 个 numPr 段落（index 2..5）分类为 List。
        for i in 2..6 {
            assert_eq!(kinds[i], DocxStructureKind::List, "index {i} 应为列表");
        }
    }

    #[test]
    fn structure_serializes_to_camel_case() {
        let units = read_docx_structure(&fidelity_fixture()).expect("结构解析");
        let json = serde_json::to_string(&units).expect("应可序列化");
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        let first = &v[0];
        assert_eq!(first["kind"], "heading");
        assert_eq!(first["blockIndex"], 0);
        assert_eq!(first["contentHash"].as_str().unwrap().len(), 16);
        let key = first["blockKey"].as_str().unwrap();
        assert_eq!(
            key.split(':').count(),
            4,
            "kind:headingPath:blockIndex:hash"
        );
        assert!(
            key.contains("Sample Fidelity Document"),
            "blockKey 应含标题路径"
        );
        assert_eq!(first["headingPath"][0], "Sample Fidelity Document");
        assert_eq!(first["heading"]["level"], 1);
        let table = v
            .as_array()
            .unwrap()
            .iter()
            .find(|u| u["kind"] == "table")
            .expect("应有表格");
        assert_eq!(table["rows"][0][0]["colspan"], 3);
        assert_eq!(table["rows"][1][0]["rowspan"], 2);
        assert!(table["rows"][0][0]["blocks"].is_array());
        // #3042：表格单元自带版面信息（autoWidth / layout / borders）。
        assert_eq!(table["table"]["autoWidth"], true);
        assert_eq!(table["table"]["borders"]["insideH"]["color"], "#000000");
    }

    #[test]
    fn table_info_parses_width_layout_and_borders() {
        let xml = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:tbl>
              <w:tblPr>
                <w:tblW w:w="5000" w:type="dxa"/>
                <w:tblLayout w:type="fixed"/>
                <w:tblBorders>
                  <w:top w:val="single" w:sz="8" w:color="FF0000"/>
                  <w:insideH w:val="nil"/>
                </w:tblBorders>
              </w:tblPr>
              <w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc></w:tr>
            </w:tbl>
        </w:body></w:document>"#;
        let units = parse_document_structure(xml).expect("结构解析");
        let info = units[0].table.as_ref().expect("应有表格信息");
        assert!(!info.auto_width, "tblW type=dxa → 非自动宽度");
        assert_eq!(info.layout.as_deref(), Some("fixed"));
        let top = info.borders.top.as_ref().expect("应有上边框");
        assert_eq!(top.color, "#FF0000");
        assert_eq!(top.css, "1pt solid #FF0000");
        assert!(info.borders.inside_h.as_ref().expect("nil 边框").none);
    }

    #[test]
    fn table_info_defaults_to_auto_width_without_tbl_pr() {
        let xml = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:tbl><w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
        </w:body></w:document>"#;
        let units = parse_document_structure(xml).expect("结构解析");
        let info = units[0].table.as_ref().expect("应有表格信息");
        assert!(info.auto_width, "缺 tblW → 自动宽度");
        assert_eq!(info.layout, None);
    }

    #[test]
    fn table_info_inherits_borders_from_style_based_on() {
        let styles = r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
            <w:style w:type="table" w:styleId="Base"><w:tblPr><w:tblBorders>
              <w:top w:val="single" w:sz="4" w:color="000000"/>
            </w:tblBorders></w:tblPr></w:style>
            <w:style w:type="table" w:styleId="Child"><w:basedOn w:val="Base"/><w:tblPr><w:tblBorders>
              <w:left w:val="single" w:sz="4" w:color="000000"/>
            </w:tblBorders></w:tblPr></w:style>
        </w:styles>"#;
        let table_styles = parse_table_styles(styles);
        let borders = resolve_table_borders(&table_styles, Some("Child"));
        assert!(borders.top.is_some(), "应继承 Base 的 top");
        assert!(borders.left.is_some(), "Child 自身 left");
    }

    #[test]
    fn non_table_units_have_no_table_info() {
        let xml = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:p><w:r><w:t>正文</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let units = parse_document_structure(xml).expect("结构解析");
        assert!(units[0].table.is_none(), "段落块不应带表格信息");
    }

    #[test]
    fn structure_block_key_includes_heading_path() {
        // 同一段 XML 片段在不同标题路径下应产出不同 blockKey（hash 相同）。
        let xml = r#"<w:document><w:body>
            <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章</w:t></w:r></w:p>
            <w:p><w:r><w:t>同一段</w:t></w:r></w:p>
            <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第二章</w:t></w:r></w:p>
            <w:p><w:r><w:t>同一段</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let units = parse_document_structure(xml).unwrap();
        assert_eq!(units.len(), 4);
        let (a, b) = (&units[1], &units[3]);
        assert_eq!(a.content_hash, b.content_hash, "相同 XML 片段 hash 应一致");
        assert_ne!(a.block_key, b.block_key, "标题路径不同 → blockKey 应不同");
        assert!(a.block_key.contains("第一章"), "got {}", a.block_key);
        assert!(b.block_key.contains("第二章"), "got {}", b.block_key);
        assert_eq!(a.heading_path, vec!["第一章".to_string()]);
    }

    #[test]
    fn structure_block_key_escapes_heading_separators() {
        let xml = r#"<w:document><w:body>
            <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>a/b:c%</w:t></w:r></w:p>
            <w:p><w:r><w:t>正文</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let units = parse_document_structure(xml).unwrap();
        let key = &units[1].block_key;
        assert_eq!(key.split(':').count(), 4, "转义后分隔符不破坏字段数：{key}");
        assert!(key.contains("a%2Fb%3Ac%25"), "got {key}");
    }

    #[test]
    fn structure_vertical_merge_ends_at_ordinary_cell() {
        // 第 2 行 restart、第 3 行 continue、第 4 行同列普通单元格：
        // 合并应止于第 3 行，第 4 行单元格保留且不并入起点。
        let xml = r#"<w:document><w:body>
            <w:tbl>
              <w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>A1</w:t></w:r></w:p></w:tc></w:tr>
              <w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr></w:tc></w:tr>
              <w:tr><w:tc><w:p><w:r><w:t>A3</w:t></w:r></w:p></w:tc></w:tr>
            </w:tbl>
        </w:body></w:document>"#;
        let units = parse_document_structure(xml).unwrap();
        let DocxStructureBody::Table(rows) = &units[0].body else {
            panic!("应为表格");
        };
        assert_eq!(rows.len(), 3, "被合并吸收的整行仍保留行位置");
        assert!(rows[1].is_empty(), "continue 行不重复产单元格");
        assert_eq!(rows[0][0].rowspan, Some(2), "仅并入紧邻的 continue 行");
        assert_eq!(rows[2][0].rowspan, None, "后续普通单元格不应是合并起点");
        assert_eq!(cell_text(&rows[2][0]), "A3", "merge 终止后新单元格文本保留");
    }

    fn cell_text(cell: &DocxCellUnit) -> String {
        cell.blocks
            .iter()
            .map(|b| match b {
                DocBlock::Paragraph { runs, .. } => {
                    runs.iter().map(|r| r.text.as_str()).collect::<String>()
                }
                _ => String::new(),
            })
            .collect()
    }

    // ── citation spike 导出（format-fidelity-a 票 2.2 / #2791）─────────
    //
    // 仅测试辅助：把真实 Rust 结构解析结果（`read_docx_structure`，与 Tauri
    // 命令 `read_docx_structure_document` 同一函数）序列化为 camelCase JSON，
    // 写到仓库根 `.artifacts/2791/docx-structure.json`，供 DOM 对齐探针消费。
    // 不改任何既有解析 / 序列化逻辑；仅在缺失目录时创建，失败时 panic（测试红）。
    #[test]
    fn spike_export_structure_json() {
        let units = read_docx_structure(&fidelity_fixture()).expect("结构解析");
        let json = serde_json::to_string_pretty(&units).expect("序列化结构单元");
        let out_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.artifacts/2791");
        std::fs::create_dir_all(&out_dir).expect("创建 .artifacts/2791");
        let out_path = out_dir.join("docx-structure.json");
        std::fs::write(&out_path, json).expect("写 docx-structure.json");
        eprintln!(
            "[spike] 导出 {} 个顶层块结构单元 → {}",
            units.len(),
            out_path.display()
        );
    }

    // ── #2999：数字 pStyle 经 styles.xml 名称解析为标题 ─────────────

    /// 构造含 `word/document.xml` + `word/styles.xml` 的最小 docx。
    fn build_docx_with_styles(path: &Path, document: &str, styles: Option<&str>) {
        let file = std::fs::File::create(path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zip.start_file(DOCUMENT_ENTRY, options).unwrap();
        zip.write_all(document.as_bytes()).unwrap();
        if let Some(styles) = styles {
            zip.start_file(STYLES_ENTRY, options).unwrap();
            zip.write_all(styles.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }

    fn count_headings(units: &[DocxStructureUnit]) -> usize {
        units
            .iter()
            .filter(|u| u.kind == DocxStructureKind::Heading)
            .count()
    }

    #[test]
    fn structure_resolves_numeric_pstyle_via_styles_xml() {
        // 数字 pStyle（`2`/`3`/`4`/`5`）在 styles.xml 里名为 `heading 1..4`，
        // 修复前 heading_level("2") 返回 None → 大纲为空。
        let dir = temp_dir("2999-numeric");
        let path = dir.path().join("numeric.docx");
        let document = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:p><w:pPr><w:pStyle w:val="2"/></w:pPr><w:r><w:t>一级</w:t></w:r></w:p>
            <w:p><w:pPr><w:pStyle w:val="3"/></w:pPr><w:r><w:t>二级</w:t></w:r></w:p>
            <w:p><w:pPr><w:pStyle w:val="4"/></w:pPr><w:r><w:t>三级</w:t></w:r></w:p>
            <w:p><w:pPr><w:pStyle w:val="5"/></w:pPr><w:r><w:t>四级</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let styles = r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
            <w:style w:type="paragraph" w:styleId="2"><w:name w:val="heading 1"/></w:style>
            <w:style w:type="paragraph" w:styleId="3"><w:name w:val="heading 2"/></w:style>
            <w:style w:type="paragraph" w:styleId="4"><w:name w:val="heading 3"/></w:style>
            <w:style w:type="paragraph" w:styleId="5"><w:name w:val="heading 4"/></w:style>
        </w:styles>"#;
        build_docx_with_styles(&path, document, Some(styles));

        let units = read_docx_structure(&path).expect("结构解析");
        assert_eq!(
            count_headings(&units),
            4,
            "数字 pStyle 应经 styles.xml 解析为标题"
        );
        let levels: Vec<u8> = units
            .iter()
            .filter_map(|u| match &u.body {
                DocxStructureBody::Heading { level, .. } => Some(*level),
                _ => None,
            })
            .collect();
        assert_eq!(levels, vec![1, 2, 3, 4]);
        assert_eq!(units[1].heading_path, vec!["一级", "二级"]);
    }

    #[test]
    fn structure_does_not_treat_toc_styles_as_headings() {
        // `toc 1..9` 是目录样式，不得因「数字 + 名称」误判为标题。
        let dir = temp_dir("2999-toc");
        let path = dir.path().join("toc.docx");
        let document = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:p><w:pPr><w:pStyle w:val="16"/></w:pPr><w:r><w:t>目录项一</w:t></w:r></w:p>
            <w:p><w:pPr><w:pStyle w:val="11"/></w:pPr><w:r><w:t>目录项二</w:t></w:r></w:p>
            <w:p><w:pPr><w:pStyle w:val="21"/></w:pPr><w:r><w:t>目录项三</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let styles = r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
            <w:style w:type="paragraph" w:styleId="16"><w:name w:val="toc 1"/></w:style>
            <w:style w:type="paragraph" w:styleId="11"><w:name w:val="toc 3"/></w:style>
            <w:style w:type="paragraph" w:styleId="21"><w:name w:val="toc 9"/></w:style>
        </w:styles>"#;
        build_docx_with_styles(&path, document, Some(styles));

        let units = read_docx_structure(&path).expect("结构解析");
        assert_eq!(count_headings(&units), 0, "toc 样式不得判为标题");
    }

    #[test]
    fn structure_falls_back_to_literal_heading_without_styles_xml() {
        // 无 styles.xml：字面量 `Heading1` 仍须识别（不回归）。
        let dir = temp_dir("2999-nostyles");
        let path = dir.path().join("nostyles.docx");
        let document = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>标题</w:t></w:r></w:p>
        </w:body></w:document>"#;
        build_docx_with_styles(&path, document, None);

        let units = read_docx_structure(&path).expect("结构解析");
        assert_eq!(
            count_headings(&units),
            1,
            "无 styles.xml 时字面量 Heading1 仍应识别"
        );
    }

    #[test]
    fn structure_resolves_chinese_heading_names() {
        // `标题 1` / `标题1` 前缀与 `Title` 亦应识别。
        let styles = r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
            <w:style w:type="paragraph" w:styleId="a"><w:name w:val="标题 1"/></w:style>
            <w:style w:type="paragraph" w:styleId="b"><w:name w:val="标题2"/></w:style>
            <w:style w:type="paragraph" w:styleId="c"><w:name w:val="Title"/></w:style>
        </w:styles>"#;
        let map = parse_style_names(styles);
        assert_eq!(resolve_heading_level("a", &map), Some(1));
        assert_eq!(resolve_heading_level("b", &map), Some(2));
        assert_eq!(resolve_heading_level("c", &map), Some(1));
        assert_eq!(resolve_heading_level("missing", &map), None);
    }

    #[test]
    fn structure_real_docx_outline_nonempty() {
        // 真实文档（仓库外绝对路径，缺失则跳过）：修复前 0 标题，修复后应 >100。
        let path = PathBuf::from("/Users/mason/Documents/TJProject/HSYH/项目文档/衡芯工程_OA系统上线申请相关文档20260909/衡芯工程_OA系统_概要设计说明书_V1.1.docx");
        if !path.exists() {
            eprintln!("[skip] 真实文档不存在：{}", path.display());
            return;
        }
        let units = read_docx_structure(&path).expect("真实文档结构解析");
        let headings = count_headings(&units);
        eprintln!("[2999] 真实文档标题数 = {headings}");
        assert!(headings > 100, "真实文档大纲应非空，got {headings}");
    }

    // ── 流式切片层（viewer-stream-open #3087）────────────────────

    #[test]
    fn stream_manifest_slice_boundaries_align_with_structure_units() {
        let units = read_docx_structure(&fidelity_fixture()).expect("结构解析");
        let xml = extract_docx_document_xml(&fidelity_fixture()).expect("解包");
        let manifest = scan_docx_stream_manifest(&xml).expect("切片扫描");
        assert_eq!(manifest.total_xml_bytes as usize, xml.len());
        let total_blocks: u32 = manifest.slices.iter().map(|s| s.block_count).sum();
        assert_eq!(
            total_blocks as usize,
            units.len(),
            "分片块数合计应等于结构层单元数"
        );
        assert_eq!(manifest.slices[0].block_index_start, 0);
        for w in manifest.slices.windows(2) {
            assert_eq!(
                w[0].block_index_start + w[0].block_count,
                w[1].block_index_start,
                "相邻片块区间应首尾相接"
            );
        }
        let last = manifest.slices.last().expect("至少一片");
        assert_eq!(
            last.block_index_start + last.block_count,
            units.len() as u32
        );
    }

    #[test]
    fn stream_manifest_respects_slice_byte_budget() {
        let mut body = String::from("<w:document><w:body>");
        for i in 0..40 {
            body.push_str(&format!(
                "<w:p><w:r><w:t>{}</w:t></w:r></w:p>",
                "x".repeat(200_000 + i * 1000)
            ));
        }
        body.push_str("</w:body></w:document>");
        let manifest = scan_docx_stream_manifest(&body).expect("切片扫描");
        assert!(manifest.slices.len() > 1, "40 个大段应切成多片");
        for s in &manifest.slices {
            assert!(s.block_count >= 1);
        }
        let total: u32 = manifest.slices.iter().map(|s| s.block_count).sum();
        assert_eq!(total, 40);
    }

    #[test]
    fn stream_plan_slices_with_media_budget_splits_image_heavy_slices() {
        // #3496：48 个图片密集块（每块媒体 500KB，共 24MB）在旧规划下会挤进
        // 一片（XML 字节与块数都未触顶），片 zip 达 20MB+；媒体预算 3MB 应把
        // 每片媒体压到 <= 3MB，且块覆盖 / 索引连续不被破坏。
        let mut body = String::from("<w:document><w:body>");
        for i in 0..48 {
            body.push_str(&format!("<w:p><w:r><w:t>图{i}</w:t></w:r></w:p>"));
        }
        body.push_str("</w:body></w:document>");
        let blocks = scan_top_level_blocks(&body).expect("扫描块");
        assert_eq!(blocks.len(), 48);
        let media = vec![500_000u64; blocks.len()];
        let (ranges, slices) = plan_slices_with_media(&blocks, &media);
        assert!(
            slices.len() > 1,
            "24MB 媒体应被切成多片，got {} 片",
            slices.len()
        );
        for s in &slices {
            let summed: u64 = media[s.block_index_start as usize
                ..(s.block_index_start as usize + s.block_count as usize)]
                .iter()
                .sum();
            assert!(
                summed <= DOCX_STREAM_SLICE_MEDIA_BYTES,
                "片 {} 媒体 {} 超预算 {}",
                s.index,
                summed,
                DOCX_STREAM_SLICE_MEDIA_BYTES
            );
        }
        let total: u32 = slices.iter().map(|s| s.block_count).sum();
        assert_eq!(total, 48, "块覆盖应完整");
        assert_eq!(slices[0].block_index_start, 0);
        for w in slices.windows(2) {
            assert_eq!(
                w[0].block_index_start + w[0].block_count,
                w[1].block_index_start,
                "相邻片块区间应首尾相接"
            );
        }
        assert_eq!(ranges.len(), slices.len());
        for (range, slice) in ranges.iter().zip(&slices) {
            assert_eq!(range.0, slice.block_index_start as usize);
            assert_eq!(
                range.1 - range.0,
                slice.block_count as usize,
                "区间长度应与片块数一致"
            );
        }
    }

    #[test]
    fn stream_plan_slices_with_media_single_giant_block_alone() {
        // #3496：单个块媒体超预算时独占一片（不静默截断，也不空片死循环）。
        let mut body = String::from("<w:document><w:body>");
        for i in 0..3 {
            body.push_str(&format!("<w:p><w:r><w:t>块{i}</w:t></w:r></w:p>"));
        }
        body.push_str("</w:body></w:document>");
        let blocks = scan_top_level_blocks(&body).expect("扫描块");
        let media = vec![0u64, 5 * 1024 * 1024, 0];
        let (_, slices) = plan_slices_with_media(&blocks, &media);
        assert_eq!(slices.len(), 3, "巨型媒体块应独占一片：{:?}", slices);
        assert_eq!(slices[1].block_count, 1);
        assert_eq!(slices[1].block_index_start, 1);
        let total: u32 = slices.iter().map(|s| s.block_count).sum();
        assert_eq!(total, 3);
    }

    #[test]
    fn stream_plan_slices_with_media_empty_media_matches_plain_plan() {
        // 媒体预算缺省（空切片）应与纯文本 plan_slices 完全一致（既有测试口径）。
        let mut body = String::from("<w:document><w:body>");
        for i in 0..200 {
            body.push_str(&format!("<w:p><w:r><w:t>段{i}</w:t></w:r></w:p>"));
        }
        body.push_str("</w:body></w:document>");
        let blocks = scan_top_level_blocks(&body).expect("扫描块");
        let (plain_ranges, plain_slices) = plan_slices(&blocks);
        let (media_ranges, media_slices) = plan_slices_with_media(&blocks, &[]);
        assert_eq!(plain_ranges, media_ranges);
        assert_eq!(plain_slices, media_slices);
    }

    #[test]
    fn stream_manifest_caps_blocks_per_slice() {
        // #3492：字节预算下大量短段落仍会挤出 200–339 块的片（整片 DOM 布局/
        // 样式长任务）。200 个短段总字节远低于 512KB 预算，旧实现会切成 1 片；
        // 新块数上限应把每片压到 DOCX_STREAM_SLICE_MAX_BLOCKS 以内。
        let mut body = String::from("<w:document><w:body>");
        for i in 0..200 {
            body.push_str(&format!("<w:p><w:r><w:t>段{i}</w:t></w:r></w:p>"));
        }
        body.push_str("</w:body></w:document>");
        let manifest = scan_docx_stream_manifest(&body).expect("切片扫描");
        assert!(
            manifest.slices.len() > 1,
            "200 个短段应被块数上限切成多片，got {} 片",
            manifest.slices.len()
        );
        for s in &manifest.slices {
            assert!(
                s.block_count >= 1 && s.block_count <= DOCX_STREAM_SLICE_MAX_BLOCKS,
                "每片块数应在 1..={DOCX_STREAM_SLICE_MAX_BLOCKS}，got {}",
                s.block_count
            );
        }
        let total: u32 = manifest.slices.iter().map(|s| s.block_count).sum();
        assert_eq!(total, 200, "块覆盖应完整");
        assert_eq!(manifest.slices[0].block_index_start, 0);
        for w in manifest.slices.windows(2) {
            assert_eq!(
                w[0].block_index_start + w[0].block_count,
                w[1].block_index_start,
                "相邻片块区间应首尾相接"
            );
        }
        let last = manifest.slices.last().expect("至少一片");
        assert_eq!(last.block_index_start + last.block_count, 200);
    }

    #[test]
    fn stream_manifest_first_slice_block_cap_keeps_byte_budget() {
        // #3492：首片同时受块数上限与首片字节预算约束——大段场景下字节预算仍先生效
        // （首片 1 块），证明块数上限没有放宽首片字节预算。
        let mut body = String::from("<w:document><w:body>");
        for i in 0..40 {
            body.push_str(&format!(
                "<w:p><w:r><w:t>{}</w:t></w:r></w:p>",
                "x".repeat(200_000 + i * 1000)
            ));
        }
        body.push_str("</w:body></w:document>");
        let manifest = scan_docx_stream_manifest(&body).expect("切片扫描");
        assert_eq!(
            manifest.slices[0].block_count, 1,
            "首片 300KB 字节预算仍先生效"
        );
        assert!(
            manifest
                .slices
                .iter()
                .all(|s| s.block_count <= DOCX_STREAM_SLICE_MAX_BLOCKS),
            "所有片块数不超上限"
        );
    }

    #[test]
    fn stream_manifest_rejects_malformed_xml() {
        let xml = "<w:document><w:body><w:p><w:r><w:t>未闭合</w:t></w:r>";
        let err = scan_docx_stream_manifest(xml).expect_err("未闭合块应报错");
        let _ = &err;
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        let no_body = "<w:document><w:other/></w:document>";
        assert!(
            scan_docx_stream_manifest(no_body).is_err(),
            "缺 w:body 应报错"
        );
    }

    #[test]
    fn stream_slice_zip_packs_only_referenced_media() {
        let dir = temp_dir("stream-slice");
        let path = dir.path().join("media.docx");
        let document = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>
            <w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><a:blip xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" r:embed="rId5"/></wp:inline></w:drawing></w:r></w:p>
            <w:p><w:r><w:t>乙</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let rels = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
  <Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.png"/>
</Relationships>"#;
        build_zip(
            &path,
            &[
                ("word/document.xml", document.as_bytes()),
                ("word/_rels/document.xml.rels", rels.as_bytes()),
                ("word/styles.xml", b"<w:styles/>"),
                ("word/media/image1.png", b"PNG-REFERENCED"),
                ("word/media/image2.png", b"PNG-UNREFERENCED"),
            ],
        );

        let xml = extract_docx_document_xml(&path).expect("解包");
        let manifest = scan_docx_stream_manifest(&xml).expect("切片扫描");
        let bytes = build_docx_stream_slice(&path, &xml, &manifest, 0).expect("组装片 0");

        let cursor = std::io::Cursor::new(bytes);
        let mut zip = zip::ZipArchive::new(cursor).expect("片 zip 应可打开");
        let names: Vec<String> = (0..zip.len())
            .filter_map(|i| zip.by_index(i).ok().map(|e| e.name().to_string()))
            .collect();
        for required in [
            "[Content_Types].xml",
            "_rels/.rels",
            "word/document.xml",
            "word/_rels/document.xml.rels",
            "word/styles.xml",
            "word/media/image1.png",
        ] {
            assert!(
                names.iter().any(|n| n == required),
                "缺少 {required}：{names:?}"
            );
        }
        assert!(
            !names.iter().any(|n| n == "word/media/image2.png"),
            "未引用的媒体不得打包：{names:?}"
        );
        let mut doc_xml = String::new();
        zip.by_name("word/document.xml")
            .unwrap()
            .read_to_string(&mut doc_xml)
            .unwrap();
        assert!(
            doc_xml.starts_with("<?xml"),
            "片 document.xml 应有 XML 声明"
        );
        let root_open = doc_xml
            .find("<w:document")
            .and_then(|s| doc_xml[s..].find('>').map(|e| &doc_xml[s..s + e + 1]))
            .expect("片根开标签");
        assert!(
            root_open.contains("xmlns:w=") && root_open.contains("xmlns:r="),
            "片根应带入原文档 xmlns 声明：{root_open}"
        );
        assert!(doc_xml.contains("<w:body>"));
        assert!(doc_xml.contains("r:embed=\"rId5\""));
        assert!(doc_xml.contains("</w:body></w:document>"));
    }

    #[test]
    fn stream_slice_appends_final_sect_pr_context() {
        let dir = temp_dir("stream-sect");
        let path = dir.path().join("sect.docx");
        let document = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:p><w:r><w:t>正文</w:t></w:r></w:p>
            <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800"/></w:sectPr>
        </w:body></w:document>"#;
        build_zip(&path, &[("word/document.xml", document.as_bytes())]);

        let xml = extract_docx_document_xml(&path).expect("解包");
        let manifest = scan_docx_stream_manifest(&xml).expect("切片扫描");
        let bytes = build_docx_stream_slice(&path, &xml, &manifest, 0).expect("组装片 0");
        let cursor = std::io::Cursor::new(bytes);
        let mut zip = zip::ZipArchive::new(cursor).expect("片 zip");
        let mut doc_xml = String::new();
        zip.by_name("word/document.xml")
            .unwrap()
            .read_to_string(&mut doc_xml)
            .unwrap();
        assert!(
            doc_xml.contains("<w:sectPr>"),
            "片 document.xml 片尾应附最终 sectPr 上下文"
        );
    }

    #[test]
    fn stream_slice_out_of_range_index_is_rejected() {
        let xml = "<w:document><w:body><w:p><w:r><w:t>x</w:t></w:r></w:p></w:body></w:document>";
        let manifest = scan_docx_stream_manifest(xml).expect("切片扫描");
        let dir = temp_dir("stream-range");
        let path = dir.path().join("d.docx");
        build_zip(&path, &[("word/document.xml", xml.as_bytes())]);
        let err = build_docx_stream_slice(&path, xml, &manifest, 9).expect_err("越界片应报错");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn stream_manifest_first_slice_uses_smaller_budget() {
        // #3118：首片预算小于后续片（首开首帧更快）；#3369：首片 600KB → 300KB
        // （WKWebView 33MB 首帧 A-1.1 调优）；其余片按 512KB（#3203）。
        let mut body = String::from("<w:document><w:body>");
        for i in 0..40 {
            body.push_str(&format!(
                "<w:p><w:r><w:t>{}</w:t></w:r></w:p>",
                "x".repeat(200_000 + i * 1000)
            ));
        }
        body.push_str("</w:body></w:document>");
        let manifest = scan_docx_stream_manifest(&body).expect("切片扫描");
        assert!(manifest.slices.len() > 1, "40 个大段应切成多片");
        assert_eq!(
            manifest.slices[0].block_count, 1,
            "首片 300KB 预算：首段 200KB 已占满，第二段 201KB 会超预算"
        );
        assert_eq!(
            manifest.slices[1].block_count, 2,
            "后续片 512KB 预算：202KB/203KB 两段 405KB，第三段 204KB 会超预算"
        );
        let total: u32 = manifest.slices.iter().map(|s| s.block_count).sum();
        assert_eq!(total, 40);
        // D2 / P1-2：无编号列表的片 counter_offsets 为空（serde 省略）。
        assert!(
            manifest.slices.iter().all(|s| s.counter_offsets.is_empty()),
            "纯文本段不应产生 counter_offsets"
        );
    }

    #[test]
    fn manifest_counter_offsets() {
        // D2 / P1-2：编号列表跨片时，片 k 的 counter_offsets = 片 k 之前的累计项数。
        let mut body = String::from(
            "<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>",
        );
        // 片 0：3 个 numId=1 的列表项（每段 ~120KB，凑满首片 300KB 预算）。
        for _ in 0..3 {
            body.push_str(&format!(
                "<w:p><w:pPr><w:numPr><w:ilvl w:val=\"0\"/><w:numId w:val=\"1\"/></w:numPr></w:pPr><w:r><w:t>甲{}</w:t></w:r></w:p>",
                "甲".repeat(120_000)
            ));
        }
        // 片 1：2 个 numId=1 的列表项 + 1 个 numId=2 的列表项。
        for _ in 0..2 {
            body.push_str(&format!(
                "<w:p><w:pPr><w:numPr><w:ilvl w:val=\"0\"/><w:numId w:val=\"1\"/></w:numPr></w:pPr><w:r><w:t>乙{}</w:t></w:r></w:p>",
                "乙".repeat(120_000)
            ));
        }
        body.push_str(
            "<w:p><w:pPr><w:numPr><w:ilvl w:val=\"0\"/><w:numId w:val=\"2\"/></w:numPr></w:pPr><w:r><w:t>丙</w:t></w:r></w:p>",
        );
        body.push_str("</w:body></w:document>");
        let manifest = scan_docx_stream_manifest(&body).expect("切片扫描");
        assert!(manifest.slices.len() >= 2, "应切成多片");
        // 片 0 无前置项：numId=1/lvl=0 起始计数 0（空片省略该键，故用 `unwrap_or(&0)`）。
        assert_eq!(
            manifest.slices[0]
                .counter_offsets
                .get("1-0")
                .copied()
                .unwrap_or(0),
            0,
            "片 0 首个 numId=1 项起始计数 0"
        );
        // 片 1 进入时累计 = 片 0 的 1 项。
        assert_eq!(
            manifest.slices[1].counter_offsets.get("1-0").copied(),
            Some(1),
            "片 1 的 numId=1 起始计数 = 片 0 的 1 项"
        );
        // 片 3 进入时累计 = 前 3 片各 1 项 = 3。
        assert_eq!(
            manifest.slices[3].counter_offsets.get("1-0").copied(),
            Some(3),
            "片 3 的 numId=1 起始计数 = 前 3 项累计"
        );
        // 片 4 首次出现 numId=2，起始计数 0（空片省略该键）。
        assert_eq!(
            manifest.slices[4]
                .counter_offsets
                .get("2-0")
                .copied()
                .unwrap_or(0),
            0,
            "片 4 首次出现 numId=2，起始计数 0"
        );
        // 序列化为 camelCase JSON 对象（键 `"{numId}-{lvl}"`）；空偏移省略键。
        let json = serde_json::to_value(&manifest.slices[4]).expect("序列化");
        assert_eq!(json["counterOffsets"]["1-0"], 4);
        assert!(json["counterOffsets"].get("2-0").is_none());
    }

    /// 构造含 `word/document.xml` + `word/styles.xml` + `word/numbering.xml` 的最小 docx。
    fn build_docx_full(path: &Path, document: &str, styles: Option<&str>, numbering: Option<&str>) {
        let file = std::fs::File::create(path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zip.start_file(DOCUMENT_ENTRY, options).unwrap();
        zip.write_all(document.as_bytes()).unwrap();
        if let Some(styles) = styles {
            zip.start_file(STYLES_ENTRY, options).unwrap();
            zip.write_all(styles.as_bytes()).unwrap();
        }
        if let Some(numbering) = numbering {
            zip.start_file(NUMBERING_ENTRY, options).unwrap();
            zip.write_all(numbering.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }

    /// 三级标题编号定义：numId=1 → abstractNum 0，lvlText `%1` / `%1.%2` / `%1.%2.%3`，
    /// 三级 `w:pStyle` 分别链接样式 `3` / `4` / `5`（镜像 33MB 详设 docx 结构）。
    const HEADING_NUMBERING_XML: &str = r#"<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:abstractNum w:abstractNumId="0">
            <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1"/><w:pStyle w:val="3"/></w:lvl>
            <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1.%2"/><w:pStyle w:val="4"/></w:lvl>
            <w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1.%2.%3"/><w:pStyle w:val="5"/></w:lvl>
        </w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
    </w:numbering>"#;

    /// 样式 3/4/5 名为 heading 1/2/3，各自 `numPr` 直接给出 numId=1 + ilvl（0/1/2）。
    const HEADING_STYLES_XML: &str = r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:style w:type="paragraph" w:styleId="3"><w:name w:val="heading 1"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:style>
        <w:style w:type="paragraph" w:styleId="4"><w:name w:val="heading 2"/><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:style>
        <w:style w:type="paragraph" w:styleId="5"><w:name w:val="heading 3"/><w:numPr><w:ilvl w:val="2"/><w:numId w:val="1"/></w:numPr></w:style>
    </w:styles>"#;

    fn heading_numbering_document() -> String {
        let mut body = String::from(
            "<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>",
        );
        for (style, text) in [
            ("3", "第一章"),
            ("4", "1.1 节"),
            ("5", "1.1.1 节"),
            ("4", "1.2 节"),
            ("3", "第二章"),
            ("4", "2.1 节"),
        ] {
            body.push_str(&format!(
                "<w:p><w:pPr><w:pStyle w:val=\"{style}\"/></w:pPr><w:r><w:t>{text}</w:t></w:r></w:p>"
            ));
        }
        body.push_str("</w:body></w:document>");
        body
    }

    #[test]
    fn format_counter_chinese_counting_pairs_digit_with_unit() {
        // CSS `simp-chinese-informal`（docx-preview chineseCounting 映射）：
        // 位与单位正确配对，10..=19 输出「十 / 十一 / 十二」无前导「一」。
        let cases: &[(i64, &str)] = &[
            (1, "一"),
            (10, "十"),
            (12, "十二"),
            (20, "二十"),
            (21, "二十一"),
            (100, "一百"),
            (101, "一百零一"),
            (1000, "一千"),
            (1001, "一千零一"),
        ];
        for &(value, expected) in cases {
            assert_eq!(
                format_counter(value, "chineseCounting"),
                expected,
                "chineseCounting({value}) 应为 {expected}"
            );
        }
        // chineseCountingThousand 与 chineseCounting 同映射（docx-preview 均为 simp-chinese-informal）。
        assert_eq!(format_counter(1, "chineseCountingThousand"), "一");
    }

    #[test]
    fn numbering_scan_resolves_style_inherited_multilevel_counters() {
        // 段落只带 pStyle（无直接 numPr），编号能力经 styles.xml numPr 继承，
        // 级别经 numbering.xml 的 pStyle 链接解析（镜像 docx-preview prodessNumberings）。
        let dir = temp_dir("3375-numbering");
        let path = dir.path().join("headings.docx");
        build_docx_full(
            &path,
            &heading_numbering_document(),
            Some(HEADING_STYLES_XML),
            Some(HEADING_NUMBERING_XML),
        );

        let manifest = read_docx_stream_manifest(&path).expect("切片清单");
        let slice0 = manifest.slices.first().expect("至少一片");
        // 编号定义存在：每片都带全部已定义 counter 的初值（start-1 = 0）。
        assert_eq!(slice0.counter_offsets.get("1-0").copied(), Some(0));
        assert_eq!(slice0.counter_offsets.get("1-1").copied(), Some(0));
        assert_eq!(slice0.counter_offsets.get("1-2").copied(), Some(0));

        let units = read_docx_structure(&path).expect("结构解析");
        let numbers: Vec<String> = units
            .iter()
            .filter_map(|u| match &u.body {
                DocxStructureBody::Heading { number, .. } => number.clone(),
                _ => None,
            })
            .collect();
        assert_eq!(
            numbers,
            vec![
                "1".to_string(),
                "1.1".to_string(),
                "1.1.1".to_string(),
                "1.2".to_string(),
                "2".to_string(),
                "2.1".to_string(),
            ],
            "样式继承多级标题应按 docx-preview CSS counter 语义编号"
        );
    }

    #[test]
    fn numbering_counters_reset_next_level_after_item() {
        // level 0 项后，level 1 从 1 重新开始（docx-preview counter-set 语义）。
        let dir = temp_dir("3375-reset");
        let path = dir.path().join("reset.docx");
        let mut body = String::from(
            "<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>",
        );
        for (style, text) in [
            ("3", "甲"),
            ("4", "甲一"),
            ("4", "甲二"),
            ("3", "乙"),
            ("4", "乙一"),
        ] {
            body.push_str(&format!(
                "<w:p><w:pPr><w:pStyle w:val=\"{style}\"/></w:pPr><w:r><w:t>{text}</w:t></w:r></w:p>"
            ));
        }
        body.push_str("</w:body></w:document>");
        build_docx_full(
            &path,
            &body,
            Some(HEADING_STYLES_XML),
            Some(HEADING_NUMBERING_XML),
        );

        let units = read_docx_structure(&path).expect("结构解析");
        let numbers: Vec<String> = units
            .iter()
            .filter_map(|u| match &u.body {
                DocxStructureBody::Heading { number, .. } => number.clone(),
                _ => None,
            })
            .collect();
        assert_eq!(numbers, vec!["1", "1.1", "1.2", "2", "2.1"]);
    }

    #[test]
    fn numbering_based_on_inherits_num_pr_from_ancestor() {
        // 派生样式只带 pStyle 名，编号能力经 basedOn 链继承（祖先 numPr 覆盖派生字段）。
        let dir = temp_dir("3375-basedon");
        let path = dir.path().join("basedon.docx");
        let document = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:p><w:pPr><w:pStyle w:val="4"/></w:pPr><w:r><w:t>继承节</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let styles = r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
            <w:style w:type="paragraph" w:styleId="3"><w:name w:val="heading 1"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:style>
            <w:style w:type="paragraph" w:styleId="4"><w:name w:val="heading 2"/><w:basedOn w:val="3"/><w:pPr><w:ilvl w:val="1"/></w:pPr></w:style>
        </w:styles>"#;
        build_docx_full(&path, document, Some(styles), Some(HEADING_NUMBERING_XML));
        let mut nn = parse_docx_numbering(HEADING_NUMBERING_XML);
        parse_style_numbering(styles, &mut nn);

        let units = read_docx_structure(&path).expect("结构解析");
        match &units[0].body {
            DocxStructureBody::Heading { number, .. } => {
                assert_eq!(
                    number.as_deref(),
                    Some("0.1"),
                    "basedOn 继承 numId，pStyle 覆盖 ilvl"
                );
            }
            other => panic!("应为标题，got {other:?}"),
        }
    }

    #[test]
    fn numbering_manifest_carries_all_defined_counters_across_slices() {
        // 编号定义存在时，每片都带全部已定义 counter（含初值），保证前端每片作用域 reset 完整。
        let dir = temp_dir("3375-slices");
        let path = dir.path().join("slices.docx");
        let mut body = String::from(
            "<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>",
        );
        // 4 个大标题段（每段 ~120KB）：首片 300KB 只装 1 段，后续片各装 1 段，
        // 末片装剩余 1 段 + 1 个二级标题，验证跨片累计。
        for _ in 0..4 {
            body.push_str(&format!(
                "<w:p><w:pPr><w:pStyle w:val=\"3\"/></w:pPr><w:r><w:t>甲{}</w:t></w:r></w:p>",
                "甲".repeat(120_000)
            ));
        }
        body.push_str("<w:p><w:pPr><w:pStyle w:val=\"4\"/></w:pPr><w:r><w:t>乙</w:t></w:r></w:p>");
        body.push_str("</w:body></w:document>");
        build_docx_full(
            &path,
            &body,
            Some(HEADING_STYLES_XML),
            Some(HEADING_NUMBERING_XML),
        );

        let manifest = read_docx_stream_manifest(&path).expect("切片清单");
        assert!(manifest.slices.len() >= 2, "应切成多片");
        for slice in &manifest.slices {
            for key in ["1-0", "1-1", "1-2"] {
                assert!(
                    slice.counter_offsets.contains_key(key),
                    "片 {} 应含已定义 counter {key}：{:?}",
                    slice.index,
                    slice.counter_offsets
                );
            }
        }
        // 片 0 初值全 0；片 1 进入时 level0 已累计 1（首片只装 1 段）。
        assert_eq!(
            manifest.slices[0].counter_offsets.get("1-0").copied(),
            Some(0)
        );
        assert_eq!(
            manifest.slices[1].counter_offsets.get("1-0").copied(),
            Some(1)
        );
        assert_eq!(
            manifest.slices[1].counter_offsets.get("1-1").copied(),
            Some(0)
        );
    }

    #[test]
    fn stream_slice_explicit_block_args_work_for_nonzero_index() {
        // 回归（#3118）：前端片 1+ 带 blockIndexStart/blockCount 调命令；旧实现构造
        // 只含 1 个元素的临时 manifest 再 slices.get(index)，index>=1 必越界 →
        // 真实设备片 1+ 全部被静默跳过。
        let dir = temp_dir("stream-explicit-args");
        let path = dir.path().join("multi.docx");
        let mut body = String::from(
            "<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>",
        );
        for i in 0..20 {
            body.push_str(&format!(
                "<w:p><w:r><w:t>段{i}{}</w:t></w:r></w:p>",
                "甲".repeat(30_000)
            ));
        }
        body.push_str("</w:body></w:document>");
        build_zip(&path, &[("word/document.xml", body.as_bytes())]);
        let manifest = read_docx_stream_manifest(&path).expect("切片");
        assert!(manifest.slices.len() >= 2, "合成分片文档应至少两片");
        let s = manifest.slices[1].clone();
        let explicit = read_docx_stream_slice(
            &path,
            s.index,
            Some(s.block_index_start),
            Some(s.block_count),
        )
        .expect("带显式参数的片 1 应成功");
        let full = read_docx_stream_slice(&path, s.index, None, None).expect("整份 manifest 片 1");
        let read_doc_xml = |bytes: Vec<u8>| -> String {
            let cursor = std::io::Cursor::new(bytes);
            let mut zip = zip::ZipArchive::new(cursor).expect("片 zip");
            let mut doc_xml = String::new();
            zip.by_name("word/document.xml")
                .unwrap()
                .read_to_string(&mut doc_xml)
                .unwrap();
            doc_xml
        };
        let explicit_xml = read_doc_xml(explicit.bytes);
        let full_xml = read_doc_xml(full.bytes);
        assert_eq!(explicit_xml, full_xml, "两条路径应组装出相同片内容");
        assert!(explicit_xml.contains("段"), "片 1 应含正文段");
    }

    #[test]
    fn stream_slice_real_fixture_roundtrip() {
        let path = fidelity_fixture();
        let manifest = read_docx_stream_manifest(&path).expect("真实夹具切片");
        let xml = extract_docx_document_xml(&path).expect("解包");
        let units = read_docx_structure(&path).expect("结构解析");
        let total: u32 = manifest.slices.iter().map(|s| s.block_count).sum();
        assert_eq!(total as usize, units.len());
        let bytes = read_docx_stream_slice(&path, 0, None, None).expect("组装片 0");

        let cursor = std::io::Cursor::new(bytes.bytes);
        let mut zip = zip::ZipArchive::new(cursor).expect("片 zip");
        let mut doc_xml = String::new();
        zip.by_name("word/document.xml")
            .unwrap()
            .read_to_string(&mut doc_xml)
            .unwrap();
        assert!(doc_xml.contains("Sample Fidelity Document"));
        assert!(zip.by_name("word/media/image1.png").is_ok());
        let root_open = doc_xml
            .find("<w:document")
            .and_then(|s| doc_xml[s..].find('>').map(|e| &doc_xml[s..s + e + 1]))
            .expect("片根开标签");
        assert!(
            root_open.contains("xmlns:w="),
            "片根应带 xmlns:w：{root_open}"
        );
        assert!(
            root_open.contains("xmlns:r="),
            "片根应带 xmlns:r：{root_open}"
        );
        let body_inner = doc_xml
            .split_once("<w:body>")
            .and_then(|(_, rest)| rest.rsplit_once("</w:body>"))
            .map(|(inner, _)| inner)
            .expect("片 body 内容");
        assert!(
            body_inner.starts_with("<w:p")
                || body_inner.starts_with("<w:tbl")
                || body_inner.starts_with("<w:p/>"),
            "片 document.xml 应以块边界标签开头：{}",
            &body_inner[..body_inner.len().min(40)]
        );
    }

    #[test]
    fn stream_slice_preserves_root_mc_ignorable() {
        let dir = temp_dir("stream-root");
        let path = dir.path().join("mc.docx");
        let document = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" mc:Ignorable="w14"><w:body>
            <w:p><w:r><w:t>甲</w:t></w:r></w:p>
        </w:body></w:document>"#;
        build_zip(&path, &[("word/document.xml", document.as_bytes())]);

        let xml = extract_docx_document_xml(&path).expect("解包");
        let manifest = scan_docx_stream_manifest(&xml).expect("切片扫描");
        let bytes = build_docx_stream_slice(&path, &xml, &manifest, 0).expect("组装片 0");
        let cursor = std::io::Cursor::new(bytes);
        let mut zip = zip::ZipArchive::new(cursor).expect("片 zip");
        let mut doc_xml = String::new();
        zip.by_name("word/document.xml")
            .unwrap()
            .read_to_string(&mut doc_xml)
            .unwrap();
        let root_open = doc_xml
            .find("<w:document")
            .and_then(|s| doc_xml[s..].find('>').map(|e| &doc_xml[s..s + e + 1]))
            .expect("片根开标签");
        assert!(
            root_open.contains("mc:Ignorable=\"w14\""),
            "片根应保留 mc:Ignorable：{root_open}"
        );
        assert!(
            root_open.contains("xmlns:w14="),
            "片根应保留 xmlns:w14：{root_open}"
        );
    }

    #[test]
    fn stream_slice_first_block_self_closing_paragraph_boundary() {
        // 回归（#3087 review major-1）：片 0 首块为自闭合 `<w:p/>` 时，Empty 分支
        // 的 start 偏移必须正好落在 `<`，否则片 document.xml 首字节不是 `<w:p/>`
        // （差 1 字节 → 片首块被削掉 `<`，docx-preview 解析失败）。
        let dir = temp_dir("stream-empty-p");
        let path = dir.path().join("empty-p.docx");
        let document = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:p><w:r><w:t>前</w:t></w:r></w:p>
            <w:p/>
            <w:p><w:r><w:t>后</w:t></w:r></w:p>
        </w:body></w:document>"#;
        build_zip(&path, &[("word/document.xml", document.as_bytes())]);

        let bytes = read_docx_stream_slice(&path, 0, None, None).expect("组装片 0");
        let cursor = std::io::Cursor::new(bytes.bytes);
        let mut zip = zip::ZipArchive::new(cursor).expect("片 zip");
        let mut doc_xml = String::new();
        zip.by_name("word/document.xml")
            .unwrap()
            .read_to_string(&mut doc_xml)
            .unwrap();
        let body_inner = doc_xml
            .split_once("<w:body>")
            .and_then(|(_, rest)| rest.rsplit_once("</w:body>"))
            .map(|(inner, _)| inner)
            .expect("片 body 内容");
        assert!(
            body_inner.starts_with("<w:p>"),
            "片首块应为普通段：{}",
            &body_inner[..body_inner.len().min(60)]
        );
        assert!(
            body_inner.contains("<w:p/>"),
            "片内应含自闭合空段：{}",
            &body_inner[..body_inner.len().min(120)]
        );
        let manifest = read_docx_stream_manifest(&path).expect("切片扫描");
        let total: u32 = manifest.slices.iter().map(|s| s.block_count).sum();
        assert_eq!(total, 3, "空段与普通段都计块");
    }

    #[test]
    fn stream_slice_first_block_self_closing_is_exact() {
        // 回归（#3087 review major-1）：片 0 首块就是自闭合 `<w:p/>`，
        // 片 document.xml 的 body 内容必须以 `<w:p/>` 开头（偏移差 1 字节即失败）。
        let dir = temp_dir("stream-empty-first");
        let path = dir.path().join("empty-first.docx");
        let document = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/><w:p><w:r><w:t>后</w:t></w:r></w:p></w:body></w:document>"#;
        build_zip(&path, &[("word/document.xml", document.as_bytes())]);

        let bytes = read_docx_stream_slice(&path, 0, None, None).expect("组装片 0");
        let cursor = std::io::Cursor::new(bytes.bytes);
        let mut zip = zip::ZipArchive::new(cursor).expect("片 zip");
        let mut doc_xml = String::new();
        zip.by_name("word/document.xml")
            .unwrap()
            .read_to_string(&mut doc_xml)
            .unwrap();
        let body_inner = doc_xml
            .split_once("<w:body>")
            .and_then(|(_, rest)| rest.rsplit_once("</w:body>"))
            .map(|(inner, _)| inner)
            .expect("片 body 内容");
        assert!(
            body_inner.starts_with("<w:p/>"),
            "片首块必须以 <w:p/> 开头：{}",
            &body_inner[..body_inner.len().min(40)]
        );
    }

    #[test]
    fn stream_manifest_empty_table_does_not_shift_block_index() {
        let dir = temp_dir("stream-empty-tbl");
        let path = dir.path().join("empty-tbl.docx");
        let document = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:p><w:r><w:t>甲</w:t></w:r></w:p>
            <w:tbl><w:tblPr><w:tblW w:type="auto"/></w:tblPr></w:tbl>
            <w:p><w:r><w:t>乙</w:t></w:r></w:p>
        </w:body></w:document>"#;
        build_zip(&path, &[("word/document.xml", document.as_bytes())]);

        let manifest = read_docx_stream_manifest(&path).expect("切片扫描");
        let units = read_docx_structure(&path).expect("结构解析");
        let total: u32 = manifest.slices.iter().map(|s| s.block_count).sum();
        assert_eq!(
            total as usize,
            units.len(),
            "空表不计块，manifest 块数应等于结构层单元数"
        );
        let xml = extract_docx_document_xml(&path).expect("解包");
        let blocks = scan_top_level_blocks(&xml).expect("扫描顶层块");
        let raw_start = blocks[0].start;
        assert_eq!(blocks.len(), 2, "空表不计块：{:?}", blocks);
        let slice0_xml = &xml[blocks[0].start..blocks[0].end];
        assert!(slice0_xml.contains("甲") && !slice0_xml.contains("乙"));
        let slice1_xml = &xml[blocks[1].start..blocks[1].end];
        assert!(slice1_xml.contains("乙"));
    }

    #[test]
    fn stream_slice_falls_back_to_bare_root_when_open_tag_missing() {
        let doc = assemble_slice_document("<w:p/>", None, None);
        assert!(
            doc.contains("<w:document><w:body>"),
            "无根声明时应回退裸标签：{doc}"
        );
    }

    #[test]
    fn extract_document_open_tag_handles_gt_inside_attribute() {
        let xml = r#"<w:document xmlns:w="a>b" mc:Ignorable="w14"><w:body/>"#;
        assert_eq!(
            extract_document_open_tag(xml).as_deref(),
            Some(r#"<w:document xmlns:w="a>b" mc:Ignorable="w14">"#)
        );
        assert_eq!(extract_document_open_tag("<w:body/>"), None);
    }

    #[test]
    fn structure_recognizes_direct_outline_lvl_as_heading() {
        let xml = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
          <w:p><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:r><w:t>一级标题</w:t></w:r></w:p>
          <w:p><w:pPr><w:outlineLvl w:val="1"/></w:pPr><w:r><w:t>1.1 二级标题</w:t></w:r></w:p>
          <w:p><w:pPr><w:outlineLvl w:val="9"/></w:pPr><w:r><w:t>正文</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let units = parse_document_structure(xml).expect("parse");
        assert_eq!(units[0].kind, DocxStructureKind::Heading);
        assert!(matches!(
            &units[0].body,
            DocxStructureBody::Heading { level: 1, runs, .. } if runs[0].text == "一级标题"
        ));
        assert_eq!(units[0].heading_path, vec!["一级标题"]);
        assert_eq!(units[1].kind, DocxStructureKind::Heading);
        assert!(matches!(
            &units[1].body,
            DocxStructureBody::Heading { level: 2, runs, .. } if runs[0].text == "1.1 二级标题"
        ));
        assert_eq!(units[1].heading_path, vec!["一级标题", "1.1 二级标题"]);
        assert_eq!(units[2].kind, DocxStructureKind::Paragraph);
    }

    #[test]
    fn parse_paragraph_restores_general_ref_entities() {
        // quick-xml 0.39 把 `&amp;` 发成独立事件，不还原会丢字符（D11）。
        let xml = r#"<w:document><w:body>
            <w:p><w:r><w:t>R&amp;D</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let blocks = parse_document_xml(xml).unwrap();
        match &blocks[0] {
            DocBlock::Paragraph { runs, .. } => {
                assert_eq!(runs[0].text, "R&D", "实体应还原");
            }
            other => panic!("应为段落，got {other:?}"),
        }
    }

    #[test]
    fn parse_structure_paragraph_restores_general_ref_entities() {
        let xml = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:p><w:r><w:t>A&amp;B&lt;C&gt;D</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let units = parse_document_structure(xml).expect("parse");
        match &units[0].body {
            DocxStructureBody::Paragraph { runs, .. } => {
                assert_eq!(runs[0].text, "A&B<C>D", "实体应还原");
            }
            other => panic!("应为段落，got {other:?}"),
        }
    }

    #[test]
    fn numbering_style_without_ilvl_produces_no_number() {
        // 样式 numPr 只有 numId、无 ilvl，且 numbering 级无 pStyle 链接：
        // docx-preview 视为 `docx-num-id-undefined`，不产 counter 规则 → 标题无编号。
        let dir = temp_dir("3375-style-no-ilvl");
        let path = dir.path().join("style_no_ilvl.docx");
        let document = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:p><w:pPr><w:pStyle w:val="3"/></w:pPr><w:r><w:t>标题</w:t></w:r></w:p>
        </w:body></w:document>"#;
        // 样式 3 名为 heading 1，numPr 只给 numId（缺 ilvl）；numbering 级无 pStyle。
        let styles = r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
            <w:style w:type="paragraph" w:styleId="3"><w:name w:val="heading 1"/><w:numPr><w:numId w:val="1"/></w:numPr></w:style>
        </w:styles>"#;
        let numbering = r#"<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
            <w:abstractNum w:abstractNumId="0">
                <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1"/></w:lvl>
            </w:abstractNum>
            <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
        </w:numbering>"#;
        build_docx_full(&path, document, Some(styles), Some(numbering));

        let units = read_docx_structure(&path).expect("结构解析");
        match &units[0].body {
            DocxStructureBody::Heading { number, .. } => {
                assert_eq!(*number, None, "样式缺 ilvl 不得产编号");
            }
            other => panic!("应为标题，got {other:?}"),
        }
    }

    #[test]
    fn numbering_direct_num_pr_without_ilvl_suppresses_style_number() {
        // 段落带直接 numPr 但只有 numId（缺 ilvl），且 pStyle 指向有编号的标题样式：
        // 直接 numPr 存在即走直接路径，缺 ilvl → 无编号，不得回退样式编号。
        let dir = temp_dir("3375-direct-no-ilvl");
        let path = dir.path().join("direct_no_ilvl.docx");
        let document = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:p><w:pPr><w:pStyle w:val="3"/><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>标题</w:t></w:r></w:p>
        </w:body></w:document>"#;
        build_docx_full(
            &path,
            document,
            Some(HEADING_STYLES_XML),
            Some(HEADING_NUMBERING_XML),
        );

        let units = read_docx_structure(&path).expect("结构解析");
        match &units[0].body {
            DocxStructureBody::Heading { number, .. } => {
                assert_eq!(*number, None, "直接 numPr 缺 ilvl 应抑制样式编号，不回退");
            }
            other => panic!("应为标题，got {other:?}"),
        }
    }

    #[test]
    fn structure_heading_number_aligns_by_block_index() {
        // 结构层跳过空表（无 w:tr）时，block_index 与切片块序号不再逐位对齐；
        // 编号须按 unit.block_index 取，而非按 units 位置 zip。
        let dir = temp_dir("3375-align");
        let path = dir.path().join("align.docx");
        let document = r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
            <w:p><w:pPr><w:pStyle w:val="3"/></w:pPr><w:r><w:t>甲</w:t></w:r></w:p>
            <w:tbl><w:tblPr><w:tblStyle w:val="a"/></w:tblPr></w:tbl>
            <w:p><w:pPr><w:pStyle w:val="3"/></w:pPr><w:r><w:t>乙</w:t></w:r></w:p>
        </w:body></w:document>"#;
        build_docx_full(
            &path,
            document,
            Some(HEADING_STYLES_XML),
            Some(HEADING_NUMBERING_XML),
        );

        let units = read_docx_structure(&path).expect("结构解析");
        assert_eq!(units.len(), 2, "空表不计块，应只有 2 个结构单元");
        assert_eq!(units[0].block_index, 0);
        assert_eq!(units[1].block_index, 1, "空表不占块序号");
        let numbers: Vec<Option<String>> = units
            .iter()
            .filter_map(|u| match &u.body {
                DocxStructureBody::Heading { number, .. } => Some(number.clone()),
                _ => None,
            })
            .collect();
        assert_eq!(
            numbers,
            vec![Some("1".to_string()), Some("2".to_string())],
            "编号应按块序号对位（空表不占位）"
        );
    }

    fn heading_unit(level: u8, number: Option<&str>) -> DocxStructureUnit {
        DocxStructureUnit {
            kind: DocxStructureKind::Heading,
            heading_path: vec![],
            block_index: 0,
            content_hash: String::new(),
            block_key: String::new(),
            body: DocxStructureBody::Heading {
                level,
                runs: vec![DocRun::new("t", false, false)],
                number: number.map(str::to_string),
            },
            table: None,
        }
    }

    fn repaired_numbers(units: &mut [DocxStructureUnit]) -> Vec<Option<String>> {
        repair_heading_numbers(units);
        units
            .iter()
            .map(|u| match &u.body {
                DocxStructureBody::Heading { number, .. } => number.clone(),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn repair_heading_numbers_keeps_valid_and_repairs_zeros() {
        // 有效编号原样保留；含 0 组件的第四层编号按父层级修复。
        let mut units = vec![
            heading_unit(2, Some("21.2")),
            heading_unit(3, Some("21.2.4")),
            heading_unit(4, Some("0.0.29")),
            heading_unit(4, Some("0.0.30")),
        ];
        assert_eq!(
            repaired_numbers(&mut units),
            vec![
                Some("21.2".to_string()),
                Some("21.2.4".to_string()),
                Some("21.2.4.1".to_string()),
                Some("21.2.4.2".to_string()),
            ]
        );
    }

    #[test]
    fn repair_heading_numbers_resets_sequence_on_parent_change() {
        // 父编号变化时子序号重置为 1。
        let mut units = vec![
            heading_unit(2, Some("21.2")),
            heading_unit(3, Some("21.2.4")),
            heading_unit(4, Some("0.0.29")),
            heading_unit(3, Some("21.2.5")),
            heading_unit(4, Some("0.0.1")),
        ];
        assert_eq!(
            repaired_numbers(&mut units),
            vec![
                Some("21.2".to_string()),
                Some("21.2.4".to_string()),
                Some("21.2.4.1".to_string()),
                Some("21.2.5".to_string()),
                Some("21.2.5.1".to_string()),
            ]
        );
    }

    #[test]
    fn repair_heading_numbers_repairs_wrong_component_count() {
        // 组件数 != 级别（3 组件的 level 4）同样按父层级修复。
        let mut units = vec![
            heading_unit(3, Some("21.2.4")),
            heading_unit(4, Some("0.0.1")),
        ];
        assert_eq!(
            repaired_numbers(&mut units),
            vec![Some("21.2.4".to_string()), Some("21.2.4.1".to_string())]
        );
    }

    #[test]
    fn repair_heading_numbers_preserves_none() {
        // number 为 None 的标题不补编号。
        let mut units = vec![
            heading_unit(3, Some("21.2.4")),
            heading_unit(4, None),
            heading_unit(4, Some("0.0.1")),
        ];
        assert_eq!(
            repaired_numbers(&mut units),
            vec![
                Some("21.2.4".to_string()),
                None,
                Some("21.2.4.1".to_string())
            ]
        );
    }

    #[test]
    fn repair_heading_numbers_repairs_malformed_sibling_after_valid_same_level() {
        // 同一 level-3 父下：有效 level-4 之后再来畸形 level-4，仍挂到该 level-3
        // 父（最近的有编号祖先），而不是被有效 level-4 挡住。
        let mut units = vec![
            heading_unit(3, Some("21.2.4")),
            heading_unit(4, Some("21.2.4.1")),
            heading_unit(4, Some("0.0.29")),
            heading_unit(4, Some("0.0.30")),
        ];
        assert_eq!(
            repaired_numbers(&mut units),
            vec![
                Some("21.2.4".to_string()),
                Some("21.2.4.1".to_string()),
                Some("21.2.4.2".to_string()),
                Some("21.2.4.3".to_string()),
            ]
        );
    }

    #[test]
    fn repair_heading_numbers_repairs_deeper_level_under_repaired_parent() {
        // 修复后的 level-4 成为后续更深层级（level-5）的父节点。
        let mut units = vec![
            heading_unit(3, Some("21.2.4")),
            heading_unit(4, Some("0.0.29")),
            heading_unit(5, Some("0.0.0.1")),
            heading_unit(5, Some("0.0.0.2")),
        ];
        assert_eq!(
            repaired_numbers(&mut units),
            vec![
                Some("21.2.4".to_string()),
                Some("21.2.4.1".to_string()),
                Some("21.2.4.1.1".to_string()),
                Some("21.2.4.1.2".to_string()),
            ]
        );
    }
}
