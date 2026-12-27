# 设计 — pptx-real-device-fixes

> 本 change 由用户 2026-12-24 / 2026-12-25（含第二轮）真机测试反馈直接驱动（本地流程，无 GitHub spec issue / 票）。输入对账见 `docs/requirements/pptx-real-device-fixes/requirements.md` 的「输入对账（14 条）」。本 change 叠加在未合并的 `feat/format-fidelity-c`（分支 `fix/pptx-real-device-fixes` @ 81e4203a）之上，同一 worktree。

## Context（现状与实测）

1. **图片破图**：`resolve_pptx_image`（`src-tauri/src/pptx_viewer.rs:1415`）经 `extract_pptx_entry`（`:1233`）把 `ppt/media/*` 提取到 `std::env::temp_dir().join("biaoyue-pptx-media")`（`:1262`），返回**绝对路径**。前端 `usePptxImageMap`（`src/components/Content/PptxViewer.tsx:1750`）拿到路径直接存 map，`ShapeNode` 把它当 `<img src>`（`:1281`）。WebView 把 `/var/folders/...` 当相对 URL → 404 → 破图。同时 `src-tauri/tauri.conf.json:59-70` 的 `assetProtocol.scope` 含 `$HOME/**`、`$APPDATA/**`、`$APPLOCALDATA/**`、`$APPCONFIG/**`、`$APPCACHE/**`、`/Volumes/**`、`/Users/Shared/**`、`/private/tmp/**`，**无 `$TEMP/**`**。CSP `img-src` 已含 `asset:` 与 `http://asset.localhost`（`tauri.conf.json:50`），故只要转成 asset URL 即可加载。该问题自 #3054（模型 JSON 瘦身、图片改按需加载，commit `cade5e61`）引入 imageEntry 直连路径起就存在。后端提取本身正常：探针实测大冢 slide1 有 image shapes，`image_entry=ppt/media/image15.png` / `image16.png`。
2. **表格页「变成文字」**：#3012 的 `uncoveredSlideText`（`PptxViewer.tsx:1673`）用 `shapeTexts`（`:1655`）构建覆盖集，而 `shapeTexts` 只读 `shape.paragraphs`。表格形状（`shape.table.rows[].cells[].paragraphs`，后端 `pptx_render.rs:1846` 已解析单元格段落）不在覆盖集内，表格页（如安擎 slide3）把单元格文字当未覆盖 blocks 在画布下方重复倾倒。
3. **占位条噪音**：`walk_sp_tree`（`pptx_render.rs:2520`）遍历 `spTree` 子节点，`match child.local()` 的 `other` 分支（`:2626-2645`）对任何未识别子节点产出 `unknown-element` 诊断。`p:spTree` 的固定子节点含 `p:nvGrpSpPr` 与 `p:grpSpPr` 两个结构元素，二者每页必然出现 → 每页固定 2 条 `unknown-element`。探针实测 60 份样本中真实未识别元素为空，该 2 条是唯一来源。
4. **方向键（2026-12-24 未决 → 2026-12-25 定位，见 D5）**：用户报告「演示 / 非演示按右方向键，PPT 变成另一个 Markdown 文档，无法翻页」。2026-12-24 只测 md + pptx 页签未复现；2026-12-25 用户补充「所有文档均这样」并给出含图片页签的复现（测试文档 `/Users/mason/Downloads/中国?冢制药有限公司协同项目启动会.pptx`，点 PPT 后左右方向键换成另一文档、上下键无反应）。根因见 D5：隐藏 keep-alive 图片查看器用全局 `activeTabId` 判定 `isActivePane()`，capture 阶段拦截方向键并改活动 pptx 页签的路径 / 标题。
5. **圆点位置错误（2026-12-25）**：用户截图 `本应用打开圆点位置.png` vs `wps打开圆点位置.png`——本应用把圆点画在文本框边框外（大冢 slide14）；协同办公 slide6 每个视觉折行都重复一个圆点（WPS 每段一个圆点，续行在 marL 对齐）。根因见 D7。
6. **流程图连接符被当成线（2026-12-25）**：协同办公 slide13 本应用渲染成白色括号 / U 形且无文字，WPS 渲染成彩色圆点 / 五边形（S/N1..N6/E）。解析模型显示 8 个形状 `kind:"line"` 但 `prstGeom` 是 `flowChartConnector`，带 solidFill 00B050/FFFF00/AFABAB、白 `ln`、`txBody` 文字。根因见 D6。
7. **图表失真（2026-12-25）**：协同办公 slide6 本应用渲染成 3 个白底圆角卡片写「Region 1」，WPS 渲染成 3 个蓝灰圆环（带图标 / 标题）。deck 该页有 3 个 `<c:pieChart>`（chart1/2/3），系列「Region 1」、分类 2013/2014、值 [80,20]/[50,59]/[30,70]、系列色 C4C4C4、`c:dPt` 高亮色（如 4472C4）、chartSpace `spPr` noFill/ln noFill、无 `<c:legend>`；每个图表后画一个白色自定义几何圆把中心遮成圆环。根因见 D8。
8. **页面背景发灰（2026-12-25）**：协同办公全部截图本应用背景取样 `#B2B2B3`，WPS `#F6F6F6`。deck slideMaster2 背景 `bg1 lumMod 95000 + alpha 70000` → Rust `background:"#F2F2F2B3"`；内联后 70% 灰叠在深色应用底 `#1a1b1e` 上 → `#B2B2B3`，叠在白纸上才是 `#F6F6F6`。根因见 D9。
9. **OLE Visio 预览（2026-12-25，已知限制）**：协同办公 slide11 是 `<p:graphicFrame>` + `<mc:AlternateContent>` 内的 `<p:oleObj progId="Visio.Drawing.15">`（嵌入 `ppt/embeddings/oleObject1.bin` / Visio vsdx），fallback `<p:pic>` 引用 `ppt/media/image17.emf`（733KB Windows EMF/EMF+）。WPS 原生渲染 EMF；本应用 WebView 无法渲染 EMF，保留 OLE 卡片 + 工具栏「用系统应用打开」。记为 Non-goal，不在本 change 修复。

**2026-12-25 第二轮现状与实测（7 条反馈）**：

10. **画布下方多余文字（幻影文本）**：两个根因叠加。① quick-xml 0.39 把 `&amp;` / `&gt;` 作为独立 `Event::GeneralRef` 发出，`parse_slide` 只有 Text 分支 + `Ok(_)` 静默丢弃 → 协同 deck slide29 块文本 `产品&团队` → `产品团队`、`党政->金融` → `党政-金融`，与形状文本不一致（截图实证 3 条：产品团队 / 《等保国密信创》 / 行业：党政-金融…）。同根因扩散：`docx_viewer` 两处文本收集同样丢实体（`R&amp;D` → `RD`）。旁证：xlsx_viewer 已有 GeneralRef 还原 helper（438 行）、pptx_render 自定义解析器已处理，只有这两处漏。② `parse_slide` 收集**所有**文本节点而非仅 `<a:t>` → 致远 deck slide14/15/17 的 `<p:timing>` 里 `<p:attrName>` 文本（`style.visibility` / `ppt_x` / `ppt_y`，slide15 实测 31+9+9 个）聚成块文本 → 画布下方 4 行垃圾串（截图 1 实证）。根因见 D11 / D12。
11. **大媒体库丢图**：致远 COP deck（230 页 / 108MB / 365 媒体 / zip 顺序中大量 1-7MB 图片）——`extract_pptx_parts` 媒体字节循环受 `MAX_PPTX_MEDIA_TOTAL_BYTES=32MB` 预算按 zip 顺序读满即停，后续条目不进 `parts.media` → `parse_pic_shape` 的 `contains_key` 检查失败 → `missing-media` 诊断（chip「媒体·暂不支持」，slide15 六图、slide1 封面）且 **pic 形状整体被丢弃**。而 #3054 后图片按需加载（`resolve_pptx_image`），解析期无需字节。根因见 D10。
12. **斜体丢失 + 括号换行**：① `wrapRunsToLines` 的 pushChar / pushSpace 合并条件只比 sizePt + color → 「中国核工业」(普通) 与「（商密）」(italic 同号同色) 合并后斜体丢失（模型里 italic:true 存在、渲染层 fontStyle 映射完好——问题只在合并）；bold / underline 同理。② 信创 deck slide13 `中信银行（大信创）`（16pt、boxW=1929120、marL=143996）断成 `中信银行（大信创` + `）` 孤行；WPS 一行（闭区间 `）` 悬挂行尾，见 D16 修订）。协同 deck slide42 para2 我们 3 行且 `，` 行头；WPS 6 行（避头尾，见 D16 修订）。根因见 D13 / D14。
13. **图形错位（泪滴形）**：协同 slide27 左上角徽章本应用=不规则团块 vs WPS=带尖角水滴徽章。根因是**泪滴形 teardrop preset 的路径画错**（现路径尖角朝上居中，OOXML teardrop 尖角在右上）+ `rot=8067191`（=134.45°）旋转后朝向差异。归入 D13 同批修复（任务 14）。
14. **媒体暂不支持提示**：同第 11 条（大媒体库丢图触发 `missing-media` 诊断）。
15. **正文页选中态缺失**：缩略图已有 is-active 高亮，正文滚动流无选中指示；按快捷键翻页时右侧缩略图选中不同步。根因见 D15。

**2026-12-25 第三轮复测现状与实测（第二轮修复后复测）**：

