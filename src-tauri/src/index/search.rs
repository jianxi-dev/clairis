//! 工作区搜索：FTS5 BM25 + 文件名 / 路径 / 标题 / 正文，无索引源回退有界扫描
//! （design D10；绝不扫 home，绝不调用 `search_documents`）。

use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::Connection;
use serde::Serialize;

use crate::index::service::IndexStatusError;
use crate::index::{cjk, scan};
use crate::sources::{Source, SourceLookup};

pub const DEFAULT_LIMIT: usize = 30;
pub const MAX_LIMIT: usize = 100;
pub const MAX_EXCERPT_CHARS: usize = 200;
pub const FALLBACK_READ_LIMIT: u64 = 64 * 1024;
pub const FALLBACK_MAX_FILES: usize = 20_000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceHit {
    pub source_id: String,
    pub source_name: String,
    pub doc_key: String,
    pub kind: String,
    pub title: String,
    pub rel_path: String,
    pub folder_path: String,
    pub excerpt: String,
    pub matched_in: String,
    pub score: f64,
}

#[derive(Debug, Clone, Default)]
pub struct WorkspaceSearchRequest {
    pub query: String,
    pub source_id: Option<String>,
    pub source_ids: Option<Vec<String>>,
    pub all_sources: bool,
    pub kinds: Option<Vec<String>>,
    pub time: Option<String>,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSearchError {
    pub kind: String,
    pub message: String,
}

impl WorkspaceSearchError {
    pub fn new(kind: &str, message: impl Into<String>) -> Self {
        Self {
            kind: kind.into(),
            message: message.into(),
        }
    }

    fn from_source(err: crate::sources::SourceError) -> Self {
        Self::new(&err.kind, err.message)
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new("search_internal", message)
    }
}

impl From<IndexStatusError> for WorkspaceSearchError {
    fn from(err: IndexStatusError) -> Self {
        Self::internal(err.to_string())
    }
}

impl std::fmt::Display for WorkspaceSearchError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.kind, self.message)
    }
}

struct SelectedSource {
    id: String,
    name: String,
    source: Source,
    indexed: bool,
}

fn folder_path_of(rel: &str) -> String {
    match rel.rfind('/') {
        Some(idx) => rel[..idx].to_string(),
        None => String::new(),
    }
}

fn file_stem(path: &Path) -> String {
    path.file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_string()
}

/// 与前端 `FileTypeKind` 对齐的扩展名 → kind 映射（认不出按 text）。
pub fn kind_of_path(path: &Path) -> &'static str {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.to_ascii_lowercase())
        .unwrap_or_default();
    // 复合后缀（`.html.bak` / `.htm.bak`）须整体匹配，`extension()` 只给 `.bak`。
    if name.ends_with(".html.bak") || name.ends_with(".htm.bak") {
        return "html";
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "md" | "markdown" | "mdx" | "mdown" | "mdwn" => "markdown",
        "html" | "htm" => "html",
        "txt" | "log" => "text",
        "pdf" => "pdf",
        "mdpkg" => "mdpkg",
        "zip" => "zip",
        "mp4" | "webm" | "mov" | "mkv" | "m4v" | "avi" | "wmv" | "mpg" | "mpeg" => "video",
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "avif" | "heif" | "heic" | "bmp"
        | "ico" | "tif" | "tiff" => "image",
        "ts" | "tsx" | "js" | "jsx" | "json" | "jsonc" | "css" | "py" | "pyw" | "rs" | "toml"
        | "yaml" | "yml" | "sh" | "bash" | "zsh" | "fish" | "ps1" | "csv" | "xml" | "sql"
        | "java" | "c" | "h" | "cpp" | "hpp" | "go" | "rb" | "php" | "swift" | "kt" | "scala"
        | "lua" | "r" | "ini" | "cfg" | "conf" | "env" => "code",
        "mp3" | "wav" | "m4a" | "flac" | "ogg" | "aac" => "audio",
        "xmind" => "xmind",
        "excalidraw" => "excalidraw",
        "drawio" | "vsdx" => "drawio",
        "docx" => "docx",
        "xlsx" => "xlsx",
        "pptx" => "pptx",
        _ => "text",
    }
}

fn kind_matches(hit_kind: &str, filters: &[String]) -> bool {
    filters.is_empty() || filters.iter().any(|k| k == hit_kind)
}

fn time_matches(mtime_ms: i64, time: Option<&str>) -> bool {
    let Some(time) = time else { return true };
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let day_ms = 24 * 60 * 60 * 1000;
    let start_of_today = now - (now % day_ms);
    match time {
        "today" => mtime_ms >= start_of_today,
        "week" => mtime_ms >= start_of_today - 6 * day_ms,
        "older" => mtime_ms < start_of_today - 6 * day_ms,
        _ => true,
    }
}

fn clamp_score(raw: f64) -> f64 {
    let positive = if raw.is_finite() { raw.abs() } else { 0.0 };
    (positive / (1.0 + positive)).min(1.0)
}

