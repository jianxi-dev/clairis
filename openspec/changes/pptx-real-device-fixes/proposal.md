# Why

用户 2026-12-24 真机测试（`npm run tauri dev`，样本含大冢制药、安擎）反馈三项可视缺陷，2026-12-25 追加真机反馈一轮（样本含大冢制药、协同办公系统信创改造项目_设计方案V1.0），共八项：

- **图片破图**：大冢制药封面 / 右上 logo、安擎右上 logo 均显示为破图「? 图标」。根因是 asset protocol 通路未接通——`PptxViewer.tsx` 的 `usePptxImageMap` 把 `resolve_pptx_image` 返回的临时缓存绝对路径（`temp_dir/biaoyue-pptx-media/<hash>.<ext>`）直接塞进 `<img src>`，WebView 把 `/var/folders/...` 当相对 URL → 404；且 `tauri.conf.json` 的 `assetProtocol.scope` 未含 `$TEMP/**`。后端提取本身正常（探针实测大冢 slide1 有 image shapes，`image_entry=ppt/media/image15.png` / `image16.png`）。
- **表格页「变成文字」**：#3012 的 `uncoveredSlideText` / `shapeTexts` 只读 `shape.paragraphs`，未计入 `shape.table.rows[].cells[].paragraphs`，表格页（如安擎 slide3）把单元格文字当未覆盖 blocks 在画布下方重复倾倒。
- **占位条噪音**：`walk_sp_tree` 把结构元素 `p:nvGrpSpPr` / `p:grpSpPr` 归入 unknown 分支，每页固定 2 条 `unknown-element` 诊断 / 占位；探针实测 60 份样本中真实未识别元素为空，该 2 条是唯一来源。
- **方向键问题依旧（2026-12-25）**：用户反馈「所有文档均这样」，测试文档 `/Users/mason/Downloads/中国?冢制药有限公司协同项目启动会.pptx`，点击 PPT 后按左右方向键就换成另一文档（截图呈图片页签），上下键没反应。根因已定位（见 D5）。
- **圆点位置错误（2026-12-25）**：用户截图 `本应用打开圆点位置.png` vs `wps打开圆点位置.png`，本应用把项目符号画在文本框边框之外（大冢 slide14）；协同办公 slide6 每个视觉折行都重复一个圆点（WPS 每段只一个圆点，续行在 marL 处对齐）。根因已定位（见 D7）。
- **流程图连接符被当成线（2026-12-25）**：协同办公 slide13，本应用渲染成白色括号 / U 形且无文字，WPS 渲染成彩色圆点 / 五边形（S/N1..N6/E）。根因已定位（见 D6）。
- **图表失真（2026-12-25）**：协同办公 slide6，本应用渲染成 3 个白底圆角卡片写「Region 1」，WPS 渲染成 3 个蓝灰圆环（带图标 / 标题）。根因已定位（见 D8）。
- **页面背景发灰（2026-12-25）**：协同办公全部截图，本应用页面背景取样 `#B2B2B3`，WPS 为 `#F6F6F6`。根因是半透明背景叠在深色应用底上（见 D9）。
- **OLE Visio 预览（2026-12-25，已知限制，不在本 change 修复）**：协同办公 slide11 是 `Visio.Drawing.15` OLE 对象，预览图是 733KB Windows EMF/EMF+；本应用 WebView 无法渲染 EMF，保留 OLE 卡片 + 工具栏「用系统应用打开」。WPS 原生渲染 EMF。渲染 EMF/EMF+ 需独立的 Windows 元文件渲染器，超出本 change 范围，记为 Non-goal / 已知限制。

# What Changes

