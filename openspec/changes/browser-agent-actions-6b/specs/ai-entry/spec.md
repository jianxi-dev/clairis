# delta — ai-entry（browser-agent-actions-6b）

> 变更性质：MODIFIED `附加浏览器页签与浏览器任务面板`（补暂停 / 继续按钮与状态）；ADDED `浏览器动作确认卡与下载通知`。依据：定稿方案 §5.1.2 / §6.2 / §8.3，`docs/requirements/browser-agent-actions-6b/{requirements,input-package}.md`，`design.md` D3 / D4 / D6 / D7。

## MODIFIED Requirements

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

## ADDED Requirements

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
