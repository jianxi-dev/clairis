# navigation — 导航体系当前规格

## Purpose

navigation 域定义标月桌面端"无侧栏"方向下的导航体系：启动面板/欢迎页、统一文件面板（Cmd+P 上下文浏览器）及其三视图切换、条目直开与历史前进后退。导航职责由 Cmd+P 承担，不再依赖左右侧栏（界面层面的无边栏决策见 application-shell 域）。本规格是 navigation 域可验收功能行为的唯一真相源；条目编号（B-1、B-3、B-6、B-7、B-8）与 `docs/MVP-需求跟踪表.md` 模块 B / B+ 一一对应。

## 设计来源与参考

- B-1 批准设计：`docs/design/approved/empty-state/spec.md`（启动面板/欢迎页部分）
- B-3 / B-6 / B-7 / B-8 批准设计：`docs/design/approved/navigation/spec.md`（经由跟踪表 B-3/B+ 行登记）
- 需求基线：`docs/CORE-REQUIREMENTS-clairis.md` §四 UI 架构 4.1（空状态与导航入口表）、4.2（统一文件面板规则）、§三 快捷键体系（Cmd+P、Ctrl+1~9、Cmd+[/Cmd+]）；`docs/MVP-需求跟踪表.md` 模块 B 与 B+（均标 ✅）
- 空状态的"继续上次/最近保存"分块（B-2）、示例文件释放（B-4）与空状态设计规则（B-5）归属 application-shell 域
## Requirements
### Requirement: B-1 启动面板（欢迎页）

用户启动应用时 SHALL 首先进入门户启动首屏（布局规格 v1.0 §2）：顶部问候语+日期（安静无装饰）、继续阅读 1 张 hero 卡（上次文件+阅读进度+打开）、最近文件 4–6 张富卡片（标题/父路径/时间/1–2 行真摘要/进度）、分类磁贴 8 类（Markdown/HTML/文本/PDF/视频/图片/代码/音频+计数，点击→网格并按类型过滤）、快速动作（新建文档/打开文件/生成学习页/AI 指令，图标+文字，主入口唯一带字处）、底部 ⌘P 搜索全部提示。门户 SHALL 无「来源」概念（组织维度=时间/类型/主题）。首次启动（无任何文件）SHALL 显示引导三动作（新建/打开/导入）替代 hero 与磁贴数据。`0-welcome.md` 欢迎页职责 SHALL 由门户空态引导承接；原「继续上次/最近保存」分块数据（application-shell 域 B-2）SHALL 由门户「继续阅读/最近文件」承接。

#### Scenario: 首次启动渲染欢迎页

- **WHEN** 用户首次启动标月且无任何打开文档
- **THEN** 启动面板 SHALL 进入门户空态：门户显示问候语与引导三动作（新建/打开/导入），不渲染空的 hero 卡与磁贴计数（原 `0-welcome.md` 欢迎页职责由门户承接）

#### Scenario: 首次启动渲染门户空态

- **WHEN** 用户首次启动且无任何文件
- **THEN** 门户 SHALL 显示问候语与引导三动作（新建/打开/导入），不渲染空的 hero 卡与磁贴计数

#### Scenario: 门户四块齐全

- **WHEN** 存在历史文件时用户启动应用
- **THEN** 门户 SHALL 齐备：问候语+日期、继续阅读 hero 卡、最近文件 4–6 卡、分类磁贴 8 类、快速动作与 ⌘P 提示，且无「来源」入口

### Requirement: B-3 统一文件面板（Cmd+P 上下文浏览器）

应用 SHALL 提供 `Cmd+P` 统一命令面板作为唯一的文件导航 + 全局调用入口。面板 SHALL 依据打开时的上下文呈现不同视图（空查询 = 当前上下文视图，输入搜索词 = 全局搜索视图，带选中文本 = 局部相关视图，触发规则见 B-6）。空查询时的默认上下文视图 SHALL 分为三组：「继续」（当前任务现场文档：引用/分屏/跳转过的，≤5 条）、「待处理」（状态风险文档：未保存/读到一半/失效的，≤5 条）、「全部」（工作目录所有文件按 mtime 倒序，行为见 file-management 域 C-5）。条目交互 SHALL 支持：Enter 打开、Space Peek、Cmd+Enter 旁开、Tab 固定、hover 显示路径详情。R 阶段搜索范围 SHALL 为文件名 + frontmatter title + H1 + 父目录，不搜索正文全文。

面板 SHALL 在文件视图之外新增统一索引分组：「命令」（内置 + 已启用插件命令，带来源徽标 / 插件名 / 描述副标题 / 从键位面派生的快捷键提示）、「技能」（已启用插件技能）、「片段」（含插件贡献片段）、「模板」；命令条目 SHALL 按 `contexts` 求值可用性，不满足时 SHALL 禁用并以副标题显示原因；搜索 SHALL 覆盖文件匹配范围与命令 / 技能 / 片段的 label / title / description / keywords / 插件名（中文别名经 keywords）；`>` 前缀 SHALL 只搜命令 / 技能类条目；命令执行 SHALL 统一经统一注册表 `executeCommand`（不再使用组件内硬编码回调）；空查询空态 SHALL 同时显示文件三视图与命令分组的常用项。原有文件条目交互（Enter/Peek/旁开/固定/hover 路径）SHALL 保持不变。

#### Scenario: 空查询呈现默认上下文分组

- **WHEN** 用户按 `Cmd+P` 且无查询词、无选中文本
- **THEN** 面板 SHALL 显示「继续」（≤5 条）、「待处理」（≤5 条）、「全部」三组默认上下文视图

#### Scenario: 条目交互

- **WHEN** 面板内某文件条目获得焦点
- **THEN** Enter SHALL 打开该条目；Space SHALL 预览（Peek）；Cmd+Enter SHALL 在旁栏打开；Tab SHALL 固定该条目；hover SHALL 显示其路径详情

#### Scenario: 搜索范围限定

- **WHEN** 用户在面板中输入搜索词
- **THEN** 文件匹配范围 SHALL 限于文件名、frontmatter title、H1 与父目录，不搜索文档正文全文；命令 / 技能 / 片段 SHALL 按其文本字段匹配

#### Scenario: 统一索引分组

- **WHEN** 某启用插件声明命令与技能后，用户按 `⌘P` 输入该插件名
- **THEN** 面板 SHALL 在「命令」「技能」分组列出匹配条目，各条目 SHALL 带插件名徽标；无插件时 SHALL NOT 出现空插件分组

#### Scenario: 文件与命令共存不混排

- **WHEN** 搜索词同时命中文件与命令
- **THEN** 文件条目 SHALL 保持在文件分组，命令条目 SHALL 保持在命令分组，SHALL NOT 混入同一分组

### Requirement: B-6 三视图切换

统一文件面板 SHALL 按查询状态动态切换三种视图：无查询词且无选中文本时显示当前上下文视图；输入搜索词时切换为全局搜索视图；打开面板时带有选中文本时显示局部相关视图。

#### Scenario: 输入搜索词切换全局搜索

- **WHEN** 面板已打开（当前上下文视图），用户输入搜索词
- **THEN** 面板 SHALL 从当前上下文视图切换为全局搜索视图

#### Scenario: 带选中文本进入局部相关

- **WHEN** 用户在正文中选中一段文本后按 `Cmd+P`
- **THEN** 面板 SHALL 以该选中文本为线索显示局部相关视图

### Requirement: B-7 Ctrl+1~9 直开条目

面板打开时，数字键 `Ctrl+1` 至 `Ctrl+9`（桌面端同时保留 `Cmd+1~9` 同义映射）SHALL 直接打开面板中对应序号的条目，无需按 Enter 确认。

#### Scenario: 数字键直开

- **WHEN** 面板已打开且结果不少于 3 条，用户按 `Ctrl+3`
- **THEN** 面板 SHALL 直接打开第 3 条条目，无需 Enter 确认

### Requirement: B-8 后退/前进历史导航

应用 SHALL 提供 `Cmd+[` 与 `Cmd+]` 作为标准历史栈导航：`Cmd+[` 后退到上一个导航位置，`Cmd+]` 前进，行为遵循标准历史栈语义。

#### Scenario: 后退与前进

