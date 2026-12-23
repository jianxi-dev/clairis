//! 源扫描 / 变更检测 / 同步（design D8）。

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use crate::index::extract::{self, ExtractError, ExtractKind};
use crate::sources::Source;

/// 单源扫描文件总数上限（防超大目录拖垮 worker）。
pub const MAX_SCAN_FILES: usize = 50_000;
/// 扫描目录深度上限。
pub const MAX_SCAN_DEPTH: usize = 12;

#[derive(Debug, Clone)]
pub struct ScannedFile {
    pub canonical: PathBuf,
    pub rel_path: String,
    pub mtime: i64,
    pub size: u64,
}

#[derive(Debug, Clone)]
pub struct ScanOutcome {
    pub files: Vec<ScannedFile>,
    pub skipped_hidden: usize,
    pub skipped_heavy: usize,
    pub skipped_glob: usize,
    pub truncated: bool,
}

/// 递归扫描源 roots：跳过 hidden / heavy 目录、excludeGlobs；realpath 后必须
/// 仍在 root 内（拒绝 symlink 逃逸）。
pub fn scan_source(source: &Source) -> ScanOutcome {
    let globs: Vec<glob::Pattern> = source
        .exclude_globs
        .iter()
        .filter_map(|raw| glob::Pattern::new(raw).ok())
        .collect();
    let mut files = Vec::new();
    let mut skipped_hidden = 0usize;
    let mut skipped_heavy = 0usize;
    let mut skipped_glob = 0usize;
    let mut truncated = false;

    for root_raw in &source.roots {
        let root = match fs::canonicalize(root_raw) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let mut stack = vec![(root.clone(), 0usize)];
        while let Some((dir, depth)) = stack.pop() {
            if depth > MAX_SCAN_DEPTH || files.len() >= MAX_SCAN_FILES {
                truncated = true;
                break;
            }
            let read = match fs::read_dir(&dir) {
                Ok(r) => r,
                Err(_) => continue,
            };
            for entry in read.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.starts_with('.') {
                    skipped_hidden += 1;
                    continue;
                }
                let path = entry.path();
                let meta = match entry.metadata() {
                    Ok(m) => m,
                    Err(_) => continue,
                };
                if meta.is_dir() {
                    if crate::commands::recent::is_heavy_dir(&name) {
                        skipped_heavy += 1;
                        continue;
                    }
                    stack.push((path, depth + 1));
                    continue;
                }
                if !meta.is_file() {
                    continue;
                }
                let rel = match path.strip_prefix(&root) {
                    Ok(r) => r.to_string_lossy().replace('\\', "/"),
                    Err(_) => continue,
                };
                if globs.iter().any(|p| p.matches(&rel)) {
                    skipped_glob += 1;
                    continue;
                }
                let canonical = match fs::canonicalize(&path) {
                    Ok(c) => c,
                    Err(_) => continue,
                };
                if !canonical.starts_with(&root) {
                    skipped_glob += 1;
                    continue;
                }
                let mtime = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);
                files.push(ScannedFile {
                    canonical,
                    rel_path: rel,
                    mtime,
                    size: meta.len(),
                });
            }
        }
        if files.len() >= MAX_SCAN_FILES {
            truncated = true;
            break;
        }
    }

    files.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
    files.dedup_by(|a, b| a.rel_path == b.rel_path);
    ScanOutcome {
        files,
        skipped_hidden,
        skipped_heavy,
        skipped_glob,
        truncated,
    }
}

/// 文档身份：变更检测键 + 确定性 id 派生。
pub fn doc_key(source_id: &str, rel_path: &str) -> String {
    let normalized = rel_path.replace('\\', "/");
    format!("{source_id}:{normalized}")
}

