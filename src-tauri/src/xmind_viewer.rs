//! xmind 只读查看（format-readonly-diagrams task1）：检测 + 受限解包 + 受控大纲节点。
//!
//! 只读、零执行：只从 zip 中按名读取 `content.json`（XMind Zen / 2020+）或
//! `content.xml`（旧版 xmap），不解压整包到磁盘、不运行脚本、不加载包内图片 /
//! 附件、不发起网络请求。
//!
//! 路径安全与配额纪律复用 `docx_viewer`（`is_safe_entry_name` / `has_zip_magic` /
//! 三条 `MAX_ZIP_*` 常量）：拒绝对路径 / `..` 穿越 / symlink 条目，条目数 /
//! 单文件 / 总字节三条上限防 zip bomb。
//!
//! XMind Zen `content.json` 结构：顶层是 sheet 数组，每个
//! `{ rootTopic: { title, children: { attached: [ { title, children... } ] } } }`；
//! 本模块把每个 sheet 的 `rootTopic` 解析为一棵受控大纲树。旧版 `content.xml`
//! 受限只读返回原文（结构解析待 task2 viewer 需要时再扩展），检测阶段仍判定
//! 为合法 xmind。

use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::AppHandle;

use crate::docx_viewer::{
    has_zip_magic, is_safe_entry_name, MAX_ZIP_ENTRIES, MAX_ZIP_FILE_BYTES, MAX_ZIP_TOTAL_BYTES,
};
use crate::errors::AppError;

/// XMind Zen 内容条目名（优先）。
const CONTENT_JSON_ENTRY: &str = "content.json";
/// 旧版 xmap 内容条目名（回退）。
const CONTENT_XML_ENTRY: &str = "content.xml";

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

/// 检测路径是否为 xmind：扩展名 `.xmind`（大小写不敏感）+ ZIP magic +
/// 含 `content.json` 或 `content.xml` 条目，三条件全中才判 xmind。
///
/// 扩展名命中但 magic / 结构不符 → 可读错误（不 panic）；扩展名与 magic 冲突时
/// 以 magic 为准（防改名伪装）。
pub fn detect_xmind(path: &Path) -> Result<(), AppError> {
    let ext_ok = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("xmind"))
        .unwrap_or(false);
    let magic_ok = has_zip_magic(path)?;
    if !ext_ok || !magic_ok {
        // 扩展名与 magic 冲突时以 magic 为准：不是 ZIP 就不是 xmind。
        return Err(validation(
            "xmind",
            "不是有效的 XMind 思维导图（缺少 ZIP 文件头）",
        ));
    }

    let file = std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| zip_err("打开 zip", e))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(validation(
            "xmind",
            format!("zip 条目数 {} 超过上限 {MAX_ZIP_ENTRIES}", archive.len()),
        ));
    }
    let has_content = (0..archive.len()).any(|index| {
        archive
            .by_index(index)
            .map(|e| {
                let name = e.name();
                name == CONTENT_JSON_ENTRY || name == CONTENT_XML_ENTRY
            })
            .unwrap_or(false)
    });
    if !has_content {
        return Err(validation(
            "xmind",
            "不是有效的 XMind 思维导图（缺少 content.json / content.xml）",
        ));
    }

    Ok(())
}

/// 受限解包：按名只读 xmind 内容条目，返回其文本内容。
///
/// 优先 `content.json`（XMind Zen / 2020+），缺省回退 `content.xml`（旧版）。
/// 读前校验条目名安全、声明大小与累计体积不超上限；拒穿越 / symlink / 超限。
/// 找不到内容条目 → 可读错误。
pub fn extract_xmind_content(path: &Path) -> Result<String, AppError> {
    let file = std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| zip_err("打开 zip", e))?;

    let entry_count = archive.len();
    if entry_count > MAX_ZIP_ENTRIES {
        return Err(validation(
            "xmind",
            format!("zip 条目数 {entry_count} 超过上限 {MAX_ZIP_ENTRIES}"),
        ));
    }

    // 优先 content.json；缺省回退 content.xml。先按名探测，再取条目，
    // 避免同时持有多个可变借用。
    let raw_name = if archive.by_name(CONTENT_JSON_ENTRY).is_ok() {
        CONTENT_JSON_ENTRY.to_string()
    } else if archive.by_name(CONTENT_XML_ENTRY).is_ok() {
        CONTENT_XML_ENTRY.to_string()
    } else {
        return Err(validation(
            "xmind",
            "不是有效的 XMind 思维导图（缺少 content.json / content.xml）",
        ));
    };
    let mut entry = archive.by_name(&raw_name).map_err(|_| {
        validation(
            "xmind",
            "不是有效的 XMind 思维导图（缺少 content.json / content.xml）",
        )
    })?;

    if !is_safe_entry_name(&raw_name) {
        return Err(validation(
            "xmind",
            format!("zip 条目包含非法路径：{raw_name}"),
        ));
    }
    if entry.is_symlink() {
        return Err(validation(
            "xmind",
            format!("zip 条目为符号链接，已拒绝：{raw_name}"),
        ));
    }

    let declared = entry.size();
    if declared > MAX_ZIP_FILE_BYTES {
        return Err(validation(
            "xmind",
            format!("条目 {raw_name} 声明大小 {declared} 超过单文件上限 {MAX_ZIP_FILE_BYTES}"),
        ));
    }
    if declared > MAX_ZIP_TOTAL_BYTES {
        return Err(validation(
            "xmind",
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
            "xmind",
            format!("条目 {raw_name} 实际解压超过单文件 / 总量上限"),
        ));
    }
    Ok(buf)
}