- **WHEN** 用户在文档间完成多次导航后按 `Cmd+[`
- **THEN** 视图 SHALL 回退到上一个导航位置；随后按 `Cmd+]` SHALL 前进到下一个导航位置

### Requirement: 工作区 pane 递归树

工作区 SHALL 以 pane 递归树组织分栏：`node = { id, dir: 'row'|'col', ratio, children }`、`leaf = { id, tabs, activeTabId }`。用户 SHALL 可对聚焦 leaf 右分（⌘⌥→）与下分（⌘⌥↓），新 leaf SHALL 获得焦点；关闭最后一页签 SHALL 删除该 leaf 且兄弟扩展，根 leaf SHALL 不显示关闭按钮。栏目 SHALL NOT 设最小宽高——分隔条 SHALL 可把任一栏拖到 0，比例 SHALL 仅钳制在 `[0,1]`；拖到 0 后双击分隔条 SHALL 复位为 0.5。分隔条 SHALL 双向拖拽；⌘⇧↵ 或格头按钮 SHALL 全屏当前格（隐藏其他格与分隔条，再按或 Esc 恢复）；布局树（结构/比例/页签/活动页签/焦点）SHALL 持久化并重启恢复。

#### Scenario: 栏目可拖到 0

- **WHEN** 用户把某两栏之间的分隔条拖到容器边缘
- **THEN** 该侧栏目的计算宽或高 SHALL 允许为 0，应用 SHALL NOT 因 240px 下限回弹

#### Scenario: 分裂与最小尺寸

- **WHEN** 用户对聚焦格按 ⌘⌥→ 后拖动分隔条至小于 240px
- **THEN** 新格出现并获得焦点，分隔条拖动 SHALL 被 240px 下限钳制

#### Scenario: 布局持久化

- **WHEN** 用户分裂出多格、调整比例后重启应用
- **THEN** 布局树 SHALL 按重启前结构、比例、页签与活动页签恢复

### Requirement: 页签条与格头

每格 SHALL 支持多页签：⌘T 新页签（当前格）、⌘W 关页签（最后一签关格）、拖拽排序；页签 SHALL 为类型色图标 + 标题 + ×。**页签 SHALL 弹性布局**：页签 SHALL NOT 伸展（`flex: 0 1 auto`），最大宽度取 `--tab-max-width`（与页签信息窗 `--tab-info-width` 同宽）；短名按实际内容宽度、长名在最大宽度内**硬裁到可用宽度**（`overflow: hidden`，SHALL NOT 以省略号「…」收尾）；**窗格变窄时全部页签 SHALL 按可用宽度同比例收缩（`flex-shrink`），不设内容保底、不先截断到保底再滚动**（`min-width: 0`，跨引擎一致）；标题 SHALL 单行 `white-space: nowrap`，SHALL NOT 换行；页签条 `overflow-x: auto` 仅作极端兜底，本模型下 SHALL NOT 因保底被击穿而先行横向滚动，SHALL NOT 压缩到不可读或溢出容器。完整文件名由页签名信息窗承载（权威表述见 application-shell 域「G-6 顶栏职责与页签身份」，两处 SHALL 一致）。相邻页签之间的间距 SHALL 为 **0px**（容差 ±1px，相邻页签胶囊紧邻无空隙）；单个页签内标题右缘到关闭按钮左缘的水平间距 SHALL 不超过 **6px**。双击页签标题 SHALL 进入就地重命名（回车提交、Esc 取消、失焦提交），输入框只承载文件主名，扩展名 SHALL 以只读后缀呈现且 SHALL NOT 可编辑，提交时 SHALL 把原扩展名接回；仅改变显示标题与 frontmatter 标题，SHALL NOT 改变文件路径。格头 SHALL 为页签条，右侧 SHALL 为全屏图标与 ⋯ 菜单；预览/编辑切换与关闭此格 SHALL 收进 ⋯ 菜单（格头 SHALL NOT 单列模式切换按钮与关闭按钮）；⋯ 菜单 SHALL 含新建文件 / 分享 / 右分 / 下分 / 源码模式 / 定位（6 项）+ 演示（markdown 页签可见）+ 预览或编辑切换 + 关闭此格（可关闭格可见），每项带图标，不含全屏；导出、刷新、打开文件位置 SHALL NOT 出现在格头 ⋯ 菜单。

拖拽页签期间 SHALL NOT 选中经过的正文文字：拖拽一旦超过阈值，应用 SHALL 进入全局禁选会话，拖拽结束或取消后恢复；拖拽前的既有选区 SHALL NOT 被清空，但拖拽期间 `window.getSelection().toString()` SHALL 保持为空。

页签选中态 SHALL NOT 使用描边、下划线或外框线；选中页签标题 SHALL 使用 `--app-text-strong`（亮色近黑 / 暗色近白），未选中页签文字 SHALL 使用次级色。页签图标 SHALL 分级着色：只有**聚焦栏目的活动页签**图标保留文件类型色；未选中页签与其他栏目的活动页签图标 SHALL 使用 chrome 静息灰。其他栏目的活动页签标题 SHALL 仍使用选中色，以表示该文件处于打开状态。页签容器 SHALL NOT 自绘底边框。栏目处于聚焦态时 SHALL NOT 绘制强调色内描边——聚焦语义由页签与内容表达，拖拽落区环除外。

页签右键菜单 SHALL 含：悬浮小窗、页签迁移（子菜单）、添加字段、导出、打印、复制路径、复制文件、打开文件位置、移动到…、刷新、关闭、关闭其他；每项 SHALL 带图标。**「页签迁移」SHALL 为子菜单**，含 左分栏 / 右分栏 / 上分栏 / 下分栏 四项，点击后 SHALL 把当前页签移到目标侧的新格（左 / 上 = 新格在左 / 上，右 / 下 = 新格在右 / 下）。**「复制文件」SHALL 位于「复制路径」下方**，把当前文件本身写入系统剪贴板（复用既有 `copy_file_to_clipboard` 能力），仅 macOS 渲染；SHALL NOT 落盘新文件。**「添加字段」SHALL 打开被右击页签文档的字段调色板并关闭菜单**（无 frontmatter 的文档同样可用；分屏下 SHALL 只打开被右击页签对应文档的面板，权威表述见 doc-property-panel 域「添加字段控件区」）。导出 SHALL 在菜单内就地展开二级项（Word/.mdpkg/图片/PDF/HTML/ZIP），点击 SHALL NOT 关闭菜单后再去格头菜单打开子菜单；打印 SHALL 为导出下方的独立项，SHALL NOT 出现在导出二级项中。点击「悬浮小窗」SHALL 以被右击页签为锚唤出与文件卡片同款的悬浮预览窗，SHALL NOT 新建第二套悬浮窗实现。

页签名鼠标滑入 SHALL 显示下拉信息窗（矩形圆角 8px、宽度取 token `--tab-info-width`，视口不足时按 `100vw - 16px` 钳制）：① 文件名（最大字号，SHALL 换行显示完整名，SHALL NOT 以省略号截断）；② 完整路径，路径每层文件夹可单击在文件管理器中定位该层；③ 最近保存时间；「复制路径」与「复制文件」两个图标动作 SHALL 位于「最近保存时间」行右侧（SHALL NOT 位于文件名节点之后），两图标 SHALL 可区分（复制路径用路径语义图形、复制文件用文件语义图形，SHALL NOT 复用同一图形），默认颜色 SHALL 使用比 `--app-text-3` 更淡的弱化色档（`design-system:§6`），悬停 SHALL 变亮到 `--app-text`。**文件名与完整路径 SHALL 保持左对齐**，SHALL NOT 改为右对齐。复制成功 SHALL 以**悬浮 toast** 呈现：toast SHALL 锚定触发按钮、为圆角胶囊、约 2000ms 后自动消失、SHALL NOT 阻挡指针交互；SHALL NOT 以行内文本嵌在路径后。**信息窗的字段显隐行（「隐藏字段 / N 个字段 / ⌘⇧Y」）SHALL 仅在所属页签为当前活动页签且该页签为 markdown 文档时渲染**（活动页签 ∧ markdown；权威表述见 doc-property-panel 域「P-11 页签信息窗字段显隐入口」）。**指针从一页签横向滑入相邻页签时，信息窗 SHALL 保持单实例挂载**：锚点随悬停页签平移到新页签下方，内容直接切换为新页签信息，SHALL NOT 先卸载再重现（不出现空窗）；平移过渡 SHALL 平滑。鼠标点按页签条空白处并移动超过阈值 SHALL 拖动窗口；未超阈值 SHALL 视为点击，SHALL NOT 触发窗口拖动。

