## MODIFIED Requirements

### Requirement: E-10 编辑器大纲浮层

编辑模式与预览模式 SHALL 在内容区右上角提供大纲入口；入口按钮的右缘 SHALL 与栏目头右侧操作区的右缘对齐（误差 ≤1px）。大纲入口按钮 SHALL 为 28×28 的方形圆角图形：未钉住态 SHALL NOT 绘制边框（计算 `border-width` 为 0），背景透明；钉住态 SHALL 显示 1px 细边框与强调色系背景。悬停 SHALL 展开浮层，点击按钮 SHALL 钉住，Esc 与点击浮层外部 SHALL 收起。浮层未钉住时 SHALL NOT 绘制边框；钉住态 SHALL 绘制 1px 细边框。浮层 SHALL 列出当前页签文档的全部 ATX 标题（`#`–`######`），SHALL 跳过围栏代码块（``` 与 ~~~，含未闭合围栏）内的行，并按层级缩进显示。文档不含任何 ATX 标题时 SHALL NOT 渲染大纲入口。

**层级标识**：每个大纲项 SHALL 持有层级标识节点（`H{n}` 徽标）；标识默认隐藏，仅鼠标悬入的那一项 SHALL 显示其标识，其余项标识 SHALL 保持隐藏。标识颜色 SHALL 取比次级文字色更浅一档的语义色（`docs/design/system/spec.md` §6），SHALL NOT 与标题文字抢眼。**拖动大纲条目时 SHALL 渲染插入位置指示条**（落点指示条，随指针位置实时移动，松手后消失），SHALL NOT 只渲染 ghost / 占位轨迹；松手后正文顺序 SHALL 按新大纲顺序同步（编辑/预览均生效），SHALL NOT 只改显示顺序而正文不动。点击大纲项 SHALL 把内容区滚动到对应标题：编辑/源码模式按文档行号定位并置于视口顶部，预览模式按标题元素滚到容器顶部。切换页签或编辑模式后，浮层 SHALL 只反映当前页签的标题。

**滚动高亮**：正文滚动时，大纲 SHALL 自动高亮当前视口顶部的标题（编辑/源码订阅 CM6 viewport，预览订阅滚动容器），当前项 `data-current` SHALL 为 `true`；该高亮 SHALL 与点击跳转的高亮同一状态。

**级别字体**：每个大纲项的计算 `font-family` SHALL 等于该级别对应的标题字体变量值（`--heading-h{n}-font`，未配置回落 `--type-font-sans`）；SHALL NOT 使用 `inherit`。

**高度自适应**：浮层高度 SHALL 随所在窗格高度自适应——窗格变高 / 变矮后，浮层可用高度 SHALL 跟随变化，SHALL NOT 因拖拽后的写死内联高度而停止适配；高度上限 SHALL 取配置上限与窗格可用高的较小者。

**指示条缩放**：拖动条目时，插入位置指示条相对列表内容盒的偏移 SHALL 按关爱缩放（`panelZoom`）换算后再落地，使指示条 SHALL 贴住指针所指条目、与 ghost 保持恒定间距；SHALL NOT 因缩放 ≠ 1 而随指针漂移。

**浮层分层**：浮层 SHALL 使用设计系统 §5 的浮层档阴影 `--shadow-panel`，与正文纸面形成清晰上下层；钉住态 SHALL 显示 1px `--app-border` 边界，未钉住态 SHALL NOT 绘制边框。

#### Scenario: 大纲按钮与栏目操作区右缘对齐

- **WHEN** 测量大纲入口按钮右缘与栏目头「更多操作」按钮右缘
- **THEN** 两者差值 SHALL ≤1px

#### Scenario: 未钉住无边框

- **WHEN** 大纲未钉住
- **THEN** 按钮计算 `border-width` SHALL 为 0px，浮层计算 `border-width` SHALL 为 0px

#### Scenario: 钉住细边框

- **WHEN** 用户点击大纲按钮钉住
- **THEN** 按钮与浮层的计算 `border-width` SHALL 均为 1px

#### Scenario: 列出标题并跳过代码块

- **WHEN** 用户悬停大纲按钮，文档含 `# 第一章` 与一个包含 `# 代码里的井号` 的围栏代码块
- **THEN** 浮层 SHALL 只列出真实标题，不得出现代码块内的行

#### Scenario: 点击跳转

- **WHEN** 用户点击大纲里的第二个标题
- **THEN** 编辑区 SHALL 滚动到该标题行，且该行位于内容区顶部附近

#### Scenario: 同名标题

- **WHEN** 文档含两个文本相同的标题
- **THEN** 点击第二个大纲项 SHALL 跳到第二个标题，不得跳到第一个

#### Scenario: 多页签跟随

- **WHEN** 用户切换到另一篇文档
- **THEN** 大纲 SHALL 只列出新页签的标题

#### Scenario: 按钮形态与钉住底色

