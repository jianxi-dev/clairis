//! 索引库打开 / 校验 / schema v1 / 损坏原子替换（design D7）。

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::Connection;

pub const INDEX_SCHEMA_VERSION: i64 = 1;
pub const DB_FILE_NAME: &str = "index.sqlite";
const BUSY_TIMEOUT_MS: i64 = 5000;

pub struct OpenedIndex {
    pub conn: Connection,
    pub path: PathBuf,
    pub rebuilt: bool,
}

#[derive(Debug)]
pub enum OpenError {
    Io(std::io::Error),
    Sqlite(String),
}

impl std::fmt::Display for OpenError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            OpenError::Io(e) => write!(f, "索引 IO 失败：{e}"),
            OpenError::Sqlite(m) => write!(f, "索引库校验失败：{m}"),
        }
    }
}

pub fn index_db_path(base: &Path) -> PathBuf {
    crate::config::derived_index_dir(base).join(DB_FILE_NAME)
}

/// 打开索引库：校验 `user_version` / `integrity_check` / schema；任何不符
/// 都在同目录建临时新库并原子替换旧库（含旧 `-wal` / `-shm`），绝不在旧库
/// 上做高风险 DDL。
pub fn open_or_rebuild(path: &Path) -> Result<OpenedIndex, OpenError> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(OpenError::Io)?;
    }

    if path.exists() {
        match validate_existing(path) {
            Ok(()) => {
                let conn = open_connection(path)?;
                return Ok(OpenedIndex {
                    conn,
                    path: path.to_path_buf(),
                    rebuilt: false,
                });
            }
            Err(reason) => {
                tracing::warn!(path = %path.display(), reason = %reason, "索引库不可用，重建");
                return rebuild_at(path);
            }
        }
    }

    let conn = open_connection(path)?;
    init_schema(&conn).map_err(|e| OpenError::Sqlite(e.to_string()))?;
    Ok(OpenedIndex {
        conn,
        path: path.to_path_buf(),
        rebuilt: false,
    })
}

fn validate_existing(path: &Path) -> Result<(), String> {
    let conn = open_connection(path).map_err(|e| e.to_string())?;
    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|e| e.to_string())?;
    if version != INDEX_SCHEMA_VERSION {
        return Err(format!(
            "user_version 不符：期望 {INDEX_SCHEMA_VERSION}，实为 {version}"
        ));
    }
    let integrity: String = conn
        .query_row("PRAGMA integrity_check", [], |row| row.get(0))
        .map_err(|e| e.to_string())?;
    if integrity != "ok" {
        return Err(format!("integrity_check 失败：{integrity}"));
    }
    let tables = table_count(&conn)?;
    if tables < 5 {
        return Err(format!("schema 表数不足：{tables}"));
    }
    Ok(())
}

fn table_count(conn: &Connection) -> Result<i64, String> {
    conn.query_row(
        "SELECT count(*) FROM sqlite_master WHERE type IN ('table','view')",
        [],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())
}

fn open_connection(path: &Path) -> Result<Connection, OpenError> {
    let conn = Connection::open(path).map_err(|e| OpenError::Sqlite(e.to_string()))?;
    conn.busy_timeout(std::time::Duration::from_millis(BUSY_TIMEOUT_MS as u64))
        .map_err(|e| OpenError::Sqlite(e.to_string()))?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA synchronous=NORMAL;
         PRAGMA foreign_keys=ON;",
    )
    .map_err(|e| OpenError::Sqlite(e.to_string()))?;
    Ok(conn)
}

/// 建临时新库 → 初始化 schema → 原子替换旧库，并清理旧 `-wal` / `-shm`。
fn rebuild_at(path: &Path) -> Result<OpenedIndex, OpenError> {
    let dir = path.parent().ok_or_else(|| {
        OpenError::Io(std::io::Error::other("index path has no parent"))
    })?;
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    let tmp = dir.join(format!(
        ".{DB_FILE_NAME}.rebuild-{}-{nanos}",
        std::process::id()
    ));

    let result = (|| -> Result<(), OpenError> {
        let _ = fs::remove_file(&tmp);
        let conn = open_connection(&tmp)?;
        init_schema(&conn)?;
        drop(conn);
        if path.exists() {
            fs::rename(path, dir.join(format!(
                ".{DB_FILE_NAME}.old-{}-{nanos}",
                std::process::id()
            )))
            .map_err(OpenError::Io)?;
        }
        fs::rename(&tmp, path).map_err(OpenError::Io)?;
        let _ = fs::remove_file(dir.join(format!(
            ".{DB_FILE_NAME}.old-{}-{nanos}",
            std::process::id()
        )));
        let stem = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("index.sqlite");
        let _ = fs::remove_file(dir.join(format!("{stem}-wal")));
        let _ = fs::remove_file(dir.join(format!("{stem}-shm")));
        Ok(())
    })();

    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }

    let conn = open_connection(path)?;
    Ok(OpenedIndex {
        conn,
        path: path.to_path_buf(),
        rebuilt: true,
    })
}

