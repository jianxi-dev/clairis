## ADDED Requirements

### Requirement: pptx 内嵌图片在桌面端可见

pptx 内嵌图片的本地缓存路径（`resolve_pptx_image` 返回的临时目录绝对路径）SHALL 经 `convertFileSrc` 转为 asset URL 后再交给 `<img src>` 渲染，使 WebView 可加载；缓存位于临时目录时 `assetProtocol.scope` SHALL 覆盖 `$TEMP/**`。无法解析图片时 SHALL 保持缺图而不崩溃（继续渲染其余形状，不整页白屏）。后端提取逻辑（`resolve_pptx_image` / `extract_pptx_entry`）SHALL 保持不变。

#### Scenario: 图片 src 为 asset URL

- **WHEN** 打开一份含 image shape 的 pptx（如大冢制药封面 / 右上 logo）
- **THEN** `[data-testid="pptx-image"]` 的 `src` SHALL 以 `asset://` 开头（Windows 上为 asset protocol 主机名），SHALL NOT 以裸绝对路径（`/var/...` / `/tmp/...`）开头

#### Scenario: scope 覆盖临时缓存目录

- **WHEN** 检查 `src-tauri/tauri.conf.json` 的 `assetProtocol.scope`
- **THEN** SHALL 含 `"$TEMP/**"`，使 `temp_dir/biaoyue-pptx-media/` 下的提取产物在 asset protocol 白名单内

#### Scenario: 解析失败保持缺图不崩

- **WHEN** `resolve_pptx_image` 拒绝某条目（条目缺失 / 超限 / 源非 pptx）
- **THEN** 前端 SHALL 记为无图并继续渲染其余形状，SHALL NOT 抛未捕获异常或整页白屏

### Requirement: pptx 结构化页表格文本不重复倾倒

结构化 pptx 页中，已由表格形状显示的单元格文字 SHALL NOT 再渲染为 `pptx-block`；覆盖集 SHALL 包含 `shape.table.rows[].cells[].paragraphs` 的段落文本（复用既有段落文本 helper 的折叠空白判定）。真正未被任何形状 / 表格覆盖的 `blocks` 仍 SHALL 渲染为 `pptx-block`；纯文本回退页与缩略图行为 SHALL 保持不变。图表 / SmartArt 的文字本就不在 slide `blocks` 内，SHALL NOT 因本要求改变其渲染或诊断。

#### Scenario: 表格文字不重复倾倒

- **WHEN** 打开一份表格页（如安擎 slide3），其单元格文字已由 `pptx-table` 显示
- **THEN** 该页画布下方 `pptx-block` 数 SHALL 为 0（除非存在真正未被覆盖的 block），SHALL NOT 把单元格文字重复倾倒为文本块

#### Scenario: 未覆盖 blocks 仍渲染

- **WHEN** 结构化页模型 `blocks` 中存在与任何形状段落、表格单元格段落折叠空白后都不相等的条目
- **THEN** 该条目 SHALL 仍渲染为 `pptx-block`

#### Scenario: 纯文本回退不变

- **WHEN** 打开一份无形状（`shapes` 为空）的 pptx 页
- **THEN** SHALL 走既有纯文本回退渲染 title / blocks，行为与本要求前一致；缩略图仍只渲染画布

### Requirement: pptx 结构节点不产生未知元素占位

`walk_sp_tree` 遍历 `p:spTree` 子节点时，`p:nvGrpSpPr` / `p:grpSpPr` 为结构元素，SHALL NOT 产出 `unknown-element` 诊断或占位节点。真实未识别元素仍 SHALL 产出 `unknown-element` 诊断与占位。任意正常演示页的 `unknown-element` 诊断数 SHALL NOT 恒为 2（60 份真实样本中真实未识别元素为空，该数应为 0）。

#### Scenario: 结构节点不产诊断

- **WHEN** 解析含 `p:nvGrpSpPr` / `p:grpSpPr` 子节点的 `p:spTree`
- **THEN** SHALL 跳过这两个结构节点，SHALL NOT 产出 `unknown-element` 诊断或占位

#### Scenario: 正常页诊断数不再固定 +2

- **WHEN** 打开任意正常演示页
- **THEN** `unknown-element` 诊断数 SHALL NOT 恒为 2；在 60 份真实样本（真实未识别元素为空）上该数 SHALL 为 0