#### Scenario: 页签间距为指针尺寸

> 场景标题沿用旧名以保持条款可追溯；自本 change 起相邻页签间距为 0px（取消 32px 间隔）。

- **WHEN** 测量相邻两个页签胶囊的间距
- **THEN** 其间距 SHALL 为 0px（容差 ±1px）

#### Scenario: 长页签可滚动

> 场景标题沿用旧名；自本 change 起页签不设内容保底，变窄时同比例收缩，横向滚动仅作极端兜底。

- **WHEN** 页签条可用宽度不足以容纳全部页签（极端窄窗）
- **THEN** 页签条 SHALL 可横向滚动，SHALL NOT 压缩到不可读或溢出容器

#### Scenario: 拖拽页签不选中正文

- **WHEN** 用户按住页签拖到另一栏，指针经过正文段落
- **THEN** `window.getSelection().toString()` 的长度 SHALL 为 0
#### Scenario: 选中页签标题为强文字色

- **WHEN** 某页签处于选中态
- **THEN** 该页签的计算 `outline-width` SHALL 为 0px，标题颜色 SHALL 等于 `--app-text-strong`，且 SHALL NOT 绘制下划线或外框线

#### Scenario: 页签图标分级

- **WHEN** 工作区分两栏，分别有活动页签
- **THEN** 聚焦栏活动页签图标 SHALL 为文件类型色（Markdown 为 `#6366f1`），非聚焦栏活动页签图标 SHALL 等于 `--app-chrome-rest`，两者标题 SHALL 均为选中色

#### Scenario: 栏目聚焦不画蓝框

- **WHEN** 某栏目获得焦点且未处于页签拖拽落区
- **THEN** 该栏目 `box-shadow` 中 SHALL NOT 含 1.5px 强调色内描边

#### Scenario: 右键菜单含悬浮小窗

- **WHEN** 用户在页签上唤出右键菜单
- **THEN** 菜单 SHALL 渲染 13 项，首项文案为「悬浮小窗」并带图标
- **AND WHEN** 用户点击「悬浮小窗」
- **THEN** SHALL 出现 `floating-preview`，其 `data-preview-path` SHALL 等于该页签的文件路径

#### Scenario: 右键菜单含复制文件

- **WHEN** 用户右键任一已保存文件页签
- **THEN** 菜单 SHALL 含「复制文件」项，位于「复制路径」之后

#### Scenario: 信息窗复制路径与复制文件

- **WHEN** 用户把指针悬停到页签名上
- **THEN** 「最近保存时间」行右侧 SHALL 存在「复制路径」与「复制文件」两个图标按钮，两按钮图形 SHALL 不同且可区分（复制路径 ≠ 复制文件），其默认颜色 SHALL 等于比 `--app-text-3` 更淡的弱化色档，悬停 SHALL 变亮到 `--app-text`；点击「复制路径」后剪贴板文本 SHALL 等于该页签文件的绝对路径；点击「复制文件」后系统剪贴板 SHALL 含该文件的文件引用（macOS 可在访达粘贴出该文件）；复制成功后 SHALL 出现锚定触发按钮的悬浮 toast（圆角胶囊），约 2000ms 后自动消失

#### Scenario: 信息窗标题与路径左对齐

- **WHEN** 用户查看页签名信息窗
- **THEN** 文件名与完整路径的计算 `text-align` SHALL 为 `left`

#### Scenario: 右键菜单添加字段

- **WHEN** 用户右键某页签并点击「添加字段」
- **THEN** 该页签文档的字段调色板 SHALL 打开、菜单 SHALL 关闭；无 frontmatter 的文档同样可用

#### Scenario: 页签生命周期

- **WHEN** 用户在一格内按 ⌘T 两次再按 ⌘W 至最后一签关闭
- **THEN** 该格经历 1→2→3→2→1→0 个页签，最后一签关闭时格被删除且兄弟扩展

#### Scenario: ⋯ 菜单项

> 场景标题沿用旧名以保持条款可追溯；自本 change 起菜单含模式切换与关闭此格项。

- **WHEN** 用户点开格头 ⋯ 菜单
- **THEN** 菜单 SHALL 含「预览或编辑切换」与「关闭此格」项各 1 个且带图标，不出现全屏项；点击「预览或编辑切换」后该格模式在预览与编辑间切换；点击「关闭此格」后该格关闭（不可关闭格不出现关闭项）

#### Scenario: 双击改名

- **WHEN** 用户双击某页签的标题文字并输入新名称后回车
- **THEN** 该页签标题 SHALL 更新为新名称，文件路径 SHALL 不变

#### Scenario: Esc 取消改名

- **WHEN** 用户双击进入改名后按 Esc
- **THEN** 页签标题 SHALL 保持原值

#### Scenario: 选中页签无描边

- **WHEN** 某页签处于选中态
- **THEN** 该页签的计算 `outline-width` SHALL 为 0px，且 SHALL NOT 绘制下划线或外框线；其文字颜色 SHALL 与未选中页签不同（未选中为次级色）

#### Scenario: 页签区无重复底边

- **WHEN** 审查页签容器与所在栏目的底边
- **THEN** 页签容器的 `border-bottom-width` SHALL 为 0px，底边 SHALL 只由栏目容器绘制一次

#### Scenario: 右键菜单每项带图标

- **WHEN** 用户在页签上唤出右键菜单
- **THEN** 菜单中每个可点击项 SHALL 各含一个图标节点

#### Scenario: 页签名信息窗

- **WHEN** 用户把指针悬停在页签名上
- **THEN** SHALL 出现含文件名、完整路径与最近保存时间的下拉信息窗；点击路径某层 SHALL 在文件管理器中定位该层

#### Scenario: 信息窗为 8px 圆角矩形且文件名换行

- **WHEN** 页签名信息窗展开
- **THEN** 其计算 `border-radius` SHALL 为 8px（容差 ±1px）；文件名行的 `white-space` SHALL NOT 为 `nowrap`，超长文件名 SHALL 换行显示且 SHALL NOT 溢出信息窗

#### Scenario: 页签空白处拖动窗口

- **WHEN** 用户在页签条空白处按下并移动超过阈值
- **THEN** 窗口位置 SHALL 变化；在页签或按钮区域按下 SHALL NOT 触发窗口拖动

#### Scenario: 信息窗宽度取 token

- **WHEN** 页签名信息窗展开
- **THEN** 其计算宽度 SHALL 等于 `--tab-info-width` 的当前值，SHALL NOT 使用硬编码像素值

#### Scenario: 窗格变窄时页签等比收缩

- **WHEN** 用户在多页签栏目内收窄窗格（或窗口）使页签条可用宽度变小
- **THEN** 全部页签宽度 SHALL 按可用宽度同比例缩小（每个页签都变窄、收缩比例一致），相邻页签间距 SHALL 保持 0px，页签之间 SHALL NOT 互相覆盖，页签条 SHALL NOT 溢出容器或先行横向滚动；标题在收缩后的宽度内以省略号收尾

#### Scenario: 复制成功悬浮提示

- **WHEN** 用户点击「复制路径」或「复制文件」成功
- **THEN** SHALL 出现锚定该按钮的悬浮 toast，其为圆角胶囊、约 2000ms 后自动消失、SHALL NOT 阻挡指针交互；信息窗内 SHALL NOT 出现行内成功文本

#### Scenario: 短页签按实际宽度显示

- **WHEN** 页签标题内容宽小于最大宽度（如两字符文件名）
- **THEN** 页签 SHALL 按内容实际宽度显示，SHALL NOT 被撑到保底宽或伸展

#### Scenario: 单页签不顶满页签条

- **WHEN** 页签条内只有一个页签
- **THEN** 页签 SHALL 以其内容宽度（不超过 `--tab-max-width`）显示，页签条剩余空间 SHALL 保持为空白拖窗区，SHALL NOT 被页签铺满

#### Scenario: 扩展名不可编辑

