//! 索引服务：单 worker 线程 + 通道队列 + 命令（design D7 / D8）。

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, Sender};
use std::sync::{mpsc, Mutex};

use rusqlite::Connection;
use serde::Serialize;

use crate::index::{cjk, db, extract, scan, search};
use crate::sources::{Source, SourcesFile};

pub const STATUS_UNINDEXED: &str = "unindexed";
pub const STATUS_INDEXING: &str = "indexing";
pub const STATUS_READY: &str = "ready";
pub const STATUS_PARTIAL_FAILED: &str = "partial_failed";
pub const STATUS_ARCHIVED: &str = "archived";

/// 错误摘要上限（design D8）。
pub const MAX_STATUS_ERRORS: usize = 20;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceStatusEntry {
    pub source_id: String,
    pub name: String,
    pub status: String,
    pub indexed_count: i64,
    /// 真实失败数（too_large / corrupt / unreadable）——不含「不支持格式」跳过。
    pub failed_count: i64,
    pub pending_count: i64,
    pub last_synced_at: Option<String>,
    pub errors: Vec<StatusError>,
    /// 「不支持格式」跳过总数（不计入 failed_count、不触发 partial_failed）。
    pub unsupported_count: i64,
    /// 按扩展名聚合的跳过明细（count 降序、ext 升序；全部行、不截断）。
    pub unsupported_by_ext: Vec<UnsupportedExt>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusError {
    pub rel_path: Option<String>,
    pub reason: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnsupportedExt {
    pub ext: String,
    pub count: i64,
}

/// 判断 `documents.error` 是否为「不支持格式」跳过。
///
/// 语义边界（#3030）：`unsupported` 是**跳过**，不是失败——它表示该格式没有解析器，
/// 索引结果本身是完整且可预期的，因此不计入 `failed_count`、不触发 `partial_failed`，
/// 只在 `unsupported_count` / `unsupported_by_ext` 中按扩展名聚合展示。
/// 其余原因（`too_large` / `corrupt` / `unreadable`）才是真实失败。
fn is_unsupported_error(error: &str) -> bool {
    error == "unsupported" || error.starts_with("unsupported:")
}

/// 从 `rel_path` 取用于聚合的扩展名：小写、带点；复合扩展名（`.html.bak`）整体保留；
/// 无扩展名 → `(无扩展名)`。
fn unsupported_ext_of(rel_path: &str) -> String {
    let name = rel_path.rsplit('/').next().unwrap_or(rel_path);
    let lower = name.to_ascii_lowercase();
    const COMPOUND: [&str; 4] = [".html.bak", ".htm.bak", ".md.bak", ".txt.bak"];
    if let Some(ext) = COMPOUND.iter().find(|ext| lower.ends_with(**ext)) {
        return (*ext).to_string();
    }
    match name.rfind('.') {
        Some(0) | None => "(无扩展名)".to_string(),
        Some(i) => lower[i..].to_string(),
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexStatus {
    pub sources: Vec<SourceStatusEntry>,
}

#[derive(Debug)]
pub enum IndexStatusError {
    Internal(String),
    UnknownSource(String),
}

impl std::fmt::Display for IndexStatusError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            IndexStatusError::Internal(m) => write!(f, "索引内部错误：{m}"),
            IndexStatusError::UnknownSource(id) => write!(f, "未知数据源：{id}"),
        }
    }
}

impl Serialize for IndexStatusError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

pub enum IndexCommand {
    Rescan {
        source_id: Option<String>,
        reply: Sender<Result<IndexStatus, IndexStatusError>>,
    },
    Rebuild {
        source_id: Option<String>,
        reply: Sender<Result<IndexStatus, IndexStatusError>>,
    },
    Status {
        source_id: Option<String>,
        reply: Sender<Result<IndexStatus, IndexStatusError>>,
    },
    DropSource {
        source_id: String,
        reply: Sender<Result<(), IndexStatusError>>,
    },
    WorkspaceSearch {
        request: search::WorkspaceSearchRequest,
        reply: Sender<Result<Vec<search::WorkspaceHit>, search::WorkspaceSearchError>>,
    },
}

/// 索引服务句柄：持有命令发送端 + debounce 发送端；worker 线程独占写连接。
pub struct IndexService {
    tx: Mutex<Sender<IndexCommand>>,
    debounce_tx: Sender<Option<String>>,
    pub base: PathBuf,
}

/// debounce 静默窗口（毫秒）：窗口内的 rescan 请求合批。
pub const RESCAN_DEBOUNCE_MS: u64 = 300;

impl IndexService {
    /// 启动 worker：打开 / 校验 / 必要时重建索引库，然后进入命令循环；
    /// 同时启动 debounce 线程合批 rescan 请求，并入队一次启动 rescan。
    pub fn start(base: PathBuf) -> Result<Self, String> {
        let path = db::index_db_path(&base);
        let opened = db::open_or_rebuild(&path).map_err(|e| e.to_string())?;
        let (tx, rx) = mpsc::channel::<IndexCommand>();
        let (debounce_tx, debounce_rx) = mpsc::channel::<Option<String>>();
        let worker_base = base.clone();
        std::thread::spawn(move || {
            worker_loop(opened.conn, rx, worker_base);
        });
        let worker_tx = tx.clone();
        std::thread::spawn(move || {
            debounce_loop(debounce_rx, worker_tx);
        });
        let service = Self {
            tx: Mutex::new(tx),
            debounce_tx,
            base,
        };
        // 启动即对账：现有 active sources 经 debounce 合批后 rescan 一次。
        let _ = service.request_rescan(None);
        Ok(service)
    }

    pub fn base(&self) -> &Path {
        &self.base
    }

    /// 非阻塞请求一次 rescan：进入 debounce 队列，300ms 静默窗口后合批派发。
    pub fn request_rescan(&self, source_id: Option<String>) -> Result<(), IndexStatusError> {
        self.debounce_tx
            .send(source_id)
            .map_err(|_| IndexStatusError::Internal("索引 debounce 通道已关闭".into()))
    }

    fn send(&self, cmd: IndexCommand) -> Result<(), IndexStatusError> {
        self.tx
            .lock()
            .map_err(|_| IndexStatusError::Internal("索引通道锁中毒".into()))?
            .send(cmd)
            .map_err(|_| IndexStatusError::Internal("索引 worker 已停止".into()))
    }

    pub fn enqueue<T>(
        &self,
        cmd: impl FnOnce(Sender<T>) -> IndexCommand,
    ) -> Result<Receiver<T>, IndexStatusError> {
        let (reply, rx) = mpsc::channel();
        self.send(cmd(reply))?;
        Ok(rx)
    }

    pub fn rescan(&self, source_id: Option<String>) -> Result<IndexStatus, IndexStatusError> {
        let (reply, rx) = mpsc::channel();
        self.send(IndexCommand::Rescan {
            source_id,
            reply,
        })?;
        rx.recv()
            .map_err(|_| IndexStatusError::Internal("索引 worker 无响应".into()))?
    }

    pub fn rebuild(&self, source_id: Option<String>) -> Result<IndexStatus, IndexStatusError> {
        let (reply, rx) = mpsc::channel();
        self.send(IndexCommand::Rebuild {
            source_id,
            reply,
        })?;
        rx.recv()
            .map_err(|_| IndexStatusError::Internal("索引 worker 无响应".into()))?
    }

    pub fn status(&self, source_id: Option<String>) -> Result<IndexStatus, IndexStatusError> {
        let conn = open_read_only_index(&db::index_db_path(&self.base))
            .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
        read_status(&conn, &self.base, source_id.as_deref())
    }

    pub fn drop_source(&self, source_id: &str) -> Result<(), IndexStatusError> {
        let (reply, rx) = mpsc::channel();
        self.send(IndexCommand::DropSource {
            source_id: source_id.to_string(),
            reply,
        })?;
        rx.recv()
            .map_err(|_| IndexStatusError::Internal("索引 worker 无响应".into()))?
    }

    pub fn workspace_search(
        &self,
        request: search::WorkspaceSearchRequest,
    ) -> Result<Vec<search::WorkspaceHit>, search::WorkspaceSearchError> {
        let (reply, rx) = mpsc::channel();
        self.send(IndexCommand::WorkspaceSearch { request, reply })?;
        rx.recv()
            .map_err(|_| search::WorkspaceSearchError::internal("索引 worker 无响应"))?
    }
}

fn worker_loop(conn: Connection, rx: Receiver<IndexCommand>, base: PathBuf) {
    while let Ok(cmd) = rx.recv() {
        match cmd {
            IndexCommand::Status { source_id, reply } => {
                let result = read_status(&conn, &base, source_id.as_deref());
                let _ = reply.send(result);
            }
            IndexCommand::Rescan { source_id, reply } => {
                let result = run_sync(&conn, &base, source_id.as_deref(), false);
                let _ = reply.send(result);
            }
            IndexCommand::Rebuild { source_id, reply } => {
                let result = run_sync(&conn, &base, source_id.as_deref(), true);
                let _ = reply.send(result);
            }
            IndexCommand::DropSource { source_id, reply } => {
                let result = drop_source_rows(&conn, &source_id);
                let _ = reply.send(result);
            }
            IndexCommand::WorkspaceSearch { request, reply } => {
                let result = search::workspace_search(&conn, &base, &request);
                let _ = reply.send(result);
            }
        }
    }
}

// ── 配置读取（worker 内）─────────────────────────────────────

fn read_sources_file(base: &Path) -> Option<SourcesFile> {
    let path = crate::config::source_config_path(base);
    let data = std::fs::read(path).ok()?;
    serde_json::from_slice(&data).ok()
}

fn active_sources(base: &Path) -> Vec<Source> {
    read_sources_file(base)
        .map(|f| {
            f.sources
                .into_iter()
                .filter(|s| s.archived_at.is_none())
                .collect()
        })
        .unwrap_or_default()
}

fn all_sources(base: &Path) -> Vec<Source> {
    read_sources_file(base)
        .map(|f| f.sources)
        .unwrap_or_default()
}

/// 只读打开索引库供 AI 工具分发使用：库存在则以 `SQLITE_OPEN_READ_ONLY` 打开
/// （绝不建库 / 写 WAL），不存在则退回内存库（schema 未初始化，查询返回空）。
/// 单写者不变式：本函数只做读，绝不创建或写入索引文件。
pub(crate) fn open_read_only_index(path: &Path) -> rusqlite::Result<Connection> {
    if path.exists() {
        let conn = Connection::open_with_flags(
            path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_URI,
        )?;
        conn.busy_timeout(std::time::Duration::from_millis(5000))?;
        return Ok(conn);
    }
    Connection::open_in_memory()
}

// ── 状态读取 ─────────────────────────────────────────────────

fn read_status(
    conn: &Connection,
    base: &Path,
    source_id: Option<&str>,
) -> Result<IndexStatus, IndexStatusError> {
    let config_sources = all_sources(base);

    if let Some(want) = source_id {
        if !config_sources.iter().any(|s| s.id == want) {
            return Err(IndexStatusError::UnknownSource(want.to_string()));
        }
    }

    let mut state_rows: HashMap<String, (String, String, Option<String>, i64, i64, i64)> =
        HashMap::new();
    // 只读连接可能落在尚未初始化的库上（内存空库 / 空文件），此时表不存在：
    // 视为无 state 行，所有源按 unindexed 呈现，而非报错。
    if let Ok(mut stmt) = conn.prepare(
        "SELECT id, name, status, last_synced_at, indexed_count, failed_count, pending_count
         FROM sources_state",
    ) {
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, i64>(4)?,
                    row.get::<_, i64>(5)?,
                    row.get::<_, i64>(6)?,
                ))
            })
            .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
        for row in rows {
            let (id, name, status, last, indexed, failed, pending) =
                row.map_err(|e| IndexStatusError::Internal(e.to_string()))?;
            state_rows.insert(id, (name, status, last, indexed, failed, pending));
        }
    }

    let mut entries = Vec::new();
    for source in &config_sources {
        if let Some(want) = source_id {
            if source.id != want {
                continue;
            }
        }
        let entry = if source.archived_at.is_some() {
            SourceStatusEntry {
                source_id: source.id.clone(),
                name: source.name.clone(),
                status: STATUS_ARCHIVED.into(),
                indexed_count: 0,
                failed_count: 0,
                pending_count: 0,
                last_synced_at: None,
                errors: Vec::new(),
                unsupported_count: 0,
                unsupported_by_ext: Vec::new(),
            }
        } else if let Some((name, status, last, indexed, _failed, pending)) =
            state_rows.get(&source.id)
        {
            let effective = if status.is_empty() {
                STATUS_UNINDEXED
            } else {
                status.as_str()
            };
            let errors = read_error_summaries(conn, &source.id)?;
            let (unsupported_count, unsupported_by_ext) =
                read_unsupported_summary(conn, &source.id)?;
            // failed_count 现算：只数真实失败（排除 unsupported 跳过），避免历史
            // 数据里「unsupported 计入 failed」的旧值继续把源标成 partial_failed。
            let failed = read_true_failed_count(conn, &source.id)?;
            SourceStatusEntry {
                source_id: source.id.clone(),
                name: if name.is_empty() {
                    source.name.clone()
                } else {
                    name.clone()
                },
                status: effective.into(),
                indexed_count: *indexed,
                failed_count: failed,
                pending_count: *pending,
                last_synced_at: last.clone(),
                errors,
                unsupported_count,
                unsupported_by_ext,
            }
        } else {
            SourceStatusEntry {
                source_id: source.id.clone(),
                name: source.name.clone(),
                status: STATUS_UNINDEXED.into(),
                indexed_count: 0,
                failed_count: 0,
                pending_count: 0,
                last_synced_at: None,
                errors: Vec::new(),
                unsupported_count: 0,
                unsupported_by_ext: Vec::new(),
            }
        };
        entries.push(entry);
    }

    entries.sort_by(|a, b| a.source_id.cmp(&b.source_id));
    Ok(IndexStatus { sources: entries })
}