fn snippet(text: &str, query: &str) -> String {
    let lower = text.to_lowercase();
    let lower_query = query.to_lowercase();
    let chars: Vec<char> = text.chars().collect();
    let Some(pos) = lower.find(&lower_query) else {
        return chars.iter().take(MAX_EXCERPT_CHARS).collect();
    };
    let byte_start = pos;
    let char_pos = text[..byte_start].chars().count();
    let needle_chars = query.chars().count();
    let radius = (MAX_EXCERPT_CHARS.saturating_sub(needle_chars)) / 2;
    let start = char_pos.saturating_sub(radius);
    let end = (char_pos + needle_chars + radius).min(chars.len());
    let mut out: String = chars[start..end].iter().collect();
    if start > 0 {
        out.insert(0, '…');
    }
    if end < chars.len() {
        out.push('…');
    }
    out
}

fn first_heading(text: &str) -> Option<String> {
    for line in text.lines() {
        if let Some(rest) = line.trim_start().strip_prefix("# ") {
            let h = rest.trim();
            if !h.is_empty() {
                return Some(h.to_string());
            }
        }
    }
    None
}

fn frontmatter_title(text: &str) -> Option<String> {
    let mut lines = text.lines();
    if lines.next()?.trim() != "---" {
        return None;
    }
    for line in lines {
        let t = line.trim();
        if t == "---" {
            break;
        }
        if let Some(rest) = t.strip_prefix("title:") {
            let value = rest.trim().trim_matches('"').trim_matches('\'').trim();
            if !value.is_empty() {
                return Some(value.to_string());
            }
        }
    }
    None
}

