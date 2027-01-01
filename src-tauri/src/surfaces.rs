//! 数据面注册与加载（design D1/D3/D4）。
//!
//! 数据面 = 「宿主声明默认集合 + 用户覆盖」的可配置面。面由 `SURFACES`
//! 登记表驱动：新增面只追加一行 `SurfaceSpec` + 一个默认文件，不改任何 match。
//! 本变更登记三面：
//! - `html-toolbar`：横向工具条按钮集合与顺序（形状 `toolbar`）；
//! - `menus`：六处菜单（格头 / AI 窗格 / 导出子菜单 / 页签右键 / 预览右键 /
//!   AI 浮窗预设）的项集合、顺序、启停与文案（形状 `menu`）；
//! - `icons`：UI 图标集合（概念键 / label / path 组，形状 `icon`）。
//!
//! 默认集合的唯一来源是仓库内 `resources/<id>.default.json`（`include_str!`
//! 内嵌 + 首次运行物化到 `defaults/surfaces/`）。前端不再保留兜底常量，避免
//! 默认源双真相。
//!
//! 语义（DS-1 / DS-4）：
//! - 物化：首次运行把内嵌默认写到 `defaults/surfaces/<id>.json`；
//!   同版本内已存在不覆盖；解析失败视为缺失并重建。
//! - 升级迁移：内嵌默认随版本变更时 `refresh_stale_defaults` 在启动阶段按
//!   内容比对重建过期物化文件（旧值先落面快照，可回滚），并以
//!   `defaults/surfaces/.defaults-version` 标记把迁移限定为每版本一次。
//! - 校验：每个面按自己的形状校验（缺字段 / 类型错 / 未知 action 过滤，
//!   聚合为一条告警）；有效集合不因单个非法项整体失败。
//! - 合并：有效集合 = 物化默认 ← 用户覆盖；未知 id 过滤并聚合为一条告警；
//!   覆盖为空 / 全非法回落默认。
//! - 容错：默认文件损坏（非法 JSON / 形状不对）回落内嵌默认，不 panic。
//!
//! 面级事件（DS-2 / DS-5）：`spawn_surfaces_watcher` 用 500ms `(mtime, len)`
//! 指纹去抖监听面文件与 user 覆盖，变化时只发 `surfaces-changed(id)`，
//! 不发全量 `config-changed`。

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::SystemTime;
use tauri::{AppHandle, Emitter};
use tracing::{info, warn};

use crate::config::config_base;
use crate::errors::AppError;

/// 面项形状。`menu` 由 T2 追加，`icon` 由 T3 追加，`capsule` 由 T4 追加，
/// `care-scale` 由 pane-tuning-values-v1 / 1.1 追加，`pane-modes` 由 1.2 追加，
/// `keybinding` 由 surface-migration-batch2-v1 / 1.1 追加，`underline-style`
/// 由 surface-profiles-batch / D5 追加。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SurfaceShape {
    Toolbar,
    Menu,
    Icon,
    Capsule,
    ReaderPreset,
    CareScale,
    PaneMode,
    Keybinding,
    NewDoc,
    UnderlineStyle,
    FestivalRule,
}

/// 面合并策略（声明层；`load_surface` 仍按 `shape` 分派）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MergeStrategy {
    ItemsReplace,
    ByGroup,
    ObjectMerge,
    ById,
}

impl MergeStrategy {
    pub fn as_str(self) -> &'static str {
        match self {
            MergeStrategy::ItemsReplace => "items-replace",
            MergeStrategy::ByGroup => "by-group",
            MergeStrategy::ObjectMerge => "object-merge",
            MergeStrategy::ById => "by-id",
        }
    }
}

/// 未知项处理策略。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UnknownPolicy {
    Filter,
}

impl UnknownPolicy {
    pub fn as_str(self) -> &'static str {
        match self {
            UnknownPolicy::Filter => "filter",
        }
    }
}

/// 变更生效方式。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReloadPolicy {
    Watcher,
}

impl ReloadPolicy {
    pub fn as_str(self) -> &'static str {
        match self {
            ReloadPolicy::Watcher => "watcher",
        }
    }
}

/// 默认集合来源。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DefaultSource {
    Embedded,
    Dir,
    Package,
}

impl DefaultSource {
    pub fn as_str(self) -> &'static str {
        match self {
            DefaultSource::Embedded => "embedded",
            DefaultSource::Dir => "dir",
            DefaultSource::Package => "package",
        }
    }
}

/// 快照策略。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SnapshotPolicy {
    Enabled,
}

impl SnapshotPolicy {
    pub fn as_str(self) -> &'static str {
        match self {
            SnapshotPolicy::Enabled => "enabled",
        }
    }
}

/// 单个已登记面：id、默认文件名、项形状与声明式元数据。校验器随形状而定；
/// 元数据只描述行为，不参与 `load_surface` 分派。
#[derive(Debug, PartialEq, Eq)]
pub struct SurfaceSpec {
    pub id: &'static str,
    pub default_file: &'static str,
    pub shape: SurfaceShape,
    pub merge: MergeStrategy,
    pub unknown_policy: UnknownPolicy,
    pub reload: ReloadPolicy,
    pub default_source: DefaultSource,
    pub snapshot: SnapshotPolicy,
}

/// 面登记表（唯一真相源；前端 `SUPPORTED_SURFACES` 由对账测试与本表锁定）。
pub static SURFACES: &[SurfaceSpec] = &[
    SurfaceSpec {
        id: "html-toolbar",
        default_file: "html-toolbar.json",
        shape: SurfaceShape::Toolbar,
        merge: MergeStrategy::ItemsReplace,
        unknown_policy: UnknownPolicy::Filter,
        reload: ReloadPolicy::Watcher,
        default_source: DefaultSource::Embedded,
        snapshot: SnapshotPolicy::Enabled,
    },
    SurfaceSpec {
        id: "menus",
        default_file: "menus.json",
        shape: SurfaceShape::Menu,
        merge: MergeStrategy::ByGroup,
        unknown_policy: UnknownPolicy::Filter,
        reload: ReloadPolicy::Watcher,
        default_source: DefaultSource::Embedded,
        snapshot: SnapshotPolicy::Enabled,
    },
    SurfaceSpec {
        id: "icons",
        default_file: "icons.json",
        shape: SurfaceShape::Icon,
        merge: MergeStrategy::ObjectMerge,
        unknown_policy: UnknownPolicy::Filter,
        reload: ReloadPolicy::Watcher,
        default_source: DefaultSource::Embedded,
        snapshot: SnapshotPolicy::Enabled,
    },
    SurfaceSpec {
        id: "capsules",
        default_file: "capsules.json",
        shape: SurfaceShape::Capsule,
        // DS-7：胶囊覆盖数组是全量清单（「只留三个按钮」），顺序即语义，
        // 未列出的默认项不补回——与 reader-presets / care-scale / pane-modes
        // 的「按 id 并入」不同，保持 ItemsReplace。
        merge: MergeStrategy::ItemsReplace,
        unknown_policy: UnknownPolicy::Filter,
        reload: ReloadPolicy::Watcher,
        default_source: DefaultSource::Embedded,
        snapshot: SnapshotPolicy::Enabled,
    },
    SurfaceSpec {
        id: "reader-presets",
        default_file: "reader-presets.json",
        shape: SurfaceShape::ReaderPreset,
        merge: MergeStrategy::ById,
        unknown_policy: UnknownPolicy::Filter,
        reload: ReloadPolicy::Watcher,
        default_source: DefaultSource::Embedded,
        snapshot: SnapshotPolicy::Enabled,
    },
    SurfaceSpec {
        id: "care-scale",
        default_file: "care-scale.json",
        shape: SurfaceShape::CareScale,
        merge: MergeStrategy::ById,
        unknown_policy: UnknownPolicy::Filter,
        reload: ReloadPolicy::Watcher,
        default_source: DefaultSource::Embedded,
        snapshot: SnapshotPolicy::Enabled,
    },
    SurfaceSpec {
        id: "pane-modes",
        default_file: "pane-modes.json",
        shape: SurfaceShape::PaneMode,
        merge: MergeStrategy::ById,
        unknown_policy: UnknownPolicy::Filter,
        reload: ReloadPolicy::Watcher,
        default_source: DefaultSource::Embedded,
        snapshot: SnapshotPolicy::Enabled,
    },
    SurfaceSpec {
        id: "keybindings",
        default_file: "keybindings.json",
        shape: SurfaceShape::Keybinding,
        merge: MergeStrategy::ById,
        unknown_policy: UnknownPolicy::Filter,
        reload: ReloadPolicy::Watcher,
        default_source: DefaultSource::Embedded,
        snapshot: SnapshotPolicy::Enabled,
    },
    SurfaceSpec {
        id: "new-doc",
        default_file: "new-doc.json",
        shape: SurfaceShape::NewDoc,
        merge: MergeStrategy::ItemsReplace,
        unknown_policy: UnknownPolicy::Filter,
        reload: ReloadPolicy::Watcher,
        default_source: DefaultSource::Embedded,
        snapshot: SnapshotPolicy::Enabled,
    },
    SurfaceSpec {
        id: "underline-styles",
        default_file: "underline-styles.json",
        shape: SurfaceShape::UnderlineStyle,
        merge: MergeStrategy::ById,
        unknown_policy: UnknownPolicy::Filter,
        reload: ReloadPolicy::Watcher,
        default_source: DefaultSource::Embedded,
        snapshot: SnapshotPolicy::Enabled,
    },
    SurfaceSpec {
        id: "festival-calendar",
        default_file: "festival-calendar.json",
        shape: SurfaceShape::FestivalRule,
        merge: MergeStrategy::ById,
        unknown_policy: UnknownPolicy::Filter,
        reload: ReloadPolicy::Watcher,
        default_source: DefaultSource::Embedded,
        snapshot: SnapshotPolicy::Enabled,
    },
];

pub fn find_surface(id: &str) -> Option<&'static SurfaceSpec> {
    SURFACES.iter().find(|spec| spec.id == id)
}

impl SurfaceShape {
    fn as_str(self) -> &'static str {
        match self {
            SurfaceShape::Toolbar => "toolbar",
            SurfaceShape::Menu => "menu",
            SurfaceShape::Icon => "icon",
            SurfaceShape::Capsule => "capsule",
            SurfaceShape::ReaderPreset => "reader-preset",
            SurfaceShape::CareScale => "care-scale",
            SurfaceShape::PaneMode => "pane-mode",
            SurfaceShape::Keybinding => "keybinding",
            SurfaceShape::NewDoc => "new-doc",
            SurfaceShape::UnderlineStyle => "underline-style",
            SurfaceShape::FestivalRule => "festival-rule",
        }
    }
}

impl SurfaceSpec {
    fn merge_strategy(&self) -> &'static str {
        self.merge.as_str()
    }

    /// 面元数据：供 `list_data_surfaces` 与后续 loader 共用。
    pub fn meta(&self) -> SurfaceMeta {
        let value: Value = serde_json::from_str(embedded_json(self)).unwrap_or(Value::Null);
        let example = value
            .get("items")
            .and_then(|v| v.as_array())
            .and_then(|items| items.first())
            .cloned()
            .map(|v| serde_json::to_string(&v).unwrap_or_default())
            .unwrap_or_default();
        SurfaceMeta {
            id: self.id,
            path: self.default_file,
            shape: self.shape.as_str(),
            merge: self.merge_strategy(),
            unknown_policy: self.unknown_policy.as_str(),
            reload: self.reload.as_str(),
            default_source: self.default_source.as_str(),
            snapshot: self.snapshot.as_str(),
            writable: true,
            schema_version: 1,
            example: example.chars().take(400).collect(),
        }
    }
}

/// 数据面元数据（AI 发现面用）。
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SurfaceMeta {
    pub id: &'static str,
    pub path: &'static str,
    pub shape: &'static str,
    pub merge: &'static str,
    pub unknown_policy: &'static str,
    pub reload: &'static str,
    pub default_source: &'static str,
    pub snapshot: &'static str,
    pub writable: bool,
    pub schema_version: u32,
    pub example: String,
}

pub fn surface_metas() -> Vec<SurfaceMeta> {
    SURFACES.iter().map(SurfaceSpec::meta).collect()
}

/// 工具条项，形状与前端 `ToolbarSlotItem` 对齐（id/label/icon/group）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SurfaceItem {
    pub id: String,
    pub label: String,
    pub icon: String,
    pub group: String,
}

/// 菜单项（design D2）：`action` 是代码侧动作 id——数据声明顺序 / 可见性 /
/// 文案，代码声明动作。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MenuItem {
    pub id: String,
    pub group: String,
    pub order: u32,
    pub label: String,
    pub icon: String,
    pub action: String,
    pub enabled: bool,
}

/// 胶囊项（design D2）：`id` 对应代码侧动作，`label`/`icon`/`order` 由面数据
/// 提供，`run` 由消费端按 id 分派。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CapsuleSpec {
    pub id: String,
    pub label: String,
    pub icon: String,
    pub order: u32,
    /// 所在行：top 上层 / bottom 下层；缺省 / 未知值回落 top（向后兼容）。
    pub row: String,
}

/// 阅读预设项（design D1）：三项阅读配置成组；`skin` 取四皮肤之一。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ReaderPresetSpec {
    pub id: String,
    pub label: String,
    pub font_size: u32,
    pub width: u32,
    pub skin: String,
}

/// 关爱缩放项（pane-tuning-values-v1 / DS-10）：`scale` 是 chrome 容器 zoom 倍率。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CareScaleSpec {
    pub id: String,
    pub label: String,
    pub scale: f64,
}

/// 窗格模式项（pane-tuning-values-v1 / DS-11）：热区高度 / 临时显现时长 /
/// 提示线厚度，边界见设计系统 §7.7。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PaneModeSpec {
    pub id: String,
    pub label: String,
    pub hotzone_px: u32,
    pub reveal_ms: u32,
    pub hint_line_px: u32,
}

/// 关爱缩放的取值边界（design-system §4.1：0.8–1.5，步长 0.05）。
pub const CARE_SCALE_MIN: f64 = 0.8;
pub const CARE_SCALE_MAX: f64 = 1.5;
pub const CARE_SCALE_STEP: f64 = 0.05;

/// 窗格模式的取值边界（design-system §7.7）。
pub const PANE_MODE_HOTZONE_MIN: u32 = 12;
pub const PANE_MODE_HOTZONE_MAX: u32 = 24;
pub const PANE_MODE_REVEAL_MIN: u32 = 1000;
pub const PANE_MODE_REVEAL_MAX: u32 = 10000;
pub const PANE_MODE_HINT_MIN: u32 = 0;
pub const PANE_MODE_HINT_MAX: u32 = 2;
/// `revealMs = 0`（不自动显现）仅非 hardcore 行允许。
pub const PANE_MODE_REVEAL_DISABLED_ID: &str = "hardcore";
/// 硬核心区高度为 0（无热区），不受热区下界约束。
pub const PANE_MODE_HARDCORE_HOTZONE: u32 = 0;

/// 阅读预设的取值边界（与 `src/lib/readerWidth.ts` 一致：480/1400/20）。
pub const READER_PRESET_FONT_MIN: u32 = 8;
pub const READER_PRESET_FONT_MAX: u32 = 96;
pub const READER_PRESET_WIDTH_MIN: u32 = 480;
pub const READER_PRESET_WIDTH_MAX: u32 = 1400;
pub const READER_PRESET_WIDTH_STEP: u32 = 20;
pub const READER_PRESET_SKINS: &[&str] = &["paper", "indigo", "moss", "clay"];

/// 内嵌默认文件（唯一默认源），按面 id 取。
fn embedded_json(spec: &SurfaceSpec) -> &'static str {
    match spec.shape {
        SurfaceShape::Toolbar => include_str!("resources/html-toolbar.default.json"),
        SurfaceShape::Menu => include_str!("resources/menus.default.json"),
        SurfaceShape::Icon => include_str!("resources/icons.default.json"),
        SurfaceShape::Capsule => include_str!("resources/capsules.default.json"),
        SurfaceShape::ReaderPreset => {
            include_str!("resources/reader-presets.default.json")
        }
        SurfaceShape::CareScale => include_str!("resources/care-scale.default.json"),
        SurfaceShape::PaneMode => include_str!("resources/pane-modes.default.json"),
        SurfaceShape::Keybinding => include_str!("resources/keybindings.default.json"),
        SurfaceShape::NewDoc => include_str!("resources/new-doc.default.json"),
        SurfaceShape::UnderlineStyle => {
            include_str!("resources/underline-styles.default.json")
        }
        SurfaceShape::FestivalRule => {
            include_str!("resources/festival-calendar.default.json")
        }
    }
}

fn surface_file_path(base: &Path, spec: &SurfaceSpec) -> PathBuf {
    base.join("defaults")
        .join("surfaces")
        .join(spec.default_file)
}

/// 用户覆盖文件：新面各自独立 `user/<id>.json`（D4），不再塞 `settings.json`。
/// `pub` 供 `ai_agent` 写边界与 profile 包（导出 / 应用）复用同一路径解析
/// （不硬编码文件名）。
pub fn user_override_path(base: &Path, spec: &SurfaceSpec) -> PathBuf {
    match spec.shape {
        // html-toolbar 沿用既有 settings 字段（D9 兼容，既有设置页行为不变）。
        SurfaceShape::Toolbar => base.join("user").join("settings.json"),
        SurfaceShape::Menu => base.join("user").join("menus.json"),
        SurfaceShape::Icon => base.join("user").join("icons.json"),
        SurfaceShape::Capsule => base.join("user").join("capsules.json"),
        SurfaceShape::ReaderPreset => base.join("user").join("reader-presets.json"),
        SurfaceShape::CareScale => base.join("user").join("care-scale.json"),
        SurfaceShape::PaneMode => base.join("user").join("pane-modes.json"),
        SurfaceShape::Keybinding => base.join("user").join("keybindings.json"),
        SurfaceShape::NewDoc => base.join("user").join("new-doc.json"),
        SurfaceShape::UnderlineStyle => base.join("user").join("underline-styles.json"),
        SurfaceShape::FestivalRule => base.join("user").join("festival-calendar.json"),
    }
}

/// 面级快照目录：`snapshots/surfaces/<id>/`。
fn surface_snapshots_dir(base: &Path, id: &str) -> PathBuf {
    base.join("snapshots").join("surfaces").join(id)
}

/// 面级快照的完整路径（供回滚读取）。
pub(crate) fn surface_snapshot_path(base: &Path, id: &str, name: &str) -> PathBuf {
    surface_snapshots_dir(base, id).join(name)
}

/// 面级快照名：`<timestamp>.json`，timestamp 与 `config::snapshot_name` 同格式
/// （`%Y-%m-%dT%H-%M-%S-%6fZ`），字典序即时间序，可枚举可回滚。
fn surface_snapshot_name() -> String {
    let stamp = chrono::Utc::now()
        .format("%Y-%m-%dT%H-%M-%S-%6fZ")
        .to_string();
    format!("{stamp}.json")
}

/// 面级快照：把当前用户覆盖文件复制进 `snapshots/surfaces/<id>/`（保留最新 10 份）。
/// 新面的覆盖独立于 `user/settings.json`，`config::snapshot_user` 拍不到，
/// AI 写面前的回滚依赖本快照（AI-5「写前快照、一步回滚」）。
/// `pub(crate)` 供 `ai_agent` 写边界调用。覆盖文件不存在时不动（首写无旧值可拍）。
pub(crate) fn snapshot_surface(base: &Path, spec: &SurfaceSpec) -> std::io::Result<()> {
    let source = user_override_path(base, spec);
    if !source.exists() {
        return Ok(());
    }
    let dir = surface_snapshots_dir(base, spec.id);
    std::fs::create_dir_all(&dir)?;
    let target = dir.join(surface_snapshot_name());
    std::fs::copy(&source, &target)?;
    let mut names = list_surface_snapshots(base, spec.id)?;
    for stale in names
        .iter()
        .take(names.len().saturating_sub(SURFACE_SNAPSHOT_LIMIT))
    {
        let _ = std::fs::remove_file(dir.join(stale));
    }
    Ok(())
}

/// 列出某面的快照名，按时间升序（最旧在前）。目录不存在返回空列表。
pub(crate) fn list_surface_snapshots(base: &Path, id: &str) -> std::io::Result<Vec<String>> {
    let dir = surface_snapshots_dir(base, id);
    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut names: Vec<String> = entries
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| is_surface_snapshot_name(n))
        .collect();
    names.sort();
    Ok(names)
}

/// 快照名只接受 `<timestamp>.json`，拒绝路径穿越与其他前缀。
fn is_surface_snapshot_name(name: &str) -> bool {
    name.ends_with(".json")
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_' | ':'))
}

/// 每个面的覆盖快照保留最新 10 份（与 `config::SNAPSHOT_LIMIT` 同额）。
pub(crate) const SURFACE_SNAPSHOT_LIMIT: usize = 10;

/// 当前支持的数据面文件 `schemaVersion`（缺省即本值，design D6）。
pub const SUPPORTED_SURFACE_SCHEMA: u32 = 1;

// ── 形状校验（DS-4）────────────────────────────────────────────

/// 工具条合法动作 id（与 `resources/html-toolbar.default.json` 唯一默认源对账，
/// 由本文件测试锁定两处一致）。
const TOOLBAR_ALLOWED_IDS: &[&str] = &[
    "ai-rewrite",
    "ai-translate",
    "ai-polish",
    "format-bold",
    "format-italic",
    "format-underline",
    "format-strike",
    "format-code",
    "format-link",
    "align-left",
    "align-center",
    "align-right",
];

/// 工具条合法分组。
const TOOLBAR_GROUPS: &[&str] = &["ai", "format", "align"];

/// 菜单六处消费端分组（design D7）。
pub const MENU_GROUPS: &[&str] = &[
    "pane-header",
    "export-submenu",
    "tab-context",
    "tab-move-submenu",
    "preview-context",
    "ai-float-presets",
];

/// 校验单个工具条项：缺字段 / 类型错 / 未知 action（id）/ 未知 group → None。
pub(crate) fn validate_toolbar_item(entry: &Value) -> Option<SurfaceItem> {
    let obj = entry.as_object()?;
    let id = obj.get("id")?.as_str()?;
    if id.is_empty() || !TOOLBAR_ALLOWED_IDS.contains(&id) {
        return None;
    }
    let label = obj.get("label")?.as_str()?;
    let icon = obj.get("icon")?.as_str()?;
    let group = obj.get("group")?.as_str()?;
    if label.is_empty() || icon.is_empty() || !TOOLBAR_GROUPS.contains(&group) {
        return None;
    }
    Some(SurfaceItem {
        id: id.to_string(),
        label: label.to_string(),
        icon: icon.to_string(),
        group: group.to_string(),
    })
}

/// 图标项（design D2）：`key` 是概念键（对应 `IconName`），`label` 是显示名称，
/// `d`/`s`/`dash`/`parts` 与 `IconDef` 同义。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct IconSpec {
    pub key: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub d: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub s: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parts: Option<Vec<IconPart>>,
}

/// 图标多段中的一段（与 `IconPart` 对齐）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct IconPart {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub d: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub s: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dash: Option<String>,
}

impl IconSpec {
    /// 是否带 path 组（`d` / `s` / `parts` 至少其一非空）。
    fn has_path(&self) -> bool {
        fn non_empty(v: &Option<String>) -> bool {
            v.as_deref().map(|s| !s.is_empty()).unwrap_or(false)
        }
        if non_empty(&self.d) || non_empty(&self.s) {
            return true;
        }
        self.parts
            .as_ref()
            .map(|parts| {
                parts
                    .iter()
                    .any(|part| non_empty(&part.d) || non_empty(&part.s))
            })
            .unwrap_or(false)
    }
}

/// 校验单个图标项：缺 key / label / path 组，或类型错 → None（DS-4）。
/// `pub` 供 `ai_agent` 写边界复用同一校验。
pub fn validate_icon_item(entry: &Value) -> Option<IconSpec> {
    let obj = entry.as_object()?;
    let key = obj.get("key")?.as_str()?;
    let label = obj.get("label")?.as_str()?;
    if key.is_empty() || label.is_empty() {
        return None;
    }
    let d = obj.get("d").and_then(|v| v.as_str()).map(str::to_string);
    let s = obj.get("s").and_then(|v| v.as_str()).map(str::to_string);
    let dash = obj.get("dash").and_then(|v| v.as_str()).map(str::to_string);
    let parts = match obj.get("parts") {
        Some(Value::Array(list)) => {
            let mut out = Vec::with_capacity(list.len());
            for part in list {
                let p = part.as_object()?;
                out.push(IconPart {
                    d: p.get("d").and_then(|v| v.as_str()).map(str::to_string),
                    s: p.get("s").and_then(|v| v.as_str()).map(str::to_string),
                    dash: p.get("dash").and_then(|v| v.as_str()).map(str::to_string),
                });
            }
            Some(out)
        }
        None | Some(Value::Null) => None,
        _ => return None,
    };
    let spec = IconSpec {
        key: key.to_string(),
        label: label.to_string(),
        d,
        s,
        dash,
        parts,
    };
    if !spec.has_path() {
        return None;
    }
    Some(spec)
}

/// 命令目录（唯一来源）：内置 `commands.default.json` 的 id 集合。
/// 菜单/工具条/胶囊只引用 id，不再各自维护动作白名单。
const COMMANDS_DEFAULT: &str = include_str!("resources/commands.default.json");

fn command_catalog_ids() -> &'static std::collections::HashSet<String> {
    static IDS: std::sync::OnceLock<std::collections::HashSet<String>> = std::sync::OnceLock::new();
    IDS.get_or_init(|| {
        let value: Value = serde_json::from_str(COMMANDS_DEFAULT).unwrap_or(Value::Null);
        value
            .get("commands")
            .and_then(|v| v.as_array())
            .map(|commands| {
                commands
                    .iter()
                    .filter_map(|item| item.get("id")?.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default()
    })
}

/// 内置命令目录条目（票 1.1 / 设计 D4）：`id/label/icon/scope` + 可选
/// `description/keywords/surfaces`，缺省容错（缺字段回落空串 / 空数组）。
/// 与 `command_catalog_ids()` 同一 OnceLock 语义，供 `ExtensionsSnapshot` 投影。
pub(crate) fn command_catalog_entries() -> &'static [CommandCatalogEntry] {
    static ENTRIES: std::sync::OnceLock<Vec<CommandCatalogEntry>> = std::sync::OnceLock::new();
    ENTRIES.get_or_init(|| {
        let value: Value = serde_json::from_str(COMMANDS_DEFAULT).unwrap_or(Value::Null);
        value
            .get("commands")
            .and_then(|v| v.as_array())
            .map(|commands| {
                commands
                    .iter()
                    .map(CommandCatalogEntry::from_json)
                    .collect()
            })
            .unwrap_or_default()
    })
}

/// 命令目录单条投影（序列化字段名与前端 `QuickCommandSpec` 对齐：camelCase）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CommandCatalogEntry {
    pub id: String,
    pub label: String,
    pub icon: String,
    pub scope: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub keywords: Vec<String>,
    #[serde(default)]
    pub surfaces: Vec<String>,
    /// 插件命令来源包 id（票 1.3）；内置条目为 None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin_id: Option<String>,
    /// 来源标记：`"builtin"` / `"plugin"`（票 1.3）；内置条目为 None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    /// 上下文可用性声明（受控枚举，票 1.3）；内置条目为 None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contexts: Option<Vec<String>>,
    /// 包优先级（票 1.3）；内置条目为 None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority: Option<i64>,
    /// 执行模型 `host|skill`（票 1.3）；内置条目为 None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub execution: Option<String>,
    /// 确认卡文本（票 1.3 / A-2.8）；无确认时为 None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirmation: Option<String>,
    /// host 型引用的宿主命令 id（X-5 / D3）；执行时经统一注册表派发到该命令。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host_command: Option<String>,
    /// skill 型引用的技能名（票 2.4 / A-5.2）；供设置详情命令槽「试用」路由。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skill_name: Option<String>,
}

impl CommandCatalogEntry {
    fn from_json(item: &Value) -> Self {
        let str_field = |key: &str| {
            item.get(key)
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string()
        };
        let list_field = |key: &str| {
            item.get(key)
                .and_then(|v| v.as_array())
                .map(|list| {
                    list.iter()
                        .filter_map(|v| v.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default()
        };
        Self {
            id: str_field("id"),
            label: str_field("label"),
            icon: str_field("icon"),
            scope: str_field("scope"),
            description: str_field("description"),
            keywords: list_field("keywords"),
            surfaces: list_field("surfaces"),
            plugin_id: None,
            source: None,
            contexts: None,
            priority: None,
            execution: None,
            confirmation: None,
            host_command: None,
            skill_name: None,
        }
    }
}

pub(crate) fn command_id_allowed(id: &str) -> bool {
    command_catalog_ids().contains(id)
}

fn embedded_toolbar_items() -> &'static Vec<Value> {
    static ITEMS: std::sync::OnceLock<Vec<Value>> = std::sync::OnceLock::new();
    ITEMS.get_or_init(|| {
        let value: Value =
            serde_json::from_str(include_str!("resources/html-toolbar.default.json"))
                .unwrap_or(Value::Null);
        value
            .get("items")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default()
    })
}

pub(crate) fn toolbar_item_by_id(id: &str) -> Option<Value> {
    embedded_toolbar_items()
        .iter()
        .find(|item| item.get("id").and_then(|v| v.as_str()) == Some(id))
        .cloned()
}

/// 菜单合法动作：查命令目录；`preset:` 前缀（AI 浮窗预设）承载动态 id，
/// 按前缀放行（DS-4 未知 action 过滤）。
fn menu_action_allowed(action: &str) -> bool {
    if action.starts_with("preset:") {
        return true;
    }
    command_catalog_ids().contains(action)
}

/// 校验单个菜单项：缺字段 / 类型错 / 未知 action / 未知 group → None。
pub(crate) fn validate_menu_item(entry: &Value) -> Option<MenuItem> {
    let obj = entry.as_object()?;
    let id = obj.get("id")?.as_str()?;
    let group = obj.get("group")?.as_str()?;
    let label = obj.get("label")?.as_str()?;
    let icon = obj.get("icon")?.as_str()?;
    let action = obj.get("action")?.as_str()?;
    if id.is_empty()
        || label.is_empty()
        || icon.is_empty()
        || action.is_empty()
        || !MENU_GROUPS.contains(&group)
        || !menu_action_allowed(action)
    {
        return None;
    }
    let order = obj.get("order")?.as_u64()? as u32;
    let enabled = obj.get("enabled")?.as_bool()?;
    Some(MenuItem {
        id: id.to_string(),
        group: group.to_string(),
        order,
        label: label.to_string(),
        icon: icon.to_string(),
        action: action.to_string(),
        enabled,
    })
}

/// 胶囊合法动作 id（与 `resources/capsules.default.json` 唯一默认源对账，
/// 由本文件测试锁定两处一致）。
const CAPSULE_ALLOWED_IDS: &[&str] = &[
    "painter",
    "history-copy",
    "ai-polish",
    "convert",
    "format-code",
    "format-link",
    "align",
    "clear-format",
    "history-cut",
    "format-bold",
    "format-italic",
    "format-underline",
    "format-strike",
    "capsule-font",
];

/// 校验单个胶囊项：缺字段 / 类型错 / 未知 id → None。
/// `pub` 供 `ai_agent` 写边界复用同一校验。
pub fn validate_capsule_item(entry: &Value) -> Option<CapsuleSpec> {
    let obj = entry.as_object()?;
    let id = obj.get("id")?.as_str()?;
    if id.is_empty() || !CAPSULE_ALLOWED_IDS.contains(&id) {
        return None;
    }
    let label = obj.get("label")?.as_str()?;
    let icon = obj.get("icon")?.as_str()?;
    if label.is_empty() || icon.is_empty() {
        return None;
    }
    let order = obj.get("order")?.as_u64()? as u32;
    let row = match obj.get("row").and_then(|v| v.as_str()) {
        Some("bottom") => "bottom",
        _ => "top",
    };
    Some(CapsuleSpec {
        id: id.to_string(),
        label: label.to_string(),
        icon: icon.to_string(),
        order,
        row: row.to_string(),
    })
}

/// 校验单个阅读预设：缺字段 / 越界 / 未知皮肤 → None。
/// 宽度按最近步长归整后校验（1273 → 1280），展示与存储都用归整值。
pub fn validate_reader_preset(entry: &Value) -> Option<ReaderPresetSpec> {
    let obj = entry.as_object()?;
    let id = obj.get("id")?.as_str()?;
    let label = obj.get("label")?.as_str()?;
    if id.is_empty() || label.is_empty() {
        return None;
    }
    let font_size = obj.get("fontSize")?.as_u64()? as u32;
    if !(READER_PRESET_FONT_MIN..=READER_PRESET_FONT_MAX).contains(&font_size) {
        return None;
    }
    let raw_width = obj.get("width")?.as_u64()? as u32;
    let step = READER_PRESET_WIDTH_STEP;
    let width = ((raw_width + step / 2) / step) * step;
    if !(READER_PRESET_WIDTH_MIN..=READER_PRESET_WIDTH_MAX).contains(&width) {
        return None;
    }
    let skin = obj.get("skin")?.as_str()?;
    if !READER_PRESET_SKINS.contains(&skin) {
        return None;
    }
    Some(ReaderPresetSpec {
        id: id.to_string(),
        label: label.to_string(),
        font_size,
        width,
        skin: skin.to_string(),
    })
}

/// 校验单个关爱缩放项：缺字段 / 越界 → None。
/// `scale` 按最近步长归整后校验（1.32 → 1.30），展示与存储都用归整值。
pub fn validate_care_scale(entry: &Value) -> Option<CareScaleSpec> {
    let obj = entry.as_object()?;
    let id = obj.get("id")?.as_str()?;
    let label = obj.get("label")?.as_str()?;
    if id.is_empty() || label.is_empty() {
        return None;
    }
    let raw_scale = obj.get("scale")?.as_f64()?;
    if !raw_scale.is_finite() {
        return None;
    }
    // 步长 0.05 → 归整到最近步长后四舍五入到 2 位小数，消除 24*0.05 的浮点尾差。
    let steps = (raw_scale / CARE_SCALE_STEP).round();
    let scale = (steps * CARE_SCALE_STEP * 100.0).round() / 100.0;
    if !(CARE_SCALE_MIN..=CARE_SCALE_MAX).contains(&scale) {
        return None;
    }
    Some(CareScaleSpec {
        id: id.to_string(),
        label: label.to_string(),
        scale,
    })
}

/// 校验单个窗格模式项：缺字段 / 越界 → None（DS-11 / §7.7）。
/// `revealMs = 0` 仅非 hardcore 行允许——hardcore 必须有真实超时。
pub fn validate_pane_mode(entry: &Value) -> Option<PaneModeSpec> {
    let obj = entry.as_object()?;
    let id = obj.get("id")?.as_str()?;
    let label = obj.get("label")?.as_str()?;
    if id.is_empty() || label.is_empty() {
        return None;
    }
    let hotzone_px = obj.get("hotzonePx")?.as_u64()? as u32;
    let hotzone_ok = hotzone_px == PANE_MODE_HARDCORE_HOTZONE
        || (PANE_MODE_HOTZONE_MIN..=PANE_MODE_HOTZONE_MAX).contains(&hotzone_px);
    if !hotzone_ok {
        return None;
    }
    let reveal_ms = obj.get("revealMs")?.as_u64()? as u32;
    let reveal_ok =
        reveal_ms == 0 || (PANE_MODE_REVEAL_MIN..=PANE_MODE_REVEAL_MAX).contains(&reveal_ms);
    if !reveal_ok || (id == PANE_MODE_REVEAL_DISABLED_ID && reveal_ms == 0) {
        return None;
    }
    let hint_line_px = obj.get("hintLinePx")?.as_u64()? as u32;
    if !(PANE_MODE_HINT_MIN..=PANE_MODE_HINT_MAX).contains(&hint_line_px) {
        return None;
    }
    Some(PaneModeSpec {
        id: id.to_string(),
        label: label.to_string(),
        hotzone_px,
        reveal_ms,
        hint_line_px,
    })
}

/// 新建默认面项（D8）：标题文件名模式 / 模板 id / 初始内容。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NewDocSpec {
    pub filename_pattern: String,
    #[serde(default)]
    pub template_id: String,
    #[serde(default)]
    pub initial_content: String,
}

pub fn validate_new_doc(entry: &Value) -> Option<NewDocSpec> {
    let obj = entry.as_object()?;
    let pattern = obj.get("filenamePattern")?.as_str()?.trim();
    if pattern.is_empty() {
        return None;
    }
    Some(NewDocSpec {
        filename_pattern: pattern.to_string(),
        template_id: obj
            .get("templateId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        initial_content: obj
            .get("initialContent")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
    })
}

/// 下划线合法线型（与 `capsule-toolbar.ts` 的 `UNDERLINE_STYLES` +
/// `boldItalic.ts` 的 `UNDERLINE_CUSTOM_STYLES` 同域，由本文件测试对账）。
pub const UNDERLINE_STYLES: &[&str] = &[
    "solid",
    "dashed",
    "dotted",
    "wavy",
    "double",
    "hollow-dot",
    "filled-dot",
    "sketch-pencil",
    "sketch-marker",
];

/// 下划线预设项（DS-19 / D5）：`style` 取受控线型值域，`color` 为 `#hex`
/// （3–8 位）或空串（空串 = `currentColor`）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UnderlineStyleSpec {
    pub id: String,
    pub label: String,
    pub style: String,
    pub color: String,
}

/// `#hex` 3–8 位（与 `cell-text.ts` 的 `U_STYLE_PART_RE` 同域）。
fn is_hex_color(raw: &str) -> bool {
    let Some(hex) = raw.strip_prefix('#') else {
        return false;
    };
    let len = hex.len();
    (3..=8).contains(&len) && hex.chars().all(|c| c.is_ascii_hexdigit())
}

/// 校验单个下划线预设：缺 `id` / `label`、未知 `style`、非法 `color` → None。
/// `pub` 供 `ai_agent` 写边界复用同一校验。
pub fn validate_underline_style(entry: &Value) -> Option<UnderlineStyleSpec> {
    let obj = entry.as_object()?;
    let id = obj.get("id")?.as_str()?;
    let label = obj.get("label")?.as_str()?;
    let style = obj.get("style")?.as_str()?;
    if id.is_empty() || label.is_empty() || !UNDERLINE_STYLES.contains(&style) {
        return None;
    }
    let color = obj.get("color").and_then(|v| v.as_str()).unwrap_or("");
    if !color.is_empty() && !is_hex_color(color) {
        return None;
    }
    Some(UnderlineStyleSpec {
        id: id.to_string(),
        label: label.to_string(),
        style: style.to_string(),
        color: color.to_string(),
    })
}

/// 节日历法闭集：`solar`（公历）/ `lunar`（农历）。
pub const FESTIVAL_CALENDARS: &[&str] = &["solar", "lunar"];

/// 节日活动闭集（设计 D3）：`lantern`（灯谜）/ `couplet`（对联）/ `riddle`（灯谜答题）。
pub const FESTIVAL_ACTIVITIES: &[&str] = &["lantern", "couplet", "riddle"];

/// 节日规则项（设计 D3 / D5）：`{id, label, calendar, month, day, themeId, activity?}`。
/// `themeId` 必须指向已安装主题包（未知 id 过滤并告警）；`activity` 缺省 = 无活动。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FestivalRuleSpec {
    pub id: String,
    pub label: String,
    pub calendar: String,
    pub month: u32,
    pub day: u32,
    pub theme_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub activity: Option<String>,
}

