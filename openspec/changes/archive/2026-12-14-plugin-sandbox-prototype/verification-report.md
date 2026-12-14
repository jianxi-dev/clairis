# 原型验证报告 — plugin-sandbox-prototype（票 3）

> 归属：`openspec/changes/plugin-sandbox-prototype/` 票 3「原型验证报告 / 测试（隔离 / CSP / 默认拒 / 永不开放不可达）」。
> 依据：design.md D7「原型验证方式」、tasks.md 票 3.1。
> **原型非生产**：本报告验证的是可丢弃的无 IO 原型（独立 webview + 严格 CSP + 最小权限面），不是生产级沙箱（生产级 = 独立子进程或 WASM，ADR 0013 §1）。动作配方（优先级 12）、通用 DSL、生产级子进程 / WASM 均不在本原型内。

## 验证环境

| 项 | 值 |
|---|---|
| 分支 | `fix/p13-sandbox-verify`（基于 origin/main，含票 1 #2711 / 票 2 #2712） |
| 测试文件 | `src-tauri/src/plugin_sandbox.rs`（`#[cfg(test)] mod tests`） |
| 验证测试 | 4 项（票3_谁在哪跑 / 票3_csp_生效 / 票3_权限默认拒 / 票3_永不开放四项不可达） |
| 命令 | `cargo test --manifest-path src-tauri/Cargo.toml plugin_sandbox` |
| 结果 | `test result: ok. 18 passed; 0 failed`（含票1/2 既有 14 项 + 票3 新增 4 项） |
| 全量回归 | `cargo test --manifest-path src-tauri/Cargo.toml` → `758 passed; 0 failed`（原 754 + 票3 新增 4） |
| 其他门禁 | `npx tsc --noEmit` 通过；`node scripts/check-px.mjs` → `✅ px 栅栏通过：1013 处（基线 1029）` |

## 四项验证

### ① 谁在哪跑 — 独立 webview 不共享主窗口 capability

**测试**：`票3_谁在哪跑_独立_webview_不共享主窗口_capability`

**断言**：
- 独立 webview 可在 mock runtime 下创建，`label() == "plugin-sandbox"`，且 `!= "main"` / `!= "overlay"`。
- `capabilities/default.json` 的 `windows` 仍为 `["main", "overlay"]`，不含 `plugin-sandbox`——主窗口 capability 的权限在本窗口不可达。
- `capabilities/plugin-sandbox.json` 的 `windows` 只含 `["plugin-sandbox"]`。

**原始输出**：
```
test plugin_sandbox::tests::票3_谁在哪跑_独立_webview_不共享主窗口_capability ... ok
```

**结论**：独立 webview 是独立信任域，不共享主窗口 capability 面（D2 / D7「谁在哪跑」成立）。

### ② CSP 生效 — 外链 / eval 被拒

**测试**：`票3_csp_生效_外链与_eval_被拒`

**断言**：
- `script-src` 恰为 `'self'`，不含 `unsafe-eval` / `unsafe-inline` / `http:` / `https:` / `*`。
- CSP 含 `default-src 'self'`、`object-src 'none'`、`base-uri 'none'`。
- 注入脚本（`initialization_script`）以 `<meta http-equiv="Content-Security-Policy">` 承载该 CSP，只注入独立 webview。
- 主窗口 CSP 逐字节不变：`tauri.conf.json` 的 `app.security.csp` 仍为 `null`（#2524 范围不动）。

**原始输出**：
```
test plugin_sandbox::tests::票3_csp_生效_外链与_eval_被拒 ... ok
```

**结论**：独立 webview 的严格 CSP 生效（外链脚本 / `eval` 被拒），主窗口 CSP 不变（D3 / D7「CSP 生效」成立）。

### ③ 权限默认拒 — 未授予时能力不可用

**测试**：`票3_权限默认拒_未授予即不可用`

**断言**：
- 七项权限面（`PERMISSION_SURFACE`）逐项：未授予时 `is_granted` 为 `false`、`authorize` 为 `false`。
- 授予 `document-read-selection` 后 `authorize` 为 `true`。
- 范围型权限（`file-read-grant` / `network-fetch`）缺范围时授予被硬拒，`is_granted` 仍为 `false`。

**原始输出**：
```
test plugin_sandbox::tests::票3_权限默认拒_未授予即不可用 ... ok
```

**结论**：deny-by-default 成立——未授予即不可用，范围型权限不允许「授予但无边界」（D4 / D7「权限默认拒」成立）。

### ④ 永不开放项不可达 — keyring / raw-ipc / fs-arbitrary / shell

**测试**：`票3_永不开放四项不可达_无授予入口`

**断言**：
- `NEVER_OPEN` 四项逐项：`grantable` 恒为 `false`（无授予入口）、`grant` 硬拒、`is_granted` 为 `false`、`authorize` 为 `false`。
- `capabilities/plugin-sandbox.json` 的 `permissions` 数组不含四项中任一。
- `permissions/plugin-sandbox.toml` 的权限标识符清单不含四项中任一。

**原始输出**：
```
test plugin_sandbox::tests::票3_永不开放四项不可达_无授予入口 ... ok
```

**结论**：永不开放四项永久不可申请——无授予路径 + 默认拒绝（D5 / D7「永不开放项不可达」成立）。

## 原型默认关闭不回归

- 票1 既有测试 `缺省关闭_开关开才启用`、`配置键与默认值形状可被补丁边界接受` 仍在全量 `758 passed` 内。
- `capabilities/default.json` 的 `windows` 仍为 `["main", "overlay"]`，主窗口 capability 未改。
- `tauri.conf.json` 的 `app.security.csp` 仍为 `null`，主窗口 CSP 未改。
- 新增测试仅在 `#[cfg(test)]` 内，不改生产路径行为。

## 原型非生产声明

本 change 交付的是**可丢弃的无 IO 原型**，用于验证 ADR 0013 的核心裁定「插件代码运行在不共享主窗口 capability 的独立信任域」。原型**不是生产级沙箱**（生产级 = 独立子进程或 WASM）；动作配方（优先级 12）、通用 DSL、生产级子进程 / WASM 均不在本原型内。原型默认关闭、可切换，`capabilities/plugin-sandbox.json` 可整体删除即回滚。

## 已知边界

- `meta` 型 CSP 只对文档加载后的脚本生效，不覆盖 `initialization_script` 自身（design.md Open Questions 已记录）。
- 票3 测试用 `tauri::test` 的 mock runtime 验证窗口创建与权限注册表；真实 WKWebView 的 CSP 执行需真机确认（本原型默认关闭，无 UI 影响）。
- 2 项占位权限（`document-placeholder-todo-1/2`）显式标「待补」，待优先级 12 真实样本补。
