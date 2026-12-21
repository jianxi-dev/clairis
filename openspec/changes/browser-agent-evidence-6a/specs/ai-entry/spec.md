# delta — ai-entry（browser-agent-evidence-6a）

> 变更性质：ADDED `附加浏览器页签与浏览器任务面板`。依据：定稿方案 §5.1.2 / §6.1 / §6.2，`docs/requirements/browser-agent-evidence-6a/{requirements,input-package}.md`，`design.md` D3 / D6 / D7。

## ADDED Requirements

### Requirement: 附加浏览器页签与浏览器任务面板

右侧 Agent 边栏 SHALL 在上下文 chips 中区分「当前浏览器页签」与「已附加浏览器页签」：当前页签恒显示 1 条且不可移除，其它 browser 页签在未附加时不显示，用户 SHALL 可经 chips 控件显式附加 / 取消，已附加上限为 5，第 6 个 SHALL 显示满额提示 1 条且不改变已附加数；当前与已附加 chip 均带 `[data-agent-chip="browser-tab"]`，附加集合 SHALL 记入会话上下文快照 `attachedBrowserTabIds` 并随 `run_agent_turn` 传入，SHALL NOT 写入配置文件或索引。边栏 SHALL 提供浏览器任务面板 `[data-browser-task-panel]`：列出 `user-state/browser-tasks/` 中的任务（含状态与步骤数），可展开步骤日志（`steps` 元素 `{index, tool, tabId?, mode?, url?, title?, status, elapsedMs}`），提供取消按钮 `[data-browser-task-cancel]`；SHALL NOT 提供自动重放按钮；无任务时 SHALL 显示空态文案；关闭面板后节点数 SHALL 为 0、无残留。

#### Scenario: 当前页签与附加页签 chips

- **WHEN** 打开 3 个 browser 页签与右侧 Agent 边栏，并附加其中 2 个其它页签
- **THEN** `[data-agent-chip="browser-tab"]` 数 SHALL 等于 1 + 已附加数（3 个）；当前页签 chip 不可移除；取消 2 个附加后 chip 数回到 1 且残留 chip 数 = 0

#### Scenario: 附加满额提示

- **WHEN** 已附加 5 个其它 browser 页签时尝试附加第 6 个
- **THEN** SHALL 显示满额提示 1 条，已附加数保持 5，chip 总数不变

#### Scenario: 浏览器任务面板与取消

- **WHEN** 浏览器任务在运行中并展开 `[data-browser-task-panel]`
- **THEN** 面板 SHALL 显示任务列表与步骤日志（`steps` 长度 ≤ 20），点击 `[data-browser-task-cancel]` 后任务状态变为 `cancelled`、后续工具调用次数 = 0

#### Scenario: 面板空态与关闭无残留

- **WHEN** 无浏览器任务时打开面板，随后关闭面板
- **THEN** 空态文案可见（出现数 = 1）；关闭后 `[data-browser-task-panel]` 节点数 = 0，重放动作按钮数 = 0
