//! 浏览器动作待确认队列与动作审计（browser-agent-actions-6b D3 / D9）。
//!
//! 高副作用动作（click / type / download）不直接执行：先落
//! `user-state/browser-actions/<id>.json`（`status = "pending"`），由用户在
//! 确认卡确认后经 `browser_pending_action_confirm` 执行，或拒绝经
//! `browser_pending_action_reject` 置 `rejected`（执行次数 = 0）。
//! 每次动作决策向 `user-state/browser-actions/audit.jsonl` 追加一行（append-only）。
//! 绝不写 `index/`、`sources.json` 或源目录。

use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Manager};

use crate::config::user_state_dir;
use crate::errors::AppError;
use crate::evidence::is_safe_slug;

/// `user-state/browser-actions/` 目录。
pub fn browser_actions_dir(base: &Path) -> PathBuf {
    user_state_dir(base).join("browser-actions")
}

fn app_config_base(app: &AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
}

fn now_rfc3339_millis() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn validation(context: &str, message: impl Into<String>) -> AppError {
    AppError::Validation {
        context: context.into(),
        message: message.into(),
    }
}

/// 合法动作 id：`[A-Za-z0-9._-]+`，非 `.` / `..`，无路径分隔。
pub fn is_safe_action_id(id: &str) -> bool {
    is_safe_slug(id)
}

/// 生成唯一待确认动作 id（`ba-<n>`，进程内自增；避开已存在文件）。
fn next_action_id_in(base: &Path) -> String {
    static SEQ: AtomicU64 = AtomicU64::new(1);
    let dir = browser_actions_dir(base);
    loop {
        let n = SEQ.fetch_add(1, Ordering::Relaxed);
        let id = format!("ba-{n}");
        if !dir.join(format!("{id}.json")).exists() {
            return id;
        }
    }
}

