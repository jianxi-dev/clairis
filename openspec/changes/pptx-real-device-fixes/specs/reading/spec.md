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

### Requirement: pptx 大媒体库图片不再丢失（media_names + 按需提取）

`PptxParts` SHALL 增全量条目名集合 `media_names`（零字节，读 zip central directory，不受 `MAX_PPTX_MEDIA_TOTAL_BYTES=32MB` 预算限制）。`parse_pic_shape` SHALL 用名集判定条目存在性：字节缺失但名集存在时仍产 image shape + entry（前端按需 `resolve_pptx_image`），SHALL NOT 产 `missing-media` 诊断、SHALL NOT 丢弃 pic 形状。`extract_pptx_parts` 末尾 SHALL 对 master / layout / slide `<p:bg>` 引用的条目做定向补读（需字节做 base64，单文件仍限 `MAX_PPTX_MEDIA_FILE_BYTES=8MB`，不受总预算限制）；字节缓存总预算 32MB SHALL 保留。条目真缺失（名集也没有）时 SHALL 仍产 `missing-media` 诊断。

#### Scenario: 名集判定存在性

- **WHEN** 打开一份大媒体库 deck（如致远 COP-A8 230 页 / 108MB / 365 媒体，zip 顺序中大量 1-7MB 图片），媒体字节预算在 zip 顺序中读满 32MB 即停
- **THEN** 后续条目（如 slide1 封面、slide15 六图）SHALL 仍产 image shape + entry，SHALL NOT 产 `missing-media`、SHALL NOT 因 `contains_key` 失败而丢弃 pic 形状

#### Scenario: 背景图定向补读

- **WHEN** master / layout / slide 的 `<p:bg>` 引用某媒体条目而该条目未在字节预算内
- **THEN** `extract_pptx_parts` SHALL 在末尾对该条目定向补读（单文件 ≤ 8MB），使背景图可产 base64；字节缓存总预算 SHALL 仍为 32MB

#### Scenario: 条目真缺失仍报 missing-media

- **WHEN** 某 pic 条目名不在 `media_names`（真缺失）
- **THEN** SHALL 仍产 `missing-media` 诊断，SHALL NOT 静默丢失

### Requirement: pptx / docx 文本实体与动画属性不再泄漏

`parse_slide` SHALL 处理 quick-xml 0.39 的 `Event::GeneralRef`（实体还原 `amp` / `lt` / `gt` / `quot` / `apos` / 命名实体 + 数字引用 `&#NN;` / `&#xHH;`），使 `&amp;` / `&gt;` 等保真进块文本，SHALL NOT 因 `Ok(_)` 静默丢弃而产出幻影文本。`parse_slide` SHALL 只做 a:t 上下文门控——仅 `<a:t>` 内文本（含 GeneralRef 还原）参与块聚合，`<p:attrName>` 等非 a:t 文本 SHALL NOT 聚成块文本。`docx_viewer` 两处文本收集 SHALL 补 `GeneralRef` 还原（`R&amp;D` → `R&D` 保真），其余行为 SHALL 不变。

#### Scenario: 实体进块文本（幻影消除）

- **WHEN** 解析含 `&amp;` / `&gt;` 的 slide（如协同 deck slide29 `产品&团队` / `党政->金融`）
- **THEN** 块文本 SHALL 保真为 `产品&团队` / `党政->金融`，SHALL NOT 产出 `产品团队` / `党政-金融` 幻影文本

#### Scenario: 非 a:t 文本不进块

- **WHEN** 解析含 `<p:timing>` 的 slide（如致远 deck slide14/15/17，slide15 `<p:attrName>` 实测 style.visibility=31 / ppt_x=9 / ppt_y=9）
- **THEN** `<p:attrName>` 文本 SHALL NOT 聚成块文本（画布下方 4 行垃圾串消除）

#### Scenario: docx 实体保真

- **WHEN** 解析含 `R&amp;D` 的 docx
- **THEN** 文本 SHALL 保真为 `R&D`；其余行为 SHALL 不变

### Requirement: pptx 断行标点压缩与避头尾

> 修订注记（2026-12-25 第三轮 WPS 实证）：本 requirement 的「全角标点压缩 0.5em」已被 R-14 / D16 修订推翻——WPS 页 42 实证标点按 1em 占宽，改以避头尾悬挂 + 实测字宽 + 首行缩进容量 + `white-space: pre` 防二次折行。以下 Scenario 保留为历史记录，实施以 R-14 为准。