/// 校验单个节日规则：缺字段 / 类型错 / 未知 calendar / 未知 activity → None。
/// `themeId` 是否指向已安装主题包由调用方（`parse_default_json` 的宿主上下文）
/// 判定——本函数只做形状与闭集校验，不查文件系统（纯函数，可单测）。
/// `pub` 供 `ai_agent` 写边界复用同一校验。
pub fn validate_festival_rule(entry: &Value) -> Option<FestivalRuleSpec> {
    let obj = entry.as_object()?;
    let id = obj.get("id")?.as_str()?;
    let label = obj.get("label")?.as_str()?;
    let calendar = obj.get("calendar")?.as_str()?;
    let theme_id = obj.get("themeId")?.as_str()?;
    if id.is_empty()
        || label.is_empty()
        || !FESTIVAL_CALENDARS.contains(&calendar)
        || theme_id.is_empty()
    {
        return None;
    }
    let month = obj.get("month")?.as_u64()? as u32;
    let day = obj.get("day")?.as_u64()? as u32;
    if month == 0 || month > 12 || day == 0 || day > 31 {
        return None;
    }
    let activity = match obj.get("activity") {
        None | Some(Value::Null) => None,
        Some(Value::String(raw)) => {
            if raw.is_empty() || !FESTIVAL_ACTIVITIES.contains(&raw.as_str()) {
                return None;
            }
            Some(raw.clone())
        }
        Some(_) => return None,
    };
    Some(FestivalRuleSpec {
        id: id.to_string(),
        label: label.to_string(),
        calendar: calendar.to_string(),
        month,
        day,
        theme_id: theme_id.to_string(),
        activity,
    })
}

/// 键位项（DS-12）：`keys` 是 `{global?, local?}` 对象（global 必填），
/// `command` 引用命令目录，`kind` 区分 `chord`（默认）与 `hold`。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct KeybindingSpec {
    pub id: String,
    pub keys: KeybindingKeys,
    pub command: String,
    pub kind: String,
    pub family: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<String>,
    #[serde(default)]
    pub core: bool,
    #[serde(default)]
    pub decision: Option<String>,
    pub implemented: bool,
    pub remappable: bool,
}

/// 键位作用域表：`global` / `local` 至少其一；局部键带 `context`。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct KeybindingKeys {
    #[serde(default)]
    pub global: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub local: Option<String>,
}

/// 键位串 → 规范化 chord 集合：修饰键任意顺序收敛到 `⌘⌥⌃⇧`，备选 `/` 拆成
/// 多 chord。裸 `/`（搜索键）是合法单键，不当作备选分隔符；`按住 ⌘` 这类 hold
/// 前缀剥掉后取修饰键。返回 `None` 表示无法解析。
pub(crate) fn expand_chords(raw: &str) -> Option<Vec<String>> {
    let trimmed = raw.trim();
    if trimmed == "/" {
        return Some(vec!["/".to_string()]);
    }
    let trimmed = trimmed
        .strip_prefix("按住 ")
        .or_else(|| trimmed.strip_prefix("按住"))
        .unwrap_or(trimmed)
        .trim();
    if trimmed == "/" {
        return Some(vec!["/".to_string()]);
    }
    let mut out: Vec<String> = Vec::new();
    for alternative in trimmed.split('/') {
        let chord = parse_single_chord(alternative.trim())?;
        for expanded in expand_numeric_range(&chord) {
            if !out.contains(&expanded) {
                out.push(expanded);
            }
        }
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

/// 解析单个 chord（不含 `/`）：展开数字区间，规范化修饰键顺序。
fn parse_single_chord(raw: &str) -> Option<String> {
    let mut rest = raw.trim();
    let mut modifiers = String::new();
    loop {
        let head = match rest.chars().next() {
            Some(head) => head,
            None if modifiers.is_empty() => return None,
            None => break,
        };
        let matched = match head {
            '⌘' => Some('⌘'),
            '⌥' => Some('⌥'),
            '⌃' => Some('⌃'),
            '⇧' => Some('⇧'),
            _ => None,
        };
        match matched {
            Some(symbol) => {
                if !modifiers.contains(symbol) {
                    modifiers.push(symbol);
                }
                rest = &rest[head.len_utf8()..];
            }
            None => break,
        }
    }
    let canonical_modifiers = canonical_modifier_order(&modifiers);
    let body = rest.trim();
    if body.is_empty() {
        if canonical_modifiers.is_empty() {
            return None;
        }
        return Some(canonical_modifiers);
    }
    Some(format!("{canonical_modifiers}{body}"))
}

/// 把修饰键集合收敛到规范展示顺序 `⌘⌥⌃⇧`。
fn canonical_modifier_order(modifiers: &str) -> String {
    let mut out = String::new();
    for symbol in ['⌘', '⌥', '⌃', '⇧'] {
        if modifiers.contains(symbol) {
            out.push(symbol);
        }
    }
    out
}

/// 把含数字区间的 chord 展开为具体 chord 集合（`⌘1–9` → `⌘1..⌘9`）。
pub(crate) fn expand_numeric_range(chord: &str) -> Vec<String> {
    let split_at = chord
        .char_indices()
        .find(|(_, c)| *c == '–' || *c == '-')
        .map(|(index, c)| (index, c.len_utf8()));
    let Some((index, width)) = split_at else {
        return vec![chord.to_string()];
    };
    let left = &chord[..index];
    let right = &chord[index + width..];
    let suffix_number = |part: &str| -> Option<(u32, String)> {
        let digits: String = part
            .chars()
            .rev()
            .take_while(|c| c.is_ascii_digit())
            .collect();
        if digits.is_empty() {
            return None;
        }
        let number = digits
            .chars()
            .rev()
            .collect::<String>()
            .parse::<u32>()
            .ok()?;
        let prefix_len = part.len() - digits.len();
        Some((number, part[..prefix_len].to_string()))
    };
    let Some((start, prefix)) = suffix_number(left) else {
        return vec![chord.to_string()];
    };
    let Some((end, _)) = suffix_number(right) else {
        return vec![chord.to_string()];
    };
    if start > end || end - start > 32 {
        return vec![chord.to_string()];
    }
    (start..=end)
        .map(|digit| format!("{prefix}{digit}"))
        .collect()
}

/// 三修饰键 ⌘⌥⇧ 同时出现即违规（设计规则 §11：不用三修饰键）。
fn uses_three_modifiers(chord: &str) -> bool {
    chord.contains('⌘') && chord.contains('⌥') && chord.contains('⇧')
}

/// 合成目录（票 1.4 / 设计 D5）：内置命令 id ∪ 指定包声明的插件命令 id。
/// 用于键位校验——插件命令不默认占键，但用户覆盖可引用已启用插件命令。
fn keybinding_catalog_contains(
    command: &str,
    plugin_ids: Option<&std::collections::HashSet<String>>,
) -> bool {
    if command_catalog_ids().contains(command) {
        return true;
    }
    match plugin_ids {
        Some(ids) => {
            // 失效插件行（包停用 / 卸载）在保存路径被容忍：command 以 `plugin:`
            // 开头即放行，形状 / chord / 冲突校验照常；非 `plugin:` 的未知命令仍拒。
            ids.contains(command) || command.starts_with("plugin:")
        }
        None => false,
    }
}

/// 校验单个键位项：缺字段 / 类型错 / 未知 command / 三修饰键 → None。
/// `pub` 供 `ai_agent` 写边界复用同一校验（内置目录语义）。
pub fn validate_keybinding_item(entry: &Value) -> Option<KeybindingSpec> {
    validate_keybinding_item_with_catalog(entry, None)
}

/// 同 `validate_keybinding_item`，但额外接受 `plugin_ids` 里的插件命令 id
/// （票 1.4 / 设计 D5 合成目录）。
pub(crate) fn validate_keybinding_item_with_catalog(
    entry: &Value,
    plugin_ids: Option<&std::collections::HashSet<String>>,
) -> Option<KeybindingSpec> {
    let obj = entry.as_object()?;
    let id = obj.get("id")?.as_str()?;
    let label = obj.get("label")?.as_str()?;
    let command = obj.get("command")?.as_str()?;
    let family = obj.get("family")?.as_str()?;
    if id.is_empty() || label.is_empty() || command.is_empty() || family.is_empty() {
        return None;
    }
    if !keybinding_catalog_contains(command, plugin_ids) {
        return None;
    }
    let kind = obj
        .get("kind")
        .and_then(|v| v.as_str())
        .unwrap_or("chord")
        .to_string();
    if kind != "chord" && kind != "hold" {
        return None;
    }
    let keys = obj.get("keys")?.as_object()?;
    let global = keys
        .get("global")
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .filter(|s| !s.is_empty());
    let local = keys
        .get("local")
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .filter(|s| !s.is_empty());
    if global.is_none() && local.is_none() {
        return None;
    }
    let context = obj
        .get("context")
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .filter(|s| !s.is_empty());
    if local.is_some() && context.is_none() {
        return None;
    }
    let core = obj.get("core").and_then(|v| v.as_bool()).unwrap_or(false);
    let decision = obj
        .get("decision")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let implemented = obj.get("implemented")?.as_bool()?;
    let remappable = obj.get("remappable")?.as_bool()?;
    let spec = KeybindingSpec {
        id: id.to_string(),
        keys: KeybindingKeys {
            global: global.unwrap_or_default(),
            local,
        },
        command: command.to_string(),
        kind,
        family: family.to_string(),
        label: label.to_string(),
        context,
        core,
        decision,
        implemented,
        remappable,
    };
    if !keybinding_chords_ok(&spec) {
        return None;
    }
    Some(spec)
}

/// 单个键位项的全部 chord 是否都合法（可解析、无三修饰键）。
fn keybinding_chords_ok(spec: &KeybindingSpec) -> bool {
    let mut raws = Vec::new();
    if !spec.keys.global.is_empty() {
        raws.push(spec.keys.global.as_str());
    }
    if let Some(local) = &spec.keys.local {
        raws.push(local.as_str());
    }
    for raw in raws {
        let Some(chords) = expand_chords(raw) else {
            return false;
        };
        for chord in chords {
            for expanded in expand_numeric_range(&chord) {
                if uses_three_modifiers(&expanded) {
                    return false;
                }
            }
        }
    }
    true
}

/// 同 `(scope, context)` 内 chord 是否重复（区间/备选展开后比较）。
/// 返回 `false` 表示有重复。
pub(crate) fn keybindings_conflict_free(items: &[Value]) -> bool {
    keybindings_conflict_free_with_catalog(items, None)
}

/// 同 `keybindings_conflict_free`，但额外接受 `plugin_ids` 里的插件命令 id。
pub(crate) fn keybindings_conflict_free_with_catalog(
    items: &[Value],
    plugin_ids: Option<&std::collections::HashSet<String>>,
) -> bool {
    let mut seen: std::collections::HashSet<(String, String, String)> =
        std::collections::HashSet::new();
    for entry in items {
        let Some(spec) = validate_keybinding_item_with_catalog(entry, plugin_ids) else {
            continue;
        };
        let mut raws = vec![("global".to_string(), spec.keys.global.clone())];
        if let Some(local) = &spec.keys.local {
            raws.push(("local".to_string(), local.clone()));
        }
        for (scope, raw) in raws {
            let Some(chords) = expand_chords(&raw) else {
                continue;
            };
            let context = spec.context.clone().unwrap_or_default();
            for chord in chords {
                for expanded in expand_numeric_range(&chord) {
                    if !seen.insert((scope.clone(), context.clone(), expanded)) {
                        return false;
                    }
                }
            }
        }
    }
    true
}

/// 解析并校验内嵌 / 物化默认 JSON，返回 `(有效项, 被过滤项的告警)`。
/// 形状不对（非数组 / 缺 items 键）视为无默认（调用方回落空集合并告警）。
fn parse_default_json(spec: &SurfaceSpec, raw: &str) -> (Vec<Value>, Vec<String>) {
    let value: Value = match serde_json::from_str(raw) {
        Ok(value) => value,
        Err(_) => return (Vec::new(), Vec::new()),
    };
    let items = match value.get("items").and_then(|v| v.as_array()) {
        Some(items) => items,
        None => return (Vec::new(), Vec::new()),
    };
    let mut valid = Vec::with_capacity(items.len());
    let mut rejected = Vec::new();
    for entry in items {
        let ok = match spec.shape {
            SurfaceShape::Toolbar => validate_toolbar_item(entry).is_some(),
            SurfaceShape::Menu => validate_menu_item(entry).is_some(),
            SurfaceShape::Icon => validate_icon_item(entry).is_some(),
            SurfaceShape::Capsule => validate_capsule_item(entry).is_some(),
            SurfaceShape::ReaderPreset => validate_reader_preset(entry).is_some(),
            SurfaceShape::CareScale => validate_care_scale(entry).is_some(),
            SurfaceShape::PaneMode => validate_pane_mode(entry).is_some(),
            SurfaceShape::NewDoc => validate_new_doc(entry).is_some(),
            SurfaceShape::UnderlineStyle => validate_underline_style(entry).is_some(),
            SurfaceShape::FestivalRule => validate_festival_rule(entry).is_some(),
            SurfaceShape::Keybinding => {
                if validate_keybinding_item(entry).is_none() {
                    false
                } else {
                    let mut candidate = valid.clone();
                    candidate.push(entry.clone());
                    if keybindings_conflict_free(&candidate) {
                        true
                    } else {
                        rejected.push(
                            entry
                                .get("id")
                                .and_then(|v| v.as_str())
                                .unwrap_or("(缺 id)")
                                .to_string(),
                        );
                        false
                    }
                }
            }
        };
        if ok {
            valid.push(entry.clone());
        } else {
            let id = entry
                .get("id")
                .or_else(|| entry.get("key"))
                .and_then(|v| v.as_str())
                .unwrap_or("(缺 id)")
                .to_string();
            rejected.push(id);
        }
    }
    let warnings = if rejected.is_empty() {
        Vec::new()
    } else {
        vec![format!(
            "默认文件非法项已过滤（{}）: {}",
            spec.id,
            rejected.join(", ")
        )]
    };
    (valid, warnings)
}

/// 反序列化已校验的默认项（校验已过，失败即视为无默认）。
fn deserialize_defaults<T: for<'de> Deserialize<'de>>(
    spec: &SurfaceSpec,
    raw: &str,
) -> Option<Vec<T>> {
    let (valid, _) = parse_default_json(spec, raw);
    if valid.is_empty() {
        return None;
    }
    let mut out = Vec::with_capacity(valid.len());
    for entry in valid {
        out.push(serde_json::from_value(entry).ok()?);
    }
    Some(out)
}

/// 内嵌默认集合（编译期常量）。
pub fn embedded_defaults(spec: &SurfaceSpec) -> Vec<SurfaceItem> {
    match spec.shape {
        SurfaceShape::Toolbar => {
            deserialize_defaults(spec, embedded_json(spec)).unwrap_or_default()
        }
        // 菜单 / 图标 / 胶囊面以 `Value` 形式返回（保留全部字段），
        // 由 `SurfaceLoad.items` 统一承载原始 JSON。
        SurfaceShape::Menu
        | SurfaceShape::Icon
        | SurfaceShape::Capsule
        | SurfaceShape::ReaderPreset
        | SurfaceShape::CareScale
        | SurfaceShape::PaneMode
        | SurfaceShape::Keybinding
        | SurfaceShape::NewDoc
        | SurfaceShape::UnderlineStyle
        | SurfaceShape::FestivalRule => Vec::new(),
    }
}

/// 内嵌默认集合的原始 JSON（菜单面消费：保留全部字段）。
pub fn embedded_defaults_json(spec: &SurfaceSpec) -> Vec<Value> {
    let (valid, _) = parse_default_json(spec, embedded_json(spec));
    valid
}

/// 物化：首次运行写默认文件；已存在不覆盖；解析失败视为缺失并重建。
/// 返回物化后的有效默认集合（文件内容优先，文件损坏回落内嵌）。
pub fn materialize(spec: &SurfaceSpec, base: &Path) -> Vec<Value> {
    let path = surface_file_path(base, spec);
    let embedded = embedded_defaults_json(spec);
    if path.exists() {
        if let Ok(raw) = std::fs::read_to_string(&path) {
            let (valid, warnings) = parse_default_json(spec, &raw);
            for warning in warnings {
                warn!(warning = %warning, "数据面默认文件含非法项");
            }
            if !valid.is_empty() || raw.trim().is_empty() {
                if !valid.is_empty() {
                    return valid;
                }
            } else if let Some(value) = serde_json::from_str::<Value>(&raw).ok() {
                if value.get("items").and_then(|v| v.as_array()).is_some() {
                    // 文件合法但全部项非法：视为有效空集合（不重建，尊重磁盘）
                    return valid;
                }
            }
            warn!(path = %path.display(), "数据面默认文件损坏，回落内嵌默认");
        } else {
            warn!(path = %path.display(), "数据面默认文件不可读，回落内嵌默认");
        }
    }
    // 缺失 / 损坏 → 重建（写失败不致命：读取仍走内嵌）
    if let Some(parent) = path.parent() {
        if let Err(e) = std::fs::create_dir_all(parent) {
            warn!(error = %e, "创建数据面目录失败");
            return embedded;
        }
    }
    let data = serde_json::to_vec_pretty(&serde_json::json!({
        "id": spec.id,
        "items": embedded,
    }))
    .unwrap_or_default();
    if let Err(e) = atomic_write(&path, &data) {
        warn!(error = %e, path = %path.display(), "数据面默认文件写入失败");
    }
    embedded
}

/// 默认层版本：内嵌默认有实质变更时 +1；启动迁移据此把过期物化文件重建。
// v5: keybindings 默认面新增 file-new-browser-tab（⌘⌥T，browser-in-tab）。
// v6: keybindings 默认面新增 global-browser-history（⌘Y，browser-history-session
//     BR-8 全局历史对话框）。
const DEFAULTS_LAYER_VERSION: u32 = 6;
const DEFAULTS_VERSION_MARKER: &str = ".defaults-version";

fn defaults_layer_marker(base: &Path) -> PathBuf {
    base.join("defaults")
        .join("surfaces")
        .join(DEFAULTS_VERSION_MARKER)
}

/// 升级迁移前把旧物化默认文件复制进面快照目录（与用户覆盖快照同目录、同上限），
/// 保证被替换的旧默认可回溯。
fn snapshot_default_file(base: &Path, spec: &SurfaceSpec) -> std::io::Result<()> {
    let source = surface_file_path(base, spec);
    if !source.exists() {
        return Ok(());
    }
    let dir = surface_snapshots_dir(base, spec.id);
    std::fs::create_dir_all(&dir)?;
    std::fs::copy(&source, dir.join(surface_snapshot_name()))?;
    let mut names = list_surface_snapshots(base, spec.id)?;
    for stale in names
        .iter()
        .take(names.len().saturating_sub(SURFACE_SNAPSHOT_LIMIT))
    {
        let _ = std::fs::remove_file(dir.join(stale));
    }
    Ok(())
}

/// 启动迁移：物化默认落后于内嵌默认时，先快照旧文件再重物化。
///
/// 只在默认层版本推进（或旧安装没有版本标记）时运行；同版本内已存在的文件
/// 保持「尊重磁盘」语义（`materialize` 的既有契约不被改变）。按内容比对，
/// 只刷新真正过期的面。返回刷新的面数。
pub fn refresh_stale_defaults(base: &Path) -> usize {
    let marker = defaults_layer_marker(base);
    // 不做 marker 短路：marker 只进不退，跨 worktree/多版本进程共享同一
    // 配置目录时（主仓旧默认覆盖物化面、marker 已到位），短路会让过期
    // 物化面永不自愈（真机取证 #2492：⌘Y 条目丢失）。改为每次启动按内容
    // 比对，不一致即快照+重建（幂等，代价 = 读几个 JSON）。
    let mut refreshed = 0usize;
    for spec in SURFACES {
        let path = surface_file_path(base, spec);
        if !path.exists() {
            continue;
        }
        let Ok(raw) = std::fs::read_to_string(&path) else {
            continue;
        };
        let (parsed, _) = parse_default_json(spec, &raw);
        let embedded = embedded_defaults_json(spec);
        if parsed == embedded {
            continue;
        }
        if let Err(e) = snapshot_default_file(base, spec) {
            warn!(id = %spec.id, error = %e, "默认层升级前快照失败，跳过该面");
            continue;
        }
        let data = serde_json::to_vec_pretty(&serde_json::json!({
            "id": spec.id,
            "items": embedded,
        }))
        .unwrap_or_default();
        if let Err(e) = atomic_write(&path, &data) {
            warn!(id = %spec.id, error = %e, "默认层升级写回失败，跳过该面");
            continue;
        }
        info!(id = %spec.id, "数据面默认层已随版本升级重建");
        refreshed += 1;
    }
    if let Some(parent) = marker.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(&marker, DEFAULTS_LAYER_VERSION.to_string());
    refreshed
}

// ── user/menus.json 一次性迁移（#2369）────────────────────────────
// menus 面按 `ByGroup` 合并，用户覆盖数组定义有效集合，未列出的默认项不补回；
// 旧覆盖缺 `tab-move-submenu` / `tab-copy-file`，故新菜单项永远不出现。

/// 迁移标记：存在即视为已迁移，不再运行（用户后续删项不被回补）。
const MENUS_MIGRATION_MARKER: &str = ".menus-migration-v1";

/// 旧版 `tab-context` 里被四向子菜单取代的两个顶层分栏项（仅迁移期删除）。
const MENUS_MIGRATION_REMOVED_IDS: &[&str] = &["tab-split-right", "tab-split-down"];

fn menus_migration_marker(base: &Path) -> PathBuf {
    base.join("user").join(MENUS_MIGRATION_MARKER)
}

/// 内嵌默认里按 id 取项（迁移的唯一新项定义来源，不另抄 label/icon）。
fn embedded_menu_item_by_id(id: &str) -> Option<Value> {
    embedded_defaults_json(find_surface("menus")?)
        .into_iter()
        .find(|item| item.get("id").and_then(|v| v.as_str()) == Some(id))
}

/// 迁移 `user/menus.json`：补齐 `tab-move-submenu`（父项 + 四向子项）与
/// `tab-copy-file`，并在插入子菜单时移除被取代的 `tab-split-right` /
/// `tab-split-down`。返回 `Some(true)` 表示已迁移并写回。
/// 文件缺失 / 坏 JSON / 无 `items` / 标记已存在 → 不动、不崩溃。
pub fn migrate_menus_user_override(base: &Path) -> Option<bool> {
    let spec = find_surface("menus")?;
    if menus_migration_marker(base).exists() {
        return Some(false);
    }
    let path = user_override_path(base, spec);
    let raw = match std::fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(_) => {
            let _ = std::fs::create_dir_all(path.parent()?);
            let _ = std::fs::write(menus_migration_marker(base), "1");
            return Some(false);
        }
    };
    let mut value: Value = match serde_json::from_str(&raw) {
        Ok(value) => value,
        Err(_) => {
            let _ = std::fs::write(menus_migration_marker(base), "1");
            return Some(false);
        }
    };
    let Some(items) = value.get_mut("items").and_then(|v| v.as_array_mut()) else {
        let _ = std::fs::write(menus_migration_marker(base), "1");
        return Some(false);
    };

    let present: std::collections::HashSet<&str> = items
        .iter()
        .filter_map(|item| item.get("id").and_then(|v| v.as_str()))
        .collect();
    let submenu_present = present.contains("tab-move-submenu");
    let copy_file_present = present.contains("tab-copy-file");
    if submenu_present && copy_file_present {
        let _ = std::fs::write(menus_migration_marker(base), "1");
        return Some(false);
    }

    let submenu_item = embedded_menu_item_by_id("tab-move-submenu");
    let copy_file_item = embedded_menu_item_by_id("tab-copy-file");
    let submenu_group: Vec<Value> = [
        "tab-move-left",
        "tab-move-right",
        "tab-move-up",
        "tab-move-down",
    ]
    .iter()
    .filter_map(|id| embedded_menu_item_by_id(id))
    .collect();

    let mut removed_split = false;
    if !submenu_present {
        if let Some(item) = submenu_item {
            let at = items
                .iter()
                .position(|i| i.get("id").and_then(|v| v.as_str()) == Some("tab-preview"))
                .map(|index| index + 1)
                .unwrap_or(items.len());
            items.insert(at, item);
            items.retain(|i| {
                let id = i.get("id").and_then(|v| v.as_str()).unwrap_or("");
                let drop = MENUS_MIGRATION_REMOVED_IDS.contains(&id);
                if drop {
                    removed_split = true;
                }
                !drop
            });
        }
    }

    if !copy_file_present {
        if let Some(item) = copy_file_item {
            let at = items
                .iter()
                .position(|i| i.get("id").and_then(|v| v.as_str()) == Some("tab-copy-path"))
                .map(|index| index + 1)
                .unwrap_or(items.len());
            items.insert(at, item);
        }
    }

    if !submenu_group.is_empty() {
        let existing: std::collections::HashSet<String> = items
            .iter()
            .filter(|i| i.get("group").and_then(|v| v.as_str()) == Some("tab-move-submenu"))
            .filter_map(|i| i.get("id").and_then(|v| v.as_str()).map(str::to_string))
            .collect();
        for item in submenu_group {
            let id = item.get("id").and_then(|v| v.as_str()).unwrap_or("");
            if !existing.contains(id) {
                items.push(item);
            }
        }
    }

    if let Some(parent) = path.parent() {
        if std::fs::create_dir_all(parent).is_err() {
            return Some(false);
        }
    }
    let _ = std::fs::copy(
        &path,
        path.with_extension(format!(
            "json.bak-{}",
            chrono::Utc::now().format("%Y-%m-%dT%H-%M-%S-%6fZ")
        )),
    );
    let data = serde_json::to_vec_pretty(&value).unwrap_or_default();
    if atomic_write(&path, &data).is_err() {
        return Some(false);
    }
    let _ = std::fs::write(menus_migration_marker(base), "1");
    info!(
        removed_split = removed_split,
        "user/menus.json 已迁移补齐页签迁移/复制文件（#2369）"
    );
    Some(true)
}

/// user/menus.json 旧默认文案（`tab-reload` = 刷新）→ 新默认（重新加载）。
const MENUS_RELOAD_LABEL_MARKER: &str = ".menus-reload-label-v1";

fn menus_reload_label_marker(base: &Path) -> PathBuf {
    base.join("user").join(MENUS_RELOAD_LABEL_MARKER)
}

/// 迁移旧 `user/menus.json` 中沿用旧默认文案的 `tab-reload` 项。
/// 仅当用户值仍等于旧默认「刷新」时改为内嵌默认；自定义文案保持不变。
/// 缺失 / 坏 JSON / 无 items / 标记已存在 → 不动文件。
pub fn migrate_menus_reload_label(base: &Path) -> Option<bool> {
    let spec = find_surface("menus")?;
    if menus_reload_label_marker(base).exists() {
        return Some(false);
    }
    let path = user_override_path(base, spec);
    let raw = match std::fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(_) => {
            let _ = std::fs::create_dir_all(path.parent()?);
            let _ = std::fs::write(menus_reload_label_marker(base), "1");
            return Some(false);
        }
    };
    let mut value: Value = match serde_json::from_str(&raw) {
        Ok(value) => value,
        Err(_) => {
            let _ = std::fs::write(menus_reload_label_marker(base), "1");
            return Some(false);
        }
    };
    let new_label = embedded_menu_item_by_id("tab-reload").and_then(|item| {
        item.get("label")
            .and_then(|v| v.as_str())
            .map(str::to_string)
    });
    let Some(new_label) = new_label else {
        let _ = std::fs::write(menus_reload_label_marker(base), "1");
        return Some(false);
    };
    let mut changed = false;
    if let Some(items) = value.get_mut("items").and_then(|v| v.as_array_mut()) {
        for item in items.iter_mut() {
            if item.get("id").and_then(|v| v.as_str()) != Some("tab-reload") {
                continue;
            }
            if item.get("label").and_then(|v| v.as_str()) == Some("刷新") && new_label != "刷新"
            {
                item["label"] = Value::String(new_label.clone());
                changed = true;
            }
        }
    }
    if changed {
        if let Some(parent) = path.parent() {
            if std::fs::create_dir_all(parent).is_err() {
                return Some(false);
            }
        }
        let _ = std::fs::copy(
            &path,
            path.with_extension(format!(
                "json.bak-{}",
                chrono::Utc::now().format("%Y-%m-%dT%H-%M-%S-%6fZ")
            )),
        );
        let data = serde_json::to_vec_pretty(&value).unwrap_or_default();
        if atomic_write(&path, &data).is_err() {
            return Some(false);
        }
        info!("user/menus.json tab-reload 文案迁移为重新加载（#2829）");
    }
    let _ = std::fs::write(menus_reload_label_marker(base), "1");
    Some(changed)
}

/// user/menus.json 格头（pane-header）一次性迁移：把 #2897 / #2682 新增的默认项
/// 补进旧覆盖。menus 按组替换，旧覆盖里的 pane-header 只有旧 6 项，导致「预览/编辑
/// 切换」「演示」「关闭此格」在已有用户数据上永远不出现。
const MENUS_PANE_HEADER_MARKER: &str = ".menus-pane-header-v1";

fn menus_pane_header_marker(base: &Path) -> PathBuf {
    base.join("user").join(MENUS_PANE_HEADER_MARKER)
}

/// 给旧 user/menus.json 的 pane-header 组补齐内嵌默认里尚缺的项；已有项与自定义
/// 顺序 / 文案保持不动。缺失 / 坏 JSON / 无 items / 标记已存在 → 只写标记。
pub fn migrate_menus_pane_header(base: &Path) -> Option<bool> {
    let spec = find_surface("menus")?;
    if menus_pane_header_marker(base).exists() {
        return Some(false);
    }
    let path = user_override_path(base, spec);
    let raw = match std::fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(_) => {
            let _ = std::fs::create_dir_all(path.parent()?);
            let _ = std::fs::write(menus_pane_header_marker(base), "1");
            return Some(false);
        }
    };
    let mut value: Value = match serde_json::from_str(&raw) {
        Ok(value) => value,
        Err(_) => {
            let _ = std::fs::write(menus_pane_header_marker(base), "1");
            return Some(false);
        }
    };
    let Some(items) = value.get_mut("items").and_then(|v| v.as_array_mut()) else {
        let _ = std::fs::write(menus_pane_header_marker(base), "1");
        return Some(false);
    };
    let has_pane_header = items
        .iter()
        .any(|item| item.get("group").and_then(|v| v.as_str()) == Some("pane-header"));
    if !has_pane_header {
        let _ = std::fs::write(menus_pane_header_marker(base), "1");
        return Some(false);
    }
    let defaults: Vec<Value> = embedded_defaults_json(spec)
        .into_iter()
        .filter(|item| item.get("group").and_then(|v| v.as_str()) == Some("pane-header"))
        .collect();
    let present: std::collections::HashSet<String> = items
        .iter()
        .filter_map(|item| item.get("id").and_then(|v| v.as_str()).map(str::to_string))
        .collect();
    let mut changed = false;
    for item in defaults {
        let id = item
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if id.is_empty() || present.contains(&id) {
            continue;
        }
        items.push(item);
        changed = true;
    }
    if changed {
        if std::fs::create_dir_all(path.parent().unwrap_or(base)).is_err() {
            return Some(false);
        }
        let _ = std::fs::copy(
            &path,
            path.with_extension(format!(
                "json.bak-{}",
                chrono::Utc::now().format("%Y-%m-%dT%H-%M-%S-%6fZ")
            )),
        );
        let data = serde_json::to_vec_pretty(&value).unwrap_or_default();
        if atomic_write(&path, &data).is_err() {
            return Some(false);
        }
        info!("user/menus.json pane-header 已补齐新增默认项");
    }
    let _ = std::fs::write(menus_pane_header_marker(base), "1");
    Some(changed)
}

/// user/menus.json 格头（pane-header）v2 迁移：
/// - 移除与文件右键重复的「分享」「定位」；
/// - 把「预览/编辑」排到「源码模式」之前。
const MENUS_PANE_HEADER_V2_MARKER: &str = ".menus-pane-header-v2";
const RETIRED_PANE_HEADER_IDS: &[&str] = &["pane-share", "pane-locate"];
const PANE_HEADER_V2_ORDER: &[(&str, u64)] = &[
    ("pane-new-file", 1),
    ("pane-new-excalidraw", 2),
    ("pane-new-drawio", 3),
    ("pane-split-right", 4),
    ("pane-split-down", 5),
    ("pane-mode-toggle", 6),
    ("pane-source", 7),
    ("pane-presentation", 8),
    ("pane-close", 9),
];

fn menus_pane_header_v2_marker(base: &Path) -> PathBuf {
    base.join("user").join(MENUS_PANE_HEADER_V2_MARKER)
}

pub fn migrate_menus_pane_header_v2(base: &Path) -> Option<bool> {
    let spec = find_surface("menus")?;
    if menus_pane_header_v2_marker(base).exists() {
        return Some(false);
    }
    let path = user_override_path(base, spec);
    let raw = match std::fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(_) => {
            let _ = std::fs::create_dir_all(path.parent()?);
            let _ = std::fs::write(menus_pane_header_v2_marker(base), "1");
            return Some(false);
        }
    };
    let mut value: Value = match serde_json::from_str(&raw) {
        Ok(value) => value,
        Err(_) => {
            let _ = std::fs::write(menus_pane_header_v2_marker(base), "1");
            return Some(false);
        }
    };
    let Some(items) = value.get_mut("items").and_then(|v| v.as_array_mut()) else {
        let _ = std::fs::write(menus_pane_header_v2_marker(base), "1");
        return Some(false);
    };
    let has_pane_header = items
        .iter()
        .any(|item| item.get("group").and_then(|v| v.as_str()) == Some("pane-header"));
    if !has_pane_header {
        let _ = std::fs::write(menus_pane_header_v2_marker(base), "1");
        return Some(false);
    }
    let mut changed = false;
    let before = items.len();
    items.retain(|item| {
        if item.get("group").and_then(|v| v.as_str()) != Some("pane-header") {
            return true;
        }
        let id = item.get("id").and_then(|v| v.as_str()).unwrap_or("");
        !RETIRED_PANE_HEADER_IDS.contains(&id)
    });
    if items.len() != before {
        changed = true;
    }
    let defaults: Vec<Value> = embedded_defaults_json(spec)
        .into_iter()
        .filter(|item| {
            item.get("group").and_then(|v| v.as_str()) == Some("pane-header")
                && !item
                    .get("id")
                    .and_then(|v| v.as_str())
                    .is_some_and(|id| RETIRED_PANE_HEADER_IDS.contains(&id))
        })
        .collect();
    for item in &mut *items {
        if item.get("group").and_then(|v| v.as_str()) != Some("pane-header") {
            continue;
        }
        let id = item
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if let Some((_, order)) = PANE_HEADER_V2_ORDER.iter().find(|(key, _)| *key == id) {
            if let Some(obj) = item.as_object_mut() {
                if obj.get("order").and_then(|v| v.as_u64()) != Some(*order) {
                    obj.insert("order".to_string(), Value::from(*order));
                    changed = true;
                }
            }
        }
    }
    let present: std::collections::HashSet<String> = items
        .iter()
        .filter_map(|item| item.get("id").and_then(|v| v.as_str()).map(str::to_string))
        .collect();
    for item in defaults {
        let id = item
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if id.is_empty() || present.contains(&id) {
            continue;
        }
        items.push(item);
        changed = true;
    }
    if changed {
        if std::fs::create_dir_all(path.parent().unwrap_or(base)).is_err() {
            return Some(false);
        }
        let _ = std::fs::copy(
            &path,
            path.with_extension(format!(
                "json.bak-{}",
                chrono::Utc::now().format("%Y-%m-%dT%H-%M-%S-%6fZ")
            )),
        );
        let data = serde_json::to_vec_pretty(&value).unwrap_or_default();
        if atomic_write(&path, &data).is_err() {
            return Some(false);
        }
        info!("user/menus.json pane-header 已移除分享/定位并把模式切换移到源码之前");
    }
    let _ = std::fs::write(menus_pane_header_v2_marker(base), "1");
    Some(changed)
}

/// user/menus.json 格头 v3：默认项文案「预览/编辑切换」更名为「预览/编辑」。
const MENUS_PANE_HEADER_V3_MARKER: &str = ".menus-pane-header-v3";

