use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tracing::{info, warn};

use crate::errors::AppError;

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub font_size: Option<f64>,
    pub heading_colors: Option<HeadingColors>,
    // 阅读区设置（预览专用，与编辑器字号解耦）
    pub reader_font_size: Option<f64>,
    pub reader_width: Option<f64>,
    pub reader_skin: Option<String>,
    pub ollama_endpoint: Option<String>,
    pub openai_endpoint: Option<String>,
    pub openai_model: Option<String>,
    #[serde(skip)]
    pub openai_api_key: Option<String>,
    pub translation_provider: Option<String>,
    pub source_lang: Option<String>,
    pub target_lang: Option<String>,
    pub theme: Option<String>,
    pub ai_confirm_density: Option<String>,
    pub sidebar_left_visible: Option<bool>,
    pub sidebar_right_visible: Option<bool>,
    pub sidebar_left_width: Option<f64>,
    pub sidebar_right_width: Option<f64>,
    pub horizontal_split_ratio: Option<f64>,
    pub vertical_split_ratio: Option<f64>,
    pub recent_files: Option<Vec<RecentFile>>,
    pub scroll_positions: Option<HashMap<String, ScrollPosition>>,
    /// 内嵌文件滚动定格（D10 / B5b）：文档级 view-state，键 = `文档路径\u0000内嵌路径`。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub embed_scroll_positions: Option<HashMap<String, ScrollPosition>>,
    /// 视频播放列表（#1858）：键 = 媒体所在目录，值 = 用户增删后的有序条目。
    /// 派生状态（state 层），不是用户可配置项。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_playlists: Option<HashMap<String, Vec<MediaPlaylistEntry>>>,
    /// 核心能力开关：只记录被关闭的能力，缺省即全开（spec X-3）。
    pub capabilities: Option<HashMap<String, bool>>,
    /// 扩展包启用态（extension-package-v2 D5）：键 = 包 id。
    /// 具名 HashMap + `#[serde(default)]`，默认序列化可见——补丁白名单
    /// 从 `AppConfig::default()` 派生，键藏起来会让 `patch_config` 误报未知键。
    #[serde(default)]
    pub extensions: HashMap<String, ExtensionState>,
    /// 图标标签级别（Layout Portal §10）：auto / text / icon。
    pub icon_label: Option<String>,
    /// 工作区 pane 递归树（layout-portal 3.1）：序列化后的 JSON 字符串。
    /// `default` + `skip_serializing_if` 让老配置仍能读、新配置不多出空字段。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pane_layout: Option<String>,
    /// 阅读空间栏「设为默认」的视图规格（layout-portal 6.1）。
    /// `default` + `skip_serializing_if` 让老配置仍能读、新配置不多出空字段。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rail_view_spec: Option<RailViewSpec>,
    /// 悬浮预览窗双轨开关（layout-portal 8.1）。
    /// `default` + `skip_serializing_if` 让老配置仍能读、新配置不多出空字段。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview_settings: Option<PreviewSettings>,
    /// AI 视图改写规格（layout-portal 9.1）。
    /// `default` + `skip_serializing_if` 让老配置仍能读、新配置不多出空字段。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ai_view_spec: Option<AiViewSpec>,
    /// 轮盘根扇区集合与顺序（ui-command-registry 2.1）。缺省 = 内置默认。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub roulette_sectors: Option<Vec<String>>,
    /// 横向工具条动作集合与顺序（ui-toolbar-slots 1.1）。缺省 = 内置默认。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub html_toolbar_items: Option<Vec<String>>,
    /// 新建文档首次保存的默认目录（ui-polish-batch12 6.1）。
    /// `default` + `skip_serializing_if` 让老配置仍能读、新配置不多出空字段。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_save_path: Option<String>,
    /// 轮盘开关快捷键（ui-polish-batch15 2.1）；缺省 = Mod+Shift+Space。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub roulette_hotkey: Option<String>,
    /// 轮盘默认形态（ui-polish-batch15 2.1）：hub 圆心 / disk 整盘。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub roulette_form: Option<String>,
    /// 轮盘圆心位置（ui-polish-batch15 2.1）：中键拖动后的落点，重载后保持。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub roulette_position: Option<RoulettePosition>,
    /// 提示信息显示时长（秒，ui-polish-batch15 4.1）：0.1–10，最多 1 位小数。
    /// 缺省 = None，消费端按 3 秒处理。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notice_duration: Option<f64>,
    /// 标题逐级字体（C1 / #853）：键 h1..h6，值 = CSS font-family 列表。
    /// 缺省 = None，消费端回落到 `--type-font-sans`（#854 应用）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub heading_fonts: Option<HeadingFonts>,
    /// 正文字体（C1 / #1848）：原始字体族名，未配置回落 `--type-font-sans`。
    /// 与标题字体互不覆盖；非法值由 `validate_config` 复用 `check_font_family` 拦下。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body_font: Option<String>,
    /// 左边栏固定隐藏（C3 / D14）：隐藏后箭头热区一并收起，滑入不唤出。
    /// `default` + `skip_serializing_if` 让老配置仍能读、新配置不多出空字段。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rail_pin_hidden: Option<bool>,
    /// 搜索浮窗悬停预览（D7 / #1852）：默认关；开启后仅结果行左半唤出全文预览卡。
    /// `default` + `skip_serializing_if` 让老配置仍能读、新配置不多出空字段。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub search_hover_preview: Option<bool>,
    /// 文档属性面板（doc-property-panel P-2）：显示样式 / 预览编辑默认档 / 新建默认显隐。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub property_bar: Option<PropertyBar>,
    /// 搜索浮窗（#981 / S-1）：默认位置。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub search_panel: Option<SearchPanel>,
    /// 属性模板（doc-property-panel P-7）：内置三套 + 用户自定义。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prop_templates: Option<Vec<PropTemplate>>,
    /// 字段别称映射（doc-property-panel P-6 / #1024）：键名 → 八类类型。
    /// 缺省 = None，解析时回落内置 `BUILTIN_ALIAS_MAP`（ALIAS/CANON_TYPE）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prop_alias_map: Option<HashMap<String, String>>,
    /// 文档属性面板形态偏好（document-properties-inline 2.1）：A / B。
    /// 缺省 = None，消费端按未手动选择处理（窄窗自动胶囊）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc_property_variant: Option<String>,
    /// 窗格预设·熟练模式（pane-presets-v1 / G-9）：simple / standard / hardcore。
    /// Default 给 Some（而非 None）：known_config_keys 从 default 序列化派生，
    /// skip_serializing_if + None 会把键藏出 patch 白名单（#1611 实测）。
    /// 反序列化仍走字段级 default（None）→ 老配置缺键不受影响。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pane_mode: Option<String>,
    /// 窗格预设·关爱界面（pane-presets-v1 / CF-8）：small / medium / large / xlarge。
    /// Default 给 Some（理由同 pane_mode）；反序列化缺键仍回落 medium。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pane_scale: Option<String>,
    /// 媒体表面主题（media-player-theme-switch / #1973）：dark（固定暗色，缺省）/
    /// follow（跟随应用主题）。缺省 None 的语义 = dark（前端归一化）。
    /// `default` + `skip_serializing_if` 让老配置仍能读、新配置不多出空字段；
    /// 补丁白名单由 `nested_defaults()` 显式登记（与 bodyFont 同一处理）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_theme: Option<String>,
    /// 大纲面板宽度（editor-surface-batch28 / B.1）：未拖拽态初值，范围 160–600。
    /// 缺省 None 的语义 = 240（`OUTLINE_DEFAULT_W`），老配置行为不变。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outline_w: Option<f64>,
    /// 大纲面板高度上限（editor-surface-batch28 / B.1）：面板高度 =
    /// min(内容高, 本上限, 窗格可用高)，范围 120–1200。
    /// 缺省 None 的语义 = 420（design-system:§3 的既有 420 档）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outline_max_h: Option<f64>,
    /// 搜索浮窗宽度（editor-surface-batch28 / C.1）：placement 为 null（默认态）
    /// 时的宽度初值，范围 280–900，仍受 min(本值, 可用宽) 钳制。
    /// 缺省 None 的语义 = 300（现状 CSS `min(300px, …)` 的 300）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub search_float_w: Option<f64>,
    /// presentation profile 选择层（surface-profiles-batch / SP-2）：当前生效的
    /// profile id。缺省 `"default"` = 无 profile，默认面原样生效。非 `default` 时
    /// 该 profile 的局部覆盖层按各面既有 `merge` 策略并入有效集合。
    /// `default` + `skip_serializing_if` 让老配置仍能读、新配置不多出空字段。
    #[serde(
        default = "default_active_profile_id",
        skip_serializing_if = "Option::is_none"
    )]
    pub active_profile_id: Option<String>,
    /// 当前激活的主题包 id（theme-activation-model §3.1）：`null` / 空串 =
    /// 未选择任何主题包，回落内置基底主题。未知 id 由主题合成层回落基底 + 告警，
    /// 不在此报错（`validate_config` 只挡空白串）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_theme_id: Option<String>,
    /// 节日主题自动切换开关（content-pack-festival-themes / D4）：缺省 `None` = 开
    /// （向后兼容）。`Some(false)` = 关闭，节日自动停用，以 `activeThemeId` 为准。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub festival_theme_enabled: Option<bool>,
    /// 节日主题手动覆盖（D4）：缺省 `None` = 无覆盖。非空时优先于节日自动与
    /// `activeThemeId`（用户显式钉住主题）。未知 id 由主题合成层回落 + 告警，
    /// 不在此报错（与 `activeThemeId` 同构）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub festival_manual_theme_id: Option<String>,
    /// 灯宠显示开关（lamp-pet / D6）：缺省 `None` = 开（向后兼容）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lamp_pet_enabled: Option<bool>,
    /// 插件沙箱原型开关（plugin-sandbox-prototype / 票 1）：缺省 `None` = 关
    /// （原型非生产，默认关闭、可切换；开才创建独立 webview）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin_sandbox_enabled: Option<bool>,
    /// 灯宠动画开关（lamp-pet / D6）：缺省 `None` = 开。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lamp_pet_motion_enabled: Option<bool>,
    /// 灯宠音效开关（lamp-pet / D6）：缺省 `None` = 关（音效素材未交付）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lamp_pet_sound_enabled: Option<bool>,
    /// 灯宠皮肤 id（lamp-pet / D6）：缺省 `None` = 内置素盏。未知 id 由素材
    /// 选择回落内置 + 告警，不在此报错（与 `activeThemeId` 同构）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lamp_pet_skin_id: Option<String>,
    /// 灯宠成长值（lamp-pet / D6）：派生状态，落 state 层，不进 user 层、
    /// 不归 patch 管（与 recentFiles 同构）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lamp_pet_growth: Option<u32>,
    /// 浏览器页签休眠阈值（browser-batch3-resources BR-12）。
    /// 缺省 None = 30 分钟暂停媒体 / 24 小时销毁重建（browser_cmd 消费端回落）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub browser_sleep: Option<BrowserSleepSettings>,
    /// 浏览器链接路由策略（browser-batch5-navigation BR-16）。
    /// 缺省 None = new-tab（新页签打开，browser_cmd 消费端回落）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub browser_link_routing: Option<BrowserLinkRoutingSettings>,
    /// 浏览器默认主页（browser-batch7-startpage BR-21）。
    /// 缺省 None = 新建页签显示应用初始页；设为合法 URL 则新建直达。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub browser_home: Option<String>,
}

fn default_active_profile_id() -> Option<String> {
    Some("default".into())
}

/// 浏览器页签休眠阈值。字段均可选，消费端对 None 回落默认值。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSleepSettings {
    /// 隐藏超过该分钟数注入 JS 暂停页内媒体/动画。缺省 30。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suspend_after_minutes: Option<u32>,
    /// 隐藏超过该小时数销毁子 webview（切回时重建）。缺省 24。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub destroy_after_hours: Option<u32>,
}

/// 浏览器链接路由策略。字段可选，消费端对 None 回落默认 new-tab。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BrowserLinkRoutingSettings {
    /// "current-tab"（当前页签导航）| "new-tab"（新浏览器页签打开）。缺省 new-tab。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub policy: Option<String>,
}

/// 扩展包启用态（extension-package-v2 D5）：settings 优先于旧 `.disabled` 标记。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct ExtensionState {
    #[serde(default = "default_enabled")]
    pub enabled: bool,
}

fn default_enabled() -> bool {
    true
}

/// 文档属性面板配置（doc-property-panel P-2）。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PropertyBar {
    /// list = A 一行条，dual = B 精排双列。
    pub display_style: Option<String>,
    pub display_default: Option<PropertyBarDefault>,
    pub new_doc_visible: Option<bool>,
}

/// 预览 / 编辑各自的默认显示档：show / collapse / hide。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PropertyBarDefault {
    pub preview: Option<String>,
    pub edit: Option<String>,
}

/// 搜索浮窗配置（#981 / S-1）：默认停靠位置。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SearchPanel {
    /// left / center / right；非法值由校验拦下。
    pub default_pos: Option<String>,
}

/// 属性模板（doc-property-panel P-7）：名称 + 字段集。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PropTemplate {
    pub name: Option<String>,
    pub fields: Option<Vec<PropTemplateField>>,
}

/// 属性模板字段：键名 + 类型 + 可选预设值。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PropTemplateField {
    pub key: Option<String>,
    #[serde(rename = "type")]
    pub field_type: Option<String>,
    pub value: Option<Value>,
}

/// 轮盘位置（ui-polish-batch15 2.1）：中键拖动后的圆心坐标（屏内像素）。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RoulettePosition {
    pub x: f64,
    pub y: f64,
}

/// AI 视图改写规格：布局 / 密度 / 卡片高度 / 区块颜色 / 图标标签 / 预览开关 /
/// 面板宽窄 / 网格排布与分组 / 未读 / 主题分组 / 置顶段缩放。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiViewSpec {
    pub rail_layout: Option<String>,
    pub rail_density: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rail_card_height: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub block_colors: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview_enabled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rail_pinned_width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grid_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grid_grouping: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grid_sort: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unread_only: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme_groups: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pinned_and_recent_only: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pinned_segment_scale: Option<f64>,
}

/// 悬浮预览窗开关：阅读空间悬停 / 网格触发方式 / 总开关。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PreviewSettings {
    pub rail_hover: Option<bool>,
    /// hover / click / off；非法值由校验拦下。
    pub grid_mode: Option<String>,
    pub enabled: Option<bool>,
}

/// 阅读空间栏视图规格：布局（堆叠/标签）、密度（紧凑/舒适/卡片）与卡片高度。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RailViewSpec {
    pub layout: Option<String>,
    pub density: Option<String>,
    /// 卡片档高度 88–160；旧配置无此字段仍可加载（default + skip）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub card_height: Option<f64>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RecentFile {
    pub path: String,
    pub title: String,
    pub opened_at: String,
    /// 打开时截下的正文开头；门户卡片用它显示真摘要。
    /// `default` + `skip_serializing_if` 保证老配置文件仍能读、新文件不多出空字段。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub excerpt: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ScrollPosition {
    pub scroll_pos: f64,
    pub content_height: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MediaPlaylistEntry {
    pub path: String,
    pub name: String,
    /// video / audio / subtitle（与 `list_media_in_dir` 返回的 kind 一致）。
    pub kind: String,
    /// 字幕目标stem；非字幕条目为空。
    #[serde(default)]
    pub target: String,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            browser_sleep: None,
            browser_link_routing: None,
            browser_home: None,
            font_size: Some(17.0),
            heading_colors: None,
            reader_font_size: Some(17.0),
            reader_width: Some(1080.0),
            reader_skin: Some("paper".into()),
            ollama_endpoint: Some("http://localhost:11434".into()),
            openai_endpoint: Some("https://api.openai.com".into()),
            openai_model: Some("gpt-4o-mini".into()),
            openai_api_key: None,
            translation_provider: Some("ollama".into()),
            source_lang: Some("en".into()),
            target_lang: Some("zh-CN".into()),
            theme: Some("system".into()),
            ai_confirm_density: Some("session-silent".into()),
            icon_label: Some("text".into()),
            pane_layout: None,
            rail_view_spec: None,
            preview_settings: None,
            ai_view_spec: None,
            roulette_sectors: None,
            html_toolbar_items: None,
            default_save_path: None,
            roulette_hotkey: None,
            roulette_form: None,
            roulette_position: None,
            notice_duration: None,
            heading_fonts: None,
            body_font: None,
            rail_pin_hidden: None,
            search_hover_preview: None,
            property_bar: None,
            search_panel: None,
            prop_templates: None,
            prop_alias_map: None,
            doc_property_variant: None,
            // #1611：patch_config 可写键集派生自 default 序列化，None 会被
            // skip_serializing_if 跳出白名单，故预设键的 default 给 Some。
            pane_mode: Some("standard".into()),
            pane_scale: Some("medium".into()),
            media_theme: None,
            outline_w: None,
            outline_max_h: None,
            search_float_w: None,
            active_profile_id: default_active_profile_id(),
            active_theme_id: None,
            festival_theme_enabled: None,
            festival_manual_theme_id: None,
            lamp_pet_enabled: None,
            plugin_sandbox_enabled: None,
            lamp_pet_motion_enabled: None,
            lamp_pet_sound_enabled: None,
            lamp_pet_skin_id: None,
            lamp_pet_growth: None,
            sidebar_left_visible: Some(true),
            sidebar_right_visible: Some(false),
            sidebar_left_width: Some(220.0),
            sidebar_right_width: Some(320.0),
            horizontal_split_ratio: Some(0.5),
            vertical_split_ratio: Some(0.5),
            recent_files: Some(Vec::new()),
            scroll_positions: Some(HashMap::new()),
            embed_scroll_positions: Some(HashMap::new()),
            media_playlists: Some(HashMap::new()),
            capabilities: Some(HashMap::new()),
            extensions: HashMap::new(),
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct HeadingColors {
    pub h1: Option<String>,
    pub h2: Option<String>,
    pub h3: Option<String>,
    pub h4: Option<String>,
    pub h5: Option<String>,
    pub h6: Option<String>,
}

/// 标题逐级字体（C1 / #853）：H1–H6 各一个 CSS font-family 列表，缺省回落默认栈。
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HeadingFonts {
    pub h1: Option<String>,
    pub h2: Option<String>,
    pub h3: Option<String>,
    pub h4: Option<String>,
    pub h5: Option<String>,
    pub h6: Option<String>,
}

// ── 目录布局（design §D1）─────────────────────────────────────

const DEFAULTS_FILE: &str = "settings.json";
const USER_FILE: &str = "settings.json";
const STATE_FILE: &str = "state.json";
const LEGACY_FILE: &str = "app_config.json";
const SNAPSHOT_PREFIX: &str = "settings-";
/// 数据源配置快照前缀（data-sources-local-index D1）：与 `settings-` /
/// `migration-` 分列，写前快照 `sources.json` 用。
pub(crate) const SOURCE_SNAPSHOT_PREFIX: &str = "sources-";
const SNAPSHOT_LIMIT: usize = 10;

// ── 迁移快照（MIG-3，事务级全环境快照）────────────────────────
/// 迁移快照命名空间前缀：`snapshots/migration-<RFC3339>[-<reason>]/`。
/// 与既有单文件 `settings-*.json` 分列，且不被自动 prune。
const MIGRATION_SNAPSHOT_PREFIX: &str = "migration-";
const MIGRATION_SNAPSHOT_MANIFEST: &str = "manifest.json";
const MIGRATION_SNAPSHOT_SCHEMA_VERSION: u32 = 1;
/// 迁移快照 `reason` 允许的字符（防路径穿越与空格）。
fn is_safe_migration_reason(reason: &str) -> bool {
    !reason.is_empty()
        && reason
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn defaults_path(base: &Path) -> PathBuf {
    base.join("defaults").join(DEFAULTS_FILE)
}

pub(crate) fn user_path(base: &Path) -> PathBuf {
    base.join("user").join(USER_FILE)
}

fn state_path(base: &Path) -> PathBuf {
    base.join("state").join(STATE_FILE)
}

pub(crate) fn snapshots_dir(base: &Path) -> PathBuf {
    base.join("snapshots")
}

/// 快照目录名安全字符白名单（供联合快照 / 迁移快照复用）：只接受字母数字与
/// `.` `_` `-`，拒绝路径穿越与其他分隔符。
pub(crate) fn is_safe_snapshot_dir_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// 旧版单文件配置（分层改造前的 `app_config.json`）。
fn legacy_path(base: &Path) -> PathBuf {
    base.join(LEGACY_FILE)
}

// ── 存储分层（design §D2 / #2765）─────────────────────────────
//
// 可重建的**派生索引**与不可重建的**用户状态**分目录分文件：
//   - 派生索引（可清可重建）：`index/`，未来放 `index.sqlite`（wave 2 落地）。
//   - 用户状态（不可重建）：`user-state/`，放建议 / 证据卡（wave 2 落地）。
//   - 数据源配置（不可重建）：`user/sources.json`，与用户设置同层但独立文件。
//
// 「清数据」入口按作用域分别确认；清派生索引绝不触碰用户状态与数据源配置。
// wave 1 只落边界与入口，`index/` 与 `user-state/` 可能尚不存在——清理对缺失
// 目录是 no-op-safe（不报错、不误删）。

/// 派生索引目录名（可重建）。
const DERIVED_INDEX_DIR: &str = "index";
/// 用户状态目录名（建议 / 证据卡，不可重建）。
const USER_STATE_DIR: &str = "user-state";
/// 数据源配置文件名（不可重建，与用户设置同层）。
const SOURCE_CONFIG_FILE: &str = "sources.json";

/// 派生索引目录（可重建）。
pub(crate) fn derived_index_dir(base: &Path) -> PathBuf {
    base.join(DERIVED_INDEX_DIR)
}

/// 用户状态目录（建议 / 证据卡，不可重建）。
pub(crate) fn user_state_dir(base: &Path) -> PathBuf {
    base.join(USER_STATE_DIR)
}

/// 数据源配置文件（不可重建）。
pub(crate) fn source_config_path(base: &Path) -> PathBuf {
    base.join("user").join(SOURCE_CONFIG_FILE)
}

/// 清数据作用域（design §D2）：三作用域分别确认，互不牵连。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClearDataScope {
    /// 派生索引（可重建）——清掉后下次索引重建即可恢复。
    DerivedIndex,
    /// 用户状态（建议 / 证据卡，不可重建）。
    UserState,
    /// 数据源配置（不可重建）。
    SourceConfig,
}

impl ClearDataScope {
    /// 解析前端传入的作用域标识（camelCase）。
    fn parse(scope: &str) -> Result<Self, AppError> {
        match scope {
            "derivedIndex" => Ok(ClearDataScope::DerivedIndex),
            "userState" => Ok(ClearDataScope::UserState),
            "sourceConfig" => Ok(ClearDataScope::SourceConfig),
            other => Err(AppError::Validation {
                context: "clear_data".into(),
                message: format!("未知的清数据作用域: {other}"),
            }),
        }
    }
}

/// 清数据结果：被清掉的文件 / 目录数（缺失即 0，no-op-safe）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClearDataResult {
    pub scope: String,
    /// 实际删除的条目数（目录算 1，文件算 1）。
    pub removed: u32,
}

