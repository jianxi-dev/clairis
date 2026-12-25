# requirements.md — pptx-real-device-fixes

> 本 change 由用户 2026-12-24 / 2026-12-25（含第二轮）真机测试反馈直接驱动（本地流程，无 GitHub spec issue / 票）。输入对账见文末「输入对账（14 条）」。本 change 叠加在未合并的 `feat/format-fidelity-c`（分支 `fix/pptx-real-device-fixes`，基线 81e4203a）之上，同一 worktree。

## What（做什么）

1. **内嵌图片在桌面端可见**：前端 `PptxViewer.tsx` 的 `usePptxImageMap` 把 `resolve_pptx_image` 返回的临时缓存**绝对路径**直接塞进 `<img src>`，WebView 把 `/var/folders/...` 当相对 URL 解析 → 404 → 破图（用户看到「? 图标」）。修复两处：`src-tauri/tauri.conf.json` 的 `assetProtocol.scope` 增 `"$TEMP/**"`；前端经 `convertFileSrc(resolved)` 转成 asset URL 后再交给 `<img src>`。后端提取逻辑本身正常（探针实测大冢 slide1 有 image shapes，`image_entry=ppt/media/image15.png` / `image16.png`），**后端零改动**。
2. **结构化页表格文本不重复倾倒**：上一轮 #3012 的 `uncoveredSlideText` / `shapeTexts` 只读 `shape.paragraphs`，未计入 `shape.table.rows[].cells[].paragraphs`，表格页（如安擎 slide3）把表格单元格文字当成「未被覆盖的 blocks」在画布下方重复倾倒。修复：`shapeTexts` 复用既有段落文本 helper 并入表格单元格段落，表格 / 形状已覆盖的文字不再渲染为 `pptx-block`；真正未被覆盖的 blocks 与纯文本回退行为不变。
3. **结构节点不产生「未知元素 · 暂不支持」占位条**：`walk_sp_tree` 遍历 `spTree` 子节点时，把结构元素 `p:nvGrpSpPr` / `p:grpSpPr` 归入 unknown 分支，每页固定产出 2 条 `unknown-element` 诊断 / 占位（探针实测 60 份样本中真实未识别元素为空，该 2 条是唯一来源）。修复：`walk_sp_tree` 跳过 `nvGrpSpPr` / `grpSpPr`（不产生诊断 / 占位）；真实未知元素的诊断与占位保留。
4. **隐藏图片页签不再拦截方向键（2026-12-25）**：用户反馈「所有文档均这样」，测试文档 `/Users/mason/Downloads/中国?冢制药有限公司协同项目启动会.pptx`，点 PPT 后按左右方向键就换成另一文档（截图呈图片页签），上下键无反应。根因：`PreviewView.tsx` 的 `ImagePreview` 把全局 `activeTabId` 当 `tabId` 传给 `ImageViewer`；ContentArea keep-alive 保留隐藏 `PreviewView`，隐藏图片查看器 `isActivePane()` 用全局活动页签 id 误判为 true，其 window capture keydown 先于 `PptxViewer` 拦截方向键，ArrowRight/Left 改活动 pptx 页签路径 / 标题（`fileKind` 仍 pptx）→ 读 PNG 报错，ArrowUp/Down 被吞。修复：`PreviewView` 传自有 `sessionKey` 为 `tabId`，移除全局 `activeTabId` 读取。
5. **项目符号段落排版（2026-12-25）**：用户截图 `本应用打开圆点位置.png` vs `wps打开圆点位置.png`——本应用圆点画在文本框边框外（大冢 slide14）；协同 slide6 每个视觉折行都重复一个圆点（WPS 每段一个圆点，续行在 marL 对齐）。根因：`layoutParagraphs` 把 `bullet` / `indent` 挂到每个折行；折行宽度未计 marL；负 `text-indent` + `margin-left` 在 WebKit 把圆点画出形状，圆点 span 实测宽度 0。修复：显式圆点单元格布局（`hangingStart` / `hangingWidth`），圆点只首行、续行 `marginLeft = marL`、折行预留 marL；`RenderTreeLines` 与 `Paragraphs` 回退都改。
6. **flowChartConnector / flowChartOffPageConnector 按形状渲染（2026-12-25）**：协同 slide13 本应用渲染成白色括号 / U 形且无文字，WPS 渲染成彩色圆点 / 五边形（S/N1..N6/E）。根因：`is_line_preset` 用 `geom == "line" || geom.to_lowercase().contains("connector")` 误判。修复：线 preset 白名单收紧为 `line` / `straightConnector1` / `bentConnector2..5` / `curvedConnector2..5`；`flowChartConnector` / `flowChartOffPageConnector` 解析为 shape；`<p:cxnSp>` 不变；前端 elbow 检测排除 `flowchart*`。
7. **图表保真（2026-12-25）**：协同 slide6 本应用渲染成 3 个白底卡片写「Region 1」，WPS 渲染成 3 个蓝灰圆环。根因：`ChartNode` 用 100×60 饼图 viewBox（饼太小被白色中心圆盖住）、无条件白底卡片 + 恒渲染图例、parser 忽略 `c:dPt` 点色。修复：`parse_chart_xml` 增 `pointColors` / `showLegend` / `framed`；前端饼图满框（`0 0 100 100`，r≈48）、点色覆盖、`showLegend !== false` 才渲染图例、`framed === false` 无边框透明；旧 mock 保持旧行为。
8. **半透明页面背景在白底上合成（2026-12-25）**：协同全部截图本应用背景 `#B2B2B3`，WPS `#F6F6F6`。根因：master2 背景 `bg1 lumMod95000 alpha70000` → `#F2F2F2B3`，`SlideCanvas` 内联后叠在深色应用底 `#1a1b1e` 上。修复：`SlideCanvas` 恒白底，背景 / fill 作为 backgroundImage 层（`url(...)` / `linear-gradient(color,color)` / `fillToCss`），缩略图同样处理。
9. **已知限制（不在本 change 修复）**：协同 slide11 是 `Visio.Drawing.15` OLE 对象，预览图是 733KB Windows EMF/EMF+；本应用 WebView 无法渲染 EMF，保留 OLE 卡片 + 工具栏「用系统应用打开」；WPS 原生渲染 EMF。EMF/EMF+ 渲染需独立 Windows 元文件渲染器，超出本 change 范围，记为 Non-goal / 已知限制（需真机确认）。