16. **DOM 二次折行（反馈：括号换行 / 文本错行错位 / 列内容溢出 / 孤字行）**：上轮 D13 把全角标点压缩 0.5em 只做进了 `charEmWidth` 估算，DOM 仍按全角 1em 渲染 → 估算放得下的行（如 `中信银行（大信创）` 8em ≤ 8.78em 可用；页42 `围内使用协同办公系统（公文、审批、文档等）。` 19.5em ≤ 20.84em）在浏览器里宽度超出，被**二次折行**（`创）`、`等）。`、以及页26/43/12/4/27 的孤字行 修/局/产/理/资/严）。DOM probe（真实模型）实证：19 个 `.pptx-paragraph` 的 Range clientRects 跨 2 行而 JS 算 1 行；如 `•中信银行（大信创）` pW=153px、可用文本宽 141.6px、全角渲染 145.1px。另 ASCII 按 0.5em 低估 PingFang 实际宽度（大写/数字更宽）加剧溢出。**WPS 实证（页 42 客户需求框 6 行转录）推翻「压缩 0.5em」**：全角标点按 1em 占宽，`中信银行（大信创）` 一行靠 `）` 悬挂行尾。根因见 D16（修订版）。
17. **组旋转未合成（反馈：27 页徽章形状/朝向应该是向右，你识别成向下了）**：协同 deck slide27 徽章是 `p:grpSp`（`xfrm rot="16200000"`=270°）内的 `sp` `泪滴形 5`（`prst="teardrop"`，自身 `rot="8067191"`=134.45°）+ `椭圆 6`。`walk_sp_tree` 的 `Map { sx, sy, ox, oy }` 只处理平移缩放，忽略组 `rot`/flip → 子形状只带自身 134.45°（泪滴天然尖角在右上 → +134.45 ≈ 朝下）；WPS 合成组旋转后 134.45+270=404.45→44.45°，尖角恰好朝右。根因见 D17。
18. **斜体 WKWebView 不倾斜（反馈：斜体没有）**：DOM probe 显示 6 个斜体 span 已挂 `font-style: italic`（（商密）（蓝红）（大信创）（小信创）（中信创）（最大）），模型 italic=true 正确；真机 WKWebView 对 PingFang 中文不做伪斜体合成 → 看不到倾斜。根因见 D18。
19. **正文页选中态不可见（反馈：选中态没修好）**：`data-slide-active` 已挂上（probe ACTIVE=1 ✓），但 `.pptx-slide-active` 用 `outline: 1px solid var(--app-accent-soft)`（`--app-accent-soft` 仅 10% alpha）+ `--shadow-card`（3.5% 黑）→ 几乎不可见。根因见 D19。

> 上轮报告中「已修复」的斜体 / 括号 / 错行 / 图形错位 / 选中态需在本轮复测前修正表述；「多余文字 / 媒体提示」两项用户确认已好（保留）。

## Goals / Non-Goals

**Goals**

- D1：内嵌图片在桌面端可见（asset URL + `$TEMP/**` scope），后端零改动。
- D2：表格页单元格文字不重复倾倒为 `pptx-block`，真正未覆盖的 blocks 仍渲染。
- D3：结构节点不产 `unknown-element` 诊断 / 占位，真实未知元素诊断保留。
- D4：方向键异常（2026-12-24 未决记录，已由 D5 解决）。
- D5：隐藏图片页签不再拦截方向键（`PreviewView` 传自有 `sessionKey` 为 `tabId`）。
- D6：`flowChartConnector` / `flowChartOffPageConnector` 按形状渲染，真正的线 preset 与 `<p:cxnSp>` 仍为线。
- D7：项目符号段落首行单圆点、续行无圆点且对齐 marL，圆点画在形状内。
- D8：图表保真（`c:dPt` 点色 / 图例开关 / 无边框透明 / 饼图满框）。
- D9：半透明页面背景在白底上合成（`SlideCanvas` 恒白底 + 背景层）。
- D10：大媒体库图片不再丢失（`media_names` 名集判定 + 背景图定向补读）。
- D11：pptx / docx 文本实体还原（quick-xml `GeneralRef` 分支）。
- D12：动画属性文本不进块（`parse_slide` a:t 上下文门控）。
- D13：断行标点压缩 + 避头尾（`charEmWidth` 0.5em + `wrapRunsToLines` 禁则）。（注：全角标点压缩 0.5em 已被 D16 修订推翻，见 D16 与决策台账 2026-12-25 第三轮 WPS 实证修订行。）
- D14：跨 run 样式保真（合并条件补 italic / bold / underline）。
- D15：正文页选中态与缩略图同步（`data-slide-active` + 克制样式）。
- D16：DOM 断行与估算一致（全角标点 1em + 避头尾悬挂 + 实测字宽表 + 首行缩进容量 + 预排行 `white-space: pre`），消除二次折行 / 孤字行。
- D17：组旋转 / flip 合成（`grpSp` rot 绕组框中心 + 子形状 rotation 累加），修正泪滴形徽章朝向。
- D18：斜体确定性斜切兜底（`skewX(-12deg)`，WKWebView CJK 伪斜体缺失）。
- D19：正文页选中态可感知但不抢眼（accent 环 + 轻阴影，token-only）。

**Non-Goals**

- 不改后端图片提取逻辑（`resolve_pptx_image` / `extract_pptx_entry`）。
- 不改 #3012 的覆盖判定语义（折叠空白后相等），只扩覆盖集。
- 不移除真实未知元素的诊断 / 占位。
- 不改 `<p:cxnSp>`（`parse_line_shape`）的线形状解析。
- 不改非圆点段落的既有 `marginLeft` / `textIndent` 行为。
- 不为旧 mock 图表模型（无 `pointColors` / `showLegend` / `framed`）改变卡片 / 图例行为。
- 不渲染 EMF / EMF+（协同办公 slide11 OLE Visio 预览保留 OLE 卡片 + 「用系统应用打开」入口）。
- 不把字节缓存总预算 32MB 提高（保留预算，改用名集判定 + 按需提取）。
- 断行不做逐字形精确度量：避头尾悬挂为 PowerPoint / WPS 默认近似，±1 字符残余差异（如 slide27「严」字位）记为已知近似，需真机确认。
- 不改 docx 除实体还原外的任何行为（只补两处 `GeneralRef`）。
- 不改 `openspec/specs/` 主规格。
- 不做逐字形精确度量：D16 的 ASCII 实测字宽表为 PingFang SC 逐字标定（数字 / 大小写 / 常用标点），仍可能有 ±1 字符残余差异，需真机确认。
- 不改组旋转以外的变换语义（如 3D 旋转 / 透视）；D17 只合成 2D `rot` 与 flip。

## 决策

### D1 图片 asset URL

现状：`resolve_pptx_image` 返回临时缓存绝对路径，前端直入 `<img src>`；`assetProtocol.scope` 未含 `$TEMP/**`；CSP `img-src` 已放行 `asset:`。

决策：

- **scope 增 `"$TEMP/**"`**：`src-tauri/tauri.conf.json` 的 `assetProtocol.scope` 加 `"$TEMP/**"`，覆盖 `std::env::temp_dir()`（macOS 下为 `/var/folders/...` 或 `$TMPDIR`）中的 `biaoyue-pptx-media/` 提取产物。
- **前端转 asset URL**：`usePptxImageMap` 在 `invoke` 拿到 `resolved` 后调 `convertFileSrc(resolved)` 存 map；`<img src>` 用转换后的 URL（`asset://localhost/...`，Windows 为 `http://asset.localhost/...`）。`convertFileSrc` 是本仓既有约定（`PreviewView.tsx:2126` / `LampPet.tsx:154` / `FloatingPreview.tsx:135` 均如此用）；`buildAssetUrl`（`src/renderers/html.ts:17`）用于 HTML 内相对引用保留目录结构，图片单文件不需要，故取 `convertFileSrc`。
- **后端零改动**：`resolve_pptx_image` / `extract_pptx_entry` 的提取路径、缓存键（源路径 + 条目 sha256）、上限（`MAX_PPTX_MEDIA_FILE_BYTES`）均不变。
- **失败路径不变**：`invoke` 拒绝时仍记 null，前端按无图渲染（`ShapeNode` 的 `if (!src) return null`），不崩。
- **验收**：`[data-testid="pptx-image"]` 的 `src` 以 `asset://` 开头；解析失败时其余形状照常渲染。

### D2 表格文本覆盖集

现状：`shapeTexts` 只读 `shape.paragraphs`；表格单元格段落（后端已解析进 `shape.table.rows[].cells[].paragraphs`）不在覆盖集内。

决策：

- **并入表格单元格段落**：`shapeTexts` 在既有「整形状全文 + 每段折叠文本」基础上，遍历 `shape.table?.rows ?? []` 的每个 `cell.paragraphs`，复用同一段落文本 helper（run 拼接 + 折叠空白）产出文本条目并入覆盖集。
- **覆盖判定不变**：仍用 `collapseText`（`\s+` → 单空格 + trim）后相等，与 #3012 一致；不引入「包含」判定，避免误判。
- **chart / diagram 不计入**：图表 / SmartArt 的文字本就不从 slide `blocks` 来（`blocks` 来自标题 / 正文占位），本决策只扩表格，不动 chart / diagram 的渲染与诊断。
- **纯文本回退与缩略图不变**：`TextSlideFallback`（无形状页）与缩略图（只渲染画布）行为不变。
- **验收**：表格页单元格文字不再渲染为 `pptx-block`；真正未覆盖的 block 仍渲染。

### D3 结构节点跳过

现状：`walk_sp_tree` 的 `other` 分支对 `p:nvGrpSpPr` / `p:grpSpPr` 产出 `unknown-element` 诊断（每页固定 2 条）。

决策：

