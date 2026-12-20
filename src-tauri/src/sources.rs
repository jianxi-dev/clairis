//! 数据源配置与 fail-closed 解析链（data-sources-local-index 票 2.1 / design D1–D3）。
//!
//! `user/sources.json` 维护数据源（id / name / roots / excludeGlobs / default /
//! archivedAt / createdAt），写前快照 + 原子写；源命令只读写配置，绝不触碰源
//! 文件内容。解析链按「显式 → 当前文档 → 会话 → 默认 → 唯一 → source_required」
//! fail-closed，绝不扫 home、绝不回退不存在的默认源。

use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::config;
use crate::document_service::{self, DocumentHandle};
use crate::errors::AppError;

const SOURCES_SCHEMA_VERSION: u32 = 1;
pub const MAX_EXPLICIT_SOURCES: usize = 8;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub roots: Vec<String>,
    #[serde(default)]
    pub exclude_globs: Vec<String>,
    #[serde(default)]
    pub default: Option<bool>,
    #[serde(default)]
    pub archived_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SourcesFile {
    pub schema_version: u32,
    #[serde(default)]
    pub sources: Vec<Source>,
}

impl Default for SourcesFile {
    fn default() -> Self {
        Self {
            schema_version: SOURCES_SCHEMA_VERSION,
            sources: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceError {
    pub kind: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_id: Option<String>,
}

impl SourceError {
    fn new(kind: &str, message: impl Into<String>) -> Self {
        Self {
            kind: kind.into(),
            message: message.into(),
            source_id: None,
        }
    }

    fn with_id(mut self, id: impl Into<String>) -> Self {
        self.source_id = Some(id.into());
        self
    }

    fn validation(message: impl Into<String>) -> Self {
        Self::new("source_validation", message)
    }

    fn corrupt(message: impl Into<String>) -> Self {
        Self::new("source_config_corrupt", message)
    }

    fn overlap(message: impl Into<String>, id: &str) -> Self {
        Self::new("source_overlap", message).with_id(id)
    }

    fn missing(id: &str) -> Self {
        Self::new("source_missing", format!("未知数据源：{id}")).with_id(id)
    }

    fn archived(id: &str) -> Self {
        Self::new("source_archived", format!("数据源已归档：{id}")).with_id(id)
    }

    fn required() -> Self {
        Self::new("source_required", "未指定数据源且无法确定唯一数据源")
    }
}

impl From<AppError> for SourceError {
    fn from(err: AppError) -> Self {
        Self::new("source_internal", err.to_string())
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceDirEntry {
    pub name: String,
    pub rel_path: String,
    pub is_dir: bool,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceDirResult {
    pub source_id: String,
    pub rel_path: String,
    pub entries: Vec<SourceDirEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedSourceDocument {
    pub handle: DocumentHandle,
    pub source_id: String,
    pub rel_path: String,
    pub canonical_path: String,
    pub format: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceScope {
    All,
    Ids,
}

#[derive(Debug)]
pub struct ResolvedSourceScope {
    pub scope: SourceScope,
    pub source_ids: Vec<String>,
}

pub struct ResolveInput<'a> {
    pub source_id: Option<&'a str>,
    pub source_ids: Option<Vec<&'a str>>,
    pub all_sources: bool,
    pub document_path: Option<&'a Path>,
    pub session_source_id: Option<&'a str>,
}

impl<'a> ResolveInput<'a> {
    pub fn new() -> Self {
        Self {
            source_id: None,
            source_ids: None,
            all_sources: false,
            document_path: None,
            session_source_id: None,
        }
    }
}

impl Default for ResolveInput<'_> {
    fn default() -> Self {
        Self::new()
    }
}

fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339()
}

fn is_valid_source_id(id: &str) -> bool {
    let len = id.len();
    if len == 0 || len > 64 {
        return false;
    }
    let mut chars = id.chars();
    let first = chars.next().unwrap();
    if !first.is_ascii_lowercase() && !first.is_ascii_digit() {
        return false;
    }
    chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn slugify(name: &str) -> String {
    let mut out = String::new();
    for c in name.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if c == '-' || c == '_' || c == ' ' {
            out.push('-');
        }
    }
    while out.contains("--") {
        out = out.replace("--", "-");
    }
    out.trim_matches('-').to_string()
}

fn unique_id(base: &str, taken: &HashSet<String>, fallback: &str) -> String {
    let mut candidate = if base.is_empty() {
        fallback.to_string()
    } else {
        base.to_string()
    };
    let mut n = 2;
    while taken.contains(&candidate) {
        candidate = format!("{base}-{n}");
        n += 1;
    }
    candidate
}

fn canonicalize_root(raw: &str) -> Result<PathBuf, SourceError> {
    if raw.trim().is_empty() {
        return Err(SourceError::validation("roots 不能包含空路径"));
    }
    let path = PathBuf::from(raw);
    let canonical = fs::canonicalize(&path).map_err(|e| {
        SourceError::validation(format!("根目录不存在或不可读：{}（{e}）", path.display()))
    })?;
    if !canonical.is_dir() {
        return Err(SourceError::validation(format!(
            "根目录不是目录：{}",
            canonical.display()
        )));
    }
    Ok(canonical)
}

fn validate_source(source: &Source, taken: &HashSet<String>) -> Result<(), SourceError> {
    if !is_valid_source_id(&source.id) {
        return Err(SourceError::validation(format!(
            "非法的数据源 id：{}",
            source.id
        )));
    }
    if taken.contains(&source.id) {
        return Err(SourceError::validation(format!(
            "数据源 id 重复：{}",
            source.id
        )));
    }
    let name_len = source.name.chars().count();
    if name_len == 0 || name_len > 100 {
        return Err(SourceError::validation(format!(
            "数据源名称长度须在 1–100 之间：{}",
            source.name
        )));
    }
    if source.roots.is_empty() {
        return Err(SourceError::validation(format!(
            "数据源 {} 至少需要一个根目录",
            source.id
        )));
    }
    for raw in &source.roots {
        canonicalize_root(raw)?;
    }
    for glob in &source.exclude_globs {
        if glob.trim().is_empty() {
            return Err(SourceError::validation(format!(
                "数据源 {} 的 excludeGlobs 含空字符串",
                source.id
            )));
        }
    }
    Ok(())
}

fn validate_sources_file(file: &SourcesFile) -> Result<(), SourceError> {
    if file.schema_version != SOURCES_SCHEMA_VERSION {
        return Err(SourceError::corrupt(format!(
            "sources.json schemaVersion 应为 {SOURCES_SCHEMA_VERSION}，实为 {}",
            file.schema_version
        )));
    }
    let mut taken = HashSet::new();
    let mut defaults = 0usize;
    for source in &file.sources {
        validate_source(source, &taken)?;
        taken.insert(source.id.clone());
        if source.default == Some(true) {
            defaults += 1;
        }
    }
    if defaults > 1 {
        return Err(SourceError::corrupt(
            "sources.json 至多允许一个 default 数据源".to_string(),
        ));
    }
    Ok(())
}

/// 读取并校验 `sources.json`（`workspace_search` 等无 `AppHandle` 的调用方复用；
/// 语义与命令路径一致：缺失 → 空配置，损坏 → `source_config_corrupt`）。
pub fn load_sources(base: &Path) -> Result<SourcesFile, SourceError> {
    read_sources_file(base)
}

fn read_sources_file(base: &Path) -> Result<SourcesFile, SourceError> {
    let path = config::source_config_path(base);
    let data = match fs::read(&path) {
        Ok(data) => data,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(SourcesFile::default()),
        Err(e) => {
            return Err(SourceError::new(
                "source_config_corrupt",
                format!("读取 sources.json 失败：{e}"),
            ))
        }
    };
    let file: SourcesFile = serde_json::from_slice(&data)
        .map_err(|e| SourceError::corrupt(format!("sources.json 解析失败：{e}")))?;
    validate_sources_file(&file)?;
    Ok(file)
}

fn write_sources_file(base: &Path, file: &SourcesFile) -> Result<(), SourceError> {
    config::snapshot_sources(base)?;
    let path = config::source_config_path(base);
    let data = serde_json::to_vec_pretty(file)
        .map_err(|e| SourceError::new("source_config_corrupt", format!("序列化失败：{e}")))?;
    config::atomic_write(&path, &data)?;
    config::prune_source_snapshots(base)?;
    Ok(())
}

fn active_sources(file: &SourcesFile) -> impl Iterator<Item = &Source> {
    file.sources.iter().filter(|s| s.archived_at.is_none())
}

/// 源查找表：`workspace_search` 按解析后的 id 取 name / roots（与命令路径同源）。
pub struct SourceLookup {
    sources: Vec<Source>,
}

impl SourceLookup {
    pub fn load(base: &Path) -> Result<Self, SourceError> {
        Ok(Self {
            sources: load_sources(base)?.sources,
        })
    }

    pub fn get(&self, id: &str) -> Option<&Source> {
        self.sources.iter().find(|s| s.id == id)
    }

    pub fn active_ids(&self) -> Vec<String> {
        self.sources
            .iter()
            .filter(|s| s.archived_at.is_none())
            .map(|s| s.id.clone())
            .collect()
    }
}

fn roots_overlap(a: &str, b: &str) -> bool {
    a == b || a.starts_with(&format!("{b}/")) || b.starts_with(&format!("{a}/"))
}

fn find_overlap(
    roots: &[String],
    candidates: &[&Source],
    exclude_id: Option<&str>,
) -> Option<String> {
    for candidate in candidates {
        if Some(candidate.id.as_str()) == exclude_id {
            continue;
        }
        if candidate.archived_at.is_some() {
            continue;
        }
        for existing in &candidate.roots {
            for new_root in roots {
                if roots_overlap(existing, new_root) {
                    return Some(candidate.id.clone());
                }
            }
        }
    }
    None
}

fn owning_root<'a>(source: &'a Source, canonical: &Path) -> Option<&'a str> {
    let mut best: Option<(&str, usize)> = None;
    for root in &source.roots {
        let root_path = Path::new(root);
        if canonical.starts_with(root_path) {
            let len = root_path.components().count();
            if best.map(|(_, l)| len > l).unwrap_or(true) {
                best = Some((root.as_str(), len));
            }
        }
    }
    best.map(|(r, _)| r)
}

fn normalize_rel_path(rel: &str) -> Result<String, SourceError> {
    if rel.is_empty() {
        return Ok(String::new());
    }
    let path = Path::new(rel);
    if path.is_absolute() {
        return Err(SourceError::validation(format!(
            "拒绝绝对路径：{rel}"
        )));
    }
    if path
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err(SourceError::validation(format!(
            "拒绝父目录穿越：{rel}"
        )));
    }
    let normalized = path
        .components()
        .filter_map(|c| match c {
            Component::Normal(part) => Some(part.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/");
    if normalized.is_empty() {
        return Err(SourceError::validation(format!("非法相对路径：{rel}")));
    }
    Ok(normalized)
}

fn resolve_within_source(
    source: &Source,
    rel: &str,
) -> Result<(PathBuf, PathBuf, String), SourceError> {
    let normalized = normalize_rel_path(rel)?;
    let mut errors: Option<SourceError> = None;
    for root_raw in &source.roots {
        let root = canonicalize_root(root_raw)?;
        let candidate = if normalized.is_empty() {
            root.clone()
        } else {
            root.join(&normalized)
        };
        let canonical = match fs::canonicalize(&candidate) {
            Ok(c) => c,
            Err(e) => {
                if errors.is_none() {
                    errors = Some(SourceError::new(
                        "source_missing",
                        format!("路径不存在：{}（{e}）", candidate.display()),
                    ));
                }
                continue;
            }
        };
        let owning = owning_root(source, &canonical)
            .ok_or_else(|| SourceError::validation(format!("路径越界：{rel}")))?;
        let owning_root = canonicalize_root(owning)?;
        if !canonical.starts_with(&owning_root) {
            return Err(SourceError::validation(format!("路径越界：{rel}")));
        }
        let rel_path = canonical
            .strip_prefix(&owning_root)
            .unwrap_or(Path::new(""))
            .to_string_lossy()
            .replace('\\', "/");
        return Ok((canonical, owning_root, rel_path));
    }
    Err(errors.unwrap_or_else(|| SourceError::validation(format!("路径越界：{rel}"))))
}

fn require_active<'a>(file: &'a SourcesFile, id: &str) -> Result<&'a Source, SourceError> {
    let source = file
        .sources
        .iter()
        .find(|s| s.id == id)
        .ok_or_else(|| SourceError::missing(id))?;
    if source.archived_at.is_some() {
        return Err(SourceError::archived(id));
    }
    Ok(source)
}

fn source_format(canonical: &Path) -> String {
    match canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("docx") => "docx",
        Some("xlsx") => "xlsx",
        Some("pptx") => "pptx",
        Some("xmind") => "xmind",
        Some("excalidraw") => "excalidraw",
        Some("drawio") => "drawio",
        _ => "markdown",
    }
    .to_string()
}

pub fn resolve_source_scope(
    base: &Path,
    input: &ResolveInput,
) -> Result<ResolvedSourceScope, SourceError> {
    let file = read_sources_file(base)?;

    if let Some(id) = input.source_id {
        if id.trim().is_empty() {
            return Err(SourceError::validation("source_id 不能为空"));
        }
        require_active(&file, id)?;
        return Ok(ResolvedSourceScope {
            scope: SourceScope::Ids,
            source_ids: vec![id.to_string()],
        });
    }

    if let Some(ids) = &input.source_ids {
        if ids.len() > MAX_EXPLICIT_SOURCES {
            return Err(SourceError::validation(format!(
                "sourceIds 最多 {MAX_EXPLICIT_SOURCES} 个，实为 {}",
                ids.len()
            )));
        }
        let mut seen = HashSet::new();
        let mut resolved = Vec::new();
        for id in ids {
            if id.trim().is_empty() {
                return Err(SourceError::validation("sourceIds 含空 id"));
            }
            require_active(&file, id)?;
            if seen.insert(id.to_string()) {
                resolved.push(id.to_string());
            }
        }
        return Ok(ResolvedSourceScope {
            scope: SourceScope::Ids,
            source_ids: resolved,
        });
    }

    if input.all_sources {
        return Ok(ResolvedSourceScope {
            scope: SourceScope::All,
            source_ids: active_sources(&file).map(|s| s.id.clone()).collect(),
        });
    }

    if let Some(path) = input.document_path {
        let canonical = fs::canonicalize(path).map_err(|e| {
            SourceError::validation(format!("当前文档不可读：{}（{e}）", path.display()))
        })?;
        let mut best: Option<(&Source, usize)> = None;
        for source in active_sources(&file) {
            if let Some(root) = owning_root(source, &canonical) {
                let len = root.len();
                if best.map(|(_, l)| len > l).unwrap_or(true) {
                    best = Some((source, len));
                }
            }
        }
        if let Some((source, _)) = best {
            return Ok(ResolvedSourceScope {
                scope: SourceScope::Ids,
                source_ids: vec![source.id.clone()],
            });
        }
    }

    if let Some(id) = input.session_source_id {
        if !id.trim().is_empty() {
            require_active(&file, id)?;
            return Ok(ResolvedSourceScope {
                scope: SourceScope::Ids,
                source_ids: vec![id.to_string()],
            });
        }
    }

    let active: Vec<&Source> = active_sources(&file).collect();
    if let Some(source) = active.iter().find(|s| s.default == Some(true)) {
        return Ok(ResolvedSourceScope {
            scope: SourceScope::Ids,
            source_ids: vec![source.id.clone()],
        });
    }
    if active.len() == 1 {
        return Ok(ResolvedSourceScope {
            scope: SourceScope::Ids,
            source_ids: vec![active[0].id.clone()],
        });
    }
    Err(SourceError::required())
}

fn notify_index_source_added(app: &AppHandle, source_id: &str) {
    if let Some(svc) = app.try_state::<crate::index::service::IndexService>() {
        let _ = svc.request_rescan(Some(source_id.to_string()));
    }
}

fn notify_index_source_updated(app: &AppHandle, source_id: &str, archived: bool) {
    if let Some(svc) = app.try_state::<crate::index::service::IndexService>() {
        if archived {
            let _ = svc.drop_source(source_id);
        } else {
            let _ = svc.request_rescan(Some(source_id.to_string()));
        }
    }
}

fn notify_index_source_archived(app: &AppHandle, source_id: &str) {
    if let Some(svc) = app.try_state::<crate::index::service::IndexService>() {
        let _ = svc.drop_source(source_id);
    }
}

fn notify_index_source_removed(app: &AppHandle, source_id: &str) {
    if let Some(svc) = app.try_state::<crate::index::service::IndexService>() {
        let _ = svc.drop_source(source_id);
    }
}

pub fn source_agent_summary(source: &Source) -> serde_json::Value {
    serde_json::json!({
        "id": source.id,
        "name": source.name,
        "status": if source.archived_at.is_some() { "archived" } else { "unindexed" },
        "default": source.default.unwrap_or(false),
        "archived": source.archived_at.is_some(),
    })
}

/// 数据源五态（与 `index::service` 的 STATUS_* 常量同口径）：
/// archived / ready / partial_failed / indexing / unindexed。
/// 只读索引库 `sources_state` 行；库不存在 / 无行 → unindexed（archived 优先）。
pub(crate) fn source_status(base: &Path, source: &Source) -> &'static str {
    if source.archived_at.is_some() {
        return crate::index::service::STATUS_ARCHIVED;
    }
    let path = crate::index::db::index_db_path(base);
    let Ok(conn) = crate::index::service::open_read_only_index(&path) else {
        return crate::index::service::STATUS_UNINDEXED;
    };
    let row = conn.query_row(
        "SELECT status FROM sources_state WHERE id = ?1",
        [&source.id],
        |r| r.get::<_, String>(0),
    );
    match row {
        Ok(status) if !status.is_empty() => match status.as_str() {
            crate::index::service::STATUS_READY => crate::index::service::STATUS_READY,
            crate::index::service::STATUS_INDEXING => crate::index::service::STATUS_INDEXING,
            crate::index::service::STATUS_PARTIAL_FAILED => {
                crate::index::service::STATUS_PARTIAL_FAILED
            }
            _ => crate::index::service::STATUS_UNINDEXED,
        },
        _ => crate::index::service::STATUS_UNINDEXED,
    }
}

/// 在源 roots 内安全解析相对路径（拒绝对抗遍历 / symlink 逃逸），返回
/// (canonical 文件, owning root, 归一 rel_path)。供 AI 工具源模式读取复用，
/// 与命令路径 `resolve_within_source` 同语义（该函数私有，此处 pub(crate) 包装）。
pub(crate) fn resolve_source_relative(
    source: &Source,
    rel: &str,
) -> Result<(PathBuf, PathBuf, String), SourceError> {
    resolve_within_source(source, rel)
}

#[tauri::command]
pub async fn source_list(app: AppHandle) -> Result<Vec<Source>, SourceError> {
    let base = config::config_base(&app);
    let file = read_sources_file(&base)?;
    Ok(file.sources)
}

#[tauri::command]
pub async fn source_add(
    app: AppHandle,
    path: String,
    name: Option<String>,
) -> Result<Source, SourceError> {
    let base = config::config_base(&app);
    let mut file = read_sources_file(&base)?;
    let root = canonicalize_root(&path)?;
    let root_str = root.to_string_lossy().into_owned();
    let basename = root
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "source".to_string());
    let display_name = name
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| basename.clone());
    let taken: HashSet<String> = file.sources.iter().map(|s| s.id.clone()).collect();
    let slug = unique_id(&slugify(&basename), &taken, "source");
    let active_count = active_sources(&file).count();
    let source = Source {
        id: slug,
        name: display_name,
        roots: vec![root_str.clone()],
        exclude_globs: Vec::new(),
        default: if active_count == 0 { Some(true) } else { None },
        archived_at: None,
        created_at: now_iso(),
    };
    let mut taken_now = HashSet::new();
    validate_source(&source, &taken_now)?;
    taken_now.insert(source.id.clone());
    if let Some(conflict) = find_overlap(&[root_str], &file.sources.iter().collect::<Vec<_>>(), None)
    {
        return Err(SourceError::overlap(
            format!("根目录与数据源 {conflict} 重叠"),
            &conflict,
        ));
    }
    file.sources.push(source.clone());
    write_sources_file(&base, &file)?;
    notify_index_source_added(&app, &source.id);
    Ok(source)
}

