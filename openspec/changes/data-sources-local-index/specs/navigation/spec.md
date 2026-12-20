## MODIFIED Requirements

### Requirement: 阅读空间竖排栏

工作区左侧 SHALL 提供阅读空间竖排栏，两态：**显示**（280px flex 常驻，正文 min-width:0）与**隐藏**（不占宽度，正文满宽）。隐藏态下 SHALL 以标题栏左侧栏入口的悬停浮层作为合法唤出路径（见「左侧栏悬停浮层」）；SHALL NOT 存在「鼠标滑入左缘自动显示」与 12px 边缘条（左缘滑入与边缘条维持禁令）。显示态下，向左拖动栏与窗格分隔线至最小宽度（240px）以下松手 SHALL 收起为隐藏态，宽度记忆 SHALL 保留。头部 SHALL 为标题/模式签 + 滑杆下拉（布局/密度/快照/设为默认）+ 收起。布局 SHALL 两式（堆叠：段叠放+粘性段头；标签：分段页签+单列表）。**有当前数据源时**段 SHALL 为 资料（默认）/ 最近 / 收藏 / 分类，SHALL NOT 出现「现在」；**无数据源时**段 SHALL 回退为 现在 / 收藏 / 最近 / 分类（默认最近）。分类 SHALL 为过滤 chips（全部 + N 类带计数，含 docx/xlsx/pptx），SHALL NOT 使用瀑布式分类行。顶部 SHALL 粘性搜索（即时过滤 + 命中高亮 + × 清除 + Esc 先清后收），与网格搜索完全独立；有数据源时搜索作用域 SHALL 为当前数据源（占位「搜索当前数据源…」），无数据源时回退本机检索。**默认态**：窗口内宽 ≥960px 且（有当前数据源或首次进入工作区）时 SHALL 默认显示；窄窗（<960px）SHALL 自动折叠；手动隐藏 SHALL 记忆到 `localStorage["biaoyue.railHidden"]`；`railPinHidden` 固定隐藏语义 SHALL 保留且优先于自动显示。

#### Scenario: 三态切换

- **WHEN** 栏处于显示态时用户点击标题栏「左边栏」图标或按 `⌘\`
- **THEN** 栏 SHALL 收起为隐藏态、正文占满宽度；再次点击 / 按键 SHALL 恢复显示态且宽度为上次记忆值（默认 280px）

#### Scenario: 折叠边无色

- **WHEN** 栏处于隐藏态（原「折叠」态）
- **THEN** 栏 SHALL NOT 渲染任何可见边缘条（计算 DOM 中 `rail-edge` 计数为 0），SHALL NOT 因左缘滑入自动展开

#### Scenario: 默认宽度

- **WHEN** 用户首次进入工作区且栏为显示态
- **THEN** 栏宽度 SHALL 为 280px（可拖拽 240–360 并持久化）

#### Scenario: 拖线收起与记忆恢复

- **WHEN** 栏处于显示态，用户向左拖动栏与窗格分隔线至最小宽度（240px）以下松手
- **THEN** 栏 SHALL 收起为隐藏态；再次展开时宽度 SHALL 恢复为收起前的记忆值；拖动位置 ≥240px 松手 SHALL 保持显示并持久化该宽度

#### Scenario: 段名为收藏

- **WHEN** 查看分段与段头文案
- **THEN** 采集段 SHALL 命名为「收藏」，SHALL NOT 出现「置顶」字样

#### Scenario: 分类过滤

- **WHEN** 用户点击「分类」段中的 xlsx chip
- **THEN** 列表 SHALL 只显示 xlsx 类型条目且 chip 显示计数

#### Scenario: 有源段口径

- **WHEN** 存在当前数据源
- **THEN** 段 SHALL 为 资料 / 最近 / 收藏 / 分类，默认段 SHALL 为 资料，SHALL NOT 出现「现在」

#### Scenario: 无源回退

- **WHEN** 无当前数据源
- **THEN** 段 SHALL 为 现在 / 收藏 / 最近 / 分类，默认段 SHALL 为 最近

#### Scenario: 默认显示阈值

- **WHEN** 窗口内宽 ≥960px 且存在当前数据源（或首次进入工作区）
- **THEN** 栏 SHALL 默认显示；窗口内宽 <960px 时 SHALL 自动折叠

#### Scenario: 手动隐藏记忆

- **WHEN** 用户手动隐藏栏后重启
- **THEN** 栏 SHALL 保持隐藏；手动展开后 `localStorage["biaoyue.railHidden"]` SHALL 被清除

## ADDED Requirements

### Requirement: 数据源文档浏览栏

有当前数据源时，左栏顶部 SHALL 提供数据源切换条：当前源名 + 状态点（`unindexed` / `indexing` / `ready` / `partial_failed` / `archived`）+ 下拉（可用源 / 全部数据源 / 添加数据源… / 管理数据源 / 在 Finder 显示根目录 / 重新扫描重建）。无数据源时切换条 SHALL 隐藏，栏行为 SHALL 回退到既有本机最近 / 收藏 / 分类。「资料」段 SHALL 为当前数据源的目录树：根目录第一层 SHALL 自动展开，展开态 SHALL 按源持久化到 `localStorage["biaoyue.railTree.<sourceId>"]`，深层 SHALL 经 `source_list_dir` 懒加载；文件行 SHALL 沿用既有密度 / 类型图标 / 摘要 / 阅读进度 / 收藏 / 悬停预览 / 打开分屏。只有选择「全部数据源」时列表 / 搜索才跨源；否则 SHALL 始终限定当前源。

#### Scenario: 切换条显隐

- **WHEN** 存在当前数据源
- **THEN** 切换条 SHALL 显示当前源名与状态点；无数据源时切换条节点数 SHALL 为 0

#### Scenario: 资料树首层展开与持久化

- **WHEN** 用户进入「资料」段
- **THEN** 根目录第一层 SHALL 自动展开；手动展开 / 折叠后重启，展开态 SHALL 按源恢复

#### Scenario: 深层懒加载

- **WHEN** 用户展开一个深层文件夹
- **THEN** 系统 SHALL 经 `source_list_dir` 加载该层，SHALL NOT 一次性加载整棵树

#### Scenario: 源内打开

- **WHEN** 用户点击资料树中的文件
- **THEN** 系统 SHALL 经 `document_open_view` 打开该源文档，SHALL NOT 调用任意路径读命令

### Requirement: 数据源管理设置区

设置 → 数据与备份 SHALL 提供数据源管理区：列表行 SHALL 含名称 / roots / 默认标记 / 状态（五态）/ 已索引数 / 失败数 / 待处理数 / lastSyncedAt / 错误摘要；操作 SHALL 含添加（系统目录对话框）、设默认、重建 / 重新扫描、归档 / 移除（移除经确认卡）。现有「清数据」三作用域 SHALL 保持不变。

#### Scenario: 添加与默认

- **WHEN** 用户在设置中添加一个目录并设为默认
- **THEN** `sources.json` SHALL 新增该源且其他源 default SHALL 被清除

#### Scenario: 移除确认

- **WHEN** 用户点击移除某源并确认
- **THEN** 配置与索引行 SHALL 被删，源目录文件数变化 SHALL 为 0；取消时变化数 SHALL 为 0