- **跳过两个结构节点**：在 `match child.local()` 的 `other` 分支前，对 `local()` 为 `nvGrpSpPr` 或 `grpSpPr` 的子节点直接 `continue`（不产诊断 / 不占位）。这两个节点是 `p:sp` / `p:pic` / `p:grpSp` 等的**属性容器**（非可视元素），本就不该走 unknown 分支。
- **真实未知保留**：其余未识别子节点仍走 `unknown-element` 诊断 + 占位，诊断内容（`tag` = 原始标记名、`detail` 含标记）不变。
- **探针证据**：60 份真实样本中真实未识别元素为空，该 2 条是唯一来源；修复后正常演示页 `unknown-element` 数应为 0。
- **验收**：`cargo test` 覆盖「含 `nvGrpSpPr` / `grpSpPr` 的 spTree 不产 `unknown-element`」「真实未知元素仍产诊断」。

### D4 方向键（历史未决 → 由 D5 解决）

现状：用户报告按右方向键后 PPT 页签变成另一 Markdown 文档；Atlas 已核查 PptxViewer 非演示 handler、PresentationOverlay capture handler、App 全局 keybindings、TabBar，均无 `ArrowRight` → 切换页签 / 文档的映射；mock e2e 单页签键盘翻页通过。2026-12-24 只测 md + pptx 页签，未复现，记为未决。

决策（历史）：

- **记为未决项**：2026-12-24 不声称修复该条根因；spec 不设对应 requirement / 锚点。
- **补复现护栏**：前端 e2e 增「多页签（md + pptx）+ 方向键」用例（`e2e/tauri`，mock 桥）。
- **已查路径清单**（记档备查）：`PptxViewer.tsx:2461`（非演示 handler，守卫 + `goToSlide`）、`Presentation.tsx:85`（演示 capture，`goNext`）、`src/lib/keybindings/resolver.ts:243`（显示名映射）、`TabBar`（无）。

**2026-12-25 更新**：用户补充含图片页签的复现路径后根因已定位并修复，见 D5。D4 的「未决」结论作废；本节保留为历史记录。

### D5 隐藏图片页签不再拦截方向键

现状：`PreviewView.tsx` 的 `ImagePreview`（约 1225 行）把全局 store 的 `activeTabId` 当作 `tabId` 传给 `ImageViewer`。ContentArea 的 keep-alive 会保留最近访问过的查看器页签的隐藏 `PreviewView` 实例。`ImageViewer.isActivePane`（约 1784 行）拿传入 `tabId` 与活动页签 id 比较；window capture 阶段的 keydown 处理器（约 1864 行）在 `isActivePane()` 为 true 时拦截 ArrowLeft/Right/Up/Down。当 pptx 页签激活且此前打开 / 挂载过任意图片页签时，隐藏的图片查看器 `isActivePane()` 返回 true，其 capture 处理器先于 `PptxViewer` 的 handler 执行。ArrowRight/Left 调 `goNext/goPrev → switchTo(tabId, nextPath) → setTabPath/setTabTitle`（`switchTo` 约 1588 行）作用于**活动的 pptx 页签**：路径 / 标题变成同级图片路径而 `fileKind` 仍为 `"pptx"` → `PptxViewer` 按 pptx 读 PNG → `无法预览：演示读取失败`；ArrowUp/Down 被吞掉 / 平移隐藏图片 → 无反应。截图里页签显示为图片图标（「长图默认比例不清晰」）也由此而来。

决策：

- **传自有页签 id**：`PreviewView` 把自有 `sessionKey`（页签 id）作为 `tabId` 传给 `ImagePreview → ImageViewer`，移除全局 `activeTabId` 读取。隐藏图片页签的 `isActivePane()` 恒为 false，不再拦截；活动图片页签仍继承同目录图片导航。
- **回归护栏**：e2e 增 image 页签 + pptx 页签（mock `list_media_in_dir` 返回两张图）：pptx 页签激活时 ArrowRight 翻页且活动路径 / `fileKind` 不变、不出现「演示读取失败」；ArrowLeft 返回；ArrowUp/Down 不改活动路径；image 页签激活时 ArrowRight 仍切到同目录下一张图。
- **验收**：见 anchors A-4.1..A-4.3。

### D6 flowChartConnector / flowChartOffPageConnector 按形状渲染

现状：`parse_sp_shape` 的 `is_line_preset`（`pptx_render.rs` 约 1529 行）用 `geom == "line" || geom.to_lowercase().contains("connector")`，把 `flowChartConnector`（圆形）与 `flowChartOffPageConnector`（五边形）误判为线；前端 line 分支同样 `g.includes("connector")`。协同办公 slide13 的 8 个形状因此渲染成无文字的白色括号 / U 形，而 WPS 渲染成彩色圆点 / 五边形（S/N1..N6/E）。

决策：

- **收紧线判定**：只有真正的线 / 连接符 preset 才算线——`line`、`straightConnector1`、`bentConnector2..5`、`curvedConnector2..5`。`flowChartConnector` / `flowChartOffPageConnector` 解析为 `kind:"shape"`，带 fill / stroke / paragraphs（`txBody` 文字正常渲染）。
- **`<p:cxnSp>` 不变**：`parse_line_shape` 处理 `<p:cxnSp>` 的线形状，行为不变。
- **前端防御**：elbow 检测排除 `flowchart*` 几何，避免旧模型 / 边界数据误判。
- **验收**：Rust 单测覆盖 flowChartConnector / offPageConnector 变 shape（带 fill + 文字）、line / cxnSp 仍为 line；见 anchors A-6.1..A-6.3。

### D7 项目符号段落排版（首行单符号 + 续行对齐）

现状：`layoutParagraphs`（`pptxTextLayout.ts` 约 238 行）把 `bullet` 与 `indent` 挂到每个折行视觉行，`RenderTreeLines`（`PptxViewer.tsx` 约 403 行）在每个视觉行画圆点 → 协同办公 slide6 每个视觉折行都重复一个圆点（WPS 每段一个圆点，续行在 marL 对齐）。折行宽度 / autofit 未计入 `marginLeft`（slide6 段落 marL=285750），宽度须预留 marL。负 `text-indent` + `margin-left` 加在 flex 子项 `<p>` 上在 WebKit 里把圆点画到形状外（大冢 slide14 圆点在框外）；圆点 span 在 DOM 里实测宽度为 0，文字没落在 marL。

决策：

- **显式圆点单元格布局**：对一段落，`hangingStart = max(0, marL + indent)`，`hangingWidth = max(0, marL - hangingStart)`。
- **带圆点首行**：`<p>` 的 `marginLeft = hangingStart`、无负 `text-indent`；圆点为宽 `hangingWidth` 的 inline-block 单元格（居中），文字从 `hangingStart + hangingWidth = marL` 起。
- **续行**：`<p>` 的 `marginLeft = marL`，无圆点 / 无缩进。
- **折行 / autofit 宽度**：`boxW - max(0, marL)`，预留 marL。
- **两处渲染**：`RenderTreeLines` 与 `Paragraphs` 回退（后者用两列 grid 让圆点段落自然折行对齐 marL）都按此；非圆点段落保持既有 `marginLeft` / `textIndent` 行为。
- **典型值**：大冢 slide14 marL=171450 indent=-171450 → hangingStart=0、hangingWidth=171450；协同 slide6 marL=285750 → 续行与文字均从 285750 起。
- **验收**：单测覆盖「圆点只在首行、续行无圆点且 marginLeft=marL、折行预留 marL」；DOM 测试覆盖「每段一个圆点、圆点在形状内、宽度 > 0、无负 textIndent、续行 marginLeft」；e2e 圆点几何；见 anchors A-5.1..A-5.3。

### D8 图表保真（点色 / 图例 / 无边框透明 / 饼图满框）

现状：`ChartNode`（`PptxViewer.tsx` 约 933 行）用 100×60 饼图 viewBox（饼太小，被白色中心圆完全盖住）；`.pptx-chart` 无条件加白底卡片 padding / border / background，图例恒渲染（「Region 1」/ 分类）；parser 忽略 `c:dPt` 逐点颜色（所有扇区灰）。协同办公 slide6 因此显示 3 个白底卡片而非 3 个蓝灰圆环。

决策：

- **后端字段**：`parse_chart_xml`（`pptx_render.rs` 约 2059 行）新增 camelCase 字段——series `pointColors?: (string|null)[]`（来自直接 `c:dPt` 的 `c:idx@val` + `c:spPr` fill）、chart `showLegend?: boolean`（来自 `c:legend` 有无）、`framed?: boolean`（来自 chartSpace / plotArea `spPr` 可见 fill / line，slide6 为 false）。
- **前端**：饼图 viewBox 改 `0 0 100 100`、半径约 48 满框；扇区用 `pointColors[i] ?? series color ?? palette`；`showLegend !== false` 才渲染图例（旧 mock 无该字段仍显示）；`framed === false` 时用透明 / 无边框 / 无 padding 样式（旧 mock 无该字段仍为卡片）。
- **兼容**：旧 mock 图表模型（无新字段）保持既有卡片 / 图例行为。
- **验收**：Rust 单测覆盖 chart1 `pointColors` 等、`showLegend` / `framed`；TS / e2e 覆盖点色覆盖、图例隐藏、无边框透明、饼图满框；见 anchors A-7.1..A-7.4。

### D9 半透明页面背景在白底上合成

现状：deck slideMaster2 背景 `<a:solidFill><a:schemeClr val="bg1"><a:lumMod val="95000"/><a:alpha val="70000"/></a:schemeClr></a:solidFill>` → Rust `background:"#F2F2F2B3"`。`SlideCanvas`（`PptxViewer.tsx` 约 1833 行）直接内联该色，把 70% 灰叠在深色应用底 `#1a1b1e` 上 → `#B2B2B3`；叠在白纸上才是 WPS 的 `#F6F6F6`。

决策：