#### Scenario: 真实未知元素诊断保留

- **WHEN** `p:spTree` 内出现真正未识别的元素（非 `nvGrpSpPr` / `grpSpPr`）
- **THEN** SHALL 仍产出 `unknown-element` 诊断与占位，SHALL NOT 被静默吞掉

### Requirement: pptx 隐藏图片页签不再拦截方向键

隐藏（keep-alive）的图片查看器 SHALL 用自有页签 id 判定活动态，SHALL NOT 因全局活动页签 id 误判而于 window capture 阶段拦截方向键。pptx 页签激活时 ArrowRight / ArrowLeft SHALL 正常翻页且不改变活动页签路径 / `fileKind`；ArrowUp / ArrowDown SHALL NOT 改变活动页签路径。活动图片页签的 ArrowRight SHALL 仍切到同目录下一张图（同一页签内切换）。

#### Scenario: 隐藏图片页签用自有页签 id

- **WHEN** 检查 `PreviewView` 的 `ImagePreview` 传给 `ImageViewer` 的 `tabId`
- **THEN** SHALL 为自有 `sessionKey`（页签 id），SHALL NOT 为全局 `activeTabId`；隐藏图片页签的 `isActivePane()` SHALL 恒为 false

#### Scenario: pptx 页签方向键翻页且不改路径

- **WHEN** image 页签 + pptx 页签同时存在、pptx 页签激活，按 ArrowRight / ArrowLeft
- **THEN** SHALL 翻到上 / 下一张幻灯片，活动页签路径与 `fileKind` 均不变，SHALL NOT 出现「无法预览：演示读取失败」

#### Scenario: 上下键与图片页签导航正确

- **WHEN** pptx 页签激活时按 ArrowUp / ArrowDown；或 image 页签激活时按 ArrowRight
- **THEN** pptx 激活时 ArrowUp / ArrowDown SHALL NOT 改变活动页签路径；image 激活时 ArrowRight SHALL 切到同目录下一张图

### Requirement: pptx 项目符号段落排版（首行单符号 + 续行对齐）

项目符号 SHALL 只出现在段落首行视觉行；续行 SHALL 无圆点、`indent` 为 undefined、`marginLeft = marL`。折行与 autofit 宽度 SHALL 预留 `marL`（`boxW - max(0, marL)`）。带圆点首行 SHALL 用显式圆点单元格布局：`marginLeft = hangingStart = max(0, marL + indent)`、无负 `text-indent`，圆点为宽 `hangingWidth = max(0, marL - hangingStart)` 的 inline-block 单元格（居中），文字从 `hangingStart + hangingWidth = marL` 起；圆点 SHALL 画在形状边框 / 内边距内。`RenderTreeLines` 与 `Paragraphs` 回退均 SHALL 遵守；非圆点段落保持既有 `marginLeft` / `textIndent` 行为。

#### Scenario: 圆点只首行、续行对齐 marL

- **WHEN** 渲染含项目符号的段落（如大冢 slide14 marL=171450 indent=-171450、协同 slide6 marL=285750）
- **THEN** 首行视觉行 SHALL 有圆点；续行 SHALL 无圆点、`indent` 为 undefined、`marginLeft = marL`

#### Scenario: 折行 / autofit 预留 marL

- **WHEN** 计算段落折行宽度或 autofit 宽度
- **THEN** 宽度 SHALL 为 `boxW - max(0, marL)`，SHALL NOT 忽略 marL

#### Scenario: 圆点在形状内、显式悬挂宽度

- **WHEN** 渲染带圆点首行与续行
- **THEN** 带圆点首行 `<p>` 的 `marginLeft = hangingStart`、SHALL NOT 使用负 `text-indent`；圆点 SHALL 为宽 `hangingWidth` 的 inline-block 单元格（居中）；文字从 `marL` 起；圆点 SHALL 画在形状内；`Paragraphs` 回退同样遵守

### Requirement: flowChartConnector / flowChartOffPageConnector 按形状渲染

`parse_sp_shape` 的线判定 SHALL 只认真正的线 / 连接符 preset：`line`、`straightConnector1`、`bentConnector2..5`、`curvedConnector2..5`。`flowChartConnector`（圆形）与 `flowChartOffPageConnector`（五边形）SHALL 解析为 `kind:"shape"`，带 fill / stroke / paragraphs（`txBody` 文字正常渲染）。`<p:cxnSp>`（`parse_line_shape`）SHALL 仍解析为线。前端 elbow / 线判定 SHALL 排除 `flowchart*` 几何。