#[tauri::command]
pub async fn source_update(
    app: AppHandle,
    id: String,
    name: Option<String>,
    exclude_globs: Option<Vec<String>>,
    default: Option<bool>,
    archived: Option<bool>,
) -> Result<Source, SourceError> {
    let base = config::config_base(&app);
    let mut file = read_sources_file(&base)?;
    let index = file
        .sources
        .iter()
        .position(|s| s.id == id)
        .ok_or_else(|| SourceError::missing(&id))?;
    let mut source = file.sources[index].clone();

    if let Some(name) = name {
        if name.trim().is_empty() {
            return Err(SourceError::validation("数据源名称不能为空"));
        }
        source.name = name;
    }
    if let Some(globs) = exclude_globs {
        source.exclude_globs = globs;
    }
    if let Some(archived) = archived {
        source.archived_at = if archived { Some(now_iso()) } else { None };
    }
    if default == Some(true) {
        for other in &mut file.sources {
            if other.id != id {
                other.default = None;
            }
        }
        source.default = Some(true);
    } else if default == Some(false) {
        source.default = None;
    }

    let mut taken = HashSet::new();
    for (i, s) in file.sources.iter().enumerate() {
        if i != index {
            taken.insert(s.id.clone());
        }
    }
    validate_source(&source, &taken)?;
    if let Some(conflict) = find_overlap(
        &source.roots,
        &file.sources.iter().collect::<Vec<_>>(),
        Some(&id),
    ) {
        return Err(SourceError::overlap(
            format!("根目录与数据源 {conflict} 重叠"),
            &conflict,
        ));
    }
    file.sources[index] = source.clone();
    write_sources_file(&base, &file)?;
    let archived_now = source.archived_at.is_some();
    notify_index_source_updated(&app, &id, archived_now);
    Ok(source)
}

