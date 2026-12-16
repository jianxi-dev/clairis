//! 插件沙箱无 IO 原型（plugin-sandbox-prototype / 票 1）。
//!
//! **原型非生产**：本模块只验证 ADR 0013 的核心裁定——「插件代码运行在不共享
//! 主窗口 capability 的独立信任域」。它不是生产级沙箱（生产级 = 独立子进程或
//! WASM），不含动作配方、通用 DSL，也不执行任何真实用户数据。
//!
//! 形态：一个**可切换、默认关闭**的独立 Tauri webview（窗口标识
//! [`SANDBOX_WINDOW_LABEL`]），复用既有 `WebviewWindowBuilder` 路径（与
//! `lib.rs` 的 `overlay` 创建同构），但**不加入** `capabilities/default.json`
//! 的 `windows`，因此不共享主窗口 IPC 面。
//!
//! 严格 CSP：Tauri 2 的应用级 CSP（`tauri.conf.json` 的 `app.security.csp`）
//! 无法按窗口区分，本原型不改主窗口 CSP（#2524 范围），改在独立 webview 的
//! `initialization_script` 里注入 `<meta http-equiv="Content-Security-Policy">`
//! 承载（见 [`csp_meta_tag`]）。该 meta 只作用于本 webview，主窗口逐字节不变。
//!
//! 回滚：开关关闭即不创建独立 webview、主窗口行为不变；
//! `capabilities/plugin-sandbox.json` 可整体删除，无残留引用。
//!
//! 最小权限面（票 2）：[`SandboxPermission`] 注册表实现「按需授予 + 默认全拒」——
//! 七项示例子集（5 项实 + 2 项占位标「待补」）逐项授予，未授予即拒；
//! `keyring` / 原始 IPC / 任意 FS / `shell` **永不开放**，连授予入口都不存在
//! （[`SandboxPermission::grantable`] 对这四项恒为 `false`）。
//! `file.*.grant` 只精确到路径、`network-fetch` 只精确到 origin。

use std::collections::BTreeMap;

use tauri::webview::WebviewWindowBuilder;
use tauri::{AppHandle, Manager, WebviewUrl};

use crate::config::{self, AppConfig};
use crate::errors::AppError;

/// 独立 webview 窗口标识。与 `main` / `overlay` 并列，但**不在**主窗口
/// capability 的 `windows` 列表内（`capabilities/default.json` 只含
/// `main` / `overlay`），因此主窗口 capability 的权限在本窗口不可达。
pub const SANDBOX_WINDOW_LABEL: &str = "plugin-sandbox";

/// 独立 webview 加载的前端入口（与 overlay 同构的查询参数约定）。
pub const SANDBOX_WINDOW_URL: &str = "index.html?window=plugin-sandbox";

/// 原型开关的配置键（camelCase，与前端 `AppConfig` 契约一致）。
pub const SANDBOX_CONFIG_KEY: &str = "pluginSandboxEnabled";

/// 严格 CSP：仅 `script-src 'self'` 与 `style-src 'self' 'unsafe-inline'`，
/// 无外链、无 `eval`（无 `unsafe-eval`）、`object-src 'none'`、`base-uri 'none'`。
pub const SANDBOX_CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

/// 原型开关：缺省 = 关（`None` 视为关，不因升级而突然出现独立窗口）。
pub fn sandbox_enabled(config: &AppConfig) -> bool {
    config.plugin_sandbox_enabled == Some(true)
}

/// 独立 webview 的窗口规格（纯数据，供创建与测试共用，不触达窗口 API）。
#[derive(Debug, Clone, PartialEq)]
pub struct SandboxWindowSpec {
    pub label: &'static str,
    pub url: &'static str,
    pub title: &'static str,
    pub width: f64,
    pub height: f64,
    pub visible: bool,
    pub decorations: bool,
    pub skip_taskbar: bool,
}

/// 默认窗口规格：无装饰、初始隐藏、不进任务栏（与 overlay 同构）。
pub fn sandbox_window_spec() -> SandboxWindowSpec {
    SandboxWindowSpec {
        label: SANDBOX_WINDOW_LABEL,
        url: SANDBOX_WINDOW_URL,
        title: "插件沙箱原型",
        width: 480.0,
        height: 560.0,
        visible: false,
        decorations: false,
        skip_taskbar: true,
    }
}

