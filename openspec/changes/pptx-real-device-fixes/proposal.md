# Why

用户 2026-12-24 真机测试（`npm run tauri dev`，样本含大冢制药、安擎）反馈三项可视缺陷，2026-12-25 追加真机反馈一轮（样本含大冢制药、协同办公系统信创改造项目_设计方案V1.0），2026-12-25 再追加真机反馈第二轮（样本含致远 COP-A8 协同管理软件 V10.0 SP1 发布文档 应用篇、协同办公系统信创改造项目_设计方案V1.0），累计十五项：

- **图片破图**：大冢制药封面 / 右上 logo、安擎右上 logo 均显示为破图「? 图标」。根因是 asset protocol 通路未接通——`PptxViewer.tsx` 的 `usePptxImageMap` 把 `resolve_pptx_image` 返回的临时缓存绝对路径（`temp_dir/biaoyue-pptx-media/<hash>.<ext>`）直接塞进 `<img src>`，WebView 把 `/var/folders/...` 当相对 URL → 404；且 `tauri.conf.json` 的 `assetProtocol.scope` 未含 `$TEMP/**`。后端提取本身正常（探针实测大冢 slide1 有 image shapes，`image_entry=ppt/media/image15.png` / `image16.png`）。
- **表格页「变成文字」**：#3012 的 `uncoveredSlideText` / `shapeTexts` 只读 `shape.paragraphs`，未计入 `shape.table.rows[].cells[].paragraphs`，表格页（如安擎 slide3）把单元格文字当未覆盖 blocks 在画布下方重复倾倒。
- **占位条噪音**：`walk_sp_tree` 把结构元素 `p:nvGrpSpPr` / `p:grpSpPr` 归入 unknown 分支，每页固定 2 条 `unknown-element` 诊断 / 占位；探针实测 60 份样本中真实未识别元素为空，该 2 条是唯一来源。
- **方向键问题依旧（2026-12-25）**：用户反馈「所有文档均这样」，测试文档 `/Users/mason/Downloads/中国?冢制药有限公司协同项目启动会.pptx`，点击 PPT 后按左右方向键就换成另一文档（截图呈图片页签），上下键没反应。根因已定位（见 D5）。
- **圆点位置错误（2026-12-25）**：用户截图 `本应用打开圆点位置.png` vs `wps打开圆点位置.png`，本应用把项目符号画在文本框边框之外（大冢 slide14）；协同办公 slide6 每个视觉折行都重复一个圆点（WPS 每段只一个圆点，续行在 marL 处对齐）。根因已定位（见 D7）。
- **流程图连接符被当成线（2026-12-25）**：协同办公 slide13，本应用渲染成白色括号 / U 形且无文字，WPS 渲染成彩色圆点 / 五边形（S/N1..N6/E）。根因已定位（见 D6）。
- **图表失真（2026-12-25）**：协同办公 slide6，本应用渲染成 3 个白底圆角卡片写「Region 1」，WPS 渲染成 3 个蓝灰圆环（带图标 / 标题）。根因已定位（见 D8）。
- **页面背景发灰（2026-12-25）**：协同办公全部截图，本应用页面背景取样 `#B2B2B3`，WPS 为 `#F6F6F6`。根因是半透明背景叠在深色应用底上（见 D9）。
- **OLE Visio 预览（2026-12-25，已知限制，不在本 change 修复）**：协同办公 slide11 是 `Visio.Drawing.15` OLE 对象，预览图是 733KB Windows EMF/EMF+；本应用 WebView 无法渲染 EMF，保留 OLE 卡片 + 工具栏「用系统应用打开」。WPS 原生渲染 EMF。渲染 EMF/EMF+ 需独立的 Windows 元文件渲染器，超出本 change 范围，记为 Non-goal / 已知限制。

**2026-12-25 第二轮反馈（7 条，用户原话）**：

