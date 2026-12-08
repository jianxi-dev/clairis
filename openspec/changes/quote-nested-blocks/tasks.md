# 任务 — quote-nested-blocks

> 1 任务 = 1 票；票标题前缀 `[change=quote-nested-blocks/任务号]`。
> 视觉锚点：`design-system:§5;design-system:§6`（引用容器排版与边框）。
> 依赖：1.1（代码块+表格）与 1.2（嵌套标注）同批独立；1.3（分栏）依赖 1.1（共用容器 widget 与 `splitBlockRuns` 缺口）；2.1（规格收口与全量验证）依赖 1.1–1.3。
> **数据面**: 无（不触及配置字段/主题/图标/菜单/轮盘/开关）。

## 1. 引用容器核心

- [x] 1.1 `[change=quote-nested-blocks/1.1]` 引用块升级为容器 widget，代码块与表格在引用内渲染
  - 用户可见：引用块内的围栏代码块与管道表格在编辑态显示为代码卡片与真正的表格，不再是源码
  - 新增引用容器 widget（整块 `Decoration.replace({ block: true })`），显示态复用 `renderBlockDom`（代码块 / 表格 run 已支持）；`cm-quote` 行盒不再压制块级 widget
  - 单测：引用容器渲染出 `.cm-fenced-code` 与 `table`；`> | |` 文本不进 DOM
  - e2e：编辑态引用内代码块显示代码卡片、表格显示 `<table>`；光标进入后源码可见可编辑；引用块编辑态与预览态左右缘差 ≤2px
  - **数据面**: 无
  - **视觉锚点**: `design-system:§5;design-system:§6`

- [x] 1.2 `[change=quote-nested-blocks/1.2]` 引用内嵌套标注渲染成标注卡片
  - 用户可见：引用内的 `> [!TYPE]` 在编辑态显示为标注卡片，内层 `> ` 前缀不残留
  - 引用容器内容解析补内层 `> [!TYPE]` 识别（`findCalloutBlocks` 的引用内前缀剥离，或容器内层块树已给出 callout 子块）
  - 单测：`> > [!TIP] 内层` 渲染出 `.cm-callout` 卡片，文本不含内层 `>`
  - e2e：编辑态引用内嵌套标注显示卡片；点击正文进入嵌套编辑后任务续行 / 斜杠菜单可用
  - **数据面**: 无
  - **视觉锚点**: `design-system:§6`

## 2. 分栏缺口

- [x] 1.3 `[change=quote-nested-blocks/1.3]` `splitBlockRuns` 补分栏围栏，引用内分栏渲染
  - 用户可见：引用内的 `::: {.col-N}` 在编辑态显示为多栏布局，不再是段落源码
  - `block-dom.ts` 的 `splitBlockRuns` 增加 fence-div run 识别（`OPEN_RE`/`CLOSE_RE` 与 `block-tree/index.ts:481` 同词），交分栏渲染；标注侧同受益
  - 单测：`splitBlockRuns` 识别 `::: {.col-2} … :::` 为一个 run；引用内分栏渲染出 `.cm-columns`
  - e2e：编辑态引用内分栏显示多栏；栏宽与栏序与预览一致；标注内分栏不回归
  - **数据面**: 无
  - **视觉锚点**: `design-system:§5`

## 3. 规格收口与验证

- [x] 2.1 `[change=quote-nested-blocks/2.1]` 规格收口与全量回归
  - 用户可见：既有引用行为（引用单卡 / 边框对齐 / Tab 缩进退化 / 手柄召唤 / 列表深层 / 媒体）不退化
  - 同步 `openspec/changes/quote-nested-blocks/specs/editing/spec.md`（E-8 引用块内容编辑条款）；改写受影响的既有 e2e（`editor-display-parity` / `edit-block-borders-839` / `block-decorations` / `cell-column-render-838` / `container-wysiwyg-bugs`）为新容器契约
  - 全量验证：`npx tsc --noEmit` / `npx eslint src/` / `npm test` / CSS manifest / 两套 Playwright
  - **数据面**: 无
  - **视觉锚点**: `design-system:§5;design-system:§6`
