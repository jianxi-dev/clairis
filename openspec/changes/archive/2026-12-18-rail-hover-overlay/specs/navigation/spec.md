# delta — navigation（rail-hover-overlay）

> 变更性质：MODIFIED `阅读空间竖排栏`（两态保留 + 分隔线拖拽收起 + 悬停浮层合法化）；ADDED `左侧栏悬停浮层`。依据：spec issue #2821 输入对账 1–4（用户确认「全按默认」），浮层契约 R1–R6。

## ADDED Requirements

### Requirement: 左侧栏悬停浮层

左侧栏处于**隐藏态**时，指针在标题栏左侧栏入口上停留 ≥90ms（dwell）SHALL 以浮层形态唤出左侧栏：完整可交互面板、宽度同常驻默认（280px）、贴窗口左缘、浮于正文之上且 SHALL NOT 挤压正文宽度。指针在「入口 ∪ 浮层面板」任一之内 SHALL 保持显示；同时离开两者 SHALL 在宽限（≤150ms，取 120ms）内收起；入口与浮层之间的间隙 SHALL 由浮层透明内边距桥接（不留空白死区）。指针停留不足 dwell SHALL NOT 展开（飞过不开）。外部点击（对入口与面板分别 contains 守卫）、Esc、页面滚动、窗口尺寸变化 SHALL 关闭浮层；组件卸载 SHALL 清理计时器与全部监听器。入口 SHALL 携带 `aria-haspopup` 与 `aria-expanded`（反映真实开合态）；Esc 关闭 SHALL 归还焦点到入口；入口聚焦后 Enter SHALL 打开浮层。左侧栏处于显示态时悬停入口 SHALL 无效果。持久两态切换（点击 / `⌘\`）语义 SHALL 保持不变。

#### Scenario: dwell 唤出浮层

- **WHEN** 左侧栏处于隐藏态，指针在标题栏左侧栏入口上悬停 ≥90ms
- **THEN** 浮层 SHALL 展开（完整可交互面板、宽度 280px、贴左缘），正文宽度 SHALL NOT 改变（不挤压）

#### Scenario: 飞过不开

- **WHEN** 指针掠过入口停留不足 90ms
- **THEN** 浮层 SHALL NOT 展开

#### Scenario: 并集保持与宽限收起

- **WHEN** 浮层展开后指针从入口滑入浮层面板（经桥接区），随后同时离开入口与浮层
- **THEN** 指针在并集内期间浮层 SHALL 保持；离开两者后 ≤150ms 浮层 SHALL 收起，正文宽度 SHALL 恢复满宽

#### Scenario: 逃生关闭

- **WHEN** 浮层展开时发生外部点击、按 Esc、页面滚动或窗口尺寸变化
- **THEN** 浮层 SHALL 关闭；Esc SHALL 把焦点归还到入口

#### Scenario: 显示态悬停无效果

- **WHEN** 左侧栏处于显示态时指针悬停入口
- **THEN** SHALL NOT 出现浮层（面板本来常驻）；入口点击收起为隐藏态的既有语义 SHALL 保持

#### Scenario: 键盘通路

- **WHEN** 入口获得键盘焦点后按 Enter，随后按 Esc
- **THEN** 浮层 SHALL 打开（焦点移入面板）；Esc SHALL 关闭浮层并把焦点归还到入口

#### Scenario: 持久两态不回归

- **WHEN** 用户点击入口或按 `⌘\` 切换
- **THEN** 显示/隐藏持久两态 SHALL 按现行语义切换（宽度记忆恢复），SHALL NOT 因浮层引入而改变

## MODIFIED Requirements

### Requirement: 阅读空间竖排栏

工作区左侧 SHALL 提供阅读空间竖排栏，两态：**显示**（280px flex 常驻，正文 min-width:0）与**隐藏**（不占宽度，正文满宽）。隐藏态下 SHALL 以标题栏左侧栏入口的悬停浮层作为合法唤出路径（见「左侧栏悬停浮层」）；SHALL NOT 存在「鼠标滑入左缘自动显示」与 12px 边缘条（左缘滑入与边缘条维持禁令）。显示态下，向左拖动栏与窗格分隔线至最小宽度（240px）以下松手 SHALL 收起为隐藏态，宽度记忆 SHALL 保留。头部 SHALL 为标题/模式签 + 滑杆下拉（布局/密度/快照/设为默认）+ 收起。布局 SHALL 两式（堆叠：段叠放+粘性段头；标签：分段页签+单列表）；段 SHALL 为 现在/收藏/最近/分类，分类 SHALL 为过滤 chips（全部 + N 类带计数，含 docx/xlsx/pptx），SHALL NOT 使用瀑布式分类行。顶部 SHALL 粘性搜索（即时过滤 + 命中高亮 + × 清除 + Esc 先清后收），与网格搜索完全独立。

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