- **WHEN** 用户双击页签标题进入就地重命名输入态
- **THEN** 输入框 SHALL 只承载文件主名，扩展名 SHALL 以只读后缀呈现且 SHALL NOT 可编辑；提交后页签标题 SHALL 仍以原扩展名（`.md` / `.markdown` / `.txt`）结尾，文件路径 SHALL 不变

#### Scenario: 页签迁移四向子菜单

- **WHEN** 用户右键某页签并展开「页签迁移」
- **THEN** SHALL 出现 左分栏 / 右分栏 / 上分栏 / 下分栏 四项；点击「左分栏」后当前页签 SHALL 位于新格的右侧（新格在左），点击「上分栏」后当前页签 SHALL 位于新格的下侧（新格在上）

#### Scenario: 复制文件位于复制路径下方

- **WHEN** 用户右键某文件页签
- **THEN** 「复制文件」项 SHALL 紧随「复制路径」之后出现

#### Scenario: 页签名无省略号

> 场景标题沿用旧名；自本 change 起页签名在可用宽度内硬裁（`text-overflow: clip`），完整名由页签信息窗承载。

- **WHEN** 页签标题文本宽度超过其所在页签分配到的宽度
- **THEN** 该页签标题容器的 `text-overflow` SHALL 为 `clip`，`white-space` SHALL 为 `nowrap`，SHALL NOT 换行，且标题 SHALL NOT 出现「…」

#### Scenario: 信息窗字段行仅 markdown 活动页签

- **WHEN** 用户打开一个非 markdown 文档（如纯文本 / 图片 / 视频）的页签信息窗，且该页签为当前活动页签
- **THEN** 该信息窗 SHALL NOT 渲染字段显隐行（「隐藏字段 / N 个字段 / ⌘⇧Y」）

#### Scenario: 横向滑入相邻页签平滑切换

- **WHEN** 信息窗已显示在页签 A 上，用户把指针横向滑入相邻页签 B
- **THEN** 信息窗 SHALL 保持挂载（不出现卸载空窗），锚点平移到 B 下方，内容切换为 B 的信息；平移过程 SHALL 平滑

### Requirement: 拖拽换位与四向落区

拖动格标题栏 SHALL 支持换位：落别格中心=互换、落四边=移动重排、落窗口边缘=移到根层、Esc 取消；拖文件到某格 SHALL 出现四向落区，落区=在该格分裂/替换。两种拖拽语义 SHALL 严格区分（格拖拽源=格标题栏，文件拖拽源=文件条目）。

#### Scenario: 中心互换

- **WHEN** 用户拖 A 格标题栏至 B 格中心释放
- **THEN** A 与 B 的位置 SHALL 互换（含各自页签与比例）

#### Scenario: 文件四向落区

- **WHEN** 用户拖文件条目悬停于某格右半区
- **THEN** 该格 SHALL 显示右侧落区指示，释放后文件在原格右侧分裂成新格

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

### Requirement: 阅读空间密度与卡片规格

密度 SHALL 三档：紧凑 32px（类型图标+标题 1 行+时间）、舒适 56px（+第二行父路径·时间+收藏标）、卡片 112px（默认；cardHeight 可调 88–160）。卡片 SHALL 含：左侧彩色类型图标 18px+粗体标题（1–2 行）、真内容摘要 2 行（无缩略图时通栏）、右侧 4:3 缩略图 64×48、类型 chip、meta（任务进度或阅读进度+日期+可点路径文字，路径点击 SHALL 在 Finder 中显示，无 folder 图标）。卡片布局 SHALL 为：动作按钮组位于卡片**左下角**，按钮顺序 SHALL 依次为 打开、右分栏、下分栏、收藏、路径；卡片**右上角** SHALL 显示阅读进度（仅百分比数字，指针滑入显示「已读」字样）与时间。hover 动作 SHALL 为纯图标，动作图标渲染尺寸 SHALL 为 14px。收藏动作 SHALL 使用爱心图形（收藏态实心、未收藏态空心）。路径按钮 SHALL 与同行其它按钮使用相同的悬停反馈：悬停只改变文字颜色（至 chrome 悬停色）并显示完整路径，SHALL NOT 绘制悬停底色或背景块。底部动作行 SHALL 贴近卡片底边；卡片处于最小高度时，缩略图、阅读进度与底部动作行 SHALL NOT 相互重叠。

#### Scenario: 路径悬停无底色

- **WHEN** 指针悬停在阅读空间卡片底部的路径按钮上
- **THEN** 按钮的计算 `background-color` alpha 通道 SHALL 为 0，文字颜色 SHALL 变为 chrome 悬停色，`title` SHALL 为完整路径

#### Scenario: 卡片密度默认

- **WHEN** 用户首次打开阅读空间
- **THEN** 密度 SHALL 为卡片（112px）、布局 SHALL 为堆叠

#### Scenario: 缩略图比例

- **WHEN** 有首图的 MD 文件渲染为卡片
- **THEN** 缩略图 SHALL 为 64×48（4:3），位于卡片右侧

#### Scenario: 动作在左下且顺序固定

- **WHEN** 用户悬停一张非 PDF 卡片
- **THEN** 动作按钮组 SHALL 位于卡片左下角，按 打开 / 右分栏 / 下分栏 / 收藏 / 路径 顺序排列

#### Scenario: 进度与时间在右上

- **WHEN** 卡片有阅读记录与修改时间
- **THEN** 右上角 SHALL 显示仅百分比数字的阅读进度与时间；指针滑入进度 SHALL 显示「已读」字样

#### Scenario: 收藏用爱心图标

- **WHEN** 查看卡片底部动作行的收藏项
- **THEN** 该图标 SHALL 为爱心形状，收藏态为实心、未收藏态为空心

#### Scenario: 路径可交互并显示完整路径

- **WHEN** 用户把指针移到卡片底部动作行的路径项上
- **THEN** 该项 SHALL 出现与同行其它按钮相同的悬停底色变化，且 `title` SHALL 为完整路径

#### Scenario: 最小高度不重叠

- **WHEN** 卡片处于最小高度
- **THEN** 缩略图、阅读进度与底部动作行的矩形 SHALL 两两不相交

### Requirement: 设置左导航 10 区

设置（⌘,）SHALL 为左导航 10 区：外观、编辑器、阅读空间、网格概览、悬浮预览、AI 服务、扩展、快捷键、数据与备份、关于。外观区 SHALL 含主题（浅/深/暖）、字号、跟随系统外观（默认开）；悬浮预览区 SHALL 含阅读空间悬停开关与网格预览模式（悬停/点击/关闭）；AI 服务区 SHALL 列 DeepSeek/通义/Kimi/GLM/WorkBuddy/OpenCode/Pi/自定义，本地 LLM 与多 agent SHALL 标「规划中」，key SHALL 只存钥匙串；快捷键区 SHALL 显示核心 7 条与「查看完整列表」。

#### Scenario: 跟随系统外观

- **WHEN** 跟随系统外观为默认开且系统切换到深色
- **THEN** 应用主题 SHALL 跟随切换为深色，无需用户操作

#### Scenario: 左导航分区

- **WHEN** 用户按 ⌘, 打开设置
- **THEN** 左导航 SHALL 渲染恰好 10 区且当前区高亮

### Requirement: 扩展管理

扩展 SHALL 为文件夹形态（manifest.json + SKILL.md）可打包传播；导入 SHALL 支持拖入文件夹/.zip 或点击选择并即启用（无安装步骤）；管理列表 SHALL 含名称/来源徽章（内置|AI 生成|用户导入）/启用开关/打开文件夹/卸载；SHALL 支持导出/分享自定义扩展打包；AI 生成 SHALL 为输入一句话→生成中→新扩展卡（默认启用）+ SKILL.md 预览。扩展目录扫描与列表命令 SHALL 消费既有扩展点基建，不重复实现。

启用开关 SHALL 读写 `settings.extensions.<id>.enabled`；停用某包 SHALL 立即移除其全部已声明贡献（菜单项/工具条项/主题 token/片段/斜杠/选区/命令/技能），重新启用 SHALL 恢复。旧包（缺 v2 字段）SHALL 仍列出且默认启用，其 `.disabled` 标记 SHALL 只读兼容。列表 SHALL 额外显示包的 `kind` 与声明的权限 scope 集合；加载期被拒的贡献与版本过高的包 SHALL 在扩展区显示聚合告警。