#[tauri::command]
pub async fn source_archive(app: AppHandle, id: String) -> Result<Source, SourceError> {
    let base = config::config_base(&app);
    let mut file = read_sources_file(&base)?;
    let index = file
        .sources
        .iter()
        .position(|s| s.id == id)
        .ok_or_else(|| SourceError::missing(&id))?;
    if file.sources[index].archived_at.is_none() {
        file.sources[index].archived_at = Some(now_iso());
        write_sources_file(&base, &file)?;
    }
    let source = file.sources[index].clone();
    notify_index_source_archived(&app, &id);
    Ok(source)
}

#[tauri::command]
pub async fn source_remove(app: AppHandle, id: String) -> Result<(), SourceError> {
    let base = config::config_base(&app);
    let mut file = read_sources_file(&base)?;
    let before = file.sources.len();
    file.sources.retain(|s| s.id != id);
    if file.sources.len() == before {
        return Err(SourceError::missing(&id));
    }
    if active_sources(&file).count() == 1 {
        let sole_id = active_sources(&file).next().map(|s| s.id.clone());
        if let Some(sole_id) = sole_id {
            if let Some(entry) = file.sources.iter_mut().find(|s| s.id == sole_id) {
                entry.default = Some(true);
            }
        }
    }
    write_sources_file(&base, &file)?;
    notify_index_source_removed(&app, &id);
    Ok(())
}

