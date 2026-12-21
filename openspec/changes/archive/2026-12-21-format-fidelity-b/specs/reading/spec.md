# delta — reading（format-fidelity-b）

> 变更性质：ADDED `pptx L2 子集与支持矩阵` / `excalidraw 导出渲染与支持矩阵` / `只读查看器锚点输出（SourceRef）`；MODIFIED `pptx 受控幻灯片节点` / `excalidraw 受控静态场景节点`。依据：定稿方案 §3 / §8.2 / §8.3 / §9-2、§9-8 / §16.2–16.5，`docs/requirements/format-fidelity-b/{requirements,input-package}.md`。

## ADDED Requirements

### Requirement: pptx L2 子集与支持矩阵

pptx 只读视图 SHALL 达到 L2 子集保真（支持矩阵内）：`sldSz`（含 16:9）/ `spTree` / `xfrm` / theme 与 clrMap / layout 与 master 占位继承；rect / roundRect / ellipse / line / connectors；文本段落 / run / align / indent / tabs / bullets / spacing / 垂直锚 / wrap / CJK 断行 / 二分 autofit；solid 与 2 段线性渐变填充、描边、基础阴影；`ppt/media` 本地嵌入图片（8MB / 32MB 配额）；基础表格（含 span / 边框 / 填充 / 表头样式）；标题占位（`<p:ph type="title">` / `ctrTitle`）。图表 / SmartArt / OLE / 3D / WordArt / 未知预设几何 / glow / reflection / pattern / 不支持媒体 / 缺失媒体 SHALL 原位显示可见占位卡并聚合诊断，SHALL NOT 静默丢失或降级纯文本；不安全（宏 / 路径穿越 / 超限）SHALL fail-closed 整体失败 + 聚合告警。动画不在本要求范围（由并行 `viewer-feedback-1221` 承接）。

#### Scenario: L2 子集与标题占位保真

- **WHEN** 打开一份含 16:9 页面、矩形 / 圆角矩形 / 椭圆 / 线、标题占位（`<p:ph type="title">`）、段落 / 项目符号 / 段距、2 段线性渐变、本地嵌入图片与基础表格的 `.pptx`
- **THEN** 上述对象 SHALL 按支持矩阵呈现（几何 / 颜色 / 字号层级可辨识），标题 SHALL 取自标题占位形状而非首个文本块

#### Scenario: 不支持项显式占位与 fail-closed

- **WHEN** 打开一份含图表 / SmartArt / OLE / 3D / 艺术字 / 未知预设几何 / glow / reflection / pattern / 缺失媒体的 `.pptx`
- **THEN** 对应对象 SHALL 原位显示可见占位卡并聚合诊断，SHALL NOT 静默丢失或降级纯文本；打开含宏 / 路径穿越 / 超限的 `.pptx` SHALL 整体失败并聚合告警

### Requirement: excalidraw 导出渲染与支持矩阵

excalidraw 只读视图 SHALL 经「检测 → 读文本 → 解析受控静态场景节点 → 静态渲染」渲染，渲染路径由官方导出 spike 决策门选定：达标 SHALL 用 `@excalidraw/excalidraw` `exportToSvg`（动态导入、本地字体、过滤 `isDeleted`、传入 `files`、外层 pan / zoom / fit）；不达标 SHALL 回退增强自研 SVG（旋转 / 透明度 / 线型 / 箭头 / 容器文本 / 图片）。两路径都 SHALL 给出显式支持矩阵；删除标记 SHALL 被过滤；`files` 图片 SHALL 支持或显式占位；未知元素 SHALL 显示可见诊断、SHALL NOT 静默跳过；渲染 SHALL NOT 发起远程请求、SHALL NOT 执行脚本。

#### Scenario: 42 元素对照与显式占位

- **WHEN** 打开一份含 42 个元素（rectangle / ellipse / diamond / text / arrow / line / freedraw，含旋转 / 透明度 / 虚线 / 箭头 / 容器文本 / 图片）的 `.excalidraw`
- **THEN** 支持矩阵内元素 SHALL 与官方导出 / 选定路径对照呈现（颜色 / 居中 / 箭头 / 虚线 / 绑定可辨识），不支持元素 SHALL 原位显示占位卡并聚合诊断

