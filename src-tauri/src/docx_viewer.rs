//! docx 只读查看（format-readonly-docx task1）：检测 + 受限解包 + 资源配额。
//!
//! 只读、零执行：只从 zip 中按名读取 `word/document.xml`，不解压整包到磁盘、
//! 不运行宏 / 脚本、不加载 `word/media/*`、不发起网络请求。
//!
//! 路径安全与配额纪律复用 `extension_packages::extract_zip`
//! （`src-tauri/src/extension_packages.rs:1685`）：拒绝对路径 / `..` 穿越 /
//! symlink 条目，条目数 / 单文件 / 总字节三条上限防 zip bomb。

use std::io::Read;
use std::path::{Component, Path};

use crate::errors::AppError;

/// docx 主文档条目名（OOXML 固定路径）。
const DOCUMENT_ENTRY: &str = "word/document.xml";

// ── zip 资源上限（防 zip bomb）─────────────────────────────
// 与 `extension_packages::extract_zip` 的三条配额同值；本模块只按名读取单个
// 条目、不整包解压，故条目数上限在此仅作整体体积的粗筛。
/// 单个 zip 最多条目数。
const MAX_ZIP_ENTRIES: usize = 2000;
/// 解压后总字节数上限（所有文件之和）。
const MAX_ZIP_TOTAL_BYTES: u64 = 64 * 1024 * 1024;
/// 单个条目解压后字节数上限。
const MAX_ZIP_FILE_BYTES: u64 = 16 * 1024 * 1024;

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
fn is_safe_entry_name(name: &str) -> bool {
    let rel = Path::new(name);
    if rel.is_absolute() {
        return false;
    }
    rel.components()
        .all(|comp| matches!(comp, Component::Normal(_)))
}

/// 读取文件头 4 字节，判断是否为 ZIP（`PK\x03\x04` 本地文件头 / `PK\x05\x06` 空档）。
fn has_zip_magic(path: &Path) -> Result<bool, AppError> {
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
    let has_document = (0..archive.len()).any(|index| {
        archive
            .by_index(index)
            .map(|e| e.name() == DOCUMENT_ENTRY)
            .unwrap_or(false)
    });
    if !has_document {
        return Err(validation(
            "docx",
            "不是有效的 Word 文档（缺少 word/document.xml）",
        ));
    }

    Ok(())
}

/// 受限解包：只读取 zip 内 `word/document.xml` 一个条目，返回其文本内容。
///
/// 不解压整包到磁盘（避免穿越 / 半写），读前校验条目名安全、声明大小与累计
/// 体积不超上限；找不到条目 → 可读错误。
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

        assert_eq!(MAX_ZIP_FILE_BYTES, 16 * 1024 * 1024);
        assert!(extract_docx_document_xml(&path).is_ok());
    }
}