#[tauri::command]
pub async fn source_list_dir(
    app: AppHandle,
    source_id: String,
    rel_path: Option<String>,
) -> Result<SourceDirResult, SourceError> {
    let base = config::config_base(&app);
    let file = read_sources_file(&base)?;
    let source = require_active(&file, &source_id)?;
    let rel = rel_path.unwrap_or_default();
    let (canonical, _owning_root, normalized) = resolve_within_source(source, &rel)?;
    if !canonical.is_dir() {
        return Err(SourceError::validation(format!(
            "不是目录：{rel}"
        )));
    }
    let mut entries = Vec::new();
    let read = fs::read_dir(&canonical).map_err(|e| {
        SourceError::new(
            "source_internal",
            format!("读取目录失败：{}（{e}）", canonical.display()),
        )
    })?;
    for entry in read.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let meta = match fs::metadata(&path) {
            Ok(m) => m,
            Err(_) => continue,
        };
        let is_dir = meta.is_dir();
        let child_rel = if normalized.is_empty() {
            name.clone()
        } else {
            format!("{normalized}/{name}")
        };
        entries.push(SourceDirEntry {
            name,
            rel_path: child_rel,
            is_dir,
            size: meta.len(),
        });
    }
    entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.cmp(&b.name)));
    Ok(SourceDirResult {
        source_id,
        rel_path: normalized,
        entries,
    })
}