#### Scenario: 流程图形 preset 解析为形状

- **WHEN** 解析 `prstGeom` 为 `flowChartConnector` 或 `flowChartOffPageConnector` 的形状
- **THEN** SHALL 得到 `kind:"shape"`（非 line），带 fill / stroke / paragraphs

#### Scenario: 真线 preset 与 cxnSp 仍为线

- **WHEN** 解析 `prstGeom` 为 `line` / `straightConnector1` / `bentConnector2..5` / `curvedConnector2..5`，或遇到 `<p:cxnSp>`
- **THEN** SHALL 仍得到 `kind:"line"`

#### Scenario: 前端 elbow 检测排除 flowchart

- **WHEN** 前端判定 elbow / 线渲染
- **THEN** SHALL 排除 `flowchart*` 几何，SHALL NOT 把 `flowChartConnector` / `flowChartOffPageConnector` 当线渲染

### Requirement: pptx 图表保真（点色 / 图例 / 无边框透明 / 饼图满框）

`parse_chart_xml` SHALL 产出 series `pointColors`（来自直接 `c:dPt` 的 `c:idx@val` + `c:spPr` fill）、chart `showLegend`（来自 `c:legend` 有无）、chart `framed`（来自 chartSpace / plotArea `spPr` 可见 fill / line）。饼图 SHALL 用 `0 0 100 100` 正方形 viewBox、半径约 48 满框；扇区颜色 SHALL 取 `pointColors[i] ?? series color ?? palette`；`showLegend === false` 时 SHALL NOT 渲染图例；`framed === false` 时 SHALL 无卡片 padding / border / background（透明）。旧 mock 模型（字段 undefined）SHALL 保持既有卡片 / 图例行为。

#### Scenario: 解析器产出点色 / 图例 / 边框字段

- **WHEN** 解析含 `c:dPt`、`c:legend`、chartSpace `spPr` 的图表 XML（如协同 slide6 chart1）
- **THEN** SHALL 产出 `pointColors`（如 `[null,"#4472C4"]`）、`showLegend`、`framed`（slide6 → false）

#### Scenario: 饼图满框

- **WHEN** 渲染饼图并叠加白色中心遮罩
- **THEN** SVG SHALL 用 `0 0 100 100` 正方形 viewBox、半径约 48 满框，形成可见圆环

#### Scenario: 扇区应用点色

- **WHEN** 渲染扇区
- **THEN** 颜色 SHALL 取 `pointColors[i] ?? series color ?? palette`，SHALL NOT 全部回落为灰

#### Scenario: 图例 / 边框按开关

- **WHEN** `showLegend === false` 或 `framed === false`（或旧 mock 字段 undefined）
- **THEN** `showLegend === false` 时 SHALL NOT 渲染图例；`framed === false` 时 SHALL 无卡片 padding / border / background；旧 mock 模型 SHALL 保持既有卡片 / 图例行为

### Requirement: pptx 半透明页面背景在白底上合成

`SlideCanvas` SHALL 恒设 `backgroundColor:"#FFFFFF"`，把幻灯片背景 / fill 作为 backgroundImage 层渲染：有 `backgroundImage` 时用 `url(...)`，纯色 fill / background 用 `linear-gradient(color,color)`，渐变 fill 用 `fillToCss`，保留 cover / center。`background:"#F2F2F2B3"` 在白色基上合成后视觉 SHALL 为 `#F6F6F6`（与 WPS 一致），SHALL NOT 为 `#B2B2B3`（透出深色应用底）。缩略图 SHALL 同样处理。

#### Scenario: 画布恒白底

- **WHEN** 检查 `SlideCanvas` 计算样式
- **THEN** `backgroundColor` SHALL 为 `#FFFFFF`，SHALL NOT 直接内联半透明背景色

#### Scenario: 半透明背景合成正确

- **WHEN** 渲染 `background:"#F2F2F2B3"` 的幻灯片（含缩略图）
- **THEN** SHALL 存在背景层（`url(...)` / `linear-gradient(color,color)` / `fillToCss`），合成后视觉 SHALL 为 `#F6F6F6`，SHALL NOT 为 `#B2B2B3`