插件详情 SHALL 提供「已启用贡献」清单：按包实际声明逐类列出（命令 / 技能 / 菜单 / 工具条 / 主题 / 片段 / 效果 / 素材 / 内容 / 斜杠 / 选区），每条 SHALL 附调用示例（⌘P 搜索词 / 菜单路径 / 斜杠输入 / 选区触发）；有可执行 `host` 命令的条目 SHALL 提供「试用」按钮（预填 ⌘P 查询或直接执行；`skill` 型 SHALL 打开右侧 Agent 边栏技能回合）。导入 / AI 生成成功后 SHALL 一次性显示「入口摘要」卡（新增入口清单 + 试用入口），用户关闭后 SHALL NOT 重复弹出。卸载确认卡的贡献类别汇总 SHALL 覆盖全部贡献类型。

#### Scenario: 拖入即启用

- **WHEN** 用户把含 manifest.json 与 SKILL.md 的文件夹拖入设置·扩展区
- **THEN** 扩展 SHALL 出现在列表且默认启用，无安装步骤

#### Scenario: 卸载

- **WHEN** 用户对某 AI 生成扩展点击卸载
- **THEN** 该扩展 SHALL 从列表消失且其文件被移除

#### Scenario: 停用即移除贡献

- **WHEN** 用户关闭某含菜单项/主题 token/片段贡献的包的启用开关
- **THEN** 该包的菜单项、主题 token 与片段 SHALL 同时从界面消失；重新启用后 SHALL 恢复

#### Scenario: 贡献清单与调用示例

- **WHEN** 用户展开某含命令 / 斜杠 / 菜单贡献的插件详情
- **THEN** 「已启用贡献」清单 SHALL 逐类列出全部已启用贡献，每条 SHALL 显示调用示例（如 ⌘P 搜索词或菜单路径）

#### Scenario: 试用按钮

- **WHEN** 用户点击某 `host` 型命令贡献的「试用」
- **THEN** SHALL 预填 ⌘P 查询或直接执行该命令；`skill` 型 SHALL 打开右侧 Agent 边栏并进入技能回合

#### Scenario: 安装后入口摘要

- **WHEN** 用户导入或 AI 生成一个含命令 / 斜杠贡献的包
- **THEN** SHALL 一次性显示入口摘要卡（列出新增入口与试用入口）；关闭后再次导入同类包 SHALL 正常显示、已关闭的摘要 SHALL NOT 自动重现

### Requirement: 图标体系

全站图标 SHALL 使用静态 path 表（24×24 viewBox、`fill="currentColor"`、18px 密集/24px 主操作），SHALL NOT 引入图标库（含 universe-icon）、sprite、mask-CSS 或任何构建步骤。图标语言 SHALL 以描边为主（1.7、圆头圆角），实心仅用于播放/暂停、省略号（更多）、AI 星芒三处例外。SHALL 一概念一图标、同概念全产品同图标、不混风格、禁 emoji。可逆动作 SHALL 成对出现（全屏/退出、播放/暂停、音量/静音、钉住/取消钉住、循环三态），由成对 `IconName` 承载、调用点按下一个动作选择，SHALL NOT 给 `Icon` 组件加 state prop；钉住的调用点 SHALL 在钉住态渲染 `pinOff`、未钉住态渲染 `pin`。pin 与 pinOff 的图形 SHALL 收细：图钉帽下的梯形 SHALL 相对钉帽下移、取消钉住的斜杠 SHALL 只覆盖图钉本体，SHALL NOT 用横贯整格的斜杠。编辑器插入菜单的同族图标 SHALL 两两可辨：分栏图标 SHALL 按 1/2/3/4/5 栏画出真实分割比例，表格 SHALL 为封口网格，数据看板、插入 HTML、插入 CSS、流程图、视频、文件、内嵌网页 SHALL 各自成图，SHALL NOT 出现两组完全相同的 path；剪切块图标 SHALL 为直观的剪切语义图形。导出族 SHALL 为不同格式提供各自可辨的图标（Word / ZIP / .mdpkg），SHALL NOT 复用文件/文件夹/通用 markdown 图标。视频「字幕」与「快捷键说明」SHALL 为可区分的两个图形（字幕=对话气泡形、快捷键说明=键位格形）。播放器自绘控件图标的渲染尺寸 SHALL 与原生控件一致（统一视觉尺寸），SHALL NOT 出现全屏/画中画明显大于其它控件的现象。图标 SHALL 支持随主题着色（浅/深/暖），暖色主题下强调色调用点 SHALL 解析为暖色 `--app-accent`。主题选择器中「亮色」与「暖色」SHALL 使用可区分的图形（以光线线条数表达亮度差异，亮色多于暖色），SHALL NOT 复用同一形状。类型色 SHALL 固定 8 类：Markdown #6366f1、HTML #f59e0b、文本 #64748b、PDF #ef4444、视频 #a855f7、图片 #10b981、代码 #06b6d4、音频 #ec4899。标签 SHALL 三级可设置（自动：主入口图标+文字、重复处仅图标/始终显示文字/仅图标）。设置内 SHALL 提供图标抽屉查看全部在用图标（名称/尺寸/已有-新绘）。

#### Scenario: 类型色一致性

- **WHEN** 同一 HTML 文件出现在门户磁贴、页签、阅读空间卡片与网格 tile
- **THEN** 四处类型图标 SHALL 使用同一 HTML 橙 #f59e0b 且形状一致

#### Scenario: 禁 emoji

- **WHEN** 审查全站图标渲染
- **THEN** SHALL 无任何 emoji 字符

#### Scenario: 描边与实心分工

- **WHEN** 审查图标抽屉中任一经描边渲染的图标
- **THEN** 该图标的 `<path>` SHALL 为 `fill="none"` 且带 `stroke="currentColor"`（线宽 1.7）
- **AND** 播放/暂停、更多、AI 星芒 SHALL 保持实心填充

#### Scenario: 可逆动作成对

- **WHEN** 打开任一可逆动作的两种状态（全屏中与未全屏、已钉住与未钉住、静音与未静音、播放与暂停）
- **THEN** 两种状态 SHALL 各对应一个独立 `IconName`，且形状为同一构图的反向/补全形态

#### Scenario: 钉住后切换为取消钉住

- **WHEN** 用户点击任一钉住按钮（悬浮预览/阅读空间条目/阅读空间栏/快速捕获）使其进入钉住态
- **THEN** 该按钮 SHALL 渲染 `pinOff` 图标；取消钉住后 SHALL 恢复 `pin`

#### Scenario: 导出族各自成图

- **WHEN** 打开文件右键菜单的导出子菜单
- **THEN** Word / ZIP / .mdpkg 三项 SHALL 各渲染一个彼此可辨的专用图标

#### Scenario: 字幕与快捷键说明可区分

- **WHEN** 视频播放器同时渲染「字幕」与「快捷键说明」入口
- **THEN** 二者的图标形状 SHALL 不同且各自可辨

#### Scenario: 播放器控件尺寸统一

- **WHEN** 测量视频播放器自绘控件的图标渲染尺寸
- **THEN** 全屏、画中画与其它控件 SHALL 为同一视觉尺寸

#### Scenario: 不引入图标库

- **WHEN** 审查打包产物与 `src/ui/icons.ts`
- **THEN** 图标 SHALL 全部来自静态 path 表，SHALL NOT 存在图标库依赖或运行时生成

#### Scenario: 亮色与暖色图标不同

- **WHEN** 打开主题选择面板
- **THEN** 「亮色」与「暖色」两项的图标 path SHALL 不同，亮色图标的光线线条数 SHALL 多于暖色

#### Scenario: 编辑器图标不重复

- **WHEN** 收集编辑器插入菜单中 分栏(1–5) / 表格 / 数据看板 / 插入 HTML / 插入 CSS / 流程图 / 视频 / 文件 / 内嵌网页 / 剪切块 的图标 path
- **THEN** 任意两项的 path 字符串 SHALL 互不相同，表格图标 SHALL 为外框闭合的网格

#### Scenario: 图钉斜杠不横贯整格

- **WHEN** 渲染 `pinOff`
- **THEN** 其斜杠 SHALL 只覆盖图钉本体范围，SHALL NOT 从 viewBox 一角拉到对角

### Requirement: 快捷键家族与总览

