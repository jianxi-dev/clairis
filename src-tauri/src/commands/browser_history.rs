//! 浏览器全局访问历史（BR-8，browser-history-session 票 2）。
//!
//! 跨页签的访问记录 `{url, title, visited_at}`：主框架页面加载完成时追加
//! （连续重复 URL 只更新时间与标题），上限 [`HISTORY_MAX`] 条（丢最旧）。
//! 持久化到配置目录 `user/browser-history.json`（非 surface 配置面，运行时
//! 数据）；损坏回落空历史并保留坏文件供排查。
//!
//! 隐私：只存 url / title / 时间，不含内容与 cookie。

use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::errors::AppError;

/// 历史条目上限：超过丢最旧（orca 同款策略）。
const HISTORY_MAX: usize = 500;

/// 单条访问记录。`visited_at` 为 RFC3339 字符串（秒级）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserHistoryEntry {
    pub url: String,
    pub title: String,
    pub visited_at: String,
}

/// 进程内缓存：`Some(vec)` 表示已从磁盘加载。
fn cache() -> &'static Mutex<Option<Vec<BrowserHistoryEntry>>> {
    static CACHE: OnceLock<Mutex<Option<Vec<BrowserHistoryEntry>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn history_path(app: &AppHandle) -> Option<PathBuf> {
    Some(
        app.path()
            .app_config_dir()
            .ok()?
            .join("user")
            .join("browser-history.json"),
    )
}

/// 追加一条记录的纯逻辑（可测）：连续重复 URL 只更新时间/标题，超限丢最旧。
fn push_entry(items: &mut Vec<BrowserHistoryEntry>, url: &str, title: &str, visited_at: String) {
    if let Some(last) = items.last_mut() {
        if last.url == url {
            last.visited_at = visited_at;
            if !title.is_empty() {
                last.title = title.to_string();
            }
            return;
        }
    }
    items.push(BrowserHistoryEntry {
        url: url.to_string(),
        title: title.to_string(),
        visited_at,
    });
    if items.len() > HISTORY_MAX {
        let overflow = items.len() - HISTORY_MAX;
        items.drain(0..overflow);
    }
}

fn now_rfc3339() -> String {
    chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

/// 从磁盘加载（首次访问时执行一次）；损坏回落空并保留坏文件。
fn load(app: &AppHandle) -> Vec<BrowserHistoryEntry> {
    let mut cache = cache().lock().unwrap();
    if let Some(items) = cache.as_ref() {
        return items.clone();
    }
    let mut items = Vec::new();
    if let Some(path) = history_path(app) {
        if let Ok(raw) = std::fs::read_to_string(&path) {
            match serde_json::from_str::<serde_json::Value>(&raw) {
                Ok(v) => {
                    if let Some(list) = v.get("items").and_then(|x| x.as_array()) {
                        for it in list {
                            if let (Some(url), Some(visited_at)) = (
                                it.get("url").and_then(|x| x.as_str()),
                                it.get("visitedAt").and_then(|x| x.as_str()),
                            ) {
                                items.push(BrowserHistoryEntry {
                                    url: url.to_string(),
                                    title: it
                                        .get("title")
                                        .and_then(|x| x.as_str())
                                        .unwrap_or_default()
                                        .to_string(),
                                    visited_at: visited_at.to_string(),
                                });
                            }
                        }
                    }
                }
                Err(_) => {
                    tracing::warn!(path = %path.display(), "浏览器历史文件损坏，回落空历史");
                }
            }
        }
    }
    *cache = Some(items.clone());
    items
}

fn persist(app: &AppHandle, items: &[BrowserHistoryEntry]) {
    let Some(path) = history_path(app) else {
        return;
    };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let data =
        serde_json::to_vec_pretty(&serde_json::json!({ "items": items })).unwrap_or_default();
    if let Err(e) = atomic_write(&path, &data) {
        tracing::warn!(error = %e, path = %path.display(), "浏览器历史写入失败");
    }
}

/// 同目录临时文件 → fsync → rename（与 surfaces.rs 的 atomic_write 同语义）。
fn atomic_write(path: &PathBuf, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let dir = path
        .parent()
        .ok_or_else(|| std::io::Error::other("浏览器历史路径无父目录"))?;
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    let tmp = dir.join(format!(
        ".browser-history.json.tmp-{}-{nanos}",
        std::process::id()
    ));
    {
        let mut file = std::fs::File::create(&tmp)?;
        file.write_all(data)?;
        file.sync_all()?;
    }
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e
    })
}

/// 主框架页面加载完成：追加历史（连续重复只更新时间/标题）并落盘。
pub fn record(app: &AppHandle, url: &str) {
    record_with_title(app, url, "");
}

/// 同文档导航（SPA pushState/popstate）：带标题追加历史并落盘。
pub fn record_with_title(app: &AppHandle, url: &str, title: &str) {
    let mut items = load(app);
    push_entry(&mut items, url, title, now_rfc3339());
    *cache().lock().unwrap() = Some(items.clone());
    persist(app, &items);
}

/// 同文档 replaceState 的纯逻辑（可测）：只改最近一条匹配 old/new 的记录，
/// 不新增条目；标题非空时同步更新。
fn replace_entry(
    items: &mut [BrowserHistoryEntry],
    old_url: &str,
    new_url: &str,
    title: &str,
) -> bool {
    let Some(last) = items.last_mut() else {
        return false;
    };
    if last.url != old_url && last.url != new_url {
        return false;
    }
    let mut changed = false;
    if last.url != new_url {
        last.url = new_url.to_string();
        changed = true;
    }
    if !title.is_empty() && last.title != title {
        last.title = title.to_string();
        changed = true;
    }
    changed
}