#### Scenario: 只读与零远程请求

- **WHEN** 打开一个含 `isDeleted` 标记、`files` 图片与外链引用的 `.excalidraw`
- **THEN** `isDeleted` 元素 SHALL 被过滤；`files` 图片 SHALL 支持或显式占位；渲染 SHALL NOT 发起远程请求、SHALL NOT 执行脚本

### Requirement: 只读查看器锚点输出（SourceRef）

pptx / excalidraw 只读查看器 SHALL 输出稳定 SourceRef 锚点：pptx 形状 `shapeId` 取自 `p:cNvPr/@id` 与 1 起 `slide` 序号；excalidraw 输出元素 id 与 kind。锚点 SHALL 对齐既有 `SourceRef.locator`（`slide` / `shape_id` / `unit_id`）契约；`docKey` / `sourceId` / `revision` SHALL 由调用方句柄或数据源层绑定；SHALL NOT 向 Agent 暴露路径参数，SHALL NOT 新增或改动 Agent 工具。

#### Scenario: 锚点稳定与无路径

- **WHEN** 同一份 `.pptx` / `.excalidraw` 被解析两次并输出锚点
- **THEN** 两次锚点 SHALL 稳定一致（pptx `slide` + `shapeId`；excalidraw 元素 id + kind），且输出结构 SHALL NOT 含路径参数

## MODIFIED Requirements

### Requirement: pptx 受控幻灯片节点

pptx SHALL 解析为受控节点闭集：`presentation`（slide 列表）/ `slide`（`index` + `title` + `blocks` + `diagnostics`）/ `block`（文本段落 / 形状 / 表格 / 图片节点）/ `shape`（几何 + 样式 + 文本行 + `shapeId` + `autofit`）。标题 SHALL 取自 `<p:ph type="title">` / `<p:ph type="ctrTitle">` 属性识别的标题占位，SHALL NOT 把 `p:title` XML 元素误当标题。本地嵌入媒体（`ppt/media`）SHALL 经受控通路显示，SHALL NOT 渲染为可执行内容；未知 / 不支持元素 SHALL 产出占位节点 + 诊断。产物 SHALL NOT 转换为 Markdown、SHALL NOT 进入 CM6 编辑器。

#### Scenario: 节点闭集不含 Markdown

- **WHEN** 检查 pptx 解析产物
- **THEN** 产物 SHALL 为受控幻灯片节点结构，SHALL NOT 为 Markdown 文本

#### Scenario: 图片占位不渲染为可执行内容

- **WHEN** 打开一个含图片的 `.pptx`
- **THEN** 本地嵌入图片 SHALL 经受控通路显示，SHALL NOT 渲染为可执行内容（无脚本 / 无外链执行）

### Requirement: excalidraw 受控静态场景节点

excalidraw SHALL 解析为受控节点闭集：`scene`（`elements` + `files` + `diagnostics`）/ `element`（`type`（`rectangle` / `ellipse` / `diamond` / `text` / `arrow` / `line` / `freedraw` / `image`）+ `x` / `y` / `width` / `height` + `angle` + `opacity` + `strokeStyle`（虚线）+ `startBinding` / `endBinding`（箭头）+ `text` + `points` + 描边 / 填充色最小集 + `id` / `kind`）。`isDeleted` 元素 SHALL 被过滤；`files` 图片 SHALL 支持或显式占位；未知元素类型 SHALL 显示可见诊断、SHALL NOT 静默跳过。产物 SHALL NOT 转换为 Markdown、SHALL NOT 进入 CM6 编辑器、SHALL NOT 支持交互式编辑。

#### Scenario: 节点闭集不含 Markdown

- **WHEN** 检查 excalidraw 解析产物
- **THEN** 产物 SHALL 为受控静态场景节点结构，SHALL NOT 为 Markdown 文本

#### Scenario: 未知元素跳过

- **WHEN** 打开一个含未知元素类型的 `.excalidraw`
- **THEN** 该元素 SHALL 显示可见诊断，SHALL NOT 被静默跳过，其余元素 SHALL 正常解析
