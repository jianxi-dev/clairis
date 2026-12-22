//! 竞品主题导入器（theme-import CT-1 / 设计 D1）：把 Obsidian / Typora / VSCode
//! 三种竞品主题格式解析为标月主题草稿（`ThemeDraft`）。
//!
//! **零执行铁律**：只读文本（CSS / JSON），绝不执行竞品 CSS / 脚本 / 外链资源；
//! 值只取能归一为单一颜色字面量的项（复用 `extensions::is_valid_color`），
//! `var(--x)` / `url(...)` / 渐变等一律丢弃 + 聚合告警。
//!
//! 三张语义映射表是**宿主常量**（非用户可配置面）：竞品颜色角色 → 13 个已声明
//! `--app-*` token 的子集。映射按语义固定，不按出现顺序 / 包 id 决定。
//! `radius` / `shadow` 不在竞品映射表内（竞品无对应语义角色），沿用内置基底默认。

use serde::Serialize;
use std::collections::BTreeMap;
use std::path::Path;
use tauri_plugin_dialog::DialogExt;

use crate::errors::AppError;
use crate::extension_packages::{
    active_theme_tokens_at, backup_extension_package_at, set_active_theme_at, validate_manifest,
    write_verified_source, ExtensionManifest, ExtensionPackage, MANIFEST_FILE, SKILL_FILE,
};
use crate::extensions::{enforce_contrast, is_valid_color, is_valid_id, normalize_token_key};

// ── 预览 / 落盘（task2）──────────────────────────────────────
//
// 预览只读解析（`parse_competitor_theme`），不落盘；确认才由
// `import_competitor_theme_at` 写成 `kind=theme` 的标月主题包。

/// 预览产物：草稿 + 落盘目标 id，供前端展示「将写入 extensions/<id>/」。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompetitorThemePreview {
    pub id: String,
    pub name: String,
    /// 竞品格式标签（Obsidian / Typora / VSCode）。
    pub format: String,
    /// 映射到的 `--app-*` token → 值。
    pub mapped: BTreeMap<String, String>,
    /// 无法映射 / 被丢弃的竞品项。
    pub unmapped: Vec<String>,
    /// 聚合告警（丢弃原因 / 格式识别 / 对比度回退）。
    pub warnings: Vec<String>,
}

/// 导入并激活的返回：包 + 该 id 下的有效 token + 回落告警（非空 = 未生效）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompetitorThemeActivation {
    pub package: ExtensionPackage,
    pub tokens: BTreeMap<String, String>,
    pub warnings: Vec<String>,
}

/// 只读预览：解析竞品主题为草稿，返回将落盘的 id 与映射结果。
pub fn preview_competitor_theme(path: &Path) -> Result<CompetitorThemePreview, AppError> {
    let raw = std::fs::read_to_string(path).map_err(|e| AppError::Io {
        context: format!("读取竞品主题 {}", path.display()),
        source: e,
    })?;
    let format = detect_format(path, &raw)?;
    let draft = parse_competitor_theme(path)?;
    Ok(CompetitorThemePreview {
        id: draft.id,
        name: draft.name,
        format: format.label().into(),
        mapped: draft.tokens,
        unmapped: draft.unmapped,
        warnings: draft.warnings,
    })
}

/// 把草稿写成 `kind=theme` 的标月主题包，落 `<base>/extensions/<id>/`。
///
/// - manifest：`id/name` 取自草稿，`kind=theme`，`contributes.theme` = 映射 token，
///   `permissions=["theme:write"]`（theme 贡献的放行 scope），`source=user`。
/// - 同名包先 `backup_extension_package_at`（备份失败即中止，不覆盖）。
/// - 写 `manifest.json` + `SKILL.md`（主题包也带 SKILL 正文，满足包布局）+ sidecar。
/// - 对比度机检复用 `enforce_contrast`：不达标前景回退默认 + 告警，不整包拒绝。
pub fn import_competitor_theme_at(base: &Path, path: &Path) -> Result<ExtensionPackage, AppError> {
    let draft = parse_competitor_theme(path)?;

    let mut tokens = draft.tokens.clone();
    let mut warnings = draft.warnings.clone();
    warnings.extend(enforce_contrast(&mut tokens));

    let manifest = ExtensionManifest {
        id: draft.id.clone(),
        name: draft.name.clone(),
        version: "1.0.0".into(),
        description: format!("由竞品主题导入：{}", draft.name),
        source: "user".into(),
        schema_version: 2,
        kind: "theme".into(),
        contributes: serde_json::json!({ "theme": tokens }),
        permissions: vec!["theme:write".into()],
        min_app_version: String::new(),
        execution: None,
        skills: Vec::new(),
        commands: Vec::new(),
        priority: 0,
    };
    validate_manifest(&manifest)?;

    let dir = crate::extension_packages::extensions_dir_base(base).join(&draft.id);
    if dir.exists() {
        backup_extension_package_at(base, &draft.id)?;
        std::fs::remove_dir_all(&dir).map_err(|e| AppError::Io {
            context: format!("remove old package {}", dir.display()),
            source: e,
        })?;
    }
    std::fs::create_dir_all(&dir).map_err(|e| AppError::Io {
        context: format!("create {}", dir.display()),
        source: e,
    })?;

    let manifest_json =
        serde_json::to_string_pretty(&manifest).map_err(|e| AppError::Serialization {
            context: "competitor theme manifest".into(),
            source: e,
        })?;
    std::fs::write(dir.join(MANIFEST_FILE), manifest_json).map_err(|e| AppError::Io {
        context: format!("write {}", dir.join(MANIFEST_FILE).display()),
        source: e,
    })?;
    std::fs::write(
        dir.join(SKILL_FILE),
        format!("# {}\n\n由竞品主题导入的主题包。\n", draft.name),
    )
    .map_err(|e| AppError::Io {
        context: format!("write {}", dir.join(SKILL_FILE).display()),
        source: e,
    })?;
    write_verified_source(&dir, "user")?;

    let execution = crate::extension_packages::derive_execution(&manifest).to_string();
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
        contributes: manifest.contributes,
        warnings,
        enabled: true,
        dir: Some(dir.to_string_lossy().into_owned()),
        skill: String::new(),
        priority: manifest.priority,
        commands: Vec::new(),
        skills: Vec::new(),
    })
}

