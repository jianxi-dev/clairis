//! 灯宠状态机与成长值（lamp-pet 票1 / 设计 D2、D6）。
//!
//! 灯宠是独立功能域：7 个状态每次只有一个生效，由宿主按优先级推导：
//! 用户显式交互 > 活动推导 > 节日命中 > 闲置超时。
//! 本模块只承载**纯函数内核**（可测）与成长值的 state 层读写（失败降级，
//! 不阻塞启动）；素材 / 台词 / 渲染是后续票的宿主行为。
//!
//! 状态是派生态：不落 user 层、每次启动按活动重算。成长值同为派生状态，
//! 落 `state/state.json`，不进 user 层、不归 patch 管（与 recentFiles 同构）。

use serde::{Deserialize, Serialize};
use std::path::Path;

use crate::config::{self, AppConfig};
use crate::errors::AppError;

/// 灯宠 7 状态闭集（设计 D2）。序列化为 camelCase 小写，与前端契约一致。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LampState {
    /// 专注阅读：打开文档 / PDF / Markdown 阅读。
    Reading,
    /// AI 思考：AI 提问 / 生成 / 思路梳理。
    Ai,
    /// 写作模式：新建笔记 / 写方案 / 创作。
    Writing,
    /// 影音休闲：音视频播放。
    Media,
    /// 网页浏览：网页加载 / 查阅资料。
    Web,
    /// 节日：`today_festival_hits` 命中。
    Festival,
    /// 休眠：闲置超时 / 后台。
    Idle,
}

impl LampState {
    /// 7 状态闭集：序列化字符串的全部取值，供测试与前端契约锁定。
    pub const ALL: [LampState; 7] = [
        LampState::Reading,
        LampState::Ai,
        LampState::Writing,
        LampState::Media,
        LampState::Web,
        LampState::Festival,
        LampState::Idle,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            LampState::Reading => "reading",
            LampState::Ai => "ai",
            LampState::Writing => "writing",
            LampState::Media => "media",
            LampState::Web => "web",
            LampState::Festival => "festival",
            LampState::Idle => "idle",
        }
    }
}

/// 当前活动类型（宿主从应用状态推导的输入，设计 D2「活动推导」）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ActivityType {
    /// 打开文档 / PDF / Markdown 阅读。
    Reading,
    /// AI 提问 / 生成 / 思路梳理。
    Ai,
    /// 新建笔记 / 写方案 / 创作。
    Writing,
    /// 音视频播放。
    Media,
    /// 网页加载 / 查阅资料。
    Web,
}

impl ActivityType {
    fn to_state(self) -> LampState {
        match self {
            ActivityType::Reading => LampState::Reading,
            ActivityType::Ai => LampState::Ai,
            ActivityType::Writing => LampState::Writing,
            ActivityType::Media => LampState::Media,
            ActivityType::Web => LampState::Web,
        }
    }
}

/// 状态推导输入（纯函数内核的可测边界）。
#[derive(Debug, Clone, Copy, Default)]
pub struct LampStateInput {
    /// 用户显式交互（点击 / 长按 / 灯谜答对）直接指定的状态；最高优先级。
    pub interaction: Option<LampState>,
    /// 当前活动类型；`None` = 活动检测失败，保持上一状态。
    pub activity: Option<ActivityType>,
    /// 节日是否命中（`today_festival_hits` 非空）。
    pub festival_hit: bool,
    /// 是否闲置超时。
    pub idle: bool,
}

/// 按优先级裁决灯宠状态：交互 > 活动推导 > 节日命中 > 闲置。
///
/// - 交互存在 → 直接采用（用户显式动作最高优先）。
/// - 活动可推导 → 采用活动状态。
/// - 活动检测失败（`None`）→ **保持上一状态**（不因检测失败乱切）。
/// - 节日命中 → `festival`。
/// - 闲置超时 → `idle`。
/// - 兜底：无上一状态时回落 `idle`（首次启动无活动）。
pub fn resolve_lamp_state(previous: Option<LampState>, input: &LampStateInput) -> LampState {
    if let Some(state) = input.interaction {
        return state;
    }
    if let Some(activity) = input.activity {
        return activity.to_state();
    }
    if let Some(previous) = previous {
        // 活动检测失败：保持上一状态，节日 / 闲置不覆盖（它们只在无活动时生效）。
        if input.festival_hit {
            return LampState::Festival;
        }
        if input.idle {
            return LampState::Idle;
        }
        return previous;
    }
    if input.festival_hit {
        return LampState::Festival;
    }
    if input.idle {
        return LampState::Idle;
    }
    LampState::Idle
}

/// 成长值上限（设计 D6：上限与持久策略实现时定；先给保守上限）。
pub const LAMP_GROWTH_MAX: u32 = 100_000;

/// 读 state 层成长值（缺失 / 损坏 → 0，不阻塞启动）。
pub fn read_growth(base: &Path) -> u32 {
    let path = state_path(base);
    let Ok(data) = std::fs::read_to_string(&path) else {
        return 0;
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&data) else {
        return 0;
    };
    value
        .get("lampPetGrowth")
        .and_then(serde_json::Value::as_u64)
        .map(|v| v.min(u64::from(LAMP_GROWTH_MAX)) as u32)
        .unwrap_or(0)
}

