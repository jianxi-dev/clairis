//! Pending Suggestion 存储与状态（票 2.6 / design §D6）。
//!
//! 文件：`user-state/suggestions/<turnId>.json`（原子写 tmp+rename）；
//! 审计：`user-state/suggestions/audit.jsonl`（append-only）。绝不写 `index/`。

use std::io::Write;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::config::user_state_dir;
use crate::errors::AppError;

pub fn suggestions_dir(base: &Path) -> PathBuf {
    user_state_dir(base).join("suggestions")
}

fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn short_hash(text: &str) -> String {
    let mut h = Sha256::new();
    h.update(text.as_bytes());
    let d = h.finalize();
    d.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

fn valid_turn_id(id: &str) -> bool {
    crate::evidence::is_safe_slug(id) && id.len() <= 80
}

fn write_atomic(dir: &Path, name: &str, value: &Value) -> Result<(), AppError> {
    std::fs::create_dir_all(dir)?;
    let target = dir.join(name);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = dir.join(format!(
        "{}.{}.{}.tmp",
        name.trim_end_matches(".json"),
        std::process::id(),
        nanos
    ));
    let bytes = serde_json::to_vec(value).map_err(|e| AppError::Serialization {
        context: "suggestion".into(),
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

/// 向 append-only 审计日志追加一行事件（created / rejected / accepted / stale）。
pub fn append_audit(base: &Path, event: &Value) -> Result<(), AppError> {
    let dir = suggestions_dir(base);
    std::fs::create_dir_all(&dir)?;
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("audit.jsonl"))?;
    let mut line = serde_json::to_string(event).map_err(|e| AppError::Serialization {
        context: "suggestion_audit".into(),
        source: e,
    })?;
    line.push('\n');
    f.write_all(line.as_bytes())?;
    Ok(())
}

fn default_anchor(before: &str) -> Value {
    json!({
        "kind": "range",
        "from": 0,
        "to": before.len(),
        "headingPath": [],
        "beforeHash": short_hash(before),
    })
}

/// 创建一条建议：`handleId` 必须是当前 Markdown 文档的临时句柄；
/// 非 Markdown → `suggestion_markdown_only`（零写入）。同一 turn 同文档再次调用
/// 追加一个 hunk（batch）。
pub fn create_suggestion(base: &Path, args: &Value, turn_id: &str) -> Result<Value, AppError> {
    if !valid_turn_id(turn_id) {
        return Err(AppError::Validation {
            context: "suggestion_create".into(),
            message: format!("非法 turnId: {turn_id}"),
        });
    }
    let handle_id = args
        .get("handleId")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| AppError::Validation {
            context: "suggestion_create".into(),
            message: "缺少 handleId".into(),
        })?;
    let (doc_key, revision, _title) = crate::document_service::markdown_doc_meta(handle_id)?;
    let before = args
        .get("beforeText")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::Validation {
            context: "suggestion_create".into(),
            message: "缺少 beforeText".into(),
        })?
        .to_string();
    let after = args
        .get("afterText")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::Validation {
            context: "suggestion_create".into(),
            message: "缺少 afterText".into(),
        })?
        .to_string();
    let anchor = args
        .get("anchor")
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or_else(|| default_anchor(&before));
    let context_before = args
        .get("contextBefore")
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .take(100)
        .collect::<String>();
    let context_after = args
        .get("contextAfter")
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .take(100)
        .collect::<String>();
    let batch_id = args
        .get("batchId")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| format!("batch-{turn_id}"));

    let dir = suggestions_dir(base);
    let file = dir.join(format!("{turn_id}.json"));
    let existing = std::fs::read_to_string(&file)
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .filter(|v| v.get("docKey").and_then(Value::as_str) == Some(doc_key.as_str()));
    let created_at = now_iso();

    let mut record = if let Some(prev) = existing {
        prev
    } else {
        json!({
            "id": format!("sug-{turn_id}"),
            "turnId": turn_id,
            "docKey": doc_key,
            "panelId": args.get("panelId").and_then(Value::as_str).unwrap_or("main"),
            "tabId": args.get("tabId").and_then(Value::as_str).unwrap_or(""),
            "sourceId": "local-doc",
            "baseRevision": revision,
            "batchId": batch_id,
            "anchor": anchor,
            "contextBefore": context_before,
            "contextAfter": context_after,
            "beforeText": before,
            "afterText": after,
            "status": "pending",
            "createdAt": created_at,
            "decidedAt": null,
            "undoRecord": null,
            "hunks": [],
        })
    };
    if record.get("docKey").and_then(Value::as_str) != Some(doc_key.as_str()) {
        record["docKey"] = json!(doc_key);
    }
    let hunks_len = record
        .get("hunks")
        .and_then(Value::as_array)
        .map(|a| a.len())
        .unwrap_or(0);
    let hunk_id = format!("sug-{turn_id}-h{}", hunks_len + 1);
    let hunk = json!({
        "id": hunk_id,
        "anchor": anchor,
        "contextBefore": context_before,
        "contextAfter": context_after,
        "beforeText": before,
        "afterText": after,
        "status": "pending",
        "decidedAt": null,
        "undoRecord": null,
    });
    if hunks_len == 0 {
        record["anchor"] = anchor;
        record["contextBefore"] = hunk["contextBefore"].clone();
        record["contextAfter"] = hunk["contextAfter"].clone();
        record["beforeText"] = hunk["beforeText"].clone();
        record["afterText"] = hunk["afterText"].clone();
        record["status"] = json!("pending");
    }
    record
        .as_object_mut()
        .ok_or_else(|| AppError::Validation {
            context: "suggestion_create".into(),
            message: "建议记录不是对象".into(),
        })?
        .entry("hunks".to_string())
        .or_insert_with(|| json!([]))
        .as_array_mut()
        .ok_or_else(|| AppError::Validation {
            context: "suggestion_create".into(),
            message: "hunks 不是数组".into(),
        })?
        .push(hunk);
    write_atomic(&dir, &format!("{turn_id}.json"), &record)?;
    append_audit(
        base,
        &json!({
            "event": "created",
            "turnId": turn_id,
            "hunkId": hunk_id,
            "at": now_iso(),
        }),
    )?;
    Ok(record)
}