/// 导入后激活（task3 / 设计 D6）：把竞品主题落成 `kind=theme` 包后，
/// 用既有 `set_active_theme_at` 写 `activeThemeId`，并回读有效 token 自证接线。
///
/// 两步语义（导入 + 激活）合为一次调用，供「导入即激活」的调用方使用；
/// 只做接线，不新增机检——对比度回退由导入期的 `enforce_contrast` 与
/// 激活期的既有三层合并 / 机检承担。返回 `(包, 有效 token, 回落告警)`：
/// 告警非空即该 id 未真正生效（未知 / 未启用 / 非主题包 / 版本门），
/// 调用方据此提示用户，不静默。
pub fn import_competitor_theme_and_activate_at(
    base: &Path,
    path: &Path,
) -> Result<(ExtensionPackage, BTreeMap<String, String>, Vec<String>), AppError> {
    let package = import_competitor_theme_at(base, path)?;
    let id = package.id.clone();
    set_active_theme_at(base, Some(&id))?;
    let (tokens, warnings) = active_theme_tokens_at(base, Some(&id));
    Ok((package, tokens, warnings))
}

/// 解析产物：标月主题草稿（后续 task2 落盘为 `kind=theme` 包）。
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ThemeDraft {
    /// 确定性 id：`theme-<format>-<slug>`，匹配 `[a-z0-9-]+`。
    pub id: String,
    /// 主题名：取文件主题名 / 文件名（去扩展名）。
    pub name: String,
    /// 映射到的 `--app-*` token → 值（只含合法颜色字面量）。
    pub tokens: BTreeMap<String, String>,
    /// 无法映射 / 形状非法被丢弃的竞品项（含来源格式与原始键名）。
    pub unmapped: Vec<String>,
    /// 聚合告警（丢弃原因 / 格式识别等）。
    pub warnings: Vec<String>,
}

/// 竞品格式。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CompetitorFormat {
    Obsidian,
    Typora,
    VsCode,
}

impl CompetitorFormat {
    fn slug(self) -> &'static str {
        match self {
            Self::Obsidian => "obsidian",
            Self::Typora => "typora",
            Self::VsCode => "vscode",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Obsidian => "Obsidian",
            Self::Typora => "Typora",
            Self::VsCode => "VSCode",
        }
    }
}

// ── 语义映射表（宿主常量）─────────────────────────────────────
//
// 每张表：竞品颜色角色名（小写）→ 标月 token 名（不含 `--app-` 前缀，
// 与 `DECLARED_TOKENS` 对齐）。表内只映射**颜色** token；radius / shadow 不参与。

/// Obsidian CSS 变量（`.theme.css` / `appearance.css` 的 `:root` 变量片段）。
const OBSIDIAN_MAP: &[(&str, &str)] = &[
    ("background-primary", "bg"),
    ("background-primary-alt", "surface"),
    ("background-secondary", "surface"),
    ("background-secondary-alt", "sunken"),
    ("background-modifier-border", "border"),
    ("background-modifier-border-hover", "border-strong"),
    ("background-modifier-hover", "sunken"),
    ("text-normal", "text"),
    ("text-on-accent", "text-strong"),
    ("text-muted", "text-2"),
    ("text-faint", "text-3"),
    ("text-accent", "accent"),
    ("text-accent-hover", "accent"),
    ("interactive-accent", "accent"),
    ("interactive-accent-hover", "accent"),
    ("link-color", "accent"),
    ("link-color-hover", "accent"),
];

/// Typora CSS 主题变量（`:root` / `#write` / `.theme` 选择器）。
const TYPORA_MAP: &[(&str, &str)] = &[
    ("bg-color", "bg"),
    ("background-color", "bg"),
    ("text-color", "text"),
    ("text-strong", "text-strong"),
    ("heading-color", "text-strong"),
    ("content-text-color", "text"),
    ("meta-content-color", "text-2"),
    ("primary-color", "accent"),
    ("theme-color", "accent"),
    ("link-color", "accent"),
    ("code-background", "sunken"),
    ("code-bg-color", "sunken"),
    ("inline-code-color", "text-2"),
    ("border-color", "border"),
    ("footer-color", "text-3"),
    ("footnote-link-color", "accent"),
    ("md-char-color", "text-3"),
    ("md-meta-color", "text-2"),
    ("md-bq-color", "text-2"),
    ("md-href-color", "accent"),
    ("md-fence-bg-color", "sunken"),
    ("md-table-head-bg-color", "surface"),
    ("md-table-row-color", "surface"),
    ("md-selection-background-color", "accent-soft"),
];