fn menus_pane_header_v3_marker(base: &Path) -> PathBuf {
    base.join("user").join(MENUS_PANE_HEADER_V3_MARKER)
}

pub fn migrate_menus_pane_header_v3(base: &Path) -> Option<bool> {
    let spec = find_surface("menus")?;
    if menus_pane_header_v3_marker(base).exists() {
        return Some(false);
    }
    let path = user_override_path(base, spec);
    let raw = match std::fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(_) => {
            let _ = std::fs::create_dir_all(path.parent()?);
            let _ = std::fs::write(menus_pane_header_v3_marker(base), "1");
            return Some(false);
        }
    };
    let mut value: Value = match serde_json::from_str(&raw) {
        Ok(value) => value,
        Err(_) => {
            let _ = std::fs::write(menus_pane_header_v3_marker(base), "1");
            return Some(false);
        }
    };
    let Some(items) = value.get_mut("items").and_then(|v| v.as_array_mut()) else {
        let _ = std::fs::write(menus_pane_header_v3_marker(base), "1");
        return Some(false);
    };
    let mut changed = false;
    for item in items.iter_mut() {
        if item.get("group").and_then(|v| v.as_str()) != Some("pane-header") {
            continue;
        }
        if item.get("id").and_then(|v| v.as_str()) != Some("pane-mode-toggle") {
            continue;
        }
        if item.get("label").and_then(|v| v.as_str()) == Some("预览/编辑切换") {
            if let Some(obj) = item.as_object_mut() {
                obj.insert("label".to_string(), Value::from("预览/编辑"));
                changed = true;
            }
        }
    }
    if changed {
        if std::fs::create_dir_all(path.parent().unwrap_or(base)).is_err() {
            return Some(false);
        }
        let _ = std::fs::copy(
            &path,
            path.with_extension(format!(
                "json.bak-{}",
                chrono::Utc::now().format("%Y-%m-%dT%H-%M-%S-%6fZ")
            )),
        );
        let data = serde_json::to_vec_pretty(&value).unwrap_or_default();
        if atomic_write(&path, &data).is_err() {
            return Some(false);
        }
        info!("user/menus.json pane-header 预览/编辑切换 文案已更名为 预览/编辑");
    }
    let _ = std::fs::write(menus_pane_header_v3_marker(base), "1");
    Some(changed)
}

/// 同目录临时文件 → fsync → rename（与 config.rs 的 atomic_write 同语义）。
fn atomic_write(path: &Path, data: &[u8]) -> std::io::Result<()> {
    let dir = path
        .parent()
        .ok_or_else(|| std::io::Error::other("数据面路径无父目录"))?;
    let nanos = SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "surface.json".into());
    let tmp = dir.join(format!(".{file_name}.tmp-{}-{nanos}", std::process::id()));
    {
        use std::io::Write;
        let mut file = std::fs::File::create(&tmp)?;
        file.write_all(data)?;
        file.sync_all()?;
    }
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e
    })
}

/// 用户覆盖来源：`html-toolbar` 读 `user/settings.json` 的 `htmlToolbarItems`
/// 字段（既有语义不变，id 字符串数组）；`menus` / `capsules` 读各自
/// `user/<id>.json` 的 `items` **对象数组**（#1551：覆盖数组定义集合与顺序，
/// 每项按 id 与默认项深合并，允许只写 `{id,label}` 这类部分项）；`icons` 读
/// `user/icons.json` 的 `items` 对象（map 型逐键深合并）。
/// 文件缺失 / 损坏 / 字段缺失都返回 None（回落默认）。
enum Override {
    /// html-toolbar：项 id 字符串数组（既有语义，设置页按 id 排序）。
    Ids(Vec<String>),
    /// menus / capsules：项对象数组（顺序即语义，逐项按 id 深合并）。
    Items(Vec<Value>),
    /// icons：概念键 → 覆盖定义。
    Map(Vec<(String, Value)>),
}

/// 用户覆盖文件大小上限：与 `validate_config` 的量级约束对齐，避免恶意/事故
/// 大文件在合并时放大开销（#1474 第 5 项）。超限视为无覆盖并告警。
const SURFACE_OVERRIDE_MAX_BYTES: u64 = 256 * 1024;

fn read_override_file(spec: &SurfaceSpec, base: &Path) -> Option<Value> {
    let path = user_override_path(base, spec);
    if let Ok(meta) = std::fs::metadata(&path) {
        if meta.len() > SURFACE_OVERRIDE_MAX_BYTES {
            warn!(
                path = %path.display(),
                size = meta.len(),
                "数据面用户覆盖超过 {} 字节，已忽略并回落默认",
                SURFACE_OVERRIDE_MAX_BYTES
            );
            return None;
        }
    }
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn user_override(spec: &SurfaceSpec, base: &Path) -> Option<Override> {
    match spec.shape {
        SurfaceShape::Toolbar => {
            let value = read_override_file(spec, base)?;
            let items = value.get("htmlToolbarItems")?.as_array()?;
            Some(Override::Ids(
                items
                    .iter()
                    .filter_map(|v| v.as_str().map(|s| s.to_string()))
                    .collect(),
            ))
        }
        SurfaceShape::Menu
        | SurfaceShape::Capsule
        | SurfaceShape::ReaderPreset
        | SurfaceShape::CareScale
        | SurfaceShape::PaneMode
        | SurfaceShape::Keybinding
        | SurfaceShape::NewDoc
        | SurfaceShape::UnderlineStyle
        | SurfaceShape::FestivalRule => {
            let value = read_override_file(spec, base)?;
            let items = value.get("items")?.as_array()?;
            Some(Override::Items(items.clone()))
        }
        SurfaceShape::Icon => {
            let value = read_override_file(spec, base)?;
            let items = value.get("items")?.as_object()?;
            Some(Override::Map(
                items.iter().map(|(k, v)| (k.clone(), v.clone())).collect(),
            ))
        }
    }
}

/// 单个面的有效集合与告警。
#[derive(Debug, Clone, Serialize)]
pub struct SurfaceLoad {
    pub id: String,
    pub items: Vec<Value>,
    pub warnings: Vec<String>,
}

/// 供写边界复用（#1551）：读路径与 patch 写路径共用同一套深合并语义。
pub(crate) fn merge_public(base: &Value, over: &Value) -> Value {
    deep_merge(base, over)
}

/// 判断某面是否存在有效用户覆盖（profile 包导出 / diff 用）：文件缺失、
/// 损坏、`items` 缺失都算「无覆盖」——与 `user_override` 的读语义一致。
pub(crate) fn has_surface_override(spec: &SurfaceSpec, base: &Path) -> bool {
    user_override(spec, base).is_some()
}

/// 保存某面用户覆盖（票 1.4）：`items` 为 null 删除覆盖，否则写 `{"items": [...]}`。
/// 写前快照 + 校验 + 原子写，只动 user 层。
pub fn save_surface_override(base: &Path, id: &str, items: Option<Value>) -> Result<(), AppError> {
    let spec = find_surface(id).ok_or_else(|| AppError::Validation {
        context: "surface".into(),
        message: format!("数据面未登记: {id}"),
    })?;
    let payload = match items {
        Some(items) => serde_json::json!({ "items": items }),
        None => Value::Null,
    };
    if payload.is_null() {
        return install_surface_override(spec, base, None);
    }
    // 先校验后快照：被拒的写不再留一份无意义的快照（S10）。
    validate_surface_override_with_catalog(
        spec,
        &payload,
        Some(&crate::extension_packages::enabled_plugin_command_ids_at(
            base,
        )),
    )?;
    snapshot_surface(base, spec).map_err(|e| AppError::Io {
        context: "save_surface_override".into(),
        source: e,
    })?;
    install_surface_override(spec, base, Some(&payload))
}

/// 安装某面的用户覆盖（profile 包应用 / 联合快照回滚共用）：把 `payload`
/// 原子写进该面的覆盖文件，只动用户覆盖层。`payload` 为 `None` 表示删除
/// 覆盖（恢复默认）。写前经 `validate_surface_override` 校验，非法即拒绝。
pub(crate) fn install_surface_override(
    spec: &SurfaceSpec,
    base: &Path,
    payload: Option<&Value>,
) -> Result<(), AppError> {
    let path = user_override_path(base, spec);
    let Some(payload) = payload else {
        if path.exists() {
            std::fs::remove_file(&path).map_err(|e| AppError::Io {
                context: "install_surface_override".into(),
                source: e,
            })?;
        }
        return Ok(());
    };
    validate_surface_override_with_catalog(
        spec,
        payload,
        Some(&crate::extension_packages::enabled_plugin_command_ids_at(
            base,
        )),
    )?;
    let stored = match spec.shape {
        // html-toolbar 的覆盖在 user/settings.json 的 htmlToolbarItems 字段
        // （D9 兼容）：只取 items 数组写进该字段，保留 settings 其余键。
        SurfaceShape::Toolbar => {
            let items = payload
                .get("items")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let current = crate::config::read_json_or_quarantine(&path).unwrap_or(Value::Null);
            let mut obj = match current {
                Value::Object(map) => map,
                _ => serde_json::Map::new(),
            };
            obj.insert("htmlToolbarItems".into(), Value::Array(items));
            Value::Object(obj)
        }
        _ => payload.clone(),
    };
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| AppError::Io {
            context: "install_surface_override".into(),
            source: e,
        })?;
    }
    let data = serde_json::to_vec_pretty(&stored).map_err(|e| AppError::Serialization {
        context: "install_surface_override".into(),
        source: e,
    })?;
    crate::config::atomic_write(&path, &data)
}

/// 校验待安装的面覆盖：`schemaVersion` 不得高于宿主支持；`items` 形状与该面
/// 读语义一致（html-toolbar 为 id 字符串数组；icons 为概念键对象；其余为对象
/// 数组）。非法即拒绝，不落盘。
/// 键位项按合成目录（内置 ∪ `plugin_ids`）校验：未登记命令的覆盖项拒绝落盘
/// （票 1.4 / D5）；`plugin:` 前缀的失效行被容忍，由 merge 层保留 + 告警。
fn validate_surface_override_with_catalog(
    spec: &SurfaceSpec,
    payload: &Value,
    plugin_ids: Option<&std::collections::HashSet<String>>,
) -> Result<(), AppError> {
    if override_schema_version_value(payload) > SUPPORTED_SURFACE_SCHEMA {
        return Err(AppError::Validation {
            context: "profile".into(),
            message: format!(
                "数据面 {} 覆盖 schemaVersion {} 高于宿主支持 {}",
                spec.id,
                override_schema_version_value(payload),
                SUPPORTED_SURFACE_SCHEMA
            ),
        });
    }
    if !surface_override_shape_ok(spec, payload) {
        return Err(AppError::Validation {
            context: "profile".into(),
            message: format!("数据面 {} 覆盖 items 形状不符", spec.id),
        });
    }
    if spec.shape == SurfaceShape::Keybinding {
        let items = payload.get("items").and_then(Value::as_array);
        if let Some(items) = items {
            let defaults = embedded_defaults_json(spec);
            let mut merged_set = defaults.clone();
            for entry in items {
                let id = entry.get("id").and_then(|v| v.as_str());
                let merged = defaults
                    .iter()
                    .find(|item| item.get("id").and_then(|v| v.as_str()) == id)
                    .map(|base| deep_merge(base, entry))
                    .unwrap_or_else(|| entry.clone());
                if validate_keybinding_item_with_catalog(&merged, plugin_ids).is_none() {
                    return Err(AppError::Validation {
                        context: "keybindings".into(),
                        message: format!("键位项非法或引用未登记命令: {}", id.unwrap_or("(缺 id)")),
                    });
                }
                match merged_set
                    .iter()
                    .position(|item| item.get("id").and_then(|v| v.as_str()) == id)
                {
                    Some(pos) => merged_set[pos] = merged,
                    None => merged_set.push(merged),
                }
            }
            if !keybindings_conflict_free_with_catalog(&merged_set, plugin_ids) {
                return Err(AppError::Validation {
                    context: "keybindings".into(),
                    message: "键位覆盖存在同作用域同上下文键冲突".into(),
                });
            }
        }
    }
    Ok(())
}

/// 覆盖 JSON 自报的 `schemaVersion`（缺省即宿主支持版本）。
pub(crate) fn override_schema_version_value(payload: &Value) -> u32 {
    payload
        .get("schemaVersion")
        .and_then(Value::as_u64)
        .map(|version| u32::try_from(version).unwrap_or(u32::MAX))
        .unwrap_or(SUPPORTED_SURFACE_SCHEMA)
}

/// `items` 形状是否与该面读语义一致（html-toolbar 为 id 字符串数组；icons 为
/// 概念键对象；其余为对象数组）。
pub(crate) fn surface_override_shape_ok(spec: &SurfaceSpec, payload: &Value) -> bool {
    let items = payload.get("items");
    match spec.shape {
        SurfaceShape::Toolbar => items
            .and_then(Value::as_array)
            .map(|list| list.iter().all(Value::is_string))
            .unwrap_or(false),
        SurfaceShape::Icon => items.and_then(Value::as_object).is_some(),
        _ => items.and_then(Value::as_array).is_some(),
    }
}

/// 深合并（对象递归，数组/标量整体替换）——与 `config::merge_json` 同语义。
fn deep_merge(base: &Value, over: &Value) -> Value {
    match (base, over) {
        (Value::Object(base_map), Value::Object(over_map)) => {
            let mut merged = base_map.clone();
            for (key, value) in over_map {
                let next = match merged.get(key) {
                    Some(existing) => deep_merge(existing, value),
                    None => value.clone(),
                };
                merged.insert(key.clone(), next);
            }
            Value::Object(merged)
        }
        (_, over) => over.clone(),
    }
}

/// 合并：默认 ← 用户覆盖。list 型分两路：html-toolbar 是 id 字符串数组（既有
/// 语义，设置页按 id 排序）；menus / capsules 是**对象数组**——覆盖数组定义集合
/// 与顺序，每项按 `id` 与同 id 默认项深合并（`{id,label}` 这类部分项必须生效，
/// #1551），默认外的新项在字段齐全时接受。未知 id / 非法项各过滤并聚合为一条
/// 告警；空 / 全非法回落默认。map 型（icons）逐键深合并，未覆盖键保留默认，
/// 未知键（默认不存在的概念键）过滤并聚合为一条告警。
fn merge_list_surface(
    spec: &SurfaceSpec,
    defaults: &[Value],
    override_ids: Option<&[String]>,
) -> SurfaceLoad {
    merge_id_list_surface(spec, defaults, override_ids)
}

fn merge_id_list_surface(
    spec: &SurfaceSpec,
    defaults: &[Value],
    override_ids: Option<&[String]>,
) -> SurfaceLoad {
    let known: std::collections::HashSet<&str> = defaults
        .iter()
        .filter_map(|item| item.get("id")?.as_str())
        .collect();
    let fallback = || SurfaceLoad {
        id: spec.id.to_string(),
        items: defaults.to_vec(),
        warnings: Vec::new(),
    };
    let Some(list) = override_ids else {
        return fallback();
    };
    if list.is_empty() {
        return fallback();
    }
    let mut out: Vec<Value> = Vec::new();
    let mut seen: std::collections::HashSet<&str> = std::collections::HashSet::new();
    let mut unknown: Vec<String> = Vec::new();
    for raw in list {
        if !known.contains(raw.as_str()) {
            if !unknown.contains(raw) {
                unknown.push(raw.clone());
            }
            continue;
        }
        if !seen.insert(raw.as_str()) {
            continue;
        }
        if let Some(item) = defaults
            .iter()
            .find(|item| item.get("id").and_then(|v| v.as_str()) == Some(raw.as_str()))
        {
            out.push(item.clone());
        }
    }
    let mut warnings = Vec::new();
    if !unknown.is_empty() {
        warnings.push(format!("未知动作 id: {}", unknown.join(", ")));
    }
    if out.is_empty() {
        return SurfaceLoad {
            id: spec.id.to_string(),
            items: defaults.to_vec(),
            warnings,
        };
    }
    SurfaceLoad {
        id: spec.id.to_string(),
        items: out,
        warnings,
    }
}

/// 对象数组合并：按 `spec.merge` 分两路。
/// - `ById`（capsules 除外：reader-presets / care-scale / pane-modes）：覆盖按 id
///   并入默认集合——未列出的默认 id 保留，覆盖项整体替换同 id 默认项（DS-9/10/11）。
/// - `ItemsReplace`（capsules，#1551）：覆盖数组是**全量清单**——定义有效集合与
///   顺序（顺序即语义），未列出的默认项不补回（DS-1）。
/// 两路都逐项按 `id` 与同 id 默认项深合并，`{id,label}` 这类部分项只改给出的字段；
/// 默认外的新项须自带齐全字段并通过形状校验。未知 id 与非法项各聚合为一条告警；
/// 空 / 全非法回落完整默认。
fn merge_object_list_surface(
    spec: &SurfaceSpec,
    defaults: &[Value],
    over: Option<&[Value]>,
) -> SurfaceLoad {
    match spec.merge {
        MergeStrategy::ById => merge_object_list_by_id(spec, defaults, over),
        _ => merge_object_list_replace(spec, defaults, over),
    }
}

/// `ItemsReplace` 语义（capsules）：覆盖数组定义有效集合与顺序，未列出的默认项
/// 不补回（DS-1 / DS-7「只留三个按钮」）。
fn merge_object_list_replace(
    spec: &SurfaceSpec,
    defaults: &[Value],
    over: Option<&[Value]>,
) -> SurfaceLoad {
    let fallback = || SurfaceLoad {
        id: spec.id.to_string(),
        items: defaults.to_vec(),
        warnings: Vec::new(),
    };
    let Some(list) = over else {
        return fallback();
    };
    if list.is_empty() {
        return fallback();
    }
    let known: std::collections::HashSet<&str> = defaults
        .iter()
        .filter_map(|item| item.get("id")?.as_str())
        .collect();
    let mut out: Vec<Value> = Vec::new();
    let mut placed: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut unknown: Vec<String> = Vec::new();
    let mut invalid: Vec<String> = Vec::new();
    for entry in list {
        let partial = match entry {
            Value::Object(_) => entry.clone(),
            _ => {
                invalid.push("(非对象)".into());
                continue;
            }
        };
        let id = match partial.get("id").and_then(|v| v.as_str()) {
            Some(id) => id.to_string(),
            None => {
                invalid.push("(缺 id)".into());
                continue;
            }
        };
        if !placed.insert(id.clone()) {
            continue;
        }
        if spec.shape == SurfaceShape::PaneMode && pane_mode_partial_rejects(&partial) {
            invalid.push(id);
            continue;
        }
        let is_known = known.contains(id.as_str());
        let base = if is_known {
            defaults
                .iter()
                .find(|item| item.get("id").and_then(|v| v.as_str()) == Some(id.as_str()))
        } else {
            None
        };
        let mut merged = match base {
            Some(default_item) => deep_merge(default_item, &partial),
            None => partial.clone(),
        };
        let ok = validate_object_list_item(spec, &mut merged);
        if !ok {
            if is_known {
                invalid.push(id);
            } else if !unknown.contains(&id) {
                unknown.push(id);
            }
            continue;
        }
        out.push(merged);
    }
    let mut warnings = Vec::new();
    if !unknown.is_empty() {
        warnings.push(format!("未知动作 id: {}", unknown.join(", ")));
    }
    if !invalid.is_empty() {
        warnings.push(format!(
            "非法动作项已过滤（{}）: {}",
            spec.id,
            invalid.join(", ")
        ));
    }
    if out.is_empty() {
        return SurfaceLoad {
            id: spec.id.to_string(),
            items: defaults.to_vec(),
            warnings,
        };
    }
    SurfaceLoad {
        id: spec.id.to_string(),
        items: out,
        warnings,
    }
}

/// `ById` 语义（reader-presets / care-scale / pane-modes）：有效集合 = 默认全量
/// ∪ 覆盖，覆盖项按 id 整体替换同 id 默认项；未列出的默认 id 保留（DS-9/10/11）。
/// 顺序 = 默认顺序，新 id 追加在末尾。未知 id 与非法项各聚合为一条告警；
/// 空 / 全非法回落完整默认。
fn merge_object_list_by_id(
    spec: &SurfaceSpec,
    defaults: &[Value],
    over: Option<&[Value]>,
) -> SurfaceLoad {
    let fallback = || SurfaceLoad {
        id: spec.id.to_string(),
        items: defaults.to_vec(),
        warnings: Vec::new(),
    };
    let Some(list) = over else {
        return fallback();
    };
    if list.is_empty() {
        return fallback();
    }
    let mut out: Vec<Value> = defaults.to_vec();
    let mut unknown: Vec<String> = Vec::new();
    let mut invalid: Vec<String> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for entry in list {
        let partial = match entry {
            Value::Object(_) => entry.clone(),
            _ => {
                invalid.push("(非对象)".into());
                continue;
            }
        };
        let id = match partial.get("id").and_then(|v| v.as_str()) {
            Some(id) => id.to_string(),
            None => {
                invalid.push("(缺 id)".into());
                continue;
            }
        };
        if !seen.insert(id.clone()) {
            continue;
        }
        if spec.shape == SurfaceShape::PaneMode && pane_mode_partial_rejects(&partial) {
            invalid.push(id);
            continue;
        }
        let base = defaults
            .iter()
            .find(|item| item.get("id").and_then(|v| v.as_str()) == Some(id.as_str()));
        let mut merged = match base {
            Some(default_item) => deep_merge(default_item, &partial),
            None => partial.clone(),
        };
        if validate_object_list_item(spec, &mut merged) {
            match out
                .iter_mut()
                .find(|item| item.get("id").and_then(|v| v.as_str()) == Some(id.as_str()))
            {
                Some(slot) => *slot = merged,
                None => out.push(merged),
            }
        } else {
            if base.is_some() {
                invalid.push(id);
            } else if !unknown.contains(&id) {
                unknown.push(id);
            }
        }
    }
    let mut warnings = Vec::new();
    if !unknown.is_empty() {
        warnings.push(format!("未知动作 id: {}", unknown.join(", ")));
    }
    if !invalid.is_empty() {
        warnings.push(format!(
            "非法动作项已过滤（{}）: {}",
            spec.id,
            invalid.join(", ")
        ));
    }
    SurfaceLoad {
        id: spec.id.to_string(),
        items: out,
        warnings,
    }
}

/// 形状校验 + 归整回写（宽度 / 倍率按步长归整后写回有效集合，展示与存储同源）。
fn validate_object_list_item(spec: &SurfaceSpec, merged: &mut Value) -> bool {
    match spec.shape {
        SurfaceShape::Capsule => validate_capsule_item(merged).is_some(),
        SurfaceShape::ReaderPreset => match validate_reader_preset(merged) {
            Some(preset) => {
                merged["width"] = serde_json::json!(preset.width);
                true
            }
            None => false,
        },
        SurfaceShape::CareScale => match validate_care_scale(merged) {
            Some(item) => {
                merged["scale"] = serde_json::json!(item.scale);
                true
            }
            None => false,
        },
        SurfaceShape::PaneMode => validate_pane_mode(merged).is_some(),
        SurfaceShape::Keybinding => validate_keybinding_item(merged).is_some(),
        SurfaceShape::NewDoc => validate_new_doc(merged).is_some(),
        SurfaceShape::UnderlineStyle => validate_underline_style(merged).is_some(),
        SurfaceShape::FestivalRule => validate_festival_rule(merged).is_some(),
        _ => false,
    }
}

/// hardcore 的 `revealMs=0` 只可能来自覆盖显式写入（默认 3000 不会被深合并成 0）；
/// 在深合并前对部分项判定，避免默认值掩盖越界写入（DS-11）。
fn pane_mode_partial_rejects(partial: &Value) -> bool {
    partial.get("id").and_then(|v| v.as_str()) == Some(PANE_MODE_REVEAL_DISABLED_ID)
        && partial.get("revealMs").and_then(|v| v.as_u64()) == Some(0)
}

/// 键位面合并（DS-12）：**按 id 并入**——覆盖只改给出的项，未列出的默认项
/// 保留（用户手写一条重映射不会清空其余键位）。覆盖可只写部分字段；`keys`
/// 是作用域表，按作用域替换（写 `global` 不清空默认 `local`，`null` 删除该
/// 作用域）。每并入一项后做同 `(scope, context)` 冲突检测，冲突项拒绝并保留
/// 原默认项；未知 id 与非法项各聚合为一条告警；空覆盖回落完整默认。
fn merge_keybindings_surface(
    spec: &SurfaceSpec,
    defaults: &[Value],
    over: Option<&[Value]>,
) -> SurfaceLoad {
    merge_keybindings_surface_with_catalog(spec, defaults, over, None)
}

/// 同 `merge_keybindings_surface`，但按合成目录（内置 ∪ `plugin_ids`）校验。
/// 覆盖项引用的插件命令若不在合成目录（包停用 / 卸载）→ 保留该项并聚合一条
/// 失效告警（不整面拒收）；重新启用后告警消失、绑定恢复。
fn merge_keybindings_surface_with_catalog(
    spec: &SurfaceSpec,
    defaults: &[Value],
    over: Option<&[Value]>,
    plugin_ids: Option<&std::collections::HashSet<String>>,
) -> SurfaceLoad {
    let fallback = || SurfaceLoad {
        id: spec.id.to_string(),
        items: defaults.to_vec(),
        warnings: Vec::new(),
    };
    let Some(list) = over else {
        return fallback();
    };
    if list.is_empty() {
        return fallback();
    }
    let mut out: Vec<Value> = defaults.to_vec();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut unknown: Vec<String> = Vec::new();
    let mut invalid: Vec<String> = Vec::new();
    let mut stale: Vec<String> = Vec::new();
    for entry in list {
        let Some(partial) = entry.as_object() else {
            invalid.push("(非对象)".into());
            continue;
        };
        let Some(id) = partial.get("id").and_then(|v| v.as_str()) else {
            invalid.push("(缺 id)".into());
            continue;
        };
        if !seen.insert(id.to_string()) {
            continue;
        }
        // 失效插件命令：覆盖项 command 指向的插件命令当前不在合成目录 →
        // 保留行（不参与冲突校验）+ 告警（不整面拒收），重新启用后自动恢复。
        // `plugin:` 前缀的行由 keybinding_catalog_contains 放行（保存路径容忍），
        // 但此处仍按「不在启用目录」判失效，才能保留 + 告警而不是静默生效。
        if let Some(command) = partial.get("command").and_then(|v| v.as_str()) {
            if command.starts_with("plugin:")
                && !plugin_ids.map(|ids| ids.contains(command)).unwrap_or(false)
            {
                stale.push(format!("{id}（{command}）"));
                out.push(entry.clone());
                continue;
            }
        }
        let Some(pos) = out
            .iter()
            .position(|item| item.get("id").and_then(|v| v.as_str()) == Some(id))
        else {
            // 插件命令行不在默认集合里：已启用即接受为新增行（失效行重新启用后
            // 由此恢复）；未启用则按未知 id 过滤。
            let command = partial.get("command").and_then(|v| v.as_str());
            if command.is_some_and(|command| keybinding_catalog_contains(command, plugin_ids)) {
                out.push(entry.clone());
                continue;
            }
            if !unknown.contains(&id.to_string()) {
                unknown.push(id.to_string());
            }
            continue;
        };
        let base = out[pos].clone();
        let mut merged = deep_merge(&base, entry);
        if let Some(over_keys) = partial.get("keys").and_then(|v| v.as_object()) {
            let mut keys = base
                .get("keys")
                .and_then(|v| v.as_object())
                .cloned()
                .unwrap_or_default();
            let mut keys_ok = true;
            for (scope, value) in over_keys {
                match value {
                    Value::Null => {
                        keys.remove(scope);
                    }
                    Value::String(_) => {
                        keys.insert(scope.clone(), value.clone());
                    }
                    _ => keys_ok = false,
                }
            }
            if !keys_ok {
                invalid.push(id.to_string());
                continue;
            }
            if keys.is_empty() {
                merged.as_object_mut().map(|obj| obj.remove("keys"));
            } else {
                merged["keys"] = Value::Object(keys);
            }
        }
        if validate_keybinding_item_with_catalog(&merged, plugin_ids).is_none() {
            invalid.push(id.to_string());
            continue;
        }
        let mut candidate: Vec<Value> = out
            .iter()
            .enumerate()
            .filter(|(index, _)| *index != pos)
            .map(|(_, item)| item.clone())
            .collect();
        candidate.push(merged.clone());
        if !keybindings_conflict_free_with_catalog(&candidate, plugin_ids) {
            invalid.push(id.to_string());
            continue;
        }
        out[pos] = merged;
    }
    let mut warnings = Vec::new();
    if !stale.is_empty() {
        warnings.push(format!("键位引用的插件命令已失效: {}", stale.join(", ")));
    }
    if !unknown.is_empty() {
        warnings.push(format!("未知动作 id: {}", unknown.join(", ")));
    }
    if !invalid.is_empty() {
        warnings.push(format!(
            "非法动作项已过滤（{}）: {}",
            spec.id,
            invalid.join(", ")
        ));
    }
    SurfaceLoad {
        id: spec.id.to_string(),
        items: out,
        warnings,
    }
}

/// 菜单面合并（#1555）：覆盖项自带 `group`，**按组替换**——覆盖里出现的组
/// 整体替换该组（组内逐 id 与默认项深合并，顺序即覆盖顺序），未出现的组保留
/// 默认。整组隐藏 = 该组全部项 `enabled:false`；组级缺席 = 保留默认。
/// 未知 id / 非法项各聚合为一条告警；空覆盖回落完整默认。
fn merge_menu_surface(
    spec: &SurfaceSpec,
    defaults: &[Value],
    over: Option<&[Value]>,
) -> SurfaceLoad {
    let fallback = || SurfaceLoad {
        id: spec.id.to_string(),
        items: defaults.to_vec(),
        warnings: Vec::new(),
    };
    let Some(list) = over else {
        return fallback();
    };
    if list.is_empty() {
        return fallback();
    }
    let known: std::collections::HashSet<&str> = defaults
        .iter()
        .filter_map(|item| item.get("id")?.as_str())
        .collect();
    let mut unknown: Vec<String> = Vec::new();
    let mut invalid: Vec<String> = Vec::new();
    // group → 该组有效项（覆盖顺序）
    let mut replaced: std::collections::HashMap<String, Vec<Value>> =
        std::collections::HashMap::new();
    let mut placed: std::collections::HashSet<String> = std::collections::HashSet::new();
    for entry in list {
        let partial = match entry {
            Value::Object(_) => entry.clone(),
            _ => {
                invalid.push("(非对象)".into());
                continue;
            }
        };
        let id = match partial.get("id").and_then(|v| v.as_str()) {
            Some(id) => id.to_string(),
            None => {
                invalid.push("(缺 id)".into());
                continue;
            }
        };
        if !placed.insert(id.clone()) {
            continue;
        }
        let is_known = known.contains(id.as_str());
        let base = if is_known {
            defaults
                .iter()
                .find(|item| item.get("id").and_then(|v| v.as_str()) == Some(id.as_str()))
        } else {
            None
        };
        let merged = match base {
            Some(default_item) => deep_merge(default_item, &partial),
            None => partial,
        };
        let group = merged
            .get("group")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if validate_menu_item(&merged).is_none() {
            if is_known {
                invalid.push(id);
            } else if !unknown.contains(&id) {
                unknown.push(id);
            }
            continue;
        }
        replaced.entry(group).or_default().push(merged);
    }
    let mut warnings = Vec::new();
    if !unknown.is_empty() {
        warnings.push(format!("未知动作 id: {}", unknown.join(", ")));
    }
    if !invalid.is_empty() {
        warnings.push(format!(
            "非法动作项已过滤（{}）: {}",
            spec.id,
            invalid.join(", ")
        ));
    }
    if replaced.is_empty() {
        return SurfaceLoad {
            id: spec.id.to_string(),
            items: defaults.to_vec(),
            warnings,
        };
    }
    let mut out: Vec<Value> = Vec::with_capacity(defaults.len());
    let mut emitted: std::collections::HashSet<String> = std::collections::HashSet::new();
    for item in defaults {
        let group = item.get("group").and_then(|v| v.as_str()).unwrap_or("");
        match replaced.get(group) {
            Some(items) => {
                if emitted.insert(group.to_string()) {
                    out.extend(items.iter().cloned());
                }
            }
            None => out.push(item.clone()),
        }
    }
    SurfaceLoad {
        id: spec.id.to_string(),
        items: out,
        warnings,
    }
}

/// map 型合并（icons）：默认 ← 覆盖逐键深合并；覆盖里非法 / 未知的概念键过滤
/// 并聚合为一条告警；空覆盖回落默认。
fn merge_map_surface(
    spec: &SurfaceSpec,
    defaults: &[Value],
    over: Option<&[(String, Value)]>,
) -> SurfaceLoad {
    let fallback = || SurfaceLoad {
        id: spec.id.to_string(),
        items: defaults.to_vec(),
        warnings: Vec::new(),
    };
    let Some(entries) = over else {
        return fallback();
    };
    if entries.is_empty() {
        return fallback();
    }
    let known: std::collections::HashSet<&str> = defaults
        .iter()
        .filter_map(|item| item.get("key")?.as_str())
        .collect();
    let mut rejected: Vec<String> = Vec::new();
    let mut merged: std::collections::HashMap<String, Value> = std::collections::HashMap::new();
    // 默认集合外的新概念键：整条定义追加到有效集合尾部（DS-6 用户故事 9）。
    let mut appended: Vec<Value> = Vec::new();
    for (key, value) in entries {
        let over_has_path = value
            .get("d")
            .and_then(|v| v.as_str())
            .map(|s| !s.is_empty())
            .unwrap_or(false)
            || value
                .get("s")
                .and_then(|v| v.as_str())
                .map(|s| !s.is_empty())
                .unwrap_or(false)
            || value
                .get("parts")
                .and_then(|v| v.as_array())
                .map(|parts| {
                    parts.iter().any(|part| {
                        part.get("d")
                            .and_then(|v| v.as_str())
                            .map(|s| !s.is_empty())
                            .unwrap_or(false)
                            || part
                                .get("s")
                                .and_then(|v| v.as_str())
                                .map(|s| !s.is_empty())
                                .unwrap_or(false)
                    })
                })
                .unwrap_or(false);
        // 已有概念键：允许只改 label（不重复 path 组），深合并会保留默认 path；
        // 新概念键必须自带 path 组，否则拒绝并聚合告警（DS-4 / DS-6）。
        if known.contains(key.as_str()) {
            if !merged.contains_key(key) {
                merged.insert(key.clone(), value.clone());
            }
        } else if !merged.contains_key(key) {
            if !over_has_path {
                if !rejected.contains(key) {
                    rejected.push(key.clone());
                }
                continue;
            }
            let label_ok = value
                .get("label")
                .and_then(|v| v.as_str())
                .map(|s| !s.is_empty())
                .unwrap_or(false);
            if !label_ok {
                if !rejected.contains(key) {
                    rejected.push(key.clone());
                }
                continue;
            }
            let mut item = value.as_object().cloned().unwrap_or_default();
            item.insert("key".into(), Value::String(key.clone()));
            appended.push(Value::Object(item));
        }
    }
    if merged.is_empty() && appended.is_empty() {
        let mut warnings = Vec::new();
        if !rejected.is_empty() {
            warnings.push(format!(
                "非法图标定义已过滤（{}）: {}",
                spec.id,
                rejected.join(", ")
            ));
        }
        return SurfaceLoad {
            id: spec.id.to_string(),
            items: defaults.to_vec(),
            warnings,
        };
    }
    let mut items: Vec<Value> = defaults
        .iter()
        .map(|item| {
            let key = item.get("key").and_then(|v| v.as_str()).unwrap_or("");
            match merged.get(key) {
                Some(over) => {
                    let base = item.as_object().cloned().unwrap_or_default();
                    let over_map = over.as_object().cloned().unwrap_or_default();
                    let mut next = base;
                    for (field, value) in &over_map {
                        let merged = match (next.get(field), value) {
                            (Some(Value::Object(_)), Value::Object(_)) => {
                                deep_merge(next.get(field).unwrap(), value)
                            }
                            _ => value.clone(),
                        };
                        next.insert(field.clone(), merged);
                    }
                    Value::Object(next)
                }
                None => item.clone(),
            }
        })
        .collect();
    items.extend(appended);
    let mut warnings = Vec::new();
    if !rejected.is_empty() {
        warnings.push(format!(
            "非法图标定义已过滤（{}）: {}",
            spec.id,
            rejected.join(", ")
        ));
    }
    SurfaceLoad {
        id: spec.id.to_string(),
        items,
        warnings,
    }
}
/// 新建默认面合并（D8）：单配置面，覆盖数组首项即全量配置（无 id 语义）。
/// 覆盖首项与默认项深合并（缺省字段回落默认），非法项过滤并聚合告警；
/// 空覆盖 / 全非法回落完整默认。
fn merge_new_doc_surface(
    spec: &SurfaceSpec,
    defaults: &[Value],
    over: Option<&[Value]>,
) -> SurfaceLoad {
    let fallback = || SurfaceLoad {
        id: spec.id.to_string(),
        items: defaults.to_vec(),
        warnings: Vec::new(),
    };
    let Some(list) = over else {
        return fallback();
    };
    if list.is_empty() {
        return fallback();
    }
    let mut invalid: Vec<String> = Vec::new();
    let mut out: Vec<Value> = Vec::new();
    for entry in list {
        let partial = match entry {
            Value::Object(_) => entry.clone(),
            _ => {
                invalid.push("(非对象)".into());
                continue;
            }
        };
        let base = defaults.first().cloned().unwrap_or_else(|| {
            serde_json::json!({
                "filenamePattern": "未命名",
                "templateId": "",
                "initialContent": ""
            })
        });
        let merged = deep_merge(&base, &partial);
        if validate_new_doc(&merged).is_none() {
            invalid.push(
                merged
                    .get("filenamePattern")
                    .and_then(|v| v.as_str())
                    .unwrap_or("(缺 filenamePattern)")
                    .to_string(),
            );
            continue;
        }
        out.push(merged);
        break;
    }
    let mut warnings = Vec::new();
    if !invalid.is_empty() {
        warnings.push(format!(
            "非法动作项已过滤（{}）: {}",
            spec.id,
            invalid.join(", ")
        ));
    }
    if out.is_empty() {
        return SurfaceLoad {
            id: spec.id.to_string(),
            items: defaults.to_vec(),
            warnings,
        };
    }
    SurfaceLoad {
        id: spec.id.to_string(),
        items: out,
        warnings,
    }
}

