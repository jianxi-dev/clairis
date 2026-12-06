## 背景与问题

正文的所见即所得来自 CM6 装饰作用在可编辑文档流上（`src/editors/decorations/*` 产出 Decoration 范围）。分栏（`ColumnsWidget`，`columns.ts:584`）、高亮块（`CalloutWidget`，`callout.ts:645`）、表格（`TableWidget`，`table.ts:1926`）整块被 `Decoration.replace` 换成 widget，widget 内部是普通 DOM，CM6 装饰到不了，只能用 `<textarea>`/`<input>` 显示源码。引用块（`quote.ts:43`）是纯行装饰、内容仍在文档流，因此天然所见即所得——这是目标形态。

范围（已对账）：分栏、高亮/标注接入嵌套编辑器；引用验证；表格由 `table-interaction-v2/1.6`（#2148）contenteditable 覆盖；公式/文档属性不做。

## D1 统一原语：嵌套 CM6 EditorView

在容器 widget 内按需挂载一个真正的嵌套 `EditorView`，其文档即该容器内容的 Markdown 源码。可行性已由探针 `src/__tests__/editor/nested-editor-probe.test.ts` 证明（7/7：创建、dispatch、`findFromDOM`、互不干扰、destroy、多实例、`eq` 冻结）。关键约束：

- 装饰必须用 `StateField` + `EditorView.decorations.from(f)`，不得用 `EditorView.decorations.of(...)` 静态 facet（探针踩坑：会抛 `Cannot read properties of undefined (reading 'isEmpty')`）。
- widget 的 `eq` 必须在编辑打开期间返回 `true`（冻结），否则文档位移引发的重建会摘掉持有焦点的嵌套视图。

新增 `src/editors/container-editor.ts`，导出 `openContainerEditor(opts: OpenContainerEditorOptions): ContainerEditorHandle`：接收宿主 DOM、初始 Markdown、扩展集、提交回调；创建/复用嵌套视图；返回 `{ focus, commit, cancel, destroy, isOpen }`。表格单元格不在本原语接入范围（见 D6）。

## D2 扩展集装配

嵌套实例复用正文的 Markdown 编辑能力，裁剪掉与「容器内即小文档」冲突的部分：

- 复用：`baseEditorExtensions()`（折行/选区/撤销/缩进/括号/基础键位）、`markdown({ base: markdownLanguage, codeLanguages: fenceCodeLanguage })`、`smartInput()`（任务续行、列表续写）、`slashKeymap()`、`editorDecorations(options)`（标题/列表/粗斜体/代码/引用/链接/图片/表格/callout/hr/math/mermaid）、`history()`。
- 排除：`createColumnsDecorations`（避免嵌套分栏递归）、`frontmatterHide`、`floatingToolbar`、`blockHandle`。实现方式：`EditorDecorationsOptions` 新增 `disable?: ReadonlySet<"columns" | "callout" | ...>`，`buildDecorationSet` 按集合跳过对应模块；`fullDecorations` 允许传入裁剪选项。
- 注入：调用方传入与主视图同一套 `EditorDecorationsOptions`（`resolveImage` / `resolveEmbed` / `hydrateMermaid` / `mermaidTheme` 等），保证图片、mermaid 在容器内与正文同样渲染。

## D3 写回与防双活

- 定位沿用内容指纹：分栏用 `columnContentKey` / `findColumnBlockByContent`（`columns.ts:444/474`）；callout 沿用其 dirty map + `flushCalloutEdits`（`callout.ts:123`）语义。以围栏首行 + 列数 + 各栏内容定位，不依赖 `from` 偏移，位移安全。
- 嵌套视图文档变更 → 防抖后以单事务写回主文档（保持其余字节不变）。分栏沿用 `rebuildColumns`（`columns.ts:62`）重建围栏。
- 打开期间沿用现有 widget 冻结机制（`columnsRebuildFrozen`，`columns.ts:519`；callout 等价），保证位移重建不摘掉嵌套视图；`eq` 返回 `true`。
- 同一时刻只允许一个容器进入编辑（槽位键沿用 `openColumnEditors` / `columnMenus` 思路），防双活。

## D4 焦点 / IME / 事件

- 嵌套视图原生持有焦点、选区、IME 与撤销；主视图让出焦点。
- 键入事件在嵌套视图内处理，`stopPropagation` 防止冒泡到主视图触发块级命令（与现行 textarea 的 keydown `stopPropagation` 一致）。
- jsdom 无法验证焦点/IME/坐标/事件冒泡，**必须 Playwright 真实验证**（清单见 D8）。平台差异（WKWebView）以真机日志为准。

## D5 编辑态与显示态

- 未编辑：容器静态渲染（沿用 `renderBlockDom` / `renderCellText`），与现状一致。
- 进入编辑：宿主内替换为嵌套视图；提交/失焦后回到静态渲染。
- 编辑态富文本由嵌套视图的装饰产出，视觉与正文一致；容器主 Markdown 仍是唯一真相源。

## D6 表格与引用边界

- **表格单元格**：由 `table-interaction-v2/1.6`（#2148）contenteditable + 序列化器落地。本 change 不修改 `table.ts`，避免文件级重叠。
- **引用块**：已在文档流，无需改实现；补一条回归 e2e，验证引用内容可直接富文本编辑（任务续行、行内格式）。

## D7 兼容与回归

替换 textarea 契约属破坏性：现有 `src/__tests__/editor/columns.test.ts`、`e2e/columns-editor.spec.ts`、`e2e/callout-editor.spec.ts` 中依赖 `[data-testid="cm-column-editor"]`、`.cm-callout-editor` 的断言需改写为新编辑器契约（`.cm-container-editor`）。规格 E-46 的「`.cm-column-editor` 节点数」场景改写为「同一容器同时只有一个内嵌编辑器」。

## D8 验证策略

单测（vitest + jsdom）：容器编辑器创建、写回源码正确、内容指纹定位、防双活、destroy；探针测试保留为机制回归。

e2e（Playwright 真实浏览器）：① 点入分栏/高亮块 → 焦点进入内嵌编辑器；② 键入触发任务续行（`- [ ] ` 回车补 `- [ ] `）；③ 插入图片 markdown 显示为图片；④ 块级格式（标题/列表/代码）渲染并可编辑；⑤ IME 中文组合不崩、不闪烁；⑥ 提交后源码正确、其余字节不变；⑦ 斜杠菜单锚定内嵌编辑器；⑧ 主/嵌套焦点切换正确。

真机：WKWebView 下焦点/滚动锚定/IME 需 `npm run tauri dev` 确认，交付说明标注「需真机确认」。

## 数据面

无。本 change 不触及配置字段 / 主题 / 图标 / 菜单 / 轮盘 / 用户可配置开关；`EditorDecorationsOptions.disable` 是内部 API 开关，不是用户配置面。
