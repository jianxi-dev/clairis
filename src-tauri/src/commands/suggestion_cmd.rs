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