**2026-12-25 第二轮（7 条）**：

10. **大媒体库图片不再丢失**：致远 COP-A8 deck（230 页 / 108MB / 365 媒体 / zip 顺序中大量 1-7MB 图片）首页封面与 slide15 六图不显示、chip「媒体·暂不支持」。根因：`extract_pptx_parts` 媒体字节循环受 `MAX_PPTX_MEDIA_TOTAL_BYTES=32MB` 预算按 zip 顺序读满即停，后续条目不进 `parts.media` → `parse_pic_shape` 的 `contains_key` 失败 → `missing-media` 且 pic 形状整体丢弃；#3054 后图片按需加载，解析期无需字节。修复：`PptxParts` 增 `media_names`（全量名集，零字节）；`parse_pic_shape` 用名集判定；背景图定向补读（单文件仍限 8MB）；32MB 预算保留（D10）。
11. **文本实体与动画属性不再泄漏**：画布下方幻影文本两根因——① quick-xml 0.39 的 `Event::GeneralRef` 被 `parse_slide` 静默丢弃（`产品&团队` → `产品团队`，截图实证 3 条）；② `parse_slide` 收集所有文本节点而非仅 `<a:t>`，致远 slide14/15/17 的 `<p:timing>` 里 `<p:attrName>`（`style.visibility` / `ppt_x` / `ppt_y`，slide15 实测 31+9+9 个）聚成块文本 → 画布下方 4 行垃圾串。修复：`parse_slide` 补 `GeneralRef` + a:t 门控；`docx_viewer` 两处同补（`R&amp;D` → `R&D`）（D11 / D12）。
12. **断行标点压缩与避头尾**：信创 slide13 `中信银行（大信创）`（16pt、boxW=1929120、marL=143996）断成 `中信银行（大信创` + `）` 孤行；WPS 一行（全角标点压缩半格 8em=1625600 ≤ 1785124）。协同 slide42 para2 我们 3 行且 `，` 行头；WPS 2 行。修复：`charEmWidth` 对全角标点压缩 0.5em；`wrapRunsToLines` 加避头尾（D13）。
13. **跨 run 样式保真**：「中国核工业」(普通) 与「（商密）」(italic 同号同色) 合并后斜体丢失（模型 italic:true 存在、渲染层 fontStyle 映射完好，问题只在合并）；bold / underline 同理。修复：合并条件补齐 italic / bold / underline 相等（D14）。
14. **图形错位（泪滴形）**：协同 slide27 左上角徽章本应用=不规则团块 vs WPS=带尖角水滴徽章。根因是泪滴形 teardrop preset 路径画错（现尖角朝上居中，OOXML 尖角在右上）+ `rot=8067191`（134.45°）旋转后朝向差异。修复：teardrop 路径修正，归入任务 14（D13 附）。
15. **正文页选中态与缩略图同步**：缩略图已有 is-active 高亮，正文滚动流无选中指示；按快捷键翻页时右侧缩略图选中不同步。修复：正文 slide section 传 `active`，渲染 `data-slide-active` + 克制样式（低强度 outline / box-shadow，用既有 token），与缩略图选中同步（D15）。