// ── 受控大纲节点（format-readonly-diagrams task1）────────────────
//
// XMind content.json 解析为封闭节点集，直接渲染为只读大纲视图；不经 Markdown
// 中间表示、不进 CM6、零执行（只读文本）。

/// 受控大纲节点：标题 + 子主题树。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlineTopic {
    pub title: String,
    pub children: Vec<OutlineTopic>,
}

impl OutlineTopic {
    fn new(title: impl Into<String>, children: Vec<OutlineTopic>) -> Self {
        Self {
            title: title.into(),
            children,
        }
    }
}

/// 解析 `content.json` 为受控大纲节点列表（每个 sheet 的 `rootTopic` 一棵树）。
///
/// 结构：顶层 sheet 数组，每个 `{ rootTopic: { title, children: { attached: [...] } } }`。
/// 缺失 `title` / `children` / `attached` 时容错为空（不 panic）；非数组顶层 /
/// 病态 JSON → 可读错误。
pub fn parse_xmind_json(text: &str) -> Result<Vec<OutlineTopic>, AppError> {
    let value: serde_json::Value = serde_json::from_str(text)
        .map_err(|e| validation("xmind", format!("content.json 解析失败：{e}")))?;

    let sheets = value
        .as_array()
        .ok_or_else(|| validation("xmind", "content.json 顶层不是 sheet 数组"))?;

    let mut roots = Vec::new();
    for sheet in sheets {
        let root_topic = match sheet.get("rootTopic") {
            Some(t) => t,
            None => continue, // 缺 rootTopic 的 sheet 跳过（不 panic）
        };
        roots.push(parse_topic(root_topic));
    }
    Ok(roots)
}

/// 递归解析单个 topic 节点：`title` + `children.attached[]`。
fn parse_topic(value: &serde_json::Value) -> OutlineTopic {
    let title = value
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let children = value
        .get("children")
        .and_then(|c| c.get("attached"))
        .and_then(|a| a.as_array())
        .map(|arr| arr.iter().map(parse_topic).collect())
        .unwrap_or_default();

    OutlineTopic::new(title, children)
}

