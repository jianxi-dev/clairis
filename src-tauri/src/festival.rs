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
}