fn read_error_summaries(conn: &Connection, source_id: &str) -> Result<Vec<StatusError>, IndexStatusError> {
    // 只列真实失败：unsupported 跳过不进错误摘要（#3030），改由
    // read_unsupported_summary 按扩展名聚合。
    let mut stmt = conn
        .prepare(
            "SELECT rel_path, error FROM documents
             WHERE source_id = ?1 AND status = 'failed'
               AND (error IS NULL OR error NOT LIKE 'unsupported%')
             ORDER BY rel_path LIMIT ?2",
        )
        .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
    let rows = stmt
        .query_map(rusqlite::params![source_id, MAX_STATUS_ERRORS as i64], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
        })
        .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
    let mut out = Vec::new();
    for row in rows {
        let (rel, error) = row.map_err(|e| IndexStatusError::Internal(e.to_string()))?;
        let (reason, message) = parse_stored_error(error.as_deref().unwrap_or(""));
        out.push(StatusError {
            rel_path: Some(rel),
            reason,
            message,
        });
    }
    Ok(out)
}

/// 解析 `documents.error` → `(reason, message)`。
///
/// 规范存法（#3155）：`{reason}`（无细节，如 `too_large`）或 `{reason}: {detail}`
/// （如 `corrupt: Vision 识别失败: …`）；`message` 为纯细节，不含 reason 前缀。
/// 兼容历史数据：旧 `index_one` 会拼成 `{reason}:{reason}: {detail}` /
/// `too_large:too_large`，重复的 reason 前缀同样要剥掉。
fn parse_stored_error(stored: &str) -> (String, String) {
    let stored = stored.trim();
    let (reason, rest) = match stored.split_once(':') {
        Some((reason, rest)) => (reason.trim(), rest.trim()),
        None => (stored, ""),
    };
    let mut message = rest.to_string();
    if !reason.is_empty() {
        loop {
            if message == reason {
                message.clear();
                break;
            }
            match message
                .strip_prefix(reason)
                .and_then(|rest| rest.strip_prefix(':'))
            {
                Some(rest) => message = rest.trim().to_string(),
                None => break,
            }
        }
    }
    (reason.to_string(), message)
}