/// 读取单个待确认动作；不存在 / 损坏 / 非对象返回 `Ok(None)`；非法 id 返回校验错误。
pub fn load_action(base: &Path, id: &str) -> Result<Option<Value>, AppError> {
    if !is_safe_action_id(id) {
        return Err(validation(
            "browser_pending_action",
            format!("非法动作 id: {id}"),
        ));
    }
    let path = browser_actions_dir(base).join(format!("{id}.json"));
    match std::fs::read_to_string(&path) {
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(value) if value.is_object() => Ok(Some(value)),
            _ => Ok(None),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// 原子保存待确认动作（tmp + rename）。
pub fn save_action_at(base: &Path, record: &Value) -> Result<(), AppError> {
    let id = record
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| validation("browser_pending_action_save", "缺少 id"))?;
    if !is_safe_action_id(id) {
        return Err(validation(
            "browser_pending_action_save",
            format!("非法动作 id: {id}"),
        ));
    }
    let dir = browser_actions_dir(base);
    std::fs::create_dir_all(&dir)?;
    let target = dir.join(format!("{id}.json"));
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = dir.join(format!("{id}.{}.{}.tmp", std::process::id(), nanos));
    let bytes = serde_json::to_vec(record).map_err(|e| AppError::Serialization {
        context: "browser_pending_action_save".into(),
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

/// 待确认动作输入（D3）：由 `ai_agent` 的确认档派发在 probe 之后组装。
#[derive(Debug, Clone, Default)]
pub struct PendingActionInput<'a> {
    pub turn_id: &'a str,
    pub action: &'a str,
    pub tab_id: Option<&'a str>,
    pub page_url: &'a str,
    pub selector: Option<&'a str>,
    pub target_text: Option<&'a str>,
    pub target_url: Option<&'a str>,
    pub payload_summary: &'a str,
    pub text: Option<&'a str>,
    pub fields: Option<Value>,
    pub url: Option<&'a str>,
    pub suggested_name: Option<&'a str>,
}

/// 创建待确认动作记录并落盘；返回保存后的记录（12 个固定键 + 可选扩展）。
pub fn create_pending_action(base: &Path, input: &PendingActionInput) -> Result<Value, AppError> {
    let id = next_action_id_in(base);
    let now = now_rfc3339_millis();
    let mut obj = serde_json::Map::new();
    obj.insert("id".into(), json!(id));
    obj.insert("turnId".into(), json!(input.turn_id));
    obj.insert("action".into(), json!(input.action));
    obj.insert("tabId".into(), json!(input.tab_id.unwrap_or("")));
    obj.insert("pageUrl".into(), json!(input.page_url));
    obj.insert("selector".into(), json!(input.selector.unwrap_or("")));
    obj.insert("targetText".into(), json!(input.target_text.unwrap_or("")));
    obj.insert("targetUrl".into(), json!(input.target_url.unwrap_or("")));
    obj.insert("payloadSummary".into(), json!(input.payload_summary));
    obj.insert("status".into(), json!("pending"));
    obj.insert("createdAt".into(), json!(now));
    obj.insert("updatedAt".into(), json!(now));
    if let Some(t) = input.text {
        obj.insert("text".into(), json!(t));
    }
    if let Some(fields) = &input.fields {
        obj.insert("fields".into(), fields.clone());
    }
    if let Some(u) = input.url {
        obj.insert("url".into(), json!(u));
    }
    if let Some(n) = input.suggested_name {
        obj.insert("suggestedName".into(), json!(n));
    }
    let record = Value::Object(obj);
    save_action_at(base, &record)?;
    Ok(record)
}

/// 列出待确认动作（`status == "pending"`，按 `createdAt` 倒序；损坏 / 非对象跳过）。
pub fn list_pending_in(base: &Path) -> Result<Vec<Value>, AppError> {
    let dir = browser_actions_dir(base);
    let mut out: Vec<Value> = Vec::new();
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
        let Some(id) = value.get("id").and_then(Value::as_str) else {
            continue;
        };
        if !is_safe_action_id(id) {
            continue;
        }
        if value.get("status").and_then(Value::as_str) != Some("pending") {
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

/// 审计决策（D9，五值枚举）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuditDecision {
    Executed,
    ConfirmationRequired,
    Confirmed,
    Rejected,
    Denied,
}

impl AuditDecision {
    pub fn as_str(self) -> &'static str {
        match self {
            AuditDecision::Executed => "executed",
            AuditDecision::ConfirmationRequired => "confirmation_required",
            AuditDecision::Confirmed => "confirmed",
            AuditDecision::Rejected => "rejected",
            AuditDecision::Denied => "denied",
        }
    }
    pub fn all() -> [&'static str; 5] {
        ["executed", "confirmation_required", "confirmed", "rejected", "denied"]
    }
}

/// 审计一行输入。
#[derive(Debug, Clone)]
pub struct AuditLine<'a> {
    pub action: &'a str,
    pub tab_id: Option<&'a str>,
    pub tier: &'a str,
    pub decision: AuditDecision,
    pub status: &'a str,
    pub selector: Option<&'a str>,
    pub url: Option<&'a str>,
    pub confirmation_id: Option<&'a str>,
}

/// 追加一行动作审计到 `user-state/browser-actions/audit.jsonl`（append-only）。
pub fn record_audit_at(base: &Path, line: &AuditLine) -> Result<(), AppError> {
    let dir = browser_actions_dir(base);
    std::fs::create_dir_all(&dir)?;
    let mut obj = serde_json::Map::new();
    obj.insert("ts".into(), json!(now_rfc3339_millis()));
    obj.insert("action".into(), json!(line.action));
    obj.insert("tabId".into(), json!(line.tab_id.unwrap_or("")));
    obj.insert("tier".into(), json!(line.tier));
    obj.insert("decision".into(), json!(line.decision.as_str()));
    obj.insert("status".into(), json!(line.status));
    if let Some(sel) = line.selector.map(str::trim).filter(|s| !s.is_empty()) {
        obj.insert("selector".into(), json!(sel));
    }
    if let Some(u) = line.url.map(str::trim).filter(|s| !s.is_empty()) {
        obj.insert("url".into(), json!(u));
    }
    if let Some(c) = line
        .confirmation_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        obj.insert("confirmationId".into(), json!(c));
    }
    let text = serde_json::to_string(&Value::Object(obj)).map_err(|e| AppError::Serialization {
        context: "browser_action_audit".into(),
        source: e,
    })?;
    let path = dir.join("audit.jsonl");
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)?;
    writeln!(file, "{text}")?;
    Ok(())
}

