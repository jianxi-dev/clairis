use serde::Deserialize;
use tauri::AppHandle;

use crate::config::{self};
use crate::errors::AppError;
use crate::lamp::{self, ActivityType};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LampActivityInput {
    pub activity: String,
}

/// 灯宠成长值（lamp-pet / D6）：读当前成长值（state 层，缺失 / 损坏 → 0）。
#[tauri::command]
pub async fn lamp_growth(app: AppHandle) -> Result<u32, AppError> {
    let base = config::config_base(&app);
    tauri::async_runtime::spawn_blocking(move || lamp::read_growth(&base))
        .await
        .map_err(|e| AppError::Io {
            context: "lamp growth task join".into(),
            source: std::io::Error::other(e.to_string()),
        })
}

/// 记录一次活动并积累灯宠成长值（写 state 层；写失败降级为不积累）。
/// 灯宠开关关闭时不积累。
#[tauri::command]
pub async fn lamp_record_activity(
    app: AppHandle,
    input: LampActivityInput,
) -> Result<bool, AppError> {
    let base = config::config_base(&app);
    let config = config::load_config(&app).await?;
    let activity = parse_activity(&input.activity);
    tauri::async_runtime::spawn_blocking(move || {
        lamp::record_lamp_activity(&base, activity, lamp::lamp_pet_enabled(&config))
    })
    .await
    .map_err(|e| AppError::Io {
        context: "lamp activity task join".into(),
        source: std::io::Error::other(e.to_string()),
    })
}

fn parse_activity(raw: &str) -> Option<ActivityType> {
    match raw {
        "reading" => Some(ActivityType::Reading),
        "writing" => Some(ActivityType::Writing),
        "ai" => Some(ActivityType::Ai),
        "web" => Some(ActivityType::Web),
        "media" => Some(ActivityType::Media),
        _ => None,
    }
}
