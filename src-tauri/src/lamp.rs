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
#[derive(Debug, Clone, Default)]
pub struct LampStateInput {
    /// 用户显式交互（点击 / 长按 / 灯谜答对）直接指定的状态；最高优先级。
    pub interaction: Option<LampState>,
    /// 当前活动类型；`None` = 活动检测失败，保持上一状态。
    pub activity: Option<ActivityType>,
    /// 今日节日命中（`today_festival_hits` 非空，设计 D7）；命中即切节日状态。
    pub festival_hit: Option<FestivalHit>,
    /// 是否闲置超时。
    pub idle: bool,
}

/// 按优先级裁决灯宠状态：交互 > 节日命中 > 活动推导 > 闲置（设计 D2 / D7）。
///
/// - 交互存在 → 直接采用（用户显式动作最高优先）。
/// - 节日命中 → `festival`（节日是活动推导的输入，命中即优先于活动）。
/// - 活动可推导 → 采用活动状态。
/// - 活动检测失败（`None`）→ 保持上一状态（不因检测失败乱切）。
/// - 闲置超时 → `idle`；兜底无上一状态时回落 `idle`。
///
/// 节日失效（命中变 `None`）即落回活动推导状态——状态是派生态、不持久，
/// 每次按当前命中重算（设计 D2「状态不落 user 层」）。
pub fn resolve_lamp_state(previous: Option<LampState>, input: &LampStateInput) -> LampState {
    if let Some(state) = input.interaction {
        return state;
    }
    if input.festival_hit.is_some() {
        return LampState::Festival;
    }
    if let Some(activity) = input.activity {
        return activity.to_state();
    }
    if let Some(previous) = previous {
        // 活动检测失败：保持上一状态，闲置不覆盖（它只在无活动时生效）。
        if input.idle {
            return LampState::Idle;
        }
        return previous;
    }
    if input.idle {
        return LampState::Idle;
    }
    LampState::Idle
}

/// 节日命中（灯宠消费端视图，设计 D7）：只取灯宠需要的字段，不引 `festival`
/// 模块类型进状态机内核（`festival` 命中由宿主读出后转成此结构）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FestivalHit {
    pub id: String,
    pub label: String,
    /// 节日主题 id（`themeId`）：仅作素材选择的候选键，**不写 `activeThemeId`**。
    pub theme_id: String,
}

impl From<&crate::festival::FestivalHit> for FestivalHit {
    fn from(hit: &crate::festival::FestivalHit) -> Self {
        Self {
            id: hit.id.clone(),
            label: hit.label.clone(),
            theme_id: hit.theme_id.clone(),
        }
    }
}

/// 成长值上限（设计 D6：上限与持久策略实现时定；先给保守上限）。
pub const LAMP_GROWTH_MAX: u32 = 100_000;

/// 今日公历月日（本地时区）。
fn today_solar() -> (u32, u32) {
    use chrono::Datelike;
    let now = chrono::Local::now();
    (now.month(), now.day())
}

/// 灯宠节日联动（设计 D7）：读 `today_festival_hits` 命中结果，命中即切
/// `festival` 状态并选节日素材；不写 `activeThemeId`、不调
/// `resolve_festival_theme_id`。节日失效（命中变空）回到活动推导状态。
///
/// 返回 `(推导状态, 素材解析结果, 告警)`；告警含节日规则 / 素材缺失的聚合提示。
pub fn resolve_lamp_festival(
    base: &Path,
    previous: Option<LampState>,
    input: &LampStateInput,
    today: (u32, u32),
    skin_id: Option<&str>,
    installed_ids: &[String],
) -> (LampState, LampAssetResolution, Vec<String>) {
    let (hits, mut warnings) = crate::festival::today_festival_hits(base, today);
    let hit = hits.first().map(FestivalHit::from);
    let with_hit = LampStateInput {
        festival_hit: hit,
        ..*input
    };
    let state = resolve_lamp_state(previous, &with_hit);
    let mut resolution = resolve_lamp_asset(state, skin_id, installed_ids);
    warnings.append(&mut resolution.warnings);
    (state, resolution, warnings)
}