`charEmWidth` SHALL 对 U+3000-303F / U+FF01-FF60 / 弯引号 / … 压缩为 0.5em（PowerPoint / WPS 默认标点挤压近似）。`wrapRunsToLines` SHALL 加避头尾：行头禁则字符（`）` `，` 等）悬挂到前行行尾、行尾禁则字符（`（` 等）提前断行；单次回退防死循环。teardrop preset 路径 SHALL 按 OOXML 定义（尖角在右上），与 `rot` 旋转叠加后朝向与 WPS 一致。±1 字符残余差异为已知近似，需真机确认。

#### Scenario: 全角标点按半格估宽

- **WHEN** 断行含全角标点的文本（如信创 deck slide13 `中信银行（大信创）`，16pt、boxW=1929120、marL=143996）
- **THEN** 全角标点 SHALL 按 0.5em 估宽（8em=1625600 ≤ 1785124），SHALL 一行显示，SHALL NOT 断成 `中信银行（大信创` + `）` 孤行

#### Scenario: 行头禁则

- **WHEN** 断行后某视觉行行头为禁则字符（如协同 deck slide42 para2 的 `，`）
- **THEN** 该字符 SHALL 悬挂到前行行尾，SHALL NOT 落在行头

#### Scenario: 行尾禁则

- **WHEN** 断行后某视觉行行尾为禁则字符（如 `（`）
- **THEN** 该字符 SHALL 提前断行，SHALL NOT 落在行尾

#### Scenario: 泪滴形 teardrop 路径

- **WHEN** 渲染 `prst=teardrop` 的形状（如协同 slide27 左上角徽章，`rot=8067191` = 134.45°）
- **THEN** 路径 SHALL 尖角在右上（OOXML 定义），旋转后朝向 SHALL 与 WPS 一致，SHALL NOT 尖角朝上居中成不规则团块

### Requirement: pptx 跨 run 样式保真（italic / bold / underline）

`wrapRunsToLines` 的 pushChar / pushSpace 合并条件 SHALL 补齐 italic / bold / underline 相等（原只比 sizePt + color）。同号同色相邻 run 合并后 SHALL 保真斜体 / 加粗 / 下划线（如「中国核工业」普通与「（商密）」italic 同号同色合并后斜体不丢）。

#### Scenario: 合并不丢样式

- **WHEN** 相邻 run 同号同色但样式不同（如普通 + italic）并满足合并条件
- **THEN** 合并后 SHALL 保真 italic / bold / underline，SHALL NOT 丢失样式

### Requirement: pptx 正文页选中态与缩略图同步

正文 slide section SHALL 传 `active={i===activeIndex}` 并渲染 `data-slide-active` + 克制样式（低强度 outline / box-shadow，用既有 token，不抢眼），与缩略图 is-active 选中同步。翻页（含快捷键）时二者 SHALL 同步指向同一页；非活动页 SHALL NOT 带 `data-slide-active`。

#### Scenario: 活动页有 data-slide-active + 克制样式

- **WHEN** 正文滚动流渲染活动页
- **THEN** 活动页 slide section SHALL 带 `data-slide-active`，样式 SHALL 为低强度 outline / box-shadow（既有 token），SHALL NOT 用高饱和 / 大面积色块

#### Scenario: 翻页（含键盘）同步

- **WHEN** 翻页（含快捷键）切换活动页
- **THEN** 正文 `data-slide-active` 与右侧缩略图 is-active SHALL 同步指向同一页

#### Scenario: 非活动页无该状态

- **WHEN** 渲染非活动页
- **THEN** slide section SHALL NOT 带 `data-slide-active`

### Requirement: pptx DOM 断行与估算一致（全角标点 1em + 避头尾悬挂 + 实测字宽 + 首行缩进容量 + pre 防二次折行）

