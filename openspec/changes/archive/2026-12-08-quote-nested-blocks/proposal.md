## Why

引用块（`> `）编辑态不支持嵌套功能块：写代码块只看到行内代码高亮、写表格只看到 `| |` 源码、写嵌套标注只看到内层 `> ` 残留、分栏完全不渲染。标注块（`> [!TYPE]`）经 container-wysiwyg 收敛已支持容器内渲染正文结构，引用块未对齐。用户 2026-12-08 指令「引用块里也要像标注块一样支持嵌套功能块」，范围按 #2259 分析评论的建议默认 **B 核心子集**。

根因：引用块是纯行装饰（`src/editors/decorations/quote.ts:43` `createQuoteDecorations`），只替换 `> ` 前缀 + 给行加 `cm-quote` 类，内容整体留在 CM6 文档流；引用块内的行被 `cm-quote` 的 `max-width / border / padding / background`（`src/styles/editor.css:701`）包裹后，块级装饰（表格 / 代码 / 分栏）的行盒被压成单行文本行，块级 widget 无处落脚。引用块预览态已支持全部功能块（marked 原生递归渲染），缺口只在编辑态。

## What Changes

- **引用块升级为容器**：从纯行装饰改为「容器显示态渲染 + 就地编辑」两层——整块 `Decoration.replace` widget，显示态复用 `renderBlockDom`（`block-dom.ts`），点击正文复用 `openContainerEditor`（`container-editor.ts`）挂嵌套 CM6 `EditorView`。
- **B 核心子集**：代码块、表格、嵌套标注、分栏在引用块编辑态渲染成与正文同貌的块级结构；列表深层与媒体已支持，纳入回归。
- **分栏缺口补齐**：`block-dom.ts` 的 `splitBlockRuns` 不识别 `:::` 围栏（标注侧同样缺），需补分栏围栏识别，使引用内分栏能渲染。
- **BREAKING**（内部契约）：引用块不再是纯行装饰，`.cm-line.cm-quote` 的逐行契约改为容器契约；既有断言 `.cm-line.cm-quote` 的 e2e（`editor-display-parity` / `edit-block-borders-839` / `block-decorations` / `cell-column-render-838` / `container-wysiwyg-bugs`）须按新契约评估改写。
- **规格收口**：`editing` 域补「引用块内容编辑」条款（对齐 block-dom 渲染），并注明 supersedes `container-wysiwyg-editing` D6 的口径。
- 公式 / mermaid / 在线媒体显式出范围（标注侧同样未对齐，避免范围失控）；预览态维持现状。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `editing`：E-8 编辑态与预览态同貌（补「引用块内容编辑」：引用块内的代码块 / 表格 / 嵌套标注 / 分栏在编辑态与正文同貌渲染，列表深层与媒体不退化；引用块编辑态与预览态左右缘仍对齐）。

## Impact

- 前端：`src/editors/decorations/quote.ts`（或新增 `blockquote.ts` 容器 widget）、`src/editors/decorations/block-dom.ts`（`splitBlockRuns` 补分栏）、`src/editors/decorations/index.ts`（装配与 `disable` 集合）、`src/editors/container-editor.ts`（复用，必要时补裁剪）、`src/styles/editor.css`（引用容器布局，新增 `cm-*` 类同步 CSS manifest）。
- 测试：vitest 引用容器渲染 / 嵌套编辑 / 写回；e2e 编辑态引用内代码块 / 表格 / 嵌套标注 / 分栏渲染与编辑、列表深层与媒体回归、既有引用用例不回归。
- 规格：`openspec/changes/quote-nested-blocks/specs/editing/spec.md`（delta）。
- 无新增外部依赖；无后端改动；无数据库迁移；无配置字段变更（不触及数据面）。

## Out of Scope

- 公式（`$$` 块级）：标注侧同样未对齐（`renderBlockDom` 只解析行内 `$…$`）。
- mermaid：标注侧显示态未水合、编辑态仅嵌套 CM6 内可水合。
- 在线媒体（http(s) 视频 / iframe）：受防盗链与 referer 约束。
- 预览态：引用块预览已支持全部功能块，不动。
- A 全对齐（含标注侧自身未对齐项）/ C 仅编辑态结构对齐：未选，记录在案。