/// 在 worker 内执行搜索：作用域解析 → 每源索引 / 回退 → 合并去重 → 全局排序限量。
pub fn workspace_search(
    conn: &Connection,
    base: &Path,
    req: &WorkspaceSearchRequest,
) -> Result<Vec<WorkspaceHit>, WorkspaceSearchError> {
    let query = req.query.trim().to_string();
    if query.is_empty() {
        return Ok(Vec::new());
    }

    let lookup = SourceLookup::load(base).map_err(WorkspaceSearchError::from_source)?;
    let selected = resolve_selected(conn, &lookup, req)?;

    let limit = req.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    let kinds = req
        .kinds
        .as_ref()
        .map(|v| {
            v.iter()
                .map(|s| s.trim().to_lowercase())
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let mut hits: Vec<WorkspaceHit> = Vec::new();
    for target in &selected {
        if target.indexed {
            hits.extend(search_indexed(
                conn,
                target,
                &query,
                &kinds,
                req.time.as_deref(),
            ));
        } else {
            hits.extend(search_fallback(target, &query, &kinds, req.time.as_deref()));
        }
    }

    dedupe_and_sort(&mut hits);
    hits.truncate(limit);
    Ok(hits)
}

fn resolve_selected(
    conn: &Connection,
    lookup: &SourceLookup,
    req: &WorkspaceSearchRequest,
) -> Result<Vec<SelectedSource>, WorkspaceSearchError> {
    let ids: Vec<String> = if let Some(id) = &req.source_id {
        if id.trim().is_empty() {
            return Err(WorkspaceSearchError::new(
                "source_validation",
                "source_id 不能为空",
            ));
        }
        vec![id.clone()]
    } else if let Some(ids) = &req.source_ids {
        if ids.len() > crate::sources::MAX_EXPLICIT_SOURCES {
            return Err(WorkspaceSearchError::new(
                "source_validation",
                format!(
                    "sourceIds 最多 {} 个，实为 {}",
                    crate::sources::MAX_EXPLICIT_SOURCES,
                    ids.len()
                ),
            ));
        }
        let mut seen = std::collections::HashSet::new();
        let mut out = Vec::new();
        for id in ids {
            if id.trim().is_empty() {
                return Err(WorkspaceSearchError::new(
                    "source_validation",
                    "sourceIds 含空 id",
                ));
            }
            if seen.insert(id.clone()) {
                out.push(id.clone());
            }
        }
        out
    } else if req.all_sources {
        lookup.active_ids()
    } else {
        let active = lookup.active_ids();
        if let Some(id) = active.iter().find(|id| {
            lookup
                .get(id)
                .map(|s| s.default == Some(true))
                .unwrap_or(false)
        }) {
            vec![id.clone()]
        } else if active.len() == 1 {
            vec![active[0].clone()]
        } else {
            return Err(WorkspaceSearchError::new(
                "source_required",
                "未指定数据源且无法确定唯一数据源",
            ));
        }
    };

    let mut selected = Vec::new();
    for id in ids {
        let Some(source) = lookup.get(&id) else {
            return Err(WorkspaceSearchError::new(
                "source_missing",
                format!("未知数据源：{id}"),
            ));
        };
        if source.archived_at.is_some() {
            return Err(WorkspaceSearchError::new(
                "source_archived",
                format!("数据源已归档：{id}"),
            ));
        }
        let indexed = source_is_indexed(conn, &id);
        selected.push(SelectedSource {
            id: id.clone(),
            name: source.name.clone(),
            source: source.clone(),
            indexed,
        });
    }
    Ok(selected)
}

fn source_is_indexed(conn: &Connection, source_id: &str) -> bool {
    conn.query_row(
        "SELECT 1 FROM documents WHERE source_id = ?1 LIMIT 1",
        [source_id],
        |_| Ok(()),
    )
    .is_ok()
}

fn search_indexed(
    conn: &Connection,
    target: &SelectedSource,
    query: &str,
    kinds: &[String],
    time: Option<&str>,
) -> Vec<WorkspaceHit> {
    let phrase = cjk::to_fts_phrase(query);
    let mut out = Vec::new();

    // 摘要文本源必须取 `c.text`（chunks 原始正文），不能用 `f.body`：
    // `chunks_fts.body` 是 CJK 预分词文本（字间插空格，如「请 假 应 用」），
    // 只服务于 MATCH 命中与 bm25 排序。`snippet()` / `classify_match()` 用连续
    // 查询词做子串匹配，若喂分词文本，中文多字词必然找不到连续形态 → 摘要回落
    // 「正文开头 N 字」（不是命中窗口），前端 `filterWorkspaceHits` 用连续词求
    // 高亮区间时更会把标题不含词的中文命中整条丢弃（即「两字词搜不到」）。
    // 因此：`f.body` 仅用于 MATCH/排序，摘要与 matched_in 判定一律用原始 `c.text`。
    let mut stmt = match conn.prepare(
        "SELECT f.doc_key, f.source_id, f.chunk_id, f.title, f.path, c.text,
                c.heading_path, c.table_header,
                d.kind, d.rel_path, d.mtime, bm25(chunks_fts) AS rank
         FROM chunks_fts f
         JOIN chunks c ON c.id = f.chunk_id
         JOIN documents d ON d.doc_key = f.doc_key
         WHERE chunks_fts MATCH ?1 AND f.source_id = ?2 AND d.status = 'ready'
         ORDER BY rank ASC",
    ) {
        Ok(stmt) => stmt,
        Err(_) => return out,
    };

    let rows = stmt.query_map(rusqlite::params![phrase, target.id], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, i64>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, String>(4)?,
            row.get::<_, String>(5)?,
            row.get::<_, String>(6)?,
            row.get::<_, Option<String>>(7)?,
            row.get::<_, String>(8)?,
            row.get::<_, String>(9)?,
            row.get::<_, i64>(10)?,
            row.get::<_, f64>(11)?,
        ))
    });

    if let Ok(rows) = rows {
        for row in rows.flatten() {
            let (
                doc_key,
                _source_id,
                _chunk_id,
                title_col,
                path_col,
                text,
                heading_path,
                table_header,
                kind,
                rel_path,
                mtime,
                rank,
            ) = row;
            if !kind_matches(&kind, kinds) || !time_matches(mtime, time) {
                continue;
            }
            let matched_in = classify_match(query, &title_col, &path_col, &text);
            let title = pick_title(&title_col, &rel_path);
            // 摘要源取「原文连续形态」：title 列 → chunks.table_header，path 列 →
            // chunks.heading_path。这两列是未分词的原文，摘要必含连续查询词，前端可高亮。
            let excerpt = match matched_in.as_str() {
                "title" => snippet(table_header.as_deref().unwrap_or(&title_col), query),
                "path" => snippet(&heading_path, query),
                _ => snippet(&text, query),
            };
            out.push(WorkspaceHit {
                source_id: target.id.clone(),
                source_name: target.name.clone(),
                doc_key,
                kind: kind.clone(),
                title,
                rel_path: rel_path.clone(),
                folder_path: folder_path_of(&rel_path),
                excerpt,
                matched_in,
                score: clamp_score(rank),
            });
        }
    }

    out.extend(search_indexed_by_name(conn, target, query, kinds, time));
    out
}

fn search_indexed_by_name(
    conn: &Connection,
    target: &SelectedSource,
    query: &str,
    kinds: &[String],
    time: Option<&str>,
) -> Vec<WorkspaceHit> {
    let mut out = Vec::new();
    let lower = query.to_lowercase();
    let mut stmt = match conn.prepare(
        "SELECT doc_key, kind, rel_path, mtime FROM documents
         WHERE source_id = ?1 AND status = 'ready'",
    ) {
        Ok(stmt) => stmt,
        Err(_) => return out,
    };
    let rows = stmt.query_map([&target.id], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, i64>(3)?,
        ))
    });
    if let Ok(rows) = rows {
        for row in rows.flatten() {
            let (doc_key, kind, rel_path, mtime) = row;
            if !kind_matches(&kind, kinds) || !time_matches(mtime, time) {
                continue;
            }
            let stem = file_stem(Path::new(&rel_path));
            let matched_in = if stem.to_lowercase().contains(&lower) {
                "filename"
            } else if rel_path.to_lowercase().contains(&lower) {
                "path"
            } else {
                continue;
            };
            let title = if stem.is_empty() {
                rel_path.clone()
            } else {
                stem.clone()
            };
            let excerpt = match matched_in {
                "filename" => snippet(&stem, query),
                _ => snippet(&rel_path, query),
            };
            out.push(WorkspaceHit {
                source_id: target.id.clone(),
                source_name: target.name.clone(),
                doc_key,
                kind: kind.clone(),
                title,
                rel_path: rel_path.clone(),
                folder_path: folder_path_of(&rel_path),
                excerpt,
                matched_in: matched_in.to_string(),
                score: 0.5,
            });
        }
    }
    out
}