/// 按作用域清数据（design §D2 / #2765）。
///
/// 三作用域互不牵连：清 `DerivedIndex` 只删 `index/`，绝不触碰 `user-state/`
/// 与 `user/sources.json`；清 `UserState` 只删 `user-state/`；清 `SourceConfig`
/// 只删 `user/sources.json`。目录缺失时 no-op（`removed = 0`）。
pub fn clear_data_at(base: &Path, scope: &str) -> Result<ClearDataResult, AppError> {
    let scope = ClearDataScope::parse(scope)?;
    let (removed, scope_name) = match scope {
        ClearDataScope::DerivedIndex => (
            remove_path_if_exists(&derived_index_dir(base))?,
            "derivedIndex",
        ),
        ClearDataScope::UserState => (remove_path_if_exists(&user_state_dir(base))?, "userState"),
        ClearDataScope::SourceConfig => (
            remove_path_if_exists(&source_config_path(base))?,
            "sourceConfig",
        ),
    };
    Ok(ClearDataResult {
        scope: scope_name.into(),
        removed,
    })
}

/// 删除路径（文件或目录），不存在时返回 0（no-op-safe）。
fn remove_path_if_exists(path: &Path) -> Result<u32, AppError> {
    match std::fs::symlink_metadata(path) {
        Ok(meta) => {
            if meta.is_dir() {
                std::fs::remove_dir_all(path).map_err(|e| AppError::Io {
                    context: format!("clear {}", path.display()),
                    source: e,
                })?;
            } else {
                std::fs::remove_file(path).map_err(|e| AppError::Io {
                    context: format!("clear {}", path.display()),
                    source: e,
                })?;
            }
            Ok(1)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(0),
        Err(e) => Err(AppError::Io {
            context: format!("stat {}", path.display()),
            source: e,
        }),
    }
}

// ── 原子写（design §D2）───────────────────────────────────────

pub(crate) fn io_err(context: &str, source: std::io::Error) -> AppError {
    AppError::Io {
        context: context.into(),
        source,
    }
}

pub(crate) fn json_err(context: &str, source: serde_json::Error) -> AppError {
    AppError::Serialization {
        context: context.into(),
        source,
    }
}

/// 同目录临时文件 → fsync → rename。任一步失败都删除临时文件并返回错误，
/// 目标文件保持写入前的字节不变（rename 是原子替换）。
pub(crate) fn atomic_write(path: &Path, data: &[u8]) -> Result<(), AppError> {
    let dir = path
        .parent()
        .ok_or_else(|| io_err("atomic write", std::io::Error::other("path has no parent")))?;
    std::fs::create_dir_all(dir).map_err(|e| io_err("create config dir", e))?;

    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "config".into());
    let tmp = dir.join(format!(".{file_name}.tmp-{}-{nanos}", std::process::id()));

    let result = (|| -> std::io::Result<()> {
        let mut file = std::fs::File::create(&tmp)?;
        file.write_all(data)?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&tmp, path)
    })();

    if let Err(e) = result {
        let _ = std::fs::remove_file(&tmp);
        return Err(io_err("atomic write", e));
    }
    Ok(())
}

// ── 合并（design §D2）────────────────────────────────────────

pub(crate) fn merge_json(defaults: &Value, user: &Value) -> Value {
    match (defaults, user) {
        (Value::Object(base), Value::Object(over)) => {
            let mut merged = base.clone();
            for (key, value) in over {
                let next = match merged.get(key) {
                    Some(existing) => merge_json(existing, value),
                    None => value.clone(),
                };
                merged.insert(key.clone(), next);
            }
            Value::Object(merged)
        }
        (base, Value::Null) => base.clone(),
        (_, over) => over.clone(),
    }
}

fn read_json(path: &Path) -> Result<Option<Value>, AppError> {
    match std::fs::read_to_string(path) {
        Ok(data) => serde_json::from_str(&data)
            .map(Some)
            .map_err(|e| json_err(&format!("parse {}", path.display()), e)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(io_err(&format!("read {}", path.display()), e)),
    }
}

/// 损坏的文件改名留档后按缺失处理，避免一次手滑就让应用起不来。
pub(crate) fn read_json_or_quarantine(path: &Path) -> Option<Value> {
    match read_json(path) {
        Ok(value) => value,
        Err(e) => {
            warn!(error = %e, path = %path.display(), "配置文件无法解析，已改名留档");
            let _ = std::fs::rename(path, path.with_extension("json.bak"));
            None
        }
    }
}

fn ensure_defaults(base: &Path) -> Result<(), AppError> {
    let path = defaults_path(base);
    if path.exists() {
        return Ok(());
    }
    let data = serde_json::to_vec_pretty(&settings_value(&AppConfig::default())?)
        .map_err(|e| json_err("defaults", e))?;
    atomic_write(&path, &data)
}

/// 设置字段（不含派生状态），用于写入 user 层与快照。
fn settings_value(config: &AppConfig) -> Result<Value, AppError> {
    let mut value = serde_json::to_value(config).map_err(|e| json_err("config", e))?;
    if let Value::Object(map) = &mut value {
        map.remove("recentFiles");
        map.remove("scrollPositions");
        map.remove("embedScrollPositions");
        map.remove("mediaPlaylists");
        map.remove("lampPetGrowth");
    }
    Ok(value)
}

fn state_value(config: &AppConfig) -> Result<Value, AppError> {
    let recent_files = serde_json::to_value(config.recent_files.clone().unwrap_or_default())
        .map_err(|e| json_err("recentFiles", e))?;
    let scroll_positions =
        serde_json::to_value(config.scroll_positions.clone().unwrap_or_default())
            .map_err(|e| json_err("scrollPositions", e))?;
    let embed_scroll_positions =
        serde_json::to_value(config.embed_scroll_positions.clone().unwrap_or_default())
            .map_err(|e| json_err("embedScrollPositions", e))?;
    let media_playlists = serde_json::to_value(config.media_playlists.clone().unwrap_or_default())
        .map_err(|e| json_err("mediaPlaylists", e))?;
    let lamp_pet_growth = serde_json::to_value(config.lamp_pet_growth.unwrap_or_default())
        .map_err(|e| json_err("lampPetGrowth", e))?;
    Ok(serde_json::json!({
        "recentFiles": recent_files,
        "scrollPositions": scroll_positions,
        "embedScrollPositions": embed_scroll_positions,
        "mediaPlaylists": media_playlists,
        "lampPetGrowth": lamp_pet_growth,
    }))
}

fn effective_config(
    defaults: Value,
    user: Option<Value>,
    state: Option<Value>,
) -> Result<AppConfig, AppError> {
    let mut merged = merge_json(&defaults, user.as_ref().unwrap_or(&Value::Null));
    if let (Value::Object(map), Some(Value::Object(state))) = (&mut merged, state) {
        for key in [
            "recentFiles",
            "scrollPositions",
            "embedScrollPositions",
            "mediaPlaylists",
            "lampPetGrowth",
        ] {
            if let Some(value) = state.get(key) {
                map.insert(key.to_string(), value.clone());
            }
        }
    }
    serde_json::from_value(merged).map_err(|e| json_err("effective config", e))
}

/// 旧 `app_config.json` 拆成 user + state。旧文件保留不动，靠 user 层是否
/// 存在判断是否需要迁移，因此重复调用天然幂等。
fn migrate_legacy(base: &Path) -> Result<bool, AppError> {
    let legacy = legacy_path(base);
    if user_path(base).exists() || !legacy.exists() {
        return Ok(false);
    }
    let Some(raw) = read_json_or_quarantine(&legacy) else {
        return Ok(false);
    };
    let config: AppConfig =
        serde_json::from_value(raw).map_err(|e| json_err("legacy config", e))?;
    let user = serde_json::to_vec_pretty(&settings_value(&config)?)
        .map_err(|e| json_err("legacy settings", e))?;
    let state = serde_json::to_vec_pretty(&state_value(&config)?)
        .map_err(|e| json_err("legacy state", e))?;
    atomic_write(&user_path(base), &user)?;
    atomic_write(&state_path(base), &state)?;
    info!(from = %legacy.display(), "旧配置已拆分为 user/state 两层");
    Ok(true)
}

// ── 校验（design §D5）────────────────────────────────────────

/// 横向工具条合法动作 id（与 `resources/html-toolbar.default.json` 唯一默认源对账，
/// 由 surfaces.rs 测试锁定两处一致）。
pub(crate) const HTML_TOOLBAR_ALLOWED_IDS: [&str; 12] = [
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

fn check_range(field: &str, value: Option<f64>, min: f64, max: f64) -> Result<(), AppError> {
    match value {
        Some(v) if !(min..=max).contains(&v) => Err(AppError::Validation {
            context: field.into(),
            message: format!("{v} 超出范围 {min}–{max}"),
        }),
        _ => Ok(()),
    }
}

fn check_enum(field: &str, value: Option<&str>, allowed: &[&str]) -> Result<(), AppError> {
    match value {
        Some(v) if !allowed.contains(&v) => Err(AppError::Validation {
            context: field.into(),
            message: format!("{v} 不属于 {}", allowed.join("|")),
        }),
        _ => Ok(()),
    }
}

/// 提示时长（ui-polish-batch15 4.1）：有限数、0.1–10、最多 1 位小数。
fn check_notice_duration(value: Option<f64>) -> Result<(), AppError> {
    let Some(v) = value else { return Ok(()) };
    if !v.is_finite() {
        return Err(AppError::Validation {
            context: "noticeDuration".into(),
            message: "必须是有限数值".into(),
        });
    }
    if !(0.1..=10.0).contains(&v) {
        return Err(AppError::Validation {
            context: "noticeDuration".into(),
            message: format!("{v} 超出范围 0.1–10"),
        });
    }
    if (v * 10.0 - (v * 10.0).round()).abs() > 1e-9 {
        return Err(AppError::Validation {
            context: "noticeDuration".into(),
            message: format!("{v} 最多 1 位小数"),
        });
    }
    Ok(())
}

/// 字体族（C1 / #853）：非空、无控制字符、无 CSS 结构字符、长度受限。
/// 系统可用性无法在同步校验里真判（枚举需起子进程），由设置面板的枚举列表保证。
fn check_font_family(field: &str, value: &str) -> Result<(), AppError> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation {
            context: field.into(),
            message: "字体族不能为空".into(),
        });
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err(AppError::Validation {
            context: field.into(),
            message: "字体族不能包含控制字符".into(),
        });
    }
    if trimmed.chars().count() > 300 {
        return Err(AppError::Validation {
            context: field.into(),
            message: "字体族过长（上限 300 字符）".into(),
        });
    }
    if trimmed.contains(['{', '}', '<', '>', '\\', '`']) {
        return Err(AppError::Validation {
            context: field.into(),
            message: "字体族含非法字符".into(),
        });
    }
    Ok(())
}

fn check_heading_fonts(fonts: &Option<HeadingFonts>) -> Result<(), AppError> {
    let Some(fonts) = fonts else { return Ok(()) };
    for (level, value) in [
        ("h1", &fonts.h1),
        ("h2", &fonts.h2),
        ("h3", &fonts.h3),
        ("h4", &fonts.h4),
        ("h5", &fonts.h5),
        ("h6", &fonts.h6),
    ] {
        if let Some(v) = value {
            check_font_family(&format!("headingFonts.{level}"), v)?;
        }
    }
    Ok(())
}

pub fn validate_config(config: &AppConfig) -> Result<(), AppError> {
    check_range("fontSize", config.font_size, 8.0, 96.0)?;
    check_range("readerFontSize", config.reader_font_size, 8.0, 96.0)?;
    check_range("readerWidth", config.reader_width, 480.0, 4096.0)?;
    check_range("sidebarLeftWidth", config.sidebar_left_width, 0.0, 800.0)?;
    check_range("sidebarRightWidth", config.sidebar_right_width, 0.0, 800.0)?;
    check_range(
        "horizontalSplitRatio",
        config.horizontal_split_ratio,
        0.0,
        1.0,
    )?;
    check_range("verticalSplitRatio", config.vertical_split_ratio, 0.0, 1.0)?;
    check_enum(
        "theme",
        config.theme.as_deref(),
        &["light", "dark", "warm", "system"],
    )?;
    check_enum(
        "aiConfirmDensity",
        config.ai_confirm_density.as_deref(),
        &["always", "session-silent", "never"],
    )?;
    check_enum(
        "iconLabel",
        config.icon_label.as_deref(),
        &["auto", "text", "icon"],
    )?;
    check_enum(
        "readerSkin",
        config.reader_skin.as_deref(),
        // plain 为历史值：继续接受，保证老配置可读；新 UI 不提供该选项。
        &["paper", "indigo", "moss", "clay", "plain"],
    )?;
    check_enum(
        "paneMode",
        config.pane_mode.as_deref(),
        &["simple", "standard", "hardcore"],
    )?;
    check_enum(
        "paneScale",
        config.pane_scale.as_deref(),
        &["small", "medium", "large", "xlarge"],
    )?;
    check_enum(
        "mediaTheme",
        config.media_theme.as_deref(),
        &["dark", "follow"],
    )?;
    check_range("outlineW", config.outline_w, 160.0, 600.0)?;
    check_range("outlineMaxH", config.outline_max_h, 120.0, 1200.0)?;
    check_range("searchFloatW", config.search_float_w, 280.0, 900.0)?;
    if let Some(sleep) = &config.browser_sleep {
        if let Some(mins) = sleep.suspend_after_minutes {
            if mins == 0 {
                return Err(AppError::Validation {
                    context: "browserSleep.suspendAfterMinutes".into(),
                    message: "休眠暂停阈值须为正整数（分钟）".into(),
                });
            }
        }
        if let Some(hours) = sleep.destroy_after_hours {
            if hours == 0 {
                return Err(AppError::Validation {
                    context: "browserSleep.destroyAfterHours".into(),
                    message: "休眠销毁阈值须为正整数（小时）".into(),
                });
            }
        }
        // A < B 关系（换算到分钟）：暂停阈值必须早于销毁阈值，否则销毁永不生效。
        let suspend = sleep.suspend_after_minutes.unwrap_or(30);
        let destroy = sleep.destroy_after_hours.unwrap_or(24);
        if suspend as u64 >= destroy as u64 * 60 {
            return Err(AppError::Validation {
                context: "browserSleep".into(),
                message: format!("休眠暂停阈值（{suspend} 分）须早于销毁阈值（{destroy} 时）"),
            });
        }
    }
    // browserHome（BR-21）：None/空 = 初始页；非空必须是合法 http(s) URL。
    if let Some(home) = &config.browser_home {
        let trimmed = home.trim();
        if !trimmed.is_empty()
            && (url::Url::parse(trimmed).is_err()
                || !matches!(
                    url::Url::parse(trimmed).map(|u| u.scheme().to_string()),
                    Ok(ref sc) if sc == "http" || sc == "https"
                ))
        {
            return Err(AppError::Validation {
                context: "browserHome".into(),
                message: format!("默认主页须为合法 http(s) URL，得到 {trimmed}"),
            });
        }
    }
    if let Some(routing) = &config.browser_link_routing {
        if let Some(policy) = &routing.policy {
            if policy != "current-tab" && policy != "new-tab" {
                return Err(AppError::Validation {
                    context: "browserLinkRouting.policy".into(),
                    message: format!("链接路由策略仅接受 current-tab / new-tab，得到 {policy}"),
                });
            }
        }
    }
    if let Some(spec) = &config.rail_view_spec {
        check_enum(
            "railViewSpec.layout",
            spec.layout.as_deref(),
            &["stacked", "tabs"],
        )?;
        check_enum(
            "railViewSpec.density",
            spec.density.as_deref(),
            &["compact", "comfortable", "card"],
        )?;
        check_range("railViewSpec.cardHeight", spec.card_height, 88.0, 160.0)?;
    }
    if let Some(preview) = &config.preview_settings {
        check_enum(
            "previewSettings.gridMode",
            preview.grid_mode.as_deref(),
            &["hover", "click", "off"],
        )?;
    }
    if let Some(spec) = &config.ai_view_spec {
        check_enum(
            "aiViewSpec.railLayout",
            spec.rail_layout.as_deref(),
            &["stacked", "tabs"],
        )?;
        check_enum(
            "aiViewSpec.railDensity",
            spec.rail_density.as_deref(),
            &["compact", "comfortable", "card"],
        )?;
        check_enum(
            "aiViewSpec.iconLabel",
            spec.icon_label.as_deref(),
            &["auto", "text", "icon"],
        )?;
        check_enum(
            "aiViewSpec.gridMode",
            spec.grid_mode.as_deref(),
            &["grid", "list"],
        )?;
        check_enum(
            "aiViewSpec.gridGrouping",
            spec.grid_grouping.as_deref(),
            &["time", "none", "type"],
        )?;
        check_enum(
            "aiViewSpec.gridSort",
            spec.grid_sort.as_deref(),
            &["recent", "name", "type"],
        )?;
        check_range(
            "aiViewSpec.railCardHeight",
            spec.rail_card_height,
            88.0,
            160.0,
        )?;
        check_range(
            "aiViewSpec.railPinnedWidth",
            spec.rail_pinned_width,
            200.0,
            360.0,
        )?;
        check_range(
            "aiViewSpec.pinnedSegmentScale",
            spec.pinned_segment_scale,
            1.0,
            1.5,
        )?;
    }
    if let Some(sectors) = &config.roulette_sectors {
        const ALLOWED: [&str; 8] = [
            "smart", "convert", "align", "columns", "history", "clear", "format", "color",
        ];
        if sectors.is_empty() || sectors.len() > ALLOWED.len() {
            return Err(AppError::Validation {
                context: "rouletteSectors".into(),
                message: "长度须在 1..=8".into(),
            });
        }
        let mut seen = std::collections::HashSet::new();
        for id in sectors {
            if !ALLOWED.contains(&id.as_str()) {
                return Err(AppError::Validation {
                    context: "rouletteSectors".into(),
                    message: format!("未知扇区: {id}"),
                });
            }
            if !seen.insert(id.as_str()) {
                return Err(AppError::Validation {
                    context: "rouletteSectors".into(),
                    message: format!("重复扇区: {id}"),
                });
            }
        }
    }
    if let Some(form) = &config.roulette_form {
        check_enum("rouletteForm", Some(form.as_str()), &["hub", "disk"])?;
    }
    check_notice_duration(config.notice_duration)?;
    check_heading_fonts(&config.heading_fonts)?;
    if let Some(body) = &config.body_font {
        check_font_family("bodyFont", body)?;
    }
    if let Some(pos) = &config.roulette_position {
        check_range("roulettePosition.x", Some(pos.x), -20000.0, 20000.0)?;
        check_range("roulettePosition.y", Some(pos.y), -20000.0, 20000.0)?;
    }
    if let Some(bar) = &config.property_bar {
        check_enum(
            "propertyBar.displayStyle",
            bar.display_style.as_deref(),
            &["list", "dual"],
        )?;
        if let Some(defaults) = &bar.display_default {
            check_enum(
                "propertyBar.displayDefault.preview",
                defaults.preview.as_deref(),
                &["show", "collapse", "hide"],
            )?;
            check_enum(
                "propertyBar.displayDefault.edit",
                defaults.edit.as_deref(),
                &["show", "collapse", "hide"],
            )?;
        }
    }
    if let Some(variant) = &config.doc_property_variant {
        check_enum("docPropertyVariant", Some(variant.as_str()), &["A", "B"])?;
    }
    if let Some(panel) = &config.search_panel {
        check_enum(
            "searchPanel.defaultPos",
            panel.default_pos.as_deref(),
            &["left", "center", "right"],
        )?;
    }
    if let Some(templates) = &config.prop_templates {
        for template in templates {
            if template.name.as_deref().unwrap_or("").trim().is_empty() {
                return Err(AppError::Validation {
                    context: "propTemplates.name".into(),
                    message: "模板名称不能为空".into(),
                });
            }
            if let Some(fields) = &template.fields {
                for field in fields {
                    let key = field.key.as_deref().unwrap_or("").trim();
                    if key.is_empty() {
                        return Err(AppError::Validation {
                            context: "propTemplates.fields.key".into(),
                            message: "字段名不能为空".into(),
                        });
                    }
                    if key.contains([':', '#', '\r', '\n']) {
                        return Err(AppError::Validation {
                            context: "propTemplates.fields.key".into(),
                            message: "字段名不能包含 : 或 # 等字符".into(),
                        });
                    }
                    if let Some(field_type) = &field.field_type {
                        check_enum(
                            "propTemplates.fields.type",
                            Some(field_type.as_str()),
                            &[
                                "text",
                                "number",
                                "date",
                                "datetime",
                                "tags",
                                "select",
                                "multiselect",
                                "checkbox",
                                "boolean",
                                "url",
                                "file",
                                "phone",
                                "email",
                                "array",
                                "unknown",
                            ],
                        )?;
                    }
                }
            }
        }
    }
    if let Some(map) = &config.prop_alias_map {
        for (key, value) in map {
            let key = key.trim();
            if key.is_empty() {
                return Err(AppError::Validation {
                    context: "propAliasMap".into(),
                    message: "键名不能为空".into(),
                });
            }
            if key.contains([':', '#', '\r', '\n']) {
                return Err(AppError::Validation {
                    context: "propAliasMap".into(),
                    message: "键名不能包含 : 或 # 等字符".into(),
                });
            }
            check_enum(
                "propAliasMap.value",
                Some(value.as_str()),
                &[
                    "text",
                    "number",
                    "date",
                    "datetime",
                    "tags",
                    "select",
                    "multiselect",
                    "checkbox",
                    "boolean",
                    "url",
                    "file",
                    "phone",
                    "email",
                    "array",
                ],
            )?;
        }
    }
    if let Some(id) = &config.active_profile_id {
        if id.trim().is_empty() {
            return Err(AppError::Validation {
                context: "activeProfileId".into(),
                message: "不能为空白".into(),
            });
        }
    }
    if let Some(id) = &config.active_theme_id {
        if id.trim().is_empty() {
            return Err(AppError::Validation {
                context: "activeThemeId".into(),
                message: "不能为空白".into(),
            });
        }
    }
    if let Some(id) = &config.festival_manual_theme_id {
        if id.trim().is_empty() {
            return Err(AppError::Validation {
                context: "festivalManualThemeId".into(),
                message: "不能为空白".into(),
            });
        }
    }
    // 灯宠皮肤 id：非空白即可；未知 id 由素材选择回落内置 + 告警，不在此报错
    // （与 activeThemeId / festivalManualThemeId 同构，设计 D6）。三个开关为
    // Option<bool>，类型已由反序列化把关，无需额外校验。
    if let Some(id) = &config.lamp_pet_skin_id {
        if id.trim().is_empty() {
            return Err(AppError::Validation {
                context: "lampPetSkinId".into(),
                message: "不能为空白".into(),
            });
        }
    }
    if let Some(items) = &config.html_toolbar_items {
        if items.is_empty() || items.len() > HTML_TOOLBAR_ALLOWED_IDS.len() {
            return Err(AppError::Validation {
                context: "htmlToolbarItems".into(),
                message: "长度须在 1..=12".into(),
            });
        }
        let mut seen = std::collections::HashSet::new();
        for id in items {
            if !HTML_TOOLBAR_ALLOWED_IDS.contains(&id.as_str()) {
                return Err(AppError::Validation {
                    context: "htmlToolbarItems".into(),
                    message: format!("未知动作: {id}"),
                });
            }
            if !seen.insert(id.as_str()) {
                return Err(AppError::Validation {
                    context: "htmlToolbarItems".into(),
                    message: format!("重复动作: {id}"),
                });
            }
        }
    }
    Ok(())
}

