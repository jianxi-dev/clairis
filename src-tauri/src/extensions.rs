//! 用户扩展点（design §D1–D4）：snippets / templates / theme tokens。
//!
//! 只读用户配置目录下的数据文件，**不执行任何文件内容、不写任何文件**。
//! 目录缺失或单个文件非法都只记录 warning 并继续，绝不报错中断。

use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Snippet {
    pub id: String,
    pub label: String,
    pub keywords: Vec<String>,
    pub icon: Option<String>,
    pub body: String,
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Template {
    pub name: String,
    pub body: String,
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Default)]
pub struct ThemeTokens {
    pub tokens: BTreeMap<String, String>,
    pub warnings: Vec<String>,
}

/// 灯宠素材投影项（lamp-pet 票2 / 设计 D3）：asset 包中标记为灯宠用途的素材。
///
/// 只投影**已通过 asset 门**的素材项（本地 / 限尺寸 / 无外链 / 无脚本），
/// 并附上宿主解释用的 `state`（该素材服务哪个灯宠状态）。原始 `path` 保留，
/// 供渲染层拼 `asset://` 加载。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LampPetAsset {
    pub id: String,
    pub path: String,
    pub kind: String,
    /// 宿主解释：该素材服务的灯宠状态（`reading` / `ai` / …）。
    pub state: String,
}

/// 灯宠内容投影项（lamp-pet 票2 / 设计 D4）：content 包中标记为灯宠用途的
/// 台词 / 典故 / 诗词 / 灯谜。原始 `payload` 保留，展示净化仍由前端既有管线承担。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LampPetContent {
    pub id: String,
    /// `line` / `allusion` / `poem` / `riddle`（`couplet` 不进灯宠消费端）。
    #[serde(rename = "type")]
    pub type_: String,
    pub payload: serde_json::Value,
    /// 宿主解释：该内容服务的灯宠状态。
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Default)]
pub struct ExtensionsSnapshot {
    pub snippets: Vec<Snippet>,
    pub templates: Vec<Template>,
    pub theme: ThemeTokens,
    /// 宿主按原语表解释的合法效果项（`kind=effect` 包的 `contributes.effects`）。
    pub effects: Vec<serde_json::Value>,
    /// 灯宠素材投影（asset 包中 `purpose=lamp-pet` 的素材项）。
    pub lamp_pet_assets: Vec<LampPetAsset>,
    /// 灯宠内容投影（content 包中 `purpose=lamp-pet` 的 `line` / `allusion` /
    /// `poem` / `riddle` 项）。
    pub lamp_pet_content: Vec<LampPetContent>,
    /// 内置命令目录投影（票 1.1 / 设计 D4）：⌘P 命令分组的数据源。
    /// 插件命令槽投影归票 1.3。
    pub commands: Vec<crate::surfaces::CommandCatalogEntry>,
    /// 斜杠贡献投影（票 2.1 / 设计 D7）：已启用包的合法 `contributes.slash`
    /// 条目，供编辑器斜杠菜单「插件」分组渲染。
    #[serde(default)]
    pub slash: Vec<crate::extension_packages::SlashContribution>,
    /// 选区贡献投影（票 2.3 / 设计 D7）：已启用包的合法 `contributes.selection`
    /// 条目，供选区胶囊动作区渲染（上下文满足才出现）。
    #[serde(default)]
    pub selection: Vec<crate::extension_packages::SelectionContribution>,
    /// 技能投影（票 2.2 / 设计 D8）：已启用包的合法 `skills[]` 条目（含包内
    /// SKILL.md 截断文本），供右侧 Agent 边栏 `/` 技能目录渲染。
    #[serde(default)]
    pub skills: Vec<crate::extension_packages::SkillContribution>,
    pub warnings: Vec<String>,
}

// ── 效果原语（content-pack-festival-themes 票2 / 设计 D1 effect 层）────────
//
// 效果包只承载**宿主定义的原语 + 参数**，绝不透传任意 CSS。原语表是宿主闭集，
// 新增原语在此登记；`params` 的键与值域由各原语的 `validate_effect_params` 分派。
// 动效频率上限为宿主常量（单一真相源），文档不复制数值。

/// 效果原语闭集：初始 `glow`（光晕）/ `decoration`（装饰）/ `motion`（动效）。
pub(crate) const EFFECT_PRIMITIVES: &[&str] = &["glow", "decoration", "motion"];

/// `motion` 原语 `frequency` 的宿主上限（Hz）。超过即拒收该项。
pub(crate) const MAX_MOTION_FREQUENCY: f64 = 5.0;

/// 效果项拒收字段：出现任一即整项拒收（防任意 CSS / 选择器 / HTML 透传）。
const FORBIDDEN_EFFECT_FIELDS: &[&str] = &["css", "style", "selector", "html"];

/// 单条效果项 `{id, primitive, params}` 的形状与参数校验。
///
/// 返回 `Ok(())` 表示合法；`Err(reason)` 表示拒收原因（调用方聚合成一条告警）。
/// 规则：
/// - 形状：必须是对象，含非空字符串 `id`（`[a-z0-9-]+`）、`primitive`、对象 `params`；
/// - `primitive` 属 `EFFECT_PRIMITIVES` 闭集；
/// - `css` / `style` / `selector` / `html` 任一字段出现即拒收；
/// - `params` 所有键值对过 `has_forbidden_prefix`（拒 `url(` / `expression(` / `var(`）；
/// - 按原语分派：颜色值走 `is_valid_color`；`motion.frequency` 不超
///   `MAX_MOTION_FREQUENCY`；`motion.disableable` 必须为 `true`。
pub(crate) fn validate_effect_entry(entry: &serde_json::Value) -> Result<(), String> {
    let obj = entry
        .as_object()
        .ok_or_else(|| "效果项必须是对象".to_string())?;

    let id = obj
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| is_valid_id(s))
        .ok_or_else(|| "缺少合法 id（应为 [a-z0-9-]+）".to_string())?;

    for field in FORBIDDEN_EFFECT_FIELDS {
        if obj.contains_key(*field) {
            return Err(format!(
                "效果 {id} 含禁入字段 {field}（不接受任意 CSS / 选择器 / HTML）"
            ));
        }
    }

    let primitive = obj
        .get("primitive")
        .and_then(|v| v.as_str())
        .ok_or_else(|| format!("效果 {id} 缺少 primitive"))?;
    if !EFFECT_PRIMITIVES.contains(&primitive) {
        return Err(format!(
            "效果 {id} 的原语 {primitive:?} 不属于闭集 {:?}",
            EFFECT_PRIMITIVES
        ));
    }

    let params = obj
        .get("params")
        .and_then(|v| v.as_object())
        .ok_or_else(|| format!("效果 {id} 缺少 params 对象"))?;

    for (key, value) in params {
        if has_forbidden_prefix(key) {
            return Err(format!("效果 {id} 的参数键 {key:?} 含危险前缀"));
        }
        if let Some(text) = value.as_str() {
            if has_forbidden_prefix(text) {
                return Err(format!("效果 {id} 的参数 {key:?} 含危险前缀"));
            }
        }
    }

    validate_effect_params(id, primitive, params)
}

/// 按原语分派参数值域。颜色类参数走 `is_valid_color`；`motion` 有频率上限与
/// 强制可关闭。未知参数键不拒收（闭集可扩展），但已知道键按原语校验。
fn validate_effect_params(
    id: &str,
    primitive: &str,
    params: &serde_json::Map<String, serde_json::Value>,
) -> Result<(), String> {
    // 所有原语共有的颜色参数键：值必须走颜色白名单。
    for color_key in ["color", "background", "border-color"] {
        if let Some(value) = params.get(color_key) {
            let text = value
                .as_str()
                .ok_or_else(|| format!("效果 {id} 的 {color_key} 必须是字符串"))?;
            if !is_valid_color(text) {
                return Err(format!("效果 {id} 的 {color_key} 值形状非法"));
            }
        }
    }

    match primitive {
        "motion" => {
            if let Some(value) = params.get("frequency") {
                let frequency = value
                    .as_f64()
                    .ok_or_else(|| format!("效果 {id} 的 frequency 必须是数字"))?;
                if !frequency.is_finite() || frequency <= 0.0 || frequency > MAX_MOTION_FREQUENCY {
                    return Err(format!(
                        "效果 {id} 的 frequency {frequency} 越界（0 < f ≤ {MAX_MOTION_FREQUENCY}）"
                    ));
                }
            }
            match params.get("disableable") {
                Some(serde_json::Value::Bool(true)) => {}
                Some(_) => return Err(format!("效果 {id} 的 disableable 必须为 true")),
                None => return Err(format!("效果 {id} 缺少 disableable: true")),
            }
        }
        "glow" | "decoration" => {}
        _ => unreachable!("原语闭集已在 validate_effect_entry 校验"),
    }
    Ok(())
}

/// 扫描并校验一组效果项：合法项原样进 `effects`，拒收项聚合成一条告警。
/// 供 `extension_packages` 的 `accept_parts` 与 `scan_extensions` 共用。
pub(crate) fn accept_effect_entries(
    entries: &[serde_json::Value],
) -> (Vec<serde_json::Value>, Vec<String>) {
    let mut accepted = Vec::new();
    let mut rejected = Vec::new();
    for entry in entries {
        match validate_effect_entry(entry) {
            Ok(()) => accepted.push(entry.clone()),
            Err(reason) => rejected.push(reason),
        }
    }
    let warnings = if rejected.is_empty() {
        Vec::new()
    } else {
        vec![format!(
            "effects 贡献有 {} 项被拒（{}）",
            rejected.len(),
            rejected.join("；")
        )]
    };
    (accepted, warnings)
}

// ── 素材层（content-pack-festival-themes 票3 / 设计 D1 asset 层）────────
//
// 素材包只承载**本地文件清单**，宿主按 `kind` 读取；无外链、无脚本。
// `kind` 是宿主闭集，扩展名按 kind 白名单；条目形状与体积门（条目数 / 单文件 /
// 总尺寸）由 `extension_packages` 在安装期执行，越界整体拒绝。

/// 素材 kind 闭集：`image` / `font` / `audio` / `texture`。
pub(crate) const ASSET_KINDS: &[&str] = &["image", "font", "audio", "texture"];

/// 各 kind 的扩展名白名单（小写比较；无扩展名一律拒收）。
pub(crate) fn asset_extensions(kind: &str) -> &'static [&'static str] {
    match kind {
        "image" => &[
            "png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "bmp", "ico",
        ],
        "font" => &["ttf", "otf", "woff", "woff2"],
        "audio" => &["mp3", "wav", "ogg", "flac", "m4a", "aac"],
        "texture" => &["png", "jpg", "jpeg", "webp", "ktx2"],
        _ => &[],
    }
}

/// 素材项拒收字段：出现任一即整项拒收（防外链 / 脚本透传）。
const FORBIDDEN_ASSET_FIELDS: &[&str] = &["url", "http", "//"];

/// 素材项禁入扩展名：脚本 / 标记语言一律拒收（与白名单无关的第二道门）。
const FORBIDDEN_ASSET_EXTENSIONS: &[&str] = &["js", "mjs", "wasm", "html"];