#[tauri::command]
pub async fn document_open_view(
    app: AppHandle,
    source_id: String,
    rel_path: String,
) -> Result<OpenedSourceDocument, SourceError> {
    let base = config::config_base(&app);
    let file = read_sources_file(&base)?;
    let source = require_active(&file, &source_id)?;
    let (canonical, owning_root, normalized) = resolve_within_source(source, &rel_path)?;
    if !canonical.is_file() {
        return Err(SourceError::validation(format!(
            "不是文件：{rel_path}"
        )));
    }
    let handle = document_service::issue_handle(&canonical, Some(&owning_root))?;
    Ok(OpenedSourceDocument {
        handle,
        source_id,
        rel_path: normalized,
        canonical_path: canonical.to_string_lossy().into_owned(),
        format: source_format(&canonical),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_base(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_sources_{tag}_"))
            .tempdir()
            .expect("create temp dir")
    }

    fn canonical_str(path: &Path) -> String {
        std::fs::canonicalize(path)
            .unwrap_or_else(|_| path.to_path_buf())
            .to_string_lossy()
            .into_owned()
    }

    fn make_source(id: &str, name: &str, root: &str) -> Source {
        Source {
            id: id.into(),
            name: name.into(),
            roots: vec![canonical_str(Path::new(root))],
            exclude_globs: vec!["**/node_modules/**".into()],
            default: None,
            archived_at: None,
            created_at: "2026-12-20T00:00:00+00:00".into(),
        }
    }

    fn read_sources(base: &Path) -> SourcesFile {
        match std::fs::read(config::source_config_path(base)) {
            Ok(data) => serde_json::from_slice(&data).unwrap(),
            Err(_) => SourcesFile::default(),
        }
    }

    fn save_sources(base: &Path, file: &SourcesFile) {
        config::snapshot_sources(base).unwrap();
        let path = config::source_config_path(base);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let data = serde_json::to_vec_pretty(file).unwrap();
        config::atomic_write(&path, &data).unwrap();
        config::prune_source_snapshots(base).unwrap();
    }

    fn add_source(base: &Path, root: &Path) -> Source {
        let path = config::source_config_path(base);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut file = read_sources(base);
        let root_str = canonical_str(root);
        let basename = root
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "source".into());
        let taken: HashSet<String> = file.sources.iter().map(|s| s.id.clone()).collect();
        let id = unique_id(&slugify(&basename), &taken, "source");
        let source = Source {
            id,
            name: basename,
            roots: vec![root_str],
            exclude_globs: Vec::new(),
            default: if active_sources(&file).count() == 0 {
                Some(true)
            } else {
                None
            },
            archived_at: None,
            created_at: now_iso(),
        };
        file.sources.push(source.clone());
        save_sources(base, &file);
        source
    }

    fn update_source<F: FnOnce(&mut Source)>(base: &Path, id: &str, f: F) -> Source {
        let mut file = read_sources(base);
        let index = file.sources.iter().position(|s| s.id == id).unwrap();
        f(&mut file.sources[index]);
        save_sources(base, &file);
        file.sources[index].clone()
    }

    fn count_tree(root: &Path) -> usize {
        let mut n = 0;
        let mut stack = vec![root.to_path_buf()];
        while let Some(dir) = stack.pop() {
            if let Ok(entries) = fs::read_dir(&dir) {
                for e in entries.flatten() {
                    n += 1;
                    if e.path().is_dir() {
                        stack.push(e.path());
                    }
                }
            }
        }
        n
    }

    #[test]
    fn schema_keys_are_camel_case() {
        let file = SourcesFile {
            schema_version: 1,
            sources: vec![make_source("hse", "HSE", "/tmp/hse")],
        };
        let value = serde_json::to_value(&file).unwrap();
        let top = value.as_object().unwrap();
        assert_eq!(top.len(), 2);
        assert!(top.contains_key("schemaVersion"));
        assert!(top.contains_key("sources"));
        let item = value["sources"][0].as_object().unwrap();
        for key in [
            "id",
            "name",
            "roots",
            "excludeGlobs",
            "createdAt",
            "default",
            "archivedAt",
        ] {
            assert!(item.contains_key(key), "缺少键 {key}: {item:?}");
        }
    }

    #[test]
    fn invalid_id_rejected_with_zero_disk_changes() {
        let dir = temp_base("bad_id");
        let base = dir.path();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        let before = count_tree(base);

        let mut file = SourcesFile::default();
        file.sources.push(make_source("BadID", "x", &root.to_string_lossy()));
        let err = validate_sources_file(&file).unwrap_err();
        assert_eq!(err.kind, "source_validation");
        assert_eq!(count_tree(base), before, "校验失败不得写盘");

        let long = format!("{}{}", "a".repeat(63), "B");
        let mut file = SourcesFile::default();
        file.sources.push(make_source(&long, "x", &root.to_string_lossy()));
        let err = validate_sources_file(&file).unwrap_err();
        assert_eq!(err.kind, "source_validation", "大写 + 超长应被拒");
        assert_eq!(count_tree(base), before);

        let mut file = SourcesFile::default();
        file.sources.push(make_source("ok", "x", &root.to_string_lossy()));
        file.sources.push(make_source("ok", "y", &root.to_string_lossy()));
        let err = validate_sources_file(&file).unwrap_err();
        assert_eq!(err.kind, "source_validation", "重复 id 应被拒");
        assert_eq!(count_tree(base), before);
        assert!(
            !config::source_config_path(base).exists(),
            "校验失败不得创建 sources.json"
        );
        assert_eq!(count_tree(base), before);
    }

    #[test]
    fn overlap_rejected_with_conflicting_id_and_zero_disk_changes() {
        let dir = temp_base("overlap");
        let base = dir.path();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        let mut file = SourcesFile::default();
        file.sources.push(make_source("a", "A", &root.to_string_lossy()));
        save_sources(base, &file);
        let before = fs::read(config::source_config_path(base)).unwrap();

        let nested = root.join("child");
        fs::create_dir_all(&nested).unwrap();
        let conflict = find_overlap(
            &[canonical_str(&nested)],
            &file.sources.iter().collect::<Vec<_>>(),
            None,
        );
        assert_eq!(conflict.as_deref(), Some("a"));
        let err = SourceError::overlap("x", "a");
        assert_eq!(err.kind, "source_overlap");
        assert_eq!(err.source_id.as_deref(), Some("a"));
        assert_eq!(
            fs::read(config::source_config_path(base)).unwrap(),
            before,
            "重叠拒绝不得写盘"
        );
    }

    #[test]
    fn archived_source_does_not_block_overlap() {
        let dir = temp_base("archived_overlap");
        let base = dir.path();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        let mut archived = make_source("old", "Old", &root.to_string_lossy());
        archived.archived_at = Some("2026-12-20T00:00:00+00:00".into());
        let conflict = find_overlap(
            &[root.to_string_lossy().into_owned()],
            &vec![&archived],
            None,
        );
        assert!(conflict.is_none(), "归档源不应阻塞");
    }

    #[test]
    fn archive_idempotent_and_files_untouched() {
        let dir = temp_base("archive");
        let base = dir.path();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("doc.md"), b"hello").unwrap();
        let files_before = count_tree(&root);

        let source = add_source(base, &root);
        update_source(base, &source.id, |s| s.archived_at = Some(now_iso()));
        let first = read_sources(base);
        assert!(first.sources[0].archived_at.is_some());
        let stamp = first.sources[0].archived_at.clone();

        update_source(base, &source.id, |s| s.archived_at = stamp.clone());
        let second = read_sources(base);
        assert_eq!(second.sources[0].archived_at, stamp, "重复归档应幂等");
        assert_eq!(count_tree(&root), files_before, "归档不得触碰源文件");
    }

    #[test]
    fn corrupt_sources_json_returns_corrupt_and_bytes_unchanged() {
        let dir = temp_base("corrupt");
        let base = dir.path();
        let path = config::source_config_path(base);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let bytes = b"{ not json";
        fs::write(&path, bytes).unwrap();

        let err = read_sources_file(base).unwrap_err();
        assert_eq!(err.kind, "source_config_corrupt");
        assert_eq!(fs::read(&path).unwrap(), bytes, "损坏文件不得被覆盖");
    }

    #[test]
    fn snapshot_created_and_pruned_to_ten() {
        let dir = temp_base("snapshot");
        let base = dir.path();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        let mut file = SourcesFile::default();
        file.sources.push(make_source("a", "A", &root.to_string_lossy()));

        for i in 0..12 {
            file.sources[0].name = format!("A{i}");
            save_sources(base, &file);
        }

        let snapshots = config::snapshots_dir(base);
        let mut names: Vec<String> = fs::read_dir(&snapshots)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.starts_with(config::SOURCE_SNAPSHOT_PREFIX))
            .collect();
        names.sort();
        assert!(names.len() <= 10, "快照数应 ≤10，实为 {}", names.len());
        assert!(!names.is_empty(), "应有新增快照");
    }

    #[test]
    fn list_snapshots_excludes_source_snapshots() {
        let dir = temp_base("list_snapshots");
        let base = dir.path();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        let mut file = SourcesFile::default();
        file.sources.push(make_source("a", "A", &root.to_string_lossy()));
        save_sources(base, &file);
        save_sources(base, &file);

        let listed = config::list_snapshots(base).unwrap();
        assert!(
            listed
                .iter()
                .all(|n| !n.starts_with(config::SOURCE_SNAPSHOT_PREFIX)),
            "settings 快照列表不得混入 sources 快照: {listed:?}"
        );
    }

    #[test]
    fn resolver_explicit_source() {
        let dir = temp_base("resolve_explicit");
        let base = dir.path();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        let mut file = SourcesFile::default();
        file.sources.push(make_source("a", "A", &root.to_string_lossy()));
        file.sources.push(make_source("b", "B", &root.to_string_lossy()));
        save_sources(base, &file);

        let input = ResolveInput {
            source_id: Some("b"),
            ..Default::default()
        };
        let resolved = resolve_source_scope(base, &input).unwrap();
        assert_eq!(resolved.source_ids, vec!["b".to_string()]);
    }

    #[test]
    fn resolver_current_document_longest_prefix() {
        let dir = temp_base("resolve_doc");
        let base = dir.path();
        let outer = dir.path().join("outer");
        let inner = outer.join("inner");
        fs::create_dir_all(&inner).unwrap();
        let mut file = SourcesFile::default();
        file.sources.push(make_source("outer-src", "Outer", &outer.to_string_lossy()));
        file.sources.push(make_source(
            "inner-src",
            "Inner",
            &inner.to_string_lossy(),
        ));
        save_sources(base, &file);

        let doc = inner.join("doc.md");
        fs::write(&doc, b"# hi").unwrap();
        let input = ResolveInput {
            document_path: Some(&doc),
            ..Default::default()
        };
        let resolved = resolve_source_scope(base, &input).unwrap();
        assert_eq!(resolved.source_ids, vec!["inner-src".to_string()]);
    }

    #[test]
    fn resolver_session_then_default_then_sole() {
        let dir = temp_base("resolve_chain");
        let base = dir.path();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();

        let mut file = SourcesFile::default();
        file.sources.push(make_source("a", "A", &root.to_string_lossy()));
        file.sources.push(make_source("b", "B", &root.to_string_lossy()));
        save_sources(base, &file);

        let input = ResolveInput {
            session_source_id: Some("b"),
            ..Default::default()
        };
        assert_eq!(
            resolve_source_scope(base, &input).unwrap().source_ids,
            vec!["b".to_string()]
        );

        let mut file = read_sources(base);
        file.sources[0].default = Some(true);
        save_sources(base, &file);
        let input = ResolveInput::new();
        assert_eq!(
            resolve_source_scope(base, &input).unwrap().source_ids,
            vec!["a".to_string()],
            "默认源优先于唯一源判定"
        );

        file.sources[1].archived_at = Some(now_iso());
        save_sources(base, &file);
        let input = ResolveInput::new();
        assert_eq!(
            resolve_source_scope(base, &input).unwrap().source_ids,
            vec!["a".to_string()]
        );
    }

    #[test]
    fn resolver_source_required_when_ambiguous() {
        let dir = temp_base("resolve_required");
        let base = dir.path();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        let mut file = SourcesFile::default();
        file.sources.push(make_source("a", "A", &root.to_string_lossy()));
        file.sources.push(make_source("b", "B", &root.to_string_lossy()));
        save_sources(base, &file);

        let err = resolve_source_scope(base, &ResolveInput::new()).unwrap_err();
        assert_eq!(err.kind, "source_required");
    }

    #[test]
    fn resolver_missing_and_archived() {
        let dir = temp_base("resolve_missing");
        let base = dir.path();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        let mut file = SourcesFile::default();
        let mut archived = make_source("gone", "Gone", &root.to_string_lossy());
        archived.archived_at = Some(now_iso());
        file.sources.push(archived);
        save_sources(base, &file);

        let input = ResolveInput {
            source_id: Some("nope"),
            ..Default::default()
        };
        let err = resolve_source_scope(base, &input).unwrap_err();
        assert_eq!(err.kind, "source_missing");
        assert_eq!(err.source_id.as_deref(), Some("nope"));

        let input = ResolveInput {
            source_id: Some("gone"),
            ..Default::default()
        };
        let err = resolve_source_scope(base, &input).unwrap_err();
        assert_eq!(err.kind, "source_archived");
        assert_eq!(err.source_id.as_deref(), Some("gone"));
    }

    #[test]
    fn resolver_source_ids_over_eight_rejected() {
        let dir = temp_base("resolve_ids");
        let base = dir.path();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        let mut file = SourcesFile::default();
        for i in 0..9 {
            file.sources.push(make_source(
                &format!("s{i}"),
                &format!("S{i}"),
                &root.to_string_lossy(),
            ));
        }
        save_sources(base, &file);

        let ids: Vec<&str> = (0..9).map(|i| match i {
            0 => "s0", 1 => "s1", 2 => "s2", 3 => "s3", 4 => "s4",
            5 => "s5", 6 => "s6", 7 => "s7", _ => "s8",
        }).collect();
        let input = ResolveInput {
            source_ids: Some(ids),
            ..Default::default()
        };
        let err = resolve_source_scope(base, &input).unwrap_err();
        assert_eq!(err.kind, "source_validation");

        let ids: Vec<&str> = vec!["s0", "s1", "s1", "s2"];
        let input = ResolveInput {
            source_ids: Some(ids),
            ..Default::default()
        };
        let resolved = resolve_source_scope(base, &input).unwrap();
        assert_eq!(resolved.source_ids, vec!["s0", "s1", "s2"]);
    }

    #[test]
    fn resolver_all_sources_explicit() {
        let dir = temp_base("resolve_all");
        let base = dir.path();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        let mut file = SourcesFile::default();
        file.sources.push(make_source("a", "A", &root.to_string_lossy()));
        let mut archived = make_source("b", "B", &root.to_string_lossy());
        archived.archived_at = Some(now_iso());
        file.sources.push(archived);
        save_sources(base, &file);

        let input = ResolveInput {
            all_sources: true,
            ..Default::default()
        };
        let resolved = resolve_source_scope(base, &input).unwrap();
        assert_eq!(resolved.scope, SourceScope::All);
        assert_eq!(resolved.source_ids, vec!["a".to_string()]);
    }

    #[test]
    fn list_dir_rejects_traversal_and_symlink_escape() {
        let dir = temp_base("list_dir");
        let root = dir.path().join("root");
        let outside = dir.path().join("outside");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("secret.txt"), b"secret").unwrap();

        let file = SourcesFile {
            schema_version: 1,
            sources: vec![make_source("a", "A", &root.to_string_lossy())],
        };

        let err = resolve_within_source(&file.sources[0], "../outside").unwrap_err();
        assert_eq!(err.kind, "source_validation");

        let err = resolve_within_source(&file.sources[0], "/etc").unwrap_err();
        assert_eq!(err.kind, "source_validation");

        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();
            let err = resolve_within_source(&file.sources[0], "link/secret.txt").unwrap_err();
            assert_eq!(err.kind, "source_validation", "symlink 逃逸应被拒");
        }
    }

    #[test]
    fn add_command_rejects_overlap_before_touching_disk() {
        let dir = temp_base("add_overlap");
        let base = dir.path();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        let mut file = SourcesFile::default();
        file.sources.push(make_source("a", "A", &canonical_str(&root)));
        save_sources(base, &file);
        let before = fs::read(config::source_config_path(base)).unwrap();

        let nested = root.join("child");
        fs::create_dir_all(&nested).unwrap();
        let root_canon = canonical_str(&nested);
        let taken: HashSet<String> = file.sources.iter().map(|s| s.id.clone()).collect();
        let slug = unique_id(&slugify("child"), &taken, "source");
        let candidate = Source {
            id: slug,
            name: "child".into(),
            roots: vec![root_canon.clone()],
            exclude_globs: Vec::new(),
            default: None,
            archived_at: None,
            created_at: now_iso(),
        };
        let mut taken_now = HashSet::new();
        validate_source(&candidate, &taken_now).unwrap();
        taken_now.insert(candidate.id.clone());
        let conflict = find_overlap(
            &[root_canon],
            &file.sources.iter().collect::<Vec<_>>(),
            None,
        );
        assert_eq!(conflict.as_deref(), Some("a"));
        assert_eq!(
            fs::read(config::source_config_path(base)).unwrap(),
            before,
            "重叠拒绝不得写盘"
        );
    }

    #[test]
    fn symlink_inside_root_resolves_but_stays_contained() {
        let dir = temp_base("symlink_inside");
        let root = dir.path().join("root");
        let real = root.join("real");
        fs::create_dir_all(&real).unwrap();
        fs::write(real.join("doc.md"), b"inside").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&real, root.join("link")).unwrap();

        let root_canon = canonical_str(&root);
        let source = make_source("a", "A", &root_canon);
        let (canonical, owning, rel) = resolve_within_source(&source, "link/doc.md").unwrap();
        assert!(canonical.starts_with(&root_canon), "解析后须仍在 root 内");
        assert!(owning.starts_with(Path::new(&root_canon)));
        assert_eq!(rel, "real/doc.md", "symlink 解析后应回落到 root 内真实相对路径");
    }

    #[test]
    fn list_dir_returns_immediate_children_only() {
        let dir = temp_base("list_dir_ok");
        let base = dir.path();
        let root = dir.path().join("root");
        let sub = root.join("sub");
        fs::create_dir_all(&sub).unwrap();
        fs::write(root.join("b.md"), b"b").unwrap();
        fs::write(root.join("a.md"), b"a").unwrap();
        fs::write(sub.join("nested.md"), b"n").unwrap();
        fs::write(root.join(".hidden"), b"h").unwrap();

        let source = add_source(base, &root);
        let (canonical, _owning, normalized) = resolve_within_source(&source, "").unwrap();
        assert!(canonical.is_dir());
        assert_eq!(normalized, "");

        let read = fs::read_dir(&canonical).unwrap();
        let mut names: Vec<String> = read
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| !n.starts_with('.'))
            .collect();
        names.sort();
        assert_eq!(names, vec!["a.md", "b.md", "sub"]);
        let nested = fs::read_dir(root.join("sub")).unwrap().flatten().count();
        assert_eq!(nested, 1, "只应列举直接子项，不递归");
    }

    #[test]
    fn document_open_view_rejects_escape_and_archived() {
        let dir = temp_base("open_view");
        let base = dir.path();
        let root = dir.path().join("root");
        let outside = dir.path().join("outside");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(root.join("doc.md"), b"# hi").unwrap();
        fs::write(outside.join("secret.md"), b"secret").unwrap();

        let source = add_source(base, &root);

        let (canonical, owning, rel) = resolve_within_source(&source, "doc.md").unwrap();
        let handle = document_service::issue_handle(&canonical, Some(&owning)).unwrap();
        assert!(handle.canonical_path.ends_with("doc.md"));
        assert_eq!(rel, "doc.md");

        let err = resolve_within_source(&source, "../outside/secret.md").unwrap_err();
        assert_eq!(err.kind, "source_validation");

        update_source(base, &source.id, |s| s.archived_at = Some(now_iso()));
        let err = require_active(&read_sources(base), &source.id).unwrap_err();
        assert_eq!(err.kind, "source_archived");
    }

    #[test]
    fn source_remove_leaves_files_untouched() {
        let dir = temp_base("remove");
        let base = dir.path();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), b"a").unwrap();
        fs::write(root.join("b.md"), b"b").unwrap();
        let before = count_tree(&root);

        let source = add_source(base, &root);
        let mut file = read_sources(base);
        file.sources.retain(|s| s.id != source.id);
        save_sources(base, &file);

        assert!(read_sources(base).sources.is_empty());
        assert_eq!(count_tree(&root), before, "移除源不得触碰源文件");
    }

    #[test]
    fn first_active_source_auto_default_and_setting_default_clears_others() {
        let dir = temp_base("default");
        let base = dir.path();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();

        let mut file = SourcesFile::default();
        let mut first = make_source("a", "A", &root.to_string_lossy());
        first.default = Some(true);
        file.sources.push(first);
        let mut second = make_source("b", "B", &root.to_string_lossy());
        second.default = None;
        file.sources.push(second);
        save_sources(base, &file);

        let file = read_sources(base);
        assert_eq!(file.sources[0].default, Some(true));
        assert_eq!(file.sources[1].default, None);

        let mut file = read_sources(base);
        for s in &mut file.sources {
            if s.id == "b" {
                s.default = Some(true);
            } else {
                s.default = None;
            }
        }
        save_sources(base, &file);
        let file = read_sources(base);
        assert_eq!(file.sources[0].default, None);
        assert_eq!(file.sources[1].default, Some(true));
    }
}
