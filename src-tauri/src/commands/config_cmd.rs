use tauri::AppHandle;

use crate::config;
use crate::config::AppConfig;
use crate::errors::AppError;
use crate::extensions::ExtensionsSnapshot;

/// Load configuration from disk.
#[tauri::command]
pub async fn load_config(app: AppHandle) -> Result<AppConfig, AppError> {
    config::load_config(&app).await
}

/// Save configuration to disk.
#[tauri::command]
pub async fn save_config(app: AppHandle, config: AppConfig) -> Result<(), AppError> {
    config::save_config(&app, &config).await
}

/// List config snapshots, oldest first.
#[tauri::command]
pub async fn list_config_snapshots(app: AppHandle) -> Result<Vec<String>, AppError> {
    config::list_config_snapshots(&app).await
}

/// 本机已安装字体族（#1136 / #1178，含本地化名）；非 macOS 返回空数组，枚举失败返回明确错误。
#[tauri::command]
pub fn list_system_fonts() -> Result<Vec<crate::fonts::FontFamily>, String> {
    crate::fonts::list_system_fonts()
}

/// Restore a config snapshot; the current state is snapshotted first.
#[tauri::command]
pub async fn restore_config_snapshot(app: AppHandle, name: String) -> Result<AppConfig, AppError> {
    config::restore_config_snapshot(&app, &name).await
}

/// 事务级全环境迁移快照（MIG-3）：`user/`、`extensions/`、`theme.toml`、
/// `snippets/`、`templates/` 全量复制进 `snapshots/migration-<RFC3339>[-<reason>]/`。
#[tauri::command]
pub async fn create_migration_snapshot(
    app: AppHandle,
    reason: Option<String>,
) -> Result<String, AppError> {
    config::create_migration_snapshot(&app, reason).await
}

/// 一键回退到指定迁移快照；回退前再拍一份 `reason=pre-restore` 快照。
#[tauri::command]
pub async fn restore_migration_snapshot(app: AppHandle, name: String) -> Result<(), AppError> {
    config::restore_migration_snapshot(&app, name).await
}

#[tauri::command]
pub async fn list_migration_snapshots(
    app: AppHandle,
) -> Result<Vec<config::MigrationSnapshotInfo>, AppError> {
    config::list_migration_snapshots(&app).await
}

/// 回滚某个数据面的用户覆盖（`user/<id>.json`）；只动用户覆盖层，不写默认文件。
/// `name` 省略时回滚该面最新快照。
#[tauri::command]
pub async fn restore_surface_snapshot(
    app: AppHandle,
    id: String,
    name: Option<String>,
) -> Result<(), AppError> {
    config::restore_surface_snapshot(&config::config_base(&app), &id, name.as_deref())
}

/// 保存某个数据面的用户覆盖（票 1.4）：写前校验 + 快照 + 原子写，只动 user 层。
/// `items` 为 null 时删除覆盖（恢复默认）。
#[tauri::command]
pub async fn save_surface_override(
    app: AppHandle,
    id: String,
    items: Option<serde_json::Value>,
) -> Result<(), AppError> {
    let base = config::config_base(&app);
    crate::surfaces::save_surface_override(&base, &id, items)
}

/// 按作用域清数据（design §D2 / #2765）：`derivedIndex` / `userState` /
/// `sourceConfig` 三作用域分别确认；清派生索引不触碰用户状态与数据源配置。
#[tauri::command]
pub async fn clear_data(
    app: AppHandle,
    scope: String,
) -> Result<config::ClearDataResult, AppError> {
    config::clear_data_at(&config::config_base(&app), &scope)
}

/// Get API key from system keyring.
#[tauri::command]
pub async fn get_api_key(service: String, account: String) -> Result<Option<String>, AppError> {
    config::get_api_key(&service, &account).await
}

/// Set API key in system keyring.
#[tauri::command]
pub async fn set_api_key(service: String, account: String, key: String) -> Result<(), AppError> {
    config::set_api_key(&service, &account, &key).await
}

/// Delete API key from system keyring.
#[tauri::command]
pub async fn delete_api_key(service: String, account: String) -> Result<(), AppError> {
    config::delete_api_key(&service, &account).await
}

/// Scan user extension directories (snippets / templates / theme.toml).
#[tauri::command]
pub fn list_extensions(app: AppHandle) -> Result<ExtensionsSnapshot, String> {
    Ok(crate::extensions::scan_extensions(&config::config_base(
        &app,
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_config_default() {
        let config = AppConfig::default();
        assert_eq!(config.font_size, Some(17.0));
        assert_eq!(
            config.ollama_endpoint,
            Some("http://localhost:11434".into())
        );
        assert_eq!(config.translation_provider, Some("ollama".into()));
    }
}
