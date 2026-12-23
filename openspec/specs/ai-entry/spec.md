# ai-entry Specification

## Purpose
TBD - created by archiving change ai-entry-v1. Update Purpose after archive.
## Requirements
### Requirement: AE-1 ⌘K 浮层

`⌘K` SHALL 打开非模态底部浮层并聚焦输入；`Esc` 与点击外部 SHALL 关闭；空态 SHALL 给出提示与至少两个示例指令；提交后 SHALL 以纯文本展示结果，不出现字段名、JSON 或工具名。

#### Scenario: 打开与关闭

- **WHEN** 用户在任意界面按 `⌘K`，随后按 `Esc`
- **THEN** 浮层 SHALL 出现并聚焦输入，再 SHALL 关闭且不残留输入内容

#### Scenario: 空态

- **WHEN** 浮层打开且无对话
- **THEN** SHALL 显示一句提示与至少两个示例指令

### Requirement: AE-2 撤销与快照

AI 改动配置后 SHALL 出现 3 秒淡出的撤销条；点击撤销 SHALL 恢复到本轮之前的快照。快照面板 SHALL 列出最近 10 份并可恢复，恢复前 SHALL 保存当前状态。

#### Scenario: 一句话改主题后撤销

- **WHEN** 用户在浮层输入「换成深色主题」，随后点撤销
- **THEN** 主题 SHALL 回到改动前的值，快照列表 SHALL 多出本轮改动

### Requirement: AE-3 选区动作

编辑器存在非空选区时 SHALL 出现浮动胶囊（改写 / 翻译 / 润色）；执行后 SHALL 展示前后 diff；应用 SHALL 用结果替换选区且可撤销；取消 SHALL 保留原文。

#### Scenario: 取消无残留

- **WHEN** 用户触发「润色」后点取消
- **THEN** 选区文本 SHALL 逐字不变，胶囊与 diff SHALL 关闭

### Requirement: AE-4 确认密度

配置项 `aiConfirmDensity` SHALL 支持 `always` / `session-silent` / `never`，默认 `session-silent`。`always` SHALL 在执行写操作前给出确认；`session-silent` 与 `never` SHALL 直接执行并以撤销条兜底。本条 SHALL 只适用于配置 / 视图改写；文档 Pending Suggestion 的建议卡 SHALL 始终显式接受或拒绝，SHALL NOT 被 `session-silent` / `never` 静默跳过。

#### Scenario: 默认档不拦截

- **WHEN** 配置为默认的 `session-silent` 且用户提交一条改配置指令
- **THEN** 改动 SHALL 直接生效并出现撤销条，SHALL NOT 弹确认卡

#### Scenario: 文档建议不被静默档跳过

- **WHEN** `aiConfirmDensity` 为 `always` / `session-silent` / `never` 任一档，模型产出文档修改建议
- **THEN** 建议卡 SHALL 显示并等待用户显式接受或拒绝，SHALL NOT 被静默档自动接受

### Requirement: AE-5 人话错误

错误 SHALL 用用户能懂的话表述（例：字号范围、连接失败），SHALL NOT 出现字段名、错误码或工具名。

#### Scenario: 越界字号

- **WHEN** AI 返回字号越界的改动
- **THEN** 浮层 SHALL 显示「字号需要在 8–96 之间」这类说明，SHALL NOT 出现 `fontSize` 或 JSON

### Requirement: 右侧 Agent 边栏会话模型

右侧 Agent 边栏 SHALL 为 Agent 的唯一持久宿主（`agentSidebarOpen + activeSessionId`）：SHALL 支持同栏多会话 / 任务并存与切换（各自独立消息、上下文快照、证据、建议，不隐式共享）；SHALL 显示上下文 chips（当前文档 / 选区 / 附加浏览器页签 / 数据源；**有数据源时数据源 chip SHALL 显示当前源名或「全部数据源」，无数据源时 SHALL 隐藏**）；SHALL 承载对话流、阶段 / 工具进度与取消、引用 chip、Pending Suggestion / 确认卡、历史与会话恢复；会话 SHALL 持久化到 `user-state/sessions/<sessionId>.json`。`AiBubble` 小窗、分栏树 AI leaf（`AiDockedPane`）与状态栏星芒入口 SHALL NOT 存在。`⌘⇧A` 与窗格最右「右边栏」图标 SHALL 切换右侧 Agent 边栏开合。Esc 关闭顺序 SHALL 为：快捷键总览 → 确认卡 → `⌘K` 浮层 → 右侧栏收起（保留会话）→ 全屏 → 沉浸。发送指令 SHALL 在发送瞬间冻结上下文快照（`panelId + tabId`、`activeTabId`、`path`、`baseRevision`、选区 / `beforeText`、可选 `sourceId` / `docKey`）；**当前文档属于已注册数据源时，快照 `sourceId` SHALL 为真实源 id、`docKey` SHALL 为 `"<source_id>:<normalized_rel_path>"`；临时句柄文档的 `sourceId` SHALL 为 `local-doc` 占位、句柄 id SHALL 仅留在 `documentHandle.id`，SHALL NOT 写入 `sourceId`**。后续读文档与建议回写 SHALL 按该 `panelId + tabId` 路由到发起格 EditorView，SHALL NOT 使用全局最近聚焦格。`⌘K` 结果 SHALL 可「在右侧继续」升级为侧栏会话。旧对话 / 快照 / 撤销状态 SHALL 迁入会话结构，不丢历史。