/// 写 state 层成长值：合并进现有 state 对象（保留 recentFiles 等其他键），
/// 原子写。失败返回 `Err`，由调用方降级（不积累、不阻塞启动）。
pub fn write_growth(base: &Path, growth: u32) -> Result<(), AppError> {
    let path = state_path(base);
    let mut state = match std::fs::read_to_string(&path) {
        Ok(data) => serde_json::from_str::<serde_json::Value>(&data)
            .map_err(|e| config::json_err("state", e))?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => serde_json::json!({}),
        Err(e) => {
            return Err(AppError::Io {
                context: "read state".into(),
                source: e,
            })
        }
    };
    if !state.is_object() {
        state = serde_json::json!({});
    }
    state["lampPetGrowth"] = serde_json::json!(growth);
    let data = serde_json::to_vec_pretty(&state).map_err(|e| config::json_err("state", e))?;
    config::atomic_write(&path, &data)
}

/// 积累成长值（读 → 加 → 写），写失败降级为不积累（返回 `false`，不阻塞启动）。
pub fn accumulate_growth(base: &Path, delta: u32) -> bool {
    let current = read_growth(base);
    let next = current.saturating_add(delta).min(LAMP_GROWTH_MAX);
    write_growth(base, next).is_ok()
}

/// state 层路径（与 config 的 `state/state.json` 同构）。
fn state_path(base: &Path) -> std::path::PathBuf {
    base.join("state").join("state.json")
}

/// 灯宠开关缺省语义：`None` = 开（向后兼容，设计 D6）。
pub fn lamp_pet_enabled(config: &AppConfig) -> bool {
    config.lamp_pet_enabled != Some(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 七状态闭集且序列化唯一() {
        let mut seen = std::collections::HashSet::new();
        for state in LampState::ALL {
            let json = serde_json::to_string(&state).unwrap();
            assert!(json.starts_with('"') && json.ends_with('"'), "{json}");
            let s = state.as_str();
            assert!(seen.insert(s), "状态字符串重复: {s}");
        }
        assert_eq!(seen.len(), 7);
        assert_eq!(
            serde_json::to_string(&LampState::Reading).unwrap(),
            "\"reading\""
        );
        assert_eq!(
            serde_json::to_string(&LampState::Festival).unwrap(),
            "\"festival\""
        );
        assert_eq!(serde_json::to_string(&LampState::Idle).unwrap(), "\"idle\"");
    }

    #[test]
    fn 活动推导为对应状态() {
        let cases = [
            (ActivityType::Reading, LampState::Reading),
            (ActivityType::Ai, LampState::Ai),
            (ActivityType::Writing, LampState::Writing),
            (ActivityType::Media, LampState::Media),
            (ActivityType::Web, LampState::Web),
        ];
        for (activity, expected) in cases {
            let got = resolve_lamp_state(
                Some(LampState::Idle),
                &LampStateInput {
                    activity: Some(activity),
                    ..Default::default()
                },
            );
            assert_eq!(got, expected, "{activity:?}");
        }
    }

    #[test]
    fn 活动检测失败保持上一状态() {
        let got = resolve_lamp_state(
            Some(LampState::Reading),
            &LampStateInput {
                activity: None,
                ..Default::default()
            },
        );
        assert_eq!(got, LampState::Reading, "检测失败不得切状态");
    }

    #[test]
    fn 交互优先级高于活动与节日() {
        let got = resolve_lamp_state(
            Some(LampState::Idle),
            &LampStateInput {
                interaction: Some(LampState::Festival),
                activity: Some(ActivityType::Reading),
                festival_hit: true,
                idle: true,
            },
        );
        assert_eq!(got, LampState::Festival, "交互最高优先");
    }

    #[test]
    fn 节日命中切festival且优先于闲置() {
        let got = resolve_lamp_state(
            Some(LampState::Reading),
            &LampStateInput {
                interaction: None,
                activity: None,
                festival_hit: true,
                idle: true,
            },
        );
        assert_eq!(got, LampState::Festival);
    }

    #[test]
    fn 闲置超时切idle() {
        let got = resolve_lamp_state(
            Some(LampState::Reading),
            &LampStateInput {
                interaction: None,
                activity: None,
                festival_hit: false,
                idle: true,
            },
        );
        assert_eq!(got, LampState::Idle);
    }

    #[test]
    fn 无上一状态且无活动回落idle() {
        let got = resolve_lamp_state(None, &LampStateInput::default());
        assert_eq!(got, LampState::Idle);
    }

    #[test]
    fn 成长值读写往返且上限钳制() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path();
        assert_eq!(read_growth(base), 0, "缺失 state 应为 0");
        assert!(accumulate_growth(base, 5));
        assert_eq!(read_growth(base), 5);
        assert!(accumulate_growth(base, 7));
        assert_eq!(read_growth(base), 12);
        // 上限
        assert!(write_growth(base, LAMP_GROWTH_MAX + 1000).is_ok());
        assert_eq!(read_growth(base), LAMP_GROWTH_MAX, "读回应钳到上限");
    }

    #[test]
    fn 成长值写失败降级不阻塞() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path();
        // 用目录占用 state 文件路径 → 原子写必然失败
        std::fs::create_dir_all(base.join("state")).unwrap();
        std::fs::create_dir(base.join("state").join("state.json")).unwrap();
        assert!(!accumulate_growth(base, 1), "写失败应返回 false（降级）");
    }

    #[test]
    fn 成长值保留state其他键() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path();
        std::fs::create_dir_all(base.join("state")).unwrap();
        std::fs::write(
            base.join("state").join("state.json"),
            r#"{"recentFiles":[{"path":"/tmp/a.md"}],"scrollPositions":{}}"#,
        )
        .unwrap();
        assert!(accumulate_growth(base, 3));
        let raw = std::fs::read_to_string(base.join("state").join("state.json")).unwrap();
        assert!(raw.contains("recentFiles"), "不得冲掉其他 state 键: {raw}");
        assert!(raw.contains("lampPetGrowth"));
    }
}
