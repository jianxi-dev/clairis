use serde_json::Value;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::config::user_state_dir;
use crate::errors::AppError;

fn is_safe_session_id(id: &str) -> bool {
    !id.is_empty()
        && id != "."
        && id != ".."
        && !id.contains('/')
        && !id.contains('\\')
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
}

fn sessions_dir(base: &Path) -> PathBuf {
    user_state_dir(base).join("sessions")
}

fn app_config_base(app: &AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
}

fn validate_session(value: &Value) -> Result<(), AppError> {
    let id = value
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::Validation {
            context: "sessions_save".into(),
            message: "缺少 id".into(),
        })?;
    if !is_safe_session_id(id) {
        return Err(AppError::Validation {
            context: "sessions_save".into(),
            message: format!("非法会话 id: {id}"),
        });
    }
    for key in ["title", "createdAt", "updatedAt"] {
        if !value.get(key).map(Value::is_string).unwrap_or(false) {
            return Err(AppError::Validation {
                context: "sessions_save".into(),
                message: format!("缺少字符串字段 {key}"),
            });
        }
    }
    if !value.get("messages").map(Value::is_array).unwrap_or(false) {
        return Err(AppError::Validation {
            context: "sessions_save".into(),
            message: "messages 必须是数组".into(),
        });
    }
    Ok(())
}

/// 列出已保存的会话，按 updatedAt 倒序；损坏 / 非 JSON / 非对象文件跳过。
fn list_sessions_in(base: &Path) -> Result<Vec<Value>, AppError> {
    let dir = sessions_dir(base);
    let mut out = Vec::new();
    let entries = match std::fs::read_dir(&dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(out),
        Err(e) => return Err(e.into()),
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        let Ok(value) = serde_json::from_str::<Value>(&text) else {
            continue;
        };
        if !value.is_object() {
            continue;
        }
        out.push(value);
    }
    out.sort_by(|a, b| {
        let ka = a.get("updatedAt").and_then(Value::as_str).unwrap_or("");
        let kb = b.get("updatedAt").and_then(Value::as_str).unwrap_or("");
        kb.cmp(ka)
    });
    Ok(out)
}

/// 原子保存单个会话到 `user-state/sessions/<id>.json`。
fn save_session_in(base: &Path, session: &Value) -> Result<(), AppError> {
    validate_session(session)?;
    let id = session.get("id").and_then(Value::as_str).unwrap_or("");
    let dir = sessions_dir(base);
    std::fs::create_dir_all(&dir)?;
    let target = dir.join(format!("{id}.json"));
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = dir.join(format!("{id}.{}.{}.tmp", std::process::id(), nanos));
    let bytes = serde_json::to_vec(session).map_err(|e| AppError::Serialization {
        context: "sessions_save".into(),
        source: e,
    })?;
    if let Err(e) = std::fs::write(&tmp, bytes) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e.into());
    }
    if let Err(e) = std::fs::rename(&tmp, &target) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e.into());
    }
    Ok(())
}

/// 删除单个会话文件；不存在为幂等 no-op。
fn delete_session_in(base: &Path, id: &str) -> Result<(), AppError> {
    if !is_safe_session_id(id) {
        return Err(AppError::Validation {
            context: "sessions_delete".into(),
            message: format!("非法会话 id: {id}"),
        });
    }
    let target = sessions_dir(base).join(format!("{id}.json"));
    match std::fs::remove_file(&target) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.into()),
    }
}

/// 列出已保存的会话，按 updatedAt 倒序；损坏 / 非 JSON 文件跳过。
#[tauri::command]
pub async fn sessions_list(app: AppHandle) -> Result<Vec<Value>, AppError> {
    list_sessions_in(&app_config_base(&app))
}

/// 原子保存单个会话到 `user-state/sessions/<id>.json`。
#[tauri::command]
pub async fn sessions_save(app: AppHandle, session: Value) -> Result<(), AppError> {
    save_session_in(&app_config_base(&app), &session)
}

