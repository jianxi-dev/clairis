//! 扩展包管理（layout-portal §9）：`<config_base>/extensions/<id>/` 下的
//! `manifest.json` + `SKILL.md` 包。
//!
//! 只读写包文件本身，**绝不执行包内任何内容**。内置包是静态的，常驻启用、不可
//! 卸载 / 导出。用户包用目录名作为 id，`.disabled` 标记文件表示停用（不改用户
//! manifest）。
//!
//! 目录布局：
//! - `<config_base>/extensions/<id>/manifest.json`
//! - `<config_base>/extensions/<id>/SKILL.md`
//! - `<config_base>/extensions/<id>/.disabled`（可选，停用标记）
//! - `<config_base>/exports/<id>-<timestamp>.zip`（导出产物）

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::SystemTime;
use tauri::{AppHandle, Emitter};
use tauri_plugin_dialog::DialogExt;
use tracing::{info, warn};

use crate::config::{config_base, AppConfig, ExtensionState};
use crate::errors::AppError;

pub(crate) const MANIFEST_FILE: &str = "manifest.json";
pub(crate) const SKILL_FILE: &str = "SKILL.md";
const DISABLED_MARKER: &str = ".disabled";
/// 宿主盖章的信任标签 sidecar：内容为 `user` / `ai`。不写进 manifest，也不随导出
/// 带走（导出排除该文件），再导入时由宿主重新盖章为 `user`。
pub(crate) const VERIFIED_SOURCE_MARKER: &str = ".verified-source";

// ── zip 解压资源上限（防 zip bomb）─────────────────────────────
/// 单个 zip 最多条目数。
const MAX_ZIP_ENTRIES: usize = 2000;
/// 解压后总字节数上限（所有文件之和）。
const MAX_ZIP_TOTAL_BYTES: u64 = 64 * 1024 * 1024;
/// 单个条目解压后字节数上限。
const MAX_ZIP_FILE_BYTES: u64 = 16 * 1024 * 1024;

// ── 素材包体积门（content-pack-festival-themes 票3 / 设计 D1 asset 层）────────
/// `kind=asset` 包最多声明的素材条目数。
const MAX_ASSET_ENTRIES: usize = 200;
/// `kind=asset` 包单个素材文件字节上限。
const MAX_ASSET_FILE_BYTES: u64 = 8 * 1024 * 1024;
/// `kind=asset` 包全部素材字节总和上限。
const MAX_ASSET_TOTAL_BYTES: u64 = 32 * 1024 * 1024;

/// 迁移包 `manifest.json` 的首版 schema。
const MIGRATION_MANIFEST_SCHEMA_VERSION: u32 = 1;
/// 宿主支持的扩展包 manifest 最高 schemaVersion（与 `manifest_issues` 的
/// `1 | 2 | 3 | 4` 白名单一致）。
const MAX_EXTENSION_SCHEMA_VERSION: u32 = 4;
/// 迁移包文件名时间戳（RFC3339 安全形式：冒号 → `-`）。
const MIGRATION_STAMP_FORMAT: &str = "%Y-%m-%dT%H-%M-%SZ";
/// profile 包文件名时间戳（RFC3339 安全形式：冒号与微秒分隔符 → `-`）。
const PROFILE_STAMP_FORMAT: &str = "%Y-%m-%dT%H-%M-%S-%6fZ";
/// profile 包 `manifest.json` 首版 schema。
const PROFILE_MANIFEST_SCHEMA_VERSION: u32 = 1;
/// profile 联合快照前缀（独立命名空间，与 settings-/surfaces/migration- 不冲突）。
pub(crate) const PROFILE_SNAPSHOT_PREFIX: &str = "profile-";
/// profile 联合快照 manifest 文件名（最后写入作提交点）。
pub(crate) const PROFILE_SNAPSHOT_MANIFEST: &str = "manifest.json";
const PROFILE_SNAPSHOT_SCHEMA_VERSION: u32 = 1;

/// 内置包 id：静态、常驻启用、不可卸载 / 导出。
const BUILTIN_READING: &str = "builtin-reading";
const BUILTIN_OUTLINE: &str = "builtin-outline";
const BUILTIN_THEME: &str = "builtin-theme";

const BUILTIN_READING_SKILL: &str = "# 内置阅读\n\n\
标月内置的阅读辅助能力：阅读进度、目录导航与排版相关的基础支持。\n\n\
本扩展由应用自带，始终启用，不可卸载或导出。\n";

const BUILTIN_OUTLINE_SKILL: &str = "# 内置大纲\n\n\
标月内置的大纲辅助能力：标题层级解析与大纲生成的基础支持。\n\n\
本扩展由应用自带，始终启用，不可卸载或导出。\n";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    /// "builtin" | "ai" | "user"
    pub source: String,
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    /// "config" | "registry" | "skill" | "theme" | "effect" | "asset" | "content"
    #[serde(default = "default_kind")]
    pub kind: String,
    #[serde(default = "default_contributes")]
    pub contributes: serde_json::Value,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default)]
    pub min_app_version: String,
    /// 声明档：包自报的执行模型（仅作声明，宿主不据此判断）。实际值由宿主从
    /// `contributes` 推导（见 `derive_execution`），投影到 `ExtensionPackage.execution`。
    #[serde(default)]
    pub execution: Option<String>,
    /// 预留空槽（E2 / 设计 D8）：v3 锁住命名空间（可出现但必须为空数组）；
    /// v4 起正式解析（commands 槽校验与投影归票 1.3）。旧版本（1/2）携带时
    /// 按未知字段告警并忽略。
    #[serde(default)]
    pub skills: Vec<serde_json::Value>,
    /// 预留空槽（E2 / 设计 D8），语义同 `skills`。
    #[serde(default)]
    pub commands: Vec<serde_json::Value>,
    /// 冲突裁决优先级（P1-8 / TP-4）：整数，缺省 0，值越大越优先。
    /// 同 id / 同 key 多包贡献冲突时高者胜；同 priority 且内容不同则显式告警，
    /// 不再用包 id 顺序隐式决定胜负。
    #[serde(default)]
    pub priority: i64,
}

fn default_schema_version() -> u32 {
    1
}

fn default_kind() -> String {
    "skill".into()
}

fn default_contributes() -> serde_json::Value {
    serde_json::json!({})
}

/// 从 `contributes` 与 `commands[].execution` 推导包的执行模型（EXT-V2-1 / CP-4）。
///
/// 三档：`declarative`（纯声明档，现状）→ `host`（有 host 型命令）→ `skill`
/// （有 skill 型命令）。优先级 `skill > host > declarative`——skill 型由 Agent
/// 执行，语义上高于宿主命令，故只要存在 skill 型命令即推导为 `skill`。
pub(crate) fn derive_execution(manifest: &ExtensionManifest) -> &'static str {
    derive_execution_parts(&manifest.contributes, &manifest.commands)
}

fn derive_execution_parts(
    contributes: &serde_json::Value,
    commands: &[serde_json::Value],
) -> &'static str {
    let mut has_host = false;
    let mut consider =
        |entry: &serde_json::Value| match entry.get("execution").and_then(|v| v.as_str()) {
            Some("skill") => Some("skill"),
            Some("host") => {
                has_host = true;
                None
            }
            _ => None,
        };
    for command in commands {
        if let Some(found) = consider(command) {
            return found;
        }
    }
    for slot in ["slash", "selection"] {
        if let Some(list) = contributes.get(slot).and_then(|v| v.as_array()) {
            for entry in list {
                if let Some(found) = consider(entry) {
                    return found;
                }
            }
        }
    }
    if has_host {
        "host"
    } else {
        "declarative"
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionPackage {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    /// 声明元数据，仅校验属于 `builtin|ai|user`；信任判断用 `verifiedSource`。
    pub source: String,
    /// 宿主计算的信任标签："builtin" | "ai" | "user"。
    pub verified_source: String,
    /// 宿主从 `contributes` 推导的执行模型："declarative"（纯声明档）。
    /// 推导规则见 `derive_execution`；未来出现代码档时在此扩展。
    pub execution: String,
    /// "config" | "registry" | "skill" | "theme" | "effect" | "asset" | "content"
    pub kind: String,
    pub permissions: Vec<String>,
    /// `manifest.minAppVersion` 原样投影；空串表示无版本约束。
    pub min_app_version: String,
    pub contributes: serde_json::Value,
    pub warnings: Vec<String>,
    pub enabled: bool,
    /// null for built-ins
    pub dir: Option<String>,
    /// full SKILL.md text
    pub skill: String,
    /// manifest 声明的冲突裁决优先级（缺省 0，值越大越优先）。
    pub priority: i64,
    /// v4 插件命令槽投影（票 1.3）：合法 commands 条目，供快照合并进
    /// `ExtensionsSnapshot.commands`。旧包 / 无 commands 槽为空。
    #[serde(default)]
    pub commands: Vec<crate::surfaces::CommandCatalogEntry>,
    /// v4 技能槽投影（票 2.2 / 设计 D8）：合法 skills 条目（含包内 SKILL.md
    /// 截断文本），供快照合并进 `ExtensionsSnapshot.skills`。旧包 / 无 skills 槽为空。
    #[serde(default)]
    pub skills: Vec<SkillContribution>,
}

/// `contributes` 的形状（schemaVersion 2）：
///
/// ```json
/// {"menus":[{"id":"pkg-menu","group":"pane-header","label":"包命令","icon":"sparkle","action":"toggle-preview","order":900}],
///  "toolbar":["format-bold"],
///  "theme":{"accent":"#c2410c"},
///  "snippets":[{"id":"pkg-snippet","label":"包片段","keywords":["pkg"],"body":"# hi"}],
///  "effects":[{"id":"pkg-glow","primitive":"glow","params":{"color":"#c2410c"}}],
///  "assets":[{"id":"pkg-bg","path":"assets/bg.png","kind":"image"}],
///  "content":[{"id":"pkg-riddle","type":"riddle","payload":{"question":"？","answer":"月"}}]}
/// ```
///
/// 菜单 `enabled` 缺省 `true`、`order` 缺省 `900`；每类贡献需对应权限 scope
/// （`menus:add` / `toolbar:add` / `theme:write` / `snippets:add` /
/// `effect:apply` / `asset:read` / `content:read`）。
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcceptedContributions {
    pub menus: Vec<serde_json::Value>,
    pub toolbar: Vec<String>,
    pub theme: BTreeMap<String, String>,
    pub snippets: Vec<PackageSnippet>,
    pub effects: Vec<serde_json::Value>,
    pub assets: Vec<serde_json::Value>,
    pub content: Vec<serde_json::Value>,
    /// v4 插件命令投影（票 1.3 / 设计 D2/D4）：已启用包的合法 commands 条目，
    /// 形状与 `surfaces::CommandCatalogEntry` 对齐（camelCase），供快照合并。
    pub commands: Vec<crate::surfaces::CommandCatalogEntry>,
    /// v4 斜杠贡献投影（票 2.1 / 设计 D7）：已启用包的合法 `contributes.slash`
    /// 条目，投影进编辑器斜杠菜单「插件」分组。
    pub slash: Vec<SlashContribution>,
    /// v4 选区贡献投影（票 2.3 / 设计 D7）：已启用包的合法 `contributes.selection`
    /// 条目，投影进选区胶囊动作区（上下文满足才出现）。
    pub selection: Vec<SelectionContribution>,
    /// v4 技能投影（票 2.2 / 设计 D8）：已启用包的合法 `skills[]` 条目，
    /// 投影进 `ExtensionsSnapshot.skills` 供右侧 Agent 边栏 `/` 技能目录渲染。
    pub skills: Vec<SkillContribution>,
}

/// v4 技能贡献条目（票 2.2 / 设计 D8）。
///
/// 每条对应 manifest `skills[]` 的一项 `{name, description?, triggers?}`，
/// 附带来源包信息与包内 SKILL.md 全文（截断至 `MAX_SKILL_CONTEXT_CHARS`）。
/// `skill_text` 是**截断后**文本，与注入背景（`enabled_skill_context_at`）
/// 共用同一上限与截断标记。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillContribution {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default)]
    pub triggers: Vec<String>,
    /// 来源包 id（浮层徽标与回合标注用）。
    pub plugin_id: String,
    /// 来源包显示名（浮层徽标）。
    pub plugin_name: String,
    /// 所需权限 scope（来自包 `permissions`，回合标注用）。
    #[serde(default)]
    pub permissions: Vec<String>,
    /// 包内 SKILL.md 全文，截断至 8000 字（与注入门同上限）。
    pub skill_text: String,
}

/// v4 斜杠贡献条目（票 2.1 / 设计 D7）。
///
/// `id` 强制 `plugin:<本包 id>:<command-id>` 命名空间（与 commands 同口径）；
/// `contexts` 受控枚举；`execution` 仅 `host|skill`；host 型必须引用命令目录
/// 中的既有宿主命令 id（`hostCommand`）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlashContribution {
    pub id: String,
    pub label: String,
    pub icon: String,
    #[serde(default)]
    pub keywords: Vec<String>,
    #[serde(default)]
    pub contexts: Vec<String>,
    /// 来源包 id（用于菜单徽标）。
    pub plugin_id: String,
    pub execution: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host_command: Option<String>,
}

/// v4 选区贡献条目（票 2.3 / 设计 D7）。
///
/// 与 `SlashContribution` 同构：`id` 强制 `plugin:<本包 id>:<command-id>`；
/// `contexts` 受控枚举；`execution` 仅 `host|skill`；host 型必须引用命令目录
/// 中的既有宿主命令 id。投影进选区胶囊动作区。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionContribution {
    pub id: String,
    pub label: String,
    pub icon: String,
    #[serde(default)]
    pub keywords: Vec<String>,
    #[serde(default)]
    pub contexts: Vec<String>,
    pub plugin_id: String,
    pub plugin_name: String,
    #[serde(default)]
    pub permissions: Vec<String>,
    pub execution: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host_command: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skill_name: Option<String>,
}

/// v4 插件命令描述符（票 1.3 / 设计 D2/D3）。
///
/// `id` 强制 `plugin:<本包 id>:<command-id>` 命名空间；`contexts` / `surfaces`
/// 为受控枚举；`execution` 仅 `host|skill`；`confirmation` 可选确认文本。

const COMMAND_CONTEXTS: &[&str] = &[
    "document",
    "selection",
    "editor",
    "workspace",
    "browser",
    "always",
];
const COMMAND_SURFACES: &[&str] = &["palette", "menu", "toolbar", "slash", "selection", "agent"];
const COMMAND_EXECUTIONS: &[&str] = &["host", "skill"];

/// 合并态的优先级旁表：key / snippet id → 贡献来源包的 `priority`。
/// 不序列化（仅合并过程追踪），随 `AcceptedContributions` 一起传递。
#[derive(Debug, Clone, Default)]
struct MergePriorities {
    theme: BTreeMap<String, i64>,
    snippets: BTreeMap<String, i64>,
    commands: BTreeMap<String, i64>,
    slash: BTreeMap<String, i64>,
    selection: BTreeMap<String, i64>,
    skills: BTreeMap<String, i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageSnippet {
    pub id: String,
    pub label: String,
    pub keywords: Vec<String>,
    pub body: String,
}

// ── 错误辅助 ─────────────────────────────────────────────────

fn io(context: &str, source: std::io::Error) -> AppError {
    AppError::Io {
        context: context.into(),
        source,
    }
}

fn validation(context: &str, message: impl Into<String>) -> AppError {
    AppError::Validation {
        context: context.into(),
        message: message.into(),
    }
}

fn zip_err(context: &str, source: zip::result::ZipError) -> AppError {
    validation(context, format!("zip 处理失败：{source}"))
}

// ── 目录布局 ─────────────────────────────────────────────────

pub(crate) fn extensions_dir_base(base: &Path) -> PathBuf {
    base.join("extensions")
}

fn exports_dir_base(base: &Path) -> PathBuf {
    base.join("exports")
}

fn snapshots_dir_base(base: &Path) -> PathBuf {
    base.join("snapshots")
}

// ── 校验 ─────────────────────────────────────────────────────

/// `id` 必须匹配 `[a-z0-9-]+`。
fn is_valid_id(value: &str) -> bool {
    !value.is_empty()
        && value
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn is_builtin(id: &str) -> bool {
    matches!(id, BUILTIN_READING | BUILTIN_OUTLINE | BUILTIN_THEME)
}

/// 读取包目录的 sidecar 信任标签：缺失返回 `None`。
fn read_verified_source(dir: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(dir.join(VERIFIED_SOURCE_MARKER)).ok()?;
    let value = raw.trim();
    match value {
        "user" | "ai" => Some(value.to_string()),
        _ => None,
    }
}

/// 写入包目录的 sidecar 信任标签。
pub(crate) fn write_verified_source(dir: &Path, value: &str) -> Result<(), AppError> {
    std::fs::write(dir.join(VERIFIED_SOURCE_MARKER), value).map_err(|e| {
        io(
            &format!("write {}", dir.join(VERIFIED_SOURCE_MARKER).display()),
            e,
        )
    })
}

/// 推导包的信任标签：内置包 = `builtin`；有 sidecar 读 sidecar；无 sidecar 的非内置
/// 包默认 `user`（导入即盖 user）。
fn verified_source_for(dir: &Path, id: &str) -> String {
    if is_builtin(id) {
        return "builtin".into();
    }
    read_verified_source(dir).unwrap_or_else(|| "user".into())
}

pub(crate) fn validate_manifest(manifest: &ExtensionManifest) -> Result<(), AppError> {
    let mut issues = manifest_issues(manifest);
    issues.retain(|issue| issue.path != "minAppVersion");
    // 票 1.3：v4 commands/skills 槽的逐项违规走「拒收该项 + 聚合告警、包仍列出」
    // 语义（EXT-V2-2「其余命令不受影响」），不构成整包拒收，故不参与硬门。
    issues.retain(|issue| !is_slot_item_issue(&issue.path));
    if let Some(issue) = issues.into_iter().next() {
        return Err(validation(
            &format!("manifest.{}", issue.path),
            issue.message,
        ));
    }
    Ok(())
}

/// commands[] / skills[] 的逐项问题（路径形如 `commands[0].id` / `skills[1]`）。
fn is_slot_item_issue(path: &str) -> bool {
    path.starts_with("commands[")
        || path.starts_with("skills[")
        || path.starts_with("contributes.slash[")
        || path.starts_with("contributes.selection[")
}

/// 单条命令的字段级校验（票 1.3）：`commands_issues` 与 `parse_plugin_command`
/// 共用同一规则源，避免两处漂移。返回 `Err(字段路径, 原因)`。
fn validate_command_entry(
    entry: &serde_json::Value,
    index: usize,
    expected_prefix: &str,
) -> Result<(), (String, String)> {
    let path = |field: &str| format!("commands[{index}].{field}");
    let obj = entry
        .as_object()
        .ok_or_else(|| (format!("commands[{index}]"), "命令项必须是对象".to_string()))?;
    let id = obj.get("id").and_then(|v| v.as_str()).unwrap_or("");
    if id.is_empty() {
        return Err((path("id"), "命令缺少 id".into()));
    }
    if !id.starts_with(expected_prefix) {
        return Err((
            path("id"),
            format!("命令 id {id:?} 前缀非法（应为 {expected_prefix:?}）"),
        ));
    }
    if obj
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .is_empty()
    {
        return Err((path("title"), "命令缺少 title".into()));
    }
    let execution = obj.get("execution").and_then(|v| v.as_str()).unwrap_or("");
    if !COMMAND_EXECUTIONS.contains(&execution) {
        return Err((
            path("execution"),
            format!(
                "命令 execution {execution:?} 非法（只接受 {}）",
                COMMAND_EXECUTIONS.join("|")
            ),
        ));
    }
    // host 型必须引用宿主命令目录里的既有命令 id（X-5 / D3）：缺 hostCommand 或
    // 引用目录外 id 均拒收该条。skill 型零执行，不要求 hostCommand。
    if execution == "host" {
        let host_command = obj
            .get("hostCommand")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if host_command.is_empty() {
            return Err((
                path("hostCommand"),
                "host 命令缺少 hostCommand（须引用命令目录中的宿主命令 id）".into(),
            ));
        }
        if !crate::surfaces::command_id_allowed(host_command) {
            return Err((
                path("hostCommand"),
                format!("hostCommand {host_command:?} 不在命令目录"),
            ));
        }
    }
    if let Some(value) = obj.get("skillName") {
        if !value.is_string() {
            return Err((path("skillName"), "skillName 必须为字符串".into()));
        }
    }
    match obj.get("contexts").and_then(|v| v.as_array()) {
        Some(list) => {
            for (ci, context) in list.iter().enumerate() {
                let context = context.as_str().unwrap_or("");
                if !COMMAND_CONTEXTS.contains(&context) {
                    return Err((
                        path(&format!("contexts[{ci}]")),
                        format!(
                            "命令 context {context:?} 非法（只接受 {}）",
                            COMMAND_CONTEXTS.join("|")
                        ),
                    ));
                }
            }
        }
        None => return Err((path("contexts"), "命令缺少 contexts 数组".into())),
    }
    if let Some(list) = obj.get("surfaces").and_then(|v| v.as_array()) {
        for (si, surface) in list.iter().enumerate() {
            let surface = surface.as_str().unwrap_or("");
            if !COMMAND_SURFACES.contains(&surface) {
                return Err((
                    path(&format!("surfaces[{si}]")),
                    format!(
                        "命令 surface {surface:?} 非法（只接受 {}）",
                        COMMAND_SURFACES.join("|")
                    ),
                ));
            }
        }
    }
    Ok(())
}

/// 单条选区贡献的字段级校验（票 2.3 / A-3.2/A-3.4）：与 `validate_slash_entry`
/// 同口径——id 命名空间、contexts 受控枚举、execution 两型、host 型必须引用
/// 命令目录里的既有宿主命令 id。返回 `Err(字段路径, 原因)`。
fn validate_selection_entry(
    entry: &serde_json::Value,
    index: usize,
    expected_prefix: &str,
) -> Result<(), (String, String)> {
    let path = |field: &str| format!("contributes.selection[{index}].{field}");
    let obj = entry.as_object().ok_or_else(|| {
        (
            format!("contributes.selection[{index}]"),
            "选区项必须是对象".to_string(),
        )
    })?;
    let id = obj.get("id").and_then(|v| v.as_str()).unwrap_or("");
    if id.is_empty() {
        return Err((path("id"), "选区项缺少 id".into()));
    }
    if !id.starts_with(expected_prefix) {
        return Err((
            path("id"),
            format!("选区项 id {id:?} 前缀非法（应为 {expected_prefix:?}）"),
        ));
    }
    if obj
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .is_empty()
    {
        return Err((path("title"), "选区项缺少 title".into()));
    }
    let execution = obj.get("execution").and_then(|v| v.as_str()).unwrap_or("");
    if !COMMAND_EXECUTIONS.contains(&execution) {
        return Err((
            path("execution"),
            format!(
                "选区项 execution {execution:?} 非法（只接受 {}）",
                COMMAND_EXECUTIONS.join("|")
            ),
        ));
    }
    if execution == "host" {
        let host_command = obj
            .get("hostCommand")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if host_command.is_empty() {
            return Err((
                path("hostCommand"),
                "host 选区项缺少 hostCommand（须引用命令目录中的宿主命令 id）".into(),
            ));
        }
        if !crate::surfaces::command_id_allowed(host_command) {
            return Err((
                path("hostCommand"),
                format!("hostCommand {host_command:?} 不在命令目录"),
            ));
        }
    }
    match obj.get("contexts").and_then(|v| v.as_array()) {
        Some(list) => {
            for (ci, context) in list.iter().enumerate() {
                let context = context.as_str().unwrap_or("");
                if !COMMAND_CONTEXTS.contains(&context) {
                    return Err((
                        path(&format!("contexts[{ci}]")),
                        format!(
                            "选区项 context {context:?} 非法（只接受 {}）",
                            COMMAND_CONTEXTS.join("|")
                        ),
                    ));
                }
            }
        }
        None => return Err((path("contexts"), "选区项缺少 contexts 数组".into())),
    }
    if let Some(keywords) = obj.get("keywords") {
        match keywords {
            serde_json::Value::Null => {}
            serde_json::Value::Array(list) => {
                for (ki, keyword) in list.iter().enumerate() {
                    if !keyword.is_string() {
                        return Err((
                            path(&format!("keywords[{ki}]")),
                            "选区项 keywords 只接受字符串数组".into(),
                        ));
                    }
                }
            }
            _ => return Err((path("keywords"), "选区项 keywords 必须是字符串数组".into())),
        }
    }
    if let Some(icon) = obj.get("icon") {
        if !icon.is_string() {
            return Err((path("icon"), "选区项 icon 必须是字符串".into()));
        }
    }
    Ok(())
}

/// 单条斜杠贡献的字段级校验（票 2.1 / A-3.4）：与 `validate_command_entry`
/// 同口径——id 命名空间、contexts 受控枚举、execution 两型、host 型必须引用
/// 命令目录里的既有宿主命令 id。返回 `Err(字段路径, 原因)`。
fn validate_slash_entry(
    entry: &serde_json::Value,
    index: usize,
    expected_prefix: &str,
) -> Result<(), (String, String)> {
    let path = |field: &str| format!("contributes.slash[{index}].{field}");
    let obj = entry.as_object().ok_or_else(|| {
        (
            format!("contributes.slash[{index}]"),
            "斜杠项必须是对象".to_string(),
        )
    })?;
    let id = obj.get("id").and_then(|v| v.as_str()).unwrap_or("");
    if id.is_empty() {
        return Err((path("id"), "斜杠项缺少 id".into()));
    }
    if !id.starts_with(expected_prefix) {
        return Err((
            path("id"),
            format!("斜杠项 id {id:?} 前缀非法（应为 {expected_prefix:?}）"),
        ));
    }
    if obj
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .is_empty()
    {
        return Err((path("title"), "斜杠项缺少 title".into()));
    }
    let execution = obj.get("execution").and_then(|v| v.as_str()).unwrap_or("");
    if !COMMAND_EXECUTIONS.contains(&execution) {
        return Err((
            path("execution"),
            format!(
                "斜杠项 execution {execution:?} 非法（只接受 {}）",
                COMMAND_EXECUTIONS.join("|")
            ),
        ));
    }
    if execution == "host" {
        let host_command = obj
            .get("hostCommand")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if host_command.is_empty() {
            return Err((
                path("hostCommand"),
                "host 斜杠项缺少 hostCommand（须引用命令目录中的宿主命令 id）".into(),
            ));
        }
        if !crate::surfaces::command_id_allowed(host_command) {
            return Err((
                path("hostCommand"),
                format!("hostCommand {host_command:?} 不在命令目录"),
            ));
        }
    }
    match obj.get("contexts").and_then(|v| v.as_array()) {
        Some(list) => {
            for (ci, context) in list.iter().enumerate() {
                let context = context.as_str().unwrap_or("");
                if !COMMAND_CONTEXTS.contains(&context) {
                    return Err((
                        path(&format!("contexts[{ci}]")),
                        format!(
                            "斜杠项 context {context:?} 非法（只接受 {}）",
                            COMMAND_CONTEXTS.join("|")
                        ),
                    ));
                }
            }
        }
        None => return Err((path("contexts"), "斜杠项缺少 contexts 数组".into())),
    }
    // keywords/icon 的类型在此校验，与 `parse_slash_entry` 的投影口径一致：
    // 否则 `validate` 命令判 OK，加载期才被静默丢弃。
    if let Some(keywords) = obj.get("keywords") {
        match keywords {
            serde_json::Value::Null => {}
            serde_json::Value::Array(list) => {
                for (ki, keyword) in list.iter().enumerate() {
                    if !keyword.is_string() {
                        return Err((
                            path(&format!("keywords[{ki}]")),
                            "斜杠项 keywords 只接受字符串数组".into(),
                        ));
                    }
                }
            }
            _ => return Err((path("keywords"), "斜杠项 keywords 必须是字符串数组".into())),
        }
    }
    if let Some(icon) = obj.get("icon") {
        if !icon.is_string() {
            return Err((path("icon"), "斜杠项 icon 必须是字符串".into()));
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ManifestIssue {
    pub path: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ManifestValidation {
    pub ok: bool,
    pub errors: Vec<ManifestIssue>,
}

fn manifest_error(path: &str, message: String) -> ManifestIssue {
    ManifestIssue {
        path: path.to_string(),
        message,
    }
}

fn manifest_issues(manifest: &ExtensionManifest) -> Vec<ManifestIssue> {
    let mut issues = Vec::new();
    if !is_valid_id(&manifest.id) {
        issues.push(manifest_error(
            "id",
            format!("id {:?} 格式非法（应为 [a-z0-9-]+）", manifest.id),
        ));
    }
    if manifest.name.trim().is_empty() {
        issues.push(manifest_error("name", "name 不能为空".into()));
    }
    if manifest.version.trim().is_empty() {
        issues.push(manifest_error("version", "version 不能为空".into()));
    }
    if !matches!(manifest.source.as_str(), "builtin" | "ai" | "user") {
        issues.push(manifest_error(
            "source",
            format!("source {:?} 不属于 builtin|ai|user", manifest.source),
        ));
    }
    if !matches!(
        manifest.kind.as_str(),
        "config" | "registry" | "skill" | "theme" | "effect" | "asset" | "content"
    ) {
        issues.push(manifest_error(
            "kind",
            format!(
                "kind {:?} 不属于 config|registry|skill|theme|effect|asset|content",
                manifest.kind
            ),
        ));
    }
    if !matches!(manifest.schema_version, 1 | 2 | 3 | 4) {
        issues.push(manifest_error(
            "schemaVersion",
            format!(
                "schemaVersion {:?} 不受支持（只接受 1|2|3|4）",
                manifest.schema_version
            ),
        ));
    }
    // E2 预留空槽：仅 v3 锁命名空间（非空拒收）；v4 起正式解析（票 1.3 接管）。
    if manifest.schema_version == 3 {
        for (path, list) in [
            ("skills", &manifest.skills),
            ("commands", &manifest.commands),
        ] {
            if !list.is_empty() {
                issues.push(manifest_error(
                    path,
                    format!("{path} 是预留空槽，必须为空数组"),
                ));
            }
        }
    }
    if min_version_too_high(&manifest.min_app_version) {
        issues.push(manifest_error(
            "minAppVersion",
            version_gate_reason(&manifest.min_app_version),
        ));
    }
    issues.extend(commands_issues(manifest));
    issues.extend(skills_issues(manifest));
    issues.extend(contributes_issues(
        &manifest.contributes,
        &manifest.permissions,
        &manifest.id,
        manifest.schema_version,
    ));
    issues
}

/// v4 `commands[]` 逐条校验（票 1.3 / A-1.2）：id 命名空间、contexts/surfaces
/// 受控枚举、execution 两型。违规聚合到 `commands[i].<field>` 路径。
fn commands_issues(manifest: &ExtensionManifest) -> Vec<ManifestIssue> {
    let mut issues = Vec::new();
    if manifest.schema_version != 4 {
        return issues;
    }
    let expected_prefix = format!("plugin:{}:", manifest.id);
    for (index, entry) in manifest.commands.iter().enumerate() {
        if let Err((path, reason)) = validate_command_entry(entry, index, &expected_prefix) {
            issues.push(manifest_error(&path, reason));
        }
    }
    issues
}

/// v4 `skills[]` 条目校验（票 1.3 / A-1.3）：每条 `{name, description?, triggers?}`。
/// SKILL.md 存在性在加载期（`accept_parts`）判定——manifest 校验阶段拿不到目录。
fn skills_issues(manifest: &ExtensionManifest) -> Vec<ManifestIssue> {
    let mut issues = Vec::new();
    if manifest.schema_version != 4 {
        return issues;
    }
    for (index, entry) in manifest.skills.iter().enumerate() {
        let Some(obj) = entry.as_object() else {
            issues.push(manifest_error(
                &format!("skills[{index}]"),
                "技能项必须是对象".into(),
            ));
            continue;
        };
        if obj
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .is_empty()
        {
            issues.push(manifest_error(
                &format!("skills[{index}].name"),
                "技能缺少 name".into(),
            ));
        }
    }
    issues
}

/// 逐项校验 `contributes` 四类声明，错误带 `contributes.menus[0].id` 式字段路径。
fn contributes_issues(
    contributes: &serde_json::Value,
    permissions: &[String],
    package_id: &str,
    schema_version: u32,
) -> Vec<ManifestIssue> {
    let mut issues = Vec::new();
    let Some(obj) = contributes.as_object() else {
        if !contributes.is_null() && contributes != &serde_json::json!({}) {
            issues.push(manifest_error(
                "contributes",
                "contributes 必须是对象".into(),
            ));
        }
        return issues;
    };

    if let Some(menus) = obj.get("menus") {
        match menus.as_array() {
            Some(list) => {
                if !has_scope(permissions, "menus:add") {
                    issues.push(manifest_error(
                        "permissions",
                        "menus 贡献缺少 menus:add 权限".into(),
                    ));
                }
                for (index, entry) in list.iter().enumerate() {
                    if let Err(reason) = validate_contribution_menu(entry) {
                        issues.push(manifest_error(
                            &format!("contributes.menus[{index}]"),
                            reason,
                        ));
                    }
                }
            }
            None => issues.push(manifest_error(
                "contributes.menus",
                "menus 必须是数组".into(),
            )),
        }
    }

    if let Some(toolbar) = obj.get("toolbar") {
        match toolbar.as_array() {
            Some(list) => {
                if !has_scope(permissions, "toolbar:add") {
                    issues.push(manifest_error(
                        "permissions",
                        "toolbar 贡献缺少 toolbar:add 权限".into(),
                    ));
                }
                for (index, entry) in list.iter().enumerate() {
                    let Some(id) = entry.as_str() else {
                        issues.push(manifest_error(
                            &format!("contributes.toolbar[{index}]"),
                            "工具条项必须是字符串 id".into(),
                        ));
                        continue;
                    };
                    if !crate::surfaces::command_id_allowed(id) {
                        issues.push(manifest_error(
                            &format!("contributes.toolbar[{index}]"),
                            format!("未知命令 id {id}"),
                        ));
                    }
                }
            }
            None => issues.push(manifest_error(
                "contributes.toolbar",
                "toolbar 必须是数组".into(),
            )),
        }
    }

    if let Some(theme) = obj.get("theme") {
        match theme.as_object() {
            Some(map) => {
                if !has_scope(permissions, "theme:write") {
                    issues.push(manifest_error(
                        "permissions",
                        "theme 贡献缺少 theme:write 权限".into(),
                    ));
                }
                for (key, value) in map {
                    let Some(name) = crate::extensions::normalize_token_key(key) else {
                        issues.push(manifest_error(
                            &format!("contributes.theme.{key}"),
                            format!("token {key:?} 未声明"),
                        ));
                        continue;
                    };
                    let Some(value) = value.as_str() else {
                        issues.push(manifest_error(
                            &format!("contributes.theme.{key}"),
                            "token 值必须是字符串".into(),
                        ));
                        continue;
                    };
                    let token = name.strip_prefix("--app-").unwrap_or(&name);
                    if !crate::extensions::is_valid_token_value(token, value) {
                        issues.push(manifest_error(
                            &format!("contributes.theme.{key}"),
                            format!("token {key:?} 的值形状非法"),
                        ));
                    }
                }
            }
            None => issues.push(manifest_error(
                "contributes.theme",
                "theme 必须是对象".into(),
            )),
        }
    }

    if let Some(snippets) = obj.get("snippets") {
        match snippets.as_array() {
            Some(list) => {
                if !has_scope(permissions, "snippets:add") {
                    issues.push(manifest_error(
                        "permissions",
                        "snippets 贡献缺少 snippets:add 权限".into(),
                    ));
                }
                for (index, entry) in list.iter().enumerate() {
                    if let Err(reason) = parse_package_snippet(entry) {
                        issues.push(manifest_error(
                            &format!("contributes.snippets[{index}]"),
                            reason,
                        ));
                    }
                }
            }
            None => issues.push(manifest_error(
                "contributes.snippets",
                "snippets 必须是数组".into(),
            )),
        }
    }

    if let Some(slash) = obj.get("slash") {
        match slash.as_array() {
            Some(list) => {
                // slash 是 v4 起正式解析的贡献面（D1/D7）；v3 及更早按未知字段处理
                // （空槽容忍，非空拒收，与顶层 skills/commands 预留空槽同口径）。
                if schema_version < 4 {
                    if !list.is_empty() {
                        issues.push(manifest_error(
                            "contributes.slash",
                            "slash 贡献需 schemaVersion 4 起支持".into(),
                        ));
                    }
                } else {
                    // 缺 slash:add scope 不构成整包拒收（与 commands:declare 同口径）：
                    // 加载期 `parse_slash_slot` 整槽拒收并汇总 1 条聚合告警，包仍列出。
                    let expected_prefix = format!("plugin:{package_id}:");
                    for (index, entry) in list.iter().enumerate() {
                        if let Err((path, reason)) =
                            validate_slash_entry(entry, index, &expected_prefix)
                        {
                            issues.push(manifest_error(&path, reason));
                        }
                    }
                }
            }
            None => issues.push(manifest_error(
                "contributes.slash",
                "slash 必须是数组".into(),
            )),
        }
    }

    if let Some(selection) = obj.get("selection") {
        match selection.as_array() {
            Some(list) => {
                // selection 与 slash 同口径（D1/D7）：v4 起正式解析，v3 及更早
                // 按未知字段处理。
                if schema_version < 4 {
                    if !list.is_empty() {
                        issues.push(manifest_error(
                            "contributes.selection",
                            "selection 贡献需 schemaVersion 4 起支持".into(),
                        ));
                    }
                } else {
                    // 缺 selection:add scope 不构成整包拒收：加载期
                    // `parse_selection_slot` 整槽拒收并汇总 1 条聚合告警。
                    let expected_prefix = format!("plugin:{package_id}:");
                    for (index, entry) in list.iter().enumerate() {
                        if let Err((path, reason)) =
                            validate_selection_entry(entry, index, &expected_prefix)
                        {
                            issues.push(manifest_error(&path, reason));
                        }
                    }
                }
            }
            None => issues.push(manifest_error(
                "contributes.selection",
                "selection 必须是数组".into(),
            )),
        }
    }

    for (key, scope) in [
        ("effects", "effect:apply"),
        ("assets", "asset:read"),
        ("content", "content:read"),
    ] {
        if let Some(value) = obj.get(key) {
            match value.as_array() {
                Some(list) => {
                    if !has_scope(permissions, scope) {
                        issues.push(manifest_error(
                            "permissions",
                            format!("{key} 贡献缺少 {scope} 权限"),
                        ));
                    }
                    if key == "content" {
                        for (index, entry) in list.iter().enumerate() {
                            if let Err(reason) = crate::extensions::validate_content_entry(entry) {
                                issues.push(manifest_error(
                                    &format!("contributes.content[{index}]"),
                                    reason,
                                ));
                            }
                        }
                    }
                }
                None => issues.push(manifest_error(
                    &format!("contributes.{key}"),
                    format!("{key} 必须是数组"),
                )),
            }
        }
    }

    issues
}

/// 菜单项字段级校验，返回带字段路径的错误（供 `validate` 命令用）。
fn validate_contribution_menu(entry: &serde_json::Value) -> Result<(), String> {
    let obj = entry
        .as_object()
        .ok_or_else(|| "菜单项必须是对象".to_string())?;
    for field in ["id", "group", "label", "icon", "action"] {
        match obj.get(field).and_then(|v| v.as_str()) {
            Some(value) if !value.is_empty() => {}
            _ => return Err(format!("缺少或非字符串字段 {field}")),
        }
    }
    if !crate::surfaces::validate_menu_item(entry).is_some() {
        return Err("group/action 不在命令目录".into());
    }
    Ok(())
}

pub fn manifest_json_schema() -> serde_json::Value {
    serde_json::json!({
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "title": "ExtensionManifest",
        "type": "object",
        "additionalProperties": true,
        "required": ["id", "name", "version", "description", "source"],
        "properties": {
            "id": {"type": "string", "pattern": "^[a-z0-9-]+$"},
            "name": {"type": "string"},
            "version": {"type": "string"},
            "description": {"type": "string"},
            "source": {"type": "string", "enum": ["builtin", "ai", "user"]},
            "schemaVersion": {"type": "integer", "enum": [1, 2, 3, 4], "default": 1},
            "kind": {"type": "string", "enum": ["config", "registry", "skill", "theme", "effect", "asset", "content"], "default": "skill"},
            "contributes": {"type": "object"},
            "permissions": {"type": "array", "items": {"type": "string"}},
            "minAppVersion": {"type": "string", "default": ""},
            "execution": {"type": ["string", "null"]},
            "skills": {"type": "array", "items": {"type": "object"}},
            "commands": {"type": "array", "items": {"type": "object"}},
            "priority": {"type": "integer", "default": 0}
        }
    })
}

pub fn validate_extension_package_at(path: &str) -> Result<ManifestValidation, AppError> {
    let src = PathBuf::from(path);
    let meta = std::fs::metadata(&src).map_err(|e| io(&format!("validate source {path}"), e))?;

    let mut errors = Vec::new();
    if meta.is_dir() {
        let manifest_path = src.join(MANIFEST_FILE);
        let raw = match std::fs::read_to_string(&manifest_path) {
            Ok(raw) => raw,
            Err(e) => {
                return Ok(ManifestValidation {
                    ok: false,
                    errors: vec![manifest_error(MANIFEST_FILE, format!("读取失败：{}", e))],
                });
            }
        };
        match serde_json::from_str::<ExtensionManifest>(&raw) {
            Ok(manifest) => errors = manifest_issues(&manifest),
            Err(e) => errors.push(manifest_error(
                MANIFEST_FILE,
                format!("manifest 解析失败：{e}"),
            )),
        }
        if !src.join(SKILL_FILE).is_file() {
            errors.push(manifest_error(SKILL_FILE, "缺少 SKILL.md".into()));
        }
        return Ok(ManifestValidation {
            ok: errors.is_empty(),
            errors,
        });
    }

    if meta.is_file() {
        let is_zip = src
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("zip"))
            .unwrap_or(false);
        if !is_zip {
            return Err(validation(
                "validate",
                format!("不支持的校验源类型：{path}（应为文件夹或 .zip）"),
            ));
        }
        let temp = tempfile::tempdir().map_err(|e| io("create temp dir", e))?;
        extract_zip(&src, temp.path())?;
        let root = match locate_zip_root(temp.path()) {
            Some(root) => root,
            None => {
                return Ok(ManifestValidation {
                    ok: false,
                    errors: vec![manifest_error(
                        MANIFEST_FILE,
                        format!("zip 内缺少 {MANIFEST_FILE} 与 {SKILL_FILE}"),
                    )],
                });
            }
        };
        let raw = match std::fs::read_to_string(root.join(MANIFEST_FILE)) {
            Ok(raw) => raw,
            Err(e) => {
                return Ok(ManifestValidation {
                    ok: false,
                    errors: vec![manifest_error(MANIFEST_FILE, format!("读取失败：{e}"))],
                });
            }
        };
        match serde_json::from_str::<ExtensionManifest>(&raw) {
            Ok(manifest) => errors = manifest_issues(&manifest),
            Err(e) => errors.push(manifest_error(
                MANIFEST_FILE,
                format!("manifest 解析失败：{e}"),
            )),
        }
        return Ok(ManifestValidation {
            ok: errors.is_empty(),
            errors,
        });
    }

    Err(validation(
        "validate",
        format!("校验源不存在或不可读：{path}"),
    ))
}

fn has_scope(permissions: &[String], scope: &str) -> bool {
    permissions.iter().any(|p| p == scope)
}

/// 单个 SKILL.md 注入 agent 上下文的最大字符数（EXT-V2-2）。超长按字符边界
/// 截断并追加「…（已截断）」，不整包拒绝；一轮聚合一条告警。
const MAX_SKILL_CONTEXT_CHARS: usize = 8000;

/// SKILL 注入门（EXT-V2-2 / 设计 D3）：默认关闭——只有 `kind == "skill"` 或包
/// 显式声明 `skill:inject` scope 的**启用**非内置包才注入。返回 `(是否注入, 原因)`，
/// 注入门与设置页注入清单共用此判定，避免两处漂移。
pub(crate) fn inject_decision_for(package: &ExtensionPackage) -> (bool, &'static str) {
    if package.verified_source == "builtin" {
        return (false, "内置不注入");
    }
    if !package.enabled {
        return (false, "已停用");
    }
    if package.kind == "skill" || has_scope(&package.permissions, "skill:inject") {
        return (true, "已注入");
    }
    (false, "非 skill 且未声明 skill:inject")
}

/// 超长 SKILL 截断到 `MAX_SKILL_CONTEXT_CHARS`（按字符边界，避免切断多字节），
/// 并追加截断标记。返回 `(截断后文本, 是否发生截断)`。
pub(crate) fn truncate_skill(skill: &str) -> (String, bool) {
    if skill.chars().count() <= MAX_SKILL_CONTEXT_CHARS {
        return (skill.to_string(), false);
    }
    let mut out: String = skill.chars().take(MAX_SKILL_CONTEXT_CHARS).collect();
    out.push_str("…（已截断）");
    (out, true)
}

/// 设置页「将注入哪些 SKILL」清单的一行（EXT-V2-2）。
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SkillInjectionStatus {
    pub id: String,
    pub name: String,
    /// SKILL.md 原始字符数（截断前）。
    pub skill_len: usize,
    pub injected: bool,
    /// 「已注入」/「非 skill 且未声明 skill:inject」/「已停用」/「内置不注入」/「超长已截断」。
    pub reason: String,
}

/// 逐包列出注入状态，供设置页渲染。与 `enabled_skill_context_at` 共用
/// `inject_decision_for`，保证清单与真实注入一致。
pub fn skill_injection_summary_at(base: &Path) -> Result<Vec<SkillInjectionStatus>, AppError> {
    let mut rows = Vec::new();
    for package in list_extension_packages_at(base)? {
        let (injected, reason) = inject_decision_for(&package);
        let reason = if injected && package.skill.chars().count() > MAX_SKILL_CONTEXT_CHARS {
            "超长已截断".to_string()
        } else {
            reason.to_string()
        };
        rows.push(SkillInjectionStatus {
            id: package.id,
            name: package.name,
            skill_len: package.skill.chars().count(),
            injected,
            reason,
        });
    }
    Ok(rows)
}

/// 宿主应用版本（与 `tauri.conf.json` 的 version 一致）。
const HOST_APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/// 把 `"0.4.0"` 拆成数字段；非数字段按 0 处理，避免引入版本解析依赖。
fn version_segments(version: &str) -> Vec<u64> {
    version
        .trim()
        .split('.')
        .map(|part| part.trim().parse::<u64>().unwrap_or(0))
        .collect()
}

/// 数字段逐位比较；缺失段按 0 补齐（`"0.3"` < `"0.4.0"`）。
fn compare_versions(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let left = version_segments(a);
    let right = version_segments(b);
    let len = left.len().max(right.len());
    for index in 0..len {
        let l = left.get(index).copied().unwrap_or(0);
        let r = right.get(index).copied().unwrap_or(0);
        match l.cmp(&r) {
            Ordering::Equal => continue,
            other => return other,
        }
    }
    Ordering::Equal
}

/// `min_app_version` 高于宿主版本时返回 true；空串 / 非法段视为无约束。
fn min_version_too_high(min_app_version: &str) -> bool {
    let min = min_app_version.trim();
    !min.is_empty() && compare_versions(min, HOST_APP_VERSION) == std::cmp::Ordering::Greater
}

fn version_gate_reason(min_app_version: &str) -> String {
    format!(
        "最低版本 {} 高于当前 {HOST_APP_VERSION}",
        min_app_version.trim()
    )
}

fn menu_with_defaults(raw: &serde_json::Value) -> serde_json::Value {
    let mut value = raw.clone();
    if let Some(map) = value.as_object_mut() {
        if !map.contains_key("order") {
            map.insert("order".into(), serde_json::json!(900));
        }
        if !map.contains_key("enabled") {
            map.insert("enabled".into(), serde_json::json!(true));
        }
    }
    value
}

fn parse_package_snippet(raw: &serde_json::Value) -> Result<PackageSnippet, String> {
    let obj = raw.as_object().ok_or_else(|| "非对象".to_string())?;
    let id = obj
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "缺少 id".to_string())?;
    if !is_valid_id(id) {
        return Err(format!("id {id:?} 格式非法"));
    }
    let body = obj
        .get("body")
        .and_then(|v| v.as_str())
        .ok_or_else(|| format!("片段 {id} 缺少 body"))?;
    let keywords = match obj.get("keywords") {
        None | Some(serde_json::Value::Null) => Vec::new(),
        Some(serde_json::Value::Array(list)) => list
            .iter()
            .map(|v| v.as_str().map(str::to_string))
            .collect::<Option<Vec<_>>>()
            .ok_or_else(|| format!("片段 {id} 的 keywords 含非字符串"))?,
        Some(_) => return Err(format!("片段 {id} 的 keywords 类型非法")),
    };
    let label = obj
        .get("label")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(id)
        .to_string();
    Ok(PackageSnippet {
        id: id.to_string(),
        label,
        keywords,
        body: body.to_string(),
    })
}

enum CommandSlot {
    Accepted(Vec<crate::surfaces::CommandCatalogEntry>),
    Partial {
        accepted: Vec<crate::surfaces::CommandCatalogEntry>,
        warning: String,
    },
    Rejected(String),
}

/// 解析 v4 `commands[]` 槽（票 1.3 / A-1.2）：缺 `commands:declare` scope 整槽
/// 拒收；逐条校验 id 命名空间 / contexts / surfaces / execution，非法条目跳过
/// 并聚合告警，包本身不拒、合法兄弟条目不受影响。
fn parse_command_slot(
    commands: &[serde_json::Value],
    permissions: &[String],
    package_id: &str,
    priority: i64,
) -> Option<CommandSlot> {
    if commands.is_empty() {
        return None;
    }
    if !has_scope(permissions, "commands:declare") {
        return Some(CommandSlot::Rejected(
            "缺少 commands:declare 权限，已跳过 commands 槽".into(),
        ));
    }
    let expected_prefix = format!("plugin:{package_id}:");
    let mut accepted = Vec::new();
    let mut rejected = 0usize;
    let mut first = String::new();
    for entry in commands {
        match parse_plugin_command(entry, &expected_prefix, package_id, priority) {
            Ok(command) => accepted.push(command),
            Err(reason) => {
                if rejected == 0 {
                    first = reason;
                }
                rejected += 1;
            }
        }
    }
    if rejected > 0 {
        return Some(CommandSlot::Partial {
            accepted,
            warning: format!("commands 槽有 {rejected} 项被拒（{first}）"),
        });
    }
    Some(CommandSlot::Accepted(accepted))
}

fn parse_plugin_command(
    raw: &serde_json::Value,
    expected_prefix: &str,
    package_id: &str,
    priority: i64,
) -> Result<crate::surfaces::CommandCatalogEntry, String> {
    validate_command_entry(raw, 0, expected_prefix).map_err(|(_, reason)| reason)?;
    let obj = raw.as_object().expect("校验已通过，必为对象");
    let id = obj.get("id").and_then(|v| v.as_str()).unwrap_or("");
    let title = obj.get("title").and_then(|v| v.as_str()).unwrap_or("");
    let execution = obj.get("execution").and_then(|v| v.as_str()).unwrap_or("");
    let contexts = obj
        .get("contexts")
        .and_then(|v| v.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    let mut surfaces = Vec::new();
    if let Some(list) = obj.get("surfaces").and_then(|v| v.as_array()) {
        for surface in list {
            if let Some(surface) = surface.as_str() {
                surfaces.push(surface.to_string());
            }
        }
    }
    let keywords = match obj.get("keywords") {
        None | Some(serde_json::Value::Null) => Vec::new(),
        Some(serde_json::Value::Array(list)) => list
            .iter()
            .map(|v| v.as_str().map(str::to_string))
            .collect::<Option<Vec<_>>>()
            .ok_or_else(|| format!("命令 {id} 的 keywords 含非字符串"))?,
        Some(_) => return Err(format!("命令 {id} 的 keywords 类型非法")),
    };
    let confirmation = obj
        .get("confirmation")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    Ok(crate::surfaces::CommandCatalogEntry {
        id: id.to_string(),
        label: title.to_string(),
        icon: obj
            .get("icon")
            .and_then(|v| v.as_str())
            .unwrap_or("sparkle")
            .to_string(),
        scope: "global".into(),
        description: obj
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        keywords,
        surfaces,
        plugin_id: Some(package_id.to_string()),
        source: Some("plugin".into()),
        contexts: Some(contexts),
        priority: Some(priority),
        execution: Some(execution.to_string()),
        confirmation,
        host_command: obj
            .get("hostCommand")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        skill_name: obj
            .get("skillName")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string),
    })
}

enum SlashSlot {
    Accepted(Vec<SlashContribution>),
    Partial {
        accepted: Vec<SlashContribution>,
        warning: String,
    },
    Rejected(String),
}

/// 解析 v4 `contributes.slash[]`（票 2.1 / A-3.4）：缺 `slash:add` scope 整槽
/// 拒收；逐条校验 id 命名空间 / contexts / execution，非法条目跳过并聚合告警，
/// 包本身不拒、合法兄弟条目不受影响。
fn parse_slash_slot(
    list: &[serde_json::Value],
    permissions: &[String],
    package_id: &str,
) -> Option<SlashSlot> {
    if list.is_empty() {
        return None;
    }
    if !has_scope(permissions, "slash:add") {
        return Some(SlashSlot::Rejected(
            "缺少 slash:add 权限，已跳过 slash 贡献".into(),
        ));
    }
    let expected_prefix = format!("plugin:{package_id}:");
    let mut accepted = Vec::new();
    let mut rejected = 0usize;
    let mut first = String::new();
    for (index, entry) in list.iter().enumerate() {
        match parse_slash_entry(entry, index, &expected_prefix, package_id) {
            Ok(item) => accepted.push(item),
            Err(reason) => {
                if rejected == 0 {
                    first = reason;
                }
                rejected += 1;
            }
        }
    }
    if rejected > 0 {
        return Some(SlashSlot::Partial {
            accepted,
            warning: format!("slash 贡献有 {rejected} 项被拒（{first}）"),
        });
    }
    Some(SlashSlot::Accepted(accepted))
}

fn parse_slash_entry(
    raw: &serde_json::Value,
    index: usize,
    expected_prefix: &str,
    package_id: &str,
) -> Result<SlashContribution, String> {
    validate_slash_entry(raw, index, expected_prefix).map_err(|(_, reason)| reason)?;
    let obj = raw.as_object().expect("校验已通过，必为对象");
    let id = obj.get("id").and_then(|v| v.as_str()).unwrap_or("");
    let title = obj.get("title").and_then(|v| v.as_str()).unwrap_or("");
    let execution = obj.get("execution").and_then(|v| v.as_str()).unwrap_or("");
    let contexts = obj
        .get("contexts")
        .and_then(|v| v.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    // keywords 类型已由 validate_slash_entry 校验（数组且元素均字符串）。
    let keywords = obj
        .get("keywords")
        .and_then(|v| v.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    Ok(SlashContribution {
        id: id.to_string(),
        label: title.to_string(),
        icon: obj
            .get("icon")
            .and_then(|v| v.as_str())
            .unwrap_or("sparkle")
            .to_string(),
        keywords,
        contexts,
        plugin_id: package_id.to_string(),
        execution: execution.to_string(),
        host_command: obj
            .get("hostCommand")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string),
    })
}

enum SelectionSlot {
    Accepted(Vec<SelectionContribution>),
    Partial {
        accepted: Vec<SelectionContribution>,
        warning: String,
    },
    Rejected(String),
}

/// 解析 v4 `contributes.selection[]`（票 2.3 / A-3.2）：缺 `selection:add` scope
/// 整槽拒收；逐条校验 id 命名空间 / contexts / execution，非法条目跳过并聚合
/// 告警，包本身不拒、合法兄弟条目不受影响。
fn parse_selection_slot(
    list: &[serde_json::Value],
    permissions: &[String],
    package_id: &str,
    package_name: &str,
    package_permissions: &[String],
) -> Option<SelectionSlot> {
    if list.is_empty() {
        return None;
    }
    if !has_scope(permissions, "selection:add") {
        return Some(SelectionSlot::Rejected(
            "缺少 selection:add 权限，已跳过 selection 贡献".into(),
        ));
    }
    let expected_prefix = format!("plugin:{package_id}:");
    let mut accepted = Vec::new();
    let mut rejected = 0usize;
    let mut first = String::new();
    for (index, entry) in list.iter().enumerate() {
        match parse_selection_entry(
            entry,
            index,
            &expected_prefix,
            package_id,
            package_name,
            package_permissions,
        ) {
            Ok(item) => accepted.push(item),
            Err(reason) => {
                if rejected == 0 {
                    first = reason;
                }
                rejected += 1;
            }
        }
    }
    if rejected > 0 {
        return Some(SelectionSlot::Partial {
            accepted,
            warning: format!("selection 贡献有 {rejected} 项被拒（{first}）"),
        });
    }
    Some(SelectionSlot::Accepted(accepted))
}

fn parse_selection_entry(
    raw: &serde_json::Value,
    index: usize,
    expected_prefix: &str,
    package_id: &str,
    package_name: &str,
    package_permissions: &[String],
) -> Result<SelectionContribution, String> {
    validate_selection_entry(raw, index, expected_prefix).map_err(|(_, reason)| reason)?;
    let obj = raw.as_object().expect("校验已通过，必为对象");
    let id = obj.get("id").and_then(|v| v.as_str()).unwrap_or("");
    let title = obj.get("title").and_then(|v| v.as_str()).unwrap_or("");
    let execution = obj.get("execution").and_then(|v| v.as_str()).unwrap_or("");
    let contexts = obj
        .get("contexts")
        .and_then(|v| v.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    let keywords = obj
        .get("keywords")
        .and_then(|v| v.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    Ok(SelectionContribution {
        id: id.to_string(),
        label: title.to_string(),
        icon: obj
            .get("icon")
            .and_then(|v| v.as_str())
            .unwrap_or("sparkle")
            .to_string(),
        keywords,
        contexts,
        plugin_id: package_id.to_string(),
        plugin_name: package_name.to_string(),
        permissions: package_permissions.to_vec(),
        execution: execution.to_string(),
        host_command: obj
            .get("hostCommand")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        skill_name: obj
            .get("skillName")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string),
    })
}

fn parse_skill_entry(raw: &serde_json::Value) -> Result<(), String> {
    let obj = raw
        .as_object()
        .ok_or_else(|| "技能项必须是对象".to_string())?;
    if obj
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .is_empty()
    {
        return Err("技能缺少 name".into());
    }
    Ok(())
}

enum SkillSlot {
    Accepted(Vec<SkillContribution>),
    Partial {
        accepted: Vec<SkillContribution>,
        warning: String,
    },
    Rejected(String),
}

/// 解析 v4 `skills[]` 槽（票 2.2 / A-4.1）：逐条校验 `{name, description?,
/// triggers?}`，合法条目投影为 `SkillContribution`（含包内 SKILL.md 截断文本）。
/// 缺 `commands:declare` scope 整槽拒收（与 commands 同门控）；非法条目跳过并
/// 聚合告警，包本身不拒、合法兄弟条目不受影响。`skill_text` 为空（无 SKILL.md）
/// 时该条拒收。
#[allow(clippy::too_many_arguments)]
fn parse_skill_slot(
    skills: &[serde_json::Value],
    permissions: &[String],
    package_id: &str,
    package_name: &str,
    package_permissions: &[String],
    skill_text: &str,
) -> Option<SkillSlot> {
    if skills.is_empty() {
        return None;
    }
    if !has_scope(permissions, "commands:declare") {
        return Some(SkillSlot::Rejected(
            "缺少 commands:declare 权限，已跳过 skills 槽".into(),
        ));
    }
    let (skill_text, _) = truncate_skill(skill_text);
    let mut accepted = Vec::new();
    let mut rejected = 0usize;
    let mut first = String::new();
    for entry in skills {
        match parse_skill_entry(entry) {
            Ok(()) => {}
            Err(reason) => {
                if rejected == 0 {
                    first = reason;
                }
                rejected += 1;
                continue;
            }
        }
        let obj = entry.as_object().expect("校验已通过，必为对象");
        let name = obj.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let description = obj
            .get("description")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let triggers = obj
            .get("triggers")
            .and_then(|v| v.as_array())
            .map(|list| {
                list.iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        accepted.push(SkillContribution {
            name: name.to_string(),
            description,
            triggers,
            plugin_id: package_id.to_string(),
            plugin_name: package_name.to_string(),
            permissions: package_permissions.to_vec(),
            skill_text: skill_text.clone(),
        });
    }
    if rejected > 0 {
        return Some(SkillSlot::Partial {
            accepted,
            warning: format!("skills 贡献有 {rejected} 项被拒（{first}）"),
        });
    }
    Some(SkillSlot::Accepted(accepted))
}

fn accept_parts(
    contributes: &serde_json::Value,
    permissions: &[String],
    package_id: &str,
) -> (AcceptedContributions, Vec<String>) {
    accept_parts_with_slots(
        contributes,
        permissions,
        package_id,
        package_id,
        permissions,
        "",
        &[],
        &[],
        0,
        true,
    )
}

/// `accept_parts` 全量版：额外接收 manifest 顶层 `commands` / `skills` 槽与包
/// `priority`（票 1.3）。`commands` 经 `commands:declare` scope 门控，合法条目
/// 投影为 `CommandCatalogEntry`；`skills` 条目要求包内有 SKILL.md（由调用方在
/// 加载期判定，此处只校验形状）。
#[allow(clippy::too_many_arguments)]
fn accept_parts_with_slots(
    contributes: &serde_json::Value,
    permissions: &[String],
    package_id: &str,
    package_name: &str,
    package_permissions: &[String],
    skill_text: &str,
    commands: &[serde_json::Value],
    skills: &[serde_json::Value],
    priority: i64,
    has_skill_file: bool,
) -> (AcceptedContributions, Vec<String>) {
    let mut accepted = AcceptedContributions::default();
    let mut warnings = Vec::new();

    if let Some(slot) = parse_command_slot(commands, permissions, package_id, priority) {
        match slot {
            CommandSlot::Accepted(items) => accepted.commands = items,
            CommandSlot::Partial {
                accepted: items,
                warning,
            } => {
                accepted.commands = items;
                warnings.push(format!("{package_id}: {warning}"));
            }
            CommandSlot::Rejected(reason) => warnings.push(format!("{package_id}: {reason}")),
        }
    }
    let slash_list = contributes
        .get("slash")
        .and_then(|v| v.as_array())
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    if let Some(slot) = parse_slash_slot(slash_list, permissions, package_id) {
        match slot {
            SlashSlot::Accepted(items) => accepted.slash = items,
            SlashSlot::Partial {
                accepted: items,
                warning,
            } => {
                accepted.slash = items;
                warnings.push(format!("{package_id}: {warning}"));
            }
            SlashSlot::Rejected(reason) => warnings.push(format!("{package_id}: {reason}")),
        }
    }
    let selection_list = contributes
        .get("selection")
        .and_then(|v| v.as_array())
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    if let Some(slot) = parse_selection_slot(
        selection_list,
        permissions,
        package_id,
        package_name,
        package_permissions,
    ) {
        match slot {
            SelectionSlot::Accepted(items) => accepted.selection = items,
            SelectionSlot::Partial {
                accepted: items,
                warning,
            } => {
                accepted.selection = items;
                warnings.push(format!("{package_id}: {warning}"));
            }
            SelectionSlot::Rejected(reason) => warnings.push(format!("{package_id}: {reason}")),
        }
    }
    if !skills.is_empty() {
        let mut rejected = 0usize;
        let mut first = String::new();
        if !has_skill_file {
            rejected = skills.len();
            first = "缺少 SKILL.md".to_string();
        } else if let Some(slot) = parse_skill_slot(
            skills,
            permissions,
            package_id,
            package_name,
            package_permissions,
            skill_text,
        ) {
            match slot {
                SkillSlot::Accepted(items) => accepted.skills = items,
                SkillSlot::Partial {
                    accepted: items,
                    warning,
                } => {
                    accepted.skills = items;
                    warnings.push(format!("{package_id}: {warning}"));
                }
                SkillSlot::Rejected(reason) => {
                    warnings.push(format!("{package_id}: {reason}"));
                }
            }
        }
        if rejected > 0 {
            warnings.push(format!(
                "{package_id}: skills 贡献有 {rejected} 项被拒（{first}）"
            ));
        }
    }

    let Some(obj) = contributes.as_object() else {
        if !contributes.is_null() && contributes != &serde_json::json!({}) {
            warnings.push(format!("{package_id}: contributes 不是对象，已忽略"));
        }
        return (accepted, warnings);
    };

    if let Some(menus) = obj.get("menus") {
        match menus.as_array() {
            Some(list) if !list.is_empty() => {
                if !has_scope(permissions, "menus:add") {
                    warnings.push(format!(
                        "{package_id}: 缺少 menus:add 权限，已跳过 menus 贡献"
                    ));
                } else {
                    let mut rejected = 0usize;
                    let mut first = String::new();
                    for entry in list {
                        let normalized = menu_with_defaults(entry);
                        match crate::surfaces::validate_menu_item(&normalized) {
                            Some(item) => {
                                if let Ok(value) = serde_json::to_value(&item) {
                                    accepted.menus.push(value);
                                }
                            }
                            None => {
                                let id = entry
                                    .get("id")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("(缺 id)");
                                if rejected == 0 {
                                    first = format!("菜单项 {id} 非法（group/action 不在目录）");
                                }
                                rejected += 1;
                            }
                        }
                    }
                    if rejected > 0 {
                        warnings.push(format!(
                            "{package_id}: menus 贡献有 {rejected} 项被拒（{first}）"
                        ));
                    }
                }
            }
            Some(_) => {}
            None => warnings.push(format!("{package_id}: menus 必须是数组")),
        }
    }

    if let Some(toolbar) = obj.get("toolbar") {
        match toolbar.as_array() {
            Some(list) if !list.is_empty() => {
                if !has_scope(permissions, "toolbar:add") {
                    warnings.push(format!(
                        "{package_id}: 缺少 toolbar:add 权限，已跳过 toolbar 贡献"
                    ));
                } else {
                    let mut rejected = 0usize;
                    let mut first = String::new();
                    for entry in list {
                        match entry.as_str() {
                            Some(id) if crate::surfaces::command_id_allowed(id) => {
                                accepted.toolbar.push(id.to_string())
                            }
                            Some(id) => {
                                if rejected == 0 {
                                    first = format!("未知命令 id {id}");
                                }
                                rejected += 1;
                            }
                            None => {
                                if rejected == 0 {
                                    first = "工具条项必须是字符串 id".to_string();
                                }
                                rejected += 1;
                            }
                        }
                    }
                    if rejected > 0 {
                        warnings.push(format!(
                            "{package_id}: toolbar 贡献有 {rejected} 项被拒（{first}）"
                        ));
                    }
                }
            }
            Some(_) => {}
            None => warnings.push(format!("{package_id}: toolbar 必须是数组")),
        }
    }

    if let Some(theme) = obj.get("theme") {
        match theme.as_object() {
            Some(map) if !map.is_empty() => {
                if !has_scope(permissions, "theme:write") {
                    warnings.push(format!(
                        "{package_id}: 缺少 theme:write 权限，已跳过 theme 贡献"
                    ));
                } else {
                    let mut rejected = 0usize;
                    let mut first = String::new();
                    for (key, value) in map {
                        let normalized = crate::extensions::normalize_token_key(key);
                        let name = normalized.as_deref().and_then(|k| k.strip_prefix("--app-"));
                        let valid = match (name, value.as_str()) {
                            (Some(name), Some(value))
                                if crate::extensions::is_valid_token_value(name, value) =>
                            {
                                accepted
                                    .theme
                                    .insert(normalized.unwrap(), value.to_string());
                                true
                            }
                            _ => false,
                        };
                        if !valid {
                            if rejected == 0 {
                                first = format!("token {key:?} 未声明或值非法");
                            }
                            rejected += 1;
                        }
                    }
                    if rejected > 0 {
                        warnings.push(format!(
                            "{package_id}: theme 贡献有 {rejected} 项被拒（{first}）"
                        ));
                    }
                    // 对比度机检（TP-3 / 设计 D4）：对包声明的整套 token 跑，
                    // 不达标前景回退默认 + 聚合告警（不整包拒绝）。
                    warnings.extend(crate::extensions::enforce_contrast(&mut accepted.theme));
                }
            }
            Some(_) => {}
            None => warnings.push(format!("{package_id}: theme 必须是对象")),
        }
    }

    if let Some(snippets) = obj.get("snippets") {
        match snippets.as_array() {
            Some(list) if !list.is_empty() => {
                if !has_scope(permissions, "snippets:add") {
                    warnings.push(format!(
                        "{package_id}: 缺少 snippets:add 权限，已跳过 snippets 贡献"
                    ));
                } else {
                    let mut rejected = 0usize;
                    let mut first = String::new();
                    for entry in list {
                        match parse_package_snippet(entry) {
                            Ok(snippet) => accepted.snippets.push(snippet),
                            Err(reason) => {
                                if rejected == 0 {
                                    first = reason;
                                }
                                rejected += 1;
                            }
                        }
                    }
                    if rejected > 0 {
                        warnings.push(format!(
                            "{package_id}: snippets 贡献有 {rejected} 项被拒（{first}）"
                        ));
                    }
                }
            }
            Some(_) => {}
            None => warnings.push(format!("{package_id}: snippets 必须是数组")),
        }
    }

    if let Some(value) = obj.get("effects") {
        match value.as_array() {
            Some(list) if !list.is_empty() => {
                if !has_scope(permissions, "effect:apply") {
                    warnings.push(format!(
                        "{package_id}: 缺少 effect:apply 权限，已跳过 effects 贡献"
                    ));
                } else {
                    let (accepted_effects, effect_warnings) =
                        crate::extensions::accept_effect_entries(list);
                    accepted.effects = accepted_effects;
                    for warning in effect_warnings {
                        warnings.push(format!("{package_id}: {warning}"));
                    }
                }
            }
            Some(_) => {}
            None => warnings.push(format!("{package_id}: effects 必须是数组")),
        }
    }

    for (key, scope) in [("assets", "asset:read"), ("content", "content:read")] {
        if let Some(value) = obj.get(key) {
            match value.as_array() {
                Some(list) if !list.is_empty() => {
                    if !has_scope(permissions, scope) {
                        warnings.push(format!(
                            "{package_id}: 缺少 {scope} 权限，已跳过 {key} 贡献"
                        ));
                    } else if key == "assets" {
                        let (accepted_assets, asset_warnings) =
                            crate::extensions::accept_asset_entries(list);
                        accepted.assets = accepted_assets;
                        for warning in asset_warnings {
                            warnings.push(format!("{package_id}: {warning}"));
                        }
                    } else {
                        let (accepted_content, content_warnings) =
                            crate::extensions::accept_content_entries(list);
                        accepted.content = accepted_content;
                        for warning in content_warnings {
                            warnings.push(format!("{package_id}: {warning}"));
                        }
                    }
                }
                Some(_) => {}
                None => warnings.push(format!("{package_id}: {key} 必须是数组")),
            }
        }
    }

    (accepted, warnings)
}

fn effect_id(entry: &serde_json::Value) -> Option<&str> {
    entry.get("id").and_then(|v| v.as_str())
}

/// 校验 manifest 的 `contributes`：按权限 scope 放行四类贡献，逐项校验并聚合告警。
pub fn accept_contributions(manifest: &ExtensionManifest) -> (AcceptedContributions, Vec<String>) {
    accept_contributions_with_skill(manifest, true, "")
}

/// `has_skill_file` 供加载期判定 v4 skills 条目是否引用了包内 SKILL.md（A-1.3）：
/// 包内无 SKILL.md 时每个 skills 条目拒收并聚合告警，包本身仍列出。
pub fn accept_contributions_with_skill(
    manifest: &ExtensionManifest,
    has_skill_file: bool,
    skill_text: &str,
) -> (AcceptedContributions, Vec<String>) {
    if min_version_too_high(&manifest.min_app_version) {
        return (
            AcceptedContributions::default(),
            vec![format!(
                "包 {}: {}",
                manifest.id,
                version_gate_reason(&manifest.min_app_version)
            )],
        );
    }
    // 槽解析按 schema_version >= 4 门控（S3 / D1）：v3 及更早的 `commands` /
    // `skills` 是预留空槽（v3 非空在 manifest 校验层硬拒），不得在此投影——
    // 否则绕过导入校验、手放目录的 v3 包会把命令泄漏进快照。
    let (commands, skills) = if manifest.schema_version >= 4 {
        (manifest.commands.as_slice(), manifest.skills.as_slice())
    } else {
        (&[][..], &[][..])
    };
    accept_parts_with_slots(
        &manifest.contributes,
        &manifest.permissions,
        &manifest.id,
        &manifest.name,
        &manifest.permissions,
        skill_text,
        commands,
        skills,
        manifest.priority,
        has_skill_file,
    )
}

/// 合并所有启用中的非内置包的贡献；告警带包 id 前缀。
///
/// 冲突裁决（P1-8 / TP-4）：同 id 多包贡献不再「先到先得静默」——`priority`
/// 高者胜；同 `priority` 且内容相同静默去重；同 `priority` 且内容不同则保留先
/// 扫到的并聚合一条显式告警（含 id 与冲突包），不再用包 id 顺序隐式决定胜负。
///
/// theme 例外：主题包（`kind=theme`）由 `activeThemeId` 单源激活
/// （`active_theme_tokens_at`），多包 theme 不在此合并；此处的 `theme` 贡献
/// 只可能来自非主题包，同 key 冲突仍按 `priority` 裁决。
pub fn enabled_contributions(base: &Path) -> (AcceptedContributions, Vec<String>) {
    let mut merged = AcceptedContributions::default();
    let mut priorities = MergePriorities::default();
    let mut warnings = Vec::new();
    let packages = match list_extension_packages_at(base) {
        Ok(packages) => packages,
        Err(_) => return (merged, warnings),
    };

    for package in packages {
        if package.verified_source == "builtin" || !package.enabled {
            continue;
        }
        if min_version_too_high(&package.min_app_version) {
            warnings.push(format!(
                "{}: {}",
                package.id,
                version_gate_reason(&package.min_app_version)
            ));
            continue;
        }
        let (accepted, package_warnings) =
            accept_parts(&package.contributes, &package.permissions, &package.id);
        for command in package.commands {
            merge_command(
                &mut merged.commands,
                &mut priorities.commands,
                command,
                &package.id,
                &mut warnings,
            );
        }
        for entry in accepted.slash {
            merge_slash(
                &mut merged.slash,
                &mut priorities.slash,
                entry,
                package.priority,
                &package.id,
                &mut warnings,
            );
        }
        for entry in accepted.selection {
            merge_selection(
                &mut merged.selection,
                &mut priorities.selection,
                entry,
                package.priority,
                &package.id,
                &mut warnings,
            );
        }
        for entry in package.skills {
            merge_skill(
                &mut merged.skills,
                &mut priorities.skills,
                entry,
                package.priority,
                &package.id,
                &mut warnings,
            );
        }
        for menu in accepted.menus {
            let id = menu.get("id").and_then(|v| v.as_str()).unwrap_or("");
            if !merged
                .menus
                .iter()
                .any(|existing| existing.get("id").and_then(|v| v.as_str()) == Some(id))
            {
                merged.menus.push(menu);
            }
        }
        for id in accepted.toolbar {
            if !merged.toolbar.contains(&id) {
                merged.toolbar.push(id);
            }
        }
        for (key, value) in accepted.theme {
            merge_token(
                &mut merged.theme,
                &mut priorities.theme,
                key,
                value,
                package.priority,
                &package.id,
                &mut warnings,
            );
        }
        for snippet in accepted.snippets {
            merge_snippet(
                &mut merged.snippets,
                &mut priorities.snippets,
                snippet,
                package.priority,
                &package.id,
                &mut warnings,
            );
        }
        for entry in accepted.effects {
            if !merged
                .effects
                .iter()
                .any(|existing| effect_id(existing) == effect_id(&entry))
            {
                merged.effects.push(entry);
            }
        }
        for entry in accepted.assets {
            if !merged
                .assets
                .iter()
                .any(|existing| existing.get("id") == entry.get("id"))
            {
                merged.assets.push(entry);
            }
        }
        for entry in accepted.content {
            if !merged
                .content
                .iter()
                .any(|existing| existing.get("id") == entry.get("id"))
            {
                merged.content.push(entry);
            }
        }
        for warning in package_warnings {
            if warning.starts_with(&package.id) {
                warnings.push(warning);
            } else {
                warnings.push(format!("{}: {}", package.id, warning));
            }
        }
    }

    (merged, warnings)
}

/// 已启用插件命令 id 集合（票 1.4 / 设计 D5）：键位校验的合成目录来源。
/// 停用 / 卸载 / 版本门控未过的包不在此集合——引用其命令的键位项即失效。
pub fn enabled_plugin_command_ids_at(base: &Path) -> std::collections::HashSet<String> {
    let (contributions, _) = enabled_contributions(base);
    contributions
        .commands
        .iter()
        .map(|command| command.id.clone())
        .collect()
}

/// 同 key 冲突裁决（P1-8）：`priority` 高者胜；同 `priority` 内容相同静默去重；
/// 同 `priority` 内容不同保留先扫到的并聚合一条显式告警。
fn merge_token(
    merged: &mut BTreeMap<String, String>,
    priorities: &mut BTreeMap<String, i64>,
    key: String,
    value: String,
    priority: i64,
    package_id: &str,
    warnings: &mut Vec<String>,
) {
    let Some(existing) = merged.get(&key) else {
        merged.insert(key.clone(), value);
        priorities.insert(key, priority);
        return;
    };
    if existing == &value {
        return;
    }
    let existing_priority = priorities.get(&key).copied().unwrap_or(0);
    if priority > existing_priority {
        merged.insert(key.clone(), value.clone());
        priorities.insert(key.clone(), priority);
        warnings.push(format!(
            "{}: theme token {}={} 覆盖了低优先级包的同名贡献",
            package_id, key, value
        ));
        return;
    }
    warnings.push(format!(
        "{}: theme token {}={} 与已合并的同名贡献冲突（priority 未分胜负），保留先扫到的值，冲突未决",
        package_id, key, value
    ));
}

/// 片段同 id 冲突裁决（P1-8）：`priority` 高者胜；同 `priority` 内容相同静默
/// 去重；同 `priority` 内容不同保留先扫到的并聚合一条显式告警。
fn merge_snippet(
    merged: &mut Vec<PackageSnippet>,
    priorities: &mut BTreeMap<String, i64>,
    snippet: PackageSnippet,
    priority: i64,
    package_id: &str,
    warnings: &mut Vec<String>,
) {
    let Some(index) = merged.iter().position(|s| s.id == snippet.id) else {
        priorities.insert(snippet.id.clone(), priority);
        merged.push(snippet);
        return;
    };
    if merged[index] == snippet {
        return;
    }
    let existing_priority = priorities.get(&snippet.id).copied().unwrap_or(0);
    if priority > existing_priority {
        let id = snippet.id.clone();
        priorities.insert(id.clone(), priority);
        merged[index] = snippet;
        warnings.push(format!(
            "{}: 片段 {} 覆盖了低优先级包的同名贡献",
            package_id, id
        ));
        return;
    }
    warnings.push(format!(
        "{}: 片段 {} 与已合并的同名贡献冲突（priority 未分胜负），保留先扫到的值，冲突未决",
        package_id, snippet.id
    ));
}

/// 插件命令同 id 冲突裁决（票 1.3 / A-2.3）：`priority` 高者胜；同 `priority`
/// 内容相同静默去重；同 `priority` 内容不同保留先扫到的并聚合一条显式告警。
fn merge_command(
    merged: &mut Vec<crate::surfaces::CommandCatalogEntry>,
    priorities: &mut BTreeMap<String, i64>,
    command: crate::surfaces::CommandCatalogEntry,
    package_id: &str,
    warnings: &mut Vec<String>,
) {
    let Some(index) = merged.iter().position(|c| c.id == command.id) else {
        priorities.insert(command.id.clone(), command.priority.unwrap_or(0));
        merged.push(command);
        return;
    };
    if merged[index] == command {
        return;
    }
    let existing_priority = priorities.get(&command.id).copied().unwrap_or(0);
    let next_priority = command.priority.unwrap_or(0);
    if next_priority > existing_priority {
        let id = command.id.clone();
        priorities.insert(id.clone(), next_priority);
        merged[index] = command;
        warnings.push(format!(
            "{}: 命令 {} 覆盖了低优先级包的同名贡献",
            package_id, id
        ));
        return;
    }
    warnings.push(format!(
        "{}: 命令 {} 与已合并的同名贡献冲突（priority 未分胜负），保留先扫到的值，冲突未决",
        package_id, command.id
    ));
}

/// 斜杠贡献同 id 冲突裁决（票 2.1 / D4）：`priority` 高者胜；同 `priority`
/// 内容相同静默去重；同 `priority` 内容不同保留先扫到的并聚合一条显式告警。
fn merge_slash(
    merged: &mut Vec<SlashContribution>,
    priorities: &mut BTreeMap<String, i64>,
    entry: SlashContribution,
    priority: i64,
    package_id: &str,
    warnings: &mut Vec<String>,
) {
    let Some(index) = merged.iter().position(|e| e.id == entry.id) else {
        priorities.insert(entry.id.clone(), priority);
        merged.push(entry);
        return;
    };
    if merged[index] == entry {
        return;
    }
    let existing_priority = priorities.get(&entry.id).copied().unwrap_or(0);
    if priority > existing_priority {
        let id = entry.id.clone();
        priorities.insert(id.clone(), priority);
        merged[index] = entry;
        warnings.push(format!(
            "{}: 斜杠项 {} 覆盖了低优先级包的同名贡献",
            package_id, id
        ));
        return;
    }
    warnings.push(format!(
        "{}: 斜杠项 {} 与已合并的同名贡献冲突（priority 未分胜负），保留先扫到的值，冲突未决",
        package_id, entry.id
    ));
}

/// 选区贡献冲突裁决（票 2.3 / D4）：以 `id` 为键；`priority` 高者胜；同
/// `priority` 内容相同静默去重；同 `priority` 内容不同保留先扫到的并聚合告警。
fn merge_selection(
    merged: &mut Vec<SelectionContribution>,
    priorities: &mut BTreeMap<String, i64>,
    entry: SelectionContribution,
    priority: i64,
    package_id: &str,
    warnings: &mut Vec<String>,
) {
    let Some(index) = merged.iter().position(|e| e.id == entry.id) else {
        priorities.insert(entry.id.clone(), priority);
        merged.push(entry);
        return;
    };
    if merged[index] == entry {
        return;
    }
    let existing_priority = priorities.get(&entry.id).copied().unwrap_or(0);
    if priority > existing_priority {
        let id = entry.id.clone();
        priorities.insert(id.clone(), priority);
        merged[index] = entry;
        warnings.push(format!(
            "{}: 选区项 {} 覆盖了低优先级包的同名贡献",
            package_id, id
        ));
        return;
    }
    warnings.push(format!(
        "{}: 选区项 {} 与已合并的同名贡献冲突（priority 未分胜负），保留先扫到的值，冲突未决",
        package_id, entry.id
    ));
}

/// 技能贡献冲突裁决（票 2.2 / D4）：以 `(plugin_id, name)` 为键；`priority` 高者胜；
/// 同 `priority` 内容相同静默去重；同 `priority` 内容不同保留先扫到的并聚合告警。
fn merge_skill(
    merged: &mut Vec<SkillContribution>,
    priorities: &mut BTreeMap<String, i64>,
    entry: SkillContribution,
    priority: i64,
    package_id: &str,
    warnings: &mut Vec<String>,
) {
    let key = format!("{}::{}", entry.plugin_id, entry.name);
    let Some(index) = merged
        .iter()
        .position(|e| e.plugin_id == entry.plugin_id && e.name == entry.name)
    else {
        priorities.insert(key, priority);
        merged.push(entry);
        return;
    };
    if merged[index] == entry {
        return;
    }
    let existing_priority = priorities.get(&key).copied().unwrap_or(0);
    if priority > existing_priority {
        priorities.insert(key.clone(), priority);
        merged[index] = entry;
        warnings.push(format!(
            "{}: 技能 {} 覆盖了低优先级包的同名贡献",
            package_id, key
        ));
        return;
    }
    warnings.push(format!(
        "{}: 技能 {} 与已合并的同名贡献冲突（priority 未分胜负），保留先扫到的值，冲突未决",
        package_id, key
    ));
}

/// 激活主题包的 token 贡献（theme-activation-model §3.2）：只取 `activeThemeId`
/// 指向的 `kind=theme` 已启用包；未选 / 未知 / 未启用 / 非主题包 → 空 + 告警。
pub fn active_theme_tokens_at(
    base: &Path,
    active_theme_id: Option<&str>,
) -> (BTreeMap<String, String>, Vec<String>) {
    let Some(id) = active_theme_id else {
        return (BTreeMap::new(), Vec::new());
    };
    let packages = match list_extension_packages_at(base) {
        Ok(packages) => packages,
        Err(_) => return (BTreeMap::new(), Vec::new()),
    };
    let Some(package) = packages.into_iter().find(|p| p.id == id) else {
        return (
            BTreeMap::new(),
            vec![format!("activeThemeId {id:?} 未知，已回落内置基底主题")],
        );
    };
    if !package.enabled {
        return (
            BTreeMap::new(),
            vec![format!("主题包 {id:?} 未启用，已回落内置基底主题")],
        );
    }
    if package.kind != "theme" {
        return (
            BTreeMap::new(),
            vec![format!(
                "包 {id:?} 不是主题包（kind={}），已回落内置基底主题",
                package.kind
            )],
        );
    }
    if min_version_too_high(&package.min_app_version) {
        return (
            BTreeMap::new(),
            vec![format!(
                "主题包 {id:?} {}",
                version_gate_reason(&package.min_app_version)
            )],
        );
    }
    let (accepted, _) = accept_parts(&package.contributes, &package.permissions, &package.id);
    (accepted.theme, Vec::new())
}

// ── 读取单个包目录 ───────────────────────────────────────────

/// 读取 `dir/manifest.json` 与 `dir/SKILL.md`。任一缺失或非法都报错。
///
/// E2 未知字段（设计 D8）：`schemaVersion < 3` 的包若携带 `execution` / `skills` /
/// `commands` 键，按未知字段处理——聚合一条告警并忽略其值（`execution` 置 None、
/// `skills`/`commands` 清空），不拒绝整包。v3 要求 skills/commands 为空数组。
/// 检测读原始 JSON 键（serde 缺省会填上默认值，无法区分「没写」与「写了」）。
///
/// 票 1.1（设计 D1）：v4 包携带的 `commands` / `skills` 已正式解析（不再当空槽），
/// 但**本票只接受不投影**——投影进快照归票 1.3。
fn read_package_dir(dir: &Path) -> Result<(ExtensionManifest, String, Vec<String>), AppError> {
    let manifest_path = dir.join(MANIFEST_FILE);
    let raw = std::fs::read_to_string(&manifest_path)
        .map_err(|e| io(&format!("read {}", manifest_path.display()), e))?;
    let mut manifest: ExtensionManifest =
        serde_json::from_str(&raw).map_err(|e| AppError::Serialization {
            context: format!("parse {}", manifest_path.display()),
            source: e,
        })?;

    let mut warnings = Vec::new();
    if manifest.schema_version < 3 {
        let value: serde_json::Value =
            serde_json::from_str(&raw).map_err(|e| AppError::Serialization {
                context: format!("parse {}", manifest_path.display()),
                source: e,
            })?;
        let obj = value.as_object();
        let unknown = ["execution", "skills", "commands"]
            .into_iter()
            .filter(|key| obj.map(|o| o.contains_key(*key)).unwrap_or(false))
            .collect::<Vec<_>>();
        if !unknown.is_empty() {
            manifest.execution = None;
            manifest.skills.clear();
            manifest.commands.clear();
            warnings.push(format!(
                "包 {} schemaVersion<3，未知字段 {} 已忽略",
                manifest.id,
                unknown.join("、")
            ));
        }
    }

    let skill_path = dir.join(SKILL_FILE);
    let skill = std::fs::read_to_string(&skill_path)
        .map_err(|e| io(&format!("read {}", skill_path.display()), e))?;

    Ok((manifest, skill, warnings))
}

fn package_enabled(dir: &Path, settings: &HashMap<String, ExtensionState>) -> bool {
    let id = dir.file_name().and_then(|name| name.to_str()).unwrap_or("");
    match settings.get(id) {
        Some(state) => state.enabled,
        None => !dir.join(DISABLED_MARKER).exists(),
    }
}

/// 优先取根目录；根目录不含包时，若恰好只有一个子目录含包则下钻一层。
fn locate_zip_root(dir: &Path) -> Option<PathBuf> {
    let has_package = |p: &Path| p.join(MANIFEST_FILE).is_file() && p.join(SKILL_FILE).is_file();
    if has_package(dir) {
        return Some(dir.to_path_buf());
    }
    let mut candidates = Vec::new();
    for entry in std::fs::read_dir(dir).ok()?.flatten() {
        let path = entry.path();
        if path.is_dir() && has_package(&path) {
            candidates.push(path);
        }
    }
    if candidates.len() == 1 {
        candidates.pop()
    } else {
        None
    }
}

fn to_package(
    manifest: ExtensionManifest,
    dir: &Path,
    skill: String,
    settings: &HashMap<String, ExtensionState>,
    mut warnings: Vec<String>,
) -> ExtensionPackage {
    let (accepted, mut package_warnings) =
        accept_contributions_with_skill(&manifest, !skill.is_empty(), &skill);
    warnings.append(&mut package_warnings);
    let contributes = manifest.contributes.clone();
    let verified_source = verified_source_for(dir, &manifest.id);
    let execution = derive_execution(&manifest).to_string();
    ExtensionPackage {
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        description: manifest.description,
        source: manifest.source,
        verified_source,
        execution,
        kind: manifest.kind,
        permissions: manifest.permissions,
        min_app_version: manifest.min_app_version,
        contributes,
        warnings,
        enabled: package_enabled(dir, settings),
        dir: Some(dir.to_string_lossy().into_owned()),
        skill,
        priority: manifest.priority,
        commands: accepted.commands,
        skills: accepted.skills,
    }
}

// ── 内置包 ───────────────────────────────────────────────────

fn builtin_packages() -> Vec<ExtensionPackage> {
    vec![
        ExtensionPackage {
            id: BUILTIN_READING.into(),
            name: "内置阅读".into(),
            version: "0.1.0".into(),
            description: "标月内置的阅读辅助能力（进度、目录、排版）。".into(),
            source: "builtin".into(),
            verified_source: "builtin".into(),
            execution: derive_execution_parts(&default_contributes(), &[]).to_string(),
            kind: "skill".into(),
            permissions: Vec::new(),
            min_app_version: String::new(),
            contributes: default_contributes(),
            warnings: Vec::new(),
            enabled: true,
            dir: None,
            skill: BUILTIN_READING_SKILL.into(),
            priority: 0,
            commands: Vec::new(),
            skills: Vec::new(),
        },
        ExtensionPackage {
            id: BUILTIN_OUTLINE.into(),
            name: "内置大纲".into(),
            version: "0.1.0".into(),
            description: "标月内置的大纲辅助能力（标题解析、大纲生成）。".into(),
            source: "builtin".into(),
            verified_source: "builtin".into(),
            execution: derive_execution_parts(&default_contributes(), &[]).to_string(),
            kind: "skill".into(),
            permissions: Vec::new(),
            min_app_version: String::new(),
            contributes: default_contributes(),
            warnings: Vec::new(),
            enabled: true,
            dir: None,
            skill: BUILTIN_OUTLINE_SKILL.into(),
            priority: 0,
            commands: Vec::new(),
            skills: Vec::new(),
        },
        ExtensionPackage {
            id: BUILTIN_THEME.into(),
            name: "内置主题".into(),
            version: "0.1.0".into(),
            description: "标月内置的基底主题（默认 --app-* 色板），作为主题基底与兜底。".into(),
            source: "builtin".into(),
            verified_source: "builtin".into(),
            execution: derive_execution_parts(&builtin_theme_contributes(), &[]).to_string(),
            kind: "theme".into(),
            permissions: Vec::new(),
            min_app_version: String::new(),
            contributes: builtin_theme_contributes(),
            warnings: Vec::new(),
            enabled: true,
            dir: None,
            skill: String::new(),
            priority: 0,
            commands: Vec::new(),
            skills: Vec::new(),
        },
    ]
}

/// builtin 主题包的 `contributes.theme`：`--app-*` 全名 → 默认值（单一来源
/// `extensions::default_theme_tokens`，与 `tokens.css` 的 `:root` 逐值对应）。
fn builtin_theme_contributes() -> serde_json::Value {
    let theme = crate::extensions::default_theme_tokens();
    serde_json::json!({ "theme": theme })
}

fn builtin_by_id(id: &str) -> Option<ExtensionPackage> {
    builtin_packages().into_iter().find(|p| p.id == id)
}

// ── extensions/ 文件指纹 watcher（EXT-V2-7）─────────────────────

/// 单文件指纹 `(mtime, len)`；文件不存在返回 `None`。
/// 与 `surfaces.rs` 的 `fingerprint` 同构：原地编辑改变 mtime/len，rename 替换按路径取新值。
fn fingerprint(path: &Path) -> Option<(SystemTime, u64)> {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.modified().ok()?, meta.len()))
}

/// 扫描 `extensions/` 下每个子目录（动态集合，包可导入 / 删除），
/// 取包 id → `(manifest 指纹, SKILL 指纹)` 的有序 map。
/// 目录缺失或非法项跳过；文件缺失记 `None`。
fn extensions_fingerprint_map(
    base: &Path,
) -> BTreeMap<String, (Option<(SystemTime, u64)>, Option<(SystemTime, u64)>)> {
    let mut map = BTreeMap::new();
    let dir = extensions_dir_base(base);
    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(_) => return map,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let id = entry.file_name().to_string_lossy().into_owned();
        if !is_valid_id(&id) || is_builtin(&id) {
            continue;
        }
        let manifest = fingerprint(&path.join(MANIFEST_FILE));
        let skill = fingerprint(&path.join(SKILL_FILE));
        map.insert(id, (manifest, skill));
    }
    map
}

/// 每 500ms 重扫 `extensions/`，与上一轮指纹 map 比较，任一变化（含新增 / 删除包）
/// 发 `extensions-changed`（无 payload，前端据此重载扩展与数据面）。首轮只记基线不触发。
pub fn spawn_extensions_watcher(app: AppHandle) {
    let base = config_base(&app);
    tauri::async_runtime::spawn(async move {
        let mut last = extensions_fingerprint_map(&base);
        loop {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            let now = extensions_fingerprint_map(&base);
            if now != last {
                last = now;
                info!("扩展包文件被外部修改，通知前端热应用");
                let _ = app.emit("extensions-changed", ());
            }
        }
    });
}

// ── 命令实现（核心逻辑按 base 目录拆分，便于单测）─────────────

/// 列出内置包 + 用户包（按 id 升序）。目录缺失只返回内置包；单个包非法只告警跳过。
pub fn list_extension_packages_at(base: &Path) -> Result<Vec<ExtensionPackage>, AppError> {
    let mut packages = builtin_packages();
    let settings = crate::config::load_config_at(base)
        .map(|config| config.extensions)
        .unwrap_or_default();
    let dir = extensions_dir_base(base);

    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(packages),
        Err(e) => return Err(io("list extension packages", e)),
    };

    let mut user_packages = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let id = entry.file_name().to_string_lossy().into_owned();
        if !is_valid_id(&id) {
            warn!(dir = %id, "扩展目录名非法，已跳过");
            continue;
        }
        if is_builtin(&id) {
            warn!(dir = %id, "内置扩展 id 不可被用户目录占用，已跳过");
            continue;
        }
        match read_package_dir(&path) {
            Ok((manifest, skill, warnings)) => {
                if manifest.id != id {
                    warn!(
                        dir = %id,
                        manifest_id = %manifest.id,
                        "扩展目录名与 manifest.id 不一致，已跳过"
                    );
                    continue;
                }
                user_packages.push(to_package(manifest, &path, skill, &settings, warnings));
            }
            Err(e) => {
                warn!(dir = %id, error = %e, "扩展包无法解析，已跳过");
            }
        }
    }
    user_packages.sort_by(|a, b| a.id.cmp(&b.id));
    packages.extend(user_packages);
    Ok(packages)
}

struct ResolvedSource {
    manifest: ExtensionManifest,
    skill: String,
    dir: PathBuf,
    /// E2 旧版本包未知字段告警（`read_package_dir` 产出）。
    warnings: Vec<String>,
    /// 必须活到复制完成，否则 zip 解压目录会被提前删除。
    _temp: Option<tempfile::TempDir>,
}

fn resolve_import_source(path: &str) -> Result<ResolvedSource, AppError> {
    let src = PathBuf::from(path);
    let meta = std::fs::metadata(&src).map_err(|e| io(&format!("import source {path}"), e))?;

    if meta.is_dir() {
        let (manifest, skill, warnings) = read_package_dir(&src)?;
        validate_manifest(&manifest)?;
        return Ok(ResolvedSource {
            manifest,
            skill,
            dir: src,
            warnings,
            _temp: None,
        });
    }

    if meta.is_file() {
        let is_zip = src
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("zip"))
            .unwrap_or(false);
        if !is_zip {
            return Err(validation(
                "import",
                format!("不支持的导入源类型：{path}（应为文件夹或 .zip）"),
            ));
        }
        let temp = tempfile::tempdir().map_err(|e| io("create temp dir", e))?;
        let temp_path = temp.path().to_path_buf();
        extract_zip(&src, &temp_path)?;
        // Finder「压缩」等工具会生成 `folder/manifest.json` 的嵌套 zip，这里下钻一层。
        let root = locate_zip_root(&temp_path).ok_or_else(|| {
            validation(
                "import",
                format!("zip 内缺少 {MANIFEST_FILE} 与 {SKILL_FILE}：{path}"),
            )
        })?;
        let (manifest, skill, warnings) = read_package_dir(&root)?;
        validate_manifest(&manifest)?;
        return Ok(ResolvedSource {
            manifest,
            skill,
            dir: root,
            warnings,
            _temp: Some(temp),
        });
    }

    Err(validation(
        "import",
        format!("导入源不存在或不可读：{path}"),
    ))
}

/// 递归复制目录。拒绝符号链接，避免把包外内容带进来。
fn copy_dir(src: &Path, dst: &Path) -> Result<(), AppError> {
    std::fs::create_dir_all(dst).map_err(|e| io(&format!("create {}", dst.display()), e))?;
    for entry in std::fs::read_dir(src).map_err(|e| io(&format!("read {}", src.display()), e))? {
        let entry = entry.map_err(|e| io("read dir entry", e))?;
        let file_type = entry.file_type().map_err(|e| io("read file type", e))?;
        let target = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else if file_type.is_file() {
            std::fs::copy(entry.path(), &target).map_err(|e| {
                io(
                    &format!("copy {} → {}", entry.path().display(), target.display()),
                    e,
                )
            })?;
        } else {
            return Err(validation(
                "import",
                format!("扩展包内不支持符号链接：{}", entry.path().display()),
            ));
        }
    }
    Ok(())
}

/// 导入文件夹或 zip；id 已存在则整体替换。默认启用（源里若带 `.disabled`
/// 标记则原样保留，保证导出 → 再导入的严格相等）。
///
/// 先复制到 `<extensions>/.tmp-<id>-<hash>` 暂存目录，成功后才移除旧目标并
/// 原子 rename。复制 / 校验失败时暂存目录被删除，已安装的旧包保持不变；源目录
/// 就是目标目录（自导入）时，暂存副本先读完整旧目录，因此不会丢数据。
pub fn import_extension_package_at(base: &Path, path: &str) -> Result<ExtensionPackage, AppError> {
    let ResolvedSource {
        manifest,
        skill,
        dir,
        mut warnings,
        _temp,
    } = resolve_import_source(path)?;

    if is_builtin(&manifest.id) {
        return Err(validation(
            "import",
            format!("内置扩展 id {} 不可导入", manifest.id),
        ));
    }
    if manifest.source == "builtin" {
        return Err(validation(
            "import",
            format!(
                "包 {} 声明 source 为 builtin，内置身份不可由用户包自报，已拒收",
                manifest.id
            ),
        ));
    }

    if manifest.kind == "asset" {
        if let Err(reason) = validate_asset_package(&manifest, &dir) {
            if dir != Path::new(path) {
                let _ = std::fs::remove_dir_all(&dir);
            }
            return Err(validation(
                "import",
                format!("包 {}：{}", manifest.id, reason),
            ));
        }
    }

    let extensions = extensions_dir_base(base);
    std::fs::create_dir_all(&extensions)
        .map_err(|e| io(&format!("create {}", extensions.display()), e))?;
    let staging = extensions.join(format!(".tmp-{}-{}", manifest.id, short_hash(path)));
    if staging.exists() {
        let _ = std::fs::remove_dir_all(&staging);
    }

    let copy_result = copy_dir(&dir, &staging);
    if let Err(e) = copy_result {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(e);
    }

    let target = extensions.join(&manifest.id);
    if target.exists() {
        std::fs::remove_dir_all(&target)
            .map_err(|e| io(&format!("remove old package {}", target.display()), e))?;
    }
    std::fs::rename(&staging, &target).map_err(|e| {
        io(
            &format!("rename {} → {}", staging.display(), target.display()),
            e,
        )
    })?;
    write_verified_source(&target, "user")?;
    drop(_temp);

    let (accepted, mut package_warnings) =
        accept_contributions_with_skill(&manifest, !skill.is_empty(), &skill);
    warnings.append(&mut package_warnings);
    let contributes = manifest.contributes.clone();
    let execution = derive_execution(&manifest).to_string();
    let settings = crate::config::load_config_at(base)
        .map(|config| config.extensions)
        .unwrap_or_default();
    Ok(ExtensionPackage {
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        description: manifest.description,
        source: manifest.source,
        verified_source: "user".into(),
        execution,
        kind: manifest.kind,
        permissions: manifest.permissions,
        min_app_version: manifest.min_app_version,
        contributes,
        warnings,
        enabled: package_enabled(&target, &settings),
        dir: Some(target.to_string_lossy().into_owned()),
        skill,
        priority: manifest.priority,
        commands: accepted.commands,
        skills: accepted.skills,
    })
}

/// 安全拼接 zip 条目名：拒绝绝对路径与 `..` 穿越。
fn safe_join(base: &Path, entry_name: &str) -> Option<PathBuf> {
    let rel = Path::new(entry_name);
    if rel.is_absolute() {
        return None;
    }
    let mut out = base.to_path_buf();
    for comp in rel.components() {
        match comp {
            Component::Normal(part) => out.push(part),
            Component::CurDir => {}
            _ => return None,
        }
    }
    if !out.starts_with(base) {
        return None;
    }
    Some(out)
}

/// 解压 zip 到 dest。拒绝绝对路径、`..` 穿越与符号链接条目；
/// 并强制条目数 / 单文件 / 总字节数上限，防 zip bomb。
pub(crate) fn extract_zip(zip_path: &Path, dest: &Path) -> Result<(), AppError> {
    let file = std::fs::File::open(zip_path)
        .map_err(|e| io(&format!("open {}", zip_path.display()), e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| zip_err("open zip", e))?;

    let entry_count = archive.len();
    if entry_count > MAX_ZIP_ENTRIES {
        return Err(validation(
            "zip",
            format!("zip 条目数 {entry_count} 超过上限 {MAX_ZIP_ENTRIES}",),
        ));
    }

    let mut total_bytes: u64 = 0;
    for index in 0..entry_count {
        let mut entry = archive
            .by_index(index)
            .map_err(|e| zip_err("read zip entry", e))?;
        let raw_name = entry.name().to_string();

        let out_path = safe_join(dest, &raw_name)
            .ok_or_else(|| validation("zip", format!("zip 条目包含非法路径：{raw_name}")))?;

        if entry.is_symlink() {
            return Err(validation(
                "zip",
                format!("zip 条目为符号链接，已拒绝：{raw_name}"),
            ));
        }

        if entry.is_dir() {
            std::fs::create_dir_all(&out_path)
                .map_err(|e| io(&format!("create {}", out_path.display()), e))?;
            continue;
        }

        let declared = entry.size();
        if declared > MAX_ZIP_FILE_BYTES {
            return Err(validation(
                "zip",
                format!(
                    "zip 条目 {raw_name} 声明大小 {declared} 超过单文件上限 {MAX_ZIP_FILE_BYTES}",
                ),
            ));
        }
        let new_total = total_bytes.saturating_add(declared);
        if new_total > MAX_ZIP_TOTAL_BYTES {
            return Err(validation(
                "zip",
                format!("zip 解压总字节 {new_total} 超过上限 {MAX_ZIP_TOTAL_BYTES}"),
            ));
        }

        if let Some(parent) = out_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| io(&format!("create {}", parent.display()), e))?;
        }
        let mut out = std::fs::File::create(&out_path)
            .map_err(|e| io(&format!("create {}", out_path.display()), e))?;
        let room = MAX_ZIP_FILE_BYTES.min(MAX_ZIP_TOTAL_BYTES - total_bytes);
        let copied = std::io::copy(&mut entry.by_ref().take(room + 1), &mut out)
            .map_err(|e| io(&format!("extract {raw_name}"), e))?;
        if copied > room {
            return Err(validation(
                "zip",
                format!("zip 条目 {raw_name} 实际解压 {copied} 字节，超过单文件 / 总量上限"),
            ));
        }
        total_bytes += copied;
    }
    Ok(())
}

/// 素材包体积 / 类型门（设计 D1 asset 层）：`kind=asset` 包安装前校验。
///
/// 三上限——条目数 / 单文件 / 总尺寸——任一越界即整体拒绝并聚合告警；素材项的
/// 形状 / kind / 扩展名白名单由 `validate_asset_entry` 逐项校验，任一拒收同样
/// 整体拒绝（不产生半装包）。
fn validate_asset_package(manifest: &ExtensionManifest, dir: &Path) -> Result<(), String> {
    let Some(list) = manifest
        .contributes
        .get("assets")
        .and_then(|value| value.as_array())
        .filter(|list| !list.is_empty())
    else {
        return Ok(());
    };

    let mut rejected = Vec::new();
    let mut total: u64 = 0;
    for entry in list {
        let id = entry
            .get("id")
            .and_then(|value| value.as_str())
            .unwrap_or("(缺 id)");
        if let Err(reason) = crate::extensions::validate_asset_entry(entry) {
            rejected.push(reason);
            continue;
        }
        let path = entry
            .get("path")
            .and_then(|value| value.as_str())
            .unwrap_or_default();
        let file = dir.join(path);
        let len = match std::fs::metadata(&file) {
            Ok(meta) if meta.is_file() => meta.len(),
            Ok(_) => {
                rejected.push(format!("素材 {id} 的 path {path:?} 不是文件"));
                continue;
            }
            Err(_) => {
                rejected.push(format!("素材 {id} 的 path {path:?} 在包内不存在"));
                continue;
            }
        };
        if len > MAX_ASSET_FILE_BYTES {
            rejected.push(format!(
                "素材 {id} 单文件 {len} 字节超过上限 {MAX_ASSET_FILE_BYTES}"
            ));
            continue;
        }
        total = total.saturating_add(len);
        if total > MAX_ASSET_TOTAL_BYTES {
            rejected.push(format!(
                "素材总字节 {total} 超过上限 {MAX_ASSET_TOTAL_BYTES}"
            ));
            break;
        }
    }

    if list.len() > MAX_ASSET_ENTRIES {
        rejected.push(format!(
            "素材条目数 {} 超过上限 {MAX_ASSET_ENTRIES}",
            list.len()
        ));
    }

    if rejected.is_empty() {
        Ok(())
    } else {
        Err(rejected.join("；"))
    }
}

fn package_dir_at(base: &Path, id: &str) -> Result<PathBuf, AppError> {
    if !is_valid_id(id) {
        return Err(validation(
            "extensionPackage",
            format!("非法的扩展 id：{id}"),
        ));
    }
    let dir = extensions_dir_base(base).join(id);
    if !dir.is_dir() {
        return Err(validation("extensionPackage", format!("扩展不存在：{id}")));
    }
    Ok(dir)
}

pub fn set_extension_package_enabled_at(
    base: &Path,
    id: &str,
    enabled: bool,
) -> Result<(), AppError> {
    if is_builtin(id) {
        return Err(validation(
            "extensionPackage",
            "内置扩展始终启用，不可修改启用状态",
        ));
    }
    let _dir = package_dir_at(base, id)?;
    crate::config::apply_patch_at(
        base,
        &serde_json::json!({ "extensions": { id: { "enabled": enabled } } }),
    )?;
    Ok(())
}

pub fn backup_extension_package_at(base: &Path, id: &str) -> Result<PathBuf, AppError> {
    if is_builtin(id) {
        return Err(validation("extensionPackage", "内置扩展不可备份"));
    }
    let dir = package_dir_at(base, id)?;
    let stamp = chrono::Utc::now().format("%Y%m%dT%H%M%S%.3f");
    let backup = snapshots_dir_base(base)
        .join("extensions")
        .join(format!("{id}-{stamp}"));
    if backup.exists() {
        return Err(validation(
            "extensionPackage",
            format!("备份目录已存在，拒绝覆盖：{}", backup.display()),
        ));
    }
    copy_dir(&dir, &backup)?;
    Ok(backup)
}

pub fn remove_extension_package_at(base: &Path, id: &str) -> Result<(), AppError> {
    if is_builtin(id) {
        return Err(validation("extensionPackage", "内置扩展不可卸载"));
    }
    let dir = package_dir_at(base, id)?;
    backup_extension_package_at(base, id)?;
    std::fs::remove_dir_all(&dir).map_err(|e| io(&format!("remove {}", dir.display()), e))?;
    Ok(())
}

pub(crate) fn add_dir_entries<W: Write + std::io::Seek>(
    zip: &mut zip::ZipWriter<W>,
    base: &Path,
    dir: &Path,
    options: zip::write::SimpleFileOptions,
    prefix: &str,
    entries: &mut ZipEntryCounter,
) -> Result<(), AppError> {
    let read = std::fs::read_dir(dir).map_err(|e| io(&format!("read {}", dir.display()), e))?;
    for entry in read {
        let entry = entry.map_err(|e| io("read dir entry", e))?;
        let path = entry.path();
        if path.file_name().and_then(|n| n.to_str()) == Some(VERIFIED_SOURCE_MARKER) {
            continue;
        }
        let rel = path
            .strip_prefix(base)
            .map_err(|e| validation("zip", e.to_string()))?;
        let name = format!("{}{}", prefix, rel.to_string_lossy().replace('\\', "/"));
        if path.is_dir() {
            entries.check_dir()?;
            zip.add_directory(format!("{name}/"), options)
                .map_err(|e| zip_err("zip directory", e))?;
            add_dir_entries(zip, base, &path, options, prefix, entries)?;
        } else {
            let data =
                std::fs::read(&path).map_err(|e| io(&format!("read {}", path.display()), e))?;
            entries.check_file(&name, data.len() as u64)?;
            zip.start_file(name, options)
                .map_err(|e| zip_err("zip file", e))?;
            zip.write_all(&data)
                .map_err(|e| io(&format!("write zip entry {}", path.display()), e))?;
        }
    }
    Ok(())
}

/// 打包期资源计数：条目数 / 单文件 / 总字节三条上限与解压侧
/// （`extract_zip`）共用同一组常量，超限即整体失败。
pub(crate) struct ZipEntryCounter {
    count: usize,
    total_bytes: u64,
}

impl ZipEntryCounter {
    pub(crate) fn new() -> Self {
        Self {
            count: 0,
            total_bytes: 0,
        }
    }

    pub(crate) fn check_dir(&mut self) -> Result<(), AppError> {
        self.count += 1;
        if self.count > MAX_ZIP_ENTRIES {
            return Err(validation(
                "zip",
                format!(
                    "迁移包条目数 {} 超过上限 {MAX_ZIP_ENTRIES}，导出已取消",
                    self.count
                ),
            ));
        }
        Ok(())
    }

    pub(crate) fn check_file(&mut self, name: &str, len: u64) -> Result<(), AppError> {
        self.count += 1;
        if self.count > MAX_ZIP_ENTRIES {
            return Err(validation(
                "zip",
                format!(
                    "迁移包条目数 {} 超过上限 {MAX_ZIP_ENTRIES}，导出已取消",
                    self.count
                ),
            ));
        }
        if len > MAX_ZIP_FILE_BYTES {
            return Err(validation(
                "zip",
                format!(
                    "迁移包条目 {name} 大小 {len} 超过单文件上限 {MAX_ZIP_FILE_BYTES}，导出已取消",
                ),
            ));
        }
        let new_total = self.total_bytes.saturating_add(len);
        if new_total > MAX_ZIP_TOTAL_BYTES {
            return Err(validation(
                "zip",
                format!("迁移包总字节 {new_total} 超过上限 {MAX_ZIP_TOTAL_BYTES}，导出已取消",),
            ));
        }
        self.total_bytes = new_total;
        Ok(())
    }
}

pub(crate) fn zip_dir(src: &Path, out: &Path) -> Result<(), AppError> {
    let file =
        std::fs::File::create(out).map_err(|e| io(&format!("create {}", out.display()), e))?;
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    let mut entries = ZipEntryCounter::new();
    add_dir_entries(&mut zip, src, src, options, "", &mut entries)?;
    zip.finish().map_err(|e| zip_err("finish zip", e))?;
    Ok(())
}

pub fn package_extension_package_at(base: &Path, id: &str) -> Result<String, AppError> {
    if is_builtin(id) {
        return Err(validation("extensionPackage", "内置扩展不可导出"));
    }
    let dir = package_dir_at(base, id)?;
    let exports = exports_dir_base(base);
    std::fs::create_dir_all(&exports)
        .map_err(|e| io(&format!("create {}", exports.display()), e))?;
    let stamp = chrono::Utc::now().format("%Y%m%d-%H%M%S-%6f");
    let out = exports.join(format!("{id}-{stamp}.zip"));
    zip_dir(&dir, &out)?;
    Ok(out.to_string_lossy().into_owned())
}

/// 迁移包内容根：`user/settings.json` 与 `extensions/` 等都在 `<config_base>` 下。
fn migration_config_roots(base: &Path) -> Vec<(String, PathBuf)> {
    vec![
        ("user/".into(), base.join("user")),
        ("extensions/".into(), extensions_dir_base(base)),
        ("snippets/".into(), base.join("snippets")),
        ("templates/".into(), base.join("templates")),
        (
            "skills/biaoyue/".into(),
            base.join("skills").join("biaoyue"),
        ),
    ]
}

/// 单文件条目：`theme.toml` 与收件箱根（`~/documents/inbox/`，不在 config_base 内）。
fn migration_file_roots(base: &Path) -> Vec<(String, PathBuf)> {
    let mut roots = vec![("theme.toml".into(), base.join("theme.toml"))];
    if let Ok(inbox) = crate::commands::capture::inbox_base_dir() {
        roots.push(("inbox/".into(), inbox));
    }
    roots
}

/// 导出迁移包到 `<config_base>/exports/migration-<RFC3339>.zip`。
///
/// 内容固定为：`user/settings.json`、`extensions/`（不含 `.verified-source`
/// sidecar）、`snippets/`、`templates/`、`theme.toml`、
/// `skills/biaoyue/SKILL.local.md`、快速捕获收件箱 `inbox/`（含 `archive/`）；
/// 包内附 `manifest.json`（`schemaVersion` + 宿主版本 + 导出时间）。排除用户
/// 文档、`state/state.json`、API key、`exports/` 自身、`snapshots/`、`defaults/`。
/// 条目 / 体积超限整体失败并删除已写出的部分 zip。
pub fn export_migration_package_at(base: &Path, host_version: &str) -> Result<String, AppError> {
    let exports = exports_dir_base(base);
    std::fs::create_dir_all(&exports)
        .map_err(|e| io(&format!("create {}", exports.display()), e))?;
    let stamp = chrono::Utc::now().format(MIGRATION_STAMP_FORMAT);
    let out = exports.join(format!("migration-{stamp}.zip"));

    let result = write_migration_zip(base, host_version, &out);
    if result.is_err() {
        let _ = std::fs::remove_file(&out);
    }
    result?;
    Ok(out.to_string_lossy().into_owned())
}

// ── profile 包（批量换装底座，SP-1）─────────────────────────────
//
// 与迁移包（M1/M2）同构但只导数据面用户覆盖：包内 `surfaces/<id>.json`
// （html-toolbar 沿用 `user/settings.json` 的 `htmlToolbarItems` 字段语义，
// 包内落 `surfaces/html-toolbar.json`）+ `manifest.json`。联合快照复用
// config 的事务快照纪律（manifest 作提交点、失败即删命名空间）。

/// profile 包 manifest：`schemaVersion` + 宿主版本 + 导出时间 + 面清单 + profile 清单。
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfileManifest {
    schema_version: u32,
    #[serde(default)]
    host_version: String,
    #[serde(default)]
    exported_at: String,
    #[serde(default)]
    surfaces: Vec<ProfileManifestSurface>,
    #[serde(default)]
    profiles: Vec<ProfileManifestProfile>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfileManifestSurface {
    id: String,
    path: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfileManifestProfile {
    id: String,
    path: String,
}

/// 跨面 diff 摘要：逐面「新增 / 覆盖 / 跳过」的项名（面 id 或 `面 id: 条目 id`）。
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProfileDiff {
    pub added: Vec<String>,
    pub overwritten: Vec<String>,
    pub skipped: Vec<String>,
    /// profile 定义文件的 diff（`profiles/<id>.json`）。
    #[serde(default)]
    pub profiles: Vec<ProfileDiffEntry>,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProfileDiffEntry {
    pub id: String,
    pub label: String,
    /// "added" | "overwritten" | "skipped"。
    pub kind: String,
}

impl ProfileDiff {
    fn new() -> Self {
        Self {
            added: Vec::new(),
            overwritten: Vec::new(),
            skipped: Vec::new(),
            profiles: Vec::new(),
        }
    }
}

/// 联合快照信息（`{name, createdAt, reason}`），与迁移快照同形。
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileSnapshotInfo {
    pub name: String,
    pub created_at: String,
    pub reason: Option<String>,
}

/// profile 联合快照 manifest：条目路径 + 字节数（复用 config 的条目清单语义）。
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfileSnapshotManifest {
    schema_version: u32,
    created_at: String,
    reason: Option<String>,
    entries: Vec<ProfileSnapshotEntry>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfileSnapshotEntry {
    path: String,
    bytes: u64,
}

/// profile 包内某面的覆盖文件在包内的相对路径：`surfaces/<id>.json`。
fn profile_entry_name(spec: &crate::surfaces::SurfaceSpec) -> String {
    format!("surfaces/{}.json", spec.id)
}

/// profile 包内某个 profile 定义文件的相对路径：`profiles/<id>.json`。
fn profile_profile_entry_name(id: &str) -> String {
    format!("profiles/{id}.json")
}

/// 读取包内某面的覆盖 JSON（`surfaces/<id>.json`）；缺失返回 `None`。
fn read_profile_surface_entry(
    src: &Path,
    spec: &crate::surfaces::SurfaceSpec,
) -> Result<Option<serde_json::Value>, AppError> {
    read_json_file(&src.join(profile_entry_name(spec)))
}

fn read_json_file(path: &Path) -> Result<Option<serde_json::Value>, AppError> {
    if !path.is_file() {
        return Ok(None);
    }
    let raw =
        std::fs::read_to_string(path).map_err(|e| io(&format!("read {}", path.display()), e))?;
    let value: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| AppError::Serialization {
            context: format!("parse {}", path.display()),
            source: e,
        })?;
    Ok(Some(value))
}

/// 导出 profile 包到 `<config_base>/exports/profile-<RFC3339>.zip`。
///
/// 只导**用户覆盖层**：遍历 `SURFACES`，对存在有效覆盖的面把其覆盖 JSON 写到
/// 包内 `surfaces/<id>.json`；空面跳过。包内附 `manifest.json`（schemaVersion
/// + 宿主版本 + 导出时间 + 面清单）。复用 `zip_dir` / `add_dir_entries` 的条目 /
/// 体积上限纪律，超限整体失败并删除已写出的部分 zip。
pub fn export_profile_package_at(base: &Path, host_version: &str) -> Result<String, AppError> {
    let exports = exports_dir_base(base);
    std::fs::create_dir_all(&exports)
        .map_err(|e| io(&format!("create {}", exports.display()), e))?;
    let stamp = chrono::Utc::now().format(PROFILE_STAMP_FORMAT);
    let out = exports.join(format!("profile-{stamp}.zip"));

    let result = write_profile_zip(base, host_version, &out);
    if result.is_err() {
        let _ = std::fs::remove_file(&out);
    }
    result?;
    Ok(out.to_string_lossy().into_owned())
}

fn write_profile_zip(base: &Path, host_version: &str, out: &Path) -> Result<(), AppError> {
    let file =
        std::fs::File::create(out).map_err(|e| io(&format!("create {}", out.display()), e))?;
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    let mut entries = ZipEntryCounter::new();

    let mut manifest_surfaces: Vec<ProfileManifestSurface> = Vec::new();
    for spec in crate::surfaces::SURFACES {
        if !crate::surfaces::has_surface_override(spec, base) {
            continue;
        }
        let payload = read_surface_override_value(spec, base)?;
        let Some(payload) = payload else {
            continue;
        };
        let name = profile_entry_name(spec);
        let data = serde_json::to_vec_pretty(&payload).map_err(|e| AppError::Serialization {
            context: format!("serialize {}", spec.id),
            source: e,
        })?;
        entries.check_file(&name, data.len() as u64)?;
        zip.start_file(&name, options)
            .map_err(|e| zip_err("zip file", e))?;
        zip.write_all(&data)
            .map_err(|e| io(&format!("write zip entry {name}"), e))?;
        manifest_surfaces.push(ProfileManifestSurface {
            id: spec.id.to_string(),
            path: name,
        });
    }

    let mut manifest_profiles: Vec<ProfileManifestProfile> = Vec::new();
    if let Ok(profiles) = crate::surfaces::list_profiles_at(base) {
        for info in profiles {
            let Some(path) = crate::surfaces::profile_path(base, &info.id) else {
                continue;
            };
            let Ok(raw) = std::fs::read(&path) else {
                continue;
            };
            let name = profile_profile_entry_name(&info.id);
            entries.check_file(&name, raw.len() as u64)?;
            zip.start_file(&name, options)
                .map_err(|e| zip_err("zip file", e))?;
            zip.write_all(&raw)
                .map_err(|e| io(&format!("write zip entry {name}"), e))?;
            manifest_profiles.push(ProfileManifestProfile {
                id: info.id.clone(),
                path: name,
            });
        }
    }

    let manifest = ProfileManifest {
        schema_version: PROFILE_MANIFEST_SCHEMA_VERSION,
        host_version: host_version.to_string(),
        exported_at: chrono::Utc::now().to_rfc3339(),
        surfaces: manifest_surfaces,
        profiles: manifest_profiles,
    };
    let data = serde_json::to_vec_pretty(&manifest).map_err(|e| AppError::Serialization {
        context: "profile manifest".into(),
        source: e,
    })?;
    entries.check_file(MANIFEST_FILE, data.len() as u64)?;
    zip.start_file(MANIFEST_FILE, options)
        .map_err(|e| zip_err("zip file", e))?;
    zip.write_all(&data)
        .map_err(|e| io("write profile manifest", e))?;

    zip.finish().map_err(|e| zip_err("finish zip", e))?;
    Ok(())
}

/// 读某面用户覆盖的原始 JSON（不做形状校验）；无覆盖返回 `None`。
fn read_surface_override_value(
    spec: &crate::surfaces::SurfaceSpec,
    base: &Path,
) -> Result<Option<serde_json::Value>, AppError> {
    read_json_file(&crate::surfaces::user_override_path(base, spec))
}

/// 校验并读取 profile 包（复用迁移包的解压纪律）：返回 `(temp, manifest)`。
/// 调用方负责让 `temp` 活到扫描 / 应用结束。
fn open_profile_package(zip_path: &Path) -> Result<(tempfile::TempDir, ProfileManifest), AppError> {
    let meta = std::fs::metadata(zip_path)
        .map_err(|e| io(&format!("import source {}", zip_path.display()), e))?;
    if !meta.is_file() {
        return Err(validation(
            "import",
            format!("profile 包不存在或不可读：{}", zip_path.display()),
        ));
    }
    let is_zip = zip_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("zip"))
        .unwrap_or(false);
    if !is_zip {
        return Err(validation(
            "import",
            format!("不支持的 profile 包类型：{}", zip_path.display()),
        ));
    }

    let temp = tempfile::tempdir().map_err(|e| io("create temp dir", e))?;
    let temp_path = temp.path().to_path_buf();
    extract_zip(zip_path, &temp_path)?;

    let manifest_path = temp_path.join(MANIFEST_FILE);
    let manifest: ProfileManifest = match std::fs::read_to_string(&manifest_path) {
        Ok(raw) => serde_json::from_str(&raw).map_err(|e| AppError::Serialization {
            context: format!("parse {}", manifest_path.display()),
            source: e,
        })?,
        Err(_) => {
            return Err(validation(
                "import",
                format!("profile 包缺少 {}", MANIFEST_FILE),
            ));
        }
    };
    if manifest.schema_version > PROFILE_MANIFEST_SCHEMA_VERSION {
        return Err(validation(
            "import",
            format!(
                "profile 包 schemaVersion {} 高于宿主支持 {}",
                manifest.schema_version, PROFILE_MANIFEST_SCHEMA_VERSION
            ),
        ));
    }
    Ok((temp, manifest))
}

/// 跨面 diff（只读不落盘）：包内面覆盖 vs 当前环境，逐面产出「新增 / 覆盖 /
/// 跳过」摘要。分类与 `apply_profile_at` 的落盘结果一一对应：
/// - `added`：当前无该面覆盖（应用将新建）；
/// - `overwritten`：当前已有该面覆盖（应用将覆盖）；
/// - `skipped`：包内该面覆盖非法（schemaVersion 过高 / 形状不符）。
pub fn preview_profile_diff_at(base: &Path, zip: &Path) -> Result<ProfileDiff, AppError> {
    let (temp, _manifest) = open_profile_package(zip)?;
    let src = temp.path();
    let mut diff = ProfileDiff::new();

    for spec in crate::surfaces::SURFACES {
        let Some(payload) = read_profile_surface_entry(src, spec)? else {
            continue;
        };
        let entry = profile_entry_name(spec);
        if crate::surfaces::override_schema_version_value(&payload)
            > crate::surfaces::SUPPORTED_SURFACE_SCHEMA
        {
            diff.skipped.push(entry);
            continue;
        }
        if !crate::surfaces::surface_override_shape_ok(spec, &payload) {
            diff.skipped.push(entry);
            continue;
        }
        if crate::surfaces::has_surface_override(spec, base) {
            diff.overwritten.push(entry);
        } else {
            diff.added.push(entry);
        }
    }

    for entry in profile_package_entries(src, "profiles") {
        let Some(profile) = read_profile_entry(src, &entry) else {
            diff.profiles.push(ProfileDiffEntry {
                id: entry
                    .trim_start_matches("profiles/")
                    .trim_end_matches(".json")
                    .to_string(),
                label: String::new(),
                kind: "skipped".into(),
            });
            continue;
        };
        let id = profile.id.clone();
        let label = profile.label.clone();
        let exists = crate::surfaces::profile_path(base, &id)
            .map(|p| p.is_file())
            .unwrap_or(false);
        diff.profiles.push(ProfileDiffEntry {
            id,
            label,
            kind: if exists {
                "overwritten".into()
            } else {
                "added".into()
            },
        });
    }
    Ok(diff)
}

/// 包内指定前缀下的全部条目名（`surfaces/` / `profiles/`），按字典序。
fn profile_package_entries(src: &Path, prefix: &str) -> Vec<String> {
    let dir = src.join(prefix);
    let mut names: Vec<String> = match std::fs::read_dir(&dir) {
        Ok(entries) => entries
            .flatten()
            .filter(|entry| entry.path().is_file())
            .filter_map(|entry| entry.file_name().to_str().map(str::to_string))
            .filter(|name| name.ends_with(".json"))
            .map(|name| format!("{prefix}/{name}"))
            .collect(),
        Err(_) => Vec::new(),
    };
    names.sort();
    names
}

fn read_profile_entry(src: &Path, entry: &str) -> Option<crate::surfaces::Profile> {
    let raw = std::fs::read_to_string(src.join(entry)).ok()?;
    let profile: crate::surfaces::Profile = serde_json::from_str(&raw).ok()?;
    Some(profile)
}

/// 原子应用 profile 包：先拍联合快照（全部数据面用户覆盖 + user/settings.json），
/// 再逐面写 + 落 `profiles/<id>.json`；任一失败即用联合快照整体回滚（无多文件半写）。
pub fn apply_profile_at(base: &Path, zip: &Path) -> Result<(), AppError> {
    let (temp, _manifest) = open_profile_package(zip)?;
    let src = temp.path();

    let mut planned: Vec<(&crate::surfaces::SurfaceSpec, Option<serde_json::Value>)> = Vec::new();
    for spec in crate::surfaces::SURFACES {
        let payload = read_profile_surface_entry(src, spec)?;
        let Some(payload) = payload else {
            continue;
        };
        if crate::surfaces::override_schema_version_value(&payload)
            > crate::surfaces::SUPPORTED_SURFACE_SCHEMA
            || !crate::surfaces::surface_override_shape_ok(spec, &payload)
        {
            return Err(validation(
                "profile",
                format!("数据面 {} 覆盖非法，应用已中止", spec.id),
            ));
        }
        planned.push((spec, Some(payload)));
    }

    let mut planned_profiles: Vec<crate::surfaces::Profile> = Vec::new();
    for entry in profile_package_entries(src, "profiles") {
        let Some(profile) = read_profile_entry(src, &entry) else {
            return Err(validation(
                "profile",
                format!("profile 定义 {entry} 解析失败，应用已中止"),
            ));
        };
        planned_profiles.push(profile);
    }

    let snapshot = create_profile_snapshot_at(base, Some("pre-apply"))?;

    let apply = || -> Result<(), AppError> {
        for (spec, payload) in &planned {
            crate::surfaces::install_surface_override(spec, base, payload.as_ref())?;
        }
        for profile in &planned_profiles {
            crate::surfaces::write_profile_at(base, profile)?;
        }
        Ok(())
    };

    if let Err(e) = apply() {
        let _ = restore_profile_snapshot_at(base, &snapshot);
        return Err(AppError::Validation {
            context: "profile".into(),
            message: format!("profile 应用失败，已回滚到联合快照 {snapshot}：{e}"),
        });
    }
    Ok(())
}

/// 导入 profile 包（SP-2）：把包内 `profiles/<id>.json` 落到 `profiles/` 存储，
/// 并在 `activate` 时把 `activeProfileId` 切到该 profile（用户确认后）。
/// 先拍联合快照（含 user/settings.json），任一失败整套回滚。
/// 返回落盘的 profile id 清单（按包内字典序）。
pub fn import_profile_package_at(
    base: &Path,
    zip: &Path,
    activate: bool,
) -> Result<Vec<String>, AppError> {
    let (temp, _manifest) = open_profile_package(zip)?;
    let src = temp.path();

    let mut planned: Vec<crate::surfaces::Profile> = Vec::new();
    for entry in profile_package_entries(src, "profiles") {
        let Some(profile) = read_profile_entry(src, &entry) else {
            return Err(validation(
                "profile",
                format!("profile 定义 {entry} 解析失败，导入已中止"),
            ));
        };
        planned.push(profile);
    }
    if planned.is_empty() {
        return Err(validation(
            "profile",
            "profile 包不含任何 profiles/<id>.json 定义",
        ));
    }

    let snapshot = create_profile_snapshot_at(base, Some("pre-import"))?;

    let apply = || -> Result<(), AppError> {
        for profile in &planned {
            crate::surfaces::write_profile_at(base, profile)?;
        }
        if activate {
            // 切到包内第一个 profile（字典序），失败即抛，由外层回滚。
            let id = planned
                .iter()
                .min_by(|a, b| a.id.cmp(&b.id))
                .map(|p| p.id.clone())
                .expect("非空已判");
            crate::surfaces::set_active_profile_at(base, &id)?;
        }
        Ok(())
    };

    // 记录导入前已存在的 profile：联合快照只恢复它包含的路径，新增文件回滚时
    // 须显式删除；已存在文件由快照恢复旧字节，不能被删。
    let pre_existing: std::collections::HashSet<String> = planned
        .iter()
        .filter(|p| {
            crate::surfaces::profile_path(base, &p.id)
                .map(|path| path.is_file())
                .unwrap_or(false)
        })
        .map(|p| p.id.clone())
        .collect();

    if let Err(e) = apply() {
        let _ = restore_profile_snapshot_at(base, &snapshot);
        for profile in &planned {
            if !pre_existing.contains(&profile.id) {
                let _ = crate::surfaces::delete_profile_at(base, &profile.id);
            }
        }
        return Err(AppError::Validation {
            context: "profile".into(),
            message: format!("profile 导入失败，已回滚到联合快照 {snapshot}：{e}"),
        });
    }
    Ok(planned.into_iter().map(|p| p.id).collect())
}

/// 拍联合快照：把全部数据面用户覆盖复制进 `snapshots/profile-<RFC3339>/`，
/// 最后写 `manifest.json` 作提交点。失败即删除该命名空间（用户文件未被改动）。
pub fn create_profile_snapshot_at(base: &Path, reason: Option<&str>) -> Result<String, AppError> {
    if let Some(r) = reason {
        if !is_safe_profile_reason(r) {
            return Err(AppError::Validation {
                context: "profile snapshot".into(),
                message: format!("非法的 profile 快照 reason：{r}"),
            });
        }
    }
    let name = profile_snapshot_name(reason);
    let dir = crate::config::snapshots_dir(base).join(&name);
    if dir.exists() {
        return Err(AppError::Validation {
            context: "profile snapshot".into(),
            message: format!("profile 快照目录已存在，拒绝覆盖：{name}"),
        });
    }

    let result = (|| -> Result<(), AppError> {
        std::fs::create_dir_all(&dir).map_err(|e| io("create snapshot dir", e))?;
        let mut entries: Vec<ProfileSnapshotEntry> = Vec::new();
        // 快照范围 = 全部数据面用户覆盖 + user/settings.json（含 activeProfileId，
        // D4：切换 profile 的回滚依赖它）。html-toolbar 的覆盖本就在该文件里，
        // 重复条目按「后者覆盖前者」写入，最终字节一致。
        let mut paths: Vec<PathBuf> = crate::surfaces::SURFACES
            .iter()
            .map(|spec| crate::surfaces::user_override_path(base, spec))
            .collect();
        paths.push(crate::config::user_path(base));
        for src in paths {
            if !src.is_file() {
                continue;
            }
            let rel = src
                .strip_prefix(base)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_else(|_| format!("user/{}", src.file_name().unwrap().to_string_lossy()));
            let data = std::fs::read(&src).map_err(|e| io("read snapshot file", e))?;
            crate::config::atomic_write(&dir.join(&rel), &data)?;
            if let Some(slot) = entries.iter_mut().find(|e| e.path == rel) {
                slot.bytes = data.len() as u64;
            } else {
                entries.push(ProfileSnapshotEntry {
                    path: rel,
                    bytes: data.len() as u64,
                });
            }
        }
        let manifest = ProfileSnapshotManifest {
            schema_version: PROFILE_SNAPSHOT_SCHEMA_VERSION,
            created_at: chrono::Utc::now().to_rfc3339(),
            reason: reason.map(str::to_string),
            entries,
        };
        let data = serde_json::to_vec_pretty(&manifest).map_err(|e| AppError::Serialization {
            context: "profile snapshot manifest".into(),
            source: e,
        })?;
        crate::config::atomic_write(&dir.join(PROFILE_SNAPSHOT_MANIFEST), &data)
    })();

    if result.is_err() {
        let _ = std::fs::remove_dir_all(&dir);
    }
    result?;
    Ok(name)
}

/// 联合快照列表（`{name, createdAt, reason}`），按时间升序（最旧在前）。
/// 只列出含合法 `manifest.json` 的 `profile-*` 目录。
pub fn list_profile_snapshots_at(base: &Path) -> Result<Vec<ProfileSnapshotInfo>, AppError> {
    let dir = crate::config::snapshots_dir(base);
    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io("list profile snapshots", e)),
    };
    let mut infos = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|e| io("list profile snapshots", e))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if !is_safe_profile_snapshot_name(&name) || !entry.path().is_dir() {
            continue;
        }
        let manifest_path = entry.path().join(PROFILE_SNAPSHOT_MANIFEST);
        let Ok(data) = std::fs::read(&manifest_path) else {
            continue;
        };
        let Ok(manifest) = serde_json::from_slice::<ProfileSnapshotManifest>(&data) else {
            continue;
        };
        infos.push(ProfileSnapshotInfo {
            name,
            created_at: manifest.created_at,
            reason: manifest.reason,
        });
    }
    infos.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(infos)
}

/// 整套回退：校验目标联合快照 manifest 完整后，先拍 `reason=pre-restore`
/// 联合快照，再逆序逐文件 `atomic_write` 回退。快照包含的路径被恢复，其余不删。
pub fn restore_profile_snapshot_at(base: &Path, name: &str) -> Result<(), AppError> {
    if !is_safe_profile_snapshot_name(name) {
        return Err(AppError::Validation {
            context: "profile snapshot".into(),
            message: format!("非法的 profile 快照名 {name}"),
        });
    }
    let dir = crate::config::snapshots_dir(base).join(name);
    let data =
        std::fs::read(dir.join(PROFILE_SNAPSHOT_MANIFEST)).map_err(|e| AppError::Validation {
            context: "profile snapshot".into(),
            message: format!("profile 快照 {name} 缺少 manifest.json：{e}"),
        })?;
    let manifest: ProfileSnapshotManifest =
        serde_json::from_slice(&data).map_err(|e| AppError::Serialization {
            context: "profile snapshot manifest".into(),
            source: e,
        })?;
    if manifest.schema_version != PROFILE_SNAPSHOT_SCHEMA_VERSION {
        return Err(AppError::Validation {
            context: "profile snapshot".into(),
            message: format!(
                "profile 快照 schemaVersion {} 不受支持",
                manifest.schema_version
            ),
        });
    }
    let restored = validate_profile_entries(&dir, &manifest)?;

    // 回退前再拍一份（尽力：拍不到不阻止回退，否则原状态永远拿不回来）。
    let _ = create_profile_snapshot_at(base, Some("pre-restore"));

    for (path, data) in restored.iter().rev() {
        let target = base.join(path.strip_prefix(&dir).expect("条目已校验在 dir 内"));
        crate::config::atomic_write(&target, data)?;
    }
    Ok(())
}

/// 校验联合快照条目路径安全（拒绝绝对路径 / `..` 穿越）且与磁盘一致。
fn validate_profile_entries(
    dir: &Path,
    manifest: &ProfileSnapshotManifest,
) -> Result<Vec<(PathBuf, Vec<u8>)>, AppError> {
    let mut restored = Vec::new();
    for entry in &manifest.entries {
        let rel = std::path::Path::new(&entry.path);
        if rel.is_absolute() {
            return Err(AppError::Validation {
                context: "profile snapshot".into(),
                message: format!("快照条目为绝对路径，已拒绝：{}", entry.path),
            });
        }
        let mut out = dir.to_path_buf();
        for comp in rel.components() {
            match comp {
                std::path::Component::Normal(part) => out.push(part),
                std::path::Component::CurDir => {}
                _ => {
                    return Err(AppError::Validation {
                        context: "profile snapshot".into(),
                        message: format!("快照条目含非法路径，已拒绝：{}", entry.path),
                    });
                }
            }
        }
        if !out.starts_with(dir) {
            return Err(AppError::Validation {
                context: "profile snapshot".into(),
                message: format!("快照条目越界，已拒绝：{}", entry.path),
            });
        }
        let data = match std::fs::read(&out) {
            Ok(d) => d,
            Err(_) => {
                return Err(AppError::Validation {
                    context: "profile snapshot".into(),
                    message: format!("快照条目缺失或与清单不符：{}", entry.path),
                });
            }
        };
        if data.len() as u64 != entry.bytes {
            return Err(AppError::Validation {
                context: "profile snapshot".into(),
                message: format!("快照条目字节数不符：{}", entry.path),
            });
        }
        restored.push((out, data));
    }
    Ok(restored)
}

fn is_safe_profile_snapshot_name(name: &str) -> bool {
    name.starts_with(PROFILE_SNAPSHOT_PREFIX) && crate::config::is_safe_snapshot_dir_name(name)
}

fn is_safe_profile_reason(reason: &str) -> bool {
    !reason.is_empty()
        && reason
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn profile_snapshot_name(reason: Option<&str>) -> String {
    let stamp = chrono::Utc::now().format(PROFILE_STAMP_FORMAT);
    match reason {
        Some(r) if !r.is_empty() => format!("{PROFILE_SNAPSHOT_PREFIX}{stamp}-{r}"),
        _ => format!("{PROFILE_SNAPSHOT_PREFIX}{stamp}"),
    }
}

fn write_migration_zip(base: &Path, host_version: &str, out: &Path) -> Result<(), AppError> {
    let file =
        std::fs::File::create(out).map_err(|e| io(&format!("create {}", out.display()), e))?;
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    let mut entries = ZipEntryCounter::new();

    for (prefix, root) in migration_config_roots(base) {
        if root.is_dir() {
            add_dir_entries(&mut zip, &root, &root, options, &prefix, &mut entries)?;
        }
    }
    for (name, path) in migration_file_roots(base) {
        if path.is_dir() {
            add_dir_entries(&mut zip, &path, &path, options, &name, &mut entries)?;
        } else if !path.is_file() {
            continue;
        } else {
            let data =
                std::fs::read(&path).map_err(|e| io(&format!("read {}", path.display()), e))?;
            entries.check_file(&name, data.len() as u64)?;
            zip.start_file(&name, options)
                .map_err(|e| zip_err("zip file", e))?;
            zip.write_all(&data)
                .map_err(|e| io(&format!("write zip entry {}", path.display()), e))?;
        }
    }

    let manifest = serde_json::json!({
        "schemaVersion": MIGRATION_MANIFEST_SCHEMA_VERSION,
        "hostVersion": host_version,
        "exportedAt": chrono::Utc::now().to_rfc3339(),
    });
    let data = serde_json::to_vec_pretty(&manifest).map_err(|e| AppError::Serialization {
        context: "migration manifest".into(),
        source: e,
    })?;
    entries.check_file(MANIFEST_FILE, data.len() as u64)?;
    zip.start_file(MANIFEST_FILE, options)
        .map_err(|e| zip_err("zip file", e))?;
    zip.write_all(&data)
        .map_err(|e| io("write migration manifest", e))?;

    zip.finish().map_err(|e| zip_err("finish zip", e))?;
    Ok(())
}

/// 迁移包 `manifest.json`（MIG-2 导入侧只读 `schemaVersion` / `hostVersion`）。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MigrationManifest {
    #[serde(default = "default_migration_schema_version")]
    schema_version: u32,
    #[serde(default)]
    host_version: String,
}

fn default_migration_schema_version() -> u32 {
    MIGRATION_MANIFEST_SCHEMA_VERSION
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub added: Vec<String>,
    pub overwritten: Vec<String>,
    pub skipped: Vec<String>,
    pub warnings: Vec<String>,
}

impl ImportReport {
    fn new() -> Self {
        Self {
            added: Vec::new(),
            overwritten: Vec::new(),
            skipped: Vec::new(),
            warnings: Vec::new(),
        }
    }
}

/// 导入前 diff 摘要（MIG-4）：包内条目 vs 当前环境，三分类——
/// `added` 目标不存在、`overwritten` 已存在将被覆盖、`skipped` 校验不过
/// （schemaVersion 过高 / manifest 缺失或非法）。条目名与 `ImportReport` 对齐
/// （`extensions/<id>`、`user/settings.json`、`snippets/`、`theme.toml`…）。
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MigrationDiff {
    pub added: Vec<String>,
    pub overwritten: Vec<String>,
    pub skipped: Vec<String>,
}

impl MigrationDiff {
    fn new() -> Self {
        Self {
            added: Vec::new(),
            overwritten: Vec::new(),
            skipped: Vec::new(),
        }
    }
}

/// 迁移导入的内容根：`(包内前缀, base 下目标目录)`。缺失目录按需在复制时创建。
fn migration_import_dir_roots(base: &Path) -> Vec<(&'static str, PathBuf)> {
    vec![
        ("snippets/", base.join("snippets")),
        ("templates/", base.join("templates")),
        ("skills/biaoyue/", base.join("skills").join("biaoyue")),
    ]
}

/// 复制单个普通文件到目标（缺失父目录创建，原子写）。
fn copy_file_into(src: &Path, dst: &Path) -> Result<(), AppError> {
    let data = std::fs::read(src).map_err(|e| io(&format!("read {}", src.display()), e))?;
    crate::config::atomic_write(dst, &data)
}

/// 把迁移包 `extensions/<id>/` 逐包导入（复用 `import_extension_package_at`
/// 的 manifest 校验 / 替换纪律）。返回 `(added, overwritten, skipped, warnings)`。
/// 高 schemaVersion 包「跳过贡献但保留包」——本函数只负责把包原样落到
/// `extensions/<id>/`（保留），不注册贡献（贡献注册在 `accept_contributions`
/// 侧按 schemaVersion 门控），并聚合告警。
fn import_migration_extensions(
    base: &Path,
    src_root: &Path,
    report: &mut ImportReport,
) -> Result<(), AppError> {
    let extensions = src_root.join("extensions");
    if !extensions.is_dir() {
        return Ok(());
    }
    let mut ids: Vec<String> = Vec::new();
    for entry in std::fs::read_dir(&extensions)
        .map_err(|e| io(&format!("read {}", extensions.display()), e))?
    {
        let entry = entry.map_err(|e| io("read extensions entry", e))?;
        let file_type = entry.file_type().map_err(|e| io("read file type", e))?;
        if !file_type.is_dir() {
            continue;
        }
        ids.push(entry.file_name().to_string_lossy().into_owned());
    }
    ids.sort();
    for id in ids {
        let src_dir = extensions.join(&id);
        let manifest_path = src_dir.join(MANIFEST_FILE);
        let raw = match std::fs::read_to_string(&manifest_path) {
            Ok(raw) => raw,
            Err(e) => {
                report
                    .warnings
                    .push(format!("扩展 {id} 缺少 manifest.json，已跳过：{e}"));
                report.skipped.push(format!("extensions/{id}"));
                continue;
            }
        };
        let manifest: ExtensionManifest = match serde_json::from_str(&raw) {
            Ok(m) => m,
            Err(e) => {
                report
                    .warnings
                    .push(format!("扩展 {id} manifest 解析失败，已跳过：{e}"));
                report.skipped.push(format!("extensions/{id}"));
                continue;
            }
        };
        let target = extensions_dir_base(base).join(&id);
        let existed = target.exists();
        // 高 schemaVersion：保留包（原样落盘）但跳过贡献并告警。
        if manifest.schema_version > MAX_EXTENSION_SCHEMA_VERSION {
            copy_dir(&src_dir, &target)?;
            write_verified_source(&target, "user")?;
            report.warnings.push(format!(
                "扩展 {id} schemaVersion {} 高于宿主支持 {MAX_EXTENSION_SCHEMA_VERSION}，已跳过贡献但保留包",
                manifest.schema_version
            ));
            report.skipped.push(format!("extensions/{id}"));
            continue;
        }
        // 同名包替换：先备份旧包到 snapshots/extensions/<id>-<时间戳>/，
        // 备份失败即中止导入（旧包保持原状），成功后再落新包。
        if existed {
            backup_extension_package_at(base, &id).map_err(|e| {
                validation(
                    "extensionPackage",
                    format!("扩展 {id} 备份失败，导入已中止：{e}"),
                )
            })?;
        }
        // 常规包：走既有导入（含 manifest 校验 / 替换 / sidecar）。
        match import_extension_package_at(base, src_dir.to_str().unwrap_or_default()) {
            Ok(package) => {
                if existed {
                    report
                        .overwritten
                        .push(format!("extensions/{}", package.id));
                } else {
                    report.added.push(format!("extensions/{}", package.id));
                }
                report.warnings.extend(package.warnings);
            }
            Err(e) => {
                report
                    .warnings
                    .push(format!("扩展 {id} 导入失败，已跳过：{e}"));
                report.skipped.push(format!("extensions/{id}"));
            }
        }
    }
    Ok(())
}

/// 校验迁移包并解压到临时目录（只读不落盘）：返回 `(temp, manifest)`。
/// 调用方负责让 `temp` 活到扫描结束。
fn open_migration_package(
    zip_path: &Path,
) -> Result<(tempfile::TempDir, MigrationManifest), AppError> {
    let meta = std::fs::metadata(zip_path)
        .map_err(|e| io(&format!("import source {}", zip_path.display()), e))?;
    if !meta.is_file() {
        return Err(validation(
            "import",
            format!("迁移包不存在或不可读：{}", zip_path.display()),
        ));
    }
    let is_zip = zip_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("zip"))
        .unwrap_or(false);
    if !is_zip {
        return Err(validation(
            "import",
            format!("不支持的迁移包类型：{}", zip_path.display()),
        ));
    }

    let temp = tempfile::tempdir().map_err(|e| io("create temp dir", e))?;
    let temp_path = temp.path().to_path_buf();
    extract_zip(zip_path, &temp_path)?;

    let manifest_path = temp_path.join(MANIFEST_FILE);
    let manifest: MigrationManifest = match std::fs::read_to_string(&manifest_path) {
        Ok(raw) => serde_json::from_str(&raw).map_err(|e| AppError::Serialization {
            context: format!("parse {}", manifest_path.display()),
            source: e,
        })?,
        Err(_) => MigrationManifest {
            schema_version: MIGRATION_MANIFEST_SCHEMA_VERSION,
            host_version: String::new(),
        },
    };
    Ok((temp, manifest))
}

/// 扫描迁移包条目与当前环境，产出「新增 / 覆盖 / 跳过」diff（MIG-4），
/// **只读不落盘**——同名包替换前的确认依据。分类与 `import_migration_package_at`
/// 的落盘结果一一对应：
/// - `added`：目标不存在（含整目录条目如 `snippets/`）；
/// - `overwritten`：目标已存在（同名扩展包将先备份再替换）；
/// - `skipped`：扩展包 schemaVersion 过高 / manifest 缺失或非法。
pub fn preview_migration_import_at(
    base: &Path,
    zip_path: &Path,
) -> Result<MigrationDiff, AppError> {
    let (temp, manifest) = open_migration_package(zip_path)?;
    let src = temp.path();

    let mut diff = MigrationDiff::new();
    if manifest.schema_version > MIGRATION_MANIFEST_SCHEMA_VERSION {
        diff.skipped.push(MANIFEST_FILE.to_string());
    }

    let settings_src = src.join("user").join("settings.json");
    if settings_src.is_file() {
        let raw = std::fs::read_to_string(&settings_src)
            .map_err(|e| io(&format!("read {}", settings_src.display()), e))?;
        let value: serde_json::Value =
            serde_json::from_str(&raw).map_err(|e| AppError::Serialization {
                context: format!("parse {}", settings_src.display()),
                source: e,
            })?;
        let target = crate::config::user_path(base);
        let known = crate::config::known_config_keys();
        let has_known = value
            .as_object()
            .map(|map| map.keys().any(|key| known.contains_key(key)))
            .unwrap_or(false);
        if has_known {
            if target.exists() {
                diff.overwritten.push("user/settings.json".into());
            } else {
                diff.added.push("user/settings.json".into());
            }
        } else {
            diff.skipped.push("user/settings.json".into());
        }
    }

    let extensions = src.join("extensions");
    if extensions.is_dir() {
        let mut ids: Vec<String> = Vec::new();
        for entry in std::fs::read_dir(&extensions)
            .map_err(|e| io(&format!("read {}", extensions.display()), e))?
        {
            let entry = entry.map_err(|e| io("read extensions entry", e))?;
            if entry
                .file_type()
                .map_err(|e| io("read file type", e))?
                .is_dir()
            {
                ids.push(entry.file_name().to_string_lossy().into_owned());
            }
        }
        ids.sort();
        for id in ids {
            let src_dir = extensions.join(&id);
            let manifest_path = src_dir.join(MANIFEST_FILE);
            let parsed = std::fs::read_to_string(&manifest_path)
                .ok()
                .and_then(|raw| serde_json::from_str::<ExtensionManifest>(&raw).ok());
            let Some(pkg) = parsed else {
                diff.skipped.push(format!("extensions/{id}"));
                continue;
            };
            if pkg.schema_version > MAX_EXTENSION_SCHEMA_VERSION {
                diff.skipped.push(format!("extensions/{id}"));
                continue;
            }
            if extensions_dir_base(base).join(&id).exists() {
                diff.overwritten.push(format!("extensions/{id}"));
            } else {
                diff.added.push(format!("extensions/{id}"));
            }
        }
    }

    for (prefix, dst) in migration_import_dir_roots(base) {
        if src.join(prefix.trim_end_matches('/')).is_dir() {
            let name = prefix.trim_end_matches('/').to_string();
            if dst.exists() {
                diff.overwritten.push(name);
            } else {
                diff.added.push(name);
            }
        }
    }

    let theme_src = src.join("theme.toml");
    if theme_src.is_file() {
        let name = "theme.toml".to_string();
        if base.join("theme.toml").exists() {
            diff.overwritten.push(name);
        } else {
            diff.added.push(name);
        }
    }

    if let Ok(inbox) = crate::commands::capture::inbox_base_dir() {
        if src.join("inbox").is_dir() {
            if inbox.exists() {
                diff.overwritten.push("inbox".into());
            } else {
                diff.added.push("inbox".into());
            }
        }
    }

    Ok(diff)
}

/// 导入迁移包（MIG-2）：解压到临时目录 → 读迁移包 manifest 做版本策略 →
/// settings 走 `save_config` 校验门 → 扩展逐包导入 → 其余条目复制到对应 base
/// 位置。**零执行铁律**：任何文件都只当普通数据读写，绝不作为脚本运行。
///
/// 版本策略：迁移包 `schemaVersion` 高于宿主支持时「跳过贡献但保留包」——
/// 本函数仍把包内条目原样落盘（保留），但不注册任何贡献，并聚合一条告警；
/// 不整包拒收。宿主版本（`hostVersion`）仅作诊断，不作硬门（design D6）。
pub fn import_migration_package_at(base: &Path, zip_path: &Path) -> Result<ImportReport, AppError> {
    let (temp, manifest) = open_migration_package(zip_path)?;
    let temp_path = temp.path().to_path_buf();

    let mut report = ImportReport::new();

    if manifest.schema_version > MIGRATION_MANIFEST_SCHEMA_VERSION {
        let host = if manifest.host_version.is_empty() {
            "未知".to_string()
        } else {
            manifest.host_version.clone()
        };
        report.warnings.push(format!(
            "迁移包 schemaVersion {}（导出自宿主 {host}）高于宿主支持 {MIGRATION_MANIFEST_SCHEMA_VERSION}，已跳过贡献但保留包",
            manifest.schema_version
        ));
        // 保留包：原样落盘全部条目，不注册贡献。
        preserve_migration_package(base, &temp_path, &mut report)?;
        return Ok(report);
    }

    // settings：走既有校验门（未知字段拒绝并告警，已知字段落盘）。
    let settings_path = temp_path.join("user").join("settings.json");
    if settings_path.is_file() {
        let raw = std::fs::read_to_string(&settings_path)
            .map_err(|e| io(&format!("read {}", settings_path.display()), e))?;
        let value: serde_json::Value =
            serde_json::from_str(&raw).map_err(|e| AppError::Serialization {
                context: format!("parse {}", settings_path.display()),
                source: e,
            })?;
        let (warnings, imported) = crate::config::import_settings_value_at(base, &value)?;
        report.warnings.extend(warnings);
        let target = crate::config::user_path(base);
        if imported {
            if target.exists() {
                report.overwritten.push("user/settings.json".into());
            } else {
                report.added.push("user/settings.json".into());
            }
        } else {
            report.skipped.push("user/settings.json".into());
        }
    }

    import_migration_extensions(base, &temp_path, &mut report)?;

    for (prefix, dst) in migration_import_dir_roots(base) {
        let src = temp_path.join(prefix.trim_end_matches('/'));
        if src.is_dir() {
            copy_dir(&src, &dst)?;
            report.added.push(prefix.trim_end_matches('/').to_string());
        }
    }

    let theme_src = temp_path.join("theme.toml");
    if theme_src.is_file() {
        let dst = base.join("theme.toml");
        let existed = dst.exists();
        copy_file_into(&theme_src, &dst)?;
        if existed {
            report.overwritten.push("theme.toml".into());
        } else {
            report.added.push("theme.toml".into());
        }
    }

    if let Ok(inbox) = crate::commands::capture::inbox_base_dir() {
        let src = temp_path.join("inbox");
        if src.is_dir() {
            copy_dir(&src, &inbox)?;
            report.added.push("inbox".into());
        }
    }

    Ok(report)
}

/// 高版本迁移包的「保留」路径：包内条目落盘保留，但不注册任何贡献。
/// settings 仍走校验门（未知字段拒绝并告警，已知字段落盘），不绕过。
fn preserve_migration_package(
    base: &Path,
    src_root: &Path,
    report: &mut ImportReport,
) -> Result<(), AppError> {
    let settings = src_root.join("user").join("settings.json");
    if settings.is_file() {
        let raw = std::fs::read_to_string(&settings)
            .map_err(|e| io(&format!("read {}", settings.display()), e))?;
        let value: serde_json::Value =
            serde_json::from_str(&raw).map_err(|e| AppError::Serialization {
                context: format!("parse {}", settings.display()),
                source: e,
            })?;
        let (warnings, imported) = crate::config::import_settings_value_at(base, &value)?;
        report.warnings.extend(warnings);
        if imported {
            report.added.push("user/settings.json".into());
        } else {
            report.skipped.push("user/settings.json".into());
        }
    }
    let extensions = src_root.join("extensions");
    if extensions.is_dir() {
        copy_dir(&extensions, &extensions_dir_base(base))?;
        report.added.push("extensions".into());
    }
    for (prefix, dst) in migration_import_dir_roots(base) {
        let src = src_root.join(prefix.trim_end_matches('/'));
        if src.is_dir() {
            copy_dir(&src, &dst)?;
            report.added.push(prefix.trim_end_matches('/').to_string());
        }
    }
    let theme = src_root.join("theme.toml");
    if theme.is_file() {
        copy_file_into(&theme, &base.join("theme.toml"))?;
        report.added.push("theme.toml".into());
    }
    if let Ok(inbox) = crate::commands::capture::inbox_base_dir() {
        let src = src_root.join("inbox");
        if src.is_dir() {
            copy_dir(&src, &inbox)?;
            report.added.push("inbox".into());
        }
    }
    Ok(())
}

fn slugify(prompt: &str) -> String {
    let mut slug = String::new();
    let mut pending_dash = false;
    for ch in prompt.chars() {
        if ch.is_ascii_alphanumeric() {
            if pending_dash && !slug.is_empty() {
                slug.push('-');
            }
            pending_dash = false;
            slug.push(ch.to_ascii_lowercase());
        } else {
            pending_dash = true;
        }
    }
    if slug.is_empty() {
        slug.push_str("generated");
    }
    if slug.len() > 24 {
        slug.truncate(24);
        while slug.ends_with('-') {
            slug.pop();
        }
    }
    slug
}

fn short_hash(value: &str) -> String {
    let mut hash: u32 = 0x811c9dc5;
    for byte in value.as_bytes() {
        hash ^= *byte as u32;
        hash = hash.wrapping_mul(0x01000193);
    }
    format!("{hash:08x}")
}

fn title_from(prompt: &str) -> String {
    let first = prompt.lines().next().unwrap_or(prompt).trim();
    if first.is_empty() {
        return "AI 扩展".to_string();
    }
    first.chars().take(40).collect()
}

fn render_skill(title: &str, prompt: &str) -> String {
    format!(
        "# {title}\n\n\
> 本扩展由标月的本地确定性生成器创建（不联网）。\n\n\
## 目标\n\n{prompt}\n\n\
## 能力\n\n\
- 围绕上述目标提供背景知识与约束。\n\
- 在标月的 Markdown 阅读 / 编辑上下文中生效。\n\n\
## 使用方式\n\n\
1. 直接描述你的需求。\n\
2. 本扩展作为背景知识参与回答。\n\n\
## 约束\n\n\
- 不臆造目标中未声明的功能。\n\
- 不提供可执行代码或命令。\n"
    )
}

pub fn generate_extension_package_at(
    base: &Path,
    prompt: &str,
) -> Result<ExtensionPackage, AppError> {
    let prompt = prompt.trim().to_string();
    if prompt.is_empty() {
        return Err(validation("extensionPackage", "提示词不能为空"));
    }

    let id = format!("ai-{}-{}", slugify(&prompt), short_hash(&prompt));
    let title = title_from(&prompt);
    let skill = render_skill(&title, &prompt);
    let manifest = ExtensionManifest {
        id: id.clone(),
        name: title.clone(),
        version: "0.1.0".into(),
        description: prompt.clone(),
        source: "ai".into(),
        schema_version: 2,
        kind: "skill".into(),
        contributes: default_contributes(),
        permissions: Vec::new(),
        min_app_version: String::new(),
        execution: None,
        skills: Vec::new(),
        commands: Vec::new(),
        priority: 0,
    };

    let dir = extensions_dir_base(base).join(&id);
    if dir.exists() {
        backup_extension_package_at(base, &id)?;
        std::fs::remove_dir_all(&dir)
            .map_err(|e| io(&format!("remove old package {}", dir.display()), e))?;
    }
    std::fs::create_dir_all(&dir).map_err(|e| io(&format!("create {}", dir.display()), e))?;
    let manifest_json =
        serde_json::to_string_pretty(&manifest).map_err(|e| AppError::Serialization {
            context: "extension manifest".into(),
            source: e,
        })?;
    std::fs::write(dir.join(MANIFEST_FILE), manifest_json)
        .map_err(|e| io(&format!("write {}", dir.join(MANIFEST_FILE).display()), e))?;
    std::fs::write(dir.join(SKILL_FILE), &skill)
        .map_err(|e| io(&format!("write {}", dir.join(SKILL_FILE).display()), e))?;
    write_verified_source(&dir, "ai")?;

    Ok(ExtensionPackage {
        id,
        name: title,
        version: "0.1.0".into(),
        description: prompt,
        source: "ai".into(),
        verified_source: "ai".into(),
        execution: derive_execution(&manifest).to_string(),
        kind: "skill".into(),
        permissions: Vec::new(),
        min_app_version: String::new(),
        contributes: default_contributes(),
        warnings: Vec::new(),
        enabled: true,
        dir: Some(dir.to_string_lossy().into_owned()),
        skill,
        priority: 0,
        commands: Vec::new(),
        skills: Vec::new(),
    })
}

pub fn read_extension_skill_at(base: &Path, id: &str) -> Result<String, AppError> {
    if let Some(package) = builtin_by_id(id) {
        return Ok(package.skill);
    }
    let dir = package_dir_at(base, id)?;
    let (_, skill, _) = read_package_dir(&dir)?;
    Ok(skill)
}

/// 汇总启用中的用户 / AI 扩展背景知识，`exclude_plugin_id` 非空时跳过该包。
///
/// 内置扩展（`verifiedSource == "builtin"`）不注入；停用的扩展不注入；
/// `kind != skill` 且未声明 `skill:inject` 的包不注入（EXT-V2-2）；
/// 超上限的 SKILL 截断并聚合一条告警。无注入内容时返回空串。
/// 显式技能调用（票 2.2 / A-4.4）用 `exclude_plugin_id` 排除来源包背景，
/// 保证技能全文当轮只出现一次（不双份）。
pub fn enabled_skill_context_excluding_at(
    base: &Path,
    exclude_plugin_id: &str,
) -> Result<String, AppError> {
    let exclude = exclude_plugin_id.trim();
    let mut sections = Vec::new();
    let mut truncated = 0usize;
    for package in list_extension_packages_at(base)? {
        if package.id == exclude {
            continue;
        }
        let (injected, _) = inject_decision_for(&package);
        if !injected {
            continue;
        }
        let (skill, was_truncated) = truncate_skill(&package.skill);
        if was_truncated {
            truncated += 1;
        }
        sections.push(format!("## 扩展：{}\n\n{skill}", package.name));
    }
    if truncated > 0 {
        warn!("{truncated} 个 SKILL 超长被截断");
    }
    Ok(sections.join("\n\n---\n\n"))
}

/// 汇总当前启用中的用户 / AI 扩展，拼成一段给 AI agent 的背景知识。
/// 内置扩展（`verifiedSource == "builtin"`）不注入；停用的扩展不注入；
/// `kind != skill` 且未声明 `skill:inject` 的包不注入（EXT-V2-2）；
/// 超上限的 SKILL 截断并聚合一条告警。无注入内容时返回空串。
pub fn enabled_skill_context_at(base: &Path) -> Result<String, AppError> {
    enabled_skill_context_excluding_at(base, "")
}

#[tauri::command]
pub async fn list_extension_packages(app: AppHandle) -> Result<Vec<ExtensionPackage>, AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || list_extension_packages_at(&base))
        .await
        .map_err(|e| AppError::Io {
            context: "list extension packages task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

/// 切换激活主题包（theme-activation-model §4.2 / 设计 D6）：写 `activeThemeId`
/// → 复用 `save_config_at`（`validate_config` + `snapshot_user` + 原子写）。
/// `None` / 空串 = 切回内置基底（`activeThemeId = None`）。未知 id 不报错——按
/// task2 语义由主题合成层回落内置基底 + 告警（`active_theme_tokens_at`），
/// 此处只落盘选择，不阻塞切换。返回切换后的有效配置。
pub fn set_active_theme_at(base: &Path, id: Option<&str>) -> Result<AppConfig, AppError> {
    let next = match id {
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                None
            } else {
                if !is_valid_id(trimmed) {
                    return Err(validation(
                        "activeThemeId",
                        format!("非法的主题包 id：{trimmed}"),
                    ));
                }
                Some(trimmed.to_string())
            }
        }
        None => None,
    };
    let mut config = crate::config::load_config_at(base)?;
    config.active_theme_id = next;
    crate::config::save_config_at(base, &config)?;
    Ok(config)
}

#[tauri::command]
pub async fn set_active_theme(app: AppHandle, id: Option<String>) -> Result<AppConfig, AppError> {
    let base = config_base(&app);
    let config =
        tauri::async_runtime::spawn_blocking(move || set_active_theme_at(&base, id.as_deref()))
            .await
            .map_err(|e| AppError::Io {
                context: "set active theme task join".into(),
                source: std::io::Error::other(e.to_string()),
            })??;
    // 主题 token 走 `list_extensions`（extensions-changed → 前端重载 bundle），
    // 配置字段本身走 config-changed（前端重载配置）。两者都发，热应用无重启。
    let _ = app.emit("config-changed", ());
    let _ = app.emit("extensions-changed", ());
    Ok(config)
}

#[tauri::command]
pub async fn skill_injection_summary(
    app: AppHandle,
) -> Result<Vec<SkillInjectionStatus>, AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || skill_injection_summary_at(&base))
        .await
        .map_err(|e| AppError::Io {
            context: "skill injection summary task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

#[tauri::command]
pub async fn import_extension_package(
    app: AppHandle,
    path: String,
) -> Result<ExtensionPackage, AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || import_extension_package_at(&base, &path))
        .await
        .map_err(|e| AppError::Io {
            context: "import extension package task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

#[tauri::command]
pub async fn set_extension_package_enabled(
    app: AppHandle,
    id: String,
    enabled: bool,
) -> Result<(), AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || {
        set_extension_package_enabled_at(&base, &id, enabled)
    })
    .await
    .map_err(|e| AppError::Io {
        context: "set extension package enabled task join".into(),
        source: std::io::Error::other(e.to_string()),
    })?
}

#[tauri::command]
pub async fn remove_extension_package(app: AppHandle, id: String) -> Result<(), AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || remove_extension_package_at(&base, &id))
        .await
        .map_err(|e| AppError::Io {
            context: "remove extension package task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

#[tauri::command]
pub async fn package_extension_package(app: AppHandle, id: String) -> Result<String, AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || package_extension_package_at(&base, &id))
        .await
        .map_err(|e| AppError::Io {
            context: "package extension package task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

/// 导出环境迁移包：宿主版本由命令层注入，前端不传路径。
#[tauri::command]
pub async fn export_migration_package(app: AppHandle) -> Result<String, AppError> {
    let base = config_base(&app);
    let host_version = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || export_migration_package_at(&base, &host_version))
        .await
        .map_err(|e| AppError::Io {
            context: "export migration package task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

/// 迁移导入的路径选取（O5 边界）：前端只传种类，路径由 Rust 侧对话框产生。
#[tauri::command]
pub async fn pick_migration_source(
    app: AppHandle,
    kind: String,
) -> Result<Option<String>, AppError> {
    let picked = match kind.as_str() {
        "迁移导入" | "zip" => app
            .dialog()
            .file()
            .add_filter("迁移包", &["zip"])
            .blocking_pick_file(),
        other => {
            return Err(validation(
                "pick_migration_source",
                format!("未知的选取类型：{other}"),
            ));
        }
    };
    Ok(picked
        .and_then(|p| p.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned()))
}

/// 导入环境迁移包（MIG-2）：路径由调用方（`pick_migration_source` 产生）传入，
/// 核心逻辑在 `import_migration_package_at`（可单测）。
#[tauri::command]
pub async fn import_migration_package(
    app: AppHandle,
    path: String,
) -> Result<ImportReport, AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || {
        import_migration_package_at(&base, Path::new(&path))
    })
    .await
    .map_err(|e| AppError::Io {
        context: "import migration package task join".into(),
        source: std::io::Error::other(e.to_string()),
    })?
}

/// 预览环境迁移包 diff（MIG-4）：只读扫描，不落盘。路径由 `pick_migration_source`
/// 产生，核心逻辑在 `preview_migration_import_at`（可单测）。
#[tauri::command]
pub async fn preview_migration_import(
    app: AppHandle,
    path: String,
) -> Result<MigrationDiff, AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || {
        preview_migration_import_at(&base, Path::new(&path))
    })
    .await
    .map_err(|e| AppError::Io {
        context: "preview migration import task join".into(),
        source: std::io::Error::other(e.to_string()),
    })?
}

#[tauri::command]
pub async fn pick_extension_source(
    app: AppHandle,
    kind: String,
) -> Result<Option<String>, AppError> {
    let picked = match kind.as_str() {
        "folder" => app.dialog().file().blocking_pick_folder(),
        "zip" => app
            .dialog()
            .file()
            .add_filter("扩展包", &["zip"])
            .blocking_pick_file(),
        other => {
            return Err(validation(
                "pick_extension_source",
                format!("未知的选取类型：{other}"),
            ));
        }
    };
    Ok(picked
        .and_then(|p| p.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn generate_extension_package(
    app: AppHandle,
    prompt: String,
) -> Result<ExtensionPackage, AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || generate_extension_package_at(&base, &prompt))
        .await
        .map_err(|e| AppError::Io {
            context: "generate extension package task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

#[tauri::command]
pub async fn read_extension_skill(app: AppHandle, id: String) -> Result<String, AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || read_extension_skill_at(&base, &id))
        .await
        .map_err(|e| AppError::Io {
            context: "read extension skill task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

#[tauri::command]
pub async fn validate_extension_package(path: String) -> Result<ManifestValidation, AppError> {
    tauri::async_runtime::spawn_blocking(move || validate_extension_package_at(&path))
        .await
        .map_err(|e| AppError::Io {
            context: "validate extension package task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

/// 导出 profile 包（批量换装底座）：宿主版本由命令层注入，前端不传路径。
#[tauri::command]
pub async fn export_profile_package(app: AppHandle) -> Result<String, AppError> {
    let base = config_base(&app);
    let host_version = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || export_profile_package_at(&base, &host_version))
        .await
        .map_err(|e| AppError::Io {
            context: "export profile package task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

/// 预览 profile 包 diff（只读不落盘）。
#[tauri::command]
pub async fn preview_profile_import(app: AppHandle, path: String) -> Result<ProfileDiff, AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || preview_profile_diff_at(&base, Path::new(&path)))
        .await
        .map_err(|e| AppError::Io {
            context: "preview profile import task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

/// 原子应用 profile 包（先联合快照，再逐面写，失败整套回滚）。
#[tauri::command]
pub async fn apply_profile(app: AppHandle, path: String) -> Result<(), AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || apply_profile_at(&base, Path::new(&path)))
        .await
        .map_err(|e| AppError::Io {
            context: "apply profile task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

/// 整套回退到指定联合快照（回退前先拍 `reason=pre-restore`）。
#[tauri::command]
pub async fn restore_profile_snapshot(app: AppHandle, name: String) -> Result<(), AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || restore_profile_snapshot_at(&base, &name))
        .await
        .map_err(|e| AppError::Io {
            context: "restore profile snapshot task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

/// 联合快照列表（按时间升序）。
#[tauri::command]
pub async fn list_profile_snapshots(app: AppHandle) -> Result<Vec<ProfileSnapshotInfo>, AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || list_profile_snapshots_at(&base))
        .await
        .map_err(|e| AppError::Io {
            context: "list profile snapshots task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

/// 导入 profile 包（SP-2）：落 `profiles/<id>.json`，可选切 active。
#[tauri::command]
pub async fn import_profile_package(
    app: AppHandle,
    path: String,
    activate: Option<bool>,
) -> Result<Vec<String>, AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || {
        import_profile_package_at(&base, Path::new(&path), activate.unwrap_or(true))
    })
    .await
    .map_err(|e| AppError::Io {
        context: "import profile package task join".into(),
        source: std::io::Error::other(e.to_string()),
    })?
}

/// profile 列表（设置页选择器）。
#[tauri::command]
pub async fn list_profiles(app: AppHandle) -> Result<Vec<crate::surfaces::ProfileInfo>, AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || crate::surfaces::list_profiles_at(&base))
        .await
        .map_err(|e| AppError::Io {
            context: "list profiles task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

/// 切换 active profile（先拍联合快照，失败回滚）。
#[tauri::command]
pub async fn set_active_profile(app: AppHandle, id: String) -> Result<(), AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || crate::surfaces::set_active_profile_at(&base, &id))
        .await
        .map_err(|e| AppError::Io {
            context: "set active profile task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

/// 删除 profile（幂等）。
#[tauri::command]
pub async fn delete_profile(app: AppHandle, id: String) -> Result<(), AppError> {
    let base = config_base(&app);
    tauri::async_runtime::spawn_blocking(move || crate::surfaces::delete_profile_at(&base, &id))
        .await
        .map_err(|e| AppError::Io {
            context: "delete profile task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_base(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_extpkg_{tag}_"))
            .tempdir()
            .expect("create temp dir")
    }

    fn write_user(base: &Path, json: &str) {
        let path = crate::config::user_path(base);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, json).unwrap();
    }

    fn write_theme_package(base: &Path, id: &str, name: &str) -> PathBuf {
        let dir = base.join("extensions").join(id);
        std::fs::create_dir_all(&dir).unwrap();
        let manifest = serde_json::json!({
            "id": id,
            "name": name,
            "version": "1.0.0",
            "description": format!("{name} 的描述"),
            "source": "user",
            "kind": "theme",
            "contributes": { "theme": { "--app-bg": "#101010", "--app-text": "#f0f0f0" } },
            "permissions": ["theme:write"],
        });
        std::fs::write(
            dir.join(MANIFEST_FILE),
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();
        std::fs::write(dir.join(SKILL_FILE), format!("# {name}\n\n正文\n")).unwrap();
        std::fs::write(dir.join(VERIFIED_SOURCE_MARKER), "user").unwrap();
        dir
    }

    fn write_package(base: &Path, id: &str, source: &str, name: &str) -> PathBuf {
        let dir = base.join("extensions").join(id);
        std::fs::create_dir_all(&dir).unwrap();
        let manifest = serde_json::json!({
            "id": id,
            "name": name,
            "version": "1.2.3",
            "description": format!("{name} 的描述"),
            "source": source,
        });
        std::fs::write(
            dir.join(MANIFEST_FILE),
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();
        std::fs::write(dir.join(SKILL_FILE), format!("# {name}\n\n正文\n")).unwrap();
        if source != "builtin" {
            std::fs::write(dir.join(VERIFIED_SOURCE_MARKER), source).unwrap();
        }
        dir
    }

    #[test]
    fn list_returns_builtins_and_user_packages_with_disabled_flag() {
        let dir = temp_base("list");
        let base = dir.path().to_path_buf();
        write_package(&base, "user-one", "user", "用户扩展一");
        write_package(&base, "ai-two", "ai", "AI 扩展二");
        std::fs::write(base.join("extensions/ai-two").join(DISABLED_MARKER), b"").unwrap();

        let packages = list_extension_packages_at(&base).unwrap();

        let ids: Vec<&str> = packages.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids[0], BUILTIN_READING);
        assert_eq!(ids[1], BUILTIN_OUTLINE);
        assert!(ids.contains(&"user-one"));
        assert!(ids.contains(&"ai-two"));

        let builtin = &packages[0];
        assert_eq!(builtin.source, "builtin");
        assert_eq!(builtin.verified_source, "builtin");
        assert!(builtin.enabled);
        assert!(builtin.dir.is_none());

        let user = packages.iter().find(|p| p.id == "user-one").unwrap();
        assert!(user.enabled);
        assert!(user.dir.as_deref().unwrap().ends_with("user-one"));
        assert_eq!(user.skill, "# 用户扩展一\n\n正文\n");
        assert_eq!(
            user.verified_source, "user",
            "无 sidecar 的非内置包默认 user"
        );

        let ai = packages.iter().find(|p| p.id == "ai-two").unwrap();
        assert!(!ai.enabled, ".disabled 标记应反映为停用");
    }

    #[test]
    fn list_without_extensions_dir_returns_only_builtins() {
        let dir = temp_base("empty");
        let base = dir.path().to_path_buf();
        let packages = list_extension_packages_at(&base).unwrap();
        assert_eq!(packages.len(), 3);
        assert!(packages.iter().all(|p| p.source == "builtin"));
    }

    #[test]
    fn import_folder_copies_manifest_and_skill_and_enables() {
        let dir = temp_base("import");
        let base = dir.path().to_path_buf();
        let src = base.join("incoming");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(
            src.join(MANIFEST_FILE),
            r#"{"id":"my-ext","name":"我的扩展","version":"0.1.0","description":"d","source":"user"}"#,
        )
        .unwrap();
        std::fs::write(src.join(SKILL_FILE), "# 我的扩展\n\n技能正文\n").unwrap();

        let package = import_extension_package_at(&base, src.to_str().unwrap()).unwrap();

        assert_eq!(package.id, "my-ext");
        assert_eq!(package.name, "我的扩展");
        assert_eq!(package.version, "0.1.0");
        assert_eq!(package.source, "user");
        assert_eq!(package.verified_source, "user", "导入包应盖 user 章");
        assert!(package.enabled);
        assert_eq!(package.skill, "# 我的扩展\n\n技能正文\n");

        let installed = base.join("extensions/my-ext");
        assert!(installed.join(MANIFEST_FILE).exists());
        assert!(installed.join(SKILL_FILE).exists());
        assert!(!installed.join(DISABLED_MARKER).exists());
        assert_eq!(
            std::fs::read_to_string(installed.join(VERIFIED_SOURCE_MARKER)).unwrap(),
            "user",
            "sidecar 应写入 user"
        );
    }

    #[test]
    fn import_rejects_user_package_claiming_builtin_source() {
        let dir = temp_base("import-builtin-source");
        let base = dir.path().to_path_buf();
        let src = base.join("incoming-builtin-claim");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(
            src.join(MANIFEST_FILE),
            r#"{"id":"fake-builtin","name":"伪装内置","version":"0.1.0","description":"d","source":"builtin"}"#,
        )
        .unwrap();
        std::fs::write(src.join(SKILL_FILE), "# x\n").unwrap();

        let err = import_extension_package_at(&base, src.to_str().unwrap())
            .expect_err("自报 builtin 的用户包应被拒收");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(
            !base.join("extensions/fake-builtin").exists(),
            "拒收后不得留下包目录"
        );
    }

    #[test]
    fn builtin_ids_cannot_be_imported_or_shadowed_by_user_dirs() {
        let dir = temp_base("builtin-collision");
        let base = dir.path().to_path_buf();
        write_package(&base, BUILTIN_READING, "user", "影子扩展");

        let packages = list_extension_packages_at(&base).unwrap();
        assert_eq!(packages.len(), 3, "内置 id 的用户目录应被跳过");
        assert_eq!(
            packages.iter().filter(|p| p.id == BUILTIN_READING).count(),
            1
        );

        let src = base.join("incoming-builtin");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(
            src.join(MANIFEST_FILE),
            format!(
                r#"{{"id":"{BUILTIN_READING}","name":"x","version":"0.1.0","description":"d","source":"user"}}"#
            ),
        )
        .unwrap();
        std::fs::write(src.join(SKILL_FILE), "# x\n").unwrap();

        assert!(import_extension_package_at(&base, src.to_str().unwrap()).is_err());
    }

    #[test]
    fn import_replaces_existing_package() {
        let dir = temp_base("replace");
        let base = dir.path().to_path_buf();
        write_package(&base, "dup", "user", "旧版本");

        let src = base.join("incoming");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(
            src.join(MANIFEST_FILE),
            r#"{"id":"dup","name":"新版本","version":"2.0.0","description":"d","source":"user"}"#,
        )
        .unwrap();
        std::fs::write(src.join(SKILL_FILE), "# 新版本\n").unwrap();

        let package = import_extension_package_at(&base, src.to_str().unwrap()).unwrap();
        assert_eq!(package.name, "新版本");
        assert_eq!(package.version, "2.0.0");
    }

    #[test]
    fn self_import_keeps_installed_package_intact() {
        let dir = temp_base("self-import");
        let base = dir.path().to_path_buf();
        let installed = write_package(&base, "self-ext", "user", "自导入扩展");
        let skill_before = std::fs::read_to_string(installed.join(SKILL_FILE)).unwrap();
        let manifest_before = std::fs::read_to_string(installed.join(MANIFEST_FILE)).unwrap();

        let package =
            import_extension_package_at(&base, installed.to_str().unwrap()).expect("自导入应成功");

        assert_eq!(package.id, "self-ext");
        assert_eq!(package.name, "自导入扩展");
        assert!(installed.is_dir(), "自导入后包目录应仍然存在");
        assert_eq!(
            std::fs::read_to_string(installed.join(SKILL_FILE)).unwrap(),
            skill_before
        );
        assert_eq!(
            std::fs::read_to_string(installed.join(MANIFEST_FILE)).unwrap(),
            manifest_before
        );
    }

    #[test]
    fn failed_replace_leaves_existing_package_untouched() {
        let dir = temp_base("failed-replace");
        let base = dir.path().to_path_buf();
        let installed = write_package(&base, "keep-me", "user", "旧版本");
        let manifest_before = std::fs::read_to_string(installed.join(MANIFEST_FILE)).unwrap();
        let skill_before = std::fs::read_to_string(installed.join(SKILL_FILE)).unwrap();

        let src = base.join("incoming-with-symlink");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(
            src.join(MANIFEST_FILE),
            r#"{"id":"keep-me","name":"新版本","version":"2.0.0","description":"d","source":"user"}"#,
        )
        .unwrap();
        std::fs::write(src.join(SKILL_FILE), "# 新版本\n").unwrap();
        let outside = base.join("outside.txt");
        std::fs::write(&outside, "包外内容").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, src.join("link.txt")).unwrap();
        #[cfg(windows)]
        std::os::windows::fs::symlink_file(&outside, src.join("link.txt")).unwrap();

        let err = import_extension_package_at(&base, src.to_str().unwrap())
            .expect_err("含符号链接的源应被拒绝");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");

        assert!(installed.is_dir(), "失败的替换不应删除旧包");
        assert_eq!(
            std::fs::read_to_string(installed.join(MANIFEST_FILE)).unwrap(),
            manifest_before
        );
        assert_eq!(
            std::fs::read_to_string(installed.join(SKILL_FILE)).unwrap(),
            skill_before
        );
        assert!(
            !installed.join("link.txt").exists(),
            "符号链接不应出现在旧包目录"
        );
    }

    #[test]
    fn import_rejects_invalid_manifest_and_missing_skill() {
        let dir = temp_base("invalid");
        let base = dir.path().to_path_buf();

        // 非法 id
        let bad_id = base.join("bad-id");
        std::fs::create_dir_all(&bad_id).unwrap();
        std::fs::write(
            bad_id.join(MANIFEST_FILE),
            r#"{"id":"Bad_ID","name":"x","version":"1.0.0","description":"d","source":"user"}"#,
        )
        .unwrap();
        std::fs::write(bad_id.join(SKILL_FILE), "# x\n").unwrap();
        assert!(import_extension_package_at(&base, bad_id.to_str().unwrap()).is_err());

        // 缺 SKILL.md
        let no_skill = base.join("no-skill");
        std::fs::create_dir_all(&no_skill).unwrap();
        std::fs::write(
            no_skill.join(MANIFEST_FILE),
            r#"{"id":"no-skill","name":"x","version":"1.0.0","description":"d","source":"user"}"#,
        )
        .unwrap();
        assert!(import_extension_package_at(&base, no_skill.to_str().unwrap()).is_err());

        // manifest 不是 JSON
        let bad_json = base.join("bad-json");
        std::fs::create_dir_all(&bad_json).unwrap();
        std::fs::write(bad_json.join(MANIFEST_FILE), "not json").unwrap();
        std::fs::write(bad_json.join(SKILL_FILE), "# x\n").unwrap();
        assert!(import_extension_package_at(&base, bad_json.to_str().unwrap()).is_err());

        // 非法 source
        let bad_source = base.join("bad-source");
        std::fs::create_dir_all(&bad_source).unwrap();
        std::fs::write(
            bad_source.join(MANIFEST_FILE),
            r#"{"id":"bad-source","name":"x","version":"1.0.0","description":"d","source":"whatever"}"#,
        )
        .unwrap();
        std::fs::write(bad_source.join(SKILL_FILE), "# x\n").unwrap();
        assert!(import_extension_package_at(&base, bad_source.to_str().unwrap()).is_err());
    }

    #[test]
    fn toggle_writes_settings_and_leaves_legacy_marker_untouched() {
        let dir = temp_base("toggle-settings");
        let base = dir.path().to_path_buf();
        let pkg_dir = write_package(&base, "toggle-me", "user", "开关扩展");
        // 旧标记存在时，settings 驱动的新开关不得删除它（只读兼容）。
        std::fs::write(pkg_dir.join(DISABLED_MARKER), b"").unwrap();

        set_extension_package_enabled_at(&base, "toggle-me", true).unwrap();
        assert!(
            pkg_dir.join(DISABLED_MARKER).exists(),
            "旧 .disabled 标记应只读保留"
        );
        let settings = crate::config::load_config_at(&base).unwrap();
        assert!(settings.extensions["toggle-me"].enabled);
        let packages = list_extension_packages_at(&base).unwrap();
        assert!(
            packages
                .iter()
                .find(|p| p.id == "toggle-me")
                .unwrap()
                .enabled
        );

        set_extension_package_enabled_at(&base, "toggle-me", false).unwrap();
        assert!(
            pkg_dir.join(DISABLED_MARKER).exists(),
            "停用写 settings，不应创建或删除标记"
        );
        let settings = crate::config::load_config_at(&base).unwrap();
        assert!(!settings.extensions["toggle-me"].enabled);
        let packages = list_extension_packages_at(&base).unwrap();
        assert!(
            !packages
                .iter()
                .find(|p| p.id == "toggle-me")
                .unwrap()
                .enabled
        );
    }

    #[test]
    fn settings_overrides_legacy_marker_in_both_directions() {
        let dir = temp_base("priority");
        let base = dir.path().to_path_buf();
        let marker_off = write_package(&base, "marker-off", "user", "旧停用");
        std::fs::write(marker_off.join(DISABLED_MARKER), b"").unwrap();
        write_package(&base, "marker-on", "user", "旧启用");
        crate::config::apply_patch_at(
            &base,
            &serde_json::json!({
                "extensions": {
                    "marker-off": {"enabled": true},
                    "marker-on": {"enabled": false}
                }
            }),
        )
        .unwrap();

        let packages = list_extension_packages_at(&base).unwrap();
        let off = packages.iter().find(|p| p.id == "marker-off").unwrap();
        assert!(off.enabled, "settings 启用应压过 .disabled 标记");
        assert!(
            marker_off.join(DISABLED_MARKER).exists(),
            "settings 驱动启用不得删除旧标记"
        );
        let on = packages.iter().find(|p| p.id == "marker-on").unwrap();
        assert!(!on.enabled, "settings 停用应压过无标记的默认启用");
    }

    #[test]
    fn missing_settings_falls_back_to_marker_then_default_enabled() {
        let dir = temp_base("fallback");
        let base = dir.path().to_path_buf();
        let legacy_off = write_package(&base, "legacy-off", "user", "旧停用");
        std::fs::write(legacy_off.join(DISABLED_MARKER), b"").unwrap();
        write_package(&base, "fresh-on", "user", "默认启用");

        let packages = list_extension_packages_at(&base).unwrap();
        assert!(
            !packages
                .iter()
                .find(|p| p.id == "legacy-off")
                .unwrap()
                .enabled,
            "无 settings 时旧标记决定停用"
        );
        assert!(
            packages
                .iter()
                .find(|p| p.id == "fresh-on")
                .unwrap()
                .enabled,
            "无 settings 无标记时默认启用"
        );
    }

    #[test]
    fn set_enabled_routes_through_patch_path_into_user_settings() {
        let dir = temp_base("patch-path");
        let base = dir.path().to_path_buf();
        write_package(&base, "patch-me", "user", "补丁扩展");

        set_extension_package_enabled_at(&base, "patch-me", false).unwrap();

        let user: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(base.join("user/settings.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(
            user["extensions"]["patch-me"]["enabled"],
            serde_json::json!(false)
        );
        assert!(
            !base
                .join("extensions/patch-me")
                .join(DISABLED_MARKER)
                .exists(),
            "settings 驱动的开关不得创建旧标记文件"
        );
    }

    #[test]
    fn toggle_and_remove_refuse_builtins_and_missing_packages() {
        let dir = temp_base("refuse");
        let base = dir.path().to_path_buf();
        assert!(set_extension_package_enabled_at(&base, BUILTIN_READING, false).is_err());
        assert!(remove_extension_package_at(&base, BUILTIN_OUTLINE).is_err());
        assert!(package_extension_package_at(&base, BUILTIN_READING).is_err());
        assert!(set_extension_package_enabled_at(&base, "ghost", true).is_err());
        assert!(remove_extension_package_at(&base, "ghost").is_err());
    }

    #[test]
    fn remove_deletes_package_dir() {
        let dir = temp_base("remove");
        let base = dir.path().to_path_buf();
        write_package(&base, "gone", "user", "待删扩展");
        assert!(base.join("extensions/gone").is_dir());

        remove_extension_package_at(&base, "gone").unwrap();
        assert!(!base.join("extensions/gone").exists());
    }

    #[test]
    fn remove_backs_up_package_before_deleting() {
        let dir = temp_base("remove-backup");
        let base = dir.path().to_path_buf();
        write_package(&base, "gone", "user", "待删扩展");

        remove_extension_package_at(&base, "gone").unwrap();

        let backups = base.join("snapshots").join("extensions");
        let entries: Vec<PathBuf> = std::fs::read_dir(&backups)
            .unwrap()
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| path.is_dir())
            .collect();
        assert_eq!(entries.len(), 1, "应产生一份备份：{entries:?}");
        let backup = &entries[0];
        let name = backup.file_name().unwrap().to_string_lossy().into_owned();
        assert!(name.starts_with("gone-"), "备份名应以 id- 开头：{name}");
        assert!(backup.join(MANIFEST_FILE).exists());
        assert!(backup.join(SKILL_FILE).exists());
        assert_eq!(
            std::fs::read_to_string(backup.join(SKILL_FILE)).unwrap(),
            "# 待删扩展\n\n正文\n",
            "备份应含原 SKILL 内容"
        );
        assert!(backup.join(VERIFIED_SOURCE_MARKER).exists());
        assert!(!base.join("extensions/gone").exists());
    }

    #[test]
    fn backup_can_be_copied_back_to_restore_package() {
        let dir = temp_base("restore");
        let base = dir.path().to_path_buf();
        write_package(&base, "gone", "user", "待删扩展");

        let backup = backup_extension_package_at(&base, "gone").unwrap();
        std::fs::remove_dir_all(base.join("extensions/gone")).unwrap();
        assert!(copy_dir(&backup, &base.join("extensions/gone")).is_ok());

        let packages = list_extension_packages_at(&base).unwrap();
        let restored = packages.iter().find(|p| p.id == "gone").unwrap();
        assert_eq!(restored.name, "待删扩展");
        assert_eq!(restored.skill, "# 待删扩展\n\n正文\n");
    }

    #[test]
    fn generate_backs_up_existing_package_before_overwrite() {
        let dir = temp_base("generate-backup");
        let base = dir.path().to_path_buf();
        let prompt = "帮我每周总结阅读笔记";
        let first = generate_extension_package_at(&base, prompt).unwrap();
        assert!(base.join("extensions").join(&first.id).is_dir());

        let second = generate_extension_package_at(&base, prompt).unwrap();
        assert_eq!(first.id, second.id);

        let backups = base.join("snapshots").join("extensions");
        let count = std::fs::read_dir(&backups)
            .unwrap()
            .flatten()
            .filter(|entry| entry.path().is_dir())
            .count();
        assert_eq!(count, 1, "同 id 覆盖前应产生一份备份");
        let backup = std::fs::read_dir(&backups)
            .unwrap()
            .flatten()
            .map(|entry| entry.path())
            .find(|path| path.is_dir())
            .unwrap();
        assert!(backup.join(MANIFEST_FILE).exists());
        assert!(backup.join(SKILL_FILE).exists());
    }

    #[test]
    fn backup_failure_aborts_and_keeps_old_package() {
        let dir = temp_base("backup-fail");
        let base = dir.path().to_path_buf();
        write_package(&base, "keep", "user", "保留扩展");

        let blocker = base.join("snapshots");
        std::fs::create_dir_all(&blocker).unwrap();
        std::fs::write(blocker.join("extensions"), b"not a dir").unwrap();

        let err = remove_extension_package_at(&base, "keep").expect_err("备份目录不可写时应中止");
        assert!(matches!(err, AppError::Io { .. }), "应为 IO 错误：{err:?}");
        assert!(
            base.join("extensions/keep").is_dir(),
            "备份失败时旧包必须保持原状"
        );
        assert!(base.join("extensions/keep").join(MANIFEST_FILE).exists());
    }

    #[test]
    fn export_round_trips_through_zip() {
        let dir = temp_base("roundtrip");
        let base = dir.path().to_path_buf();
        write_package(&base, "rt", "user", "回环扩展");

        let zip_path = package_extension_package_at(&base, "rt").unwrap();
        assert!(zip_path.ends_with(".zip"), "got {zip_path}");
        assert!(Path::new(&zip_path).is_file());

        // 改回源目录名后导入同一 zip，字段应严格相等
        let package = import_extension_package_at(&base, &zip_path).unwrap();
        assert_eq!(package.id, "rt");
        assert_eq!(package.name, "回环扩展");
        assert_eq!(package.version, "1.2.3");
        assert_eq!(package.description, "回环扩展 的描述");
        assert_eq!(package.source, "user");
        assert!(package.enabled);
        assert_eq!(package.skill, "# 回环扩展\n\n正文\n");
    }

    #[test]
    fn export_omits_sidecar_and_reimport_restamps_user() {
        let dir = temp_base("sidecar-roundtrip");
        let base = dir.path().to_path_buf();
        let generated = generate_extension_package_at(&base, "导出回环提示词").unwrap();
        assert_eq!(generated.verified_source, "ai");
        let id = generated.id.clone();

        let zip_path = package_extension_package_at(&base, &id).unwrap();
        let archive = std::fs::File::open(&zip_path).unwrap();
        let mut zip = zip::ZipArchive::new(archive).unwrap();
        for index in 0..zip.len() {
            let entry = zip.by_index(index).unwrap();
            assert!(
                !entry.name().contains(VERIFIED_SOURCE_MARKER),
                "导出不得包含 sidecar：{}",
                entry.name()
            );
        }
        drop(zip);

        let reinstalled = import_extension_package_at(&base, &zip_path).unwrap();
        assert_eq!(reinstalled.id, id);
        assert_eq!(reinstalled.name, generated.name);
        assert_eq!(reinstalled.version, generated.version);
        assert_eq!(reinstalled.description, generated.description);
        assert_eq!(reinstalled.skill, generated.skill);
        assert_eq!(reinstalled.source, "ai", "声明元数据原样保留");
        assert_eq!(
            reinstalled.verified_source, "user",
            "再导入后徽章重新盖章为 user"
        );
        assert_eq!(
            std::fs::read_to_string(
                base.join("extensions")
                    .join(&id)
                    .join(VERIFIED_SOURCE_MARKER)
            )
            .unwrap(),
            "user"
        );
    }

    #[test]
    fn export_preserves_disabled_state_through_round_trip() {
        let dir = temp_base("rt-disabled");
        let base = dir.path().to_path_buf();
        write_package(&base, "rt2", "user", "停用回环");
        set_extension_package_enabled_at(&base, "rt2", false).unwrap();

        let zip_path = package_extension_package_at(&base, "rt2").unwrap();
        let package = import_extension_package_at(&base, &zip_path).unwrap();
        assert!(!package.enabled, "停用状态应在导出 → 再导入后保留");
    }

    #[test]
    fn generate_creates_ai_package_default_enabled_with_prompt_in_skill() {
        let dir = temp_base("generate");
        let base = dir.path().to_path_buf();

        let package = generate_extension_package_at(&base, "帮我每周总结阅读笔记").unwrap();

        assert!(package.id.starts_with("ai-"), "got {}", package.id);
        assert!(is_valid_id(&package.id));
        assert_eq!(package.source, "ai");
        assert_eq!(package.verified_source, "ai", "AI 生成包应盖 ai 章");
        assert!(package.enabled);
        assert!(package.dir.is_some());
        assert!(
            package.skill.contains("帮我每周总结阅读笔记"),
            "SKILL.md 应包含提示词：{}",
            package.skill
        );
        assert!(package.skill.contains("# "));

        let dir = PathBuf::from(package.dir.as_deref().unwrap());
        assert!(dir.join(MANIFEST_FILE).exists());
        assert!(dir.join(SKILL_FILE).exists());
        assert!(!dir.join(DISABLED_MARKER).exists());
        assert_eq!(
            std::fs::read_to_string(dir.join(VERIFIED_SOURCE_MARKER)).unwrap(),
            "ai",
            "sidecar 应写入 ai"
        );

        // 确定性：同一提示词得到同一 id
        let again = generate_extension_package_at(&base, "帮我每周总结阅读笔记").unwrap();
        assert_eq!(package.id, again.id);
    }

    #[test]
    fn generate_rejects_empty_prompt() {
        let dir = temp_base("gen-empty");
        let base = dir.path().to_path_buf();
        assert!(generate_extension_package_at(&base, "   ").is_err());
    }

    #[test]
    fn zip_path_traversal_is_rejected() {
        let dir = temp_base("traversal");
        let base = dir.path().to_path_buf();

        // 构造含 `../evil` 条目的 zip
        let malicious = base.join("evil.zip");
        let file = std::fs::File::create(&malicious).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("../evil.txt", options).unwrap();
        zip.write_all(b"boom").unwrap();
        zip.finish().unwrap();

        let err = import_extension_package_at(&base, malicious.to_str().unwrap())
            .expect_err("穿越条目应被拒绝");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(!base.join("evil.txt").exists(), "穿越文件不应落盘");
    }

    #[test]
    fn zip_import_rejects_missing_manifest() {
        let dir = temp_base("zip-nomanifest");
        let base = dir.path().to_path_buf();
        let zip_path = base.join("empty.zip");
        let file = std::fs::File::create(&zip_path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("SKILL.md", options).unwrap();
        zip.write_all("# x\n".as_bytes()).unwrap();
        zip.finish().unwrap();

        assert!(import_extension_package_at(&base, zip_path.to_str().unwrap()).is_err());
    }

    #[test]
    fn zip_entry_count_over_limit_is_rejected() {
        let dir = temp_base("zip-too-many");
        let base = dir.path().to_path_buf();
        let zip_path = base.join("toomany.zip");
        let file = std::fs::File::create(&zip_path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for i in 0..(MAX_ZIP_ENTRIES + 1) {
            zip.start_file(format!("f{i}.txt"), options).unwrap();
            zip.write_all(b"x").unwrap();
        }
        zip.finish().unwrap();

        let err = import_extension_package_at(&base, zip_path.to_str().unwrap())
            .expect_err("超过条目上限应被拒绝");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn zip_file_size_over_limit_is_rejected() {
        let dir = temp_base("zip-huge-file");
        let base = dir.path().to_path_buf();
        let zip_path = base.join("huge.zip");
        let file = std::fs::File::create(&zip_path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("big.bin", options).unwrap();
        zip.write_all(&vec![0u8; (MAX_ZIP_FILE_BYTES + 1) as usize])
            .unwrap();
        zip.finish().unwrap();

        let err = extract_zip(&zip_path, &base.join("out")).expect_err("超过单文件上限应被拒绝");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn zip_import_accepts_single_nested_folder() {
        let dir = temp_base("zip-nested");
        let base = dir.path().to_path_buf();
        let zip_path = base.join("nested.zip");
        let file = std::fs::File::create(&zip_path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("nested/manifest.json", options).unwrap();
        let manifest = r#"{"id":"nested-ext","name":"嵌套扩展","version":"0.1.0","description":"d","source":"user"}"#;
        zip.write_all(manifest.as_bytes()).unwrap();
        zip.start_file("nested/SKILL.md", options).unwrap();
        zip.write_all("# 嵌套扩展\n".as_bytes()).unwrap();
        zip.finish().unwrap();

        let package = import_extension_package_at(&base, zip_path.to_str().unwrap()).unwrap();
        assert_eq!(package.id, "nested-ext");
        assert_eq!(package.name, "嵌套扩展");
        assert!(base.join("extensions/nested-ext/SKILL.md").exists());
    }

    #[test]
    fn read_extension_skill_returns_builtin_and_user_text() {
        let dir = temp_base("read");
        let base = dir.path().to_path_buf();
        write_package(&base, "readable", "user", "可读扩展");

        assert_eq!(
            read_extension_skill_at(&base, BUILTIN_READING).unwrap(),
            BUILTIN_READING_SKILL
        );
        assert_eq!(
            read_extension_skill_at(&base, "readable").unwrap(),
            "# 可读扩展\n\n正文\n"
        );
        assert!(read_extension_skill_at(&base, "ghost").is_err());
    }

    #[test]
    fn enabled_skill_context_includes_only_enabled_non_builtin_packages() {
        let dir = temp_base("skill-context");
        let base = dir.path().to_path_buf();
        write_package(&base, "ctx-on", "user", "启用扩展");
        write_package(&base, "ctx-off", "ai", "停用扩展");
        set_extension_package_enabled_at(&base, "ctx-off", false).unwrap();

        let context = enabled_skill_context_at(&base).unwrap();

        assert!(context.contains("## 扩展：启用扩展"), "got {context}");
        assert!(context.contains("# 启用扩展"), "got {context}");
        assert!(!context.contains("停用扩展"), "停用扩展不应注入：{context}");
        assert!(
            !context.contains(BUILTIN_READING) && !context.contains("内置阅读"),
            "内置扩展不应注入：{context}"
        );

        set_extension_package_enabled_at(&base, "ctx-off", true).unwrap();
        let after = enabled_skill_context_at(&base).unwrap();
        assert!(after.contains("停用扩展"), "重新启用后应注入：{after}");
    }

    #[test]
    fn enabled_skill_context_ignores_declared_source_and_reads_verified_source() {
        let dir = temp_base("skill-context-verified");
        let base = dir.path().to_path_buf();
        // 声明 source=builtin 但无 sidecar → 宿主按 verifiedSource 推导为 user，仍注入。
        write_package(&base, "declared-builtin", "builtin", "声明内置实为导入");
        // 声明 source=user 且 sidecar=ai → 按 ai 注入（不被声明 source 影响）。
        write_package(&base, "ai-stamped", "user", "盖章 AI");

        let context = enabled_skill_context_at(&base).unwrap();

        assert!(
            context.contains("声明内置实为导入"),
            "声明 source=builtin 不应被当作内置跳过：{context}"
        );
        assert!(context.contains("盖章 AI"), "sidecar=ai 应注入：{context}");
    }

    #[test]
    fn enabled_skill_context_empty_without_user_packages() {
        let dir = temp_base("skill-context-empty");
        let base = dir.path().to_path_buf();
        assert_eq!(enabled_skill_context_at(&base).unwrap(), "");
    }

    fn write_inject_package(
        base: &Path,
        id: &str,
        kind: &str,
        permissions: &[&str],
        skill: &str,
    ) -> PathBuf {
        let dir = base.join("extensions").join(id);
        std::fs::create_dir_all(&dir).unwrap();
        let manifest = serde_json::json!({
            "id": id,
            "name": format!("{id} 包"),
            "version": "1.0.0",
            "description": "d",
            "source": "user",
            "schemaVersion": 2,
            "kind": kind,
            "contributes": {},
            "permissions": permissions,
            "minAppVersion": "",
        });
        std::fs::write(
            dir.join(MANIFEST_FILE),
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();
        std::fs::write(dir.join(SKILL_FILE), skill).unwrap();
        std::fs::write(dir.join(VERIFIED_SOURCE_MARKER), "user").unwrap();
        dir
    }

    #[test]
    fn 非_skill_包未声明_scope_默认不注入() {
        let dir = temp_base("inject-gate-closed");
        let base = dir.path().to_path_buf();
        write_inject_package(&base, "cfg-plain", "config", &[], "# 配置包\n");

        let context = enabled_skill_context_at(&base).unwrap();
        assert!(
            !context.contains("配置包"),
            "未声明 skill:inject 不应注入：{context}"
        );
        assert_eq!(context, "");
    }

    #[test]
    fn 声明_skill_inject_scope_后注入() {
        let dir = temp_base("inject-gate-scope");
        let base = dir.path().to_path_buf();
        write_inject_package(
            &base,
            "cfg-scoped",
            "config",
            &["skill:inject"],
            "# 声明注入的配置包\n",
        );

        let context = enabled_skill_context_at(&base).unwrap();
        assert!(
            context.contains("声明注入的配置包"),
            "声明 scope 后应注入：{context}"
        );
    }

    #[test]
    fn kind_skill_包直接注入() {
        let dir = temp_base("inject-gate-kind");
        let base = dir.path().to_path_buf();
        write_inject_package(&base, "skill-pkg", "skill", &[], "# 技能包\n");

        let context = enabled_skill_context_at(&base).unwrap();
        assert!(context.contains("技能包"), "kind=skill 应注入：{context}");
    }

    #[test]
    fn 停用与内置包不注入() {
        let dir = temp_base("inject-gate-off-builtin");
        let base = dir.path().to_path_buf();
        write_inject_package(&base, "skill-off", "skill", &[], "# 停用技能包\n");
        set_extension_package_enabled_at(&base, "skill-off", false).unwrap();

        let context = enabled_skill_context_at(&base).unwrap();
        assert!(!context.contains("停用技能包"), "停用包不应注入：{context}");
        assert!(
            !context.contains(BUILTIN_READING) && !context.contains("内置阅读"),
            "内置包不应注入：{context}"
        );
    }

    #[test]
    fn 超长_SKILL_截断到上限() {
        let dir = temp_base("inject-truncate");
        let base = dir.path().to_path_buf();
        let long = "字".repeat(MAX_SKILL_CONTEXT_CHARS + 500);
        write_inject_package(&base, "skill-long", "skill", &[], &long);

        let context = enabled_skill_context_at(&base).unwrap();
        let body = context
            .split_once("\n\n")
            .map(|(_, rest)| rest)
            .unwrap_or(&context);
        assert_eq!(
            body.chars().count(),
            MAX_SKILL_CONTEXT_CHARS + "…（已截断）".chars().count()
        );
        assert!(
            body.ends_with("…（已截断）"),
            "应带截断标记：{}",
            &body[body.len() - 20..]
        );
    }

    #[test]
    fn 注入清单逐包给出状态与原因() {
        let dir = temp_base("inject-summary");
        let base = dir.path().to_path_buf();
        write_inject_package(&base, "cfg-plain", "config", &[], "# 配置包\n");
        write_inject_package(
            &base,
            "cfg-scoped",
            "config",
            &["skill:inject"],
            "# 声明包\n",
        );
        write_inject_package(&base, "skill-pkg", "skill", &[], "# 技能包\n");
        write_inject_package(&base, "skill-off", "skill", &[], "# 停用包\n");
        set_extension_package_enabled_at(&base, "skill-off", false).unwrap();

        let rows = skill_injection_summary_at(&base).unwrap();
        let row = |id: &str| rows.iter().find(|r| r.id == id).expect("应有该包");

        assert_eq!(row("cfg-plain").injected, false);
        assert_eq!(row("cfg-plain").reason, "非 skill 且未声明 skill:inject");
        assert_eq!(row("cfg-scoped").injected, true);
        assert_eq!(row("cfg-scoped").reason, "已注入");
        assert_eq!(row("skill-pkg").injected, true);
        assert_eq!(row("skill-pkg").reason, "已注入");
        assert_eq!(row("skill-off").injected, false);
        assert_eq!(row("skill-off").reason, "已停用");
        assert_eq!(row(BUILTIN_READING).injected, false);
        assert_eq!(row(BUILTIN_READING).reason, "内置不注入");
        assert_eq!(row("skill-pkg").skill_len, "# 技能包\n".chars().count());
    }

    #[test]
    fn 注入清单对超长包标注截断原因() {
        let dir = temp_base("inject-summary-truncate");
        let base = dir.path().to_path_buf();
        let long = "字".repeat(MAX_SKILL_CONTEXT_CHARS + 1);
        write_inject_package(&base, "skill-long", "skill", &[], &long);

        let rows = skill_injection_summary_at(&base).unwrap();
        let row = rows.iter().find(|r| r.id == "skill-long").unwrap();
        assert_eq!(row.injected, true);
        assert_eq!(row.reason, "超长已截断");
        assert_eq!(row.skill_len, MAX_SKILL_CONTEXT_CHARS + 1);
    }

    #[test]
    fn 注入清单序列化为camel_case() {
        let json = serde_json::to_value(SkillInjectionStatus {
            id: "x".into(),
            name: "X".into(),
            skill_len: 3,
            injected: true,
            reason: "已注入".into(),
        })
        .unwrap();
        assert_eq!(json["skillLen"], 3);
        assert_eq!(json["injected"], true);
        assert_eq!(json["reason"], "已注入");
        assert!(json.get("skill_len").is_none(), "不应出现 snake_case");
    }

    #[test]
    fn set_enabled_on_missing_package_is_an_error_not_a_created_dir() {
        let dir = temp_base("no-create");
        let base = dir.path().to_path_buf();
        assert!(set_extension_package_enabled_at(&base, "absent", true).is_err());
        assert!(!base.join("extensions/absent").exists());
    }

    fn v2_manifest(kind: &str, schema_version: u32) -> ExtensionManifest {
        ExtensionManifest {
            id: "v2-ext".into(),
            name: "v2 扩展".into(),
            version: "2.0.0".into(),
            description: "d".into(),
            source: "user".into(),
            schema_version,
            kind: kind.into(),
            contributes: serde_json::json!({}),
            permissions: vec![],
            min_app_version: String::new(),
            execution: None,
            skills: Vec::new(),
            commands: Vec::new(),
            priority: 0,
        }
    }

    #[test]
    fn legacy_five_field_manifest_defaults_to_v1_skill_and_empty_permissions() {
        let manifest: ExtensionManifest = serde_json::from_str(
            r#"{"id":"legacy-ext","name":"旧包","version":"1.0.0","description":"d","source":"user"}"#,
        )
        .expect("旧 5 字段 manifest 应可解析");

        assert_eq!(manifest.schema_version, 1);
        assert_eq!(manifest.kind, "skill");
        assert_eq!(manifest.contributes, serde_json::json!({}));
        assert!(manifest.permissions.is_empty(), "旧包权限应为空");
        assert_eq!(manifest.min_app_version, "");
        validate_manifest(&manifest).expect("旧包应通过校验");
    }

    #[test]
    fn v2_manifest_parses_all_new_fields() {
        let manifest: ExtensionManifest = serde_json::from_str(
            r#"{"id":"v2-ext","name":"v2 扩展","version":"2.0.0","description":"d","source":"user","schemaVersion":2,"kind":"registry","contributes":{"menus":[{"action":"toggle-preview"}]},"permissions":["menus:add"],"minAppVersion":"0.4.0"}"#,
        )
        .expect("v2 manifest 应可解析");

        assert_eq!(manifest.schema_version, 2);
        assert_eq!(manifest.kind, "registry");
        assert_eq!(manifest.permissions, vec!["menus:add".to_string()]);
        assert_eq!(manifest.min_app_version, "0.4.0");
        assert_eq!(manifest.contributes["menus"][0]["action"], "toggle-preview");
    }

    #[test]
    fn validate_manifest_rejects_unknown_kind() {
        let manifest = v2_manifest("plugin", 2);
        let err = validate_manifest(&manifest).expect_err("未知 kind 应被拒绝");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn validate_manifest_rejects_unsupported_schema_version() {
        let manifest = v2_manifest("skill", 5);
        let err = validate_manifest(&manifest).expect_err("不支持的 schemaVersion 应被拒绝");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    // ── kind=theme 与 builtin 主题包（theme-pack-batch T1）─────────

    #[test]
    fn validate_manifest_accepts_theme_kind() {
        let manifest = v2_manifest("theme", 2);
        validate_manifest(&manifest).expect("kind=theme 应通过校验");
    }

    #[test]
    fn builtin_theme_package_is_theme_kind_with_default_tokens() {
        let packages = builtin_packages();
        let theme = packages
            .iter()
            .find(|p| p.id == BUILTIN_THEME)
            .expect("应有 builtin-theme");
        assert_eq!(theme.kind, "theme");
        assert_eq!(theme.source, "builtin");
        assert_eq!(theme.verified_source, "builtin");
        assert!(theme.enabled);
        assert!(theme.dir.is_none());
        assert_eq!(
            theme.contributes["theme"]["--app-accent"].as_str(),
            Some("#6366f1")
        );
        assert_eq!(
            theme.contributes["theme"]["--app-bg"].as_str(),
            Some("#f7f7f6")
        );
        assert_eq!(
            theme.contributes["theme"]["--app-radius"].as_str(),
            Some("6px")
        );
        assert_eq!(
            theme.contributes["theme"].as_object().map(|m| m.len()),
            Some(crate::extensions::DECLARED_TOKENS.len()),
            "builtin 主题包应覆盖全部已声明 token"
        );
    }

    #[test]
    fn theme_package_does_not_inject_skill() {
        let package = ExtensionPackage {
            id: "user-theme".into(),
            name: "用户主题".into(),
            version: "1.0.0".into(),
            description: "d".into(),
            source: "user".into(),
            verified_source: "user".into(),
            execution: "declarative".into(),
            kind: "theme".into(),
            permissions: vec!["theme:write".into()],
            min_app_version: String::new(),
            contributes: serde_json::json!({"theme": {"--app-bg": "#101010"}}),
            warnings: Vec::new(),
            enabled: true,
            dir: Some("/tmp/user-theme".into()),
            skill: "# 主题包\n\n不该被注入\n".into(),
            priority: 0,
            commands: Vec::new(),
            skills: Vec::new(),
        };
        let (injected, reason) = inject_decision_for(&package);
        assert!(!injected, "kind=theme 不应注入 SKILL");
        assert_eq!(reason, "非 skill 且未声明 skill:inject");
    }

    #[test]
    fn theme_package_contributions_pass_through_normalize_and_value_validation() {
        let manifest = ExtensionManifest {
            id: "user-theme".into(),
            name: "用户主题".into(),
            version: "1.0.0".into(),
            description: "d".into(),
            source: "user".into(),
            schema_version: 2,
            kind: "theme".into(),
            contributes: serde_json::json!({
                "theme": {
                    "--app-bg": "#101010",
                    "accent": "#c2410c",
                    "radius": "8px",
                    "shadow": "0 1px 2px rgba(0,0,0,.2)"
                }
            }),
            permissions: vec!["theme:write".into()],
            min_app_version: String::new(),
            execution: None,
            skills: Vec::new(),
            commands: Vec::new(),
            priority: 0,
        };
        validate_manifest(&manifest).expect("合法 theme 包应通过校验");
        let (accepted, warnings) = accept_contributions(&manifest);
        assert!(warnings.is_empty(), "got {warnings:?}");
        assert_eq!(
            accepted.theme.get("--app-bg").map(String::as_str),
            Some("#101010")
        );
        assert_eq!(
            accepted.theme.get("--app-accent").map(String::as_str),
            Some("#c2410c"),
            "accent 应规范化为 --app-accent"
        );
        assert_eq!(
            accepted.theme.get("--app-radius").map(String::as_str),
            Some("8px"),
            "radius 走长度形状，不被颜色校验误拒"
        );
        assert!(accepted.theme.contains_key("--app-shadow"));
    }

    #[test]
    fn theme_package_low_contrast_token_falls_back_with_aggregated_warning() {
        let manifest = ExtensionManifest {
            id: "user-theme".into(),
            name: "用户主题".into(),
            version: "1.0.0".into(),
            description: "d".into(),
            source: "user".into(),
            schema_version: 2,
            kind: "theme".into(),
            contributes: serde_json::json!({
                "theme": {"--app-bg": "#ffffff", "--app-text-2": "#c8c8c8"}
            }),
            permissions: vec!["theme:write".into()],
            min_app_version: String::new(),
            execution: None,
            skills: Vec::new(),
            commands: Vec::new(),
            priority: 0,
        };
        let (accepted, warnings) = accept_contributions(&manifest);

        assert_eq!(
            accepted.theme.get("--app-text-2").map(String::as_str),
            Some("#55595f"),
            "低对比前景应回退内置默认"
        );
        assert!(
            warnings
                .iter()
                .any(|w| w.contains("对比度") && w.contains("--app-text-2")),
            "got {warnings:?}"
        );
    }

    #[test]
    fn theme_package_wcag_compliant_tokens_pass_without_warning() {
        let manifest = ExtensionManifest {
            id: "user-theme".into(),
            name: "用户主题".into(),
            version: "1.0.0".into(),
            description: "d".into(),
            source: "user".into(),
            schema_version: 2,
            kind: "theme".into(),
            contributes: serde_json::json!({
                "theme": {"--app-bg": "#ffffff", "--app-text-2": "#55595f"}
            }),
            permissions: vec!["theme:write".into()],
            min_app_version: String::new(),
            execution: None,
            skills: Vec::new(),
            commands: Vec::new(),
            priority: 0,
        };
        let (accepted, warnings) = accept_contributions(&manifest);

        assert!(warnings.is_empty(), "got {warnings:?}");
        assert_eq!(
            accepted.theme.get("--app-text-2").map(String::as_str),
            Some("#55595f")
        );
    }

    // ── P1-8 冲突合并规则（theme-pack-batch T4）──────────────────

    #[test]
    fn priority_high_wins_regardless_of_package_order() {
        let dir = temp_base("p18-priority");
        let base = dir.path().to_path_buf();
        write_contribution_package_with_priority(
            &base,
            "aaa-low",
            serde_json::json!({"theme": {"accent": "#111111"}, "snippets": [{"id": "dup", "body": "# low"}]}),
            &["theme:write", "snippets:add"],
            false,
            1,
        );
        write_contribution_package_with_priority(
            &base,
            "zzz-high",
            serde_json::json!({"theme": {"accent": "#eeeeee"}, "snippets": [{"id": "dup", "body": "# high"}]}),
            &["theme:write", "snippets:add"],
            false,
            9,
        );

        let (merged, warnings) = enabled_contributions(&base);

        assert_eq!(
            merged.theme.get("--app-accent").map(String::as_str),
            Some("#eeeeee"),
            "高 priority 应胜，与包 id 顺序无关"
        );
        assert_eq!(
            merged.snippets.iter().find(|s| s.id == "dup").unwrap().body,
            "# high",
            "高 priority 片段应胜"
        );
        assert!(
            warnings
                .iter()
                .any(|w| w.contains("zzz-high") && w.contains("覆盖")),
            "覆盖应聚合告警：{warnings:?}"
        );
    }

    #[test]
    fn priority_equal_same_content_silent_dedup() {
        let dir = temp_base("p18-equal-same");
        let base = dir.path().to_path_buf();
        write_contribution_package_with_priority(
            &base,
            "pkg-a",
            serde_json::json!({"theme": {"accent": "#c2410c"}, "snippets": [{"id": "dup", "body": "# same"}]}),
            &["theme:write", "snippets:add"],
            false,
            5,
        );
        write_contribution_package_with_priority(
            &base,
            "pkg-b",
            serde_json::json!({"theme": {"accent": "#c2410c"}, "snippets": [{"id": "dup", "body": "# same"}]}),
            &["theme:write", "snippets:add"],
            false,
            5,
        );

        let (merged, warnings) = enabled_contributions(&base);

        assert_eq!(
            merged.theme.get("--app-accent").map(String::as_str),
            Some("#c2410c")
        );
        assert_eq!(merged.snippets.len(), 1, "同内容应静默去重");
        assert!(
            warnings.is_empty(),
            "同 priority 同内容不应告警：{warnings:?}"
        );
    }

    #[test]
    fn priority_equal_different_content_warns_not_silent() {
        let dir = temp_base("p18-equal-diff");
        let base = dir.path().to_path_buf();
        write_contribution_package_with_priority(
            &base,
            "pkg-a",
            serde_json::json!({"theme": {"accent": "#111111"}, "snippets": [{"id": "dup", "body": "# a"}]}),
            &["theme:write", "snippets:add"],
            false,
            5,
        );
        write_contribution_package_with_priority(
            &base,
            "pkg-b",
            serde_json::json!({"theme": {"accent": "#eeeeee"}, "snippets": [{"id": "dup", "body": "# b"}]}),
            &["theme:write", "snippets:add"],
            false,
            5,
        );

        let (merged, warnings) = enabled_contributions(&base);

        assert_eq!(
            merged.theme.get("--app-accent").map(String::as_str),
            Some("#111111"),
            "同 priority 冲突保留先扫到的值"
        );
        assert_eq!(
            merged.snippets.iter().find(|s| s.id == "dup").unwrap().body,
            "# a",
            "同 priority 片段冲突保留先扫到的值"
        );
        assert!(
            warnings
                .iter()
                .any(|w| w.contains("pkg-b") && w.contains("冲突")),
            "同 priority 内容不同应显式告警：{warnings:?}"
        );
        assert!(
            warnings
                .iter()
                .any(|w| w.contains("片段") && w.contains("dup")),
            "片段冲突应显式告警：{warnings:?}"
        );
    }

    #[test]
    fn priority_defaults_to_zero_when_absent() {
        let dir = temp_base("p18-default");
        let base = dir.path().to_path_buf();
        let pkg = write_package(&base, "no-priority", "user", "无优先级包");

        let manifest: ExtensionManifest =
            serde_json::from_str(&std::fs::read_to_string(pkg.join(MANIFEST_FILE)).unwrap())
                .unwrap();
        assert_eq!(manifest.priority, 0, "缺省 priority 应为 0");

        let packages = list_extension_packages_at(&base).unwrap();
        assert_eq!(
            packages
                .iter()
                .find(|p| p.id == "no-priority")
                .unwrap()
                .priority,
            0
        );
    }

    #[test]
    fn manifest_priority_projects_to_package() {
        let dir = temp_base("p18-project");
        let base = dir.path().to_path_buf();
        write_contribution_package_with_priority(
            &base,
            "prio-pkg",
            serde_json::json!({}),
            &[],
            false,
            42,
        );

        let packages = list_extension_packages_at(&base).unwrap();
        assert_eq!(
            packages
                .iter()
                .find(|p| p.id == "prio-pkg")
                .unwrap()
                .priority,
            42,
            "manifest priority 应投影到 ExtensionPackage"
        );
    }

    // ── minAppVersion 版本门（#1803）────────────────────────────

    #[test]
    fn compare_versions_orders_numeric_segments() {
        use std::cmp::Ordering;
        assert_eq!(compare_versions("0.4.0", "0.4.0"), Ordering::Equal);
        assert_eq!(compare_versions("9.9.9", "0.4.0"), Ordering::Greater);
        assert_eq!(compare_versions("0.3", "0.4.0"), Ordering::Less);
        assert_eq!(compare_versions("0", "0.0.0"), Ordering::Equal);
        assert_eq!(compare_versions("0.4.0.1", "0.4.0"), Ordering::Greater);
    }

    #[test]
    fn min_version_gate_only_rejects_higher_versions() {
        assert!(!min_version_too_high(""), "空串 = 无约束");
        assert!(!min_version_too_high("   "), "空白 = 无约束");
        assert!(!min_version_too_high("0.3"), "低版本应放行");
        assert!(!min_version_too_high("0.4.0"), "等于宿主版本应放行");
        assert!(!min_version_too_high("not-a-version"), "非法段按 0 处理");
        assert!(min_version_too_high("0.4.1"));
        assert!(min_version_too_high("9.9.9"));
    }

    #[test]
    fn accept_contributions_high_min_version_returns_empty_and_one_warning() {
        let mut manifest = manifest_with(
            serde_json::json!({
                "menus": [{
                    "id": "pkg-menu",
                    "group": "pane-header",
                    "label": "包命令",
                    "icon": "sparkle",
                    "action": "toggle-preview"
                }],
                "theme": {"accent": "#c2410c"},
                "snippets": [{"id": "pkg-snippet", "body": "# hi"}]
            }),
            &["menus:add", "theme:write", "snippets:add"],
        );
        manifest.min_app_version = "9.9.9".into();

        let (accepted, warnings) = accept_contributions(&manifest);

        assert_eq!(accepted, AcceptedContributions::default());
        assert_eq!(warnings.len(), 1, "只产出一条版本告警：{warnings:?}");
        assert!(warnings[0].contains("包 pkg-demo"), "got {warnings:?}");
        assert!(warnings[0].contains("最低版本 9.9.9"), "got {warnings:?}");
        assert!(
            warnings[0].contains(HOST_APP_VERSION),
            "告警应包含宿主版本：{warnings:?}"
        );
    }

    #[test]
    fn accept_contributions_equal_min_version_passes() {
        let mut manifest = manifest_with(
            serde_json::json!({
                "menus": [{
                    "id": "pkg-menu",
                    "group": "pane-header",
                    "label": "包命令",
                    "icon": "sparkle",
                    "action": "toggle-preview"
                }]
            }),
            &["menus:add"],
        );
        manifest.min_app_version = HOST_APP_VERSION.into();

        let (accepted, warnings) = accept_contributions(&manifest);

        assert!(warnings.is_empty(), "got {warnings:?}");
        assert_eq!(accepted.menus.len(), 1);
    }

    fn write_versioned_contribution_package(
        base: &Path,
        id: &str,
        contributes: serde_json::Value,
        permissions: &[&str],
        min_app_version: &str,
    ) -> PathBuf {
        let dir = base.join("extensions").join(id);
        std::fs::create_dir_all(&dir).unwrap();
        let manifest = serde_json::json!({
            "id": id,
            "name": format!("{id} 包"),
            "version": "1.0.0",
            "description": "d",
            "source": "user",
            "schemaVersion": 2,
            "kind": "config",
            "contributes": contributes,
            "permissions": permissions,
            "minAppVersion": min_app_version,
        });
        std::fs::write(
            dir.join(MANIFEST_FILE),
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();
        std::fs::write(dir.join(SKILL_FILE), "# 包\n").unwrap();
        dir
    }

    #[test]
    fn enabled_contributions_skips_high_version_package_but_merges_others() {
        let dir = temp_base("min-version-enabled");
        let base = dir.path().to_path_buf();
        let all_scopes = ["menus:add", "toolbar:add", "theme:write", "snippets:add"];
        write_versioned_contribution_package(
            &base,
            "aaa-high",
            serde_json::json!({
                "menus": [{
                    "id": "high-menu",
                    "group": "pane-header",
                    "label": "高版本菜单",
                    "icon": "sparkle",
                    "action": "toggle-preview"
                }],
                "toolbar": ["format-bold"],
                "theme": {"accent": "#7c3aed"},
                "snippets": [{"id": "high-snippet", "body": "# high"}]
            }),
            &all_scopes,
            "9.9.9",
        );
        write_versioned_contribution_package(
            &base,
            "zzz-ok",
            serde_json::json!({
                "menus": [{
                    "id": "ok-menu",
                    "group": "pane-header",
                    "label": "正常菜单",
                    "icon": "sparkle",
                    "action": "toggle-preview"
                }],
                "toolbar": ["format-italic"],
                "theme": {"accent": "#0f766e"},
                "snippets": [{"id": "ok-snippet", "body": "# ok"}]
            }),
            &all_scopes,
            HOST_APP_VERSION,
        );

        let (merged, warnings) = enabled_contributions(&base);

        assert!(merged
            .menus
            .iter()
            .all(|m| m.get("id").and_then(|v| v.as_str()) != Some("high-menu")));
        assert!(merged
            .menus
            .iter()
            .any(|m| m.get("id").and_then(|v| v.as_str()) == Some("ok-menu")));
        assert_eq!(merged.toolbar, vec!["format-italic".to_string()]);
        assert_eq!(
            merged.theme.get("--app-accent").map(String::as_str),
            Some("#0f766e")
        );
        assert!(merged.snippets.iter().all(|s| s.id != "high-snippet"));
        assert!(merged.snippets.iter().any(|s| s.id == "ok-snippet"));
        assert_eq!(warnings.len(), 1, "只有高版本包告警：{warnings:?}");
        assert!(warnings[0].starts_with("aaa-high"), "got {warnings:?}");
        assert!(warnings[0].contains("9.9.9"), "got {warnings:?}");
        assert!(warnings[0].contains(HOST_APP_VERSION), "got {warnings:?}");
    }

    #[test]
    fn import_projects_min_app_version_and_version_warning() {
        let dir = temp_base("min-version-import");
        let base = dir.path().to_path_buf();
        let src = write_versioned_contribution_package(
            &base,
            "imp-high",
            serde_json::json!({"menus": [{
                "id": "imp-menu",
                "group": "pane-header",
                "label": "导入菜单",
                "icon": "sparkle",
                "action": "toggle-preview"
            }]}),
            &["menus:add"],
            "9.9.9",
        );

        let package = import_extension_package_at(&base, src.to_str().unwrap());
        assert!(package.is_err(), "minAppVersion 高于宿主版本应拒收");
    }

    #[test]
    fn listed_builtins_have_no_min_version_constraint() {
        let dir = temp_base("min-version-builtins");
        let base = dir.path().to_path_buf();
        let packages = list_extension_packages_at(&base).unwrap();
        assert!(packages
            .iter()
            .filter(|p| p.source == "builtin")
            .all(|p| p.min_app_version.is_empty()));
    }

    // ── contributes（#1801）─────────────────────────────────────

    fn manifest_with(contributes: serde_json::Value, permissions: &[&str]) -> ExtensionManifest {
        ExtensionManifest {
            id: "pkg-demo".into(),
            name: "贡献包".into(),
            version: "1.0.0".into(),
            description: "d".into(),
            source: "user".into(),
            schema_version: 2,
            kind: "config".into(),
            contributes,
            permissions: permissions.iter().map(|s| s.to_string()).collect(),
            min_app_version: String::new(),
            execution: None,
            skills: Vec::new(),
            commands: Vec::new(),
            priority: 0,
        }
    }

    fn write_contribution_package(
        base: &Path,
        id: &str,
        contributes: serde_json::Value,
        permissions: &[&str],
        disabled: bool,
    ) -> PathBuf {
        write_contribution_package_with_priority(base, id, contributes, permissions, disabled, 0)
    }

    fn write_contribution_package_with_priority(
        base: &Path,
        id: &str,
        contributes: serde_json::Value,
        permissions: &[&str],
        disabled: bool,
        priority: i64,
    ) -> PathBuf {
        let dir = base.join("extensions").join(id);
        std::fs::create_dir_all(&dir).unwrap();
        let manifest = serde_json::json!({
            "id": id,
            "name": format!("{id} 包"),
            "version": "1.0.0",
            "description": "d",
            "source": "user",
            "schemaVersion": 2,
            "kind": "config",
            "contributes": contributes,
            "permissions": permissions,
            "priority": priority,
        });
        std::fs::write(
            dir.join(MANIFEST_FILE),
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();
        std::fs::write(dir.join(SKILL_FILE), "# 包\n").unwrap();
        if disabled {
            std::fs::write(dir.join(DISABLED_MARKER), b"").unwrap();
        }
        dir
    }

    #[test]
    fn accept_contributions_accepts_four_categories_with_scopes() {
        let manifest = manifest_with(
            serde_json::json!({
                "menus": [{
                    "id": "pkg-menu",
                    "group": "pane-header",
                    "label": "包命令",
                    "icon": "sparkle",
                    "action": "toggle-preview"
                }],
                "toolbar": ["format-bold"],
                "theme": {"accent": "#c2410c"},
                "snippets": [{
                    "id": "pkg-snippet",
                    "label": "包片段",
                    "keywords": ["pkg"],
                    "body": "# hi"
                }]
            }),
            &["menus:add", "toolbar:add", "theme:write", "snippets:add"],
        );

        let (accepted, warnings) = accept_contributions(&manifest);

        assert!(warnings.is_empty(), "got {warnings:?}");
        assert_eq!(accepted.menus.len(), 1);
        assert_eq!(accepted.menus[0]["order"], serde_json::json!(900));
        assert_eq!(accepted.menus[0]["enabled"], serde_json::json!(true));
        assert_eq!(
            accepted.menus[0]["action"],
            serde_json::json!("toggle-preview")
        );
        assert_eq!(accepted.toolbar, vec!["format-bold".to_string()]);
        assert_eq!(
            accepted.theme.get("--app-accent").map(String::as_str),
            Some("#c2410c")
        );
        assert_eq!(accepted.snippets.len(), 1);
        assert_eq!(accepted.snippets[0].id, "pkg-snippet");
        assert_eq!(accepted.snippets[0].label, "包片段");
        assert_eq!(accepted.snippets[0].keywords, vec!["pkg".to_string()]);
        assert_eq!(accepted.snippets[0].body, "# hi");
    }

    #[test]
    fn accept_contributions_accepts_three_new_categories_with_scopes() {
        let manifest = manifest_with(
            serde_json::json!({
                "effects": [{"id": "pkg-glow", "primitive": "glow",
                             "params": {"color": "#c2410c"}}],
                "assets": [{"id": "pkg-bg", "path": "assets/bg.png", "kind": "image"}],
                "content": [{"id": "pkg-riddle", "type": "riddle",
                             "payload": {"question": "？", "answer": "月"}}]
            }),
            &["effect:apply", "asset:read", "content:read"],
        );

        let (accepted, warnings) = accept_contributions(&manifest);

        assert!(warnings.is_empty(), "got {warnings:?}");
        assert_eq!(accepted.effects.len(), 1);
        assert_eq!(accepted.effects[0]["id"], serde_json::json!("pkg-glow"));
        assert_eq!(accepted.effects[0]["primitive"], serde_json::json!("glow"));
        assert_eq!(accepted.assets.len(), 1);
        assert_eq!(
            accepted.assets[0]["path"],
            serde_json::json!("assets/bg.png")
        );
        assert_eq!(accepted.content.len(), 1);
        assert_eq!(accepted.content[0]["type"], serde_json::json!("riddle"));
    }

    #[test]
    fn accept_contributions_rejects_invalid_content_entry_with_warning() {
        let manifest = manifest_with(
            serde_json::json!({
                "content": [
                    {"id": "ok-riddle", "type": "riddle",
                     "payload": {"question": "？", "answer": "月"}},
                    {"id": "bad-type", "type": "widget", "payload": {"text": "正文"}},
                    {"id": "bad-shell", "type": "poem", "payload": {"text": "<b></b>"}}
                ]
            }),
            &["content:read"],
        );

        let (accepted, warnings) = accept_contributions(&manifest);

        assert_eq!(accepted.content.len(), 1);
        assert_eq!(accepted.content[0]["id"], serde_json::json!("ok-riddle"));
        assert_eq!(warnings.len(), 1, "拒收聚合成一条：{warnings:?}");
        assert!(
            warnings[0].contains("2 项被拒") && warnings[0].contains("bad-type"),
            "got {warnings:?}"
        );
    }

    #[test]
    fn accept_contributions_missing_scope_skips_new_category_with_one_warning() {
        let manifest = manifest_with(
            serde_json::json!({
                "effects": [{"id": "pkg-glow", "primitive": "glow", "params": {}}]
            }),
            &[],
        );

        let (accepted, warnings) = accept_contributions(&manifest);

        assert!(accepted.effects.is_empty());
        assert_eq!(warnings.len(), 1, "每个非空类别一条告警：{warnings:?}");
        assert!(warnings[0].contains("pkg-demo"), "got {warnings:?}");
        assert!(warnings[0].contains("effect:apply"), "got {warnings:?}");
        assert!(warnings[0].contains("effects"), "got {warnings:?}");
    }

    #[test]
    fn manifest_issues_reports_missing_scope_for_new_categories() {
        let manifest = manifest_with(
            serde_json::json!({
                "effects": [{"id": "pkg-glow", "primitive": "glow", "params": {}}]
            }),
            &[],
        );

        let issues = manifest_issues(&manifest);

        assert!(issues
            .iter()
            .any(|i| i.path == "permissions" && i.message.contains("effect:apply")));
    }

    #[test]
    fn manifest_issues_rejects_non_array_new_categories() {
        let manifest = manifest_with(
            serde_json::json!({"assets": {"id": "pkg-bg"}}),
            &["asset:read"],
        );

        let issues = manifest_issues(&manifest);

        assert!(issues
            .iter()
            .any(|i| i.path == "contributes.assets" && i.message.contains("必须是数组")));
    }

    #[test]
    fn kind_effect_package_imports_and_lists() {
        let dir = temp_base("kind-effect");
        let base = dir.path().to_path_buf();
        let src = base.join("incoming");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(
            src.join(MANIFEST_FILE),
            serde_json::json!({
                "id": "festival-glow",
                "name": "节日光晕",
                "version": "1.0.0",
                "description": "d",
                "source": "user",
                "kind": "effect",
                "contributes": {"effects": [
                    {"id": "pkg-glow", "primitive": "glow", "params": {"color": "#c2410c"}}
                ]},
                "permissions": ["effect:apply"],
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(src.join(SKILL_FILE), "# 节日光晕\n").unwrap();

        let package = import_extension_package_at(&base, src.to_str().unwrap()).unwrap();

        assert_eq!(package.kind, "effect");
        assert!(package.warnings.is_empty(), "got {:?}", package.warnings);

        let packages = list_extension_packages_at(&base).unwrap();
        assert!(packages.iter().any(|p| p.id == "festival-glow"));
    }

    #[test]
    fn effect_package_effects_reach_enabled_contributions_and_survive_uninstall() {
        let dir = temp_base("effect-lifecycle");
        let base = dir.path().to_path_buf();
        let src = base.join("incoming");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(
            src.join(MANIFEST_FILE),
            serde_json::json!({
                "id": "festival-glow",
                "name": "节日光晕",
                "version": "1.0.0",
                "description": "d",
                "source": "user",
                "kind": "effect",
                "contributes": {"effects": [
                    {"id": "pkg-glow", "primitive": "glow", "params": {"color": "#c2410c"}}
                ]},
                "permissions": ["effect:apply"],
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(src.join(SKILL_FILE), "# 节日光晕\n").unwrap();

        import_extension_package_at(&base, src.to_str().unwrap()).unwrap();

        let (merged, warnings) = enabled_contributions(&base);
        assert!(warnings.is_empty(), "got {warnings:?}");
        assert_eq!(merged.effects.len(), 1, "效果应进入宿主解释集合");
        assert_eq!(merged.effects[0]["id"], serde_json::json!("pkg-glow"));
        assert_eq!(merged.effects[0]["primitive"], serde_json::json!("glow"));

        remove_extension_package_at(&base, "festival-glow").unwrap();

        let (after, _) = enabled_contributions(&base);
        assert!(
            after.effects.is_empty(),
            "卸载后效果应消失（热应用由 extensions-changed 驱动）"
        );
    }

    #[test]
    fn effect_package_rejects_css_entry_with_aggregated_warning() {
        let dir = temp_base("effect-css-reject");
        let base = dir.path().to_path_buf();
        let src = base.join("incoming");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(
            src.join(MANIFEST_FILE),
            serde_json::json!({
                "id": "festival-glow",
                "name": "节日光晕",
                "version": "1.0.0",
                "description": "d",
                "source": "user",
                "kind": "effect",
                "contributes": {"effects": [
                    {"id": "ok-glow", "primitive": "glow", "params": {"color": "#c2410c"}},
                    {"id": "bad-css", "primitive": "glow", "params": {},
                     "css": "body{color:red}"}
                ]},
                "permissions": ["effect:apply"],
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(src.join(SKILL_FILE), "# 节日光晕\n").unwrap();

        let package = import_extension_package_at(&base, src.to_str().unwrap()).unwrap();

        assert_eq!(
            package.warnings.len(),
            1,
            "拒收聚合成一条：{:?}",
            package.warnings
        );
        assert!(
            package.warnings[0].contains("bad-css") && package.warnings[0].contains("css"),
            "got {:?}",
            package.warnings
        );

        let (merged, _) = enabled_contributions(&base);
        assert_eq!(merged.effects.len(), 1, "合法项仍生效");
        assert_eq!(merged.effects[0]["id"], serde_json::json!("ok-glow"));
        assert!(
            !merged.effects.iter().any(|e| e.get("css").is_some()),
            "不得透传任意 CSS"
        );
    }

    #[test]
    fn kind_widget_package_is_rejected_with_closed_set_message() {
        let manifest = v2_manifest("widget", 2);
        let err = validate_manifest(&manifest).expect_err("未知 kind 应被拒绝");
        match err {
            AppError::Validation { message, .. } => {
                assert!(message.contains("widget"), "got {message}");
                assert!(message.contains("effect|asset|content"), "got {message}");
            }
            other => panic!("应为 Validation， got {other:?}"),
        }
    }

    #[test]
    fn manifest_json_schema_kind_enum_has_seven_kinds() {
        let schema = manifest_json_schema();
        let values: Vec<&str> = schema
            .get("properties")
            .and_then(|p| p.get("kind"))
            .and_then(|k| k.get("enum"))
            .and_then(|e| e.as_array())
            .expect("kind enum 应存在")
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert_eq!(
            values,
            vec!["config", "registry", "skill", "theme", "effect", "asset", "content"],
            "kind enum 应为七类闭集"
        );
    }

    #[test]
    fn old_theme_package_behavior_unchanged_with_new_kinds() {
        let dir = temp_base("kind-theme-unchanged");
        let base = dir.path().to_path_buf();
        write_theme_package(&base, "user-theme", "用户主题");

        let packages = list_extension_packages_at(&base).unwrap();
        let theme = packages.iter().find(|p| p.id == "user-theme").unwrap();

        assert_eq!(theme.kind, "theme");
        assert!(theme.enabled);
        assert!(theme.warnings.is_empty(), "got {:?}", theme.warnings);

        let (tokens, warnings) = active_theme_tokens_at(&base, Some("user-theme"));
        assert!(warnings.is_empty(), "got {warnings:?}");
        assert_eq!(tokens.get("--app-bg").map(String::as_str), Some("#101010"));
        assert_eq!(
            tokens.get("--app-text").map(String::as_str),
            Some("#f0f0f0")
        );
    }

    // ── execution 推导（EXT-V2-1 / 设计 D7）─────────────────────

    #[test]
    fn derive_execution_is_declarative_for_all_contribution_shapes() {
        // 四类贡献任一非空，以及空对象，都推导为纯声明档。
        let four = serde_json::json!({
            "menus": [{"id": "m", "group": "pane-header", "label": "x",
                       "icon": "sparkle", "action": "toggle-preview"}],
            "toolbar": ["format-bold"],
            "theme": {"accent": "#c2410c"},
            "snippets": [{"id": "s", "body": "# hi"}]
        });
        assert_eq!(derive_execution_parts(&four, &[]), "declarative");
        assert_eq!(
            derive_execution_parts(&serde_json::json!({}), &[]),
            "declarative"
        );
        assert_eq!(
            derive_execution_parts(&serde_json::json!({"menus": []}), &[]),
            "declarative"
        );
    }

    #[test]
    fn package_execution_is_derived_from_contributes_not_manifest_self_report() {
        // manifest 自报 code，但 contributes 只有声明档 → 宿主推导覆盖为 declarative。
        let mut manifest = manifest_with(
            serde_json::json!({"toolbar": ["format-bold"]}),
            &["toolbar:add"],
        );
        manifest.execution = Some("code".into());
        let package = to_package(
            manifest,
            Path::new("/nonexistent"),
            String::new(),
            &HashMap::new(),
            Vec::new(),
        );
        assert_eq!(package.execution, "declarative");

        // 空 contributes 的包同样推导为 declarative。
        let empty = manifest_with(serde_json::json!({}), &[]);
        let package = to_package(
            empty,
            Path::new("/nonexistent"),
            String::new(),
            &HashMap::new(),
            Vec::new(),
        );
        assert_eq!(package.execution, "declarative");
    }

    #[test]
    fn builtin_and_generated_packages_are_declarative() {
        assert!(builtin_packages()
            .iter()
            .all(|p| p.execution == "declarative"));
    }

    // ── E2 预留空槽与未知字段告警（#2562 / 设计 D8）──────────────

    fn write_manifest_package(base: &Path, id: &str, manifest: serde_json::Value) -> PathBuf {
        let dir = base.join("extensions").join(id);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join(MANIFEST_FILE),
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();
        std::fs::write(dir.join(SKILL_FILE), "# 包\n").unwrap();
        dir
    }

    #[test]
    fn v3_预留空槽非空被拒收() {
        let mut manifest = v2_manifest("skill", 3);
        manifest.skills = vec![serde_json::json!({"name": "x"})];
        let err = validate_manifest(&manifest).expect_err("v3 skills 非空应被拒收");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");

        let mut manifest = v2_manifest("skill", 3);
        manifest.commands = vec![serde_json::json!({"id": "y"})];
        let err = validate_manifest(&manifest).expect_err("v3 commands 非空应被拒收");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn v3_预留空槽空数组合法() {
        let mut manifest = v2_manifest("skill", 3);
        manifest.skills = Vec::new();
        manifest.commands = Vec::new();
        validate_manifest(&manifest).expect("v3 空数组合法");
    }

    #[test]
    fn v3_正式解析新字段() {
        let manifest: ExtensionManifest = serde_json::from_str(
            r#"{"id":"v3-ext","name":"v3 扩展","version":"3.0.0","description":"d","source":"user","schemaVersion":3,"execution":"declarative","skills":[],"commands":[]}"#,
        )
        .expect("v3 manifest 应可解析");
        assert_eq!(manifest.schema_version, 3);
        assert_eq!(manifest.execution.as_deref(), Some("declarative"));
        assert!(manifest.skills.is_empty());
        assert!(manifest.commands.is_empty());
        validate_manifest(&manifest).expect("v3 空槽应通过校验");
    }

    #[test]
    fn 旧包携带execution_告警忽略不拒绝() {
        let dir = temp_base("legacy-exec");
        let base = dir.path().to_path_buf();
        let pkg = write_manifest_package(
            &base,
            "legacy-ext",
            serde_json::json!({
                "id": "legacy-ext",
                "name": "旧包",
                "version": "1.0.0",
                "description": "d",
                "source": "user",
                "schemaVersion": 1,
                "execution": "code"
            }),
        );

        let (manifest, _, warnings) = read_package_dir(&pkg).expect("旧包应可读");
        assert!(manifest.execution.is_none(), "旧版本 execution 应被忽略");
        assert_eq!(warnings.len(), 1, "应有一条未知字段告警：{warnings:?}");
        assert!(warnings[0].contains("legacy-ext"), "got {warnings:?}");
        assert!(warnings[0].contains("execution"), "got {warnings:?}");
        assert!(warnings[0].contains("schemaVersion<3"), "got {warnings:?}");

        // 列表路径：包正常列出，告警进入 warnings。
        let packages = list_extension_packages_at(&base).unwrap();
        let pkg = packages.iter().find(|p| p.id == "legacy-ext").unwrap();
        assert!(pkg.warnings.iter().any(|w| w.contains("execution")));
        // 宿主推导的 execution 仍生效（declarative）。
        assert_eq!(pkg.execution, "declarative");
    }

    #[test]
    fn 旧包携带skills与commands_告警忽略不拒绝() {
        let dir = temp_base("legacy-slots");
        let base = dir.path().to_path_buf();
        let pkg = write_manifest_package(
            &base,
            "legacy-slots",
            serde_json::json!({
                "id": "legacy-slots",
                "name": "旧槽包",
                "version": "1.0.0",
                "description": "d",
                "source": "user",
                "schemaVersion": 2,
                "skills": [{"name": "x"}],
                "commands": [{"id": "y"}]
            }),
        );

        let (manifest, _, warnings) = read_package_dir(&pkg).expect("旧包应可读");
        assert!(manifest.skills.is_empty(), "旧版本 skills 应被清空");
        assert!(manifest.commands.is_empty(), "旧版本 commands 应被清空");
        assert_eq!(warnings.len(), 1, "聚合成一条告警：{warnings:?}");
        assert!(warnings[0].contains("skills"), "got {warnings:?}");
        assert!(warnings[0].contains("commands"), "got {warnings:?}");
    }

    #[test]
    fn v1_包携带execution与skills与commands_清空并聚合未知字段告警() {
        let dir = temp_base("legacy-v1-all");
        let base = dir.path().to_path_buf();
        let pkg = write_manifest_package(
            &base,
            "legacy-v1-all",
            serde_json::json!({
                "id": "legacy-v1-all",
                "name": "v1 未知字段包",
                "version": "1.0.0",
                "description": "d",
                "source": "user",
                "schemaVersion": 1,
                "execution": "code",
                "skills": [{"name": "x"}],
                "commands": [{"id": "y"}]
            }),
        );

        let (manifest, _, warnings) = read_package_dir(&pkg).expect("v1 包应可读");
        assert!(manifest.execution.is_none(), "v1 execution 应被清空");
        assert!(manifest.skills.is_empty(), "v1 skills 应被清空");
        assert!(manifest.commands.is_empty(), "v1 commands 应被清空");
        assert_eq!(warnings.len(), 1, "聚合成一条告警：{warnings:?}");
        assert!(warnings[0].contains("未知字段"), "got {warnings:?}");
        for key in ["execution", "skills", "commands"] {
            assert!(warnings[0].contains(key), "缺少 {key}：{warnings:?}");
        }
    }

    #[test]
    fn 旧包无新字段_无告警() {
        let dir = temp_base("legacy-clean");
        let base = dir.path().to_path_buf();
        let pkg = write_manifest_package(
            &base,
            "legacy-clean",
            serde_json::json!({
                "id": "legacy-clean",
                "name": "干净旧包",
                "version": "1.0.0",
                "description": "d",
                "source": "user",
                "schemaVersion": 1
            }),
        );
        let (_, _, warnings) = read_package_dir(&pkg).expect("旧包应可读");
        assert!(warnings.is_empty(), "无新字段不应有告警：{warnings:?}");
    }

    #[test]
    fn v4_schema_接受且commands与skills不再当空槽() {
        let manifest = v2_manifest("skill", 4);
        validate_manifest(&manifest).expect("v4 空槽应通过校验");

        // D1：v4 起 commands/skills 正式解析（校验归票 1.3），不再是「预留空槽」。
        let mut manifest = v2_manifest("skill", 4);
        manifest.skills = vec![serde_json::json!({"name": "x"})];
        manifest.commands = vec![v4_command_entry("plugin:v2-ext:y", "host")];
        validate_manifest(&manifest).expect("v4 携带合法 commands/skills 应被接受");
    }

    #[test]
    fn v4_manifest_json_schema_enum_含4() {
        let schema = manifest_json_schema();
        let values: Vec<u64> = schema
            .get("properties")
            .and_then(|p| p.get("schemaVersion"))
            .and_then(|k| k.get("enum"))
            .and_then(|e| e.as_array())
            .expect("schemaVersion enum 应存在")
            .iter()
            .filter_map(|v| v.as_u64())
            .collect();
        assert_eq!(values, vec![1, 2, 3, 4], "schemaVersion enum 应为 1|2|3|4");
    }

    #[test]
    fn v4_包被接受且不当高版本跳过() {
        // 设计 D1 / A-1.4：v4 在支持它的宿主下正常接受（不崩溃、不半装）。
        let dir = temp_base("v4-accepted");
        let base = dir.path().to_path_buf();
        let pkg = write_manifest_package(
            &base,
            "v4-ext",
            serde_json::json!({
                "id": "v4-ext",
                "name": "v4 包",
                "version": "4.0.0",
                "description": "d",
                "source": "user",
                "schemaVersion": 4,
                "kind": "skill",
                "skills": [],
                "commands": []
            }),
        );
        let packages = list_extension_packages_at(&base).unwrap();
        let listed = packages
            .iter()
            .find(|p| p.id == "v4-ext")
            .expect("v4 包应列出");
        assert!(
            !listed
                .warnings
                .iter()
                .any(|w| w.contains("跳过贡献但保留包")),
            "v4 包不应被当高版本跳过：{:?}",
            listed.warnings
        );
        assert!(pkg.join(MANIFEST_FILE).is_file());
    }

    #[test]
    fn 高于宿主的schema版本仍走跳过贡献保留包() {
        // A-1.4 的降级语义：>MAX（当前 4）的包跳过贡献但保留，不崩溃。
        let _guard = MIGRATION_TEST_LOCK.lock().unwrap();
        let base = import_source_base("above_max_ext");
        let inbox = setup_inbox("above_max_ext");
        inject_inbox(&inbox);
        let manifest = serde_json::json!({"schemaVersion": 1, "hostVersion": "0.4.0"});
        let files: Vec<(&str, &[u8])> = vec![
            (
                "extensions/future-ext/manifest.json",
                r#"{"id":"future-ext","name":"未来扩展","version":"1.0.0","description":"d","source":"user","schemaVersion":9}"#
                    .as_bytes(),
            ),
            (
                "extensions/future-ext/SKILL.md",
                "# 未来扩展\n".as_bytes(),
            ),
        ];
        let zip_path = base.join("pkg.zip");
        write_migration_zip_at(&zip_path, &manifest, &files);

        let report = import_migration_package_at(&base, &zip_path).unwrap();
        assert!(
            base.join("extensions/future-ext/manifest.json").is_file(),
            "高 schemaVersion 扩展应保留"
        );
        assert!(
            report
                .warnings
                .iter()
                .any(|w| w.contains("future-ext") && w.contains("跳过贡献但保留包")),
            "应有扩展版本告警：{:?}",
            report.warnings
        );
        assert!(report.skipped.iter().any(|p| p == "extensions/future-ext"));

        let _ = std::fs::remove_dir_all(inbox);
    }

    #[test]
    fn v3_包带execution正常解析不被当未知字段() {
        let dir = temp_base("v3-exec");
        let base = dir.path().to_path_buf();
        let pkg = write_manifest_package(
            &base,
            "v3-ext",
            serde_json::json!({
                "id": "v3-ext",
                "name": "v3 包",
                "version": "3.0.0",
                "description": "d",
                "source": "user",
                "schemaVersion": 3,
                "execution": "declarative",
                "skills": [],
                "commands": []
            }),
        );
        let (manifest, _, warnings) = read_package_dir(&pkg).expect("v3 包应可读");
        assert_eq!(manifest.execution.as_deref(), Some("declarative"));
        assert!(warnings.is_empty(), "v3 不应产生未知字段告警：{warnings:?}");
    }

    #[test]
    fn 预留空槽非空_validate路径拒收() {
        let dir = temp_base("v3-nonempty");
        let base = dir.path().to_path_buf();
        let pkg = write_manifest_package(
            &base,
            "v3-bad",
            serde_json::json!({
                "id": "v3-bad",
                "name": "非空槽包",
                "version": "3.0.0",
                "description": "d",
                "source": "user",
                "schemaVersion": 3,
                "skills": [{"name": "x"}]
            }),
        );
        let result = validate_extension_package_at(pkg.to_str().unwrap()).unwrap();
        assert!(!result.ok, "v3 非空 skills 应被拒收");
        let paths: Vec<&str> = result.errors.iter().map(|e| e.path.as_str()).collect();
        assert!(paths.contains(&"skills"), "got {paths:?}");
        assert!(
            result.errors.iter().any(|e| e.message.contains("预留空槽")),
            "got {:?}",
            result.errors
        );
    }

    #[test]
    fn 预留空槽非空_导入路径拒收() {
        let dir = temp_base("v3-nonempty-import");
        let base = dir.path().to_path_buf();
        let pkg = write_manifest_package(
            &base,
            "v3-bad",
            serde_json::json!({
                "id": "v3-bad",
                "name": "非空槽包",
                "version": "3.0.0",
                "description": "d",
                "source": "user",
                "schemaVersion": 3,
                "commands": [{"id": "y"}]
            }),
        );
        let err = import_extension_package_at(&base, pkg.to_str().unwrap())
            .expect_err("v3 非空 commands 导入应被拒收");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    // ── 票 1.3：v4 插件命令槽（A-1.2 / A-1.3 / A-1.4 / A-2.1 / A-2.2 / A-2.8）──

    fn v4_command_entry(id: &str, execution: &str) -> serde_json::Value {
        let mut entry = serde_json::json!({
            "id": id,
            "title": "演示命令",
            "contexts": ["always"],
            "execution": execution,
            "surfaces": ["palette"]
        });
        // P1 / D3：host 型必须引用命令目录里的宿主命令 id。
        if execution == "host" {
            entry["hostCommand"] = serde_json::json!("open-settings");
        }
        entry
    }

    fn write_v4_package(
        base: &Path,
        id: &str,
        commands: serde_json::Value,
        skills: serde_json::Value,
        permissions: &[&str],
    ) -> PathBuf {
        let dir = base.join("extensions").join(id);
        std::fs::create_dir_all(&dir).unwrap();
        let manifest = serde_json::json!({
            "id": id,
            "name": format!("{id} 包"),
            "version": "4.0.0",
            "description": "d",
            "source": "user",
            "schemaVersion": 4,
            "kind": "skill",
            "contributes": {},
            "permissions": permissions,
            "commands": commands,
            "skills": skills,
        });
        std::fs::write(
            dir.join(MANIFEST_FILE),
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();
        std::fs::write(dir.join(SKILL_FILE), "# 包\n").unwrap();
        dir
    }

    // ── 票 2.2：skills[] 投影（A-4.1 / A-4.4 / A-4.5）──────────────────────

    fn write_v4_skill_package(
        base: &Path,
        id: &str,
        name: &str,
        skills: serde_json::Value,
        permissions: &[&str],
        skill_text: &str,
    ) -> PathBuf {
        let dir = base.join("extensions").join(id);
        std::fs::create_dir_all(&dir).unwrap();
        let manifest = serde_json::json!({
            "id": id,
            "name": name,
            "version": "4.0.0",
            "description": "d",
            "source": "user",
            "schemaVersion": 4,
            "kind": "skill",
            "contributes": {},
            "permissions": permissions,
            "commands": [],
            "skills": skills,
        });
        std::fs::write(
            dir.join(MANIFEST_FILE),
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();
        std::fs::write(dir.join(SKILL_FILE), skill_text).unwrap();
        std::fs::write(dir.join(VERIFIED_SOURCE_MARKER), "user").unwrap();
        dir
    }

    #[test]
    fn v4_skills_投影进包与快照且含截断文本与权限() {
        let dir = temp_base("v4-skill-project");
        let base = dir.path().to_path_buf();
        let long = "字".repeat(MAX_SKILL_CONTEXT_CHARS + 200);
        write_v4_skill_package(
            &base,
            "demo-pack",
            "演示包",
            serde_json::json!([{
                "name": "演示技能",
                "description": "技能描述",
                "triggers": ["演示", "demo"]
            }]),
            &["commands:declare", "doc:write"],
            &long,
        );

        let packages = list_extension_packages_at(&base).unwrap();
        let listed = packages.iter().find(|p| p.id == "demo-pack").unwrap();
        assert_eq!(listed.skills.len(), 1, "应投影 1 条技能");
        let skill = &listed.skills[0];
        assert_eq!(skill.name, "演示技能");
        assert_eq!(skill.description.as_deref(), Some("技能描述"));
        assert_eq!(skill.triggers, vec!["演示", "demo"]);
        assert_eq!(skill.plugin_id, "demo-pack");
        assert_eq!(skill.plugin_name, "演示包");
        assert_eq!(skill.permissions, vec!["commands:declare", "doc:write"]);
        assert_eq!(
            skill.skill_text.chars().count(),
            MAX_SKILL_CONTEXT_CHARS + "…（已截断）".chars().count(),
            "技能全文应按 8000 上限截断"
        );

        let snapshot = crate::extensions::scan_extensions(&base);
        assert_eq!(snapshot.skills.len(), 1, "快照应含 1 条技能");
        assert_eq!(snapshot.skills[0].name, "演示技能");
    }

    #[test]
    fn v4_skills_缺commands_declare_scope整槽拒收() {
        let dir = temp_base("v4-skill-scope");
        let base = dir.path().to_path_buf();
        write_v4_skill_package(
            &base,
            "demo-pack",
            "演示包",
            serde_json::json!([{"name": "演示技能"}]),
            &[],
            "# 包\n",
        );
        let packages = list_extension_packages_at(&base).unwrap();
        let listed = packages.iter().find(|p| p.id == "demo-pack").unwrap();
        assert!(listed.skills.is_empty(), "缺 scope 不应投影技能");
        assert!(
            listed
                .warnings
                .iter()
                .any(|w| w.contains("commands:declare") && w.contains("skills")),
            "应告警 skills 槽被跳过：{:?}",
            listed.warnings
        );
    }

    #[test]
    fn v4_skills_停用后快照不含该技能() {
        let dir = temp_base("v4-skill-disabled");
        let base = dir.path().to_path_buf();
        write_v4_skill_package(
            &base,
            "demo-pack",
            "演示包",
            serde_json::json!([{"name": "演示技能"}]),
            &["commands:declare"],
            "# 包\n",
        );
        assert_eq!(crate::extensions::scan_extensions(&base).skills.len(), 1);
        set_extension_package_enabled_at(&base, "demo-pack", false).unwrap();
        assert!(
            crate::extensions::scan_extensions(&base).skills.is_empty(),
            "停用后快照不应含该技能"
        );
        set_extension_package_enabled_at(&base, "demo-pack", true).unwrap();
        assert_eq!(crate::extensions::scan_extensions(&base).skills.len(), 1);
    }

    #[test]
    fn v4_skills_无skills槽不产生条目且不破坏注入() {
        let dir = temp_base("v4-skill-empty");
        let base = dir.path().to_path_buf();
        write_v4_skill_package(
            &base,
            "demo-pack",
            "演示包",
            serde_json::json!([]),
            &["commands:declare"],
            "# 包\n",
        );
        let packages = list_extension_packages_at(&base).unwrap();
        assert!(packages
            .iter()
            .find(|p| p.id == "demo-pack")
            .unwrap()
            .skills
            .is_empty());
        assert!(
            crate::extensions::scan_extensions(&base).skills.is_empty(),
            "无 skills 槽快照应为空"
        );
        // 注入门不变：kind=skill 仍注入背景。
        assert!(
            enabled_skill_context_at(&base).unwrap().contains("演示包"),
            "注入门不应被技能投影影响"
        );
    }

    #[test]
    fn v4_skills_注入清单不变() {
        let dir = temp_base("v4-skill-summary");
        let base = dir.path().to_path_buf();
        write_v4_skill_package(
            &base,
            "demo-pack",
            "演示包",
            serde_json::json!([{"name": "演示技能"}]),
            &["commands:declare"],
            "# 包\n",
        );
        let rows = skill_injection_summary_at(&base).unwrap();
        let row = rows.iter().find(|r| r.id == "demo-pack").unwrap();
        assert!(row.injected, "kind=skill 仍应注入：{:?}", row);
        assert_eq!(row.reason, "已注入");
    }

    // ── 票 2.1：contributes.slash 贡献点（A-3.1 / A-3.3 / A-3.4 / A-1.6）─────

    fn v4_slash_entry(id: &str, execution: &str) -> serde_json::Value {
        let mut entry = serde_json::json!({
            "id": id,
            "title": "演示斜杠项",
            "contexts": ["always"],
            "execution": execution,
        });
        if execution == "host" {
            entry["hostCommand"] = serde_json::json!("open-settings");
        }
        entry
    }

    fn write_v4_package_with_contributes(
        base: &Path,
        id: &str,
        contributes: serde_json::Value,
        permissions: &[&str],
        priority: i64,
    ) -> PathBuf {
        let dir = base.join("extensions").join(id);
        std::fs::create_dir_all(&dir).unwrap();
        let manifest = serde_json::json!({
            "id": id,
            "name": format!("{id} 包"),
            "version": "4.0.0",
            "description": "d",
            "source": "user",
            "schemaVersion": 4,
            "kind": "skill",
            "contributes": contributes,
            "permissions": permissions,
            "commands": [],
            "skills": [],
            "priority": priority,
        });
        std::fs::write(
            dir.join(MANIFEST_FILE),
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();
        std::fs::write(dir.join(SKILL_FILE), "# 包\n").unwrap();
        dir
    }

    fn read_manifest(dir: &Path) -> ExtensionManifest {
        let raw = std::fs::read_to_string(dir.join(MANIFEST_FILE)).unwrap();
        serde_json::from_str(&raw).unwrap()
    }

    #[test]
    fn v4_slash_合法条目投影进快照() {
        // A-3.1：装含 slash 贡献的 v4 包 → 快照 slash 段含其条目（带插件名）。
        let dir = temp_base("v4-slash-ok");
        let base = dir.path().to_path_buf();
        write_v4_package_with_contributes(
            &base,
            "demo-pack",
            serde_json::json!({
                "slash": [v4_slash_entry("plugin:demo-pack:open-panel", "host")]
            }),
            &["slash:add"],
            0,
        );
        let snapshot = crate::extensions::scan_extensions(&base);
        let projected = snapshot
            .slash
            .iter()
            .find(|entry| entry.id == "plugin:demo-pack:open-panel")
            .expect("slash 条目应投影");
        assert_eq!(projected.plugin_id, "demo-pack");
        assert_eq!(projected.execution, "host");
        assert_eq!(projected.host_command.as_deref(), Some("open-settings"));
    }

    #[test]
    fn v4_slash_缺scope整槽拒收且包仍列出() {
        // A-1.6：缺 slash:add → 整槽拒收 + 聚合告警，包仍列出。
        let dir = temp_base("v4-slash-noscope");
        let base = dir.path().to_path_buf();
        let pkg_dir = write_v4_package_with_contributes(
            &base,
            "demo-pack",
            serde_json::json!({
                "slash": [v4_slash_entry("plugin:demo-pack:open-panel", "host")]
            }),
            &[],
            0,
        );
        let manifest = read_manifest(&pkg_dir);
        assert!(
            validate_manifest(&manifest).is_ok(),
            "缺 slash:add 不得整包拒收（包仍列出）"
        );
        assert!(
            !manifest_issues(&manifest)
                .iter()
                .any(|i| i.path == "permissions"),
            "缺 scope 走加载期槽级告警，不得进入 manifest 硬门"
        );
        let packages = list_extension_packages_at(&base).unwrap();
        let listed = packages
            .iter()
            .find(|p| p.id == "demo-pack")
            .expect("缺 scope 也应列出包");
        assert!(
            listed.warnings.iter().any(|w| w.contains("slash:add")),
            "应聚合 slash:add 告警：{:?}",
            listed.warnings
        );
        let (accepted, _) = accept_parts(&listed.contributes, &listed.permissions, &listed.id);
        assert!(accepted.slash.is_empty(), "缺 scope 时 slash 槽应为空");
        let snapshot = crate::extensions::scan_extensions(&base);
        assert!(snapshot.slash.is_empty());
        assert!(snapshot.warnings.iter().any(|w| w.contains("slash:add")));
    }

    #[test]
    fn v4_slash_非法条目校验期只报一次() {
        // 回归锁：slash 校验只走 contributes_issues 一条路径，不得重复上报（A-1.6「各拒收 1 条」）。
        let mut manifest = v2_manifest("skill", 4);
        manifest.id = "demo-pack".into();
        manifest.permissions = vec!["slash:add".into()];
        manifest.contributes = serde_json::json!({
            "slash": [v4_slash_entry("plugin:demo-pack:recipe", "recipe")]
        });
        let issues = manifest_issues(&manifest);
        let slash_issues: Vec<_> = issues
            .iter()
            .filter(|i| i.path.starts_with("contributes.slash["))
            .collect();
        assert_eq!(
            slash_issues.len(),
            1,
            "同一非法条目只应上报一次：{slash_issues:?}"
        );
    }

    #[test]
    fn v4_slash_非法条目不牵连合法兄弟() {
        // A-3.4：execution 非法 / host 缺 hostCommand / hostCommand 不在目录 →
        // 逐项拒收，合法兄弟仍投影，包可导入。
        let dir = temp_base("v4-slash-partial");
        let base = dir.path().to_path_buf();
        let mut no_host = v4_slash_entry("plugin:demo-pack:no-host", "host");
        no_host.as_object_mut().unwrap().remove("hostCommand");
        let mut bad_host = v4_slash_entry("plugin:demo-pack:bad-host", "host");
        bad_host["hostCommand"] = serde_json::json!("not-in-catalog");
        let pkg_dir = write_v4_package_with_contributes(
            &base,
            "demo-pack",
            serde_json::json!({
                "slash": [
                    v4_slash_entry("plugin:demo-pack:ok", "host"),
                    v4_slash_entry("plugin:demo-pack:recipe", "recipe"),
                    no_host,
                    bad_host,
                ]
            }),
            &["slash:add"],
            0,
        );
        let manifest = read_manifest(&pkg_dir);
        assert!(
            validate_manifest(&manifest).is_ok(),
            "非法 slash 条目不得整包拒收"
        );
        let messages: Vec<String> = manifest_issues(&manifest)
            .into_iter()
            .map(|i| i.message)
            .collect();
        let joined = messages.join(" | ");
        assert!(
            joined.contains("execution"),
            "应报 execution 非法：{messages:?}"
        );
        assert!(
            joined.contains("host 斜杠项缺少 hostCommand"),
            "应报 host 缺 hostCommand：{messages:?}"
        );
        assert!(
            joined.contains("不在命令目录"),
            "应报 hostCommand 不在目录：{messages:?}"
        );
        let packages = list_extension_packages_at(&base).unwrap();
        let listed = packages.iter().find(|p| p.id == "demo-pack").unwrap();
        let (accepted, warnings) =
            accept_parts(&listed.contributes, &listed.permissions, &listed.id);
        let ids: Vec<&str> = accepted.slash.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(ids, vec!["plugin:demo-pack:ok"], "只有合法兄弟应投影");
        assert!(
            warnings
                .iter()
                .any(|w| w.contains("slash") && w.contains("3 项")),
            "应聚合 3 项拒收告警：{warnings:?}"
        );
    }

    #[test]
    fn v4_slash_keywords与icon非法类型校验期即报() {
        // nit：validate 与 parse 对 keywords/icon 类型口径一致——校验期就报，
        // 而不是加载期 parse 才静默丢弃该条。
        let mut manifest = v2_manifest("skill", 4);
        manifest.id = "demo-pack".into();
        manifest.permissions = vec!["slash:add".into()];
        manifest.contributes = serde_json::json!({
            "slash": [
                v4_slash_entry("plugin:demo-pack:ok", "host"),
                {
                    "id": "plugin:demo-pack:bad-keywords",
                    "title": "keywords 非数组",
                    "contexts": ["always"],
                    "execution": "host",
                    "hostCommand": "open-settings",
                    "keywords": "not-an-array"
                },
                {
                    "id": "plugin:demo-pack:bad-keyword-elem",
                    "title": "keywords 元素非字符串",
                    "contexts": ["always"],
                    "execution": "host",
                    "hostCommand": "open-settings",
                    "keywords": ["ok", 1]
                },
                {
                    "id": "plugin:demo-pack:bad-icon",
                    "title": "icon 非字符串",
                    "contexts": ["always"],
                    "execution": "host",
                    "hostCommand": "open-settings",
                    "icon": 42
                }
            ]
        });
        let issues: Vec<String> = manifest_issues(&manifest)
            .into_iter()
            .filter(|i| i.path.starts_with("contributes.slash["))
            .map(|i| i.path)
            .collect();
        assert_eq!(
            issues,
            vec![
                "contributes.slash[1].keywords",
                "contributes.slash[2].keywords[1]",
                "contributes.slash[3].icon",
            ],
            "校验期应报 keywords/icon 类型非法：{issues:?}"
        );
        // 加载期同口径：只投影合法兄弟。
        let (accepted, _) =
            accept_parts(&manifest.contributes, &manifest.permissions, &manifest.id);
        let ids: Vec<&str> = accepted.slash.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(ids, vec!["plugin:demo-pack:ok"]);
    }

    #[test]
    fn v4_slash_停用后快照不含() {
        // A-3.1：停用后斜杠分组条目数 = 0（无残留）。
        let dir = temp_base("v4-slash-disabled");
        let base = dir.path().to_path_buf();
        let pkg = write_v4_package_with_contributes(
            &base,
            "demo-pack",
            serde_json::json!({
                "slash": [v4_slash_entry("plugin:demo-pack:open-panel", "host")]
            }),
            &["slash:add"],
            0,
        );
        std::fs::write(pkg.join(DISABLED_MARKER), b"").unwrap();
        let snapshot = crate::extensions::scan_extensions(&base);
        assert!(
            snapshot.slash.is_empty(),
            "停用后 slash 投影应为空：{:?}",
            snapshot.slash
        );
    }

    #[test]
    fn v4_slash_同id按priority裁决() {
        // D4：同 id 冲突高 priority 生效，低者聚合告警（直接测合并函数）。
        let mut merged: Vec<SlashContribution> = Vec::new();
        let mut priorities: BTreeMap<String, i64> = BTreeMap::new();
        let mut warnings = Vec::new();
        let low = SlashContribution {
            id: "plugin:demo:open-panel".into(),
            label: "低优先".into(),
            icon: "sparkle".into(),
            keywords: vec![],
            contexts: vec!["always".into()],
            plugin_id: "pack-low".into(),
            execution: "host".into(),
            host_command: Some("open-settings".into()),
        };
        let high = SlashContribution {
            label: "高优先".into(),
            plugin_id: "pack-high".into(),
            ..low.clone()
        };
        merge_slash(
            &mut merged,
            &mut priorities,
            low,
            1,
            "pack-low",
            &mut warnings,
        );
        merge_slash(
            &mut merged,
            &mut priorities,
            high,
            9,
            "pack-high",
            &mut warnings,
        );
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].plugin_id, "pack-high");
        assert_eq!(merged[0].label, "高优先");
        assert!(
            warnings
                .iter()
                .any(|w| w.contains("斜杠") && w.contains("覆盖")),
            "应告警低优先级落选：{warnings:?}"
        );
    }

    #[test]
    fn v4_slash_不写用户面文件() {
        // A-3.3：投影不写 `user/menus.json` 与 `menus.default.json`（逐字节不变）。
        let dir = temp_base("v4-slash-nofile");
        let base = dir.path().to_path_buf();
        write_v4_package_with_contributes(
            &base,
            "demo-pack",
            serde_json::json!({
                "slash": [v4_slash_entry("plugin:demo-pack:open-panel", "host")]
            }),
            &["slash:add"],
            0,
        );
        std::fs::create_dir_all(base.join("user")).unwrap();
        let menus_path = base.join("user/menus.json");
        let sentinel = r#"{"menus":[{"id":"keep-me"}],"sentinel":true}"#;
        std::fs::write(&menus_path, sentinel).unwrap();
        let _ = crate::extensions::scan_extensions(&base);
        let _ = list_extension_packages_at(&base).unwrap();
        let after = std::fs::read_to_string(&menus_path).unwrap();
        assert_eq!(after, sentinel, "投影不得改写 user/menus.json");
        assert!(
            !base.join("menus.default.json").exists(),
            "不得新增 menus.default.json"
        );
    }

    // ── 票 2.3：contributes.selection 贡献点（A-3.2 / A-3.3 / A-3.4 / A-1.6）─────

    fn v4_selection_entry(id: &str, execution: &str) -> serde_json::Value {
        let mut entry = serde_json::json!({
            "id": id,
            "title": "演示选区项",
            "contexts": ["selection"],
            "execution": execution,
        });
        if execution == "host" {
            entry["hostCommand"] = serde_json::json!("open-settings");
        }
        entry
    }

    #[test]
    fn v4_selection_合法条目投影进快照() {
        // A-3.2：装含 selection 贡献的 v4 包 → 快照 selection 段含其条目（带插件名）。
        let dir = temp_base("v4-selection-ok");
        let base = dir.path().to_path_buf();
        write_v4_package_with_contributes(
            &base,
            "demo-pack",
            serde_json::json!({
                "selection": [v4_selection_entry("plugin:demo-pack:open-panel", "host")]
            }),
            &["selection:add"],
            0,
        );
        let snapshot = crate::extensions::scan_extensions(&base);
        let projected = snapshot
            .selection
            .iter()
            .find(|entry| entry.id == "plugin:demo-pack:open-panel")
            .expect("selection 条目应投影");
        assert_eq!(projected.plugin_id, "demo-pack");
        assert_eq!(projected.plugin_name, "demo-pack");
        assert_eq!(projected.execution, "host");
        assert_eq!(projected.host_command.as_deref(), Some("open-settings"));
        assert_eq!(projected.contexts, vec!["selection"]);
    }

    #[test]
    fn v4_selection_skill型投影带skillName() {
        let dir = temp_base("v4-selection-skill");
        let base = dir.path().to_path_buf();
        let mut entry = v4_selection_entry("plugin:demo-pack:run-skill", "skill");
        entry["skillName"] = serde_json::json!("演示技能");
        write_v4_package_with_contributes(
            &base,
            "demo-pack",
            serde_json::json!({ "selection": [entry] }),
            &["selection:add", "commands:declare"],
            0,
        );
        let snapshot = crate::extensions::scan_extensions(&base);
        let projected = snapshot
            .selection
            .iter()
            .find(|entry| entry.id == "plugin:demo-pack:run-skill")
            .expect("skill 型 selection 条目应投影");
        assert_eq!(projected.execution, "skill");
        assert_eq!(projected.skill_name.as_deref(), Some("演示技能"));
        assert!(projected.host_command.is_none());
    }

    #[test]
    fn v4_selection_缺scope整槽拒收且包仍列出() {
        // A-1.6：缺 selection:add → 整槽拒收 + 聚合告警，包仍列出。
        let dir = temp_base("v4-selection-noscope");
        let base = dir.path().to_path_buf();
        let pkg_dir = write_v4_package_with_contributes(
            &base,
            "demo-pack",
            serde_json::json!({
                "selection": [v4_selection_entry("plugin:demo-pack:open-panel", "host")]
            }),
            &[],
            0,
        );
        let manifest = read_manifest(&pkg_dir);
        assert!(
            validate_manifest(&manifest).is_ok(),
            "缺 selection:add 不得整包拒收（包仍列出）"
        );
        assert!(
            !manifest_issues(&manifest)
                .iter()
                .any(|i| i.path == "permissions"),
            "缺 scope 走加载期槽级告警，不得进入 manifest 硬门"
        );
        let packages = list_extension_packages_at(&base).unwrap();
        let listed = packages
            .iter()
            .find(|p| p.id == "demo-pack")
            .expect("缺 scope 也应列出包");
        assert!(
            listed.warnings.iter().any(|w| w.contains("selection:add")),
            "应聚合 selection:add 告警：{:?}",
            listed.warnings
        );
        let (accepted, _) = accept_parts(&listed.contributes, &listed.permissions, &listed.id);
        assert!(
            accepted.selection.is_empty(),
            "缺 scope 时 selection 槽应为空"
        );
        let snapshot = crate::extensions::scan_extensions(&base);
        assert!(snapshot.selection.is_empty());
        assert!(snapshot
            .warnings
            .iter()
            .any(|w| w.contains("selection:add")));
    }

    #[test]
    fn v4_selection_非法条目不牵连合法兄弟() {
        // A-3.4：execution 非法 / host 缺 hostCommand / hostCommand 不在目录 →
        // 逐项拒收，合法兄弟仍投影，包可导入。
        let dir = temp_base("v4-selection-partial");
        let base = dir.path().to_path_buf();
        let mut no_host = v4_selection_entry("plugin:demo-pack:no-host", "host");
        no_host.as_object_mut().unwrap().remove("hostCommand");
        let mut bad_host = v4_selection_entry("plugin:demo-pack:bad-host", "host");
        bad_host["hostCommand"] = serde_json::json!("not-in-catalog");
        let pkg_dir = write_v4_package_with_contributes(
            &base,
            "demo-pack",
            serde_json::json!({
                "selection": [
                    v4_selection_entry("plugin:demo-pack:ok", "host"),
                    v4_selection_entry("plugin:demo-pack:recipe", "recipe"),
                    no_host,
                    bad_host,
                ]
            }),
            &["selection:add"],
            0,
        );
        let manifest = read_manifest(&pkg_dir);
        assert!(
            validate_manifest(&manifest).is_ok(),
            "非法 selection 条目不得整包拒收"
        );
        let messages: Vec<String> = manifest_issues(&manifest)
            .into_iter()
            .map(|i| i.message)
            .collect();
        let joined = messages.join(" | ");
        assert!(
            joined.contains("execution"),
            "应报 execution 非法：{messages:?}"
        );
        assert!(
            joined.contains("host 选区项缺少 hostCommand"),
            "应报 host 缺 hostCommand：{messages:?}"
        );
        assert!(
            joined.contains("不在命令目录"),
            "应报 hostCommand 不在目录：{messages:?}"
        );
        let packages = list_extension_packages_at(&base).unwrap();
        let listed = packages.iter().find(|p| p.id == "demo-pack").unwrap();
        let (accepted, warnings) =
            accept_parts(&listed.contributes, &listed.permissions, &listed.id);
        let ids: Vec<&str> = accepted.selection.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(ids, vec!["plugin:demo-pack:ok"], "只有合法兄弟应投影");
        assert!(
            warnings
                .iter()
                .any(|w| w.contains("selection") && w.contains("3 项")),
            "应聚合 3 项拒收告警：{warnings:?}"
        );
    }

    #[test]
    fn v4_selection_非法条目校验期只报一次() {
        // 回归锁：selection 校验只走 contributes_issues 一条路径（A-1.6「各拒收 1 条」）。
        let mut manifest = v2_manifest("skill", 4);
        manifest.id = "demo-pack".into();
        manifest.permissions = vec!["selection:add".into()];
        manifest.contributes = serde_json::json!({
            "selection": [v4_selection_entry("plugin:demo-pack:recipe", "recipe")]
        });
        let issues = manifest_issues(&manifest);
        let selection_issues: Vec<_> = issues
            .iter()
            .filter(|i| i.path.starts_with("contributes.selection["))
            .collect();
        assert_eq!(
            selection_issues.len(),
            1,
            "同一非法条目只应上报一次：{selection_issues:?}"
        );
    }

    #[test]
    fn v4_selection_停用后快照不含() {
        // A-3.2：停用后胶囊动作数 = 0（无残留）。
        let dir = temp_base("v4-selection-disabled");
        let base = dir.path().to_path_buf();
        let pkg = write_v4_package_with_contributes(
            &base,
            "demo-pack",
            serde_json::json!({
                "selection": [v4_selection_entry("plugin:demo-pack:open-panel", "host")]
            }),
            &["selection:add"],
            0,
        );
        std::fs::write(pkg.join(DISABLED_MARKER), b"").unwrap();
        let snapshot = crate::extensions::scan_extensions(&base);
        assert!(
            snapshot.selection.is_empty(),
            "停用后 selection 投影应为空：{:?}",
            snapshot.selection
        );
    }

    #[test]
    fn v4_selection_同id按priority裁决() {
        // D4：同 id 冲突高 priority 生效，低者聚合告警（直接测合并函数）。
        let mut merged: Vec<SelectionContribution> = Vec::new();
        let mut priorities: BTreeMap<String, i64> = BTreeMap::new();
        let mut warnings = Vec::new();
        let low = SelectionContribution {
            id: "plugin:demo:open-panel".into(),
            label: "低优先".into(),
            icon: "sparkle".into(),
            keywords: vec![],
            contexts: vec!["selection".into()],
            plugin_id: "pack-low".into(),
            plugin_name: "低包".into(),
            permissions: vec![],
            execution: "host".into(),
            host_command: Some("open-settings".into()),
            skill_name: None,
        };
        let high = SelectionContribution {
            label: "高优先".into(),
            plugin_id: "pack-high".into(),
            plugin_name: "高包".into(),
            ..low.clone()
        };
        merge_selection(
            &mut merged,
            &mut priorities,
            low,
            1,
            "pack-low",
            &mut warnings,
        );
        merge_selection(
            &mut merged,
            &mut priorities,
            high,
            9,
            "pack-high",
            &mut warnings,
        );
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].plugin_id, "pack-high");
        assert_eq!(merged[0].label, "高优先");
        assert!(
            warnings
                .iter()
                .any(|w| w.contains("选区") && w.contains("覆盖")),
            "应告警低优先级落选：{warnings:?}"
        );
    }

    #[test]
    fn v4_selection_不写用户面文件() {
        // A-3.3：投影不写 `user/capsules.json` 与 `capsules.default.json`（哨兵不变）。
        let dir = temp_base("v4-selection-nofile");
        let base = dir.path().to_path_buf();
        write_v4_package_with_contributes(
            &base,
            "demo-pack",
            serde_json::json!({
                "selection": [v4_selection_entry("plugin:demo-pack:open-panel", "host")]
            }),
            &["selection:add"],
            0,
        );
        std::fs::create_dir_all(base.join("user")).unwrap();
        let capsules_path = base.join("user/capsules.json");
        let sentinel = r#"{"items":[{"id":"format-bold"}],"sentinel":true}"#;
        std::fs::write(&capsules_path, sentinel).unwrap();
        let _ = crate::extensions::scan_extensions(&base);
        let _ = list_extension_packages_at(&base).unwrap();
        let after = std::fs::read_to_string(&capsules_path).unwrap();
        assert_eq!(after, sentinel, "投影不得改写 user/capsules.json");
        assert!(
            !base.join("capsules.default.json").exists(),
            "不得新增 capsules.default.json"
        );
    }

    #[test]
    fn enabled_plugin_command_ids_at_仅含启用包命令() {
        let dir = temp_base("plugin_cmd_ids");
        let base = dir.path().to_path_buf();
        write_v4_package(
            &base,
            "demo-pack",
            serde_json::json!([
                {
                    "id": "plugin:demo-pack:open-panel",
                    "title": "打开演示面板",
                    "contexts": ["always"],
                    "execution": "host",
                    "surfaces": ["palette"],
                    "hostCommand": "open-settings"
                }
            ]),
            serde_json::json!([]),
            &["commands:declare"],
        );
        write_v4_package(
            &base,
            "off-pack",
            serde_json::json!([
                {
                    "id": "plugin:off-pack:noop",
                    "title": "停用包命令",
                    "contexts": ["always"],
                    "execution": "host",
                    "surfaces": ["palette"],
                    "hostCommand": "open-settings"
                }
            ]),
            serde_json::json!([]),
            &["commands:declare"],
        );
        set_extension_package_enabled_at(&base, "off-pack", false).unwrap();

        let ids = enabled_plugin_command_ids_at(&base);
        assert!(
            ids.contains("plugin:demo-pack:open-panel"),
            "启用包命令应在合成目录：{ids:?}"
        );
        assert!(
            !ids.contains("plugin:off-pack:noop"),
            "停用包命令不应在合成目录：{ids:?}"
        );
    }

    #[test]
    fn v4_commands_合法条目通过校验() {
        // A-1.2：合法条目（id 命名空间正确、contexts/execution/surfaces 受控）通过。
        let manifest = ExtensionManifest {
            schema_version: 4,
            commands: vec![v4_command_entry("plugin:v2-ext:open-panel", "host")],
            ..v2_manifest("skill", 4)
        };
        validate_manifest(&manifest).expect("合法 v4 命令应通过校验");
    }

    #[test]
    fn v4_commands_id前缀非本包拒收() {
        // A-1.2：id 前缀非本包 id 拒收 1 条。
        let manifest = ExtensionManifest {
            schema_version: 4,
            commands: vec![v4_command_entry("plugin:other-pack:open-panel", "host")],
            ..v2_manifest("skill", 4)
        };
        let issues = manifest_issues(&manifest);
        assert!(
            issues
                .iter()
                .any(|i| i.path.starts_with("commands[0].id")
                    && i.message.contains("plugin:v2-ext:")),
            "应拒收跨包 id：{issues:?}"
        );
    }

    #[test]
    fn v4_commands_未知execution拒收() {
        // A-1.2：execution:"recipe" 拒收 1 条。
        let manifest = ExtensionManifest {
            schema_version: 4,
            commands: vec![v4_command_entry("plugin:v2-ext:open-panel", "recipe")],
            ..v2_manifest("skill", 4)
        };
        let issues = manifest_issues(&manifest);
        assert!(
            issues
                .iter()
                .any(|i| i.path.starts_with("commands[0].execution")
                    && i.message.contains("host")
                    && i.message.contains("skill")),
            "应拒收未知 execution：{issues:?}"
        );
    }

    #[test]
    fn v4_commands_未知context拒收() {
        // A-1.2：contexts:"bogus" 拒收 1 条。
        let mut entry = v4_command_entry("plugin:v2-ext:open-panel", "host");
        entry["contexts"] = serde_json::json!(["bogus"]);
        let manifest = ExtensionManifest {
            schema_version: 4,
            commands: vec![entry],
            ..v2_manifest("skill", 4)
        };
        let issues = manifest_issues(&manifest);
        assert!(
            issues
                .iter()
                .any(|i| i.path.starts_with("commands[0].contexts")),
            "应拒收未知 context：{issues:?}"
        );
    }

    #[test]
    fn v4_commands_未知surface拒收() {
        let mut entry = v4_command_entry("plugin:v2-ext:open-panel", "host");
        entry["surfaces"] = serde_json::json!(["bogus"]);
        let manifest = ExtensionManifest {
            schema_version: 4,
            commands: vec![entry],
            ..v2_manifest("skill", 4)
        };
        let issues = manifest_issues(&manifest);
        assert!(
            issues
                .iter()
                .any(|i| i.path.starts_with("commands[0].surfaces")),
            "应拒收未知 surface：{issues:?}"
        );
    }

    #[test]
    fn v4_commands_缺commands_declare_scope整槽拒收且包仍列出() {
        // A-1.6 / 票 1.3 MUST DO 1：缺 commands:declare → 整槽拒收 + 聚合告警，包仍列出。
        let dir = temp_base("v4-noscope");
        let base = dir.path().to_path_buf();
        write_v4_package(
            &base,
            "demo-pack",
            serde_json::json!([v4_command_entry("plugin:demo-pack:open-panel", "host")]),
            serde_json::json!([]),
            &[],
        );
        let packages = list_extension_packages_at(&base).unwrap();
        let listed = packages
            .iter()
            .find(|p| p.id == "demo-pack")
            .expect("缺 scope 也应列出包");
        assert!(
            listed
                .warnings
                .iter()
                .any(|w| w.contains("commands:declare")),
            "应聚合 commands:declare 告警：{:?}",
            listed.warnings
        );
        let (accepted, _) = accept_parts(&listed.contributes, &listed.permissions, &listed.id);
        assert!(accepted.commands.is_empty(), "缺 scope 时命令槽应为空");
    }

    #[test]
    fn v4_commands_非法条目不牵连合法兄弟且包可导入() {
        // EXT-V2-2「其余命令不受影响」：一条非法只拒该条，合法兄弟仍投影；
        // 且包本身不被 import 硬门拒收。
        let dir = temp_base("v4-partial");
        let base = dir.path().to_path_buf();
        write_v4_package(
            &base,
            "demo-pack",
            serde_json::json!([
                v4_command_entry("plugin:demo-pack:ok", "host"),
                v4_command_entry("plugin:other-pack:bad", "host")
            ]),
            serde_json::json!([]),
            &["commands:declare"],
        );

        let packages = list_extension_packages_at(&base).unwrap();
        let listed = packages.iter().find(|p| p.id == "demo-pack").unwrap();
        assert!(
            listed
                .commands
                .iter()
                .any(|c| c.id == "plugin:demo-pack:ok"),
            "合法兄弟应保留：{:?}",
            listed.commands
        );
        assert!(
            listed
                .warnings
                .iter()
                .any(|w| w.contains("commands 槽有 1 项被拒")),
            "应聚合告警：{:?}",
            listed.warnings
        );

        // 导入路径不再因单条非法命令整包拒收。
        let src = base.join("extensions").join("demo-pack");
        import_extension_package_at(&base, src.to_str().unwrap())
            .expect("含非法条目的包应可导入（包本身不拒）");
    }

    #[test]
    fn v4_commands_skill型投影带skillName() {
        // 票 2.4 / S-1：命令槽 skill 型条目投影出 skillName，供设置详情「试用」路由。
        let dir = temp_base("v4-commands-skill");
        let base = dir.path().to_path_buf();
        let mut entry = v4_command_entry("plugin:demo-pack:run-skill", "skill");
        entry["skillName"] = serde_json::json!("演示技能");
        write_v4_package(
            &base,
            "demo-pack",
            serde_json::json!([entry]),
            serde_json::json!([]),
            &["commands:declare"],
        );
        let packages = list_extension_packages_at(&base).unwrap();
        let listed = packages.iter().find(|p| p.id == "demo-pack").unwrap();
        let projected = listed
            .commands
            .iter()
            .find(|c| c.id == "plugin:demo-pack:run-skill")
            .expect("skill 型命令条目应投影");
        assert_eq!(projected.execution.as_deref(), Some("skill"));
        assert_eq!(projected.skill_name.as_deref(), Some("演示技能"));
        assert!(projected.host_command.is_none());
    }

    #[test]
    fn v4_commands_skillName非字符串拒收() {
        // 票 2.4：skillName 存在但非字符串 → 拒收该条（commands[i].skillName）。
        let mut entry = v4_command_entry("plugin:v2-ext:run-skill", "skill");
        entry["skillName"] = serde_json::json!(123);
        let manifest = ExtensionManifest {
            schema_version: 4,
            commands: vec![entry],
            ..v2_manifest("skill", 4)
        };
        let issues = manifest_issues(&manifest);
        assert!(
            issues
                .iter()
                .any(|i| i.path.starts_with("commands[0].skillName")),
            "应拒收非字符串 skillName：{issues:?}"
        );
    }

    #[test]
    fn v4_skills_缺SKILL_md条目拒收() {
        // A-1.3：v4 包声明 skills 条目但包内无 SKILL.md → 该条目拒收 1 条且包仍列出。
        // 注：import 路径要求 SKILL.md 存在（既有契约），故此场景走 accept 层单测。
        let mut manifest = v2_manifest("skill", 4);
        manifest.id = "demo-pack".into();
        manifest.skills = vec![serde_json::json!({"name": "缺失技能"})];
        let (accepted, warnings) = accept_contributions_with_skill(&manifest, false, "");
        assert!(accepted.commands.is_empty());
        assert!(
            warnings
                .iter()
                .any(|w| w.contains("skills 贡献有 1 项被拒") && w.contains("SKILL.md")),
            "应告警 skills 条目被拒：{warnings:?}"
        );

        let (_, ok_warnings) = accept_contributions_with_skill(&manifest, true, "");
        assert!(
            !ok_warnings.iter().any(|w| w.contains("SKILL.md")),
            "有 SKILL.md 不应告警：{ok_warnings:?}"
        );
    }

    #[test]
    fn v4_skills_条目拒收() {
        // A-1.3：skills 条目形状非法（缺 name）→ 该条目拒收 1 条且包仍列出。
        let dir = temp_base("v4-skill-bad");
        let base = dir.path().to_path_buf();
        write_v4_package(
            &base,
            "demo-pack",
            serde_json::json!([]),
            serde_json::json!([{"description": "缺 name"}]),
            &["commands:declare"],
        );
        let packages = list_extension_packages_at(&base).unwrap();
        let listed = packages
            .iter()
            .find(|p| p.id == "demo-pack")
            .expect("包仍应列出");
        assert!(
            listed.warnings.iter().any(|w| w.contains("skills")),
            "应告警 skills 条目被拒：{:?}",
            listed.warnings
        );
    }

    #[test]
    fn v4_skills_有SKILL_md条目接受() {
        let dir = temp_base("v4-skill-ok");
        let base = dir.path().to_path_buf();
        write_v4_package(
            &base,
            "demo-pack",
            serde_json::json!([]),
            serde_json::json!([{"name": "演示技能", "description": "d", "triggers": ["演示"]}]),
            &["commands:declare"],
        );
        let packages = list_extension_packages_at(&base).unwrap();
        let listed = packages.iter().find(|p| p.id == "demo-pack").unwrap();
        assert!(
            !listed.warnings.iter().any(|w| w.contains("SKILL.md")),
            "有 SKILL.md 不应告警：{:?}",
            listed.warnings
        );
    }

    #[test]
    fn v3_非空commands手放目录不投影() {
        // S3 / D1：v3 的 commands 是预留空槽，绕过导入校验手放目录时不得投影。
        let mut manifest = v2_manifest("skill", 3);
        manifest.id = "demo-pack".into();
        manifest.permissions = vec!["commands:declare".into()];
        manifest.commands = vec![serde_json::json!({
            "id": "plugin:demo-pack:open-panel",
            "title": "演示命令",
            "contexts": ["always"],
            "execution": "host",
            "surfaces": ["palette"],
            "hostCommand": "open-settings"
        })];
        let (accepted, warnings) = accept_contributions_with_skill(&manifest, true, "");
        assert!(
            accepted.commands.is_empty(),
            "v3 不得投影 commands：{:?}",
            accepted.commands
        );
        assert!(
            !warnings.iter().any(|w| w.contains("commands")),
            "v3 空槽语义下不应产生 commands 相关告警：{warnings:?}"
        );
    }

    #[test]
    fn v4_host命令_缺hostCommand拒收() {
        // P1 / D3：host 型必须引用宿主命令目录里的命令 id。
        let manifest = ExtensionManifest {
            schema_version: 4,
            commands: vec![serde_json::json!({
                "id": "plugin:v2-ext:open-panel",
                "title": "演示命令",
                "contexts": ["always"],
                "execution": "host",
                "surfaces": ["palette"]
            })],
            ..v2_manifest("skill", 4)
        };
        let issues = manifest_issues(&manifest);
        let host_issues: Vec<_> = issues
            .iter()
            .filter(|i| i.path == "commands[0].hostCommand")
            .collect();
        assert_eq!(
            host_issues.len(),
            1,
            "缺 hostCommand 应恰 1 条拒收：{issues:?}"
        );
        assert!(
            host_issues[0].message.contains("hostCommand")
                && host_issues[0].message.contains("命令目录"),
            "拒收文案应含 hostCommand 与命令目录：{host_issues:?}"
        );
    }

    #[test]
    fn v4_host命令_hostCommand不在目录拒收() {
        let manifest = ExtensionManifest {
            schema_version: 4,
            commands: vec![serde_json::json!({
                "id": "plugin:v2-ext:open-panel",
                "title": "演示命令",
                "contexts": ["always"],
                "execution": "host",
                "surfaces": ["palette"],
                "hostCommand": "no-such-host-command"
            })],
            ..v2_manifest("skill", 4)
        };
        let issues = manifest_issues(&manifest);
        let host_issues: Vec<_> = issues
            .iter()
            .filter(|i| i.path == "commands[0].hostCommand")
            .collect();
        assert_eq!(
            host_issues.len(),
            1,
            "hostCommand 不在目录应恰 1 条拒收：{issues:?}"
        );
        assert!(
            host_issues[0].message.contains("hostCommand")
                && host_issues[0].message.contains("命令目录"),
            "拒收文案应含 hostCommand 与命令目录：{host_issues:?}"
        );
    }

    #[test]
    fn v4_host命令_合法hostCommand接受且投影() {
        let manifest = ExtensionManifest {
            schema_version: 4,
            permissions: vec!["commands:declare".into()],
            commands: vec![serde_json::json!({
                "id": "plugin:v2-ext:open-panel",
                "title": "演示命令",
                "contexts": ["always"],
                "execution": "host",
                "surfaces": ["palette"],
                "hostCommand": "open-settings"
            })],
            ..v2_manifest("skill", 4)
        };
        validate_manifest(&manifest).expect("合法 hostCommand 应通过校验");
        let (accepted, warnings) = accept_contributions_with_skill(&manifest, true, "");
        assert_eq!(accepted.commands.len(), 1, "应投影 1 条：{warnings:?}");
        assert_eq!(
            accepted.commands[0].host_command.as_deref(),
            Some("open-settings"),
            "投影应含 hostCommand"
        );
    }

    #[test]
    fn v4_skill命令_不要求hostCommand() {
        // X-5：skill 型零执行，不要求 hostCommand。
        let manifest = ExtensionManifest {
            schema_version: 4,
            permissions: vec!["commands:declare".into()],
            commands: vec![serde_json::json!({
                "id": "plugin:v2-ext:run-skill",
                "title": "演示技能",
                "contexts": ["always"],
                "execution": "skill",
                "surfaces": ["palette"]
            })],
            ..v2_manifest("skill", 4)
        };
        validate_manifest(&manifest).expect("skill 型不应要求 hostCommand");
    }

    #[test]
    fn derive_execution_三档推导() {
        // 票 1.3 MUST DO 2 / CP-4：declarative / host / skill 三档，优先级 skill > host > declarative。
        let host = ExtensionManifest {
            schema_version: 4,
            commands: vec![v4_command_entry("plugin:v2-ext:open-panel", "host")],
            ..v2_manifest("skill", 4)
        };
        assert_eq!(derive_execution(&host), "host");

        let skill = ExtensionManifest {
            schema_version: 4,
            commands: vec![v4_command_entry("plugin:v2-ext:run-skill", "skill")],
            ..v2_manifest("skill", 4)
        };
        assert_eq!(derive_execution(&skill), "skill");

        let both = ExtensionManifest {
            schema_version: 4,
            commands: vec![
                v4_command_entry("plugin:v2-ext:open-panel", "host"),
                v4_command_entry("plugin:v2-ext:run-skill", "skill"),
            ],
            ..v2_manifest("skill", 4)
        };
        assert_eq!(derive_execution(&both), "skill", "skill 优先于 host");

        let plain = v2_manifest("skill", 4);
        assert_eq!(derive_execution(&plain), "declarative");
    }

    #[test]
    fn derive_execution_贡献槽参与推导() {
        // EXT-V2-1 / CP-4：slash / selection 贡献的 execution 也参与三档推导。
        let slash_host = ExtensionManifest {
            schema_version: 4,
            contributes: serde_json::json!({
                "slash": [{ "id": "plugin:v2-ext:run", "execution": "host" }]
            }),
            ..v2_manifest("skill", 4)
        };
        assert_eq!(derive_execution(&slash_host), "host");

        let selection_skill = ExtensionManifest {
            schema_version: 4,
            contributes: serde_json::json!({
                "selection": [{ "id": "plugin:v2-ext:run", "execution": "skill" }]
            }),
            ..v2_manifest("skill", 4)
        };
        assert_eq!(derive_execution(&selection_skill), "skill");

        let both = ExtensionManifest {
            schema_version: 4,
            contributes: serde_json::json!({
                "slash": [{ "id": "plugin:v2-ext:a", "execution": "host" }],
                "selection": [{ "id": "plugin:v2-ext:b", "execution": "skill" }]
            }),
            ..v2_manifest("skill", 4)
        };
        assert_eq!(derive_execution(&both), "skill", "skill 优先于 host");
    }

    #[test]
    fn v4_命令投影进快照且停用即移除() {
        // A-2.1 / A-2.2：启用包命令进 ExtensionsSnapshot.commands；停用后不含。
        let dir = temp_base("v4-project");
        let base = dir.path().to_path_buf();
        write_v4_package(
            &base,
            "demo-pack",
            serde_json::json!([v4_command_entry("plugin:demo-pack:open-panel", "host")]),
            serde_json::json!([]),
            &["commands:declare"],
        );

        let snapshot = crate::extensions::scan_extensions(&base);
        let projected = snapshot
            .commands
            .iter()
            .find(|c| c.id == "plugin:demo-pack:open-panel")
            .expect("启用包命令应投影进快照");
        assert_eq!(projected.plugin_id.as_deref(), Some("demo-pack"));
        assert_eq!(projected.source.as_deref(), Some("plugin"));
        assert_eq!(projected.priority, Some(0));

        // 停用（.disabled 标记）→ 快照不含。
        std::fs::write(
            base.join("extensions")
                .join("demo-pack")
                .join(DISABLED_MARKER),
            b"",
        )
        .unwrap();
        let after = crate::extensions::scan_extensions(&base);
        assert!(
            after
                .commands
                .iter()
                .all(|c| c.id != "plugin:demo-pack:open-panel"),
            "停用后命令应从快照消失"
        );
    }

    #[test]
    fn v4_命令confirmation投影() {
        // A-2.8：confirmation 文本随命令投影，供前端确认卡消费。
        let dir = temp_base("v4-confirm");
        let base = dir.path().to_path_buf();
        let mut entry = v4_command_entry("plugin:demo-pack:open-panel", "host");
        entry["confirmation"] = serde_json::json!("确定要打开演示面板吗？");
        write_v4_package(
            &base,
            "demo-pack",
            serde_json::json!([entry]),
            serde_json::json!([]),
            &["commands:declare"],
        );
        let snapshot = crate::extensions::scan_extensions(&base);
        let projected = snapshot
            .commands
            .iter()
            .find(|c| c.id == "plugin:demo-pack:open-panel")
            .expect("命令应投影");
        assert_eq!(
            projected.confirmation.as_deref(),
            Some("确定要打开演示面板吗？")
        );
        assert_eq!(projected.execution.as_deref(), Some("host"));
    }

    #[test]
    fn v4_包在v3校验器下降级不崩溃() {
        // A-1.4：v4 包在 v3 宿主 → 跳过贡献保留包（不崩溃、不半装）。
        let dir = temp_base("v4-on-v3");
        let base = dir.path().to_path_buf();
        write_v4_package(
            &base,
            "demo-pack",
            serde_json::json!([v4_command_entry("plugin:demo-pack:open-panel", "host")]),
            serde_json::json!([]),
            &["commands:declare"],
        );
        let packages = list_extension_packages_at(&base).expect("v4 包列表不应崩溃");
        assert!(packages.iter().any(|p| p.id == "demo-pack"));
    }

    #[test]
    fn accept_contributions_missing_scope_skips_category_with_one_warning() {
        let manifest = manifest_with(
            serde_json::json!({
                "menus": [{
                    "id": "pkg-menu",
                    "group": "pane-header",
                    "label": "包命令",
                    "icon": "sparkle",
                    "action": "toggle-preview"
                }],
                "snippets": [{"id": "pkg-snippet", "body": "# hi"}]
            }),
            &[],
        );

        let (accepted, warnings) = accept_contributions(&manifest);

        assert!(accepted.menus.is_empty());
        assert!(accepted.snippets.is_empty());
        assert_eq!(warnings.len(), 2, "每个非空类别一条告警：{warnings:?}");
        assert!(warnings
            .iter()
            .any(|w| { w.contains("pkg-demo") && w.contains("menus:add") && w.contains("menus") }));
        assert!(warnings.iter().any(|w| {
            w.contains("pkg-demo") && w.contains("snippets:add") && w.contains("snippets")
        }));
    }

    #[test]
    fn accept_contributions_rejects_unknown_menu_action_and_aggregates() {
        let manifest = manifest_with(
            serde_json::json!({
                "menus": [
                    {
                        "id": "pkg-ok",
                        "group": "pane-header",
                        "label": "可用命令",
                        "icon": "sparkle",
                        "action": "toggle-preview"
                    },
                    {
                        "id": "pkg-bad",
                        "group": "pane-header",
                        "label": "坏命令",
                        "icon": "sparkle",
                        "action": "definitely-not-a-command"
                    }
                ]
            }),
            &["menus:add"],
        );

        let (accepted, warnings) = accept_contributions(&manifest);

        assert_eq!(accepted.menus.len(), 1);
        assert_eq!(accepted.menus[0]["id"], serde_json::json!("pkg-ok"));
        assert_eq!(warnings.len(), 1, "逐项拒绝聚合成一条：{warnings:?}");
        assert!(warnings[0].contains("1 项"), "got {warnings:?}");
        assert!(warnings[0].contains("pkg-bad"), "got {warnings:?}");
    }

    #[test]
    fn accept_contributions_rejects_invalid_toolbar_and_theme_and_aggregates() {
        let manifest = manifest_with(
            serde_json::json!({
                "toolbar": ["format-bold", "not-a-command"],
                "theme": {
                    "accent": "#c2410c",
                    "unknown-token": "#fff",
                    "bg": "url(http://evil)"
                }
            }),
            &["toolbar:add", "theme:write"],
        );

        let (accepted, warnings) = accept_contributions(&manifest);

        assert_eq!(accepted.toolbar, vec!["format-bold".to_string()]);
        assert_eq!(accepted.theme.len(), 1);
        assert!(accepted.theme.contains_key("--app-accent"));
        assert_eq!(warnings.len(), 2, "每个类别一条聚合告警：{warnings:?}");
        assert!(warnings
            .iter()
            .any(|w| w.contains("toolbar") && w.contains("1 项") && w.contains("not-a-command")));
        assert!(warnings
            .iter()
            .any(|w| w.contains("theme") && w.contains("2 项")));
    }

    #[test]
    fn accept_contributions_validates_snippet_id_and_body() {
        let manifest = manifest_with(
            serde_json::json!({
                "snippets": [
                    {"id": "ok-snippet", "body": "正文"},
                    {"id": "Bad_ID", "body": "坏 id"},
                    {"id": "no-body"}
                ]
            }),
            &["snippets:add"],
        );

        let (accepted, warnings) = accept_contributions(&manifest);

        assert_eq!(accepted.snippets.len(), 1);
        assert_eq!(accepted.snippets[0].id, "ok-snippet");
        assert_eq!(accepted.snippets[0].label, "ok-snippet");
        assert_eq!(warnings.len(), 1);
        assert!(warnings[0].contains("snippets") && warnings[0].contains("2 项"));
    }

    #[test]
    fn enabled_contributions_merges_only_enabled_non_builtin_and_prefixes_warnings() {
        let dir = temp_base("contrib-merge");
        let base = dir.path().to_path_buf();
        write_contribution_package(
            &base,
            "pkg-on",
            serde_json::json!({
                "menus": [{
                    "id": "pkg-on-menu",
                    "group": "pane-header",
                    "label": "启用菜单",
                    "icon": "sparkle",
                    "action": "toggle-preview"
                }],
                "theme": {"accent": "#c2410c"},
                "snippets": [{"id": "pkg-on-snippet", "body": "# on"}]
            }),
            &["menus:add", "theme:write", "snippets:add"],
            false,
        );
        write_contribution_package(
            &base,
            "pkg-off",
            serde_json::json!({
                "menus": [{
                    "id": "pkg-off-menu",
                    "group": "pane-header",
                    "label": "停用菜单",
                    "icon": "sparkle",
                    "action": "toggle-preview"
                }]
            }),
            &["menus:add"],
            true,
        );
        write_contribution_package(
            &base,
            "pkg-bad",
            serde_json::json!({"toolbar": ["format-bold"]}),
            &["menus:add"],
            false,
        );

        let (accepted, warnings) = enabled_contributions(&base);

        assert_eq!(accepted.menus.len(), 1);
        assert_eq!(accepted.menus[0]["id"], serde_json::json!("pkg-on-menu"));
        assert_eq!(
            accepted.theme.get("--app-accent").map(String::as_str),
            Some("#c2410c")
        );
        assert_eq!(accepted.snippets.len(), 1);
        assert_eq!(accepted.snippets[0].id, "pkg-on-snippet");
        assert!(accepted.toolbar.is_empty());
        assert_eq!(warnings.len(), 1, "got {warnings:?}");
        assert!(warnings[0].contains("pkg-bad") && warnings[0].contains("toolbar:add"));
    }

    #[test]
    fn enabled_contributions_reads_verified_source_not_declared_source() {
        let dir = temp_base("contrib-verified");
        let base = dir.path().to_path_buf();
        // 声明 source=user 但 sidecar=ai → 按 ai 投影（不被声明 source 影响）。
        write_contribution_package(
            &base,
            "ai-stamped",
            serde_json::json!({"menus": [{
                "id": "ai-stamped-menu",
                "group": "pane-header",
                "label": "盖章 AI 菜单",
                "icon": "sparkle",
                "action": "toggle-preview"
            }]}),
            &["menus:add"],
            false,
        );
        write_verified_source(&base.join("extensions/ai-stamped"), "ai").unwrap();

        let (accepted, _) = enabled_contributions(&base);

        assert_eq!(accepted.menus.len(), 1);
        assert_eq!(
            accepted.menus[0]["id"],
            serde_json::json!("ai-stamped-menu")
        );
    }

    #[test]
    fn list_extension_packages_carries_contributes_and_warnings() {
        let dir = temp_base("contrib-list");
        let base = dir.path().to_path_buf();
        write_contribution_package(
            &base,
            "pkg-warn",
            serde_json::json!({"toolbar": ["format-bold"]}),
            &[],
            false,
        );

        let packages = list_extension_packages_at(&base).unwrap();
        let pkg = packages.iter().find(|p| p.id == "pkg-warn").unwrap();

        assert_eq!(
            pkg.contributes["toolbar"][0],
            serde_json::json!("format-bold")
        );
        assert_eq!(pkg.warnings.len(), 1);
        assert!(pkg.warnings[0].contains("toolbar:add"));
    }

    // ── P0-4 manifest JSON Schema + validate（#2557）─────────────

    #[test]
    fn manifest_json_schema_fields_match_serialized_manifest() {
        let manifest = v2_manifest("registry", 2);
        let serialized = serde_json::to_value(&manifest).unwrap();
        let schema_fields: std::collections::BTreeSet<String> = manifest_json_schema()
            .get("properties")
            .and_then(|v| v.as_object())
            .map(|m| m.keys().cloned().collect())
            .unwrap_or_default();
        let struct_fields: std::collections::BTreeSet<String> = serialized
            .as_object()
            .map(|m| m.keys().cloned().collect())
            .unwrap_or_default();

        assert_eq!(
            schema_fields, struct_fields,
            "schema 字段集合须与 ExtensionManifest 序列化字段一致"
        );
    }

    #[test]
    fn validate_accepts_legal_package_dir() {
        let dir = temp_base("validate_ok");
        let base = dir.path().to_path_buf();
        write_contribution_package(
            &base,
            "pkg-ok",
            serde_json::json!({"theme": {"radius": "8px", "shadow": "0 1px 2px rgba(0,0,0,.2)"}}),
            &["theme:write"],
            false,
        );

        let result =
            validate_extension_package_at(base.join("extensions/pkg-ok").to_str().unwrap())
                .unwrap();

        assert!(result.ok, "got {:?}", result.errors);
        assert!(result.errors.is_empty());
    }

    #[test]
    fn validate_reports_field_paths_for_illegal_manifest() {
        let dir = temp_base("validate_bad");
        let base = dir.path().to_path_buf();
        let pkg = base.join("extensions/pkg-bad");
        std::fs::create_dir_all(&pkg).unwrap();
        std::fs::write(
            pkg.join(MANIFEST_FILE),
            serde_json::json!({
                "id": "pkg-bad",
                "name": "坏包",
                "version": "1.0.0",
                "description": "d",
                "source": "user",
                "schemaVersion": 5,
                "kind": "plugin",
                "contributes": {"menus": [{"id": "m", "group": "nope", "label": "l", "icon": "i", "action": "nope"}]},
                "permissions": [],
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(pkg.join(SKILL_FILE), "# 包\n").unwrap();

        let result = validate_extension_package_at(pkg.to_str().unwrap()).unwrap();

        assert!(!result.ok);
        let paths: Vec<&str> = result.errors.iter().map(|e| e.path.as_str()).collect();
        assert!(paths.contains(&"schemaVersion"), "got {paths:?}");
        assert!(paths.contains(&"kind"), "got {paths:?}");
        assert!(paths.contains(&"contributes.menus[0]"), "got {paths:?}");
    }

    #[test]
    fn validate_accepts_zip_package() {
        let dir = temp_base("validate_zip");
        let base = dir.path().to_path_buf();
        let pkg = write_contribution_package(&base, "pkg-zip", serde_json::json!({}), &[], false);
        let zip_path = base.join("pkg-zip.zip");
        zip_dir(&pkg, &zip_path).unwrap();

        let result = validate_extension_package_at(zip_path.to_str().unwrap()).unwrap();

        assert!(result.ok, "got {:?}", result.errors);
    }

    #[test]
    fn validate_rejects_missing_skill_file() {
        let dir = temp_base("validate_no_skill");
        let base = dir.path().to_path_buf();
        let pkg = base.join("extensions/pkg-noskill");
        std::fs::create_dir_all(&pkg).unwrap();
        std::fs::write(
            pkg.join(MANIFEST_FILE),
            serde_json::to_string_pretty(&v2_manifest("skill", 2)).unwrap(),
        )
        .unwrap();

        let result = validate_extension_package_at(pkg.to_str().unwrap()).unwrap();

        assert!(!result.ok);
        assert!(result
            .errors
            .iter()
            .any(|e| e.path == SKILL_FILE && e.message.contains("缺少 SKILL.md")));
    }

    #[test]
    fn theme_contribution_accepts_radius_and_shadow_shapes() {
        let manifest = manifest_with(
            serde_json::json!({
                "theme": {"radius": "8px", "shadow": "0 1px 2px rgba(0,0,0,.2)", "accent": "#c2410c"}
            }),
            &["theme:write"],
        );

        let (accepted, warnings) = accept_contributions(&manifest);

        assert!(warnings.is_empty(), "got {warnings:?}");
        assert_eq!(
            accepted.theme.get("--app-radius").map(String::as_str),
            Some("8px")
        );
        assert_eq!(
            accepted.theme.get("--app-shadow").map(String::as_str),
            Some("0 1px 2px rgba(0,0,0,.2)")
        );
        assert_eq!(
            accepted.theme.get("--app-accent").map(String::as_str),
            Some("#c2410c")
        );
    }

    #[test]
    fn theme_contribution_still_rejects_invalid_radius() {
        let manifest = manifest_with(
            serde_json::json!({"theme": {"radius": "red"}}),
            &["theme:write"],
        );

        let (accepted, warnings) = accept_contributions(&manifest);

        assert!(accepted.theme.is_empty());
        assert_eq!(warnings.len(), 1);
        assert!(warnings[0].contains("radius"));
    }

    // ── extensions/ 指纹 watcher（EXT-V2-7）──────────────────────

    #[test]
    fn 指纹map_未改动时保持不变() {
        let dir = temp_base("fp_stable");
        let base = dir.path().to_path_buf();
        write_package(&base, "user-one", "user", "用户扩展一");

        let first = extensions_fingerprint_map(&base);
        let second = extensions_fingerprint_map(&base);

        assert_eq!(first, second, "无改动时两轮指纹必须一致，否则会刷屏");
    }

    #[test]
    fn 指纹map_原地改SKILL后变化() {
        let dir = temp_base("fp_edit_skill");
        let base = dir.path().to_path_buf();
        let pkg = write_package(&base, "user-one", "user", "用户扩展一");

        let before = extensions_fingerprint_map(&base);
        std::fs::write(pkg.join(SKILL_FILE), "# 用户扩展一\n\n改过的正文\n").unwrap();
        let after = extensions_fingerprint_map(&base);

        let (before_manifest, before_skill) = before.get("user-one").unwrap();
        let (after_manifest, after_skill) = after.get("user-one").unwrap();
        assert_eq!(before_manifest, after_manifest, "manifest 未动，指纹应不变");
        assert_ne!(before_skill, after_skill, "SKILL.md 原地编辑后指纹必须变化");
    }

    #[test]
    fn 指纹map_原地改manifest后变化() {
        let dir = temp_base("fp_edit_manifest");
        let base = dir.path().to_path_buf();
        let pkg = write_package(&base, "user-one", "user", "用户扩展一");

        let before = extensions_fingerprint_map(&base);
        let manifest = serde_json::json!({
            "id": "user-one",
            "name": "用户扩展一",
            "version": "1.2.4",
            "description": "改过的描述",
            "source": "user",
        });
        std::fs::write(
            pkg.join(MANIFEST_FILE),
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();
        let after = extensions_fingerprint_map(&base);

        let (before_manifest, before_skill) = before.get("user-one").unwrap();
        let (after_manifest, after_skill) = after.get("user-one").unwrap();
        assert_eq!(before_skill, after_skill, "SKILL.md 未动，指纹应不变");
        assert_ne!(
            before_manifest, after_manifest,
            "manifest 原地编辑后指纹必须变化"
        );
    }

    #[test]
    fn 指纹map_新增包增项() {
        let dir = temp_base("fp_add");
        let base = dir.path().to_path_buf();
        write_package(&base, "user-one", "user", "用户扩展一");

        let before = extensions_fingerprint_map(&base);
        assert!(!before.contains_key("user-two"));
        write_package(&base, "user-two", "user", "用户扩展二");
        let after = extensions_fingerprint_map(&base);

        assert!(after.contains_key("user-two"), "新增包应出现在指纹 map");
        assert_eq!(before.len() + 1, after.len());
    }

    #[test]
    fn 指纹map_删除包减项() {
        let dir = temp_base("fp_remove");
        let base = dir.path().to_path_buf();
        let pkg = write_package(&base, "user-one", "user", "用户扩展一");

        let before = extensions_fingerprint_map(&base);
        assert!(before.contains_key("user-one"));
        std::fs::remove_dir_all(&pkg).unwrap();
        let after = extensions_fingerprint_map(&base);

        assert!(!after.contains_key("user-one"), "删除包后应从指纹 map 消失");
        assert_eq!(before.len() - 1, after.len());
    }

    #[test]
    fn 指纹map_目录缺失返回空map() {
        let dir = temp_base("fp_missing");
        let base = dir.path().to_path_buf();
        let map = extensions_fingerprint_map(&base);
        assert!(map.is_empty(), "extensions/ 不存在时应返回空 map");
    }

    // ── 迁移包导出（MIG-1）─────────────────────────────────────

    /// 收件箱根是进程级测试注入，串行化避免并行测试互相覆盖。
    static MIGRATION_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn zip_names(path: &Path) -> Vec<String> {
        let archive = std::fs::File::open(path).unwrap();
        let mut zip = zip::ZipArchive::new(archive).unwrap();
        (0..zip.len())
            .map(|i| zip.by_index(i).unwrap().name().to_string())
            .collect()
    }

    fn setup_migration_base(tag: &str) -> PathBuf {
        let dir = temp_base(tag);
        let base = dir.path().to_path_buf();
        std::fs::create_dir_all(base.join("user")).unwrap();
        std::fs::write(base.join("user/settings.json"), r#"{"theme":"dark"}"#).unwrap();
        write_package(&base, "user-one", "user", "用户扩展一");
        std::fs::create_dir_all(base.join("snippets")).unwrap();
        std::fs::write(
            base.join("snippets/weekly.md"),
            "---\nid: weekly\n---\n正文",
        )
        .unwrap();
        std::fs::create_dir_all(base.join("templates")).unwrap();
        std::fs::write(base.join("templates/note.md"), "# 模板").unwrap();
        std::fs::write(base.join("theme.toml"), "[tokens]\naccent = \"#c2410c\"").unwrap();
        std::fs::create_dir_all(base.join("skills/biaoyue")).unwrap();
        std::fs::write(base.join("skills/biaoyue/SKILL.local.md"), "# 本地备注").unwrap();
        // 排除项：state / defaults / exports / 用户文档
        std::fs::create_dir_all(base.join("state")).unwrap();
        std::fs::write(base.join("state/state.json"), "{}").unwrap();
        std::fs::create_dir_all(base.join("defaults")).unwrap();
        std::fs::write(base.join("defaults/settings.json"), "{}").unwrap();
        std::fs::create_dir_all(base.join("documents")).unwrap();
        std::fs::write(base.join("documents/note.md"), "# 用户文档").unwrap();
        dir.keep()
    }

    fn setup_inbox(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "biaoyue_test_migration_inbox_{}_{}",
            tag,
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("archive")).unwrap();
        std::fs::write(dir.join("inbox-2026-08-01.md"), "# 当日").unwrap();
        std::fs::write(dir.join("archive/inbox-2026-07-01.md"), "# 归档").unwrap();
        dir
    }

    fn inject_inbox(dir: &Path) {
        crate::commands::capture::set_test_inbox_base_for_test(dir.to_path_buf());
    }

    #[test]
    fn 导出迁移包含全部环境条目且排除排除项() {
        let _guard = MIGRATION_TEST_LOCK.lock().unwrap();
        let base = setup_migration_base("export_full");
        let inbox = setup_inbox("export_full");
        inject_inbox(&inbox);

        let zip_path = export_migration_package_at(&base, "0.4.0").unwrap();
        let path = Path::new(&zip_path);
        assert!(path.is_file(), "迁移包应落盘：{zip_path}");
        assert!(
            path.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("migration-"),
            "文件名应以 migration- 开头：{zip_path}"
        );

        let names = zip_names(path);
        assert!(
            names.contains(&"user/settings.json".to_string()),
            "{names:?}"
        );
        assert!(
            names
                .iter()
                .any(|n| n.starts_with("extensions/user-one/") && n.ends_with("manifest.json")),
            "{names:?}"
        );
        assert!(
            names.contains(&"snippets/weekly.md".to_string()),
            "{names:?}"
        );
        assert!(
            names.contains(&"templates/note.md".to_string()),
            "{names:?}"
        );
        assert!(names.contains(&"theme.toml".to_string()), "{names:?}");
        assert!(
            names.contains(&"skills/biaoyue/SKILL.local.md".to_string()),
            "{names:?}"
        );
        assert!(
            names.contains(&"inbox/inbox-2026-08-01.md".to_string()),
            "{names:?}"
        );
        assert!(
            names.contains(&"inbox/archive/inbox-2026-07-01.md".to_string()),
            "{names:?}"
        );
        assert!(names.contains(&MANIFEST_FILE.to_string()), "{names:?}");

        // sidecar 不入包
        assert!(
            !names.iter().any(|n| n.contains(VERIFIED_SOURCE_MARKER)),
            "不得含 sidecar：{names:?}"
        );
        // 排除项
        for excluded in [
            "state/state.json",
            "defaults/settings.json",
            "documents/note.md",
        ] {
            assert!(
                !names.iter().any(|n| n.starts_with(excluded)),
                "不得含 {excluded}：{names:?}"
            );
        }
        assert!(
            !names.iter().any(|n| n.starts_with("exports/")),
            "不得含 exports/ 自身：{names:?}"
        );

        let _ = std::fs::remove_dir_all(inbox);
    }

    #[test]
    fn 迁移包manifest声明schema版本宿主版本与导出时间() {
        let _guard = MIGRATION_TEST_LOCK.lock().unwrap();
        let base = setup_migration_base("export_manifest");
        let inbox = setup_inbox("export_manifest");
        inject_inbox(&inbox);

        let zip_path = export_migration_package_at(&base, "9.9.9").unwrap();
        let archive = std::fs::File::open(&zip_path).unwrap();
        let mut zip = zip::ZipArchive::new(archive).unwrap();
        let mut manifest = String::new();
        use std::io::Read as _;
        zip.by_name(MANIFEST_FILE)
            .unwrap()
            .read_to_string(&mut manifest)
            .unwrap();
        let value: serde_json::Value = serde_json::from_str(&manifest).unwrap();
        assert_eq!(value["schemaVersion"], 1, "{manifest}");
        assert_eq!(value["hostVersion"], "9.9.9", "{manifest}");
        assert!(
            value["exportedAt"].as_str().unwrap().contains('T'),
            "导出时间应为 RFC3339：{manifest}"
        );
    }

    #[test]
    fn 导出超限整体失败且不留部分zip() {
        let _guard = MIGRATION_TEST_LOCK.lock().unwrap();
        let base = setup_migration_base("export_over_limit");
        let inbox = setup_inbox("export_over_limit");
        inject_inbox(&inbox);
        // 造一个超过单文件上限的文件
        std::fs::write(
            base.join("templates/huge.bin"),
            vec![0u8; (MAX_ZIP_FILE_BYTES + 1) as usize],
        )
        .unwrap();

        let err = export_migration_package_at(&base, "0.4.0").expect_err("超过单文件上限应失败");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");

        let exports = exports_dir_base(&base);
        let leftovers = std::fs::read_dir(&exports).map(|r| r.count()).unwrap_or(0);
        assert_eq!(leftovers, 0, "超限失败不得留下部分 zip");
    }

    // ── profile 包（SP-1 批量换装底座）─────────────────────────

    fn write_surface_override(base: &Path, id: &str, json: &str) {
        let path = base.join("user").join(format!("{id}.json"));
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, json).unwrap();
    }

    fn write_toolbar_settings(base: &Path, ids: &[&str]) {
        let path = base.join("user").join("settings.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let value = serde_json::json!({ "htmlToolbarItems": ids });
        std::fs::write(&path, serde_json::to_string_pretty(&value).unwrap()).unwrap();
    }

    fn profile_zip_names(path: &Path) -> Vec<String> {
        zip_names(path)
    }

    #[test]
    fn profile导出包含全部有覆盖的面且排除非面项() {
        let dir = temp_base("profile_export_full");
        let base = dir.path().to_path_buf();
        write_toolbar_settings(&base, &["format-bold", "format-italic"]);
        write_surface_override(
            &base,
            "menus",
            r#"{"id":"menus","items":[{"id":"pane-source","label":"查看源码"}]}"#,
        );
        write_surface_override(
            &base,
            "icons",
            r#"{"id":"icons","items":{"close":{"label":"关窗","s":"M1 1"}}}"#,
        );

        let zip_path = export_profile_package_at(&base, "0.4.0").unwrap();
        let path = Path::new(&zip_path);
        assert!(path.is_file(), "profile 包应落盘：{zip_path}");
        assert!(
            path.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("profile-"),
            "文件名应以 profile- 开头：{zip_path}"
        );

        let names = profile_zip_names(path);
        assert!(
            names.contains(&"surfaces/html-toolbar.json".to_string()),
            "{names:?}"
        );
        assert!(
            names.contains(&"surfaces/menus.json".to_string()),
            "{names:?}"
        );
        assert!(
            names.contains(&"surfaces/icons.json".to_string()),
            "{names:?}"
        );
        assert!(names.contains(&MANIFEST_FILE.to_string()), "{names:?}");
        // 只导用户覆盖层，不含非面项
        for excluded in [
            "user/settings.json",
            "extensions/",
            "snippets/",
            "templates/",
            "theme.toml",
            "state/state.json",
        ] {
            assert!(
                !names.iter().any(|n| n.starts_with(excluded)),
                "不得含 {excluded}：{names:?}"
            );
        }

        let archive = std::fs::File::open(path).unwrap();
        let mut zip = zip::ZipArchive::new(archive).unwrap();
        let mut manifest = String::new();
        use std::io::Read as _;
        zip.by_name(MANIFEST_FILE)
            .unwrap()
            .read_to_string(&mut manifest)
            .unwrap();
        let value: serde_json::Value = serde_json::from_str(&manifest).unwrap();
        assert_eq!(value["schemaVersion"], 1, "{manifest}");
        assert_eq!(value["hostVersion"], "0.4.0", "{manifest}");
        let surfaces = value["surfaces"].as_array().unwrap();
        assert_eq!(surfaces.len(), 3, "{manifest}");
    }

    #[test]
    fn profile导出空面跳过且无覆盖时仅含manifest() {
        let dir = temp_base("profile_export_empty");
        let base = dir.path().to_path_buf();

        let zip_path = export_profile_package_at(&base, "0.4.0").unwrap();
        let names = profile_zip_names(Path::new(&zip_path));
        assert_eq!(names, vec![MANIFEST_FILE.to_string()], "{names:?}");
    }

    #[test]
    fn profile_diff三分类() {
        let dir = temp_base("profile_diff");
        let base = dir.path().to_path_buf();
        // 当前环境：menus 已有覆盖（将被覆盖），icons 无覆盖（将新增）
        write_surface_override(
            &base,
            "menus",
            r#"{"id":"menus","items":[{"id":"pane-source","label":"旧"}]}"#,
        );

        let zip_path = base.join("pkg.zip");
        write_migration_zip_at(
            &zip_path,
            &serde_json::json!({"schemaVersion": 1, "hostVersion": "0.4.0", "surfaces": []}),
            &[
                (
                    "surfaces/menus.json",
                    r#"{"id":"menus","items":[{"id":"pane-source","label":"新"}]}"#.as_bytes(),
                ),
                (
                    "surfaces/icons.json",
                    r#"{"id":"icons","items":{"close":{"label":"关窗","s":"M1 1"}}}"#.as_bytes(),
                ),
                (
                    "surfaces/capsules.json",
                    r#"{"id":"capsules","schemaVersion":99,"items":[]}"#.as_bytes(),
                ),
            ],
        );

        let diff = preview_profile_diff_at(&base, &zip_path).unwrap();
        assert_eq!(
            diff.overwritten,
            vec!["surfaces/menus.json".to_string()],
            "{diff:?}"
        );
        assert_eq!(
            diff.added,
            vec!["surfaces/icons.json".to_string()],
            "{diff:?}"
        );
        assert_eq!(
            diff.skipped,
            vec!["surfaces/capsules.json".to_string()],
            "{diff:?}"
        );
    }

    #[test]
    fn profile应用成功全部生效且产生联合快照() {
        let dir = temp_base("profile_apply");
        let base = dir.path().to_path_buf();
        write_toolbar_settings(&base, &["format-bold"]);
        write_surface_override(
            &base,
            "menus",
            r#"{"id":"menus","items":[{"id":"pane-source","label":"旧"}]}"#,
        );

        let zip_path = base.join("pkg.zip");
        write_migration_zip_at(
            &zip_path,
            &serde_json::json!({"schemaVersion": 1, "hostVersion": "0.4.0", "surfaces": []}),
            &[
                (
                    "surfaces/html-toolbar.json",
                    r#"{"items":["format-italic","format-bold"]}"#.as_bytes(),
                ),
                (
                    "surfaces/menus.json",
                    r#"{"id":"menus","items":[{"id":"pane-source","label":"新"}]}"#.as_bytes(),
                ),
            ],
        );

        apply_profile_at(&base, &zip_path).unwrap();

        let toolbar = crate::surfaces::load_surface(
            crate::surfaces::find_surface("html-toolbar").unwrap(),
            &base,
        );
        let ids: Vec<&str> = toolbar
            .items
            .iter()
            .filter_map(|v| v.get("id")?.as_str())
            .collect();
        assert_eq!(
            ids,
            vec!["format-italic", "format-bold"],
            "工具条覆盖应生效"
        );

        let menus =
            crate::surfaces::load_surface(crate::surfaces::find_surface("menus").unwrap(), &base);
        let label = menus
            .items
            .iter()
            .find(|v| v.get("id").and_then(|v| v.as_str()) == Some("pane-source"))
            .and_then(|v| v.get("label"))
            .and_then(|v| v.as_str())
            .unwrap();
        assert_eq!(label, "新", "菜单覆盖应生效");

        let snapshots = list_profile_snapshots_at(&base).unwrap();
        assert_eq!(
            snapshots.len(),
            1,
            "应用前应产生一份联合快照：{snapshots:?}"
        );
        assert_eq!(snapshots[0].reason.as_deref(), Some("pre-apply"));
    }

    #[test]
    fn profile应用中途失败整体回滚无半写() {
        let dir = temp_base("profile_rollback");
        let base = dir.path().to_path_buf();
        write_toolbar_settings(&base, &["format-bold"]);
        write_surface_override(
            &base,
            "menus",
            r#"{"id":"menus","items":[{"id":"pane-source","label":"旧"}]}"#,
        );
        let before_toolbar = std::fs::read_to_string(base.join("user/settings.json")).unwrap();
        let before_menus = std::fs::read_to_string(base.join("user/menus.json")).unwrap();

        // 包内 html-toolbar 合法（先写），menus 非法（后失败）→ 应回滚 html-toolbar
        let zip_path = base.join("pkg.zip");
        write_migration_zip_at(
            &zip_path,
            &serde_json::json!({"schemaVersion": 1, "hostVersion": "0.4.0", "surfaces": []}),
            &[
                (
                    "surfaces/html-toolbar.json",
                    r#"{"htmlToolbarItems":["format-italic"]}"#.as_bytes(),
                ),
                (
                    "surfaces/menus.json",
                    r#"{"id":"menus","schemaVersion":99,"items":[]}"#.as_bytes(),
                ),
            ],
        );

        let err = apply_profile_at(&base, &zip_path).expect_err("非法面应中止应用");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");

        assert_eq!(
            std::fs::read_to_string(base.join("user/settings.json")).unwrap(),
            before_toolbar,
            "回滚后工具条覆盖应逐字节不变"
        );
        assert_eq!(
            std::fs::read_to_string(base.join("user/menus.json")).unwrap(),
            before_menus,
            "回滚后菜单覆盖应逐字节不变"
        );
    }

    #[test]
    fn profile联合快照可整套回退且回退前拍pre_restore() {
        let dir = temp_base("profile_restore");
        let base = dir.path().to_path_buf();
        write_toolbar_settings(&base, &["format-bold"]);
        write_surface_override(
            &base,
            "menus",
            r#"{"id":"menus","items":[{"id":"pane-source","label":"旧"}]}"#,
        );

        let snapshot = create_profile_snapshot_at(&base, Some("manual")).unwrap();
        let before_toolbar = std::fs::read_to_string(base.join("user/settings.json")).unwrap();
        let before_menus = std::fs::read_to_string(base.join("user/menus.json")).unwrap();

        write_toolbar_settings(&base, &["format-italic"]);
        write_surface_override(
            &base,
            "menus",
            r#"{"id":"menus","items":[{"id":"pane-source","label":"新"}]}"#,
        );

        restore_profile_snapshot_at(&base, &snapshot).unwrap();

        assert_eq!(
            std::fs::read_to_string(base.join("user/settings.json")).unwrap(),
            before_toolbar,
            "回退后工具条覆盖应逐字节一致"
        );
        assert_eq!(
            std::fs::read_to_string(base.join("user/menus.json")).unwrap(),
            before_menus,
            "回退后菜单覆盖应逐字节一致"
        );

        let snapshots = list_profile_snapshots_at(&base).unwrap();
        assert!(
            snapshots
                .iter()
                .any(|s| s.reason.as_deref() == Some("pre-restore")),
            "回退前应产生 pre-restore 快照：{snapshots:?}"
        );
    }

    #[test]
    fn profile不完整快照被拒() {
        let dir = temp_base("profile_incomplete");
        let base = dir.path().to_path_buf();
        let name = profile_snapshot_name(Some("broken"));
        let snap_dir = crate::config::snapshots_dir(&base).join(&name);
        std::fs::create_dir_all(&snap_dir).unwrap();
        std::fs::write(
            snap_dir.join(PROFILE_SNAPSHOT_MANIFEST),
            r#"{"schemaVersion":1,"createdAt":"2026-01-01T00:00:00Z","reason":"broken","entries":[{"path":"surfaces/menus.json","bytes":999}]}"#,
        )
        .unwrap();

        let err = restore_profile_snapshot_at(&base, &name).expect_err("缺条目应拒绝");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn 导出跳过不存在的数据目录() {
        let _guard = MIGRATION_TEST_LOCK.lock().unwrap();
        let dir = temp_base("export_minimal");
        let base = dir.path().to_path_buf();
        std::fs::create_dir_all(base.join("user")).unwrap();
        std::fs::write(base.join("user/settings.json"), "{}").unwrap();
        let inbox = setup_inbox("export_minimal");
        inject_inbox(&inbox);

        let zip_path = export_migration_package_at(&base, "0.4.0")
            .expect("缺 snippets / templates / theme 时仍应导出");
        let names = zip_names(Path::new(&zip_path));
        assert!(
            names.contains(&"user/settings.json".to_string()),
            "{names:?}"
        );
        assert!(names.contains(&MANIFEST_FILE.to_string()), "{names:?}");
    }

    // ── 迁移包导入（MIG-2）─────────────────────────────────────

    fn write_migration_zip_at(path: &Path, manifest: &serde_json::Value, files: &[(&str, &[u8])]) {
        let file = std::fs::File::create(path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, data) in files {
            zip.start_file(*name, options).unwrap();
            zip.write_all(data).unwrap();
        }
        let manifest_data = serde_json::to_vec_pretty(manifest).unwrap();
        zip.start_file(MANIFEST_FILE, options).unwrap();
        zip.write_all(&manifest_data).unwrap();
        zip.finish().unwrap();
    }

    fn import_source_base(tag: &str) -> PathBuf {
        let dir = temp_base(tag);
        let base = dir.path().to_path_buf();
        std::fs::create_dir_all(base.join("user")).unwrap();
        std::fs::write(base.join("user/settings.json"), r#"{"theme":"light"}"#).unwrap();
        dir.keep()
    }

    #[test]
    fn 导入迁移包落盘settings扩展snippets并保留扩展() {
        let _guard = MIGRATION_TEST_LOCK.lock().unwrap();
        let base = import_source_base("import_full");
        let inbox = setup_inbox("import_full");
        inject_inbox(&inbox);

        let manifest = serde_json::json!({"schemaVersion": 1, "hostVersion": "0.4.0"});
        let settings = br#"{"theme":"dark","fontSize":20}"#;
        let ext_manifest = r#"{"id":"imported-ext","name":"导入扩展","version":"1.0.0","description":"d","source":"user","schemaVersion":2}"#.as_bytes();
        let ext_skill = "# 导入扩展\n\n正文\n".as_bytes();
        let files: Vec<(&str, &[u8])> = vec![
            ("user/settings.json", settings),
            ("extensions/imported-ext/manifest.json", ext_manifest),
            ("extensions/imported-ext/SKILL.md", ext_skill),
            (
                "snippets/weekly.md",
                "---\nid: weekly\n---\n正文".as_bytes(),
            ),
            ("templates/note.md", "# 模板".as_bytes()),
            ("theme.toml", b"[tokens]\naccent = \"#c2410c\""),
            ("skills/biaoyue/SKILL.local.md", "# 本地备注".as_bytes()),
            ("inbox/inbox-2026-08-01.md", "# 当日".as_bytes()),
        ];
        let zip_path = base.join("pkg.zip");
        write_migration_zip_at(&zip_path, &manifest, &files);

        let report = import_migration_package_at(&base, &zip_path).unwrap();

        let config = crate::config::load_config_at(&base).unwrap();
        assert_eq!(config.theme.as_deref(), Some("dark"));
        assert_eq!(config.font_size, Some(20.0));
        assert!(
            base.join("extensions/imported-ext/manifest.json").is_file(),
            "扩展应落盘"
        );
        assert!(base.join("snippets/weekly.md").is_file());
        assert!(base.join("templates/note.md").is_file());
        assert!(base.join("theme.toml").is_file());
        assert!(base.join("skills/biaoyue/SKILL.local.md").is_file());
        assert!(inbox.join("inbox-2026-08-01.md").is_file());
        assert!(
            report.warnings.is_empty(),
            "正常导入不应有告警：{:?}",
            report.warnings
        );
        assert!(report.added.iter().any(|p| p == "extensions/imported-ext"));
        assert!(report.overwritten.iter().any(|p| p == "user/settings.json"));

        let _ = std::fs::remove_dir_all(inbox);
    }

    #[test]
    fn 导入高schemaVersion迁移包跳过贡献但保留包() {
        let _guard = MIGRATION_TEST_LOCK.lock().unwrap();
        let base = import_source_base("import_high_schema");
        let inbox = setup_inbox("import_high_schema");
        inject_inbox(&inbox);

        let manifest = serde_json::json!({"schemaVersion": 2, "hostVersion": "9.9.9"});
        let files: Vec<(&str, &[u8])> = vec![
            ("user/settings.json", br#"{"theme":"dark"}"#),
            ("extensions/imported-ext/manifest.json", br#"{"id":"imported-ext","name":"x","version":"1.0.0","description":"d","source":"user","schemaVersion":2}"#),
            ("extensions/imported-ext/SKILL.md", "# x\n".as_bytes()),
        ];
        let zip_path = base.join("pkg.zip");
        write_migration_zip_at(&zip_path, &manifest, &files);

        let report = import_migration_package_at(&base, &zip_path).unwrap();

        assert!(
            base.join("extensions/imported-ext/manifest.json").is_file(),
            "高版本包应保留"
        );
        assert!(
            base.join("user/settings.json").is_file(),
            "高版本包条目应保留"
        );
        assert!(
            report
                .warnings
                .iter()
                .any(|w| w.contains("schemaVersion") && w.contains("跳过贡献但保留包")),
            "应有版本策略告警：{:?}",
            report.warnings
        );

        let _ = std::fs::remove_dir_all(inbox);
    }

    #[test]
    fn 导入高schemaVersion扩展跳过贡献但保留包并告警() {
        let _guard = MIGRATION_TEST_LOCK.lock().unwrap();
        let base = import_source_base("import_high_ext");
        let inbox = setup_inbox("import_high_ext");
        inject_inbox(&inbox);

        let manifest = serde_json::json!({"schemaVersion": 1, "hostVersion": "0.4.0"});
        let files: Vec<(&str, &[u8])> = vec![
            ("extensions/future-ext/manifest.json", r#"{"id":"future-ext","name":"未来扩展","version":"1.0.0","description":"d","source":"user","schemaVersion":9}"#.as_bytes()),
            ("extensions/future-ext/SKILL.md", "# 未来扩展\n".as_bytes()),
        ];
        let zip_path = base.join("pkg.zip");
        write_migration_zip_at(&zip_path, &manifest, &files);

        let report = import_migration_package_at(&base, &zip_path).unwrap();

        assert!(
            base.join("extensions/future-ext/manifest.json").is_file(),
            "高 schemaVersion 扩展应保留"
        );
        assert!(
            report
                .warnings
                .iter()
                .any(|w| w.contains("future-ext") && w.contains("跳过贡献但保留包")),
            "应有扩展版本告警：{:?}",
            report.warnings
        );
        assert!(report.skipped.iter().any(|p| p == "extensions/future-ext"));

        let _ = std::fs::remove_dir_all(inbox);
    }

    #[test]
    fn 导入含未知字段settings拒绝未知并落盘已知() {
        let _guard = MIGRATION_TEST_LOCK.lock().unwrap();
        let base = import_source_base("import_unknown");
        let inbox = setup_inbox("import_unknown");
        inject_inbox(&inbox);

        let manifest = serde_json::json!({"schemaVersion": 1, "hostVersion": "0.4.0"});
        let settings = br#"{"theme":"dark","legacyUnknownKey":123,"fontSize":22}"#;
        let files: Vec<(&str, &[u8])> = vec![("user/settings.json", settings)];
        let zip_path = base.join("pkg.zip");
        write_migration_zip_at(&zip_path, &manifest, &files);

        let report = import_migration_package_at(&base, &zip_path).unwrap();

        let config = crate::config::load_config_at(&base).unwrap();
        assert_eq!(config.theme.as_deref(), Some("dark"), "已知字段应落盘");
        assert_eq!(config.font_size, Some(22.0), "已知字段应落盘");
        assert!(
            report
                .warnings
                .iter()
                .any(|w| w.contains("legacyUnknownKey") && w.contains("未知字段")),
            "未知字段应被告警：{:?}",
            report.warnings
        );
        let user_raw = std::fs::read_to_string(crate::config::user_path(&base)).unwrap();
        assert!(
            !user_raw.contains("legacyUnknownKey"),
            "未知字段不得落盘：{user_raw}"
        );

        let _ = std::fs::remove_dir_all(inbox);
    }

    #[test]
    fn 导入拒绝含穿越条目的zip() {
        let _guard = MIGRATION_TEST_LOCK.lock().unwrap();
        let base = import_source_base("import_traversal");
        let inbox = setup_inbox("import_traversal");
        inject_inbox(&inbox);

        let zip_path = base.join("evil.zip");
        let file = std::fs::File::create(&zip_path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("../evil.txt", options).unwrap();
        zip.write_all(b"boom").unwrap();
        zip.finish().unwrap();

        let err = import_migration_package_at(&base, &zip_path).expect_err("穿越条目应被拒绝");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(
            !base.parent().unwrap().join("evil.txt").exists(),
            "穿越文件不应落盘"
        );

        let _ = std::fs::remove_dir_all(inbox);
    }

    #[test]
    fn 导入零执行不运行包内脚本() {
        let _guard = MIGRATION_TEST_LOCK.lock().unwrap();
        let base = import_source_base("import_noexec");
        let inbox = setup_inbox("import_noexec");
        inject_inbox(&inbox);

        let manifest = serde_json::json!({"schemaVersion": 1, "hostVersion": "0.4.0"});
        let script = b"#!/bin/sh\ntouch /tmp/biaoyue_should_not_run\n";
        let files: Vec<(&str, &[u8])> = vec![
            ("extensions/imported-ext/manifest.json", br#"{"id":"imported-ext","name":"x","version":"1.0.0","description":"d","source":"user","schemaVersion":2}"#),
            ("extensions/imported-ext/SKILL.md", "# x\n".as_bytes()),
            ("extensions/imported-ext/run.sh", script),
        ];
        let zip_path = base.join("pkg.zip");
        write_migration_zip_at(&zip_path, &manifest, &files);

        import_migration_package_at(&base, &zip_path).unwrap();

        assert!(
            base.join("extensions/imported-ext/run.sh").is_file(),
            "脚本应作为普通数据保留"
        );
        let marker = std::path::Path::new("/tmp/biaoyue_should_not_run");
        assert!(!marker.exists(), "包内脚本不得被执行");

        let _ = std::fs::remove_file(marker).ok();
        let _ = std::fs::remove_dir_all(inbox);
    }

    // ── 冲突 diff 与同名包替换（MIG-4）─────────────────────────

    #[test]
    fn 预览迁移导入按新增覆盖跳过分类() {
        let _guard = MIGRATION_TEST_LOCK.lock().unwrap();
        let base = import_source_base("preview_diff");
        let inbox = setup_inbox("preview_diff");
        inject_inbox(&inbox);
        write_package(&base, "existing-ext", "user", "既有扩展");

        let manifest = serde_json::json!({"schemaVersion": 1, "hostVersion": "0.4.0"});
        let files: Vec<(&str, &[u8])> = vec![
            ("user/settings.json", br#"{"theme":"dark"}"#),
            (
                "extensions/existing-ext/manifest.json",
                r#"{"id":"existing-ext","name":"既有扩展","version":"2.0.0","description":"d","source":"user","schemaVersion":2}"#.as_bytes(),
            ),
            ("extensions/existing-ext/SKILL.md", "# 既有扩展 v2\n".as_bytes()),
            (
                "extensions/fresh-ext/manifest.json",
                r#"{"id":"fresh-ext","name":"新扩展","version":"1.0.0","description":"d","source":"user","schemaVersion":2}"#.as_bytes(),
            ),
            ("extensions/fresh-ext/SKILL.md", "# 新扩展\n".as_bytes()),
            (
                "extensions/future-ext/manifest.json",
                r#"{"id":"future-ext","name":"未来扩展","version":"1.0.0","description":"d","source":"user","schemaVersion":9}"#.as_bytes(),
            ),
            ("extensions/future-ext/SKILL.md", "# 未来扩展\n".as_bytes()),
            ("snippets/weekly.md", "---\nid: weekly\n---\n正文".as_bytes()),
            ("theme.toml", b"[tokens]\naccent = \"#c2410c\""),
        ];
        let zip_path = base.join("pkg.zip");
        write_migration_zip_at(&zip_path, &manifest, &files);

        let diff = preview_migration_import_at(&base, &zip_path).unwrap();

        assert!(
            diff.added.iter().any(|p| p == "extensions/fresh-ext"),
            "新扩展应为新增：{:?}",
            diff.added
        );
        assert!(
            diff.overwritten
                .iter()
                .any(|p| p == "extensions/existing-ext"),
            "同名扩展应为覆盖：{:?}",
            diff.overwritten
        );
        assert!(
            diff.overwritten.iter().any(|p| p == "user/settings.json"),
            "已存在的 settings 应为覆盖：{:?}",
            diff.overwritten
        );
        assert!(
            diff.added.iter().any(|p| p == "snippets"),
            "缺失目录应为新增：{:?}",
            diff.added
        );
        assert!(
            diff.skipped.iter().any(|p| p == "extensions/future-ext"),
            "高 schemaVersion 扩展应为跳过：{:?}",
            diff.skipped
        );
        assert!(!base.join("extensions/fresh-ext").exists(), "预览不得落盘");
        assert!(!base.join("snippets").exists(), "预览不得创建目录");

        let _ = std::fs::remove_dir_all(inbox);
    }

    #[test]
    fn 预览迁移导入缺失manifest的扩展归跳过() {
        let _guard = MIGRATION_TEST_LOCK.lock().unwrap();
        let base = import_source_base("preview_bad_manifest");
        let inbox = setup_inbox("preview_bad_manifest");
        inject_inbox(&inbox);

        let manifest = serde_json::json!({"schemaVersion": 1, "hostVersion": "0.4.0"});
        let files: Vec<(&str, &[u8])> = vec![
            (
                "extensions/broken-ext/SKILL.md",
                "# 缺 manifest\n".as_bytes(),
            ),
            ("extensions/bad-json-ext/manifest.json", b"{ not json"),
            ("extensions/bad-json-ext/SKILL.md", "# x\n".as_bytes()),
        ];
        let zip_path = base.join("pkg.zip");
        write_migration_zip_at(&zip_path, &manifest, &files);

        let diff = preview_migration_import_at(&base, &zip_path).unwrap();

        assert!(
            diff.skipped.iter().any(|p| p == "extensions/broken-ext"),
            "缺 manifest 应为跳过：{:?}",
            diff.skipped
        );
        assert!(
            diff.skipped.iter().any(|p| p == "extensions/bad-json-ext"),
            "manifest 非法应为跳过：{:?}",
            diff.skipped
        );

        let _ = std::fs::remove_dir_all(inbox);
    }

    #[test]
    fn 同名扩展替换前备份旧包到快照() {
        let _guard = MIGRATION_TEST_LOCK.lock().unwrap();
        let base = import_source_base("replace_backup");
        let inbox = setup_inbox("replace_backup");
        inject_inbox(&inbox);
        let old_dir = write_package(&base, "same-ext", "user", "旧版扩展");
        std::fs::write(old_dir.join("SKILL.md"), "# 旧版正文\n").unwrap();

        let manifest = serde_json::json!({"schemaVersion": 1, "hostVersion": "0.4.0"});
        let files: Vec<(&str, &[u8])> = vec![
            (
                "extensions/same-ext/manifest.json",
                r#"{"id":"same-ext","name":"新版扩展","version":"2.0.0","description":"d","source":"user","schemaVersion":2}"#.as_bytes(),
            ),
            ("extensions/same-ext/SKILL.md", "# 新版正文\n".as_bytes()),
        ];
        let zip_path = base.join("pkg.zip");
        write_migration_zip_at(&zip_path, &manifest, &files);

        let report = import_migration_package_at(&base, &zip_path).unwrap();

        let backups = snapshots_dir_base(&base).join("extensions");
        let entries: Vec<String> = std::fs::read_dir(&backups)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        let backup = entries
            .iter()
            .find(|name| name.starts_with("same-ext-"))
            .expect("同名包替换前应产生备份");
        let backup_dir = backups.join(backup);
        assert!(
            backup_dir.join(MANIFEST_FILE).is_file(),
            "备份应含 manifest.json"
        );
        assert!(backup_dir.join(SKILL_FILE).is_file(), "备份应含 SKILL.md");
        assert_eq!(
            std::fs::read_to_string(backup_dir.join(SKILL_FILE)).unwrap(),
            "# 旧版正文\n",
            "备份应为旧包内容"
        );
        assert!(
            report
                .overwritten
                .iter()
                .any(|p| p == "extensions/same-ext"),
            "同名包应记为覆盖：{:?}",
            report.overwritten
        );
        assert_eq!(
            std::fs::read_to_string(base.join("extensions/same-ext/SKILL.md")).unwrap(),
            "# 新版正文\n",
            "新包应已替换落盘"
        );

        let _ = std::fs::remove_dir_all(inbox);
    }

    #[test]
    fn 同名扩展备份失败中止且旧包原状() {
        let _guard = MIGRATION_TEST_LOCK.lock().unwrap();
        let base = import_source_base("replace_backup_fail");
        let inbox = setup_inbox("replace_backup_fail");
        inject_inbox(&inbox);
        let old_dir = write_package(&base, "same-ext", "user", "旧版扩展");
        let old_skill = "# 旧版正文\n";
        std::fs::write(old_dir.join("SKILL.md"), old_skill).unwrap();

        // 让 snapshots/extensions 变成文件，copy_dir 必然失败 → 备份失败。
        let snapshots = snapshots_dir_base(&base);
        std::fs::create_dir_all(&snapshots).unwrap();
        std::fs::write(snapshots.join("extensions"), b"not a dir").unwrap();

        let manifest = serde_json::json!({"schemaVersion": 1, "hostVersion": "0.4.0"});
        let files: Vec<(&str, &[u8])> = vec![
            (
                "extensions/same-ext/manifest.json",
                r#"{"id":"same-ext","name":"新版扩展","version":"2.0.0","description":"d","source":"user","schemaVersion":2}"#.as_bytes(),
            ),
            ("extensions/same-ext/SKILL.md", "# 新版正文\n".as_bytes()),
        ];
        let zip_path = base.join("pkg.zip");
        write_migration_zip_at(&zip_path, &manifest, &files);

        let err = import_migration_package_at(&base, &zip_path).expect_err("备份失败应中止导入");
        assert!(
            matches!(err, AppError::Validation { .. }),
            "应为校验错误：{err:?}"
        );
        assert_eq!(
            std::fs::read_to_string(base.join("extensions/same-ext/SKILL.md")).unwrap(),
            old_skill,
            "备份失败时旧包应保持原状"
        );

        let _ = std::fs::remove_dir_all(inbox);
    }

    // ── profile 包导入（SP-2）─────────────────────────────────────

    fn write_profile_pkg(base: &Path, profiles: &[(&str, &str)]) -> PathBuf {
        let manifest =
            serde_json::json!({"schemaVersion": 1, "hostVersion": "0.4.0", "profiles": []});
        let mut files: Vec<(&str, &[u8])> = Vec::new();
        for (id, body) in profiles {
            files.push((
                Box::leak(format!("profiles/{id}.json").into_boxed_str()) as &str,
                body.as_bytes(),
            ));
        }
        let zip_path = base.join("profile-pkg.zip");
        write_migration_zip_at(&zip_path, &manifest, &files);
        zip_path
    }

    #[test]
    fn profile包diff列出profile定义的三分类() {
        let dir = temp_base("profile_pkg_diff");
        let base = dir.path().to_path_buf();
        crate::surfaces::write_profile_at(
            &base,
            &crate::surfaces::Profile {
                id: "work".into(),
                label: "已有工作".into(),
                overrides: Default::default(),
            },
        )
        .unwrap();

        let zip_path = write_profile_pkg(
            &base,
            &[
                ("work", r#"{"id":"work","label":"新工作","overrides":{}}"#),
                ("home", r#"{"id":"home","label":"家里","overrides":{}}"#),
            ],
        );

        let diff = preview_profile_diff_at(&base, &zip_path).unwrap();
        assert_eq!(diff.profiles.len(), 2, "{diff:?}");
        let work = diff.profiles.iter().find(|p| p.id == "work").unwrap();
        assert_eq!(work.kind, "overwritten");
        assert_eq!(work.label, "新工作");
        let home = diff.profiles.iter().find(|p| p.id == "home").unwrap();
        assert_eq!(home.kind, "added");
    }

    #[test]
    fn profile包导入落盘并可切active且失败回滚() {
        let dir = temp_base("profile_pkg_import");
        let base = dir.path().to_path_buf();
        write_toolbar_settings(&base, &["format-bold"]);

        let zip_path = write_profile_pkg(
            &base,
            &[(
                "work",
                r#"{"id":"work","label":"工作","overrides":{"menus":{"items":[{"id":"pane-source","label":"profile 层"}]}}}"#,
            )],
        );

        let ids = import_profile_package_at(&base, &zip_path, true).unwrap();
        assert_eq!(ids, vec!["work".to_string()]);
        assert!(
            crate::surfaces::profile_path(&base, "work")
                .unwrap()
                .is_file(),
            "profiles/work.json 应落盘"
        );
        assert_eq!(
            crate::surfaces::active_profile_at(&base).as_deref(),
            Some("work"),
            "导入后应切到该 profile"
        );

        // 有效集合应并入 profile 层
        let menus =
            crate::surfaces::load_surface(crate::surfaces::find_surface("menus").unwrap(), &base);
        assert!(
            menus
                .items
                .iter()
                .any(|v| v.get("label").and_then(|v| v.as_str()) == Some("profile 层")),
            "profile 层应生效：{:?}",
            menus.items
        );

        // 失败回滚：state 目录被占用 → 导入回滚，profile 不落盘
        let dir2 = temp_base("profile_pkg_rollback");
        let base2 = dir2.path().to_path_buf();
        let zip2 = write_profile_pkg(
            &base2,
            &[("home", r#"{"id":"home","label":"家里","overrides":{}}"#)],
        );
        let blocker = base2.join("state");
        std::fs::write(&blocker, "not a dir").unwrap();
        let err = import_profile_package_at(&base2, &zip2, true).expect_err("写 state 应失败");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        let _ = std::fs::remove_file(&blocker);
        assert!(
            !crate::surfaces::profile_path(&base2, "home")
                .unwrap()
                .exists(),
            "回滚后 profile 不应落盘"
        );
    }

    #[test]
    fn profile包导出含profiles定义() {
        let dir = temp_base("profile_pkg_export");
        let base = dir.path().to_path_buf();
        crate::surfaces::write_profile_at(
            &base,
            &crate::surfaces::Profile {
                id: "work".into(),
                label: "工作".into(),
                overrides: Default::default(),
            },
        )
        .unwrap();

        let zip_path = export_profile_package_at(&base, "0.4.0").unwrap();
        let names = profile_zip_names(Path::new(&zip_path));
        assert!(
            names.contains(&"profiles/work.json".to_string()),
            "导出应含 profiles/work.json：{names:?}"
        );

        let archive = std::fs::File::open(Path::new(&zip_path)).unwrap();
        let mut zip = zip::ZipArchive::new(archive).unwrap();
        let mut manifest = String::new();
        use std::io::Read as _;
        zip.by_name(MANIFEST_FILE)
            .unwrap()
            .read_to_string(&mut manifest)
            .unwrap();
        let value: serde_json::Value = serde_json::from_str(&manifest).unwrap();
        assert_eq!(value["profiles"][0]["id"], "work", "{manifest}");
    }

    // ── set_active_theme（theme-pack-batch T5）─────────────────────

    #[test]
    fn set_active_theme_writes_active_theme_id_and_returns_config() {
        let dir = temp_base("set_active_theme");
        let base = dir.path().to_path_buf();
        write_user(&base, r#"{"theme":"light"}"#);
        write_theme_package(&base, "user-theme", "用户主题");

        let config = set_active_theme_at(&base, Some("user-theme")).unwrap();
        assert_eq!(config.active_theme_id.as_deref(), Some("user-theme"));

        let user_raw = std::fs::read_to_string(crate::config::user_path(&base)).unwrap();
        let user: serde_json::Value = serde_json::from_str(&user_raw).unwrap();
        assert_eq!(user["activeThemeId"], serde_json::json!("user-theme"));

        let reloaded = crate::config::load_config_at(&base).unwrap();
        assert_eq!(reloaded.active_theme_id.as_deref(), Some("user-theme"));
    }

    #[test]
    fn set_active_theme_none_clears_to_builtin_base() {
        let dir = temp_base("set_active_theme_none");
        let base = dir.path().to_path_buf();
        write_user(&base, r#"{"activeThemeId":"user-theme"}"#);

        let config = set_active_theme_at(&base, None).unwrap();
        assert_eq!(config.active_theme_id, None);

        let user_raw = std::fs::read_to_string(crate::config::user_path(&base)).unwrap();
        let user: serde_json::Value = serde_json::from_str(&user_raw).unwrap();
        assert!(user.get("activeThemeId").is_none(), "{user_raw}");
    }

    #[test]
    fn set_active_theme_blank_string_clears_to_builtin_base() {
        let dir = temp_base("set_active_theme_blank");
        let base = dir.path().to_path_buf();
        write_user(&base, r#"{"activeThemeId":"user-theme"}"#);

        let config = set_active_theme_at(&base, Some("   ")).unwrap();
        assert_eq!(config.active_theme_id, None);
    }

    #[test]
    fn set_active_theme_unknown_id_is_accepted_and_persisted() {
        let dir = temp_base("set_active_theme_unknown");
        let base = dir.path().to_path_buf();
        write_user(&base, r#"{"theme":"light"}"#);

        let config = set_active_theme_at(&base, Some("missing-theme")).unwrap();
        assert_eq!(config.active_theme_id.as_deref(), Some("missing-theme"));
    }

    #[test]
    fn set_active_theme_rejects_illegal_id_and_keeps_previous() {
        let dir = temp_base("set_active_theme_illegal");
        let base = dir.path().to_path_buf();
        write_user(&base, r#"{"activeThemeId":"user-theme"}"#);

        let err = set_active_theme_at(&base, Some("Bad_Id")).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");

        let after = std::fs::read_to_string(crate::config::user_path(&base)).unwrap();
        assert_eq!(after, r#"{"activeThemeId":"user-theme"}"#, "非法值不得落盘");
    }

    // ── asset 层（content-pack-festival-themes 票3 / 设计 D1）────────────

    fn write_asset_package(
        base: &Path,
        id: &str,
        assets: serde_json::Value,
        files: &[(&str, &[u8])],
    ) -> PathBuf {
        let src = base.join("incoming").join(id);
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(
            src.join(MANIFEST_FILE),
            serde_json::json!({
                "id": id,
                "name": format!("{id} 素材包"),
                "version": "1.0.0",
                "description": "d",
                "source": "user",
                "kind": "asset",
                "contributes": {"assets": assets},
                "permissions": ["asset:read"],
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(src.join(SKILL_FILE), "# 素材包\n").unwrap();
        for (rel, data) in files {
            let path = src.join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, data).unwrap();
        }
        src
    }

    #[test]
    fn asset_entry_kind_closed_set_and_extension_whitelist() {
        let image = serde_json::json!({"id": "bg", "path": "assets/bg.png", "kind": "image"});
        assert!(crate::extensions::validate_asset_entry(&image).is_ok());

        for (kind, ok_ext, bad_ext) in [
            ("font", "ttf", "png"),
            ("audio", "mp3", "ttf"),
            ("texture", "ktx2", "mp3"),
        ] {
            assert!(
                crate::extensions::validate_asset_entry(&serde_json::json!({
                    "id": "a", "path": format!("assets/a.{ok_ext}"), "kind": kind
                }))
                .is_ok(),
                "{kind} 应接受 .{ok_ext}"
            );
            let err = crate::extensions::validate_asset_entry(&serde_json::json!({
                "id": "a", "path": format!("assets/a.{bad_ext}"), "kind": kind
            }))
            .expect_err("跨 kind 扩展名应被拒");
            assert!(err.contains(kind), "got {err}");
        }

        let unknown = crate::extensions::validate_asset_entry(&serde_json::json!({
            "id": "a", "path": "assets/a.png", "kind": "video"
        }))
        .expect_err("未知 kind 应被拒");
        assert!(unknown.contains("video"), "got {unknown}");

        let missing = crate::extensions::validate_asset_entry(&serde_json::json!({
            "id": "a", "path": "assets/a.png"
        }))
        .expect_err("缺 kind 应被拒");
        assert!(missing.contains("kind"), "got {missing}");
    }

    #[test]
    fn asset_entry_rejects_external_and_script_fields() {
        for field in ["url", "http", "//"] {
            let err = crate::extensions::validate_asset_entry(&serde_json::json!({
                "id": "a", "path": "assets/a.png", "kind": "image", field: "https://x"
            }))
            .expect_err("外链字段应被拒");
            assert!(err.contains(field), "got {err}");
        }
        for ext in ["js", "mjs", "wasm", "html"] {
            let err = crate::extensions::validate_asset_entry(&serde_json::json!({
                "id": "a", "path": format!("assets/a.{ext}"), "kind": "image"
            }))
            .expect_err(".js/.mjs/.wasm/.html 应被拒");
            assert!(err.contains(ext), "got {err}");
        }
        let no_ext = crate::extensions::validate_asset_entry(&serde_json::json!({
            "id": "a", "path": "assets/a", "kind": "image"
        }))
        .expect_err("无扩展名应被拒");
        assert!(no_ext.contains("扩展名"), "got {no_ext}");
    }

    #[test]
    fn asset_package_imports_and_lists_by_kind() {
        let dir = temp_base("asset-import");
        let base = dir.path().to_path_buf();
        let src = write_asset_package(
            &base,
            "festival-art",
            serde_json::json!([
                {"id": "bg", "path": "assets/bg.png", "kind": "image"},
                {"id": "lantern-font", "path": "assets/lantern.ttf", "kind": "font"}
            ]),
            &[
                ("assets/bg.png", b"png".as_slice()),
                ("assets/lantern.ttf", b"ttf".as_slice()),
            ],
        );

        let package = import_extension_package_at(&base, src.to_str().unwrap()).unwrap();
        assert_eq!(package.kind, "asset");
        assert!(package.warnings.is_empty(), "got {:?}", package.warnings);

        let (merged, warnings) = enabled_contributions(&base);
        assert!(warnings.is_empty(), "got {warnings:?}");
        assert_eq!(merged.assets.len(), 2, "素材应进入宿主解释集合");
        let image = merged
            .assets
            .iter()
            .find(|entry| entry["kind"] == serde_json::json!("image"))
            .expect("image 素材应在");
        assert_eq!(image["path"], serde_json::json!("assets/bg.png"));
        assert!(merged
            .assets
            .iter()
            .any(|entry| entry["kind"] == serde_json::json!("font")));
    }

    #[test]
    fn asset_package_rejects_bad_entry_with_aggregated_warning() {
        let dir = temp_base("asset-bad-entry");
        let base = dir.path().to_path_buf();
        let src = write_asset_package(
            &base,
            "festival-art",
            serde_json::json!([
                {"id": "ok", "path": "assets/ok.png", "kind": "image"},
                {"id": "bad-js", "path": "assets/x.js", "kind": "image"},
                {"id": "bad-url", "path": "assets/y.png", "kind": "image",
                 "url": "https://x"}
            ]),
            &[("assets/ok.png", b"png".as_slice())],
        );

        let err = import_extension_package_at(&base, src.to_str().unwrap())
            .expect_err("含禁入项的素材包应整体拒绝");
        let context = format!("{err:?}");
        assert!(matches!(err, AppError::Validation { .. }), "got {context}");
        assert!(
            context.contains("bad-js") && context.contains("js"),
            "got {context}"
        );
        assert!(
            context.contains("bad-url") && context.contains("url"),
            "got {context}"
        );
        assert!(
            !base.join("extensions").join("festival-art").exists(),
            "拒绝后不得留下半装包"
        );
    }

    #[test]
    fn asset_package_over_entry_limit_is_rejected_without_residue() {
        let dir = temp_base("asset-too-many");
        let base = dir.path().to_path_buf();
        let assets: Vec<serde_json::Value> = (0..(MAX_ASSET_ENTRIES + 1))
            .map(|i| {
                serde_json::json!({"id": format!("a{i}"), "path": format!("assets/a{i}.png"),
                                   "kind": "image"})
            })
            .collect();
        let src = write_asset_package(&base, "festival-art", serde_json::Value::Array(assets), &[]);

        let err = import_extension_package_at(&base, src.to_str().unwrap())
            .expect_err("超过条目上限应整体拒绝");
        let context = format!("{err:?}");
        assert!(context.contains("条目数"), "got {context}");
        assert!(
            !base.join("extensions").join("festival-art").exists(),
            "越界后不得留下残留目录"
        );
        let extensions = base.join("extensions");
        let residue = std::fs::read_dir(&extensions)
            .map(|read| {
                read.flatten()
                    .filter(|e| e.file_name().to_string_lossy().starts_with(".tmp-"))
                    .count()
            })
            .unwrap_or(0);
        assert_eq!(residue, 0, "不得留下 .tmp- 暂存目录");
    }

    #[test]
    fn asset_package_over_file_limit_is_rejected_without_residue() {
        let dir = temp_base("asset-huge-file");
        let base = dir.path().to_path_buf();
        let src = write_asset_package(
            &base,
            "festival-art",
            serde_json::json!([{"id": "bg", "path": "assets/bg.png", "kind": "image"}]),
            &[(
                "assets/bg.png",
                vec![0u8; (MAX_ASSET_FILE_BYTES + 1) as usize].as_slice(),
            )],
        );

        let err = import_extension_package_at(&base, src.to_str().unwrap())
            .expect_err("超过单文件上限应整体拒绝");
        let context = format!("{err:?}");
        assert!(context.contains("单文件"), "got {context}");
        assert!(
            !base.join("extensions").join("festival-art").exists(),
            "越界后不得留下残留目录"
        );
    }

    #[test]
    fn asset_package_over_total_limit_is_rejected_without_residue() {
        let dir = temp_base("asset-huge-total");
        let base = dir.path().to_path_buf();
        let per = MAX_ASSET_FILE_BYTES / 2 + 1;
        let count = MAX_ASSET_TOTAL_BYTES / per + 1;
        let assets: Vec<serde_json::Value> = (0..count)
            .map(|i| {
                serde_json::json!({"id": format!("a{i}"), "path": format!("assets/a{i}.png"),
                                   "kind": "image"})
            })
            .collect();
        let files: Vec<(String, Vec<u8>)> = (0..count)
            .map(|i| (format!("assets/a{i}.png"), vec![0u8; per as usize]))
            .collect();
        let refs: Vec<(&str, &[u8])> = files
            .iter()
            .map(|(rel, data)| (rel.as_str(), data.as_slice()))
            .collect();
        let src = write_asset_package(
            &base,
            "festival-art",
            serde_json::Value::Array(assets),
            &refs,
        );

        let err = import_extension_package_at(&base, src.to_str().unwrap())
            .expect_err("超过总尺寸上限应整体拒绝");
        let context = format!("{err:?}");
        assert!(context.contains("总字节"), "got {context}");
        assert!(
            !base.join("extensions").join("festival-art").exists(),
            "越界后不得留下残留目录"
        );
    }

    #[test]
    fn asset_package_rejects_missing_file_entry() {
        let dir = temp_base("asset-missing-file");
        let base = dir.path().to_path_buf();
        let src = write_asset_package(
            &base,
            "festival-art",
            serde_json::json!([{"id": "bg", "path": "assets/bg.png", "kind": "image"}]),
            &[],
        );

        let err = import_extension_package_at(&base, src.to_str().unwrap())
            .expect_err("清单指向不存在的文件应整体拒绝");
        let context = format!("{err:?}");
        assert!(context.contains("不存在"), "got {context}");
    }

    #[test]
    fn non_asset_package_skips_asset_volume_gate() {
        let dir = temp_base("asset-gate-scope");
        let base = dir.path().to_path_buf();
        let src = base.join("incoming").join("theme-pack");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(
            src.join(MANIFEST_FILE),
            serde_json::json!({
                "id": "theme-pack",
                "name": "主题包",
                "version": "1.0.0",
                "description": "d",
                "source": "user",
                "kind": "theme",
                "contributes": {"theme": {"--app-bg": "#101010"}},
                "permissions": ["theme:write"],
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(src.join(SKILL_FILE), "# 主题包\n").unwrap();
        std::fs::write(
            src.join("big.bin"),
            vec![0u8; (MAX_ASSET_FILE_BYTES + 1) as usize],
        )
        .unwrap();

        let package = import_extension_package_at(&base, src.to_str().unwrap())
            .expect("非素材包不受素材体积门约束");
        assert_eq!(package.kind, "theme");
    }
}