pub fn init_schema(conn: &Connection) -> Result<(), OpenError> {
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS sources_state (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            status TEXT NOT NULL,
            last_synced_at TEXT,
            indexed_count INTEGER NOT NULL DEFAULT 0,
            failed_count INTEGER NOT NULL DEFAULT 0,
            pending_count INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS documents (
            doc_key TEXT PRIMARY KEY,
            source_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            rel_path TEXT NOT NULL,
            revision_sha256 TEXT NOT NULL,
            mtime INTEGER NOT NULL,
            size INTEGER NOT NULL,
            status TEXT NOT NULL,
            error TEXT,
            indexed_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_documents_source ON documents(source_id);
        CREATE TABLE IF NOT EXISTS units (
            unit_id TEXT PRIMARY KEY,
            doc_key TEXT NOT NULL,
            kind TEXT NOT NULL,
            anchor TEXT,
            parent_id TEXT,
            heading_path TEXT,
            text TEXT NOT NULL,
            order_index INTEGER NOT NULL,
            char_start INTEGER NOT NULL,
            char_end INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_units_doc ON units(doc_key);
        CREATE TABLE IF NOT EXISTS chunks (
            id INTEGER PRIMARY KEY,
            doc_key TEXT NOT NULL,
            unit_id TEXT,
            heading_path TEXT,
            table_header TEXT,
            text TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(doc_key);
        CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
            title,
            path,
            body,
            doc_key UNINDEXED,
            source_id UNINDEXED,
            chunk_id UNINDEXED,
            tokenize='unicode61'
        );
        PRAGMA user_version = 1;
        "#,
    )
    .map_err(|e| OpenError::Sqlite(e.to_string()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_path(tag: &str) -> PathBuf {
        let dir = tempfile::Builder::new()
            .prefix(&format!("biaoyue_index_db_{tag}_"))
            .tempdir()
            .unwrap();
        dir.keep().join(DB_FILE_NAME)
    }

    #[test]
    fn open_creates_wal_and_user_version() {
        let path = temp_path("open");
        let opened = open_or_rebuild(&path).unwrap();
        assert!(!opened.rebuilt);
        let journal: String = opened
            .conn
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .unwrap();
        assert_eq!(journal.to_ascii_lowercase(), "wal");
        let version: i64 = opened
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, INDEX_SCHEMA_VERSION);
        assert!(path.exists());
    }

    #[test]
    fn schema_has_at_least_five_tables() {
        let path = temp_path("schema");
        let opened = open_or_rebuild(&path).unwrap();
        assert!(table_count(&opened.conn).unwrap() >= 5);
        let fts: i64 = opened
            .conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE name='chunks_fts'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(fts, 1, "FTS5 虚拟表须存在");
    }

    #[test]
    fn corrupt_db_is_replaced_atomically() {
        let path = temp_path("corrupt");
        let dir = path.parent().unwrap().to_path_buf();
        fs::write(&path, b"not a sqlite database at all").unwrap();
        fs::write(dir.join("index.sqlite-wal"), b"stale").unwrap();
        fs::write(dir.join("index.sqlite-shm"), b"stale").unwrap();

        let opened = open_or_rebuild(&path).unwrap();
        assert!(opened.rebuilt);
        let integrity: String = opened
            .conn
            .query_row("PRAGMA integrity_check", [], |r| r.get(0))
            .unwrap();
        assert_eq!(integrity, "ok");
        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.contains(".old-") || n.contains(".rebuild-"))
            .collect();
        assert!(leftovers.is_empty(), "临时/旧库文件应清理：{leftovers:?}");
        // 旧 WAL/SHM 内容（"stale"）不得残留；新连接可能重建空 WAL。
        for suffix in ["-wal", "-shm"] {
            let p = dir.join(format!("index.sqlite{suffix}"));
            if let Ok(bytes) = fs::read(&p) {
                assert_ne!(bytes, b"stale", "旧 {suffix} 内容不得残留");
            }
        }
    }

    #[test]
    fn version_mismatch_triggers_rebuild() {
        let path = temp_path("version");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch("PRAGMA user_version = 7;").unwrap();
        }
        let opened = open_or_rebuild(&path).unwrap();
        assert!(opened.rebuilt);
        let version: i64 = opened
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, INDEX_SCHEMA_VERSION);
    }
}