/// dir 形态加载：目录即默认集合，无单一默认文件（无物化、无用户覆盖）。
///
/// 决策（2.1）：按 `spec.id` 约定分派而非重写扫描器——`snippets` / `templates`
/// 复用 `crate::extensions` 既有扫描器；其余 id 读 `<base>/<default_file 去 .json>/*.json`，
/// 每文件一项，非法文件跳过并聚合为一条告警。
fn load_dir_surface(spec: &SurfaceSpec, base: &Path) -> SurfaceLoad {
    let mut warnings: Vec<String> = Vec::new();
    let items: Vec<Value> = match spec.id {
        "snippets" => crate::extensions::scan_snippets(base, &mut warnings)
            .into_iter()
            .filter_map(|snippet| serde_json::to_value(snippet).ok())
            .collect(),
        "templates" => crate::extensions::scan_templates(base, &mut warnings)
            .into_iter()
            .filter_map(|template| serde_json::to_value(template).ok())
            .collect(),
        _ => load_json_dir_items(spec, base, &mut warnings),
    };
    SurfaceLoad {
        id: spec.id.to_string(),
        items,
        warnings,
    }
}

/// 每 `*.json` 文件一项。目录缺失返回空且不告警；非法文件跳过并聚合一条告警。
fn load_json_dir_items(spec: &SurfaceSpec, base: &Path, warnings: &mut Vec<String>) -> Vec<Value> {
    let stem = spec
        .default_file
        .strip_suffix(".json")
        .unwrap_or(spec.default_file);
    let dir = base.join(stem);
    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Vec::new(),
        Err(e) => {
            warnings.push(format!("dir 面 {}: 无法读取目录（{e}）", spec.id));
            return Vec::new();
        }
    };

    let mut names: Vec<String> = entries
        .flatten()
        .filter(|entry| entry.path().is_file())
        .filter_map(|entry| entry.file_name().to_str().map(str::to_string))
        .filter(|name| name.ends_with(".json"))
        .collect();
    names.sort();

    let mut items = Vec::new();
    let mut skipped = 0usize;
    let mut first_bad: Option<String> = None;
    for name in names {
        let parsed = std::fs::read_to_string(dir.join(&name))
            .ok()
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok());
        match parsed {
            Some(value) => items.push(value),
            None => {
                skipped += 1;
                if first_bad.is_none() {
                    first_bad = Some(name);
                }
            }
        }
    }
    if skipped > 0 {
        warnings.push(format!(
            "dir 面 {}: 跳过 {skipped} 个非法文件（首个：{}）",
            spec.id,
            first_bad.unwrap_or_default()
        ));
    }
    items
}

/// package 形态加载：复用扩展包管线，无物化、无用户覆盖。
///
/// 决策（3.1）：`spec.default_file` 即贡献类别；启用态由 `enabled_contributions`
/// 从 `settings.extensions` 读取，停用包的贡献自然消失。warnings 原样透传。
fn load_package_surface(spec: &SurfaceSpec, base: &Path) -> SurfaceLoad {
    let (contributions, warnings) = crate::extension_packages::enabled_contributions(base);
    let items: Vec<Value> = match spec.default_file {
        "menus" => contributions.menus,
        "toolbar" => contributions
            .toolbar
            .into_iter()
            .map(Value::String)
            .collect(),
        "theme" => contributions
            .theme
            .into_iter()
            .map(|(key, value)| serde_json::json!({ "key": key, "value": value }))
            .collect(),
        "snippets" => contributions
            .snippets
            .into_iter()
            .filter_map(|snippet| serde_json::to_value(snippet).ok())
            .collect(),
        category => {
            let mut warnings = warnings;
            warnings.push(format!("package 面 {}: 未知贡献类别 {}", spec.id, category));
            return SurfaceLoad {
                id: spec.id.to_string(),
                items: Vec::new(),
                warnings,
            };
        }
    };
    SurfaceLoad {
        id: spec.id.to_string(),
        items,
        warnings,
    }
}

/// 加载单个面：物化默认 ← 用户覆盖。dir/package 面无单一默认文件，走独立适配分支。
pub fn load_surface(spec: &SurfaceSpec, base: &Path) -> SurfaceLoad {
    if spec.default_source == DefaultSource::Dir {
        return load_dir_surface(spec, base);
    }
    if spec.default_source == DefaultSource::Package {
        return load_package_surface(spec, base);
    }
    let schema_version = override_schema_version(spec, base);
    if schema_version > SUPPORTED_SURFACE_SCHEMA {
        return rollback_unsupported_schema(spec, base, schema_version);
    }
    // keybindings 面按启用插件命令的合成目录校验（票 1.4 / D5）：已启用插件命令
    // 放行生效，失效行保留 + 告警。其余面传 None（内置目录语义）。
    if spec.shape == SurfaceShape::Keybinding {
        let plugin_ids = crate::extension_packages::enabled_plugin_command_ids_at(base);
        return load_embedded_surface_with_catalog(spec, base, Some(&plugin_ids));
    }
    load_embedded_surface(spec, base)
}

pub(crate) fn override_schema_version(spec: &SurfaceSpec, base: &Path) -> u32 {
    let path = user_override_path(base, spec);
    if let Ok(meta) = std::fs::metadata(&path) {
        if meta.len() > SURFACE_OVERRIDE_MAX_BYTES {
            return SUPPORTED_SURFACE_SCHEMA;
        }
    }
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return SUPPORTED_SURFACE_SCHEMA;
    };
    serde_json::from_str::<Value>(&raw)
        .ok()
        .and_then(|value| value.get("schemaVersion").and_then(Value::as_u64))
        .map(|version| u32::try_from(version).unwrap_or(u32::MAX))
        .unwrap_or(SUPPORTED_SURFACE_SCHEMA)
}

fn rollback_unsupported_schema(spec: &SurfaceSpec, base: &Path, version: u32) -> SurfaceLoad {
    if restore_latest_snapshot(spec, base) {
        let mut loaded = load_embedded_surface(spec, base);
        loaded
            .warnings
            .push(unsupported_schema_warning(spec, version, "最近快照"));
        return loaded;
    }
    SurfaceLoad {
        id: spec.id.to_string(),
        items: embedded_defaults_json(spec),
        warnings: vec![unsupported_schema_warning(spec, version, "内嵌默认")],
    }
}

fn restore_latest_snapshot(spec: &SurfaceSpec, base: &Path) -> bool {
    let latest = match list_surface_snapshots(base, spec.id) {
        Ok(names) => names.into_iter().last(),
        Err(e) => {
            warn!(id = %spec.id, error = %e, "数据面快照目录不可读，回落内嵌默认");
            return false;
        }
    };
    let Some(name) = latest else {
        return false;
    };
    let target = user_override_path(base, spec);
    if let Some(parent) = target.parent() {
        if std::fs::create_dir_all(parent).is_err() {
            return false;
        }
    }
    match std::fs::copy(surface_snapshot_path(base, spec.id, &name), &target) {
        Ok(_) => true,
        Err(e) => {
            warn!(id = %spec.id, snapshot = %name, error = %e, "数据面快照回滚失败，回落内嵌默认");
            false
        }
    }
}

fn unsupported_schema_warning(spec: &SurfaceSpec, version: u32, target: &str) -> String {
    format!(
        "面 {}: schemaVersion {} 高于当前支持 {}，已回滚到{}",
        spec.id, version, SUPPORTED_SURFACE_SCHEMA, target
    )
}

fn load_embedded_surface(spec: &SurfaceSpec, base: &Path) -> SurfaceLoad {
    load_embedded_surface_with_catalog(spec, base, None)
}

/// 同 `load_embedded_surface`，但合并用户覆盖时按合成目录（内置 ∪ `plugin_ids`）
/// 校验键位项（票 1.4 / D5）。`load_surface` 传 `None`（内置目录语义）；
/// `load_all` 的 keybindings 分支传启用插件命令集合——两者共用同一 profile 层
/// 与默认文件告警路径，避免「总览丢 profile 覆盖」的漂移（S1 / SP1）。
fn load_embedded_surface_with_catalog(
    spec: &SurfaceSpec,
    base: &Path,
    plugin_ids: Option<&std::collections::HashSet<String>>,
) -> SurfaceLoad {
    let defaults = materialize(spec, base);
    let over = user_override(spec, base);
    let mut loaded = merge_override(spec, &defaults, over, plugin_ids);
    // profile 层在用户层之上再并一次（SP-2）：有效集 = 默认 ← 用户层 ← profile 层。
    let active = active_profile_id_at(base);
    if active != DEFAULT_PROFILE_ID {
        match profile_override(spec, base, &active) {
            Some(profile_over) => {
                loaded = merge_override(spec, &loaded.items, Some(profile_over), plugin_ids);
            }
            None => loaded.warnings.insert(
                0,
                format!(
                    "profile {active} 未覆盖数据面 {}（或覆盖形状非法）",
                    spec.id
                ),
            ),
        }
    }
    // 默认文件自身被过滤的告警也透传（DS-4：有效集合不因单个非法项整体失败）。
    if let Ok(raw) = std::fs::read_to_string(surface_file_path(base, spec)) {
        let (_, warnings) = parse_default_json(spec, &raw);
        loaded.warnings.splice(0..0, warnings);
    }
    loaded
}

fn merge_override(
    spec: &SurfaceSpec,
    defaults: &[Value],
    over: Option<Override>,
    plugin_ids: Option<&std::collections::HashSet<String>>,
) -> SurfaceLoad {
    match over {
        None => merge_list_surface(spec, defaults, None),
        Some(Override::Ids(ids)) => merge_list_surface(spec, defaults, Some(&ids)),
        Some(Override::Items(items)) => match spec.shape {
            SurfaceShape::Menu => merge_menu_surface(spec, defaults, Some(&items)),
            SurfaceShape::Keybinding => {
                merge_keybindings_surface_with_catalog(spec, defaults, Some(&items), plugin_ids)
            }
            SurfaceShape::NewDoc => merge_new_doc_surface(spec, defaults, Some(&items)),
            _ => merge_object_list_surface(spec, defaults, Some(&items)),
        },
        Some(Override::Map(entries)) => merge_map_surface(spec, defaults, Some(&entries)),
    }
}

/// 加载全部已登记面。
pub fn load_all(base: &Path) -> Vec<SurfaceLoad> {
    let mut loads: Vec<SurfaceLoad> = SURFACES
        .iter()
        .map(|spec| load_surface(spec, base))
        .collect();

    let (contributions, _) = crate::extension_packages::enabled_contributions(base);
    // 合成目录（票 1.4 / D5）：直接从已算出的 contributions.commands 派生，
    // 不再二次调 enabled_plugin_command_ids_at（它内部会重跑一遍全包扫描）。
    let plugin_ids: std::collections::HashSet<String> = contributions
        .commands
        .iter()
        .map(|command| command.id.clone())
        .collect();
    for load in &mut loads {
        if load.id == "keybindings" {
            // 与 load_surface 共用同一内嵌加载路径（profile 层 + 默认文件告警），
            // 只是键位校验按合成目录放行已启用插件命令。
            let spec = find_surface("keybindings").unwrap();
            *load = load_embedded_surface_with_catalog(spec, base, Some(&plugin_ids));
        } else if load.id == "menus" {
            let mut known: std::collections::HashSet<String> = load
                .items
                .iter()
                .filter_map(|item| item.get("id")?.as_str().map(str::to_string))
                .collect();
            for menu in &contributions.menus {
                let Some(id) = menu.get("id").and_then(|v| v.as_str()) else {
                    continue;
                };
                if known.contains(id) {
                    load.warnings
                        .push(format!("菜单项 {id} 已存在，已跳过重复贡献"));
                    continue;
                }
                known.insert(id.to_string());
                load.items.push(menu.clone());
            }
        } else if load.id == "html-toolbar" {
            let mut known: std::collections::HashSet<String> = load
                .items
                .iter()
                .filter_map(|item| item.get("id")?.as_str().map(str::to_string))
                .collect();
            for id in &contributions.toolbar {
                if known.contains(id) {
                    load.warnings
                        .push(format!("工具条项 {id} 已存在，已跳过重复贡献"));
                    continue;
                }
                match toolbar_item_by_id(id) {
                    Some(item) => {
                        known.insert(id.clone());
                        load.items.push(item);
                    }
                    None => load
                        .warnings
                        .push(format!("工具条项 {id} 无默认定义，已跳过")),
                }
            }
        }
    }
    loads
}

/// 面文件指纹（mtime, len）；文件不存在返回 None。
fn fingerprint(path: &Path) -> Option<(SystemTime, u64)> {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.modified().ok()?, meta.len()))
}

/// 轮询面文件与 user 覆盖的 `(mtime, len)`，变化时发 `surfaces-changed(id)`。
/// 按路径取状态，文件被 rename 替换也能发现；首轮只记录基线。
pub fn spawn_surfaces_watcher(app: AppHandle) {
    let base = config_base(&app);
    let watched: Vec<(String, PathBuf)> = SURFACES
        .iter()
        .map(|spec| (spec.id.to_string(), surface_file_path(&base, spec)))
        .collect();
    let user_paths: Vec<PathBuf> = SURFACES
        .iter()
        .map(|spec| user_override_path(&base, spec))
        .collect();
    tauri::async_runtime::spawn(async move {
        let mut last: Vec<Option<(SystemTime, u64)>> =
            watched.iter().map(|(_, path)| fingerprint(path)).collect();
        let mut last_user: Vec<Option<(SystemTime, u64)>> =
            user_paths.iter().map(|path| fingerprint(path)).collect();
        loop {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            for (index, (_, path)) in watched.iter().enumerate() {
                let now = fingerprint(path);
                if now != last[index] {
                    last[index] = now;
                    info!(id = %watched[index].0, "数据面文件被外部修改，通知前端热应用");
                    let _ = app.emit("surfaces-changed", watched[index].0.clone());
                }
            }
            for (index, path) in user_paths.iter().enumerate() {
                let now = fingerprint(path);
                if now != last_user[index] {
                    last_user[index] = now;
                    info!(id = %watched[index].0, "数据面用户覆盖被外部修改，通知前端热应用");
                    let _ = app.emit("surfaces-changed", watched[index].0.clone());
                }
            }
        }
    });
}

// ── presentation profile（surface-profiles-batch / SP-2）─────────────
//
// 有效集 = 默认 ← 用户层 ← active profile 层。用户层（user/<面>.json）与 profile 层
// （profiles/<id>.json）并存，各按该面既有 merge 策略并入；两层都不写默认面。

pub const DEFAULT_PROFILE_ID: &str = "default";

pub(crate) fn profiles_dir(base: &Path) -> PathBuf {
    base.join("profiles")
}

pub(crate) fn profile_path(base: &Path, id: &str) -> Option<PathBuf> {
    is_valid_profile_id(id).then(|| profiles_dir(base).join(format!("{id}.json")))
}

pub(crate) fn is_valid_profile_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProfileInfo {
    pub id: String,
    pub label: String,
    pub surfaces: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub overrides: BTreeMap<String, Value>,
}

impl Profile {
    fn sanitize(mut self) -> (Self, Vec<String>) {
        let mut warnings = Vec::new();
        if !is_valid_profile_id(&self.id) {
            warnings.push(format!(
                "profile id {:?} 格式非法（应为 [a-z0-9-]+）",
                self.id
            ));
            self.id = String::new();
        }
        if self.label.trim().is_empty() {
            self.label = self.id.clone();
        }
        let mut kept = BTreeMap::new();
        for (surface_id, payload) in self.overrides {
            let Some(spec) = find_surface(&surface_id) else {
                warnings.push(format!("profile {}: 未知数据面 {surface_id}", self.id));
                continue;
            };
            if !surface_override_shape_ok(spec, &payload) {
                warnings.push(format!(
                    "profile {}: 数据面 {} 覆盖形状不符，已跳过",
                    self.id, surface_id
                ));
                continue;
            }
            kept.insert(surface_id, payload);
        }
        self.overrides = kept;
        (self, warnings)
    }
}

pub(crate) fn read_profile_at(base: &Path, id: &str) -> Result<Option<Profile>, AppError> {
    let Some(path) = profile_path(base, id) else {
        return Err(AppError::Validation {
            context: "profile".into(),
            message: format!("非法的 profile id：{id}"),
        });
    };
    let raw = match std::fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => {
            return Err(AppError::Io {
                context: "read profile".into(),
                source: e,
            })
        }
    };
    let parsed: Profile = serde_json::from_str(&raw).map_err(|e| AppError::Serialization {
        context: format!("parse {}", path.display()),
        source: e,
    })?;
    let (profile, warnings) = parsed.sanitize();
    if profile.id.is_empty() {
        return Err(AppError::Validation {
            context: "profile".into(),
            message: format!("profile 文件 {} 的 id 非法", path.display()),
        });
    }
    if profile.id != id {
        return Err(AppError::Validation {
            context: "profile".into(),
            message: format!("profile 文件名 {id} 与内容 id {} 不一致", profile.id),
        });
    }
    for warning in warnings {
        warn!(warning = %warning, "profile 含非法覆盖项");
    }
    Ok(Some(profile))
}

pub(crate) fn write_profile_at(base: &Path, profile: &Profile) -> Result<(), AppError> {
    if !is_valid_profile_id(&profile.id) {
        return Err(AppError::Validation {
            context: "profile".into(),
            message: format!("非法的 profile id：{}", profile.id),
        });
    }
    let (profile, warnings) = profile.clone().sanitize();
    for warning in warnings {
        warn!(warning = %warning, "profile 写入前已丢弃非法覆盖项");
    }
    let path = profiles_dir(base).join(format!("{}.json", profile.id));
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| AppError::Io {
            context: "create profiles dir".into(),
            source: e,
        })?;
    }
    let data = serde_json::to_vec_pretty(&profile).map_err(|e| AppError::Serialization {
        context: "serialize profile".into(),
        source: e,
    })?;
    crate::config::atomic_write(&path, &data)
}

pub(crate) fn list_profiles_at(base: &Path) -> Result<Vec<ProfileInfo>, AppError> {
    let dir = profiles_dir(base);
    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => {
            return Err(AppError::Io {
                context: "list profiles".into(),
                source: e,
            })
        }
    };
    let mut ids: Vec<String> = entries
        .flatten()
        .filter(|entry| entry.path().is_file())
        .filter_map(|entry| entry.file_name().to_str().map(str::to_string))
        .filter(|name| name.ends_with(".json"))
        .map(|name| name.trim_end_matches(".json").to_string())
        .filter(|id| is_valid_profile_id(id))
        .collect();
    ids.sort();
    let mut out = Vec::new();
    for id in ids {
        match read_profile_at(base, &id) {
            Ok(Some(profile)) => out.push(ProfileInfo {
                id: profile.id,
                label: profile.label,
                surfaces: profile.overrides.keys().cloned().collect(),
            }),
            Ok(None) => {}
            Err(e) => warn!(id = %id, error = %e, "profile 无法解析，已跳过"),
        }
    }
    Ok(out)
}

pub(crate) fn delete_profile_at(base: &Path, id: &str) -> Result<(), AppError> {
    let Some(path) = profile_path(base, id) else {
        return Err(AppError::Validation {
            context: "profile".into(),
            message: format!("非法的 profile id：{id}"),
        });
    };
    match std::fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(AppError::Io {
            context: "delete profile".into(),
            source: e,
        }),
    }
}

fn profile_override(spec: &SurfaceSpec, base: &Path, profile_id: &str) -> Option<Override> {
    let profile = read_profile_at(base, profile_id).ok().flatten()?;
    let payload = profile.overrides.get(spec.id)?;
    override_from_payload(spec, payload)
}

fn override_from_payload(spec: &SurfaceSpec, payload: &Value) -> Option<Override> {
    match spec.shape {
        SurfaceShape::Toolbar => {
            let items = payload.get("items")?.as_array()?;
            Some(Override::Ids(
                items
                    .iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect(),
            ))
        }
        SurfaceShape::Icon => {
            let items = payload.get("items")?.as_object()?;
            Some(Override::Map(
                items.iter().map(|(k, v)| (k.clone(), v.clone())).collect(),
            ))
        }
        _ => {
            let items = payload.get("items")?.as_array()?;
            Some(Override::Items(items.clone()))
        }
    }
}

pub(crate) fn active_profile_at(base: &Path) -> Option<String> {
    crate::config::load_config_at(base)
        .ok()
        .and_then(|config| config.active_profile_id)
        .filter(|id| !id.trim().is_empty())
}

pub(crate) fn active_profile_id_at(base: &Path) -> String {
    active_profile_at(base).unwrap_or_else(|| DEFAULT_PROFILE_ID.to_string())
}