/// 判断 `hay` 是否含查询词：先按连续形态找；找不到再按 CJK 规范化（字间空格）
/// 形态找。`chunks_fts.title` / `path` 存的是 `cjk::normalize` 结果（如「安 全」），
/// 而查询词是连续形态（「安全」），只比连续形态会把标题 / 路径命中误判成 content。
fn contains_query(hay: &str, query: &str) -> bool {
    let lower = hay.to_lowercase();
    let lower_query = query.to_lowercase();
    if lower.contains(&lower_query) {
        return true;
    }
    let normalized = cjk::normalize(hay).to_lowercase();
    normalized.contains(&cjk::normalize(query).to_lowercase())
}

fn classify_match(query: &str, title_col: &str, path_col: &str, body: &str) -> String {
    let lower = query.to_lowercase();
    if !title_col.is_empty() && contains_query(title_col, query) {
        "title".into()
    } else if !path_col.is_empty() && contains_query(path_col, query) {
        "path".into()
    } else if body.to_lowercase().contains(&lower) {
        "content".into()
    } else {
        "content".into()
    }
}

fn pick_title(title_col: &str, rel_path: &str) -> String {
    if !title_col.is_empty() {
        title_col.to_string()
    } else {
        file_stem(Path::new(rel_path))
    }
}

fn search_fallback(
    target: &SelectedSource,
    query: &str,
    kinds: &[String],
    time: Option<&str>,
) -> Vec<WorkspaceHit> {
    let mut out = Vec::new();
    let lower = query.to_lowercase();
    let outcome = scan::scan_source(&target.source);
    let mut count = 0usize;
    for file in &outcome.files {
        if count >= FALLBACK_MAX_FILES {
            break;
        }
        count += 1;
        let kind = kind_of_path(&file.canonical);
        if !kind_matches(kind, kinds) || !time_matches(file.mtime, time) {
            continue;
        }
        let Ok(text) = read_capped(&file.canonical) else {
            continue;
        };
        let stem = file_stem(&file.canonical);
        let title = frontmatter_title(&text)
            .or_else(|| first_heading(&text))
            .unwrap_or_else(|| stem.clone());
        let matched_in = if stem.to_lowercase().contains(&lower) {
            "filename"
        } else if file.rel_path.to_lowercase().contains(&lower) {
            "path"
        } else if title.to_lowercase().contains(&lower) {
            "title"
        } else if text.to_lowercase().contains(&lower) {
            "content"
        } else {
            continue;
        };
        let excerpt = snippet(&text, query);
        out.push(WorkspaceHit {
            source_id: target.id.clone(),
            source_name: target.name.clone(),
            doc_key: scan::doc_key(&target.id, &file.rel_path),
            kind: kind.to_string(),
            title,
            rel_path: file.rel_path.clone(),
            folder_path: folder_path_of(&file.rel_path),
            excerpt,
            matched_in: matched_in.to_string(),
            score: 0.4,
        });
    }
    out
}