/// VSCode `colors`（workbench 颜色键）。
const VSCODE_COLORS_MAP: &[(&str, &str)] = &[
    ("editor.background", "bg"),
    ("editor.foreground", "text"),
    ("editor.foregroundColor", "text"),
    ("editor.lineHighlightBackground", "sunken"),
    ("editor.selectionBackground", "accent-soft"),
    ("editorCursor.foreground", "accent"),
    ("editorLineNumber.foreground", "text-3"),
    ("editorLineNumber.activeForeground", "text-2"),
    ("editorIndentGuide.background", "border"),
    ("editorIndentGuide.activeBackground", "border-strong"),
    ("editorWidget.background", "surface"),
    ("editorWidget.border", "border"),
    ("editorSuggestWidget.background", "surface"),
    ("editorHoverWidget.background", "surface"),
    ("editorGroupHeader.tabsBackground", "sunken"),
    ("editorGroup.border", "border"),
    ("activityBar.background", "surface"),
    ("activityBar.foreground", "text-2"),
    ("activityBar.activeForeground", "text-strong"),
    ("sideBar.background", "surface"),
    ("sideBar.foreground", "text"),
    ("sideBarTitle.foreground", "text-strong"),
    ("sideBarSectionHeader.background", "sunken"),
    ("sideBarSectionHeader.foreground", "text-2"),
    ("sideBar.border", "border"),
    ("statusBar.background", "sunken"),
    ("statusBar.foreground", "text-2"),
    ("statusBarItem.hoverBackground", "border"),
    ("titleBar.activeBackground", "surface"),
    ("titleBar.activeForeground", "text-strong"),
    ("tab.activeBackground", "bg"),
    ("tab.inactiveBackground", "sunken"),
    ("tab.activeForeground", "text-strong"),
    ("tab.inactiveForeground", "text-2"),
    ("tab.border", "border"),
    ("panel.background", "surface"),
    ("panel.border", "border"),
    ("panelTitle.activeForeground", "text-strong"),
    ("panelTitle.inactiveForeground", "text-2"),
    ("input.background", "sunken"),
    ("input.foreground", "text"),
    ("input.border", "border"),
    ("focusBorder", "accent"),
    ("button.background", "accent"),
    ("button.foreground", "bg"),
    ("button.hoverBackground", "accent"),
    ("button.secondaryBackground", "sunken"),
    ("button.secondaryForeground", "text"),
    ("checkbox.background", "sunken"),
    ("checkbox.border", "border"),
    ("dropdown.background", "surface"),
    ("dropdown.foreground", "text"),
    ("dropdown.border", "border"),
    ("list.activeSelectionBackground", "accent-soft"),
    ("list.activeSelectionForeground", "text-strong"),
    ("list.hoverBackground", "sunken"),
    ("list.inactiveSelectionBackground", "sunken"),
    ("list.highlightForeground", "accent"),
    ("scrollbarSlider.background", "border"),
    ("scrollbarSlider.hoverBackground", "border-strong"),
    ("scrollbarSlider.activeBackground", "border-strong"),
    ("progressBar.background", "accent"),
    ("badge.background", "accent-soft"),
    ("badge.foreground", "accent"),
    ("notifications.background", "surface"),
    ("notifications.foreground", "text"),
    ("notifications.border", "border"),
    ("peekView.border", "border"),
    ("peekViewEditor.background", "sunken"),
    ("peekViewResult.background", "surface"),
    ("peekViewTitle.background", "surface"),
    ("minimap.findMatchHighlight", "accent-soft"),
    ("minimap.selectionHighlight", "accent-soft"),
    ("terminal.background", "sunken"),
    ("terminal.foreground", "text"),
    ("terminal.ansiRed", "text-2"),
    ("terminal.ansiGreen", "accent"),
    ("terminal.ansiYellow", "text-2"),
    ("terminal.ansiBlue", "accent"),
    ("terminal.ansiMagenta", "accent"),
    ("terminal.ansiCyan", "accent"),
    ("terminalCursor.foreground", "accent"),
    ("gitDecoration.addedResourceForeground", "accent"),
    ("gitDecoration.modifiedResourceForeground", "text-2"),
    ("gitDecoration.deletedResourceForeground", "text-2"),
    ("gitDecoration.untrackedResourceForeground", "text-3"),
    ("gitDecoration.ignoredResourceForeground", "text-3"),
    ("gitDecoration.conflictingResourceForeground", "text-2"),
    ("settings.headerForeground", "text-strong"),
    ("textLink.foreground", "accent"),
    ("textLink.activeForeground", "accent"),
    ("textBlockQuote.background", "sunken"),
    ("textBlockQuote.border", "accent"),
    ("textCodeBlock.background", "sunken"),
    ("textPreformat.foreground", "text-2"),
    ("textSeparator.foreground", "border"),
    ("errorForeground", "text-2"),
    ("warningForeground", "text-2"),
    ("infoForeground", "text-2"),
    ("descriptionForeground", "text-2"),
    ("icon.foreground", "text-2"),
    ("sash.hoverBorder", "accent"),
];

/// VSCode `tokenColors`（语法高亮 scope → 语义 token）。
/// 只取能落到语义 token 的项；其余 scope 丢弃 + 告警。
const VSCODE_TOKEN_MAP: &[(&str, &str)] = &[
    ("comment", "text-3"),
    ("comments", "text-3"),
    ("punctuation.definition.comment", "text-3"),
    ("string", "text-2"),
    ("strings", "text-2"),
    ("constant", "text-2"),
    ("constant.numeric", "accent"),
    ("constant.language", "accent"),
    ("constant.character", "accent"),
    ("constant.other", "accent"),
    ("variable", "text"),
    ("variables", "text"),
    ("keyword", "accent"),
    ("keywords", "accent"),
    ("storage", "accent"),
    ("storage.type", "accent"),
    ("storage.modifier", "accent"),
    ("entity.name.function", "accent"),
    ("entity.name.method", "accent"),
    ("entity.name.type", "text-strong"),
    ("entity.name.class", "text-strong"),
    ("entity.name.struct", "text-strong"),
    ("entity.name.enum", "text-strong"),
    ("entity.name.interface", "text-strong"),
    ("entity.name.namespace", "text-strong"),
    ("entity.name.tag", "accent"),
    ("entity.other.attribute-name", "text-2"),
    ("entity.other.inherited-class", "text-strong"),
    ("support", "text-2"),
    ("support.type", "text-2"),
    ("support.function", "accent"),
    ("support.class", "text-strong"),
    ("support.constant", "accent"),
    ("markup.heading", "text-strong"),
    ("markup.heading.1", "text-strong"),
    ("markup.heading.2", "text-strong"),
    ("markup.heading.3", "text-strong"),
    ("markup.heading.4", "text-strong"),
    ("markup.heading.5", "text-strong"),
    ("markup.heading.6", "text-strong"),
    ("markup.bold", "text-strong"),
    ("markup.italic", "text-2"),
    ("markup.quote", "text-2"),
    ("markup.raw", "text-2"),
    ("markup.inline.raw", "text-2"),
    ("markup.underline.link", "accent"),
    ("markup.list", "text"),
    ("punctuation.definition.heading", "text-3"),
    ("punctuation.definition.bold", "text-3"),
    ("punctuation.definition.italic", "text-3"),
    ("punctuation.definition.quote", "text-3"),
    ("punctuation.definition.list", "text-3"),
    ("invalid", "text-2"),
    ("invalid.deprecated", "text-2"),
    ("meta.function", "text"),
    ("meta.method", "text"),
    ("meta.class", "text-strong"),
    ("meta.tag", "accent"),
    ("source", "text"),
    ("text", "text"),
    ("foreground", "text"),
    ("background", "bg"),
];

/// 映射表查找（大小写不敏感）。
fn lookup<'a>(table: &[(&'a str, &'a str)], key: &str) -> Option<&'a str> {
    let key = key.trim().to_ascii_lowercase();
    table
        .iter()
        .find(|(from, _)| from.to_ascii_lowercase() == key)
        .map(|(_, to)| *to)
}

// ── CSS 变量解析（手写，零执行）───────────────────────────────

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

/// 去掉 CSS 注释 `/* ... */`（不跨行安全：逐段替换）。
fn strip_comments(css: &str) -> String {
    let mut out = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(start) = rest.find("/*") {
        out.push_str(&rest[..start]);
        match rest[start..].find("*/") {
            Some(end) => rest = &rest[start + end + 2..],
            None => return out,
        }
    }
    out.push_str(rest);
    out
}