## Why（为什么）

用户 2026-12-24 真机测试反馈（`npm run tauri dev` 实机）三项可视缺陷：

- **图片破图**：大冢制药封面 / 右上 logo、安擎右上 logo 均显示为破图「?」。根因是 asset protocol 通路未接通：`resolve_pptx_image` 返回的是 `temp_dir/biaoyue-pptx-media/<hash>.<ext>` 形式的绝对路径（`src-tauri/src/pptx_viewer.rs:1262`），而 `tauri.conf.json` 的 `assetProtocol.scope` 未含 `$TEMP/**`，且前端未调 `convertFileSrc`。该问题自 #3054（模型 JSON 瘦身、图片改按需加载，commit `cade5e61`）引入 imageEntry 直连路径起就存在。
- **表格页「变成文字」**：表格页在画布下方重复倾倒单元格文字，视觉上「表格变成了文字」。#3012 的覆盖集只读形状段落，表格单元格段落不在覆盖集内。
- **占位条噪音**：每页固定出现 2 条「未知元素 · 暂不支持」诊断 / 占位，但 60 份真实样本中并无真实未识别元素，属结构节点误报。

用户 2026-12-25 追加真机反馈（样本含大冢制药、协同办公系统信创改造项目_设计方案V1.0）五项可视缺陷 + 一项已知限制：

- **方向键问题依旧**：用户反馈「所有文档均这样」，测试文档 `/Users/mason/Downloads/中国?冢制药有限公司协同项目启动会.pptx`，点 PPT 后按左右方向键就换成另一文档（截图呈图片页签），上下键无反应。2026-12-24 只测 md + pptx 页签未复现；2026-12-25 补入图片页签后定位根因（D5）。
- **圆点位置错误**：`本应用打开圆点位置.png` vs `wps打开圆点位置.png`——本应用圆点画在文本框边框外（大冢 slide14）；协同 slide6 每个视觉折行重复一个圆点（WPS 每段一个圆点，续行在 marL 对齐）。根因见 D7。
- **流程图连接符被当成线**：协同 slide13 本应用渲染成白色括号 / U 形且无文字，WPS 渲染成彩色圆点 / 五边形（S/N1..N6/E）。根因见 D6。
- **图表失真**：协同 slide6 本应用渲染成 3 个白底卡片写「Region 1」，WPS 渲染成 3 个蓝灰圆环。根因见 D8。
- **页面背景发灰**：协同全部截图本应用背景 `#B2B2B3`，WPS `#F6F6F6`。根因见 D9。
- **OLE Visio 预览（已知限制）**：协同 slide11 的 `Visio.Drawing.15` OLE 预览图是 733KB Windows EMF/EMF+，本应用 WebView 无法渲染，保留 OLE 卡片 + 「用系统应用打开」；WPS 原生渲染 EMF。不在本 change 修复。

用户 2026-12-25 第二轮真机反馈（样本含致远 COP-A8 协同管理软件 V10.0 SP1 发布文档 应用篇、协同办公系统信创改造项目_设计方案V1.0）七项：

- **有些 PPT 页下面还是有多余文字**：幻影文本两根因——quick-xml `GeneralRef` 静默丢弃（`产品&团队` → `产品团队`）+ `parse_slide` 收集 `<p:timing>` 的 `<p:attrName>` 文本（slide15 实测 31+9+9 个）聚成块。根因见 D11 / D12。
- **首页是一张图片，未显示**：致远 COP deck 首页封面与 slide15 六图不显示，chip「媒体·暂不支持」。根因见 D10。
- **文字斜体没有，括号会导致换行**：斜体因 run 合并条件只比 sizePt + color 而丢失（D14）；括号换行因缺标点压缩 + 避头尾（D13）。
- **文本框内文字错行错位**：同 D13（标点压缩 + 避头尾缺失）。
- **图形显示错位**：协同 slide27 泪滴形徽章路径画错 + `rot=8067191` 旋转后朝向差异（D13 附）。
- **有提示媒体暂不支持**：同 D10（大媒体库丢图触发 `missing-media`）。
- **查看 PPT，正文页增加选中态**：四周加阴影或其他效果、不抢眼、与缩略图选中同步，按快捷键翻页时右侧缩略图选中也同步（D15）。

