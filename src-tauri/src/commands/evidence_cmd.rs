//! 证据卡用户状态命令（票 2.4 / design §D9）。
//!
//! 证据卡落 `user-state/evidence/<evidenceId>.json`，原子写（tmp + rename）。
//! 绝不写 `index/` / `index.sqlite` / `state/state.json`。标识校验为
//! `ev-` + `[A-Za-z0-9._-]+`，拒绝路径穿越。

use serde_json::Value;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::config::user_state_dir;
use crate::errors::AppError;
use crate::evidence::{
    is_safe_slug, is_valid_evidence_id, truncate_utf8, UnitKind, MAX_EVIDENCE_UNIT_BYTES,
};

fn evidence_dir(base: &Path) -> PathBuf {
    user_state_dir(base).join("evidence")
}

fn app_config_base(app: &AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
}

/// 校验并规范化证据卡：`evidenceId` 合法、`unitKind` 属于闭集、
/// 必填字段齐备；补齐 `capturedAt` / 顶层 `revision`（跟随 `sourceRef.revision`）、
/// `score` 钳制、`gaps` 字符串数组，单证据 text 按 8KB 预算截断。
fn normalize_card(value: &Value) -> Result<(String, Value), AppError> {
    let obj = value
        .as_object()
        .ok_or_else(|| AppError::Validation {
            context: "evidence_save".into(),
            message: "证据卡必须是 JSON 对象".into(),
        })?;
    let id = obj
        .get("evidenceId")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::Validation {
            context: "evidence_save".into(),
            message: "缺少 evidenceId".into(),
        })?;
    if !is_valid_evidence_id(id) || !is_safe_slug(id) {
        return Err(AppError::Validation {
            context: "evidence_save".into(),
            message: format!("非法证据 id: {id}"),
        });
    }
    let source_ref = obj
        .get("sourceRef")
        .and_then(Value::as_object)
        .ok_or_else(|| AppError::Validation {
            context: "evidence_save".into(),
            message: "缺少 sourceRef 对象".into(),
        })?;
    let unit_kind = obj
        .get("unitKind")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::Validation {
            context: "evidence_save".into(),
            message: "缺少字符串字段 unitKind".into(),
        })?;
    if UnitKind::parse_str(unit_kind).is_none() {
        return Err(AppError::Validation {
            context: "evidence_save".into(),
            message: format!("非法 unitKind: {unit_kind}"),
        });
    }
    let text = obj
        .get("text")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::Validation {
            context: "evidence_save".into(),
            message: "缺少字符串字段 text".into(),
        })?;
    let revision = source_ref
        .get("revision")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::Validation {
            context: "evidence_save".into(),
            message: "sourceRef 缺少字符串字段 revision".into(),
        })?;
    let captured_at = obj
        .get("capturedAt")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            source_ref
                .get("capturedAt")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
        })
        .map(str::to_string)
        .unwrap_or_else(|| {
            chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
        });
    let score = match obj.get("score") {
        Some(Value::Number(n)) => {
            let v = n.as_f64().unwrap_or(1.0);
            if v.is_nan() {
                0.0
            } else {
                v.clamp(0.0, 1.0)
            }
        }
        None => 1.0,
        Some(_) => {
            return Err(AppError::Validation {
                context: "evidence_save".into(),
                message: "score 必须是数字".into(),
            })
        }
    };
    let mut gaps: Vec<Value> = match obj.get("gaps") {
        Some(Value::Array(items)) => {
            if !items.iter().all(Value::is_string) {
                return Err(AppError::Validation {
                    context: "evidence_save".into(),
                    message: "gaps 必须是字符串数组".into(),
                });
            }
            items.clone()
        }
        None => Vec::new(),
        Some(_) => {
            return Err(AppError::Validation {
                context: "evidence_save".into(),
                message: "gaps 必须是字符串数组".into(),
            })
        }
    };
    let (text, text_truncated) = truncate_utf8(text, MAX_EVIDENCE_UNIT_BYTES);
    if text_truncated {
        gaps.push(Value::String(format!(
            "truncated: text 超过 {} 字节，已按 UTF-8 边界截断",
            MAX_EVIDENCE_UNIT_BYTES
        )));
    }
    let extraction = match obj.get("extraction") {
        None => None,
        Some(Value::String(s)) if s == "selection" || s == "page" => {
            Some(Value::String(s.clone()))
        }
        Some(_) => {
            return Err(AppError::Validation {
                context: "evidence_save".into(),
                message: "extraction 必须是 \"selection\" 或 \"page\"".into(),
            })
        }
    };
    let url = match obj.get("url") {
        None => None,
        Some(Value::String(s)) => {
            let parsed = url::Url::parse(s).map_err(|_| AppError::Validation {
                context: "evidence_save".into(),
                message: format!("非法 url: {s}"),
            })?;
            if parsed.scheme() != "http" && parsed.scheme() != "https" {
                return Err(AppError::Validation {
                    context: "evidence_save".into(),
                    message: format!("url 必须是 http(s): {s}"),
                });
            }
            Some(Value::String(s.clone()))
        }
        Some(_) => {
            return Err(AppError::Validation {
                context: "evidence_save".into(),
                message: "url 必须是字符串".into(),
            })
        }
    };
    let mut out = obj.clone();
    out.insert("evidenceId".into(), Value::String(id.to_string()));
    out.insert("sourceRef".into(), Value::Object(source_ref.clone()));
    out.insert("unitKind".into(), Value::String(unit_kind.to_string()));
    out.insert("text".into(), Value::String(text));
    out.insert("score".into(), serde_json::json!(score));
    out.insert("gaps".into(), Value::Array(gaps));
    out.insert("capturedAt".into(), Value::String(captured_at));
    out.insert("revision".into(), Value::String(revision.to_string()));
    if let Some(v) = extraction {
        out.insert("extraction".into(), v);
    }
    if let Some(v) = url {
        out.insert("url".into(), v);
    }
    Ok((id.to_string(), Value::Object(out)))
}

