# 设计 — editor-feedback-1218

spec issue: #2827；输入对账（七列）已固化在该 issue `## 输入对账` 段。

## 决策

### D1 页签「重新加载」两层空转（对账 #1）

`TabBar.tsx` reload case 对脏页签直接 `return false`（点了没反应）；`stores/index.ts` `withTabContent` 内容未变时早退不推 `contentRevision`，`ContentArea` 同步 effect 以 revision 为门，MD 视图永不重灌。修复：① 菜单项改名改 `src-tauri/src/resources/menus.default.json`（唯一数据面）；② reload 语义 = 以磁盘为准：脏页签先弹确认（丢弃未保存改动警告），确认后 `open_file_direct` 重读并强制推 revision（含内容未变场景，实现取最小 diff：bump revision 或同步 effect 认 dirty 变化）；③ 同步 navigation 条款「刷新」表述与顺序约束（`idx(重新加载) < idx(关闭)`）。

### D2 滚动黑区（对账 #2）

黑底 = WKWebView rubber-band 露出无底色层：`.content-scroll` 无 background、`html/body` 无背景，深色 `--app-bg` #131316 近黑。修复：预览 `.content-scroll` 与浏览器页签容器补 `overscroll-behavior-y: contain`；`html/body` 铺 `background: var(--app-bg)` 兜底（两处都改，防单一容器结构变化复发）。PR #2809 今日已修浏览器侧「回弹黑区」，开工前须在最新构建真机复现定性（可能只是旧构建未更新）；若 #2809 已覆盖浏览器侧，本票只补预览侧与 body 兜底。WKWebView 特性，headless 不复现，交付标注「需真机确认」。

### D3 新增手柄菜单锚定（对账 #3）

空行「+」hover 路径用 `event.clientX/clientY` 构造零尺寸 anchor（block-handle.ts 空行分支），菜单随鼠标抖动。修复：anchor 改手柄元素 `getBoundingClientRect()`（横向贴手柄右缘、纵向随手柄中心），`slash.ts` 已支持 anchorRect → `align:"right"` 放置；按压路径（`onAddPointerDown` → `openSlashMenuAtCursor` 按光标定位）一并改为同锚点。与块转换菜单 `block-menu.ts anchorRectAt` 口径对齐。

### D4 转换手柄统一顶部对齐（对账 #4）

现实现两条定位分支：行盒块（标题/段落/列表）贴行盒顶部；WIDGET_SELECTOR 块（table/callout/blockquote）贴卡片矩形垂直居中。用户裁定「默认顶部对齐」为原设定。修复：WIDGET_SELECTOR 分支改 `widget.top`（顶部对齐），引用容器内嵌套分支同步改；mermaid 分支与图片/视频手柄不动（E-17 锚点：图片/视频手柄纵向中心与标题手柄差 ≤2px，以标题手柄为参照系仍满足）。长块（表格/标注）手柄在顶部可见性不变。

### D5 块型判定三处漏判（对账 #6）

图标映射表（BLOCK_ICON_NAME）本身正确；错在 `block-model.ts` 块型判定：任务列表项被归为 list（走 list 分支返回 DisorderListOutlined）、视频未被 `isImageOnlyParagraph` 识别（落 paragraph 返回 FormatParagraphOutlined）、引用块未被 `classifyBlockNode` 识别（落 paragraph）。修复三处判定，以中汽文档为回归样本（视频块带 `{width=588}` 属性——疑似带属性导致漏判，开工前独立复现定根因，DQ-2）。

### D6 任务列表四子缺陷（对账 #7）

- **缩进量级**：`indentList` 插入 markerLen 个空格（任务行 6 个）与 CSS 每级 1.5em 失配。改为与 CSS 一致的步长（每级 2 空格 × 树深度，或对齐既有 outdentList 移除量——开工前先测现值再定最小改法），保证「Tab 一次 = 视觉一级」。
- **光标落点**：checkbox 为 replace widget，光标可落 widget 前。点击行右侧/Tab 后应落 checkbox 之后正文首；在 widget 命中或行点击处理中显式归位（不新增拦截面，遵循「事件拦截先证明被执行」教训）。
- **行首退格**：`smartBackspace` 仅处理行尾去标记；行首（含 checkbox 前）退格交回 `deleteCharBackward` 合并上行。改为行首时先退层（outdent），退无可退才合并。
- **深度真相源**：编辑态 `listLineDepths`（Lezer 树深度，缺位回落行启发 floor(indent/2)）与预览 marked 缩进解析不一致（2 空格任务行：编辑态 depth1、预览顶层）。统一两侧口径；预览嵌套任务符号 = `reader.css` 的 `li:has(> input[type=checkbox])` 因 marked loose 列表把 checkbox 包进段落而失配 → 选择器放宽（`li:has(input[type=checkbox])`）。与 1.6 共享 list-number.ts/list.ts，1.7 Blocked by 1.6。