/// 删除单个会话文件；不存在为幂等 no-op。
#[tauri::command]
pub async fn sessions_delete(app: AppHandle, id: String) -> Result<(), AppError> {
    delete_session_in(&app_config_base(&app), &id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_base(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "biaoyue-sessions-{tag}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sample_at(id: &str, updated_at: &str) -> Value {
        json!({
            "id": id,
            "title": "新对话",
            "createdAt": "2026-01-01T00:00:00.000Z",
            "updatedAt": updated_at,
            "messages": [{"id": "m1", "role": "user", "content": "hi"}]
        })
    }

    fn sample(id: &str) -> Value {
        sample_at(id, "2026-01-02T00:00:00.000Z")
    }

    fn dir_names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn save_list_delete_roundtrip() {
        let base = temp_base("roundtrip");
        assert!(list_sessions_in(&base).unwrap().is_empty());

        save_session_in(&base, &sample_at("older", "2026-01-01T00:00:00.000Z")).unwrap();
        save_session_in(&base, &sample_at("newer", "2026-01-03T00:00:00.000Z")).unwrap();

        let listed = list_sessions_in(&base).unwrap();
        let ids: Vec<&str> = listed
            .iter()
            .filter_map(|v| v.get("id").and_then(Value::as_str))
            .collect();
        assert_eq!(ids, vec!["newer", "older"]);

        delete_session_in(&base, "newer").unwrap();
        delete_session_in(&base, "newer").unwrap();
        let listed = list_sessions_in(&base).unwrap();
        let ids: Vec<&str> = listed
            .iter()
            .filter_map(|v| v.get("id").and_then(Value::as_str))
            .collect();
        assert_eq!(ids, vec!["older"]);
        assert!(!sessions_dir(&base).join("newer.json").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn invalid_ids_rejected_without_file_change() {
        let base = temp_base("invalid");
        save_session_in(&base, &sample("keep")).unwrap();
        let before = dir_names(&sessions_dir(&base));

        for bad in ["", ".", "..", "a/b", "a\\b", "../evil", "有空格"] {
            let bad_session = sample(bad);
            let save_err = save_session_in(&base, &bad_session).unwrap_err();
            assert!(
                matches!(save_err, AppError::Validation { .. }),
                "save 应拒绝非法 id: {bad:?}"
            );
            let delete_err = delete_session_in(&base, bad).unwrap_err();
            assert!(
                matches!(delete_err, AppError::Validation { .. }),
                "delete 应拒绝非法 id: {bad:?}"
            );
        }
        assert_eq!(before, dir_names(&sessions_dir(&base)));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn corrupt_json_skipped_on_list() {
        let base = temp_base("corrupt");
        let dir = sessions_dir(&base);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("bad.json"), b"{ not json").unwrap();
        std::fs::write(dir.join("scalar.json"), b"\"hello\"").unwrap();
        std::fs::write(dir.join("ignored.txt"), b"{}").unwrap();
        std::fs::write(
            dir.join("good.json"),
            serde_json::to_vec(&sample("good")).unwrap(),
        )
        .unwrap();

        let listed = list_sessions_in(&base).unwrap();
        let ids: Vec<&str> = listed
            .iter()
            .filter_map(|v| v.get("id").and_then(Value::as_str))
            .collect();
        assert_eq!(ids, vec!["good"]);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn atomic_write_leaves_no_temp_file() {
        let base = temp_base("atomic");
        let session = sample("atomic");
        save_session_in(&base, &session).unwrap();

        let names = dir_names(&sessions_dir(&base));
        assert_eq!(names, vec!["atomic.json".to_string()]);
        assert!(
            names.iter().all(|n| !n.ends_with(".tmp")),
            "残留临时文件: {names:?}"
        );
        let stored: Value = serde_json::from_slice(
            &std::fs::read(sessions_dir(&base).join("atomic.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(stored, session);
        let _ = std::fs::remove_dir_all(&base);
    }
}