- **D1 图片 asset URL**：`src-tauri/tauri.conf.json` 的 `assetProtocol.scope` 增 `"$TEMP/**"`；前端 `usePptxImageMap` 存 `convertFileSrc(resolved)` 后的 asset URL（`asset://` 前缀），`<img src>` 用转换后的 URL。后端提取逻辑零改动（`resolve_pptx_image` / `extract_pptx_entry` 行为不变）。
- **D2 表格文本覆盖集**：`shapeTexts` 复用既有段落文本 helper，并入 `shape.table.rows[].cells[].paragraphs`；表格 / 形状已覆盖的文字不再渲染为 `pptx-block`；真正未被覆盖的 blocks 仍渲染；纯文本回退与缩略图不变。chart / diagram 文字本就不从 slide blocks 来，不计入覆盖集。
- **D3 结构节点跳过**：`walk_sp_tree` 跳过 `p:nvGrpSpPr` / `p:grpSpPr`（不产生诊断 / 占位）；真实未知元素的诊断与占位保留。任意正常演示页诊断数不再固定 +2。
- **D4 方向键（历史未决 → 由 D5 解决）**：用户报告的「按右方向键 PPT 变成另一个 Markdown 文档」在 2026-12-24 未复现，曾记为 `open-question`。2026-12-25 追加「图片页签 + pptx 页签」复现路径后定位根因（见 D5），D4 的未决结论作废，由 D5 取代。
- **D5 方向键根因修复**：`PreviewView.tsx` 的 `ImagePreview` 把全局 store 的 `activeTabId` 当作 `tabId` 传给 `ImageViewer`。ContentArea 的 keep-alive 会保留最近访问过的查看器页签的隐藏 `PreviewView` 实例；当 pptx 页签激活且此前打开 / 挂载过任意图片页签时，隐藏的图片查看器 `isActivePane()` 与活动页签 id 比较后返回 true，其 window capture 阶段的 keydown 处理器先于 `PptxViewer` 拦截 ArrowLeft/Right/Up/Down。ArrowRight/Left 调 `goNext/goPrev → switchTo(tabId, nextPath) → setTabPath/setTabTitle` 作用于**活动的 pptx 页签**：路径 / 标题变成同级图片路径而 `fileKind` 仍为 `"pptx"` → `PptxViewer` 按 pptx 读 PNG → `无法预览：演示读取失败`；ArrowUp/Down 被吞掉 / 平移隐藏图片 → 无反应。这也解释了截图里页签显示为图片图标（「长图默认比例不清晰」）。修复：`PreviewView` 把自有 `sessionKey`（页签 id）作为 `tabId` 传给 `ImagePreview → ImageViewer`，移除全局 `activeTabId` 读取；隐藏图片页签的 `isActivePane()` 恒为 false，活动图片页签仍继承同目录图片导航。补 image 页签 + pptx 页签 e2e 回归。
- **D6 流程图连接符分类修复**：`parse_sp_shape` 的 `is_line_preset` 用 `geom == "line" || geom.to_lowercase().contains("connector")`，把 `flowChartConnector`（圆形）与 `flowChartOffPageConnector`（五边形）误判为线；前端 line 分支同样 `g.includes("connector")`。修复：只有真正的线 / 连接符 preset 才算线（`line`、`straightConnector1`、`bentConnector2..5`、`curvedConnector2..5`）；`flowChartConnector` / `flowChartOffPageConnector` 解析为 `kind:"shape"`，带 fill / stroke / paragraphs；`<p:cxnSp>`（`parse_line_shape`）不变。前端 elbow 检测排除 `flowchart*` 几何作防御。
- **D7 项目符号段落排版修复**：`layoutParagraphs` 把 `bullet` 与 `indent` 挂到每个折行视觉行，`RenderTreeLines` 在每个视觉行画圆点；续行应无圆点且从 `marginLeft`（marL）起。折行宽度 / autofit 未计入 marL（slide6 段落 marL=285750），宽度须预留 marL。负 `text-indent` + `margin-left` 加在 flex 子项 `<p>` 上在 WebKit 里把圆点画到形状外；圆点 span 在 DOM 里实测宽度为 0，文字没落在 marL。修复：显式圆点单元格布局——`hangingStart = max(0, marL + indent)`，`hangingWidth = max(0, marL - hangingStart)`；带圆点首行 `<p>` 的 `marginLeft = hangingStart`、无负 `text-indent`，圆点为宽 `hangingWidth` 的 inline-block 单元格（居中），文字从 `hangingStart + hangingWidth = marL` 起；续行 `<p>` `marginLeft = marL`、无圆点 / 缩进；折行 / autofit 宽度 = `boxW - max(0, marL)`。`RenderTreeLines` 与 `Paragraphs` 回退（后者用两列 grid 保持自然折行对齐 marL）都按此；非圆点段落保持既有 `marginLeft` / `textIndent` 行为。
- **D8 图表保真**：`ChartNode` 用 100×60 饼图 viewBox（饼太小，被白色中心圆完全盖住）；`.pptx-chart` 无条件加白底卡片 padding / border / background，图例恒渲染（「Region 1」/ 分类）；parser 忽略 `c:dPt` 逐点颜色（所有扇区灰）。修复：后端 `parse_chart_xml` 新增 camelCase 字段——series `pointColors?: (string|null)[]`（来自直接 `c:dPt` 的 `c:idx@val` + `c:spPr` fill）、chart `showLegend?: boolean`（来自 `c:legend` 有无）、`framed?: boolean`（来自 chartSpace / plotArea `spPr` 可见 fill / line，slide6 为 false）。前端：饼图 viewBox 改 `0 0 100 100`、半径约 48 满框；扇区用 `pointColors[i] ?? series color ?? palette`；`showLegend !== false` 才渲染图例（旧 mock 无该字段仍显示）；`framed === false` 时用透明 / 无边框 / 无 padding 样式（旧 mock 无该字段仍为卡片）。
- **D9 半透明页面背景白底合成**：deck slideMaster2 背景为 `bg1 lumMod 95000 + alpha 70000`，Rust 产出 `background:"#F2F2F2B3"`；`SlideCanvas` 直接内联该色，把 70% 灰叠在深色应用底（`#1a1b1e`）上 → `#B2B2B3`，叠在白纸上才是 WPS 的 `#F6F6F6`。修复：`SlideCanvas` 恒设不透明白底（`backgroundColor:"#FFFFFF"`），把幻灯片背景 / fill 作为 backgroundImage 层渲染（有 backgroundImage 用 `url(...)`，否则用 `linear-gradient(color,color)` 表示纯色 fill / background，渐变 fill 用 `fillToCss`），保留 cover / center；缩略图同样处理。
- **已知限制（Non-goal，不声称修复）**：协同办公 slide11 的 `Visio.Drawing.15` OLE 预览图是 733KB Windows EMF/EMF+，本应用 WebView 无法渲染，保留 OLE 卡片 + 「用系统应用打开」入口；WPS 原生渲染 EMF。EMF/EMF+ 渲染需独立 Windows 元文件渲染器，超出本 change 范围。