应用 SHALL 落地完整快捷键家族：全局 ⌘P/⌘\ / ⌘⇧\ / ⌘K/⌘⇧A/⌘,/⌘⇧V/?/Esc 层级关闭（先清搜索→再关面板）；类型过滤 ⌥1–8=八类、⌥0=全部（阅读空间/网格/检索内）；模式 ⌘⇧M 循环；文件 ⌘O/⌘S/⌘N/⌘T/⌘W/⌘⇧P；工作区 ⌘↵/⌘⌥→/⌘⌥↓/⌘⇧↵/⌘⇧F；卡片直开按住 ⌘ 显示视口编号、⌘1–9 当前格/⌘⇧1–9 右分/⌘⌥1–9 下分。设计规则 SHALL 为单 ⌘ 高频/⌘⇧ 二级/⌘⌥ 分栏/⌥ 过滤/不用三修饰键；tooltip SHALL 显示键位。`?` SHALL 打开快捷键总览浮层。

上述默认键位组合 SHALL 保持不变。键位 SHALL 由 `keybindings` 数据面提供并全部可重映射，覆盖全局、类型过滤、模式、文件、工作区、导航、卡片直开、AI、媒体与局部上下文；默认配置 SHALL 与本节列出的组合逐条一致。重映射 SHALL 校验命令存在、同作用域同上下文键冲突、禁用三修饰键；应用 SHALL 原子替换，任一项失败 SHALL 整体回滚。tooltip、`?` 总览与设置页 SHALL 显示数据面当前有效键位，SHALL NOT 维护第二份键位常量。

键位 `command` 校验 SHALL 接受「内置命令目录 ∪ 已启用插件命令」；插件命令 SHALL NOT 默认占用任何键位，用户可经键位面为插件命令分配快捷键；插件禁用 / 卸载后引用其命令的键位项 SHALL 失效并在键位面显示告警，重新启用后 SHALL 恢复；快捷键总览 SHALL 按来源分组列出（内置家族 + 插件命令段），`⌘P` 面板的快捷键提示 SHALL 与总览同源。

#### Scenario: 类型过滤

- **WHEN** 用户在阅读空间按 ⌥4
- **THEN** 列表 SHALL 过滤为 PDF 类型；⌥0 SHALL 恢复全部

#### Scenario: 总览浮层

- **WHEN** 用户按 `?`
- **THEN** 快捷键总览浮层 SHALL 打开，Esc SHALL 关闭

#### Scenario: 重映射生效并保持

- **WHEN** 用户改文件把「沉浸」从 `⌘⇧F` 重映射为 `⌘⇧J` 并重启
- **THEN** `⌘⇧J` SHALL 进入沉浸阅读，`⌘⇧F` SHALL 不再触发沉浸

#### Scenario: 冲突键被拒

- **WHEN** 用户把两个全局项设为同一键位
- **THEN** 后写入项 SHALL 被拒并提示冲突对象，原绑定 SHALL 保持可用

#### Scenario: 全部照常可发现

- **WHEN** 用户打开快捷键总览
- **THEN** 62 条条目 SHALL 按家族完整列出，显示的键位 SHALL 与当前有效绑定一致

#### Scenario: 插件命令键位分配与失效

- **WHEN** 用户为某启用插件命令分配快捷键后停用该插件
- **THEN** 该键位 SHALL 不再触发（键位面显示失效告警）；重新启用插件后 SHALL 恢复触发

#### Scenario: 插件命令不默认占键

- **WHEN** 用户导入一个声明命令的 v4 插件包
- **THEN** 键位面 SHALL NOT 出现该命令的默认键位行；`⌘P` 面板中该命令快捷键提示 SHALL 为空或显示「未分配」

### Requirement: N-1 本机最近文件自动发现

阅读空间 SHALL 在无用户选择的情况下自动展示本机最近文档，按文件修改时间倒序；来源 SHALL 限于用户主目录下常见文档目录与受支持扩展名。每条 SHALL 显示类型图标、文件名、父文件夹名与相对时间；SHALL NOT 显示完整路径 tooltip。点击父文件夹 SHALL 调用系统文件管理器打开该目录。

#### Scenario: 启动即显示最近文件
- **WHEN** 用户启动应用且本机存在最近文档
- **THEN** 阅读空间 SHALL 自动列出最近文档，按修改时间倒序，无需用户先打开文件

#### Scenario: 父文件夹可打开
- **WHEN** 用户点击某条目的父文件夹名
- **THEN** 系统文件管理器 SHALL 打开该文件所在目录

### Requirement: N-2 阅读空间预览触发区与列表回顶

阅读空间条目的悬浮预览 SHALL 仅在指针位于条目右半区时触发；指针位于左半区 SHALL NOT 打开预览。点击阅读空间三点菜单中的布局/密度/筛选项后，列表 SHALL 自动滚动回顶部。

#### Scenario: 左半区不触发
- **WHEN** 指针进入某条目的左半区
- **THEN** 悬浮预览 SHALL 保持关闭

#### Scenario: 右半区触发
- **WHEN** 指针进入某条目的右半区并停留 250ms
- **THEN** 悬浮预览 SHALL 打开并锚定到该条目

#### Scenario: 菜单切换后回顶
- **WHEN** 用户从阅读空间三点菜单切换布局或密度
- **THEN** 列表 SHALL 滚动到顶部

### Requirement: N-3 本机标题与正文检索

阅读空间搜索 SHALL 支持本机文件检索，范围包含文件名、frontmatter title、H1 与正文全文；SHALL 支持按文件类型与修改时间筛选。检索 SHALL NOT 改变当前打开文档或分栏结构。

#### Scenario: 正文命中
- **WHEN** 用户在本机检索框输入只出现在某文件正文中的词
- **THEN** 结果 SHALL 包含该文件并高亮命中片段

#### Scenario: 类型筛选
- **WHEN** 用户选择「Markdown」类型筛选
- **THEN** 结果 SHALL 只包含 Markdown 文件

### Requirement: 悬浮预览窗（缩略图宽度模型）

应用 SHALL 提供悬浮预览窗渲染真文档内容且内部滚动；最小 260×200，SHALL 支持四边+四角拖拽缩放与贴边翻转。锚定 SHALL 为：阅读空间 x 恒定=栏右缘+12、y 跟随悬停行；网格贴卡片右缘+12、y 贴卡顶。阅读空间悬停唤出的预览窗宽度 SHALL 为「上一版基准宽 + 一个缩略图宽度」。

钉住操作 SHALL 把当前窗口封存为独立实例；此后打开新的预览 SHALL 只创建/替换未钉住的当前窗口，SHALL NOT 替换任何已钉住的窗口。应用 SHALL 同时渲染全部已钉住窗口与当前窗口（按 id 去重）。每个窗口 SHALL 能独立移动、缩放、关闭与取消钉住；关闭任一窗口 SHALL 只移除该实例。取消钉住 SHALL 保留窗口本身，只解除钉住态。

底部动作区 SHALL 仅在指针位于动作行（或窗口底缘触发带）时显示：进入即显示，移出 150ms 内隐藏。动作按钮 SHALL 采用与阅读空间卡片相同的悬停反馈——静息 chrome 灰、悬停 chrome 亮色、无悬停底色、图标 14px。动作行 SHALL 依次含 打开 / 分栏→ / 分栏↓ / 路径 四个按钮，其中路径按钮 SHALL 显示 `folder` 图标与父目录名、`title` 为完整路径、点击 SHALL 在 Finder 中显示；动作行 SHALL 在起点增加一个按钮位（24px 左内距），使第一个按钮后移。开关 SHALL 双轨独立：阅读空间悬停（默认开，250ms 延时）、网格（悬停/点击（默认）/关闭）；⌘⇧V SHALL 切换悬浮预览开关。

#### Scenario: 动作行随指针进入与离开切换

- **WHEN** 用户把指针移入悬浮预览窗底部动作区
- **THEN** 动作行 SHALL 显示，且含 1 个路径按钮
- **AND WHEN** 指针移出动作区 150ms
- **THEN** 动作行节点数 SHALL 为 0

#### Scenario: 动作按钮与卡片同款

- **WHEN** 指针悬停在一个动作按钮上
- **THEN** 该按钮计算 `background-color` 的 alpha 通道 SHALL 为 0，文字颜色 SHALL 变为 chrome 悬停色

