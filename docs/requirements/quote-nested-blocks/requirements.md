# quote-nested-blocks 需求四要素

- spec issue: #2259（https://github.com/jianxi-dev/clairis/issues/2259）
- 输入源：用户 2026-12-08 指令「引用块里也要像标注块一样支持嵌套功能块」+「#2259，video 收口后启动」；范围按 #2259 分析评论（issuecomment-7501183969）的建议默认 **B 核心子集**。
- 输入对账：已按七列对账，见 spec issue #2259 的 `## 输入对账` 评论（全按默认 B，A/C 未选记录在案）。

## What（做什么）

引用块（`> `）编辑态支持嵌套功能块，对齐标注块（`> [!TYPE]`）的现有能力。范围 = B 核心子集：

- **代码块**：引用内的围栏代码块在编辑态渲染成代码卡片（非活跃态隐藏围栏标记、活跃态可见可编辑），与正文代码块同貌。
- **表格**：引用内的管道表格在编辑态渲染成真正的 `<table>`（非活跃态不露 `| |` 源码），与正文表格同貌。
- **嵌套标注**：引用内的 `> [!TYPE]` 在编辑态渲染成标注卡片（内层 `> ` 前缀不进文本）。
- **分栏**：引用内的 `::: {.col-N}` 在编辑态渲染成多栏布局。
- **列表深层与媒体**：已支持，纳入回归（不得因容器化而退化）。

复用现成管线，禁止第三套口径：

- 显示态渲染复用 `renderBlockDom`（`block-dom.ts`）——已支持代码块 / 表格 / 列表 / 媒体 / 标题 / 分割线 / 引用，唯一缺口是分栏（`splitBlockRuns` 不识别 `:::` 围栏，标注侧同样缺）。
- 就地编辑复用 `openContainerEditor` / `buildContainerEditorExtensions`（`container-editor.ts`）——嵌套 CM6 `EditorView`，正文同款装饰。
- 列表树深复用 `listLineDepths`（`list-number.ts`）——已覆盖引用内列表（`list-nesting-blocktree.test.ts:78` 已验证）。
- 视频媒体复用 `renderContainerMediaSlot`（`mediaSlot.ts`）——key = 容器块起点 + 局部偏移，同格多引用块视频互不覆盖。

## Why（为什么）

引用块当前是**纯行装饰**（`quote.ts:43` `createQuoteDecorations`）：只替换 `> ` 前缀 + 给行加 `cm-quote` 类，内容整体留在 CM6 文档流。功能块语法在文档流里本来就能被装饰处理，但引用块内的行被 `cm-quote` 的 `max-width / border / padding / background`（`editor.css:701`）包裹后，块级装饰（表格 / 代码 / 分栏）的行盒被压成单行文本行，块级 widget 无处落脚。

实测矩阵（#2259 分析，`.artifacts/2259/`，headless Chromium）：

| 功能块 | 标注块（编辑态） | 引用块（编辑态） | 引用块（预览） |
|---|---|---|---|
| 列表（含深层） | ✅ | ✅ 行装饰 + 树深 | ✅ |
| 代码块 | ✅ | ❌ 退化为行内代码高亮 | ✅ |
| 表格 | ✅ | ❌ 原样 `| |` 文本 | ✅ |
| 嵌套标注 | ⚠️ 显示态当引用行；编辑态嵌套 CM6 内可渲染 | ❌ 内层 `> ` 残留 | ✅ |
| 分栏 | ❌ | ❌ | ❌ |
| 媒体 | ✅ | ✅ | ✅ |
| 公式 / mermaid | ❌ / ⚠️ | ❌ | ✅ |

即：**引用块预览态已全绿（marked 原生递归渲染），缺口只在编辑态**。用户痛点集中在编辑态「所见非所得」——写代码块 / 表格 / 标注时看到的是源码，不是渲染结果。

## Scope（范围）

- `src/editors/decorations/quote.ts`（或新增 `blockquote.ts` 容器 widget）：引用块从纯行装饰升级为「容器显示态渲染 + 就地编辑」两层。
- `src/editors/decorations/block-dom.ts`：`splitBlockRuns` 补分栏围栏识别（`:::` 围栏 → 交分栏 widget 或 DOM 孪生）。
- `src/editors/container-editor.ts`：复用，必要时补引用容器的扩展裁剪（如禁用嵌套引用容器自身装饰以避免递归）。
- `src/editors/decorations/index.ts`：装配新容器装饰（`disable` 集合扩展）。
- `src/styles/editor.css`：引用容器布局（放开 `cm-quote` 行盒对块级装饰的压制）；新增 `cm-*` 类须同步 CSS manifest。
- 规格 delta：`openspec/changes/quote-nested-blocks/specs/editing/spec.md`（引用块内容编辑条款，对齐 block-dom 渲染；注明 supersedes `container-wysiwyg-editing` D6 的口径）。
- 测试：vitest 引用容器渲染 / 嵌套编辑 / 写回；e2e 编辑态引用内代码块 / 表格 / 嵌套标注 / 分栏渲染与编辑、列表深层与媒体回归。

## Non-goals（不做什么）

- **公式（`$$` 块级）**：标注侧同样未对齐（`renderBlockDom` 只解析行内 `$…$`），纳入会把标注侧缺口一起绑进来，范围失控。
- **mermaid**：标注侧显示态未水合、编辑态仅嵌套 CM6 内可水合，同样未对齐；不纳入。
- **在线媒体（http(s) 视频 / iframe）**：受防盗链与 referer 约束，保持既有远程链路（与 `video-embed-artplayer` Out of Scope 同口径）。
- **预览态**：引用块预览已支持全部功能块（marked 原生递归渲染），本 change 不动预览。
- **A 全对齐**（含标注侧自身未对齐的分栏 / 公式 / mermaid）：不选，记录在案。
- **C 仅编辑态结构对齐**（预览维持现状但只解决「看得见」不解决「可编辑」）：不选，记录在案。
- 不新造渲染管线（禁止第三套口径）；不动 `container-wysiwyg-editing` 的文件（D6 冲突只在本 change 记录）。

## 与 container-wysiwyg-editing 的关系（D6 冲突处置）

`openspec/changes/container-wysiwyg-editing/design.md` D6 明确写：「引用块已在文档流，无需改实现；补一条回归 e2e」。本 change 要让引用块支持嵌套功能块的编辑，必须把它从纯行装饰升级为容器（widget + 嵌套编辑器），**推翻 D6 的技术前提**。

处置：本 change 记录该冲突，**不编辑** `container-wysiwyg-editing` 的任何文件（其 0/9 tasks 未实施，D6 的「补回归 e2e」也未落地）。本 change 的 spec delta 注明「supersedes container-wysiwyg-editing D6 的口径」；`container-wysiwyg-editing` 若后续实施，其 D6 条款须按本 change 的口径修订（由该 change 自己处理，不在本 change 范围内）。