/// 单个素材项 `{id, path, kind}` 的形状与类型校验。
///
/// 返回 `Ok(())` 表示合法；`Err(reason)` 表示拒收原因（调用方聚合成一条告警）。
/// 规则：
/// - 形状：必须是对象，含非空字符串 `id`（`[a-z0-9-]+`）、非空字符串 `path`、
///   非空字符串 `kind`；
/// - `kind` 属 `ASSET_KINDS` 闭集；
/// - `url` / `http` / `//` 任一字段出现即拒收；
/// - `path` 的扩展名按 `kind` 白名单校验，且 `.js` / `.mjs` / `.wasm` / `.html`
///   一律拒收（无扩展名同样拒收）。
pub(crate) fn validate_asset_entry(entry: &serde_json::Value) -> Result<(), String> {
    let obj = entry
        .as_object()
        .ok_or_else(|| "素材项必须是对象".to_string())?;

    let id = obj
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| is_valid_id(s))
        .ok_or_else(|| "缺少合法 id（应为 [a-z0-9-]+）".to_string())?;

    for field in FORBIDDEN_ASSET_FIELDS {
        if obj.contains_key(*field) {
            return Err(format!("素材 {id} 含禁入字段 {field}（不接受外链）"));
        }
    }

    let path = obj
        .get("path")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| format!("素材 {id} 缺少非空 path"))?;

    let kind = obj
        .get("kind")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("素材 {id} 缺少 kind"))?;
    if !ASSET_KINDS.contains(&kind) {
        return Err(format!(
            "素材 {id} 的 kind {kind:?} 不属于闭集 {:?}",
            ASSET_KINDS
        ));
    }

    let extension = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase());
    let Some(extension) = extension else {
        return Err(format!("素材 {id} 的 path {path:?} 无扩展名"));
    };
    if FORBIDDEN_ASSET_EXTENSIONS.contains(&extension.as_str()) {
        return Err(format!(
            "素材 {id} 的扩展名 .{extension} 属于禁入脚本 / 标记语言"
        ));
    }
    if !asset_extensions(kind).contains(&extension.as_str()) {
        return Err(format!(
            "素材 {id} 的扩展名 .{extension} 不在 kind {kind} 的白名单 {:?} 内",
            asset_extensions(kind)
        ));
    }

    Ok(())
}

/// 扫描并校验一组素材项：合法项原样返回，拒收项聚合成一条告警。
/// 供 `extension_packages` 的安装门与 `accept_parts` 共用。
pub(crate) fn accept_asset_entries(
    entries: &[serde_json::Value],
) -> (Vec<serde_json::Value>, Vec<String>) {
    let mut accepted = Vec::new();
    let mut rejected = Vec::new();
    for entry in entries {
        match validate_asset_entry(entry) {
            Ok(()) => accepted.push(entry.clone()),
            Err(reason) => rejected.push(reason),
        }
    }
    let warnings = if rejected.is_empty() {
        Vec::new()
    } else {
        vec![format!(
            "assets 贡献有 {} 项被拒（{}）",
            rejected.len(),
            rejected.join("；")
        )]
    };
    (accepted, warnings)
}

// ── 内容层（content-pack-festival-themes 票4 / 设计 D1+D6 content 层）────────
//
// content 包只承载**纯数据**：`{id, type, payload}`，`type` 属闭集，`payload`
// 是结构化字段（不含任意 HTML / 脚本 / 计分逻辑）。展示净化由前端既有阅读
// 管线（marked → DOMPurify）承担，宿主只校验形状与文本净化（剥离标签后非空）。
// 灯谜计分是宿主行为（`festival` 模块），**不进 content**。

/// 内容 type 闭集：`riddle`（灯谜）/ `allusion`（典故卡）/ `poem`（诗词）/
/// `line`（台词）/ `couplet`（对联）。
pub(crate) const CONTENT_TYPES: &[&str] = &["riddle", "allusion", "poem", "line", "couplet"];

/// 各 type 的 payload 必填字段（结构化，非任意 HTML）：
/// - `riddle` = `{question, answer, hint?}`；
/// - 其余 = `{text}`（`line` / `couplet` 允许 `title?`）。
fn content_required_fields(type_: &str) -> &'static [&'static str] {
    match type_ {
        "riddle" => &["question", "answer"],
        "line" | "couplet" => &["text"],
        "allusion" | "poem" => &["text"],
        _ => &[],
    }
}

/// 剥离字符串里的 HTML 标签与 Markdown 标记，用于「净化后是否仍有可见文本」判定。
/// 只做粗剥离（标签 / 行内代码 / 强调 / 链接语法），不替代前端 DOMPurify——
/// 前端才是展示净化的唯一执行点；此处仅保证 content 数据本身不是纯标签壳。
fn strip_markup(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut in_tag = false;
    for ch in value.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace('`', "")
        .replace('*', "")
        .replace('_', "")
        .replace('[', "")
        .replace(']', "")
        .trim()
        .to_string()
}

/// 单个内容项 `{id, type, payload}` 的形状与净化校验。
///
/// 返回 `Ok(())` 表示合法；`Err(reason)` 表示拒收原因（调用方聚合成一条告警）。
/// 规则：
/// - 形状：必须是对象，含非空字符串 `id`（`[a-z0-9-]+`）、非空字符串 `type`、
///   对象 `payload`；
/// - `type` 属 `CONTENT_TYPES` 闭集；
/// - `payload` 必填字段按 type 分派，均为非空字符串（剥离标签 / Markdown 标记后
///   仍非空——纯标签壳拒收）；
/// - `riddle` 的 `hint` 若存在必须是非空字符串；
/// - 不接受 `html` / `script` / `style` / `url` / `http` / `//` 字段（防任意
///   HTML / 脚本 / 外链透传）。
pub(crate) fn validate_content_entry(entry: &serde_json::Value) -> Result<(), String> {
    let obj = entry
        .as_object()
        .ok_or_else(|| "内容项必须是对象".to_string())?;

    let id = obj
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| is_valid_id(s))
        .ok_or_else(|| "缺少合法 id（应为 [a-z0-9-]+）".to_string())?;

    for field in ["html", "script", "style", "url", "http"] {
        if obj.contains_key(field) {
            return Err(format!(
                "内容 {id} 含禁入字段 {field}（不接受任意 HTML / 脚本 / 外链）"
            ));
        }
    }

    let type_ = obj
        .get("type")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("内容 {id} 缺少 type"))?;
    if !CONTENT_TYPES.contains(&type_) {
        return Err(format!(
            "内容 {id} 的 type {type_:?} 不属于闭集 {:?}",
            CONTENT_TYPES
        ));
    }

    let payload = obj
        .get("payload")
        .and_then(|v| v.as_object())
        .ok_or_else(|| format!("内容 {id} 缺少 payload 对象"))?;

    for field in ["html", "script", "style", "url", "http"] {
        if payload.contains_key(field) {
            return Err(format!(
                "内容 {id} 的 payload 含禁入字段 {field}（不接受任意 HTML / 脚本 / 外链）"
            ));
        }
    }

    for field in content_required_fields(type_) {
        let value = payload
            .get(*field)
            .and_then(|v| v.as_str())
            .ok_or_else(|| format!("内容 {id} 的 payload 缺少 {field} 字段"))?;
        if strip_markup(value).is_empty() {
            return Err(format!(
                "内容 {id} 的 payload.{field} 净化后无可见文本（不接受纯标签 / 空壳）"
            ));
        }
    }

    if type_ == "riddle" {
        if let Some(hint) = payload.get("hint") {
            let hint = hint
                .as_str()
                .ok_or_else(|| format!("内容 {id} 的 hint 必须是字符串"))?;
            if strip_markup(hint).is_empty() {
                return Err(format!("内容 {id} 的 hint 净化后无可见文本"));
            }
        }
    }

    Ok(())
}

/// 扫描并校验一组内容项：合法项原样进 `content`，拒收项聚合成一条告警。
/// 供 `extension_packages` 的 `accept_parts` 与 `accept_contributions` 共用。
pub(crate) fn accept_content_entries(
    entries: &[serde_json::Value],
) -> (Vec<serde_json::Value>, Vec<String>) {
    let mut accepted = Vec::new();
    let mut rejected = Vec::new();
    for entry in entries {
        match validate_content_entry(entry) {
            Ok(()) => accepted.push(entry.clone()),
            Err(reason) => rejected.push(reason),
        }
    }
    let warnings = if rejected.is_empty() {
        Vec::new()
    } else {
        vec![format!(
            "content 贡献有 {} 项被拒（{}）",
            rejected.len(),
            rejected.join("；")
        )]
    };
    (accepted, warnings)
}

// ── 灯宠消费端投影（lamp-pet 票2 / 设计 D3+D4）────────────────────
//
// asset / content 包用可选 `purpose: "lamp-pet"` + `state: <灯宠状态>` 标记
// 灯宠用途；未标记的条目不进灯宠消费端（仍走既有 asset / content 门）。
// 状态→素材 / 台词的映射是宿主行为（`lamp` 模块），包只承载数据。

/// 灯宠内容投影允许的 type 闭集（`couplet` 不进灯宠消费端）。
const LAMP_PET_CONTENT_TYPES: &[&str] = &["line", "allusion", "poem", "riddle"];

/// 解析灯宠用途标记：`purpose != "lamp-pet"` 返回 `None`（普通条目，不投影）；
/// `purpose == "lamp-pet"` 时返回其 `state`，`state` 缺失 / 空白返回 `Some("")`
/// （标记非法，由投影方聚合告警）。
pub(crate) fn lamp_pet_state(entry: &serde_json::Value) -> Option<&str> {
    let obj = entry.as_object()?;
    if obj.get("purpose").and_then(|v| v.as_str()) != Some("lamp-pet") {
        return None;
    }
    Some(obj.get("state").and_then(|v| v.as_str()).unwrap_or(""))
}

/// 从已校验的素材项投影灯宠素材（`purpose=lamp-pet` 者）。
/// 未标记的条目跳过；标记但缺合法 `state` 的条目不进投影（聚合一条告警）。
pub(crate) fn project_lamp_pet_assets(
    entries: &[serde_json::Value],
) -> (Vec<LampPetAsset>, Vec<String>) {
    let mut assets = Vec::new();
    let mut warnings = Vec::new();
    for entry in entries {
        let id = entry.get("id").and_then(|v| v.as_str()).unwrap_or("");
        let Some(state) = lamp_pet_state(entry) else {
            continue;
        };
        if state.trim().is_empty() {
            warnings.push(format!("灯宠素材 {id} 缺少非空 state，已跳过"));
            continue;
        }
        let (Some(path), Some(kind)) = (
            entry.get("path").and_then(|v| v.as_str()),
            entry.get("kind").and_then(|v| v.as_str()),
        ) else {
            warnings.push(format!("灯宠素材 {id} 缺少 path / kind，已跳过"));
            continue;
        };
        assets.push(LampPetAsset {
            id: id.to_string(),
            path: path.to_string(),
            kind: kind.to_string(),
            state: state.to_string(),
        });
    }
    (assets, warnings)
}

/// 从已校验的内容项投影灯宠内容（`purpose=lamp-pet` 且 type 属灯宠闭集者）。
/// `couplet` 不进灯宠消费端；标记但 type 越界 / 缺 payload 的条目不进投影
/// （聚合一条告警）。
pub(crate) fn project_lamp_pet_content(
    entries: &[serde_json::Value],
) -> (Vec<LampPetContent>, Vec<String>) {
    let mut content = Vec::new();
    let mut warnings = Vec::new();
    for entry in entries {
        let id = entry.get("id").and_then(|v| v.as_str()).unwrap_or("");
        let Some(state) = lamp_pet_state(entry) else {
            continue;
        };
        if state.trim().is_empty() {
            warnings.push(format!("灯宠内容 {id} 缺少非空 state，已跳过"));
            continue;
        }
        let type_ = entry.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if !LAMP_PET_CONTENT_TYPES.contains(&type_) {
            warnings.push(format!(
                "灯宠内容 {id} 的 type {type_:?} 不属于灯宠闭集 {:?}",
                LAMP_PET_CONTENT_TYPES
            ));
            continue;
        }
        let Some(payload) = entry.get("payload").and_then(|v| v.as_object()) else {
            warnings.push(format!("灯宠内容 {id} 缺少 payload 对象，已跳过"));
            continue;
        };
        content.push(LampPetContent {
            id: id.to_string(),
            type_: type_.to_string(),
            payload: serde_json::Value::Object(payload.clone()),
            state: state.to_string(),
        });
    }
    (content, warnings)
}

/// frontmatter 值：标量或字符串列表。
enum FrontValue {
    Scalar(String),
    List(Vec<String>),
}

/// 去掉成对引号（单/双）。
fn unquote(value: &str) -> String {
    let bytes = value.as_bytes();
    if bytes.len() >= 2 {
        let first = bytes[0];
        let last = bytes[bytes.len() - 1];
        if (first == b'"' && last == b'"') || (first == b'\'' && last == b'\'') {
            return value[1..value.len() - 1].to_string();
        }
    }
    value.to_string()
}

