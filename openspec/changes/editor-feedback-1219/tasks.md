# 任务 — editor-feedback-1219

> 1 任务 = 1 票；票标题前缀 `[change=editor-feedback-1219/<任务号>]`。
> 视觉锚点：`ledger:文档属性面板`（1.x）/ `design-system:§5`（表格）/ `ledger:表格边界 pin 与列宽`（表格）/ `design-system:§6`（引用）/ `ledger:页签条`（格头与页签）/ `ledger:文字工具条`（粘贴）。
> 依赖：7 票中 1.1 与 2.1 共享 DocPropertyBar 逻辑文件但改区间不同（1.1 改类型列表常量、2.1 改头部 CSS/token），可并行；5.1 与 6.1 均触 navigation delta 但分别改 PaneTreeView/TabBar 与 CSS，可并行；7.1 独立。全部无阻塞依赖。
> **QG-6 集成 checkpoint**：共 7 票（≥6），在 4 票合并后与 7.1 完成时各执行一次集成 checkpoint（合并到集成分支 → 构建 → 浏览器打开一次验证已交付项）详见 7.1 票面。

## 1. 文档属性：恢复「单选」字段入口

- [ ] 1.1 `[change=editor-feedback-1219/1.1]` 新增字段与改类型菜单恢复「单选」，排在「开关」之前
  - 用户可见结果：打开文档属性「添加字段」选择区或字段类型菜单，出现「单选」项且位于「开关」之前；选择后按单选语义（键入值或 ▾ 选项菜单）编辑并写回字符串，既有单选字段照常显示与编辑
  - 移除 `DocPropertyBar.tsx` 的 `PICKABLE_TYPES` 对 `select` 过滤（统一用注册表 13 项，顺序保持 标签→单选→多选→开关）；同步修订 doc-property-panel delta P-3（隐藏→列出单选且开关前、项数 12→13、场景改名）；改既有断言「无单选」的单测/e2e 为「含单选」并保留既有单选字段回归
  - e2e：打开属性面板→添加字段选择区出现 `[data-type="select"]` 1 项且顺序在 `[data-type="boolean"]` 之前；改类型菜单同断言；取消选择后无残留改动；存量单选字段仍可键入/下拉提交
  - **数据面**: 无
  - **视觉锚点**: `ledger:文档属性面板`

## 2. 文档属性：标题栏高度减半

- [ ] 2.1 `[change=editor-feedback-1219/2.1]` B 精排文档属性标题栏高度减半
  - 用户可见结果：文档属性面板顶部「文档属性」标题栏高度缩为现状约一半（约 18px），折叠三角与更多按钮仍可点、标题不溢出；A 一行条形态外观不变
  - 先补 design-system §7.2 `--dpb-head-height` 条款与 decisions.md 台账一行；`tokens.css` 定义 token；`.dpb-b-head` 改用 token 高度与 `padding: 0 12px; align-items:center`，折叠三角/更多按钮热区≥18px；调整双击标题栏折叠与更多菜单定位的 e2e 落点
  - e2e：计算样式断言 `.dpb-b-head` 高度 = 18px（±2px，改前约 36px 的一半）；折叠三角/更多菜单可点击且功能正常；标题文字不裁剪（scrollHeight ≤ clientHeight）；A 形态标题行高度不变
  - **数据面**: 无
  - **视觉锚点**: `design-system:§7.2;ledger:文档属性面板`

## 3. 编辑态表格顶部不占位

- [ ] 3.1 `[change=editor-feedback-1219/3.1]` 编辑态表格上方不再预留额外空间
  - 用户可见结果：编辑态表格紧贴上文（无 28px 顶部预留空白），表格上方不再有大块空档；悬停表格时行列插入 pin 仍正常显示且可点击插入
  - `.cm-table-wrap` 顶部 padding 归零（保留底部）；核对 `<!-- table-widths -->` 注释行隐藏不占行高；pin 绝对定位溢出显示与命中不变；editing 新增「编辑态表格顶部无预留留白」条款与场景
  - e2e：`.cm-table-wrap` 计算 `padding-top` = 0px；上文到表格上缘间距 ≤ 既有 margin（不含 28px）；悬停表格 pin 节点仍出现且点击可插入行列；取消悬停后 pin 节点 0 个残留
  - **数据面**: 无
  - **视觉锚点**: `design-system:§5;ledger:表格边界 pin 与列宽`

## 4. 引用块默认宽度与正文一致