- **WHEN** 大纲按钮未钉住 / 已钉住
- **THEN** 未钉住时 SHALL 为透明底的方形圆角图形；钉住时 SHALL 显示背景色

#### Scenario: 钉住显示细边框

- **WHEN** 用户点击钉住大纲浮层
- **THEN** 浮层边框宽度 SHALL 为 1px

#### Scenario: 每项持有层级标识

- **WHEN** 文档含三个连续的同级二级标题
- **THEN** 每个大纲项 SHALL 各持有一个 `H2` 层级标识节点（共 3 个），SHALL NOT 只在首个项渲染

#### Scenario: 标识仅悬停项可见

- **WHEN** 用户未悬入任何大纲项
- **THEN** 可见的层级标识节点数 SHALL 为 0；鼠标悬入某一项后，仅该项标识 SHALL 可见

#### Scenario: 标识颜色更浅

- **WHEN** 用户查看层级标识
- **THEN** 其计算 `color` SHALL 等于 `docs/design/system/spec.md` §6 中比次级文字色更浅一档的语义色解析值，SHALL NOT 等于标题文字色

#### Scenario: 拖动出现插入位置指示条并同步正文

- **WHEN** 用户拖动一个大纲条目到新的层级位置
- **THEN** 拖动期间 SHALL 出现插入位置指示条并随指针移动；松手后指示条消失，正文顺序 SHALL 与新大纲顺序一致（状态往返可验证）

#### Scenario: 滚动高亮当前标题

- **WHEN** 用户滚动正文使视口顶部进入第二个标题
- **THEN** 大纲中第二个标题项的 `data-current` SHALL 为 `true`，其余项 SHALL 为 `false`

#### Scenario: 大纲项按级别用标题字体

- **WHEN** 用户为 H2 配置标题字体 B 并打开大纲
- **THEN** 二级标题项的计算 `font-family` SHALL 等于 `--heading-h2-font` 的值（即字体 B），SHALL NOT 为 `inherit`

#### Scenario: 高度随窗格自适应

- **WHEN** 用户拖动大纲面板下缘调高后，再调高 / 调矮所在窗格
- **THEN** 浮层可用高度 SHALL 跟随窗格高度变化，SHALL NOT 保持拖拽后的写死高度而不适配

#### Scenario: 指示条贴住指针所指条目

- **WHEN** 用户在关爱缩放 ≠ 1 下拖动大纲条目
- **THEN** 插入位置指示条相对列表内容盒的偏移 SHALL 按缩放换算，指示条与 ghost 的间距 SHALL 保持恒定，SHALL NOT 随指针漂移

#### Scenario: 浮层与正文分层

- **WHEN** 用户打开大纲浮层
- **THEN** 浮层计算 `box-shadow` SHALL 为设计系统 §5 的 `--shadow-panel` 解析值，与正文纸面形成上下层；钉住态浮层 `border-width` SHALL 为 1px

### Requirement: E-45 列表层级缩进与编号一致性

列表 Tab/Shift-Tab SHALL 按当前 marker 宽度递进/回退，非列表行 SHALL 保持默认行为。深度上限 SHALL 为 6。空项回车 SHALL 三态判定：空项且有子项 → 退一层；空项且无子项 → 退出列表；非空项 → 同级新项。有序列表编号 SHALL 在编辑态按**块树兄弟序列**计算显示（run 起点 + 显式 seq），并在列表结构变化（回车、缩进、删除、转换）时同步重写源码字面量，使编辑态与预览一致。嵌套深度 SHALL 从块树的父子关系推导，行首缩进量仅作为建树输入之一。

**第 3 层续写**：第 3 层（含）以上无序列表项在非空续写回车时，新行 SHALL 以正确的缩进与标记插入，文字 SHALL 跟在标记之后；SHALL NOT 出现文字跑到标记之前、缩进丢失或层级显示异常。

#### Scenario: 缩进到第六层

- **WHEN** 用户在同一列表项上连续按 5 次 Tab
- **THEN** 该项深度 SHALL 等于 5（相对首层），第 6 次 Tab 后深度不再增加（上限 6）

#### Scenario: 空项逐级退出

- **WHEN** 用户在一个有子项的空列表项上按回车，随后在无子项的空项上按回车
- **THEN** 第一次回车后该项退一层且子项保留；第二次回车后该项退出列表成为同级段落，列表项数减少 1

#### Scenario: 编号随结构重算

- **WHEN** 用户在两个有序项之间插入一个新项并回车
- **THEN** 编辑态显示编号 SHALL 依次为 1、2、3，源码中的有序编号字面量 SHALL 与显示一致

#### Scenario: 第 3 层无序列表续写

- **WHEN** 用户在第 3 层无序列表项输入文字后按回车
- **THEN** 新行 SHALL 以第 3 层缩进与无序标记插入，文字 SHALL 跟在标记之后；SHALL NOT 出现文字位于标记之前或第 3 层层级显示异常