// ── 快照（design §D4）────────────────────────────────────────

fn snapshot_name() -> String {
    let stamp = chrono::Utc::now()
        .format("%Y-%m-%dT%H-%M-%S-%6fZ")
        .to_string();
    format!("{SNAPSHOT_PREFIX}{stamp}.json")
}

/// 快照文件名只接受 `settings-` 前缀与安全字符，拒绝路径穿越。
fn is_safe_snapshot_name(name: &str) -> bool {
    is_safe_snapshot_prefix_name(name, SNAPSHOT_PREFIX)
}

/// 数据源配置快照名只接受 `sources-` 前缀与安全字符，拒绝路径穿越。
fn is_safe_source_snapshot_name(name: &str) -> bool {
    is_safe_snapshot_prefix_name(name, SOURCE_SNAPSHOT_PREFIX)
}

fn is_safe_snapshot_prefix_name(name: &str, prefix: &str) -> bool {
    name.starts_with(prefix)
        && name.ends_with(".json")
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// 数据源配置快照名（`sources-<RFC3339>.json`），与 `settings-` 分列。
fn source_snapshot_name() -> String {
    let stamp = chrono::Utc::now()
        .format("%Y-%m-%dT%H-%M-%S-%6fZ")
        .to_string();
    format!("{SOURCE_SNAPSHOT_PREFIX}{stamp}.json")
}

/// 把当前 `user/sources.json` 复制进 `snapshots/`（写前快照，D1）。
/// 文件不存在时跳过（首次添加源前无内容可快照）。
pub(crate) fn snapshot_sources(base: &Path) -> Result<(), AppError> {
    let source = source_config_path(base);
    if !source.exists() {
        return Ok(());
    }
    let data = std::fs::read(&source).map_err(|e| io_err("read source config", e))?;
    atomic_write(&snapshots_dir(base).join(source_snapshot_name()), &data)
}

/// 只保留最新 10 份 `sources-` 快照；文件名按时间升序，保留字典序最大的 10 个。
pub(crate) fn prune_source_snapshots(base: &Path) -> Result<(), AppError> {
    let dir = snapshots_dir(base);
    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(io_err("prune source snapshots", e)),
    };
    let mut names = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|e| io_err("prune source snapshots", e))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_safe_source_snapshot_name(&name) && entry.path().is_file() {
            names.push(name);
        }
    }
    if names.len() <= SNAPSHOT_LIMIT {
        return Ok(());
    }
    names.sort();
    for name in &names[..names.len() - SNAPSHOT_LIMIT] {
        std::fs::remove_file(dir.join(name)).map_err(|e| io_err("prune source snapshot", e))?;
    }
    Ok(())
}

/// 把当前 user 层复制进 snapshots/。user 层不存在时跳过。
pub(crate) fn snapshot_user(base: &Path) -> Result<(), AppError> {
    let source = user_path(base);
    if !source.exists() {
        return Ok(());
    }
    let data = std::fs::read(&source).map_err(|e| io_err("read user config", e))?;
    atomic_write(&snapshots_dir(base).join(snapshot_name()), &data)
}

/// 只保留最新 10 份；文件名按时间升序，因此保留字典序最大的 10 个。
fn prune_snapshots(base: &Path) -> Result<(), AppError> {
    let mut names = list_snapshots(base)?;
    if names.len() <= SNAPSHOT_LIMIT {
        return Ok(());
    }
    names.sort();
    let dir = snapshots_dir(base);
    for name in &names[..names.len() - SNAPSHOT_LIMIT] {
        std::fs::remove_file(dir.join(name)).map_err(|e| io_err("prune snapshot", e))?;
    }
    Ok(())
}

/// 快照名列表，按时间升序（最旧在前）。
pub fn list_snapshots(base: &Path) -> Result<Vec<String>, AppError> {
    let dir = snapshots_dir(base);
    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io_err("list snapshots", e)),
    };
    let mut names = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|e| io_err("list snapshots", e))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_safe_snapshot_name(&name)
            && !name.starts_with(SOURCE_SNAPSHOT_PREFIX)
            && entry.path().is_file()
        {
            names.push(name);
        }
    }
    names.sort();
    Ok(names)
}

// ── 迁移快照（MIG-3）──────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MigrationSnapshotManifest {
    schema_version: u32,
    created_at: String,
    reason: Option<String>,
    entries: Vec<MigrationSnapshotEntry>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MigrationSnapshotEntry {
    path: String,
    bytes: u64,
}

/// 迁移快照名只接受 `migration-` 前缀与安全字符，拒绝路径穿越。
fn is_safe_migration_snapshot_name(name: &str) -> bool {
    name.starts_with(MIGRATION_SNAPSHOT_PREFIX)
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// 迁移快照名（目录名）：`migration-<RFC3339>`，reason 非空追加 `-<reason>`。
fn migration_snapshot_name(reason: Option<&str>) -> String {
    let stamp = chrono::Utc::now()
        .format("%Y-%m-%dT%H-%M-%S-%6fZ")
        .to_string();
    match reason {
        Some(r) if !r.is_empty() => format!("{MIGRATION_SNAPSHOT_PREFIX}{stamp}-{r}"),
        _ => format!("{MIGRATION_SNAPSHOT_PREFIX}{stamp}"),
    }
}

/// 迁移快照覆盖范围：`(快照内相对路径, 源路径)`。目录递归复制，文件单拷贝。
fn migration_snapshot_roots(base: &Path) -> Vec<(String, PathBuf)> {
    vec![
        ("user/".into(), base.join("user")),
        ("extensions/".into(), base.join("extensions")),
        ("snippets/".into(), base.join("snippets")),
        ("templates/".into(), base.join("templates")),
        ("theme.toml".into(), base.join("theme.toml")),
    ]
}

/// 递归复制目录进快照，拒绝符号链接；返回 `(相对路径, 字节数)` 清单。
pub(crate) fn copy_dir_into_snapshot(
    src: &Path,
    dst: &Path,
    rel_prefix: &str,
    entries: &mut Vec<MigrationSnapshotEntry>,
) -> Result<(), AppError> {
    std::fs::create_dir_all(dst).map_err(|e| io_err("create snapshot dir", e))?;
    for entry in std::fs::read_dir(src).map_err(|e| io_err("read snapshot source", e))? {
        let entry = entry.map_err(|e| io_err("read snapshot source entry", e))?;
        let file_type = entry.file_type().map_err(|e| io_err("read file type", e))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let target = dst.join(&name);
        let rel = format!("{rel_prefix}{name}");
        if file_type.is_dir() {
            copy_dir_into_snapshot(&entry.path(), &target, &format!("{rel}/"), entries)?;
        } else if file_type.is_file() {
            let data = std::fs::read(entry.path()).map_err(|e| io_err("read snapshot file", e))?;
            atomic_write(&target, &data)?;
            entries.push(MigrationSnapshotEntry {
                path: rel,
                bytes: data.len() as u64,
            });
        } else {
            return Err(AppError::Validation {
                context: "migration snapshot".into(),
                message: format!("快照源含符号链接，已拒绝：{}", entry.path().display()),
            });
        }
    }
    Ok(())
}

/// 事务级全环境快照：把 `user/`、`extensions/`、`theme.toml`、`snippets/`、
/// `templates/` 全量复制进 `snapshots/migration-<RFC3339>[-<reason>]/`，最后写
/// `manifest.json` 作为提交点。复制或写 manifest 任一步失败即删除该命名空间，
/// 不留部分快照（此时用户文件未被改动）。
pub fn create_migration_snapshot_at(base: &Path, reason: Option<&str>) -> Result<String, AppError> {
    if let Some(r) = reason {
        if !is_safe_migration_reason(r) {
            return Err(AppError::Validation {
                context: "migration snapshot".into(),
                message: format!("非法的迁移快照 reason：{r}"),
            });
        }
    }
    let name = migration_snapshot_name(reason);
    let dir = snapshots_dir(base).join(&name);
    if dir.exists() {
        return Err(AppError::Validation {
            context: "migration snapshot".into(),
            message: format!("迁移快照目录已存在，拒绝覆盖：{name}"),
        });
    }

    let result = (|| -> Result<(), AppError> {
        std::fs::create_dir_all(&dir).map_err(|e| io_err("create snapshot dir", e))?;
        let mut entries = Vec::new();
        for (rel_prefix, root) in migration_snapshot_roots(base) {
            if root.is_dir() {
                let dst = dir.join(rel_prefix.trim_end_matches('/'));
                copy_dir_into_snapshot(&root, &dst, &rel_prefix, &mut entries)?;
            } else if root.is_file() {
                let data = std::fs::read(&root).map_err(|e| io_err("read snapshot file", e))?;
                atomic_write(&dir.join(&rel_prefix), &data)?;
                entries.push(MigrationSnapshotEntry {
                    path: rel_prefix,
                    bytes: data.len() as u64,
                });
            }
        }
        let manifest = MigrationSnapshotManifest {
            schema_version: MIGRATION_SNAPSHOT_SCHEMA_VERSION,
            created_at: chrono::Utc::now().to_rfc3339(),
            reason: reason.map(str::to_string),
            entries,
        };
        let data = serde_json::to_vec_pretty(&manifest).map_err(|e| AppError::Serialization {
            context: "migration snapshot manifest".into(),
            source: e,
        })?;
        atomic_write(&dir.join(MIGRATION_SNAPSHOT_MANIFEST), &data)
    })();

    if result.is_err() {
        let _ = std::fs::remove_dir_all(&dir);
    }
    result?;
    Ok(name)
}

/// 迁移快照列表（`{name, createdAt, reason}`），按时间升序（最旧在前）。
/// 只列出含合法 `manifest.json` 的 `migration-*` 目录。
pub fn list_migration_snapshots_at(base: &Path) -> Result<Vec<MigrationSnapshotInfo>, AppError> {
    let dir = snapshots_dir(base);
    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io_err("list migration snapshots", e)),
    };
    let mut infos = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|e| io_err("list migration snapshots", e))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if !is_safe_migration_snapshot_name(&name) || !entry.path().is_dir() {
            continue;
        }
        let manifest_path = entry.path().join(MIGRATION_SNAPSHOT_MANIFEST);
        let Ok(data) = std::fs::read(&manifest_path) else {
            continue;
        };
        let Ok(manifest) = serde_json::from_slice::<MigrationSnapshotManifest>(&data) else {
            continue;
        };
        infos.push(MigrationSnapshotInfo {
            name,
            created_at: manifest.created_at,
            reason: manifest.reason,
        });
    }
    infos.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(infos)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationSnapshotInfo {
    pub name: String,
    pub created_at: String,
    pub reason: Option<String>,
}

/// 校验 manifest 条目路径安全（拒绝绝对路径 / `..` 穿越）且与磁盘一致。
pub(crate) fn validate_migration_entries(
    dir: &Path,
    manifest: &MigrationSnapshotManifest,
) -> Result<Vec<(PathBuf, Vec<u8>)>, AppError> {
    let mut restored = Vec::new();
    for entry in &manifest.entries {
        let rel = Path::new(&entry.path);
        if rel.is_absolute() {
            return Err(AppError::Validation {
                context: "migration snapshot".into(),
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
                        context: "migration snapshot".into(),
                        message: format!("快照条目含非法路径，已拒绝：{}", entry.path),
                    });
                }
            }
        }
        if !out.starts_with(dir) {
            return Err(AppError::Validation {
                context: "migration snapshot".into(),
                message: format!("快照条目越界，已拒绝：{}", entry.path),
            });
        }
        let data = match std::fs::read(&out) {
            Ok(d) => d,
            Err(_) => {
                return Err(AppError::Validation {
                    context: "migration snapshot".into(),
                    message: format!("快照条目缺失或与清单不符：{}", entry.path),
                });
            }
        };
        if data.len() as u64 != entry.bytes {
            return Err(AppError::Validation {
                context: "migration snapshot".into(),
                message: format!("快照条目字节数不符：{}", entry.path),
            });
        }
        restored.push((out, data));
    }
    Ok(restored)
}

/// 一键回退：校验目标快照 `manifest.json` 完整后，先拍 `reason=pre-restore`
/// 迁移快照，再逆序逐文件 `atomic_write` 回退（先 `extensions/`，再 `user/`，
/// 再 `theme.toml`/`snippets/`/`templates/`）。快照包含的路径被恢复，其余不删。
pub fn restore_migration_snapshot_at(base: &Path, name: &str) -> Result<(), AppError> {
    if !is_safe_migration_snapshot_name(name) {
        return Err(AppError::Validation {
            context: "migration snapshot".into(),
            message: format!("非法的迁移快照名 {name}"),
        });
    }
    let dir = snapshots_dir(base).join(name);
    let data =
        std::fs::read(dir.join(MIGRATION_SNAPSHOT_MANIFEST)).map_err(|e| AppError::Validation {
            context: "migration snapshot".into(),
            message: format!("迁移快照 {name} 缺少 manifest.json：{e}"),
        })?;
    let manifest: MigrationSnapshotManifest =
        serde_json::from_slice(&data).map_err(|e| AppError::Serialization {
            context: "migration snapshot manifest".into(),
            source: e,
        })?;
    if manifest.schema_version != MIGRATION_SNAPSHOT_SCHEMA_VERSION {
        return Err(AppError::Validation {
            context: "migration snapshot".into(),
            message: format!(
                "迁移快照 schemaVersion {} 不受支持",
                manifest.schema_version
            ),
        });
    }
    let restored = validate_migration_entries(&dir, &manifest)?;

    create_migration_snapshot_at(base, Some("pre-restore"))?;

    // 逆序回退：manifest 按 user → extensions → snippets → templates → theme 收集，
    // 逆序即先 extensions/ 再 user/ 再其余单文件。
    for (path, data) in restored.iter().rev() {
        let target = base.join(path.strip_prefix(&dir).expect("条目已校验在 dir 内"));
        atomic_write(&target, data)?;
    }
    Ok(())
}

/// 恢复前先给当前状态拍一份快照，因此「恢复」本身也可再回滚。
pub fn restore_snapshot(base: &Path, name: &str) -> Result<AppConfig, AppError> {
    if !is_safe_snapshot_name(name) {
        return Err(AppError::Validation {
            context: "snapshot".into(),
            message: format!("非法的快照名 {name}"),
        });
    }
    let source = snapshots_dir(base).join(name);
    let data = std::fs::read(&source).map_err(|e| io_err("read snapshot", e))?;
    // 先确认快照可解析，避免把坏内容写进 user 层。
    serde_json::from_slice::<Value>(&data).map_err(|e| json_err("snapshot", e))?;
    snapshot_user(base)?;
    atomic_write(&user_path(base), &data)?;
    prune_snapshots(base)?;
    // 自写豁免（#2814）：恢复快照同样写 user 层，不作为「外部修改」广播。
    note_self_save(base);
    load_config_at(base)
}

// ── 加载 / 保存 ──────────────────────────────────────────────

pub fn load_config_at(base: &Path) -> Result<AppConfig, AppError> {
    ensure_defaults(base)?;
    migrate_legacy(base)?;
    let code_defaults =
        serde_json::to_value(AppConfig::default()).map_err(|e| json_err("code defaults", e))?;
    let file_defaults = read_json_or_quarantine(&defaults_path(base)).unwrap_or(Value::Null);
    let defaults = merge_json(&code_defaults, &file_defaults);
    let user = read_json_or_quarantine(&user_path(base));
    let state = read_json_or_quarantine(&state_path(base));
    effective_config(defaults, user, state)
}

pub fn save_config_at(base: &Path, config: &AppConfig) -> Result<(), AppError> {
    validate_config(config)?;
    ensure_defaults(base)?;
    snapshot_user(base)?;
    let user = serde_json::to_vec_pretty(&settings_value(config)?)
        .map_err(|e| json_err("user config", e))?;
    let state =
        serde_json::to_vec_pretty(&state_value(config)?).map_err(|e| json_err("state", e))?;
    atomic_write(&user_path(base), &user)?;
    atomic_write(&state_path(base), &state)?;
    prune_snapshots(base)?;
    // 自写豁免（#2814）：本次写入不作为「外部修改」广播。
    note_self_save(base);
    Ok(())
}