- **有些 PPT 页下面还是有多余文字**：画布下方出现幻影文本。两个根因叠加——① quick-xml 0.39 把 `&amp;` / `&gt;` 作为独立 `Event::GeneralRef` 发出，`parse_slide` 只有 Text 分支 + `Ok(_)` 静默丢弃，协同 deck slide29 块文本 `产品&团队` → `产品团队`、`党政->金融` → `党政-金融`，与形状文本不一致（截图实证 3 条：产品团队 / 《等保国密信创》 / 行业：党政-金融…）；② `parse_slide` 收集**所有**文本节点而非仅 `<a:t>`，致远 deck slide14/15/17 的 `<p:timing>` 里 `<p:attrName>` 文本（`style.visibility` / `ppt_x` / `ppt_y`，slide15 实测 31+9+9 个）聚成块文本 → 画布下方 4 行垃圾串（见 D11 / D12）。
- **首页是一张图片，未显示**：`/Users/mason/Downloads/致远 COP-A8 协同管理软件V10.0 SP1版 发布文档 应用篇.pptx`（230 页 / 108MB / 365 媒体 / zip 顺序中大量 1-7MB 图片）首页封面图与 slide15 六图均不显示，chip 显示「媒体·暂不支持」。根因：`extract_pptx_parts` 媒体字节循环受 `MAX_PPTX_MEDIA_TOTAL_BYTES=32MB` 预算按 zip 顺序读满即停，后续条目不进 `parts.media` → `parse_pic_shape` 的 `contains_key` 检查失败 → `missing-media` 诊断且 **pic 形状整体被丢弃**（见 D10）。
- **文字斜体没有，括号会导致换行**：① 斜体丢失——`wrapRunsToLines` 的 pushChar / pushSpace 合并条件只比 sizePt + color，「中国核工业」(普通) 与「（商密）」(italic 同号同色) 合并后斜体丢失（模型里 italic:true 存在、渲染层 fontStyle 映射完好，问题只在合并；bold / underline 同理，见 D14）；② 括号换行——信创 deck slide13 `中信银行（大信创）`（16pt、boxW=1929120、marL=143996）断成 `中信银行（大信创` + `）` 孤行，WPS 一行（闭区间 `）` 悬挂行尾，见 D16 修订）；协同 deck slide42 para2 我们 3 行且 `，` 行头，WPS 6 行（避头尾，见 D16 修订）。
- **文本框内文字错行错位**：同 D13 / D16（避头尾悬挂 + 首行缩进容量 + pre 防二次折行）。
- **图形显示错位**：协同 slide27 左上角徽章本应用渲染成不规则团块，WPS 为带尖角的水滴徽章。根因是**泪滴形 teardrop preset 的路径画错**（现路径尖角朝上居中，OOXML teardrop 尖角在右上）+ `rot=8067191`（=134.45°）旋转后朝向差异（见 D13 附 / 任务 14）。
- **有提示媒体暂不支持**：同 D10（大媒体库丢图触发 `missing-media` 诊断）。
- **查看 PPT，正文页增加选中态**：缩略图已有 is-active 高亮，正文滚动流无选中指示；要求四周加阴影或其他效果、不抢眼、与缩略图选中同步，且按快捷键翻页时右侧缩略图选中也同步（见 D15）。

**2026-12-25 第三轮复测反馈（第二轮修复后复测，用户原话）**：

- **上轮只有多余文字 + 媒体提示两项好了，其他「有变化但都不好」**：斜体 / 括号 / 错行 / 图形错位 / 选中态在上轮报告为「已修复」，实测均未真正生效。映射为 D16（DOM 二次折行 / 孤字行 / 列内容溢出）、D18（斜体 WKWebView 不倾斜）、D19（选中态不可见）；「多余文字 / 媒体提示」两项用户确认已好，保留。
- **27 页徽章形状 / 朝向应该是向右，你识别成向下了**：协同 deck slide27 徽章朝向错误。映射为 D17（组旋转未合成）。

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

**2026-12-25 第二轮新增（D10-D15）**：

- **D10 大媒体库丢图修复**：`PptxParts` 增 `media_names`（全量条目名集合，零字节）；`parse_pic_shape` 用名集判定存在性（字节缺失仍产 image + entry、无 `missing-media`）；背景图（需字节做 base64）在 `extract_pptx_parts` 末尾对 master / layout / slide `<p:bg>` 引用的条目做定向补读（单文件仍限 8MB，不受总预算限制）。字节缓存预算 32MB 保留。
- **D11 quick-xml 实体还原**：`parse_slide` 补 `GeneralRef` 分支（实体还原 + 数字引用）；`docx_viewer` 两处文本收集同补（`R&amp;D` → `R&D` 保真）；Rust 单测覆盖。旁证：xlsx_viewer 已有 GeneralRef 还原 helper（438 行）、pptx_render 自定义解析器已处理，只有这两处漏。
- **D12 timing 文本门控**：`parse_slide` 改为 a:t 上下文门控——仅 `<a:t>` 内文本参与块聚合（含 GeneralRef），`<p:attrName>` 等非 a:t 文本不进块。
- **D13 标点压缩 + 避头尾**：`charEmWidth` 对 U+3000-303F / U+FF01-FF60 / 弯引号 / … 压缩为 0.5em（PowerPoint / WPS 默认标点挤压近似）；`wrapRunsToLines` 加避头尾（行头禁则字符悬挂到前行行尾、行尾禁则字符提前断行；单次回退防死循环）。±1 字符残余差异（如 slide27「严」字位）记为已知近似，需真机确认。（注：全角标点压缩 0.5em 已被 D16 修订推翻，见 D16 与决策台账 2026-12-25 第三轮 WPS 实证修订行。）
- **D14 run 合并样式保真**：`wrapRunsToLines` 的 pushChar / pushSpace 合并条件补齐 italic / bold / underline 相等（原只比 sizePt + color）。
- **D15 正文页选中态**：正文 slide section 传 `active={i===activeIndex}`，渲染 `data-slide-active` + 克制样式（低强度 outline / box-shadow，用既有 token），与缩略图选中同步；先查 design-system spec 既有选中条款，无则 decisions.md append 一行。数据面：无。
- **泪滴形 teardrop 路径（图形错位，反馈 5）**：现路径尖角朝上居中，OOXML teardrop 尖角在右上；`rot=8067191`（134.45°）旋转后朝向差异放大。归入任务 14 前端改动（spec 对应 A-11.4），与 D13 同批修复。