/// 列出所有建议（按 createdAt 倒序）；损坏文件跳过。
pub fn list_suggestions(base: &Path) -> Result<Vec<Value>, AppError> {
    let dir = suggestions_dir(base);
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
        if value.get("turnId").and_then(Value::as_str).is_none() {
            continue;
        }
        out.push(value);
    }
    out.sort_by(|a, b| {
        let ka = a.get("createdAt").and_then(Value::as_str).unwrap_or("");
        let kb = b.get("createdAt").and_then(Value::as_str).unwrap_or("");
        kb.cmp(ka)
    });
    Ok(out)
}

/// 拒绝：只改状态（+ decidedAt），绝不改文档；按 hunkId 可只拒绝某个 hunk。
pub fn reject_suggestion(
    base: &Path,
    turn_id: &str,
    hunk_id: Option<&str>,
) -> Result<Value, AppError> {
    if !valid_turn_id(turn_id) {
        return Err(AppError::Validation {
            context: "suggestion_reject".into(),
            message: format!("非法 turnId: {turn_id}"),
        });
    }
    let dir = suggestions_dir(base);
    let file = dir.join(format!("{turn_id}.json"));
    let text = std::fs::read_to_string(&file).map_err(|e| AppError::Validation {
        context: "suggestion_reject".into(),
        message: format!("建议不存在: {turn_id} ({e})"),
    })?;
    let mut record: Value = serde_json::from_str(&text).map_err(|e| AppError::Validation {
        context: "suggestion_reject".into(),
        message: format!("建议文件损坏: {e}"),
    })?;
    let now = now_iso();
    let mut rejected = 0usize;
    let mut total = 0usize;
    if let Some(hunks) = record.get_mut("hunks").and_then(Value::as_array_mut) {
        for h in hunks.iter_mut() {
            total += 1;
            let id_match = hunk_id
                .map(|want| h.get("id").and_then(Value::as_str) == Some(want))
                .unwrap_or(true);
            if id_match && h.get("status").and_then(Value::as_str) == Some("pending") {
                h["status"] = json!("rejected");
                h["decidedAt"] = json!(now);
                rejected += 1;
            }
        }
    }
    if hunk_id.is_none() || rejected > 0 {
        record["decidedAt"] = json!(now);
        if hunk_id.is_none() || (total > 0 && rejected == total) {
            record["status"] = json!("rejected");
        }
    }
    write_atomic(&dir, &format!("{turn_id}.json"), &record)?;
    append_audit(
        base,
        &json!({
            "event": "rejected",
            "turnId": turn_id,
            "hunkId": hunk_id.unwrap_or("*"),
            "at": now,
        }),
    )?;
    Ok(record)
}

