---
title: "插件沙箱独立信任域与 JSON 声明式动作配方"
type: adr
status: accepted
last_updated: 2026-12-13
---

# ADR 0013 — 插件沙箱独立信任域与 JSON 声明式动作配方

- **Status**: accepted
- **Date**: 2026-12-13
- **Implemented by**: change `plugin-baseline`（子票 #2525，优先级 0 安全前置）

## Context

标月的插件体系当前是**零执行、声明式**的扩展包 + 数据面投影（主方案 §七.1 零执行铁律）：任何插件形态（config/registry/skill/theme）不引入用户代码执行。但交接评审（`docs/design/plugin-management-and-migration-plan-handover.md` §2.5 / §3）用仓库实际核查发现两处前置缺口：

1. **沙箱前置安全未满足**：CSP 为 `null`、asset protocol 范围 `**`（`src-tauri/tauri.conf.json:29`）。任何代码执行形态（即使只是动作配方）之前必须先收紧网络、协议与路径边界。
2. **代码执行形态被误设为「三档渐进」**：原设想的通用 DSL（变量 + 条件）实质是语言，会形成第二套运行时，与「零执行、声明式」前提冲突。

同时，未来「声明式 + 数据面投影覆盖不了的真实场景」需要一条受控路径，而不是把零执行铁律永久锁死。本 ADR 在优先级 0 先于任何代码执行形态落地，把「沙箱」与「动作配方」的边界一次裁定清楚。

## Decision

### 1. 沙箱 = 独立信任域，不是现有体系的「档位」

沙箱不是在主窗口 capability 体系里加一档，而是一个**独立信任域**：插件代码运行在与主窗口隔离的宿主里，不共享主窗口的 capability 面。

- **Worker 不是安全边界**——不能把插件放进 Web Worker 就宣称隔离。
- **无 IO 原型**：独立 Tauri webview（**不加入主窗口 capability**）+ 严格 CSP。
- **生产级**：独立子进程或 WASM。

### 2. 最小权限面（七项示例）

插件按需申请，宿主逐项授予，默认全拒：

| 权限 | 含义 |
|---|---|
| `document.read.selection` | 读取当前选区 |
| `document.proposeEdit` | 产出建议补丁（不直接落盘） |
| `file.*.grant` | 按 grant 访问文件 |
| `network.fetch` | 仅精确 origin |
| `clipboard.write` | 写剪贴板 |
| （其余两项按真实样本补齐） | — |

**永不开放**：keyring、原始 IPC、任意 FS、shell。

### 3. 代码执行 = JSON 声明式动作配方（不做通用 DSL）

代码执行形态固定为 **JSON 声明式动作配方**：

- **固定变量** + **枚举操作符**（`trim` / `upper` / `replace` / `prefix` …）。
- **条件为受控对象**，不是可执行表达式。
- **禁循环 / 递归 / IO / 网络**。
- **正则限线性时间**。
- **输出只能是建议补丁**（`document.proposeEdit` 的产物），不直接改文档。

不做通用 DSL：变量 + 条件即语言，会成第二套运行时。

### 4. 节奏

- **动作配方**：优先级 12，**有真实用户样本才做**。
- **沙箱原型**：优先级 13，**在本条 ADR 之后**。
- **零执行铁律**（主方案 §七.1）改为「**限定于当前已开放形态**」。

### 5. 与现有零执行铁律的关系

本条 ADR **不放开**当前声明式形态的代码执行：config/registry/skill/theme 仍不引入用户代码执行。本条只为未来「声明式 + 配方覆盖不了的真实场景」预留一条**受控路径**（独立信任域 + 最小权限面 + 建议补丁），并把它的前置安全（CSP / asset protocol 收紧）与边界（禁循环/递归/IO/网络）先裁定清楚。

## Consequences

- 沙箱落地前，任何代码执行形态（含动作配方）**不得开工**；CSP / asset protocol 边界收紧是优先级 0 的独立安全前置。
- 插件若需代码执行，必须走独立信任域（独立 webview / 子进程 / WASM），不共享主窗口 capability。
- 权限面收敛到七项示例，keyring / 原始 IPC / 任意 FS / shell 永久不可申请。
- 动作配方是**建议补丁**生产者，不直接改文档；文档真相仍由宿主与用户确认流程掌握。
- 通用 DSL 被否决，不再作为路线；未来若出现真实样本，也只按枚举操作符扩展，不引入变量 + 条件的表达力。
- 零执行铁律的措辞由「任何插件形态不引入代码执行」调整为「限定于当前已开放形态」，为受控路径留出位置；当前已开放形态的边界不变。

## 关联

- 前置 ADR：[0005](./0005-api-key-os-keyring.md)（密钥只存 OS keyring，本条「永不开放 keyring」与其一致）。
- 变更设计：`openspec/changes/plugin-baseline/design.md` D5。
- 交接裁定：`docs/design/plugin-management-and-migration-plan-handover.md` §2.5 / §3 / §4（优先级 0 / 12 / 13）。
- 主方案：`docs/design/plugin-management-and-migration-plan.md` §七.1 零执行铁律。