右侧边栏输入框 SHALL 支持 `/` 唤起技能目录浮层（独立于编辑器斜杠菜单）：条目 SHALL 为已启用插件声明的技能（名称 / 描述 / 触发词 / 插件名徽标）；支持按名称 / 描述 / 触发词 / 插件名过滤；选择后 SHALL 进入带该技能上下文的回合（见插件技能调用条目）；无已启用插件技能时 SHALL NOT 出现浮层入口。技能目录 SHALL NOT 复用编辑器斜杠菜单组件状态，二者 SHALL 互不干扰。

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

#### Scenario: 输入框 / 唤起技能目录

- **WHEN** 存在已启用插件技能，用户在右侧边栏输入框键入 `/`
- **THEN** SHALL 弹出技能目录浮层，列出已启用插件技能（名称 / 描述 / 插件名徽标）；Esc SHALL 关闭浮层且不清空输入

#### Scenario: 无技能不出现浮层

- **WHEN** 无任何已启用插件声明技能，用户在右侧边栏输入框键入 `/`
- **THEN** SHALL NOT 出现技能目录浮层（输入保留为普通文本）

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

### Requirement: 附加浏览器页签与浏览器任务面板

右侧 Agent 边栏 SHALL 在上下文 chips 中区分「当前浏览器页签」与「已附加浏览器页签」：当前页签恒显示 1 条且不可移除，其它 browser 页签在未附加时不显示，用户 SHALL 可经 chips 控件显式附加 / 取消，已附加上限为 5，第 6 个 SHALL 显示满额提示 1 条且不改变已附加数；当前与已附加 chip 均带 `[data-agent-chip="browser-tab"]`，附加集合 SHALL 记入会话上下文快照 `attachedBrowserTabIds` 并随 `run_agent_turn` 传入，SHALL NOT 写入配置文件或索引。边栏 SHALL 提供浏览器任务面板 `[data-browser-task-panel]`：列出 `user-state/browser-tasks/` 中的任务（含状态与步骤数），可展开步骤日志（`steps` 元素 `{index, tool, action?, tabId?, mode?, url?, title?, status, elapsedMs}`），running 任务 SHALL 显示暂停按钮 `[data-browser-task-pause]` 与取消按钮 `[data-browser-task-cancel]`，paused 任务 SHALL 显示继续按钮 `[data-browser-task-resume]`，终态任务 SHALL NOT 显示暂停 / 继续按钮；SHALL NOT 提供自动重放按钮（重放按钮数 = 0）；无任务时 SHALL 显示空态文案；关闭面板后节点数 SHALL 为 0、无残留。

#### Scenario: 当前页签与附加页签 chips

- **WHEN** 打开 3 个 browser 页签与右侧 Agent 边栏，并附加其中 2 个其它页签
- **THEN** `[data-agent-chip="browser-tab"]` 数 SHALL 等于 1 + 已附加数（3 个）；当前页签 chip 不可移除；取消 2 个附加后 chip 数回到 1 且残留 chip 数 = 0

#### Scenario: 附加满额提示

- **WHEN** 已附加 5 个其它 browser 页签时尝试附加第 6 个
- **THEN** SHALL 显示满额提示 1 条，已附加数保持 5，chip 总数不变

#### Scenario: 浏览器任务面板与取消

- **WHEN** 浏览器任务在运行中并展开 `[data-browser-task-panel]`
- **THEN** 面板 SHALL 显示任务列表与步骤日志（`steps` 长度 ≤ 20），点击 `[data-browser-task-cancel]` 后任务状态变为 `cancelled`、后续工具调用次数 = 0

#### Scenario: 暂停与继续按钮

- **WHEN** 浏览器任务处于 `running` 时点击 `[data-browser-task-pause]`，随后点击 `[data-browser-task-resume]`
- **THEN** 状态 SHALL 依次变为 `paused` 与 `running`；running 时 `[data-browser-task-pause]` 数 = 1、`[data-browser-task-resume]` 数 = 0；paused 时 `[data-browser-task-pause]` 数 = 0、`[data-browser-task-resume]` 数 = 1；终态时两者节点数均为 0

#### Scenario: 面板空态与关闭无残留

- **WHEN** 无浏览器任务时打开面板，随后关闭面板
- **THEN** 空态文案可见（出现数 = 1）；关闭后 `[data-browser-task-panel]` 节点数 = 0，重放动作按钮数 = 0

### Requirement: 浏览器动作确认卡与下载通知