#### Scenario: 动作行整体右移一个按钮位

- **WHEN** 测量动作行的左内距
- **THEN** SHALL 为 24px

#### Scenario: 阅读空间锚定

- **WHEN** 用户在钉住态阅读空间从第 3 行卡片悬停到第 8 行
- **THEN** 悬浮窗 x SHALL 保持栏右缘+12 不变，y SHALL 跟随到第 8 行

#### Scenario: 缩略图宽度触发

- **WHEN** 用户把指针移入卡片缩略图区域
- **THEN** 悬浮预览窗 SHALL 出现，其宽度 SHALL 等于上一版基准宽加一个缩略图宽度

#### Scenario: 缩略图左侧不唤出

- **WHEN** 用户把指针停在卡片缩略图左侧的标题与摘要区域
- **THEN** 悬浮预览窗 SHALL NOT 出现

#### Scenario: 底部按钮区悬停重显按钮

- **WHEN** 用户把指针移入悬浮窗底部按钮高度区域
- **THEN** 打开/分栏→/分栏↓ 三按钮 SHALL 显示

#### Scenario: PDF 卡片同样有底部动作行

- **WHEN** 用户在 PDF 文件的卡片上唤出悬浮预览窗并把指针移入底部按钮高度区域
- **THEN** 打开 / 分栏→ / 分栏↓ 三按钮 SHALL 显示，且其渲染尺寸 SHALL 与卡片内同款按钮一致

#### Scenario: 拖动保持

- **WHEN** 用户拖动悬浮窗到新位置后关闭再重新触发预览
- **THEN** 关闭前位置 SHALL 不保留（重开回默认锚定），关闭前拖动过程 SHALL 无跳动

#### Scenario: 钉住后打开多个悬浮窗

- **WHEN** 用户打开悬浮窗并钉住，随后再从页签/卡片打开另一个预览并再次钉住
- **THEN** 页面上 SHALL 同时存在 2 个悬浮预览窗，且两个窗口的路径各自保留

#### Scenario: 关闭其中一个不影响其余

- **WHEN** 存在 2 个已钉住悬浮窗，用户关闭其中一个
- **THEN** 剩余窗口数量 SHALL 为 1，且其 `data-preview-path` SHALL 等于未被关闭窗口的路径

#### Scenario: 取消钉住只影响当前窗口

- **WHEN** 存在多个已钉住窗口，用户对其中一个取消钉住
- **THEN** 其余窗口 SHALL 保持钉住态，窗口数量 SHALL 不变；被取消钉住的窗口 SHALL 继续显示为未钉住

#### Scenario: 阅读空间悬停仍只保留一个临时窗

- **WHEN** 用户未钉住任何窗口，在阅读空间连续悬停两行不同文件
- **THEN** 页面上 SHALL 只有 1 个未钉住的悬浮窗，其路径 SHALL 为最后悬停的文件

### Requirement: chrome 前景色与悬停一致性

应用 SHALL 以一对前景色 token 表达 chrome 的静息与悬停两态：静息暗、悬停亮。以下表面 SHALL 共用同一对 token，实际计算色 SHALL 相同：状态栏右侧图标（AI 入口除外）、顶部页签条中未选中的文件名、栏目右侧的功能按钮（模式 / 全屏 / 更多 / 关闭）、阅读空间卡片底部动作按钮行与其路径文字。上述表面 SHALL NOT 使用 `opacity` 折扣、Tailwind `text-gray-*` 或逐点写死的强调色来实现明暗差异。

AI 入口图标 SHALL 保持强调色常亮，不受上述静息/悬停规则约束。选中页签 SHALL 保持其强调色表达，不受本要求约束。栏目内全屏按钮的悬停色 SHALL 与同栏目其它功能按钮一致，SHALL NOT 单独变为强调色。

#### Scenario: 静息态计算色一致

- **WHEN** 在同一主题下分别测量 状态栏右侧非 AI 图标、未选中页签名、栏目右侧按钮、阅读空间卡片底部按钮 的计算颜色
- **THEN** 四者的计算颜色 SHALL 完全相同

#### Scenario: 悬停态变亮且一致

- **WHEN** 用户依次把指针移到上述四类元素上
- **THEN** 每类元素的悬停计算色 SHALL 相同，且 SHALL 比其静息计算色更亮

#### Scenario: AI 图标保持常亮

- **WHEN** 对比状态栏 AI 图标与其它右侧图标的计算颜色
- **THEN** AI 图标 SHALL 使用强调色，且与其它图标的静息色不同

#### Scenario: 全屏按钮悬停不变蓝

- **WHEN** 用户把指针移到栏目右侧的全屏按钮上
- **THEN** 其悬停计算色 SHALL 等于同栏目「模式」「更多」「关闭」按钮的悬停色，SHALL NOT 为强调色

### Requirement: 页签右键菜单「关闭其他」图标可辨

页签右键菜单的「关闭其他」项 SHALL 渲染一个可辨识的单一图形：恰含一个实心叉形，并辅以表示「其余项」的短横线；SHALL NOT 渲染两个叉形，SHALL NOT 使用虚线描边。其图标 path SHALL 与「关闭」项不同。在 18px 渲染尺寸、1.7 描边下，构成该图形的笔画 SHALL NOT 相互粘连。

#### Scenario: 关闭其他只有一个叉

- **WHEN** 打开页签右键菜单并检查「关闭其他」项的图标
- **THEN** 该图标 SHALL 恰含一个叉形（两条交叉描边），SHALL NOT 含虚线描边，且 path 与「关闭」项不同

#### Scenario: 18px 下不粘连

- **WHEN** 以 18px 渲染「关闭其他」图标
- **THEN** 相邻笔画之间的最小间隙 SHALL 大于描边宽度，不出现连成色块的区域

### Requirement: 一键自动布局栏目

状态栏 SHALL 提供「自动布局」入口，位置紧邻主页图标右侧。触发后，应用 SHALL 依据当前栏目数量与各栏选中页签的文件类型重排工作区布局。

形状规则：1 栏保持单栏；2 栏为左右并排；3 栏为左侧主栏 + 右侧上下两栏；4 栏为 2×2；5 栏为左列 3 + 右列 2；6 栏为左列 3 + 右列 3；多于 6 栏按 3 列分行均分。除 2 栏的媒体优先情形外，同级比例 SHALL 均分。

媒体优先规则：媒体栏（图片 / 视频 / PDF）SHALL 优先获得面积更大的位置。当 2 栏中恰有一栏为媒体时，该栏 SHALL 占约 62% 宽度；3 栏时媒体 SHALL 位于左侧主栏；4 栏时媒体 SHALL 位于左上。

重排 SHALL NOT 改变页签归属：全部页签 SHALL 保留，页签在其原栏内的相对顺序 SHALL 保留，各栏的活动页签 `activeTabId` 与编辑模式 `editorMode` SHALL 保留，焦点栏 SHALL 保留。

#### Scenario: 单栏保持单栏

- **WHEN** 工作区只有 1 栏时用户点击自动布局
- **THEN** 工作区 SHALL 仍为 1 栏，页签与活动页签不变

#### Scenario: 两栏媒体优先

- **WHEN** 工作区有 2 栏，左栏为 Markdown、右栏为视频，用户点击自动布局
- **THEN** 两栏 SHALL 左右并排，视频栏宽度 SHALL 不小于工作区宽度的 60%

#### Scenario: 四栏成 2×2

- **WHEN** 工作区有 4 栏时用户点击自动布局
- **THEN** 四栏 SHALL 呈 2×2 布局，四栏宽高 SHALL 各约为工作区的一半（±2px）

#### Scenario: 三栏左主右双

- **WHEN** 工作区有 3 栏时用户点击自动布局
- **THEN** 布局 SHALL 为左侧一栏 + 右侧上下两栏，左侧栏宽度 SHALL 约为工作区的一半（±2px）

#### Scenario: 页签不丢失

- **WHEN** 任意栏数下用户点击自动布局
- **THEN** 页签总数 SHALL 与点击前相同，每栏的活动页签与编辑模式 SHALL 保持不变

### Requirement: 页签右键菜单关闭协议