- **底色**：画布底色取不透明白；源背景为不透明色时直接作为底色，半透明（带 alpha）背景在白底上以渐变层合成。`backgroundColor` = 半透明背景时 `#FFFFFF`，否则取 `slide.background`（缺省 `var(--pptx-fixed-paper)`）。
- **背景层**：有 `backgroundImage` 用 `url(...)`；否则渐变 fill 用 `fillToCss`；否则半透明实色背景用 `linear-gradient(color,color)`；不透明实色 / 无填充不设背景层。保留 cover / center。
- **缩略图同样处理**。
- **验收**：computed 背景为白 + 存在背景层；e2e 用 `background:"#F2F2F2B3"` 断言视觉为 `#F6F6F6`（非 `#B2B2B3` 透出深色底）；见 anchors A-8.1..A-8.2。

### D10 大媒体库图片不再丢失（media_names + 按需提取）

现状：`extract_pptx_parts` 的媒体字节循环受 `MAX_PPTX_MEDIA_TOTAL_BYTES=32MB` 预算限制，按 zip 顺序读满即停；致远 COP deck（230 页 / 108MB / 365 媒体 / zip 顺序中大量 1-7MB 图片）在预算耗尽后，后续条目不进 `parts.media`。`parse_pic_shape` 用 `parts.media.contains_key(entry)` 判定存在性 → 失败 → 产 `missing-media` 诊断且 **pic 形状整体被丢弃**（slide1 封面、slide15 六图）。而 #3054 后图片改为按需加载（`resolve_pptx_image`），解析期本不需要字节。

决策：

- **`PptxParts` 增 `media_names`**：全量条目名集合（零字节，只读 zip central directory），不受 32MB 预算限制。
- **`parse_pic_shape` 用名集判定存在性**：字节缺失仍产 image shape + entry（前端按需 `resolve_pptx_image`），不再产 `missing-media`；条目真缺失（名集也没有）仍报 `missing-media`。
- **背景图定向补读**：背景图需字节做 base64，在 `extract_pptx_parts` 末尾对 master / layout / slide `<p:bg>` 引用的条目做定向补读（单文件仍限 `MAX_PPTX_MEDIA_FILE_BYTES=8MB`，不受总预算限制）。
- **预算保留**：字节缓存总预算 32MB 不变，避免大 deck 内存膨胀。
- **已知限制不变**：OLE EMF 预览仍为卡片。
- **验收**：Rust 单测覆盖「字节缺失但名集存在 → 产 image + entry、无 missing-media」「条目真缺失 → 报 missing-media」「背景图引用条目被补读」；见 anchors A-9.1..A-9.3。

### D11 pptx / docx 文本实体还原（quick-xml GeneralRef）

现状：quick-xml 0.39 把 `&amp;` / `&gt;` 作为独立 `Event::GeneralRef` 发出；`parse_slide` 只有 Text 分支 + `Ok(_)` 静默丢弃 → 协同 deck slide29 块文本 `产品&团队` → `产品团队`、`党政->金融` → `党政-金融`，与形状文本不一致 → 画布下方幻影文本（截图实证 3 条）。同根因扩散：`docx_viewer` 两处文本收集同样丢实体（`R&amp;D` → `RD`）。旁证：xlsx_viewer 已有 GeneralRef 还原 helper（438 行）、pptx_render 自定义解析器已处理，只有这两处漏。

决策：

- **`parse_slide` 补 `GeneralRef` 分支**：实体还原（`amp` / `lt` / `gt` / `quot` / `apos` / 命名实体）+ 数字引用（`&#NN;` / `&#xHH;`），与 xlsx_viewer 的 helper 语义一致。
- **`docx_viewer` 两处同补**：文本收集处补 `GeneralRef` 还原，`R&amp;D` → `R&D` 保真；其余行为不变。
- **验收**：Rust 单测覆盖 `&amp;` / `&gt;` / 数字引用进块文本；幻影消除；见 anchors A-10.1 / A-10.3。

### D12 动画属性文本不进块（a:t 上下文门控）

现状：`parse_slide` 收集**所有**文本节点而非仅 `<a:t>` → 致远 deck slide14/15/17 的 `<p:timing>` 里 `<p:attrName>` 文本（`style.visibility` / `ppt_x` / `ppt_y`，slide15 实测 31+9+9 个）聚成块文本 → 画布下方 4 行垃圾串（截图 1 实证）。

决策：

- **a:t 上下文门控**：仅 `<a:t>` 内文本参与块聚合（含 D11 的 GeneralRef 还原）；`<p:attrName>` 等非 a:t 文本不进块。
- **验收**：Rust 单测覆盖「含 `<p:timing>` 的 slide 不产 attrName 块文本」；见 anchors A-10.2。

### D13 断行标点压缩 + 避头尾（含泪滴形路径）

> 修订注记（2026-12-25 第三轮 WPS 实证）：本决策的「全角标点压缩 0.5em」已被 D16 修订推翻——WPS 页 42 实证标点按 1em 占宽，`中信银行（大信创）` 一行靠 `）` 悬挂行尾。以下保留为历史记录，实施以 D16 修订为准。

现状：信创 deck slide13 `中信银行（大信创）`（16pt、boxW=1929120、marL=143996）断成 `中信银行（大信创` + `）` 孤行；WPS 一行（闭区间 `）` 悬挂行尾）。协同 deck slide42 para2 我们 3 行且 `，` 行头；WPS 6 行。另：协同 slide27 左上角泪滴形徽章路径画错（现尖角朝上居中，OOXML teardrop 尖角在右上）+ `rot=8067191`（134.45°）旋转后朝向差异。

决策：

- **`charEmWidth` 标点压缩**：对 U+3000-303F / U+FF01-FF60 / 弯引号 / … 压缩为 0.5em（PowerPoint / WPS 默认标点挤压近似）。（已被 D16 修订推翻，改全角 1em。）
- **`wrapRunsToLines` 避头尾**：行头禁则字符（`）` `，` 等）悬挂到前行行尾、行尾禁则字符（`（` 等）提前断行；单次回退防死循环。
- **泪滴形 teardrop 路径**：按 OOXML preset 定义修正路径（尖角在右上），与 `rot` 旋转叠加后朝向与 WPS 一致。
- **已知近似**：±1 字符残余差异（如 slide27「严」字位）记录为已知近似，需真机确认。
- **验收**：单测覆盖全角标点按半格估宽（`中信银行（大信创）` 一行）、行头禁则（`）` `，` 不落行头）、行尾禁则（`（` 不落行尾）、teardrop 路径尖角位置；e2e 断行对照；见 anchors A-11.1..A-11.4。

### D14 跨 run 样式保真（italic / bold / underline）

现状：`wrapRunsToLines` 的 pushChar / pushSpace 合并条件只比 sizePt + color → 「中国核工业」(普通) 与「（商密）」(italic 同号同色) 合并后斜体丢失（模型里 italic:true 存在、渲染层 fontStyle 映射完好——问题只在合并）；bold / underline 同理。

决策：

- **合并条件补齐**：pushChar / pushSpace 合并条件补 italic / bold / underline 相等（原只比 sizePt + color）。
- **验收**：单测覆盖「同号同色相邻 run 合并不丢斜体 / 加粗 / 下划线」；见 anchors A-12.1。

### D15 正文页选中态与缩略图同步

现状：缩略图已有 is-active 高亮，正文滚动流无选中指示；按快捷键翻页时右侧缩略图选中不同步。

决策：

- **正文 slide section 传 `active={i===activeIndex}`**：渲染 `data-slide-active` + 克制样式（低强度 outline / box-shadow，用既有 token），与缩略图选中同步。
- **视觉锚点**：先查 design-system spec 既有选中条款，无则 `decisions.md` append 一行（ledger 部件）。
- **数据面**：无（纯样式，无配置字段 / 存储）。
- **验收**：见 anchors A-13.1..A-13.3。

### D16 DOM 断行与估算一致（全角标点 1em + 避头尾悬挂 + 实测字宽 + 首行缩进容量 + pre 防二次折行）

现状：上轮 D13 把全角标点压缩 0.5em 只做进 `charEmWidth` 估算，DOM 仍按全角 1em 渲染 → 估算放得下的行在浏览器里宽度超出被二次折行。DOM probe（真实模型）实证：19 个 `.pptx-paragraph` 的 Range clientRects 跨 2 行而 JS 算 1 行；`•中信银行（大信创）` pW=153px、可用文本宽 141.6px、全角渲染 145.1px（超出 3.5px 即折行）。另 ASCII 按 0.5em 低估 PingFang 实际宽度（大写 / 数字更宽）加剧溢出。

**WPS 实证推翻「压缩 0.5em」**：用户 WPS 截图（`/Users/mason/Desktop/wps打开文本框内的排版.png`，协同 deck 页 42「客户需求」文本框，16pt、boxW=4235032 EMU）逐行转录为 6 行，标点均按 1em 占宽、未压缩：

```
| 在非信创环境财务司、人事司等司局已在司局
| 范围内使用协同办公系统（公文、审批、文档
| 等）。
| 在本次AQKK试点建设中，致远作为核心供应商，
| 承建总局13个司局的公文处理与协同办公系统
| 建设。
```

信创 deck 页 39 `中信银行（大信创）` 一行，是因为闭区间 `）` **悬挂到行尾**（行头禁则），不是因为标点半宽。应用价值 bullet 断成 `…替代，完` / `成了局内全部应用迁移或整合`，同样是避头尾而非压缩。故 D16 修订：全角标点恢复 1em，删除 `.pptx-punct` 半宽渲染，改以避头尾悬挂 + 实测字宽 + 首行缩进容量 + `white-space: pre` 防二次折行。

决策：