/// 对象型字段的默认形状：`AppConfig::default()` 里这些字段是 `None`（序列化为
/// `null`），无法直接下钻，故显式给出其结构体键集供补丁边界递归校验（design §D1）。
/// 约定：静态结构字段给键形状；自由键容器（`HashMap`）给 `{}`，空形状 =
/// 该层键名不校验（值类型由 `from_value::<AppConfig>` 把关）。
fn nested_defaults() -> Value {
    serde_json::json!({
        "headingColors": { "h1": null, "h2": null, "h3": null, "h4": null, "h5": null, "h6": null },
        "headingFonts": { "h1": null, "h2": null, "h3": null, "h4": null, "h5": null, "h6": null },
        "propertyBar": {
            "displayStyle": null,
            "displayDefault": { "preview": null, "edit": null },
            "newDocVisible": null
        },
        "searchPanel": { "defaultPos": null },
        "railViewSpec": { "layout": null, "density": null, "cardHeight": null },
        "previewSettings": { "railHover": null, "gridMode": null, "enabled": null },
        "aiViewSpec": {
            "railLayout": null, "railDensity": null, "railCardHeight": null,
            "blockColors": null, "iconLabel": null, "previewEnabled": null,
            "railPinnedWidth": null, "gridMode": null, "gridGrouping": null,
            "gridSort": null, "unreadOnly": null, "themeGroups": null,
            "pinnedAndRecentOnly": null, "pinnedSegmentScale": null
        },
        "roulettePosition": { "x": null, "y": null },
        "propTemplates": [],
        "propAliasMap": {},
        "capabilities": {},
        // 扩展启用态：自由键容器，键名不校验，值类型由反序列化把关。
        "extensions": {},
        // 以下 skip_serializing_if = "Option::is_none" 的顶层字段不会出现在
        // AppConfig::default() 的序列化结果里，需在此显式登记形状（design §D1）。
        // 新增此类字段时必须同步登记，否则补丁边界会把合法键误判为未知键。
        "htmlToolbarItems": [],
        "rouletteSectors": [],
        "defaultSavePath": null,
        "rouletteHotkey": null,
        "rouletteForm": null,
        "noticeDuration": null,
        "railPinHidden": null,
        "searchHoverPreview": null,
        "iconLabel": null,
        "paneLayout": null,
        "bodyFont": null,
        "mediaTheme": null,
        "outlineW": null,
        "outlineMaxH": null,
        "searchFloatW": null,
        "activeProfileId": null,
        "activeThemeId": null,
        "festivalThemeEnabled": null,
        "festivalManualThemeId": null,
        "lampPetEnabled": null,
        "pluginSandboxEnabled": null,
        "lampPetMotionEnabled": null,
        "lampPetSoundEnabled": null,
        "lampPetSkinId": null
    })
}

/// 补丁写边界已知键集：从 `AppConfig::default()` 序列化结果派生，对象值递归收集，
/// 新增字段自动纳入（design §D1）。顶层额外排除 state 专属键。
pub(crate) fn known_config_keys() -> &'static serde_json::Map<String, Value> {
    static KEYS: std::sync::OnceLock<serde_json::Map<String, Value>> = std::sync::OnceLock::new();
    KEYS.get_or_init(|| {
        let mut value = serde_json::to_value(AppConfig::default()).expect("序列化默认配置");
        if let Value::Object(map) = &mut value {
            for key in STATE_ONLY_KEYS {
                map.remove(*key);
            }
            if let Value::Object(nested) = nested_defaults() {
                for (key, shape) in nested {
                    match map.get(&key) {
                        Some(Value::Null) | None => {
                            map.insert(key, shape);
                        }
                        _ => {}
                    }
                }
            }
        }
        match value {
            Value::Object(map) => map,
            _ => serde_json::Map::new(),
        }
    })
}

/// 派生状态键：由应用维护，补丁边界一律拒绝（design §D1）。
const STATE_ONLY_KEYS: &[&str] = &[
    "recentFiles",
    "scrollPositions",
    "embedScrollPositions",
    "mediaPlaylists",
    "lampPetGrowth",
];

/// 补丁写边界校验（design §D1）：补丁键必须落在已知键集的对应层级内，
/// 未知键返回列出完整键路径的结构化错误；state 专属键单独拒绝。
fn validate_patch_keys(patch: &Value) -> Result<(), AppError> {
    fn walk(
        value: &Value,
        level: &serde_json::Map<String, Value>,
        path: &mut Vec<String>,
    ) -> Result<(), AppError> {
        let Value::Object(map) = value else {
            return Ok(());
        };
        if level.is_empty() {
            return Ok(());
        }
        for (key, child) in map {
            if STATE_ONLY_KEYS.contains(&key.as_str()) {
                return Err(AppError::Validation {
                    context: "patch".into(),
                    message: format!(
                        "{key} 是派生状态，由应用维护，不归补丁管（state/state.json）"
                    ),
                });
            }
            let mut full = path.clone();
            full.push(key.clone());
            let known = level.get(key).ok_or_else(|| AppError::Validation {
                context: "patch".into(),
                message: format!("未知配置键 {}", full.join(".")),
            })?;
            if let Some(next) = child.is_object().then(|| known.as_object()).flatten() {
                walk(child, next, &mut full)?;
            }
        }
        Ok(())
    }

    walk(patch, known_config_keys(), &mut Vec::new())
}

/// 把 JSON 合并补丁打进 user 层，复用既有校验 / 快照 / 原子写语义。
///
/// 顺序：写边界校验 → 读 user（缺失按 `{}`）→ `merge_json` 深合并 → 反序列化
/// 校验（仅校验，不写盘）→ 快照当前 user → 原子写**合并后的 user 层**。
/// 不写 state 层（派生状态由应用维护），也不把代码默认值固化进 user 层；
/// 返回 `load_config_at` 的真实有效配置（含 state 读取结果）。
/// 从用户层删除指定键（恢复默认，#1570）。写前快照；键不存在时幂等。
/// `merge_json` 把 null 视为「保持原值」，故恢复默认必须真删键而非写 null。
pub(crate) fn clear_user_keys_at(base: &Path, keys: &[&str]) -> Result<(), AppError> {
    let current = read_json_or_quarantine(&user_path(base)).unwrap_or(Value::Null);
    let mut obj = match current {
        Value::Object(map) => map,
        _ => serde_json::Map::new(),
    };
    let mut changed = false;
    for key in keys {
        if obj.remove(*key).is_some() {
            changed = true;
        }
    }
    if !changed {
        return Ok(());
    }
    snapshot_user(base)?;
    let data =
        serde_json::to_vec_pretty(&Value::Object(obj)).map_err(|e| json_err("user config", e))?;
    atomic_write(&user_path(base), &data)?;
    prune_snapshots(base)?;
    Ok(())
}

/// 迁移导入的 settings 落盘（MIG-2）：把迁移包里的 `user/settings.json` 原始
/// JSON 走既有校验门写入 user 层——未知键（不在补丁白名单内）被拒并聚合告警，
/// 已知键正常落盘；随后经 `save_config_at`（`validate_config` + `snapshot_user` +
/// `atomic_write`）落盘，不绕过任何一道门。旧 → 新缺省字段由 defaults 深合并
/// 补齐（`load_config_at` 语义），新 → 旧未知字段由本函数拒绝。
///
/// 返回 `(告警, 是否落盘)`：`imported=false` 表示没有任何已知字段（或原始值非
/// 对象），此时不写盘。
pub fn import_settings_value_at(base: &Path, raw: &Value) -> Result<(Vec<String>, bool), AppError> {
    let Value::Object(map) = raw else {
        return Ok((Vec::new(), false));
    };
    let mut warnings = Vec::new();
    let mut known = serde_json::Map::new();
    for (key, value) in map {
        if STATE_ONLY_KEYS.contains(&key.as_str()) {
            warnings.push(format!(
                "settings 字段 {key} 是派生状态，由应用维护，导入已跳过"
            ));
            continue;
        }
        if !known_config_keys().contains_key(key) {
            warnings.push(format!("settings 含未知字段 {key}，已被校验门拒绝"));
            continue;
        }
        known.insert(key.clone(), value.clone());
    }
    if known.is_empty() {
        return Ok((warnings, false));
    }
    let config: AppConfig = serde_json::from_value(Value::Object(known))
        .map_err(|e| json_err("migration settings", e))?;
    save_config_at(base, &config)?;
    Ok((warnings, true))
}

pub(crate) fn apply_patch_at(base: &Path, patch: &Value) -> Result<AppConfig, AppError> {
    if !patch.is_object() {
        return Err(AppError::Validation {
            context: "patch".into(),
            message: "补丁必须是 JSON 对象".into(),
        });
    }
    validate_patch_keys(patch)?;
    ensure_defaults(base)?;
    migrate_legacy(base)?;
    let current_user = read_json_or_quarantine(&user_path(base)).unwrap_or(Value::Null);
    let merged = merge_json(&current_user, patch);
    let config: AppConfig =
        serde_json::from_value(merged.clone()).map_err(|e| json_err("patched config", e))?;
    validate_config(&config)?;

    snapshot_user(base)?;
    let user = serde_json::to_vec_pretty(&merged).map_err(|e| json_err("user config", e))?;
    atomic_write(&user_path(base), &user)?;
    prune_snapshots(base)?;

    load_config_at(base)
}

/// 首次启动写一份给 AI 读的配置地图；文件已存在则保留用户改动，不覆盖。
pub fn seed_skill_map(app: &AppHandle) {
    let path = config_base(app)
        .join("skills")
        .join("biaoyue")
        .join("SKILL.md");
    if path.exists() {
        return;
    }
    if let Err(e) = atomic_write(&path, SKILL_MAP.as_bytes()) {
        warn!(error = %e, path = %path.display(), "SKILL.md 写入失败");
    }
}

pub(crate) const SKILL_MAP: &str = r#"# Biaoyue 配置地图

这是标月的配置心智地图，供 AI agent 读取。配置分三层，都位于应用配置目录下：

| 层 | 路径 | 作用 |
| --- | --- | --- |
| defaults | `defaults/settings.json` | 代码默认值，首次运行生成 |
| user | `user/settings.json` | 用户设置，`patch_config` 写这里 |
| state | `state/state.json` | 派生状态（recentFiles / scrollPositions / embedScrollPositions / mediaPlaylists），不归 patch 管 |
| snapshots | `snapshots/settings-*.json` | 每次写入前的 user 层副本，保留最新 10 份 |

## 可用工具

- `read_config`：返回合并后的有效配置。
- `patch_config`：`{"patch": {...}}`，深合并进 user 层，写入前校验并生成快照；非法值不落盘。
- `list_snapshots`：返回快照文件名，最旧在前。
- `restore_surface_snapshot`：`{"id": "menus"}`（可带 `name`），回滚该面最新快照的覆盖；只写 `user/<id>.json`，不动默认文件。
- 恢复默认：`patch_data_surface` 传 `{"id": "menus", "patch": {"items": null}}` → 删除该面用户覆盖（写前快照，可再用 restore 回滚）；各面均支持。
- `read_config` / `patch_config` 示例：`{"patch": {"paneMode": "hardcore", "paneScale": "large"}}`——两枚预设键可直接 patch，越界值会被拒绝。
- `read_data_surface`：`{"id": "menus"}`，返回数据面的 `{effective, defaults, warnings}` 三段。
- `patch_data_surface`：`{"id": "menus", "patch": {"items": [...]}}`，改写用户覆盖集合，写入前校验并生成快照。`html-toolbar` 的 `items` 是 id 字符串数组（整体替换）；`menus` / `capsules` / `reader-presets` / `care-scale` / `pane-modes` 的 `items` 是**对象数组**（每项按 `id` 与默认项深合并，允许只写 `{id,label}` 这类部分项）；其中 `menus` **按组替换**——覆盖里出现的 `group` 替换该组，未出现的组保留默认；`reader-presets` / `care-scale` / `pane-modes` **按 id 并入**现有有效集合（只改一套不清空其余；`width` 按 20px 步长归整，1273→1280；允许新增自定义 id，须自带完整字段）；`icons` 的 `items` 是「概念键 → 定义」对象，逐键深合并（接受默认集合外的新概念键）。

## 可改键与取值范围（camelCase）

| 键 | 范围 / 取值 |
| --- | --- |
| `fontSize` | 8–96 |
| `readerFontSize` | 8–96 |
| `readerWidth` | 480–4096 |
| `sidebarLeftWidth` / `sidebarRightWidth` | 0–800 |
| `horizontalSplitRatio` / `verticalSplitRatio` | 0–1 |
| `theme` | `light` / `dark` / `warm` / `system` |
| `aiConfirmDensity` | `always` / `session-silent` / `never` |
| `readerSkin` | `paper` / `indigo` / `moss` / `clay`（兼容 `plain`） |
| `paneMode` | `simple` / `standard` / `hardcore` |
| `paneScale` | `small` / `medium` / `large` / `xlarge` |
| `mediaTheme` | `dark` / `follow` |
| `outlineW` | 160–600 |
| `outlineMaxH` | 120–1200 |
| `searchFloatW` | 280–900 |
| `propertyBar.displayStyle` | `list` / `dual` |
| `propertyBar.displayDefault.preview` / `.edit` | `show` / `collapse` / `hide` |
| `propertyBar.newDocVisible` | `true` / `false` |
| `searchPanel.defaultPos` | `left` / `center` / `right` |
| `propTemplates` | 模板数组：`name` 非空、`fields[].key` 非空且不含 `:` `#`、`fields[].type` ∈ 八类 + `unknown` |
| `propAliasMap` | 对象：键名非空且不含 `:` `#`、值 ∈ 八类类型（不含 `unknown`）；缺省回落内置别称 |
| `openaiEndpoint` / `openaiModel` | 任意字符串 |

## 数据面（八面）

已登记八个数据面，默认集合的唯一来源都是仓库内 `resources/<id>.default.json`
（首次运行物化到 `defaults/surfaces/<id>.json`，不可手改，损坏自动回落内嵌默认）。
有效集合 = 默认 ← 用户覆盖，未知 id 会被过滤并聚合为一条告警。

| 面 id | 项形状 | 用户覆盖文件 | 补丁形状 |
| --- | --- | --- | --- |
| `html-toolbar` | 工具条按钮（id/label/icon/group） | `user/settings.json` 的 `htmlToolbarItems` 字段 | `{"items":["format-bold",...]}` 整体替换 |
| `menus` | 菜单项（id/group/order/label/icon/action/enabled） | `user/menus.json` 的 `items` 数组 | `{"items":[{"id":"pane-source","label":"查看源码"}]}` 按组替换（组内按 id 深合并） |
| `icons` | 图标（概念键/label/d?/s?/dash?/parts?） | `user/icons.json` 的 `items` 对象 | `{"items":{"close":{"label":"关窗","s":"M1 1"}}}` 逐键深合并，接受新概念键 |
| `capsules` | 胶囊按钮（id/label/icon/order） | `user/capsules.json` 的 `items` 数组 | `{"items":[{"id":"format-bold"},{"id":"ai-rewrite"}]}` 整体替换（对象项） |
| `reader-presets` | 阅读预设（id/label/fontSize/width/skin） | `user/reader-presets.json` 的 `items` 数组 | `{"items":[{"id":"wide","fontSize":21}]}` 按 id 并入（对象项） |
| `care-scale` | 关爱缩放（id/label/scale） | `user/care-scale.json` 的 `items` 数组 | `{"items":[{"id":"large","scale":1.35}]}` 按 id 并入（对象项） |
| `pane-modes` | 窗格模式（id/label/hotzonePx/revealMs/hintLinePx） | `user/pane-modes.json` 的 `items` 数组 | `{"items":[{"id":"hardcore","revealMs":5000}]}` 按 id 并入（对象项） |
| `keybindings` | 键位（id/keys{global,local}/command/kind/family/label/context?/core/decision?/implemented/remappable） | `user/keybindings.json` 的 `items` 数组 | `{"items":[{"id":"global-doc-property-toggle","keys":{"global":"⌘⇧U"}}]}` 按 id 并入（对象项） |

用 `patch_data_surface` 改写覆盖集合（只写 user 层，不动默认文件；写前自动快照）：

- `menus` 回滚：`restore_surface_snapshot({"id": "menus"})` → `user/menus.json` 回到写前状态。
- `icons` 回滚：`restore_surface_snapshot({"id": "icons"})` → `user/icons.json` 回到写前状态。
- `capsules` 回滚：`restore_surface_snapshot({"id": "capsules"})` → `user/capsules.json` 回到写前状态。
- `reader-presets` 回滚：`restore_surface_snapshot({"id": "reader-presets"})` → `user/reader-presets.json` 回到写前状态。
- `care-scale` 回滚：`restore_surface_snapshot({"id": "care-scale"})` → `user/care-scale.json` 回到写前状态。
- `pane-modes` 回滚：`restore_surface_snapshot({"id": "pane-modes"})` → `user/pane-modes.json` 回到写前状态。
- `keybindings` 回滚：`restore_surface_snapshot({"id": "keybindings"})` → `user/keybindings.json` 回到写前状态。

```json
{ "id": "menus", "patch": { "items": [ {"id": "pane-new-file", "label": "新建"}, {"id": "pane-source", "label": "查看源码"} ] } }
```

```json
{ "id": "icons", "patch": { "items": { "close": { "label": "关窗", "s": "M1 1 L23 23" } } } }
```

```json
{ "id": "capsules", "patch": { "items": [ {"id": "format-bold"}, {"id": "format-italic"}, {"id": "capsule-bg"} ] } }
```

```json
{ "id": "reader-presets", "patch": { "items": [ {"id": "wide", "fontSize": 21} ] } }
```

```json
{ "id": "pane-modes", "patch": { "items": [ {"id": "hardcore", "revealMs": 5000} ] } }
```

## 禁止项

- API key 只存操作系统 keyring，绝不写进配置文件、日志或本文件。
- 不要手改 `state/state.json`；它由应用维护。
"#;

/// 应用配置目录（用户层根目录）。扩展点扫描复用同一目录解析。
pub fn config_base(app: &AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
}

const LEGACY_BUNDLE_IDENTIFIER: &str = "com.clairis.app";

/// 更早版本把配置放在旧 bundle id 目录下；只读复制，旧文件保留。
async fn migrate_legacy_bundle(app: &AppHandle, base: &Path) {
    if user_path(base).exists() || legacy_path(base).exists() {
        return;
    }
    let Ok(config_dir) = app.path().config_dir() else {
        return;
    };
    let legacy = config_dir.join(LEGACY_BUNDLE_IDENTIFIER).join(LEGACY_FILE);
    if legacy == legacy_path(base) || !legacy.exists() {
        return;
    }
    let Ok(data) = tokio::fs::read(&legacy).await else {
        return;
    };
    if atomic_write(&legacy_path(base), &data).is_ok() {
        info!(from = %legacy.display(), "旧 bundle 配置已复制到当前目录");
    }
}

/// Load config from disk, return default on missing/corrupt.
pub async fn load_config(app: &AppHandle) -> Result<AppConfig, AppError> {
    let base = config_base(app);
    migrate_legacy_bundle(app, &base).await;
    load_config_at(&base)
}

/// Save config to disk.
pub async fn save_config(app: &AppHandle, config: &AppConfig) -> Result<(), AppError> {
    save_config_at(&config_base(app), config)
}

pub async fn list_config_snapshots(app: &AppHandle) -> Result<Vec<String>, AppError> {
    list_snapshots(&config_base(app))
}

pub async fn restore_config_snapshot(app: &AppHandle, name: &str) -> Result<AppConfig, AppError> {
    restore_snapshot(&config_base(app), name)
}

/// 事务级全环境迁移快照（MIG-3）：供 M5 UI 与导入前调用。
pub async fn create_migration_snapshot(
    app: &AppHandle,
    reason: Option<String>,
) -> Result<String, AppError> {
    let base = config_base(app);
    create_migration_snapshot_at(&base, reason.as_deref())
}

pub async fn restore_migration_snapshot(app: &AppHandle, name: String) -> Result<(), AppError> {
    let base = config_base(app);
    restore_migration_snapshot_at(&base, &name)
}

pub async fn list_migration_snapshots(
    app: &AppHandle,
) -> Result<Vec<MigrationSnapshotInfo>, AppError> {
    let base = config_base(app);
    list_migration_snapshots_at(&base)
}

