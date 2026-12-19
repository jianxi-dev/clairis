## MODIFIED Requirements

### Requirement: AE-4 确认密度

配置项 `aiConfirmDensity` SHALL 支持 `always` / `session-silent` / `never`，默认 `session-silent`。`always` SHALL 在执行写操作前给出确认；`session-silent` 与 `never` SHALL 直接执行并以撤销条兜底。本条 SHALL 只适用于配置 / 视图改写；文档 Pending Suggestion 的建议卡 SHALL 始终显式接受或拒绝，SHALL NOT 被 `session-silent` / `never` 静默跳过。

#### Scenario: 默认档不拦截

- **WHEN** 配置为默认的 `session-silent` 且用户提交一条改配置指令
- **THEN** 改动 SHALL 直接生效并出现撤销条，SHALL NOT 弹确认卡

#### Scenario: 文档建议不被静默档跳过

- **WHEN** `aiConfirmDensity` 为 `always` / `session-silent` / `never` 任一档，模型产出文档修改建议
- **THEN** 建议卡 SHALL 显示并等待用户显式接受或拒绝，SHALL NOT 被静默档自动接受

## ADDED Requirements

### Requirement: 右侧 Agent 边栏会话模型

右侧 Agent 边栏 SHALL 为 Agent 的唯一持久宿主（`agentSidebarOpen + activeSessionId`）：SHALL 支持同栏多会话 / 任务并存与切换（各自独立消息、上下文快照、证据、建议，不隐式共享）；SHALL 显示上下文 chips（当前文档 / 选区 / 附加浏览器页签；无数据源时隐藏数据源 chip）；SHALL 承载对话流、阶段 / 工具进度与取消、引用 chip、Pending Suggestion / 确认卡、历史与会话恢复；会话 SHALL 持久化到 `user-state/sessions/<sessionId>.json`。`AiBubble` 小窗、分栏树 AI leaf（`AiDockedPane`）与状态栏星芒入口 SHALL NOT 存在。`⌘⇧A` 与窗格最右「右边栏」图标 SHALL 切换右侧 Agent 边栏开合。Esc 关闭顺序 SHALL 为：快捷键总览 → 确认卡 → `⌘K` 浮层 → 右侧栏收起（保留会话）→ 全屏 → 沉浸。发送指令 SHALL 在发送瞬间冻结上下文快照（`panelId + tabId`、`activeTabId`、`path`、`baseRevision`、选区 / `beforeText`、可选 `sourceId` / `docKey`），后续读文档与建议回写 SHALL 按该 `panelId + tabId` 路由到发起格 EditorView，SHALL NOT 使用全局最近聚焦格。`⌘K` 结果 SHALL 可「在右侧继续」升级为侧栏会话。旧对话 / 快照 / 撤销状态 SHALL 迁入会话结构，不丢历史。

#### Scenario: 右栏唯一入口与旧形态移除

- **WHEN** 打开应用页面并进入工作区
- **THEN** `[data-ai-bubble]` 数 SHALL 为 0、`[data-ai-docked]` 数 SHALL 为 0、`[data-ai-entry]` 数 SHALL 为 0；窗格最右「右边栏」图标数 SHALL 为 1；按 `⌘⇧A` 或点击图标 SHALL 切换右侧 Agent 边栏开合

#### Scenario: 多会话切换互不串上下文

- **WHEN** 会话 A 有 2 条消息，用户新建会话 B 并再切回 A
- **THEN** 会话 A 消息数 SHALL 保持 2，会话 B 初始消息数 SHALL 为 0，两会话上下文快照互不共享

#### Scenario: 上下文 chips 显示与更新

- **WHEN** 用户打开一份文档并选中文本
- **THEN** 右侧栏 SHALL 显示「当前文档」与「选区」chip 各 ≥ 1；切换文档后当前文档 chip 文本 SHALL 更新为新标题

#### Scenario: 会话持久化与恢复

- **WHEN** 发送消息后重启应用（保留 `user-state/`）
- **THEN** 会话 SHALL 从 `user-state/sessions/<sessionId>.json` 恢复，消息数 SHALL ≥ 1

#### Scenario: Esc 层级关闭顺序

- **WHEN** 同时存在确认卡、`⌘K` 浮层、打开的右侧栏与全屏时连续按 Esc
- **THEN** 关闭序列 SHALL 为：确认卡 → `⌘K` 浮层 → 右侧栏收起（保留会话）→ 退出全屏 → 退出沉浸

#### Scenario: 快照冻结与 panelId+tabId 路由

- **WHEN** 在双 pane 布局的 A 格发送指令后聚焦 B 格
- **THEN** 会话快照的 `panelId` / `tabId` SHALL 保持 A 格发起时的值，后续建议应用 SHALL 只写回 A 格（B 格文本变化数 = 0）

#### Scenario: ⌘K 在右侧继续

- **WHEN** 用户在 `⌘K` 浮层执行一条指令后在结果上点「在右侧继续」
- **THEN** 右侧 Agent 边栏 SHALL 打开并带入该次对话（消息数 ≥ 1），浮层 SHALL 关闭