- **① 全角标点恢复 1em**：`charEmWidth` 不再压缩全角标点；删除 DOM `.pptx-punct` 半宽 span 与 `src/styles/viewers.css` 对应样式（DOM 按全角 1em 渲染）。
- **② 避头尾悬挂**：`wrapRunsToLines` 保留并明确——行头禁则（闭区间标点 `）` `，` `。` 等溢出时悬挂到当前行行尾）；行尾禁则（开区间标点 `（` 等不得落行尾 → 断点前移）；单次回退防死循环。
- **③ ASCII 实测字宽表**：`charEmWidth` 改用 PingFang SC 实测逐字表（数字 / 大小写 / 常用标点，如 A .657…Q .767…W .93、AQKK=2.8em、数字 0.6 多数、1 .401、7 .547 等），替代原 0.62/0.52/0.56/0.35 近似分档。
- **④ 首行正 indent 容量计入**：`layoutParagraphs` / `paraBlockHeightEmu` 与 `wrapRunsToLines` 支持首行容量 = `boxW - marL - max(0, indent)`（非圆点段），续行 = `boxW - marL`；修复页 26「2.把原有…」`indent=2.917cqw` 未计入导致 DOM 二次折行出 `库集` 孤行。
- **⑤ 预排行 `white-space: pre`**：`RenderTreeLines` 预排 `<p>` 加 `white-space: pre`（不二次折行，残余几 px 悬挂标点自然溢出而不是被浏览器折行）；`Paragraphs` 回退（表格）保持自然 `pre-wrap`。
- **⑥ D16 补丁（2026-12-25 第三轮 WPS 对齐实证）**：WPS 对齐复测发现两处仍与 WPS 不一致，均在 D16 框架内补两点（不改代码语义之外的决策）：
  - **`spAutoFit` 语义纠正**：OOXML `spAutoFit` = 按文字调整形状（文字保持原字号，形状高度随内容向下长高），不是 `normAutofit` 式的二分缩字。此前 `buildRenderNode` 把 `sp` 与 `norm` 一同走二分收缩 → 页 42 客户需求字体被缩到 99.12%（`fontScalePct=99.12`），断行与 WPS 差一行（WPS 6 行，我们 5 行）。修：仅 `norm` 启用收缩；`sp` 不缩字，并在 `buildRenderNode` 用渲染口径高度（`measureParagraphsHeightEmu` = `blockHeightEmu(..., 100)`）超过原 `boxH` 时把 `node.rect.h` 长高（顶边固定、向下），`ShapeNode` 以 `node.rect` 定位 / 定高（边框 / 底色随之长高），与 WPS 红框包住 6 行一致（实测 `shape h=1672253` > `boxH=1580813`）。
  - **段落间距只挂段首 / 段末行**：`layoutParagraphs` 把 `spaceBefore` / `spaceAfter` 复制到每个折行，`RenderTreeLines` 每行一个 `<p>` → 段距按行重复（高度虚增，`paraBlockHeightEmu` 却按段计一次）。修：`spaceBefore` 只挂段首行、`spaceAfter` 只挂段末行。
- **验收**：见 anchors A-14.1..A-14.8。

### D17 组旋转 / flip 合成（泪滴形徽章朝向）

现状：协同 deck slide27 徽章是 `p:grpSp`（`xfrm rot="16200000"`=270°）内的 `sp` `泪滴形 5`（`prst="teardrop"`，自身 `rot="8067191"`=134.45°）+ `椭圆 6`。`walk_sp_tree` 的 `Map { sx, sy, ox, oy }` 只处理平移缩放，忽略组 `rot`/flip → 子形状只带自身 134.45°（泪滴天然尖角在右上 → +134.45 ≈ 朝下）；WPS 合成组旋转后 134.45+270=404.45→44.45°，尖角恰好朝右。

决策：

- **`Map` 支持组旋转与 flip 合成**：组旋转绕组框中心顺时针合成，子形状 center 按组旋转映射，`rotation = normalize(xfrm.rot + 累计 rot)`，统一作用于 sp / pic / table / chart / diagram / ole / line / 嵌套组。
- **Rust 单测 + 真实 deck 探针**：确认 slide27 泪滴 rotation≈44.45°。
- **验收**：见 anchors A-15.1..A-15.4。

### D18 斜体确定性斜切（WKWebView CJK 兜底）

现状：DOM probe 显示 6 个斜体 span 已挂 `font-style: italic`（（商密）（蓝红）（大信创）（小信创）（中信创）（最大）），模型 italic=true 正确；真机 WKWebView 对 PingFang 中文不做伪斜体合成 → 看不到倾斜。

决策：

- **斜体 run 改为确定性斜切兜底**：`font-style: normal` + `display:inline-block` + `transform: skewX(-12deg)`（transform 不影响布局宽度），`RenderTreeLines` 与 `Paragraphs` 两路统一。
- **验收**：见 anchors A-16.1..A-16.3。

### D19 正文页选中态可感知但不抢眼

现状：`data-slide-active` 已挂上（probe ACTIVE=1 ✓），但 `.pptx-slide-active` 用 `outline: 1px solid var(--app-accent-soft)`（`--app-accent-soft` 仅 10% alpha）+ `--shadow-card`（3.5% 黑）→ 几乎不可见。

决策：

- **加强为可感知但克制的 accent 环**：`outline: 0.125rem solid color-mix(in srgb, var(--app-accent) 45%, transparent); outline-offset: 0.25rem;` + 轻阴影 `0 0.25rem 1rem color-mix(in srgb, var(--app-accent) 12%, transparent)`（token-only，弱于缩略图 active），并与缩略图同步（已有）。
- **视觉裁决落 `docs/design/system/decisions.md`**：由实现 agent 追加修订行（本文件不改 decisions.md）。
- **数据面**：无（纯样式）。
- **验收**：见 anchors A-17.1..A-17.3。

## 数据面

> 本 change **不引入新的可配置面**：`assetProtocol.scope` 是 Tauri 安全白名单（决定哪些本地路径可经 asset protocol 读取），非用户可配置字段、非数据面文件；不新增配置字段、不新增存储、不改主题 / 图标 / 菜单 / 轮盘。脚本 `cw-data-surface.sh new` 因 design / proposal / tasks 正文出现「白名单」「菜单」等关键词而命中信号，故按契约补六栏表；表中「存储 / 回滚」为「无写入」，真实改动落在规格 / 校验 / 桥接 / 消费四行。D5-D9 与 D10-D15 同样不引入配置字段 / 存储（D10 改媒体名集判定与补读、D11 改实体还原、D12 改文本门控、D13 改断行与路径、D14 改合并条件、D15 改选中态样式，均无用户可配置面）。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1,D2,D3,D5,D6,D7,D8,D9,D10,D11,D12,D13,D14,D15,D16,D17,D18,D19 | — | 图片 asset URL + `$TEMP/**` scope / 表格单元格段落入覆盖集 / `nvGrpSpPr`·`grpSpPr` 跳过 / 隐藏图片页签不拦截方向键 / 项目符号首行单符号 + 续行对齐 / flowChart* 按形状渲染 / 图表点色·图例·边框 / 半透明背景白底合成 / 大媒体库名集判定 + 背景图补读 / quick-xml 实体还原 / a:t 门控 / 避头尾悬挂 / run 合并样式保真 / 正文页选中态 / DOM 断行与估算一致（全角 1em + 实测字宽 + 首行缩进容量 + `white-space: pre`）/ 组旋转·flip 合成 / 斜体斜切兜底 / 选中态 accent 环，写入 `openspec/specs/reading/spec.md` |
| 存储 | 无（只读，不落盘） | 无（不写用户数据、不改配置） | 不新增配置字段、不新增数据面文件；`assetProtocol.scope` 为安全白名单，非用户可配置面；D5-D9 与 D10-D15 无配置字段 / 存储 |
| 校验 | `src-tauri/tauri.conf.json` | `assetProtocol.scope` | scope 含 `"$TEMP/**"`；CSP `img-src` 已含 `asset:`，无需改 |
| 桥接 | `src/components/Content/PptxViewer.tsx` / `PreviewView.tsx` / `src/lib/pptxTextLayout.ts` / `src/styles/viewers.css` | `usePptxImageMap` / `shapeTexts` / `ImagePreview`·`sessionKey` / `layoutParagraphs`·`charEmWidth`·`wrapRunsToLines` / `RenderTreeLines`·`Paragraphs`·`ChartNode`·`SlideCanvas`·正文 slide section | 图片路径经 `convertFileSrc` 转 asset URL；`shapeTexts` 并入表格单元格段落；图片查看器用自有页签 id；段落圆点只在首行且预留 marL；图表点色 / 图例 / 边框 / 饼图满框；背景恒白底 + 背景层；避头尾悬挂 / run 合并样式；全角标点 1em（无 `.pptx-punct`）+ ASCII 实测字宽表 + 首行缩进容量 + 预排行 `white-space: pre`；斜体 `skewX(-12deg)`；正文页 `data-slide-active` accent 环选中态 |
| 消费 | `src-tauri/src/pptx_render.rs` / `pptx_viewer.rs` / `docx_viewer.rs` | `walk_sp_tree` / `parse_sp_shape`·`is_line_preset` / `parse_chart_xml` / `parse_slide`·`parse_pic_shape` / `PptxParts`·`media_names`·`extract_pptx_parts` / docx 文本收集 | 跳过 `nvGrpSpPr` / `grpSpPr`，真实未知元素仍产 `unknown-element`；flowChart* 解析为 shape、真线 preset 与 cxnSp 仍为 line；图表产出 `pointColors` / `showLegend` / `framed`；`parse_slide` 补 GeneralRef + a:t 门控；`parse_pic_shape` 用 `media_names` 判定 + 背景图定向补读；docx 两处补实体还原；`walk_sp_tree` 的 `Map` 合成组 `rot`/flip（子形状 rotation 累加） |
| 回滚 | 无（只读） | 缺省即「无此功能」 | 不写文件、不写配置；移除接线即缺省（图片回裸路径破图、表格回重复倾倒、诊断回固定 +2、隐藏图片页签回拦截方向键、圆点回每行重复且出框、flowChart* 回当成线、图表回灰扇区白卡、背景回透出深色底、大媒体库回丢图、幻影文本回泄漏、斜体回丢失、标点回不悬挂、DOM 回二次折行、组旋转回未合成、斜体回不倾斜、选中态回不可见） |