/// 真实失败数（排除 unsupported 跳过），与 `read_error_summaries` 的过滤条件一致。
fn read_true_failed_count(conn: &Connection, source_id: &str) -> Result<i64, IndexStatusError> {
    let count = conn
        .query_row(
            "SELECT count(*) FROM documents
             WHERE source_id = ?1 AND status = 'failed'
               AND (error IS NULL OR error NOT LIKE 'unsupported%')",
            [source_id],
            |r| r.get::<_, i64>(0),
        )
        .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
    Ok(count)
}

/// 按扩展名聚合的「不支持格式」跳过明细：全部行、不截断，count 降序 / ext 升序。
fn read_unsupported_summary(
    conn: &Connection,
    source_id: &str,
) -> Result<(i64, Vec<UnsupportedExt>), IndexStatusError> {
    let mut stmt = conn
        .prepare(
            "SELECT rel_path FROM documents
             WHERE source_id = ?1 AND status = 'failed' AND error LIKE 'unsupported%'",
        )
        .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
    let rows = stmt
        .query_map([source_id], |row| row.get::<_, String>(0))
        .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
    let mut counts: HashMap<String, i64> = HashMap::new();
    let mut total = 0i64;
    for row in rows {
        let rel = row.map_err(|e| IndexStatusError::Internal(e.to_string()))?;
        *counts.entry(unsupported_ext_of(&rel)).or_insert(0) += 1;
        total += 1;
    }
    let mut by_ext: Vec<UnsupportedExt> = counts
        .into_iter()
        .map(|(ext, count)| UnsupportedExt { ext, count })
        .collect();
    by_ext.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.ext.cmp(&b.ext)));
    Ok((total, by_ext))
}

// ── 同步 / 重建 ──────────────────────────────────────────────

fn run_sync(
    conn: &Connection,
    base: &Path,
    source_id: Option<&str>,
    rebuild: bool,
) -> Result<IndexStatus, IndexStatusError> {
    let candidates = active_sources(base);
    let targets: Vec<Source> = match source_id {
        Some(id) => {
            let found = candidates
                .iter()
                .find(|s| s.id == id)
                .ok_or_else(|| IndexStatusError::UnknownSource(id.to_string()))?;
            vec![found.clone()]
        }
        None => candidates,
    };

    for source in &targets {
        set_status(conn, &source.id, STATUS_INDEXING, None)
            .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
        let outcome = scan::scan_source(source);
        let mut indexed = 0i64;
        let mut failed = 0i64;
        let mut pending = 0i64;

        if rebuild {
            drop_source_rows(conn, &source.id)
                .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
            set_status(conn, &source.id, STATUS_INDEXING, None)
                .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
        }
        let existing = if rebuild {
            HashMap::new()
        } else {
            load_existing_docs(conn, &source.id)
                .map_err(|e| IndexStatusError::Internal(e.to_string()))?
        };

        let mut seen: Vec<String> = Vec::new();
        for file in &outcome.files {
            seen.push(file.rel_path.clone());
            let key = scan::doc_key(&source.id, &file.rel_path);
            let prior = existing.get(&key);
            let unchanged = prior
                .map(|(rev, mtime, size, doc_status)| {
                    !rebuild
                        && *doc_status == "ready"
                        && *mtime == file.mtime
                        && *size == file.size
                        && rev != "pending"
                })
                .unwrap_or(false);
            if unchanged {
                indexed += 1;
                continue;
            }
            match index_one(conn, source, file) {
                Ok(()) => indexed += 1,
                Err(reason) => {
                    // 仍写 failed 行（保留 rescan / rebuild 重试语义），但计数分流：
                    // unsupported 是跳过，不计 failed、不触发 partial_failed（#3030）。
                    record_failure(conn, source, file, reason.clone())
                        .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
                    if !is_unsupported_error(&reason) {
                        failed += 1;
                    }
                }
            }
        }

        if !rebuild {
            let mut removed = 0i64;
            for key in existing.keys() {
                let rel = key.strip_prefix(&format!("{}:", source.id)).unwrap_or(key);
                if !seen.iter().any(|s| s == rel) {
                    let _ = delete_doc(conn, key);
                    removed += 1;
                }
            }
            let _ = removed;
        }

        let status = if failed > 0 {
            STATUS_PARTIAL_FAILED
        } else {
            STATUS_READY
        };
        let last = chrono::Utc::now().to_rfc3339();
        // failed 只写真实失败数；unsupported 不进 sources_state（read_status 现算聚合）。
        update_counts(conn, &source.id, status, &last, indexed, failed, pending)
            .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
    }

    read_status(conn, base, source_id)
}

type ExistingDoc = (String, i64, u64, String);