/// 宿主入口：按当前日期与活动推导灯宠状态（含节日联动）。
pub fn resolve_lamp_state_for_host(
    base: &Path,
    previous: Option<LampState>,
    input: &LampStateInput,
    skin_id: Option<&str>,
    installed_ids: &[String],
) -> (LampState, LampAssetResolution, Vec<String>) {
    resolve_lamp_festival(base, previous, input, today_solar(), skin_id, installed_ids)
}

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
    if delta == 0 {
        return true;
    }
    let current = read_growth(base);
    let next = current.saturating_add(delta).min(LAMP_GROWTH_MAX);
    write_growth(base, next).is_ok()
}

/// 单次活动的成长值增量（设计 D6「阅读 / 写作 / AI / 浏览积累」）。
/// 单位是「次」而非时长：宿主按活动事件触发，不持有计时器。
pub const GROWTH_DELTA_READING: u32 = 2;
pub const GROWTH_DELTA_WRITING: u32 = 3;
pub const GROWTH_DELTA_AI: u32 = 2;
pub const GROWTH_DELTA_WEB: u32 = 1;

/// 活动→成长值增量。媒体 / 节日 / 休眠不积累（设计 D6 只列四类活动）。
pub fn growth_delta(activity: ActivityType) -> u32 {
    match activity {
        ActivityType::Reading => GROWTH_DELTA_READING,
        ActivityType::Writing => GROWTH_DELTA_WRITING,
        ActivityType::Ai => GROWTH_DELTA_AI,
        ActivityType::Web => GROWTH_DELTA_WEB,
        ActivityType::Media => 0,
    }
}

/// 记录一次活动并积累成长值（写 state 层；失败降级为不积累，返回 `false`）。
///
/// 灯宠开关关闭时**不积累**（`enabled` 由宿主从 `lamp_pet_enabled` 传入）——
/// 关闭的灯宠不该继续涨成长值。`activity` 为 `None`（活动检测失败）不积累。
pub fn record_lamp_activity(base: &Path, activity: Option<ActivityType>, enabled: bool) -> bool {
    if !enabled {
        return false;
    }
    let Some(activity) = activity else {
        return false;
    };
    accumulate_growth(base, growth_delta(activity))
}

/// state 层路径（与 config 的 `state/state.json` 同构）。
fn state_path(base: &Path) -> std::path::PathBuf {
    base.join("state").join("state.json")
}

/// 灯宠开关缺省语义：`None` = 开（向后兼容，设计 D6）。
pub fn lamp_pet_enabled(config: &AppConfig) -> bool {
    config.lamp_pet_enabled != Some(false)
}

/// 内置默认素材 id（设计 D3：素盏灵灯 + 内置光晕参数）。
pub const DEFAULT_LAMP_ASSET_ID: &str = "builtin-lamp";

/// 状态→素材 id 的内置映射（设计 D3，宿主行为单一真相源）。
pub fn default_asset_id(state: LampState) -> &'static str {
    match state {
        LampState::Reading => "lamp-reading",
        LampState::Ai => "lamp-ai",
        LampState::Writing => "lamp-writing",
        LampState::Media => "lamp-media",
        LampState::Web => "lamp-web",
        LampState::Festival => "lamp-festival",
        LampState::Idle => "lamp-idle",
    }
}

/// 内置默认台词（设计 D4：素材文档的 7 状态台词表直接入库为内置 content）。
pub fn default_lines(state: LampState) -> &'static [&'static str] {
    match state {
        LampState::Reading => &["青灯伴卷，静阅时光"],
        LampState::Ai => &["一灯启思，为你寻光"],
        LampState::Writing => &["灯前落笔，静待灵感"],
        LampState::Media => &["灯火相伴，且听且看"],
        LampState::Web => &["循光而往，遍览知闻"],
        LampState::Festival => &["灯火良宵，共赴佳期"],
        LampState::Idle => &["灯息暂歇，静待唤我"],
    }
}