/// `id` 必须匹配 `[a-z0-9-]+`。
pub(crate) fn is_valid_id(value: &str) -> bool {
    !value.is_empty()
        && value
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// `src/styles/tokens.css` 已声明的 token 名（不含 `--app-` 前缀）。
/// 新增内置 token 时同步此处；未声明的键一律忽略。
pub(crate) const DECLARED_TOKENS: &[&str] = &[
    "accent",
    "accent-soft",
    "bg",
    "surface",
    "sunken",
    "text",
    "text-strong",
    "text-2",
    "text-3",
    "border",
    "border-strong",
    "radius",
    "shadow",
];

/// 把 `theme.toml` 里的键规范化成 `--app-<name>`。
/// `accent` 与 `--app-accent` 两种写法等价；未声明或形状非法返回 `None`。
pub(crate) fn normalize_token_key(key: &str) -> Option<String> {
    let name = key.strip_prefix("--app-").unwrap_or(key);
    if name.is_empty()
        || !name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    {
        return None;
    }
    if !DECLARED_TOKENS.contains(&name) {
        return None;
    }
    Some(format!("--app-{name}"))
}

/// 可注入 CSS 的危险前缀（`url(` / `expression(` / `var(`）：所有形状校验共用。
fn has_forbidden_prefix(value: &str) -> bool {
    ["url(", "expression(", "var("]
        .iter()
        .any(|forbidden| value.starts_with(forbidden))
}

/// 颜色白名单：`#rgb` / `#rrggbb` / `rgb(` / `rgba(` / `hsl(` / `hsla(` / 具名色。
/// 明确拒绝 `url(` / `expression(` / `var(` 等可注入 CSS 的值。
pub(crate) fn is_valid_color(value: &str) -> bool {
    let value = value.trim();
    if value.is_empty() || has_forbidden_prefix(value) {
        return false;
    }
    if let Some(hex) = value.strip_prefix('#') {
        return (hex.len() == 3 || hex.len() == 6) && hex.chars().all(|c| c.is_ascii_hexdigit());
    }
    for func in ["rgb(", "rgba(", "hsl(", "hsla("] {
        if value.starts_with(func) {
            return is_valid_color_function(value);
        }
    }
    // 具名色：仅字母（拒绝 `red; background:url(...)` 之类）
    value.chars().all(|c| c.is_ascii_alphabetic())
}

fn is_valid_color_function(value: &str) -> bool {
    let Some(open) = value.find('(') else {
        return false;
    };
    if !value.ends_with(')') || value[..open].chars().any(|c| !c.is_ascii_alphabetic()) {
        return false;
    }
    let inner = &value[open + 1..value.len() - 1];
    if inner.contains(';') || inner.contains('(') || inner.contains(')') {
        return false;
    }
    inner
        .split(|c: char| c == ',' || c == '/' || c.is_whitespace())
        .filter(|part| !part.trim().is_empty())
        .all(|part| {
            part.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '%' | '-' | '+'))
        })
}

/// 圆角长度形状：`<number><unit>`，unit ∈ `px|rem|em|%`，或无单位 `0`。
pub(crate) fn is_valid_radius(value: &str) -> bool {
    let value = value.trim();
    if value.is_empty() || has_forbidden_prefix(value) {
        return false;
    }
    let index = value
        .find(|c: char| c.is_ascii_alphabetic() || c == '%')
        .unwrap_or(value.len());
    let (number, unit) = (&value[..index], &value[index..]);
    if !matches!(unit, "" | "px" | "rem" | "em" | "%") {
        return false;
    }
    let Ok(parsed) = number.trim().parse::<f64>() else {
        return false;
    };
    parsed.is_finite() && parsed >= 0.0
}

/// 阴影形状：`none`，或 `inset? <length>{2,4} <color>`（可逗号分隔多段）。
pub(crate) fn is_valid_shadow(value: &str) -> bool {
    let value = value.trim();
    if value.is_empty() || has_forbidden_prefix(value) {
        return false;
    }
    if value.eq_ignore_ascii_case("none") {
        return true;
    }
    let layers = split_shadow_layers(value);
    layers.iter().all(|layer| is_valid_shadow_layer(layer))
}

/// 按顶层逗号切分阴影层：颜色函数 `rgba(0,0,0,.2)` 内的逗号不切。
fn split_shadow_layers(value: &str) -> Vec<&str> {
    let mut layers = Vec::new();
    let mut depth = 0usize;
    let mut start = 0usize;
    for (index, ch) in value.char_indices() {
        match ch {
            '(' => depth += 1,
            ')' => depth = depth.saturating_sub(1),
            ',' if depth == 0 => {
                layers.push(value[start..index].trim());
                start = index + 1;
            }
            _ => {}
        }
    }
    layers.push(value[start..].trim());
    layers
}

fn is_valid_shadow_layer(layer: &str) -> bool {
    if layer.is_empty() {
        return false;
    }
    let mut tokens = layer.split_whitespace().peekable();
    let inset = tokens.peek() == Some(&"inset");
    if inset {
        tokens.next();
    }
    let mut lengths = 0usize;
    for token in tokens {
        if lengths < 4 && is_valid_length(token) {
            lengths += 1;
        } else {
            break;
        }
    }
    if lengths < 2 {
        return false;
    }
    let color = layer
        .split_whitespace()
        .skip(usize::from(inset) + lengths)
        .collect::<Vec<_>>()
        .join(" ");
    !color.is_empty() && is_valid_color(&color)
}

fn is_valid_length(token: &str) -> bool {
    let index = token
        .find(|c: char| c.is_ascii_alphabetic() || c == '%')
        .unwrap_or(token.len());
    let (number, unit) = (&token[..index], &token[index..]);
    if !matches!(unit, "" | "px" | "rem" | "em" | "%") {
        return false;
    }
    number
        .trim()
        .parse::<f64>()
        .map(|n| n.is_finite())
        .unwrap_or(false)
}

/// 按 token 名分形状校验主题值：颜色 token 走 `is_valid_color`，
/// `radius` 走长度形状，`shadow` 走阴影形状。
pub(crate) fn is_valid_token_value(name: &str, value: &str) -> bool {
    match name {
        "radius" => is_valid_radius(value),
        "shadow" => is_valid_shadow(value),
        _ => is_valid_color(value),
    }
}

/// sRGB 通道分量（0..=1），已按 alpha 对纯白底做 source-over 合成。
struct Srgb {
    r: f64,
    g: f64,
    b: f64,
}

/// 解析单一颜色字面量为 sRGB。支持 `#rgb` / `#rrggbb` 与 `rgb()` / `rgba()`
/// （通道可为 0-255 数字或百分比）。`hsl()` / 具名色等返回 `None`——对比度
/// 机检对无法解析的颜色跳过，不误伤（`is_valid_color` 仍放行其形状）。
fn parse_srgb(value: &str) -> Option<Srgb> {
    let value = value.trim();
    if let Some(hex) = value.strip_prefix('#') {
        let (r, g, b) = match hex.len() {
            3 => {
                let r = u8::from_str_radix(&hex[0..1].repeat(2), 16).ok()?;
                let g = u8::from_str_radix(&hex[1..2].repeat(2), 16).ok()?;
                let b = u8::from_str_radix(&hex[2..3].repeat(2), 16).ok()?;
                (r, g, b)
            }
            6 => {
                let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
                let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
                let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
                (r, g, b)
            }
            _ => return None,
        };
        return Some(Srgb {
            r: f64::from(r) / 255.0,
            g: f64::from(g) / 255.0,
            b: f64::from(b) / 255.0,
        });
    }
    let lower = value.to_ascii_lowercase();
    let inner = lower
        .strip_prefix("rgba(")
        .or_else(|| lower.strip_prefix("rgb("))?
        .strip_suffix(')')?;
    let parts: Vec<&str> = inner
        .split(|c: char| c == ',' || c.is_whitespace())
        .filter(|part| !part.trim().is_empty())
        .collect();
    if parts.len() != 3 && parts.len() != 4 {
        return None;
    }
    let channel = |part: &str| -> Option<f64> {
        let part = part.trim();
        if let Some(percent) = part.strip_suffix('%') {
            let value: f64 = percent.trim().parse().ok()?;
            return Some((value / 100.0 * 255.0).clamp(0.0, 255.0) / 255.0);
        }
        let value: f64 = part.parse().ok()?;
        Some(value.clamp(0.0, 255.0) / 255.0)
    };
    let alpha = if parts.len() == 4 {
        let raw = parts[3].trim();
        let value: f64 = if let Some(percent) = raw.strip_suffix('%') {
            percent.trim().parse::<f64>().ok()? / 100.0
        } else {
            raw.parse().ok()?
        };
        value.clamp(0.0, 1.0)
    } else {
        1.0
    };
    let mut color = Srgb {
        r: channel(parts[0])?,
        g: channel(parts[1])?,
        b: channel(parts[2])?,
    };
    if alpha < 1.0 {
        // 与 `scripts/check-tokens.mjs` 的 luminance 一致：对纯白底合成。
        color.r = color.r * alpha;
        color.g = color.g * alpha;
        color.b = color.b * alpha;
    }
    Some(color)
}