/// 严格 CSP 的 `<meta http-equiv>` 标签，注入独立 webview 的
/// `initialization_script`（Tauri 2 应用级 CSP 无法按窗口区分时的承载方式）。
pub fn csp_meta_tag() -> String {
    format!(
        "<meta http-equiv=\"Content-Security-Policy\" content=\"{}\">",
        SANDBOX_CSP
    )
}

/// 注入到独立 webview 的初始化脚本：把严格 CSP 的 meta 标签插到文档头部。
/// 脚本只在独立 webview 里跑（`initialization_script` 是窗口级的），主窗口不注入。
pub fn initialization_script() -> String {
    format!(
        r#"(function () {{
  var meta = document.createElement('meta');
  meta.httpEquiv = 'Content-Security-Policy';
  meta.content = {csp};
  var target = document.head || document.documentElement;
  if (target) {{ target.appendChild(meta); }}
}})();"#,
        csp = serde_json::to_string(SANDBOX_CSP).unwrap_or_default()
    )
}

/// 按规格创建独立 webview（复用既有 `WebviewWindowBuilder` 路径）。
/// 返回窗口句柄；创建失败映射为 [`AppError::Io`]（与 overlay 同语义，但用
/// 返回错误而非 panic，便于测试与调用方处理）。
pub fn create_sandbox_window(app: &AppHandle) -> Result<tauri::WebviewWindow, AppError> {
    build_sandbox_window(app)
}

/// 与 [`create_sandbox_window`] 同构的泛型实现，使 mock runtime 测试也能验证
/// 「独立 webview 可创建且标签正确」，生产路径仍走 [`create_sandbox_window`]。
fn build_sandbox_window<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<tauri::WebviewWindow<R>, AppError> {
    let spec = sandbox_window_spec();
    WebviewWindowBuilder::new(app, spec.label, WebviewUrl::App(spec.url.into()))
        .title(spec.title)
        .decorations(spec.decorations)
        .always_on_top(true)
        .inner_size(spec.width, spec.height)
        .visible(spec.visible)
        .skip_taskbar(spec.skip_taskbar)
        .initialization_script(&initialization_script())
        .build()
        .map_err(|e| AppError::Io {
            context: "create plugin-sandbox window".into(),
            source: std::io::Error::other(e.to_string()),
        })
}

/// 确保独立 webview 存在（幂等）：已存在直接返回，否则按规格创建。
pub fn ensure_sandbox_window(app: &AppHandle) -> Result<tauri::WebviewWindow, AppError> {
    if let Some(window) = app.get_webview_window(SANDBOX_WINDOW_LABEL) {
        return Ok(window);
    }
    create_sandbox_window(app)
}

/// 关闭并销毁独立 webview（回滚路径：开关关闭即回到现状）。
/// 窗口不存在时幂等成功。
pub fn destroy_sandbox_window(app: &AppHandle) -> Result<(), AppError> {
    if let Some(window) = app.get_webview_window(SANDBOX_WINDOW_LABEL) {
        window.close().map_err(|e| AppError::Io {
            context: "close plugin-sandbox window".into(),
            source: std::io::Error::other(e.to_string()),
        })?;
    }
    Ok(())
}

/// 按当前配置同步独立 webview 的存废：开关开则确保存在，关则销毁。
/// 这是「可切换、默认关闭」的落点——启动时与配置变更时各调一次。
pub fn sync_sandbox_window(app: &AppHandle) -> Result<(), AppError> {
    let config = config::load_config_at(&config::config_base(app))?;
    if sandbox_enabled(&config) {
        ensure_sandbox_window(app)?;
    } else {
        destroy_sandbox_window(app)?;
    }
    Ok(())
}

/// 七项最小权限面（ADR 0013 §2）：5 项示例 + 2 项占位（待真实样本补）。
/// 顺序即 [`SandboxPermission::ALL`] 的声明顺序，与 capability JSON 的
/// `permissions` 顺序一致（测试断言两者对齐）。
pub const PERMISSION_SURFACE: [&str; 7] = [
    "document-read-selection",
    "document-propose-edit",
    "file-read-grant",
    "network-fetch",
    "clipboard-write",
    "document-placeholder-todo-1",
    "document-placeholder-todo-2",
];