**2026-12-25 第三轮复测新增（D16-D19）**：

- **D16 DOM 断行与估算一致（WPS 实证修订）**：用户 WPS 截图（页 42 客户需求框，16pt、boxW=4235032 EMU）逐行转录 6 行，标点按 1em 占宽未压缩 → 推翻同日前一版「压缩 0.5em」决策。修订：① 全角标点恢复 1em，删除 `.pptx-punct` 半宽渲染；② `wrapRunsToLines` 避头尾悬挂（行头禁则 `）` `，` `。` 挂当前行行尾、行尾禁则 `（` 断点前移），信创页 39 `中信银行（大信创）` 一行靠 `）` 悬挂；③ `charEmWidth` 改用 PingFang SC 实测逐字宽表（A .657…Q .767…W .93、AQKK=2.8em、数字 0.6 多数、1 .401、7 .547 等）；④ 首行正 `indent` 容量计入（`boxW - marL - max(0,indent)`，修复页 26「2.把原有…」`indent=2.917cqw` 未计入致 `库集` 孤行）；⑤ 预排 `<p>` 加 `white-space: pre` 防二次折行（`Paragraphs` 回退保持 `pre-wrap`）。
- **D17 组旋转 / flip 合成**：`walk_sp_tree` 的 `Map` 支持组旋转（绕组框中心顺时针）与 flip 合成，子形状 center 映射 + `rotation = normalize(xfrm.rot + 累计 rot)`，统一作用于 sp / pic / table / chart / diagram / ole / line / 嵌套组；Rust 单测 + 真实 deck 探针确认 slide27 泪滴 44.45°。
- **D18 斜体确定性斜切兜底**：斜体 run 改为 `font-style: normal` + `display:inline-block` + `transform: skewX(-12deg)`（transform 不影响布局宽度），`RenderTreeLines` 与 `Paragraphs` 两路统一。
- **D19 正文页选中态可感知但不抢眼**：`.pptx-slide-active` 加强为 `outline: 0.125rem solid color-mix(in srgb, var(--app-accent) 45%, transparent); outline-offset: 0.25rem;` + 轻阴影 `0 0.25rem 1rem color-mix(in srgb, var(--app-accent) 12%, transparent)`（token-only，弱于缩略图 active），与缩略图同步（已有）；`docs/design/system/decisions.md` 由实现 agent 追加修订行。

**2026-12-25 第三轮 WPS 对齐实证补丁（D16 补丁）**：

- **spAutoFit 不缩字且形状向下长高**：OOXML `spAutoFit` = 按文字调整形状（文字保持原字号，形状高度随内容向下长高），不是 `normAutofit` 式二分缩字。此前 `buildRenderNode` 把 `sp` 与 `norm` 一同二分收缩 → 页 42 客户需求字体缩到 99.12%（`fontScalePct=99.12`）、断行 5 行而 WPS 6 行。修：仅 `norm` 启用收缩；`sp` 不缩字，并在渲染口径高度（`measureParagraphsHeightEmu` = `blockHeightEmu(..., 100)`）超过原 `boxH` 时把 `node.rect.h` 长高（顶边固定、向下），`ShapeNode` 以 `node.rect` 定位 / 定高（边框 / 底色随之长高），红框包住全部行（实测 `shape h=1672253` > `boxH=1580813`），与 WPS 一致。
- **段距只挂段首 / 段末行**：`layoutParagraphs` 此前把 `spaceBefore` / `spaceAfter` 复制到每个折行，`RenderTreeLines` 每行一个 `<p>` → 段距按行重复（高度虚增，`paraBlockHeightEmu` 却按段计一次）。修：`spaceBefore` 只挂段首行、`spaceAfter` 只挂段末行。

# Capabilities

## Modified Capabilities