fn load_existing_docs(conn: &Connection, source_id: &str) -> rusqlite::Result<HashMap<String, ExistingDoc>> {
    let mut stmt = conn.prepare(
        "SELECT doc_key, revision_sha256, mtime, size, status FROM documents WHERE source_id = ?1",
    )?;
    let rows = stmt.query_map([source_id], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, i64>(2)?,
            row.get::<_, u64>(3)?,
            row.get::<_, String>(4)?,
        ))
    })?;
    let mut map = HashMap::new();
    for row in rows {
        let (key, rev, mtime, size, status) = row?;
        map.insert(key, (rev, mtime, size, status));
    }
    Ok(map)
}

fn set_status(
    conn: &Connection,
    source_id: &str,
    status: &str,
    last: Option<&str>,
) -> rusqlite::Result<()> {
    let name = source_name(conn, source_id).unwrap_or_else(|| source_id.to_string());
    conn.execute(
        "INSERT INTO sources_state(id, name, status, last_synced_at, indexed_count, failed_count, pending_count)
         VALUES(?1, ?2, ?3, ?4, 0, 0, 0)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, last_synced_at = COALESCE(excluded.last_synced_at, sources_state.last_synced_at)",
        rusqlite::params![source_id, name, status, last],
    )?;
    Ok(())
}

fn source_name(conn: &Connection, source_id: &str) -> Option<String> {
    conn.query_row(
        "SELECT name FROM sources_state WHERE id = ?1",
        [source_id],
        |r| r.get(0),
    )
    .ok()
}

fn update_counts(
    conn: &Connection,
    source_id: &str,
    status: &str,
    last: &str,
    indexed: i64,
    failed: i64,
    pending: i64,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO sources_state(id, name, status, last_synced_at, indexed_count, failed_count, pending_count)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET
            status = excluded.status,
            last_synced_at = excluded.last_synced_at,
            indexed_count = excluded.indexed_count,
            failed_count = excluded.failed_count,
            pending_count = excluded.pending_count",
        rusqlite::params![
            source_id,
            source_name(conn, source_id).unwrap_or_else(|| source_id.to_string()),
            status,
            last,
            indexed,
            failed,
            pending
        ],
    )?;
    Ok(())
}