pub fn unit_id(doc_key: &str, revision: &str, anchor: &str, kind: &str, order: i64) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(doc_key.as_bytes());
    hasher.update(b"\0");
    hasher.update(revision.as_bytes());
    hasher.update(b"\0");
    hasher.update(anchor.as_bytes());
    hasher.update(b"\0");
    hasher.update(kind.as_bytes());
    hasher.update(b"\0");
    hasher.update(order.to_string().as_bytes());
    let digest = hasher.finalize();
    let mut out = String::with_capacity(16);
    for b in digest.iter().take(8) {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

/// 计算文件 sha256（64 位十六进制）。
pub fn sha256_file(path: &Path) -> std::io::Result<String> {
    use sha2::{Digest, Sha256};
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = std::io::Read::read(&mut file, &mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    Ok(out)
}

/// 跳过 / 错误原因 → 稳定字符串（写入 `documents.error`）。
pub fn extract_error_reason(err: &ExtractError) -> &'static str {
    match err {
        ExtractError::Unsupported => "unsupported",
        ExtractError::TooLarge => "too_large",
        ExtractError::Corrupt(_) => "corrupt",
        ExtractError::Unreadable(_) => "unreadable",
    }
}

pub fn kind_of(path: &Path) -> &'static str {
    match extract::detect_kind(path) {
        Some(ExtractKind::Docx) => "docx",
        Some(ExtractKind::Xlsx) => "xlsx",
        Some(ExtractKind::Drawio) => "drawio",
        Some(ExtractKind::Markdown) => "markdown",
        Some(ExtractKind::Html) => "html",
        Some(ExtractKind::Pptx) => "pptx",
        Some(ExtractKind::Excalidraw) => "excalidraw",
        Some(ExtractKind::Xmind) => "xmind",
        Some(ExtractKind::Pdf) => "pdf",
        Some(ExtractKind::Mdpkg) => "mdpkg",
        Some(ExtractKind::Zip) => "zip",
        Some(ExtractKind::Image) => "image",
        None => "unsupported",
    }
}

/// 源 roots 的 realpath 集合（用于拒绝 symlink 逃逸的交叉校验）。
pub fn root_set(source: &Source) -> HashSet<PathBuf> {
    source
        .roots
        .iter()
        .filter_map(|r| fs::canonicalize(r).ok())
        .collect()
}

/// mtime 毫秒（独立于平台）。
pub fn mtime_millis(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_source(roots: &[String], globs: &[&str]) -> Source {
        Source {
            id: "s1".into(),
            name: "S1".into(),
            roots: roots.to_vec(),
            exclude_globs: globs.iter().map(|s| s.to_string()).collect(),
            default: None,
            archived_at: None,
            created_at: "2026-12-20T00:00:00+00:00".into(),
        }
    }

    #[test]
    fn scan_skips_hidden_heavy_and_globs() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_scan_")
            .tempdir()
            .unwrap();
        let root = dir.path().join("root");
        fs::create_dir_all(root.join("node_modules")).unwrap();
        fs::create_dir_all(root.join(".hidden")).unwrap();
        fs::create_dir_all(root.join("keep")).unwrap();
        fs::write(root.join("a.md"), "a").unwrap();
        fs::write(root.join(".dot.md"), "d").unwrap();
        fs::write(root.join("node_modules/x.md"), "x").unwrap();
        fs::write(root.join("keep/b.md"), "b").unwrap();
        fs::write(root.join("skip.log.md"), "s").unwrap();

        let source = make_source(
            &[root.to_string_lossy().into_owned()],
            &["**/skip.log.md"],
        );
        let outcome = scan_source(&source);
        let rels: Vec<_> = outcome.files.iter().map(|f| f.rel_path.as_str()).collect();
        assert_eq!(rels, vec!["a.md", "keep/b.md"]);
        assert_eq!(outcome.skipped_hidden, 2);
        assert_eq!(outcome.skipped_heavy, 1);
        assert_eq!(outcome.skipped_glob, 1);
    }

    #[test]
    fn scan_rejects_symlink_escape() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_scan_symlink_")
            .tempdir()
            .unwrap();
        let root = dir.path().join("root");
        let outside = dir.path().join("outside");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("secret.md"), "s").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();

        let source = make_source(&[root.to_string_lossy().into_owned()], &[]);
        let outcome = scan_source(&source);
        let rels: Vec<_> = outcome.files.iter().map(|f| f.rel_path.as_str()).collect();
        assert!(
            rels.iter().all(|r| !r.contains("secret")),
            "symlink 逃逸文件不得进入索引：{rels:?}"
        );
    }

    #[test]
    fn doc_key_and_unit_id_are_deterministic() {
        assert_eq!(doc_key("s1", "a/b.md"), "s1:a/b.md");
        assert_eq!(doc_key("s1", "a\\b.md"), "s1:a/b.md");
        let a = unit_id("s1:a.md", "rev1", "h1", "heading", 0);
        let b = unit_id("s1:a.md", "rev1", "h1", "heading", 0);
        let c = unit_id("s1:a.md", "rev2", "h1", "heading", 0);
        assert_eq!(a, b, "同输入须同 id");
        assert_ne!(a, c, "revision 变化须换 id");
        assert_eq!(a.len(), 16);
    }

    #[test]
    fn sha256_matches_known_vector() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_sha_")
            .tempdir()
            .unwrap();
        let path = dir.path().join("x.bin");
        fs::write(&path, b"abc").unwrap();
        assert_eq!(
            sha256_file(&path).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