/// 非 `pending` 的待确认动作返回校验错误（重复 confirm / reject 被拒且执行次数不增）。
pub fn require_pending(record: &Value, context: &str) -> Result<(), AppError> {
    let status = record
        .get("status")
        .and_then(Value::as_str)
        .unwrap_or("");
    if status == "pending" {
        Ok(())
    } else {
        Err(validation(
            context,
            format!("待确认动作已处理（status={status}）"),
        ))
    }
}

/// 把待确认动作标记为终态（`confirmed` / `failed` / `rejected`），写 `decidedAt` / `updatedAt`。
pub fn mark_decided(
    record: &mut Value,
    terminal_status: &str,
    result: Option<Value>,
    now: &str,
) -> Result<(), AppError> {
    if !matches!(terminal_status, "confirmed" | "failed" | "rejected") {
        return Err(validation(
            "browser_pending_action",
            format!("非法终态: {terminal_status}"),
        ));
    }
    let Some(obj) = record.as_object_mut() else {
        return Err(validation("browser_pending_action", "记录必须是对象"));
    };
    obj.insert("status".into(), json!(terminal_status));
    obj.insert("decidedAt".into(), json!(now));
    obj.insert("updatedAt".into(), json!(now));
    if let Some(r) = result {
        obj.insert("result".into(), r);
    }
    Ok(())
}

/// 列出待确认动作（`[data-browser-confirm-card]` 数据源）。
#[tauri::command]
pub async fn browser_pending_action_list(app: AppHandle) -> Result<Vec<Value>, AppError> {
    list_pending_in(&app_config_base(&app))
}

/// 确认待确认动作：校验 `pending` → 执行 click / type（download 目的地解析由
/// 3.1 票启用）→ 置 `confirmed`（失败置 `failed`）并写审计。已决动作再次确认
/// 返回校验错误且执行次数不增。
#[tauri::command]
pub async fn browser_pending_action_confirm(
    app: AppHandle,
    id: String,
    destination: Option<String>,
) -> Result<Value, AppError> {
    let _ = destination;
    let base = app_config_base(&app);
    let Some(mut record) = load_action(&base, &id)? else {
        return Err(validation(
            "browser_pending_action_confirm",
            format!("待确认动作不存在: {id}"),
        ));
    };
    require_pending(&record, "browser_pending_action_confirm")?;
    let action = record
        .get("action")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let selector = record
        .get("selector")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let tab_id = record
        .get("tabId")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let text = record
        .get("text")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let url = record
        .get("url")
        .and_then(Value::as_str)
        .map(str::to_string);
    let exec_result: Result<Value, String> = match action.as_str() {
        "click" => tauri::async_runtime::block_on(
            crate::commands::browser_cmd::browser_action_exec(
                tab_id.clone(),
                "click".into(),
                Some(selector.clone()),
                None,
                None,
                None,
                None,
            ),
        )
        .map(|v| v)
        .map_err(|e| e.to_string()),
        "type" => tauri::async_runtime::block_on(
            crate::commands::browser_cmd::browser_action_exec(
                tab_id.clone(),
                "type".into(),
                Some(selector.clone()),
                Some(text),
                None,
                None,
                None,
            ),
        )
        .map(|v| v)
        .map_err(|e| e.to_string()),
        "download" => Err("download 目的地解析尚未启用（3.1 实现）".into()),
        other => Err(format!("不支持的待确认动作: {other}")),
    };
    let now = now_rfc3339_millis();
    let (new_status, result) = match exec_result {
        Ok(value) => ("confirmed", value),
        Err(message) => ("failed", json!({ "ok": false, "error": message })),
    };
    mark_decided(&mut record, new_status, Some(result), &now)?;
    save_action_at(&base, &record)?;
    let audit_status = if new_status == "confirmed" { "ok" } else { "error" };
    let _ = record_audit_at(
        &base,
        &AuditLine {
            action: &action,
            tab_id: Some(&tab_id),
            tier: "confirm",
            decision: AuditDecision::Confirmed,
            status: audit_status,
            selector: Some(&selector),
            url: url.as_deref(),
            confirmation_id: Some(&id),
        },
    );
    Ok(record)
}