- `reading`：ADDED 十三条 requirement——「pptx 内嵌图片在桌面端可见」「pptx 结构化页表格文本不重复倾倒」「pptx 结构节点不产生未知元素占位」「pptx 隐藏图片页签不再拦截方向键」「pptx 项目符号段落排版（首行单符号 + 续行对齐）」「flowChartConnector / flowChartOffPageConnector 按形状渲染」「pptx 图表保真（点色 / 图例 / 无边框透明 / 饼图满框）」「pptx 半透明页面背景在白底上合成」（2026-12-24 / 12-25 第一轮，R-1..R-8）；2026-12-25 第二轮追加五条——「pptx 大媒体库图片不再丢失（media_names + 按需提取）」「pptx/docx 文本实体与动画属性不再泄漏」「pptx 断行标点压缩与避头尾」「pptx 跨 run 样式保真（italic/bold/underline）」「pptx 正文页选中态与缩略图同步」；2026-12-25 第三轮复测追加四条——「pptx DOM 断行与估算一致（全角标点 1em + 避头尾悬挂 + 实测字宽 + 首行缩进容量 + pre 防二次折行）」「pptx 组旋转 / flip 合成（泪滴形徽章朝向）」「pptx 斜体确定性斜切（WKWebView CJK 兜底）」「pptx 正文页选中态可感知但不抢眼」（见 `specs/reading/spec.md`）。

# Impact

- 前端：`src/components/Content/PptxViewer.tsx`（`usePptxImageMap` 存 asset URL；`shapeTexts` 并入表格单元格段落；`RenderTreeLines` / `Paragraphs` / `ChartNode` / `SlideCanvas` 对应 D7 / D8 / D9；正文 slide section 选中态 `data-slide-active`，D15；预排行 `white-space: pre` + 斜体 `skewX(-12deg)`，D16 / D18）、`src/components/Content/PreviewView.tsx`（`ImagePreview` 传自有 `sessionKey` 为 `tabId`，D5）、`src/lib/pptxTextLayout.ts`（`layoutParagraphs` 只首行圆点 / 预留 marL / 首行 indent 容量，D7 / D16；`charEmWidth` 全角 1em + ASCII 实测字宽表 + `wrapRunsToLines` 避头尾悬挂 + 合并条件补样式，D13 / D14 / D16）、`src/styles/viewers.css`（正文页选中态 accent 环样式，D15 / D19）。
- 配置：`src-tauri/tauri.conf.json`（`assetProtocol.scope` 增 `"$TEMP/**"`）。
- 后端：`src-tauri/src/pptx_render.rs`（`walk_sp_tree` 跳过 `nvGrpSpPr` / `grpSpPr` + `Map` 合成组 `rot`/flip，D3 / D17；`parse_sp_shape` 的 `is_line_preset` 收紧，D6；`parse_chart_xml` 增 `pointColors` / `showLegend` / `framed`，D8；`parse_slide` 补 `GeneralRef` 分支 + a:t 门控，D11 / D12；`parse_pic_shape` 用 `media_names` 判定，D10）、`src-tauri/src/pptx_viewer.rs`（`PptxParts` 增 `media_names`；`extract_pptx_parts` 末尾背景图定向补读，D10）、`src-tauri/src/docx_viewer.rs`（两处文本收集补 `GeneralRef`，D11）。
- 制品：`openspec/changes/pptx-real-device-fixes/**`、`docs/requirements/pptx-real-device-fixes/requirements.md`。
- 测试：`src/__tests__/**`（图片 asset URL / 表格去重 / 结构节点诊断计数 / 段落排版 / 图表字段 / 背景合成 / 避头尾悬挂 / run 合并样式 / 选中态 / ASCII 实测字宽表 / 首行 indent 容量 / 斜体斜切）、`cargo test`（`walk_sp_tree` 诊断、组旋转合成、`parse_sp_shape` 分类、`parse_chart_xml` 字段、`parse_slide` 实体与门控、`media_names` 判定）、`e2e/tauri`（多页签 + 方向键回归、图片页签 + pptx 页签、圆点几何、图表、背景、选中态同步、DOM 无二次折行测量、WPS 行断复现、斜体样式断言）。
- 不影响：后端图片提取逻辑（`resolve_pptx_image` / `extract_pptx_entry`）；#3012 覆盖判定语义（折叠空白后相等）；真实未知元素诊断；`<p:cxnSp>` 线形状；旧 mock 图表模型（无新字段）的卡片 / 图例行为；pptx 之外的格式查看器（docx 仅补实体还原，不改其他）；`openspec/specs/` 主规格（只写 delta）；EMF/EMF+ 渲染（已知限制，见 Non-goals）。
- 数据面：无新增可配置面；`assetProtocol.scope` 为安全白名单而非用户数据面（见 design `## 数据面`）；D5-D9 与 D10-D15 均不引入配置字段 / 存储（D15 选中态为纯样式，无配置）。
- 依赖：本 change 叠加在未合并的 `feat/format-fidelity-c`（分支 `fix/pptx-real-device-fixes` @ 81e4203a）之上，同一 worktree。
