//! 建议卡用户状态命令（票 2.6）：列出建议（2.7 将补上接受事务命令）。

use std::path::PathBuf;
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::errors::AppError;

fn app_config_base(app: &AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
}

/// 列出 `user-state/suggestions/*.json`（按 createdAt 倒序）。
#[tauri::command]
pub async fn suggestions_list(app: AppHandle) -> Result<Vec<Value>, AppError> {
    crate::suggestion::list_suggestions(&app_config_base(&app))
}

/// 拒绝一条建议（可指定某 hunk）：只改状态，绝不改文档。
#[tauri::command]
pub async fn suggestion_reject(
    app: AppHandle,
    turn_id: String,
    hunk_id: Option<String>,
) -> Result<Value, AppError> {
    crate::suggestion::reject_suggestion(&app_config_base(&app), &turn_id, hunk_id.as_deref())
}

/// 接受一条建议（只更新用户状态 + 审计；文档应用由前端 CM6 事务完成）。
#[tauri::command]
pub async fn suggestion_accept(
    app: AppHandle,
    turn_id: String,
    hunk_id: Option<String>,
    undo_record: Option<Value>,
) -> Result<Value, AppError> {
    crate::suggestion::accept_suggestion(
        &app_config_base(&app),
        &turn_id,
        hunk_id.as_deref(),
        undo_record,
    )
}

/// 标记建议 stale（revision/anchor 不一致）：绝不覆盖用户编辑。
#[tauri::command]
pub async fn suggestion_stale(
    app: AppHandle,
    turn_id: String,
    hunk_id: Option<String>,
    reason: Option<String>,
) -> Result<Value, AppError> {
    crate::suggestion::mark_stale(
        &app_config_base(&app),
        &turn_id,
        hunk_id.as_deref(),
        reason.as_deref(),
    )
}