`charEmWidth` SHALL 对全角标点（U+3000-303F / U+FF01-FF60 / 弯引号 / …）按 1em 估宽，SHALL NOT 压缩为 0.5em；DOM SHALL NOT 存在 `.pptx-punct` 半宽渲染（WPS 页 42 客户需求框 6 行转录实证标点按 1em 占宽）。`wrapRunsToLines` SHALL 做避头尾悬挂：行头禁则字符（`）` `，` `。` 等）悬挂到当前行行尾、行尾禁则字符（`（` 等）断点前移；信创页 39 `中信银行（大信创）` SHALL 为 1 行（闭区间 `）` 悬挂行尾，非半宽）。`charEmWidth` SHALL 用 PingFang SC 实测逐字宽表（A .657…Q .767…W .93、AQKK=2.8em、数字 0.6 多数、1 .401、7 .547 等），SHALL NOT 用 0.62/0.52/0.56/0.35 近似分档或统一 0.5em 低估。`layoutParagraphs` / `paraBlockHeightEmu` 与 `wrapRunsToLines` SHALL 支持首行容量 = `boxW - marL - max(0, indent)`（非圆点段），续行 = `boxW - marL`；页 26「2.把原有…」`indent=2.917cqw` SHALL 计入首行容量，SHALL NOT 因未计入致 DOM 二次折出 `库集` 孤行。`RenderTreeLines` 预排 `<p>` SHALL 加 `white-space: pre`（不二次折行，残余几 px 悬挂标点自然溢出而不是被浏览器折行）；`Paragraphs` 回退（表格）SHALL 保持自然 `pre-wrap`。真实模型页面每个 `.pptx-paragraph` 的 Range clientRects SHALL 只跨 1 个 line box（无二次折行）。**D16 补丁（2026-12-25 第三轮 WPS 对齐实证）**：`spAutoFit` SHALL NOT 走 `normAutofit` 式二分缩字（文字保持原字号），`buildRenderNode` SHALL 在渲染口径高度（`measureParagraphsHeightEmu` = `blockHeightEmu(..., 100)`）超过原 `boxH` 时把 `node.rect.h` 长高（顶边固定、向下），`ShapeNode` SHALL 以 `node.rect` 定位 / 定高（边框 / 底色随之长高），使页 42 客户需求 / 应用价值红框包住全部行（WPS 6 行），SHALL NOT 把字体缩到 99.12%（`fontScalePct=99.12`）而断行少一行；`normAutofit` SHALL 仍收缩。`layoutParagraphs` SHALL 把 `spaceBefore` 只挂段首行、`spaceAfter` 只挂段末行，SHALL NOT 复制到每个折行（否则段距按行重复、高度虚增）。

#### Scenario: 全角标点按 1em 估宽（不压缩）

- **WHEN** 断行含全角标点的文本（如协同 deck 页 42「客户需求」文本框，16pt、boxW=4235032 EMU）
- **THEN** 全角标点 SHALL 按 1em 估宽，DOM SHALL NOT 存在 `.pptx-punct` 半宽渲染；WPS 逐行转录 6 行（`在非信创环境财务司、人事司等司局已在司局` / `范围内使用协同办公系统（公文、审批、文档` / `等）。` / `在本次AQKK试点建设中，致远作为核心供应商，` / `承建总局13个司局的公文处理与协同办公系统` / `建设。`）SHALL 复现

#### Scenario: 避头尾悬挂

- **WHEN** 断行后某视觉行行头为闭区间禁则字符（如信创页 39 `中信银行（大信创）` 的 `）`）
- **THEN** 该字符 SHALL 悬挂到当前行行尾（行头禁则），`中信银行（大信创）` SHALL 为 1 行，SHALL NOT 断成 `中信银行（大信创` + `）` 孤行（非因标点半宽）

#### Scenario: 行尾禁则

- **WHEN** 断行后某视觉行行尾为开区间禁则字符（如 `（`）
- **THEN** 该字符 SHALL 断点前移，SHALL NOT 落在行尾

#### Scenario: 首行正 indent 容量计入

- **WHEN** 非圆点段落首行带正 `indent`（如页 26「2.把原有…」`indent=2.917cqw`）
- **THEN** 首行容量 SHALL = `boxW - marL - max(0, indent)`，续行 = `boxW - marL`；SHALL NOT 因未计入 indent 致 DOM 二次折出 `库集` 孤行

#### Scenario: 预排行不二次折行

- **WHEN** 在真实模型页面测量每个 `.pptx-paragraph` 的 Range clientRects
- **THEN** `RenderTreeLines` 预排 `<p>` SHALL 加 `white-space: pre`，SHALL 只跨 1 个 line box（无二次折行）；`Paragraphs` 回退（表格）SHALL 保持自然 `pre-wrap`

#### Scenario: charEmWidth ASCII 实测字宽表

- **WHEN** 计算 ASCII 字符宽度
- **THEN** SHALL 用 PingFang SC 实测逐字宽表（A .657…Q .767…W .93、AQKK=2.8em、数字 0.6 多数、1 .401、7 .547 等），SHALL NOT 用 0.62/0.52/0.56/0.35 近似分档或统一按 0.5em 低估 PingFang 实际宽度

#### Scenario: spAutoFit 不缩字号且形状向下长高

- **WHEN** 渲染 `spAutoFit`（按文字调整形状）的文本框（如协同 deck 页 42「客户需求」/ 应用价值，16pt、boxW=4235032 EMU）
- **THEN** 文字 SHALL 保持原字号（SHALL NOT 走 `normAutofit` 二分缩字把字体缩到 99.12%）；当渲染口径高度超过原 `boxH` 时形状 SHALL 向下长高（顶边固定，实测 `shape h=1672253` > `boxH=1580813`），红框 SHALL 包住全部行（WPS 6 行），SHALL NOT 因缩字断行少一行；`normAutofit` SHALL 仍按原语义收缩