fn index_one(
    conn: &Connection,
    source: &Source,
    file: &scan::ScannedFile,
) -> Result<(), String> {
    let kind = scan::kind_of(&file.canonical);
    if kind == "unsupported" {
        return Err("unsupported".into());
    }
    let revision = scan::sha256_file(&file.canonical).map_err(|e| format!("unreadable:{e}"))?;
    // `ExtractError` 的 Display 已含 reason 前缀（`corrupt: {m}` / `unreadable: {m}` /
    // `too_large`），直接取用即为规范存法；旧代码在其上再拼一次 reason 前缀，
    // 会写成 `corrupt:corrupt: …` / `too_large:too_large`（#3155）。
    let extracted = extract::extract(&file.canonical).map_err(|e| e.to_string())?;
    let doc_key = scan::doc_key(&source.id, &file.rel_path);
    let now = chrono::Utc::now().to_rfc3339();

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO documents(doc_key, source_id, kind, rel_path, revision_sha256, mtime, size, status, error, indexed_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, 'ready', NULL, ?8)
         ON CONFLICT(doc_key) DO UPDATE SET
            kind = excluded.kind,
            revision_sha256 = excluded.revision_sha256,
            mtime = excluded.mtime,
            size = excluded.size,
            status = 'ready',
            error = NULL,
            indexed_at = excluded.indexed_at",
        rusqlite::params![
            doc_key,
            source.id,
            extracted.kind.as_str(),
            file.rel_path,
            revision,
            file.mtime,
            file.size,
            now
        ],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM units WHERE doc_key = ?1",
        [&doc_key],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM chunks WHERE doc_key = ?1",
        [&doc_key],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM chunks_fts WHERE doc_key = ?1",
        [&doc_key],
    )
    .map_err(|e| e.to_string())?;

    for unit in &extracted.units {
        let uid = scan::unit_id(
            &doc_key,
            &revision,
            &unit.anchor,
            &unit.kind,
            unit.order_index,
        );
        tx.execute(
            "INSERT OR REPLACE INTO units(unit_id, doc_key, kind, anchor, parent_id, heading_path, text, order_index, char_start, char_end)
             VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            rusqlite::params![
                uid,
                doc_key,
                unit.kind,
                unit.anchor,
                unit.parent_id,
                unit.heading_path,
                unit.text,
                unit.order_index,
                unit.char_start,
                unit.char_end
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    for chunk in &extracted.chunks {
        let heading = cjk::normalize(&chunk.heading_path);
        let title = chunk
            .table_header
            .as_deref()
            .map(cjk::normalize)
            .unwrap_or_default();
        let body = cjk::normalize(&chunk.text);
        let mut info = tx
            .prepare("INSERT INTO chunks(doc_key, unit_id, heading_path, table_header, text) VALUES(?1, ?2, ?3, ?4, ?5)")
            .map_err(|e| e.to_string())?;
        info.insert(rusqlite::params![
            doc_key,
            chunk.unit_id,
            chunk.heading_path,
            chunk.table_header,
            chunk.text
        ])
        .map_err(|e| e.to_string())?;
        drop(info);
        let row_id = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO chunks_fts(rowid, title, path, body, doc_key, source_id, chunk_id)
             VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            rusqlite::params![
                row_id,
                title,
                heading,
                body,
                doc_key,
                source.id,
                row_id
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

fn record_failure(
    conn: &Connection,
    source: &Source,
    file: &scan::ScannedFile,
    reason: String,
) -> rusqlite::Result<()> {
    let doc_key = scan::doc_key(&source.id, &file.rel_path);
    let now = chrono::Utc::now().to_rfc3339();
    let kind = scan::kind_of(&file.canonical);
    conn.execute(
        "INSERT INTO documents(doc_key, source_id, kind, rel_path, revision_sha256, mtime, size, status, error, indexed_at)
         VALUES(?1, ?2, ?3, ?4, '', ?5, ?6, 'failed', ?7, ?8)
         ON CONFLICT(doc_key) DO UPDATE SET
            status = 'failed',
            error = excluded.error,
            mtime = excluded.mtime,
            size = excluded.size,
            indexed_at = excluded.indexed_at",
        rusqlite::params![
            doc_key,
            source.id,
            kind,
            file.rel_path,
            file.mtime,
            file.size,
            reason,
            now
        ],
    )?;
    Ok(())
}

fn delete_doc(conn: &Connection, doc_key: &str) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM units WHERE doc_key = ?1", [doc_key])?;
    conn.execute("DELETE FROM chunks WHERE doc_key = ?1", [doc_key])?;
    conn.execute("DELETE FROM chunks_fts WHERE doc_key = ?1", [doc_key])?;
    conn.execute("DELETE FROM documents WHERE doc_key = ?1", [doc_key])?;
    Ok(())
}

fn drop_source_rows(conn: &Connection, source_id: &str) -> Result<(), IndexStatusError> {
    let keys: Vec<String> = {
        let mut stmt = conn
            .prepare("SELECT doc_key FROM documents WHERE source_id = ?1")
            .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
        let rows = stmt
            .query_map([source_id], |r| r.get::<_, String>(0))
            .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
        rows.flatten().collect()
    };
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
    for key in &keys {
        delete_doc(&tx, key).map_err(|e| IndexStatusError::Internal(e.to_string()))?;
    }
    tx.execute("DELETE FROM sources_state WHERE id = ?1", [source_id])
        .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
    tx.commit()
        .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
    Ok(())
}

/// debounce 合批线程：收到首个请求后进入 300ms 静默窗口，窗口内到达的请求
/// 合批（任一 `None` → 全源一次；否则按唯一 id 各一次），再派发给 worker。
fn debounce_loop(rx: Receiver<Option<String>>, worker_tx: Sender<IndexCommand>) {
    while let Ok(first) = rx.recv() {
        let mut all = first.is_none();
        let mut ids: Vec<String> = Vec::new();
        if let Some(id) = first {
            ids.push(id);
        }
        loop {
            match rx.recv_timeout(std::time::Duration::from_millis(RESCAN_DEBOUNCE_MS)) {
                Ok(None) => {
                    all = true;
                    break;
                }
                Ok(Some(id)) => {
                    if !ids.contains(&id) {
                        ids.push(id);
                    }
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => break,
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
        let requests: Vec<Option<String>> = if all {
            vec![None]
        } else {
            ids.into_iter().map(Some).collect()
        };
        for source_id in requests {
            let (reply, _dummy) = mpsc::channel();
            let _ = worker_tx.send(IndexCommand::Rescan { source_id, reply });
        }
    }
}

// ── Tauri 命令（薄壳，逻辑全在 IndexService）─────────────────

#[tauri::command]
pub async fn index_status(
    service: tauri::State<'_, IndexService>,
    source_id: Option<String>,
) -> Result<IndexStatus, IndexStatusError> {
    let base = service.base.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = open_read_only_index(&db::index_db_path(&base))
            .map_err(|e| IndexStatusError::Internal(e.to_string()))?;
        read_status(&conn, &base, source_id.as_deref())
    })
    .await
    .map_err(|e| IndexStatusError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn index_rebuild(
    service: tauri::State<'_, IndexService>,
    source_id: Option<String>,
) -> Result<IndexStatus, IndexStatusError> {
    let rx = service.enqueue(|reply| IndexCommand::Rebuild {
        source_id,
        reply,
    })?;
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv()
            .map_err(|_| IndexStatusError::Internal("索引 worker 无响应".into()))
    })
    .await
    .map_err(|e| IndexStatusError::Internal(e.to_string()))??
}

#[tauri::command]
pub async fn index_rescan(
    service: tauri::State<'_, IndexService>,
    source_id: Option<String>,
) -> Result<IndexStatus, IndexStatusError> {
    let rx = service.enqueue(|reply| IndexCommand::Rescan {
        source_id,
        reply,
    })?;
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv()
            .map_err(|_| IndexStatusError::Internal("索引 worker 无响应".into()))
    })
    .await
    .map_err(|e| IndexStatusError::Internal(e.to_string()))??
}

#[tauri::command]
pub async fn workspace_search(
    service: tauri::State<'_, IndexService>,
    query: String,
    source_id: Option<String>,
    source_ids: Option<Vec<String>>,
    all_sources: Option<bool>,
    kinds: Option<Vec<String>>,
    time: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<search::WorkspaceHit>, search::WorkspaceSearchError> {
    let request = search::WorkspaceSearchRequest {
        query,
        source_id,
        source_ids,
        all_sources: all_sources.unwrap_or(false),
        kinds,
        time,
        limit,
    };
    let rx = service
        .enqueue(|reply| IndexCommand::WorkspaceSearch {
            request,
            reply,
        })
        .map_err(|e| search::WorkspaceSearchError::internal(e.to_string()))?;
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv()
            .map_err(|_| search::WorkspaceSearchError::internal("索引 worker 无响应"))
    })
    .await
    .map_err(|e| search::WorkspaceSearchError::internal(e.to_string()))??
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sources::{Source, SourcesFile};
    use std::fs;

    fn temp_base(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_index_svc_{tag}_"))
            .tempdir()
            .unwrap()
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

    fn make_source(id: &str, root: &Path) -> Source {
        Source {
            id: id.into(),
            name: format!("{id} name"),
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

    #[test]
    fn rescan_indexes_text_and_reports_status() {
        let dir = temp_base("rescan");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "# 隐患\n排查治理").unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        let status = svc.rescan(None).unwrap();
        let entry = status
            .sources
            .iter()
            .find(|s| s.source_id == "s1")
            .expect("应有 s1 状态");
        assert_eq!(entry.status, STATUS_READY);
        assert_eq!(entry.indexed_count, 1);
        assert_eq!(entry.failed_count, 0);
        assert_eq!(entry.errors.len(), 0);
    }

    #[test]
    fn unchanged_file_is_skipped_on_second_rescan() {
        let dir = temp_base("skip");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        let file = root.join("a.md");
        fs::write(&file, "隐患").unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        svc.rescan(None).unwrap();
        let first = svc.status(Some("s1".into())).unwrap();
        let first_entry = first.sources.iter().find(|s| s.source_id == "s1").unwrap();
        assert_eq!(first_entry.indexed_count, 1);

        // 不改动文件，二次 rescan 仍计数 1（走 unchanged 分支）。
        let second = svc.rescan(None).unwrap();
        let entry = second.sources.iter().find(|s| s.source_id == "s1").unwrap();
        assert_eq!(entry.indexed_count, 1);
        assert_eq!(entry.status, STATUS_READY);
        let _ = first_entry;
    }

    #[test]
    fn changed_file_recomputes_revision() {
        let dir = temp_base("change");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        let file = root.join("a.md");
        fs::write(&file, "隐患").unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        svc.rescan(None).unwrap();
        let rev1: String = {
            let conn = Connection::open(db::index_db_path(&base)).unwrap();
            conn.query_row(
                "SELECT revision_sha256 FROM documents WHERE source_id='s1'",
                [],
                |r| r.get(0),
            )
            .unwrap()
        };
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(&file, "隐患排查").unwrap();
        svc.rescan(None).unwrap();
        let rev2: String = {
            let conn = Connection::open(db::index_db_path(&base)).unwrap();
            conn.query_row(
                "SELECT revision_sha256 FROM documents WHERE source_id='s1'",
                [],
                |r| r.get(0),
            )
            .unwrap()
        };
        assert_ne!(rev1, rev2, "内容变化须重算 revision");
    }

    #[test]
    fn unsupported_is_skipped_not_failed_and_large_is_failed() {
        let dir = temp_base("failed");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "隐患").unwrap();
        fs::write(root.join("b.doc"), b"doc").unwrap();
        let big = vec![b'a'; (extract::MAX_TEXT_BYTES + 10) as usize];
        fs::write(root.join("c.md"), big).unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        let status = svc.rescan(None).unwrap();
        let entry = status.sources.iter().find(|s| s.source_id == "s1").unwrap();
        assert_eq!(entry.indexed_count, 1);
        // unsupported 是跳过：不计 failed、不进 errors，只进聚合。
        assert_eq!(entry.failed_count, 1, "只有 too_large 计真实失败");
        assert_eq!(entry.unsupported_count, 1);
        assert_eq!(entry.unsupported_by_ext.len(), 1);
        assert_eq!(entry.unsupported_by_ext[0].ext, ".doc");
        assert_eq!(entry.unsupported_by_ext[0].count, 1);
        assert_eq!(entry.status, STATUS_PARTIAL_FAILED);
        assert_eq!(entry.errors.len(), 1, "errors 只含真实失败");
        assert_eq!(entry.errors[0].reason, "too_large");
        assert_eq!(entry.errors[0].message, "", "too_large 无细节");
    }

    #[test]
    fn parse_stored_error_strips_reason_prefix_and_duplicates() {
        // 规范存法：reason 前缀 + 纯细节。
        assert_eq!(
            parse_stored_error("corrupt: Vision 识别失败: The image is too small"),
            (
                "corrupt".to_string(),
                "Vision 识别失败: The image is too small".to_string()
            )
        );
        assert_eq!(
            parse_stored_error("unreadable: No such file or directory (os error 2)"),
            (
                "unreadable".to_string(),
                "No such file or directory (os error 2)".to_string()
            )
        );
        // 无细节：只有 reason。
        assert_eq!(
            parse_stored_error("too_large"),
            ("too_large".to_string(), String::new())
        );
        // 历史数据：reason 前缀拼了两次，须剥掉重复。
        assert_eq!(
            parse_stored_error("corrupt:corrupt: Vision 识别失败"),
            ("corrupt".to_string(), "Vision 识别失败".to_string())
        );
        assert_eq!(
            parse_stored_error("too_large:too_large"),
            ("too_large".to_string(), String::new())
        );
        // 空串 → 空 reason / 空 message。
        assert_eq!(parse_stored_error(""), (String::new(), String::new()));
    }

    #[test]
    fn stored_error_has_no_duplicated_reason_prefix() {
        let dir = temp_base("stored_err");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        let big = vec![b'a'; (extract::MAX_TEXT_BYTES + 10) as usize];
        fs::write(root.join("big.md"), big).unwrap();
        // 非 UTF-8 文本 → corrupt: 非 UTF-8 文本。
        fs::write(root.join("bad.md"), [0xff_u8, 0xfe, 0x00, 0x01]).unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        let status = svc.rescan(None).unwrap();
        let entry = status.sources.iter().find(|s| s.source_id == "s1").unwrap();
        assert_eq!(entry.failed_count, 2);

        // 落库串本身不得重复 reason 前缀。
        let conn = Connection::open(db::index_db_path(&base)).unwrap();
        let mut stmt = conn
            .prepare(
                "SELECT rel_path, error FROM documents
                 WHERE source_id='s1' AND status='failed'",
            )
            .unwrap();
        let rows: Vec<(String, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        assert_eq!(rows.len(), 2);
        for (rel, error) in &rows {
            assert!(
                !error.contains("too_large:too_large")
                    && !error.contains("corrupt:corrupt")
                    && !error.contains("unreadable:unreadable"),
                "{rel} 的 stored error 不应重复 reason 前缀：{error}"
            );
        }

        // 摘要：message 为纯细节，不含 reason 前缀。
        let reasons: Vec<&str> = entry.errors.iter().map(|e| e.reason.as_str()).collect();
        assert!(reasons.contains(&"too_large"));
        assert!(reasons.contains(&"corrupt"));
        for err in &entry.errors {
            assert!(
                !err.message.starts_with(&format!("{}:", err.reason)),
                "{} 的 message 不应含 reason 前缀：{}",
                err.reason,
                err.message
            );
            assert_ne!(err.message, err.reason);
        }
        let corrupt = entry
            .errors
            .iter()
            .find(|e| e.reason == "corrupt")
            .unwrap();
        assert_eq!(corrupt.message, "非 UTF-8 文本");
    }

    #[test]
    fn only_unsupported_skips_is_ready_with_aggregate() {
        let dir = temp_base("only_unsupported");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.doc"), b"doc").unwrap();
        fs::write(root.join("b.sfp"), b"sfp").unwrap();
        fs::write(root.join("d.html.bak"), b"<html><body>bak</body></html>").unwrap();
        fs::write(root.join("f.doc"), b"doc").unwrap();
        fs::write(root.join("noext"), b"x").unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        let status = svc.rescan(None).unwrap();
        let entry = status.sources.iter().find(|s| s.source_id == "s1").unwrap();
        // d.html.bak 本次起可索引（Html），故 indexed_count = 1。
        assert_eq!(entry.indexed_count, 1, "html.bak 应可索引");
        assert_eq!(entry.status, STATUS_READY, "仅 unsupported 跳过应为就绪");
        assert_eq!(entry.failed_count, 0);
        assert_eq!(entry.unsupported_count, 4);
        assert!(entry.errors.is_empty(), "errors 不含 unsupported");
        // count 降序、ext 升序；复合扩展名整体保留；无扩展名归一。
        let got: Vec<(String, i64)> = entry
            .unsupported_by_ext
            .iter()
            .map(|e| (e.ext.clone(), e.count))
            .collect();
        assert_eq!(
            got,
            vec![
                (".doc".to_string(), 2),
                ("(无扩展名)".to_string(), 1),
                (".sfp".to_string(), 1),
            ]
        );
    }

    #[test]
    fn error_summaries_capped_at_twenty_with_true_count() {
        let dir = temp_base("cap");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        // 真实失败夹具：超限文本（too_large），不用 unsupported。
        let big = vec![b'a'; (extract::MAX_TEXT_BYTES + 10) as usize];
        for i in 0..25 {
            fs::write(root.join(format!("f{i}.md")), &big).unwrap();
        }
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        let status = svc.rescan(None).unwrap();
        let entry = status.sources.iter().find(|s| s.source_id == "s1").unwrap();
        assert_eq!(entry.failed_count, 25, "失败计数须为真实总数");
        assert_eq!(entry.errors.len(), MAX_STATUS_ERRORS);
        assert_eq!(entry.unsupported_count, 0);
        assert!(entry.unsupported_by_ext.is_empty());
    }

    #[test]
    fn drop_source_purges_rows() {
        let dir = temp_base("drop");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "隐患").unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        svc.rescan(None).unwrap();
        svc.drop_source("s1").unwrap();
        // 配置源仍存在（未归档），status 显示 unindexed；索引行已清空。
        let status = svc.status(None).unwrap();
        let entry = status
            .sources
            .iter()
            .find(|s| s.source_id == "s1")
            .expect("配置源仍应出现在 status");
        assert_eq!(entry.status, STATUS_UNINDEXED);
        assert_eq!(entry.indexed_count, 0);
        let conn = Connection::open(db::index_db_path(&base)).unwrap();
        let docs: i64 = conn
            .query_row("SELECT count(*) FROM documents", [], |r| r.get(0))
            .unwrap();
        assert_eq!(docs, 0);
    }

    fn wait_until<F: Fn() -> bool>(mut f: F, timeout_ms: u64) -> bool {
        let start = std::time::Instant::now();
        while (start.elapsed().as_millis() as u64) < timeout_ms {
            if f() {
                return true;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        f()
    }

    #[test]
    fn startup_auto_rescan_indexes_existing_source() {
        let dir = temp_base("startup");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "隐患排查").unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        let ok = wait_until(
            || {
                svc.status(None)
                    .ok()
                    .and_then(|s| s.sources.into_iter().find(|e| e.source_id == "s1"))
                    .map(|e| e.indexed_count >= 1 && e.status == STATUS_READY)
                    .unwrap_or(false)
            },
            2000,
        );
        assert!(ok, "启动后应自动 rescan 现有源");
    }

    #[test]
    fn request_rescan_debounces_and_updates() {
        let dir = temp_base("debounce");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "隐患").unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        let ok = wait_until(
            || {
                svc.status(Some("s1".into()))
                    .ok()
                    .map(|s| s.sources.iter().any(|e| e.indexed_count >= 1))
                    .unwrap_or(false)
            },
            2000,
        );
        assert!(ok, "启动 rescan 应先索引 a.md");

        // 新增文件后请求 debounce rescan（多次快速请求不得报错）。
        fs::write(root.join("b.md"), "排查治理").unwrap();
        for _ in 0..5 {
            svc.request_rescan(Some("s1".into())).unwrap();
        }
        let ok = wait_until(
            || {
                svc.status(Some("s1".into()))
                    .ok()
                    .map(|s| {
                        s.sources
                            .iter()
                            .any(|e| e.indexed_count >= 2 && e.status == STATUS_READY)
                    })
                    .unwrap_or(false)
            },
            2000,
        );
        assert!(ok, "debounce rescan 应索引新增文件");
    }

    #[test]
    fn drop_source_purges_all_rows() {
        let dir = temp_base("drop_all");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "隐患排查").unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        svc.rescan(None).unwrap();
        svc.drop_source("s1").unwrap();

        let status = svc.status(None).unwrap();
        let entry = status
            .sources
            .iter()
            .find(|s| s.source_id == "s1")
            .expect("配置源仍应出现在 status");
        assert_eq!(entry.status, STATUS_UNINDEXED);
        assert_eq!(entry.indexed_count, 0);

        let conn = Connection::open(db::index_db_path(&base)).unwrap();
        for (table, column) in [
            ("documents", "source_id"),
            ("units", "doc_key"),
            ("chunks", "doc_key"),
            ("chunks_fts", "source_id"),
        ] {
            let sql = format!(
                "SELECT count(*) FROM {table} WHERE {column} = 's1' OR {column} LIKE 's1:%'"
            );
            let n: i64 = conn.query_row(&sql, [], |r| r.get(0)).unwrap();
            assert_eq!(n, 0, "{table} 残留 s1 行");
        }
        let state: i64 = conn
            .query_row("SELECT count(*) FROM sources_state WHERE id = 's1'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(state, 0, "sources_state 残留 s1 行");
    }

    #[test]
    fn status_includes_unindexed_and_archived_config_sources() {
        let dir = temp_base("status_merge");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "隐患").unwrap();
        let mut archived = make_source("s2", &root);
        archived.archived_at = Some("2026-12-20T00:00:00+00:00".into());
        let active = make_source("s1", &root);
        write_sources(&base, &[active, archived]);

        let svc = IndexService::start(base.clone()).unwrap();
        // 不触发任何 rescan：s1 无 state 行 → unindexed；s2 归档 → archived。
        let status = svc.status(None).unwrap();
        let s1 = status.sources.iter().find(|s| s.source_id == "s1").unwrap();
        assert_eq!(s1.status, STATUS_UNINDEXED);
        assert_eq!(s1.indexed_count, 0);
        assert_eq!(s1.failed_count, 0);
        assert_eq!(s1.last_synced_at, None);
        let s2 = status.sources.iter().find(|s| s.source_id == "s2").unwrap();
        assert_eq!(s2.status, STATUS_ARCHIVED);
        assert_eq!(s2.indexed_count, 0);
        assert!(s2.errors.is_empty());

        let err = svc.status(Some("nope".into())).unwrap_err();
        match err {
            IndexStatusError::UnknownSource(id) => assert_eq!(id, "nope"),
            other => panic!("应为 UnknownSource，实为 {other}"),
        }
    }

    #[test]
    fn rebuild_removes_rows_for_deleted_files() {
        let dir = temp_base("rebuild_purge");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "隐患").unwrap();
        fs::write(root.join("b.md"), "排查").unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        svc.rescan(None).unwrap();
        let conn = Connection::open(db::index_db_path(&base)).unwrap();
        let before: i64 = conn
            .query_row("SELECT count(*) FROM documents", [], |r| r.get(0))
            .unwrap();
        assert_eq!(before, 2);

        fs::remove_file(root.join("b.md")).unwrap();
        svc.rebuild(Some("s1".into())).unwrap();

        let status = svc.status(Some("s1".into())).unwrap();
        let entry = status.sources.iter().find(|s| s.source_id == "s1").unwrap();
        assert_eq!(entry.indexed_count, 1, "重建后只应剩 a.md");
        let docs: i64 = conn
            .query_row("SELECT count(*) FROM documents", [], |r| r.get(0))
            .unwrap();
        assert_eq!(docs, 1, "b.md 的 document 行应被清除");
        let b_rows: i64 = conn
            .query_row(
                "SELECT count(*) FROM documents WHERE rel_path = 'b.md'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(b_rows, 0);
        let b_units: i64 = conn
            .query_row(
                "SELECT count(*) FROM units WHERE doc_key = 's1:b.md'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(b_units, 0);
        let b_chunks: i64 = conn
            .query_row(
                "SELECT count(*) FROM chunks WHERE doc_key = 's1:b.md'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(b_chunks, 0);
        let b_fts: i64 = conn
            .query_row(
                "SELECT count(*) FROM chunks_fts WHERE doc_key = 's1:b.md'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(b_fts, 0);
    }

    #[test]
    fn failed_doc_retried_and_stays_failed_across_rescans() {
        let dir = temp_base("failed_retry");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "隐患").unwrap();
        let big = vec![b'a'; (extract::MAX_TEXT_BYTES + 10) as usize];
        fs::write(root.join("b.md"), big).unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        let first = svc.rescan(None).unwrap();
        let entry = first.sources.iter().find(|s| s.source_id == "s1").unwrap();
        assert_eq!(entry.failed_count, 1);
        assert_eq!(entry.indexed_count, 1);
        assert_eq!(entry.status, STATUS_PARTIAL_FAILED);

        // mtime / size 不变，二次 rescan 仍须重试 failed 文档并保持 failed。
        let second = svc.rescan(None).unwrap();
        let entry = second.sources.iter().find(|s| s.source_id == "s1").unwrap();
        assert_eq!(entry.failed_count, 1, "failed 文档不得被当作 unchanged");
        assert_eq!(entry.indexed_count, 1);
        assert_eq!(entry.status, STATUS_PARTIAL_FAILED);
        assert_eq!(entry.errors.len(), 1);
        assert_eq!(entry.errors[0].reason, "too_large");
    }

    #[test]
    fn unsupported_doc_retried_but_keeps_source_ready() {
        let dir = temp_base("unsupported_retry");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "隐患").unwrap();
        fs::write(root.join("b.doc"), b"doc").unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        let first = svc.rescan(None).unwrap();
        let entry = first.sources.iter().find(|s| s.source_id == "s1").unwrap();
        assert_eq!(entry.status, STATUS_READY, "仅 unsupported 跳过应为就绪");
        assert_eq!(entry.unsupported_count, 1);
        assert!(entry.errors.is_empty());

        // 二次 rescan 仍重试 unsupported 行（保留 failed 行），但状态保持 ready。
        let second = svc.rescan(None).unwrap();
        let entry = second.sources.iter().find(|s| s.source_id == "s1").unwrap();
        assert_eq!(entry.status, STATUS_READY);
        assert_eq!(entry.failed_count, 0);
        assert_eq!(entry.unsupported_count, 1);
        let conn = Connection::open(db::index_db_path(&base)).unwrap();
        let rows: i64 = conn
            .query_row(
                "SELECT count(*) FROM documents WHERE source_id='s1' AND status='failed'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(rows, 1, "unsupported 行须保留以便重试");
    }

    #[test]
    fn unit_ids_stable_across_reindex() {
        let dir = temp_base("unit_ids");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "隐患排查").unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        svc.rescan(None).unwrap();
        let conn = Connection::open(db::index_db_path(&base)).unwrap();
        let first: Vec<String> = {
            let mut stmt = conn.prepare("SELECT unit_id FROM units ORDER BY unit_id").unwrap();
            stmt.query_map([], |r| r.get(0)).unwrap().flatten().collect()
        };
        drop(conn);
        svc.rebuild(Some("s1".into())).unwrap();
        let conn = Connection::open(db::index_db_path(&base)).unwrap();
        let second: Vec<String> = {
            let mut stmt = conn.prepare("SELECT unit_id FROM units ORDER BY unit_id").unwrap();
            stmt.query_map([], |r| r.get(0)).unwrap().flatten().collect()
        };
        assert_eq!(first, second, "重建后 unit_id 须稳定");
        assert!(!first.is_empty());
    }

    #[test]
    fn fts_query_finds_indexed_chinese() {
        let dir = temp_base("fts");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "隐患排查治理制度").unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        svc.rescan(None).unwrap();
        let conn = Connection::open(db::index_db_path(&base)).unwrap();
        let phrase = cjk::to_fts_phrase("隐患");
        let hits: i64 = conn
            .query_row(
                "SELECT count(*) FROM chunks_fts WHERE chunks_fts MATCH ?1",
                [phrase],
                |r| r.get(0),
            )
            .unwrap();
        assert!(hits >= 1, "FTS 须命中已索引中文");
    }

    #[test]
    fn workspace_search_via_service_default_source_and_indexed_hit() {
        let dir = temp_base("ws_svc");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("隐患报告.md"), "# 隐患治理\n\n隐患排查治理制度。").unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        svc.rescan(None).unwrap();

        let hits = svc
            .workspace_search(search::WorkspaceSearchRequest {
                query: "隐患".into(),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(hits.len(), 1, "默认源应命中已索引文件");
        assert_eq!(hits[0].source_id, "s1");
        assert_eq!(hits[0].source_name, "s1 name");
        assert_eq!(hits[0].rel_path, "隐患报告.md");
        assert_eq!(hits[0].folder_path, "");
        assert!(hits[0].excerpt.contains("隐患"));
        assert!(hits[0].score > 0.0);

        let err = svc
            .workspace_search(search::WorkspaceSearchRequest {
                query: "隐患".into(),
                source_ids: Some((0..9).map(|i| format!("s{i}")).collect()),
                ..Default::default()
            })
            .unwrap_err();
        assert_eq!(err.kind, "source_validation");
    }

    #[test]
    fn status_returns_immediately_while_worker_is_busy_in_long_rescan() {
        let dir = temp_base("busy_status");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        // 足够多的小文件让 worker 的 run_sync 持续足够久（sha256 + extract + 逐文件事务）。
        for i in 0..400 {
            fs::write(root.join(format!("f{i:04}.md")), format!("隐患排查 {i}")).unwrap();
        }
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        // 入队一个长 rescan 并占用 worker；不回包，worker 随即卡在 run_sync。
        let rx = svc.enqueue(|reply| IndexCommand::Rescan {
            source_id: None,
            reply,
        });
        assert!(rx.is_ok());

        let started = std::time::Instant::now();
        let status = svc.status(None).unwrap();
        let elapsed = started.elapsed();
        assert!(
            elapsed < std::time::Duration::from_millis(500),
            "status 走只读连接须立即返回，实为 {elapsed:?}"
        );
        let entry = status
            .sources
            .iter()
            .find(|s| s.source_id == "s1")
            .expect("应有 s1 状态");
        // worker 正在长 rescan 中：只读连接看到的是 rescan 起始写入的 indexing
        // 行（或尚未写入时的 unindexed），但无论哪种都不得等待 worker 回包。
        assert!(entry.status == STATUS_INDEXING || entry.status == STATUS_UNINDEXED);
        assert_eq!(entry.indexed_count, 0);
    }

    #[test]
    fn status_falls_back_to_unindexed_when_index_db_has_no_schema() {
        let dir = temp_base("empty_db");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "隐患").unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        // 空库文件（无 schema）：只读打开后 sources_state 不存在。
        let db_path = db::index_db_path(&base);
        fs::create_dir_all(db_path.parent().unwrap()).unwrap();
        fs::write(&db_path, b"").unwrap();

        let svc = IndexService::start(base.clone()).unwrap();
        let status = svc.status(None).unwrap();
        let entry = status
            .sources
            .iter()
            .find(|s| s.source_id == "s1")
            .expect("应有 s1 状态");
        assert_eq!(entry.status, STATUS_UNINDEXED);
        assert_eq!(entry.indexed_count, 0);
        assert!(entry.errors.is_empty());
    }

    #[test]
    fn workspace_search_via_service_fallback_when_unindexed() {
        let dir = temp_base("ws_fallback");
        let base = dir.path().to_path_buf();
        let root = dir.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("隐患.md"), "隐患排查").unwrap();
        let source = make_source("s1", &root);
        write_sources(&base, &[source.clone()]);

        let svc = IndexService::start(base.clone()).unwrap();
        let hits = svc
            .workspace_search(search::WorkspaceSearchRequest {
                query: "隐患".into(),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(hits.len(), 1, "未索引源应走回退扫描");
        assert_eq!(hits[0].source_id, "s1");
        assert_eq!(hits[0].matched_in, "filename");
    }
}