/// 从 CSS 文本里提取 `--name: value;` 变量声明（含 `#write` / `:root` / `.theme`
/// 选择器内的变量）。返回 `(name, value)` 列表，按出现顺序。
///
/// 只匹配变量声明形状；不解析选择器 / 规则块嵌套（竞品主题变量都在 `:root`
/// 一类的扁平块里）。值取到分号 / 右花括号为止，去引号与注释。
fn extract_css_variables(css: &str) -> Vec<(String, String)> {
    let css = strip_comments(css);
    let mut vars = Vec::new();
    let mut cursor = 0usize;
    while let Some(rel) = css[cursor..].find("--") {
        let start = cursor + rel;
        // 名字：`--` 后到 `:` 为止，只允许字母数字与 `-`。
        let Some(colon) = css[start..].find(':') else {
            break;
        };
        let name_raw = &css[start..start + colon];
        if !name_raw
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
        {
            cursor = start + 2;
            continue;
        }
        // 值：冒号后到 `;` 或 `}` 为止。
        let value_start = start + colon + 1;
        let value_end = css[value_start..]
            .find([';', '}'])
            .map(|i| value_start + i)
            .unwrap_or(css.len());
        let value = unquote(css[value_start..value_end].trim());
        let name = name_raw
            .strip_prefix("--")
            .unwrap_or(name_raw)
            .to_ascii_lowercase();
        vars.push((name, value));
        cursor = value_end + 1;
    }
    vars
}

/// 从 CSS 文本里提取「选择器块内的颜色声明」：`selector { color: #xxx; ... }`。
/// 返回 `(声明名, 值)`，声明名小写。只取 `background` / `background-color` /
/// `color` / `border-color` 等颜色属性。
fn extract_css_color_declarations(css: &str) -> Vec<(String, String)> {
    let css = strip_comments(css);
    let mut out = Vec::new();
    let mut cursor = 0usize;
    while let Some(open_rel) = css[cursor..].find('{') {
        let open = cursor + open_rel;
        let Some(close_rel) = css[open..].find('}') else {
            break;
        };
        let close = open + close_rel;
        let body = &css[open + 1..close];
        for decl in body.split(';') {
            let Some((prop, value)) = decl.split_once(':') else {
                continue;
            };
            let prop = prop.trim().to_ascii_lowercase();
            if !matches!(
                prop.as_str(),
                "background"
                    | "background-color"
                    | "color"
                    | "border-color"
                    | "border-top-color"
                    | "border-bottom-color"
                    | "border-left-color"
                    | "border-right-color"
                    | "outline-color"
                    | "fill"
                    | "stroke"
            ) {
                continue;
            }
            let value = unquote(value.trim());
            out.push((prop, value));
        }
        cursor = close + 1;
    }
    out
}

// ── 格式识别 ─────────────────────────────────────────────────

/// 按扩展名 + 内容识别竞品格式。识别不了返回可读错误。
fn detect_format(path: &Path, raw: &str) -> Result<CompetitorFormat, AppError> {
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    let text = raw.trim_start_matches('\u{feff}');
    if ext == "json" || text.starts_with('{') {
        return Ok(CompetitorFormat::VsCode);
    }
    if ext == "css" || text.starts_with(':') || text.contains('{') {
        // Obsidian：含 `--background-primary` 等 Obsidian 变量名。
        let lower = text.to_ascii_lowercase();
        let obsidian_hits = OBSIDIAN_MAP
            .iter()
            .filter(|(from, _)| lower.contains(&format!("--{from}")))
            .count();
        if obsidian_hits > 0 {
            return Ok(CompetitorFormat::Obsidian);
        }
        // Typora：含 `#write` / `--bg-color` / `--text-color` / `--code-background` 等。
        let typora_hits = [
            "#write",
            "--bg-color",
            "--text-color",
            "--code-background",
            "--primary-color",
        ]
        .iter()
        .filter(|needle| lower.contains(**needle))
        .count();
        if typora_hits > 0 {
            return Ok(CompetitorFormat::Typora);
        }
        if ext == "css" {
            return Ok(CompetitorFormat::Obsidian);
        }
    }
    Err(AppError::Validation {
        context: "竞品主题导入".into(),
        message: format!(
            "无法识别 {} 的主题格式（仅支持 Obsidian / Typora 的 .css 与 VSCode 的 .json）",
            path.file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "该文件".into())
        ),
    })
}

// ── 解析入口 ─────────────────────────────────────────────────

/// 解析单个竞品主题文件为标月主题草稿。
///
/// 按扩展名 / 内容识别格式；映射结果为空返回可读错误。零执行：只读文本。
pub fn parse_competitor_theme(path: &Path) -> Result<ThemeDraft, AppError> {
    let raw = std::fs::read_to_string(path).map_err(|e| AppError::Io {
        context: format!("读取竞品主题 {}", path.display()),
        source: e,
    })?;
    let format = detect_format(path, &raw)?;
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "theme".into());

    let mut tokens: BTreeMap<String, String> = BTreeMap::new();
    let mut unmapped: Vec<String> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();

    match format {
        CompetitorFormat::Obsidian => parse_obsidian(&raw, &mut tokens, &mut unmapped),
        CompetitorFormat::Typora => parse_typora(&raw, &mut tokens, &mut unmapped),
        CompetitorFormat::VsCode => parse_vscode(&raw, &mut tokens, &mut unmapped),
    }

    // 值形状校验：合法颜色才保留；非法丢弃 + 告警。
    let mut invalid: Vec<String> = Vec::new();
    tokens.retain(|key, value| {
        if is_valid_color(value) {
            true
        } else {
            invalid.push(format!("{}={value}", key.to_ascii_lowercase()));
            false
        }
    });
    if !invalid.is_empty() {
        warnings.push(format!(
            "{}: 丢弃 {} 个形状非法的颜色值（{}）",
            format.label(),
            invalid.len(),
            invalid.join("、")
        ));
    }

    if tokens.is_empty() {
        return Err(AppError::Validation {
            context: "竞品主题导入".into(),
            message: format!(
                "{} 主题 {} 没有任何可映射到标月 token 的颜色（已丢弃 {} 项）",
                format.label(),
                stem,
                unmapped.len()
            ),
        });
    }

    let id = format!("theme-{}-{}", format.slug(), slugify(&stem));
    let name = stem;

    Ok(ThemeDraft {
        id,
        name,
        tokens,
        unmapped,
        warnings,
    })
}