## Scope（范围）

- **前端**：`src/components/Content/PptxViewer.tsx`（`usePptxImageMap` 存 asset URL；`shapeTexts` 并入表格单元格段落；`RenderTreeLines` / `Paragraphs` / `ChartNode` / `SlideCanvas`；正文 slide section 选中态 `data-slide-active`，D15）、`src/components/Content/PreviewView.tsx`（`ImagePreview` 传自有 `sessionKey` 为 `tabId`）、`src/lib/pptxTextLayout.ts`（`layoutParagraphs`；`charEmWidth` 标点压缩 + `wrapRunsToLines` 避头尾 + 合并条件补样式，D13 / D14）、`src/styles/viewers.css`（正文页选中态克制样式，D15）。
- **配置**：`src-tauri/tauri.conf.json`（`assetProtocol.scope` 增 `"$TEMP/**"`）。
- **后端**：`src-tauri/src/pptx_render.rs`（`walk_sp_tree` 跳过 `nvGrpSpPr` / `grpSpPr`；`parse_sp_shape` 的 `is_line_preset` 收紧；`parse_chart_xml` 增字段；`parse_slide` 补 `GeneralRef` + a:t 门控，D11 / D12；`parse_pic_shape` 用 `media_names` 判定，D10）、`src-tauri/src/pptx_viewer.rs`（`PptxParts` 增 `media_names`；`extract_pptx_parts` 末尾背景图定向补读，D10）、`src-tauri/src/docx_viewer.rs`（两处文本收集补 `GeneralRef`，D11）。
- **测试**：`src/__tests__/**`（图片 asset URL、表格去重、结构节点诊断计数、段落排版、图表字段、背景合成、标点压缩与避头尾、run 合并样式、选中态）、`cargo test`（`walk_sp_tree` 诊断、`parse_sp_shape` 分类、`parse_chart_xml` 字段、`parse_slide` 实体与门控、`media_names` 判定）、`e2e/tauri`（多页签 + 方向键回归、image+pptx、圆点几何、图表、背景、选中态同步）。
- **制品**：`openspec/changes/pptx-real-device-fixes/**`、`docs/requirements/pptx-real-device-fixes/requirements.md`。
- **规格**：`reading` delta（ADDED 十三条 requirement）；合并后 sync 主规格。
- **数据面**：无新增配置字段 / 存储；`assetProtocol.scope` 是安全白名单而非用户数据面（见 design `## 数据面`）；D5-D9 与 D10-D15 均无配置面（D15 选中态为纯样式）。

## Non-goals（明确不做）

- 不改后端图片提取逻辑（`resolve_pptx_image` / `extract_pptx_entry` 行为不变，仅前端消费方式与 scope 变）。
- 不改 #3012 已确定的覆盖判定语义（折叠空白后相等），只把表格单元格段落并入覆盖集。
- 不移除真实未知元素的诊断 / 占位（只跳过 `nvGrpSpPr` / `grpSpPr` 两个结构节点）。
- 不改 `<p:cxnSp>`（`parse_line_shape`）的线形状解析。
- 不改非圆点段落的既有 `marginLeft` / `textIndent` 行为。
- 不为旧 mock 图表模型（无 `pointColors` / `showLegend` / `framed`）改变卡片 / 图例行为。
- **不渲染 EMF / EMF+**：协同 slide11 OLE Visio 预览保留 OLE 卡片 + 「用系统应用打开」入口；EMF/EMF+ 渲染需独立 Windows 元文件渲染器，超出本 change 范围（已知限制，需真机确认）。
- 不提高字节缓存总预算 32MB（改用 `media_names` 名集判定 + 按需提取 + 背景图定向补读）。
- 断行不做逐字形精确度量：标点压缩 / 避头尾为 PowerPoint / WPS 默认近似，±1 字符残余差异（如 slide27「严」字位）记为已知近似，需真机确认。
- 不改 docx 除实体还原外的任何行为（只补两处 `GeneralRef`）。
- 不改 `openspec/specs/` 主规格（只写本 change delta，合并后 sync）。

