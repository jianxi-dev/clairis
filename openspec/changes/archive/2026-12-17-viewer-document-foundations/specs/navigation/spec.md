## MODIFIED Requirements

### Requirement: 阅读空间竖排栏

工作区左侧 SHALL 提供阅读空间竖排栏，两态：**显示**（280px flex 常驻，正文 min-width:0）与**隐藏**（不占宽度，正文满宽）。SHALL NOT 存在「鼠标滑入左缘自动显示」与 12px 边缘条（hover 唤出已废弃）。头部 SHALL 为标题/模式签 + 滑杆下拉（布局/密度/快照/设为默认）+ 收起。布局 SHALL 两式（堆叠：段叠放+粘性段头；标签：分段页签+单列表）；段 SHALL 为 现在/收藏/最近/分类，分类 SHALL 为过滤 chips（全部 + N 类带计数，含 docx/xlsx/pptx），SHALL NOT 使用瀑布式分类行。顶部 SHALL 粘性搜索（即时过滤 + 命中高亮 + × 清除 + Esc 先清后收），与网格搜索完全独立。

#### Scenario: 三态切换

- **WHEN** 栏处于显示态时用户点击标题栏「左边栏」图标或按 `⌘\`
- **THEN** 栏 SHALL 收起为隐藏态、正文占满宽度；再次点击 / 按键 SHALL 恢复显示态且宽度为上次记忆值（默认 280px）

#### Scenario: 折叠边无色

- **WHEN** 栏处于隐藏态（原「折叠」态）
- **THEN** 栏 SHALL NOT 渲染任何可见边缘条（计算 DOM 中 `rail-edge` 计数为 0），SHALL NOT 自动展开

#### Scenario: 默认宽度

- **WHEN** 用户首次进入工作区且栏为显示态
- **THEN** 栏宽度 SHALL 为 280px（可拖拽 240–360 并持久化）

#### Scenario: 段名为收藏

- **WHEN** 查看分段与段头文案
- **THEN** 采集段 SHALL 命名为「收藏」，SHALL NOT 出现「置顶」字样

#### Scenario: 分类过滤

- **WHEN** 用户点击「分类」段中的 xlsx chip
- **THEN** 列表 SHALL 只显示 xlsx 类型条目且 chip 显示计数

## ADDED Requirements

### Requirement: 左右栏切换图标

应用 SHALL 在 macOS 红绿灯右侧紧邻提供全局「左边栏」图标（`panelLeft`），点击或 `⌘\` SHALL 切换阅读空间栏显示 / 隐藏，展开态高亮、收起态常规色；该图标 SHALL 在所有场景（含栏隐藏、媒体/pane 满宽）可见，SHALL NOT 压住红绿灯或页签。应用 SHALL 在窗格最右侧提供全局唯一「右边栏」图标（`panelRight`），点击或 `⌘⇧A` SHALL 切换右侧 Agent 边栏；多 pane 时 SHALL NOT 复制到每个 pane header。

#### Scenario: 左栏图标切换

- **WHEN** 用户点击标题栏左侧「左边栏」图标
- **THEN** 阅读空间栏 SHALL 在显示 / 隐藏之间切换，图标 SHALL 反映当前态

#### Scenario: 右栏图标唯一且稳定

- **WHEN** 用户点击窗格最右侧「右边栏」图标
- **THEN** 右侧 Agent 边栏 SHALL 开合，图标位置 SHALL 在所有 pane 布局下唯一且稳定
