## Context

来源：spec issue #2270（本 change 的 G0-PRE 产物）；需求四要素 `docs/requirements/quote-nested-blocks/requirements.md`；现状矩阵与根因见 #2259 分析评论（issuecomment-7501183969），证据 `.artifacts/2259/`（8 份 render-dump + 84 张截图 + `minimal-samples.md`，在 clairis-auto-2 worktree 只读）。

### 现状矩阵（引用块侧，实测）

| 功能块 | 标注块（编辑态） | 引用块（编辑态） | 引用块（预览） |
|---|---|---|---|
| 列表（含深层） | ✅ | ✅ 行装饰 + 树深 `--list-depth` | ✅ |
| 代码块 | ✅ | ❌ 退化为行内代码高亮 | ✅ |
| 表格 | ✅ | ❌ 原样 `| |` 文本 | ✅ |
| 嵌套标注 | ⚠️ 显示态当引用行；编辑态嵌套 CM6 内可渲染 | ❌ 内层 `> ` 残留 | ✅ |
| 分栏 `::: columns` | ❌ | ❌ | ❌ |
| 媒体（视频/图片） | ✅ | ✅ widget 在文档流内 | ✅ |
| 公式 / mermaid | ❌ / ⚠️ | ❌ | ✅ |

即：引用块预览态全绿（marked 原生递归渲染），**缺口只在编辑态**；分栏在标注侧与预览侧也缺（唯一三处都缺的块）。

### 根因（file:line，已核实）

引用块是**纯行装饰**：`src/editors/decorations/quote.ts:43` `createQuoteDecorations` 只替换 `> ` 前缀 + 给行加 `cm-quote` 类（`quote.ts:31` `QUOTE_CLASS`），内容整体留在 CM6 文档流。功能块语法在文档流里本来就能被装饰处理，但引用块内的行被 `cm-quote` 的 `max-width / border / padding / background`（`src/styles/editor.css:701`）包裹后，块级装饰（表格 / 代码 / 分栏）的行盒被压成单行文本行，且 `cm-quote` 行盒宽度只等于正文行宽，块级 widget 无处落脚。

- 代码块：`code.ts:252` 起给围栏块每行打 `cm-fenced-code` 行类（`max-width` 见 `editor.css:786`），但引用行同时带 `cm-quote`，两个行类的 `max-width / border / padding / background` 相互覆盖，代码卡片被压成引用行盒。
- 表格：`table.ts:3644` `Decoration.replace({ widget: new TableWidget(...) })` 是**行级** replace（无 `block: true`），widget 落在 `.cm-line` 内；引用行的 `max-width`（`editor.css:701`）与 `padding-inline: 1em` 把表格行盒压窄，且 `.cm-line:has(.cm-table-wrap)` 的 `max-width:100%` 兜底（`editor.css:212`）在引用行内只能到引用行盒宽。
- 嵌套标注：`callout.ts:919` `createCalloutDecorations` 用 `findCalloutBlocks`（`callout.ts:840`）按行扫 `> [!TYPE]`；引用内的内层 `> > [!TIP]` 首行是 `> > [!TIP]`，`CALLOUT_OPEN_RE` 不匹配（内层 `> ` 残留成文本）。
- 分栏：`columns.ts:885` `createColumnsDecorations` 用 `parseColumns`（`columns.ts:333` → `block-tree/index.ts:509`）按行扫 `::: {.col-N}`；引用内的行是 `> ::: {.col-N}`，`OPEN_RE`（`columns.ts:32`）不匹配。`block-dom.ts` 的 `splitBlockRuns`（`block-dom.ts:146`）也不识别 `:::` 围栏，标注侧同样缺。
- 编辑缺失：引用块内空行输入 `/` 不打开斜杠菜单（`slash.ts:1912` `insertSlashChar` 词首守卫：`textBeforeCursor` 为 `>` 非空白结尾，返回 false）；列表行回车不续列表（无嵌套编辑器；`smart-input.ts:348` 的 `quoteMatch` 只处理 `>` 续写，列表行在引用内无 CM6 嵌套视图）。
- 交互缺失：引用块无「+」手柄、无容器就地编辑入口（对比标注 `callout.ts:316` `openCalloutEditor`）。

### 与收口中的列表深度 / 视频渲染的交叉点（复用根基）