/// 灯宠素材解析结果：选中的素材 id + 聚合告警（缺失回落时非空）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LampAssetResolution {
    pub asset_id: String,
    pub warnings: Vec<String>,
}

/// 按状态选素材 id（状态→素材映射是宿主行为，设计 D3）。
///
/// 优先取 `lampPetSkinId` 指定的皮肤素材（若已安装且存在）；否则取内置映射
/// `default_asset_id(state)`。素材 id 在已安装素材表中不存在时回落内置默认
/// 并聚合一条告警——不崩溃、不空白。
pub fn resolve_lamp_asset(
    state: LampState,
    skin_id: Option<&str>,
    installed_ids: &[String],
) -> LampAssetResolution {
    let mut warnings = Vec::new();
    let mut wanted = Vec::new();
    if let Some(skin) = skin_id.filter(|s| !s.trim().is_empty()) {
        wanted.push(skin.to_string());
    }
    wanted.push(default_asset_id(state).to_string());

    for id in &wanted {
        if installed_ids.iter().any(|installed| installed == id) {
            return LampAssetResolution {
                asset_id: id.clone(),
                warnings,
            };
        }
    }

    let fallback = DEFAULT_LAMP_ASSET_ID.to_string();
    warnings.push(format!(
        "灯宠素材 {} 均未安装（状态 {}），已回落内置默认 {fallback}",
        wanted.join(" / "),
        state.as_str()
    ));
    LampAssetResolution {
        asset_id: fallback,
        warnings,
    }
}

/// 灯宠台词池：按状态取台词（状态→台词池映射是宿主行为，设计 D4）。
/// 池为空时回落内置默认并聚合一条告警。
pub fn lamp_lines_for_state(state: LampState, pool: &[String]) -> (Vec<String>, Vec<String>) {
    if !pool.is_empty() {
        return (pool.to_vec(), Vec::new());
    }
    (
        default_lines(state).iter().map(|s| s.to_string()).collect(),
        vec![format!(
            "灯宠状态 {} 的台词池为空，已回落内置默认台词",
            state.as_str()
        )],
    )
}

/// 从台词池随机取一句（点击灯宠，设计 D4）。
///
/// 用调用方给的 `seed` 做确定性选择（`seed` 由交互事件递增 / 时间戳派生），
/// 保证可测且不引第三方随机依赖。池空返回 `None`（调用方走回落）。
pub fn pick_line(pool: &[String], seed: u64) -> Option<String> {
    if pool.is_empty() {
        return None;
    }
    let idx = (seed as usize) % pool.len();
    pool.get(idx).cloned()
}

/// 供灯宠消费端复用的灯谜入口：直接转调 `festival` 模块（计分是宿主行为，
/// 不进 content 包）。灯宠不持有灯谜逻辑，只持有「复用 festival」这一桥。
pub fn riddle_next(base: &Path, index: u32) -> Result<crate::festival::RiddleQuestion, AppError> {
    crate::festival::riddle_next_at(base, index)
}