> 若实现中确需把 `assetProtocol.scope` 做成用户可配置（当前设计明确不做），则按 `docs/agents/data-surface.md` 补真实落点并跑 `cw-data-surface.sh new|tickets|diff`；届时本节结论作废。

## Risks / Trade-offs

- **`$TEMP/**` scope 的安全面**：`$TEMP/**` 覆盖整个临时目录，理论上是较大的读取白名单。缓解：该目录下的文件仅经 asset protocol **读取**（无执行、无写入），且提取产物是应用自己写入的 `biaoyue-pptx-media/` 图片 / 媒体；临时目录中的其他文件不会被应用主动加载（前端只对 `resolve_pptx_image` 返回的路径调 `convertFileSrc`）。可选收窄为 `"$TEMP/biaoyue-pptx-*/**"`，但 Tauri scope glob 对 `$TEMP` 子目录的支持需实测，故先取 `$TEMP/**` 并记录该权衡。
- **图片缓存路径含空格 / 中文**：`convertFileSrc` 会做百分号编码，`buildAssetUrl` 的注释已说明 `convertFileSrc` 把整路径编成一个 segment；单图片加载无相对引用需求，不受影响。
- **表格去重的覆盖集扩大**：并入表格单元格段落可能让某些「表格下方另有同文文本块」的页面不再显示该 block（因被表格覆盖）。这是期望行为（避免重复），但若用户确实需要在表格外再显示同文，属 #3012 覆盖判定的既定语义，不在本 change 调整。
- **结构节点跳过的误伤**：`nvGrpSpPr` / `grpSpPr` 是属性容器，跳过不丢可视内容；但若某真实未知元素恰好叫这两个本地名（极不可能，OOXML 中这两个名字固定为属性容器），会被跳过——可接受。
- **WKWebView 未测**：图片 asset URL 在 Chromium headless 验证，WKWebView 行为需 `npm run tauri dev` 真机确认；e2e 仅防退化守卫。

## 验证策略

- **单测（TS）**：`PptxViewer.test.tsx` 增图片 `src` 为 `asset://` 前缀（mock `convertFileSrc`）、`resolve_pptx_image` 失败不崩；`shapeTexts` 并入表格单元格段落后表格页不渲染 `pptx-block`、未覆盖 block 仍渲染、纯文本回退不变；`pptxTextLayout` 段落圆点只在首行、续行无圆点且 marginLeft=marL、折行预留 marL；`ChartNode` 点色 / 图例 / 边框 / 饼图满框；`SlideCanvas` computed 白底 + 背景层。
- **单测（Rust）**：`pptx_render.rs` 增 `walk_sp_tree` 对含 `nvGrpSpPr` / `grpSpPr` 的 spTree 不产 `unknown-element`、真实未知元素仍产诊断；`parse_sp_shape` 对 flowChartConnector / offPageConnector 产出 shape（带 fill + 文字）、line / cxnSp 仍为 line；`parse_chart_xml` 产出 `pointColors` / `showLegend` / `framed`。
- **静态检查**：`npx tsc --noEmit`、`npx eslint src/`、`cargo test --manifest-path src-tauri/Cargo.toml`。
- **e2e**：`e2e/tauri` 增图片 `src` 断言（asset 前缀）、「多页签 + 方向键」护栏、image 页签 + pptx 页签方向键回归（ArrowRight 翻页不改路径 / ArrowLeft 返回 / ArrowUp·Down 不改路径 / 图片页签切图）、圆点几何（每段一个圆点、圆点在形状内、宽度 > 0、无负 textIndent、续行 marginLeft）、图表（点色 / 无边框透明 / 图例）、背景（`#F2F2F2B3` 视觉 `#F6F6F6`）。
- **第三轮 e2e / 探针**：DOM 断行测量（每个预排 `.pptx-paragraph` 只有一个 line box；`中信银行（大信创）` 1 行、页26/42/43 无孤字行；页 42 para1/para2 各 3 行、应用价值 `…替代，完` / `成了…`）；真实 deck slide27 探针（泪滴 rotation≈44.45°）；斜体 `skewX(-12deg)` 样式断言；选中态 accent 环 computed 样式断言。
- **机检**：`./scripts/cw-conformance.sh generate|lock|verify pptx-real-device-fixes`；`./scripts/cw-data-surface.sh new pptx-real-device-fixes`；`npm run docs:check`。
- **真机**：`npm run tauri dev` 手点关键路径（大冢 / 安擎图片、表格页、诊断列表；大冢 slide14 圆点、协同 slide6 圆点 / 图表 / 背景、slide13 流程图、方向键），标注「需真机确认」；协同 slide11 OLE Visio 预览为已知限制（EMF 无法渲染），记录为「需真机确认 / 已知限制」，不声称修复。

## 决策台账（append-only）