/// 回滚某个数据面的用户覆盖：把该面最新（或指定）快照的字节经原子写覆盖
/// `user/<id>.json`，只动用户覆盖层，绝不写 defaults 物化文件。
/// 恢复前先给当前覆盖再拍一份快照，因此「恢复」本身也可再回滚。
pub fn restore_surface_snapshot(base: &Path, id: &str, name: Option<&str>) -> Result<(), AppError> {
    let spec = crate::surfaces::find_surface(id).ok_or_else(|| AppError::Validation {
        context: "surface".into(),
        message: format!("数据面未登记: {id}"),
    })?;
    let mut names =
        crate::surfaces::list_surface_snapshots(base, id).map_err(|e| AppError::Io {
            context: "restore_surface_snapshot".into(),
            source: e,
        })?;
    if names.is_empty() {
        return Err(AppError::Validation {
            context: "snapshot".into(),
            message: format!("数据面 {id} 没有可用快照"),
        });
    }
    let chosen = match name {
        Some(name) => {
            if !names.iter().any(|n| n == name) {
                return Err(AppError::Validation {
                    context: "snapshot".into(),
                    message: format!("数据面 {id} 无快照 {name}"),
                });
            }
            name.to_string()
        }
        None => names.pop().expect("非空已判"),
    };
    let data =
        std::fs::read(crate::surfaces::surface_snapshot_path(base, id, &chosen)).map_err(|e| {
            AppError::Io {
                context: "restore_surface_snapshot".into(),
                source: e,
            }
        })?;
    // 先确认快照可解析，避免把坏内容写进 user 层。
    serde_json::from_slice::<Value>(&data).map_err(|e| AppError::Serialization {
        context: "snapshot".into(),
        source: e,
    })?;
    crate::surfaces::snapshot_surface(base, spec).map_err(|e| AppError::Io {
        context: "restore_surface_snapshot".into(),
        source: e,
    })?;
    let path = crate::surfaces::user_override_path(base, spec);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| AppError::Io {
            context: "restore_surface_snapshot".into(),
            source: e,
        })?;
    }
    atomic_write(&path, &data)
}

/// 记录最近一次应用自身对 `user/settings.json` 的写入指纹（mtime, len）。
///
/// #2814：拖分栏会高频持久化布局，watcher 把自身写入误判为「外部修改」，
/// 每 500ms 广播一次 config-changed → 前端全量热应用（setConfig 换新对象
/// 触发 CM6 reconfigure + 原生层栈重铺）= 拖动期周期性百叶窗闪烁。
/// 自写指纹在 watcher 侧豁免，从根上切断「写盘 → watcher → 热应用」回声。
static LAST_SELF_SAVE: OnceLock<Mutex<Option<(SystemTime, u64)>>> = OnceLock::new();

fn config_file_fingerprint(path: &Path) -> Option<(SystemTime, u64)> {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.modified().ok()?, meta.len()))
}

fn note_self_save(base: &Path) {
    if let Some(fp) = config_file_fingerprint(&user_path(base)) {
        let cell = LAST_SELF_SAVE.get_or_init(|| Mutex::new(None));
        *cell.lock().expect("self-save mutex") = Some(fp);
    }
}

fn take_self_save_fingerprint() -> Option<(SystemTime, u64)> {
    LAST_SELF_SAVE
        .get()
        .and_then(|cell| cell.lock().expect("self-save mutex").take())
}

/// 自写指纹与当前文件指纹一致 → 本次变化是应用自己的写入回声，抑制热应用。
fn self_save_matches(
    self_save: Option<(SystemTime, u64)>,
    current: Option<(SystemTime, u64)>,
) -> bool {
    match (self_save, current) {
        (Some(a), Some(b)) => a == b,
        _ => false,
    }
}

/// 轮询 `user/settings.json` 的 (mtime, len)，变化时发 `config-changed`。
/// 按路径取状态，文件被 rename 替换也能发现；首轮只记录基线。
/// 应用自身的写入（save_config / 恢复快照）在 watcher 侧豁免：内容没变
/// 就不需要热应用，命中即吞掉，不做全量重放。
pub fn spawn_config_watcher(app: AppHandle) {
    let path = user_path(&config_base(&app));
    tauri::async_runtime::spawn(async move {
        use tauri::Emitter;
        let mut last = config_file_fingerprint(&path);
        loop {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            let current = config_file_fingerprint(&path);
            if current != last {
                last = current;
                if self_save_matches(take_self_save_fingerprint(), current) {
                    continue;
                }
                info!(path = %path.display(), "配置文件被外部修改，通知前端热应用");
                #[cfg(debug_assertions)]
                eprintln!("[config] 外部修改已检测，发送 config-changed");
                let _ = app.emit("config-changed", ());
            }
        }
    });
}

/// Get API key from system keyring.
pub async fn get_api_key(service: &str, account: &str) -> Result<Option<String>, AppError> {
    let entry = keyring::Entry::new(service, account).map_err(|e| AppError::Keyring {
        context: "create entry".into(),
        source: e.to_string(),
    })?;
    match entry.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::Keyring {
            context: "get password".into(),
            source: e.to_string(),
        }),
    }
}

/// Set API key in system keyring.
pub async fn set_api_key(service: &str, account: &str, key: &str) -> Result<(), AppError> {
    let entry = keyring::Entry::new(service, account).map_err(|e| AppError::Keyring {
        context: "create entry".into(),
        source: e.to_string(),
    })?;
    entry.set_password(key).map_err(|e| AppError::Keyring {
        context: "set password".into(),
        source: e.to_string(),
    })?;
    Ok(())
}