/// 灯谜判分（复用 `festival`）。
pub fn riddle_judge(
    base: &Path,
    index: u32,
    answer: &str,
    prior_score: u32,
) -> Result<crate::festival::RiddleJudgeResult, AppError> {
    crate::festival::riddle_judge_at(base, index, answer, prior_score)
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
                festival_hit: Some(FestivalHit {
                    id: "lantern-festival".into(),
                    label: "元宵节".into(),
                    theme_id: "festival-lantern".into(),
                }),
                idle: true,
            },
        );
        assert_eq!(got, LampState::Festival, "交互最高优先");
    }

    #[test]
    fn 节日命中切festival且优先于活动与闲置() {
        let got = resolve_lamp_state(
            Some(LampState::Reading),
            &LampStateInput {
                interaction: None,
                activity: Some(ActivityType::Reading),
                festival_hit: Some(FestivalHit {
                    id: "lantern-festival".into(),
                    label: "元宵节".into(),
                    theme_id: "festival-lantern".into(),
                }),
                idle: true,
            },
        );
        assert_eq!(got, LampState::Festival, "节日命中优先于活动推导与闲置");
    }

    #[test]
    fn 节日失效回落活动推导状态() {
        let hit = Some(FestivalHit {
            id: "lantern-festival".into(),
            label: "元宵节".into(),
            theme_id: "festival-lantern".into(),
        });
        let with_hit = resolve_lamp_state(
            Some(LampState::Idle),
            &LampStateInput {
                activity: Some(ActivityType::Writing),
                festival_hit: hit.clone(),
                ..Default::default()
            },
        );
        assert_eq!(with_hit, LampState::Festival, "命中时切节日");
        let without_hit = resolve_lamp_state(
            Some(LampState::Idle),
            &LampStateInput {
                activity: Some(ActivityType::Writing),
                festival_hit: None,
                ..Default::default()
            },
        );
        assert_eq!(without_hit, LampState::Writing, "失效后回活动推导");
    }

    #[test]
    fn 闲置超时切idle() {
        let got = resolve_lamp_state(
            Some(LampState::Reading),
            &LampStateInput {
                interaction: None,
                activity: None,
                festival_hit: None,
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
    fn 状态映射内置素材id唯一且全覆盖() {
        let mut seen = std::collections::HashSet::new();
        for state in LampState::ALL {
            let id = default_asset_id(state);
            assert!(seen.insert(id), "状态素材 id 重复: {id}");
        }
        assert_eq!(seen.len(), 7);
        assert_eq!(default_asset_id(LampState::Reading), "lamp-reading");
        assert_eq!(default_asset_id(LampState::Idle), "lamp-idle");
    }

    #[test]
    fn 素材解析优先皮肤且命中已安装() {
        let installed = vec!["skin-a".to_string(), "lamp-reading".to_string()];
        let got = resolve_lamp_asset(LampState::Reading, Some("skin-a"), &installed);
        assert_eq!(got.asset_id, "skin-a", "已安装皮肤应优先");
        assert!(got.warnings.is_empty(), "命中不得告警");
    }

    #[test]
    fn 素材解析皮肤缺失回落状态映射() {
        let installed = vec!["lamp-reading".to_string()];
        let got = resolve_lamp_asset(LampState::Reading, Some("missing-skin"), &installed);
        assert_eq!(got.asset_id, "lamp-reading", "皮肤缺失应回落状态映射");
        assert!(got.warnings.is_empty(), "回落到已安装映射不算缺失");
    }

    #[test]
    fn 素材解析全缺失回落内置默认并聚合告警() {
        let installed: Vec<String> = Vec::new();
        let got = resolve_lamp_asset(LampState::Ai, Some("nope"), &installed);
        assert_eq!(got.asset_id, DEFAULT_LAMP_ASSET_ID);
        assert_eq!(got.warnings.len(), 1, "应聚合一条告警");
        assert!(got.warnings[0].contains("nope"), "告警应点名缺失 id");
    }

    #[test]
    fn 台词池非空直用() {
        let pool = vec!["甲".to_string(), "乙".to_string()];
        let (lines, warnings) = lamp_lines_for_state(LampState::Writing, &pool);
        assert_eq!(lines, pool);
        assert!(warnings.is_empty());
    }

    #[test]
    fn 台词池为空回落内置并聚合告警() {
        let (lines, warnings) = lamp_lines_for_state(LampState::Festival, &[]);
        assert_eq!(lines, vec!["灯火良宵，共赴佳期".to_string()]);
        assert_eq!(warnings.len(), 1);
    }

    #[test]
    fn 点击按种子确定性取台词() {
        let pool = vec!["甲".to_string(), "乙".to_string(), "丙".to_string()];
        assert_eq!(pick_line(&pool, 0).as_deref(), Some("甲"));
        assert_eq!(pick_line(&pool, 1).as_deref(), Some("乙"));
        assert_eq!(pick_line(&pool, 3).as_deref(), Some("甲"), "取模轮转");
        assert_eq!(pick_line(&[], 0), None, "空池返回 None");
    }

    #[test]
    fn 灯谜复用festival出题与判分() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path();
        std::fs::create_dir_all(base.join("extensions/lamp-riddles")).unwrap();
        std::fs::write(
            base.join("extensions/lamp-riddles/manifest.json"),
            r#"{"id":"lamp-riddles","name":"灯谜","version":"1.0.0","description":"d",
                "source":"user","kind":"content",
                "contributes":{"content":[{"id":"r1","type":"riddle",
                    "payload":{"question":"？","answer":"月"}}]},
                "permissions":["content:read"]}"#,
        )
        .unwrap();
        std::fs::write(base.join("extensions/lamp-riddles/SKILL.md"), "# 灯谜\n").unwrap();

        let q = riddle_next(base, 0).expect("应出题");
        assert_eq!(q.id, "r1");
        let judged = riddle_judge(base, 0, "月", 0).expect("应判分");
        assert!(judged.correct);
        assert_eq!(judged.score, 1);
    }

    #[test]
    fn 四类活动按增量积累成长值() {
        let cases = [
            (ActivityType::Reading, GROWTH_DELTA_READING),
            (ActivityType::Writing, GROWTH_DELTA_WRITING),
            (ActivityType::Ai, GROWTH_DELTA_AI),
            (ActivityType::Web, GROWTH_DELTA_WEB),
        ];
        for (activity, delta) in cases {
            assert!(delta > 0, "{activity:?} 应积累");
            let dir = tempfile::tempdir().unwrap();
            assert!(record_lamp_activity(dir.path(), Some(activity), true));
            assert_eq!(read_growth(dir.path()), delta, "{activity:?}");
        }
    }

    #[test]
    fn 影音活动不积累成长值() {
        let dir = tempfile::tempdir().unwrap();
        record_lamp_activity(dir.path(), Some(ActivityType::Media), true);
        assert_eq!(read_growth(dir.path()), 0, "影音不积累");
    }

    #[test]
    fn 灯宠关闭时不积累() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!record_lamp_activity(
            dir.path(),
            Some(ActivityType::Reading),
            false
        ));
        assert_eq!(read_growth(dir.path()), 0, "关闭的灯宠不该涨成长值");
    }

    #[test]
    fn 活动检测失败不积累() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!record_lamp_activity(dir.path(), None, true));
        assert_eq!(read_growth(dir.path()), 0);
    }

    #[test]
    fn 成长值积累到上限后不再增长() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path();
        assert!(write_growth(base, LAMP_GROWTH_MAX).is_ok());
        assert!(record_lamp_activity(
            base,
            Some(ActivityType::Writing),
            true
        ));
        assert_eq!(read_growth(base), LAMP_GROWTH_MAX, "上限后不得再涨");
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

    fn 节日命中(id: &str) -> FestivalHit {
        FestivalHit {
            id: id.into(),
            label: "元宵节".into(),
            theme_id: "festival-lantern".into(),
        }
    }

    #[test]
    fn 节日命中切festival并选节日素材且不改active_theme() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path();
        // 2 月 24 日命中元宵（公历映射）；写用户覆盖以隔离宿主默认差异。
        std::fs::create_dir_all(base.join("user")).unwrap();
        std::fs::write(
            base.join("user").join("festival-calendar.json"),
            r#"{"items":[{"id":"lantern-festival","label":"元宵节","calendar":"solar",
                "month":2,"day":24,"themeId":"festival-lantern","activity":"lantern"}]}"#,
        )
        .unwrap();
        // activeThemeId 预置为 user-theme，验证灯宠路径不写它。
        std::fs::create_dir_all(base.join("user")).unwrap();
        std::fs::write(
            base.join("user").join("settings.json"),
            r#"{"activeThemeId":"user-theme"}"#,
        )
        .unwrap();

        let installed = vec!["lamp-festival".to_string(), "lamp-reading".to_string()];
        let input = LampStateInput::default();
        let (state, resolution, warnings) = resolve_lamp_festival(
            base,
            Some(LampState::Reading),
            &input,
            (2, 24),
            None,
            &installed,
        );

        assert_eq!(state, LampState::Festival, "命中即切节日");
        assert_eq!(resolution.asset_id, "lamp-festival", "选节日素材");
        assert!(warnings.is_empty(), "命中且素材齐备不应告警：{warnings:?}");

        let config = crate::config::load_config_at(base).unwrap();
        assert_eq!(
            config.active_theme_id.as_deref(),
            Some("user-theme"),
            "灯宠不得改 activeThemeId"
        );
    }

    #[test]
    fn 节日失效回落活动推导且不改active_theme() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path();
        std::fs::create_dir_all(base.join("user")).unwrap();
        std::fs::write(
            base.join("user").join("festival-calendar.json"),
            r#"{"items":[{"id":"lantern-festival","label":"元宵节","calendar":"solar",
                "month":2,"day":24,"themeId":"festival-lantern","activity":"lantern"}]}"#,
        )
        .unwrap();
        std::fs::write(
            base.join("user").join("settings.json"),
            r#"{"activeThemeId":"user-theme"}"#,
        )
        .unwrap();

        let installed = vec!["lamp-reading".to_string()];
        let input = LampStateInput {
            activity: Some(ActivityType::Reading),
            ..Default::default()
        };
        // 非节日日期（1 月 2 日）→ 失效，回活动推导。
        let (state, resolution, _) = resolve_lamp_festival(
            base,
            Some(LampState::Festival),
            &input,
            (1, 2),
            None,
            &installed,
        );

        assert_eq!(state, LampState::Reading, "失效后回活动推导");
        assert_eq!(resolution.asset_id, "lamp-reading", "回活动素材");
        let config = crate::config::load_config_at(base).unwrap();
        assert_eq!(config.active_theme_id.as_deref(), Some("user-theme"));
    }

    #[test]
    fn 节日命中优先于活动推导() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path();
        std::fs::create_dir_all(base.join("user")).unwrap();
        std::fs::write(
            base.join("user").join("festival-calendar.json"),
            r#"{"items":[{"id":"lantern-festival","label":"元宵节","calendar":"solar",
                "month":2,"day":24,"themeId":"festival-lantern","activity":"lantern"}]}"#,
        )
        .unwrap();
        let installed = vec!["lamp-festival".to_string()];
        let input = LampStateInput {
            activity: Some(ActivityType::Writing),
            ..Default::default()
        };
        let (state, resolution, _) = resolve_lamp_festival(
            base,
            Some(LampState::Idle),
            &input,
            (2, 24),
            None,
            &installed,
        );
        assert_eq!(state, LampState::Festival, "命中优先于活动推导");
        assert_eq!(resolution.asset_id, "lamp-festival");
    }

    #[test]
    fn 节日素材缺失回落内置默认并聚合告警() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path();
        std::fs::create_dir_all(base.join("user")).unwrap();
        std::fs::write(
            base.join("user").join("festival-calendar.json"),
            r#"{"items":[{"id":"lantern-festival","label":"元宵节","calendar":"solar",
                "month":2,"day":24,"themeId":"festival-lantern","activity":"lantern"}]}"#,
        )
        .unwrap();
        let installed: Vec<String> = Vec::new();
        let (state, resolution, warnings) = resolve_lamp_festival(
            base,
            Some(LampState::Reading),
            &LampStateInput::default(),
            (2, 24),
            None,
            &installed,
        );
        assert_eq!(state, LampState::Festival);
        assert_eq!(
            resolution.asset_id, DEFAULT_LAMP_ASSET_ID,
            "缺失回落内置默认"
        );
        assert_eq!(warnings.len(), 1, "聚合一条告警");
    }

    #[test]
    fn 节日命中结构可转调自festival命中() {
        let hit = crate::festival::FestivalHit {
            id: "lantern-festival".into(),
            label: "元宵节".into(),
            calendar: "solar".into(),
            month: 2,
            day: 24,
            theme_id: "festival-lantern".into(),
            activity: Some("lantern".into()),
        };
        let converted = FestivalHit::from(&hit);
        assert_eq!(converted.id, "lantern-festival");
        assert_eq!(converted.theme_id, "festival-lantern");
        assert_eq!(converted, 节日命中("lantern-festival"));
    }
}