### D7 下划线恢复默认（对账 #8）

面板「恢复默认」走 `underlinePatchText` restore 分支（剥与选区相交的下划线标签）。失效疑点：带 style 属性标签的匹配、最长公共前后缀 diff 的区间错位、`scanUnderlineCurrent` 只扫第一个标签。修复：restore 分支按标签对（含属性）整体剥离；diff 改为按命中标签区间直接构造 changes（弃公共前后缀推断）；折叠选区先扩到所在标签对再删。单测覆盖带 style 标签样本（中汽文档 L19-23 形态）。PR #2340 已登记的 toggleWrap 欠账属单元格路径（table-interaction-v2 域），本票只核对口径不跨域修复。

### D8 格式刷状态机（对账 #9，P0 卡死）

根因链：`applyMarks` 的 `paintWrap` 每次 dispatch 重设选区 → `update(selectionSet)` 再触发 → 锁定态连刷循环；`underlinePatchText` 是 `0..doc.length` 整篇重写（殃及后续段落含任务符号）；无段落边界与重入守卫 → 卡死。修复：① painter 触发链加重入守卫（dispatch 前标记 in-progress，`update` 中跳过）；② `paintWrap`/`underlinePatchText` 收敛为选区所在行/段落邻域（`doc.lineAt` 夹取），禁整篇重写；③ 单击态刷完即 release 保持；④ 锁定态粘滞终止条件显式化（Esc / 点击格式刷按钮 / 失焦退出）。9c「下滑图标变红」现代码无红色工具条态（最近似为轮盘 hub 激活态蓝紫）——随本票真机复现排查，独立根因另开票。

### D9 撤销不弹工具条（对账 #10）

`scheduleShow` 分支无 undo 守卫：undo 重放选区 → `update(selectionSet)` → 90ms 弹条。修复：`update` 中检查事务 `userEvent` 注解（undo/redo）或 history 字段，undo/redo 触发的 selectionSet 不 scheduleShow；`floating-toolbar.ts` 与 `horizontal-toolbar.ts` 两处同步。Blocked by 1.9（同文件浮动工具条，顺序消化冲突）。

## 数据面

<!-- 落点契约（docs/agents/data-surface.md §三）；本批命中信号：菜单项（menus.default.json 路径与「菜单项」文案）；floating-toolbar.ts 在 DATA_SURFACE_PATHS 但本批改动为行为修复（状态机/守卫），非可配置面，票面写「无」 -->

本批唯一真实数据面：页签右键菜单项 label（「刷新」→「重新加载」）。格式刷/工具条/手柄改动均为行为修复，不触任何可配置面。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1 | 「重新加载」 | 菜单项名称变更先有 design 决策与 spec delta 条款（navigation 页签右键菜单文件动作，合并后 sync） |
| 存储 | src-tauri/src/resources/menus.default.json | tab-reload label | label 唯一默认源；只改 label 不改 action/order/icon |
| 校验 | src-tauri/src/surfaces.rs | validate_menu_item | 菜单 group ∈ MENU_GROUPS、字段完整、未知 action 过滤（改名不触发新校验路径，跑既有校验确认 0 告警） |
| 桥接 | src/lib/dataSurfaces/store.ts | getMenuItems | 按 group 取生效项，顺序即渲染顺序（不改桥接，回归确认） |
| 消费 | src/components/TabBar.tsx | useMenuItems("tab-context") | 菜单项从数据面渲染，代码按 action 分派（label 变化自动生效） |
| 回滚 | src-tauri/src/resources/menus.default.json | git revert 单文件 | 缺省回落：menus.default.json 即出厂默认源，revert 单文件恢复「刷新」文案；无用户数据，无需快照 |

## 验证策略

- 单测（vitest，真实链路）：D1 store 重灌链、D5 块型判定、D6 缩进/退层/深度、D7 restore 剥离、D8 状态机迁移纯函数、D9 守卫。
- e2e（Playwright）：D3 菜单锚定位置断言（计算样式）、D4 手柄对齐断言（计算样式差 ≤2px）、D6/D7 任务与下划线交互、D8 格式刷单击/双击行为。
- 真机（`npm run tauri dev` 手动点验）：D2 滚动黑区（WKWebView rubber-band）、D8 真机卡死复现场景与「变红」图标、D3 hover 手感。交付说明标注「需真机确认」项。
- 回归样本：中汽文档 L19-23（带 style 下划线）、L26-33（缩进任务/嵌套空任务）、L56（带 width 属性视频）、L42-54（嵌套 callout——1.5 暂缓除外）。
