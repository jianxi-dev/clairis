//! 节日宿主行为（content-pack-festival-themes 票4 / 设计 D6）。
//!
//! 灯谜题库是 content（`kind=content` 包的 `contributes.content`，`type=riddle`）；
//! **答题计分是宿主行为**——本模块读 riddle content 出题、判分、计分，计分逻辑
//! 不进 content 包（content 只承载 `question` / `answer` / `hint`）。
//!
//! 只读：不写文件、不执行 content 内容。判分为文本归一化后的精确比对（去空白 /
//! 大小写 / 全半角标点），不引入第三方依赖。

use serde::{Deserialize, Serialize};
use std::path::Path;

use crate::errors::AppError;
use crate::extension_packages::enabled_contributions;

/// 内嵌农历日历表版本（唯一真相源）。表 `version` 低于此值即视为过旧，
/// 农历规则跳过并告警，公历规则仍生效（设计 D3）。
pub const LUNAR_CALENDAR_VERSION: u32 = 1;

const LUNAR_CALENDAR_JSON: &str = include_str!("resources/lunar-calendar.json");

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RiddleQuestion {
    pub id: String,
    pub question: String,
    pub hint: Option<String>,
}

#[derive(Debug, Clone)]
struct RiddleEntry {
    id: String,
    question: String,
    answer: String,
    hint: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RiddleJudgeResult {
    pub id: String,
    pub correct: bool,
    /// 归一化后的累计得分（答对题数）。
    pub score: u32,
    /// 本题是否答对（便于前端在阅读态逐题反馈）。
    pub answered_correctly: bool,
}

fn riddle_entries(content: &[serde_json::Value]) -> (Vec<RiddleEntry>, Vec<String>) {
    let mut entries = Vec::new();
    let mut skipped = Vec::new();
    for entry in content {
        let id = entry.get("id").and_then(|v| v.as_str()).unwrap_or("");
        if entry.get("type").and_then(|v| v.as_str()) != Some("riddle") {
            continue;
        }
        let Some(payload) = entry.get("payload").and_then(|v| v.as_object()) else {
            skipped.push(format!("内容 {id} 缺少 payload，已跳过"));
            continue;
        };
        let question = payload.get("question").and_then(|v| v.as_str());
        let answer = payload.get("answer").and_then(|v| v.as_str());
        let (Some(question), Some(answer)) = (question, answer) else {
            skipped.push(format!(
                "内容 {id} 的 riddle 缺少 question / answer，已跳过"
            ));
            continue;
        };
        if question.trim().is_empty() || answer.trim().is_empty() {
            skipped.push(format!("内容 {id} 的 riddle 题目或答案为空，已跳过"));
            continue;
        }
        let hint = payload
            .get("hint")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.to_string());
        entries.push(RiddleEntry {
            id: id.to_string(),
            question: question.to_string(),
            answer: answer.to_string(),
            hint,
        });
    }
    (entries, skipped)
}

fn load_entries(base: &Path) -> (Vec<RiddleEntry>, Vec<String>) {
    let (contributions, _) = enabled_contributions(base);
    riddle_entries(&contributions.content)
}

/// 出题：返回下一题（按 `index` 取模轮转）。无题报错。
pub fn riddle_next_at(base: &Path, index: u32) -> Result<RiddleQuestion, AppError> {
    let (entries, warnings) = load_entries(base);
    let Some(entry) = entries.get((index as usize) % entries.len().max(1)) else {
        return Err(AppError::Validation {
            context: "灯谜出题".into(),
            message: format!(
                "没有可用的灯谜题目（{}）",
                if warnings.is_empty() {
                    "content 贡献里无 riddle 项".to_string()
                } else {
                    warnings.join("；")
                }
            ),
        });
    };
    Ok(RiddleQuestion {
        id: entry.id.clone(),
        question: entry.question.clone(),
        hint: entry.hint.clone(),
    })
}

fn normalize_answer(value: &str) -> String {
    value
        .chars()
        .map(|c| match c {
            '，' | '。' | '、' | '？' | '！' | '；' | '：' | '（' | '）' | '「' | '」' | '『'
            | '』' => ' ',
            c => c,
        })
        .filter(|c| !c.is_whitespace())
        .collect::<String>()
        .to_lowercase()
}