fn read_capped(path: &Path) -> std::io::Result<String> {
    use std::io::Read;
    let file = fs::File::open(path)?;
    let mut buf = Vec::new();
    file.take(FALLBACK_READ_LIMIT).read_to_end(&mut buf)?;
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

fn dedupe_and_sort(hits: &mut Vec<WorkspaceHit>) {
    let mut best: HashMap<String, usize> = HashMap::new();
    for (idx, hit) in hits.iter().enumerate() {
        match best.get(&hit.doc_key) {
            Some(&prev) if hits[prev].score >= hit.score => {}
            _ => {
                best.insert(hit.doc_key.clone(), idx);
            }
        }
    }
    let mut kept: Vec<WorkspaceHit> = Vec::with_capacity(best.len());
    for (idx, hit) in hits.iter().enumerate() {
        if best.get(&hit.doc_key) == Some(&idx) {
            kept.push(hit.clone());
        }
    }
    kept.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.source_id.cmp(&b.source_id))
            .then_with(|| a.rel_path.cmp(&b.rel_path))
    });
    *hits = kept;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sources::{Source, SourcesFile};
    use std::fs;
    use std::path::PathBuf;

    fn temp_base(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_ws_{tag}_"))
            .tempdir()
            .unwrap()
    }

    fn make_source(id: &str, name: &str, root: &Path) -> Source {
        Source {
            id: id.into(),
            name: name.into(),
            roots: vec![fs::canonicalize(root)
                .unwrap()
                .to_string_lossy()
                .into_owned()],
            exclude_globs: vec![],
            default: None,
            archived_at: None,
            created_at: "2026-12-20T00:00:00+00:00".into(),
        }
    }

    fn write_sources(base: &Path, sources: &[Source]) {
        let file = SourcesFile {
            schema_version: 1,
            sources: sources.to_vec(),
        };
        let path = crate::config::source_config_path(base);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, serde_json::to_vec_pretty(&file).unwrap()).unwrap();
    }

    fn open_conn(base: &Path) -> Connection {
        let path = crate::index::db::index_db_path(base);
        let opened = crate::index::db::open_or_rebuild(&path).unwrap();
        opened.conn
    }

    fn req(query: &str) -> WorkspaceSearchRequest {
        WorkspaceSearchRequest {
            query: query.into(),
            ..Default::default()
        }
    }

    #[test]
    fn empty_query_returns_no_hits() {
        let dir = temp_base("empty");
        let conn = open_conn(dir.path());
        let hits = workspace_search(&conn, dir.path(), &req("   ")).unwrap();
        assert!(hits.is_empty());
    }

    #[test]
    fn default_source_only() {
        let dir = temp_base("default");
        let base = dir.path();
        let root = base.join("root");
        fs::create_dir_all(&root).unwrap();
        let mut a = make_source("a", "A", &root);
        a.default = Some(true);
        let b = make_source("b", "B", &root);
        write_sources(base, &[a, b]);

        let conn = open_conn(base);
        let mut r = req("隐患");
        r.source_ids = Some(vec!["a".into()]);
        let hits = workspace_search(&conn, base, &r).unwrap();
        assert!(hits.iter().all(|h| h.source_id == "a"));
    }

    #[test]
    fn source_ids_over_eight_is_validation_error_and_no_search() {
        let dir = temp_base("over8");
        let base = dir.path();
        let root = base.join("root");
        fs::create_dir_all(&root).unwrap();
        let a = make_source("a", "A", &root);
        write_sources(base, &[a]);

        let conn = open_conn(base);
        let mut r = req("隐患");
        r.source_ids = Some((0..9).map(|i| format!("s{i}")).collect());
        let err = workspace_search(&conn, base, &r).unwrap_err();
        assert_eq!(err.kind, "source_validation");
    }

    #[test]
    fn unknown_and_archived_errors() {
        let dir = temp_base("errors");
        let base = dir.path();
        let root = base.join("root");
        fs::create_dir_all(&root).unwrap();
        let mut archived = make_source("gone", "Gone", &root);
        archived.archived_at = Some("2026-12-20T00:00:00+00:00".into());
        write_sources(base, &[archived]);

        let conn = open_conn(base);
        let mut r = req("隐患");
        r.source_id = Some("nope".into());
        assert_eq!(
            workspace_search(&conn, base, &r).unwrap_err().kind,
            "source_missing"
        );

        let mut r = req("隐患");
        r.source_id = Some("gone".into());
        assert_eq!(
            workspace_search(&conn, base, &r).unwrap_err().kind,
            "source_archived"
        );
    }

    #[test]
    fn fallback_finds_file_inside_root_and_not_outside() {
        let dir = temp_base("fallback");
        let base = dir.path();
        let root = base.join("root");
        let outside = base.join("outside");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(root.join("隐患报告.md"), "隐患排查治理").unwrap();
        fs::write(outside.join("外部隐患.md"), "隐患").unwrap();
        let a = make_source("a", "A", &root);
        write_sources(base, &[a]);

        let conn = open_conn(base);
        let hits = workspace_search(&conn, base, &req("隐患")).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].source_id, "a");
        assert_eq!(hits[0].rel_path, "隐患报告.md");
        assert_eq!(hits[0].matched_in, "filename");
        assert!(hits[0].excerpt.contains("隐患"));
        assert_eq!(hits[0].folder_path, "");
    }

    #[test]
    fn fallback_respects_kind_and_time_filters() {
        let dir = temp_base("filters");
        let base = dir.path();
        let root = base.join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "隐患").unwrap();
        fs::write(root.join("b.doc"), "隐患").unwrap();
        let a = make_source("a", "A", &root);
        write_sources(base, &[a]);

        let conn = open_conn(base);
        let mut r = req("隐患");
        r.kinds = Some(vec!["pdf".into()]);
        assert!(
            workspace_search(&conn, base, &r).unwrap().is_empty(),
            "无 pdf 文件时 pdf 过滤应空"
        );

        let mut r = req("隐患");
        r.kinds = Some(vec!["markdown".into()]);
        let hits = workspace_search(&conn, base, &r).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].kind, "markdown");

        let mut r = req("隐患");
        r.time = Some("older".into());
        assert!(workspace_search(&conn, base, &r).unwrap().is_empty());
    }

    #[test]
    fn limit_clamps_to_max() {
        let dir = temp_base("limit");
        let base = dir.path();
        let root = base.join("root");
        fs::create_dir_all(&root).unwrap();
        for i in 0..5 {
            fs::write(root.join(format!("f{i}.md")), "隐患").unwrap();
        }
        let a = make_source("a", "A", &root);
        write_sources(base, &[a]);

        let conn = open_conn(base);
        let mut r = req("隐患");
        r.limit = Some(1000);
        let hits = workspace_search(&conn, base, &r).unwrap();
        assert!(hits.len() <= MAX_LIMIT);
    }

    fn indexed_setup(tag: &str) -> (tempfile::TempDir, PathBuf, Source) {
        let dir = temp_base(tag);
        let base = dir.path().to_path_buf();
        let root = base.join("root");
        fs::create_dir_all(root.join("指南")).unwrap();
        fs::write(
            root.join("指南").join("隐患治理.md"),
            "# 隐患治理\n\n隐患排查治理制度全文。",
        )
        .unwrap();
        fs::write(root.join("safety.md"), "safe 隐患 manual").unwrap();
        let source = make_source("s1", "安全源", &root);
        write_sources(&base, &[source.clone()]);
        (dir, base, source)
    }

    fn index_source(base: &Path, source: &Source) {
        let conn = open_conn(base);
        let outcome = scan::scan_source(source);
        for file in &outcome.files {
            let kind = scan::kind_of(&file.canonical);
            assert_ne!(kind, "unsupported");
            let revision = scan::sha256_file(&file.canonical).unwrap();
            let extracted = crate::index::extract::extract(&file.canonical).unwrap();
            let doc_key = scan::doc_key(&source.id, &file.rel_path);
            conn.execute(
                "INSERT INTO documents(doc_key, source_id, kind, rel_path, revision_sha256, mtime, size, status, error, indexed_at)
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, 'ready', NULL, '2026-12-20T00:00:00+00:00')",
                rusqlite::params![doc_key, source.id, extracted.kind.as_str(), file.rel_path, revision, file.mtime, file.size],
            ).unwrap();
            for chunk in &extracted.chunks {
                let heading = cjk::normalize(&chunk.heading_path);
                let title = chunk
                    .table_header
                    .as_deref()
                    .map(cjk::normalize)
                    .unwrap_or_default();
                let body = cjk::normalize(&chunk.text);
                conn.execute(
                    "INSERT INTO chunks(doc_key, unit_id, heading_path, table_header, text) VALUES(?1, ?2, ?3, ?4, ?5)",
                    rusqlite::params![doc_key, chunk.unit_id, chunk.heading_path, chunk.table_header, chunk.text],
                ).unwrap();
                let row_id = conn.last_insert_rowid();
                conn.execute(
                    "INSERT INTO chunks_fts(rowid, title, path, body, doc_key, source_id, chunk_id) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    rusqlite::params![row_id, title, heading, body, doc_key, source.id, row_id],
                ).unwrap();
            }
        }
    }

    #[test]
    fn indexed_cjk_and_filename_path_hits() {
        let (_dir, base, source) = indexed_setup("indexed");
        let conn = open_conn(&base);
        index_source(&base, &source);

        let hits = workspace_search(&conn, &base, &req("隐患")).unwrap();
        assert!(!hits.is_empty(), "索引路径应命中中文");
        assert_eq!(hits[0].source_id, "s1");
        assert_eq!(hits[0].source_name, "安全源");
        assert_eq!(hits[0].doc_key, "s1:指南/隐患治理.md");
        assert_eq!(hits[0].kind, "markdown");
        assert_eq!(hits[0].rel_path, "指南/隐患治理.md");
        assert_eq!(hits[0].folder_path, "指南");
        assert!(hits[0].excerpt.contains("隐患"));
        assert!(!hits[0].score.is_nan());
        assert!(hits[0].score > 0.0);

        let by_name = workspace_search(&conn, &base, &req("safety")).unwrap();
        assert_eq!(by_name.len(), 1);
        assert_eq!(by_name[0].matched_in, "filename");
        assert_eq!(by_name[0].rel_path, "safety.md");
        assert_eq!(by_name[0].folder_path, "");
    }

    /// 中文两字词命中：标题不含查询词、正文含该词时，摘要必须取原始正文
    /// （连续形态），不得回落分词列 `f.body` 的「待 办」形态。
    /// 复现 #3028 症状①：分词列做 `snippet`/`classify_match` 时中文多字词必失败。
    #[test]
    fn indexed_cjk_two_char_excerpt_uses_raw_chunk_text() {
        let dir = temp_base("cjk_excerpt");
        let base = dir.path();
        let root = base.join("root");
        fs::create_dir_all(&root).unwrap();
        // 标题（# 隐患治理）不含「待办」，正文含连续「待办」。
        fs::write(root.join("guide.md"), "# 隐患治理\n\n请处理今日待办事项。").unwrap();
        let source = make_source("s1", "安全源", &root);
        write_sources(base, &[source.clone()]);

        let conn = open_conn(base);
        index_source(base, &source);

        let hits = workspace_search(&conn, base, &req("待办")).unwrap();
        assert!(!hits.is_empty(), "索引路径应命中中文两字词「待办」");
        let hit = hits
            .iter()
            .find(|h| h.rel_path == "guide.md")
            .expect("guide.md 应命中");
        assert_eq!(hit.matched_in, "content", "标题不含词，应判为正文命中");
        assert!(
            hit.excerpt.contains("待办"),
            "摘要应含连续「待办」，实为 {:?}",
            hit.excerpt
        );
        assert!(
            !hit.excerpt.contains("待 办"),
            "摘要不得含分词形态「待 办」，实为 {:?}",
            hit.excerpt
        );
    }

    /// #3120 路径命中：查询词只在路径列（`chunks_fts.path` = 规范化 heading_path），
    /// 正文不含该词。摘要必须取路径列 → 含连续查询词，前端才能高亮；
    /// 若仍取正文，`snippet()` 会回落「正文开头」→ 摘要无词 → 卡片无高亮。
    #[test]
    fn indexed_path_hit_excerpt_uses_path_column() {
        let dir = temp_base("path_hit");
        let base = dir.path();
        let root = base.join("root");
        // 目录名含「安全」，文件名 / 正文均不含。
        fs::create_dir_all(root.join("安全")).unwrap();
        fs::write(root.join("安全").join("guide.md"), "隐患排查治理制度。").unwrap();
        let source = make_source("s1", "安全源", &root);
        write_sources(base, &[source.clone()]);

        let conn = open_conn(base);
        index_source(base, &source);

        let hits = workspace_search(&conn, base, &req("安全")).unwrap();
        let hit = hits
            .iter()
            .find(|h| h.rel_path == "安全/guide.md")
            .expect("路径含「安全」应命中");
        assert_eq!(hit.matched_in, "path", "应判为路径命中");
        assert!(
            hit.excerpt.contains("安全"),
            "摘要应含连续「安全」，实为 {:?}",
            hit.excerpt
        );
    }

    /// #3120 标题命中：查询词只在 title 列（`chunks_fts.title` = xlsx 表头），
    /// 正文与路径均不含。摘要必须取 title 列 → 含连续查询词可高亮。
    #[test]
    fn indexed_title_hit_excerpt_uses_title_column() {
        let dir = temp_base("title_hit");
        let base = dir.path();
        let root = base.join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("隐患治理.md"), "# 隐患治理\n\n隐患排查治理制度。").unwrap();
        let source = make_source("s1", "安全源", &root);
        write_sources(base, &[source.clone()]);

        let conn = open_conn(base);
        index_source(base, &source);

        // 直接构造 title 命中：title 列含「安全」，path / body 不含。
        let doc_key = "s1:隐患治理.md";
        conn.execute(
            "INSERT OR REPLACE INTO chunks(id, doc_key, unit_id, heading_path, table_header, text)
             VALUES(9001, ?1, NULL, '', '安全', '隐患排查治理制度。')",
            rusqlite::params![doc_key],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO chunks_fts(rowid, title, path, body, doc_key, source_id, chunk_id)
             VALUES(9001, '安 全', '', '隐 患 排 查 治 理', ?1, 's1', 9001)",
            rusqlite::params![doc_key],
        )
        .unwrap();

        let hits = workspace_search(&conn, base, &req("安全")).unwrap();
        let hit = hits
            .iter()
            .find(|h| h.doc_key == doc_key)
            .expect("title 含「安全」应命中");
        assert_eq!(hit.matched_in, "title", "应判为标题命中");
        assert!(
            hit.excerpt.contains("安全"),
            "摘要应含连续「安全」，实为 {:?}",
            hit.excerpt
        );
    }

    /// 两字 / 三字中文查询在同一索引源上都应命中（1.1 基准语义）。
    #[test]
    fn indexed_cjk_two_and_three_char_queries_hit() {
        let dir = temp_base("cjk_2_3");
        let base = dir.path();
        let root = base.join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("doc.md"), "# 安全生产\n\n隐患排查治理制度。").unwrap();
        let source = make_source("s1", "安全源", &root);
        write_sources(base, &[source.clone()]);

        let conn = open_conn(base);
        index_source(base, &source);

        let two = workspace_search(&conn, base, &req("隐患")).unwrap();
        assert!(
            two.iter().any(|h| h.rel_path == "doc.md"),
            "两字词「隐患」应命中"
        );
        let three = workspace_search(&conn, base, &req("排查治理")).unwrap();
        assert!(
            three.iter().any(|h| h.rel_path == "doc.md"),
            "三字词「排查治理」应命中"
        );
    }

    #[test]
    fn indexed_image_ocr_text_is_searchable() {
        let dir = temp_base("imgocr");
        let base = dir.path();
        let root = base.join("root");
        fs::create_dir_all(&root).unwrap();
        let sample =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("src/index/testdata/ocr_sample.png");
        fs::copy(&sample, root.join("ocr_sample.png")).unwrap();
        let source = make_source("s1", "安全源", &root);
        write_sources(base, &[source.clone()]);

        #[cfg(target_os = "linux")]
        {
            // 本机未装 tesseract 时 index_source 会在 extract(...).unwrap() panic；
            // CI 已装 tesseract 会真实执行。
            if let Err(crate::index::extract::ExtractError::Unsupported) =
                crate::index::extract::extract(&sample)
            {
                eprintln!("跳过：本机未装 tesseract，Linux OCR 引擎不可用");
                return;
            }
        }

        let conn = open_conn(base);
        index_source(base, &source);

        let hits = workspace_search(&conn, base, &req("HELLO")).expect("搜索应成功");
        assert!(
            hits.iter()
                .any(|h| h.rel_path == "ocr_sample.png" && h.kind == "image"),
            "图片 OCR 文本应可命中：{hits:?}"
        );
    }

    #[test]
    fn indexed_new_format_bodies_are_searchable() {
        let dir = temp_base("newfmt");
        let base = dir.path();
        let root = base.join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(
            root.join("page.html"),
            "<html><body><p>隐患排查</p></body></html>",
        )
        .unwrap();
        fs::write(
            root.join("board.excalidraw"),
            r#"{"type":"excalidraw","version":2,"elements":[{"type":"text","id":"t1","x":0,"y":0,"width":10,"height":10,"text":"画板正文"}]}"#,
        )
        .unwrap();
        let source = make_source("s1", "安全源", &root);
        write_sources(base, &[source.clone()]);

        let conn = open_conn(base);
        index_source(base, &source);

        let html_hits = workspace_search(&conn, base, &req("隐患排查")).unwrap();
        assert!(
            html_hits
                .iter()
                .any(|h| h.rel_path == "page.html" && h.kind == "html"),
            "HTML 正文应可命中：{html_hits:?}"
        );
        let ex_hits = workspace_search(&conn, base, &req("画板正文")).unwrap();
        assert!(
            ex_hits.iter().any(|h| h.rel_path == "board.excalidraw"),
            "Excalidraw 文本元素应可命中：{ex_hits:?}"
        );
    }

    fn build_zip_bytes(entries: &[(&str, &[u8])]) -> Vec<u8> {
        use std::io::Write;
        let mut buf = Vec::new();
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, data) in entries {
            zip.start_file(*name, options).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap();
        buf
    }

    #[test]
    fn indexed_xmind_and_zip_bodies_are_searchable() {
        let dir = temp_base("newfmt2");
        let base = dir.path();
        let root = base.join("root");
        fs::create_dir_all(&root).unwrap();
        let content = r#"[{"rootTopic":{"title":"根标题","children":{"attached":[
            {"title":"思维导图子题","children":{"attached":[{"title":"孙题"}]}}
        ]}}}]"#;
        let xmind = build_zip_bytes(&[("content.json", content.as_bytes())]);
        fs::write(root.join("map.xmind"), xmind).unwrap();
        let zip = build_zip_bytes(&[("inner/doc.md", "包内正文".as_bytes())]);
        fs::write(root.join("bundle.zip"), zip).unwrap();
        let source = make_source("s1", "安全源", &root);
        write_sources(base, &[source.clone()]);

        let conn = open_conn(base);
        index_source(base, &source);

        let xm_hits = workspace_search(&conn, base, &req("思维导图子题")).unwrap();
        assert!(
            xm_hits
                .iter()
                .any(|h| h.rel_path == "map.xmind" && h.kind == "xmind"),
            "XMIND 标题树应可命中：{xm_hits:?}"
        );
        let zip_hits = workspace_search(&conn, base, &req("包内正文")).unwrap();
        assert!(
            zip_hits.iter().any(|h| h.rel_path == "bundle.zip"),
            "ZIP 穿透正文应可命中：{zip_hits:?}"
        );
    }

    #[test]
    fn indexed_kinds_and_limit_filters() {
        let (_dir, base, source) = indexed_setup("indexed_filters");
        let conn = open_conn(&base);
        index_source(&base, &source);

        let mut r = req("隐患");
        r.kinds = Some(vec!["pptx".into()]);
        assert!(workspace_search(&conn, &base, &r).unwrap().is_empty());

        let mut r = req("隐患");
        r.limit = Some(1);
        let hits = workspace_search(&conn, &base, &r).unwrap();
        assert_eq!(hits.len(), 1);
    }

    #[test]
    fn all_sources_explicit_includes_active_and_excludes_archived() {
        let dir = temp_base("all_sources");
        let base = dir.path();
        let root = base.join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "隐患").unwrap();
        let mut archived = make_source("gone", "Gone", &root);
        archived.archived_at = Some("2026-12-20T00:00:00+00:00".into());
        let active = make_source("a", "A", &root);
        write_sources(base, &[active, archived]);

        let conn = open_conn(base);
        let mut r = req("隐患");
        r.all_sources = true;
        let hits = workspace_search(&conn, base, &r).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].source_id, "a");
        assert_eq!(hits[0].source_name, "A");
    }

    #[test]
    fn source_ids_eight_or_fewer_works_and_carries_source_name() {
        let dir = temp_base("ids8");
        let base = dir.path();
        let root = base.join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "隐患").unwrap();
        let a = make_source("a", "A", &root);
        let b = make_source("b", "B", &root);
        write_sources(base, &[a, b]);

        let conn = open_conn(base);
        let mut r = req("隐患");
        r.source_ids = Some(vec!["a".into(), "b".into()]);
        let hits = workspace_search(&conn, base, &r).unwrap();
        assert_eq!(hits.len(), 2, "两个源同 root 各自命中同一文件");
        assert!(hits
            .iter()
            .all(|h| h.source_name == "A" || h.source_name == "B"));
        assert!(hits
            .iter()
            .any(|h| h.source_id == "a" && h.source_name == "A"));
        assert!(hits
            .iter()
            .any(|h| h.source_id == "b" && h.source_name == "B"));
    }
}