/// 组合 task1：从 xmind 路径受限解包内容并解析为受控大纲节点。
///
/// 优先 `content.json`（Zen）；旧版 `content.xml` 暂无结构解析，返回可读错误
/// 标注待扩展（不 panic、不静默当文本）。
pub fn parse_xmind_document(path: &Path) -> Result<Vec<OutlineTopic>, AppError> {
    let content = extract_xmind_content(path)?;
    // extract 优先 content.json；若命中 content.xml（旧版），结构解析待扩展。
    // 通过重新判定实际命中的条目名区分：优先 json，否则 xml。
    let file = std::fs::File::open(path).map_err(|e| io(&format!("打开 {}", path.display()), e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| zip_err("打开 zip", e))?;
    let is_json = archive
        .by_name(CONTENT_JSON_ENTRY)
        .map(|_| true)
        .unwrap_or(false);
    if !is_json {
        return Err(validation(
            "xmind",
            "旧版 content.xml 结构解析尚未支持（待扩展）；已受限只读解包原文",
        ));
    }
    parse_xmind_json(&content)
}

/// 只读查看入口（format-readonly-diagrams task2 接线）：从 xmind 路径受限解包
/// 并解析为受控大纲节点，序列化为 camelCase JSON 供前端只读渲染。
///
/// 薄壳：解包 / 解析全在同步函数内完成（zip 读取 + JSON 解析均为阻塞 IO），
/// 用 `spawn_blocking` 移出异步运行时线程。零执行、只读文本。
#[tauri::command]
pub async fn read_xmind_document(
    app: AppHandle,
    path: String,
) -> Result<Vec<OutlineTopic>, AppError> {
    let _ = app;
    let target = PathBuf::from(&path);
    tokio::task::spawn_blocking(move || parse_xmind_document(&target))
        .await
        .map_err(|e| AppError::Validation {
            context: "xmind".into(),
            message: format!("xmind 解析任务失败：{e}"),
        })?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn temp_dir(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_xmind_{tag}_"))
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

    /// 最小可用 XMind Zen：1 sheet + rootTopic + attached 子主题树。
    const CONTENT_JSON: &str = r#"[{
      "id": "sheet-1",
      "title": "中心主题",
      "rootTopic": {
        "id": "root",
        "title": "根标题",
        "children": {
          "attached": [
            { "id": "c1", "title": "子主题一",
              "children": { "attached": [
                { "id": "c1-1", "title": "孙主题" }
              ] }
            },
            { "id": "c2", "title": "子主题二" }
          ]
        }
      }
    }]"#;

    fn sample_entries() -> Vec<(&'static str, &'static [u8])> {
        vec![
            (CONTENT_JSON_ENTRY, CONTENT_JSON.as_bytes()),
            ("meta.json", b"{\"creator\":\"xmind\"}"),
        ]
    }

    #[test]
    fn detect_accepts_valid_xmind() {
        let dir = temp_dir("detect-ok");
        let path = dir.path().join("sample.xmind");
        build_zip(&path, &sample_entries());

        assert!(detect_xmind(&path).is_ok());
    }

    #[test]
    fn detect_accepts_legacy_content_xml() {
        let dir = temp_dir("detect-legacy");
        let path = dir.path().join("legacy.xmind");
        build_zip(&path, &[(CONTENT_XML_ENTRY, b"<xmap-content/>")]);

        assert!(detect_xmind(&path).is_ok(), "含 content.xml 应判 xmind");
    }

    #[test]
    fn detect_rejects_non_zip() {
        let dir = temp_dir("detect-nonzip");
        let path = dir.path().join("fake.xmind");
        std::fs::write(&path, b"not a zip at all").unwrap();

        let err = detect_xmind(&path).expect_err("非 zip 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("XMind"), "got {err}");
    }

    #[test]
    fn detect_rejects_zip_without_content() {
        let dir = temp_dir("detect-nocontent");
        // 改名成 .xmind 的普通 zip：magic 命中但缺 content 条目。
        let path = dir.path().join("plain.xmind");
        build_zip(&path, &[("hello.txt", b"hi")]);

        let err = detect_xmind(&path).expect_err("缺 content 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("content.json"), "got {err}");
    }

    #[test]
    fn extract_reads_content_json() {
        let dir = temp_dir("extract-ok");
        let path = dir.path().join("sample.xmind");
        let mut entries = sample_entries();
        entries.push(("images/attachment.png", b"\x89PNG\r\n\x1a\n"));
        build_zip(&path, &entries);

        let content = extract_xmind_content(&path).expect("应取出 content.json");
        assert!(content.contains("rootTopic"));
        assert!(
            !content.contains("xmind\"}"),
            "只读 content.json，不读 meta"
        );
        assert!(!content.contains("PNG"), "不读图片条目");
    }

    #[test]
    fn extract_falls_back_to_content_xml() {
        let dir = temp_dir("extract-legacy");
        let path = dir.path().join("legacy.xmind");
        build_zip(
            &path,
            &[(CONTENT_XML_ENTRY, b"<xmap-content><sheet/></xmap-content>")],
        );

        let content = extract_xmind_content(&path).expect("缺 json 应回退 xml");
        assert!(content.contains("xmap-content"));
    }

    #[test]
    fn extract_rejects_missing_content() {
        let dir = temp_dir("extract-nocontent");
        let path = dir.path().join("plain.xmind");
        build_zip(&path, &[("hello.txt", b"hi")]);

        let err = extract_xmind_content(&path).expect_err("缺 content 应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn extract_rejects_non_zip() {
        let dir = temp_dir("extract-nonzip");
        let path = dir.path().join("broken.xmind");
        std::fs::write(&path, b"garbage bytes").unwrap();

        assert!(extract_xmind_content(&path).is_err(), "非 zip 应被拒");
    }

    #[test]
    fn traversal_entry_name_is_rejected() {
        assert!(!is_safe_entry_name("../evil.txt"));
        assert!(!is_safe_entry_name("/etc/passwd"));
        assert!(!is_safe_entry_name("content/../../evil"));
        assert!(is_safe_entry_name(CONTENT_JSON_ENTRY));
    }

    #[test]
    fn entry_count_over_limit_is_rejected() {
        let dir = temp_dir("too-many");
        let path = dir.path().join("toomany.xmind");
        let file = std::fs::File::create(&path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for i in 0..=MAX_ZIP_ENTRIES {
            zip.start_file(format!("f{i}.txt"), options).unwrap();
            zip.write_all(b"x").unwrap();
        }
        zip.start_file(CONTENT_JSON_ENTRY, options).unwrap();
        zip.write_all(b"[]").unwrap();
        zip.finish().unwrap();

        let err = extract_xmind_content(&path).expect_err("条目数超限应被拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("条目数"), "got {err}");
    }

    // ── 解析测试 ─────────────────────────────────────────

    #[test]
    fn parse_builds_nested_outline_tree() {
        let roots = parse_xmind_json(CONTENT_JSON).expect("应解析");
        assert_eq!(roots.len(), 1, "一个 sheet 一棵根树");
        let root = &roots[0];
        assert_eq!(root.title, "根标题");
        assert_eq!(root.children.len(), 2, "两个子主题");
        assert_eq!(root.children[0].title, "子主题一");
        assert_eq!(root.children[0].children.len(), 1, "孙主题");
        assert_eq!(root.children[0].children[0].title, "孙主题");
        assert_eq!(root.children[1].title, "子主题二");
        assert!(root.children[1].children.is_empty(), "无子主题为空");
    }

    #[test]
    fn parse_missing_fields_default_empty() {
        // 缺 title / children / attached：容错为空，不 panic。
        let json = r#"[{ "rootTopic": { "id": "r" } },
                        { "rootTopic": { "title": "有标题" } },
                        { "noRoot": true }]"#;
        let roots = parse_xmind_json(json).expect("缺字段不应 panic");
        assert_eq!(roots.len(), 2, "缺 rootTopic 的 sheet 跳过");
        assert_eq!(roots[0].title, "");
        assert!(roots[0].children.is_empty());
        assert_eq!(roots[1].title, "有标题");
    }

    #[test]
    fn parse_malformed_json_is_readable_error() {
        let err = parse_xmind_json("{ not json").expect_err("病态 JSON 应报错");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("content.json"), "got {err}");
    }

    #[test]
    fn parse_non_array_top_level_is_rejected() {
        let err = parse_xmind_json(r#"{"rootTopic":{}}"#).expect_err("顶层非数组应拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn parse_xmind_document_combines_extract_and_parse() {
        let dir = temp_dir("parse-doc");
        let path = dir.path().join("sample.xmind");
        build_zip(&path, &sample_entries());

        let roots = parse_xmind_document(&path).expect("应解包并解析");
        assert_eq!(roots.len(), 1);
        assert_eq!(roots[0].title, "根标题");
        assert_eq!(roots[0].children.len(), 2);
    }

    #[test]
    fn parse_xmind_document_legacy_xml_is_readable_error() {
        // 旧版 content.xml：受限解包可读，但结构解析待扩展 → 可读错误不 panic。
        let dir = temp_dir("parse-legacy");
        let path = dir.path().join("legacy.xmind");
        build_zip(&path, &[(CONTENT_XML_ENTRY, b"<xmap-content/>")]);

        let err = parse_xmind_document(&path).expect_err("旧版 xml 结构解析待扩展");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("content.xml"), "got {err}");
    }

    #[test]
    fn outline_topic_serializes_to_camel_case() {
        let roots = vec![OutlineTopic::new(
            "根",
            vec![OutlineTopic::new("子", vec![])],
        )];
        let json = serde_json::to_string(&roots).expect("应可序列化");
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v[0]["title"], "根");
        assert_eq!(v[0]["children"][0]["title"], "子");
        assert_eq!(v[0]["children"][0]["children"], serde_json::json!([]));
        assert!(!json.contains("OutlineTopic"));
    }
}