/// 判分并计分：`index` 定位题目，`answer` 为作答；`prior_score` 为此前已答对题数，
/// 返回该题对错与累计得分。
pub fn riddle_judge_at(
    base: &Path,
    index: u32,
    answer: &str,
    prior_score: u32,
) -> Result<RiddleJudgeResult, AppError> {
    let (entries, warnings) = load_entries(base);
    let Some(entry) = entries.get((index as usize) % entries.len().max(1)) else {
        return Err(AppError::Validation {
            context: "灯谜判分".into(),
            message: format!(
                "没有可用的灯谜题目（{}）",
                if warnings.is_empty() {
                    "content 贡献里无 riddle 项".to_string()
                } else {
                    warnings.join("；")
                }
            ),
        });
    };
    let correct = normalize_answer(answer) == normalize_answer(&entry.answer);
    Ok(RiddleJudgeResult {
        id: entry.id.clone(),
        correct,
        score: prior_score + u32::from(correct),
        answered_correctly: correct,
    })
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RiddleJudgeInput {
    pub index: u32,
    pub answer: String,
    #[serde(default)]
    pub prior_score: u32,
}

#[tauri::command]
pub async fn festival_riddle_next(
    app: tauri::AppHandle,
    index: u32,
) -> Result<RiddleQuestion, AppError> {
    let base = crate::config::config_base(&app);
    tauri::async_runtime::spawn_blocking(move || riddle_next_at(&base, index))
        .await
        .map_err(|e| AppError::Io {
            context: "festival riddle next task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

#[tauri::command]
pub async fn festival_riddle_judge(
    app: tauri::AppHandle,
    input: RiddleJudgeInput,
) -> Result<RiddleJudgeResult, AppError> {
    let base = crate::config::config_base(&app);
    tauri::async_runtime::spawn_blocking(move || {
        riddle_judge_at(&base, input.index, &input.answer, input.prior_score)
    })
    .await
    .map_err(|e| AppError::Io {
        context: "festival riddle judge task join".into(),
        source: std::io::Error::other(e.to_string()),
    })?
}

// ── 农历日历表与今日命中（content-pack-festival-themes 票5 / 设计 D3）────────

/// 农历日历表（内嵌）：`version` + `entries`（农历月日 → 公历月日映射）。
#[derive(Debug, Clone, Deserialize)]
struct LunarCalendar {
    version: u32,
    #[serde(default)]
    entries: Vec<LunarEntry>,
}

#[derive(Debug, Clone, Deserialize)]
struct LunarEntry {
    #[serde(rename = "lunarMonth")]
    lunar_month: u32,
    #[serde(rename = "lunarDay")]
    lunar_day: u32,
    #[serde(rename = "solarMonth")]
    solar_month: u32,
    #[serde(rename = "solarDay")]
    solar_day: u32,
}

/// 今日命中的节日规则（含命中的公历日期）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FestivalHit {
    pub id: String,
    pub label: String,
    pub calendar: String,
    pub month: u32,
    pub day: u32,
    pub theme_id: String,
    pub activity: Option<String>,
}

/// 农历表是否可用（存在且版本不低于宿主常量）。
fn lunar_table() -> Option<LunarCalendar> {
    let table: LunarCalendar = serde_json::from_str(LUNAR_CALENDAR_JSON).ok()?;
    if table.version < LUNAR_CALENDAR_VERSION {
        return None;
    }
    Some(table)
}

/// 农历 (month, day) 对应的公历月日；表缺失 / 版本旧 / 无映射返回 None。
fn solar_for_lunar(table: &LunarCalendar, month: u32, day: u32) -> Option<(u32, u32)> {
    table
        .entries
        .iter()
        .find(|e| e.lunar_month == month && e.lunar_day == day)
        .map(|e| (e.solar_month, e.solar_day))
}

/// 计算今日命中的节日规则：公历规则直接比对月日；农历规则查表映射后比对。
/// 表缺失 / 版本旧时农历规则跳过并返回一条告警，公历规则仍生效（设计 D3）。
pub fn today_festival_hits(
    base: &Path,
    today_solar: (u32, u32),
) -> (Vec<FestivalHit>, Vec<String>) {
    today_festival_hits_with_table(base, today_solar, lunar_table())
}

/// `today_festival_hits` 的可测内核：调用方注入农历表（None = 缺失 / 版本旧）。
fn today_festival_hits_with_table(
    base: &Path,
    today_solar: (u32, u32),
    lunar: Option<LunarCalendar>,
) -> (Vec<FestivalHit>, Vec<String>) {
    let mut hits = Vec::new();
    let mut warnings = Vec::new();
    let Some(spec) = crate::surfaces::find_surface("festival-calendar") else {
        warnings.push("festival-calendar 数据面未登记，节日规则已跳过".to_string());
        return (hits, warnings);
    };
    let rules = crate::surfaces::load_surface(spec, base);
    let lunar = lunar.filter(|table| table.version >= LUNAR_CALENDAR_VERSION);
    if lunar.is_none() {
        warnings.push(format!(
            "农历日历表缺失或版本过旧（需 ≥ {LUNAR_CALENDAR_VERSION}），农历节日规则已跳过"
        ));
    }
    for rule in rules.items {
        let Some(obj) = rule.as_object() else {
            continue;
        };
        let Some(calendar) = obj.get("calendar").and_then(|v| v.as_str()) else {
            continue;
        };
        let (month, day) = match calendar {
            "solar" => {
                let month = obj.get("month").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                let day = obj.get("day").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                (month, day)
            }
            "lunar" => {
                let Some(table) = lunar.as_ref() else {
                    continue;
                };
                let month = obj.get("month").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                let day = obj.get("day").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                match solar_for_lunar(table, month, day) {
                    Some(solar) => solar,
                    None => continue,
                }
            }
            _ => continue,
        };
        if (month, day) == today_solar {
            hits.push(FestivalHit {
                id: obj
                    .get("id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                label: obj
                    .get("label")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                calendar: calendar.to_string(),
                month,
                day,
                theme_id: obj
                    .get("themeId")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                activity: obj
                    .get("activity")
                    .and_then(|v| v.as_str())
                    .map(str::to_string),
            });
        }
    }
    (hits, warnings)
}

/// 裁决节日主题切换（设计 D3）：手动覆盖 > 节日自动 > 用户当前 `activeThemeId`。
/// 关闭开关（`festivalThemeEnabled == Some(false)`）时节日自动停用；手动覆盖存在时
/// 节日自动不覆盖它。返回应写入的 `activeThemeId`（`None` = 内置基底）。
pub fn resolve_festival_theme_id(
    config: &crate::config::AppConfig,
    hits: &[FestivalHit],
) -> Option<String> {
    if let Some(manual) = &config.festival_manual_theme_id {
        if !manual.trim().is_empty() {
            return Some(manual.clone());
        }
    }
    if config.festival_theme_enabled == Some(false) {
        return config.active_theme_id.clone();
    }
    hits.first()
        .map(|hit| hit.theme_id.clone())
        .or_else(|| config.active_theme_id.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn content(entries: serde_json::Value) -> Vec<serde_json::Value> {
        entries.as_array().unwrap().clone()
    }

    #[test]
    fn riddle_entries_keeps_only_valid_riddles() {
        let entries = content(serde_json::json!([
            {"id": "r1", "type": "riddle",
             "payload": {"question": "一轮圆圆挂天边", "answer": "月亮", "hint": "夜间可见"}},
            {"id": "r2", "type": "riddle",
             "payload": {"question": "白毛浮绿水", "answer": "鹅"}},
            {"id": "p1", "type": "poem", "payload": {"text": "床前明月光"}},
            {"id": "bad", "type": "riddle", "payload": {"question": "缺答案"}},
            {"id": "empty", "type": "riddle",
             "payload": {"question": "  ", "answer": "x"}}
        ]));

        let (entries, skipped) = riddle_entries(&entries);

        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].id, "r1");
        assert_eq!(entries[0].question, "一轮圆圆挂天边");
        assert_eq!(entries[0].answer, "月亮");
        assert_eq!(entries[0].hint.as_deref(), Some("夜间可见"));
        assert_eq!(entries[1].id, "r2");
        assert_eq!(entries[1].answer, "鹅");
        assert!(entries[1].hint.is_none());
        assert_eq!(skipped.len(), 2, "缺答案与空题各一条：{skipped:?}");
    }

    #[test]
    fn normalize_answer_ignores_whitespace_and_case_and_punctuation() {
        assert_eq!(normalize_answer(" 月亮 "), normalize_answer("月亮"));
        assert_eq!(normalize_answer("Moon"), normalize_answer("moon"));
        assert_eq!(normalize_answer("月亮。"), normalize_answer("月亮"));
        assert_ne!(normalize_answer("太阳"), normalize_answer("月亮"));
    }

    fn temp_base(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_festival_{tag}_"))
            .tempdir()
            .expect("create temp dir")
    }

    #[test]
    fn lunar_table_loads_and_maps_lantern_festival() {
        let table = lunar_table().expect("内嵌农历表应可用");
        assert!(table.version >= LUNAR_CALENDAR_VERSION);
        let solar = solar_for_lunar(&table, 1, 15).expect("元宵映射应存在");
        assert_eq!(solar, (2, 24), "农历正月十五 → 公历 2 月 24 日");
    }

    #[test]
    fn today_hits_matches_solar_and_lunar_rules() {
        let dir = temp_base("hits");
        let (hits, warnings) = today_festival_hits(dir.path(), (2, 24));
        assert!(warnings.is_empty(), "表可用时不应告警：{warnings:?}");
        let ids: Vec<&str> = hits.iter().map(|h| h.id.as_str()).collect();
        assert!(ids.contains(&"lantern-festival"), "元宵应命中：{ids:?}");
        assert!(!ids.contains(&"spring-festival"), "春节不应命中：{ids:?}");
    }

    #[test]
    fn today_hits_matches_solar_new_year() {
        let dir = temp_base("hits_solar");
        let (hits, _) = today_festival_hits(dir.path(), (1, 1));
        let ids: Vec<&str> = hits.iter().map(|h| h.id.as_str()).collect();
        assert!(ids.contains(&"new-year-solar"), "元旦应命中：{ids:?}");
    }

    #[test]
    fn today_hits_lunar_table_missing_skips_lunar_but_solar_still_hits() {
        let dir = temp_base("hits_no_lunar");
        let (hits, warnings) = today_festival_hits_with_table(dir.path(), (2, 24), None);
        assert!(
            warnings.iter().any(|w| w.contains("农历")),
            "表缺失应告警：{warnings:?}"
        );
        let ids: Vec<&str> = hits.iter().map(|h| h.id.as_str()).collect();
        assert!(
            !ids.contains(&"lantern-festival"),
            "农历规则应被跳过：{ids:?}"
        );
        // 公历规则仍生效：2 月 24 非公历节日，换 1 月 1 日验证。
        let (hits, _) = today_festival_hits_with_table(dir.path(), (1, 1), None);
        let ids: Vec<&str> = hits.iter().map(|h| h.id.as_str()).collect();
        assert!(
            ids.contains(&"new-year-solar"),
            "表缺失时公历规则仍应命中：{ids:?}"
        );
    }

    #[test]
    fn lunar_table_stale_version_is_treated_missing() {
        let stale = LunarCalendar {
            version: LUNAR_CALENDAR_VERSION - 1,
            entries: vec![LunarEntry {
                lunar_month: 1,
                lunar_day: 15,
                solar_month: 2,
                solar_day: 24,
            }],
        };
        let dir = temp_base("hits_stale");
        let (hits, warnings) = today_festival_hits_with_table(dir.path(), (2, 24), Some(stale));
        assert!(
            warnings.iter().any(|w| w.contains("版本过旧")),
            "版本旧应告警：{warnings:?}"
        );
        assert!(hits.is_empty(), "版本旧时农历规则应被跳过");
    }

    #[test]
    fn resolve_manual_override_beats_festival_and_active() {
        let mut config = crate::config::AppConfig::default();
        config.active_theme_id = Some("user-theme".into());
        config.festival_theme_enabled = Some(true);
        config.festival_manual_theme_id = Some("manual-theme".into());
        let hits = vec![FestivalHit {
            id: "lantern-festival".into(),
            label: "元宵节".into(),
            calendar: "lunar".into(),
            month: 2,
            day: 24,
            theme_id: "festival-lantern".into(),
            activity: Some("lantern".into()),
        }];
        assert_eq!(
            resolve_festival_theme_id(&config, &hits).as_deref(),
            Some("manual-theme"),
            "手动覆盖优先于节日自动与 activeThemeId"
        );
    }

    #[test]
    fn resolve_festival_beats_active_when_enabled() {
        let mut config = crate::config::AppConfig::default();
        config.active_theme_id = Some("user-theme".into());
        config.festival_theme_enabled = Some(true);
        let hits = vec![FestivalHit {
            id: "lantern-festival".into(),
            label: "元宵节".into(),
            calendar: "lunar".into(),
            month: 2,
            day: 24,
            theme_id: "festival-lantern".into(),
            activity: None,
        }];
        assert_eq!(
            resolve_festival_theme_id(&config, &hits).as_deref(),
            Some("festival-lantern"),
            "节日自动优先于 activeThemeId"
        );
    }

    #[test]
    fn resolve_disabled_falls_back_to_active() {
        let mut config = crate::config::AppConfig::default();
        config.active_theme_id = Some("user-theme".into());
        config.festival_theme_enabled = Some(false);
        let hits = vec![FestivalHit {
            id: "lantern-festival".into(),
            label: "元宵节".into(),
            calendar: "lunar".into(),
            month: 2,
            day: 24,
            theme_id: "festival-lantern".into(),
            activity: None,
        }];
        assert_eq!(
            resolve_festival_theme_id(&config, &hits).as_deref(),
            Some("user-theme"),
            "开关关闭时以 activeThemeId 为准"
        );
    }

    #[test]
    fn resolve_no_hit_falls_back_to_active() {
        let mut config = crate::config::AppConfig::default();
        config.active_theme_id = Some("user-theme".into());
        config.festival_theme_enabled = Some(true);
        assert_eq!(
            resolve_festival_theme_id(&config, &[]).as_deref(),
            Some("user-theme"),
            "无命中时回落 activeThemeId"
        );
    }
}