/// 永不开放清单（ADR 0013 §2）：连授予入口都不存在。
pub const NEVER_OPEN: [&str; 4] = ["keyring", "raw-ipc", "fs-arbitrary", "shell"];

/// 占位权限（待优先级 12 真实样本补）：显式标「待补」，不静默省略。
pub const PLACEHOLDER_PERMISSIONS: [&str; 2] =
    ["document-placeholder-todo-1", "document-placeholder-todo-2"];

/// 必须携带精确范围的权限：`file-read-grant` 的路径、`network-fetch` 的 origin。
/// 缺范围即拒（不允许「授予但无边界」的中间态）。
pub const SCOPED_PERMISSIONS: [&str; 2] = ["file-read-grant", "network-fetch"];

/// 一项已授予的权限：权限名 + 其精确范围（`file.*.grant` 的路径 / `network-fetch` 的 origin）。
/// 范围缺失（`None`）表示该权限无范围约束（如 `clipboard-write`）。
#[derive(Debug, Clone, PartialEq)]
pub struct Grant {
    pub permission: &'static str,
    pub scope: Option<String>,
}

/// 原型权限注册表：按需授予 + 默认全拒。
/// 未出现在 `grants` 里的权限一律拒绝（deny-by-default）。
#[derive(Debug, Clone, Default)]
pub struct SandboxPermissionRegistry {
    grants: BTreeMap<&'static str, Option<String>>,
}