## 需求输入包（五要点）

- **来源**：用户 2026-12-24 / 2026-12-25（含第二轮）真机测试反馈（`npm run tauri dev`，样本含大冢制药、安擎、协同办公系统信创改造项目_设计方案V1.0、致远 COP-A8 协同管理软件 V10.0 SP1 发布文档 应用篇）；Atlas 已核查的方向键路径清单与 2026-12-25 根因定位；`openspec/changes/pptx-element-coverage/sample-ledger.md`（2026-12-23 实扫 60 份 / 59 可读）。
- **空白显式**：2026-12-24 的 `open-question: 方向键翻页异常尚未复现` 已于 2026-12-25 关闭——用户补充含图片页签的复现路径后根因定位（D5），原「未决」结论作废。当前无未决项；已知限制两项：协同 slide11 OLE Visio 的 EMF/EMF+ 预览无法渲染（Non-goal，不声称修复）；断行 ±1 字符残余差异为标点压缩 / 避头尾的近似（需真机确认）。
- **一手证据**：`src-tauri/src/pptx_viewer.rs:1262` `let cache_dir = std::env::temp_dir().join("biaoyue-pptx-media");`；`src-tauri/tauri.conf.json:59-70` `assetProtocol.scope` 现含 `$HOME/**`、`$APPDATA/**`、`$APPLOCALDATA/**`、`$APPCONFIG/**`、`$APPCACHE/**`、`/Volumes/**`、`/Users/Shared/**`、`/private/tmp/**`，**无 `$TEMP/**`**；`src/components/Content/PptxViewer.tsx:1765` `invoke<string>("resolve_pptx_image", ...)` → `:1838` `imageSrcMap?.get(shape.imageEntry)` → `:1281` `const src = shape.image ?? imageSrc ?? null` 直入 `<img src>`；`src/components/Content/PptxViewer.tsx:1655` `shapeTexts` 只读 `shape.paragraphs`；`src-tauri/src/pptx_render.rs:2626-2645` unknown 分支对 `nvGrpSpPr` / `grpSpPr` 产出 `unknown-element`；`PreviewView.tsx` `ImagePreview`（约 1225）传全局 `activeTabId`、`ImageViewer.isActivePane`（约 1784）、window capture keydown（约 1864）、`switchTo`（约 1588）；`pptx_render.rs` `is_line_preset`（约 1529）、`parse_chart_xml`（约 2059）；`pptxTextLayout.ts` `layoutParagraphs`（约 238）；`PptxViewer.tsx` `RenderTreeLines`（约 403）、`Paragraphs`（约 583）、`ChartNode`（约 933）、`SlideCanvas`（约 1833）。
- **冲突**：无。十三项修复与既有设计（#3012 覆盖判定、L2 零执行边界、asset protocol 通路）一致；`$TEMP/**` 白名单放宽的安全说明见 design D1；D5-D9 / D10-D15 根因均从源码与真实 deck 解析双向印证。
- **验收锚点**：`openspec/changes/pptx-real-device-fixes/anchors.md`（R-1..R-13）；`conformance.json` / `conformance.lock` 由 `./scripts/cw-conformance.sh generate|lock|verify` 生成（Atlas 在代码验证后重生成）。

## 输入对账（14 条）

