# 验收锚点 — editor-feedback-1219

> 无原型 change；锚点来源全部为用户一手观察（spec issue #2875 输入对账 #N）与显式设计决策（design.md D-N）。断言含具体期望值与来源。

## R-1 文档属性恢复单选字段入口（对账 #6c）

「添加字段」选择区与修改类型菜单重新列出「单选」且位于「开关」之前。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 新增字段选择区含单选且位于开关前 | 添加字段选择区 `[data-type="select"]` 节点数 = 1；其 DOM 顺序在 `[data-type="boolean"]`（开关）之前；选择区项数 = 13 | 一手观察:对账#6c |
| A-1.2 | exact | 修改类型菜单含单选且既有单选字段可用 | 修改类型菜单 `[data-type="select"]` 节点数 = 1 且位于 `[data-type="boolean"]` 之前；既有 select 字段值显示不变、提交写回字符串 | 一手观察:对账#6c |

## R-2 文档属性标题栏高度减半（对账 #6d）

B 精排标题栏高度减为现状约一半且控件仍可操作。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | B 精排标题栏高度为现状一半 | `.dpb-b-head` 计算高度 = 18px（容差 ±2px；改前约 36px）；标题文字 `scrollHeight` ≤ `clientHeight` | 一手观察:对账#6d;决策:D2 |
| A-2.2 | state-machine | 折叠与更多菜单仍可交互 | 点击折叠三角 → 面板进入 collapsed 态且字段行数 = 0；点击更多按钮 → 菜单节点数 ≥ 1 且按钮未被裁剪 | 决策:D2 |

## R-3 编辑态表格顶部不占位（对账 #7）

编辑态表格上方无 28px 预留空间，pin 仍可命中。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 表格容器顶部无预留留白 | `.cm-table-wrap` 计算 `padding-top` = 0px；表格上缘到上文内容的垂直间距 ≤ 既有 `margin`（不含 28px 预留） | 一手观察:对账#7;决策:D3 |
| A-3.2 | state-machine | 插入 pin 仍可命中并插入 | 悬停表格后 `.cm-table-pin` 节点数 ≥ 1；点击列 pin 后表格列数增加 1；指针离开表格后 `data-pe-on` 属性为空（pin 不可见） | 一手观察:对账#7 |

## R-4 引用块默认宽度与正文一致（对账 #8）

编辑态引用卡片与预览态 blockquote 默认外沿宽度与正文同宽。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 两态引用默认与正文同宽 | 编辑态 `.cm-quote-container` 宽与正文 `.cm-line` 宽差 ≤ 2px；预览态 `blockquote` 与正文段落宽差 ≤ 2px；改前差 ≈ 2em（> 30px） | 一手观察:对账#8 |
| A-4.2 | exact | 两态引用左右缘对齐且不扩散 | 编辑态引用左缘 x 与预览态差 ≤ 2px、右缘 x 差 ≤ 2px；引用块清空后其他块宽度变化 = 0px | 一手观察:对账#8 |

## R-5 格头关闭与预览/编辑切换收进更多菜单（对账 #9）

格头不再单列模式与关闭按钮，动作迁入格头 ⋯ 菜单并走数据面。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 格头不单列模式与关闭按钮 | `.pane-header` 内独立模式切换按钮与 `[data-testid="pane-close"]` 节点数 = 0；全屏按钮与 ⋯ 菜单按钮各 = 1 | 一手观察:对账#9;决策:D5 |
| A-5.2 | state-machine | 更多菜单含两项且动作生效 | 打开 `[data-testid="pane-menu"]`：`[data-menu-item="toggleMode"]` = 1 项、`[data-menu-item="closePane"]` = 1 项；点击 toggleMode 后模式从 preview 变为 edit；点击 closePane 后可关闭格从窗格树移除 | 一手观察:对账#9 |

## R-6 页签间距取消（对账 #10）

相邻页签间距由 32px 改为 0px，收缩时无重叠。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 相邻页签间距为 0 | 相邻 `[role="tab"]` 胶囊 rect 间距 = 0px（容差 ±1px；改前 = 32px）；页签内边距 > 0px 保留 | 一手观察:对账#10 |
| A-6.2 | state-machine | 取消与窄窗下无重叠残留 | 取消页签选中后相邻间距仍 = 0px；窗格变窄后相邻页签 rect 交集宽 = 0px 且页签条不溢出容器 | 一手观察:对账#10 |

## R-7 跨格式粘贴按目标文档格式规范化（对账 #11）

富文本按目标文档格式落地、不卡住、不外露格式符号。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | exact | MD 粘贴富文本转合法 Markdown | 剪贴板 `<b>粗</b><p>段</p>` 粘入 MD 编辑态：源码含 `**粗**`，原始 `<b>` 与 `<p>` 标签字符数 = 0；页面可见文本不含标签字符 | 一手观察:对账#11;决策:D7 |
| A-7.2 | exact | HTML 与纯文本目标规范化 | HTML 可视化编辑粘贴结果含 `<script>` 数 = 0、`on*` 属性数 = 0；表格单元格与属性字段粘贴结果含 `<` 标签数 = 0 | 一手观察:对账#11 |
| A-7.3 | state-machine | 空与超大剪贴板不卡住 | 空剪贴板粘贴后文档字节变化 = 0 且无异常；1MB 富文本粘贴在 1000ms 内完成且文档残留标签字符数 = 0 | 决策:D7 |
