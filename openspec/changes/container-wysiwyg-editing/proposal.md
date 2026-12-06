## Why

用户报告：分栏、高亮/标注等内容容器在编辑时只显示 Markdown 源码（纯 `<textarea>`/`<input>`），无法像正文一样所见即所得——任务换行不续格式、插入图片不显示、标题/列表/代码等块级语法退化为源码。根因：这些容器整块被 CodeMirror 6 的 block widget 替换，widget 内部是普通 DOM，正文的 CM6 装饰落不进去。用户随后明确：所有功能块（分栏、高亮、标注、表格、引用等）的容器内编辑都应与正文一致。

## What Changes

- 新增统一的「容器内编辑器」原语：在容器 widget 内按需挂载一个真正的嵌套 CM6 `EditorView`，复用正文扩展集（标题 / 列表 / 任务续行 / 粗斜体 / 代码 / 链接 / 图片 / 表格 / 斜杠菜单 / IME 守卫），排除分栏自身装饰以避免递归。
- 分栏：点击某栏 → 该栏内嵌富文本编辑器，以内容指纹定位写回围栏源码。
- 高亮/标注（callout）：正文区改为内嵌富文本编辑器（13 语义类型 + 纯高亮共享）。
- **BREAKING**：替换分栏 `.cm-column-editor` 与高亮块 `.cm-callout-editor` 的 textarea 编辑契约；相关单测与 e2e 断言改写。
- 引用块：已在 CM6 文档流中，天然所见即所得，本 change 仅补回归验证，不改实现。
- 表格单元格：由进行中的 `table-interaction-v2/1.6`（#2148）以 contenteditable 方案落地，本 change 不重叠 `table.ts`。
- 公式（E-49 源码浮层）与文档属性（React 面板）不在本 change 范围。

## Capabilities

### New Capabilities
- `container-inline-editor`: 容器内富文本编辑原语及其在分栏、高亮块上的接入契约（嵌套 CM6、写回、防双活、焦点/IME）。

### Modified Capabilities
- `editing`: E-46 分栏编辑由 textarea 契约改为嵌套编辑器；容器内编辑态由源码显示升级为富文本渲染式编辑。

## Impact

- 代码：`src/editors/decorations/columns.ts`、`callout.ts`、`index.ts`（新增 per-module 开关）；新增 `src/editors/container-editor.ts`（嵌套编辑器原语）；`src/styles/editor.css`（嵌套编辑器样式）。
- 测试：`src/__tests__/editor/columns.test.ts`、`callout-decorations.test.ts`、`callout-title-edit.test.ts` 改写；`e2e/columns-editor.spec.ts`、`e2e/callout-editor.spec.ts` 改写并新增焦点/IME/任务续行/图片渲染断言。
- 无数据面（不触及配置/主题/图标/菜单/轮盘/开关）。