- **列表深度**：`list-depth-nolimit` 已统一为树深 + `--list-depth`；`listLineDepths`（`list-number.ts:161`）从块树推导且**已覆盖引用内列表**（`list-nesting-blocktree.test.ts:78` 已绿）。引用块对齐直接复用，不得再走 `floor(indentLen/2)` 行启发。
- **视频渲染**：`video-embed-artplayer` 已统一 ArtPlayer 覆盖层（`mediaSlot.ts` `renderContainerMediaSlot`，key = 容器块起点 + 局部偏移）。引用块内媒体已实测走该管线（`span.cm-media-widget[data-media-src="media://…"]`）；改为容器后必须继续用 `mediaFromBase` 传引用块起点，避免同格多引用块视频互相覆盖。
- **块树单一真相源**：`E-51`（`openspec/specs/editing/spec.md:2633`）要求容器内块与正文/预览同一渲染语言。引用块应对齐 `renderBlockDom`（已支持代码/表格/列表/媒体），分栏是唯一缺口。

## Goals / Non-Goals

**Goals:** 引用块编辑态支持代码块 / 表格 / 嵌套标注 / 分栏，与正文同貌；列表深层与媒体不退化；复用 `renderBlockDom` / `openContainerEditor` / `listLineDepths` / `renderContainerMediaSlot`，不新造第三套口径；引用块编辑态与预览态左右缘仍对齐。

**Non-Goals:** 公式（`$$` 块级）；mermaid；在线媒体；预览态行为改动；A 全对齐 / C 仅编辑态结构对齐（未选，记录在案）；不动 `container-wysiwyg-editing` 的文件。

## Decisions

### D1 引用块升级为容器 widget（整块 `Decoration.replace`）

- **做法**：新增引用容器 widget（扩展 `quote.ts` 或新增 `blockquote.ts`），把整个引用块（连续 `> ` 行）用 `Decoration.replace({ block: true })` 换成一个容器 DOM；容器显示态复用 `renderBlockDom(content, { ...options, mediaFromBase: block.from })`，点击正文复用 `openContainerEditor`（`container-editor.ts`）挂嵌套 CM6。
- **为什么**：`cm-quote` 的逐行行盒（`editor.css:701`）是块级 widget 无处落脚的根因；只有把引用块整体拿出文档流，块级结构才有完整行宽。这与标注块（`callout.ts:645` `CalloutWidget` 整块 replace）、分栏（`columns.ts:584` `ColumnsWidget` 整块 replace）同构，是既有容器范式，不是新机制。
- **备选**：C 方案（只在编辑态放开 `cm-quote` 行盒对块级装饰的压制，逐行修各块级装饰的引用内分支）——否决：要改代码 / 表格 / 分栏 / 标题 / 分割线多处装饰的引用内分支，且块级 widget 仍受行盒宽度限制，收益小、回归面散。

### D2 显示态复用 `renderBlockDom`，分栏补 `splitBlockRuns`

- **做法**：`renderBlockDom` 已支持代码块（`block-dom.ts:160` 围栏 run）、表格（`:170` 管道 run）、媒体（`:187`）、标题 / 列表 / 引用 / 分割线（`:465` `renderBlockLine`）。分栏是唯一缺口：`splitBlockRuns` 不识别 `:::` 围栏。补法：在 `splitBlockRuns` 增加「fence-div run」识别（`OPEN_RE` / `CLOSE_RE` 与 `block-tree/index.ts:481` 同词），把 `::: {.col-N} … :::` 整段交给分栏渲染（复用 `columns.ts` 的 `parseColumns` 或 `renderBlockDom` 内联网格）。
- **为什么**：标注侧同样缺分栏（矩阵 ❌），补 `splitBlockRuns` 同时服务标注 / 引用两条容器管线，符合 E-51「同一块渲染语言」。
- **备选**：在引用容器内单独写分栏渲染——否决：第三套口径，违反 E-51。

### D3 就地编辑复用 `openContainerEditor`，扩展裁剪集合

- **做法**：引用容器点击正文 → `openContainerEditor({ host, doc: content, extensions: buildContainerEditorExtensions({ ...options, disable: new Set([...]) }) })`。`buildContainerEditorExtensions`（`container-editor.ts:57`）已恒含 `columns` / `frontmatterHide` 裁剪；引用容器需追加裁剪**引用容器自身装饰**（避免嵌套引用递归渲染），并注入 `resolveImage` / `resolveEmbed` / `hydrateMermaid` / `mermaidTheme`（与正文同一套 `EditorDecorationsOptions`）。
- **为什么**：与标注（`callout.ts:342`）、分栏（`columns.ts:174`）同构，复用已验证的嵌套编辑器原语（探针 `nested-editor-probe.test.ts` 7/7）。
- **写回**：内容指纹定位（引用块首行 + 内容），单事务写回主文档，其余字节不变；打开期间 widget 冻结（`eq` 返回 `true`），防位移重建摘掉嵌套视图；同一时刻只允许一个引用容器进入编辑。

