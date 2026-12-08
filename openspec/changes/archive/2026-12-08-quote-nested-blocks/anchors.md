# 验收锚点 — quote-nested-blocks

锚点来源：spec issue #2270 + #2259 分析评论（issuecomment-7501183969）+ design D1–D6。

## R-1 引用内代码块与表格渲染

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 引用内围栏代码块渲染为代码卡片 | `.cm-fenced-code` 节点数 ≥ 1，代码文本 `const a = 1;` 在 DOM 中 | #2259 矩阵 1.2 |
| A-1.2 | exact | 引用内管道表格渲染为真正的表格 | `table` 节点数 = 1，DOM 文本不含管道符 | #2259 矩阵 1.3 |
| A-1.3 | state-machine | 光标进入引用内代码块后源码可见可编辑 | 进入后 `.cm-fenced-fence-start` 文本含 ` ```js `；退出后回到卡片态 | design D1 |
| A-1.4 | exact | 引用块编辑态与预览态左右缘对齐 | 左右缘 x 差 ≤ 2px | spec E-8 引用块同缘 |

## R-2 引用内嵌套标注渲染

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 引用内嵌套标注渲染为标注卡片 | `.cm-callout` 节点数 ≥ 1，卡片文本不含内层 `> ` | #2259 矩阵 1.4 |
| A-2.2 | state-machine | 点击引用正文进入嵌套编辑后任务续行可用 | 嵌套视图内 `- [ ] ` 回车补 `- [ ] `（新行文本含 `- [ ]`，节点数 1） | design D3 |
| A-2.3 | exact | 引用内嵌套编辑提交后源码正确 | 提交后文档文本含 `> [!TIP]`（出现次数 1），其余字节不变 | design D3 写回 |

## R-3 引用内分栏渲染

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 引用内分栏围栏渲染为多栏布局 | `.cm-columns` 节点数 = 1，栏数 = 2 | #2259 矩阵 1.5 |
| A-3.2 | exact | 分栏围栏不被当普通段落 | DOM 文本不含 `::: {.col-2}` | spec E-8 引用块内容编辑 |
| A-3.3 | exact | 标注内分栏同受益不回归 | 标注内容 `.cm-columns` 节点数 = 1 | design D2 |

## R-4 列表深层与媒体不退化

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 引用内深层列表保持树深缩进 | 第 3 层 `--list-depth` = 2，项目符号为圆点 | list-depth-nolimit / #2248 |
| A-4.2 | exact | 引用内视频走 ArtPlayer 非原生控件 | `.cm-media-widget[data-media-kind="video"]` 节点数 = 1，无原生 `<video>` | video-embed-artplayer / #2256 |
| A-4.3 | exact | 引用内图片正常显示 | `img` 节点数 = 1，`naturalWidth` > 0 | #2259 矩阵 1.8 |

## R-5 既有引用行为不退化

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 多行引用仍是一张卡片 | 引用容器节点数 = 1（非逐行 2 个） | spec E-8 多行引用是一张卡片 |
| A-5.2 | exact | Tab 缩进 ≤3 空格仍是引用块 | 缩进 2 空格后引用容器仍在，源码首行 = `  > 引用第一行` | #918 / block-decorations |
| A-5.3 | state-machine | 4 空格脱离引用按 CommonMark 优雅退化 | 缩进 4 空格后该行不再是引用容器，无残留装饰、无崩溃 | #918 / block-decorations |
| A-5.4 | exact | 引用块手柄可召唤 | `.cm-block-handle-visible` 节点数 = 1 | cell-column-render-838 |
| A-5.5 | exact | 高亮块只有一层卡片 | `> [!TIP]` 卡片外引用底色节点数 = 0 | spec E-8 高亮块只有一层 |