impl SandboxPermissionRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    /// 该权限是否存在授予入口。永不开放四项恒为 `false`（无入口）；
    /// 未知权限亦为 `false`（不在七项面内即不可授予）。
    pub fn grantable(permission: &str) -> bool {
        if NEVER_OPEN.contains(&permission) {
            return false;
        }
        PERMISSION_SURFACE.contains(&permission)
    }

    /// 尝试授予一项权限。返回 `false` = 硬拒（无授予入口，或范围型权限缺范围）。
    pub fn grant(&mut self, permission: &'static str, scope: Option<String>) -> bool {
        if !Self::grantable(permission) {
            return false;
        }
        if SCOPED_PERMISSIONS.contains(&permission) && scope.is_none() {
            return false;
        }
        self.grants.insert(permission, scope);
        true
    }

    /// 该权限是否已授予（默认全拒：未授予即 `false`）。
    pub fn is_granted(&self, permission: &str) -> bool {
        self.grants.contains_key(permission)
    }

    /// 已授予权限的精确范围（`file.*.grant` 路径 / `network-fetch` origin）。
    pub fn scope_of(&self, permission: &str) -> Option<&str> {
        self.grants.get(permission).and_then(|s| s.as_deref())
    }

    /// 校验一次能力调用：权限未授予即拒；范围型权限的目标必须精确匹配。
    /// `target` 为 `file-read-grant` 的路径或 `network-fetch` 的 origin。
    pub fn authorize(&self, permission: &str, target: Option<&str>) -> bool {
        if SCOPED_PERMISSIONS.contains(&permission) {
            return match (self.scope_of(permission), target) {
                (Some(scope), Some(t)) => scope == t,
                _ => false,
            };
        }
        self.is_granted(permission)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 缺省关闭_开关开才启用() {
        let mut config = AppConfig::default();
        assert!(
            !sandbox_enabled(&config),
            "缺省必须关闭（原型不因升级出现窗口）"
        );
        assert_eq!(config.plugin_sandbox_enabled, None);

        config.plugin_sandbox_enabled = Some(false);
        assert!(!sandbox_enabled(&config));

        config.plugin_sandbox_enabled = Some(true);
        assert!(sandbox_enabled(&config));
    }

    #[test]
    fn 窗口标识与主窗口_capability_面不重叠() {
        let spec = sandbox_window_spec();
        assert_eq!(spec.label, "plugin-sandbox");
        assert_ne!(spec.label, "main");
        assert_ne!(spec.label, "overlay");
        // 主窗口 capability 的 windows 列表（default.json）不含本窗口。
        let default = include_str!("../capabilities/default.json");
        let value: serde_json::Value = serde_json::from_str(default).unwrap();
        let windows = value["windows"].as_array().unwrap();
        assert_eq!(
            windows.len(),
            3,
            "主窗口 capability 覆盖 main / overlay / browser-history"
        );
        assert!(windows.iter().all(|w| w.as_str() != Some(spec.label)));
    }

    #[test]
    fn 严格_csp_拒绝外链与_eval_且只作用于独立_webview() {
        let script_src = SANDBOX_CSP
            .split(';')
            .map(str::trim)
            .find(|dir| dir.starts_with("script-src"))
            .expect("CSP 必须含 script-src");
        assert_eq!(script_src, "script-src 'self'");
        assert!(!SANDBOX_CSP.contains("unsafe-eval"));
        assert!(
            !script_src.contains("unsafe-inline"),
            "script-src 不得含 inline"
        );
        assert!(SANDBOX_CSP.contains("object-src 'none'"));
        assert!(SANDBOX_CSP.contains("base-uri 'none'"));
        // 主窗口 CSP 逐字节不变：tauri.conf.json 的 app.security.csp 仍为 null。
        let conf = include_str!("../tauri.conf.json");
        let value: serde_json::Value = serde_json::from_str(conf).unwrap();
        assert!(
            value["app"]["security"]["csp"].is_null(),
            "主窗口 CSP 不得被原型改动"
        );
    }

    #[test]
    fn 初始化脚本注入_csp_meta_且不含主窗口引用() {
        let script = initialization_script();
        assert!(script.contains("Content-Security-Policy"));
        assert!(script.contains(SANDBOX_CSP));
        assert!(csp_meta_tag().contains(SANDBOX_CSP));
        assert!(!script.contains("main"));
    }

    #[test]
    fn 窗口规格默认隐藏_无装饰_不进任务栏() {
        let spec = sandbox_window_spec();
        assert!(!spec.visible, "原型窗口初始隐藏");
        assert!(!spec.decorations);
        assert!(spec.skip_taskbar);
        assert!(spec.width > 0.0 && spec.height > 0.0);
    }

    #[test]
    fn 配置键与默认值形状可被补丁边界接受() {
        // 开关键必须落在补丁白名单里（否则 patch_config 会误报未知键）。
        let keys = config::known_config_keys();
        assert!(keys.contains_key(SANDBOX_CONFIG_KEY));
        assert!(keys[SANDBOX_CONFIG_KEY].is_null(), "缺省 = null（关闭）");
    }

    #[test]
    fn 独立_capability_只覆盖沙箱窗口且不含主窗口权限() {
        let cap = include_str!("../capabilities/plugin-sandbox.json");
        let value: serde_json::Value = serde_json::from_str(cap).unwrap();
        let windows = value["windows"].as_array().unwrap();
        assert_eq!(windows, &vec![serde_json::json!("plugin-sandbox")]);
        let permissions = value["permissions"].as_array().unwrap();
        assert!(!permissions.is_empty(), "最小权限面非空");
        let default: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        let main_perms: Vec<&str> = default["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        // 主窗口 capability 的跨窗口能力（dialog / event / webview）不得出现在
        // 独立 capability 里——独立窗口不共享主窗口 IPC 面。窗口自身的最小控制
        // （core:window:allow-*）是独立窗口运转所需，不算共享面。
        let shared_surface_perms: Vec<&str> = main_perms
            .iter()
            .copied()
            .filter(|p| {
                p.starts_with("dialog:")
                    || p.starts_with("core:event:")
                    || p.starts_with("core:webview:")
            })
            .collect();
        for perm in permissions {
            let perm = perm.as_str().unwrap();
            assert!(
                !shared_surface_perms.contains(&perm),
                "独立 capability 不得复制主窗口跨窗口能力: {perm}"
            );
        }
        for forbidden in ["keyring", "shell", "fs", "ipc"] {
            assert!(
                !permissions
                    .iter()
                    .any(|p| p.as_str().unwrap().contains(forbidden)),
                "独立 capability 不得含永不开放项: {forbidden}"
            );
        }
    }

    #[test]
    fn 最小权限面为七项示例子集_含两项待补占位() {
        let cap = include_str!("../capabilities/plugin-sandbox.json");
        let value: serde_json::Value = serde_json::from_str(cap).unwrap();
        let permissions: Vec<&str> = value["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v.as_str())
            .collect();

        // 七项权限面（5 实 + 2 占位）逐项在 capability 里声明。
        for perm in PERMISSION_SURFACE {
            assert!(permissions.contains(&perm), "七项权限面缺项: {perm}");
        }
        // 占位显式标「待补」（不以静默省略代替）。
        for placeholder in PLACEHOLDER_PERMISSIONS {
            assert!(permissions.contains(&placeholder));
        }
        // capability 权限面 = 窗口最小控制（core:*）+ 七项，不多不少。
        let surface_count = permissions
            .iter()
            .filter(|p| PERMISSION_SURFACE.contains(p))
            .count();
        assert_eq!(surface_count, 7, "权限面恰好七项");
        assert_eq!(
            permissions.len(),
            surface_count + 7,
            "其余为独立窗口最小控制（core:default + 6 项 core:window）"
        );
    }

    #[test]
    fn 未授予能力默认拒_授予后才可用() {
        let mut registry = SandboxPermissionRegistry::new();
        assert!(
            !registry.is_granted("document-read-selection"),
            "默认全拒：未授予即不可用"
        );
        assert!(!registry.authorize("document-read-selection", None));

        assert!(registry.grant("document-read-selection", None));
        assert!(registry.is_granted("document-read-selection"));
        assert!(registry.authorize("document-read-selection", None));
    }

    #[test]
    fn 永不开放四项无授予入口_硬拒() {
        let mut registry = SandboxPermissionRegistry::new();
        for forbidden in NEVER_OPEN {
            assert!(
                !SandboxPermissionRegistry::grantable(forbidden),
                "永不开放项不得有授予入口: {forbidden}"
            );
            assert!(
                !registry.grant(forbidden, None),
                "永不开放项授予必须硬拒: {forbidden}"
            );
            assert!(!registry.is_granted(forbidden));
            assert!(!registry.authorize(forbidden, None));
        }
        // 面外未知权限同样无入口。
        assert!(!SandboxPermissionRegistry::grantable("document-delete"));
        assert!(!registry.grant("document-delete", None));
    }

    #[test]
    fn file_grant_仅精确路径_network_fetch_仅精确_origin() {
        let mut registry = SandboxPermissionRegistry::new();
        assert!(registry.grant("file-read-grant", Some("/docs/a.md".into())));
        assert!(registry.authorize("file-read-grant", Some("/docs/a.md")));
        assert!(
            !registry.authorize("file-read-grant", Some("/docs/b.md")),
            "不得扩大到未授予路径"
        );
        assert!(
            !registry.authorize("file-read-grant", None),
            "有范围约束的权限缺目标即拒"
        );

        assert!(registry.grant("network-fetch", Some("https://api.example.com".into())));
        assert!(registry.authorize("network-fetch", Some("https://api.example.com")));
        assert!(
            !registry.authorize("network-fetch", Some("https://evil.example.com")),
            "不得扩大到未授予 origin"
        );
    }

    #[test]
    fn 范围型权限缺范围时授予被硬拒() {
        let mut registry = SandboxPermissionRegistry::new();
        assert!(
            !registry.grant("file-read-grant", None),
            "file-read-grant 无精确路径不得授予"
        );
        assert!(!registry.grant("network-fetch", None));
        assert!(!registry.is_granted("file-read-grant"));
        assert!(!registry.is_granted("network-fetch"));
    }

    #[test]
    fn capability_权限面与注册表声明顺序对齐且_default_不变() {
        let cap = include_str!("../capabilities/plugin-sandbox.json");
        let value: serde_json::Value = serde_json::from_str(cap).unwrap();
        let permissions: Vec<&str> = value["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        let surface_in_cap: Vec<&str> = permissions
            .iter()
            .copied()
            .filter(|p| PERMISSION_SURFACE.contains(p))
            .collect();
        assert_eq!(surface_in_cap, PERMISSION_SURFACE.to_vec());

        let default = include_str!("../capabilities/default.json");
        let default_value: serde_json::Value = serde_json::from_str(default).unwrap();
        let windows: Vec<&str> = default_value["windows"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert_eq!(
            windows,
            vec!["main", "overlay", "browser-history"],
            "default.json 保持主窗口 + 历史小窗窗口面"
        );
    }

    fn mock_app() -> tauri::App<tauri::test::MockRuntime> {
        tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("build mock app")
    }

    #[test]
    fn 票3_谁在哪跑_独立_webview_不共享主窗口_capability() {
        let app = mock_app();
        let window = build_sandbox_window(app.handle()).expect("独立 webview 应可创建");
        assert_eq!(window.label(), SANDBOX_WINDOW_LABEL);
        assert_ne!(window.label(), "main");
        assert_ne!(window.label(), "overlay");

        let default: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        let windows: Vec<&str> = default["windows"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert_eq!(windows, vec!["main", "overlay", "browser-history"]);
        assert!(!windows.contains(&window.label()));

        let cap: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/plugin-sandbox.json")).unwrap();
        assert_eq!(
            cap["windows"].as_array().unwrap(),
            &vec![serde_json::json!("plugin-sandbox")]
        );
    }

    #[test]
    fn 票3_csp_生效_外链与_eval_被拒() {
        let script_src = SANDBOX_CSP
            .split(';')
            .map(str::trim)
            .find(|d| d.starts_with("script-src"))
            .expect("CSP 含 script-src");
        assert_eq!(script_src, "script-src 'self'");
        for forbidden in ["unsafe-eval", "unsafe-inline", "http:", "https:", "*"] {
            assert!(
                !script_src.contains(forbidden),
                "script-src 不得含 {forbidden}: {script_src}"
            );
        }
        assert!(SANDBOX_CSP.contains("object-src 'none'"));
        assert!(SANDBOX_CSP.contains("base-uri 'none'"));
        assert!(SANDBOX_CSP.contains("default-src 'self'"));

        let script = initialization_script();
        assert!(script.contains("Content-Security-Policy"));
        assert!(script.contains(SANDBOX_CSP));

        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert!(conf["app"]["security"]["csp"].is_null());
    }

    #[test]
    fn 票3_权限默认拒_未授予即不可用() {
        let mut registry = SandboxPermissionRegistry::new();
        for perm in PERMISSION_SURFACE {
            assert!(
                !registry.is_granted(perm),
                "默认全拒：{perm} 未授予即不可用"
            );
            assert!(!registry.authorize(perm, None), "{perm} 未授予即拒");
        }
        assert!(registry.grant("document-read-selection", None));
        assert!(registry.authorize("document-read-selection", None));
        assert!(!registry.grant("file-read-grant", None));
        assert!(!registry.grant("network-fetch", None));
        assert!(!registry.is_granted("file-read-grant"));
        assert!(!registry.is_granted("network-fetch"));
    }

    #[test]
    fn 票3_永不开放四项不可达_无授予入口() {
        let mut registry = SandboxPermissionRegistry::new();
        for forbidden in NEVER_OPEN {
            assert!(
                !SandboxPermissionRegistry::grantable(forbidden),
                "{forbidden} 不得有授予入口"
            );
            assert!(!registry.grant(forbidden, None), "{forbidden} 授予硬拒");
            assert!(!registry.is_granted(forbidden));
            assert!(!registry.authorize(forbidden, None));
        }

        let cap: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/plugin-sandbox.json")).unwrap();
        let cap_permissions: Vec<&str> = cap["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        let permissions_toml: toml::Value =
            toml::from_str(include_str!("../permissions/plugin-sandbox.toml")).unwrap();
        let permission_ids: Vec<&str> = permissions_toml["permission"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|p| p["identifier"].as_str())
            .collect();
        for forbidden in NEVER_OPEN {
            assert!(
                !cap_permissions.contains(&forbidden),
                "capability 权限项不得含永不开放项: {forbidden}"
            );
            assert!(
                !permission_ids.contains(&forbidden),
                "permissions 清单不得含永不开放项: {forbidden}"
            );
        }
    }
}