/// 规范化 id 片段：`[a-z0-9-]+`，非字母数字折叠为 `-`，截断到 24。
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
        slug.push_str("theme");
    }
    if slug.len() > 24 {
        slug.truncate(24);
        while slug.ends_with('-') {
            slug.pop();
        }
    }
    slug
}

/// 把竞品项映射到 token 并记录丢弃项。
fn map_and_record(
    from: &str,
    value: &str,
    table: &[(&str, &str)],
    tokens: &mut BTreeMap<String, String>,
    unmapped: &mut Vec<String>,
) {
    let Some(token_name) = lookup(table, from) else {
        unmapped.push(from.to_string());
        return;
    };
    let Some(key) = normalize_token_key(&format!("--app-{token_name}")) else {
        unmapped.push(from.to_string());
        return;
    };
    tokens.insert(key, value.to_string());
}

/// Obsidian：CSS 变量片段 → token。
fn parse_obsidian(raw: &str, tokens: &mut BTreeMap<String, String>, unmapped: &mut Vec<String>) {
    for (name, value) in extract_css_variables(raw) {
        map_and_record(&name, &value, OBSIDIAN_MAP, tokens, unmapped);
    }
}

/// Typora：CSS 主题变量 + `#write` 等选择器的颜色声明 → token。
fn parse_typora(raw: &str, tokens: &mut BTreeMap<String, String>, unmapped: &mut Vec<String>) {
    for (name, value) in extract_css_variables(raw) {
        map_and_record(&name, &value, TYPORA_MAP, tokens, unmapped);
    }
    // `#write` / `:root` / `.theme` 块内的 `background` / `color` 声明：
    // 按选择器语义归一（`#write` 的背景 → bg，文字 → text）。
    let declarations = extract_css_color_declarations(raw);
    for (prop, value) in declarations {
        let token = match prop.as_str() {
            "background" | "background-color" => Some("bg"),
            "color" => Some("text"),
            "border-color"
            | "border-top-color"
            | "border-bottom-color"
            | "border-left-color"
            | "border-right-color" => Some("border"),
            _ => None,
        };
        let Some(token) = token else {
            continue;
        };
        let Some(key) = normalize_token_key(&format!("--app-{token}")) else {
            continue;
        };
        tokens.insert(key, value);
    }
}

/// VSCode：JSON `colors` + `tokenColors` → token。
fn parse_vscode(raw: &str, tokens: &mut BTreeMap<String, String>, unmapped: &mut Vec<String>) {
    let value: serde_json::Value = match serde_json::from_str(raw) {
        Ok(v) => v,
        Err(e) => {
            // 交给上层按「映射为空」拒绝；此处记一条 unmapped 便于诊断。
            unmapped.push(format!("JSON 解析失败：{e}"));
            return;
        }
    };

    if let Some(colors) = value.get("colors").and_then(|v| v.as_object()) {
        for (key, color) in colors {
            let Some(color) = color.as_str() else {
                unmapped.push(key.clone());
                continue;
            };
            map_and_record(key, color, VSCODE_COLORS_MAP, tokens, unmapped);
        }
    }

    if let Some(token_colors) = value.get("tokenColors").and_then(|v| v.as_array()) {
        for entry in token_colors {
            let scope = entry.get("scope").and_then(|v| v.as_str());
            let settings = entry.get("settings");
            let Some(scope) = scope else {
                continue;
            };
            let Some(settings) = settings else {
                unmapped.push(scope.to_string());
                continue;
            };
            let scopes: Vec<&str> = scope.split(',').map(str::trim).collect();
            let mut mapped = false;
            for scope in &scopes {
                if let Some(token_name) = lookup(VSCODE_TOKEN_MAP, scope) {
                    if let Some(color) = settings.get("foreground").and_then(|v| v.as_str()) {
                        if let Some(key) = normalize_token_key(&format!("--app-{token_name}")) {
                            tokens.entry(key).or_insert_with(|| color.to_string());
                            mapped = true;
                        }
                    }
                }
            }
            if !mapped {
                unmapped.push(scope.to_string());
            }
        }
    }
}

// ── Tauri 命令（薄壳）─────────────────────────────────────────

/// 预览竞品主题：只读解析，不落盘。路径由 `pick_competitor_theme_source` 产生。
#[tauri::command]
pub async fn preview_competitor_theme_cmd(
    _app: tauri::AppHandle,
    path: String,
) -> Result<CompetitorThemePreview, AppError> {
    tauri::async_runtime::spawn_blocking(move || preview_competitor_theme(Path::new(&path)))
        .await
        .map_err(|e| AppError::Io {
            context: "preview competitor theme task join".into(),
            source: std::io::Error::other(e.to_string()),
        })?
}

/// 确认落盘：把竞品主题写成 `kind=theme` 的标月主题包。
#[tauri::command]
pub async fn import_competitor_theme(
    app: tauri::AppHandle,
    path: String,
) -> Result<ExtensionPackage, AppError> {
    let base = crate::config::config_base(&app);
    tauri::async_runtime::spawn_blocking(move || {
        import_competitor_theme_at(&base, Path::new(&path))
    })
    .await
    .map_err(|e| AppError::Io {
        context: "import competitor theme task join".into(),
        source: std::io::Error::other(e.to_string()),
    })?
}

/// 导入并激活：落盘后写 `activeThemeId`，返回包 + 有效 token + 回落告警。
#[tauri::command]
pub async fn import_competitor_theme_and_activate(
    app: tauri::AppHandle,
    path: String,
) -> Result<CompetitorThemeActivation, AppError> {
    let base = crate::config::config_base(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let (package, tokens, warnings) =
            import_competitor_theme_and_activate_at(&base, Path::new(&path))?;
        Ok(CompetitorThemeActivation {
            package,
            tokens,
            warnings,
        })
    })
    .await
    .map_err(|e| AppError::Io {
        context: "import competitor theme and activate task join".into(),
        source: std::io::Error::other(e.to_string()),
    })?
}

/// 前端只传种类，路径由 Rust 侧对话框产生（O5：前端不接触绝对路径）。
#[tauri::command]
pub async fn pick_competitor_theme_source(
    app: tauri::AppHandle,
) -> Result<Option<String>, AppError> {
    let picked = app
        .dialog()
        .file()
        .add_filter("竞品主题", &["css", "json"])
        .blocking_pick_file();
    Ok(picked
        .and_then(|p| p.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned()))
}

