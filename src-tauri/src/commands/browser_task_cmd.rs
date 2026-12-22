//! 浏览器任务用户状态命令（票 3.1 / design §D6）。
//!
//! 任务落 `user-state/browser-tasks/<id>.json`，原子写（tmp + rename）。
//! 绝不写 `index/` / `index.sqlite` / `state/state.json`。标识校验为
//! `[A-Za-z0-9._-]+`，拒绝路径穿越。
//!
//! 任务形状（camelCase）：
//! `{id, title, sourceId?, goal, status, steps, tabs, evidenceRefs, createdAt, updatedAt}`
//! `status ∈ running|paused|done|failed|cancelled`（6a 实际迁移 `running → done|failed|cancelled`）。

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::config::user_state_dir;
use crate::errors::AppError;
use crate::evidence::is_safe_slug;

/// 单任务步骤上限（design §D6 / A-6.4）。
pub const MAX_BROWSER_TASK_STEPS: usize = 20;
/// 任务标题上限（字符）。
const TASK_TITLE_CHARS: usize = 60;
/// 任务目标上限（字符）。
const TASK_GOAL_CHARS: usize = 500;

/// `user-state/browser-tasks/` 目录（`pub` 供 `ai_agent` 记录钩子复用）。
pub fn browser_tasks_dir(base: &Path) -> PathBuf {
    user_state_dir(base).join("browser-tasks")
}

fn app_config_base(app: &AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
}

fn now_rfc3339_millis() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// 按 UTF-8 字符边界截断到 `max_chars`，超限追加 `…`（字符数含后缀）。
fn truncate_chars(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    if max_chars == 0 {
        return String::new();
    }
    let mut s: String = text.chars().take(max_chars - 1).collect();
    s.push('…');
    s
}

/// 合法任务 id：`is_safe_slug` 口径（`[A-Za-z0-9._-]+`，非空，非 `.` / `..`，无路径分隔）。
pub fn is_safe_task_id(id: &str) -> bool {
    is_safe_slug(id)
}

/// 把 `turnId` 归一化为合法任务 id：合法则原样，否则把非法字符替换为 `-`；
/// 归一化后仍为空 / `.` / `..` 时回落到固定前缀。
fn sanitize_task_id(turn_id: &str) -> String {
    let trimmed = turn_id.trim();
    if is_safe_task_id(trimmed) {
        return trimmed.to_string();
    }
    let mut s: String = trimmed
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                c
            } else {
                '-'
            }
        })
        .collect();
    if s.is_empty() || s == "." || s == ".." {
        s = "task".to_string();
    }
    s
}

fn validation(context: &str, message: impl Into<String>) -> AppError {
    AppError::Validation {
        context: context.into(),
        message: message.into(),
    }
}

fn new_task(id: &str, title: &str, goal: &str, source_id: Option<&str>, now: &str) -> Value {
    let mut map = serde_json::Map::new();
    map.insert("id".into(), json!(id));
    map.insert(
        "title".into(),
        json!(truncate_chars(title.trim(), TASK_TITLE_CHARS)),
    );
    if let Some(sid) = source_id.map(str::trim).filter(|s| !s.is_empty()) {
        map.insert("sourceId".into(), json!(sid));
    }
    map.insert(
        "goal".into(),
        json!(truncate_chars(goal.trim(), TASK_GOAL_CHARS)),
    );
    map.insert("status".into(), json!("running"));
    map.insert("steps".into(), json!([]));
    map.insert("tabs".into(), json!([]));
    map.insert("evidenceRefs".into(), json!([]));
    map.insert("createdAt".into(), json!(now));
    map.insert("updatedAt".into(), json!(now));
    Value::Object(map)
}