页签右键菜单 SHALL 在以下任一来源发生时关闭：菜单外部的 `pointerdown`（document capture 阶段）、`Escape` 键、窗口失焦（`window blur`）、窗口滚动或尺寸变化。菜单内部判定 SHALL 使用菜单自身的 `data-tab-menu` 标记，SHALL NOT 以 `.fixed.z-50` 之类样式类名判定「菜单内部」。当菜单在跨文档（iframe）场景打开时，父窗口收不到内部事件，SHALL 以窗口失焦关闭并以下一次外部 `pointerdown` 兜底。关闭后 SHALL NOT 残留菜单节点。

#### Scenario: 外点关闭

- **WHEN** 用户右键页签打开菜单后点击菜单外部
- **THEN** `[data-tab-menu]` 节点数 SHALL 为 0

#### Scenario: Esc 关闭

- **WHEN** 菜单打开时用户按 `Escape`
- **THEN** `[data-tab-menu]` 节点数 SHALL 为 0

#### Scenario: 失焦与滚动关闭

- **WHEN** 菜单打开时窗口失焦，或页面发生滚动 / 尺寸变化
- **THEN** `[data-tab-menu]` 节点数 SHALL 为 0，回到页面后不残留菜单

### Requirement: 左边栏展开与固定快捷键

`⌘\` SHALL 始终切换左边栏可见性：折叠态切到钉住，钉住 / 悬停态切到折叠；折叠态按 `⌘\` SHALL NOT 进入沉浸阅读。`⌘⌥\` SHALL 切换固定：钉住 ↔ 悬停；折叠态按 `⌘⌥\` 时 SHALL 先展开为钉住。pin 按钮与边缘热区行为保持不变。

系统 SHALL 提供「固定隐藏」态与快捷键（`⌘⇧X`）：进入固定隐藏后左边栏箭头区域 SHALL 彻底消失，鼠标滑入触发区 SHALL NOT 显示左边栏；取消固定隐藏后箭头区域 SHALL 恢复，鼠标滑入触发区 SHALL 自动显示。设置中 SHALL 提供对应开关（`rail_pin_hidden`）。该快捷键 SHALL 在任何场景（含网格概览 / 预览打开时）均生效，SHALL NOT 与网格概览快捷键冲突。

#### Scenario: ⌘\ 展开与收起

- **WHEN** 左边栏处于折叠态时用户按 `⌘\`
- **THEN** `railState` SHALL 为 `pinned`；再按一次 `⌘\` 后 `railState` SHALL 为 `collapsed`

#### Scenario: ⌘⌥\ 固定切换

- **WHEN** 左边栏处于钉住态时用户按 `⌘⌥\`
- **THEN** `railPinned` SHALL 为 `true`；再按一次后 `railPinned` SHALL 为 `false`

#### Scenario: 固定隐藏彻底的箭头消失

- **WHEN** 用户进入左边栏固定隐藏态
- **THEN** 左侧箭头区域节点数 SHALL 为 0，鼠标滑入触发区 SHALL NOT 显示左边栏

#### Scenario: 取消固定隐藏恢复

- **WHEN** 用户取消固定隐藏
- **THEN** 箭头区域 SHALL 恢复，鼠标滑入触发区 SHALL 自动显示左边栏；设置开关写入 `rail_pin_hidden`

#### Scenario: 网格概览打开时快捷键仍生效

- **WHEN** 网格概览（或网格预览）处于打开状态，用户按 `⌘⇧X`
- **THEN** 固定隐藏状态 SHALL 切换（`rail_pin_hidden` 翻转），快捷键 SHALL NOT 被场景门吞掉

### Requirement: 页签右键菜单文件动作

页签右键菜单 SHALL 提供导出、打开文件位置、重新加载三项，并按以下顺序排列：导出位于「复制路径」之前，打开文件位置位于「复制路径」之后，重新加载位于「关闭」之前。重新加载 SHALL 以磁盘内容为准重灌文档页签视图：文档页签内容未变时 SHALL 仍执行重灌（视图有明确刷新反馈，SHALL NOT 静默无效果）；页签有未保存改动时 SHALL 先弹确认（提示将丢弃未保存改动），确认后以磁盘为准重灌，取消则不做任何事；浏览器页签的重新加载 SHALL 重新加载当前页面（走 BR-3 既有链路）。导出 SHALL 展开全部导出二级项并直接执行，SHALL NOT 跳转格头菜单；打印 SHALL 作为导出下方的独立菜单项出现，且 SHALL NOT 出现在导出二级项中。「导出」二级项 SHALL 在鼠标滑入时自动展开（无需点击）；指针移出「导出行 ∪ 导出二级面板」并集后 SHALL 收起（并集内保持可见）。「移动到」图标 SHALL 带向右箭头，且 SHALL 与「打开文件位置」图标不同（不同概念 SHALL NOT 复用同一图标形状）。

#### Scenario: 菜单项顺序

- **WHEN** 用户右键任一文件页签
- **THEN** 菜单项索引 SHALL 满足 `idx(导出) < idx(复制路径) < idx(打开文件位置)` 且 `idx(重新加载) < idx(关闭)`，三项各出现严格等于 1 次

#### Scenario: 重新加载重灌 MD 视图

- **WHEN** 用户对未改动（或已保存）的 MD 文档页签点「重新加载」
- **THEN** 视图 SHALL 以磁盘内容重灌（同步 revision 推进），SHALL NOT 出现点击无任何效果

#### Scenario: 脏页签确认后重灌

- **WHEN** 用户对有未保存改动的 MD 页签点「重新加载」并在确认弹窗中确认
- **THEN** 页签 SHALL 以磁盘内容重灌，未保存改动 SHALL 被丢弃；取消时 SHALL NOT 产生任何变化

#### Scenario: 取消菜单无残留

- **WHEN** 用户打开右键菜单后按 Esc 或点击外部
- **THEN** 菜单节点数 SHALL 严格等于 0

#### Scenario: 导出就地展开

- **WHEN** 用户右键文件页签并点击「导出」
- **THEN** 同一菜单 SHALL 就地出现导出二级项，右键菜单 SHALL NOT 关闭后跳到格头菜单

#### Scenario: 打印入口独立

- **WHEN** 用户右键文件页签并查看菜单
- **THEN** 「打印」SHALL 位于「导出」正下方且二者为同级项；打开导出二级项后其中 SHALL NOT 含「打印」

#### Scenario: 导出 hover 展开二级

- **WHEN** 用户把指针滑入「导出」行
- **THEN** 导出二级项 SHALL 自动出现；指针移出父项后二级项 SHALL 仍可见

#### Scenario: 导出并集内保持可见

- **WHEN** 用户把指针从「导出」行滑入其二级项
- **THEN** 导出二级项 SHALL 保持可见

#### Scenario: 移出并集后收起

- **WHEN** 用户把指针移出「导出行 ∪ 导出二级面板」并集
- **THEN** 导出二级项节点数 SHALL 为 0

#### Scenario: 移动到图标不重复

- **WHEN** 用户打开页签右键菜单
- **THEN** 「移动到」与「打开文件位置」的图标 path SHALL 不同

#### Scenario: 移动到图标带右箭头且不重复

- **WHEN** 用户打开页签右键菜单
- **THEN** 「移动到」图标 SHALL 含向右箭头，其 path SHALL 与「打开文件位置」不同

### Requirement: 左右栏切换图标

应用 SHALL 在 macOS 红绿灯右侧紧邻提供全局「左边栏」图标（`panelLeft`），点击或 `⌘\` SHALL 切换阅读空间栏显示 / 隐藏，展开态高亮、收起态常规色；该图标 SHALL 在所有场景（含栏隐藏、媒体/pane 满宽）可见，SHALL NOT 压住红绿灯或页签。应用 SHALL 在窗格最右侧提供全局唯一「右边栏」图标（`panelRight`），点击或 `⌘⇧A` SHALL 切换右侧 Agent 边栏；多 pane 时 SHALL NOT 复制到每个 pane header。

#### Scenario: 左栏图标切换

- **WHEN** 用户点击标题栏左侧「左边栏」图标
- **THEN** 阅读空间栏 SHALL 在显示 / 隐藏之间切换，图标 SHALL 反映当前态

#### Scenario: 右栏图标唯一且稳定

- **WHEN** 用户点击窗格最右侧「右边栏」图标
- **THEN** 右侧 Agent 边栏 SHALL 开合，图标位置 SHALL 在所有 pane 布局下唯一且稳定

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