// ── 测试 ─────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_competitor_{tag}_"))
            .tempdir()
            .expect("create temp dir")
    }

    fn write_file(dir: &Path, name: &str, content: &str) -> std::path::PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, content).unwrap();
        path
    }

    #[test]
    fn obsidian_variables_map_to_app_tokens() {
        let dir = temp_dir("obsidian");
        let path = write_file(
            dir.path(),
            "obsidian.theme.css",
            ":root {\n  --background-primary: #1e1e1e;\n  --background-secondary: #2d2d2d;\n  --text-normal: #dcddde;\n  --text-muted: #999999;\n  --interactive-accent: #7f6df2;\n  --background-modifier-border: #3a3a3a;\n}\n",
        );

        let draft = parse_competitor_theme(&path).unwrap();

        assert_eq!(draft.id, "theme-obsidian-obsidian-theme");
        assert!(is_valid_id(&draft.id));
        assert_eq!(
            draft.tokens.get("--app-bg").map(String::as_str),
            Some("#1e1e1e")
        );
        assert_eq!(
            draft.tokens.get("--app-surface").map(String::as_str),
            Some("#2d2d2d")
        );
        assert_eq!(
            draft.tokens.get("--app-text").map(String::as_str),
            Some("#dcddde")
        );
        assert_eq!(
            draft.tokens.get("--app-text-2").map(String::as_str),
            Some("#999999")
        );
        assert_eq!(
            draft.tokens.get("--app-accent").map(String::as_str),
            Some("#7f6df2")
        );
        assert_eq!(
            draft.tokens.get("--app-border").map(String::as_str),
            Some("#3a3a3a")
        );
    }

    #[test]
    fn obsidian_unmapped_variables_are_discarded_and_warned() {
        let dir = temp_dir("obsidian_unmapped");
        let path = write_file(
            dir.path(),
            "obsidian.theme.css",
            ":root {\n  --background-primary: #1e1e1e;\n  --some-custom-var: #abcdef;\n}\n",
        );

        let draft = parse_competitor_theme(&path).unwrap();

        assert_eq!(draft.tokens.len(), 1);
        assert!(
            draft.unmapped.iter().any(|u| u.contains("some-custom-var")),
            "got {:?}",
            draft.unmapped
        );
    }

    #[test]
    fn obsidian_invalid_values_are_discarded_with_warning() {
        let dir = temp_dir("obsidian_invalid");
        let path = write_file(
            dir.path(),
            "obsidian.theme.css",
            ":root {\n  --background-primary: var(--other);\n  --text-normal: url(http://evil);\n  --interactive-accent: #7f6df2;\n}\n",
        );

        let draft = parse_competitor_theme(&path).unwrap();

        assert_eq!(draft.tokens.len(), 1);
        assert_eq!(
            draft.tokens.get("--app-accent").map(String::as_str),
            Some("#7f6df2")
        );
        assert!(
            draft
                .warnings
                .iter()
                .any(|w| w.contains("形状非法") && w.contains("var(")),
            "got {:?}",
            draft.warnings
        );
    }

    #[test]
    fn obsidian_empty_mapping_is_rejected() {
        let dir = temp_dir("obsidian_empty");
        let path = write_file(
            dir.path(),
            "obsidian.theme.css",
            ":root {\n  --totally-unknown: #111111;\n}\n",
        );

        let err = parse_competitor_theme(&path).unwrap_err();
        assert!(err.to_string().contains("没有任何可映射"), "got {err}");
    }

    #[test]
    fn typora_variables_and_write_block_map_to_app_tokens() {
        let dir = temp_dir("typora");
        let path = write_file(
            dir.path(),
            "typora.css",
            ":root {\n  --bg-color: #fdf6e3;\n  --text-color: #657b83;\n  --code-background: #eee8d5;\n}\n#write {\n  background: #fdf6e3;\n  color: #657b83;\n}\n",
        );

        let draft = parse_competitor_theme(&path).unwrap();

        assert_eq!(draft.id, "theme-typora-typora");
        assert_eq!(
            draft.tokens.get("--app-bg").map(String::as_str),
            Some("#fdf6e3")
        );
        assert_eq!(
            draft.tokens.get("--app-text").map(String::as_str),
            Some("#657b83")
        );
        assert_eq!(
            draft.tokens.get("--app-sunken").map(String::as_str),
            Some("#eee8d5")
        );
    }

    #[test]
    fn typora_unmapped_and_invalid_are_discarded() {
        let dir = temp_dir("typora_bad");
        let path = write_file(
            dir.path(),
            "typora.css",
            ":root {\n  --bg-color: #fdf6e3;\n  --unknown-var: #123456;\n  --text-color: expression(alert(1));\n}\n",
        );

        let draft = parse_competitor_theme(&path).unwrap();

        assert_eq!(draft.tokens.len(), 1);
        assert_eq!(
            draft.tokens.get("--app-bg").map(String::as_str),
            Some("#fdf6e3")
        );
        assert!(
            draft.unmapped.iter().any(|u| u.contains("unknown-var")),
            "got {:?}",
            draft.unmapped
        );
        assert!(
            draft
                .warnings
                .iter()
                .any(|w| w.contains("形状非法") && w.contains("expression(")),
            "got {:?}",
            draft.warnings
        );
    }

    #[test]
    fn vscode_colors_and_token_colors_map_to_app_tokens() {
        let dir = temp_dir("vscode");
        let path = write_file(
            dir.path(),
            "theme.json",
            serde_json::json!({
                "name": "My Theme",
                "type": "dark",
                "colors": {
                    "editor.background": "#1e1e1e",
                    "editor.foreground": "#d4d4d4",
                    "sideBar.background": "#252526",
                    "editorLineNumber.foreground": "#858585",
                    "focusBorder": "#007fd4"
                },
                "tokenColors": [
                    {"scope": "comment", "settings": {"foreground": "#6a9955"}},
                    {"scope": "keyword", "settings": {"foreground": "#569cd6"}},
                    {"scope": "some.unknown.scope", "settings": {"foreground": "#ffffff"}}
                ]
            })
            .to_string()
            .as_str(),
        );

        let draft = parse_competitor_theme(&path).unwrap();

        assert_eq!(draft.id, "theme-vscode-theme");
        assert_eq!(
            draft.tokens.get("--app-bg").map(String::as_str),
            Some("#1e1e1e")
        );
        assert_eq!(
            draft.tokens.get("--app-text").map(String::as_str),
            Some("#d4d4d4")
        );
        assert_eq!(
            draft.tokens.get("--app-surface").map(String::as_str),
            Some("#252526")
        );
        assert_eq!(
            draft.tokens.get("--app-text-3").map(String::as_str),
            Some("#858585")
        );
        assert_eq!(
            draft.tokens.get("--app-accent").map(String::as_str),
            Some("#007fd4")
        );
        // comment → text-3（后被 editorLineNumber 覆盖为 #858585；两者都是 text-3）。
        assert!(
            draft
                .unmapped
                .iter()
                .any(|u| u.contains("some.unknown.scope")),
            "got {:?}",
            draft.unmapped
        );
    }

    #[test]
    fn vscode_empty_mapping_is_rejected() {
        let dir = temp_dir("vscode_empty");
        let path = write_file(
            dir.path(),
            "theme.json",
            serde_json::json!({"colors": {"unknown.key": "#111111"}})
                .to_string()
                .as_str(),
        );

        let err = parse_competitor_theme(&path).unwrap_err();
        assert!(err.to_string().contains("没有任何可映射"), "got {err}");
    }

    #[test]
    fn unknown_format_is_rejected() {
        let dir = temp_dir("unknown");
        let path = write_file(dir.path(), "theme.txt", "not a theme");

        let err = parse_competitor_theme(&path).unwrap_err();
        assert!(err.to_string().contains("无法识别"), "got {err}");
    }

    #[test]
    fn id_is_deterministic_and_valid() {
        let dir = temp_dir("deterministic");
        let path = write_file(
            dir.path(),
            "obsidian.theme.css",
            ":root {\n  --background-primary: #1e1e1e;\n}\n",
        );

        let a = parse_competitor_theme(&path).unwrap();
        let b = parse_competitor_theme(&path).unwrap();

        assert_eq!(a.id, b.id);
        assert!(is_valid_id(&a.id));
        assert!(a.id.starts_with("theme-obsidian-"));
    }

    #[test]
    fn zero_execution_rejects_script_like_values() {
        let dir = temp_dir("zero_exec");
        let path = write_file(
            dir.path(),
            "obsidian.theme.css",
            ":root {\n  --background-primary: #1e1e1e;\n  --text-normal: url(https://evil.example/x.png);\n  --interactive-accent: expression(alert(1));\n}\n",
        );

        let draft = parse_competitor_theme(&path).unwrap();

        assert_eq!(draft.tokens.len(), 1);
        assert_eq!(
            draft.tokens.get("--app-bg").map(String::as_str),
            Some("#1e1e1e")
        );
        assert!(
            draft.tokens.values().all(|v| is_valid_color(v)),
            "got {:?}",
            draft.tokens
        );
    }

    // ── task2：预览 / 落盘 ──────────────────────────────────────

    fn obsidian_source(dir: &Path) -> std::path::PathBuf {
        write_file(
            dir,
            "obsidian.theme.css",
            ":root {\n  --background-primary: #1e1e1e;\n  --background-secondary: #2d2d2d;\n  --text-normal: #dcddde;\n  --text-muted: #999999;\n  --interactive-accent: #7f6df2;\n  --background-modifier-border: #3a3a3a;\n  --some-custom-var: #abcdef;\n}\n",
        )
    }

    #[test]
    fn preview_reports_mapped_unmapped_and_format_without_writing() {
        let src = temp_dir("preview_src");
        let path = obsidian_source(src.path());
        let base = temp_dir("preview_base");

        let preview = preview_competitor_theme(&path).unwrap();

        assert_eq!(preview.id, "theme-obsidian-obsidian-theme");
        assert_eq!(preview.format, "Obsidian");
        assert_eq!(
            preview.mapped.get("--app-bg").map(String::as_str),
            Some("#1e1e1e")
        );
        assert_eq!(
            preview.mapped.get("--app-accent").map(String::as_str),
            Some("#7f6df2")
        );
        assert!(
            preview
                .unmapped
                .iter()
                .any(|u| u.contains("some-custom-var")),
            "got {:?}",
            preview.unmapped
        );
        assert!(!base.path().join("extensions").exists(), "预览不得落盘");
    }

    #[test]
    fn import_writes_kind_theme_package_with_mapped_tokens() {
        let src = temp_dir("import_src");
        let path = obsidian_source(src.path());
        let base = temp_dir("import_base");

        let package = import_competitor_theme_at(base.path(), &path).unwrap();

        assert_eq!(package.id, "theme-obsidian-obsidian-theme");
        assert_eq!(package.kind, "theme");
        assert_eq!(package.verified_source, "user");
        let dir = base.path().join("extensions").join(&package.id);
        let raw = std::fs::read_to_string(dir.join(MANIFEST_FILE)).unwrap();
        let manifest: ExtensionManifest = serde_json::from_str(&raw).unwrap();
        assert_eq!(manifest.kind, "theme");
        let theme = manifest
            .contributes
            .get("theme")
            .and_then(|v| v.as_object())
            .expect("contributes.theme 应为对象");
        assert_eq!(
            theme.get("--app-bg").and_then(|v| v.as_str()),
            Some("#1e1e1e")
        );
        assert_eq!(
            theme.get("--app-accent").and_then(|v| v.as_str()),
            Some("#7f6df2")
        );
        assert!(dir.join(SKILL_FILE).is_file());
        assert_eq!(
            std::fs::read_to_string(dir.join(".verified-source")).unwrap(),
            "user"
        );
    }

    #[test]
    fn import_backs_up_existing_package_before_replace() {
        let src = temp_dir("backup_src");
        let path = obsidian_source(src.path());
        let base = temp_dir("backup_base");
        let id = "theme-obsidian-obsidian-theme";

        let first = import_competitor_theme_at(base.path(), &path).unwrap();
        assert!(base.path().join("extensions").join(id).is_dir());

        let second = import_competitor_theme_at(base.path(), &path).unwrap();
        assert_eq!(second.id, first.id);

        let backups = base.path().join("snapshots").join("extensions");
        let entries: Vec<_> = std::fs::read_dir(&backups)
            .expect("备份目录应存在")
            .flatten()
            .collect();
        assert_eq!(entries.len(), 1, "同名导入应恰好产生一份备份");
        assert!(
            entries[0].file_name().to_string_lossy().starts_with(id),
            "备份名应以包 id 开头：{:?}",
            entries[0].file_name()
        );
    }

    #[test]
    fn import_falls_back_low_contrast_foreground_with_warning() {
        let src = temp_dir("contrast_src");
        let path = write_file(
            src.path(),
            "obsidian.theme.css",
            ":root {\n  --background-primary: #ffffff;\n  --text-muted: #c8c8c8;\n  --interactive-accent: #7f6df2;\n}\n",
        );
        let base = temp_dir("contrast_base");

        let package = import_competitor_theme_at(base.path(), &path).unwrap();

        assert!(
            package
                .warnings
                .iter()
                .any(|w| w.contains("对比度") && w.contains("--app-text-2")),
            "got {:?}",
            package.warnings
        );
        let dir = base.path().join("extensions").join(&package.id);
        let raw = std::fs::read_to_string(dir.join(MANIFEST_FILE)).unwrap();
        let manifest: ExtensionManifest = serde_json::from_str(&raw).unwrap();
        let theme = manifest.contributes.get("theme").unwrap();
        assert_eq!(
            theme.get("--app-text-2").and_then(|v| v.as_str()),
            Some("#55595f"),
            "不达标前景应回退默认值"
        );
    }

    // ── task3：导入后激活 + 机检继承（端到端接线）──────────────

    #[test]
    fn imported_theme_is_listed_and_activates_to_its_tokens() {
        let src = temp_dir("activate_src");
        let path = obsidian_source(src.path());
        let base = temp_dir("activate_base");

        let package = import_competitor_theme_at(base.path(), &path).unwrap();
        let listed = crate::extension_packages::list_extension_packages_at(base.path()).unwrap();
        let row = listed
            .iter()
            .find(|p| p.id == package.id)
            .expect("应进主题列表");
        assert_eq!(row.kind, "theme");
        assert!(row.enabled, "导入产物默认启用");

        let (tokens, warnings) =
            crate::extension_packages::active_theme_tokens_at(base.path(), Some(&package.id));
        assert!(warnings.is_empty(), "合法 id 激活不应回落：{warnings:?}");
        assert_eq!(tokens.get("--app-bg").map(String::as_str), Some("#1e1e1e"));
        assert_eq!(
            tokens.get("--app-accent").map(String::as_str),
            Some("#7f6df2")
        );
    }

    #[test]
    fn import_does_not_change_active_theme_id() {
        let src = temp_dir("no_activate_src");
        let path = obsidian_source(src.path());
        let base = temp_dir("no_activate_base");
        std::fs::create_dir_all(base.path().join("user")).unwrap();
        std::fs::write(
            base.path().join("user").join("settings.json"),
            r#"{"activeThemeId":"theme-keep"}"#,
        )
        .unwrap();

        let _ = import_competitor_theme_at(base.path(), &path).unwrap();

        let config = crate::config::load_config_at(base.path()).unwrap();
        assert_eq!(
            config.active_theme_id.as_deref(),
            Some("theme-keep"),
            "导入本身不得改 activeThemeId"
        );
    }

    #[test]
    fn low_contrast_import_falls_back_and_activation_uses_fallback() {
        let src = temp_dir("activate_contrast_src");
        let path = write_file(
            src.path(),
            "obsidian.theme.css",
            ":root {\n  --background-primary: #ffffff;\n  --text-muted: #c8c8c8;\n  --interactive-accent: #7f6df2;\n}\n",
        );
        let base = temp_dir("activate_contrast_base");

        let package = import_competitor_theme_at(base.path(), &path).unwrap();
        assert!(
            package
                .warnings
                .iter()
                .any(|w| w.contains("对比度") && w.contains("--app-text-2")),
            "导入期应已回退并告警：{:?}",
            package.warnings
        );

        let (tokens, warnings) =
            crate::extension_packages::active_theme_tokens_at(base.path(), Some(&package.id));
        assert!(warnings.is_empty(), "激活不应回落：{warnings:?}");
        assert_eq!(
            tokens.get("--app-text-2").map(String::as_str),
            Some("#55595f"),
            "激活态有效 token 必须是回退后的达标值"
        );
        assert_eq!(
            crate::extensions::contrast_ratio(
                tokens.get("--app-text-2").map(String::as_str).unwrap(),
                tokens.get("--app-bg").map(String::as_str).unwrap(),
            )
            .unwrap()
                >= 4.5,
            true,
            "回退后对比度应达 §7.8 正文下限"
        );
    }

    #[test]
    fn unknown_or_disabled_id_falls_back_to_builtin_base() {
        let base = temp_dir("activate_fallback_base");

        let (tokens, warnings) =
            crate::extension_packages::active_theme_tokens_at(base.path(), Some("no-such"));
        assert!(tokens.is_empty(), "未知 id 应无 token：{tokens:?}");
        assert!(
            warnings.iter().any(|w| w.contains("未知")),
            "got {warnings:?}"
        );

        let src = temp_dir("disable_src");
        let path = obsidian_source(src.path());
        let package = import_competitor_theme_at(base.path(), &path).unwrap();
        crate::extension_packages::set_extension_package_enabled_at(
            base.path(),
            &package.id,
            false,
        )
        .unwrap();
        let (tokens, warnings) =
            crate::extension_packages::active_theme_tokens_at(base.path(), Some(&package.id));
        assert!(tokens.is_empty(), "未启用包不得贡献 token");
        assert!(
            warnings.iter().any(|w| w.contains("未启用")),
            "got {warnings:?}"
        );
    }

    #[test]
    fn import_and_activate_writes_active_theme_id_and_reports_effective_tokens() {
        let src = temp_dir("and_activate_src");
        let path = obsidian_source(src.path());
        let base = temp_dir("and_activate_base");

        let (package, tokens, warnings) =
            import_competitor_theme_and_activate_at(base.path(), &path).unwrap();

        assert!(warnings.is_empty(), "刚导入的包应生效：{warnings:?}");
        assert_eq!(tokens.get("--app-bg").map(String::as_str), Some("#1e1e1e"));
        let config = crate::config::load_config_at(base.path()).unwrap();
        assert_eq!(config.active_theme_id.as_deref(), Some(package.id.as_str()));
    }

    #[test]
    fn cancel_writes_nothing() {
        let src = temp_dir("cancel_src");
        let path = obsidian_source(src.path());
        let base = temp_dir("cancel_base");

        let _ = preview_competitor_theme(&path).unwrap();

        assert!(!base.path().join("extensions").exists());
        assert!(!base.path().join("snapshots").exists());
    }
}