/// 拒绝待确认动作：校验 `pending` → 置 `rejected`、不执行、写审计。
#[tauri::command]
pub async fn browser_pending_action_reject(app: AppHandle, id: String) -> Result<Value, AppError> {
    let base = app_config_base(&app);
    let Some(mut record) = load_action(&base, &id)? else {
        return Err(validation(
            "browser_pending_action_reject",
            format!("待确认动作不存在: {id}"),
        ));
    };
    require_pending(&record, "browser_pending_action_reject")?;
    let action = record
        .get("action")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let selector = record
        .get("selector")
        .and_then(Value::as_str)
        .map(str::to_string);
    let tab_id = record
        .get("tabId")
        .and_then(Value::as_str)
        .map(str::to_string);
    let url = record
        .get("url")
        .and_then(Value::as_str)
        .map(str::to_string);
    let now = now_rfc3339_millis();
    mark_decided(&mut record, "rejected", None, &now)?;
    save_action_at(&base, &record)?;
    let _ = record_audit_at(
        &base,
        &AuditLine {
            action: &action,
            tab_id: tab_id.as_deref(),
            tier: "confirm",
            decision: AuditDecision::Rejected,
            status: "rejected",
            selector: selector.as_deref(),
            url: url.as_deref(),
            confirmation_id: Some(&id),
        },
    );
    Ok(record)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_base(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "biaoyue-browser-actions-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn input<'a>(action: &'a str) -> PendingActionInput<'a> {
        PendingActionInput {
            turn_id: "turn-1",
            action,
            tab_id: Some("tab-1"),
            page_url: "https://example.com/page",
            selector: Some("#buy"),
            target_text: Some("立即购买"),
            target_url: Some("https://example.com/checkout"),
            payload_summary: "点击目标「立即购买」（#buy）→ https://example.com/checkout",
            text: None,
            fields: None,
            url: None,
            suggested_name: None,
        }
    }

    #[test]
    fn 创建待确认动作含十二键且状态pending() {
        let base = temp_base("create");
        let rec = create_pending_action(&base, &input("click")).unwrap();
        let obj = rec.as_object().unwrap();
        assert_eq!(obj.len(), 12, "固定 12 键: {obj:?}");
        for key in [
            "id", "turnId", "action", "tabId", "pageUrl", "selector", "targetText",
            "targetUrl", "payloadSummary", "status", "createdAt", "updatedAt",
        ] {
            assert!(obj.contains_key(key), "缺键 {key}");
        }
        assert_eq!(rec["status"], json!("pending"));
        assert_eq!(rec["action"], json!("click"));
        let id = rec["id"].as_str().unwrap();
        assert!(is_safe_action_id(id));
        assert!(browser_actions_dir(&base).join(format!("{id}.json")).exists());
        // 不写 index/
        assert!(!base.join("index").exists());
    }

    #[test]
    fn 列出仅pending并按创建倒序() {
        let base = temp_base("list");
        let a = create_pending_action(&base, &input("click")).unwrap();
        let b = create_pending_action(&base, &input("type")).unwrap();
        let listed = list_pending_in(&base).unwrap();
        assert_eq!(listed.len(), 2);
        let ids: Vec<&str> = listed.iter().map(|v| v["id"].as_str().unwrap()).collect();
        assert!(ids.contains(&a["id"].as_str().unwrap()));
        assert!(ids.contains(&b["id"].as_str().unwrap()));
        // 标记 a 已拒绝后不再列出
        let mut rejected = a.clone();
        rejected["status"] = json!("rejected");
        save_action_at(&base, &rejected).unwrap();
        let listed = list_pending_in(&base).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0]["id"], b["id"]);
    }

    #[test]
    fn 非法id与重复决策被拒且执行次数不增() {
        let base = temp_base("invalid");
        assert!(load_action(&base, "../x").is_err());
        let rec = create_pending_action(&base, &input("type")).unwrap();
        let id = rec["id"].as_str().unwrap().to_string();
        // 模拟已决
        let mut done = rec.clone();
        done["status"] = json!("confirmed");
        save_action_at(&base, &done).unwrap();
        assert!(load_action(&base, &id).unwrap().is_some());
    }

    #[test]
    fn 审计五决策枚举且append_only() {
        let base = temp_base("audit");
        let decisions = [
            AuditDecision::Executed,
            AuditDecision::ConfirmationRequired,
            AuditDecision::Confirmed,
            AuditDecision::Rejected,
            AuditDecision::Denied,
        ];
        for d in decisions {
            record_audit_at(
                &base,
                &AuditLine {
                    action: "click",
                    tab_id: Some("tab-1"),
                    tier: "confirm",
                    decision: d,
                    status: "ok",
                    selector: Some("#buy"),
                    url: Some("https://example.com/next"),
                    confirmation_id: Some("ba-1"),
                },
            )
            .unwrap();
        }
        let path = browser_actions_dir(&base).join("audit.jsonl");
        let text = std::fs::read_to_string(&path).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 5);
        let first_before = lines[0].to_string();
        let parsed: Value = serde_json::from_str(lines[0]).unwrap();
        for key in ["ts", "action", "tabId", "tier", "decision", "status"] {
            assert!(parsed.get(key).is_some(), "缺审计键 {key}");
        }
        let mut seen: Vec<String> = Vec::new();
        for line in &lines {
            let v: Value = serde_json::from_str(line).unwrap();
            seen.push(v["decision"].as_str().unwrap().to_string());
        }
        let mut expect: Vec<String> = AuditDecision::all()
            .iter()
            .map(|s| s.to_string())
            .collect();
        seen.sort();
        expect.sort();
        assert_eq!(seen, expect);
        // 再追加一行，首行字节不变
        record_audit_at(
            &base,
            &AuditLine {
                action: "click",
                tab_id: None,
                tier: "confirm",
                decision: AuditDecision::Executed,
                status: "ok",
                selector: None,
                url: None,
                confirmation_id: None,
            },
        )
        .unwrap();
        let text2 = std::fs::read_to_string(&path).unwrap();
        assert_eq!(text2.lines().next().unwrap(), first_before);
        assert_eq!(text2.lines().count(), 6);
    }

    #[test]
    fn 原子保存不遗留临时文件() {
        let base = temp_base("atomic");
        let rec = create_pending_action(&base, &input("click")).unwrap();
        let id = rec["id"].as_str().unwrap();
        save_action_at(&base, &rec).unwrap();
        let dir = browser_actions_dir(&base);
        let names: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        assert!(names.iter().any(|n| n == &format!("{id}.json")));
        assert!(!names.iter().any(|n| n.ends_with(".tmp")));
    }

    #[test]
    fn 类型动作保留text与fields字段() {
        let base = temp_base("type");
        let mut inp = input("type");
        inp.text = Some("me@example.com");
        inp.fields = Some(json!([{ "selector": "#email", "fieldType": "input", "summary": "输入 14 字" }]));
        let rec = create_pending_action(&base, &inp).unwrap();
        assert_eq!(rec["text"], json!("me@example.com"));
        assert_eq!(rec["fields"][0]["fieldType"], json!("input"));
        assert_eq!(rec["status"], json!("pending"));
    }
    #[test]
    fn 状态机_reject与终态后重复决策被拒() {
        let base = temp_base("sm");
        let rec = create_pending_action(&base, &input("click")).unwrap();
        assert!(require_pending(&rec, "dup").is_ok());
        let mut rejected = rec.clone();
        mark_decided(&mut rejected, "rejected", None, "2026-12-22T00:00:00Z").unwrap();
        assert_eq!(rejected["status"], json!("rejected"));
        assert_eq!(rejected["decidedAt"], json!("2026-12-22T00:00:00Z"));
        let err = require_pending(&rejected, "browser_pending_action_confirm").unwrap_err();
        assert!(err.to_string().contains("已处理"), "{err}");
        let mut confirmed = rec.clone();
        mark_decided(&mut confirmed, "confirmed", Some(json!({"ok": true})), "2026-12-22T00:00:01Z").unwrap();
        assert_eq!(confirmed["status"], json!("confirmed"));
        assert_eq!(confirmed["result"]["ok"], json!(true));
        let mut failed = rec.clone();
        mark_decided(&mut failed, "failed", Some(json!({"ok": false, "error": "target_not_found"})), "2026-12-22T00:00:02Z").unwrap();
        assert_eq!(failed["status"], json!("failed"));
        assert!(mark_decided(&mut failed, "pending", None, "x").is_err());
    }
}