# Capabilities

## Modified Capabilities

- `reading`：ADDED 八条 requirement——「pptx 内嵌图片在桌面端可见」「pptx 结构化页表格文本不重复倾倒」「pptx 结构节点不产生未知元素占位」「pptx 隐藏图片页签不再拦截方向键」「pptx 项目符号段落排版（首行单符号 + 续行对齐）」「flowChartConnector / flowChartOffPageConnector 按形状渲染」「pptx 图表保真（点色 / 图例 / 无边框透明 / 饼图满框）」「pptx 半透明页面背景在白底上合成」（见 `specs/reading/spec.md`）。

# Impact

- 前端：`src/components/Content/PptxViewer.tsx`（`usePptxImageMap` 存 asset URL；`shapeTexts` 并入表格单元格段落；`RenderTreeLines` / `Paragraphs` / `ChartNode` / `SlideCanvas` 对应 D7 / D8 / D9）、`src/components/Content/PreviewView.tsx`（`ImagePreview` 传自有 `sessionKey` 为 `tabId`，D5）、`src/lib/pptxTextLayout.ts`（`layoutParagraphs` 只首行圆点 / 预留 marL，D7）。
- 配置：`src-tauri/tauri.conf.json`（`assetProtocol.scope` 增 `"$TEMP/**"`）。
- 后端：`src-tauri/src/pptx_render.rs`（`walk_sp_tree` 跳过 `nvGrpSpPr` / `grpSpPr`；`parse_sp_shape` 的 `is_line_preset` 收紧，D6；`parse_chart_xml` 增 `pointColors` / `showLegend` / `framed`，D8）。
- 制品：`openspec/changes/pptx-real-device-fixes/**`、`docs/requirements/pptx-real-device-fixes/requirements.md`。
- 测试：`src/__tests__/**`（图片 asset URL / 表格去重 / 结构节点诊断计数 / 段落排版 / 图表字段 / 背景合成）、`cargo test`（`walk_sp_tree` 诊断、`parse_sp_shape` 分类、`parse_chart_xml` 字段）、`e2e/tauri`（多页签 + 方向键回归、图片页签 + pptx 页签、圆点几何、图表、背景）。
- 不影响：后端图片提取逻辑（`resolve_pptx_image` / `extract_pptx_entry`）；#3012 覆盖判定语义（折叠空白后相等）；真实未知元素诊断；`<p:cxnSp>` 线形状；旧 mock 图表模型（无新字段）的卡片 / 图例行为；pptx 之外的格式查看器；`openspec/specs/` 主规格（只写 delta）；EMF/EMF+ 渲染（已知限制，见 Non-goals）。
- 数据面：无新增可配置面；`assetProtocol.scope` 为安全白名单而非用户数据面（见 design `## 数据面`）；D5-D9 均不引入配置字段 / 存储。
- 依赖：本 change 叠加在未合并的 `feat/format-fidelity-c`（分支 `fix/pptx-real-device-fixes` @ 81e4203a）之上，同一 worktree。