/// WCAG 2.x 相对亮度（sRGB → 线性 → 加权和）。
fn relative_luminance(color: &Srgb) -> f64 {
    let linear = |value: f64| {
        if value <= 0.03928 {
            value / 12.92
        } else {
            ((value + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b)
}

/// WCAG 对比度比值 `(L1 + 0.05) / (L2 + 0.05)`，取值 1..=21。
/// 无法解析的颜色（`hsl()` / 具名色等）返回 `None`，调用方跳过该项。
pub(crate) fn contrast_ratio(fg: &str, bg: &str) -> Option<f64> {
    let fg = parse_srgb(fg)?;
    let bg = parse_srgb(bg)?;
    let l1 = relative_luminance(&fg);
    let l2 = relative_luminance(&bg);
    let (hi, lo) = if l1 >= l2 { (l1, l2) } else { (l2, l1) };
    Some((hi + 0.05) / (lo + 0.05))
}

/// 语义色对与 WCAG 下限，**阈值唯一来源 `docs/design/system/spec.md` §7.8**
/// （正文 4.5 / 大字 3 / 增强 7 三档）；此处只引条款号，不复制数值语义。
/// 每条 = (前景 token, 背景 token, 下限)；背景缺省 `--app-bg`。
const CONTRAST_PAIRS: &[(&str, Option<&str>, f64)] = &[
    ("--app-text-strong", None, 7.0), // ink-1 增强
    ("--app-text-2", None, 4.5),      // 正文
    ("--app-text-3", None, 3.0),      // 次要 / 大字
    ("--app-text", Some("--app-surface"), 4.5),
    ("--app-text", Some("--app-sunken"), 4.5),
];

/// 对最终生效 token 集跑对比度机检（TP-3 / 设计 D4）。
///
/// 对每条语义色对：前景 / 背景任一无法解析（`hsl()` / 具名色）→ 跳过（不误伤）；
/// 比值低于 §7.8 下限 → 把**前景 token** 回退到 `default_theme_tokens()` 对应值，
/// 并聚合一条告警。不整包拒绝；`radius` / `shadow` 等非颜色 token 不参与。
pub(crate) fn enforce_contrast(tokens: &mut BTreeMap<String, String>) -> Vec<String> {
    let defaults = default_theme_tokens();
    let mut fallback = Vec::new();
    for (fg, bg, threshold) in CONTRAST_PAIRS {
        let bg_key = bg.unwrap_or("--app-bg");
        let (Some(fg_value), Some(bg_value)) = (tokens.get(*fg), tokens.get(bg_key)) else {
            continue;
        };
        let Some(ratio) = contrast_ratio(fg_value, bg_value) else {
            continue;
        };
        if ratio >= *threshold {
            continue;
        }
        if let Some(default) = defaults.get(*fg) {
            fallback.push(format!(
                "{fg} 对比度 {ratio:.2} 低于 §7.8 下限 {threshold}（on {bg_key}），已回退默认值"
            ));
            tokens.insert((*fg).to_string(), default.clone());
        }
    }
    let mut warnings = Vec::new();
    if !fallback.is_empty() {
        warnings.push(format!("对比度机检：{}", fallback.join("；")));
    }
    warnings
}

/// 内置基底主题的默认 token 值（`src/styles/tokens.css` 的 `:root` 层，逐值对应）。
/// 这是 builtin 主题包 `contributes.theme` 的唯一来源：主题包只声明值，不复制
/// `tokens.css`；改配色只改 `tokens.css`，此处同步。键为 `--app-*` 全名。
pub(crate) fn default_theme_tokens() -> BTreeMap<String, String> {
    let pairs: &[(&str, &str)] = &[
        ("accent", "#6366f1"),
        ("accent-soft", "rgba(99, 102, 241, 0.1)"),
        ("bg", "#f7f7f6"),
        ("surface", "#fbfaf8"),
        ("sunken", "#f4f2ec"),
        ("text", "#24262b"),
        ("text-strong", "#16181c"),
        ("text-2", "#55595f"),
        ("text-3", "#8b8f96"),
        ("border", "#e7e3db"),
        ("border-strong", "#d8d3c8"),
        ("radius", "6px"),
        (
            "shadow",
            "0 1px 2px rgba(31, 26, 20, 0.05), 0 8px 24px rgba(31, 26, 20, 0.05)",
        ),
    ];
    pairs
        .iter()
        .map(|(name, value)| (format!("--app-{name}"), value.to_string()))
        .collect()
}

/// 解析单个 snippet 文件。成功返回 `Some`，失败（缺 id / 非法 frontmatter /
/// 未闭合）记录 warning 并返回 `None`。
fn parse_snippet(raw: &str, rel: &str, path: &Path, warnings: &mut Vec<String>) -> Option<Snippet> {
    // 容忍 UTF-8 BOM。
    let text = raw.strip_prefix('\u{feff}').unwrap_or(raw);

    // 首行必须是 `---`。
    let first_line = match text.find('\n') {
        Some(i) => &text[..i],
        None => text,
    };
    if first_line.trim_end_matches('\r') != "---" {
        warnings.push(format!("{rel}: 缺少 frontmatter（未以 --- 开头）"));
        return None;
    }
    let mut cursor = text.find('\n').map(|i| i + 1).unwrap_or(text.len());

    // 收集 frontmatter 行直到闭合 `---`。
    let mut fm_lines: Vec<&str> = Vec::new();
    let mut closed = false;
    while cursor < text.len() {
        let (line, next) = match text[cursor..].find('\n') {
            Some(i) => (&text[cursor..cursor + i], cursor + i + 1),
            None => (&text[cursor..], text.len()),
        };
        if line.trim_end_matches('\r') == "---" {
            cursor = next;
            closed = true;
            break;
        }
        fm_lines.push(line);
        cursor = next;
    }
    if !closed {
        warnings.push(format!("{rel}: frontmatter 未闭合"));
        return None;
    }

    // 扁平 YAML 子集：`key: value` 或 `key: [a, b]`。
    let mut map: BTreeMap<String, FrontValue> = BTreeMap::new();
    for line in fm_lines {
        let line = line.trim_end_matches('\r');
        let Some((key, value)) = line.split_once(':') else {
            warnings.push(format!("{rel}: 无法解析 frontmatter 行 {line:?}"));
            return None;
        };
        let key = key.trim();
        let value = value.trim();
        let parsed = if value.starts_with('[') && value.ends_with(']') {
            let inner = &value[1..value.len() - 1];
            FrontValue::List(
                inner
                    .split(',')
                    .map(|s| unquote(s.trim()))
                    .filter(|s| !s.is_empty())
                    .collect(),
            )
        } else {
            FrontValue::Scalar(unquote(value))
        };
        map.insert(key.to_string(), parsed);
    }

    // 正文：闭合 `---` 之后，去掉紧跟的一个空行，其余字节原样保留。
    let mut body = text[cursor..].to_string();
    if body.starts_with("\r\n") {
        body.drain(0..2);
    } else if body.starts_with('\n') {
        body.remove(0);
    }

    let id = match map.get("id") {
        Some(FrontValue::Scalar(s)) if is_valid_id(s) => s.clone(),
        Some(FrontValue::Scalar(s)) => {
            warnings.push(format!("{rel}: id {s:?} 格式非法（应为 [a-z0-9-]+）"));
            return None;
        }
        _ => {
            warnings.push(format!("{rel}: 缺少 id"));
            return None;
        }
    };

    let label = match map.get("label") {
        Some(FrontValue::Scalar(s)) if !s.is_empty() => s.clone(),
        _ => id.clone(),
    };

    let keywords = match map.get("keywords") {
        Some(FrontValue::List(list)) => list.clone(),
        Some(FrontValue::Scalar(s)) if !s.is_empty() => vec![s.clone()],
        _ => Vec::new(),
    };

    let icon = match map.get("icon") {
        Some(FrontValue::Scalar(s)) if !s.is_empty() => Some(s.clone()),
        _ => None,
    };

    Some(Snippet {
        id,
        label,
        keywords,
        icon,
        body,
        path: path.to_string_lossy().into_owned(),
    })
}

/// 扫描 `<dir>/snippets/*.md`。目录不存在返回空；读取失败记 warning。
pub(crate) fn scan_snippets(dir: &Path, warnings: &mut Vec<String>) -> Vec<Snippet> {
    let dir = dir.join("snippets");
    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Vec::new(),
        Err(e) => {
            warnings.push(format!("snippets: 无法读取目录（{e}）"));
            return Vec::new();
        }
    };

    let mut snippets = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.ends_with(".md") {
            continue;
        }
        let rel = format!("snippets/{name}");
        let Ok(raw) = std::fs::read_to_string(&path) else {
            warnings.push(format!("{rel}: 读取失败"));
            continue;
        };
        if let Some(snippet) = parse_snippet(&raw, &rel, &path, warnings) {
            snippets.push(snippet);
        }
    }
    snippets.sort_by(|a, b| a.id.cmp(&b.id));
    snippets
}

/// 扫描 `<dir>/templates/*.md`。文件名（去扩展名）即模板名；重名后读覆盖先读。
pub(crate) fn scan_templates(dir: &Path, warnings: &mut Vec<String>) -> Vec<Template> {
    let dir = dir.join("templates");
    let entries = match std::fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Vec::new(),
        Err(e) => {
            warnings.push(format!("templates: 无法读取目录（{e}）"));
            return Vec::new();
        }
    };

    let mut templates: BTreeMap<String, Template> = BTreeMap::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.ends_with(".md") {
            continue;
        }
        let rel = format!("templates/{name}");
        let Some(stem) = path.file_stem() else {
            warnings.push(format!("{rel}: 无法解析文件名"));
            continue;
        };
        let Ok(body) = std::fs::read_to_string(&path) else {
            warnings.push(format!("{rel}: 读取失败"));
            continue;
        };
        templates.insert(
            stem.to_string_lossy().into_owned(),
            Template {
                name: stem.to_string_lossy().into_owned(),
                body,
                path: path.to_string_lossy().into_owned(),
            },
        );
    }
    templates.into_values().collect()
}

/// 读取 `<dir>/theme.toml` 的 `[tokens]` 表，白名单校验键与值。
///
/// theme-pack-batch T6 / 设计 D7：`theme.toml` 是**最高优先级覆盖层**，只承载
/// token 值（`[tokens]` 表）——不承载主题包文件、不设置 `activeThemeId`、不复制
/// 激活包内容。与主题包是「基底 + 覆盖」关系：不迁移、不废弃、不双写。
/// `theme`（明暗模式）字段不在此解析，语义不动。
fn scan_theme(dir: &Path) -> ThemeTokens {
    let path = dir.join("theme.toml");
    let data = match std::fs::read_to_string(&path) {
        Ok(data) => data,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return ThemeTokens::default();
        }
        Err(e) => {
            return ThemeTokens {
                tokens: BTreeMap::new(),
                warnings: vec![format!("theme.toml: 读取失败（{e}）")],
            };
        }
    };

    let mut tokens = BTreeMap::new();
    let mut invalid = 0usize;
    let mut warnings = Vec::new();

    match toml::from_str::<toml::Value>(&data) {
        Ok(toml::Value::Table(table)) => {
            if let Some(toml::Value::Table(token_table)) = table.get("tokens") {
                for (key, value) in token_table {
                    let Some(value) = value.as_str() else {
                        invalid += 1;
                        continue;
                    };
                    let Some(key) = normalize_token_key(key) else {
                        invalid += 1;
                        continue;
                    };
                    let Some(key) = normalize_token_key(&key) else {
                        invalid += 1;
                        continue;
                    };
                    let name = key.strip_prefix("--app-").unwrap_or(&key);
                    if !is_valid_token_value(name, value) {
                        invalid += 1;
                        continue;
                    }
                    tokens.insert(key, value.to_string());
                }
            }
        }
        Ok(_) => warnings.push("theme.toml: 顶层不是表".into()),
        Err(e) => warnings.push(format!("theme.toml: 解析失败（{e}）")),
    }

    if invalid > 0 {
        warnings.push(format!("theme.toml: 忽略 {invalid} 个非法 token"));
    }

    ThemeTokens { tokens, warnings }
}

/// 省略 token 派生（T2）：主题包只声明关键 token 时，其余从内置基底补齐。
///
/// `docs/design/system/spec.md` §6 只给出各主题的字面值，未定义 token 间的派生
/// 公式（如 `surface` 与 `bg` 的换算关系）。因此这里不做臆造换算，缺失 token
/// 一律回落 `default_theme_tokens()` 的内置基底值。
/// TODO(theme-pack-batch): spec.md §6 若补 token 派生公式，替换本函数的回落实现。
fn derive_missing_tokens(tokens: &mut BTreeMap<String, String>) {
    for (key, value) in default_theme_tokens() {
        tokens.entry(key).or_insert(value);
    }
}

/// 扫描用户扩展目录，返回快照。任何缺失/非法都只记录 warning，不报错。
pub fn scan_extensions(config_dir: &Path) -> ExtensionsSnapshot {
    let active_theme_id = crate::config::load_config_at(config_dir)
        .ok()
        .and_then(|config| config.active_theme_id)
        .filter(|id| !id.trim().is_empty());
    scan_extensions_with_theme(config_dir, active_theme_id.as_deref())
}