/// 同文档 replaceState：替换最近一条记录 URL（不新增历史条目）并落盘。
pub fn replace_last(app: &AppHandle, old_url: &str, new_url: &str, title: &str) {
    let mut items = load(app);
    if replace_entry(&mut items, old_url, new_url, title) {
        *cache().lock().unwrap() = Some(items.clone());
        persist(app, &items);
    }
}

/// 页面标题到达：更新最近一条同 URL 记录的标题并落盘。
pub fn update_title(app: &AppHandle, url: &str, title: &str) {
    if title.is_empty() {
        return;
    }
    let mut items = load(app);
    let mut changed = false;
    for entry in items.iter_mut().rev() {
        if entry.url == url {
            if entry.title != title {
                entry.title = title.to_string();
                changed = true;
            }
            break;
        }
    }
    if changed {
        *cache().lock().unwrap() = Some(items.clone());
        persist(app, &items);
    }
}

/// 读取全部历史（最新在后）。
pub fn list(app: &AppHandle) -> Vec<BrowserHistoryEntry> {
    load(app)
}

/// 删除单条（url + visited_at 精确匹配）。
pub fn remove(app: &AppHandle, url: &str, visited_at: &str) -> Result<(), AppError> {
    let mut items = load(app);
    let before = items.len();
    items.retain(|e| !(e.url == url && e.visited_at == visited_at));
    if items.len() == before {
        return Err(AppError::Validation {
            context: "browser_history_remove".into(),
            message: "历史条目不存在".into(),
        });
    }
    *cache().lock().unwrap() = Some(items.clone());
    persist(app, &items);
    Ok(())
}

/// 清空全部历史并落盘。
pub fn clear(app: &AppHandle) {
    *cache().lock().unwrap() = Some(Vec::new());
    persist(app, &[]);
}

// ── Tauri 命令 ────────────────────────────────────────────────

/// 读取全部访问历史（最新在后）。
#[tauri::command]
pub fn browser_history_list(app: AppHandle) -> Vec<BrowserHistoryEntry> {
    list(&app)
}

/// 删除单条历史（url + visited_at 精确匹配）。
#[tauri::command]
pub fn browser_history_remove(
    app: AppHandle,
    url: String,
    visited_at: String,
) -> Result<(), AppError> {
    remove(&app, &url, &visited_at)
}

/// 清空全部访问历史。
#[tauri::command]
pub fn browser_history_clear(app: AppHandle) -> Result<(), AppError> {
    clear(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn push_dedups_consecutive_url() {
        let mut items = Vec::new();
        push_entry(&mut items, "https://a.com", "", "t1".into());
        push_entry(&mut items, "https://a.com", "标题", "t2".into());
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].visited_at, "t2");
        assert_eq!(items[0].title, "标题");
    }

    #[test]
    fn push_keeps_non_consecutive_repeats() {
        let mut items = Vec::new();
        push_entry(&mut items, "https://a.com", "", "t1".into());
        push_entry(&mut items, "https://b.com", "", "t2".into());
        push_entry(&mut items, "https://a.com", "", "t3".into());
        assert_eq!(items.len(), 3);
        assert_eq!(items[2].url, "https://a.com");
    }

    #[test]
    fn push_caps_at_max_dropping_oldest() {
        let mut items = Vec::new();
        for i in 0..(HISTORY_MAX + 10) {
            push_entry(
                &mut items,
                &format!("https://x.com/{i}"),
                "",
                format!("t{i}"),
            );
        }
        assert_eq!(items.len(), HISTORY_MAX);
        assert_eq!(items[0].url, format!("https://x.com/10"));
        assert_eq!(
            items.last().unwrap().url,
            format!("https://x.com/{}", HISTORY_MAX + 9)
        );
    }

    #[test]
    fn replace_entry_updates_last_url_and_title() {
        let mut items = Vec::new();
        push_entry(&mut items, "https://a.com/x", "旧标题", "t1".into());
        assert!(replace_entry(
            &mut items,
            "https://a.com/x",
            "https://a.com/y",
            "新标题"
        ));
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].url, "https://a.com/y");
        assert_eq!(items[0].title, "新标题");
    }

    #[test]
    fn replace_entry_ignores_unmatched_last() {
        let mut items = Vec::new();
        push_entry(&mut items, "https://a.com/x", "", "t1".into());
        assert!(!replace_entry(
            &mut items,
            "https://other.com",
            "https://other.com/y",
            ""
        ));
        assert_eq!(items[0].url, "https://a.com/x");
        assert!(!replace_entry(
            &mut [],
            "https://a.com",
            "https://b.com",
            ""
        ));
    }

    #[test]
    fn replace_entry_empty_title_keeps_existing() {
        let mut items = Vec::new();
        push_entry(&mut items, "https://a.com/x", "标题", "t1".into());
        assert!(replace_entry(&mut items, "https://a.com/x", "https://a.com/x", "") == false);
        assert_eq!(items[0].title, "标题");
    }

    #[test]
    fn push_does_not_overwrite_title_with_empty() {
        let mut items = Vec::new();
        push_entry(&mut items, "https://a.com", "标题", "t1".into());
        push_entry(&mut items, "https://a.com", "", "t2".into());
        assert_eq!(items[0].title, "标题");
    }
}