/// 读取单个任务；文件不存在 / 损坏 / 非对象返回 `Ok(None)`；非法 id 返回校验错误。
pub fn load_task(base: &Path, id: &str) -> Result<Option<Value>, AppError> {
    if !is_safe_task_id(id) {
        return Err(validation(
            "browser_task_load",
            format!("非法任务 id: {id}"),
        ));
    }
    let path = browser_tasks_dir(base).join(format!("{id}.json"));
    match std::fs::read_to_string(&path) {
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(value) if value.is_object() => Ok(Some(value)),
            _ => Ok(None),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// 原子保存任务到 `user-state/browser-tasks/<id>.json`（tmp + rename）。
pub fn save_task_at(base: &Path, task: &Value) -> Result<(), AppError> {
    let id = task
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| validation("browser_task_save", "缺少 id"))?;
    if !is_safe_task_id(id) {
        return Err(validation(
            "browser_task_save",
            format!("非法任务 id: {id}"),
        ));
    }
    let dir = browser_tasks_dir(base);
    std::fs::create_dir_all(&dir)?;
    let target = dir.join(format!("{id}.json"));
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = dir.join(format!("{id}.{}.{}.tmp", std::process::id(), nanos));
    let bytes = serde_json::to_vec(task).map_err(|e| AppError::Serialization {
        context: "browser_task_save".into(),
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

/// 列出任务，按 `updatedAt` 倒序；损坏 / 非 JSON / 非对象 / 非法 id 文件跳过。
fn list_tasks_in(base: &Path) -> Result<Vec<Value>, AppError> {
    let dir = browser_tasks_dir(base);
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
        let Some(id) = value.get("id").and_then(Value::as_str) else {
            continue;
        };
        if !is_safe_task_id(id) {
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

/// 回合首次调用浏览器工具时创建任务（若不存在），并追加一条步骤。
///
/// 步骤 `{index, tool, tabId?, mode?, url?, title?, status, elapsedMs}`；
/// `status ∈ ok|error`；步骤数上限 [`MAX_BROWSER_TASK_STEPS`]（超限停记）。
/// `tab_id` 非空时去重并入 `tabs`（保序）。返回保存后的任务。
#[allow(clippy::too_many_arguments)]
pub fn record_browser_task_step(
    base: &Path,
    turn_id: &str,
    title: &str,
    goal: &str,
    source_id: Option<&str>,
    tool: &str,
    tab_id: Option<&str>,
    mode: Option<&str>,
    action: Option<&str>,
    url: Option<&str>,
    tab_title: Option<&str>,
    ok: bool,
    elapsed_ms: u64,
) -> Result<Value, AppError> {
    let id = sanitize_task_id(turn_id);
    let now = now_rfc3339_millis();
    let mut task = match load_task(base, &id)? {
        Some(existing) => existing,
        None => new_task(&id, title, goal, source_id, &now),
    };

    let step_count = task
        .get("steps")
        .and_then(Value::as_array)
        .map(|a| a.len())
        .unwrap_or(0);
    if step_count < MAX_BROWSER_TASK_STEPS {
        let mut step = serde_json::Map::new();
        step.insert("index".into(), json!(step_count + 1));
        step.insert("tool".into(), json!(tool));
        if let Some(t) = tab_id.map(str::trim).filter(|s| !s.is_empty()) {
            step.insert("tabId".into(), json!(t));
        }
        if let Some(m) = mode.map(str::trim).filter(|s| !s.is_empty()) {
            step.insert("mode".into(), json!(m));
        }
        if let Some(a) = action.map(str::trim).filter(|s| !s.is_empty()) {
            step.insert("action".into(), json!(a));
        }
        if let Some(u) = url.map(str::trim).filter(|s| !s.is_empty()) {
            step.insert("url".into(), json!(u));
        }
        if let Some(t) = tab_title.map(str::trim).filter(|s| !s.is_empty()) {
            step.insert("title".into(), json!(t));
        }
        step.insert("status".into(), json!(if ok { "ok" } else { "error" }));
        step.insert("elapsedMs".into(), json!(elapsed_ms));
        if let Some(steps) = task.get_mut("steps").and_then(Value::as_array_mut) {
            steps.push(Value::Object(step));
        }
    }

    if let Some(raw) = tab_id.map(str::trim).filter(|s| !s.is_empty()) {
        let tabs = task
            .get_mut("tabs")
            .and_then(Value::as_array_mut)
            .ok_or_else(|| validation("browser_task_save", "tabs 必须是数组"))?;
        if !tabs.iter().any(|v| v.as_str() == Some(raw)) {
            tabs.push(json!(raw));
        }
    }

    if let Some(obj) = task.as_object_mut() {
        obj.insert("updatedAt".into(), json!(now));
    }
    save_task_at(base, &task)?;
    Ok(task)
}

/// 追加唯一证据 id 到 `evidenceRefs`；任务不存在为 no-op。
pub fn append_browser_task_evidence_refs(
    base: &Path,
    turn_id: &str,
    refs: &[String],
) -> Result<(), AppError> {
    if refs.is_empty() {
        return Ok(());
    }
    let id = sanitize_task_id(turn_id);
    let Some(mut task) = load_task(base, &id)? else {
        return Ok(());
    };
    let refs_arr = task
        .get_mut("evidenceRefs")
        .and_then(Value::as_array_mut)
        .ok_or_else(|| validation("browser_task_save", "evidenceRefs 必须是数组"))?;
    for raw in refs {
        let id = raw.trim();
        if id.is_empty() || refs_arr.iter().any(|v| v.as_str() == Some(id)) {
            continue;
        }
        refs_arr.push(json!(id));
    }
    if let Some(obj) = task.as_object_mut() {
        obj.insert("updatedAt".into(), json!(now_rfc3339_millis()));
    }
    save_task_at(base, &task)
}

/// 回合结束时落终态；仅当任务存在且当前为 `running` 时改写（不覆盖已取消）。
pub fn finish_browser_task(base: &Path, turn_id: &str, status: &str) -> Result<(), AppError> {
    if !matches!(status, "done" | "failed" | "cancelled") {
        return Ok(());
    }
    let id = sanitize_task_id(turn_id);
    let Some(mut task) = load_task(base, &id)? else {
        return Ok(());
    };
    let current = task.get("status").and_then(Value::as_str).unwrap_or("");
    if current != "running" {
        return Ok(());
    }
    if let Some(obj) = task.as_object_mut() {
        obj.insert("status".into(), json!(status));
        obj.insert("updatedAt".into(), json!(now_rfc3339_millis()));
    }
    save_task_at(base, &task)
}

/// 设置任务状态；`cancel = true` 时先触发 `agent_cancel(id)`。任务不存在返回 `Ok(None)`。
pub fn set_browser_task_status(
    base: &Path,
    id: &str,
    status: &str,
    cancel: bool,
) -> Result<Option<Value>, AppError> {
    if !is_safe_task_id(id) {
        return Err(validation(
            "browser_task_status",
            format!("非法任务 id: {id}"),
        ));
    }
    let Some(mut task) = load_task(base, id)? else {
        return Ok(None);
    };
    if cancel {
        crate::ai_agent::request_cancel(id);
    }
    if let Some(obj) = task.as_object_mut() {
        obj.insert("status".into(), json!(status));
        obj.insert("updatedAt".into(), json!(now_rfc3339_millis()));
    }
    save_task_at(base, &task)?;
    Ok(Some(task))
}

/// 列出浏览器任务（按 `updatedAt` 倒序）。
#[tauri::command]
pub async fn browser_task_list(app: AppHandle) -> Result<Vec<Value>, AppError> {
    list_tasks_in(&app_config_base(&app))
}

/// 读取单个浏览器任务；不存在返回 `null`。
#[tauri::command]
pub async fn browser_task_get(app: AppHandle, id: String) -> Result<Option<Value>, AppError> {
    load_task(&app_config_base(&app), &id)
}

/// 暂停浏览器任务（browser-agent-actions-6b D7 / 票 3.3）：仅 `running → paused`，
/// 同时 `request_cancel(id)` 让在飞回合在下一个检查点取消（后续工具调用次数 = 0）；
/// 终态 / 不存在返回校验错误。不自动重放旧步骤。
pub fn pause_task_at(base: &Path, id: &str) -> Result<Value, AppError> {
    if !is_safe_task_id(id) {
        return Err(validation(
            "browser_task_pause",
            format!("非法任务 id: {id}"),
        ));
    }
    let Some(task) = load_task(base, id)? else {
        return Err(validation(
            "browser_task_pause",
            format!("任务不存在: {id}"),
        ));
    };
    let status = task.get("status").and_then(Value::as_str).unwrap_or("");
    if status != "running" {
        return Err(validation(
            "browser_task_pause",
            format!("仅运行中任务可暂停（status={status}）"),
        ));
    }
    set_browser_task_status(base, id, "paused", true)?
        .ok_or_else(|| validation("browser_task_pause", format!("任务不存在: {id}")))
}

/// 继续浏览器任务（browser-agent-actions-6b D7 / 票 3.3）：仅 `paused → running`；
/// 终态 `done` / `failed` / `cancelled` 不可恢复（校验错误且状态不变）；
/// 不自动重放旧步骤，恢复只是允许用户发起新回合。
pub fn resume_task_at(base: &Path, id: &str) -> Result<Value, AppError> {
    if !is_safe_task_id(id) {
        return Err(validation(
            "browser_task_resume",
            format!("非法任务 id: {id}"),
        ));
    }
    let Some(task) = load_task(base, id)? else {
        return Err(validation(
            "browser_task_resume",
            format!("任务不存在: {id}"),
        ));
    };
    let status = task.get("status").and_then(Value::as_str).unwrap_or("");
    if status != "paused" {
        return Err(validation(
            "browser_task_resume",
            format!("仅已暂停任务可继续（status={status}）"),
        ));
    }
    set_browser_task_status(base, id, "running", false)?
        .ok_or_else(|| validation("browser_task_resume", format!("任务不存在: {id}")))
}

/// 暂停浏览器任务（命令包装）。
#[tauri::command]
pub async fn browser_task_pause(app: AppHandle, id: String) -> Result<Value, AppError> {
    pause_task_at(&app_config_base(&app), &id)
}

/// 继续浏览器任务（命令包装）。
#[tauri::command]
pub async fn browser_task_resume(app: AppHandle, id: String) -> Result<Value, AppError> {
    resume_task_at(&app_config_base(&app), &id)
}

/// 取消浏览器任务：置 `cancelled` 并触发 `agent_cancel(id)`；任务不存在返回校验错误。
#[tauri::command]
pub async fn browser_task_cancel(app: AppHandle, id: String) -> Result<Value, AppError> {
    let updated = set_browser_task_status(&app_config_base(&app), &id, "cancelled", true)?;
    updated.ok_or_else(|| validation("browser_task_cancel", format!("任务不存在: {id}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_base(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "biaoyue-browser-tasks-{tag}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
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

    fn record(base: &Path, turn_id: &str, tool: &str, tab: Option<&str>) -> Value {
        record_browser_task_step(
            base,
            turn_id,
            "总结当前页",
            "读取当前浏览器页签正文并总结",
            Some("local-doc"),
            tool,
            tab,
            Some("page"),
            None,
            Some("https://example.com/a"),
            Some("示例页"),
            true,
            3,
        )
        .unwrap()
    }

    #[test]
    fn 首次步骤创建任务且九字段齐全() {
        let base = temp_base("create");
        let task = record(&base, "turn-1", "browser_read", Some("tab-1"));
        for key in [
            "id",
            "title",
            "goal",
            "status",
            "steps",
            "tabs",
            "evidenceRefs",
            "createdAt",
            "updatedAt",
        ] {
            assert!(task.get(key).is_some(), "缺字段 {key}");
        }
        assert_eq!(task["id"], "turn-1");
        assert_eq!(task["sourceId"], "local-doc");
        assert_eq!(task["status"], "running");
        assert_eq!(task["steps"].as_array().unwrap().len(), 1);
        assert_eq!(task["steps"][0]["tool"], "browser_read");
        assert_eq!(task["steps"][0]["index"], 1);
        assert_eq!(task["steps"][0]["status"], "ok");
        assert_eq!(task["tabs"], json!(["tab-1"]));
        assert!(browser_tasks_dir(&base).join("turn-1.json").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 步骤累加且上限二十() {
        let base = temp_base("cap");
        for i in 0..21 {
            record(&base, "turn-cap", "browser_read", Some("tab-1"));
            let _ = i;
        }
        let task = load_task(&base, "turn-cap").unwrap().unwrap();
        let steps = task["steps"].as_array().unwrap();
        assert_eq!(steps.len(), MAX_BROWSER_TASK_STEPS);
        assert_eq!(steps[0]["index"], 1);
        assert_eq!(steps[19]["index"], 20);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 页签去重保序() {
        let base = temp_base("tabs");
        record(&base, "turn-tabs", "browser_read", Some("tab-1"));
        record(&base, "turn-tabs", "browser_read", Some("tab-2"));
        record(&base, "turn-tabs", "browser_read", Some("tab-1"));
        let task = load_task(&base, "turn-tabs").unwrap().unwrap();
        assert_eq!(task["tabs"], json!(["tab-1", "tab-2"]));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 标题与目标按字符截断() {
        let base = temp_base("truncate");
        let long_title = "标".repeat(80);
        let long_goal = "目".repeat(600);
        let task = record_browser_task_step(
            &base,
            "turn-trunc",
            &long_title,
            &long_goal,
            None,
            "browser_tabs",
            None,
            None,
            None,
            None,
            None,
            true,
            1,
        )
        .unwrap();
        assert_eq!(
            task["title"].as_str().unwrap().chars().count(),
            TASK_TITLE_CHARS
        );
        assert!(task["title"].as_str().unwrap().ends_with('…'));
        assert_eq!(
            task["goal"].as_str().unwrap().chars().count(),
            TASK_GOAL_CHARS
        );
        assert!(task.get("sourceId").is_none());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 列表按_updated_at_倒序且跳过损坏文件() {
        let base = temp_base("list");
        record(&base, "turn-old", "browser_read", Some("tab-1"));
        record(&base, "turn-new", "browser_read", Some("tab-2"));
        // 手动把 old 的 updatedAt 调早，确保排序稳定可断言。
        let mut old = load_task(&base, "turn-old").unwrap().unwrap();
        old["updatedAt"] = json!("2000-01-01T00:00:00.000Z");
        save_task_at(&base, &old).unwrap();

        let dir = browser_tasks_dir(&base);
        std::fs::write(dir.join("bad.json"), b"{ not json").unwrap();
        std::fs::write(dir.join("scalar.json"), b"\"hello\"").unwrap();
        std::fs::write(dir.join("ignored.txt"), b"{}").unwrap();
        std::fs::write(
            dir.join("evil.json"),
            serde_json::to_vec(&json!({"id": "../evil", "status": "running"})).unwrap(),
        )
        .unwrap();

        let listed = list_tasks_in(&base).unwrap();
        let ids: Vec<&str> = listed
            .iter()
            .filter_map(|v| v.get("id").and_then(Value::as_str))
            .collect();
        assert_eq!(ids, vec!["turn-new", "turn-old"]);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 非法_id_被拒且磁盘不变() {
        let base = temp_base("invalid");
        record(&base, "turn-keep", "browser_read", Some("tab-1"));
        let before = dir_names(&browser_tasks_dir(&base));
        for bad in ["", ".", "..", "a/b", "a\\b", "../evil", "有空格"] {
            assert!(
                matches!(load_task(&base, bad), Err(AppError::Validation { .. })),
                "load 应拒绝非法 id: {bad:?}"
            );
            assert!(
                matches!(
                    set_browser_task_status(&base, bad, "cancelled", false),
                    Err(AppError::Validation { .. })
                ),
                "status 应拒绝非法 id: {bad:?}"
            );
        }
        assert_eq!(before, dir_names(&browser_tasks_dir(&base)));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 原子写无临时文件() {
        let base = temp_base("atomic");
        record(&base, "turn-atomic", "browser_read", Some("tab-1"));
        let names = dir_names(&browser_tasks_dir(&base));
        assert_eq!(names, vec!["turn-atomic.json".to_string()]);
        assert!(names.iter().all(|n| !n.ends_with(".tmp")));
        // 绝不写 index / state
        assert!(!base.join("index").exists());
        assert!(!base.join("state").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 终态迁移与取消() {
        let base = temp_base("finish");
        record(&base, "turn-done", "browser_read", Some("tab-1"));
        finish_browser_task(&base, "turn-done", "done").unwrap();
        assert_eq!(
            load_task(&base, "turn-done").unwrap().unwrap()["status"],
            "done"
        );

        record(&base, "turn-cancel", "browser_read", Some("tab-1"));
        let updated = set_browser_task_status(&base, "turn-cancel", "cancelled", false)
            .unwrap()
            .unwrap();
        assert_eq!(updated["status"], "cancelled");
        // 取消后回合结束的 done 不得覆盖 cancelled。
        finish_browser_task(&base, "turn-cancel", "done").unwrap();
        assert_eq!(
            load_task(&base, "turn-cancel").unwrap().unwrap()["status"],
            "cancelled"
        );

        // 任务不存在时 finish / status 均为 no-op。
        finish_browser_task(&base, "turn-missing", "done").unwrap();
        assert!(
            set_browser_task_status(&base, "turn-missing", "cancelled", false)
                .unwrap()
                .is_none()
        );
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 证据引用去重追加() {
        let base = temp_base("evidence");
        record(&base, "turn-ev", "browser_read", Some("tab-1"));
        append_browser_task_evidence_refs(
            &base,
            "turn-ev",
            &["ev-1".to_string(), "ev-2".to_string(), "ev-1".to_string()],
        )
        .unwrap();
        let task = load_task(&base, "turn-ev").unwrap().unwrap();
        assert_eq!(task["evidenceRefs"], json!(["ev-1", "ev-2"]));
        // 任务不存在时为 no-op。
        append_browser_task_evidence_refs(&base, "turn-missing", &["ev-9".to_string()]).unwrap();
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn 重载后任务文件数不变() {
        let base = temp_base("reload");
        record(&base, "turn-r1", "browser_read", Some("tab-1"));
        record(&base, "turn-r2", "browser_read", Some("tab-2"));
        let before = dir_names(&browser_tasks_dir(&base));
        let listed = list_tasks_in(&base).unwrap();
        assert_eq!(listed.len(), 2);
        let after = dir_names(&browser_tasks_dir(&base));
        assert_eq!(before, after);
        let _ = std::fs::remove_dir_all(&base);
    }
    #[test]
    fn 暂停仅running可暂停且触发取消请求() {
        let base = temp_base("pause");
        record(&base, "turn-pause-1", "browser_read", Some("tab-1"));
        let paused = pause_task_at(&base, "turn-pause-1").unwrap();
        assert_eq!(paused["status"], json!("paused"));
        // 再次暂停：已非 running → 校验错误
        let err = pause_task_at(&base, "turn-pause-1").unwrap_err();
        assert!(err.to_string().contains("仅运行中任务可暂停"), "{err}");
        // 非法 id 被拒
        let err = pause_task_at(&base, "../x").unwrap_err();
        assert!(err.to_string().contains("非法任务 id"), "{err}");
    }

    #[test]
    fn 继续仅paused可恢复_终态拒绝且状态不变() {
        let base = temp_base("resume");
        // running → paused → running
        record(&base, "turn-resume-1", "browser_read", Some("tab-1"));
        pause_task_at(&base, "turn-resume-1").unwrap();
        let resumed = resume_task_at(&base, "turn-resume-1").unwrap();
        assert_eq!(resumed["status"], json!("running"));
        // 终态不可恢复
        finish_browser_task(&base, "turn-resume-1", "done").unwrap();
        let done = load_task(&base, "turn-resume-1").unwrap().unwrap();
        assert_eq!(done["status"], json!("done"));
        let err = resume_task_at(&base, "turn-resume-1").unwrap_err();
        assert!(err.to_string().contains("仅已暂停任务可继续"), "{err}");
        assert_eq!(
            load_task(&base, "turn-resume-1").unwrap().unwrap()["status"],
            json!("done"),
            "终态状态不变"
        );
        // cancelled 同样拒绝
        record(&base, "turn-resume-2", "browser_read", Some("tab-1"));
        finish_browser_task(&base, "turn-resume-2", "cancelled").unwrap();
        let err = resume_task_at(&base, "turn-resume-2").unwrap_err();
        assert!(err.to_string().contains("仅已暂停任务可继续"), "{err}");
        // paused → paused 不存在；不存在任务
        let err = resume_task_at(&base, "turn-missing").unwrap_err();
        assert!(err.to_string().contains("任务不存在"), "{err}");
        // pause 不存在任务
        let err = pause_task_at(&base, "turn-missing").unwrap_err();
        assert!(err.to_string().contains("任务不存在"), "{err}");
    }
}