/// 主题合成（theme-activation-model §3.2）：自下而上三层，后者覆盖前者——
/// 内置基底 ← 激活主题包 ← `theme.toml`。非主题贡献（snippets）沿用启用包聚合。
///
/// theme-pack-batch T6 / 设计 D7：`theme.toml` 保持**最高优先级覆盖层**，
/// 只覆盖 token 值；不迁移、不废弃、不双写（不承载主题包文件、不改写
/// `activeThemeId`）。`activeThemeId` 是 `user/settings.json` 的独立字段，
/// 与 `theme.toml` 分属两文件，互不写对方。
pub fn scan_extensions_with_theme(
    config_dir: &Path,
    active_theme_id: Option<&str>,
) -> ExtensionsSnapshot {
    let mut warnings = Vec::new();
    let mut snippets = scan_snippets(config_dir, &mut warnings);
    let templates = scan_templates(config_dir, &mut warnings);
    let mut theme = scan_theme(config_dir);

    let (active_tokens, active_warnings) =
        crate::extension_packages::active_theme_tokens_at(config_dir, active_theme_id);
    warnings.extend(active_warnings);

    let mut base = default_theme_tokens();
    for (key, value) in active_tokens {
        base.insert(key, value);
    }
    derive_missing_tokens(&mut base);
    for (key, value) in base {
        theme.tokens.entry(key).or_insert(value);
    }

    // 对比度机检（TP-3 / 设计 D4）：对「激活包 + theme.toml」最终 token 集跑，
    // 不达标前景回退默认 + 聚合告警。放在 theme.toml 覆盖之后，校验最终生效值。
    let before = theme.warnings.len();
    theme.warnings.extend(enforce_contrast(&mut theme.tokens));
    warnings.extend(theme.warnings.drain(before..));

    let (contributions, package_warnings) =
        crate::extension_packages::enabled_contributions(config_dir);
    let (effects, effect_warnings) = accept_effect_entries(&contributions.effects);
    warnings.extend(effect_warnings);
    let (lamp_pet_assets, asset_warnings) = project_lamp_pet_assets(&contributions.assets);
    warnings.extend(asset_warnings);
    let (lamp_pet_content, content_warnings) = project_lamp_pet_content(&contributions.content);
    warnings.extend(content_warnings);
    for snippet in contributions.snippets {
        if snippets.iter().any(|existing| existing.id == snippet.id) {
            continue;
        }
        snippets.push(Snippet {
            id: snippet.id.clone(),
            label: snippet.label,
            keywords: snippet.keywords,
            icon: None,
            body: snippet.body,
            path: format!("extension:{}", snippet.id),
        });
    }
    warnings.extend(package_warnings);

    let mut commands = crate::surfaces::command_catalog_entries().to_vec();
    commands.extend(contributions.commands);

    ExtensionsSnapshot {
        snippets,
        templates,
        theme,
        effects,
        lamp_pet_assets,
        lamp_pet_content,
        commands,
        slash: contributions.slash,
        selection: contributions.selection,
        skills: contributions.skills,
        warnings,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_ext_{tag}_"))
            .tempdir()
            .expect("create temp dir")
    }

    fn write_file(dir: &Path, rel: &str, content: &str) {
        let path = dir.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
    }

    #[test]
    fn parses_snippet_and_template() {
        let dir = temp_dir("parse");
        let base = dir.path();
        write_file(
            base,
            "snippets/weekly.md",
            "---\nid: weekly-review\nlabel: 周报模板\nkeywords: [zhoubao, weekly]\nicon: DocTextOutlined\n---\n## 本周\n\n- 完成：\n",
        );
        write_file(base, "templates/日记.md", "# {{title}}\n{{date}}\n");

        let snapshot = scan_extensions(base);

        assert!(snapshot.warnings.is_empty(), "got {:?}", snapshot.warnings);
        assert_eq!(snapshot.snippets.len(), 1);
        let snippet = &snapshot.snippets[0];
        assert_eq!(snippet.id, "weekly-review");
        assert_eq!(snippet.label, "周报模板");
        assert_eq!(snippet.keywords, vec!["zhoubao", "weekly"]);
        assert_eq!(snippet.icon.as_deref(), Some("DocTextOutlined"));
        assert_eq!(snippet.body, "## 本周\n\n- 完成：\n");

        assert_eq!(snapshot.templates.len(), 1);
        assert_eq!(snapshot.templates[0].name, "日记");
        assert_eq!(snapshot.templates[0].body, "# {{title}}\n{{date}}\n");
    }

    #[test]
    fn snapshot_projects_builtin_command_catalog() {
        let dir = temp_dir("commands");
        let snapshot = scan_extensions(dir.path());
        assert!(!snapshot.commands.is_empty(), "快照应投影内置命令目录");
        let grid = snapshot
            .commands
            .iter()
            .find(|command| command.id == "open-grid")
            .expect("应有 open-grid");
        assert_eq!(grid.label, "网格概览");
        assert!(!grid.description.is_empty());
    }

    #[test]
    fn snippet_without_id_is_skipped_with_warning() {
        let dir = temp_dir("noid");
        let base = dir.path();
        write_file(base, "snippets/bad.md", "---\nlabel: 无 id\n---\n正文\n");

        let snapshot = scan_extensions(base);

        assert!(snapshot.snippets.is_empty());
        assert_eq!(snapshot.warnings.len(), 1);
        assert!(
            snapshot.warnings[0].contains("snippets/bad.md")
                && snapshot.warnings[0].contains("缺少 id"),
            "got {:?}",
            snapshot.warnings
        );
    }

    #[test]
    fn snippet_with_invalid_id_is_skipped() {
        let dir = temp_dir("badid");
        let base = dir.path();
        write_file(base, "snippets/bad.md", "---\nid: Bad_ID\n---\n正文\n");

        let snapshot = scan_extensions(base);

        assert!(snapshot.snippets.is_empty());
        assert_eq!(snapshot.warnings.len(), 1);
        assert!(
            snapshot.warnings[0].contains("格式非法"),
            "got {:?}",
            snapshot.warnings
        );
    }

    #[test]
    fn invalid_frontmatter_is_skipped() {
        let dir = temp_dir("badfm");
        let base = dir.path();
        // 未以 --- 开头
        write_file(base, "snippets/a.md", "id: no-frontmatter\n---\n正文\n");
        // 未闭合
        write_file(base, "snippets/b.md", "---\nid: unclosed\n正文\n");
        // 行无法解析
        write_file(
            base,
            "snippets/c.md",
            "---\nid: ok\nbroken line\n---\n正文\n",
        );

        let snapshot = scan_extensions(base);

        assert!(snapshot.snippets.is_empty());
        assert_eq!(snapshot.warnings.len(), 3, "got {:?}", snapshot.warnings);
        assert!(snapshot
            .warnings
            .iter()
            .any(|w| w.contains("缺少 frontmatter")));
        assert!(snapshot.warnings.iter().any(|w| w.contains("未闭合")));
        assert!(snapshot.warnings.iter().any(|w| w.contains("无法解析")));
    }

    #[test]
    fn missing_directories_return_empty_not_error() {
        let dir = temp_dir("empty");
        let base = dir.path();

        let snapshot = scan_extensions(base);

        assert!(snapshot.snippets.is_empty());
        assert!(snapshot.templates.is_empty());
        // 无主题包激活时，基底 = 内置默认 token（13 个），不再是空表。
        assert_eq!(snapshot.theme.tokens.len(), DECLARED_TOKENS.len());
        assert!(snapshot.theme.warnings.is_empty());
        assert!(snapshot.warnings.is_empty());
    }

    #[test]
    fn theme_valid_tokens_are_kept() {
        let dir = temp_dir("theme_ok");
        let base = dir.path();
        write_file(
            base,
            "theme.toml",
            "[tokens]\n--app-accent = \"#c2410c\"\n--app-bg = \"rgb(255, 255, 255)\"\n--app-text = \"red\"\n",
        );

        let snapshot = scan_extensions(base);

        assert!(
            snapshot.theme.warnings.is_empty(),
            "got {:?}",
            snapshot.theme.warnings
        );
        assert_eq!(
            snapshot
                .theme
                .tokens
                .get("--app-accent")
                .map(String::as_str),
            Some("#c2410c")
        );
        assert_eq!(
            snapshot.theme.tokens.get("--app-bg").map(String::as_str),
            Some("rgb(255, 255, 255)")
        );
        assert_eq!(
            snapshot.theme.tokens.get("--app-text").map(String::as_str),
            Some("red")
        );
    }

    #[test]
    fn theme_bare_token_name_matches_prefixed_form() {
        let dir = temp_dir("theme_bare");
        let base = dir.path();
        write_file(
            base,
            "theme.toml",
            "[tokens]\naccent = \"#c2410c\"\ntext-2 = \"#55595f\"\n",
        );

        let snapshot = scan_extensions(base);

        assert!(
            snapshot.theme.warnings.is_empty(),
            "got {:?}",
            snapshot.theme.warnings
        );
        assert_eq!(
            snapshot
                .theme
                .tokens
                .get("--app-accent")
                .map(String::as_str),
            Some("#c2410c")
        );
        assert_eq!(
            snapshot
                .theme
                .tokens
                .get("--app-text-2")
                .map(String::as_str),
            Some("#55595f")
        );
        assert!(!snapshot.theme.tokens.contains_key("accent"));
    }

    #[test]
    fn theme_undeclared_app_prefixed_key_is_rejected() {
        let dir = temp_dir("theme_undeclared");
        let base = dir.path();
        write_file(
            base,
            "theme.toml",
            "[tokens]\n--app-not-a-real-token = \"#fff\"\n--app-accent = \"#c2410c\"\n",
        );

        let snapshot = scan_extensions(base);

        assert!(snapshot.theme.tokens.contains_key("--app-accent"));
        assert!(!snapshot.theme.tokens.contains_key("--app-not-a-real-token"));
        assert_eq!(
            snapshot.theme.warnings.len(),
            1,
            "got {:?}",
            snapshot.theme.warnings
        );
        assert!(snapshot.theme.warnings[0].contains("忽略 1 个非法 token"));
    }

    #[test]
    fn theme_radius_and_shadow_accept_their_own_shapes() {
        let dir = temp_dir("theme_radius_shadow");
        let base = dir.path();
        write_file(
            base,
            "theme.toml",
            "[tokens]\n--app-radius = \"8px\"\n--app-shadow = \"0 1px 2px rgba(0,0,0,.2)\"\n",
        );

        let snapshot = scan_extensions(base);

        assert!(
            snapshot.theme.warnings.is_empty(),
            "got {:?}",
            snapshot.theme.warnings
        );
        assert_eq!(
            snapshot
                .theme
                .tokens
                .get("--app-radius")
                .map(String::as_str),
            Some("8px")
        );
        assert_eq!(
            snapshot
                .theme
                .tokens
                .get("--app-shadow")
                .map(String::as_str),
            Some("0 1px 2px rgba(0,0,0,.2)")
        );
    }

    #[test]
    fn theme_invalid_radius_and_shadow_are_rejected() {
        let dir = temp_dir("theme_bad_shape");
        let base = dir.path();
        write_file(
            base,
            "theme.toml",
            "[tokens]\n--app-radius = \"red\"\n--app-shadow = \"solid\"\n--app-accent = \"#c2410c\"\n",
        );

        let snapshot = scan_extensions(base);

        assert!(snapshot.theme.tokens.contains_key("--app-accent"));
        // 非法 radius/shadow 被丢弃后，基底仍补齐这两个 token（取内置默认值）。
        assert_eq!(
            snapshot
                .theme
                .tokens
                .get("--app-radius")
                .map(String::as_str),
            Some("6px")
        );
        assert!(snapshot.theme.tokens.contains_key("--app-shadow"));
        assert_eq!(
            snapshot.theme.warnings.len(),
            1,
            "got {:?}",
            snapshot.theme.warnings
        );
        assert!(snapshot.theme.warnings[0].contains("忽略 2 个非法 token"));
    }

    #[test]
    fn radius_and_shadow_shapes_reject_injection_prefixes() {
        assert!(!is_valid_radius("url(http://x)"));
        assert!(!is_valid_radius("expression(alert(1))"));
        assert!(!is_valid_radius("var(--x)"));
        assert!(!is_valid_radius("-4px"));
        assert!(!is_valid_radius("red"));
        assert!(is_valid_radius("0"));
        assert!(is_valid_radius("0.5rem"));
        assert!(is_valid_radius("8px"));
        assert!(is_valid_radius("50%"));

        assert!(!is_valid_shadow("url(http://x)"));
        assert!(!is_valid_shadow("expression(alert(1))"));
        assert!(!is_valid_shadow("var(--x)"));
        assert!(!is_valid_shadow("solid"));
        assert!(!is_valid_shadow("0 1px"));
        assert!(is_valid_shadow("none"));
        assert!(is_valid_shadow("0 1px 2px rgba(0,0,0,.2)"));
        assert!(is_valid_shadow("inset 0 1px 2px #000"));
        assert!(is_valid_shadow("0 1px 2px #000, 0 8px 24px rgba(0,0,0,.1)"));
    }

    #[test]
    fn theme_invalid_keys_and_values_are_aggregated_into_one_warning() {
        let dir = temp_dir("theme_bad");
        let base = dir.path();
        write_file(
            base,
            "theme.toml",
            "[tokens]\n--app-accent = \"#c2410c\"\n--unknown = \"#fff\"\n--app-bg = \"url(http://x)\"\n--app-text = \"expression(alert(1))\"\n",
        );

        let snapshot = scan_extensions(base);

        // 合法的那个保留；非法 bg/text 被丢弃后由基底补齐（取内置默认值）。
        assert!(snapshot.theme.tokens.contains_key("--app-accent"));
        assert!(!snapshot.theme.tokens.contains_key("--unknown"));
        assert_eq!(
            snapshot.theme.tokens.get("--app-bg").map(String::as_str),
            Some("#f7f7f6")
        );
        assert_eq!(
            snapshot.theme.tokens.get("--app-text").map(String::as_str),
            Some("#24262b")
        );
        // 3 个非法项聚合成一条 warning
        assert_eq!(
            snapshot.theme.warnings.len(),
            1,
            "got {:?}",
            snapshot.theme.warnings
        );
        assert!(
            snapshot.theme.warnings[0].contains("忽略 3 个非法 token"),
            "got {:?}",
            snapshot.theme.warnings
        );
    }

    #[test]
    fn snippet_body_bytes_preserved_with_chinese_and_newlines() {
        let dir = temp_dir("bytes");
        let base = dir.path();
        let body = "中文正文\n第二行\r\n第三行\t缩进\n";
        write_file(base, "snippets/cn.md", &format!("---\nid: cn\n---\n{body}"));

        let snapshot = scan_extensions(base);

        assert_eq!(snapshot.snippets.len(), 1);
        assert_eq!(snapshot.snippets[0].body, body);
    }

    #[test]
    fn snippet_body_drops_one_leading_blank_line_only() {
        let dir = temp_dir("blank");
        let base = dir.path();
        write_file(base, "snippets/a.md", "---\nid: a\n---\n\n\n正文\n");

        let snapshot = scan_extensions(base);

        // 只去掉紧跟的一个空行，保留第二个空行
        assert_eq!(snapshot.snippets[0].body, "\n正文\n");
    }

    #[test]
    fn snippet_defaults_label_and_keywords() {
        let dir = temp_dir("defaults");
        let base = dir.path();
        write_file(base, "snippets/a.md", "---\nid: plain\n---\n正文\n");

        let snapshot = scan_extensions(base);

        assert_eq!(snapshot.snippets[0].label, "plain");
        assert!(snapshot.snippets[0].keywords.is_empty());
        assert!(snapshot.snippets[0].icon.is_none());
    }

    #[test]
    fn template_duplicate_name_last_read_wins() {
        let dir = temp_dir("dup");
        let base = dir.path();
        // 同名不同目录不会发生（同目录），此处验证重名覆盖语义用两个同名文件无法共存，
        // 改为验证多个模板按名去重后数量正确。
        write_file(base, "templates/a.md", "A\n");
        write_file(base, "templates/b.md", "B\n");

        let snapshot = scan_extensions(base);

        assert_eq!(snapshot.templates.len(), 2);
        let names: Vec<_> = snapshot.templates.iter().map(|t| t.name.clone()).collect();
        assert!(names.contains(&"a".to_string()));
        assert!(names.contains(&"b".to_string()));
    }

    #[test]
    fn non_md_files_are_ignored() {
        let dir = temp_dir("nonmd");
        let base = dir.path();
        write_file(base, "snippets/readme.txt", "---\nid: x\n---\n正文\n");
        write_file(base, "templates/notes.txt", "正文\n");

        let snapshot = scan_extensions(base);

        assert!(snapshot.snippets.is_empty());
        assert!(snapshot.templates.is_empty());
        assert!(snapshot.warnings.is_empty());
    }

    fn write_extension_package(
        base: &Path,
        id: &str,
        contributes: serde_json::Value,
        permissions: &[&str],
    ) {
        write_extension_package_with_kind(base, id, "config", contributes, permissions);
    }

    fn write_extension_package_with_kind(
        base: &Path,
        id: &str,
        kind: &str,
        contributes: serde_json::Value,
        permissions: &[&str],
    ) {
        write_file(
            base,
            &format!("extensions/{id}/manifest.json"),
            &serde_json::json!({
                "id": id,
                "name": format!("{id} 包"),
                "version": "1.0.0",
                "description": "d",
                "source": "user",
                "schemaVersion": 2,
                "kind": kind,
                "contributes": contributes,
                "permissions": permissions,
            })
            .to_string(),
        );
        write_file(base, &format!("extensions/{id}/SKILL.md"), "# 包\n");
    }

    #[test]
    fn package_theme_tokens_and_snippets_merge_without_overriding_user_files() {
        let dir = temp_dir("package_contrib");
        let base = dir.path();
        write_file(base, "theme.toml", "[tokens]\naccent = \"#111111\"\n");
        write_file(
            base,
            "snippets/pkg-snippet.md",
            "---\nid: pkg-snippet\nlabel: 用户片段\n---\n用户正文\n",
        );
        write_extension_package(
            base,
            "pkg",
            serde_json::json!({
                "theme": {"accent": "#c2410c", "bg": "#ffffff"},
                "snippets": [
                    {"id": "pkg-snippet", "body": "包正文"},
                    {"id": "pkg-extra", "label": "包片段", "body": "# extra"}
                ]
            }),
            &["theme:write", "snippets:add"],
        );

        let snapshot = scan_extensions(base);

        assert!(snapshot.warnings.is_empty(), "got {:?}", snapshot.warnings);
        assert_eq!(
            snapshot
                .theme
                .tokens
                .get("--app-accent")
                .map(String::as_str),
            Some("#111111")
        );
        // pkg 是 config 包（非主题包）且未激活，其 theme 贡献不进基底；
        // bg 回落内置基底默认值。
        assert_eq!(
            snapshot.theme.tokens.get("--app-bg").map(String::as_str),
            Some("#f7f7f6")
        );
        assert_eq!(snapshot.snippets.len(), 2);
        let existing = snapshot
            .snippets
            .iter()
            .find(|s| s.id == "pkg-snippet")
            .unwrap();
        assert_eq!(existing.body, "用户正文\n");
        let extra = snapshot
            .snippets
            .iter()
            .find(|s| s.id == "pkg-extra")
            .unwrap();
        assert_eq!(extra.body, "# extra");
        assert_eq!(extra.label, "包片段");
    }

    #[test]
    fn package_contributions_without_scope_flow_warnings_into_snapshot() {
        let dir = temp_dir("package_warn");
        let base = dir.path();
        write_extension_package(
            base,
            "pkg",
            serde_json::json!({"toolbar": ["format-bold"]}),
            &[],
        );

        let snapshot = scan_extensions(base);

        assert_eq!(snapshot.warnings.len(), 1, "got {:?}", snapshot.warnings);
        assert!(
            snapshot.warnings[0].contains("pkg") && snapshot.warnings[0].contains("toolbar:add"),
            "got {:?}",
            snapshot.warnings
        );
    }

    fn write_theme_package(base: &Path, id: &str, theme: serde_json::Value) {
        write_file(
            base,
            &format!("extensions/{id}/manifest.json"),
            &serde_json::json!({
                "id": id,
                "name": format!("{id} 主题"),
                "version": "1.0.0",
                "description": "d",
                "source": "user",
                "schemaVersion": 2,
                "kind": "theme",
                "contributes": {"theme": theme},
                "permissions": ["theme:write"],
            })
            .to_string(),
        );
        write_file(base, &format!("extensions/{id}/SKILL.md"), "# 包\n");
    }

    #[test]
    fn active_theme_package_supplies_base_and_other_packages_do_not_mix() {
        let dir = temp_dir("active_theme");
        let base = dir.path();
        write_theme_package(
            base,
            "theme-a",
            serde_json::json!({"accent": "#c2410c", "bg": "#ffffff"}),
        );
        write_theme_package(
            base,
            "theme-b",
            serde_json::json!({"accent": "#0f766e", "text": "#101010"}),
        );

        let snapshot = scan_extensions_with_theme(base, Some("theme-a"));

        assert!(
            snapshot.warnings.iter().all(|w| !w.contains("回落")),
            "got {:?}",
            snapshot.warnings
        );
        assert_eq!(
            snapshot
                .theme
                .tokens
                .get("--app-accent")
                .map(String::as_str),
            Some("#c2410c")
        );
        assert_eq!(
            snapshot.theme.tokens.get("--app-bg").map(String::as_str),
            Some("#ffffff")
        );
        // theme-b 未激活，其 accent/text 不得混入。
        assert_ne!(
            snapshot
                .theme
                .tokens
                .get("--app-accent")
                .map(String::as_str),
            Some("#0f766e")
        );
        // theme-a 未声明 text，由内置基底补齐。
        assert_eq!(
            snapshot.theme.tokens.get("--app-text").map(String::as_str),
            Some("#24262b")
        );
    }

    #[test]
    fn theme_toml_overrides_active_theme_base() {
        let dir = temp_dir("theme_toml_over");
        let base = dir.path();
        write_theme_package(
            base,
            "theme-a",
            serde_json::json!({"accent": "#c2410c", "bg": "#ffffff"}),
        );
        write_file(base, "theme.toml", "[tokens]\naccent = \"#111111\"\n");

        let snapshot = scan_extensions_with_theme(base, Some("theme-a"));

        // theme.toml 是最高覆盖层，胜过激活包基底。
        assert_eq!(
            snapshot
                .theme
                .tokens
                .get("--app-accent")
                .map(String::as_str),
            Some("#111111")
        );
        assert_eq!(
            snapshot.theme.tokens.get("--app-bg").map(String::as_str),
            Some("#ffffff")
        );
    }

    #[test]
    fn unknown_active_theme_id_falls_back_to_builtin_with_warning() {
        let dir = temp_dir("theme_unknown");
        let base = dir.path();
        write_theme_package(base, "theme-a", serde_json::json!({"accent": "#c2410c"}));

        let snapshot = scan_extensions_with_theme(base, Some("no-such-theme"));

        assert_eq!(
            snapshot
                .theme
                .tokens
                .get("--app-accent")
                .map(String::as_str),
            Some("#6366f1")
        );
        assert!(
            snapshot
                .warnings
                .iter()
                .any(|w| w.contains("no-such-theme") && w.contains("未知")),
            "got {:?}",
            snapshot.warnings
        );
    }

    #[test]
    fn missing_active_theme_id_uses_builtin_base_without_warning() {
        let dir = temp_dir("theme_none");
        let base = dir.path();

        let snapshot = scan_extensions_with_theme(base, None);

        assert!(snapshot.warnings.is_empty(), "got {:?}", snapshot.warnings);
        assert_eq!(
            snapshot
                .theme
                .tokens
                .get("--app-accent")
                .map(String::as_str),
            Some("#6366f1")
        );
    }

    #[test]
    fn non_theme_package_cannot_be_activated() {
        let dir = temp_dir("theme_non_theme");
        let base = dir.path();
        write_extension_package(
            base,
            "config-pkg",
            serde_json::json!({"theme": {"accent": "#c2410c"}}),
            &["theme:write"],
        );

        let snapshot = scan_extensions_with_theme(base, Some("config-pkg"));

        assert_eq!(
            snapshot
                .theme
                .tokens
                .get("--app-accent")
                .map(String::as_str),
            Some("#6366f1")
        );
        assert!(
            snapshot
                .warnings
                .iter()
                .any(|w| w.contains("config-pkg") && w.contains("不是主题包")),
            "got {:?}",
            snapshot.warnings
        );
    }

    #[test]
    fn derive_missing_tokens_fills_only_absent_keys() {
        let mut tokens = BTreeMap::new();
        tokens.insert("--app-accent".into(), "#c2410c".into());
        derive_missing_tokens(&mut tokens);

        assert_eq!(tokens.len(), DECLARED_TOKENS.len());
        assert_eq!(
            tokens.get("--app-accent").map(String::as_str),
            Some("#c2410c")
        );
        assert_eq!(tokens.get("--app-bg").map(String::as_str), Some("#f7f7f6"));
    }

    // ── 对比度机检（theme-pack-batch T3 / spec §7.8）──────────────

    #[test]
    fn contrast_ratio_matches_wcag_reference_values() {
        // WCAG 2.x 参考值：黑白 21，同色 1。
        assert!((contrast_ratio("#000000", "#ffffff").unwrap() - 21.0).abs() < 1e-9);
        assert!((contrast_ratio("#ffffff", "#ffffff").unwrap() - 1.0).abs() < 1e-9);
        // #777777 on #ffffff ≈ 4.48（低于正文 4.5）。
        let ratio = contrast_ratio("#777777", "#ffffff").unwrap();
        assert!((ratio - 4.478).abs() < 0.01, "got {ratio}");
        // 对称：前后景互换结果一致。
        let a = contrast_ratio("#24262b", "#f7f7f6").unwrap();
        let b = contrast_ratio("#f7f7f6", "#24262b").unwrap();
        assert!((a - b).abs() < 1e-9);
    }

    #[test]
    fn contrast_ratio_parses_hex_and_rgb_forms() {
        // 3 位 hex 与 6 位 hex 等价。
        let short = contrast_ratio("#fff", "#000000").unwrap();
        let long = contrast_ratio("#ffffff", "#000").unwrap();
        assert!((short - long).abs() < 1e-9);
        // rgb() / rgba() 与 hex 等价。
        let hex = contrast_ratio("#ffffff", "#000000").unwrap();
        let rgb = contrast_ratio("rgb(255, 255, 255)", "rgb(0, 0, 0)").unwrap();
        let rgba = contrast_ratio("rgba(255,255,255,1)", "#000000").unwrap();
        assert!((hex - rgb).abs() < 1e-9);
        assert!((hex - rgba).abs() < 1e-9);
        // 百分比通道。
        let percent = contrast_ratio("rgb(100%, 100%, 100%)", "#000000").unwrap();
        assert!((hex - percent).abs() < 1e-9);
    }

    #[test]
    fn contrast_ratio_returns_none_for_unparseable_colors() {
        assert!(contrast_ratio("hsl(0, 0%, 50%)", "#ffffff").is_none());
        assert!(contrast_ratio("red", "#ffffff").is_none());
        assert!(contrast_ratio("var(--app-bg)", "#ffffff").is_none());
        assert!(contrast_ratio("#ggg", "#ffffff").is_none());
        assert!(contrast_ratio("#12345", "#ffffff").is_none());
    }

    #[test]
    fn enforce_contrast_falls_back_low_contrast_foreground_and_aggregates_one_warning() {
        let mut tokens = default_theme_tokens();
        // 深灰字 on 浅底：对比度远低于 §7.8 下限。
        tokens.insert("--app-text-2".into(), "#c8c8c8".into());

        let warnings = enforce_contrast(&mut tokens);

        assert_eq!(
            tokens.get("--app-text-2").map(String::as_str),
            Some("#55595f"),
            "不达标前景应回退内置默认值"
        );
        assert_eq!(warnings.len(), 1, "应聚合为一条告警：{warnings:?}");
        assert!(
            warnings[0].contains("--app-text-2") && warnings[0].contains("对比度"),
            "got {warnings:?}"
        );
    }

    #[test]
    fn enforce_contrast_passes_wcag_compliant_tokens_without_warning() {
        let mut tokens = default_theme_tokens();
        // 内置基底本身满足 §7.8（见 scripts/check-tokens.mjs C 项）。
        let warnings = enforce_contrast(&mut tokens);
        assert!(warnings.is_empty(), "got {warnings:?}");
        assert_eq!(
            tokens.get("--app-text-strong").map(String::as_str),
            Some("#16181c")
        );
    }

    #[test]
    fn enforce_contrast_skips_unparseable_colors_without_error() {
        let mut tokens = default_theme_tokens();
        // 具名色合法但不可解析 → 跳过该项，不报错、不回退。
        tokens.insert("--app-text-2".into(), "red".into());
        let warnings = enforce_contrast(&mut tokens);
        assert!(warnings.is_empty(), "got {warnings:?}");
        assert_eq!(tokens.get("--app-text-2").map(String::as_str), Some("red"));
    }

    #[test]
    fn enforce_contrast_does_not_touch_radius_or_shadow() {
        let mut tokens = default_theme_tokens();
        tokens.insert("--app-radius".into(), "0px".into());
        tokens.insert("--app-shadow".into(), "none".into());
        let warnings = enforce_contrast(&mut tokens);
        assert!(warnings.is_empty(), "got {warnings:?}");
        assert_eq!(tokens.get("--app-radius").map(String::as_str), Some("0px"));
        assert_eq!(tokens.get("--app-shadow").map(String::as_str), Some("none"));
    }

    #[test]
    fn low_contrast_active_theme_falls_back_with_aggregated_warning() {
        let dir = temp_dir("theme_contrast");
        let base = dir.path();
        write_theme_package(
            base,
            "theme-low",
            serde_json::json!({"bg": "#ffffff", "text-2": "#c8c8c8"}),
        );

        let snapshot = scan_extensions_with_theme(base, Some("theme-low"));

        assert_eq!(
            snapshot
                .theme
                .tokens
                .get("--app-text-2")
                .map(String::as_str),
            Some("#55595f"),
            "低对比前景应回退默认"
        );
        assert!(
            snapshot
                .warnings
                .iter()
                .any(|w| w.contains("对比度") && w.contains("--app-text-2")),
            "got {:?}",
            snapshot.warnings
        );
    }

    // ── theme.toml 关系对账（theme-pack-batch T6 / 设计 D7 / spec TP-6）──────

    #[test]
    fn theme_toml_wins_over_active_theme_package_token() {
        // 对账 1：theme.toml 是最高优先级覆盖层，同名 token 盖过激活主题包。
        let dir = temp_dir("t6_toml_wins");
        let base = dir.path();
        write_theme_package(
            base,
            "theme-a",
            serde_json::json!({"accent": "#c2410c", "bg": "#ffffff"}),
        );
        write_file(base, "theme.toml", "[tokens]\naccent = \"#111111\"\n");

        let snapshot = scan_extensions_with_theme(base, Some("theme-a"));

        assert_eq!(
            snapshot
                .theme
                .tokens
                .get("--app-accent")
                .map(String::as_str),
            Some("#111111"),
            "theme.toml 同名 token 必须盖过激活包"
        );
        // 激活包未被子写：包未声明的 bg 仍来自包值，未被 theme.toml 改写。
        assert_eq!(
            snapshot.theme.tokens.get("--app-bg").map(String::as_str),
            Some("#ffffff")
        );
    }

    #[test]
    fn theme_toml_carries_only_tokens_not_packages_or_active_theme_id() {
        // 对账 2：theme.toml 只承载 token 值——不承载主题包文件、不设置
        // activeThemeId。即便文件里写了 activeThemeId，也不被解析生效。
        let dir = temp_dir("t6_toml_scope");
        let base = dir.path();
        write_theme_package(base, "theme-a", serde_json::json!({"accent": "#c2410c"}));
        write_theme_package(base, "theme-b", serde_json::json!({"accent": "#0f766e"}));
        write_file(
            base,
            "theme.toml",
            "[tokens]\naccent = \"#111111\"\nactiveThemeId = \"theme-b\"\n",
        );

        // 不传 active_theme_id（等价于 config 未设）：theme.toml 里的
        // activeThemeId 不得被解析成激活选择，theme-b 不得生效。
        let snapshot = scan_extensions_with_theme(base, None);

        assert_eq!(
            snapshot
                .theme
                .tokens
                .get("--app-accent")
                .map(String::as_str),
            Some("#111111"),
            "theme.toml 的 token 覆盖仍生效"
        );
        assert_ne!(
            snapshot
                .theme
                .tokens
                .get("--app-accent")
                .map(String::as_str),
            Some("#0f766e"),
            "theme.toml 内的 activeThemeId 不得激活 theme-b"
        );
        // theme.toml 不承载主题包文件：只有 theme.toml 时，extensions/ 下包
        // 的 token 不进生效集合（未激活）。
        assert!(
            !snapshot.theme.tokens.values().any(|v| v == "#c2410c"),
            "theme.toml 不得复制激活包内容"
        );
    }

    #[test]
    fn active_theme_id_and_theme_toml_do_not_double_write() {
        // 对账 3：不双写——设置 activeThemeId（config）不改写 theme.toml 文件；
        // 写 theme.toml 不改 activeThemeId。两处独立。
        let dir = temp_dir("t6_no_double_write");
        let base = dir.path();
        write_theme_package(base, "theme-a", serde_json::json!({"accent": "#c2410c"}));
        let toml_path = base.join("theme.toml");
        let toml_before = std::fs::read_to_string(&toml_path).unwrap_or_default();

        // 写 activeThemeId → 只动 user/settings.json，theme.toml 字节不变。
        let patched =
            crate::config::apply_patch_at(base, &serde_json::json!({"activeThemeId": "theme-a"}))
                .unwrap();
        assert_eq!(patched.active_theme_id.as_deref(), Some("theme-a"));
        assert_eq!(
            std::fs::read_to_string(&toml_path).unwrap_or_default(),
            toml_before,
            "写 activeThemeId 不得改写 theme.toml"
        );

        // 写 theme.toml → activeThemeId 保持不变（不被 theme.toml 反向设置）。
        std::fs::write(&toml_path, "[tokens]\naccent = \"#111111\"\n").unwrap();
        let config = crate::config::load_config_at(base).unwrap();
        assert_eq!(
            config.active_theme_id.as_deref(),
            Some("theme-a"),
            "写 theme.toml 不得改 activeThemeId"
        );
    }

    // ── 效果原语机检（content-pack-festival-themes 票2 / 设计 D1 effect 层）──

    #[test]
    fn effect_entry_accepts_glow_with_valid_color() {
        let entry = serde_json::json!({
            "id": "pkg-glow", "primitive": "glow", "params": {"color": "#c2410c"}
        });
        assert!(validate_effect_entry(&entry).is_ok());
    }

    #[test]
    fn effect_entry_rejects_forbidden_css_fields() {
        for field in ["css", "style", "selector", "html"] {
            let entry = serde_json::json!({
                "id": "pkg-glow", "primitive": "glow",
                "params": {"color": "#c2410c"}, field: "body{color:red}"
            });
            let err = validate_effect_entry(&entry).expect_err(field);
            assert!(err.contains(field), "got {err}");
        }
    }

    #[test]
    fn effect_entry_rejects_forbidden_value_prefixes() {
        for bad in ["url(http://x)", "expression(alert(1))", "var(--x)"] {
            let entry = serde_json::json!({
                "id": "pkg-glow", "primitive": "glow", "params": {"color": bad}
            });
            assert!(validate_effect_entry(&entry).is_err(), "{bad} 应被拒收");
        }
    }

    #[test]
    fn effect_entry_rejects_unknown_primitive() {
        let entry = serde_json::json!({
            "id": "pkg-x", "primitive": "shader", "params": {}
        });
        let err = validate_effect_entry(&entry).expect_err("未知原语应被拒收");
        assert!(err.contains("shader") && err.contains("闭集"), "got {err}");
    }

    #[test]
    fn effect_entry_rejects_invalid_color_value() {
        let entry = serde_json::json!({
            "id": "pkg-glow", "primitive": "glow", "params": {"color": "not-a-color"}
        });
        assert!(validate_effect_entry(&entry).is_err());
    }

    #[test]
    fn motion_entry_requires_disableable_true() {
        let missing = serde_json::json!({
            "id": "pkg-motion", "primitive": "motion", "params": {"frequency": 2.0}
        });
        let err = validate_effect_entry(&missing).expect_err("缺 disableable 应被拒收");
        assert!(err.contains("disableable"), "got {err}");

        let false_value = serde_json::json!({
            "id": "pkg-motion", "primitive": "motion",
            "params": {"frequency": 2.0, "disableable": false}
        });
        let err = validate_effect_entry(&false_value).expect_err("disableable=false 应被拒收");
        assert!(err.contains("disableable"), "got {err}");
    }

    #[test]
    fn motion_entry_rejects_frequency_over_host_cap() {
        let over = serde_json::json!({
            "id": "pkg-motion", "primitive": "motion",
            "params": {"frequency": MAX_MOTION_FREQUENCY + 1.0, "disableable": true}
        });
        let err = validate_effect_entry(&over).expect_err("频率越界应被拒收");
        assert!(
            err.contains("frequency") && err.contains("越界"),
            "got {err}"
        );

        let boundary = serde_json::json!({
            "id": "pkg-motion", "primitive": "motion",
            "params": {"frequency": MAX_MOTION_FREQUENCY, "disableable": true}
        });
        assert!(validate_effect_entry(&boundary).is_ok(), "上限值应放行");
    }

    #[test]
    fn accept_effect_entries_rejects_bad_and_keeps_good_aggregating_one_warning() {
        let entries = vec![
            serde_json::json!({"id": "ok-glow", "primitive": "glow",
                               "params": {"color": "#c2410c"}}),
            serde_json::json!({"id": "bad-css", "primitive": "glow",
                               "params": {}, "css": "body{color:red}"}),
            serde_json::json!({"id": "bad-motion", "primitive": "motion",
                               "params": {"frequency": 99.0, "disableable": true}}),
        ];

        let (accepted, warnings) = accept_effect_entries(&entries);

        assert_eq!(accepted.len(), 1);
        assert_eq!(accepted[0]["id"], serde_json::json!("ok-glow"));
        assert_eq!(warnings.len(), 1, "拒收项聚合成一条：{warnings:?}");
        assert!(
            warnings[0].contains("2 项被拒") && warnings[0].contains("bad-css"),
            "got {warnings:?}"
        );
    }

    #[test]
    fn effect_package_effects_flow_into_snapshot_without_css_passthrough() {
        let dir = temp_dir("effect_snapshot");
        let base = dir.path();
        write_extension_package_with_kind(
            base,
            "festival-glow",
            "effect",
            serde_json::json!({
                "effects": [
                    {"id": "ok-glow", "primitive": "glow", "params": {"color": "#c2410c"}},
                    {"id": "bad-css", "primitive": "glow", "params": {},
                     "css": "body{color:red}"}
                ]
            }),
            &["effect:apply"],
        );

        let snapshot = scan_extensions(base);

        assert_eq!(
            snapshot.effects.len(),
            1,
            "合法项进 effects：{:?}",
            snapshot.effects
        );
        assert_eq!(snapshot.effects[0]["id"], serde_json::json!("ok-glow"));
        assert!(
            !snapshot.effects.iter().any(|e| e.get("css").is_some()),
            "不得透传任意 CSS"
        );
        assert_eq!(
            snapshot.warnings.len(),
            1,
            "拒收聚合成一条：{:?}",
            snapshot.warnings
        );
        assert!(
            snapshot.warnings[0].contains("bad-css"),
            "got {:?}",
            snapshot.warnings
        );
    }

    #[test]
    fn effect_package_without_scope_is_skipped_with_warning() {
        let dir = temp_dir("effect_no_scope");
        let base = dir.path();
        write_extension_package_with_kind(
            base,
            "festival-glow",
            "effect",
            serde_json::json!({
                "effects": [{"id": "ok-glow", "primitive": "glow", "params": {"color": "#c2410c"}}]
            }),
            &[],
        );

        let snapshot = scan_extensions(base);

        assert!(snapshot.effects.is_empty());
        assert!(
            snapshot.warnings.iter().any(|w| w.contains("effect:apply")),
            "got {:?}",
            snapshot.warnings
        );
    }

    // ── 内容层机检（content-pack-festival-themes 票4 / 设计 D1+D6）──────

    #[test]
    fn content_entry_accepts_valid_riddle() {
        let entry = serde_json::json!({
            "id": "pkg-riddle", "type": "riddle",
            "payload": {"question": "一轮圆圆挂天边", "answer": "月亮", "hint": "夜间可见"}
        });
        assert!(validate_content_entry(&entry).is_ok());
    }

    #[test]
    fn content_entry_accepts_all_closed_types() {
        for type_ in ["riddle", "allusion", "poem", "line", "couplet"] {
            let payload = if type_ == "riddle" {
                serde_json::json!({"question": "？", "answer": "月"})
            } else {
                serde_json::json!({"text": "正文"})
            };
            let entry = serde_json::json!({"id": "pkg-x", "type": type_, "payload": payload});
            assert!(validate_content_entry(&entry).is_ok(), "{type_} 应放行");
        }
    }

    #[test]
    fn content_entry_rejects_unknown_type() {
        let entry = serde_json::json!({
            "id": "pkg-x", "type": "widget", "payload": {"text": "正文"}
        });
        let err = validate_content_entry(&entry).expect_err("未知 type 应被拒收");
        assert!(err.contains("widget") && err.contains("闭集"), "got {err}");
    }

    #[test]
    fn content_entry_rejects_missing_riddle_answer() {
        let entry = serde_json::json!({
            "id": "pkg-x", "type": "riddle", "payload": {"question": "？"}
        });
        let err = validate_content_entry(&entry).expect_err("缺 answer 应被拒收");
        assert!(err.contains("answer"), "got {err}");
    }

    #[test]
    fn content_entry_rejects_tag_only_shell() {
        let entry = serde_json::json!({
            "id": "pkg-x", "type": "poem", "payload": {"text": "<b></b>"}
        });
        let err = validate_content_entry(&entry).expect_err("纯标签壳应被拒收");
        assert!(err.contains("净化后无可见文本"), "got {err}");
    }

    #[test]
    fn content_entry_accepts_script_text_for_renderer_sanitization() {
        // 宿主只校验形状与「净化后仍有可见文本」；<script> 文本本身有可见内容，
        // 展示净化（剥离脚本）由前端 renderContentText 承担，不在宿主拒收。
        let entry = serde_json::json!({
            "id": "pkg-x", "type": "poem", "payload": {"text": "<script>alert(1)</script>"}
        });
        assert!(validate_content_entry(&entry).is_ok());
    }

    #[test]
    fn content_entry_rejects_forbidden_fields() {
        for field in ["html", "script", "style", "url", "http"] {
            let entry = serde_json::json!({
                "id": "pkg-x", "type": "poem",
                "payload": {"text": "正文"}, field: "body{color:red}"
            });
            let err = validate_content_entry(&entry).expect_err(field);
            assert!(err.contains(field), "got {err}");
        }
    }

    #[test]
    fn content_entry_rejects_forbidden_payload_fields() {
        let entry = serde_json::json!({
            "id": "pkg-x", "type": "poem",
            "payload": {"text": "正文", "html": "<b>x</b>"}
        });
        let err = validate_content_entry(&entry).expect_err("payload 含 html 应被拒收");
        assert!(err.contains("html"), "got {err}");
    }

    #[test]
    fn accept_content_entries_rejects_bad_and_keeps_good_aggregating_one_warning() {
        let entries = vec![
            serde_json::json!({"id": "ok-riddle", "type": "riddle",
                               "payload": {"question": "？", "answer": "月"}}),
            serde_json::json!({"id": "bad-type", "type": "widget",
                               "payload": {"text": "正文"}}),
            serde_json::json!({"id": "bad-shell", "type": "poem",
                               "payload": {"text": "<b></b>"}}),
        ];

        let (accepted, warnings) = accept_content_entries(&entries);

        assert_eq!(accepted.len(), 1);
        assert_eq!(accepted[0]["id"], serde_json::json!("ok-riddle"));
        assert_eq!(warnings.len(), 1, "拒收项聚合成一条：{warnings:?}");
        assert!(
            warnings[0].contains("2 项被拒") && warnings[0].contains("bad-type"),
            "got {warnings:?}"
        );
    }

    // ── 灯宠消费端投影（lamp-pet 票2 / 设计 D3+D4）────────────────────

    fn write_lamp_asset_package(
        base: &Path,
        id: &str,
        assets: serde_json::Value,
        files: &[(&str, &[u8])],
    ) -> PathBuf {
        let src = base.join("incoming").join(id);
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(
            src.join("manifest.json"),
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
        std::fs::write(src.join("SKILL.md"), "# 素材包\n").unwrap();
        for (rel, data) in files {
            let path = src.join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, data).unwrap();
        }
        src
    }

    fn write_lamp_content_package(base: &Path, id: &str, content: serde_json::Value) -> PathBuf {
        let src = base.join("incoming").join(id);
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(
            src.join("manifest.json"),
            serde_json::json!({
                "id": id,
                "name": format!("{id} 内容包"),
                "version": "1.0.0",
                "description": "d",
                "source": "user",
                "kind": "content",
                "contributes": {"content": content},
                "permissions": ["content:read"],
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(src.join("SKILL.md"), "# 内容包\n").unwrap();
        src
    }

    #[test]
    fn 灯宠素材按purpose投影进快照() {
        let dir = temp_dir("lamp_asset");
        let base = dir.path();
        write_lamp_asset_package(
            base,
            "lamp-skin",
            serde_json::json!([
                {"id": "lamp-reading", "path": "assets/read.png", "kind": "image",
                 "purpose": "lamp-pet", "state": "reading"},
                {"id": "bg", "path": "assets/bg.png", "kind": "image"}
            ]),
            &[
                ("assets/read.png", b"png".as_slice()),
                ("assets/bg.png", b"png".as_slice()),
            ],
        );
        crate::extension_packages::import_extension_package_at(
            base,
            base.join("incoming/lamp-skin").to_str().unwrap(),
        )
        .unwrap();

        let snapshot = scan_extensions(base);

        assert_eq!(snapshot.lamp_pet_assets.len(), 1, "未标记项不进投影");
        let asset = &snapshot.lamp_pet_assets[0];
        assert_eq!(asset.id, "lamp-reading");
        assert_eq!(asset.state, "reading");
        assert_eq!(asset.path, "assets/read.png");
        assert!(
            snapshot.warnings.iter().all(|w| !w.contains("灯宠")),
            "合法标记不得告警：{:?}",
            snapshot.warnings
        );
    }

    #[test]
    fn 灯宠素材标记缺state不进投影且聚合告警() {
        let entries = vec![serde_json::json!({
            "id": "lamp-x", "path": "assets/x.png", "kind": "image",
            "purpose": "lamp-pet"
        })];
        let (assets, warnings) = project_lamp_pet_assets(&entries);
        assert!(assets.is_empty());
        assert_eq!(warnings.len(), 1);
        assert!(warnings[0].contains("lamp-x"));
    }

    #[test]
    fn 灯宠内容投影闭集且未标记不进() {
        let entries = vec![
            serde_json::json!({"id": "ln", "type": "line",
                               "payload": {"text": "青灯伴卷"},
                               "purpose": "lamp-pet", "state": "reading"}),
            serde_json::json!({"id": "cp", "type": "couplet",
                               "payload": {"text": "对联"},
                               "purpose": "lamp-pet", "state": "festival"}),
            serde_json::json!({"id": "plain", "type": "line",
                               "payload": {"text": "无标记"}}),
        ];
        let (content, warnings) = project_lamp_pet_content(&entries);
        assert_eq!(content.len(), 1, "couplet 与未标记项不进投影");
        assert_eq!(content[0].id, "ln");
        assert_eq!(content[0].type_, "line");
        assert_eq!(warnings.len(), 1, "couplet 越界应聚合告警");
        assert!(warnings[0].contains("couplet"));
    }

    #[test]
    fn 灯宠内容进快照并可按状态取台词池() {
        let dir = temp_dir("lamp_content");
        let base = dir.path();
        write_lamp_content_package(
            base,
            "lamp-lines",
            serde_json::json!([
                {"id": "ln-read", "type": "line", "payload": {"text": "甲"},
                 "purpose": "lamp-pet", "state": "reading"},
                {"id": "ln-read-2", "type": "line", "payload": {"text": "乙"},
                 "purpose": "lamp-pet", "state": "reading"},
                {"id": "ln-ai", "type": "line", "payload": {"text": "丙"},
                 "purpose": "lamp-pet", "state": "ai"}
            ]),
        );
        crate::extension_packages::import_extension_package_at(
            base,
            base.join("incoming/lamp-lines").to_str().unwrap(),
        )
        .unwrap();

        let snapshot = scan_extensions(base);

        assert_eq!(snapshot.lamp_pet_content.len(), 3);
        let reading: Vec<String> = snapshot
            .lamp_pet_content
            .iter()
            .filter(|c| c.state == "reading")
            .filter_map(|c| c.payload.get("text")?.as_str().map(str::to_string))
            .collect();
        assert_eq!(reading, vec!["甲".to_string(), "乙".to_string()]);
    }

    #[test]
    fn 灯宠素材缺失回落由lamp模块聚合告警() {
        let dir = temp_dir("lamp_missing");
        let base = dir.path();
        let snapshot = scan_extensions(base);
        assert!(snapshot.lamp_pet_assets.is_empty());

        let installed: Vec<String> = snapshot
            .lamp_pet_assets
            .iter()
            .map(|a| a.id.clone())
            .collect();
        let got =
            crate::lamp::resolve_lamp_asset(crate::lamp::LampState::Reading, None, &installed);
        assert_eq!(got.asset_id, crate::lamp::DEFAULT_LAMP_ASSET_ID);
        assert_eq!(got.warnings.len(), 1, "缺失应聚合一条告警");
    }
}