| 日期 | 决策 | 依据 |
|---|---|---|
| 2026-12-24 | D1 `assetProtocol.scope` 增 `"$TEMP/**"`，前端经 `convertFileSrc` 转 asset URL，后端零改动 | 用户真机破图；`resolve_pptx_image` 返回裸绝对路径 + scope 无 `$TEMP/**`；CSP 已放行 `asset:` |
| 2026-12-24 | D1 取 `convertFileSrc` 而非 `buildAssetUrl` | 图片单文件无相对引用需求；`buildAssetUrl` 用于 HTML 内相对路径保目录结构 |
| 2026-12-24 | D2 `shapeTexts` 复用段落 helper 并入表格单元格段落，覆盖判定不变 | 表格页重复倾倒；#3012 覆盖判定语义保持 |
| 2026-12-24 | D2 chart / diagram 不计入覆盖集 | 其文字本就不从 slide `blocks` 来 |
| 2026-12-24 | D3 `walk_sp_tree` 跳过 `nvGrpSpPr` / `grpSpPr`，真实未知保留诊断 | 每页固定 2 条诊断；60 样本真实未识别元素为空 |
| 2026-12-24 | D4 方向键异常记为未决项，补多页签 e2e 护栏，不声称修复根因 | Atlas 已查四条路径均无 `ArrowRight` → 切页签映射，未复现 |
| 2026-12-24 | D1 `$TEMP/**` 先取宽口径并记录安全权衡 | Tauri scope glob 对 `$TEMP` 子目录支持需实测；该目录仅经 asset protocol 读取 |
| 2026-12-24 | 真机反馈修复：图片 asset URL + `$TEMP/**` scope；表格单元格文本并入覆盖集；跳过 nvGrpSpPr/grpSpPr 结构节点；方向键异常未复现（多页签 e2e 护栏） | 探针实测每页 2 条 unknown-element 来自结构节点；1768 图片直连路径缺 asset 转换；全量 4199 vitest / 1328 cargo / e2e 24 passed（4 既有基线失败）|
| 2026-12-25 | D5 隐藏图片页签用自有 `sessionKey` 为 `tabId`，移除全局 `activeTabId` 读取 | 用户含图片页签复现；隐藏 keep-alive `ImageViewer` 的 `isActivePane()` 用全局活动页签 id 误判为 true，capture keydown 拦截方向键并改活动 pptx 页签路径 / 标题 |
| 2026-12-25 | D6 线 preset 白名单收紧为 line / straightConnector1 / bentConnector2..5 / curvedConnector2..5；flowChart* 按 shape | 协同 slide13 截图 + 解析模型显示 8 个 flowChartConnector 被 `contains("connector")` 误判为 line |
| 2026-12-25 | D7 显式圆点单元格布局（hangingStart / hangingWidth），圆点只首行、续行 marginLeft=marL、折行预留 marL | 大冢 slide14 圆点出框 + 协同 slide6 每折行重复圆点；负 text-indent 在 WebKit 错位、圆点 span 宽度实测为 0 |
| 2026-12-25 | D8 图表 `pointColors` / `showLegend` / `framed` + 饼图满框 + 点色覆盖 + 条件图例 / 边框 | 协同 slide6 WPS 圆环 vs 本应用白卡；deck 有 3 个 pieChart + c:dPt + 无 legend + spPr noFill |
| 2026-12-25 | D9 `SlideCanvas` 恒白底 + 背景层（url / linear-gradient / fillToCss） | 协同截图背景 `#B2B2B3` vs WPS `#F6F6F6`；master2 `bg1 lumMod95000 alpha70000` → `#F2F2F2B3` 叠深色底 |
| 2026-12-25 | OLE Visio（slide11 EMF/EMF+）记为 Non-goal / 已知限制，不声称修复 | WebView 无法渲染 EMF；WPS 原生渲染；需独立 Windows 元文件渲染器，超出本 change 范围 |
| 2026-12-25（第二轮） | D10 `PptxParts` 增 `media_names`（全量名集，零字节）；`parse_pic_shape` 用名集判定存在性；背景图定向补读；32MB 字节预算保留 | 致远 COP deck 230 页 / 108MB / 365 媒体，zip 顺序读满 32MB 即停 → slide1 封面 / slide15 六图 pic 整体丢弃 + missing-media；#3054 后图片按需加载，解析期无需字节 |
| 2026-12-25（第二轮） | D11 `parse_slide` 补 quick-xml `GeneralRef` 分支（实体 + 数字引用）；`docx_viewer` 两处同补 | quick-xml 0.39 发 `Event::GeneralRef`，`parse_slide` 只有 Text 分支 + `Ok(_)` 静默丢弃 → 协同 slide29 `产品&团队`→`产品团队` 幻影；xlsx_viewer 438 行已有 helper、pptx_render 自定义解析器已处理，只这两处漏 |
| 2026-12-25（第二轮） | D12 `parse_slide` 改 a:t 上下文门控（仅 `<a:t>` 内文本进块） | 致远 slide14/15/17 `<p:timing>` 的 `<p:attrName>`（style.visibility 31 / ppt_x 9 / ppt_y 9）聚成块文本 → 画布下方 4 行垃圾串 |
| 2026-12-25（第二轮） | D13 `charEmWidth` 对全角标点压缩 0.5em + `wrapRunsToLines` 避头尾（单次回退）；泪滴形 teardrop 路径修正 | 信创 slide13 `中信银行（大信创）` 断孤行（WPS 8em=1625600 ≤ 1785124）；协同 slide42 para2 3 行 vs WPS 2 行；slide27 泪滴形尖角朝上居中 vs OOXML 尖角右上 + rot=8067191 |
| 2026-12-25（第二轮） | D14 `wrapRunsToLines` 合并条件补齐 italic / bold / underline 相等 | 「中国核工业」(普通) 与「（商密）」(italic 同号同色) 合并后斜体丢失；模型 italic:true 存在、渲染层 fontStyle 映射完好，问题只在合并 |
| 2026-12-25（第二轮） | D15 正文 slide section 传 `active`，渲染 `data-slide-active` + 克制样式，与缩略图选中同步 | 缩略图已有 is-active 高亮，正文滚动流无选中指示；按快捷键翻页时右侧缩略图选中不同步 |
| 2026-12-25（第二轮） | 断行 ±1 字符残余差异（如 slide27「严」字位）记为已知近似，需真机确认；OLE EMF 维持已知限制 | 标点压缩 / 避头尾为 PowerPoint / WPS 默认近似，非逐字形精确度量 |
| 2026-12-25（第三轮） | D16 DOM 渲染层把压缩标点包成 `.pptx-punct`（inline-block 0.5em）+ `charEmWidth` ASCII 分档（大 0.62 / 小 0.52 / 数 0.56 / 其他 0.35）+ e2e 测每段单 line box | 上轮只改估算未改渲染 → 19 个 `.pptx-paragraph` 二次折行（`•中信银行（大信创）` pW=153 / 可用 141.6 / 全角 145.1）；ASCII 0.5em 低估 PingFang |
| 2026-12-25（第三轮 WPS 实证修订） | D16 修订：全角标点恢复 1em（删除 `.pptx-punct` 半宽渲染）；改避头尾悬挂（行头禁则挂行尾、行尾禁则断点前移）+ PingFang SC 实测逐字宽表（AQKK=2.8em 等）+ 首行正 indent 容量计入（`boxW - marL - max(0,indent)`）+ 预排行 `white-space: pre` 防二次折行。推翻同日前一版「压缩 0.5em」决策 | 用户 WPS 截图（页 42 客户需求框，16pt、boxW=4235032 EMU）逐行转录 6 行，标点按 1em 占宽未压缩；页 39 `中信银行（大信创）` 一行靠 `）` 悬挂行尾（行头禁则），非半宽；应用价值 bullet 断 `…替代，完` / `成了…` 同属避头尾；页 26「2.把原有…」`indent=2.917cqw` 未计入致 DOM 二次折出 `库集` 孤行 |
| 2026-12-25（第三轮） | D17 `walk_sp_tree` 的 `Map` 合成组 `rot`（绕组框中心顺时针）与 flip，子形状 rotation=normalize(子 rot + 累计 rot) | slide27 徽章 `grpSp rot=16200000`(270°) 内泪滴 `rot=8067191`(134.45°)；未合成 → 朝下，合成后 134.45+270=404.45→44.45° 尖角朝右，与 WPS 一致 |
| 2026-12-25（第三轮） | D18 斜体 run 改 `font-style: normal` + `display:inline-block` + `transform: skewX(-12deg)`，两路统一 | DOM probe 6 个斜体 span 已挂 `font-style: italic`、模型 italic=true 正确；真机 WKWebView 对 PingFang 中文不做伪斜体合成 → 需确定性斜切兜底（transform 不影响布局宽度） |
| 2026-12-25（第三轮） | D19 选中态加强为 accent 环（`outline: 0.125rem solid color-mix(in srgb, var(--app-accent) 45%, transparent)` + `outline-offset: 0.25rem`）+ 轻阴影（`0 0.25rem 1rem color-mix(in srgb, var(--app-accent) 12%, transparent)`），token-only | `data-slide-active` 已挂（ACTIVE=1）但 `--app-accent-soft` 仅 10% alpha + `--shadow-card` 3.5% 黑 → 几乎不可见；需可感知但不抢眼（弱于缩略图 active） |
| 2026-12-25 第三轮 WPS 实证补丁 | D16 补丁：`spAutoFit` 不缩字且形状向下长高容纳文字；段距只挂段首 / 段末行（此前按折行重复） | WPS 对齐复测：`buildRenderNode` 把 `sp` 与 `norm` 一同二分收缩 → 页 42 客户需求字体缩到 99.12%、断行 5 行 vs WPS 6 行；`layoutParagraphs` 把 `spaceBefore` / `spaceAfter` 复制到每个折行 → 段距按行重复、高度虚增。修后 `sp` 形状以渲染口径高度长高（实测 `shape h=1672253` > `boxH=1580813`），红框包住全部行，与 WPS 一致 |
| 2026-12-26（第四轮） | D20 `PptxShape` 增 `adjust`（BTreeMap guide→val，来自 `spPr/prstGeom/avLst` 含 cxnSp/dsp）；`presetGeometrySvgPath(name,w,h,adjust?)` 按 OOXML 公式实现 upArrow/downArrow/leftArrow/rightArrow/leftRightArrow/upDownArrow、trapezoid、corner、chevron、leftBrace/rightBrace，全部以 `ss=min(w,h)` 计量并按 `maxAdj` 钳制；纠正初版误用 w/h 的公式（trapezoid/chevron/corner/箭头） | 页 59 右箭头 `upArrow adj2=102565`：旧路径硬编码头长 35%h=117pt → “比正常长大”，改为 `dy=ss*adj2/100000≈14.56pt`；页 10 `corner adj1=16120/adj2=16110` 旧 0.2 比例且竖臂用 h → L 形态错，改为 `x1=ss*a2/100000≈15.63pt,y1=h-ss*a1/100000≈166.36pt`；页 6 梯形 adj=110714（ss=47pt）x2=52pt：初版误 x2=w*adj/100000=1037pt>w 形成蝴蝶结、chevron x1=84pt 重叠，均改为 ss 计量 |
| 2026-12-26（第四轮） | D21 LineNode：`line`/`straightConnector1` 仅画对角直线（fx/fy 反射 flip），肘形仅 `bentConnector2..5`/`curvedConnector2..5`；bent2 (0,0)→(w,0)→(w,h)，bent3 x1=w*clamp(adj1)，bent4 x1/y1=w*adj1,h*adj2，bent5 三参；箭头 marker 5→3.2（refX 9） | 页 49 紫色扇线 90–97 为 `straightConnector1` 却被 `g.includes("connector")` 归肘形 → 画成 L 形不能按斜线方向；页 52 `bentConnector4` 折点被硬编码 0.35/0.7 且 bent2 中点路径错；3pt 线配 5× 线宽 marker = 15pt 色块，WPS 约 3× |
| 2026-12-26（第四轮） | D22 SmartArt：slide rels `…/diagramDrawing` → `ppt/diagrams/drawingN.xml` 的 `dsp:sp` 解析为 concrete PptxShape（局部坐标按 graphicFrame bbox 归一 + 偏移/缩放/旋转，含 adjust/fill/text/style），替换 diagram 兜底（无 drawing 保留兜底）；`dsp:txXfrm` 存在时几何形状 `paragraphs=[]` + 独立文本形状（rect=txXfrm 绕 shape 中心按 shape_rot 旋转，rotation=shape_rot+tx_rot；修正旋转方向符号与代码库约定一致） | 页 6/30/49 仅渲染 data 节点文本为黑圆角条（`DiagramNode`），WPS 为真实梯形漏斗/蓝卡+蓝箭头/6 人字形；drawing1 梯形 `rot=180` + `txXfrm rot=-180` 保证文字正立（`txXfrm` off/ext 同时给出文本区）；drawing2/3 txXfrm 给出卡片/chevron 文本内缩区域 |
| 2026-12-26（第四轮） | D23 EMF→SVG + duotone：新增 `src-tauri/src/emf.rs`（纯 Rust、有界解析 MS-EMF 记录、GDI 对象按真实句柄 ihBrush/ihPen/ihFont 存取、brush fill + pen width×xform 缩放、stock 合成键、颜色 COLORREF 0x00BBGGRR）；`is_media_image` 收 emf；`resolve_pptx_image` 对 emf 转 `{cache}/{key}.svg`；`PptxShape.duotone` 解析 `blip/a:duotone` 两端颜色（schemeClr+shade/satMod 等），前端图片 duotone 用内联 SVG filter（feColorMatrix saturate 0 + feComponentTransfer 线性表）着色 | 页 57 11 张绿色块箭头为 `ppt/media/image221..226.emf`（EMF 内为蓝/黑蒙版 #4472C4/#2F528F±#C8C8C8 白描边），此前不在 `is_media_image` → 11 个 missing-media「媒体·暂不支持」chip；XML `<a:blip><a:duotone><a:schemeClr val=accent6/2><a:shade 45000/><a:satMod 135000/></a:schemeClr><a:prstClr white/></a:duotone>`（theme1 accent2 #906DE5、accent6 #00AE79；前 2 张 accent2）→ #3D2871/#004E36 与 #FFFFFF；EMF 初版未读 ihBrush/ihPen 句柄、笔宽强制 1.0 → 变细 1px 轮廓，修复后真实 SVG fill #4472C4、stroke-width 随 pen width×缩放 |
| 2026-12-26（第四轮） | D24 `<a:br/>` 一致 + 硬换行 + 表格单元格段距裁剪：`parse_slide` 对 `<a:br/>` 追加分隔（与 `parse_paragraphs` 的 `"\n"` run 折叠一致）；`pptxTextLayout`/`Paragraphs` 将 `"\n"` 当作硬换行（split runs at newline、计行高、分行渲染）；`TableShape` 渲染单元段落时清首段 `spaceBefore`/末段 `spaceAfter`（浅拷贝） | 页 30 `文本框4` 段落含 `<a:br/>`：blocks 得 `2）人员密级3）人员密级可访问的文件密级范围`（无分隔）而 shapeTexts collapse 为带空格 → `uncoveredSlideText` 判定未覆盖，额外 `<p class="pptx-block">` 倾倒在画布下；且 run `"\n"` 未断行致首列 `2）人员密级3）人员密级` 粘连。协同 deck 页 17「基础硬件清单」：每格段 `spcBef=spcAft=3pt` 首末均计 → 11 行自然高 498px > 画布余量（435 frame）→ 末行截断；裁剪后 435px 全部 11 行在画布内（与 WPS 一致） |
| 2026-12-26（第五轮复测） | D21 补：连接符 `adj` 去掉 `[0,1]` 钳制（保留原始比例，含 >100000 与负数）；marker 改 `markerUnits="userSpaceOnUse"`，`markerWidth/Height = max(3.2×线宽, 95250 EMU=7.5pt)`；新增 `PptxShape.dash`（`a:ln/a:prstDash/@val`，solid→None）与 CSS borderStyle / SVG strokeDasharray 渲染 | 页 52：`bentConnector3 adj1=1800000/6830142` 的 18pt/68.3pt 横段、`bentConnector4 adj2=454423` 的 4.544h 绕行到 x=195、`adj1=-47940` 的 x=310 折点此前均被钳死为 1/0 → 错位；0.75pt 细线配 3.2 倍 marker 仅 2.4pt 箭头不可见（WPS≈7.5pt）；WPS 外框 sysDash 虚线此前画实线 |
| 2026-12-26（第五轮复测） | D23 补：`emf.rs` 的 90/91 记录按 MS-EMF 修正（跳 rclBounds、读 cPolygons+cPoints、counts 与 POINTL16）；`a:duotone` 端点 `shade` 改线性光 `×(1-val/100000)`（仅 duotone 专用路径，通用 shade 不变） | 页 57 两个被蓝圈的白三角实为 `image221.emf`（电脑显示器图标）误解析：POLYPOLYGON16 漏读 rclBounds+cPoints → 多段合并成巨型多边形；修正后 30 polygon+3 polyline 还原显示器/支架/键盘（紫色 duotone）。颜色：原 sRGB×0.45 得 #004E36 → 渲染 #6C9C8C；改线性光×0.55 得 #00855B → sRGB 表滤镜约 #6EBAA2，接近 WPS 采样 #6CBC9C |
| 2026-12-26（第五轮需求对账后） | D26 正文页点击选中：StructuredSlide / 文本回退 section 加 onClick → 新增 `selectSlide(i)`（只更 activeIndex/presentIndex、清 pendingScrollRef，不滚正文；媒体/OLE 移除 stopPropagation 令其冒泡选中）；缩略图 rail `thumbRailRef`+`thumbRefs`，activeIndex/showThumbs effect 按 rect 判定 nearest 只改 rail.scrollTop；视觉改为 `.pptx-slide-active{outline:none}` + `.pptx-slide-active .pptx-slide-canvas{box-shadow: 中性 14% 6px/20px + accent 28% 8px/28px; transition 160ms}`（页码不参与、缩略图不变） | 用户 2026-12-26 确认：正文点击选中并联动缩略图、不做 scroll-spy、阴影带一点主题色晕、缩略图不变、不用线框/不框页码；旧 `.pptx-slide-active` 在 section 上套 outline 环且页码在内。实施后 DOM/截图实证：点击第 2 页 toolbar 第 2 / 3 页、body scroll 0→0、section outline none、canvas 双层阴影（14%中性+28%accent）、number 无样式、12 页 rail 自动滚入/已可见不跳；单测 4256 全绿、e2e round4 8/8 |
| 2026-12-27（复测补） | D20 补：`triangle` 预设按 `adj`（缺省 50000）移动顶点 X：`apexX = w*clamp(adj,0,100000)/100000`，路径 apex→(w,h)→(0,h)（缺省与原等腰一致） | 页 10 四个「等腰三角形」XML 实为 `prst=triangle adj=100000`，WPS 画成右下直角/右上尖角的直角三角形；前端此前固定等腰朝上 → 方向/位置不对（用户供图「本应用打开的三角形状和方向.png」vs WPS） |
| 2026-12-27 | D27 缩略图页码从缩略图右侧移到左侧：`<span class="pptx-thumbnail-index">` 移至 canvas 之前，`.pptx-thumbnail-index { text-align:center; padding-top:0.1rem }`；缩略图 `.is-active` 样式不变 | 用户 2026-12-27：「另把缩略图的页码放到图的左边」 |
| 2026-12-27（选中视觉碰撞） | D28 选中态视觉采用用户选定的「方案 A 强浮起影」：在 D26 画布阴影基础上加强为三层（中性 18% 0.25rem/0.5rem + 中性 14% 1rem/2rem + accent 40% 0 0 2.25rem）并加 `translateY(-0.125rem)` 上浮；基础画布过渡同补 transform；不采用淡化其他页（B）、页码标记（C）等组合 | 用户 2026-12-27 反馈「选中视觉也有了，只是显示效果看不出来像被选中，想几个方案碰撞」后给出 A–D 方案并选定 A；旧视觉仅中性14%+accent28% 模糊小范围且无上浮，截图几乎不可辨。实施后 DOM 三层阴影+上浮 2px，截图可见浮起光晕，其他页/页码/缩略图不受影响 |
| 2026-12-27（选中光晕精修） | D29 取代 D28 的偏移/上浮阴影：选中画布改两层**零偏移对称光晕**（中性 9% 0 0 0.375rem + accent 26% 0 0 1.125rem）+ `border-radius: var(--viewer-radius-lg)`（12px）；去掉 translateY(-0.125rem) 与 transform 过渡；`.pptx-slides` 四边对称 padding `1rem 1rem 1.25rem 1rem`（旧右 .35rem/底 .5rem 单侧）防止光晕被滚动容器裁切导致左右/上下不对称 | 用户 2026-12-27 截图反馈：「上下阴影太宽、上下和右边阴影不同，阴影要围绕页面，四角要有圆角；目标即能看到选中又不凸显不抢眼，不出现怪东西」。根因：A 的三层影带正 y 偏移 + 上浮 2px → 底部最重、顶部最轻；滚动容器左/上无 padding + overflow auto → 光晕左右被裁；圆角仅 6px 显方 |
| 2026-12-27（暗色阴影不可见） | D30 选中光晕 token 化：新增 `:root --viewer-selected-shadow`（中性 9% 6px + accent 26% 18px，`.warm` 自动解析暖色）；`.dark, [data-media-theme="dark"]` 覆盖为浅色内晕 22% 6px + accent 58% 22px；`.pptx-slide-active .pptx-slide-canvas` 改用 `var(--viewer-selected-shadow)` | 用户 2026-12-27：「阴影要能跟随主题变化，暗色主题阴影看不到了」。原因：暗色下 `--app-text` 变浅（#d8dade），9% 中性+26% accent 叠在近黑底 `#1a1b1e` 上几乎不可见。实测暗色光晕 alpha 0.22/0.58、模糊 6/22px，截图可见软光环；暖色沿用 root（`--app-accent #0071e3`、`--app-text` 暖棕自动生效） |
| 2026-12-27（放大文字越界） | D31 缩放从 CSS `zoom` 改为**布局宽度缩放**：`.pptx-slides` 去掉 `zoom`，新增 `.pptx-slides-inner` 宽度 `zoom*100%`（`.pptx-slides` 保持 overflow 滚动容器 + 四边留白）；`.pptx-slide-canvas` 基础字号 `1.8605cqw`（让图表/占位等 em 后代随画布缩放）；`.pptx-title`/页码保持 UI 尺寸 | 用户反馈放大后文字变更大/越出页面不换行、若换行会与下方重叠。根因：CSS zoom 与容器查询 `cqw` 在引擎间不一致（Chromium 146% 画布目视×1.44 但字号 16.09→10.80px 相对缩小；WKWebView 相反相对放大）+ 换行由 JS/EMU 预排 `white-space: pre` 固定；若浏览器重折行在绝对布局下会溢出/压下方。宽度缩放使 %/cqw/预排行全部同比例，实测页 30/52 四档行数一致、无越界、截图清晰（D31 / R-28 / tasks 31） |
| 2026-12-27（选中光晕加强） | D32 `--viewer-selected-shadow` 再明显一档：亮/暖 9%/26% 6/18px → **12%/40% 6/20px**；暗色 22%/58% 6/22px → **26%/68% 6/24px**；对称零偏移/圆角/其他页不变 | 用户 2026-12-27：「让选中的效果再稍明显一点，现在得仔细分辨才能看到」。只提 token 强度与扩散半径，不改形状与方向；截图 light/dark 选中页光晕一圈清晰可辨且不抢眼 |