/// Delete API key from system keyring.
pub async fn delete_api_key(service: &str, account: &str) -> Result<(), AppError> {
    let entry = keyring::Entry::new(service, account).map_err(|e| AppError::Keyring {
        context: "create entry".into(),
        source: e.to_string(),
    })?;
    entry.delete_credential().map_err(|e| AppError::Keyring {
        context: "delete password".into(),
        source: e.to_string(),
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_base(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_config_{tag}_"))
            .tempdir()
            .expect("create temp dir")
    }

    fn write_user(base: &Path, json: &str) {
        let path = user_path(base);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, json).unwrap();
    }

    fn read_user(base: &Path) -> String {
        std::fs::read_to_string(user_path(base)).unwrap()
    }

    #[test]
    fn active_profile_id缺省为default且可补丁切换() {
        let dir = temp_base("active_profile");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);

        let config = load_config_at(base).unwrap();
        assert_eq!(config.active_profile_id.as_deref(), Some("default"));

        let patched =
            apply_patch_at(base, &serde_json::json!({"activeProfileId": "work"})).unwrap();
        assert_eq!(patched.active_profile_id.as_deref(), Some("work"));
        let user: Value = serde_json::from_str(&read_user(base)).unwrap();
        assert_eq!(user["activeProfileId"], serde_json::json!("work"));

        let after = read_user(base);
        let err = apply_patch_at(base, &serde_json::json!({"activeProfileId": "   "})).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert_eq!(read_user(base), after, "非法值不得落盘");
    }

    #[test]
    fn active_theme_id缺省为none且可补丁切换() {
        let dir = temp_base("active_theme");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);

        let config = load_config_at(base).unwrap();
        assert_eq!(config.active_theme_id, None);

        let patched =
            apply_patch_at(base, &serde_json::json!({"activeThemeId": "theme-a"})).unwrap();
        assert_eq!(patched.active_theme_id.as_deref(), Some("theme-a"));
        let user: Value = serde_json::from_str(&read_user(base)).unwrap();
        assert_eq!(user["activeThemeId"], serde_json::json!("theme-a"));

        let after = read_user(base);
        let err = apply_patch_at(base, &serde_json::json!({"activeThemeId": "   "})).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert_eq!(read_user(base), after, "非法值不得落盘");
    }

    #[test]
    fn user_overrides_defaults() {
        let dir = temp_base("merge");
        let base = dir.path();
        write_user(base, r#"{"theme":"dark"}"#);

        let config = load_config_at(base).unwrap();

        assert_eq!(config.theme.as_deref(), Some("dark"));
        // 未覆盖的键仍来自 defaults
        assert_eq!(config.font_size, Some(17.0));
        assert_eq!(config.reader_width, Some(1080.0));
    }

    #[test]
    fn save_keeps_derived_state_out_of_user_file() {
        let dir = temp_base("split");
        let base = dir.path();
        let mut config = AppConfig::default();
        config.recent_files = Some(vec![RecentFile {
            path: "/tmp/a.md".into(),
            title: "a.md".into(),
            opened_at: "2026-01-01T00:00:00Z".into(),
            excerpt: None,
        }]);

        save_config_at(base, &config).unwrap();

        let user = read_user(base);
        assert!(
            !user.contains("recentFiles"),
            "user 层不应含 recentFiles: {user}"
        );
        assert!(
            !user.contains("scrollPositions"),
            "user 层不应含 scrollPositions: {user}"
        );
        assert!(
            !user.contains("mediaPlaylists"),
            "user 层不应含 mediaPlaylists: {user}"
        );
        let state = std::fs::read_to_string(state_path(base)).unwrap();
        assert!(state.contains("recentFiles"));
        assert_eq!(load_config_at(base).unwrap().recent_files.unwrap().len(), 1);
    }

    #[test]
    fn clear_derived_index_leaves_user_state_and_source_config_intact() {
        let dir = temp_base("clear_derived");
        let base = dir.path();

        let index = derived_index_dir(base);
        std::fs::create_dir_all(&index).unwrap();
        std::fs::write(index.join("index.sqlite"), b"derived-bytes").unwrap();

        let user_state = user_state_dir(base);
        std::fs::create_dir_all(&user_state).unwrap();
        std::fs::write(user_state.join("suggestions.json"), b"suggestion-bytes").unwrap();
        std::fs::write(user_state.join("evidence.json"), b"evidence-bytes").unwrap();

        let source_config = source_config_path(base);
        std::fs::create_dir_all(source_config.parent().unwrap()).unwrap();
        std::fs::write(&source_config, b"source-config-bytes").unwrap();

        let result = clear_data_at(base, "derivedIndex").unwrap();
        assert_eq!(result.removed, 1);
        assert!(!index.exists(), "派生索引目录应被清掉");

        assert_eq!(
            std::fs::read(user_state.join("suggestions.json")).unwrap(),
            b"suggestion-bytes",
            "清派生索引不得删用户状态（建议）"
        );
        assert_eq!(
            std::fs::read(user_state.join("evidence.json")).unwrap(),
            b"evidence-bytes",
            "清派生索引不得删用户状态（证据卡）"
        );
        assert_eq!(
            std::fs::read(&source_config).unwrap(),
            b"source-config-bytes",
            "清派生索引不得删数据源配置"
        );
    }

    #[test]
    fn clear_user_state_leaves_derived_index_and_source_config_intact() {
        let dir = temp_base("clear_user_state");
        let base = dir.path();

        let index = derived_index_dir(base);
        std::fs::create_dir_all(&index).unwrap();
        std::fs::write(index.join("index.sqlite"), b"derived-bytes").unwrap();

        let user_state = user_state_dir(base);
        std::fs::create_dir_all(&user_state).unwrap();
        std::fs::write(user_state.join("suggestions.json"), b"suggestion-bytes").unwrap();

        let source_config = source_config_path(base);
        std::fs::create_dir_all(source_config.parent().unwrap()).unwrap();
        std::fs::write(&source_config, b"source-config-bytes").unwrap();

        let result = clear_data_at(base, "userState").unwrap();
        assert_eq!(result.removed, 1);
        assert!(!user_state.exists(), "用户状态目录应被清掉");

        assert_eq!(
            std::fs::read(index.join("index.sqlite")).unwrap(),
            b"derived-bytes",
            "清用户状态不得删派生索引"
        );
        assert_eq!(
            std::fs::read(&source_config).unwrap(),
            b"source-config-bytes",
            "清用户状态不得删数据源配置"
        );
    }

    #[test]
    fn clear_source_config_leaves_derived_index_and_user_state_intact() {
        let dir = temp_base("clear_source_config");
        let base = dir.path();

        let index = derived_index_dir(base);
        std::fs::create_dir_all(&index).unwrap();
        std::fs::write(index.join("index.sqlite"), b"derived-bytes").unwrap();

        let user_state = user_state_dir(base);
        std::fs::create_dir_all(&user_state).unwrap();
        std::fs::write(user_state.join("suggestions.json"), b"suggestion-bytes").unwrap();

        let source_config = source_config_path(base);
        std::fs::create_dir_all(source_config.parent().unwrap()).unwrap();
        std::fs::write(&source_config, b"source-config-bytes").unwrap();

        let result = clear_data_at(base, "sourceConfig").unwrap();
        assert_eq!(result.removed, 1);
        assert!(!source_config.exists(), "数据源配置文件应被清掉");

        assert_eq!(
            std::fs::read(index.join("index.sqlite")).unwrap(),
            b"derived-bytes",
            "清数据源配置不得删派生索引"
        );
        assert_eq!(
            std::fs::read(user_state.join("suggestions.json")).unwrap(),
            b"suggestion-bytes",
            "清数据源配置不得删用户状态"
        );
    }

    #[test]
    fn clear_source_config_removes_sources_json_only() {
        let dir = temp_base("clear_sources_json");
        let base = dir.path();

        let source_config = source_config_path(base);
        std::fs::create_dir_all(source_config.parent().unwrap()).unwrap();
        std::fs::write(&source_config, b"{\"schemaVersion\":1,\"sources\":[]}").unwrap();

        let snapshots = snapshots_dir(base);
        std::fs::create_dir_all(&snapshots).unwrap();
        std::fs::write(snapshots.join("sources-2026-01-01T00-00-00-000000Z.json"), b"{}").unwrap();

        let result = clear_data_at(base, "sourceConfig").unwrap();
        assert_eq!(result.removed, 1);
        assert!(!source_config.exists(), "sources.json 应被清掉");
        assert!(
            snapshots
                .join("sources-2026-01-01T00-00-00-000000Z.json")
                .exists(),
            "清数据源配置不得删写前快照"
        );
    }

    #[test]
    fn clear_data_on_missing_paths_is_noop_safe() {
        let dir = temp_base("clear_missing");
        let base = dir.path();

        for scope in ["derivedIndex", "userState", "sourceConfig"] {
            let result = clear_data_at(base, scope).unwrap();
            assert_eq!(result.removed, 0, "{scope} 缺失时应 no-op");
        }
    }

    #[test]
    fn clear_data_rejects_unknown_scope() {
        let dir = temp_base("clear_unknown");
        let base = dir.path();
        let err = clear_data_at(base, "everything").unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn media_playlists_round_trip_through_state_only() {
        let dir = temp_base("media_playlist");
        let base = dir.path();
        let mut config = AppConfig::default();
        config.media_playlists = Some(HashMap::from([(
            "/tmp/movies".to_string(),
            vec![MediaPlaylistEntry {
                path: "/tmp/movies/ep2.mp4".into(),
                name: "ep2.mp4".into(),
                kind: "video".into(),
                target: String::new(),
            }],
        )]));

        save_config_at(base, &config).unwrap();

        let user = read_user(base);
        assert!(
            !user.contains("mediaPlaylists"),
            "mediaPlaylists 是派生状态，不得进 user 层: {user}"
        );
        let state = std::fs::read_to_string(state_path(base)).unwrap();
        assert!(state.contains("mediaPlaylists"));
        let loaded = load_config_at(base).unwrap();
        let list = loaded
            .media_playlists
            .expect("state 层应带回 mediaPlaylists");
        assert_eq!(list.get("/tmp/movies").map(Vec::len), Some(1));
    }

    #[test]
    fn media_playlists_patch_is_rejected_as_state_only() {
        let dir = temp_base("media_playlist_patch");
        let base = dir.path();
        let err = apply_patch_at(
            base,
            &serde_json::json!({"mediaPlaylists": {"/tmp/movies": []}}),
        )
        .unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn atomic_write_failure_keeps_original_bytes() {
        let dir = temp_base("atomic");
        let base = dir.path();
        write_user(base, r#"{"theme":"warm"}"#);
        let before = read_user(base);

        // 目标路径被目录占用 → rename 必然失败
        let target = user_path(base);
        std::fs::remove_file(&target).unwrap();
        std::fs::create_dir(&target).unwrap();

        let err = atomic_write(&target, b"{\"theme\":\"dark\"}").unwrap_err();
        assert!(matches!(err, AppError::Io { .. }));

        std::fs::remove_dir(&target).unwrap();
        std::fs::write(&target, &before).unwrap();
        assert_eq!(read_user(base), before);

        // 目录里不残留临时文件
        let leftovers: Vec<_> = std::fs::read_dir(target.parent().unwrap())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".tmp-"))
            .collect();
        assert!(leftovers.is_empty(), "临时文件未清理: {leftovers:?}");
    }

    #[test]
    fn invalid_font_size_is_rejected_without_writing() {
        let dir = temp_base("validate");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);
        let before = read_user(base);

        let mut config = AppConfig::default();
        config.font_size = Some(200.0);
        let err = save_config_at(base, &config).unwrap_err();

        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert_eq!(read_user(base), before);
    }

    #[test]
    fn validation_covers_every_rule() {
        let mut config = AppConfig::default();
        assert!(validate_config(&config).is_ok());

        config.reader_width = Some(479.0);
        assert!(validate_config(&config).is_err());
        config.reader_width = Some(2400.0);
        assert!(validate_config(&config).is_ok());
        config.reader_width = Some(4096.0);
        assert!(validate_config(&config).is_ok());

        config.theme = Some("neon".into());
        assert!(validate_config(&config).is_err());
        config.theme = Some("warm".into());
        assert!(validate_config(&config).is_ok());

        config.ai_confirm_density = Some("sometimes".into());
        assert!(validate_config(&config).is_err());
        config.ai_confirm_density = None;

        // browserSleep（BR-12）：缺省合法；0 拒绝；A>=B 拒绝。
        assert!(validate_config(&config).is_ok());
        config.browser_sleep = Some(BrowserSleepSettings {
            suspend_after_minutes: Some(0),
            destroy_after_hours: None,
        });
        assert!(validate_config(&config).is_err());
        config.browser_sleep = Some(BrowserSleepSettings {
            suspend_after_minutes: None,
            destroy_after_hours: Some(0),
        });
        assert!(validate_config(&config).is_err());
        config.browser_sleep = Some(BrowserSleepSettings {
            suspend_after_minutes: Some(2000),
            destroy_after_hours: Some(24),
        });
        assert!(validate_config(&config).is_err());
        config.browser_sleep = Some(BrowserSleepSettings {
            suspend_after_minutes: Some(30),
            destroy_after_hours: Some(24),
        });
        assert!(validate_config(&config).is_ok());
        config.ai_confirm_density = Some("always".into());
        assert!(validate_config(&config).is_ok());

        // browserLinkRouting（BR-16）：缺省合法；枚举外拒绝。
        config.browser_link_routing = Some(BrowserLinkRoutingSettings {
            policy: Some("new-tab".into()),
        });
        assert!(validate_config(&config).is_ok());
        config.browser_link_routing = Some(BrowserLinkRoutingSettings {
            policy: Some("current-tab".into()),
        });
        assert!(validate_config(&config).is_ok());
        config.browser_link_routing = Some(BrowserLinkRoutingSettings {
            policy: Some("bogus".into()),
        });
        assert!(validate_config(&config).is_err());
        config.browser_link_routing = Some(BrowserLinkRoutingSettings { policy: None });
        assert!(validate_config(&config).is_ok());
        config.browser_link_routing = None;

        // browserHome（BR-21）：None/空 = 初始页；合法 URL 过；非法/非 http 拒。
        assert!(validate_config(&config).is_ok());
        config.browser_home = Some("".into());
        assert!(validate_config(&config).is_ok());
        config.browser_home = Some("https://home.example.com".into());
        assert!(validate_config(&config).is_ok());
        config.browser_home = Some("不是网址".into());
        assert!(validate_config(&config).is_err());
        config.browser_home = Some("ftp://home.example.com".into());
        assert!(validate_config(&config).is_err());
        config.browser_home = None;

        for skin in ["paper", "indigo", "moss", "clay", "plain"] {
            config.reader_skin = Some(skin.into());
            assert!(validate_config(&config).is_ok(), "{skin} 应被接受");
        }
        config.reader_skin = Some("neon".into());
        assert!(validate_config(&config).is_err());
        config.reader_skin = Some("paper".into());
        assert!(validate_config(&config).is_ok());

        config.horizontal_split_ratio = Some(1.5);
        assert!(validate_config(&config).is_err());
        config.horizontal_split_ratio = Some(1.0);
        assert!(validate_config(&config).is_ok());

        config.sidebar_left_width = Some(-1.0);
        assert!(validate_config(&config).is_err());
        config.sidebar_left_width = Some(0.0);
        assert!(validate_config(&config).is_ok());

        config.reader_font_size = Some(7.9);
        assert!(validate_config(&config).is_err());
    }

    #[test]
    fn pane_mode_missing_is_allowed_and_valid_values_accepted() {
        let mut config = AppConfig::default();
        // 缺省（键缺失）必须放行：老配置文件无此键。
        config.pane_mode = None;
        assert!(validate_config(&config).is_ok());

        for value in ["simple", "standard", "hardcore"] {
            config.pane_mode = Some(value.into());
            assert!(validate_config(&config).is_ok(), "{value} 应被接受");
        }
    }

    #[test]
    fn pane_mode_unknown_value_rejected_without_writing() {
        let dir = temp_base("pane_mode");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);
        let before = read_user(base);

        let mut config = AppConfig::default();
        config.pane_mode = Some("ultra".into());
        let err = save_config_at(base, &config).unwrap_err();

        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert_eq!(read_user(base), before, "拒绝后 user 层必须零写盘");
    }

    #[test]
    fn reader_skin_unknown_rejected_without_writing() {
        let dir = temp_base("reader_skin");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);
        let before = read_user(base);

        let mut config = AppConfig::default();
        config.reader_skin = Some("neon".into());
        let err = save_config_at(base, &config).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(
            format!("{err:?}").contains("readerSkin"),
            "错误应指明 readerSkin: {err:?}"
        );
        assert_eq!(read_user(base), before, "拒绝后 user 层必须零写盘");
    }

    #[test]
    fn pane_scale_missing_is_allowed_and_valid_values_accepted() {
        let mut config = AppConfig::default();
        // 缺省（键缺失）必须放行：老配置文件无此键。
        config.pane_scale = None;
        assert!(validate_config(&config).is_ok());

        for value in ["small", "medium", "large", "xlarge"] {
            config.pane_scale = Some(value.into());
            assert!(validate_config(&config).is_ok(), "{value} 应被接受");
        }
    }

    #[test]
    fn pane_scale_unknown_value_rejected_without_writing() {
        let dir = temp_base("pane_scale");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);
        let before = read_user(base);

        let mut config = AppConfig::default();
        config.pane_scale = Some("huge".into());
        let err = save_config_at(base, &config).unwrap_err();

        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert_eq!(read_user(base), before, "拒绝后 user 层必须零写盘");
    }

    #[test]
    fn twelve_saves_keep_newest_ten_snapshots() {
        let dir = temp_base("prune");
        let base = dir.path();
        let mut config = AppConfig::default();

        for i in 0..12 {
            config.font_size = Some(10.0 + i as f64);
            save_config_at(base, &config).unwrap();
        }

        let snapshots = list_snapshots(base).unwrap();
        assert_eq!(snapshots.len(), 10, "快照数应为 10: {snapshots:?}");

        // 最新一份快照是第 11 次保存前的状态（fontSize = 20）
        let newest = snapshots.last().unwrap();
        let data = std::fs::read_to_string(snapshots_dir(base).join(newest)).unwrap();
        assert!(data.contains("\"fontSize\": 20.0"), "got {data}");
        // 最旧一份应是第 2 次保存前的状态（fontSize = 11）
        let oldest = &snapshots[0];
        let data = std::fs::read_to_string(snapshots_dir(base).join(oldest)).unwrap();
        assert!(data.contains("\"fontSize\": 11.0"), "got {data}");
    }

    #[test]
    fn restore_snapshots_current_state_first() {
        let dir = temp_base("restore");
        let base = dir.path();
        let mut config = AppConfig::default();
        config.theme = Some("light".into());
        save_config_at(base, &config).unwrap();

        config.theme = Some("dark".into());
        save_config_at(base, &config).unwrap();
        let snapshots = list_snapshots(base).unwrap();
        // 最新快照保存的是 light 状态
        let light_snapshot = snapshots.last().unwrap().clone();

        config.theme = Some("warm".into());
        save_config_at(base, &config).unwrap();

        let restored = restore_snapshot(base, &light_snapshot).unwrap();
        assert_eq!(restored.theme.as_deref(), Some("light"));

        // 恢复前的 warm 状态已作为新快照存在
        let after = list_snapshots(base).unwrap();
        assert!(after.len() > snapshots.len());
        let newest = after.last().unwrap();
        let data = std::fs::read_to_string(snapshots_dir(base).join(newest)).unwrap();
        assert!(data.contains("\"warm\""), "got {data}");
    }

    #[test]
    fn restore_rejects_path_traversal() {
        let dir = temp_base("traversal");
        let base = dir.path();
        for name in [
            "../settings.json",
            "settings-x/../y.json",
            "other.json",
            "settings-a b.json",
        ] {
            let err = restore_snapshot(base, name).unwrap_err();
            assert!(
                matches!(err, AppError::Validation { .. }),
                "{name} → {err:?}"
            );
        }
    }

    #[test]
    fn legacy_config_is_split_and_migration_is_idempotent() {
        let dir = temp_base("legacy");
        let base = dir.path();
        std::fs::write(
            legacy_path(base),
            r#"{"theme":"dark","fontSize":19.0,"recentFiles":[{"path":"/tmp/a.md","title":"a.md","openedAt":"2026-01-01T00:00:00Z"}],"scrollPositions":{}}"#,
        )
        .unwrap();

        let config = load_config_at(base).unwrap();
        assert_eq!(config.theme.as_deref(), Some("dark"));
        assert_eq!(config.font_size, Some(19.0));
        assert_eq!(config.recent_files.as_ref().unwrap().len(), 1);

        let user = read_user(base);
        assert!(!user.contains("recentFiles"));
        assert!(state_path(base).exists());
        assert!(legacy_path(base).exists(), "旧文件应保留");

        // 二次加载不重复迁移，也不覆盖用户后续修改
        write_user(base, r#"{"theme":"warm"}"#);
        let again = load_config_at(base).unwrap();
        assert_eq!(again.theme.as_deref(), Some("warm"));
        assert!(read_user(base).contains("warm"));
    }

    #[test]
    fn defaults_layer_is_created_once() {
        let dir = temp_base("defaults");
        let base = dir.path();
        load_config_at(base).unwrap();
        let path = defaults_path(base);
        assert!(path.exists());

        // 已存在的 defaults 不再被覆盖（用户/测试改过也保留）
        std::fs::write(&path, r#"{"theme":"light"}"#).unwrap();
        let config = load_config_at(base).unwrap();
        assert_eq!(config.theme.as_deref(), Some("light"));
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            r#"{"theme":"light"}"#
        );
        // 其余键仍来自代码内默认
        assert_eq!(config.font_size, Some(17.0));
    }

    #[test]
    fn state_layer_supplies_recent_files() {
        let dir = temp_base("state");
        let base = dir.path();
        write_user(base, r#"{"theme":"dark"}"#);
        std::fs::create_dir_all(state_path(base).parent().unwrap()).unwrap();
        std::fs::write(
            state_path(base),
            r#"{"recentFiles":[{"path":"/tmp/b.md","title":"b.md","openedAt":"2026-01-02T00:00:00Z"}],"scrollPositions":{}}"#,
        )
        .unwrap();

        let config = load_config_at(base).unwrap();
        assert_eq!(config.theme.as_deref(), Some("dark"));
        let recent = config.recent_files.unwrap();
        assert_eq!(recent.len(), 1);
        assert_eq!(recent[0].path, "/tmp/b.md");
    }

    #[test]
    fn embed_scroll_positions_round_trip_and_stay_out_of_user_file() {
        let dir = temp_base("embed_freeze");
        let base = dir.path();

        // 老配置无该字段 → 默认空表，读得进。
        write_user(base, r#"{"theme":"dark"}"#);
        assert!(load_config_at(base)
            .unwrap()
            .embed_scroll_positions
            .unwrap()
            .is_empty());

        let mut config = AppConfig::default();
        config.embed_scroll_positions = Some(HashMap::from([(
            "/tmp/doc.md\u{0}assets/note.md".into(),
            ScrollPosition {
                scroll_pos: 120.0,
                content_height: 900.0,
            },
        )]));
        save_config_at(base, &config).unwrap();

        let user = read_user(base);
        assert!(
            !user.contains("embedScrollPositions"),
            "user 层不应含 embedScrollPositions: {user}"
        );
        let state = std::fs::read_to_string(state_path(base)).unwrap();
        assert!(state.contains("embedScrollPositions"));
        let loaded = load_config_at(base).unwrap();
        let table = loaded.embed_scroll_positions.unwrap();
        let hit = table.get("/tmp/doc.md\u{0}assets/note.md").unwrap();
        assert_eq!(hit.scroll_pos, 120.0);
        assert_eq!(hit.content_height, 900.0);
    }

    #[test]
    fn rail_view_spec_round_trips_and_defaults_for_old_configs() {
        let dir = temp_base("rail");
        let base = dir.path();

        // 老配置（无字段）→ 默认 None，读得进
        write_user(base, r#"{"theme":"dark"}"#);
        assert_eq!(load_config_at(base).unwrap().rail_view_spec, None);

        // 写入规格 → 落盘 → 读回严格相等
        let mut config = AppConfig::default();
        config.rail_view_spec = Some(RailViewSpec {
            layout: Some("tabs".into()),
            density: Some("compact".into()),
            card_height: Some(112.0),
        });
        save_config_at(base, &config).unwrap();
        let user = read_user(base);
        assert!(
            user.contains("railViewSpec"),
            "user 层应含 railViewSpec: {user}"
        );
        let loaded = load_config_at(base).unwrap().rail_view_spec.unwrap();
        assert_eq!(loaded.layout.as_deref(), Some("tabs"));
        assert_eq!(loaded.density.as_deref(), Some("compact"));
        assert_eq!(loaded.card_height, Some(112.0));

        // 非法取值被校验拦下，不落盘
        config.rail_view_spec = Some(RailViewSpec {
            layout: Some("diagonal".into()),
            density: Some("comfortable".into()),
            card_height: None,
        });
        assert!(validate_config(&config).is_err());

        // 卡片高度越界同样拦下
        config.rail_view_spec = Some(RailViewSpec {
            layout: Some("stacked".into()),
            density: Some("card".into()),
            card_height: Some(200.0),
        });
        assert!(validate_config(&config).is_err());
    }

    #[test]
    fn rail_pin_hidden_round_trips_and_defaults_for_old_configs() {
        let dir = temp_base("rail_pin_hidden");
        let base = dir.path();

        write_user(base, r#"{"theme":"dark"}"#);
        assert_eq!(load_config_at(base).unwrap().rail_pin_hidden, None);

        let mut config = AppConfig::default();
        config.rail_pin_hidden = Some(true);
        save_config_at(base, &config).unwrap();
        let user = read_user(base);
        assert!(
            user.contains("railPinHidden"),
            "user 层应含 railPinHidden: {user}"
        );
        assert_eq!(load_config_at(base).unwrap().rail_pin_hidden, Some(true));

        config.rail_pin_hidden = Some(false);
        save_config_at(base, &config).unwrap();
        assert_eq!(load_config_at(base).unwrap().rail_pin_hidden, Some(false));
    }

    #[test]
    fn search_hover_preview_round_trips_and_defaults_for_old_configs() {
        let dir = temp_base("search_hover_preview");
        let base = dir.path();

        write_user(base, r#"{"theme":"dark"}"#);
        assert_eq!(load_config_at(base).unwrap().search_hover_preview, None);

        let mut config = AppConfig::default();
        config.search_hover_preview = Some(true);
        save_config_at(base, &config).unwrap();
        let user = read_user(base);
        assert!(
            user.contains("searchHoverPreview"),
            "user 层应含 searchHoverPreview: {user}"
        );
        assert_eq!(
            load_config_at(base).unwrap().search_hover_preview,
            Some(true)
        );

        config.search_hover_preview = Some(false);
        save_config_at(base, &config).unwrap();
        assert_eq!(
            load_config_at(base).unwrap().search_hover_preview,
            Some(false)
        );
    }

    #[test]
    fn preview_settings_round_trips_and_defaults_for_old_configs() {
        let dir = temp_base("preview");
        let base = dir.path();

        // 老配置（无字段）→ None，读得进
        write_user(base, r#"{"theme":"dark"}"#);
        assert_eq!(load_config_at(base).unwrap().preview_settings, None);

        // 写入开关 → 落盘 → 读回严格相等
        let mut config = AppConfig::default();
        config.preview_settings = Some(PreviewSettings {
            rail_hover: Some(false),
            grid_mode: Some("hover".into()),
            enabled: Some(true),
        });
        save_config_at(base, &config).unwrap();
        let user = read_user(base);
        assert!(
            user.contains("previewSettings"),
            "user 层应含 previewSettings: {user}"
        );
        let loaded = load_config_at(base).unwrap().preview_settings.unwrap();
        assert_eq!(loaded.rail_hover, Some(false));
        assert_eq!(loaded.grid_mode.as_deref(), Some("hover"));
        assert_eq!(loaded.enabled, Some(true));

        // 非法 gridMode 被校验拦下，不落盘
        config.preview_settings = Some(PreviewSettings {
            rail_hover: Some(true),
            grid_mode: Some("diagonal".into()),
            enabled: Some(true),
        });
        assert!(validate_config(&config).is_err());

        config.preview_settings = Some(PreviewSettings {
            rail_hover: Some(true),
            grid_mode: Some("off".into()),
            enabled: Some(false),
        });
        assert!(validate_config(&config).is_ok());
    }

    #[test]
    fn ai_view_spec_round_trips_and_defaults_for_old_configs() {
        let dir = temp_base("aispec");
        let base = dir.path();

        // 老配置（无字段）→ None，读得进
        write_user(base, r#"{"theme":"dark"}"#);
        assert_eq!(load_config_at(base).unwrap().ai_view_spec, None);

        // 完整规格 → 落盘 → 读回严格相等
        let mut config = AppConfig::default();
        config.ai_view_spec = Some(AiViewSpec {
            rail_layout: Some("tabs".into()),
            rail_density: Some("compact".into()),
            rail_card_height: Some(112.0),
            block_colors: Some(false),
            icon_label: Some("icon".into()),
            preview_enabled: Some(false),
            rail_pinned_width: Some(300.0),
            grid_mode: Some("list".into()),
            grid_grouping: Some("type".into()),
            grid_sort: Some("name".into()),
            unread_only: Some(true),
            theme_groups: Some(true),
            pinned_and_recent_only: Some(true),
            pinned_segment_scale: Some(1.25),
        });
        save_config_at(base, &config).unwrap();
        let user = read_user(base);
        assert!(
            user.contains("aiViewSpec"),
            "user 层应含 aiViewSpec: {user}"
        );
        let loaded = load_config_at(base).unwrap().ai_view_spec.unwrap();
        assert_eq!(loaded.rail_layout.as_deref(), Some("tabs"));
        assert_eq!(loaded.grid_mode.as_deref(), Some("list"));
        assert_eq!(loaded.grid_grouping.as_deref(), Some("type"));
        assert_eq!(loaded.grid_sort.as_deref(), Some("name"));
        assert_eq!(loaded.icon_label.as_deref(), Some("icon"));
        assert_eq!(loaded.preview_enabled, Some(false));
        assert_eq!(loaded.rail_pinned_width, Some(300.0));
        assert_eq!(loaded.pinned_segment_scale, Some(1.25));

        // 非法枚举被校验拦下，不落盘
        let valid = config.ai_view_spec.clone().unwrap();
        config.ai_view_spec = Some(AiViewSpec {
            rail_layout: Some("diagonal".into()),
            ..valid.clone()
        });
        assert!(validate_config(&config).is_err());

        config.ai_view_spec = Some(AiViewSpec {
            grid_sort: Some("size".into()),
            ..valid.clone()
        });
        assert!(validate_config(&config).is_err());

        // 越界数值同样拦下
        config.ai_view_spec = Some(AiViewSpec {
            rail_layout: Some("stacked".into()),
            pinned_segment_scale: Some(2.0),
            ..valid
        });
        assert!(validate_config(&config).is_err());
    }

    #[test]
    fn html_toolbar_items_accepts_subset_and_rejects_bad_input() {
        let mut config = AppConfig::default();
        config.html_toolbar_items = Some(vec!["format-bold".into(), "ai-polish".into()]);
        assert!(validate_config(&config).is_ok());

        config.html_toolbar_items = Some(vec!["format-bold".into(), "nope".into()]);
        assert!(validate_config(&config).is_err());

        config.html_toolbar_items = Some(vec!["format-bold".into(), "format-bold".into()]);
        assert!(validate_config(&config).is_err());

        config.html_toolbar_items = Some(Vec::new());
        assert!(validate_config(&config).is_err());
    }

    #[test]
    fn roulette_sectors_accepts_subset_and_rejects_bad_input() {
        let mut config = AppConfig::default();
        config.roulette_sectors = Some(vec!["format".into(), "smart".into()]);
        assert!(validate_config(&config).is_ok());

        config.roulette_sectors = Some(vec!["format".into(), "nope".into()]);
        assert!(validate_config(&config).is_err());

        config.roulette_sectors = Some(vec!["format".into(), "format".into()]);
        assert!(validate_config(&config).is_err());

        config.roulette_sectors = Some(Vec::new());
        assert!(validate_config(&config).is_err());
    }

    #[test]
    fn roulette_form_and_position_accept_good_and_reject_bad() {
        let mut config = AppConfig::default();
        config.roulette_hotkey = Some("Mod+Shift+Space".into());
        config.roulette_form = Some("hub".into());
        config.roulette_position = Some(RoulettePosition { x: 120.0, y: -40.0 });
        assert!(validate_config(&config).is_ok());

        // 形态白名单：core/full 是设计稿旧名，落库只认 hub/disk
        config.roulette_form = Some("core".into());
        assert!(validate_config(&config).is_err());
        config.roulette_form = Some("full".into());
        assert!(validate_config(&config).is_err());

        // 位置必须有限且夹在合法范围内
        config.roulette_form = Some("disk".into());
        config.roulette_position = Some(RoulettePosition {
            x: f64::NAN,
            y: 0.0,
        });
        assert!(validate_config(&config).is_err());
        config.roulette_position = Some(RoulettePosition {
            x: 0.0,
            y: f64::INFINITY,
        });
        assert!(validate_config(&config).is_err());
        config.roulette_position = Some(RoulettePosition { x: 99999.0, y: 0.0 });
        assert!(validate_config(&config).is_err());
    }

    #[test]
    fn roulette_new_fields_default_none_for_old_configs() {
        let dir = temp_base("roulette21");
        let base = dir.path();
        write_user(base, r#"{"theme":"dark"}"#);
        let loaded = load_config_at(base).unwrap();
        assert_eq!(loaded.roulette_hotkey, None);
        assert_eq!(loaded.roulette_form, None);
        assert_eq!(loaded.roulette_position, None);
    }

    #[test]
    fn notice_duration_accepts_good_and_rejects_bad() {
        let mut config = AppConfig::default();
        assert_eq!(config.notice_duration, None);
        assert!(validate_config(&config).is_ok());

        for good in [0.1, 1.5, 3.0, 10.0] {
            config.notice_duration = Some(good);
            assert!(validate_config(&config).is_ok(), "{good} 应被接受");
        }

        for bad in [
            0.0,
            0.05,
            1.55,
            10.1,
            f64::NAN,
            f64::INFINITY,
            f64::NEG_INFINITY,
        ] {
            config.notice_duration = Some(bad);
            assert!(validate_config(&config).is_err(), "{bad} 应被拒绝");
        }
    }

    #[test]
    fn notice_duration_round_trips_and_snapshot_restores() {
        let dir = temp_base("notice");
        let base = dir.path();
        write_user(base, r#"{"theme":"dark"}"#);
        assert_eq!(load_config_at(base).unwrap().notice_duration, None);

        let mut config = AppConfig::default();
        config.notice_duration = Some(1.5);
        save_config_at(base, &config).unwrap();
        let user = read_user(base);
        assert!(
            user.contains("\"noticeDuration\": 1.5"),
            "user 层应含 noticeDuration: {user}"
        );
        assert_eq!(load_config_at(base).unwrap().notice_duration, Some(1.5));

        // 改成 5.0 后，最新快照仍是 1.5 保存前的状态
        config.notice_duration = Some(5.0);
        save_config_at(base, &config).unwrap();
        let snapshots = list_snapshots(base).unwrap();
        let snap = snapshots.last().unwrap().clone();
        let restored = restore_snapshot(base, &snap).unwrap();
        assert_eq!(restored.notice_duration, Some(1.5));

        // 非法值：校验拦下，user 文件字节不变
        let before = read_user(base);
        config.notice_duration = Some(1.55);
        assert!(validate_config(&config).is_err());
        assert!(save_config_at(base, &config).is_err());
        assert_eq!(read_user(base), before);
    }

    #[test]
    fn heading_fonts_round_trips_and_rejects_bad_input() {
        let dir = temp_base("heading_fonts");
        let base = dir.path();

        // 老配置（无字段）→ None，读得进
        write_user(base, r#"{"theme":"dark"}"#);
        assert_eq!(load_config_at(base).unwrap().heading_fonts, None);

        let mut config = AppConfig::default();
        config.heading_fonts = Some(HeadingFonts {
            h1: Some("PingFang SC".into()),
            h2: None,
            h3: None,
            h4: None,
            h5: None,
            h6: None,
        });
        assert!(validate_config(&config).is_ok());
        save_config_at(base, &config).unwrap();
        let user = read_user(base);
        assert!(
            user.contains("headingFonts"),
            "user 层应含 headingFonts: {user}"
        );
        let loaded = load_config_at(base).unwrap().heading_fonts.unwrap();
        assert_eq!(loaded.h1.as_deref(), Some("PingFang SC"));
        assert_eq!(loaded.h2, None);

        // 空白值被拒
        config.heading_fonts = Some(HeadingFonts {
            h1: Some("   ".into()),
            ..loaded.clone()
        });
        assert!(validate_config(&config).is_err());

        // CSS 结构字符被拒
        config.heading_fonts = Some(HeadingFonts {
            h1: Some("Bad{Font}".into()),
            ..loaded.clone()
        });
        assert!(validate_config(&config).is_err());

        // 控制字符被拒
        config.heading_fonts = Some(HeadingFonts {
            h1: Some("A\nB".into()),
            ..loaded
        });
        assert!(validate_config(&config).is_err());
    }

    #[test]
    fn body_font_round_trips_and_rejects_bad_input() {
        let dir = temp_base("body_font");
        let base = dir.path();

        write_user(base, r#"{"theme":"dark"}"#);
        assert_eq!(load_config_at(base).unwrap().body_font, None);

        let mut config = AppConfig::default();
        config.body_font = Some("Songti SC".into());
        assert!(validate_config(&config).is_ok());
        save_config_at(base, &config).unwrap();
        let user = read_user(base);
        assert!(user.contains("bodyFont"), "user 层应含 bodyFont: {user}");
        assert_eq!(
            load_config_at(base).unwrap().body_font.as_deref(),
            Some("Songti SC")
        );

        for bad in ["   ", "Bad{Font}", "A\nB", &"x".repeat(301)] {
            let before = read_user(base);
            config.body_font = Some(bad.into());
            assert!(validate_config(&config).is_err(), "{bad:?} 应被拒绝");
            assert!(save_config_at(base, &config).is_err());
            assert_eq!(read_user(base), before, "拒绝后 user 层必须零写盘");
        }

        config.body_font = None;
        save_config_at(base, &config).unwrap();
        assert_eq!(load_config_at(base).unwrap().body_font, None);
    }

    #[test]
    fn property_bar_round_trips_and_rejects_bad_input() {
        let dir = temp_base("property_bar");
        let base = dir.path();

        // 老配置（无字段）→ None，读得进
        write_user(base, r#"{"theme":"dark"}"#);
        assert_eq!(load_config_at(base).unwrap().property_bar, None);

        let mut config = AppConfig::default();
        config.property_bar = Some(PropertyBar {
            display_style: Some("dual".into()),
            display_default: Some(PropertyBarDefault {
                preview: Some("collapse".into()),
                edit: Some("hide".into()),
            }),
            new_doc_visible: Some(false),
        });
        assert!(validate_config(&config).is_ok());
        save_config_at(base, &config).unwrap();
        let user = read_user(base);
        assert!(
            user.contains("propertyBar"),
            "user 层应含 propertyBar: {user}"
        );
        let loaded = load_config_at(base).unwrap().property_bar.unwrap();
        assert_eq!(loaded.display_style.as_deref(), Some("dual"));
        assert_eq!(
            loaded.display_default.as_ref().unwrap().preview.as_deref(),
            Some("collapse")
        );
        assert_eq!(
            loaded.display_default.as_ref().unwrap().edit.as_deref(),
            Some("hide")
        );
        assert_eq!(loaded.new_doc_visible, Some(false));

        // 越界枚举被校验拦下，不落盘
        let before = read_user(base);
        config.property_bar = Some(PropertyBar {
            display_style: Some("stacked".into()),
            ..loaded.clone()
        });
        assert!(validate_config(&config).is_err());
        assert!(save_config_at(base, &config).is_err());
        assert_eq!(read_user(base), before);

        config.property_bar = Some(PropertyBar {
            display_default: Some(PropertyBarDefault {
                preview: Some("fold".into()),
                edit: Some("show".into()),
            }),
            ..loaded.clone()
        });
        assert!(validate_config(&config).is_err());

        // 快照回滚：改成 list 保存后，恢复上一个快照回到 dual
        config.property_bar = Some(PropertyBar {
            display_style: Some("list".into()),
            ..loaded.clone()
        });
        save_config_at(base, &config).unwrap();
        let snapshots = list_snapshots(base).unwrap();
        let snap = snapshots.last().unwrap().clone();
        let restored = restore_snapshot(base, &snap).unwrap();
        assert_eq!(
            restored.property_bar.unwrap().display_style.as_deref(),
            Some("dual")
        );
    }

    #[test]
    fn doc_property_variant_round_trips_and_rejects_bad_input() {
        let dir = temp_base("doc_property_variant");
        let base = dir.path();

        write_user(base, r#"{"theme":"dark"}"#);
        assert_eq!(load_config_at(base).unwrap().doc_property_variant, None);

        let mut config = AppConfig::default();
        config.doc_property_variant = Some("B".into());
        assert!(validate_config(&config).is_ok());
        save_config_at(base, &config).unwrap();
        let user = read_user(base);
        assert!(
            user.contains("docPropertyVariant"),
            "user 层应含 docPropertyVariant: {user}"
        );
        assert_eq!(
            load_config_at(base)
                .unwrap()
                .doc_property_variant
                .as_deref(),
            Some("B")
        );

        let before = read_user(base);
        config.doc_property_variant = Some("stacked".into());
        assert!(validate_config(&config).is_err());
        assert!(save_config_at(base, &config).is_err());
        assert_eq!(read_user(base), before);
    }

    #[test]
    fn search_panel_round_trips_and_rejects_bad_input() {
        let dir = temp_base("search_panel");
        let base = dir.path();

        write_user(base, r#"{"theme":"dark"}"#);
        assert_eq!(load_config_at(base).unwrap().search_panel, None);

        let mut config = AppConfig::default();
        config.search_panel = Some(SearchPanel {
            default_pos: Some("right".into()),
        });
        assert!(validate_config(&config).is_ok());
        save_config_at(base, &config).unwrap();
        let user = read_user(base);
        assert!(
            user.contains("searchPanel"),
            "user 层应含 searchPanel: {user}"
        );
        assert_eq!(
            load_config_at(base)
                .unwrap()
                .search_panel
                .unwrap()
                .default_pos,
            Some("right".into())
        );

        // 越界枚举被校验拦下，不落盘
        let before = read_user(base);
        config.search_panel = Some(SearchPanel {
            default_pos: Some("top".into()),
        });
        assert!(validate_config(&config).is_err());
        assert!(save_config_at(base, &config).is_err());
        assert_eq!(read_user(base), before);

        // 快照回滚：改成 left 保存后，恢复上一个快照回到 right
        config.search_panel = Some(SearchPanel {
            default_pos: Some("left".into()),
        });
        save_config_at(base, &config).unwrap();
        let snapshots = list_snapshots(base).unwrap();
        let snap = snapshots.last().unwrap().clone();
        let restored = restore_snapshot(base, &snap).unwrap();
        assert_eq!(
            restored.search_panel.unwrap().default_pos,
            Some("right".into())
        );
    }

    #[test]
    fn prop_templates_round_trip_validate_and_rollback() {
        let dir = temp_base("prop_templates");
        let base = dir.path();

        write_user(base, r#"{"theme":"dark"}"#);
        assert_eq!(load_config_at(base).unwrap().prop_templates, None);

        let mut config = AppConfig::default();
        config.prop_templates = Some(vec![
            PropTemplate {
                name: Some("通用".into()),
                fields: Some(vec![
                    PropTemplateField {
                        key: Some("category".into()),
                        field_type: Some("select".into()),
                        value: Some(serde_json::json!("设计")),
                    },
                    PropTemplateField {
                        key: Some("author".into()),
                        field_type: Some("text".into()),
                        value: None,
                    },
                ]),
            },
            PropTemplate {
                name: Some("自定义".into()),
                fields: Some(vec![PropTemplateField {
                    key: Some("优先级".into()),
                    field_type: Some("select".into()),
                    value: Some(serde_json::json!("中")),
                }]),
            },
        ]);
        assert!(validate_config(&config).is_ok());
        save_config_at(base, &config).unwrap();
        let user = read_user(base);
        assert!(
            user.contains("propTemplates"),
            "user 层应含 propTemplates: {user}"
        );
        let loaded = load_config_at(base).unwrap().prop_templates.unwrap();
        assert_eq!(loaded.len(), 2);
        assert_eq!(loaded[0].name.as_deref(), Some("通用"));
        assert_eq!(
            loaded[0].fields.as_ref().unwrap()[0].key.as_deref(),
            Some("category")
        );
        assert_eq!(
            loaded[0].fields.as_ref().unwrap()[0].field_type.as_deref(),
            Some("select")
        );

        let before = read_user(base);
        let bad_templates = vec![
            PropTemplate {
                name: Some("  ".into()),
                fields: None,
            },
            PropTemplate {
                name: Some("x".into()),
                fields: Some(vec![PropTemplateField {
                    key: Some("".into()),
                    field_type: None,
                    value: None,
                }]),
            },
            PropTemplate {
                name: Some("x".into()),
                fields: Some(vec![PropTemplateField {
                    key: Some("a:b".into()),
                    field_type: None,
                    value: None,
                }]),
            },
            PropTemplate {
                name: Some("x".into()),
                fields: Some(vec![PropTemplateField {
                    key: Some("a#b".into()),
                    field_type: None,
                    value: None,
                }]),
            },
            PropTemplate {
                name: Some("x".into()),
                fields: Some(vec![PropTemplateField {
                    key: Some("a".into()),
                    field_type: Some("color".into()),
                    value: None,
                }]),
            },
        ];
        for bad in bad_templates {
            config.prop_templates = Some(vec![bad]);
            assert!(validate_config(&config).is_err());
            assert!(save_config_at(base, &config).is_err());
            assert_eq!(read_user(base), before);
        }

        config.prop_templates = Some(vec![PropTemplate {
            name: Some("通用".into()),
            fields: Some(vec![]),
        }]);
        save_config_at(base, &config).unwrap();
        let snapshots = list_snapshots(base).unwrap();
        let snap = snapshots.last().unwrap().clone();
        let restored = restore_snapshot(base, &snap).unwrap();
        assert_eq!(restored.prop_templates.unwrap().len(), 2);
    }

    #[test]
    fn prop_alias_map_round_trip_validate_and_rollback() {
        let dir = temp_base("prop_alias_map");
        let base = dir.path();

        write_user(base, r#"{"theme":"dark"}"#);
        assert_eq!(load_config_at(base).unwrap().prop_alias_map, None);

        let mut config = AppConfig::default();
        let mut map = HashMap::new();
        map.insert("customdate".to_string(), "date".to_string());
        map.insert("customtags".to_string(), "array".to_string());
        config.prop_alias_map = Some(map);
        assert!(validate_config(&config).is_ok());
        save_config_at(base, &config).unwrap();
        let user = read_user(base);
        assert!(
            user.contains("propAliasMap"),
            "user 层应含 propAliasMap: {user}"
        );
        let loaded = load_config_at(base).unwrap().prop_alias_map.unwrap();
        assert_eq!(loaded.get("customdate").map(String::as_str), Some("date"));

        let before = read_user(base);
        let mut bad_type = HashMap::new();
        bad_type.insert("customdate".to_string(), "color".to_string());
        config.prop_alias_map = Some(bad_type);
        assert!(validate_config(&config).is_err());
        assert!(save_config_at(base, &config).is_err());
        assert_eq!(read_user(base), before);

        for key in ["", "a:b", "a#b"] {
            let mut bad_key = HashMap::new();
            bad_key.insert(key.to_string(), "text".to_string());
            config.prop_alias_map = Some(bad_key);
            assert!(validate_config(&config).is_err(), "键 {key:?} 应拒绝");
            assert!(save_config_at(base, &config).is_err());
            assert_eq!(read_user(base), before);
        }

        config.prop_alias_map = None;
        save_config_at(base, &config).unwrap();
        let snapshots = list_snapshots(base).unwrap();
        let snap = snapshots.last().unwrap().clone();
        let restored = restore_snapshot(base, &snap).unwrap();
        assert_eq!(
            restored
                .prop_alias_map
                .unwrap()
                .get("customdate")
                .map(String::as_str),
            Some("date")
        );
    }

    // ── 补丁写边界与 state 保护（CF-7 / design §D1 §D2）──────────────

    fn write_state(base: &Path, json: &str) {
        let path = state_path(base);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, json).unwrap();
    }

    fn read_state(base: &Path) -> String {
        std::fs::read_to_string(state_path(base)).unwrap()
    }

    #[test]
    fn patch_keeps_state_file_byte_identical() {
        let dir = temp_base("patch_state");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);
        let state_json = r#"{"recentFiles":[{"path":"/tmp/a.md","title":"a.md","openedAt":"2026-01-01T00:00:00Z"}],"scrollPositions":{}}"#;
        write_state(base, state_json);
        let before = read_state(base);

        let patched = apply_patch_at(base, &serde_json::json!({ "theme": "dark" })).unwrap();

        assert_eq!(read_state(base), before, "state 层应逐字节不变");
        let recent = patched.recent_files.expect("返回值应含 recentFiles");
        assert_eq!(recent.len(), 1);
        assert_eq!(recent[0].path, "/tmp/a.md");
    }

    #[test]
    fn patch_rejects_unknown_top_level_key_without_writing() {
        let dir = temp_base("patch_unknown_top");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);
        let before = read_user(base);

        let err = apply_patch_at(base, &serde_json::json!({ "fontSizeX": 20 })).unwrap_err();

        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert_eq!(read_user(base), before, "未知顶层键不应落盘");
    }

    #[test]
    fn patch_rejects_nested_unknown_key_with_full_path() {
        let dir = temp_base("patch_unknown_nested");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);
        let before = read_user(base);

        let err = apply_patch_at(
            base,
            &serde_json::json!({ "propertyBar": { "unknownField": 1 } }),
        )
        .unwrap_err();

        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        let message = format!("{err:?}");
        assert!(
            message.contains("propertyBar.unknownField"),
            "错误应列出完整键路径: {message}"
        );
        assert_eq!(read_user(base), before, "嵌套未知键不应落盘");
    }

    #[test]
    fn patch_rejects_state_only_key_and_keeps_state() {
        let dir = temp_base("patch_state_key");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);
        write_state(base, r#"{"recentFiles":[],"scrollPositions":{}}"#);
        let state_before = read_state(base);

        let err = apply_patch_at(base, &serde_json::json!({ "recentFiles": [] })).unwrap_err();

        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert_eq!(read_state(base), state_before, "state 键不应落盘");
    }

    #[test]
    fn patch_writes_only_diff_into_user_layer() {
        let dir = temp_base("patch_diff");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);

        apply_patch_at(base, &serde_json::json!({ "fontSize": 20.0 })).unwrap();

        let user: Value = serde_json::from_str(&read_user(base)).unwrap();
        let keys: std::collections::HashSet<&str> = user
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        let mut expected = std::collections::HashSet::new();
        expected.insert("theme");
        expected.insert("fontSize");
        assert_eq!(keys, expected, "user 层应恰含原键与补丁键: {user}");
    }

    #[test]
    fn load_config_at_tolerates_unknown_keys_in_user_layer() {
        let dir = temp_base("patch_legacy_unknown");
        let base = dir.path();
        write_user(base, r#"{"theme":"dark","legacyUnknownKey":123}"#);

        let config = load_config_at(base);

        assert!(config.is_ok(), "未知键应可加载: {config:?}");
        assert_eq!(config.unwrap().theme.as_deref(), Some("dark"));
    }

    #[test]
    fn patch_allows_free_form_map_keys() {
        let dir = temp_base("patch_free_form");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);

        apply_patch_at(
            base,
            &serde_json::json!({
                "capabilities": { "mermaid": false },
                "propAliasMap": { "作者": "text" }
            }),
        )
        .unwrap();

        let user: Value = serde_json::from_str(&read_user(base)).unwrap();
        assert_eq!(user["capabilities"]["mermaid"], serde_json::json!(false));
        assert_eq!(user["propAliasMap"]["作者"], serde_json::json!("text"));
    }

    #[test]
    fn patch_state_key_error_is_specific() {
        let dir = temp_base("patch_state_specific");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);

        let err = apply_patch_at(base, &serde_json::json!({ "recentFiles": [] })).unwrap_err();

        let AppError::Validation { message, .. } = err else {
            panic!("应为校验错误，got {err:?}");
        };
        assert!(message.contains("派生状态"), "应给出专属报错: {message}");
        assert!(
            !message.contains("未知配置键"),
            "不应是通用未知键报错: {message}"
        );
    }

    #[test]
    fn patch_return_matches_load_config_at() {
        let dir = temp_base("patch_return");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);
        write_state(
            base,
            r#"{"recentFiles":[{"path":"/tmp/c.md","title":"c.md","openedAt":"2026-01-03T00:00:00Z"}],"scrollPositions":{}}"#,
        );

        let patched = apply_patch_at(base, &serde_json::json!({ "theme": "warm" })).unwrap();
        let loaded = load_config_at(base).unwrap();

        assert_eq!(patched.theme, loaded.theme);
        assert_eq!(patched.font_size, loaded.font_size);
        assert_eq!(
            patched.recent_files.unwrap()[0].path,
            loaded.recent_files.unwrap()[0].path,
            "返回值应含 state 层读取结果"
        );
    }

    #[test]
    fn patch_writes_extension_enabled_state_without_unknown_key() {
        let dir = temp_base("patch_extensions");
        let base = dir.path();
        write_user(
            base,
            r#"{"theme":"light","extensions":{"other":{"enabled":true}}}"#,
        );

        let patched = apply_patch_at(
            base,
            &serde_json::json!({ "extensions": { "demo": { "enabled": false } } }),
        )
        .expect("extensions.<id>.enabled 应被补丁边界接受，不得报未知配置键");

        assert!(!patched.extensions["demo"].enabled);
        assert!(
            patched.extensions["other"].enabled,
            "补一个包的启用态不得冲掉其他包"
        );
        let loaded = load_config_at(base).unwrap();
        assert!(!loaded.extensions["demo"].enabled);
        assert!(loaded.extensions["other"].enabled);
        let user: Value = serde_json::from_str(&read_user(base)).unwrap();
        assert_eq!(
            user["extensions"]["demo"]["enabled"],
            serde_json::json!(false)
        );
        assert_eq!(
            user["extensions"]["other"]["enabled"],
            serde_json::json!(true)
        );
    }

    #[test]
    fn default_config_serializes_extensions_as_visible_object() {
        let value = serde_json::to_value(AppConfig::default()).unwrap();
        assert!(
            value.get("extensions").and_then(Value::as_object).is_some(),
            "extensions 必须在默认序列化中可见，否则补丁白名单会漏掉它"
        );
    }

    #[test]
    fn patch_accepts_skip_serializing_option_keys() {
        // bug #1472：skip_serializing_if 字段不进 default 序列化，曾缺失于补丁边界。
        // 值均取自 validate_config 的合法取值。
        let cases: [(&str, Value); 9] = [
            ("rouletteSectors", serde_json::json!(["format"])),
            ("defaultSavePath", serde_json::json!("/tmp/docs")),
            ("rouletteHotkey", serde_json::json!("Mod+Shift+Space")),
            ("rouletteForm", serde_json::json!("hub")),
            ("noticeDuration", serde_json::json!(3.0)),
            ("railPinHidden", serde_json::json!(true)),
            ("searchHoverPreview", serde_json::json!(true)),
            ("iconLabel", serde_json::json!("auto")),
            ("paneLayout", serde_json::json!("{\"left\":true}")),
        ];
        for (key, value) in cases {
            let dir = temp_base(&format!("patch_skip_{key}"));
            let base = dir.path();
            write_user(base, r#"{"theme":"light"}"#);

            let patched = apply_patch_at(base, &serde_json::json!({ key: value.clone() }));

            assert!(patched.is_ok(), "{key} 应被补丁边界接受: {patched:?}");
            let user: Value = serde_json::from_str(&read_user(base)).unwrap();
            assert_eq!(user[key], value, "{key} 应写入 user 层");
        }
    }

    #[test]
    fn media_theme_patch_accepts_follow_and_rejects_light() {
        let dir = temp_base("media_theme");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);

        // 缺省 = None（语义 dark），补丁边界必须接受合法键。
        assert_eq!(load_config_at(base).unwrap().media_theme, None);
        let patched = apply_patch_at(base, &serde_json::json!({"mediaTheme": "follow"}))
            .expect("follow 应被接受");
        assert_eq!(patched.media_theme.as_deref(), Some("follow"));
        assert_eq!(
            load_config_at(base).unwrap().media_theme.as_deref(),
            Some("follow")
        );

        // 非法值：校验拒绝且不落盘（user 层字节不变）。
        let after_follow = read_user(base);
        let err = apply_patch_at(base, &serde_json::json!({"mediaTheme": "light"})).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert_eq!(read_user(base), after_follow);
        assert_eq!(
            load_config_at(base).unwrap().media_theme.as_deref(),
            Some("follow")
        );
        let user: Value = serde_json::from_str(&read_user(base)).unwrap();
        assert_eq!(user["mediaTheme"], serde_json::json!("follow"));
    }

    #[test]
    fn outline_size_accepts_good_and_rejects_bad() {
        let mut config = AppConfig::default();
        assert_eq!(config.outline_w, None);
        assert_eq!(config.outline_max_h, None);
        assert!(validate_config(&config).is_ok());

        for good in [160.0, 240.0, 600.0] {
            config.outline_w = Some(good);
            assert!(validate_config(&config).is_ok(), "{good} 应被接受");
        }
        for bad in [159.0, 601.0, f64::NAN, f64::INFINITY] {
            config.outline_w = Some(bad);
            assert!(validate_config(&config).is_err(), "{bad} 应被拒绝");
        }

        for good in [120.0, 420.0, 1200.0] {
            config.outline_w = None;
            config.outline_max_h = Some(good);
            assert!(validate_config(&config).is_ok(), "{good} 应被接受");
        }
        for bad in [119.0, 1201.0, f64::NAN, f64::NEG_INFINITY] {
            config.outline_max_h = Some(bad);
            assert!(validate_config(&config).is_err(), "{bad} 应被拒绝");
        }
    }

    #[test]
    fn outline_size_round_trips_and_rejects_bad_without_write() {
        let dir = temp_base("outline_size");
        let base = dir.path();

        write_user(base, r#"{"theme":"dark"}"#);
        assert_eq!(load_config_at(base).unwrap().outline_w, None);
        assert_eq!(load_config_at(base).unwrap().outline_max_h, None);

        let mut config = AppConfig::default();
        config.outline_w = Some(320.0);
        config.outline_max_h = Some(600.0);
        assert!(validate_config(&config).is_ok());
        save_config_at(base, &config).unwrap();
        let user = read_user(base);
        assert!(
            user.contains("\"outlineW\": 320"),
            "user 层应含 outlineW: {user}"
        );
        assert!(
            user.contains("\"outlineMaxH\": 600"),
            "user 层应含 outlineMaxH: {user}"
        );
        let loaded = load_config_at(base).unwrap();
        assert_eq!(loaded.outline_w, Some(320.0));
        assert_eq!(loaded.outline_max_h, Some(600.0));

        // 越界：校验拦下，user 文件字节不变。
        let before = read_user(base);
        config.outline_w = Some(100.0);
        assert!(validate_config(&config).is_err());
        assert!(save_config_at(base, &config).is_err());
        assert_eq!(read_user(base), before);
        config.outline_w = Some(320.0);
        config.outline_max_h = Some(5000.0);
        assert!(validate_config(&config).is_err());
        assert!(save_config_at(base, &config).is_err());
        assert_eq!(read_user(base), before);
    }

    #[test]
    fn outline_size_patch_accepts_and_rejects() {
        let dir = temp_base("outline_size_patch");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);

        // skip_serializing_if 字段须由 nested_defaults 登记，补丁边界才认。
        let patched = apply_patch_at(
            base,
            &serde_json::json!({"outlineW": 300, "outlineMaxH": 540}),
        )
        .expect("合法键应被补丁边界接受");
        assert_eq!(patched.outline_w, Some(300.0));
        assert_eq!(patched.outline_max_h, Some(540.0));
        let user: Value = serde_json::from_str(&read_user(base)).unwrap();
        assert_eq!(user["outlineW"], serde_json::json!(300));
        assert_eq!(user["outlineMaxH"], serde_json::json!(540));

        let after = read_user(base);
        let err = apply_patch_at(base, &serde_json::json!({"outlineW": 80})).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert_eq!(read_user(base), after);
    }

    #[test]
    fn search_float_width_accepts_good_and_rejects_bad() {
        let mut config = AppConfig::default();
        assert_eq!(config.search_float_w, None);
        assert!(validate_config(&config).is_ok());

        for good in [280.0, 300.0, 420.0, 900.0] {
            config.search_float_w = Some(good);
            assert!(validate_config(&config).is_ok(), "{good} 应被接受");
        }
        for bad in [279.0, 901.0, f64::NAN, f64::INFINITY] {
            config.search_float_w = Some(bad);
            assert!(validate_config(&config).is_err(), "{bad} 应被拒绝");
        }
    }

    #[test]
    fn search_float_width_round_trips_and_rejects_bad_without_write() {
        let dir = temp_base("search_float_width");
        let base = dir.path();

        write_user(base, r#"{"theme":"dark"}"#);
        assert_eq!(load_config_at(base).unwrap().search_float_w, None);

        let mut config = AppConfig::default();
        config.search_float_w = Some(420.0);
        assert!(validate_config(&config).is_ok());
        save_config_at(base, &config).unwrap();
        let user = read_user(base);
        assert!(
            user.contains("\"searchFloatW\": 420"),
            "user 层应含 searchFloatW: {user}"
        );
        assert_eq!(load_config_at(base).unwrap().search_float_w, Some(420.0));

        let before = read_user(base);
        config.search_float_w = Some(200.0);
        assert!(validate_config(&config).is_err());
        assert!(save_config_at(base, &config).is_err());
        assert_eq!(read_user(base), before);
    }

    #[test]
    fn search_float_width_patch_accepts_and_rejects() {
        let dir = temp_base("search_float_width_patch");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);

        let patched = apply_patch_at(base, &serde_json::json!({"searchFloatW": 420}))
            .expect("合法键应被补丁边界接受");
        assert_eq!(patched.search_float_w, Some(420.0));
        let user: Value = serde_json::from_str(&read_user(base)).unwrap();
        assert_eq!(user["searchFloatW"], serde_json::json!(420));

        let after = read_user(base);
        let err = apply_patch_at(base, &serde_json::json!({"searchFloatW": 200})).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert_eq!(read_user(base), after);
    }

    fn write_file_at(base: &Path, rel: &str, content: &[u8]) {
        let path = base.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
    }

    fn read_file_at(base: &Path, rel: &str) -> Vec<u8> {
        std::fs::read(base.join(rel)).unwrap()
    }

    #[test]
    fn migration_snapshot_covers_all_roots_and_manifest_matches_disk() {
        let dir = temp_base("mig_snap_create");
        let base = dir.path();
        write_file_at(base, "user/settings.json", br#"{"theme":"dark"}"#);
        write_file_at(base, "extensions/pkg-a/SKILL.md", b"skill a");
        write_file_at(base, "extensions/pkg-a/manifest.json", b"{}");
        write_file_at(base, "snippets/weekly.md", b"snippet");
        write_file_at(base, "templates/diary.md", b"template");
        write_file_at(base, "theme.toml", b"[tokens]\n");

        let name = create_migration_snapshot_at(base, Some("before-import")).unwrap();
        assert!(name.starts_with("migration-"));
        assert!(name.ends_with("-before-import"));

        let snap = snapshots_dir(base).join(&name);
        let manifest: MigrationSnapshotManifest =
            serde_json::from_slice(&std::fs::read(snap.join(MIGRATION_SNAPSHOT_MANIFEST)).unwrap())
                .unwrap();
        assert_eq!(manifest.schema_version, 1);
        assert_eq!(manifest.reason.as_deref(), Some("before-import"));
        assert!(!manifest.created_at.is_empty());

        let mut paths: Vec<String> = manifest.entries.iter().map(|e| e.path.clone()).collect();
        paths.sort();
        assert_eq!(
            paths,
            vec![
                "extensions/pkg-a/SKILL.md".to_string(),
                "extensions/pkg-a/manifest.json".to_string(),
                "snippets/weekly.md".to_string(),
                "templates/diary.md".to_string(),
                "theme.toml".to_string(),
                "user/settings.json".to_string(),
            ]
        );
        for entry in &manifest.entries {
            let disk = std::fs::read(snap.join(&entry.path)).unwrap();
            assert_eq!(disk.len() as u64, entry.bytes, "{}", entry.path);
        }
    }

    #[test]
    fn migration_snapshot_failure_removes_namespace_and_keeps_user_files() {
        let dir = temp_base("mig_snap_fail");
        let base = dir.path();
        write_file_at(base, "user/settings.json", br#"{"theme":"dark"}"#);
        // 符号链接触发复制拒绝
        write_file_at(base, "extensions/real.md", b"x");
        #[cfg(unix)]
        std::os::unix::fs::symlink(
            base.join("extensions/real.md"),
            base.join("extensions/link.md"),
        )
        .unwrap();

        let before = read_file_at(base, "user/settings.json");
        let err = create_migration_snapshot_at(base, None).unwrap_err();
        assert!(
            matches!(err, AppError::Validation { .. }),
            "符号链接应被拒：{err:?}"
        );

        let leftovers: Vec<_> = std::fs::read_dir(snapshots_dir(base))
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert!(leftovers.is_empty(), "失败后命名空间未清理：{leftovers:?}");
        assert_eq!(read_file_at(base, "user/settings.json"), before);
    }

    #[test]
    fn migration_restore_is_byte_identical_and_snapshots_pre_restore() {
        let dir = temp_base("mig_restore");
        let base = dir.path();
        write_file_at(base, "user/settings.json", br#"{"theme":"dark"}"#);
        write_file_at(base, "extensions/pkg-a/SKILL.md", b"skill a");

        let name = create_migration_snapshot_at(base, None).unwrap();

        write_file_at(base, "user/settings.json", br#"{"theme":"light"}"#);
        write_file_at(base, "extensions/pkg-a/SKILL.md", b"skill a v2");
        write_file_at(base, "extensions/pkg-b/SKILL.md", b"new pkg");

        restore_migration_snapshot_at(base, &name).unwrap();

        assert_eq!(
            read_file_at(base, "user/settings.json"),
            br#"{"theme":"dark"}"#
        );
        assert_eq!(read_file_at(base, "extensions/pkg-a/SKILL.md"), b"skill a");
        // 快照未含的后续新建文件不删
        assert_eq!(read_file_at(base, "extensions/pkg-b/SKILL.md"), b"new pkg");

        let infos = list_migration_snapshots_at(base).unwrap();
        let pre = infos
            .iter()
            .find(|i| i.reason.as_deref() == Some("pre-restore"))
            .expect("回退前应生成 pre-restore 快照");
        assert!(pre.name.starts_with("migration-"));
    }

    #[test]
    fn migration_restore_rejects_incomplete_snapshot() {
        let dir = temp_base("mig_incomplete");
        let base = dir.path();
        write_file_at(base, "user/settings.json", br#"{"theme":"dark"}"#);
        let name = create_migration_snapshot_at(base, None).unwrap();
        let snap = snapshots_dir(base).join(&name);

        // 删掉一个条目 → 与清单不符
        std::fs::remove_file(snap.join("user/settings.json")).unwrap();
        let err = restore_migration_snapshot_at(base, &name).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");

        // 缺 manifest → 拒
        std::fs::remove_file(snap.join(MIGRATION_SNAPSHOT_MANIFEST)).unwrap();
        let err = restore_migration_snapshot_at(base, &name).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
    }

    #[test]
    fn migration_restore_rejects_path_traversal_name() {
        let dir = temp_base("mig_traversal");
        let base = dir.path();
        for name in ["../x", "migration-../x", "settings-a.json", "migration-a b"] {
            let err = restore_migration_snapshot_at(base, name).unwrap_err();
            assert!(
                matches!(err, AppError::Validation { .. }),
                "{name} → {err:?}"
            );
        }
    }

    #[test]
    fn migration_snapshot_not_pruned_by_config_saves() {
        let dir = temp_base("mig_noprune");
        let base = dir.path();
        let name = create_migration_snapshot_at(base, None).unwrap();

        let mut config = AppConfig::default();
        for i in 0..12 {
            config.font_size = Some(10.0 + i as f64);
            save_config_at(base, &config).unwrap();
        }

        assert!(
            snapshots_dir(base).join(&name).exists(),
            "迁移快照不应被配置保存的 prune 影响"
        );
        assert!(list_migration_snapshots_at(base).unwrap().len() == 1);
    }

    #[test]
    fn keyring_uses_platform_store_not_mock() {
        // keyring v3 不默认开启任何平台凭据库 feature；缺失时静默退回内存 mock，
        // set_api_key 看似成功、get_api_key 永远 NoEntry，表现为「已配置密钥但发送报未配置」。
        let entry = keyring::Entry::new("biaoyue-keyring-backend-probe", "probe")
            .expect("创建 keyring entry 失败");
        assert!(
            entry
                .get_credential()
                .downcast_ref::<keyring::mock::MockCredential>()
                .is_none(),
            "keyring 退回了 mock 内存存储：请在 src-tauri/Cargo.toml 为目标平台启用凭据库 feature"
        );
    }

    #[test]
    fn festival_theme_fields_default_none_and_patchable() {
        let dir = temp_base("festival_config");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);

        let config = load_config_at(base).unwrap();
        assert_eq!(config.festival_theme_enabled, None, "缺省 = 开（向后兼容）");
        assert_eq!(config.festival_manual_theme_id, None);

        let patched = apply_patch_at(
            base,
            &serde_json::json!({"festivalThemeEnabled": false, "festivalManualThemeId": "theme-a"}),
        )
        .expect("合法键应被补丁边界接受");
        assert_eq!(patched.festival_theme_enabled, Some(false));
        assert_eq!(patched.festival_manual_theme_id.as_deref(), Some("theme-a"));

        let user: Value = serde_json::from_str(&read_user(base)).unwrap();
        assert_eq!(user["festivalThemeEnabled"], serde_json::json!(false));
        assert_eq!(user["festivalManualThemeId"], serde_json::json!("theme-a"));

        let after = read_user(base);
        let err =
            apply_patch_at(base, &serde_json::json!({"festivalManualThemeId": "   "})).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert_eq!(read_user(base), after, "非法值不得落盘");
    }

    #[test]
    fn festival_theme_fields_restore_snapshot_rolls_back() {
        let dir = temp_base("festival_restore");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);

        apply_patch_at(base, &serde_json::json!({"festivalThemeEnabled": true})).unwrap();

        apply_patch_at(
            base,
            &serde_json::json!({"festivalThemeEnabled": false, "festivalManualThemeId": "theme-b"}),
        )
        .unwrap();
        assert_eq!(
            load_config_at(base).unwrap().festival_theme_enabled,
            Some(false)
        );

        // 最新快照保存的是第二次写入前的状态（festivalThemeEnabled=true、无手动覆盖）。
        let snapshots = list_snapshots(base).unwrap();
        let before = snapshots.last().unwrap().clone();
        let restored = restore_snapshot(base, &before).unwrap();
        assert_eq!(restored.festival_theme_enabled, Some(true));
        assert_eq!(restored.festival_manual_theme_id, None);
    }

    #[test]
    fn lamp_pet_fields_default_none_and_patchable() {
        let dir = temp_base("lamp_config");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);

        let config = load_config_at(base).unwrap();
        assert_eq!(config.lamp_pet_enabled, None, "缺省 = 开（向后兼容）");
        assert_eq!(config.lamp_pet_motion_enabled, None, "缺省 = 开");
        assert_eq!(config.lamp_pet_sound_enabled, None, "缺省 = 关");
        assert_eq!(config.lamp_pet_skin_id, None, "缺省 = 内置素盏");

        let patched = apply_patch_at(
            base,
            &serde_json::json!({
                "lampPetEnabled": false,
                "lampPetMotionEnabled": false,
                "lampPetSoundEnabled": true,
                "lampPetSkinId": "skin-a"
            }),
        )
        .expect("合法键应被补丁边界接受");
        assert_eq!(patched.lamp_pet_enabled, Some(false));
        assert_eq!(patched.lamp_pet_motion_enabled, Some(false));
        assert_eq!(patched.lamp_pet_sound_enabled, Some(true));
        assert_eq!(patched.lamp_pet_skin_id.as_deref(), Some("skin-a"));

        let user: Value = serde_json::from_str(&read_user(base)).unwrap();
        assert_eq!(user["lampPetEnabled"], serde_json::json!(false));
        assert_eq!(user["lampPetSkinId"], serde_json::json!("skin-a"));

        // 重启保持：重新加载仍读到补丁值。
        let reloaded = load_config_at(base).unwrap();
        assert_eq!(reloaded.lamp_pet_enabled, Some(false));
        assert_eq!(reloaded.lamp_pet_skin_id.as_deref(), Some("skin-a"));

        // 未知 skinId 通过（不报错），空白被拒。
        let unknown = apply_patch_at(base, &serde_json::json!({"lampPetSkinId": "unknown-skin"}));
        assert!(unknown.is_ok(), "未知 skinId 应通过: {unknown:?}");
        let after = read_user(base);
        let err = apply_patch_at(base, &serde_json::json!({"lampPetSkinId": "   "})).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert_eq!(read_user(base), after, "非法值不得落盘");
    }

    #[test]
    fn plugin_sandbox_switch_defaults_off_and_patchable() {
        let dir = temp_base("plugin_sandbox_config");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);

        let config = load_config_at(base).unwrap();
        assert_eq!(
            config.plugin_sandbox_enabled, None,
            "缺省 = 关（原型非生产）"
        );
        assert!(!crate::plugin_sandbox::sandbox_enabled(&config));

        let patched = apply_patch_at(base, &serde_json::json!({"pluginSandboxEnabled": true}))
            .expect("开关键应被补丁边界接受");
        assert_eq!(patched.plugin_sandbox_enabled, Some(true));
        assert!(crate::plugin_sandbox::sandbox_enabled(&patched));

        let user: Value = serde_json::from_str(&read_user(base)).unwrap();
        assert_eq!(user["pluginSandboxEnabled"], serde_json::json!(true));

        let reloaded = load_config_at(base).unwrap();
        assert_eq!(reloaded.plugin_sandbox_enabled, Some(true), "重启保持");

        clear_user_keys_at(base, &["pluginSandboxEnabled"]).unwrap();
        let cleared = load_config_at(base).unwrap();
        assert_eq!(cleared.plugin_sandbox_enabled, None);
        assert!(!crate::plugin_sandbox::sandbox_enabled(&cleared));
    }

    #[test]
    fn lamp_pet_growth_stays_out_of_user_layer_and_is_state_only() {
        let dir = temp_base("lamp_growth");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);

        let mut config = AppConfig::default();
        config.lamp_pet_growth = Some(42);
        save_config_at(base, &config).unwrap();

        let user = read_user(base);
        assert!(
            !user.contains("lampPetGrowth"),
            "成长值不得进 user 层: {user}"
        );
        let state = read_state(base);
        assert!(
            state.contains("lampPetGrowth"),
            "成长值应落 state 层: {state}"
        );
        assert_eq!(load_config_at(base).unwrap().lamp_pet_growth, Some(42));

        // 补丁边界拒绝成长值（派生状态不归 patch 管）。
        let err = apply_patch_at(base, &serde_json::json!({"lampPetGrowth": 10})).unwrap_err();
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        let message = format!("{err:?}");
        assert!(message.contains("派生状态"), "应给出专属报错: {message}");
    }

    #[test]
    fn lamp_pet_growth_write_failure_does_not_block_startup() {
        let dir = temp_base("lamp_growth_fail");
        let base = dir.path();
        // state 路径被目录占用 → 写失败；load_config_at 仍应成功（降级）。
        std::fs::create_dir_all(base.join("state")).unwrap();
        std::fs::create_dir(base.join("state").join("state.json")).unwrap();
        let config = load_config_at(base);
        assert!(config.is_ok(), "成长值写失败不得阻塞启动: {config:?}");
    }

    #[test]
    fn lamp_pet_fields_restore_snapshot_rolls_back() {
        let dir = temp_base("lamp_restore");
        let base = dir.path();
        write_user(base, r#"{"theme":"light"}"#);

        apply_patch_at(base, &serde_json::json!({"lampPetEnabled": true})).unwrap();
        apply_patch_at(
            base,
            &serde_json::json!({
                "lampPetEnabled": false,
                "lampPetMotionEnabled": false,
                "lampPetSoundEnabled": true,
                "lampPetSkinId": "skin-b"
            }),
        )
        .unwrap();
        assert_eq!(load_config_at(base).unwrap().lamp_pet_enabled, Some(false));

        // 最新快照保存的是第二次写入前的状态（lampPetEnabled=true、其余缺省）。
        let snapshots = list_snapshots(base).unwrap();
        let before = snapshots.last().unwrap().clone();
        let restored = restore_snapshot(base, &before).unwrap();
        assert_eq!(restored.lamp_pet_enabled, Some(true));
        assert_eq!(restored.lamp_pet_motion_enabled, None);
        assert_eq!(restored.lamp_pet_sound_enabled, None);
        assert_eq!(restored.lamp_pet_skin_id, None);
    }

    #[test]
    fn self_save_echo_is_suppressed_and_foreign_change_is_not() {
        let now = SystemTime::now();
        let fp = |len: u64| Some((now, len));
        // 自写回声：指纹一致 → 抑制。
        assert!(self_save_matches(fp(1024), fp(1024)));
        // 外部修改：指纹不同 → 放行。
        assert!(!self_save_matches(fp(1024), fp(2048)));
        // 无自写记录 / 文件暂时不可读 → 放行（保守，不吞真实外部修改）。
        assert!(!self_save_matches(None, fp(1024)));
        assert!(!self_save_matches(fp(1024), None));
        assert!(!self_save_matches(None, None));
    }

    #[test]
    fn save_config_notes_self_save_fingerprint() {
        let base = temp_base("self_save_note");
        let config = AppConfig::default();
        save_config_at(base.path(), &config).expect("save config");
        let noted = take_self_save_fingerprint().expect("fingerprint noted");
        let current = config_file_fingerprint(&user_path(base.path())).expect("file exists");
        assert_eq!(noted, current);
        // take 后清空：下一次变化不会被旧指纹豁免。
        assert!(take_self_save_fingerprint().is_none());
    }
}
