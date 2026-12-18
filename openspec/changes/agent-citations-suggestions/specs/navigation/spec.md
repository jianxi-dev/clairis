## REMOVED Requirements

### Requirement: AI 两形态

**Reason**: 旧「小窗 285×260 + 分栏树停靠 leaf + 状态栏星芒唯一入口」与 viewer-document-foundations 已落地的「左右栏切换图标（窗格最右图标 / `⌘⇧A` 切右侧 Agent 边栏）」并存矛盾；§5.1.2 要求右侧 Agent 边栏作为唯一持久宿主并移除 285×260 小窗、分栏树 AI leaf、状态栏星芒入口。

**Migration**: 右侧 Agent 边栏承担会话宿主（见 `ai-entry`「右侧 Agent 边栏会话模型」）；`⌘⇧A` 与窗格最右「右边栏」图标切换右侧栏开合；旧 `AiBubble` / `AiDockedPane` / 状态栏星芒入口移除；文件始终在内容 pane 打开。

## ADDED Requirements

### Requirement: 右侧 Agent 边栏（全局列）

应用 SHALL 将右侧 Agent 边栏作为全局列（非 pane leaf）渲染，SHALL NOT 进入分栏树、SHALL NOT 接收文件页签。文件 SHALL 始终在内容 pane 打开。窗格最右的「右边栏」图标 SHALL 全局唯一且在所有 pane 布局下位置稳定（与「左右栏切换图标」一致）。

#### Scenario: 右栏不进入分栏树

- **WHEN** 用户打开右侧 Agent 边栏并执行分栏（右分 / 下分）
- **THEN** 分栏树节点中 SHALL NOT 出现 AI leaf，右侧 Agent 边栏仍为全局列（出现数 = 1）

#### Scenario: 多 pane 右栏唯一

- **WHEN** 工作区有 2 个以上 pane
- **THEN** 窗格最右「右边栏」图标数 SHALL 为 1，各 pane header 内 SHALL NOT 复制该图标

#### Scenario: 文件落在内容 pane

- **WHEN** 右侧 Agent 边栏打开时双击卡片打开文件
- **THEN** 文件 SHALL 在内容 pane 打开并可见，右侧 Agent 边栏页签数 SHALL 为 0