#### Scenario: 段距只在段首 / 段末行生效

- **WHEN** 段落带 `spaceBefore` / `spaceAfter` 且折成多行（`RenderTreeLines` 每行一个 `<p>`）
- **THEN** `spaceBefore` SHALL 只挂段首行、`spaceAfter` SHALL 只挂段末行，SHALL NOT 复制到每个折行（否则段距按行重复、高度虚增，而 `paraBlockHeightEmu` 按段计一次）

### Requirement: pptx 组旋转 / flip 合成（泪滴形徽章朝向）

`walk_sp_tree` 的 `Map` SHALL 支持组旋转（绕组框中心顺时针）与 flip 合成；子形状 center SHALL 按组旋转映射，`rotation = normalize(xfrm.rot + 累计 rot)`，统一作用于 sp / pic / table / chart / diagram / ole / line / 嵌套组。协同 slide27 泪滴形（自身 `rot=8067191`=134.45°）在组 `rot=16200000`=270° 下 SHALL 得 44.45°（尖角朝右，与 WPS 一致）。既有 `rot=0` 组行为 SHALL 不变。

#### Scenario: 组旋转合成

- **WHEN** 解析 `p:grpSp` 内带 `rot` 的子形状（如协同 slide27 徽章，组 `rot=16200000`=270°、泪滴 `rot=8067191`=134.45°）
- **THEN** 子形状 rotation SHALL 为 `normalize(134.45 + 270) = 44.45°`，尖角朝右，SHALL NOT 只带自身 134.45° 朝下

#### Scenario: 子形状 center 按组旋转映射

- **WHEN** 组旋转时映射子形状 center
- **THEN** 不对称子形状位置 SHALL 正确

#### Scenario: flip 合成

- **WHEN** 组带 flip
- **THEN** flip SHALL 合成；至少无旋转 flip 组 SHALL 正确

#### Scenario: 既有 rot=0 组行为不变

- **WHEN** 解析 `rot=0` 的组
- **THEN** SHALL 保持既有行为（只平移缩放），SHALL NOT 因本要求改变

### Requirement: pptx 斜体确定性斜切（WKWebView CJK 兜底）

斜体 run SHALL 渲染为 `font-style: normal` + `display:inline-block` + `transform: skewX(-12deg)`（transform 不影响布局宽度），`RenderTreeLines` 与 `Paragraphs` 两路统一；非斜体 run SHALL 不受影响。（商密）（蓝红）（大信创）（小信创）（中信创）（最大）等 6 处斜体 SHALL 在真机 WKWebView 可辨（需真机确认）。

#### Scenario: 斜体 run 渲染为斜切

- **WHEN** 渲染斜体 run（模型 italic=true）
- **THEN** SHALL 为 `font-style: normal` + `display:inline-block` + `transform: skewX(-12deg)`，SHALL NOT 仅挂 `font-style: italic`（WKWebView 对 PingFang 中文不做伪斜体合成）

#### Scenario: 非斜体不受影响

- **WHEN** 渲染非斜体 run
- **THEN** SHALL 保持既有渲染，SHALL NOT 带 skewX / inline-block 副作用

#### Scenario: 真机可辨

- **WHEN** 在真机 WKWebView 查看（商密）等 6 处斜体
- **THEN** SHALL 可辨（需真机确认）

### Requirement: pptx 正文页选中态可感知但不抢眼

活动页 slide section SHALL 带 accent 环：`outline: 0.125rem solid color-mix(in srgb, var(--app-accent) 45%, transparent)` + `outline-offset: 0.25rem`，并带轻阴影 `0 0.25rem 1rem color-mix(in srgb, var(--app-accent) 12%, transparent)`（token-only，弱于缩略图 active），SHALL NOT 用几乎不可见的 `--app-accent-soft`（10% alpha）。翻页（含快捷键）时正文选中态与右侧缩略图 is-active / `activeIndex` SHALL 同步指向同一页；非活动页 SHALL NOT 带该状态。

#### Scenario: 活动页 accent 环 + 轻阴影

- **WHEN** 渲染正文活动页
- **THEN** slide section SHALL 带 accent 环（`color-mix` --app-accent 45%）+ 轻阴影（12%），SHALL NOT 用 `--app-accent-soft`（10% alpha）等几乎不可见的样式

#### Scenario: 与缩略图选中 / activeIndex 同步

- **WHEN** 翻页（含快捷键）切换活动页
- **THEN** 正文选中态与右侧缩略图 is-active / `activeIndex` SHALL 同步指向同一页

#### Scenario: 非活动页无该状态

- **WHEN** 渲染非活动页
- **THEN** slide section SHALL NOT 带该 accent 环状态
