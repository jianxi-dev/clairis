# 任务 — plugin-sandbox-prototype

> 1 任务 = 1 票；票标题前缀 `[change=plugin-sandbox-prototype/N]`。
> 3 个顶层任务按垂直切片与依赖顺序：1 独立 webview 脚手架 + 严格 CSP（地基）→ 2 最小权限面 capability + deny-by-default + 永不开放项拒绝验证（依赖 1）→ 3 原型验证报告 / 测试（依赖 1、2）。
> 票级「数据面」= 该票各子项声明的并集；全 change 三票并集覆盖 design.md「## 数据面」六栏（规格 / 存储 / 校验 / 桥接 / 消费 / 回滚）。
> 触及权限面 / capability / 白名单，数据面落点见 design.md「## 数据面」；票级第 8 字段按落点声明。
> **原型非生产**：三票都落在 `src-tauri/` 可切换、默认关闭的独立 webview 路径；不写主窗口、不改主规格、不放开永不开放项。
>
> 票清单（标题 + 依赖 + 数据面）：
> 1. `[change=plugin-sandbox-prototype/1] 独立 webview 脚手架 + 严格 CSP（无 IO 原型地基）` — 依赖：无 — 数据面：规格,桥接,回滚
> 2. `[change=plugin-sandbox-prototype/2] 最小权限面 capability + deny-by-default + 永不开放项拒绝` — 依赖：1 — 数据面：存储,校验
> 3. `[change=plugin-sandbox-prototype/3] 原型验证报告 / 测试（隔离 / CSP / 默认拒 / 永不开放不可达）` — 依赖：1、2 — 数据面：消费

## 1. 独立 webview 脚手架 + 严格 CSP（无 IO 原型地基）
- [ ] 1 独立 webview 脚手架 + 严格 CSP（无 IO 原型地基）
  - **Blocked by**: 无（地基）

  - 1.1 独立 webview 脚手架：`src-tauri/src/` 新增可切换、默认关闭的独立 webview 创建路径（窗口标识 `plugin-sandbox`），复用既有 `WebviewWindowBuilder` 模式（参考 `lib.rs` 的 `overlay` 创建）；**不加入** `src-tauri/capabilities/default.json` 的 `windows`；不共享主窗口 IPC 面。
  - 模块：`src-tauri/src/`（新增独立 webview 模块）、`src-tauri/src/lib.rs`（可切换创建，默认关闭）
  - AC：原型开关启用时出现独立 webview 窗口；该窗口不在主窗口 capability 面内（主窗口 capability 的权限在独立 webview 不可达）；开关关闭时无独立 webview，主窗口行为逐字节不变；既有测试不回归。
  - **数据面**: 桥接

  - 1.2 严格 CSP（原型专用）：为独立 webview 配置严格 CSP（`script-src 'self'`、无外链、无 `eval` 类），**不改主窗口 CSP**；若 Tauri 2 应用级 CSP 无法按窗口区分，用独立 webview 的 `initialization_script` / 原型专用配置承载，并在 design Open Questions 记录。
  - 模块：`src-tauri/src/`（原型 CSP 配置）、`src-tauri/tauri.conf.json`（仅当可按窗口区分时；否则不动）
  - AC：独立 webview 的 CSP 可观测（外链脚本 / `eval` 被拒）；主窗口 CSP 与 asset protocol 逐字节不变（#2524 范围不动）。
  - **数据面**: 规格

  - 1.3 原型非生产声明与回退：原型默认关闭、可切换；spec / design 明确「原型非生产」；capability 文件可删除、开关关闭即回现状。
  - 模块：`src-tauri/capabilities/plugin-sandbox.json`（新增，可删）、`openspec/changes/plugin-sandbox-prototype/specs/plugin-sandbox/spec.md`
  - AC：开关关闭后无独立 webview、主窗口 capability 不变；删除 `plugin-sandbox.json` 后无残留引用；spec 含「原型非生产」声明。
  - **数据面**: 回滚

## 2. 最小权限面 capability + deny-by-default + 永不开放项拒绝
- [ ] 2 最小权限面 capability + deny-by-default + 永不开放项拒绝
  - **Blocked by**: 1（独立 webview 提供权限面落点）

  - 2.1 最小权限面 capability：新增 `src-tauri/capabilities/plugin-sandbox.json`，`windows: ["plugin-sandbox"]`，权限为七项示例子集（`document.read.selection` / `document.proposeEdit` / `file.*.grant` / `network.fetch`（精确 origin）/ `clipboard.write` + 2 项占位标「待补」）；**不写入** `default.json`。
  - 模块：`src-tauri/capabilities/plugin-sandbox.json`（新增）
  - AC：`plugin-sandbox.json` 的 `windows` 只含 `plugin-sandbox`；权限项为七项示例子集（2 项占位显式标「待补」）；`default.json` 的 `windows` 仍为 `["main", "overlay"]` 不变。
  - **数据面**: 存储

  - 2.2 deny-by-default + 永不开放项拒绝：原型权限注册表实现「按需授予 + 默认全拒」；`keyring` / 原始 IPC / 任意 FS / `shell` **无授予路径**（硬拒）；权限未授予时对应能力不可用。
  - 模块：`src-tauri/src/`（原型权限注册表 / 校验）
  - AC：未授予时能力不可用（默认拒）；`keyring` / 原始 IPC / 任意 FS / `shell` 请求被硬拒且无授予入口；`file.*.grant` 仅精确路径、`network.fetch` 仅精确 origin。
  - **数据面**: 校验

## 3. 原型验证报告 / 测试（隔离 / CSP / 默认拒 / 永不开放不可达）
- [ ] 3 原型验证报告 / 测试（隔离 / CSP / 默认拒 / 永不开放不可达）
  - **Blocked by**: 1, 2（独立 webview + 权限面）

  - 3.1 隔离 / CSP / 默认拒 / 永不开放验证测试：新增原型验证测试，覆盖「谁在哪跑（独立 webview 不共享主窗口 capability）/ CSP 生效（外链、eval 被拒）/ 权限默认拒 / 永不开放项不可达」；证据落 `.artifacts/<票号>/` 或 change 内报告。
  - 模块：`src-tauri/src/`（验证测试）、`openspec/changes/plugin-sandbox-prototype/`（验证报告）
  - AC：测试覆盖四项验证且全绿；报告含「谁在哪跑 / CSP 生效 / 权限默认拒 / 永不开放不可达」的原始输出；原型默认关闭时既有测试不回归。
  - **数据面**: 消费
