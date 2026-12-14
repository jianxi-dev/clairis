## Why

ADR 0013（`docs/architecture/decisions/0013-plugin-sandbox-and-action-recipes.md`，accepted）裁定：**沙箱 = 独立信任域，不是现有 capability 体系的「档位」**；无 IO 原型 = 独立 Tauri webview（不加入主窗口 capability）+ 严格 CSP；生产级 = 独立子进程或 WASM。交接文件 §4 把「沙箱原型」排在**优先级 13（ADR 之后）**，且 ADR §4 明确「沙箱落地前，任何代码执行形态（含动作配方）不得开工」——优先级 12 的动作配方因此阻塞，本原型是其前置。

现状实测（`src-tauri/tauri.conf.json`）：`csp` 仍为 `null`、`assetProtocol.scope` 仍为 `["**"]`；主窗口 capability（`src-tauri/capabilities/default.json`）覆盖 `main` 与 `overlay` 两个窗口。也就是说，沙箱原型要验证的「独立信任域」在标月**还没有任何落点**：既没有第二个 webview 宿主，也没有与主窗口分离的 capability 面，CSP 也未收紧。

本 change 交付优先级 13 的**无 IO 原型**：一条可切换、不破坏主窗口现有能力与既有测试的独立 webview 路径，用可运行原型 + 隔离/权限拒绝验证，证明「插件代码运行在不共享主窗口 capability 的独立信任域」成立。

> **原型非生产声明**：本 change 交付的是**可丢弃的无 IO 原型**（`prototype` 技能精神），不是生产级沙箱。生产级形态（独立子进程或 WASM）不在本 change 范围。原型以 change 记录设计与验证结果，落在 `src-tauri/` 可切换的独立 webview 路径；它**不放开**任何当前已开放形态的代码执行（ADR 0013 §5：config/registry/skill/theme 仍不引入用户代码执行）。

## What Changes

- **独立 webview 宿主（无 IO 原型）**：在 `src-tauri/src/` 新增一条**可切换**的独立 webview 创建路径（默认关闭，仅原型验证时启用），窗口标识与 `main` / `overlay` 并列但**不加入主窗口 capability**；不共享主窗口 IPC 面。
- **严格 CSP（原型专用）**：为独立 webview 配置严格 CSP（`script-src 'self'`、无外链、无 `eval` 类），与主窗口 CSP 解耦；**不改主窗口 CSP**（主窗口 CSP 收紧是 OPEN 票 #2524 的范围，本原型不重复做、不阻塞于它）。
- **最小权限面（七项示例，deny-by-default）**：原型定义插件可申请的权限面——`document.read.selection` / `document.proposeEdit` / `file.*.grant` / `network.fetch`（精确 origin）/ `clipboard.write` + 2 项占位（按真实样本补，本 change 显式标「待补」）。权限**按需授予 + 默认全拒**。
- **永不开放清单的拒绝验证**：原型须可验证 `keyring` / 原始 IPC / 任意 FS / `shell` **不可达**（默认拒绝且无授予路径）。
- **无 IO 语义**：原型插件代码**无文件 / 网络 / 剪贴板 IO 的默认拒绝**；原型不执行任何真实用户数据。
- **原型验证报告 / 测试**：产出「谁在哪跑、CSP 生效、权限默认拒、永不开放项不可达」的验证证据（测试 + 报告），落在 change 内。

## Capabilities

### New Capabilities

- `plugin-sandbox`：插件沙箱原型（无 IO）——独立信任域的独立 webview 宿主、严格 CSP、最小权限面七项、deny-by-default、永不开放清单拒绝验证、无 IO 语义、原型非生产声明。

### Modified Capabilities

- 无。本 change 不改 `openspec/specs/` 既有 capability 的 requirement（`extensions` 的零执行边界不变；主窗口 capability 行为不变）。原型约束以新建 `plugin-sandbox` 域的 spec 记录。

## Impact

- 规格：新建 `openspec/changes/plugin-sandbox-prototype/specs/plugin-sandbox/spec.md`（delta：独立 webview / 严格 CSP / 最小权限面 / deny-by-default / 永不开放 / 无 IO / 原型非生产）。
- 代码（**本 change 只出设计和原型脚手架规划，不写实现**）：设计落在 `design.md`；实现归后续 G1 票，路径为 `src-tauri/src/`（新增独立 webview 模块 + capability 文件 + 原型验证测试），可切换、默认关闭。
- 数据面：本 change 触及「权限面 / 白名单 / capability」等数据面信号词，按 `docs/agents/data-surface.md` 在 `design.md` 写「## 数据面」六栏表（见该文件）。
- 无破坏性 schema 变更；无新增外部依赖；无数据库迁移；不改主窗口现有能力与既有测试。
- 用户可见改动：无（原型默认关闭，`no-ui-impact`）；原型验证时可在开发机看到独立 webview 窗口。
- **明确不做**：动作配方（优先级 12，需真实样本）；通用 DSL；生产级子进程 / WASM；任何真实用户数据执行；放开任何「永不开放」权限；改主窗口 CSP / asset protocol（#2524 范围）。

## Non-Goals

- 不做动作配方（优先级 12）——本原型是其前置，但不实现配方。
- 不做通用 DSL（变量 + 条件即是语言，ADR 0013 已否决）。
- 不做生产级沙箱（独立子进程 / WASM）——原型只做无 IO webview 形态。
- 不执行任何真实用户数据；不开放文件 / 网络 / 剪贴板 IO 的默认允许。
- 不放开 `keyring` / 原始 IPC / 任意 FS / `shell`。
- 不改主窗口 CSP / asset protocol（OPEN 票 #2524 的范围），不重复做安全前置。
- 不改 `openspec/specs/` 主规格（本 change 只出 delta，归档时才 sync）。

## Risks

- **原型与主窗口隔离不成立** → 独立 webview 不加入主窗口 capability；capability 文件按窗口标识隔离；验证「主窗口 capability 面在独立 webview 不可达」。
- **CSP 原型与主窗口耦合** → 原型 CSP 只作用于独立 webview，主窗口 CSP 不动；验证 CSP 差异可观测。
- **权限面被误当生产** → spec 与 design 明确「原型非生产」；权限面 2 项占位显式标「待补」，待真实样本（优先级 12）补。
- **「永不开放」项被误放开** → 原型须给出拒绝验证（无授予路径 + 默认拒绝测试）。
- **原型破坏主窗口** → 独立路径默认关闭、可切换；既有测试与主窗口能力不回归。
- **回退**：原型开关关闭即回到现状（无独立 webview、主窗口 capability 不变）；capability 文件可删除；无数据迁移。