pub(crate) fn set_active_profile_at(base: &Path, id: &str) -> Result<(), AppError> {
    if !is_valid_profile_id(id) {
        return Err(AppError::Validation {
            context: "profile".into(),
            message: format!("非法的 profile id：{id}"),
        });
    }
    if id != DEFAULT_PROFILE_ID && read_profile_at(base, id)?.is_none() {
        return Err(AppError::Validation {
            context: "profile".into(),
            message: format!("profile 不存在：{id}"),
        });
    }

    let previous = active_profile_at(base);
    let snapshot = crate::extension_packages::create_profile_snapshot_at(base, Some("pre-switch"))?;

    let result = (|| -> Result<(), AppError> {
        let mut config = crate::config::load_config_at(base)?;
        config.active_profile_id = Some(id.to_string());
        crate::config::save_config_at(base, &config)
    })();

    if let Err(e) = result {
        let _ = crate::extension_packages::restore_profile_snapshot_at(base, &snapshot);
        return Err(AppError::Validation {
            context: "profile".into(),
            message: format!("切换 profile 失败，已回滚到联合快照 {snapshot}：{e}"),
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_base(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_surfaces_{tag}_"))
            .tempdir()
            .expect("create temp dir")
    }

    fn toolbar_spec() -> &'static SurfaceSpec {
        find_surface("html-toolbar").expect("html-toolbar 必登记")
    }

    fn menus_spec() -> &'static SurfaceSpec {
        find_surface("menus").expect("menus 必登记")
    }

    fn write_user(base: &Path, json: &str) {
        let path = base.join("user").join("settings.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, json).unwrap();
    }

    fn write_menus_user(base: &Path, json: &str) {
        let path = base.join("user").join("menus.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, json).unwrap();
    }

    fn item_ids(items: &[Value]) -> Vec<&str> {
        items
            .iter()
            .filter_map(|item| item.get("id")?.as_str())
            .collect()
    }

    // ── html-toolbar（既有语义回归）────────────────────────────

    #[test]
    fn 物化_首次写文件且与内嵌逐值一致() {
        let dir = temp_base("materialize");
        let base = dir.path();
        let items = materialize(toolbar_spec(), base);
        // 12 = 回归红线：默认集合的项数契约（与 config.rs 校验上限一致）
        assert_eq!(items.len(), 12);
        let path = surface_file_path(base, toolbar_spec());
        assert!(path.exists());
        let raw = std::fs::read_to_string(&path).unwrap();
        let (parsed, _) = parse_default_json(toolbar_spec(), &raw);
        assert_eq!(parsed, items);
        assert_eq!(items, embedded_defaults_json(toolbar_spec()));
    }

    #[test]
    fn 默认层迁移_旧文件快照后重物化且幂等() {
        let dir = temp_base("defaults_migrate");
        let base = dir.path();
        let path = surface_file_path(base, toolbar_spec());
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, r#"{"id":"html-toolbar","items":["format-bold"]}"#).unwrap();
        let first = refresh_stale_defaults(base);
        assert!(first >= 1, "过期默认应被刷新");
        let (parsed, _) =
            parse_default_json(toolbar_spec(), &std::fs::read_to_string(&path).unwrap());
        assert_eq!(parsed, embedded_defaults_json(toolbar_spec()));
        // 旧值进入面快照目录，可回溯
        let snaps = list_surface_snapshots(base, toolbar_spec().id).unwrap();
        assert_eq!(snaps.len(), 1);
        // 幂等：同版本再次启动不再改动
        let second = refresh_stale_defaults(base);
        assert_eq!(second, 0);
    }

    #[test]
    fn 默认层迁移_capsules16项旧文件重建为14项且旧值进快照() {
        let dir = temp_base("defaults_migrate_capsules");
        let base = dir.path();
        let path = surface_file_path(base, capsules_spec());
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        // 旧 16 项集合：含已移除的 copy / paste / ai-rewrite / ai-translate /
        // code / link / cut，以及现存的 painter / format-bold。
        let stale_ids = [
            "copy",
            "paste",
            "ai-rewrite",
            "ai-translate",
            "ai-polish",
            "convert",
            "code",
            "link",
            "align",
            "cut",
            "painter",
            "format-bold",
            "format-italic",
            "format-underline",
            "format-strike",
            "capsule-font",
        ];
        let items: Vec<Value> = stale_ids
            .iter()
            .enumerate()
            .map(|(i, id)| {
                serde_json::json!({
                    "id": id,
                    "label": id,
                    "icon": "brush",
                    "order": i + 1,
                    "row": "top",
                })
            })
            .collect();
        std::fs::write(
            &path,
            serde_json::to_string(&serde_json::json!({
                "id": "capsules",
                "items": items,
            }))
            .unwrap(),
        )
        .unwrap();

        let refreshed = refresh_stale_defaults(base);
        assert!(refreshed >= 1, "capsules 过期默认应被刷新");

        let (parsed, _) =
            parse_default_json(capsules_spec(), &std::fs::read_to_string(&path).unwrap());
        assert_eq!(
            parsed,
            embedded_defaults_json(capsules_spec()),
            "迁移后必须与内嵌 14 项逐值一致"
        );
        assert_eq!(parsed.len(), 14, "旧 16 项必须重建为 14 项");

        // 旧值先落面快照，可回溯（不是直接丢弃）。
        let snaps = list_surface_snapshots(base, capsules_spec().id).unwrap();
        assert_eq!(snaps.len(), 1, "迁移前旧文件必须进快照目录");
        let snap_raw =
            std::fs::read_to_string(surface_snapshot_path(base, capsules_spec().id, &snaps[0]))
                .unwrap();
        let snap_value: Value = serde_json::from_str(&snap_raw).unwrap();
        let snap_items = snap_value
            .get("items")
            .and_then(|v| v.as_array())
            .expect("快照保留原始文件内容");
        assert_eq!(snap_items.len(), 16, "快照保留迁移前的 16 项旧值");
        let snap_ids: Vec<&str> = snap_items
            .iter()
            .filter_map(|i| i.get("id")?.as_str())
            .collect();
        for removed in [
            "copy",
            "paste",
            "ai-rewrite",
            "ai-translate",
            "code",
            "link",
            "cut",
        ] {
            assert!(
                snap_ids.contains(&removed),
                "快照必须保留被移除的旧 id {removed}"
            );
        }

        // 幂等：同版本再次启动不再改动。
        assert_eq!(refresh_stale_defaults(base), 0);
    }

    #[test]
    fn 默认层迁移_同版本内内容一致时保持磁盘内容() {
        let dir = temp_base("defaults_keep");
        let base = dir.path();
        let items = materialize(toolbar_spec(), base);
        let path = surface_file_path(base, toolbar_spec());
        // 版本标记置为当前且内容与内嵌一致 → 幂等不动。
        std::fs::write(
            defaults_layer_marker(base),
            DEFAULTS_LAYER_VERSION.to_string(),
        )
        .unwrap();
        assert_eq!(refresh_stale_defaults(base), 0);
        let parsed: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let on_disk = parsed.get("items").and_then(|v| v.as_array()).unwrap();
        assert_eq!(
            serde_json::to_value(on_disk).unwrap(),
            serde_json::to_value(&items).unwrap()
        );
        assert_eq!(items.len(), embedded_defaults_json(toolbar_spec()).len());
    }

    #[test]
    fn 默认层迁移_同版本内容过期自愈重建_跨进程旧默认覆盖场景() {
        // #2492：跨 worktree 多版本进程共享配置目录——主仓旧内嵌覆盖物化面
        // 而 marker 已到位，旧短路逻辑让过期面永不自愈（⌘Y 条目丢失取证）。
        let dir = temp_base("defaults_selfheal");
        let base = dir.path();
        materialize(toolbar_spec(), base);
        let path = surface_file_path(base, toolbar_spec());
        std::fs::write(&path, r#"{"id":"html-toolbar","items":[]}"#).unwrap();
        std::fs::write(
            defaults_layer_marker(base),
            DEFAULTS_LAYER_VERSION.to_string(),
        )
        .unwrap();
        // marker 已到位但内容与内嵌不一致 → 仍须自愈重建。
        assert_eq!(refresh_stale_defaults(base), 1);
        let parsed: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let items = parsed.get("items").and_then(|v| v.as_array()).unwrap();
        assert_eq!(items.len(), embedded_defaults_json(toolbar_spec()).len());
    }

    #[test]
    fn 物化_文件已存在不覆盖() {
        let dir = temp_base("no_overwrite");
        let base = dir.path();
        let path = surface_file_path(base, toolbar_spec());
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, r#"{"id":"html-toolbar","items":[]}"#).unwrap();
        let items = materialize(toolbar_spec(), base);
        // 已存在（即使形状为空）不重建，读取文件内容
        assert!(items.is_empty());
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            r#"{"id":"html-toolbar","items":[]}"#
        );
    }

    #[test]
    fn 合并_过滤未知id且告警恰一条() {
        let dir = temp_base("merge");
        let base = dir.path();
        let defaults = materialize(toolbar_spec(), base);
        write_user(
            base,
            r#"{"htmlToolbarItems":["format-bold","nope","format-italic"]}"#,
        );
        let loaded = load_surface(toolbar_spec(), base);
        assert_eq!(
            item_ids(&loaded.items),
            vec!["format-bold", "format-italic"]
        );
        assert_eq!(loaded.warnings.len(), 1);
        assert!(loaded.warnings[0].contains("nope"));
        assert_eq!(defaults.len(), embedded_defaults_json(toolbar_spec()).len());
    }

    #[test]
    fn 合并_空覆盖回落默认() {
        let dir = temp_base("empty");
        let base = dir.path();
        let defaults = materialize(toolbar_spec(), base);
        write_user(base, r#"{"htmlToolbarItems":[]}"#);
        let loaded = load_surface(toolbar_spec(), base);
        assert_eq!(
            loaded.items.len(),
            embedded_defaults_json(toolbar_spec()).len()
        );
        assert_eq!(loaded.items, defaults);
    }

    #[test]
    fn 合并_全非法覆盖回落默认() {
        let dir = temp_base("allbad");
        let base = dir.path();
        let defaults = materialize(toolbar_spec(), base);
        write_user(base, r#"{"htmlToolbarItems":["a","b"]}"#);
        let loaded = load_surface(toolbar_spec(), base);
        assert_eq!(loaded.items, defaults);
        assert_eq!(loaded.warnings.len(), 1);
    }

    #[test]
    fn 默认文件损坏回落内嵌() {
        let dir = temp_base("corrupt");
        let base = dir.path();
        let path = surface_file_path(base, toolbar_spec());
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "not-json").unwrap();
        let items = materialize(toolbar_spec(), base);
        assert_eq!(items, embedded_defaults_json(toolbar_spec()));
        assert_eq!(items.len(), embedded_defaults_json(toolbar_spec()).len());
        // 损坏文件被重建为合法 JSON
        let raw = std::fs::read_to_string(&path).unwrap();
        let (parsed, _) = parse_default_json(toolbar_spec(), &raw);
        assert!(!parsed.is_empty());
    }

    #[test]
    fn 内嵌默认_id集合与config校验白名单对账() {
        let defaults = embedded_defaults_json(toolbar_spec());
        let ids: std::collections::HashSet<&str> = defaults
            .iter()
            .filter_map(|i| i.get("id")?.as_str())
            .collect();
        let allowed: std::collections::HashSet<&str> = crate::config::HTML_TOOLBAR_ALLOWED_IDS
            .iter()
            .copied()
            .collect();
        assert_eq!(
            ids, allowed,
            "内嵌默认源与 config 校验白名单必须逐 id 一致（唯一源对账）"
        );
    }

    // ── menus（T2 新增）───────────────────────────────────────

    #[test]
    fn menus_内嵌默认_六组齐全且项数与现值一致() {
        let items = embedded_defaults_json(menus_spec());
        // 9 + 6 + 12 + 4 + 4 + 6 = 41（回归红线：默认集合项数契约）
        assert_eq!(items.len(), 41);
        let mut groups: Vec<&str> = items
            .iter()
            .filter_map(|i| i.get("group")?.as_str())
            .collect();
        groups.sort_unstable();
        groups.dedup();
        let mut expected: Vec<&str> = MENU_GROUPS.to_vec();
        expected.sort_unstable();
        assert_eq!(groups, expected, "六组分组集合必须逐值一致");
        // 每组至少一项
        for group in MENU_GROUPS {
            assert!(
                items
                    .iter()
                    .any(|i| i.get("group").and_then(|v| v.as_str()) == Some(group)),
                "分组 {group} 缺少默认项"
            );
        }
    }

    #[test]
    fn menus_格头组_恰好9项且预览编辑切换到源码之前() {
        let items = embedded_defaults_json(menus_spec());
        let pane: Vec<&Value> = items
            .iter()
            .filter(|i| i.get("group").and_then(|v| v.as_str()) == Some("pane-header"))
            .collect();
        assert_eq!(pane.len(), 9);
        let labels: Vec<&str> = pane
            .iter()
            .filter_map(|i| i.get("label")?.as_str())
            .collect();
        assert_eq!(
            labels,
            vec![
                "新建文件",
                "新建 Excalidraw 白板",
                "新建 Drawio 图",
                "右分",
                "下分",
                "预览/编辑",
                "源码模式",
                "演示",
                "关闭此格"
            ]
        );
        let icons: Vec<&str> = pane
            .iter()
            .filter_map(|i| i.get("icon")?.as_str())
            .collect();
        assert_eq!(
            icons,
            vec![
                "file",
                "excalidraw",
                "drawio",
                "splitRight",
                "splitDown",
                "eye",
                "code",
                "play",
                "close"
            ]
        );
        let actions: Vec<&str> = pane
            .iter()
            .filter_map(|i| i.get("action")?.as_str())
            .collect();
        assert_eq!(
            actions,
            vec![
                "new-file",
                "new-excalidraw-file",
                "new-drawio-file",
                "splitRight",
                "splitDown",
                "toggleMode",
                "source",
                "presentation",
                "closePane"
            ]
        );
    }

    #[test]
    fn menus_导出组_恰好6项且顺序文案图标与现值一致() {
        let items = embedded_defaults_json(menus_spec());
        let export: Vec<&Value> = items
            .iter()
            .filter(|i| i.get("group").and_then(|v| v.as_str()) == Some("export-submenu"))
            .collect();
        assert_eq!(export.len(), 6);
        let labels: Vec<&str> = export
            .iter()
            .filter_map(|i| i.get("label")?.as_str())
            .collect();
        assert_eq!(labels, vec!["Word", ".mdpkg", "图片", "PDF", "HTML", "ZIP"]);
        let actions: Vec<&str> = export
            .iter()
            .filter_map(|i| i.get("action")?.as_str())
            .collect();
        assert_eq!(
            actions,
            vec![
                "exportDocx",
                "exportMdpkg",
                "exportPng",
                "exportPdf",
                "exportHtml",
                "exportZip"
            ]
        );
    }

    #[test]
    fn menus_页签右键组_恰好12项且顺序文案与现值一致() {
        let items = embedded_defaults_json(menus_spec());
        let tab: Vec<&Value> = items
            .iter()
            .filter(|i| i.get("group").and_then(|v| v.as_str()) == Some("tab-context"))
            .collect();
        assert_eq!(tab.len(), 12);
        let labels: Vec<&str> = tab
            .iter()
            .filter_map(|i| i.get("label")?.as_str())
            .collect();
        assert_eq!(
            labels,
            vec![
                "悬浮小窗",
                "页签迁移",
                "添加字段",
                "导出",
                "打印",
                "复制路径",
                "复制文件",
                "打开文件位置",
                "移动到…",
                "重新加载",
                "关闭",
                "关闭其他",
            ]
        );
    }

    #[test]
    fn menus_预览右键组_恰好4项且顺序文案与现值一致() {
        let items = embedded_defaults_json(menus_spec());
        let preview: Vec<&Value> = items
            .iter()
            .filter(|i| i.get("group").and_then(|v| v.as_str()) == Some("preview-context"))
            .collect();
        assert_eq!(preview.len(), 4);
        let labels: Vec<&str> = preview
            .iter()
            .filter_map(|i| i.get("label")?.as_str())
            .collect();
        assert_eq!(
            labels,
            vec!["打开所在文件夹", "另存为…", "复制文件路径", "关闭预览"]
        );
    }

    #[test]
    fn menus_ai浮窗预设组_恰好6项且与SPEC_PRESETS逐值一致() {
        let items = embedded_defaults_json(menus_spec());
        let presets: Vec<&Value> = items
            .iter()
            .filter(|i| i.get("group").and_then(|v| v.as_str()) == Some("ai-float-presets"))
            .collect();
        assert_eq!(presets.len(), 6);
        let ids: Vec<&str> = presets
            .iter()
            .filter_map(|i| i.get("action")?.as_str())
            .collect();
        assert_eq!(
            ids,
            vec![
                "preset:theme-groups",
                "preset:pinned-recent-only",
                "preset:pinned-scale",
                "preset:grid-list",
                "preset:grid-group-type",
                "preset:unread-filter",
            ]
        );
        let labels: Vec<&str> = presets
            .iter()
            .filter_map(|i| i.get("label")?.as_str())
            .collect();
        assert_eq!(
            labels,
            vec![
                "按主题分组",
                "只留收藏和最近",
                "收藏段放大",
                "网格改列表",
                "网格按类型分组",
                "加未读筛选",
            ]
        );
    }

    #[test]
    fn menus_物化_首次写文件且与内嵌逐值一致() {
        let dir = temp_base("menus_materialize");
        let base = dir.path();
        let items = materialize(menus_spec(), base);
        assert_eq!(items.len(), 41);
        let path = surface_file_path(base, menus_spec());
        assert!(path.exists());
        let raw = std::fs::read_to_string(&path).unwrap();
        let (parsed, warnings) = parse_default_json(menus_spec(), &raw);
        assert!(warnings.is_empty());
        assert_eq!(parsed, items);
    }

    #[test]
    fn menus_用户覆盖_改名排序启停生效() {
        let dir = temp_base("menus_override");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[{"id":"pane-source"},{"id":"pane-new-file"}]}"#,
        );
        let loaded = load_surface(menus_spec(), base);
        assert_eq!(
            group_ids(&loaded.items, "pane-header"),
            vec!["pane-source", "pane-new-file"]
        );
        assert_eq!(group_count(&loaded.items, "tab-context"), 12);
        assert_eq!(loaded.warnings, Vec::<String>::new());
    }

    // ── #1551：对象数组覆盖（部分项深合并）──────────────────────
    // 用户按验收卡写入对象数组（含 label / enabled / order），Rust 必须按 id
    // 与默认项深合并，而不是把对象当 id 字符串丢弃。

    fn menu_label<'a>(items: &'a [Value], id: &str) -> Option<&'a str> {
        items
            .iter()
            .find(|i| i.get("id").and_then(|v| v.as_str()) == Some(id))
            .and_then(|i| i.get("label"))
            .and_then(|v| v.as_str())
    }

    fn menu_enabled(items: &[Value], id: &str) -> Option<bool> {
        items
            .iter()
            .find(|i| i.get("id").and_then(|v| v.as_str()) == Some(id))
            .and_then(|i| i.get("enabled"))
            .and_then(|v| v.as_bool())
    }

    #[test]
    fn menus_对象覆盖_部分项改名生效且其余不变() {
        let dir = temp_base("menus_obj_rename");
        let base = dir.path();
        // 全量清单：pane-source 只写 id+label（部分项），其余两项写全字段。
        write_menus_user(
            base,
            r#"{"items":[
                {"id":"pane-source","label":"查看源码"},
                {"id":"pane-new-file","group":"pane-header","order":1,"label":"新建文件","icon":"file","action":"new-file","enabled":true},
                {"id":"pane-presentation","group":"pane-header","order":6,"label":"演示","icon":"play","action":"presentation","enabled":true}
            ]}"#,
        );
        let loaded = load_surface(menus_spec(), base);
        assert_eq!(
            menu_label(&loaded.items, "pane-source"),
            Some("查看源码"),
            "部分项 id+label 必须改名生效"
        );
        assert_eq!(
            group_ids(&loaded.items, "pane-header"),
            vec!["pane-source", "pane-new-file", "pane-presentation"]
        );
        assert_eq!(group_count(&loaded.items, "tab-context"), 12);
        assert_eq!(menu_enabled(&loaded.items, "pane-source"), Some(true));
        // 深合并后仍带默认的 icon/action/group/order
        let source = loaded
            .items
            .iter()
            .find(|i| i.get("id").and_then(|v| v.as_str()) == Some("pane-source"))
            .expect("pane-source 必在有效集合");
        assert_eq!(source.get("icon").and_then(|v| v.as_str()), Some("code"));
        assert_eq!(
            source.get("action").and_then(|v| v.as_str()),
            Some("source")
        );
        assert_eq!(
            source.get("group").and_then(|v| v.as_str()),
            Some("pane-header")
        );
        assert_eq!(
            source.get("order").and_then(|v| v.as_u64()),
            Some(7),
            "未覆盖字段保持默认 order"
        );
        assert_eq!(loaded.warnings, Vec::<String>::new());
    }

    #[test]
    fn menus_对象覆盖_排序与启停生效() {
        let dir = temp_base("menus_obj_reorder");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[
                {"id":"pane-source","enabled":false},
                {"id":"pane-new-file","order":9}
            ]}"#,
        );
        let loaded = load_surface(menus_spec(), base);
        assert_eq!(
            group_ids(&loaded.items, "pane-header"),
            vec!["pane-source", "pane-new-file"]
        );
        assert_eq!(
            menu_enabled(&loaded.items, "pane-source"),
            Some(false),
            "enabled:false 必须生效"
        );
        assert_eq!(
            loaded
                .items
                .iter()
                .find(|i| i.get("id").and_then(|v| v.as_str()) == Some("pane-new-file"))
                .and_then(|i| i.get("order"))
                .and_then(|v| v.as_u64()),
            Some(9),
            "order 覆盖必须生效"
        );
        assert_eq!(loaded.warnings, Vec::<String>::new());
    }

    #[test]
    fn menus_对象覆盖_未知id过滤并聚合告警() {
        let dir = temp_base("menus_obj_unknown");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[{"id":"pane-new-file"},{"id":"nope","label":"不存在"},{"id":"pane-presentation"}]}"#,
        );
        let loaded = load_surface(menus_spec(), base);
        assert_eq!(
            group_ids(&loaded.items, "pane-header"),
            vec!["pane-new-file", "pane-presentation"]
        );
        assert_eq!(loaded.warnings.len(), 1, "未知 id 聚合为一条告警");
        assert!(loaded.warnings[0].contains("nope"));
    }

    #[test]
    fn menus_对象覆盖_新增合法项追加到请求顺序() {
        let dir = temp_base("menus_obj_new");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[
                {"id":"pane-new-file"},
                {"id":"pane-custom","group":"pane-header","order":7,"label":"自定义","icon":"file","action":"new-file","enabled":true}
            ]}"#,
        );
        let loaded = load_surface(menus_spec(), base);
        assert_eq!(
            group_ids(&loaded.items, "pane-header"),
            vec!["pane-new-file", "pane-custom"],
            "新增项按覆盖顺序追加在该组末尾"
        );
        assert_eq!(menu_label(&loaded.items, "pane-custom"), Some("自定义"));
        assert_eq!(loaded.warnings, Vec::<String>::new());
    }

    #[test]
    fn menus_对象覆盖_全非法回落默认() {
        let dir = temp_base("menus_obj_allbad");
        let base = dir.path();
        let defaults = materialize(menus_spec(), base);
        write_menus_user(
            base,
            r#"{"items":[{"id":"nope","label":"X"},{"label":"缺 id"},{"id":"pane-new-file","group":"nope"}]}"#,
        );
        let loaded = load_surface(menus_spec(), base);
        assert_eq!(loaded.items, defaults, "全非法覆盖回落完整默认");
        assert_eq!(loaded.warnings.len(), 2, "未知 id 与非法项各聚合一条");
    }

    // ── #1555：按组替换（覆盖里出现的组整体替换，未出现的组保留默认）──────

    fn group_ids<'a>(items: &'a [Value], group: &str) -> Vec<&'a str> {
        items
            .iter()
            .filter(|i| i.get("group").and_then(|v| v.as_str()) == Some(group))
            .filter_map(|i| i.get("id")?.as_str())
            .collect()
    }

    fn group_count(items: &[Value], group: &str) -> usize {
        items
            .iter()
            .filter(|i| i.get("group").and_then(|v| v.as_str()) == Some(group))
            .count()
    }

    #[test]
    fn menus_只覆盖格头组_其余五组默认不变() {
        let dir = temp_base("menus_group_single");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[
                {"id":"pane-new-file","label":"新建"},
                {"id":"pane-presentation"},
                {"id":"pane-source","label":"查看源码"}
            ]}"#,
        );
        let loaded = load_surface(menus_spec(), base);
        // 格头组 = 覆盖三项（顺序即覆盖顺序）
        assert_eq!(
            group_ids(&loaded.items, "pane-header"),
            vec!["pane-new-file", "pane-presentation", "pane-source"]
        );
        assert_eq!(menu_label(&loaded.items, "pane-source"), Some("查看源码"));
        // 其余组保持默认（用户场景：页签右键不再被清空）
        assert_eq!(group_count(&loaded.items, "tab-context"), 12);
        assert_eq!(group_count(&loaded.items, "tab-move-submenu"), 4);
        assert_eq!(group_count(&loaded.items, "preview-context"), 4);
        assert_eq!(group_count(&loaded.items, "ai-float-presets"), 6);
        assert_eq!(group_count(&loaded.items, "export-submenu"), 6);
        assert_eq!(loaded.items.len(), 3 + 12 + 4 + 4 + 6 + 6);
        assert_eq!(loaded.warnings, Vec::<String>::new());
    }

    #[test]
    fn menus_两组混合覆盖_两组替换其余四组默认() {
        let dir = temp_base("menus_group_two");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[
                {"id":"pane-source","label":"查看源码"},
                {"id":"preview-copy-path","label":"拷贝路径"},
                {"id":"preview-close"}
            ]}"#,
        );
        let loaded = load_surface(menus_spec(), base);
        assert_eq!(group_ids(&loaded.items, "pane-header"), vec!["pane-source"]);
        assert_eq!(
            group_ids(&loaded.items, "preview-context"),
            vec!["preview-copy-path", "preview-close"]
        );
        assert_eq!(
            menu_label(&loaded.items, "preview-copy-path"),
            Some("拷贝路径")
        );
        assert_eq!(group_count(&loaded.items, "tab-context"), 12);
        assert_eq!(group_count(&loaded.items, "export-submenu"), 6);
        assert_eq!(group_count(&loaded.items, "ai-float-presets"), 6);
        assert_eq!(loaded.warnings, Vec::<String>::new());
    }

    #[test]
    fn menus_组内改名启停生效() {
        let dir = temp_base("menus_group_fields");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[
                {"id":"pane-source","label":"查看源码","enabled":false},
                {"id":"pane-new-file","order":9}
            ]}"#,
        );
        let loaded = load_surface(menus_spec(), base);
        assert_eq!(
            group_ids(&loaded.items, "pane-header"),
            vec!["pane-source", "pane-new-file"]
        );
        assert_eq!(menu_label(&loaded.items, "pane-source"), Some("查看源码"));
        assert_eq!(menu_enabled(&loaded.items, "pane-source"), Some(false));
        assert_eq!(
            loaded
                .items
                .iter()
                .find(|i| i.get("id").and_then(|v| v.as_str()) == Some("pane-new-file"))
                .and_then(|i| i.get("order"))
                .and_then(|v| v.as_u64()),
            Some(9)
        );
    }

    #[test]
    fn menus_组内未知id过滤并聚合一条告警() {
        let dir = temp_base("menus_group_unknown");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[
                {"id":"pane-new-file"},
                {"id":"nope","label":"不存在"},
                {"id":"pane-presentation"}
            ]}"#,
        );
        let loaded = load_surface(menus_spec(), base);
        assert_eq!(
            group_ids(&loaded.items, "pane-header"),
            vec!["pane-new-file", "pane-presentation"]
        );
        assert_eq!(loaded.warnings.len(), 1, "未知 id 聚合为一条告警");
        assert!(loaded.warnings[0].contains("nope"));
        // 未覆盖组不受影响
        assert_eq!(group_count(&loaded.items, "tab-context"), 12);
    }

    #[test]
    fn menus_组内新增合法项追加到组尾() {
        let dir = temp_base("menus_group_new");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[
                {"id":"pane-new-file"},
                {"id":"pane-custom","group":"pane-header","order":7,"label":"自定义","icon":"file","action":"new-file","enabled":true}
            ]}"#,
        );
        let loaded = load_surface(menus_spec(), base);
        assert_eq!(
            group_ids(&loaded.items, "pane-header"),
            vec!["pane-new-file", "pane-custom"],
            "新增项按覆盖顺序追加在该组末尾"
        );
        assert_eq!(menu_label(&loaded.items, "pane-custom"), Some("自定义"));
        assert_eq!(loaded.warnings, Vec::<String>::new());
    }

    #[test]
    fn menus_整组隐藏_该组全部项enabled_false() {
        let dir = temp_base("menus_group_hide");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[
                {"id":"pane-new-file","enabled":false},
                {"id":"pane-split-right","enabled":false},
                {"id":"pane-split-down","enabled":false},
                {"id":"pane-mode-toggle","enabled":false},
                {"id":"pane-source","enabled":false},
                {"id":"pane-presentation","enabled":false}
            ]}"#,
        );
        let loaded = load_surface(menus_spec(), base);
        // 整组隐藏 = 该组项仍在有效集合但全停用（组级缺席才表达保留默认）
        assert_eq!(group_count(&loaded.items, "pane-header"), 6);
        for id in [
            "pane-new-file",
            "pane-split-right",
            "pane-split-down",
            "pane-mode-toggle",
            "pane-source",
            "pane-presentation",
        ] {
            assert_eq!(menu_enabled(&loaded.items, id), Some(false), "{id} 应停用");
        }
        assert_eq!(group_count(&loaded.items, "tab-context"), 12);
    }

    #[test]
    fn menus_覆盖组全非法_该组回落默认其余组仍被替换() {
        let dir = temp_base("menus_group_allbad");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[
                {"id":"nope","label":"X"},
                {"id":"pane-new-file","group":"nope"},
                {"id":"pane-source","label":"查看源码"}
            ]}"#,
        );
        let loaded = load_surface(menus_spec(), base);
        // pane-header 组出现且含合法项 pane-source → 该组替换为 pane-source
        assert_eq!(group_ids(&loaded.items, "pane-header"), vec!["pane-source"]);
        // 未覆盖组保留默认
        assert_eq!(group_count(&loaded.items, "tab-context"), 12);
        // 未知 id 与非法项各聚合一条
        assert_eq!(loaded.warnings.len(), 2);
    }

    #[test]
    fn menus_空对象数组覆盖回落默认() {
        let dir = temp_base("menus_obj_empty");
        let base = dir.path();
        let defaults = materialize(menus_spec(), base);
        write_menus_user(base, r#"{"items":[]}"#);
        let loaded = load_surface(menus_spec(), base);
        assert_eq!(loaded.items, defaults);
    }

    #[test]
    fn 超大覆盖文件被忽略并回落默认() {
        let dir = temp_base("override_too_large");
        let base = dir.path();
        // 构造 > 256KB 的合法 JSON（items 里塞大量无关键）
        let filler = "x".repeat(SURFACE_OVERRIDE_MAX_BYTES as usize + 1024);
        write_menus_user(base, &format!(r#"{{"items":[],"filler":"{filler}"}}"#));
        let loaded = load_surface(menus_spec(), base);
        assert_eq!(loaded.items.len(), 41, "超限覆盖应被忽略，回落默认 41 项");
    }

    fn rp_spec() -> &'static SurfaceSpec {
        find_surface("reader-presets").expect("reader-presets 已登记")
    }

    fn write_rp_user(base: &Path, json: &str) {
        let path = base.join("user").join("reader-presets.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, json).unwrap();
    }

    #[test]
    fn reader_presets_默认三套逐值() {
        let dir = temp_base("rp_default");
        let loaded = load_surface(rp_spec(), dir.path());
        assert_eq!(loaded.items.len(), 3, "默认恰三套");
        let pick = |id: &str, field: &str| -> Value {
            loaded
                .items
                .iter()
                .find(|i| i["id"] == json!(id))
                .map(|i| i[field].clone())
                .unwrap()
        };
        assert_eq!(pick("compact", "fontSize"), json!(15));
        assert_eq!(pick("compact", "width"), json!(960));
        assert_eq!(pick("standard", "fontSize"), json!(17));
        assert_eq!(pick("standard", "width"), json!(1080));
        assert_eq!(pick("wide", "fontSize"), json!(19));
        assert_eq!(pick("wide", "width"), json!(1280));
        assert_eq!(pick("wide", "skin"), json!("paper"));
        assert!(loaded.warnings.is_empty());
    }

    #[test]
    fn reader_presets_改名生效_越界项被过滤并告警() {
        let dir = temp_base("rp_override");
        write_rp_user(
            dir.path(),
            r#"{"items":[
                {"id":"wide","label":"超宽","fontSize":19,"width":1280,"skin":"paper"},
                {"id":"bad","label":"坏项","fontSize":120,"width":1000,"skin":"paper"}
            ]}"#,
        );
        let loaded = load_surface(rp_spec(), dir.path());
        // DS-9：按 id 并入——越界 bad 被过滤，未列出的默认套保留。
        let labels: Vec<&str> = loaded
            .items
            .iter()
            .filter_map(|i| i["label"].as_str())
            .collect();
        assert_eq!(
            labels,
            vec!["紧凑", "标准", "超宽"],
            "越界项过滤，未列出默认套保留"
        );
        assert_eq!(loaded.warnings.len(), 1, "聚合一条告警");
        assert!(
            loaded.warnings[0].contains("bad"),
            "告警须含被过滤项 id: {:?}",
            loaded.warnings
        );
    }

    #[test]
    fn reader_presets_宽度按步长归整() {
        let dir = temp_base("rp_step");
        write_rp_user(
            dir.path(),
            r#"{"items":[{"id":"compact","label":"紧凑","fontSize":15,"width":1273,"skin":"paper"}]}"#,
        );
        let loaded = load_surface(rp_spec(), dir.path());
        assert_eq!(loaded.items.len(), 3, "按 id 并入，未列出的默认套保留");
        assert_eq!(
            loaded.items[0]["width"],
            json!(1280),
            "1273 → 最近步长 1280"
        );
    }

    #[test]
    fn reader_presets_旧两档覆盖不掩蔽第三套() {
        // DS-9：按 id 并入——历史覆盖只列两套时，第三套默认不得消失。
        let dir = temp_base("rp_union");
        write_rp_user(
            dir.path(),
            r#"{"items":[
                {"id":"compact","label":"紧凑","fontSize":15,"width":960,"skin":"paper"},
                {"id":"standard","label":"标准","fontSize":17,"width":1080,"skin":"paper"}
            ]}"#,
        );
        let loaded = load_surface(rp_spec(), dir.path());
        assert_eq!(loaded.items.len(), 3, "旧两档覆盖不得掩蔽宽屏");
        assert!(
            loaded.items.iter().any(|i| i["id"] == json!("wide")),
            "宽屏必须在有效集合"
        );
    }

    #[test]
    fn reader_presets_空覆盖回落默认() {
        let dir = temp_base("rp_empty");
        write_rp_user(dir.path(), r#"{"items":[]}"#);
        let loaded = load_surface(rp_spec(), dir.path());
        assert_eq!(loaded.items.len(), 3, "空覆盖回落三套默认");
    }

    fn cs_spec() -> &'static SurfaceSpec {
        find_surface("care-scale").expect("care-scale 已登记")
    }

    fn write_cs_user(base: &Path, json: &str) {
        let path = base.join("user").join("care-scale.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, json).unwrap();
    }

    #[test]
    fn care_scale_默认四档逐值() {
        let dir = temp_base("cs_default");
        let loaded = load_surface(cs_spec(), dir.path());
        assert_eq!(loaded.items.len(), 4, "默认恰四档");
        let pick = |id: &str| -> Value {
            loaded
                .items
                .iter()
                .find(|i| i["id"] == json!(id))
                .map(|i| i["scale"].clone())
                .unwrap()
        };
        assert_eq!(pick("small"), json!(0.9));
        assert_eq!(pick("medium"), json!(1.0));
        assert_eq!(pick("large"), json!(1.2));
        assert_eq!(pick("xlarge"), json!(1.4), "新增「超大」档 1.4");
        assert!(loaded.warnings.is_empty());
    }

    #[test]
    fn care_scale_倍率按步长归整() {
        let dir = temp_base("cs_step");
        write_cs_user(
            dir.path(),
            r#"{"items":[{"id":"large","label":"大","scale":1.32}]}"#,
        );
        let loaded = load_surface(cs_spec(), dir.path());
        // DS-10：按 id 并入——只改 large 不清空其余三档。
        assert_eq!(loaded.items.len(), 4, "按 id 并入，未列出的默认档保留");
        let large = loaded
            .items
            .iter()
            .find(|i| i["id"] == json!("large"))
            .expect("large 必在有效集合");
        assert_eq!(large["scale"], json!(1.3), "1.32 → 最近步长 1.30");
    }

    #[test]
    fn care_scale_旧三档覆盖不掩蔽新档() {
        // #2251 根因回归：迁移前用户覆盖只有三档（无 xlarge），旧实现把覆盖
        // 当全量清单 → xlarge 永久消失。DS-10 要求按 id 并入：默认四档 ∪ 覆盖。
        let dir = temp_base("cs_union");
        write_cs_user(
            dir.path(),
            r#"{"items":[
                {"id":"small","label":"小","scale":0.9},
                {"id":"medium","label":"中","scale":1.0},
                {"id":"large","label":"大","scale":1.2}
            ]}"#,
        );
        let loaded = load_surface(cs_spec(), dir.path());
        assert_eq!(loaded.items.len(), 4, "旧三档覆盖不得掩蔽新增 xlarge");
        let pick = |id: &str| -> Value {
            loaded
                .items
                .iter()
                .find(|i| i["id"] == json!(id))
                .map(|i| i["scale"].clone())
                .unwrap_or_else(|| panic!("缺档 {id}"))
        };
        assert_eq!(pick("small"), json!(0.9));
        assert_eq!(pick("medium"), json!(1.0));
        assert_eq!(pick("large"), json!(1.2));
        assert_eq!(pick("xlarge"), json!(1.4), "新增「超大」档必须可见");
    }

    #[test]
    fn care_scale_越界项被过滤并告警() {
        let dir = temp_base("cs_bounds");
        write_cs_user(
            dir.path(),
            r#"{"items":[
                {"id":"large","label":"大","scale":1.6},
                {"id":"small","label":"小","scale":0.9}
            ]}"#,
        );
        let loaded = load_surface(cs_spec(), dir.path());
        // DS-10：按 id 并入——越界 large 被拒绝后保留默认 1.2，未列出的默认档保留。
        let ids: Vec<&str> = loaded
            .items
            .iter()
            .filter_map(|i| i["id"].as_str())
            .collect();
        assert_eq!(ids, vec!["small", "medium", "large", "xlarge"]);
        let large = loaded
            .items
            .iter()
            .find(|i| i["id"] == json!("large"))
            .unwrap();
        assert_eq!(large["scale"], json!(1.2), "越界覆盖被拒，保留默认值");
        assert_eq!(loaded.warnings.len(), 1, "聚合一条告警");
        assert!(
            loaded.warnings[0].contains("large"),
            "告警须含被过滤项 id: {:?}",
            loaded.warnings
        );
    }

    #[test]
    fn care_scale_空覆盖回落默认() {
        let dir = temp_base("cs_empty");
        write_cs_user(dir.path(), r#"{"items":[]}"#);
        let loaded = load_surface(cs_spec(), dir.path());
        assert_eq!(loaded.items.len(), 4, "空覆盖回落四档默认");
    }

    fn pm_spec() -> &'static SurfaceSpec {
        find_surface("pane-modes").expect("pane-modes 已登记")
    }

    fn write_pm_user(base: &Path, json: &str) {
        let path = base.join("user").join("pane-modes.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, json).unwrap();
    }

    // ── new-doc（surface-migration-batch2-v1 / D8）────────────────

    fn new_doc_spec() -> &'static SurfaceSpec {
        find_surface("new-doc").expect("new-doc 已登记")
    }

    fn write_new_doc_user(base: &Path, json: &str) {
        let path = base.join("user").join("new-doc.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, json).unwrap();
    }

    #[test]
    fn new_doc_校验_合法项逐字段() {
        let spec = validate_new_doc(&json!({
            "filenamePattern": "笔记-{{date}}",
            "templateId": "meeting",
            "initialContent": "# 标题\n"
        }))
        .expect("合法项应通过");
        assert_eq!(spec.filename_pattern, "笔记-{{date}}");
        assert_eq!(spec.template_id, "meeting");
        assert_eq!(spec.initial_content, "# 标题\n");
    }

    #[test]
    fn new_doc_校验_可选字段缺省为空串() {
        let spec = validate_new_doc(&json!({ "filenamePattern": "未命名" }))
            .expect("仅 filenamePattern 即合法");
        assert_eq!(spec.filename_pattern, "未命名");
        assert_eq!(spec.template_id, "");
        assert_eq!(spec.initial_content, "");
    }

    #[test]
    fn new_doc_校验_缺模式或空模式被拒() {
        assert!(validate_new_doc(&json!({})).is_none());
        assert!(validate_new_doc(&json!({ "filenamePattern": "" })).is_none());
        assert!(validate_new_doc(&json!({ "filenamePattern": "   " })).is_none());
        assert!(validate_new_doc(&json!({ "filenamePattern": 7 })).is_none());
        assert!(validate_new_doc(&json!([])).is_none());
    }

    #[test]
    fn new_doc_内嵌默认_一项且字段齐全() {
        let items = embedded_defaults_json(new_doc_spec());
        assert_eq!(items.len(), 1, "默认恰一项");
        assert_eq!(
            items[0]["filenamePattern"].as_str(),
            Some("未命名"),
            "默认文件名模式为「未命名」"
        );
        assert_eq!(items[0]["templateId"].as_str(), Some(""));
        assert_eq!(items[0]["initialContent"].as_str(), Some(""));
    }

    #[test]
    fn new_doc_用户覆盖_改名生效且缺省字段回落默认() {
        let dir = temp_base("new_doc_override");
        write_new_doc_user(
            dir.path(),
            r#"{"items":[{"filenamePattern":"日记-{date}"}]}"#,
        );
        let loaded = load_surface(new_doc_spec(), dir.path());
        assert_eq!(loaded.items.len(), 1);
        assert_eq!(
            loaded.items[0]["filenamePattern"].as_str(),
            Some("日记-{date}")
        );
        assert_eq!(loaded.items[0]["templateId"].as_str(), Some(""));
        assert!(loaded.warnings.is_empty());
    }

    #[test]
    fn new_doc_空覆盖回落默认() {
        let dir = temp_base("new_doc_empty");
        write_new_doc_user(dir.path(), r#"{"items":[]}"#);
        let loaded = load_surface(new_doc_spec(), dir.path());
        assert_eq!(loaded.items.len(), 1, "空覆盖回落默认一项");
        assert_eq!(loaded.items[0]["filenamePattern"].as_str(), Some("未命名"));
    }

    #[test]
    fn pane_modes_默认三档逐值() {
        let dir = temp_base("pm_default");
        let loaded = load_surface(pm_spec(), dir.path());
        assert_eq!(loaded.items.len(), 3, "默认恰三档");
        let pick = |id: &str| -> Value {
            loaded
                .items
                .iter()
                .find(|i| i["id"] == json!(id))
                .unwrap_or_else(|| panic!("缺档 {id}"))
                .clone()
        };
        assert_eq!(pick("simple")["hotzonePx"], json!(16));
        assert_eq!(pick("simple")["revealMs"], json!(0));
        assert_eq!(pick("simple")["hintLinePx"], json!(0));
        assert_eq!(pick("standard")["hotzonePx"], json!(16));
        assert_eq!(pick("standard")["revealMs"], json!(0));
        assert_eq!(pick("standard")["hintLinePx"], json!(0));
        assert_eq!(pick("hardcore")["hotzonePx"], json!(0));
        assert_eq!(pick("hardcore")["revealMs"], json!(3000));
        assert_eq!(pick("hardcore")["hintLinePx"], json!(1));
        assert!(loaded.warnings.is_empty());
    }

    #[test]
    fn pane_modes_越界项被过滤并聚合告警() {
        let dir = temp_base("pm_bounds");
        write_pm_user(
            dir.path(),
            r#"{"items":[
                {"id":"simple","label":"简易","hotzonePx":30,"revealMs":0,"hintLinePx":0},
                {"id":"standard","label":"常规","hotzonePx":16,"revealMs":500,"hintLinePx":0},
                {"id":"hardcore","label":"硬核","hotzonePx":0,"revealMs":3000,"hintLinePx":3},
                {"id":"large","label":"大","hotzonePx":20,"revealMs":4000,"hintLinePx":1}
            ]}"#,
        );
        let loaded = load_surface(pm_spec(), dir.path());
        // DS-11：按 id 并入——三条越界覆盖项被过滤，未列出的默认档保留，
        // 合法新档 large 并入。
        let ids: Vec<&str> = loaded
            .items
            .iter()
            .filter_map(|i| i["id"].as_str())
            .collect();
        assert_eq!(ids, vec!["simple", "standard", "hardcore", "large"]);
        assert_eq!(loaded.warnings.len(), 1, "聚合一条告警");
        for id in ["simple", "standard", "hardcore"] {
            assert!(
                loaded.warnings[0].contains(id),
                "告警须含被过滤项 id {id}: {:?}",
                loaded.warnings
            );
        }
    }

    #[test]
    fn pane_modes_旧两档覆盖不掩蔽第三档() {
        // DS-11：按 id 并入——历史覆盖只列两套时，第三套默认不得消失。
        let dir = temp_base("pm_union");
        write_pm_user(
            dir.path(),
            r#"{"items":[
                {"id":"simple","label":"简易","hotzonePx":16,"revealMs":0,"hintLinePx":0},
                {"id":"standard","label":"常规","hotzonePx":16,"revealMs":0,"hintLinePx":0}
            ]}"#,
        );
        let loaded = load_surface(pm_spec(), dir.path());
        assert_eq!(loaded.items.len(), 3, "旧两档覆盖不得掩蔽 hardcore");
        assert!(
            loaded.items.iter().any(|i| i["id"] == json!("hardcore")),
            "hardcore 必须在有效集合"
        );
    }

    #[test]
    fn pane_modes_hardcore_reveal_0_被拒() {
        let dir = temp_base("pm_hardcore_zero");
        write_pm_user(
            dir.path(),
            r#"{"items":[{"id":"hardcore","label":"硬核","hotzonePx":0,"revealMs":0,"hintLinePx":1}]}"#,
        );
        let loaded = load_surface(pm_spec(), dir.path());
        let ids: Vec<&str> = loaded
            .items
            .iter()
            .filter_map(|i| i["id"].as_str())
            .collect();
        assert_eq!(ids, vec!["simple", "standard", "hardcore"]);
        let hardcore = loaded
            .items
            .iter()
            .find(|i| i["id"] == json!("hardcore"))
            .unwrap();
        assert_eq!(hardcore["revealMs"], json!(3000), "回落默认值");
        assert_eq!(loaded.warnings.len(), 1);
        assert!(loaded.warnings[0].contains("hardcore"));
    }

    #[test]
    fn pane_modes_空覆盖回落默认() {
        let dir = temp_base("pm_empty");
        write_pm_user(dir.path(), r#"{"items":[]}"#);
        let loaded = load_surface(pm_spec(), dir.path());
        assert_eq!(loaded.items.len(), 3, "空覆盖回落三档默认");
    }

    #[test]
    fn menus_坏JSON覆盖回落默认不崩溃() {
        let dir = temp_base("menus_obj_badjson");
        let base = dir.path();
        let defaults = materialize(menus_spec(), base);
        write_menus_user(base, "not-json");
        let loaded = load_surface(menus_spec(), base);
        assert_eq!(loaded.items, defaults);
        assert_eq!(loaded.warnings, Vec::<String>::new());
    }

    // ── #2369：旧 user/menus.json 一次性迁移 ──────────────────────

    fn legacy_menus_override() -> Value {
        json!({
            "schemaVersion": 1,
            "items": [
                { "id": "tab-preview", "group": "tab-context", "order": 1, "label": "悬浮小窗", "icon": "pip", "action": "previewTab", "enabled": true },
                { "id": "tab-split-right", "group": "tab-context", "order": 2, "label": "向右分栏", "icon": "splitRight", "action": "splitRight", "enabled": true },
                { "id": "tab-split-down", "group": "tab-context", "order": 3, "label": "向下分栏", "icon": "splitDown", "action": "splitDown", "enabled": true },
                { "id": "tab-copy-path", "group": "tab-context", "order": 4, "label": "复制路径", "icon": "copyPath", "action": "copyPath", "enabled": true },
                { "id": "tab-close", "group": "tab-context", "order": 5, "label": "关闭", "icon": "close", "action": "closeTab", "enabled": true },
                { "id": "pane-new-file", "group": "pane-header", "order": 1, "label": "新建文件", "icon": "file", "action": "new-file", "enabled": true },
                { "id": "my-custom", "group": "pane-header", "order": 2, "label": "我的自定义", "icon": "file", "action": "new-file", "enabled": true }
            ]
        })
    }

    fn read_menus_user(base: &Path) -> Value {
        serde_json::from_str(
            &std::fs::read_to_string(base.join("user").join("menus.json")).unwrap(),
        )
        .unwrap()
    }

    #[test]
    fn menus迁移_补齐六项并删两个旧分栏且保留自定义改名() {
        let dir = temp_base("menus_migrate_basic");
        let base = dir.path();
        write_menus_user(
            base,
            &serde_json::to_string(&legacy_menus_override()).unwrap(),
        );

        assert_eq!(migrate_menus_user_override(base), Some(true));

        let value = read_menus_user(base);
        let items = value.get("items").and_then(|v| v.as_array()).unwrap();
        let ids: Vec<&str> = items
            .iter()
            .filter_map(|i| i.get("id").and_then(|v| v.as_str()))
            .collect();
        for id in [
            "tab-move-submenu",
            "tab-copy-file",
            "tab-move-left",
            "tab-move-right",
            "tab-move-up",
            "tab-move-down",
        ] {
            assert!(ids.contains(&id), "缺少迁移项 {id}: {ids:?}");
        }
        assert!(!ids.contains(&"tab-split-right"));
        assert!(!ids.contains(&"tab-split-down"));
        assert!(ids.contains(&"my-custom"));
        let custom = items.iter().find(|i| i["id"] == "my-custom").unwrap();
        assert_eq!(custom["label"], "我的自定义");

        let pos = |id: &str| ids.iter().position(|x| *x == id).unwrap();
        assert_eq!(pos("tab-move-submenu"), pos("tab-preview") + 1);
        assert_eq!(pos("tab-copy-file"), pos("tab-copy-path") + 1);
        assert_eq!(
            ids.iter()
                .filter(|g| items.iter().find(|i| i["id"] == **g).unwrap()["group"]
                    == "tab-move-submenu")
                .copied()
                .collect::<Vec<_>>(),
            vec![
                "tab-move-left",
                "tab-move-right",
                "tab-move-up",
                "tab-move-down"
            ]
        );
        let submenu = items
            .iter()
            .find(|i| i["id"] == "tab-move-submenu")
            .unwrap();
        assert_eq!(submenu["label"], "页签迁移");
        assert_eq!(submenu["action"], "moveTabSubmenu");
        assert_eq!(submenu["icon"], "moveTo");
        assert_eq!(submenu["group"], "tab-context");

        let bak = std::fs::read_dir(base.join("user"))
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .find(|n| n.starts_with("menus.json.bak-"))
            .expect("迁移前备份必须存在");
        let before: Value =
            serde_json::from_str(&std::fs::read_to_string(base.join("user").join(bak)).unwrap())
                .unwrap();
        assert_eq!(before, legacy_menus_override());
    }

    #[test]
    fn menus迁移_二次运行是noop且标记存在() {
        let dir = temp_base("menus_migrate_idempotent");
        let base = dir.path();
        write_menus_user(
            base,
            &serde_json::to_string(&legacy_menus_override()).unwrap(),
        );
        assert_eq!(migrate_menus_user_override(base), Some(true));
        let after_first = std::fs::read_to_string(base.join("user").join("menus.json")).unwrap();

        assert_eq!(migrate_menus_user_override(base), Some(false));
        let after_second = std::fs::read_to_string(base.join("user").join("menus.json")).unwrap();
        assert_eq!(after_first, after_second, "二次运行不得改写文件");
        assert!(base.join("user").join(".menus-migration-v1").exists());
    }

    #[test]
    fn menus迁移_标记后用户删项不被回补() {
        let dir = temp_base("menus_migrate_no_readd");
        let base = dir.path();
        write_menus_user(
            base,
            &serde_json::to_string(&legacy_menus_override()).unwrap(),
        );
        migrate_menus_user_override(base);

        let mut value = read_menus_user(base);
        value["items"]
            .as_array_mut()
            .unwrap()
            .retain(|i| i["id"] != "tab-move-submenu");
        std::fs::write(
            base.join("user").join("menus.json"),
            serde_json::to_string_pretty(&value).unwrap(),
        )
        .unwrap();

        assert_eq!(migrate_menus_user_override(base), Some(false));
        let value = read_menus_user(base);
        let ids: Vec<&str> = value["items"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|i| i.get("id").and_then(|v| v.as_str()))
            .collect();
        assert!(!ids.contains(&"tab-move-submenu"), "标记后不得回补已删项");
    }

    #[test]
    fn menus迁移_新装无覆盖文件只写标记() {
        let dir = temp_base("menus_migrate_fresh");
        let base = dir.path();
        assert_eq!(migrate_menus_user_override(base), Some(false));
        assert!(base.join("user").join(".menus-migration-v1").exists());
        assert!(!base.join("user").join("menus.json").exists());
    }

    #[test]
    fn menus迁移_坏JSON不动文件只写标记() {
        let dir = temp_base("menus_migrate_badjson");
        let base = dir.path();
        write_menus_user(base, "not-json");
        assert_eq!(migrate_menus_user_override(base), Some(false));
        assert_eq!(
            std::fs::read_to_string(base.join("user").join("menus.json")).unwrap(),
            "not-json",
            "坏 JSON 不得被改写"
        );
        assert!(base.join("user").join(".menus-migration-v1").exists());
    }

    #[test]
    fn menus迁移_无tab上下文只补复制文件不动其他() {
        let dir = temp_base("menus_migrate_no_tabctx");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[{"id":"pane-new-file","group":"pane-header","order":1,"label":"新建文件","icon":"file","action":"new-file","enabled":true}]}"#,
        );
        assert_eq!(migrate_menus_user_override(base), Some(true));
        let value = read_menus_user(base);
        let ids: Vec<&str> = value["items"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|i| i.get("id").and_then(|v| v.as_str()))
            .collect();
        assert!(ids.contains(&"tab-move-submenu"));
        assert!(ids.contains(&"tab-copy-file"));
        assert!(ids.contains(&"pane-new-file"));
    }

    #[test]
    fn menus迁移_已有子菜单与复制文件只补标记() {
        let dir = temp_base("menus_migrate_already");
        let base = dir.path();
        let mut value = legacy_menus_override();
        value["items"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":"tab-move-submenu","group":"tab-context","order":6,"label":"页签迁移","icon":"moveTo","action":"moveTabSubmenu","enabled":true}));
        value["items"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":"tab-copy-file","group":"tab-context","order":7,"label":"复制文件","icon":"copyFile","action":"copyFile","enabled":true}));
        let raw = serde_json::to_string(&value).unwrap();
        write_menus_user(base, &raw);
        assert_eq!(migrate_menus_user_override(base), Some(false));
        assert_eq!(
            std::fs::read_to_string(base.join("user").join("menus.json")).unwrap(),
            raw,
            "已含两项时不得改写（旧分栏项也保留）"
        );
    }

    #[test]
    fn menus文案迁移_旧默认刷新改为内嵌默认并备份() {
        let dir = temp_base("menus_reload_label_legacy");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[{"id":"tab-reload","group":"pane-header","order":1,"label":"刷新","icon":"refresh","action":"reload","enabled":true}]}"#,
        );
        assert_eq!(migrate_menus_reload_label(base), Some(true));
        let value = read_menus_user(base);
        let items = value["items"].as_array().unwrap();
        let reload = items.iter().find(|i| i["id"] == "tab-reload").unwrap();
        let default_label = embedded_menu_item_by_id("tab-reload")
            .and_then(|i| i.get("label").and_then(|v| v.as_str()).map(str::to_string))
            .unwrap();
        assert_eq!(reload["label"].as_str(), Some(default_label.as_str()));
        assert_ne!(default_label, "刷新");

        let bak = std::fs::read_dir(base.join("user"))
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .find(|n| n.starts_with("menus.json.bak-"))
            .expect("迁移前备份必须存在");
        let before: Value =
            serde_json::from_str(&std::fs::read_to_string(base.join("user").join(bak)).unwrap())
                .unwrap();
        assert_eq!(before["items"][0]["label"], "刷新");
        assert!(base.join("user").join(".menus-reload-label-v1").exists());
        assert_eq!(migrate_menus_reload_label(base), Some(false));
    }

    #[test]
    fn menus文案迁移_自定义文案保持不动() {
        let dir = temp_base("menus_reload_label_custom");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[{"id":"tab-reload","label":"我的刷新"}]}"#,
        );
        assert_eq!(migrate_menus_reload_label(base), Some(false));
        let value = read_menus_user(base);
        assert_eq!(value["items"][0]["label"], "我的刷新");
        assert!(base.join("user").join(".menus-reload-label-v1").exists());
    }

    #[test]
    fn menus文案迁移_坏JSON不改写文件只写标记() {
        let dir = temp_base("menus_reload_label_badjson");
        let base = dir.path();
        write_menus_user(base, "not-json");
        assert_eq!(migrate_menus_reload_label(base), Some(false));
        assert_eq!(
            std::fs::read_to_string(base.join("user").join("menus.json")).unwrap(),
            "not-json"
        );
        assert!(base.join("user").join(".menus-reload-label-v1").exists());
    }

    #[test]
    fn menus格头迁移_旧覆盖补齐预览编辑与关闭项并备份() {
        let dir = temp_base("menus_pane_header_legacy");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[{"id":"pane-new-file","group":"pane-header","order":1,"label":"新建文件","icon":"file","action":"new-file","enabled":true},{"id":"pane-source","group":"pane-header","order":5,"label":"查看源码","icon":"code","action":"source","enabled":true}]}"#,
        );
        assert_eq!(migrate_menus_pane_header(base), Some(true));
        let value = read_menus_user(base);
        let items = value["items"].as_array().unwrap();
        for id in [
            "pane-new-file",
            "pane-source",
            "pane-presentation",
            "pane-mode-toggle",
            "pane-close",
        ] {
            assert!(items.iter().any(|i| i["id"] == id), "缺少 {id}");
        }
        let toggle = items
            .iter()
            .find(|i| i["id"] == "pane-mode-toggle")
            .unwrap();
        assert_eq!(toggle["action"], "toggleMode");
        let source = items.iter().find(|i| i["id"] == "pane-source").unwrap();
        assert_eq!(source["label"], "查看源码", "已有自定义文案不得被覆盖");
        let bak = std::fs::read_dir(base.join("user"))
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .find(|n| n.starts_with("menus.json.bak-"))
            .expect("迁移前备份必须存在");
        let before: Value =
            serde_json::from_str(&std::fs::read_to_string(base.join("user").join(bak)).unwrap())
                .unwrap();
        assert!(!before["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|i| i["id"] == "pane-mode-toggle"));
        assert!(base.join("user").join(".menus-pane-header-v1").exists());
        assert_eq!(migrate_menus_pane_header(base), Some(false));
    }

    #[test]
    fn menus格头迁移v2_移除分享定位并把预览编辑移到源码前() {
        let dir = temp_base("menus_pane_header_v2");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[{"id":"pane-new-file","group":"pane-header","order":1,"label":"新建文件","icon":"file","action":"new-file","enabled":true},{"id":"pane-share","group":"pane-header","order":2,"label":"分享","icon":"share","action":"share","enabled":true},{"id":"pane-split-right","group":"pane-header","order":3,"label":"右分","icon":"splitRight","action":"splitRight","enabled":true},{"id":"pane-split-down","group":"pane-header","order":4,"label":"下分","icon":"splitDown","action":"splitDown","enabled":true},{"id":"pane-source","group":"pane-header","order":5,"label":"查看源码","icon":"code","action":"source","enabled":true},{"id":"pane-locate","group":"pane-header","order":6,"label":"定位","icon":"locate","action":"locate","enabled":true},{"id":"pane-presentation","group":"pane-header","order":7,"label":"演示","icon":"play","action":"presentation","enabled":true},{"id":"pane-mode-toggle","group":"pane-header","order":8,"label":"预览/编辑切换","icon":"eye","action":"toggleMode","enabled":true},{"id":"pane-close","group":"pane-header","order":9,"label":"关闭此格","icon":"close","action":"closePane","enabled":true},{"id":"preview-open-folder","group":"preview-context","order":1,"label":"打开所在文件夹","icon":"folder","action":"openFolder","enabled":true}]}"#,
        );
        assert_eq!(migrate_menus_pane_header_v2(base), Some(true));
        let value = read_menus_user(base);
        let items = value["items"].as_array().unwrap();
        assert!(!items.iter().any(|i| i["id"] == "pane-share"));
        assert!(!items.iter().any(|i| i["id"] == "pane-locate"));
        let toggle = items
            .iter()
            .find(|i| i["id"] == "pane-mode-toggle")
            .unwrap();
        let source = items.iter().find(|i| i["id"] == "pane-source").unwrap();
        assert_eq!(toggle["order"], 6);
        assert_eq!(source["order"], 7);
        assert_eq!(source["label"], "查看源码", "自定义文案保持");
        assert_eq!(
            items.iter().filter(|i| i["group"] == "pane-header").count(),
            9
        );
        assert!(items.iter().any(|i| i["id"] == "preview-open-folder"));
        assert!(base.join("user").join(".menus-pane-header-v2").exists());
        assert!(std::fs::read_dir(base.join("user"))
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .any(|n| n.starts_with("menus.json.bak-")));
        assert_eq!(migrate_menus_pane_header_v2(base), Some(false));
    }

    #[test]
    fn menus格头迁移v2_无格头组或坏JSON不改文件() {
        let dir = temp_base("menus_pane_header_v2_no_group");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[{"id":"preview-open-folder","group":"preview-context","order":1,"label":"打开所在文件夹","icon":"folder","action":"openFolder","enabled":true}]}"#,
        );
        assert_eq!(migrate_menus_pane_header_v2(base), Some(false));
        assert_eq!(read_menus_user(base)["items"].as_array().unwrap().len(), 1);

        let dir2 = temp_base("menus_pane_header_v2_badjson");
        let base2 = dir2.path();
        write_menus_user(base2, "not-json");
        assert_eq!(migrate_menus_pane_header_v2(base2), Some(false));
        assert_eq!(
            std::fs::read_to_string(base2.join("user").join("menus.json")).unwrap(),
            "not-json"
        );
        assert!(base2.join("user").join(".menus-pane-header-v2").exists());
    }

    #[test]
    fn menus格头迁移v3_默认文案更名且自定义文案保留() {
        let dir = temp_base("menus_pane_header_v3");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[{"id":"pane-mode-toggle","group":"pane-header","order":4,"label":"预览/编辑切换","icon":"eye","action":"toggleMode","enabled":true},{"id":"pane-close","group":"pane-header","order":7,"label":"关闭此格","icon":"close","action":"closePane","enabled":true}]}"#,
        );
        assert_eq!(migrate_menus_pane_header_v3(base), Some(true));
        let value = read_menus_user(base);
        let toggle = value["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == "pane-mode-toggle")
            .unwrap();
        assert_eq!(toggle["label"], "预览/编辑");
        assert!(base.join("user").join(".menus-pane-header-v3").exists());
        assert_eq!(migrate_menus_pane_header_v3(base), Some(false));

        let dir2 = temp_base("menus_pane_header_v3_custom");
        let base2 = dir2.path();
        write_menus_user(
            base2,
            r#"{"items":[{"id":"pane-mode-toggle","group":"pane-header","order":4,"label":"我的切换","icon":"eye","action":"toggleMode","enabled":true}]}"#,
        );
        assert_eq!(migrate_menus_pane_header_v3(base2), Some(false));
        assert_eq!(read_menus_user(base2)["items"][0]["label"], "我的切换");
    }

    #[test]
    fn menus格头迁移_无格头组不追加且坏JSON不改文件() {
        let dir = temp_base("menus_pane_header_no_group");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[{"id":"preview-open-folder","group":"preview-context","order":1,"label":"打开所在文件夹","icon":"folder","action":"openFolder","enabled":true}]}"#,
        );
        assert_eq!(migrate_menus_pane_header(base), Some(false));
        let value = read_menus_user(base);
        assert_eq!(value["items"].as_array().unwrap().len(), 1);

        let dir2 = temp_base("menus_pane_header_badjson");
        let base2 = dir2.path();
        write_menus_user(base2, "not-json");
        assert_eq!(migrate_menus_pane_header(base2), Some(false));
        assert_eq!(
            std::fs::read_to_string(base2.join("user").join("menus.json")).unwrap(),
            "not-json"
        );
        assert!(base2.join("user").join(".menus-pane-header-v1").exists());
    }

    #[test]
    fn menus_用户覆盖_未知id过滤并聚合告警() {
        let dir = temp_base("menus_unknown");
        let base = dir.path();
        write_menus_user(
            base,
            r#"{"items":[{"id":"pane-new-file"},{"id":"nope","label":"不存在"},{"id":"pane-presentation"}]}"#,
        );
        let loaded = load_surface(menus_spec(), base);
        assert_eq!(
            group_ids(&loaded.items, "pane-header"),
            vec!["pane-new-file", "pane-presentation"]
        );
        assert_eq!(loaded.warnings.len(), 1);
        assert!(loaded.warnings[0].contains("nope"));
    }

    #[test]
    fn menus_空覆盖回落默认() {
        let dir = temp_base("menus_empty");
        let base = dir.path();
        let defaults = materialize(menus_spec(), base);
        write_menus_user(base, r#"{"items":[]}"#);
        let loaded = load_surface(menus_spec(), base);
        assert_eq!(loaded.items, defaults);
        assert_eq!(loaded.items.len(), 41);
    }

    #[test]
    fn menus_坏项过滤_缺action的项被过滤并聚合告警() {
        let dir = temp_base("menus_bad_item");
        let base = dir.path();
        // 物化默认后，把默认文件改出一个缺 action 的项
        materialize(menus_spec(), base);
        let path = surface_file_path(base, menus_spec());
        let raw = std::fs::read_to_string(&path).unwrap();
        let mut value: Value = serde_json::from_str(&raw).unwrap();
        value["items"][0]["action"] = Value::Null;
        value["items"][1].as_object_mut().unwrap().remove("label");
        std::fs::write(&path, serde_json::to_string_pretty(&value).unwrap()).unwrap();
        let loaded = load_surface(menus_spec(), base);
        // 两项被过滤，其余 39 项保留
        assert_eq!(loaded.items.len(), 39);
        assert_eq!(loaded.warnings.len(), 1);
        assert!(loaded.warnings[0].contains("pane-new-file"));
        assert!(loaded.warnings[0].contains("pane-new-excalidraw"));
    }

    #[test]
    fn menus_默认文件损坏回落内嵌() {
        let dir = temp_base("menus_corrupt");
        let base = dir.path();
        let path = surface_file_path(base, menus_spec());
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "not-json").unwrap();
        let items = materialize(menus_spec(), base);
        assert_eq!(items, embedded_defaults_json(menus_spec()));
        assert_eq!(items.len(), 41);
    }

    #[test]
    fn 数据面元数据_十一面字段齐全() {
        let metas = surface_metas();
        assert_eq!(metas.len(), 11);
        for meta in metas {
            assert!(!meta.id.is_empty());
            assert!(meta.path.ends_with(".json"));
            assert!(!meta.shape.is_empty());
            assert!(!meta.merge.is_empty());
            assert!(!meta.unknown_policy.is_empty());
            assert!(!meta.reload.is_empty());
            assert!(!meta.default_source.is_empty());
            assert!(!meta.snapshot.is_empty());
            assert!(meta.writable);
            assert_eq!(meta.schema_version, 1);
            assert!(!meta.example.is_empty(), "面 {} 缺示例", meta.id);
            assert!(meta.example.chars().count() <= 400);
        }
    }

    /// 迁移前 `merge_strategy()` 的 shape 分派（对账基准，独立于登记表字段，
    /// 手改表值不会带动它，漂移即红）。
    fn legacy_merge_for_shape(shape: SurfaceShape) -> &'static str {
        match shape {
            SurfaceShape::Toolbar | SurfaceShape::NewDoc | SurfaceShape::Capsule => "items-replace",
            SurfaceShape::Menu => "by-group",
            SurfaceShape::Icon => "object-merge",
            SurfaceShape::ReaderPreset
            | SurfaceShape::CareScale
            | SurfaceShape::PaneMode
            | SurfaceShape::Keybinding
            | SurfaceShape::UnderlineStyle
            | SurfaceShape::FestivalRule => "by-id",
        }
    }

    #[test]
    fn 面元数据_merge值等于shape旧映射() {
        for spec in SURFACES {
            assert_eq!(
                spec.merge.as_str(),
                legacy_merge_for_shape(spec.shape),
                "面 {} 的 merge 元数据与 shape 实际分派漂移",
                spec.id
            );
            assert_eq!(
                spec.merge_strategy(),
                spec.merge.as_str(),
                "面 {} 的 merge_strategy 必须返回声明字段",
                spec.id
            );
        }
    }

    #[test]
    fn 面元数据_五字段非空且缺省值正确() {
        for spec in SURFACES {
            assert!(!spec.merge.as_str().is_empty(), "面 {} 缺 merge", spec.id);
            assert_eq!(spec.unknown_policy.as_str(), "filter", "面 {}", spec.id);
            assert_eq!(spec.reload.as_str(), "watcher", "面 {}", spec.id);
            assert_eq!(
                spec.default_source.as_str(),
                "embedded",
                "面 {} 的 defaultSource 必须为 embedded",
                spec.id
            );
            assert_eq!(spec.snapshot.as_str(), "enabled", "面 {}", spec.id);
        }
    }

    #[test]
    fn 面元数据_五个新字段按camelCase派生() {
        for meta in surface_metas() {
            let value = serde_json::to_value(&meta).unwrap();
            for key in [
                "merge",
                "unknownPolicy",
                "reload",
                "defaultSource",
                "snapshot",
            ] {
                assert!(
                    value
                        .get(key)
                        .and_then(|v| v.as_str())
                        .is_some_and(|s| !s.is_empty()),
                    "面 {} 元数据缺字段 {key}: {value}",
                    meta.id
                );
            }
            assert_eq!(value["unknownPolicy"], json!("filter"));
            assert_eq!(value["reload"], json!("watcher"));
            assert_eq!(value["defaultSource"], json!("embedded"));
            assert_eq!(value["snapshot"], json!("enabled"));
        }
    }

    // ── 每种 merge 类型各一条行为夹具：标签 == 实际 load_surface 行为 ──

    #[test]
    fn 对账_items_replace_工具条覆盖即全量替换() {
        let dir = temp_base("merge_meta_toolbar");
        let base = dir.path();
        materialize(toolbar_spec(), base);
        write_user(
            base,
            r#"{"htmlToolbarItems":["format-bold","format-italic"]}"#,
        );
        let loaded = load_surface(toolbar_spec(), base);
        assert_eq!(toolbar_spec().merge.as_str(), "items-replace");
        assert_eq!(
            item_ids(&loaded.items),
            vec!["format-bold", "format-italic"]
        );
        assert_eq!(loaded.warnings, Vec::<String>::new());
    }

    #[test]
    fn 对账_by_group_菜单同组整体替换且他组保留() {
        let dir = temp_base("merge_meta_menu");
        let base = dir.path();
        let defaults = materialize(menus_spec(), base);
        let default_pane = group_ids(&defaults, "pane-header");
        let default_export = group_ids(&defaults, "export-submenu");
        assert!(default_pane.len() > 2);
        write_menus_user(
            base,
            r#"{"items":[
                {"id":"pane-new-file","group":"pane-header"},
                {"id":"pane-presentation","group":"pane-header"}
            ]}"#,
        );
        let loaded = load_surface(menus_spec(), base);
        assert_eq!(menus_spec().merge.as_str(), "by-group");
        assert_eq!(
            group_ids(&loaded.items, "pane-header"),
            vec!["pane-new-file", "pane-presentation"],
            "同组覆盖应整体替换该组"
        );
        assert_eq!(
            group_ids(&loaded.items, "export-submenu"),
            default_export,
            "未覆盖的组必须保留默认"
        );
    }

    #[test]
    fn 对账_object_merge_图标覆盖逐键深合并() {
        let dir = temp_base("merge_meta_icon");
        let base = dir.path();
        let defaults = materialize(icons_spec(), base);
        let default_close = defaults
            .iter()
            .find(|i| i.get("key").and_then(|v| v.as_str()) == Some("close"))
            .expect("默认 close 图标");
        let default_close_s = default_close.get("s").cloned();
        assert!(default_close_s.is_some(), "默认 close 须带 s 路径");
        write_icons_user(base, r#"{"items":{"close":{"label":"关窗"}}}"#);
        let loaded = load_surface(icons_spec(), base);
        assert_eq!(icons_spec().merge.as_str(), "object-merge");
        let close = loaded
            .items
            .iter()
            .find(|i| i.get("key").and_then(|v| v.as_str()) == Some("close"))
            .expect("close 必在有效集合");
        assert_eq!(close.get("label").and_then(|v| v.as_str()), Some("关窗"));
        assert_eq!(
            close.get("s").cloned(),
            default_close_s,
            "未覆盖的路径字段必须由深合并保留"
        );
        assert_eq!(loaded.items.len(), defaults.len());
    }

    #[test]
    fn 对账_胶囊覆盖按id深合并且清单即集合() {
        let dir = temp_base("merge_meta_capsule");
        let base = dir.path();
        let defaults = materialize(capsules_spec(), base);
        let default_bold = defaults
            .iter()
            .find(|i| i.get("id").and_then(|v| v.as_str()) == Some("format-bold"))
            .expect("默认 format-bold 胶囊")
            .clone();
        write_capsules_user(base, r#"{"items":[{"id":"format-bold","label":"粗体"}]}"#);
        let loaded = load_surface(capsules_spec(), base);
        assert_eq!(capsules_spec().merge.as_str(), "items-replace");
        assert_eq!(loaded.items.len(), 1, "覆盖清单即有效集合，未列项不补回");
        let bold = &loaded.items[0];
        assert_eq!(bold.get("label").and_then(|v| v.as_str()), Some("粗体"));
        assert_eq!(
            bold.get("icon"),
            default_bold.get("icon"),
            "同 id 未覆盖字段必须由深合并保留"
        );
        assert_eq!(bold.get("order"), default_bold.get("order"));
    }

    #[test]
    fn 迁移前_load_all输出与逐面加载及内嵌默认严格一致() {
        let dir = temp_base("load_all_merge_meta");
        let base = dir.path();
        let loaded = load_all(base);
        assert_eq!(loaded.len(), SURFACES.len());
        for (load, spec) in loaded.iter().zip(SURFACES) {
            let single = load_surface(spec, base);
            assert_eq!(load.id, single.id);
            assert_eq!(load.items, single.items, "面 {} load_all 项漂移", spec.id);
            assert_eq!(
                load.warnings, single.warnings,
                "面 {} load_all 告警漂移",
                spec.id
            );
            assert_eq!(
                load.items,
                embedded_defaults_json(spec),
                "面 {} 空覆盖时应等于内嵌默认",
                spec.id
            );
        }
    }

    #[test]
    fn 迁移前_改错merge元数据不影响load_surface输出() {
        let dir = temp_base("merge_meta_wrong");
        let base = dir.path();
        let real = menus_spec();
        let wrong = SurfaceSpec {
            id: real.id,
            default_file: real.default_file,
            shape: real.shape,
            merge: MergeStrategy::ById,
            unknown_policy: UnknownPolicy::Filter,
            reload: ReloadPolicy::Watcher,
            default_source: DefaultSource::Embedded,
            snapshot: SnapshotPolicy::Enabled,
        };
        write_menus_user(
            base,
            r#"{"items":[{"id":"pane-new-file","group":"pane-header"}]}"#,
        );
        let expected = load_surface(real, base);
        let actual = load_surface(&wrong, base);
        assert_eq!(actual.id, expected.id);
        assert_eq!(actual.items, expected.items);
        assert_eq!(actual.warnings, expected.warnings);
    }

    #[test]
    fn 命令目录_投影条目含可选字段且缺省容错() {
        let entries = command_catalog_entries();
        assert!(!entries.is_empty(), "目录不应为空");
        let grid = entries
            .iter()
            .find(|entry| entry.id == "open-grid")
            .expect("应有 open-grid");
        assert_eq!(grid.label, "网格概览");
        assert!(!grid.description.is_empty(), "open-grid 应有 description");
        assert!(!grid.keywords.is_empty(), "open-grid 应有 keywords");
        assert!(grid.surfaces.iter().any(|s| s == "palette"));

        // 票 #3094 SP1 修复后目录 102 条全部含 description（A-2.1 副标题语义）。
        let bare_count = entries.iter().filter(|e| e.description.is_empty()).count();
        assert_eq!(bare_count, 0, "目录条目应全部有 description");

        // from_json 缺省容错行为单测（合成最小 JSON，不依赖目录内容）。
        let bare = CommandCatalogEntry::from_json(&serde_json::json!({
            "id": "synthetic",
            "label": "合成条目"
        }));
        assert_eq!(bare.id, "synthetic");
        assert!(bare.description.is_empty());
        assert!(bare.keywords.is_empty());
        assert!(bare.surfaces.is_empty());
    }

    #[test]
    fn 命令目录_id唯一且非空() {
        let value: Value = serde_json::from_str(COMMANDS_DEFAULT).expect("命令目录必须是合法 JSON");
        let commands = value
            .get("commands")
            .and_then(|v| v.as_array())
            .expect("命令目录必须有 commands 数组");
        let mut seen = std::collections::HashSet::new();
        for command in commands {
            let id = command
                .get("id")
                .and_then(|v| v.as_str())
                .expect("命令缺 id");
            assert!(!id.is_empty(), "命令 id 不可为空");
            assert!(seen.insert(id), "命令 id 重复: {id}");
            assert!(
                matches!(
                    command.get("scope").and_then(|v| v.as_str()),
                    Some("global" | "editor" | "pane")
                ),
                "命令 {id} 的 scope 非法"
            );
        }
    }

    #[test]
    fn 默认菜单_action_全部在命令目录() {
        let menus = embedded_json(menus_spec());
        let value: Value = serde_json::from_str(menus).unwrap();
        let missing: Vec<String> = value
            .get("items")
            .and_then(|v| v.as_array())
            .map(|items| {
                items
                    .iter()
                    .filter_map(|item| item.get("action")?.as_str())
                    .filter(|action| !action.starts_with("preset:"))
                    .filter(|action| !command_catalog_ids().contains(*action))
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        assert!(missing.is_empty(), "默认菜单 action 未登记: {missing:?}");
    }

    #[test]
    fn 未登记_action_被命令目录拒绝() {
        assert!(!menu_action_allowed("unknown-action-xyz"));
        assert!(menu_action_allowed("source"));
        assert!(menu_action_allowed("preset:any-new"));
    }

    #[test]
    fn menus_未登记action被过滤_已登记action与预设前缀通过() {
        // DS-4：action 必须在默认文件登记的动作集合内；`preset:` 前缀承载动态预设 id。
        let unknown = serde_json::json!({
            "id": "x", "group": "pane-header", "order": 1,
            "label": "X", "icon": "file", "action": "any-action", "enabled": true
        });
        assert!(validate_menu_item(&unknown).is_none());
        let known = serde_json::json!({
            "id": "x", "group": "pane-header", "order": 1,
            "label": "X", "icon": "file", "action": "source", "enabled": true
        });
        assert!(validate_menu_item(&known).is_some());
        let preset = serde_json::json!({
            "id": "x", "group": "ai-float-presets", "order": 1,
            "label": "X", "icon": "file", "action": "preset:any-new", "enabled": true
        });
        assert!(validate_menu_item(&preset).is_some());
    }

    #[test]
    fn menus_未知group被过滤() {
        let entry = serde_json::json!({
            "id": "x", "group": "nope", "order": 1,
            "label": "X", "icon": "file", "action": "a", "enabled": true
        });
        assert!(validate_menu_item(&entry).is_none());
    }

    #[test]
    fn menus_类型错被过滤() {
        let mut entry = serde_json::json!({
            "id": "x", "group": "pane-header", "order": 1,
            "label": "X", "icon": "file", "action": "a", "enabled": true
        });
        entry["order"] = serde_json::json!("1");
        assert!(validate_menu_item(&entry).is_none());
        entry["order"] = serde_json::json!(1);
        entry["enabled"] = serde_json::json!("true");
        assert!(validate_menu_item(&entry).is_none());
    }

    // ── icons（T3 新增）───────────────────────────────────────

    fn icons_spec() -> &'static SurfaceSpec {
        find_surface("icons").expect("icons 必登记")
    }

    fn write_icons_user(base: &Path, json: &str) {
        let path = base.join("user").join("icons.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, json).unwrap();
    }

    fn icon_keys(items: &[Value]) -> Vec<&str> {
        items
            .iter()
            .filter_map(|item| item.get("key")?.as_str())
            .collect()
    }

    /// 从 `src/ui/icons.ts` 解析 `ICONS` 的概念键集合（与默认 JSON 对账）。
    fn ts_icon_keys() -> std::collections::HashSet<String> {
        let source = include_str!("../../src/ui/icons.ts");
        let start = source.find("export const ICONS").expect("ICONS 块");
        let end = source[start..]
            .find("export const ICON_NAMES")
            .map(|i| start + i)
            .expect("ICON_NAMES 块");
        let block = &source[start..end];
        let mut keys = std::collections::HashSet::new();
        for line in block.lines() {
            let Some(rest) = line.strip_prefix("  ") else {
                continue;
            };
            let Some(rest) = rest.strip_suffix(": {") else {
                continue;
            };
            let key = rest.trim_matches('"');
            if !key.is_empty() && key != "export const ICONS" {
                keys.insert(key.to_string());
            }
        }
        keys
    }

    #[test]
    fn icons_内嵌默认_键集合与TS_ICONS逐键一致且每键恰一次() {
        let items = embedded_defaults_json(icons_spec());
        let json_keys = icon_keys(&items);
        // 每键恰好一次
        let mut sorted = json_keys.clone();
        sorted.sort_unstable();
        let mut deduped = sorted.clone();
        deduped.dedup();
        assert_eq!(
            sorted, deduped,
            "icons.default.json 存在重复概念键（每键必须恰好一次）"
        );
        // 与 TS 源逐键一致（不欠不漏）
        let ts_keys = ts_icon_keys();
        let json_set: std::collections::HashSet<&str> = json_keys.iter().copied().collect();
        let ts_ref: std::collections::HashSet<&str> = ts_keys.iter().map(|s| s.as_str()).collect();
        assert_eq!(
            json_set, ts_ref,
            "icons.default.json 与 src/ui/icons.ts 的 ICONS 必须逐键一致（唯一源对账）"
        );
        // 每项都有 label 与 path 组
        for item in &items {
            assert!(
                item.get("label").and_then(|v| v.as_str()).is_some(),
                "图标 {} 缺 label",
                item.get("key").and_then(|v| v.as_str()).unwrap_or("?")
            );
            let has_path =
                item.get("d").is_some() || item.get("s").is_some() || item.get("parts").is_some();
            assert!(has_path, "图标缺 path 组");
        }
    }

    #[test]
    fn icons_物化_首次写文件且与内嵌逐值一致() {
        let dir = temp_base("icons_materialize");
        let base = dir.path();
        let items = materialize(icons_spec(), base);
        assert_eq!(items.len(), ts_icon_keys().len());
        let path = surface_file_path(base, icons_spec());
        assert!(path.exists());
        let raw = std::fs::read_to_string(&path).unwrap();
        let (parsed, warnings) = parse_default_json(icons_spec(), &raw);
        assert!(warnings.is_empty());
        assert_eq!(parsed, items);
    }

    #[test]
    fn icons_覆盖_改名与换路径逐键深合并() {
        let dir = temp_base("icons_override");
        let base = dir.path();
        write_icons_user(
            base,
            r#"{"items":{"close":{"label":"关闭窗口","s":"M1 1 L23 23"}}}"#,
        );
        let loaded = load_surface(icons_spec(), base);
        assert_eq!(loaded.warnings, Vec::<String>::new());
        assert_eq!(loaded.items.len(), ts_icon_keys().len());
        let close = loaded
            .items
            .iter()
            .find(|i| i.get("key").and_then(|v| v.as_str()) == Some("close"))
            .expect("close 必在有效集合");
        assert_eq!(
            close.get("label").and_then(|v| v.as_str()),
            Some("关闭窗口")
        );
        assert_eq!(close.get("s").and_then(|v| v.as_str()), Some("M1 1 L23 23"));
        // 未覆盖的概念键保留默认 label / path
        let markdown = loaded
            .items
            .iter()
            .find(|i| i.get("key").and_then(|v| v.as_str()) == Some("markdown"))
            .expect("markdown 必在有效集合");
        assert_eq!(
            markdown.get("label").and_then(|v| v.as_str()),
            Some("Markdown")
        );
        assert!(markdown.get("s").is_some());
    }

    #[test]
    fn icons_覆盖_只改label无需重复path组() {
        let dir = temp_base("icons_label_only");
        let base = dir.path();
        write_icons_user(base, r#"{"items":{"close":{"label":"关窗"}}}"#);
        let loaded = load_surface(icons_spec(), base);
        assert_eq!(
            loaded.warnings,
            Vec::<String>::new(),
            "只改 label 的已有键覆盖不应被告警拒绝"
        );
        let close = loaded
            .items
            .iter()
            .find(|i| i.get("key").and_then(|v| v.as_str()) == Some("close"))
            .expect("close 必在有效集合");
        assert_eq!(close.get("label").and_then(|v| v.as_str()), Some("关窗"));
        assert!(
            close.get("s").is_some(),
            "label-only 覆盖必须保留默认 path 组"
        );
    }

    #[test]
    fn icons_覆盖_非法定义过滤并聚合告警() {
        let dir = temp_base("icons_unknown");
        let base = dir.path();
        write_icons_user(
            base,
            r#"{"items":{"nope":{"label":"X"},"close":{"label":"关","s":"M1 1"}}}"#,
        );
        let loaded = load_surface(icons_spec(), base);
        assert_eq!(loaded.warnings.len(), 1);
        assert!(loaded.warnings[0].contains("nope"));
        assert!(!loaded.warnings[0].contains("close"));
        // close 仍生效，nope 不出现
        assert!(icon_keys(&loaded.items).contains(&"close"));
        assert!(!icon_keys(&loaded.items).contains(&"nope"));
    }

    #[test]
    fn icons_空覆盖回落默认() {
        let dir = temp_base("icons_empty");
        let base = dir.path();
        let defaults = materialize(icons_spec(), base);
        write_icons_user(base, r#"{"items":{}}"#);
        let loaded = load_surface(icons_spec(), base);
        assert_eq!(loaded.items, defaults);
        assert_eq!(loaded.warnings, Vec::<String>::new());
    }

    #[test]
    fn icons_新键缺path组被拒绝并回落默认path且聚合告警() {
        let dir = temp_base("icons_bad");
        let base = dir.path();
        write_icons_user(base, r#"{"items":{"brandNew":{"label":"新图标"}}}"#);
        let loaded = load_surface(icons_spec(), base);
        // 新概念键缺 path 组：整条拒绝并聚合告警，不追加到有效集合（DS-4）
        assert_eq!(loaded.warnings.len(), 1);
        assert!(loaded.warnings[0].contains("brandNew"));
        assert!(!icon_keys(&loaded.items).contains(&"brandNew"));
    }

    #[test]
    fn icons_默认文件损坏回落内嵌() {
        let dir = temp_base("icons_corrupt");
        let base = dir.path();
        let path = surface_file_path(base, icons_spec());
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "not-json").unwrap();
        let items = materialize(icons_spec(), base);
        assert_eq!(items, embedded_defaults_json(icons_spec()));
        assert_eq!(items.len(), ts_icon_keys().len());
    }

    #[test]
    fn icons_校验器_类型错与空值被过滤() {
        assert!(validate_icon_item(&serde_json::json!({
            "key": "x", "label": "X", "s": "M0 0"
        }))
        .is_some());
        // 缺 label
        assert!(validate_icon_item(&serde_json::json!({
            "key": "x", "s": "M0 0"
        }))
        .is_none());
        // 缺 path 组
        assert!(validate_icon_item(&serde_json::json!({
            "key": "x", "label": "X"
        }))
        .is_none());
        // path 组全空串
        assert!(validate_icon_item(&serde_json::json!({
            "key": "x", "label": "X", "s": ""
        }))
        .is_none());
        // parts 全空
        assert!(validate_icon_item(&serde_json::json!({
            "key": "x", "label": "X", "parts": [{"d": ""}, {"s": ""}]
        }))
        .is_none());
        // 类型错
        assert!(validate_icon_item(&serde_json::json!({
            "key": "x", "label": "X", "s": 1
        }))
        .is_none());
        // parts 非数组
        assert!(validate_icon_item(&serde_json::json!({
            "key": "x", "label": "X", "parts": "no"
        }))
        .is_none());
    }

    #[test]
    fn icons_覆盖_新增合法概念键追加到有效集合尾部() {
        let dir = temp_base("icons_new_key");
        let base = dir.path();
        let defaults = materialize(icons_spec(), base);
        write_icons_user(
            base,
            r#"{"items":{"brandNew":{"label":"新图标","s":"M2 2 L22 22"}}}"#,
        );
        let loaded = load_surface(icons_spec(), base);
        assert_eq!(loaded.warnings, Vec::<String>::new(), "合法定义不应告警");
        assert_eq!(loaded.items.len(), defaults.len() + 1);
        let appended = loaded.items.last().expect("新键应追加在尾部");
        assert_eq!(
            appended.get("key").and_then(|v| v.as_str()),
            Some("brandNew")
        );
        assert_eq!(
            appended.get("label").and_then(|v| v.as_str()),
            Some("新图标")
        );
        assert_eq!(
            appended.get("s").and_then(|v| v.as_str()),
            Some("M2 2 L22 22")
        );
    }

    #[test]
    fn icons_覆盖_新增键缺label被拒绝并聚合告警() {
        let dir = temp_base("icons_new_key_nolabel");
        let base = dir.path();
        let defaults = materialize(icons_spec(), base);
        write_icons_user(base, r#"{"items":{"brandNew":{"s":"M2 2 L22 22"}}}"#);
        let loaded = load_surface(icons_spec(), base);
        assert_eq!(loaded.warnings.len(), 1);
        assert!(loaded.warnings[0].contains("brandNew"));
        assert_eq!(loaded.items.len(), defaults.len(), "非法新键不应追加");
        assert!(!icon_keys(&loaded.items).contains(&"brandNew"));
    }

    #[test]
    fn icons_覆盖_新增键缺path组被拒绝并聚合告警() {
        let dir = temp_base("icons_new_key_nopath");
        let base = dir.path();
        let defaults = materialize(icons_spec(), base);
        write_icons_user(base, r#"{"items":{"brandNew":{"label":"新图标"}}}"#);
        let loaded = load_surface(icons_spec(), base);
        assert_eq!(loaded.warnings.len(), 1);
        assert!(loaded.warnings[0].contains("brandNew"));
        assert_eq!(loaded.items.len(), defaults.len());
        assert!(!icon_keys(&loaded.items).contains(&"brandNew"));
    }

    #[test]
    fn icons_覆盖_新键与已有键深合并共存() {
        let dir = temp_base("icons_new_and_merge");
        let base = dir.path();
        write_icons_user(
            base,
            r#"{"items":{
                "close":{"label":"关窗","s":"M1 1 L23 23"},
                "brandNew":{"label":"新图标","parts":[{"s":"M2 2 L22 22"},{"d":"M4 4h2v2H4z"}]}
            }}"#,
        );
        let loaded = load_surface(icons_spec(), base);
        assert_eq!(loaded.warnings, Vec::<String>::new());
        let close = loaded
            .items
            .iter()
            .find(|i| i.get("key").and_then(|v| v.as_str()) == Some("close"))
            .unwrap();
        assert_eq!(close.get("label").and_then(|v| v.as_str()), Some("关窗"));
        assert_eq!(close.get("s").and_then(|v| v.as_str()), Some("M1 1 L23 23"));
        let brand = loaded
            .items
            .iter()
            .find(|i| i.get("key").and_then(|v| v.as_str()) == Some("brandNew"))
            .unwrap();
        let parts = brand.get("parts").and_then(|v| v.as_array()).unwrap();
        assert_eq!(parts.len(), 2);
        assert_eq!(
            parts[0].get("s").and_then(|v| v.as_str()),
            Some("M2 2 L22 22")
        );
        assert_eq!(
            parts[1].get("d").and_then(|v| v.as_str()),
            Some("M4 4h2v2H4z")
        );
    }

    // ── capsules（T4 新增）─────────────────────────────────────

    fn capsules_spec() -> &'static SurfaceSpec {
        find_surface("capsules").expect("capsules 必登记")
    }

    fn write_capsules_user(base: &Path, json: &str) {
        let path = base.join("user").join("capsules.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, json).unwrap();
    }

    /// 从 `floating-toolbar.ts` 的 `actions` 解析胶囊项 id/顺序（与默认 JSON
    /// 对账，防漂移）。胶囊面默认源即由这些动作声明派生。
    fn ts_capsule_ids() -> Vec<String> {
        let source = include_str!("../../src/editors/orchestration/floating-toolbar.ts");
        let mut ids: Vec<String> = Vec::new();
        for (id, needle) in [
            ("clear-format", "id: \"clear-format\""),
            ("painter", "id === \"painter\""),
            ("ai-polish", "id: \"ai-polish\""),
            ("convert", "if (id === \"convert\")"),
            ("format-code", "id: \"format-code\""),
            ("format-link", "id: \"format-link\""),
            ("align", "if (id === \"align\")"),
            ("history-cut", "id: \"history-cut\""),
            ("history-copy", "id: \"history-copy\""),
            ("capsule-font", "id === \"capsule-font\""),
            ("format-bold", "id: \"format-bold\""),
            ("format-italic", "id: \"format-italic\""),
            ("format-underline", "id: \"format-underline\""),
            ("format-strike", "id: \"format-strike\""),
        ] {
            assert!(
                source.contains(needle),
                "floating-toolbar.ts 缺少胶囊动作 {id}"
            );
            ids.push(id.to_string());
        }
        ids
    }

    #[test]
    fn capsules_内嵌默认_14项且与TS_capsuleItems逐项一致() {
        let items = embedded_defaults_json(capsules_spec());
        assert_eq!(items.len(), 14, "胶囊默认集合必须恰 14 项（回归红线）");
        let ids: Vec<&str> = items.iter().filter_map(|i| i.get("id")?.as_str()).collect();
        let ts_ids = ts_capsule_ids();
        assert_eq!(
            ids,
            ts_ids.iter().map(|s| s.as_str()).collect::<Vec<_>>(),
            "capsules.default.json 与 capsuleItems() 必须逐 id 同序（唯一源对账）"
        );
        for item in &items {
            assert!(item.get("label").and_then(|v| v.as_str()).is_some());
            assert!(item.get("icon").and_then(|v| v.as_str()).is_some());
            assert!(item.get("order").is_some());
            assert!(item.get("row").and_then(|v| v.as_str()).is_some());
        }
    }

    #[test]
    fn capsules_物化_首次写文件且与内嵌逐值一致() {
        let dir = temp_base("capsules_materialize");
        let base = dir.path();
        let items = materialize(capsules_spec(), base);
        assert_eq!(items.len(), 14);
        let path = surface_file_path(base, capsules_spec());
        assert!(path.exists());
        let raw = std::fs::read_to_string(&path).unwrap();
        let (parsed, warnings) = parse_default_json(capsules_spec(), &raw);
        assert!(warnings.is_empty());
        assert_eq!(parsed, items);
    }

    #[test]
    fn capsules_用户覆盖_改名排序生效() {
        let dir = temp_base("capsules_override");
        let base = dir.path();
        write_capsules_user(
            base,
            r#"{"items":[{"id":"capsule-font"},{"id":"format-bold"}]}"#,
        );
        let loaded = load_surface(capsules_spec(), base);
        assert_eq!(item_ids(&loaded.items), vec!["capsule-font", "format-bold"]);
        assert_eq!(loaded.warnings, Vec::<String>::new());
    }

    // ── #1551：胶囊对象数组覆盖（部分项深合并）──────────────────

    #[test]
    fn capsules_对象覆盖_只留三项且改名生效() {
        let dir = temp_base("capsules_obj_three");
        let base = dir.path();
        write_capsules_user(
            base,
            r#"{"items":[
                {"id":"capsule-font","label":"颜色"},
                {"id":"format-bold"},
                {"id":"ai-polish","label":"润色文字"}
            ]}"#,
        );
        let loaded = load_surface(capsules_spec(), base);
        assert_eq!(
            item_ids(&loaded.items),
            vec!["capsule-font", "format-bold", "ai-polish"],
            "覆盖数组定义集合与顺序"
        );
        let label = |id: &str| {
            loaded
                .items
                .iter()
                .find(|i| i.get("id").and_then(|v| v.as_str()) == Some(id))
                .and_then(|i| i.get("label"))
                .and_then(|v| v.as_str())
        };
        assert_eq!(label("capsule-font"), Some("颜色"));
        assert_eq!(label("format-bold"), Some("加粗"), "未覆盖项保持默认 label");
        assert_eq!(label("ai-polish"), Some("润色文字"));
        assert_eq!(loaded.warnings, Vec::<String>::new());
    }

    #[test]
    fn capsules_对象覆盖_未知id过滤并聚合告警() {
        let dir = temp_base("capsules_obj_unknown");
        let base = dir.path();
        write_capsules_user(
            base,
            r#"{"items":[{"id":"format-bold"},{"id":"nope","label":"不存在"},{"id":"format-italic"}]}"#,
        );
        let loaded = load_surface(capsules_spec(), base);
        assert_eq!(
            item_ids(&loaded.items),
            vec!["format-bold", "format-italic"]
        );
        assert_eq!(loaded.warnings.len(), 1, "未知 id 聚合为一条告警");
        assert!(loaded.warnings[0].contains("nope"));
    }

    #[test]
    fn capsules_对象覆盖_全非法回落默认() {
        let dir = temp_base("capsules_obj_allbad");
        let base = dir.path();
        let defaults = materialize(capsules_spec(), base);
        write_capsules_user(
            base,
            r#"{"items":[{"id":"nope","label":"X"},{"id":"format-bold","label":""}]}"#,
        );
        let loaded = load_surface(capsules_spec(), base);
        assert_eq!(loaded.items, defaults, "全非法覆盖回落完整默认");
        assert_eq!(loaded.warnings.len(), 2, "未知 id 与非法项各聚合一条");
    }

    #[test]
    fn capsules_用户覆盖_改名生效() {
        let dir = temp_base("capsules_rename");
        let base = dir.path();
        materialize(capsules_spec(), base);
        let path = surface_file_path(base, capsules_spec());
        let raw = std::fs::read_to_string(&path).unwrap();
        let mut value: Value = serde_json::from_str(&raw).unwrap();
        for item in value["items"].as_array_mut().unwrap() {
            if item["id"] == "format-bold" {
                item["label"] = Value::String("加粗文字".into());
            }
        }
        std::fs::write(&path, serde_json::to_string_pretty(&value).unwrap()).unwrap();
        let loaded = load_surface(capsules_spec(), base);
        let bold = loaded
            .items
            .iter()
            .find(|i| i.get("id").and_then(|v| v.as_str()) == Some("format-bold"))
            .expect("format-bold 必在有效集合");
        assert_eq!(bold.get("label").and_then(|v| v.as_str()), Some("加粗文字"));
    }

    #[test]
    fn capsules_用户覆盖_未知id过滤并聚合告警() {
        let dir = temp_base("capsules_unknown");
        let base = dir.path();
        write_capsules_user(
            base,
            r#"{"items":[{"id":"format-bold"},{"id":"nope","label":"不存在"},{"id":"format-italic"}]}"#,
        );
        let loaded = load_surface(capsules_spec(), base);
        assert_eq!(
            item_ids(&loaded.items),
            vec!["format-bold", "format-italic"]
        );
        assert_eq!(loaded.warnings.len(), 1);
        assert!(loaded.warnings[0].contains("nope"));
    }

    #[test]
    fn capsules_空覆盖回落默认() {
        let dir = temp_base("capsules_empty");
        let base = dir.path();
        let defaults = materialize(capsules_spec(), base);
        write_capsules_user(base, r#"{"items":[]}"#);
        let loaded = load_surface(capsules_spec(), base);
        assert_eq!(loaded.items, defaults);
        assert_eq!(loaded.items.len(), 14);
    }

    #[test]
    fn capsules_坏项过滤_缺label被过滤并聚合告警() {
        let dir = temp_base("capsules_bad_item");
        let base = dir.path();
        materialize(capsules_spec(), base);
        let path = surface_file_path(base, capsules_spec());
        let raw = std::fs::read_to_string(&path).unwrap();
        let mut value: Value = serde_json::from_str(&raw).unwrap();
        value["items"][0].as_object_mut().unwrap().remove("label");
        value["items"][1].as_object_mut().unwrap().remove("icon");
        std::fs::write(&path, serde_json::to_string_pretty(&value).unwrap()).unwrap();
        let loaded = load_surface(capsules_spec(), base);
        assert_eq!(loaded.items.len(), 12);
        assert_eq!(loaded.warnings.len(), 1);
        assert!(loaded.warnings[0].contains("clear-format"));
        assert!(loaded.warnings[0].contains("painter"));
    }

    #[test]
    fn capsules_默认文件损坏回落内嵌() {
        let dir = temp_base("capsules_corrupt");
        let base = dir.path();
        let path = surface_file_path(base, capsules_spec());
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "not-json").unwrap();
        let items = materialize(capsules_spec(), base);
        assert_eq!(items, embedded_defaults_json(capsules_spec()));
        assert_eq!(items.len(), 14);
    }

    #[test]
    fn capsules_校验器_类型错与未知id被过滤() {
        assert!(validate_capsule_item(&serde_json::json!({
            "id": "format-bold", "label": "加粗", "icon": "bold", "order": 1
        }))
        .is_some());
        assert!(validate_capsule_item(&serde_json::json!({
            "id": "nope", "label": "X", "icon": "bold", "order": 1
        }))
        .is_none());
        assert!(validate_capsule_item(&serde_json::json!({
            "id": "format-bold", "icon": "bold", "order": 1
        }))
        .is_none());
        assert!(validate_capsule_item(&serde_json::json!({
            "id": "format-bold", "label": "加粗", "order": 1
        }))
        .is_none());
        let mut entry = serde_json::json!({
            "id": "format-bold", "label": "加粗", "icon": "bold", "order": 1
        });
        entry["order"] = serde_json::json!("1");
        assert!(validate_capsule_item(&entry).is_none());
    }

    #[test]
    fn capsules_内嵌默认_id集合与校验白名单对账() {
        let defaults = embedded_defaults_json(capsules_spec());
        let ids: std::collections::HashSet<&str> = defaults
            .iter()
            .filter_map(|i| i.get("id")?.as_str())
            .collect();
        let allowed: std::collections::HashSet<&str> =
            CAPSULE_ALLOWED_IDS.iter().copied().collect();
        assert_eq!(
            ids, allowed,
            "内嵌默认源与校验白名单必须逐 id 一致（唯一源对账）"
        );
    }

    // ── 注册表 ────────────────────────────────────────────────

    #[test]
    fn 注册表_每行都能解析出默认文件() {
        assert!(!SURFACES.is_empty(), "面登记表不能为空");
        for spec in SURFACES {
            assert!(!spec.id.is_empty(), "面 id 不可为空");
            assert!(
                !spec.default_file.is_empty(),
                "面 {} 缺少默认文件名",
                spec.id
            );
            assert!(
                !embedded_defaults_json(spec).is_empty(),
                "面 {} 的默认文件 {} 解析不出任何项（表行与默认文件必须同源）",
                spec.id,
                spec.default_file
            );
        }
    }

    #[test]
    fn 注册表_load_all返回全部已登记面() {
        let dir = temp_base("load_all");
        let loaded = load_all(dir.path());
        let ids: Vec<&str> = loaded.iter().map(|s| s.id.as_str()).collect();
        let table: Vec<&str> = SURFACES.iter().map(|spec| spec.id).collect();
        assert_eq!(
            ids, table,
            "load_all 必须逐面返回登记表全集（新增面只追加表行即可被发现）"
        );
        assert_eq!(
            ids.len(),
            11,
            "T4 + 阅读预设 + 关爱缩放 + 窗格模式 + 键位 + 新建默认 + 下划线预设 + 节日历法后应登记十一面"
        );
    }

    #[test]
    fn 注册表_id唯一且可查找() {
        let mut seen = std::collections::HashSet::new();
        for spec in SURFACES {
            assert!(seen.insert(spec.id), "面 id 重复: {}", spec.id);
        }
        for spec in SURFACES {
            assert_eq!(find_surface(spec.id), Some(spec));
        }
        assert_eq!(find_surface("not-registered"), None);
    }

    #[test]
    fn 指纹_变化即不同() {
        let dir = temp_base("fingerprint");
        let base = dir.path();
        let path = surface_file_path(base, toolbar_spec());
        assert_eq!(fingerprint(&path), None);
        materialize(toolbar_spec(), base);
        let first = fingerprint(&path);
        assert!(first.is_some());
        std::fs::write(&path, r#"{"id":"html-toolbar","items":[]}"#).unwrap();
        let second = fingerprint(&path);
        assert_ne!(first, second);
    }

    #[test]
    fn 面级快照_覆盖缺失不建目录_存在则留旧值并限量() {
        let dir = temp_base("surface_snapshot");
        let base = dir.path();
        let spec = find_surface("capsules").expect("capsules 必登记");
        // 覆盖缺失：不建目录、不报错（首写无旧值可拍）
        snapshot_surface(base, spec).unwrap();
        assert!(!base
            .join("snapshots")
            .join("surfaces")
            .join("capsules")
            .exists());

        let path = user_override_path(base, spec);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, r#"{"items":["format-bold"]}"#).unwrap();
        snapshot_surface(base, spec).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(2));
        snapshot_surface(base, spec).unwrap();
        let names = list_surface_snapshots(base, "capsules").unwrap();
        assert_eq!(names.len(), 2, "每次写前各拍一份: {names:?}");
        let dir = base.join("snapshots").join("surfaces").join("capsules");
        let content = std::fs::read_to_string(dir.join(&names[0])).unwrap();
        assert!(content.contains("format-bold"), "快照应保存写前旧值");
        // 快照名确定性可枚举：字典序即时间序
        let mut sorted = names.clone();
        sorted.sort();
        assert_eq!(names, sorted, "list_surface_snapshots 应返回时间升序");

        // 限量：写到超过 10 份后只留最新 10 份
        for _ in 0..12 {
            std::thread::sleep(std::time::Duration::from_millis(1));
            snapshot_surface(base, spec).unwrap();
        }
        let names = list_surface_snapshots(base, "capsules").unwrap();
        assert_eq!(names.len(), SURFACE_SNAPSHOT_LIMIT, "快照限量 10 份");
    }

    // ── schemaVersion 迁移回滚（surface-loader-complete-v1 / 4.1）──────

    #[test]
    fn schemaVersion_高于支持_有快照回滚最近快照且恰一条告警() {
        let dir = temp_base("schema_rollback_snapshot");
        let base = dir.path();
        let spec = toolbar_spec();
        let override_path = user_override_path(base, spec);

        write_user(
            base,
            r#"{"schemaVersion":1,"htmlToolbarItems":["format-bold","format-italic"]}"#,
        );
        snapshot_surface(base, spec).unwrap();
        assert_eq!(list_surface_snapshots(base, spec.id).unwrap().len(), 1);

        write_user(
            base,
            r#"{"schemaVersion":2,"htmlToolbarItems":["format-bold"]}"#,
        );
        let loaded = load_surface(spec, base);

        assert_eq!(
            item_ids(&loaded.items),
            vec!["format-bold", "format-italic"],
            "有效集合应严格等于最近快照内容"
        );
        assert_eq!(
            loaded.warnings.len(),
            1,
            "回滚只聚合一条告警: {:?}",
            loaded.warnings
        );
        assert!(loaded.warnings[0].contains("schemaVersion 2"));
        assert!(loaded.warnings[0].contains("最近快照"));
        assert_eq!(
            list_surface_snapshots(base, spec.id).unwrap().len(),
            1,
            "检测到坏版本时不得再拍快照"
        );
        assert!(override_path.exists(), "不得删除用户覆盖文件");
        let restored = std::fs::read_to_string(&override_path).unwrap();
        assert!(
            restored.contains("format-italic"),
            "覆盖文件应恢复为快照内容: {restored}"
        );
        assert!(
            !restored.contains("\"schemaVersion\":2"),
            "坏版本值不得残留: {restored}"
        );
    }

    #[test]
    fn schemaVersion_高于支持_无快照回落内嵌默认且恰一条告警() {
        let dir = temp_base("schema_rollback_default");
        let base = dir.path();
        let spec = toolbar_spec();
        let override_path = user_override_path(base, spec);

        write_user(
            base,
            r#"{"schemaVersion":2,"htmlToolbarItems":["format-bold"]}"#,
        );
        assert!(list_surface_snapshots(base, spec.id).unwrap().is_empty());

        let loaded = load_surface(spec, base);
        assert_eq!(
            loaded.items.len(),
            embedded_defaults_json(spec).len(),
            "无快照时项数应严格等于默认项数"
        );
        assert_eq!(loaded.items, embedded_defaults_json(spec));
        assert_eq!(
            loaded.warnings.len(),
            1,
            "回滚只聚合一条告警: {:?}",
            loaded.warnings
        );
        assert!(loaded.warnings[0].contains("schemaVersion 2"));
        assert!(loaded.warnings[0].contains("内嵌默认"));
        assert!(override_path.exists(), "不得删除用户覆盖文件");
        let raw = std::fs::read_to_string(&override_path).unwrap();
        assert!(
            raw.contains("\"schemaVersion\":2"),
            "无快照时应原样保留覆盖文件: {raw}"
        );
    }

    #[test]
    fn schemaVersion_1或缺省_正常合并且无告警() {
        let dir = temp_base("schema_v1");
        let base = dir.path();
        write_user(
            base,
            r#"{"schemaVersion":1,"htmlToolbarItems":["format-bold"]}"#,
        );
        let loaded = load_surface(toolbar_spec(), base);
        assert_eq!(item_ids(&loaded.items), vec!["format-bold"]);
        assert!(loaded.warnings.is_empty(), "{:?}", loaded.warnings);

        let dir2 = temp_base("schema_absent");
        let base2 = dir2.path();
        write_user(base2, r#"{"htmlToolbarItems":["format-italic"]}"#);
        let loaded2 = load_surface(toolbar_spec(), base2);
        assert_eq!(item_ids(&loaded2.items), vec!["format-italic"]);
        assert!(loaded2.warnings.is_empty(), "{:?}", loaded2.warnings);
    }

    #[test]
    fn schemaVersion_高于支持_不崩溃且不影响其他面() {
        let bad = temp_base("schema_bad_multi");
        let bad_base = bad.path();
        let capsules = find_surface("capsules").expect("capsules 必登记");
        std::fs::create_dir_all(bad_base.join("user")).unwrap();
        std::fs::write(
            user_override_path(bad_base, capsules),
            r#"{"schemaVersion":2,"items":[]}"#,
        )
        .unwrap();

        let loaded = load_all(bad_base);
        assert_eq!(loaded.len(), SURFACES.len());

        let clean = temp_base("schema_clean_multi");
        let expected = load_all(clean.path());
        for (actual, expect) in loaded.iter().zip(expected.iter()) {
            assert_eq!(actual.id, expect.id);
            if actual.id == "capsules" {
                assert_eq!(actual.items, embedded_defaults_json(capsules));
                assert_eq!(actual.warnings.len(), 1);
                assert!(actual.warnings[0].contains("schemaVersion"));
            } else {
                assert_eq!(actual.items, expect.items, "面 {} 不应受影响", actual.id);
                assert_eq!(
                    actual.warnings, expect.warnings,
                    "面 {} 不应受影响",
                    actual.id
                );
            }
        }
    }

    // ── keybindings（surface-migration-batch2-v1 / DS-12）─────────────

    fn keybindings_spec() -> &'static SurfaceSpec {
        find_surface("keybindings").expect("keybindings 必登记")
    }

    fn write_keybindings_user(base: &Path, json: &str) {
        let path = base.join("user").join("keybindings.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, json).unwrap();
    }

    fn keybinding_entry(id: &str, global: &str, command: &str) -> Value {
        json!({
            "id": id,
            "keys": { "global": global },
            "command": command,
            "kind": "chord",
            "family": "global",
            "label": "测试",
            "implemented": true,
            "remappable": true,
        })
    }

    #[test]
    fn keybindings_内嵌默认_条数与SHORTCUTS一致且全部可解析() {
        let items = embedded_defaults_json(keybindings_spec());
        assert_eq!(items.len(), 65, "默认键位与 SHORTCUTS 逐条一致");
        for entry in &items {
            assert!(
                validate_keybinding_item(entry).is_some(),
                "默认项必须通过校验: {:?}",
                entry.get("id")
            );
        }
        assert!(
            keybindings_conflict_free(&items),
            "默认集合内部不得有键冲突"
        );
    }

    #[test]
    fn keybindings_校验器_合法项通过() {
        let entry = keybinding_entry("x", "⌘P", "quick-open");
        assert!(validate_keybinding_item(&entry).is_some());
    }

    #[test]
    fn keybindings_校验器_未知command被拒() {
        let entry = keybinding_entry("x", "⌘P", "not-a-command");
        assert!(validate_keybinding_item(&entry).is_none());
    }

    #[test]
    fn keybindings_校验器_三修饰键被拒() {
        let entry = keybinding_entry("x", "⌘⌥⇧P", "quick-open");
        assert!(validate_keybinding_item(&entry).is_none());
    }

    #[test]
    fn keybindings_校验器_缺字段被拒() {
        let mut entry = keybinding_entry("x", "⌘P", "quick-open");
        entry.as_object_mut().unwrap().remove("command");
        assert!(validate_keybinding_item(&entry).is_none());
        let mut entry = keybinding_entry("x", "⌘P", "quick-open");
        entry.as_object_mut().unwrap().remove("remappable");
        assert!(validate_keybinding_item(&entry).is_none());
    }

    #[test]
    fn keybindings_冲突_同作用域同上下文重复被拒() {
        let items = vec![
            keybinding_entry("a", "⌘P", "quick-open"),
            keybinding_entry("b", "⌘P", "open-settings"),
        ];
        assert!(!keybindings_conflict_free(&items));
    }

    #[test]
    fn keybindings_冲突_不同局部上下文允许同键() {
        let mut a = keybinding_entry("a", "⌘1", "doc-menu-pick");
        a["keys"] = json!({ "local": "⌘1" });
        a["context"] = json!("属性面板 [[ 文档菜单打开");
        let mut b = keybinding_entry("b", "⌘1", "tag-menu-pick");
        b["keys"] = json!({ "local": "⌘1" });
        b["context"] = json!("属性面板标签建议菜单打开");
        assert!(keybindings_conflict_free(&vec![a, b]));
    }

    #[test]
    fn keybindings_冲突_区间展开后重复被拒() {
        let items = vec![
            keybinding_entry("a", "⌘1–9", "open-card"),
            keybinding_entry("b", "⌘3", "split-card-right"),
        ];
        assert!(!keybindings_conflict_free(&items));
    }

    #[test]
    fn save_surface_override_写插件键位行_未登记非plugin命令仍拒绝() {
        let dir = temp_base("save_kb");
        let base = dir.path();
        let spec = keybindings_spec();
        // S3：`plugin:` 前缀的失效行被容忍（保留 + 告警），但非 `plugin:` 的
        // 未知命令仍硬拒，且拒绝时不落盘。
        let unknown = json!([{
            "id": "x",
            "keys": { "global": "⌘J" },
            "command": "other:cmd",
            "kind": "chord",
            "family": "global",
            "label": "未知",
            "implemented": true,
            "remappable": true,
        }]);
        assert!(save_surface_override(base, spec.id, Some(unknown)).is_err());
        assert!(
            !base.join("user").join("keybindings.json").exists(),
            "非法覆盖不得落盘"
        );
        let builtin = json!([{
            "id": "global-quick-open",
            "keys": { "global": "⌘J" },
        }]);
        save_surface_override(base, spec.id, Some(builtin.clone())).unwrap();
        let loaded = load_surface(spec, base);
        let item = loaded
            .items
            .iter()
            .find(|item| item.get("id").and_then(|v| v.as_str()) == Some("global-quick-open"))
            .expect("应并入该 id");
        assert_eq!(
            item.get("keys")
                .and_then(|v| v.get("global"))
                .and_then(|v| v.as_str()),
            Some("⌘J")
        );
        save_surface_override(base, spec.id, None).unwrap();
        assert!(!base.join("user").join("keybindings.json").exists());
    }

    #[test]
    fn save_surface_override_键冲突拒绝() {
        let dir = temp_base("save_kb_conflict");
        let base = dir.path();
        // ⌘P 已被 quick-open 占用；覆盖再写一条同键 → 冲突拒。
        let conflict = json!([{ "id": "global-grid", "keys": { "global": "⌘P" } }]);
        let err = save_surface_override(base, "keybindings", Some(conflict)).unwrap_err();
        assert!(err.to_string().contains("冲突"), "应拒绝键冲突：{err}");
        assert!(!base.join("user").join("keybindings.json").exists());
    }

    #[test]
    fn keybindings_非法默认项被过滤并聚合告警() {
        let raw = r#"{"items":[
            {"id":"ok","keys":{"global":"⌘P"},"command":"quick-open","family":"global","label":"好项","implemented":true,"remappable":true},
            {"id":"bad","keys":{"global":"⌘J"},"command":"not-a-command","family":"global","label":"坏项","implemented":true,"remappable":true}
        ]}"#;
        let (valid, warnings) = parse_default_json(keybindings_spec(), raw);
        assert_eq!(valid.len(), 1);
        assert!(
            warnings.iter().any(|warning| warning.contains("bad")),
            "应聚合告警并含被过滤 id: {warnings:?}"
        );
        assert_eq!(warnings.len(), 1, "多项非法聚合为一条告警");
    }

    #[test]
    fn keybindings_合成目录_已启用插件命令放行_未登记拒绝() {
        let mut plugin_ids = std::collections::HashSet::new();
        plugin_ids.insert("plugin:demo-pack:open-panel".to_string());
        let entry = keybinding_entry("x", "⌘P", "plugin:demo-pack:open-panel");
        assert!(
            validate_keybinding_item_with_catalog(&entry, Some(&plugin_ids)).is_some(),
            "已启用插件命令应放行"
        );
        assert!(
            validate_keybinding_item_with_catalog(&entry, None).is_none(),
            "无合成目录时插件命令仍拒绝（默认不占键）"
        );
        let unknown = keybinding_entry("y", "⌘J", "plugin:other:cmd");
        assert!(
            validate_keybinding_item_with_catalog(&unknown, Some(&plugin_ids)).is_some(),
            "失效插件行（plugin: 前缀）在保存路径被容忍，由 merge 层保留 + 告警（S3）"
        );
        let not_plugin = keybinding_entry("y2", "⌘J", "other:cmd");
        assert!(
            validate_keybinding_item_with_catalog(&not_plugin, Some(&plugin_ids)).is_none(),
            "非 plugin: 前缀的未知命令仍硬拒"
        );
        let builtin = keybinding_entry("z", "⌘K", "quick-open");
        assert!(
            validate_keybinding_item_with_catalog(&builtin, Some(&plugin_ids)).is_some(),
            "内置命令始终放行"
        );
    }

    #[test]
    fn load_all_keybindings_含active_profile覆盖且与load_surface一致() {
        let dir = temp_base("load_all_profile_kb");
        let base = dir.path();
        let spec = keybindings_spec();
        write_profile(
            base,
            "work",
            "工作",
            json!({
                "keybindings": {"items": [{
                    "id": "global-quick-open",
                    "keys": { "global": "⌘L" }
                }]}
            }),
        );
        set_active_profile_at(base, "work").unwrap();

        let single = load_surface(spec, base);
        let all = load_all(base);
        let merged = all
            .iter()
            .find(|load| load.id == "keybindings")
            .expect("load_all 必含 keybindings");
        assert_eq!(
            merged.items, single.items,
            "load_all 的 keybindings 必须与 load_surface 逐值一致"
        );
        let quick = merged
            .items
            .iter()
            .find(|item| item.get("id").and_then(|v| v.as_str()) == Some("global-quick-open"))
            .expect("应含 global-quick-open");
        assert_eq!(
            quick
                .get("keys")
                .and_then(|v| v.get("global"))
                .and_then(|v| v.as_str()),
            Some("⌘L"),
            "active profile 的键位重映射必须出现在 load_all 结果里（S1 回归）"
        );
    }

    #[test]
    fn keybindings_失效插件行_保存成功落盘且保留并告警() {
        let dir = temp_base("kb_stale_save");
        let base = dir.path();
        let spec = keybindings_spec();
        write_v4_package(
            base,
            "demo-pack",
            json!([{
                "id": "plugin:demo-pack:open-panel",
                "title": "打开演示面板",
                "contexts": ["always"],
                "execution": "host",
                "surfaces": ["palette"],
                "hostCommand": "open-settings"
            }]),
        );
        // 停用 → 该行成为失效行（保留但不参与生效）。
        crate::extension_packages::set_extension_package_enabled_at(base, "demo-pack", false)
            .unwrap();

        let stale = json!([{
            "id": "plugin:demo-pack:open-panel",
            "keys": { "global": "⌘J" },
            "command": "plugin:demo-pack:open-panel",
            "kind": "chord",
            "family": "plugin",
            "label": "打开演示面板",
            "implemented": true,
            "remappable": true,
        }]);
        // 失效 plugin: 行 + 一条合法内置行 → 保存成功（不再整单拒绝）。
        let builtin = json!([{ "id": "global-grid", "keys": { "global": "⌘L" } }]);
        let mut items = stale.as_array().unwrap().clone();
        items.extend(builtin.as_array().unwrap().iter().cloned());
        save_surface_override(base, spec.id, Some(Value::Array(items))).unwrap();

        let raw = std::fs::read_to_string(base.join("user").join("keybindings.json")).unwrap();
        assert!(
            raw.contains("plugin:demo-pack:open-panel"),
            "失效行必须保留在覆盖文件里：{raw}"
        );

        let loaded = load_surface(spec, base);
        assert!(
            loaded
                .items
                .iter()
                .any(|item| item.get("id").and_then(|v| v.as_str())
                    == Some("plugin:demo-pack:open-panel")),
            "失效行应在有效集合里保留"
        );
        assert!(
            loaded
                .warnings
                .iter()
                .any(|warning| warning.contains("失效")
                    && warning.contains("plugin:demo-pack:open-panel")),
            "应聚合一条失效告警：{:?}",
            loaded.warnings
        );

        // 重新启用 → 失效行恢复生效（无失效告警）。
        crate::extension_packages::set_extension_package_enabled_at(base, "demo-pack", true)
            .unwrap();
        let restored = load_surface(spec, base);
        assert!(
            !restored
                .warnings
                .iter()
                .any(|warning| warning.contains("失效")),
            "重新启用后不应有失效告警：{:?}",
            restored.warnings
        );
        assert_eq!(
            restored
                .items
                .iter()
                .find(|item| item.get("id").and_then(|v| v.as_str())
                    == Some("plugin:demo-pack:open-panel"))
                .and_then(|item| item.get("keys"))
                .and_then(|v| v.get("global"))
                .and_then(|v| v.as_str()),
            Some("⌘J"),
            "重新启用后该行应恢复绑定"
        );
    }

    #[test]
    fn keybindings_失效插件引用_保留行并告警不整面拒收() {
        let dir = temp_base("kb_stale_plugin");
        let base = dir.path();
        let spec = keybindings_spec();
        let defaults = embedded_defaults_json(spec);
        let over = vec![json!({
            "id": "plugin:demo-pack:open-panel",
            "keys": { "global": "⌘J" },
            "command": "plugin:demo-pack:open-panel",
            "kind": "chord",
            "family": "global",
            "label": "演示面板",
            "implemented": true,
            "remappable": true,
        })];
        let loaded = merge_keybindings_surface_with_catalog(spec, &defaults, Some(&over), None);
        assert!(
            loaded
                .items
                .iter()
                .any(|item| item.get("id").and_then(|v| v.as_str())
                    == Some("plugin:demo-pack:open-panel")),
            "失效行应保留（不整面拒收）"
        );
        assert!(
            loaded
                .warnings
                .iter()
                .any(|warning| warning.contains("失效")
                    && warning.contains("plugin:demo-pack:open-panel")),
            "应聚合一条失效告警：{:?}",
            loaded.warnings
        );
        let mut plugin_ids = std::collections::HashSet::new();
        plugin_ids.insert("plugin:demo-pack:open-panel".to_string());
        let loaded =
            merge_keybindings_surface_with_catalog(spec, &defaults, Some(&over), Some(&plugin_ids));
        assert!(
            !loaded
                .warnings
                .iter()
                .any(|warning| warning.contains("失效")),
            "启用后不应有失效告警：{:?}",
            loaded.warnings
        );
        let _ = base;
    }

    #[test]
    fn keybindings_物化_首次写文件且与内嵌逐值一致() {
        let dir = temp_base("kb_materialize");
        let base = dir.path();
        let items = materialize(keybindings_spec(), base);
        assert_eq!(items, embedded_defaults_json(keybindings_spec()));
        let path = surface_file_path(base, keybindings_spec());
        assert!(path.exists());
        let raw = std::fs::read_to_string(&path).unwrap();
        let (parsed, warnings) = parse_default_json(keybindings_spec(), &raw);
        assert!(warnings.is_empty(), "默认文件不应有告警: {warnings:?}");
        assert_eq!(parsed, items);
    }

    #[test]
    fn keybindings_用户覆盖_单项并入且未列出项保留() {
        let dir = temp_base("kb_override");
        let base = dir.path();
        materialize(keybindings_spec(), base);
        write_keybindings_user(
            base,
            r#"{"items":[{"id":"global-quick-open","label":"测试打开"}]}"#,
        );
        let loaded = load_surface(keybindings_spec(), base);
        assert_eq!(loaded.items.len(), 65, "未列出的默认项必须保留");
        let find = |id: &str| {
            loaded
                .items
                .iter()
                .find(|item| item.get("id").and_then(|v| v.as_str()) == Some(id))
                .unwrap_or_else(|| panic!("{id} 必在有效集合"))
        };
        let quick = find("global-quick-open");
        assert_eq!(
            quick.get("label").and_then(|v| v.as_str()),
            Some("测试打开")
        );
        assert_eq!(
            quick
                .get("keys")
                .and_then(|v| v.get("global"))
                .and_then(|v| v.as_str()),
            Some("⌘P"),
            "只写 label 不得清空 keys"
        );
        assert!(loaded.warnings.is_empty(), "{:?}", loaded.warnings);
        assert_eq!(
            find("file-save")
                .get("keys")
                .and_then(|v| v.get("global"))
                .and_then(|v| v.as_str()),
            Some("⌘S")
        );
    }

    #[test]
    fn keybindings_用户覆盖_未知id过滤并告警() {
        let dir = temp_base("kb_override_unknown");
        let base = dir.path();
        materialize(keybindings_spec(), base);
        write_keybindings_user(base, r#"{"items":[{"id":"nope","label":"未知"}]}"#);
        let loaded = load_surface(keybindings_spec(), base);
        assert_eq!(loaded.items.len(), 65);
        assert!(
            loaded
                .warnings
                .iter()
                .any(|warning| warning.contains("nope")),
            "未知 id 应聚合为告警: {:?}",
            loaded.warnings
        );
    }

    #[test]
    fn keybindings_用户覆盖_键冲突被拒且保留默认() {
        let dir = temp_base("kb_override_conflict");
        let base = dir.path();
        materialize(keybindings_spec(), base);
        write_keybindings_user(
            base,
            r#"{"items":[{"id":"global-doc-property-toggle","keys":{"global":"⌘P"}}]}"#,
        );
        let loaded = load_surface(keybindings_spec(), base);
        let target = loaded
            .items
            .iter()
            .find(|item| {
                item.get("id").and_then(|v| v.as_str()) == Some("global-doc-property-toggle")
            })
            .expect("目标项必在有效集合");
        assert_eq!(
            target
                .get("keys")
                .and_then(|v| v.get("global"))
                .and_then(|v| v.as_str()),
            Some("⌘⇧Y"),
            "冲突覆盖被拒后保留默认键位"
        );
        assert!(
            loaded
                .warnings
                .iter()
                .any(|warning| warning.contains("global-doc-property-toggle")),
            "冲突项应聚合为告警: {:?}",
            loaded.warnings
        );
    }

    #[test]
    fn keybindings_空覆盖回落默认() {
        let dir = temp_base("kb_empty");
        let base = dir.path();
        let defaults = materialize(keybindings_spec(), base);
        write_keybindings_user(base, r#"{"items":[]}"#);
        let loaded = load_surface(keybindings_spec(), base);
        assert_eq!(loaded.items, defaults);
    }

    #[test]
    fn keybindings_默认文件损坏回落内嵌() {
        let dir = temp_base("kb_corrupt");
        let base = dir.path();
        let path = surface_file_path(base, keybindings_spec());
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "not-json").unwrap();
        let items = materialize(keybindings_spec(), base);
        assert_eq!(items, embedded_defaults_json(keybindings_spec()));
    }

    #[test]
    fn keybindings_扩展区间与备选() {
        assert_eq!(
            expand_chords("⌘1–9").unwrap(),
            vec!["⌘1", "⌘2", "⌘3", "⌘4", "⌘5", "⌘6", "⌘7", "⌘8", "⌘9"]
        );
        assert_eq!(
            expand_numeric_range("⌘1–9"),
            vec!["⌘1", "⌘2", "⌘3", "⌘4", "⌘5", "⌘6", "⌘7", "⌘8", "⌘9"]
        );
        assert_eq!(
            expand_chords("N / P").unwrap(),
            vec!["N".to_string(), "P".to_string()]
        );
        assert_eq!(
            expand_chords("⇧⌘P").unwrap(),
            vec!["⌘⇧P".to_string()],
            "修饰键任意顺序收敛到规范顺序"
        );
        assert_eq!(
            expand_chords("按住 ⌘").unwrap(),
            vec!["⌘".to_string()],
            "hold 项暴露修饰键本身"
        );
    }

    #[test]
    fn keybindings_默认command全部在命令目录() {
        let items = embedded_defaults_json(keybindings_spec());
        let catalog = command_catalog_ids();
        for entry in &items {
            let command = entry
                .get("command")
                .and_then(|v| v.as_str())
                .expect("默认项必有 command");
            assert!(catalog.contains(command), "command 未登记: {command}");
        }
    }

    fn write_extension_package(base: &Path, id: &str, contributes: Value, permissions: &[&str]) {
        let dir = base.join("extensions").join(id);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("manifest.json"),
            json!({
                "id": id,
                "name": format!("{id} 包"),
                "version": "1.0.0",
                "description": "d",
                "source": "user",
                "schemaVersion": 2,
                "kind": "config",
                "contributes": contributes,
                "permissions": permissions,
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(dir.join("SKILL.md"), "# 包\n").unwrap();
    }

    fn write_v4_package(base: &Path, id: &str, commands: Value) {
        let dir = base.join("extensions").join(id);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("manifest.json"),
            json!({
                "id": id,
                "name": format!("{id} 包"),
                "version": "4.0.0",
                "description": "d",
                "source": "user",
                "schemaVersion": 4,
                "kind": "skill",
                "contributes": {},
                "permissions": ["commands:declare"],
                "commands": commands,
                "skills": [],
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(dir.join("SKILL.md"), "# 包\n").unwrap();
    }

    #[test]
    fn load_all_投影启用包菜单与工具条贡献且不写用户面文件() {
        let dir = temp_base("ext_contrib");
        let base = dir.path();
        write_user(base, r#"{"htmlToolbarItems":["format-bold"]}"#);
        write_extension_package(
            base,
            "pkg-a",
            json!({
                "menus": [{
                    "id": "pkg-menu",
                    "group": "pane-header",
                    "label": "包命令",
                    "icon": "sparkle",
                    "action": "toggle-preview"
                }],
                "toolbar": ["ai-rewrite"]
            }),
            &["menus:add", "toolbar:add"],
        );

        let all = load_all(base);

        let menus = all.iter().find(|s| s.id == "menus").unwrap();
        let ids = item_ids(&menus.items);
        assert!(ids.contains(&"pkg-menu"), "菜单未投影: {ids:?}");

        let toolbar = all.iter().find(|s| s.id == "html-toolbar").unwrap();
        assert_eq!(item_ids(&toolbar.items), vec!["format-bold", "ai-rewrite"]);
        assert!(toolbar.warnings.is_empty(), "got {:?}", toolbar.warnings);

        assert!(!base.join("user").join("menus.json").exists());
    }

    #[test]
    fn load_all_跳过重复工具条贡献并告警() {
        let dir = temp_base("ext_dup");
        let base = dir.path();
        write_extension_package(
            base,
            "pkg-dup",
            json!({"toolbar": ["format-bold"]}),
            &["toolbar:add"],
        );

        let all = load_all(base);
        let toolbar = all.iter().find(|s| s.id == "html-toolbar").unwrap();
        let bold = item_ids(&toolbar.items)
            .iter()
            .filter(|id| **id == "format-bold")
            .count();
        assert_eq!(bold, 1);
        assert_eq!(toolbar.warnings.len(), 1, "got {:?}", toolbar.warnings);
        assert!(toolbar.warnings[0].contains("format-bold"));
    }

    // ── dir 形态（复用 snippets/templates 扫描器；其余面每文件一项 JSON）────
    //
    // 决策（2.1）：dir 面的 id 约定决定解析方式——`snippets`/`templates` 复用
    // `crate::extensions` 既有扫描器，其余 id 按「每 *.json 文件一项」加载。

    fn dir_fixture_spec() -> SurfaceSpec {
        SurfaceSpec {
            id: "fixture-dir",
            default_file: "fixture-dir.json",
            shape: SurfaceShape::Capsule,
            merge: MergeStrategy::ById,
            unknown_policy: UnknownPolicy::Filter,
            reload: ReloadPolicy::Watcher,
            default_source: DefaultSource::Dir,
            snapshot: SnapshotPolicy::Enabled,
        }
    }

    fn write_named_file(base: &Path, rel_dir: &str, name: &str, body: &str) {
        let path = base.join(rel_dir).join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, body).unwrap();
    }

    #[test]
    fn dir面_三文件含一个非法_有效项2且聚合告警1() {
        let dir = temp_base("dir_fixture_bad");
        let base = dir.path();
        let spec = dir_fixture_spec();
        write_named_file(
            base,
            "fixture-dir",
            "alpha.json",
            r#"{"id":"alpha","label":"甲"}"#,
        );
        write_named_file(
            base,
            "fixture-dir",
            "beta.json",
            r#"{"id":"beta","label":"乙"}"#,
        );
        write_named_file(base, "fixture-dir", "broken.json", "{ 不是合法 JSON");

        let load = load_surface(&spec, base);

        assert_eq!(item_ids(&load.items), vec!["alpha", "beta"]);
        assert_eq!(
            load.warnings.len(),
            1,
            "告警必须按面聚合: {:?}",
            load.warnings
        );
        assert!(load.warnings[0].contains("跳过 1 个非法文件"));
        assert!(load.warnings[0].contains("broken.json"));
    }

    #[test]
    fn dir面_三文件全合法_有效项3且无告警() {
        let dir = temp_base("dir_fixture_ok");
        let base = dir.path();
        let spec = dir_fixture_spec();
        write_named_file(base, "fixture-dir", "alpha.json", r#"{"id":"alpha"}"#);
        write_named_file(base, "fixture-dir", "beta.json", r#"{"id":"beta"}"#);
        write_named_file(base, "fixture-dir", "gamma.json", r#"{"id":"gamma"}"#);

        let load = load_surface(&spec, base);

        assert_eq!(item_ids(&load.items), vec!["alpha", "beta", "gamma"]);
        assert!(load.warnings.is_empty(), "got {:?}", load.warnings);
    }

    #[test]
    fn dir面_缺目录_空项且无告警() {
        let dir = temp_base("dir_fixture_missing");
        let base = dir.path();
        let load = load_surface(&dir_fixture_spec(), base);
        assert!(load.items.is_empty());
        assert!(load.warnings.is_empty(), "got {:?}", load.warnings);
    }

    #[test]
    fn dir面_snippets复用扫描器_缺id过滤并告警() {
        let dir = temp_base("dir_snippets");
        let base = dir.path();
        let spec = SurfaceSpec {
            id: "snippets",
            default_file: "snippets.json",
            shape: SurfaceShape::Capsule,
            merge: MergeStrategy::ById,
            unknown_policy: UnknownPolicy::Filter,
            reload: ReloadPolicy::Watcher,
            default_source: DefaultSource::Dir,
            snapshot: SnapshotPolicy::Enabled,
        };
        write_named_file(
            base,
            "snippets",
            "hello.md",
            "---\nid: hello\nlabel: 问候\n---\n你好",
        );
        write_named_file(base, "snippets", "no-id.md", "---\nlabel: 无 id\n---\n正文");

        let load = load_surface(&spec, base);

        assert_eq!(
            item_ids(&load.items),
            vec!["hello"],
            "复用扫描器后仅合法项保留"
        );
        assert_eq!(load.warnings.len(), 1, "got {:?}", load.warnings);
        assert!(load.warnings[0].contains("缺少 id"));
    }

    #[test]
    fn 注册表_现有十一面均非dir默认源() {
        assert_eq!(SURFACES.len(), 11);
        for spec in SURFACES {
            assert_ne!(
                spec.default_source,
                DefaultSource::Dir,
                "面 {} 不得在生产登记表使用 dir 默认源（2.1 仅夹具证明）",
                spec.id
            );
        }
    }

    // ── package 形态（复用扩展包管线；本 change 仅夹具登记）──────────────
    //
    // 决策（3.1）：package 面复用 `enabled_contributions`，`spec.default_file`
    // 即贡献类别（`menus` / `toolbar` / `theme` / `snippets`）；启用态走
    // `settings.extensions`，停用即移除该包贡献。不注册生产 package 面。

    fn package_fixture_spec(
        id: &'static str,
        category: &'static str,
        shape: SurfaceShape,
    ) -> SurfaceSpec {
        SurfaceSpec {
            id,
            default_file: category,
            shape,
            merge: MergeStrategy::ById,
            unknown_policy: UnknownPolicy::Filter,
            reload: ReloadPolicy::Watcher,
            default_source: DefaultSource::Package,
            snapshot: SnapshotPolicy::Enabled,
        }
    }

    fn write_package(base: &Path, id: &str, contributes: Value, permissions: &[&str]) {
        let dir = base.join("extensions").join(id);
        std::fs::create_dir_all(&dir).unwrap();
        let manifest = json!({
            "id": id,
            "name": format!("{id} 包"),
            "version": "1.0.0",
            "description": "d",
            "source": "user",
            "schemaVersion": 2,
            "kind": "config",
            "contributes": contributes,
            "permissions": permissions,
        });
        std::fs::write(
            dir.join("manifest.json"),
            serde_json::to_string_pretty(&manifest).unwrap(),
        )
        .unwrap();
        std::fs::write(dir.join("SKILL.md"), "# 包\n").unwrap();
    }

    #[test]
    fn package面_menus贡献并入有效集合() {
        let dir = temp_base("pkg_menus");
        let base = dir.path();
        write_package(
            base,
            "pkg-menus",
            json!({"menus": [{
                "id": "pkg-menu-one",
                "group": "pane-header",
                "label": "包菜单",
                "icon": "sparkle",
                "action": "toggle-preview"
            }]}),
            &["menus:add"],
        );

        let spec = package_fixture_spec("pkg-menus", "menus", SurfaceShape::Menu);
        let load = load_surface(&spec, base);

        assert_eq!(item_ids(&load.items), vec!["pkg-menu-one"]);
        assert!(load.warnings.is_empty(), "got {:?}", load.warnings);
    }

    #[test]
    fn package面_停用移除项且重新启用恢复() {
        let dir = temp_base("pkg_toggle");
        let base = dir.path();
        write_package(
            base,
            "pkg-toggle",
            json!({"menus": [{
                "id": "pkg-toggle-menu",
                "group": "pane-header",
                "label": "可停用菜单",
                "icon": "sparkle",
                "action": "toggle-preview"
            }]}),
            &["menus:add"],
        );

        let spec = package_fixture_spec("pkg-toggle", "menus", SurfaceShape::Menu);
        assert_eq!(load_surface(&spec, base).items.len(), 1);

        crate::extension_packages::set_extension_package_enabled_at(base, "pkg-toggle", false)
            .unwrap();
        assert_eq!(
            load_surface(&spec, base).items.len(),
            0,
            "停用后包贡献必须移除"
        );

        crate::extension_packages::set_extension_package_enabled_at(base, "pkg-toggle", true)
            .unwrap();
        assert_eq!(
            load_surface(&spec, base).items.len(),
            1,
            "重新启用后贡献必须恢复"
        );
    }

    #[test]
    fn package面_theme贡献映射为键值项() {
        let dir = temp_base("pkg_theme");
        let base = dir.path();
        write_package(
            base,
            "pkg-theme",
            json!({"theme": {"accent": "#c2410c"}}),
            &["theme:write"],
        );

        let spec = package_fixture_spec("pkg-theme", "theme", SurfaceShape::Capsule);
        let load = load_surface(&spec, base);

        assert_eq!(
            load.items,
            vec![json!({"key": "--app-accent", "value": "#c2410c"})]
        );
        assert!(load.warnings.is_empty(), "got {:?}", load.warnings);
    }

    #[test]
    fn package面_未知贡献类别_空项且恰一条告警() {
        let dir = temp_base("pkg_unknown");
        let base = dir.path();
        write_package(
            base,
            "pkg-unknown",
            json!({"menus": [{
                "id": "pkg-unknown-menu",
                "group": "pane-header",
                "label": "菜单",
                "icon": "sparkle",
                "action": "toggle-preview"
            }]}),
            &["menus:add"],
        );

        let spec = package_fixture_spec("pkg-unknown", "unknown-category", SurfaceShape::Menu);
        let load = load_surface(&spec, base);

        assert!(load.items.is_empty());
        assert_eq!(load.warnings.len(), 1, "got {:?}", load.warnings);
        assert!(load.warnings[0].contains("未知贡献类别"));
        assert!(load.warnings[0].contains("unknown-category"));
    }

    #[test]
    fn 注册表_现有十一面均非package默认源() {
        assert_eq!(SURFACES.len(), 11);
        for spec in SURFACES {
            assert_ne!(
                spec.default_source,
                DefaultSource::Package,
                "面 {} 不得在生产登记表使用 package 默认源（3.1 仅夹具证明）",
                spec.id
            );
        }
    }

    // ── presentation profile（SP-2）───────────────────────────────

    fn write_profile(base: &Path, id: &str, label: &str, overrides: Value) {
        let profile = json!({ "id": id, "label": label, "overrides": overrides });
        let path = base.join("profiles").join(format!("{id}.json"));
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, serde_json::to_string_pretty(&profile).unwrap()).unwrap();
    }

    #[test]
    fn profile切换生效局部覆盖且不改默认面与用户层() {
        let dir = temp_base("profile_switch");
        let base = dir.path();
        write_user(base, r#"{"htmlToolbarItems":["format-bold"]}"#);
        write_menus_user(base, r#"{"items":[{"id":"pane-source","label":"用户层"}]}"#);
        write_profile(
            base,
            "work",
            "工作",
            json!({
                "menus": {"items":[{"id":"pane-source","label":"profile 层"}]},
                "icons": {"items":{"close":{"label":"关窗","s":"M1 1"}}}
            }),
        );

        let menus_spec = menus_spec();
        let before = load_surface(menus_spec, base);
        assert_eq!(
            before
                .items
                .iter()
                .find(|v| v.get("id").and_then(|v| v.as_str()) == Some("pane-source"))
                .and_then(|v| v.get("label"))
                .and_then(|v| v.as_str()),
            Some("用户层"),
            "切换前应为用户层"
        );

        set_active_profile_at(base, "work").unwrap();
        assert_eq!(active_profile_at(base).as_deref(), Some("work"));

        let after = load_surface(menus_spec, base);
        assert_eq!(
            after
                .items
                .iter()
                .find(|v| v.get("id").and_then(|v| v.as_str()) == Some("pane-source"))
                .and_then(|v| v.get("label"))
                .and_then(|v| v.as_str()),
            Some("profile 层"),
            "切换后 profile 层应覆盖用户层"
        );

        // 用户层文件与默认面均未被动过
        let user_raw = std::fs::read_to_string(base.join("user/menus.json")).unwrap();
        assert!(
            user_raw.contains("用户层"),
            "profile 层不得写 user 层：{user_raw}"
        );
        let default_raw =
            std::fs::read_to_string(surface_file_path(base, menus_spec)).unwrap_or_default();
        assert!(
            !default_raw.contains("profile 层"),
            "profile 层不得写默认面：{default_raw}"
        );

        // 未覆盖的面（html-toolbar）保持用户层
        let toolbar = load_surface(toolbar_spec(), base);
        assert_eq!(item_ids(&toolbar.items), vec!["format-bold"]);
    }

    #[test]
    fn profile切回default后有效集回到用户层() {
        let dir = temp_base("profile_default");
        let base = dir.path();
        write_menus_user(base, r#"{"items":[{"id":"pane-source","label":"用户层"}]}"#);
        write_profile(
            base,
            "work",
            "工作",
            json!({"menus": {"items":[{"id":"pane-source","label":"profile 层"}]}}),
        );
        set_active_profile_at(base, "work").unwrap();
        set_active_profile_at(base, DEFAULT_PROFILE_ID).unwrap();

        assert_eq!(active_profile_at(base).as_deref(), Some("default"));
        let menus = load_surface(menus_spec(), base);
        assert_eq!(
            menus
                .items
                .iter()
                .find(|v| v.get("id").and_then(|v| v.as_str()) == Some("pane-source"))
                .and_then(|v| v.get("label"))
                .and_then(|v| v.as_str()),
            Some("用户层")
        );
    }

    #[test]
    fn profile切换前拍联合快照且失败回滚activeProfileId不变() {
        let dir = temp_base("profile_snapshot");
        let base = dir.path();
        write_menus_user(base, r#"{"items":[{"id":"pane-source","label":"旧"}]}"#);
        write_profile(
            base,
            "work",
            "工作",
            json!({"menus": {"items":[{"id":"pane-source","label":"新"}]}}),
        );

        set_active_profile_at(base, "work").unwrap();
        let snapshots = crate::extension_packages::list_profile_snapshots_at(base).unwrap();
        assert!(
            snapshots
                .iter()
                .any(|s| s.reason.as_deref() == Some("pre-switch")),
            "切换前应产生 pre-switch 联合快照：{snapshots:?}"
        );
        let before = std::fs::read_to_string(base.join("user/settings.json")).unwrap();
        assert!(before.contains("work"), "切换后 user 层应含 work：{before}");

        // 写 user 层失败：state 目录被文件占用 → save_config_at 的 state 写入失败
        // （user/settings.json 已写，回滚须把它恢复成快照里的 work）。
        let blocker = base.join("state");
        std::fs::remove_dir_all(&blocker).unwrap();
        std::fs::write(&blocker, "not a dir").unwrap();
        let err = set_active_profile_at(base, DEFAULT_PROFILE_ID).expect_err("写 state 层应失败");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        let _ = std::fs::remove_file(&blocker);
        std::fs::create_dir_all(&blocker).unwrap();

        let after = std::fs::read_to_string(base.join("user/settings.json")).unwrap();
        assert_eq!(after, before, "回滚后 user 层应逐字节回到快照值");
        assert_eq!(
            active_profile_at(base).as_deref(),
            Some("work"),
            "失败后 activeProfileId 不得改变"
        );
    }

    #[test]
    fn profile列表与删除且非法id拒绝() {
        let dir = temp_base("profile_crud");
        let base = dir.path();
        assert!(
            list_profiles_at(base).unwrap().is_empty(),
            "目录缺失应为空列表"
        );

        write_profile(base, "work", "工作", json!({"menus": {"items":[]}}));
        write_profile(base, "home", "", json!({}));
        let mut infos = list_profiles_at(base).unwrap();
        assert_eq!(infos.len(), 2);
        infos.sort_by(|a, b| a.id.cmp(&b.id));
        assert_eq!(infos[0].id, "home");
        assert_eq!(infos[0].label, "home", "空 label 应回落 id");
        assert_eq!(infos[1].id, "work");
        assert_eq!(infos[1].surfaces, vec!["menus".to_string()]);

        delete_profile_at(base, "work").unwrap();
        assert_eq!(list_profiles_at(base).unwrap().len(), 1);
        delete_profile_at(base, "work").unwrap();

        let err = set_active_profile_at(base, "../evil").unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        let err = set_active_profile_at(base, "missing").unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn profile覆盖形状非法被跳过且聚合告警() {
        let dir = temp_base("profile_bad_shape");
        let base = dir.path();
        write_profile(
            base,
            "work",
            "工作",
            json!({
                "menus": {"items":[{"id":"pane-source","label":"新"}]},
                "icons": {"items":[]},
                "unknown-surface": {"items":[]}
            }),
        );
        let profile = read_profile_at(base, "work").unwrap().unwrap();
        assert_eq!(
            profile.overrides.keys().collect::<Vec<_>>(),
            vec!["menus"],
            "形状非法与未知面的覆盖应被丢弃"
        );
        assert!(list_profiles_at(base).unwrap()[0].surfaces == vec!["menus".to_string()]);
    }

    // ── underline-styles（surface-profiles-batch / DS-19）────────────

    fn underline_spec() -> &'static SurfaceSpec {
        find_surface("underline-styles").expect("underline-styles 必登记")
    }

    fn write_underline_user(base: &Path, json: &str) {
        let path = base.join("user").join("underline-styles.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, json).unwrap();
    }

    #[test]
    fn underline_styles_登记为十面之一且形状映射正确() {
        let spec = underline_spec();
        assert_eq!(spec.id, "underline-styles");
        assert_eq!(spec.default_file, "underline-styles.json");
        assert_eq!(spec.shape, SurfaceShape::UnderlineStyle);
        assert_eq!(spec.shape.as_str(), "underline-style");
        assert_eq!(spec.merge, MergeStrategy::ById);
        assert_eq!(SURFACES.len(), 11, "新增下划线面后应登记十一面");
    }

    #[test]
    fn underline_styles_默认八条预设逐值() {
        let items = embedded_defaults_json(underline_spec());
        assert_eq!(items.len(), 8, "默认集合 = 既有 8 线型（回归红线）");
        let ids: Vec<&str> = items.iter().filter_map(|i| i.get("id")?.as_str()).collect();
        assert_eq!(
            ids,
            vec![
                "solid",
                "dashed",
                "dotted",
                "wavy",
                "hollow-dot",
                "filled-dot",
                "sketch-pencil",
                "sketch-marker",
            ]
        );
        let labels: Vec<&str> = items
            .iter()
            .filter_map(|i| i.get("label")?.as_str())
            .collect();
        assert_eq!(
            labels,
            vec![
                "实线",
                "虚线",
                "点线",
                "波浪",
                "空圆心",
                "实圆心",
                "手绘铅笔",
                "手绘马克笔"
            ]
        );
        for item in &items {
            assert_eq!(
                item.get("style").and_then(|v| v.as_str()),
                item.get("id").and_then(|v| v.as_str())
            );
            assert_eq!(
                item.get("color").and_then(|v| v.as_str()),
                Some(""),
                "默认预设无自定义色（空串 = currentColor）"
            );
        }
    }

    #[test]
    fn underline_styles_校验器_合法项通过且缺省color回落空串() {
        let spec = validate_underline_style(&json!({
            "id": "my-style", "label": "我的", "style": "wavy", "color": "#c2410c"
        }))
        .expect("合法项应通过");
        assert_eq!(spec.id, "my-style");
        assert_eq!(spec.style, "wavy");
        assert_eq!(spec.color, "#c2410c");
        let no_color = validate_underline_style(&json!({
            "id": "x", "label": "X", "style": "solid"
        }))
        .expect("缺省 color 应回落空串");
        assert_eq!(no_color.color, "");
    }

    #[test]
    fn underline_styles_校验器_未知style被拒() {
        for style in ["rainbow", "double-dashed", "", "SOLID"] {
            assert!(
                validate_underline_style(&json!({
                    "id": "x", "label": "X", "style": style
                }))
                .is_none(),
                "未知 style {style} 应被拒"
            );
        }
    }

    #[test]
    fn underline_styles_校验器_非法color被拒() {
        for color in ["red", "#ff", "#fffffffff", "ff0000", "#gggggg", "#12 34"] {
            assert!(
                validate_underline_style(&json!({
                    "id": "x", "label": "X", "style": "solid", "color": color
                }))
                .is_none(),
                "非法 color {color} 应被拒"
            );
        }
        for color in [
            "#fff",
            "#ffff",
            "#fffff",
            "#ffffff",
            "#fffffff",
            "#ffffffff",
        ] {
            assert!(
                validate_underline_style(&json!({
                    "id": "x", "label": "X", "style": "solid", "color": color
                }))
                .is_some(),
                "合法 color {color} 应通过"
            );
        }
    }

    #[test]
    fn underline_styles_校验器_缺id或label被拒() {
        assert!(validate_underline_style(&json!({"label": "X", "style": "solid"})).is_none());
        assert!(
            validate_underline_style(&json!({"id": "", "label": "X", "style": "solid"})).is_none()
        );
        assert!(validate_underline_style(&json!({"id": "x", "style": "solid"})).is_none());
        assert!(
            validate_underline_style(&json!({"id": "x", "label": "", "style": "solid"})).is_none()
        );
        assert!(validate_underline_style(&json!([])).is_none());
    }

    #[test]
    fn underline_styles_线型值域与TS_UNDERLINE_STYLE_VALUES对账() {
        let ts = include_str!("../../src/editors/orchestration/capsule-toolbar.ts");
        let start = ts
            .find("export const UNDERLINE_STYLE_VALUES")
            .expect("capsule-toolbar.ts 应有 UNDERLINE_STYLE_VALUES");
        let block = &ts[start..];
        let end = block.find("] as const;").expect("值域数组块");
        let block = &block[..end];
        for style in UNDERLINE_STYLES {
            assert!(
                block.contains(&format!("\"{style}\"")),
                "capsule-toolbar.ts 的 UNDERLINE_STYLE_VALUES 缺少线型 {style}"
            );
        }
        let custom = include_str!("../../src/editors/decorations/boldItalic.ts");
        for style in ["hollow-dot", "filled-dot", "sketch-pencil", "sketch-marker"] {
            assert!(
                custom.contains(&format!("\"{style}\"")),
                "boldItalic.ts 的 UNDERLINE_CUSTOM_STYLES 缺少 {style}"
            );
        }
    }

    #[test]
    fn underline_styles_物化_首次写文件且与内嵌逐值一致() {
        let dir = temp_base("underline_materialize");
        let base = dir.path();
        let items = materialize(underline_spec(), base);
        assert_eq!(items.len(), 8);
        let path = surface_file_path(base, underline_spec());
        assert!(path.exists());
        let raw = std::fs::read_to_string(&path).unwrap();
        let (parsed, warnings) = parse_default_json(underline_spec(), &raw);
        assert!(warnings.is_empty());
        assert_eq!(parsed, items);
    }

    #[test]
    fn underline_styles_用户覆盖_改名与新增自定义id() {
        let dir = temp_base("underline_override");
        let base = dir.path();
        write_underline_user(
            base,
            r##"{"items":[
                {"id":"wavy","label":"水波"},
                {"id":"my-style","label":"我的","style":"wavy","color":"#c2410c"}
            ]}"##,
        );
        let loaded = load_surface(underline_spec(), base);
        // DS-19：按 id 并入——未列出的默认预设保留，新 id 追加在末尾。
        assert_eq!(loaded.items.len(), 9, "8 默认 + 1 新增");
        let wavy = loaded
            .items
            .iter()
            .find(|i| i["id"] == json!("wavy"))
            .expect("wavy 必在有效集合");
        assert_eq!(wavy["label"], json!("水波"), "改名生效");
        assert_eq!(wavy["color"], json!(""), "未覆盖字段保持默认");
        let custom = loaded
            .items
            .iter()
            .find(|i| i["id"] == json!("my-style"))
            .expect("新 id 追加在末尾");
        assert_eq!(custom["style"], json!("wavy"));
        assert_eq!(custom["color"], json!("#c2410c"));
        assert_eq!(loaded.warnings, Vec::<String>::new());
    }

    #[test]
    fn underline_styles_非法预设被过滤并聚合告警() {
        let dir = temp_base("underline_invalid");
        let base = dir.path();
        write_underline_user(
            base,
            r#"{"items":[
                {"id":"wavy","label":"水波"},
                {"id":"bad-style","label":"坏","style":"rainbow","color":""},
                {"id":"bad-color","label":"坏","style":"solid","color":"red"},
                {"label":"缺 id","style":"solid","color":""}
            ]}"#,
        );
        let loaded = load_surface(underline_spec(), base);
        // 三条非法被过滤，默认 8 条保留（wavy 改名生效）。
        assert_eq!(loaded.items.len(), 8);
        let all = loaded.warnings.join("; ");
        for id in ["bad-style", "bad-color"] {
            assert!(all.contains(id), "告警须含被过滤项 id {id}: {all}");
        }
        assert!(all.contains("(缺 id)"), "告警须含缺 id 项: {all}");
    }

    #[test]
    fn underline_styles_空覆盖回落默认() {
        let dir = temp_base("underline_empty");
        let base = dir.path();
        let defaults = materialize(underline_spec(), base);
        write_underline_user(base, r#"{"items":[]}"#);
        let loaded = load_surface(underline_spec(), base);
        assert_eq!(loaded.items, defaults);
        assert_eq!(loaded.items.len(), 8);
    }

    #[test]
    fn underline_styles_默认文件损坏回落内嵌() {
        let dir = temp_base("underline_corrupt");
        let base = dir.path();
        let path = surface_file_path(base, underline_spec());
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "not-json").unwrap();
        let items = materialize(underline_spec(), base);
        assert_eq!(items, embedded_defaults_json(underline_spec()));
    }

    #[test]
    fn underline_styles_用户覆盖路径独立于settings() {
        let dir = temp_base("underline_path");
        let base = dir.path();
        let path = user_override_path(base, underline_spec());
        assert_eq!(path, base.join("user").join("underline-styles.json"));
        assert_ne!(path, user_override_path(base, toolbar_spec()));
    }

    // ── festival-calendar（content-pack-festival-themes / D5）────────

    fn festival_spec() -> &'static SurfaceSpec {
        find_surface("festival-calendar").expect("festival-calendar 必登记")
    }

    fn write_festival_user(base: &Path, json: &str) {
        let path = base.join("user").join("festival-calendar.json");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, json).unwrap();
    }

    #[test]
    fn festival_calendar_登记为十一面之一且形状映射正确() {
        let spec = festival_spec();
        assert_eq!(spec.id, "festival-calendar");
        assert_eq!(spec.default_file, "festival-calendar.json");
        assert_eq!(spec.shape, SurfaceShape::FestivalRule);
        assert_eq!(spec.shape.as_str(), "festival-rule");
        assert_eq!(spec.merge, MergeStrategy::ById);
        assert_eq!(spec.default_source, DefaultSource::Embedded);
        assert_eq!(spec.snapshot, SnapshotPolicy::Enabled);
        assert_eq!(SURFACES.len(), 11, "新增节日历法面后应登记十一面");
    }

    #[test]
    fn festival_calendar_默认五条规则逐值() {
        let items = embedded_defaults_json(festival_spec());
        assert_eq!(items.len(), 5, "默认集合 = 5 条节日规则（回归红线）");
        let ids: Vec<&str> = items.iter().filter_map(|i| i.get("id")?.as_str()).collect();
        assert_eq!(
            ids,
            vec![
                "spring-festival",
                "lantern-festival",
                "dragon-boat",
                "mid-autumn",
                "new-year-solar",
            ]
        );
        for item in &items {
            assert!(FESTIVAL_CALENDARS
                .contains(&item.get("calendar").and_then(|v| v.as_str()).unwrap_or("")));
            assert!(item.get("themeId").and_then(|v| v.as_str()).is_some());
        }
    }

    #[test]
    fn festival_calendar_校验器_合法项通过() {
        let spec = validate_festival_rule(&json!({
            "id": "my-festival", "label": "我的节",
            "calendar": "solar", "month": 2, "day": 14,
            "themeId": "theme-a", "activity": "lantern"
        }))
        .expect("合法项应通过");
        assert_eq!(spec.id, "my-festival");
        assert_eq!(spec.calendar, "solar");
        assert_eq!(spec.month, 2);
        assert_eq!(spec.day, 14);
        assert_eq!(spec.theme_id, "theme-a");
        assert_eq!(spec.activity.as_deref(), Some("lantern"));
    }

    #[test]
    fn festival_calendar_校验器_缺省activity回落None() {
        let spec = validate_festival_rule(&json!({
            "id": "x", "label": "X", "calendar": "lunar",
            "month": 1, "day": 1, "themeId": "t"
        }))
        .expect("缺省 activity 应通过");
        assert_eq!(spec.activity, None);
    }

    #[test]
    fn festival_calendar_校验器_未知calendar被拒() {
        for calendar in ["gregorian", "SOLAR", "", "lunar "] {
            assert!(
                validate_festival_rule(&json!({
                    "id": "x", "label": "X", "calendar": calendar,
                    "month": 1, "day": 1, "themeId": "t"
                }))
                .is_none(),
                "未知 calendar {calendar} 应被拒"
            );
        }
    }

    #[test]
    fn festival_calendar_校验器_未知activity被拒() {
        for activity in ["firework", "RIDDLE", "", "lantern "] {
            assert!(
                validate_festival_rule(&json!({
                    "id": "x", "label": "X", "calendar": "solar",
                    "month": 1, "day": 1, "themeId": "t", "activity": activity
                }))
                .is_none(),
                "未知 activity {activity} 应被拒"
            );
        }
    }

    #[test]
    fn festival_calendar_校验器_缺字段与越界被拒() {
        assert!(validate_festival_rule(&json!({
            "label": "X", "calendar": "solar", "month": 1, "day": 1, "themeId": "t"
        }))
        .is_none());
        assert!(validate_festival_rule(&json!({
            "id": "x", "calendar": "solar", "month": 1, "day": 1, "themeId": "t"
        }))
        .is_none());
        assert!(validate_festival_rule(&json!({
            "id": "x", "label": "X", "month": 1, "day": 1, "themeId": "t"
        }))
        .is_none());
        assert!(validate_festival_rule(&json!({
            "id": "x", "label": "X", "calendar": "solar", "month": 1, "day": 1
        }))
        .is_none());
        assert!(validate_festival_rule(&json!({
            "id": "x", "label": "X", "calendar": "solar", "month": 0, "day": 1, "themeId": "t"
        }))
        .is_none());
        assert!(validate_festival_rule(&json!({
            "id": "x", "label": "X", "calendar": "solar", "month": 13, "day": 1, "themeId": "t"
        }))
        .is_none());
        assert!(validate_festival_rule(&json!({
            "id": "x", "label": "X", "calendar": "solar", "month": 1, "day": 0, "themeId": "t"
        }))
        .is_none());
        assert!(validate_festival_rule(&json!({
            "id": "x", "label": "X", "calendar": "solar", "month": 1, "day": 32, "themeId": "t"
        }))
        .is_none());
        assert!(validate_festival_rule(&json!([])).is_none());
    }

    #[test]
    fn festival_calendar_用户覆盖_改名与新增自定义id按id并入() {
        let dir = temp_base("festival_override");
        let base = dir.path();
        write_festival_user(
            base,
            r##"{"items":[
                {"id":"lantern-festival","label":"元宵"},
                {"id":"my-festival","label":"我的节","calendar":"solar","month":2,"day":14,"themeId":"theme-a","activity":"couplet"}
            ]}"##,
        );
        let loaded = load_surface(festival_spec(), base);
        assert_eq!(loaded.items.len(), 6, "5 默认 + 1 新增");
        let lantern = loaded
            .items
            .iter()
            .find(|i| i["id"] == json!("lantern-festival"))
            .expect("lantern-festival 必在有效集合");
        assert_eq!(lantern["label"], json!("元宵"), "改名生效");
        assert_eq!(lantern["calendar"], json!("lunar"), "未覆盖字段保持默认");
        let custom = loaded
            .items
            .iter()
            .find(|i| i["id"] == json!("my-festival"))
            .expect("新 id 追加在末尾");
        assert_eq!(custom["themeId"], json!("theme-a"));
        assert_eq!(custom["activity"], json!("couplet"));
        assert_eq!(loaded.warnings, Vec::<String>::new());
    }

    #[test]
    fn festival_calendar_非法规则被过滤并聚合告警() {
        let dir = temp_base("festival_invalid");
        let base = dir.path();
        write_festival_user(
            base,
            r#"{"items":[
                {"id":"lantern-festival","label":"元宵"},
                {"id":"bad-calendar","label":"坏","calendar":"gregorian","month":1,"day":1,"themeId":"t"},
                {"id":"bad-activity","label":"坏","calendar":"solar","month":1,"day":1,"themeId":"t","activity":"firework"},
                {"label":"缺 id","calendar":"solar","month":1,"day":1,"themeId":"t"}
            ]}"#,
        );
        let loaded = load_surface(festival_spec(), base);
        assert_eq!(loaded.items.len(), 5, "三条非法被过滤，默认 5 条保留");
        let all = loaded.warnings.join("; ");
        for id in ["bad-calendar", "bad-activity"] {
            assert!(all.contains(id), "告警须含被过滤项 id {id}: {all}");
        }
        assert!(all.contains("(缺 id)"), "告警须含缺 id 项: {all}");
    }

    #[test]
    fn festival_calendar_空覆盖回落默认() {
        let dir = temp_base("festival_empty");
        let base = dir.path();
        let defaults = materialize(festival_spec(), base);
        write_festival_user(base, r#"{"items":[]}"#);
        let loaded = load_surface(festival_spec(), base);
        assert_eq!(loaded.items, defaults);
        assert_eq!(loaded.items.len(), 5);
    }

    #[test]
    fn festival_calendar_物化_首次写文件且与内嵌逐值一致() {
        let dir = temp_base("festival_materialize");
        let base = dir.path();
        let items = materialize(festival_spec(), base);
        assert_eq!(items.len(), 5);
        let path = surface_file_path(base, festival_spec());
        assert!(path.exists());
        let raw = std::fs::read_to_string(&path).unwrap();
        let (parsed, warnings) = parse_default_json(festival_spec(), &raw);
        assert!(warnings.is_empty());
        assert_eq!(parsed, items);
    }

    #[test]
    fn festival_calendar_用户覆盖路径独立于settings() {
        let dir = temp_base("festival_path");
        let base = dir.path();
        let path = user_override_path(base, festival_spec());
        assert_eq!(path, base.join("user").join("festival-calendar.json"));
        assert_ne!(path, user_override_path(base, toolbar_spec()));
    }
}