- [ ] 4.1 `[change=editor-feedback-1219/4.1]` 引用块默认宽度与正文文字列同宽
  - 用户可见结果：编辑态引用卡片与预览态引用块的外沿宽度与正文段落一致（左右缘与正文对齐），不再比正文宽出 2em
  - `.cm-quote-container` 与 `.preview-content blockquote` `max-width` 改为 `var(--type-measure)` + `box-sizing: border-box`，内边距内收；缩进档算式同步；editing E-8 delta 修订引用条款并补场景；注明与 #893 关系（仅引用块）
  - e2e：宽窗下编辑态引用外沿宽与 `.cm-line` 正文宽差 ≤2px、预览态 blockquote 与段落宽差 ≤2px；编辑/预览左右缘差 ≤2px；取消/清空引用块后其他块宽无残留变化
  - **数据面**: 无
  - **视觉锚点**: `design-system:§6`

## 5. 格头关闭与预览/编辑切换收进更多菜单

- [ ] 5.1 `[change=editor-feedback-1219/5.1]` 格头模式切换与关闭移入 ⋯ 菜单（数据面）
  - 用户可见结果：格头不再有独立预览/编辑切换按钮和关闭按钮；点开格头 ⋯ 菜单可见「预览或编辑切换」与「关闭此格」两项（可关闭格才有），点击后分别切换当前格预览/编辑模式与关闭该格；全屏按钮仍在格头
  - `menus.default.json` pane-header 组新增 `pane-mode-toggle` / `pane-close`；`commands.default.json` 补动作 id 使 `surfaces.rs` `validate_menu_item` 放行；`paneHeaderMenu.ts` 动作联合与 `PaneTreeView.tsx` `runMenu` 接线；移除独立按钮；navigation delta 修订格头与菜单项集场景；mock 同步；e2e 覆盖计算样式与动作
  - e2e：打开格头页面断言模式切换按钮/关闭按钮节点数 0、全屏与 ⋯ 各 1；打开 ⋯ 菜单含两项各 1（可关闭格）；点击切换后模式在 preview→edit 间迁移；点击关闭此格后该格从布局消失（可关闭格）；单格时关闭项不出现或不可用；未知菜单项仍被过滤无残留
  - **数据面**: 规格,存储,校验,桥接,消费,回滚
  - **视觉锚点**: `ledger:页签条`

## 6. 页签间距取消

- [ ] 6.1 `[change=editor-feedback-1219/6.1]` 相邻页签文件名之间取消 32px 间距
  - 用户可见结果：多个页签相邻时胶囊紧邻、不再留 32px 空隙（页签内边距、图标与标题间距保留）；页签文本仍可读、硬裁规则不变
  - `TabBar.tsx` `.tab-strip` `gap-8` → `gap-0`；navigation delta 修订相邻页签间距 32px→0 与相关场景；更新既有间距断言补齐 0px 断言
  - e2e：打开多页签页面断言相邻 `[role=tab]` 胶囊间距 = 0px（±1px，改前 32px）；取消选中/窄窗收缩时相邻页签不重叠、不溢出；页签内边距与标题裁剪行为无残留回归
  - **数据面**: 无
  - **视觉锚点**: `design-system:§7.5;ledger:页签条`

## 7. 跨格式粘贴按目标文档格式规范化

- [ ] 7.1 `[change=editor-feedback-1219/7.1]` 富文本粘贴按目标文档格式落地，不卡住不外露格式符号
  - 用户可见结果：从 Word/网页复制带格式文字粘进 MD 编辑态，得到合法 Markdown 渲染结果（如粗体显示为粗体，不出现 `<b>`/`<p>` 原始标签字符）；粘进 HTML 可视化编辑得到安全 HTML（无 script/style/on*）；粘进表格单元格或属性字段为纯文本（无标签符号）；空剪贴板/超大剪贴板不卡住、不崩溃
  - 新增 `pasteNormalize` 纯函数（目标 markdown/html/plain，输入 html+plain，白名单转换 + 规模/节点上限 + 纯文本清洗）；接线 CM6 `ContentArea.tsx` paste、`HtmlVisualEditor.tsx` paste、`table.ts` 单元格 contenteditable paste、属性字段纯文本路径；editing 新增「跨格式粘贴按目标文档格式规范化」条款与场景
  - e2e/单测：打开页面向 MD 编辑态粘贴带 HTML 的剪贴板（`<b>粗</b><p>段</p>`）源码不含 `<b>`/`<p>` 且渲染出格式；HTML 可视化粘贴剥 script/on*；表格单元格与字段粘贴结果为纯文本无标签残留；空/1MB 富文本粘贴在 1s 内完成不卡住；取消/清空后文档无残留
  - **数据面**: 无
  - **视觉锚点**: `ledger:文字工具条`

> **QG-6 集成 checkpoint**：本票 7.1 完成（累计第 7 票）时合并到集成分支并构建 + 浏览器打开验证 7 项交付；第 4 票合并时执行一次中间集成 checkpoint（见 tasks 注记）。