fn is_stored_card(value: &Value) -> bool {
    let Some(obj) = value.as_object() else {
        return false;
    };
    let Some(id) = obj.get("evidenceId").and_then(Value::as_str) else {
        return false;
    };
    if !is_valid_evidence_id(id) || !is_safe_slug(id) {
        return false;
    }
    if !obj.get("sourceRef").map(Value::is_object).unwrap_or(false) {
        return false;
    }
    let Some(kind) = obj.get("unitKind").and_then(Value::as_str) else {
        return false;
    };
    UnitKind::parse_str(kind).is_some() && obj.get("text").map(Value::is_string).unwrap_or(false)
}

/// 列出证据卡，按 capturedAt 倒序；损坏 / 非 JSON / 非对象文件跳过。
fn list_evidence_in(base: &Path) -> Result<Vec<Value>, AppError> {
    let dir = evidence_dir(base);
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
        if !is_stored_card(&value) {
            continue;
        }
        out.push(value);
    }
    out.sort_by(|a, b| {
        let ka = a.get("capturedAt").and_then(Value::as_str).unwrap_or("");
        let kb = b.get("capturedAt").and_then(Value::as_str).unwrap_or("");
        kb.cmp(ka)
    });
    Ok(out)
}

/// 原子保存证据卡到 `user-state/evidence/<id>.json`。
fn save_evidence_in(base: &Path, card: &Value) -> Result<Value, AppError> {
    let (id, normalized) = normalize_card(card)?;
    let dir = evidence_dir(base);
    std::fs::create_dir_all(&dir)?;
    let target = dir.join(format!("{id}.json"));
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = dir.join(format!("{id}.{}.{}.tmp", std::process::id(), nanos));
    let bytes = serde_json::to_vec(&normalized).map_err(|e| AppError::Serialization {
        context: "evidence_save".into(),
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
    Ok(normalized)
}

/// 删除证据卡；不存在为幂等 no-op。
fn delete_evidence_in(base: &Path, id: &str) -> Result<(), AppError> {
    if !is_valid_evidence_id(id) || !is_safe_slug(id) {
        return Err(AppError::Validation {
            context: "evidence_delete".into(),
            message: format!("非法证据 id: {id}"),
        });
    }
    let target = evidence_dir(base).join(format!("{id}.json"));
    match std::fs::remove_file(&target) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.into()),
    }
}

/// 列出证据卡（按 capturedAt 倒序）。
#[tauri::command]
pub async fn evidence_list(app: AppHandle) -> Result<Vec<Value>, AppError> {
    list_evidence_in(&app_config_base(&app))
}

/// 保存证据卡到 `user-state/evidence/<evidenceId>.json`。
#[tauri::command]
pub async fn evidence_save(app: AppHandle, unit: Value) -> Result<Value, AppError> {
    save_evidence_in(&app_config_base(&app), &unit)
}