### D4 列表树深与视频媒体沿用既有管线

- **列表**：引用容器显示态与嵌套编辑器都从 `listLineDepths` 取树深（已覆盖引用内列表）；不另立口径。
- **视频**：`renderMediaElement`（`block-dom.ts:351`）的 video 分支已走 `renderContainerMediaSlot`，传 `mediaFromBase: 引用块起点`；占位注册由 `editMediaSlotRegistrar`（`index.ts:522`）的 ViewPlugin 统一扫描，引用容器 DOM 落地后天然命中。

### D5 规格收口与 D6 冲突处置

- `editing` 域 E-8 补「引用块内容编辑」条款：引用块内的代码块 / 表格 / 嵌套标注 / 分栏在编辑态与正文同貌渲染；列表深层与媒体不退化；引用块编辑态与预览态左右缘仍对齐。
- **D6 冲突**：`container-wysiwyg-editing/design.md` D6 明写「引用块已在文档流，无需改实现，仅补回归 e2e」。本 change 要把它升级为容器，**推翻 D6 技术前提**。处置：只在本 change 记录该冲突，**不编辑** `container-wysiwyg-editing` 的任何文件（其 0/9 tasks 未实施，D6 的「补回归 e2e」也未落地）；本 change 的 spec delta 注明「supersedes container-wysiwyg-editing D6 的口径」。该 change 若后续实施，其 D6 条款须按本 change 口径修订（由该 change 自己处理）。

### D6 既有 e2e 契约改写

引用块容器化后，`.cm-line.cm-quote` 的逐行契约改为容器契约。受影响用例（实测断言 `.cm-line.cm-quote`）：
- `e2e/editor-display-parity.spec.ts`（引用单卡 / 边框对齐 / 引用行内边距）
- `e2e/edit-block-borders-839.spec.ts`（三类块边框对齐）
- `e2e/block-decorations.spec.ts`（Tab 缩进后引用装饰仍在位 / 4 空格脱离引用）
- `e2e/cell-column-render-838.spec.ts`（引用内嵌套手柄）
- `e2e/container-wysiwyg-bugs.spec.ts`（标注内引用渲染）

处置：G1 实施时按新容器契约评估改写；本 change 的 2.1 规格收口与全量验证任务含此回归。

## Risks / Trade-offs

- [引用块容器化推翻 D6，`container-wysiwyg-editing` 后续实施可能冲突] → 本 change 记录冲突与 supersede 口径；该 change 的 D6 修订由它自己处理，本 change 不动其文件。
- [`.cm-line.cm-quote` 契约变更，5 处 e2e 可能红] → 2.1 任务含既有 e2e 改写与全量回归；G1 出口跑两套 Playwright。
- [引用容器与标注容器同文件（`quote.ts` / `callout.ts`）改动，回归面重叠] → 复用 `container-editor.ts` 与 `block-dom.ts`，不复制标注逻辑；单测覆盖引用容器独立路径。
- [分栏补 `splitBlockRuns` 同时影响标注侧] → 标注侧分栏本就缺，补后标注侧也受益；单测覆盖标注内分栏不回归。
- [嵌套引用（`> > `）在容器内可能递归] → 嵌套编辑器扩展集裁剪引用容器自身装饰；显示态 `renderBlockDom` 的 `BLOCKQUOTE_RE`（`block-dom.ts:444`）已把内层 `> ` 渲染成 `.cm-quote` 行，不递归成容器。
- [真机 WKWebView 焦点 / IME / 滚动锚定] → 交付说明标注「需真机确认」，headless 只作防退化守卫。

## 数据面

无。本 change 不触及配置字段 / 主题 / 图标 / 菜单 / 轮盘 / 用户可配置开关；引用容器是编辑态渲染层，不是用户配置面。

| 落点 | 位置 | 载体 | 判据 |
|---|---|---|---|
| 规格 | design-system:§6 | 无（不触及配置字段） | 无配置字段变更 |
| 存储 | 无（不写配置文件） | 无 | 无存储路径 |
| 校验 | 无（无配置 schema） | 无 | 无校验逻辑 |
| 桥接 | 无（无 Rust↔TS 数据传递） | 无 | 无桥接字段 |
| 消费 | 无（无设置面板 / 轮盘 / 菜单消费） | 无 | 无消费方 |
| 回滚 | 无（无配置迁移） | 无 | 缺省回落：无配置即无回滚 |
