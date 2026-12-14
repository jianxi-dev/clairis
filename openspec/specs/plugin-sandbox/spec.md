# plugin-sandbox Specification

## Purpose
TBD - created by archiving change plugin-sandbox-prototype. Update Purpose after archive.
## Requirements
### Requirement: 插件沙箱无 IO 原型（独立信任域）

系统 SHALL 提供插件沙箱的**无 IO 原型**：一个独立 Tauri webview 宿主，运行插件验证代码，**不共享主窗口 capability 面**。该原型 SHALL 是**可丢弃的无 IO 原型**，SHALL NOT 是生产级沙箱（生产级 = 独立子进程或 WASM，见 ADR 0013）。原型 SHALL 默认关闭、可切换，SHALL NOT 改变主窗口既有能力与既有测试行为。

#### Scenario: 原型启用出现独立 webview

- **WHEN** 原型开关启用
- **THEN** 系统 SHALL 出现一个独立 webview 窗口，其窗口标识与 `main` / `overlay` 并列但不在主窗口 capability 的 `windows` 列表内

#### Scenario: 原型默认关闭不影响主窗口

- **WHEN** 原型开关关闭（默认）
- **THEN** 系统 SHALL NOT 创建独立 webview，主窗口 capability 与行为 SHALL 逐字节不变，既有测试 SHALL 不回归

### Requirement: 独立 webview 严格 CSP

独立 webview SHALL 配置严格 CSP（`script-src 'self'`、无外链、无 `eval` 类），且该 CSP SHALL 只作用于独立 webview，SHALL NOT 改变主窗口 CSP。主窗口 CSP / asset protocol 的收紧 SHALL 属既有安全前置（#2524），不在本原型范围。

#### Scenario: 独立 webview 拒绝外链与 eval

- **WHEN** 独立 webview 加载验证页面并尝试执行外链脚本或 `eval`
- **THEN** 独立 webview 的 CSP SHALL 拒绝该执行

#### Scenario: 主窗口 CSP 不变

- **WHEN** 原型启用或关闭
- **THEN** 主窗口 CSP 与 asset protocol 配置 SHALL 保持不变

#### Scenario: 原型 CSP 的承载方式

- **WHEN** Tauri 2 应用级 CSP（`tauri.conf.json` 的 `app.security.csp`）无法按窗口区分
- **THEN** 原型 SHALL 用独立 webview 的 `initialization_script` 注入严格 CSP 的 `<meta http-equiv="Content-Security-Policy">` 承载，且 SHALL NOT 改动 `tauri.conf.json` 的应用级 CSP（主窗口 CSP 收紧属 #2524）

### Requirement: 原型开关与回滚

原型 SHALL 由配置开关 `pluginSandboxEnabled` 控制，缺省关闭。开关关闭时系统 SHALL NOT 创建独立 webview，主窗口 capability SHALL 不变；`src-tauri/capabilities/plugin-sandbox.json` SHALL 可整体删除且删除后 SHALL NOT 残留任何引用。

#### Scenario: 开关默认关闭

- **WHEN** 配置中 `pluginSandboxEnabled` 缺省或为 `false`
- **THEN** 系统 SHALL NOT 创建标识为 `plugin-sandbox` 的窗口，主窗口行为 SHALL 与原型落地前一致

#### Scenario: 删除 capability 文件无残留

- **WHEN** 删除 `src-tauri/capabilities/plugin-sandbox.json`
- **THEN** 代码与配置中 SHALL NOT 存在指向该文件的引用，主窗口 capability 与既有测试 SHALL 不回归

### Requirement: 最小权限面与 deny-by-default

原型 SHALL 定义插件最小权限面（七项示例）：`document.read.selection` / `document.proposeEdit` / `file.*.grant` / `network.fetch`（精确 origin）/ `clipboard.write` + 2 项占位（待真实样本补，本原型显式标「待补」）。权限 SHALL 按需授予、**默认全拒**：未授予时对应能力 SHALL 不可用。`file.*.grant` SHALL 仅精确路径，`network.fetch` SHALL 仅精确 origin。

#### Scenario: 未授予即拒

- **WHEN** 插件验证代码请求一项未授予的权限
- **THEN** 该请求 SHALL 被拒绝，对应能力 SHALL NOT 可用

#### Scenario: 精确路径与精确 origin

- **WHEN** 插件验证代码使用 `file.*.grant` 或 `network.fetch`
- **THEN** 访问 SHALL 限于授予的精确路径 / 精确 origin，SHALL NOT 扩大到任意路径 / 任意 origin

#### Scenario: 占位权限显式标注

- **WHEN** 查看原型权限面
- **THEN** 2 项占位权限 SHALL 显式标「待补」，SHALL NOT 静默省略

### Requirement: 永不开放清单不可达

`keyring` / 原始 IPC / 任意 FS / `shell` SHALL **永久不可申请**。原型 SHALL 提供拒绝验证：这些项 SHALL 无授予路径（权限注册表中不存在或存在但被硬拒），且默认拒绝。

#### Scenario: 永不开放项被硬拒

- **WHEN** 插件验证代码请求 `keyring` / 原始 IPC / 任意 FS / `shell` 中任一项
- **THEN** 该请求 SHALL 被硬拒，且权限注册表 SHALL NOT 提供授予入口

### Requirement: 无 IO 语义

原型插件代码 SHALL 无文件 / 网络 / 剪贴板 IO 的默认允许（deny-by-default）。原型 SHALL NOT 执行任何真实用户数据；原型的插件代码 SHALL 仅为验证隔离与权限拒绝的最小样例。

#### Scenario: 无 IO 默认拒绝

- **WHEN** 原型插件验证代码尝试文件 / 网络 / 剪贴板 IO 而未获授权
- **THEN** 该 IO SHALL 被默认拒绝，SHALL NOT 产生真实副作用

### Requirement: 原型非生产声明

本域 SHALL 记录「原型非生产」约束：本 change 交付的是可丢弃的无 IO 原型，SHALL NOT 被视为生产级沙箱；动作配方（优先级 12）、通用 DSL、生产级子进程 / WASM 均 SHALL NOT 在本原型中实现。

#### Scenario: 原型边界

- **WHEN** 查看本域规格或原型代码
- **THEN** SHALL 明确标注原型非生产，且原型 SHALL NOT 包含动作配方、通用 DSL 或生产级子进程 / WASM 形态