/// 删除证据卡；不存在为幂等 no-op。
#[tauri::command]
pub async fn evidence_delete(app: AppHandle, id: String) -> Result<(), AppError> {
    delete_evidence_in(&app_config_base(&app), &id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_base(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "biaoyue-evidence-{tag}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn card(id: &str) -> Value {
        json!({
            "evidenceId": id,
            "sourceRef": {
                "sourceId": "local-doc",
                "docKey": "doc:/tmp/a.md",
                "kind": "markdown",
                "title": "甲笔记",
                "locator": {},
                "quote": "摘录",
                "revision": "r1",
                "capturedAt": "2026-01-01T00:00:00.000Z"
            },
            "unitKind": "paragraph",
            "text": "证据正文",
            "score": 1.0,
            "gaps": [],
            "capturedAt": "2026-01-01T00:00:00.000Z",
            "revision": "r1"
        })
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
    fn 保存落盘含_source_ref_text_revision_且无临时文件() {
        let base = temp_base("save");
        let saved = save_evidence_in(&base, &card("ev-1")).unwrap();
        assert_eq!(saved["evidenceId"], "ev-1");
        let path = evidence_dir(&base).join("ev-1.json");
        assert!(path.exists());
        let names = dir_names(&evidence_dir(&base));
        assert_eq!(names, vec!["ev-1.json".to_string()]);
        assert!(names.iter().all(|n| !n.ends_with(".tmp")));
        let stored: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert!(stored.get("sourceRef").is_some());
        assert_eq!(stored["text"], "证据正文");
        assert_eq!(stored["revision"], "r1");
        assert_eq!(stored["sourceRef"]["revision"], "r1");
        // 绝不写 index / state
        assert!(!base.join("index").exists());
        assert!(!base.join("state").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 列表倒序_删除幂等() {
        let base = temp_base("list");
        let mut older = card("ev-older");
        older["capturedAt"] = json!("2026-01-01T00:00:00.000Z");
        let mut newer = card("ev-newer");
        newer["capturedAt"] = json!("2026-01-03T00:00:00.000Z");
        save_evidence_in(&base, &older).unwrap();
        save_evidence_in(&base, &newer).unwrap();

        let listed = list_evidence_in(&base).unwrap();
        let ids: Vec<&str> = listed
            .iter()
            .filter_map(|v| v.get("evidenceId").and_then(Value::as_str))
            .collect();
        assert_eq!(ids, vec!["ev-newer", "ev-older"]);

        delete_evidence_in(&base, "ev-newer").unwrap();
        delete_evidence_in(&base, "ev-newer").unwrap();
        let listed = list_evidence_in(&base).unwrap();
        let ids: Vec<&str> = listed
            .iter()
            .filter_map(|v| v.get("evidenceId").and_then(Value::as_str))
            .collect();
        assert_eq!(ids, vec!["ev-older"]);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 非法_id拒绝且文件不变() {
        let base = temp_base("invalid");
        save_evidence_in(&base, &card("ev-keep")).unwrap();
        let before = dir_names(&evidence_dir(&base));
        for bad in ["", ".", "..", "ev-a/b", "ev-a\\b", "ev-../evil", "ev-有空格", "EV-1", "ev-"] {
            let mut bad_card = card(bad);
            bad_card["evidenceId"] = json!(bad);
            let err = save_evidence_in(&base, &bad_card).unwrap_err();
            assert!(
                matches!(err, AppError::Validation { .. }),
                "save 应拒绝非法 id: {bad:?}"
            );
            let err = delete_evidence_in(&base, bad).unwrap_err();
            assert!(
                matches!(err, AppError::Validation { .. }),
                "delete 应拒绝非法 id: {bad:?}"
            );
        }
        assert_eq!(before, dir_names(&evidence_dir(&base)));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 损坏_json跳过() {
        let base = temp_base("corrupt");
        let dir = evidence_dir(&base);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("bad.json"), b"{ not json").unwrap();
        std::fs::write(dir.join("scalar.json"), b"\"hello\"").unwrap();
        std::fs::write(dir.join("ignored.txt"), b"{}").unwrap();
        std::fs::write(dir.join("missing.json"), b"{\"evidenceId\":\"ev-x\"}").unwrap();
        std::fs::write(dir.join("good.json"), serde_json::to_vec(&card("ev-good")).unwrap())
            .unwrap();
        let listed = list_evidence_in(&base).unwrap();
        let ids: Vec<&str> = listed
            .iter()
            .filter_map(|v| v.get("evidenceId").and_then(Value::as_str))
            .collect();
        assert_eq!(ids, vec!["ev-good"]);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 非法_unit_kind_拒绝且文件不变() {
        let base = temp_base("kind");
        save_evidence_in(&base, &card("ev-keep")).unwrap();
        let before = dir_names(&evidence_dir(&base));
        let mut bad = card("ev-bad");
        bad["unitKind"] = json!("video");
        let err = save_evidence_in(&base, &bad).unwrap_err();
        assert!(
            matches!(err, AppError::Validation { .. }),
            "越界 unitKind 应校验失败"
        );
        assert_eq!(before, dir_names(&evidence_dir(&base)));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 六键证据单元保存补齐卡片字段且_revision_跟随_source_ref() {
        let base = temp_base("unit-shape");
        let unit = json!({
            "evidenceId": "ev-unit-1",
            "sourceRef": {
                "sourceId": "local-doc",
                "docKey": "doc:/tmp/a.md",
                "kind": "markdown",
                "title": "甲笔记",
                "locator": {},
                "quote": "摘录",
                "revision": "r-source",
                "capturedAt": "2026-01-02T03:04:05.000Z"
            },
            "unitKind": "selection",
            "text": "选中的正文",
            "score": 2.5,
            "gaps": []
        });
        assert_eq!(unit.as_object().unwrap().len(), 6);
        let saved = save_evidence_in(&base, &unit).unwrap();
        assert_eq!(saved["evidenceId"], "ev-unit-1");
        assert_eq!(saved["revision"], "r-source");
        assert_eq!(saved["sourceRef"]["revision"], "r-source");
        assert_eq!(saved["capturedAt"], "2026-01-02T03:04:05.000Z");
        assert_eq!(saved["score"], 1.0);
        assert!(saved.get("gaps").and_then(Value::as_array).is_some());
        let stored: Value =
            serde_json::from_slice(&std::fs::read(evidence_dir(&base).join("ev-unit-1.json")).unwrap())
                .unwrap();
        assert_eq!(stored, saved);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 页面证据卡扩展字段落盘并保留() {
        let base = temp_base("page-fields");
        let mut c = card("ev-page-1");
        c["url"] = json!("https://example.com/page");
        c["extraction"] = json!("selection");
        let saved = save_evidence_in(&base, &c).unwrap();
        assert_eq!(saved["url"], "https://example.com/page");
        assert_eq!(saved["extraction"], "selection");
        assert_eq!(saved["text"], "证据正文");
        assert!(saved.get("sourceRef").is_some());
        assert_eq!(saved["revision"], "r1");
        let stored: Value = serde_json::from_slice(
            &std::fs::read(evidence_dir(&base).join("ev-page-1.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(stored["url"], "https://example.com/page");
        assert_eq!(stored["extraction"], "selection");
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 非法_extraction_拒绝且文件不变() {
        let base = temp_base("bad-extraction");
        save_evidence_in(&base, &card("ev-keep")).unwrap();
        let before = dir_names(&evidence_dir(&base));
        let mut bad = card("ev-bad-extract");
        bad["extraction"] = json!("screenshot");
        let err = save_evidence_in(&base, &bad).unwrap_err();
        assert!(
            matches!(err, AppError::Validation { .. }),
            "非法 extraction 应校验失败"
        );
        assert_eq!(before, dir_names(&evidence_dir(&base)));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 非法_url_拒绝且文件不变() {
        let base = temp_base("bad-url");
        save_evidence_in(&base, &card("ev-keep")).unwrap();
        let before = dir_names(&evidence_dir(&base));
        for bad_url in ["ftp://example.com/a", "javascript:alert(1)", "not a url", ""] {
            let mut bad = card("ev-bad-url");
            bad["url"] = json!(bad_url);
            let err = save_evidence_in(&base, &bad).unwrap_err();
            assert!(
                matches!(err, AppError::Validation { .. }),
                "非法 url 应校验失败: {bad_url:?}"
            );
            assert_eq!(before, dir_names(&evidence_dir(&base)));
        }
        let mut non_string = card("ev-bad-url-type");
        non_string["url"] = json!(123);
        let err = save_evidence_in(&base, &non_string).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }));
        assert_eq!(before, dir_names(&evidence_dir(&base)));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 无扩展字段的既有卡片仍可保存() {
        let base = temp_base("no-fields");
        let saved = save_evidence_in(&base, &card("ev-plain")).unwrap();
        assert!(saved.get("url").is_none());
        assert!(saved.get("extraction").is_none());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 超长证据文本保存按_8kb_截断并带标识() {
        let base = temp_base("text-budget");
        let mut c = card("ev-big");
        c["text"] = json!("字".repeat(5000));
        let saved = save_evidence_in(&base, &c).unwrap();
        let text = saved["text"].as_str().unwrap();
        assert!(text.len() <= crate::evidence::MAX_EVIDENCE_UNIT_BYTES);
        assert!(text.ends_with(crate::evidence::TRUNCATION_MARKER));
        assert!(saved["gaps"]
            .as_array()
            .unwrap()
            .iter()
            .any(|g| g.as_str().unwrap_or("").contains("truncated")));
        let _ = std::fs::remove_dir_all(&base);
    }
}