| # | 功能模块 | 用户原话 | agent 理解（行为化复述） | 歧义点/候选（★=默认） | 冲突/疑点 | 处置 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 图片不显示（破图 ?） | 「大冢制药封面/右上 logo、安擎右上 logo 均破图」 | `resolve_pptx_image` 返回的临时缓存绝对路径经 `convertFileSrc` 转 asset URL 后再渲染；`assetProtocol.scope` 增 `$TEMP/**`；后端提取不变 | ★`convertFileSrc` + `$TEMP/**`（另一解：改用 `buildAssetUrl` 保留目录结构） | 无（`buildAssetUrl` 用于 HTML 内相对引用，图片单文件用 `convertFileSrc` 即可） | 做票 |
| 2 | 表格页「变成文字」 | 「表格页把所有表格单元格文字当未覆盖 blocks 在画布下方重复倾倒」 | `shapeTexts` 复用段落 helper 并入 `table.rows[].cells[].paragraphs`，表格 / 形状已覆盖的文字不再渲染 `pptx-block` | ★并入表格单元格段落（另一解：整表文本拼一条） | chart / diagram 文字本就不从 slide blocks 来，不计入 | 做票 |
| 3 | 「未知元素 · 暂不支持」占位条 | 「每页固定 2 条，探针实测真实未识别元素为空」 | `walk_sp_tree` 跳过 `p:nvGrpSpPr` / `p:grpSpPr`，不产生诊断 / 占位；真实未知元素诊断保留 | ★跳过两个结构节点（另一解：只跳过 `nvGrpSpPr`） | 无 | 做票 |
| 4 | 方向键问题依旧（2026-12-25） | 「问题依旧：所有文档均这样，测试文档 `/Users/mason/Downloads/中国?冢制药有限公司协同项目启动会.pptx`，点击 PPT 后按左右方向键就换成[Image 1]，上下键没反应」 | 隐藏 keep-alive 图片查看器用全局 `activeTabId` 判定 `isActivePane()` 误为 true，capture keydown 拦截方向键并改活动 pptx 页签路径 / 标题；`PreviewView` 改传自有 `sessionKey` 为 `tabId` | ★传自有页签 id（另一解：给隐藏实例加 enabled 标志） | 2026-12-24 未复现因缺图片页签；2026-12-25 补入后定位 | 做票（D5） |
| 5 | 圆点位置错误（2026-12-25） | 「本应用打开圆点位置.png vs wps打开圆点位置.png」；协同 6 页每个折行一个圆点 | 圆点只首行、续行 `marginLeft = marL`、折行预留 marL；显式圆点单元格（`hangingStart` / `hangingWidth`），圆点在形状内、无负 text-indent | ★显式单元格布局（另一解：只去负 text-indent） | 大冢 slide14 marL=171450 indent=-171450；协同 slide6 marL=285750 | 做票（D7） |
| 6 | 协同文档 6/11/13 效果问题（2026-12-25） | 「协同办公系统信创改造项目_设计方案V1.0.pptx 6 页图表失真、13 页流程图成白色括号、11 页 OLE 无法预览」 | 6 页图表保真（点色 / 图例 / 边框 / 饼图满框）；13 页 flowChart* 按形状渲染；11 页 OLE EMF 记为已知限制不修 | ★图表 + 流程图做票，OLE 记 Non-goal（另一解：尝试 EMF 渲染） | EMF/EMF+ 渲染需独立 Windows 元文件渲染器，超出本 change | 做票（D6 / D8）；OLE 记限制 |
| 7 | 页面背景发灰（2026-12-25） | 「协同文档全部截图背景 `#B2B2B3`，WPS 为 `#F6F6F6`」 | `SlideCanvas` 恒白底 + 背景层（`url` / `linear-gradient` / `fillToCss`），半透明背景在白底上合成 | ★恒白底 + 背景层（另一解：忽略 alpha 用不透明色） | 忽略 alpha 会丢失设计意图；白底合成与 WPS 一致 | 做票（D9） |
| 8 | 有些 PPT 页下面还是有多余文字（2026-12-25 第二轮） | 「测试：1-6 基本都 OK；新问题：1. 有些 PPT 页下面还是有多余文字」 | 两根因：① quick-xml `GeneralRef` 静默丢弃（`产品&团队`→`产品团队`，截图 3 条实证）；② `parse_slide` 收集 `<p:timing>` 的 `<p:attrName>`（slide15 实测 31+9+9 个）聚成块文本 | ★补 GeneralRef + a:t 门控（另一解：只补 GeneralRef） | 只补实体不门控仍留 timing 垃圾串；两者同修 | 做票（D11 / D12） |
| 9 | 首页是一张图片，未显示（2026-12-25 第二轮） | 「`/Users/mason/Downloads/致远 COP-A8 协同管理软件V10.0 SP1版 发布文档 应用篇.pptx`，首页是一张图片，未显示」 | `extract_pptx_parts` 媒体字节循环受 32MB 预算按 zip 顺序读满即停 → slide1 封面 / slide15 六图 pic 丢弃 + missing-media；改 `media_names` 名集判定 + 背景图定向补读 | ★名集判定 + 按需提取（另一解：提高 32MB 预算） | 提高预算不解决大 deck 根本问题且内存膨胀；#3054 后按需加载，解析期无需字节 | 做票（D10） |
| 10 | 文字斜体没有（2026-12-25 第二轮） | 「3. 文字斜体没有，括号会导致换行」 | `wrapRunsToLines` 合并条件只比 sizePt + color → 「中国核工业」(普通) 与「（商密）」(italic 同号同色) 合并后斜体丢失 | ★合并条件补齐 italic / bold / underline（另一解：不合并不同色 run） | 模型 italic:true 存在、渲染层映射完好，问题只在合并；不合并会破坏既有折行 | 做票（D14） |
| 11 | 括号会导致换行 / 文本框内文字错行错位（2026-12-25 第二轮） | 「3. …括号会导致换行；4. 文本框内文字错行错位」 | 缺标点压缩 + 避头尾：信创 slide13 `中信银行（大信创）` 断孤行（WPS 8em=1625600 ≤ 1785124）；协同 slide42 para2 3 行 vs WPS 2 行 | ★`charEmWidth` 0.5em + `wrapRunsToLines` 避头尾（另一解：只压缩不避头尾） | 只压缩不避头尾仍留行头 `，`；两者同修 | 做票（D13） |
| 12 | 图形显示错位（2026-12-25 第二轮） | 「5. 图形显示错位」（截图：左上角徽章 本应用=不规则团块 vs WPS=带尖角水滴徽章） | 泪滴形 teardrop preset 路径画错（现尖角朝上居中，OOXML 尖角右上）+ `rot=8067191`（134.45°）旋转后朝向差异 | ★修 teardrop 路径（另一解：本轮不修，记 open-question） | 本轮默认修，归入任务 14；若实现轮裁定不修则降级为下一轮 | 做票（D13 附） |
| 13 | 有提示媒体暂不支持（2026-12-25 第二轮） | 「6. 有提示媒体暂不支持」 | 同第 9 条：大媒体库丢图触发 `missing-media` 诊断（chip「媒体·暂不支持」） | ★同 D10 名集判定（另一解：无） | 与第 9 条同根因 | 做票（D10） |
| 14 | 正文页增加选中态（2026-12-25 第二轮） | 「7. 查看 PPT，正文页增加选中态，在四周加阴影或其他效果，不要抢眼，能够跟缩略图选中同步，目前按快捷键时总是总右侧缩略图选中的也开始」 | 正文 slide section 传 `active`，渲染 `data-slide-active` + 克制样式（低强度 outline / box-shadow，用既有 token），与缩略图 is-active 同步 | ★克制样式 + 同步（另一解：高亮色块） | 用户明确「不要抢眼」；用既有 token，无配置面 | 做票（D15） |