右侧 Agent 边栏 SHALL 为每条待确认浏览器动作渲染确认卡 `[data-browser-confirm-card]`（逐项，`data-browser-confirm-id` 与 `data-browser-confirm-action`）：固定展示 `[data-browser-confirm-action]` / `[data-browser-confirm-selector]` / `[data-browser-confirm-target-text]` / `[data-browser-confirm-url]` / `[data-browser-confirm-payload]` 与确认按钮 `[data-browser-confirm-ok]`、拒绝按钮 `[data-browser-confirm-cancel]`；`download` 动作 SHALL 另含目的地控件 `[data-browser-confirm-destination]`（`downloads` 默认选中、`inbox` 可选）。确认 SHALL 调用 `browser_pending_action_confirm(id, destination?)`，拒绝 SHALL 调用 `browser_pending_action_reject(id)` 且执行次数 = 0；确认或拒绝后卡片节点数 = 0、无残留；多个待确认动作时按 `createdAt` 倒序逐项展示。有确认卡时按 `Esc` SHALL 先关闭 / 拒绝当前确认卡（不执行）且 SHALL NOT 继续触发 `⌘K` 浮层关闭，满足「确认卡 → `⌘K` 浮层 → 右侧栏收起（保留会话）→ 全屏 → 沉浸」的 Esc 顺序。下载成功且扩展名为 `docx` / `xlsx` / `pptx` 的下载完成通知 SHALL 显示 `[data-app-notice-action]` 按钮「用标月打开」1 个，点击后 SHALL 在标月打开该文件；其它扩展名或下载失败 SHALL NOT 显示该按钮（节点数 = 0）。

#### Scenario: 确认卡展示目标与数据外发摘要

- **WHEN** 存在 1 条 `pending` 的 `click` 待确认动作
- **THEN** `[data-browser-confirm-card]` 数 SHALL 为 1，`[data-browser-confirm-selector]` / `[data-browser-confirm-target-text]` / `[data-browser-confirm-url]` / `[data-browser-confirm-payload]` 节点各 ≥1，`[data-browser-confirm-payload]` 文本 SHALL 含目标文本与目标 URL

#### Scenario: 确认与拒绝后的卡片状态

- **WHEN** 点击 `[data-browser-confirm-ok]`，或点击 `[data-browser-confirm-cancel]` / 按 Esc
- **THEN** 确认后卡片节点数 = 0 且确认调用次数 = 1；拒绝后卡片节点数 = 0、拒绝调用次数 = 1、执行次数 = 0、`[data-browser-confirm-card]` 残留数 = 0

#### Scenario: Esc 只关闭确认卡

- **WHEN** 确认卡与 `⌘K` 浮层同时打开时按 Esc
- **THEN** 确认卡节点数 SHALL 变为 0，`⌘K` 浮层节点数 SHALL 保持 ≥1（不关闭）

#### Scenario: 下载目的地控件默认值

- **WHEN** 1 条 `download` 待确认动作卡片渲染
- **THEN** `[data-browser-confirm-destination]` 节点数 SHALL 为 1 且默认选中值严格等于 `downloads`，可选值含 `inbox`

#### Scenario: 下载完成通知用标月打开

- **WHEN** 收到扩展名为 `docx` / `xlsx` / `pptx` 的成功下载事件
- **THEN** 通知 SHALL 显示 `[data-app-notice-action]` 1 个（文本「用标月打开」），点击后该文件打开次数 = 1；收到 `.zip` 或失败事件时 `[data-app-notice-action]` 节点数 = 0

### Requirement: 插件技能调用

用户从技能目录 / ⌘P / 编辑器斜杠「插件」分组 / 选区胶囊触发 `skill` 型插件技能时，应用 SHALL 进入带该技能上下文的 Agent 回合：回合消息区 SHALL 标注插件名、技能名与所需权限 scope；技能执行 SHALL 由 Agent 经既有 17 工具面完成（零直接执行）；技能产出文档修改意图 SHALL 只生成 Pending Suggestion（接受前 SHALL NOT 写源文件）；技能全文 SHALL 附加到当轮上下文（沿用 8000 字截断上限），SHALL NOT 与注入背景叠加双份。触发路径 SHALL 统一经统一注册表路由；插件停用 / 卸载后 SHALL NOT 再触发其技能（各入口同步消失）。

#### Scenario: 技能回合标注来源

- **WHEN** 用户从技能目录选择某插件技能并发送指令
- **THEN** 回合 SHALL 展示插件名 / 技能名 / 权限 scope 标注，Agent SHALL 在该技能上下文中作答

#### Scenario: 技能改文档只出建议

- **WHEN** 技能回合意图修改当前文档
- **THEN** SHALL 生成 Pending Suggestion 卡（接受前源文件内容不变），SHALL NOT 直接写入

#### Scenario: 停用后技能入口消失

- **WHEN** 停用某含技能的插件包
- **THEN** 技能目录 / ⌘P / 斜杠分组 / 选区胶囊 SHALL 同步移除其技能条目，触发 SHALL NOT 可能

