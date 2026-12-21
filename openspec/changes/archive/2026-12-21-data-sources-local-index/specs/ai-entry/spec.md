## MODIFIED Requirements

### Requirement: 右侧 Agent 边栏会话模型

右侧 Agent 边栏 SHALL 为 Agent 的唯一持久宿主（`agentSidebarOpen + activeSessionId`）：SHALL 支持同栏多会话 / 任务并存与切换（各自独立消息、上下文快照、证据、建议，不隐式共享）；SHALL 显示上下文 chips（当前文档 / 选区 / 附加浏览器页签 / 数据源；**有数据源时数据源 chip SHALL 显示当前源名或「全部数据源」，无数据源时 SHALL 隐藏**）；SHALL 承载对话流、阶段 / 工具进度与取消、引用 chip、Pending Suggestion / 确认卡、历史与会话恢复；会话 SHALL 持久化到 `user-state/sessions/<sessionId>.json`。`AiBubble` 小窗、分栏树 AI leaf（`AiDockedPane`）与状态栏星芒入口 SHALL NOT 存在。`⌘⇧A` 与窗格最右「右边栏」图标 SHALL 切换右侧 Agent 边栏开合。Esc 关闭顺序 SHALL 为：快捷键总览 → 确认卡 → `⌘K` 浮层 → 右侧栏收起（保留会话）→ 全屏 → 沉浸。发送指令 SHALL 在发送瞬间冻结上下文快照（`panelId + tabId`、`activeTabId`、`path`、`baseRevision`、选区 / `beforeText`、可选 `sourceId` / `docKey`）；**当前文档属于已注册数据源时，快照 `sourceId` SHALL 为真实源 id、`docKey` SHALL 为 `"<source_id>:<normalized_rel_path>"`；临时句柄文档的 `sourceId` SHALL 为 `local-doc` 占位、句柄 id SHALL 仅留在 `documentHandle.id`，SHALL NOT 写入 `sourceId`**。后续读文档与建议回写 SHALL 按该 `panelId + tabId` 路由到发起格 EditorView，SHALL NOT 使用全局最近聚焦格。`⌘K` 结果 SHALL 可「在右侧继续」升级为侧栏会话。旧对话 / 快照 / 撤销状态 SHALL 迁入会话结构，不丢历史。

#### Scenario: 右栏唯一入口与旧形态移除

- **WHEN** 打开应用页面并进入工作区
- **THEN** `[data-ai-bubble]` 数 SHALL 为 0、`[data-ai-docked]` 数 SHALL 为 0、`[data-ai-entry]` 数 SHALL 为 0；窗格最右「右边栏」图标数 SHALL 为 1；按 `⌘⇧A` 或点击图标 SHALL 切换右侧 Agent 边栏开合

#### Scenario: 多会话切换互不串上下文

- **WHEN** 会话 A 有 2 条消息，用户新建会话 B 并再切回 A
- **THEN** 会话 A 消息数 SHALL 保持 2，会话 B 初始消息数 SHALL 为 0，两会话上下文快照互不共享

#### Scenario: 上下文 chips 显示与更新

- **WHEN** 用户打开一份文档并选中文本
- **THEN** 右侧栏 SHALL 显示「当前文档」与「选区」chip 各 ≥ 1；切换文档后当前文档 chip 文本 SHALL 更新为新标题

#### Scenario: 数据源 chip 显隐

- **WHEN** 存在当前数据源
- **THEN** 右侧栏 SHALL 显示数据源 chip（当前源名或「全部数据源」）；无数据源时该 chip 节点数 SHALL 为 0

#### Scenario: 快照 sourceId 语义

- **WHEN** 当前文档属于已注册数据源时发送指令
- **THEN** 快照 `sourceId` SHALL 为真实源 id，`docKey` SHALL 为 `"<source_id>:<rel_path>"`；临时句柄文档的快照 `sourceId` SHALL 为 `local-doc`，句柄 id SHALL 仅出现在 `documentHandle.id`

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

## ADDED Requirements

### Requirement: 工作区问答与引用定位

在所选数据源作用域内提问时，Agent SHALL 调用 `source_list` / `workspace_search` / `table_query`（或 `doc_read_units` 源模式）获取证据，并以 `[[ev:ID]]` 引用；回答引用 chip SHALL 可点击，点击后 SHALL 经 `document_open_view(sourceId, relPath)` 打开源文档并定位到 `sourceRef.locator`（Markdown 标题 / DOCX `blockKey` / XLSX `sheet+range` / DRAWIO 页）；未知锚点 SHALL 降级到文档顶部并显示提示。全程 SHALL 遵守单源隔离与显式全源（仅「全部数据源」或显式 `sourceIds` ≤8 才跨源）。

#### Scenario: 源内问答引用定位

- **WHEN** 用户在当前源作用域提问并点击引用 chip
- **THEN** 系统 SHALL 打开对应源文档并定位到 locator；未知锚点时 SHALL 打开顶部且提示出现数 = 1

#### Scenario: 单源隔离

- **WHEN** 当前作用域为单一数据源
- **THEN** 引用 chip 的 `sourceId` SHALL 均为该源，SHALL NOT 出现其他源文档

#### Scenario: 显式全源

- **WHEN** 用户显式选「全部数据源」后提问
- **THEN** 结果 SHALL 跨源且每条带 sourceId / sourceName，引用 chip 按源可辨