确认：用户 2026-12-24 真机测试反馈（大冢制药 / 安擎样本，`npm run tauri dev`）；2026-12-25 追加反馈（大冢制药、协同办公样本，含图片页签复现路径与截图）；2026-12-25 第二轮反馈（致远 COP-A8、协同办公样本，含多余文字 / 首页图片 / 斜体括号 / 错行 / 图形错位 / 媒体提示 / 选中态截图）。

## 已解决 / 已知限制

**方向键翻页异常（原 open-question，已解决）**：2026-12-24 只测 md + pptx 页签未复现，记为未决；2026-12-25 用户补充「所有文档均这样」并给出含图片页签的复现（测试文档 `/Users/mason/Downloads/中国?冢制药有限公司协同项目启动会.pptx`）后，根因定位并修复（D5）：隐藏 keep-alive 图片查看器用全局 `activeTabId` 误判 `isActivePane()`，capture 阶段拦截方向键并改活动 pptx 页签路径 / 标题。原「未决」结论作废，spec 增设 R-4。

**已知限制（Non-goal，不声称修复）**：协同办公 slide11 是 `<p:graphicFrame>` + `<mc:AlternateContent>` 内的 `<p:oleObj progId="Visio.Drawing.15">`（嵌入 `ppt/embeddings/oleObject1.bin` / Visio vsdx），fallback `<p:pic>` 引用 `ppt/media/image17.emf`（733KB Windows EMF/EMF+）。WPS 原生渲染 EMF；本应用 WebView 无法渲染 EMF，保留 OLE 卡片（「OLE 对象 / Visio / 点击用外部应用打开」）+ 工具栏「用系统应用打开」入口。EMF/EMF+ 渲染需独立 Windows 元文件渲染器，超出本 change 范围；交付说明标注「需真机确认 / 已知限制」，不计入 requirement / 锚点。