/// 接受一条建议（可指定 hunk）：置 accepted/decidedAt/undoRecord，追加审计。
/// 只改用户状态文件，不改文档本身（文档由前端单次 CM6 事务应用）。
pub fn accept_suggestion(
    base: &Path,
    turn_id: &str,
    hunk_id: Option<&str>,
    undo_record: Option<Value>,
) -> Result<Value, AppError> {
    decide_suggestion(base, turn_id, hunk_id, "accepted", undo_record, None)
}

/// 标记建议过期（stale）：revision/anchor 校验不一致时调用，绝不覆盖用户编辑。
pub fn mark_stale(
    base: &Path,
    turn_id: &str,
    hunk_id: Option<&str>,
    reason: Option<&str>,
) -> Result<Value, AppError> {
    decide_suggestion(base, turn_id, hunk_id, "stale", None, reason)
}

fn decide_suggestion(
    base: &Path,
    turn_id: &str,
    hunk_id: Option<&str>,
    decision: &str,
    undo_record: Option<Value>,
    reason: Option<&str>,
) -> Result<Value, AppError> {
    if !valid_turn_id(turn_id) {
        return Err(AppError::Validation {
            context: "suggestion_decide".into(),
            message: format!("非法 turnId: {turn_id}"),
        });
    }
    let dir = suggestions_dir(base);
    let file = dir.join(format!("{turn_id}.json"));
    let text = std::fs::read_to_string(&file).map_err(|e| AppError::Validation {
        context: "suggestion_decide".into(),
        message: format!("建议不存在: {turn_id} ({e})"),
    })?;
    let mut record: Value = serde_json::from_str(&text).map_err(|e| AppError::Validation {
        context: "suggestion_decide".into(),
        message: format!("建议文件损坏: {e}"),
    })?;
    let now = now_iso();
    let mut changed = 0usize;
    let mut total = 0usize;
    if let Some(hunks) = record.get_mut("hunks").and_then(Value::as_array_mut) {
        for h in hunks.iter_mut() {
            total += 1;
            let id_match = hunk_id
                .map(|want| h.get("id").and_then(Value::as_str) == Some(want))
                .unwrap_or(true);
            if id_match && h.get("status").and_then(Value::as_str) == Some("pending") {
                h["status"] = json!(decision);
                h["decidedAt"] = json!(now);
                if let Some(u) = &undo_record {
                    h["undoRecord"] = u.clone();
                }
                if let Some(r) = reason {
                    h["staleReason"] = json!(r);
                }
                changed += 1;
            }
        }
    }
    if changed > 0 {
        record["decidedAt"] = json!(now);
        if let Some(u) = &undo_record {
            record["undoRecord"] = u.clone();
        }
        let hunks = record.get("hunks").and_then(Value::as_array);
        let all_accepted = hunks
            .map(|hs| !hs.is_empty() && hs.iter().all(|h| h.get("status").and_then(Value::as_str) == Some("accepted")))
            .unwrap_or(false);
        let all_stale = hunks
            .map(|hs| !hs.is_empty() && hs.iter().all(|h| h.get("status").and_then(Value::as_str) == Some("stale")))
            .unwrap_or(false);
        if all_accepted {
            record["status"] = json!("accepted");
        } else if all_stale {
            record["status"] = json!("stale");
        } else if hunk_id.is_none() || total <= 1 {
            record["status"] = json!(decision);
        }
    }
    write_atomic(&dir, &format!("{turn_id}.json"), &record)?;
    append_audit(
        base,
        &json!({
            "event": decision,
            "turnId": turn_id,
            "hunkId": hunk_id.unwrap_or("*"),
            "reason": reason,
            "at": now,
        }),
    )?;
    Ok(record)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document_service::{issue_handle, reset_registry_for_test};

    fn temp_base(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "biaoyue-suggestions-{tag}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn md_handle(dir: &Path) -> (crate::document_service::DocumentHandle, PathBuf) {
        reset_registry_for_test();
        let file = dir.join("doc.md");
        std::fs::write(&file, "# 标题\n\n这是正文。\n").unwrap();
        let handle = issue_handle(&file, None).unwrap();
        (handle, file)
    }

    #[test]
    fn create_writes_pending_suggestion_with_required_fields_and_no_index() {
        let _reg_test_guard = crate::document_service::registry_test_lock();
        let base = temp_base("create");
        let (handle, _file) = md_handle(&base);
        let rec = create_suggestion(
            &base,
            &json!({
                "handleId": handle.id,
                "beforeText": "这是正文。",
                "afterText": "这是修改后的正文。",
                "anchor": { "kind":"range", "from":4, "to":9, "headingPath":["标题"], "beforeHash":"abc" },
                "contextBefore": "前",
                "contextAfter": "后",
                "batchId": "b1",
            }),
            "turn-1",
        )
        .unwrap();
        assert_eq!(rec["status"], json!("pending"));
        assert_eq!(rec["docKey"].as_str().unwrap().starts_with("doc:"), true);
        for key in [
            "id", "docKey", "baseRevision", "anchor", "beforeText", "afterText", "status",
            "createdAt",
        ] {
            assert!(rec.get(key).is_some(), "缺字段 {key}");
        }
        let file = suggestions_dir(&base).join("turn-1.json");
        assert!(file.exists());
        assert!(!base.join("index").exists());
        assert!(!base.join("state").exists());
        assert!(suggestions_dir(&base).join("audit.jsonl").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn reject_changes_only_status_and_appends_audit() {
        let _reg_test_guard = crate::document_service::registry_test_lock();
        let base = temp_base("reject");
        let (handle, file) = md_handle(&base);
        let content_before = std::fs::read_to_string(&file).unwrap();
        create_suggestion(
            &base,
            &json!({ "handleId": handle.id, "beforeText": "这是正文。", "afterText": "改。" }),
            "turn-2",
        )
        .unwrap();
        let audit_before = std::fs::read_to_string(suggestions_dir(&base).join("audit.jsonl"))
            .unwrap()
            .lines()
            .count();
        let rec = reject_suggestion(&base, "turn-2", None).unwrap();
        assert_eq!(rec["status"], json!("rejected"));
        assert!(rec["decidedAt"].as_str().unwrap_or("").len() > 4);
        assert_eq!(rec["hunks"][0]["status"], json!("rejected"));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), content_before);
        let audit_after = std::fs::read_to_string(suggestions_dir(&base).join("audit.jsonl"))
            .unwrap()
            .lines()
            .count();
        assert_eq!(audit_after, audit_before + 1);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn batch_appends_second_hunk_and_list_returns_it() {
        let _reg_test_guard = crate::document_service::registry_test_lock();
        let base = temp_base("batch");
        let (handle, _file) = md_handle(&base);
        create_suggestion(
            &base,
            &json!({ "handleId": handle.id, "beforeText": "甲", "afterText": "乙", "batchId": "b" }),
            "turn-batch",
        )
        .unwrap();
        let rec = create_suggestion(
            &base,
            &json!({ "handleId": handle.id, "beforeText": "丙", "afterText": "丁", "batchId": "b" }),
            "turn-batch",
        )
        .unwrap();
        assert_eq!(rec["hunks"].as_array().unwrap().len(), 2);
        assert_eq!(rec["hunks"][1]["id"], json!("sug-turn-batch-h2"));
        let listed = list_suggestions(&base).unwrap();
        assert_eq!(listed.len(), 1);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn non_markdown_handle_rejected_with_suggestion_markdown_only_and_no_file() {
        let _reg_test_guard = crate::document_service::registry_test_lock();
        let base = temp_base("non-md");
        reset_registry_for_test();
        let file = base.join("doc.docx");
        std::fs::write(&file, b"PK\x03\x04not-a-real-docx").unwrap();
        let handle = issue_handle(&file, None).unwrap();
        let err = create_suggestion(
            &base,
            &json!({ "handleId": handle.id, "beforeText": "a", "afterText": "b" }),
            "turn-docx",
        )
        .unwrap_err();
        assert!(err.to_string().contains("suggestion_markdown_only"), "got {err}");
        assert!(!suggestions_dir(&base).join("turn-docx.json").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn invalid_turn_id_rejected() {
        let _reg_test_guard = crate::document_service::registry_test_lock();
        let base = temp_base("bad-turn");
        let (handle, _file) = md_handle(&base);
        let err = create_suggestion(
            &base,
            &json!({ "handleId": handle.id, "beforeText": "a", "afterText": "b" }),
            "../escape",
        )
        .unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }));
        assert!(!suggestions_dir(&base).join("..").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn accept_marks_accepted_with_undo_record_and_audit() {
        let _reg_test_guard = crate::document_service::registry_test_lock();
        let base = temp_base("accept");
        let (handle, _file) = md_handle(&base);
        create_suggestion(
            &base,
            &json!({ "handleId": handle.id, "beforeText": "这是正文。", "afterText": "改。", "panelId": "main", "tabId": "t1" }),
            "turn-acc",
        )
        .unwrap();
        let rec = accept_suggestion(
            &base,
            "turn-acc",
            None,
            Some(json!({ "from": 4, "to": 9, "beforeText": "这是正文。", "afterText": "改。" })),
        )
        .unwrap();
        assert_eq!(rec["status"], json!("accepted"));
        assert_eq!(rec["hunks"][0]["status"], json!("accepted"));
        assert!(rec["decidedAt"].as_str().is_some());
        assert_eq!(rec["hunks"][0]["undoRecord"]["beforeText"], json!("这是正文。"));
        assert_eq!(rec["panelId"], json!("main"));
        assert_eq!(rec["tabId"], json!("t1"));
        let audit = std::fs::read_to_string(suggestions_dir(&base).join("audit.jsonl")).unwrap();
        assert_eq!(audit.lines().count(), 2);
        assert!(audit.lines().nth(1).unwrap().contains("\"event\":\"accepted\""));
        assert!(!base.join("index").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn mark_stale_sets_stale_and_audit_reason() {
        let _reg_test_guard = crate::document_service::registry_test_lock();
        let base = temp_base("stale");
        let (handle, _file) = md_handle(&base);
        create_suggestion(
            &base,
            &json!({ "handleId": handle.id, "beforeText": "这是正文。", "afterText": "改。" }),
            "turn-stale",
        )
        .unwrap();
        let rec = mark_stale(&base, "turn-stale", None, Some("anchor_mismatch")).unwrap();
        assert_eq!(rec["status"], json!("stale"));
        assert_eq!(rec["hunks"][0]["status"], json!("stale"));
        assert_eq!(rec["hunks"][0]["staleReason"], json!("anchor_mismatch"));
        let audit = std::fs::read_to_string(suggestions_dir(&base).join("audit.jsonl")).unwrap();
        assert!(audit.contains("\"event\":\"stale\""));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn batch_accept_second_hunk_keeps_first_pending() {
        let _reg_test_guard = crate::document_service::registry_test_lock();
        let base = temp_base("batch-accept");
        let (handle, _file) = md_handle(&base);
        create_suggestion(&base, &json!({ "handleId": handle.id, "beforeText": "甲", "afterText": "乙" }), "turn-b").unwrap();
        create_suggestion(&base, &json!({ "handleId": handle.id, "beforeText": "丙", "afterText": "丁" }), "turn-b").unwrap();
        let rec = accept_suggestion(&base, "turn-b", Some("sug-turn-b-h2"), None).unwrap();
        assert_eq!(rec["hunks"][0]["status"], json!("pending"));
        assert_eq!(rec["hunks"][1]["status"], json!("accepted"));
        assert_eq!(rec["status"], json!("pending"));
        let audit = std::fs::read_to_string(suggestions_dir(&base).join("audit.jsonl")).unwrap();
        assert_eq!(audit.lines().count(), 3);
        let _ = std::fs::remove_dir_all(&base);
    }
}
