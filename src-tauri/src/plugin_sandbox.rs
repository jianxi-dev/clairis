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
            2,
            "主窗口 capability 仍只覆盖 main / overlay"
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
}
