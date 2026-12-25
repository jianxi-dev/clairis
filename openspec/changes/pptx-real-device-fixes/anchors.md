# 验收锚点 — pptx-real-device-fixes

> 本 change 由用户 2026-12-24 / 2026-12-25（含第二轮、第三轮复测）真机测试反馈直接驱动（本地流程，无 GitHub spec issue / 票）。锚点来源为 Atlas 核验的源码事实（2026-12-24 / 2026-12-25）、用户真机反馈与显式设计决策（design.md D1–D19）。断言含具体期望值与来源。
> R-1..R-3 对应 2026-12-24 轮次三条 ADDED Requirement；R-4..R-8 对应 2026-12-25 第一轮五条 ADDED Requirement；R-9..R-13 对应 2026-12-25 第二轮五条 ADDED Requirement；R-14..R-17 对应 2026-12-25 第三轮复测四条 ADDED Requirement。协同办公 slide11 OLE Visio EMF 预览为已知限制，不设锚点（见 design D9 后 Non-goal 说明）。

## R-1 pptx 内嵌图片在桌面端可见（对应 spec：pptx 内嵌图片在桌面端可见）

`resolve_pptx_image` 返回的临时缓存绝对路径经 `convertFileSrc` 转 asset URL 后渲染；`assetProtocol.scope` 覆盖 `$TEMP/**`；无法解析时保持缺图不崩。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 图片 src 为 asset URL | 含 image shape 的 pptx 页渲染后，`[data-testid="pptx-image"]` 的 `src` SHALL 以 `asset://` 开头（macOS / Linux）或为 asset protocol 主机名（Windows），SHALL NOT 以 `/var/` 或 `/tmp/` 等裸绝对路径开头 | 实测:probe;决策:D1 |
| A-1.2 | exact | scope 覆盖临时缓存目录 | `src-tauri/tauri.conf.json` 的 `assetProtocol.scope` SHALL 含 `"$TEMP/**"`，使 `temp_dir/biaoyue-pptx-media/` 下的提取产物在 asset protocol 白名单内 | 实测:probe;决策:D1 |
| A-1.3 | state-machine | 解析失败保持缺图不崩 | `resolve_pptx_image` 拒绝（条目缺失 / 超限 / 非 pptx）时前端 SHALL 记为无图并继续渲染其余形状，SHALL NOT 抛未捕获异常或整页白屏 | 决策:D1 |
| A-1.4 | exact | 后端提取逻辑不变 | `resolve_pptx_image` / `extract_pptx_entry` 的提取路径、缓存键与上限行为 SHALL 与本要求前一致（后端零改动） | 决策:D1 |

## R-2 pptx 结构化页表格文本不重复倾倒（对应 spec：pptx 结构化页表格文本不重复倾倒）

表格单元格段落并入覆盖集；已覆盖文字不再渲染 `pptx-block`；真正未覆盖的 blocks 仍渲染；纯文本回退不变。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 表格文字不重复倾倒 | 表格页（如安擎 slide3）中已由 `pptx-table` 显示的单元格文字 SHALL NOT 再渲染为 `pptx-block`；画布下方 `pptx-block` 数 SHALL 为 0（除非存在真正未被任何形状 / 表格覆盖的 block） | issue:#3012;决策:D2 |
| A-2.2 | state-machine | 未覆盖 blocks 仍渲染 | 模型 `blocks` 中与任何形状段落、表格单元格段落折叠空白后都不相等的条目 SHALL 仍渲染为 `pptx-block` | issue:#3012;决策:D2 |
| A-2.3 | exact | 纯文本回退不变 | 无形状页仍走既有纯文本回退渲染 title / blocks，行为与本要求前一致；缩略图仍只渲染画布 | 决策:D2 |
| A-2.4 | exact | chart / diagram 不计入覆盖集 | 图表 / SmartArt 的文字本就不从 slide blocks 而来，SHALL NOT 因本要求改变其渲染或诊断 | 决策:D2 |

## R-3 pptx 结构节点不产生未知元素占位（对应 spec：pptx 结构节点不产生未知元素占位）

`walk_sp_tree` 跳过 `p:nvGrpSpPr` / `p:grpSpPr`；真实未知元素诊断保留；正常演示页诊断数不再固定 +2。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | 结构节点不产诊断 | 遍历 `p:spTree` 遇到 `p:nvGrpSpPr` / `p:grpSpPr` 时 SHALL 跳过，SHALL NOT 产出 `unknown-element` 诊断或占位节点 | 实测:probe;决策:D3 |
| A-3.2 | exact | 正常页诊断数不再固定 +2 | 打开任意正常演示页，`unknown-element` 诊断数 SHALL NOT 恒为 2；60 份真实样本中真实未识别元素为空，故该页数 SHALL 为 0 | 实测:probe;决策:D3 |
| A-3.3 | state-machine | 真实未知元素诊断保留 | `spTree` 内真正未识别的元素（非 `nvGrpSpPr` / `grpSpPr`）SHALL 仍产出 `unknown-element` 诊断与占位，SHALL NOT 被静默吞掉 | 决策:D3 |

## R-4 pptx 隐藏图片页签不再拦截方向键（方向键根因修复）

隐藏 keep-alive 的图片查看器用自有页签 id 判定活动态，不再因全局活动页签 id 误判而拦截方向键；活动图片页签仍继承同目录图片导航。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 隐藏图片页签用自有页签 id | `PreviewView` 的 `ImagePreview` SHALL 把自有 `sessionKey`（页签 id）作为 `tabId` 传给 `ImageViewer`，SHALL NOT 读取全局 `activeTabId`；隐藏图片页签的 `isActivePane()` SHALL 恒为 false | 实测:probe;决策:D5 |
| A-4.2 | state-machine | pptx 页签方向键翻页且不改路径 | image 页签 + pptx 页签同时存在、pptx 激活时，ArrowRight SHALL 翻到下一张幻灯片，活动页签路径与 `fileKind` 均不变，SHALL NOT 出现「无法预览：演示读取失败」；ArrowLeft SHALL 返回上一张 | 实测:probe;决策:D5 |
| A-4.3 | state-machine | 上下键与图片页签导航正确 | pptx 激活时 ArrowUp / ArrowDown SHALL NOT 改变活动页签路径；image 页签激活时 ArrowRight SHALL 切到同目录下一张图（同一页签内切换） | 实测:probe;决策:D5 |

## R-5 pptx 项目符号段落排版（首行单符号 + 续行对齐）

项目符号只出现在段落首行视觉行；续行无圆点并从 `marginLeft`（marL）起；折行 / autofit 宽度预留 marL；圆点画在形状内。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 圆点只首行、续行对齐 marL | 段落首行视觉行 SHALL 有圆点；续行 SHALL 无圆点、`indent` 为 undefined、`marginLeft = marL`（大冢 slide14 marL=171450 / 协同 slide6 marL=285750） | 实测:probe;决策:D7 |
| A-5.2 | exact | 折行 / autofit 预留 marL | 折行与 autofit 宽度 SHALL 为 `boxW - max(0, marL)`，SHALL NOT 忽略 marL | 实测:probe;决策:D7 |
| A-5.3 | state-machine | 圆点在形状内、显式悬挂宽度 | 带圆点首行 `<p>` 的 `marginLeft = hangingStart = max(0, marL + indent)`，SHALL NOT 使用负 `text-indent`；圆点 SHALL 为宽 `hangingWidth = max(0, marL - hangingStart)` 的 inline-block 单元格（居中），文字从 `hangingStart + hangingWidth = marL` 起；圆点 SHALL 画在形状边框 / 内边距内；`Paragraphs` 回退同样遵守 | 实测:probe;决策:D7 |

## R-6 flowChartConnector / flowChartOffPageConnector 按形状渲染

只有真正的线 / 连接符 preset 才解析为线；`flowChartConnector` / `flowChartOffPageConnector` 解析为形状。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 流程图形 preset 解析为形状 | `flowChartConnector` 与 `flowChartOffPageConnector` SHALL 解析为 `kind:"shape"`（非 line），带 fill / stroke / paragraphs（`txBody` 文字正常渲染） | 实测:probe;决策:D6 |
| A-6.2 | exact | 真线 preset 与 cxnSp 仍为线 | `line`、`straightConnector1`、`bentConnector2..5`、`curvedConnector2..5` 与 `<p:cxnSp>`（`parse_line_shape`）SHALL 仍解析为 `kind:"line"` | 实测:probe;决策:D6 |
| A-6.3 | state-machine | 前端 elbow 检测排除 flowchart | 前端 elbow / 线判定 SHALL 排除 `flowchart*` 几何，SHALL NOT 把 `flowChartConnector` / `flowChartOffPageConnector` 当线渲染 | 决策:D6 |

## R-7 pptx 图表保真（点色 / 图例 / 无边框透明 / 饼图满框）

解析器产出逐点颜色、图例开关与边框开关；前端饼图满框、应用点色、按开关隐藏图例 / 去边框。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | exact | 解析器产出点色 / 图例 / 边框字段 | `parse_chart_xml` SHALL 产出 series `pointColors`（来自直接 `c:dPt` 的 `c:idx@val` + `c:spPr` fill，如 chart1 → `[null,"#4472C4"]`）、chart `showLegend`（来自 `c:legend` 有无）、`framed`（来自 chartSpace / plotArea `spPr` 可见 fill / line，slide6 → false） | 实测:probe;决策:D8 |
| A-7.2 | exact | 饼图满框 | 饼图 SVG SHALL 用 `0 0 100 100` 正方形 viewBox、半径约 48 满框，使白色中心遮罩形成可见圆环 | 实测:probe;决策:D8 |
| A-7.3 | state-machine | 扇区应用点色 | 扇区颜色 SHALL 取 `pointColors[i] ?? series color ?? palette`，SHALL NOT 全部回落为灰 | 实测:probe;决策:D8 |
| A-7.4 | state-machine | 图例 / 边框按开关 | `showLegend === false` 时 SHALL NOT 渲染图例；`framed === false` 时 SHALL 无卡片 padding / border / background（透明）；旧 mock 模型（字段 undefined）SHALL 保持既有卡片 / 图例行为 | 实测:probe;决策:D8 |

## R-8 pptx 半透明页面背景在白底上合成

幻灯片画布恒以不透明白底为基，半透明背景 / fill 作为背景层合成，不透出深色应用底。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-8.1 | exact | 画布底色取不透明白；不透明背景直接作底色 | `SlideCanvas` SHALL 在半透明（带 alpha）背景时设 `backgroundColor:"#FFFFFF"`，SHALL 在不透明背景时直接以该色为 `backgroundColor`，SHALL NOT 为不透明背景铺 `linear-gradient` 层 | 实测:probe;决策:D9 |
| A-8.2 | state-machine | 半透明背景合成正确 | 有 `backgroundImage` 时 SHALL 用 `url(...)` 背景层；渐变 fill SHALL 用 `fillToCss`；半透明实色背景 SHALL 用 `linear-gradient(color,color)` 叠在白底上；`background:"#F2F2F2B3"` 合成后视觉 SHALL 为 `#F6F6F6`（WPS 一致），SHALL NOT 为 `#B2B2B3`（透出深色底）；缩略图同样适用 | 实测:probe;决策:D9 |

## R-9 pptx 大媒体库图片不再丢失（media_names + 按需提取）

`PptxParts` 增全量条目名集合；`parse_pic_shape` 用名集判定存在性（字节缺失仍产 image + entry、无 `missing-media`）；背景图定向补读；条目真缺失仍报 `missing-media`。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-9.1 | state-machine | 名集判定存在性 | `parse_pic_shape` SHALL 用 `PptxParts.media_names`（全量条目名集合，零字节，不受 `MAX_PPTX_MEDIA_TOTAL_BYTES=32MB` 预算限制）判定条目存在性；字节缺失但名集存在时 SHALL 仍产 image shape + entry（前端按需 `resolve_pptx_image`），SHALL NOT 产 `missing-media` 诊断、SHALL NOT 丢弃 pic 形状（致远 COP deck 230 页 / 108MB / 365 媒体，slide1 封面 / slide15 六图） | 实测:probe;决策:D10 |
| A-9.2 | state-machine | 背景图定向补读 | `extract_pptx_parts` 末尾 SHALL 对 master / layout / slide `<p:bg>` 引用的条目做定向补读（需字节做 base64），单文件仍限 `MAX_PPTX_MEDIA_FILE_BYTES=8MB`，不受总预算限制；字节缓存总预算 32MB SHALL 保留 | 实测:probe;决策:D10 |
| A-9.3 | state-machine | 条目真缺失仍报 missing-media | 条目名不在 `media_names`（真缺失）时 SHALL 仍产 `missing-media` 诊断，SHALL NOT 静默丢失 | 决策:D10 |

## R-10 pptx / docx 文本实体与动画属性不再泄漏

`parse_slide` 补 quick-xml `GeneralRef` 分支（实体 + 数字引用）；改 a:t 上下文门控（仅 `<a:t>` 内文本进块）；`docx_viewer` 两处同补实体还原。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-10.1 | state-machine | 实体进块文本（幻影消除） | `parse_slide` SHALL 处理 quick-xml 0.39 的 `Event::GeneralRef`（`amp` / `lt` / `gt` / `quot` / `apos` / 命名实体 + 数字引用 `&#NN;` / `&#xHH;`），使协同 deck slide29 的 `产品&团队` / `党政->金融` 保真进块文本，SHALL NOT 因 `Ok(_)` 静默丢弃而产出 `产品团队` / `党政-金融` 幻影文本 | 实测:probe;决策:D11 |
| A-10.2 | state-machine | 非 a:t 文本不进块 | `parse_slide` SHALL 只做 a:t 上下文门控——仅 `<a:t>` 内文本（含 GeneralRef 还原）参与块聚合；致远 deck slide14/15/17 `<p:timing>` 的 `<p:attrName>` 文本（`style.visibility` / `ppt_x` / `ppt_y`，slide15 实测 31+9+9 个）SHALL NOT 聚成块文本（画布下方 4 行垃圾串消除） | 实测:probe;决策:D12 |
| A-10.3 | state-machine | docx 实体保真 | `docx_viewer` 两处文本收集 SHALL 补 `GeneralRef` 还原，使 `R&amp;D` 保真为 `R&D`；其余行为 SHALL 不变 | 实测:probe;决策:D11 |

## R-11 pptx 断行标点压缩与避头尾

> 修订注记（2026-12-25 第三轮 WPS 实证）：A-11.1 的「全角标点压缩 0.5em」已被 R-14 / A-14.1 推翻——WPS 页 42 实证标点按 1em 占宽。以下锚点保留为历史记录，实施以 R-14 为准。

`charEmWidth` 对全角标点压缩 0.5em；`wrapRunsToLines` 加避头尾；泪滴形 teardrop 路径修正。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-11.1 | exact | 全角标点按半格估宽 | `charEmWidth` SHALL 对 U+3000-303F / U+FF01-FF60 / 弯引号 / … 压缩为 0.5em；信创 deck slide13 `中信银行（大信创）`（16pt、boxW=1929120、marL=143996）SHALL 一行（8em=1625600 ≤ 1785124），SHALL NOT 断成 `中信银行（大信创` + `）` 孤行 | 实测:probe;决策:D13 |
| A-11.2 | state-machine | 行头禁则 | `wrapRunsToLines` SHALL 让行头禁则字符（`）` `，` 等）悬挂到前行行尾，SHALL NOT 落在行头（协同 deck slide42 para2 `，` 不落行头） | 实测:probe;决策:D13 |
| A-11.3 | state-machine | 行尾禁则 | `wrapRunsToLines` SHALL 让行尾禁则字符（`（` 等）提前断行，SHALL NOT 落在行尾；单次回退防死循环 | 实测:probe;决策:D13 |
| A-11.4 | exact | 泪滴形 teardrop 路径 | teardrop preset 路径 SHALL 按 OOXML 定义（尖角在右上），与 `rot=8067191`（=134.45°）旋转叠加后朝向 SHALL 与 WPS 一致（协同 slide27 左上角徽章），SHALL NOT 尖角朝上居中成不规则团块 | 实测:probe;决策:D13 |

## R-12 pptx 跨 run 样式保真（italic / bold / underline）

`wrapRunsToLines` 的合并条件补齐 italic / bold / underline 相等。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-12.1 | state-machine | 合并不丢样式 | `wrapRunsToLines` 的 pushChar / pushSpace 合并条件 SHALL 补齐 italic / bold / underline 相等（原只比 sizePt + color）；「中国核工业」(普通) 与「（商密）」(italic 同号同色) 合并后 SHALL 保真斜体，bold / underline 同理 | 实测:probe;决策:D14 |

## R-13 pptx 正文页选中态与缩略图同步

正文 slide section 传 `active`，渲染 `data-slide-active` + 克制样式，与缩略图选中同步。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-13.1 | exact | 活动页有 data-slide-active + 克制样式 | 正文活动页 slide section SHALL 带 `data-slide-active`，样式 SHALL 为低强度 outline / box-shadow（用既有 token，不抢眼），SHALL NOT 用高饱和 / 大面积色块 | 决策:D15 |
| A-13.2 | state-machine | 翻页（含键盘）同步 | 翻页（含快捷键）时正文 `data-slide-active` 与右侧缩略图 is-active SHALL 同步指向同一页 | 决策:D15 |
| A-13.3 | state-machine | 非活动页无该状态 | 非活动页 slide section SHALL NOT 带 `data-slide-active` | 决策:D15 |

## R-14 pptx DOM 断行与估算一致（全角标点 1em + 避头尾悬挂 + 实测字宽 + 首行缩进容量 + pre 防二次折行）

全角标点 SHALL 按 1em 占宽（不压缩，DOM 无 `.pptx-punct` 半宽渲染）；`wrapRunsToLines` SHALL 做避头尾悬挂（行头禁则 `）` `，` `。` 挂当前行行尾、行尾禁则 `（` 断点前移）；`charEmWidth` SHALL 用 PingFang SC 实测逐字宽表（AQKK=2.8em 等）；首行正 `indent` SHALL 计入首行容量（`boxW - marL - max(0,indent)`）；预排 `<p>` SHALL 加 `white-space: pre` 不二次折行。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-14.1 | exact | 全角标点 1em（不压缩） | `charEmWidth` SHALL 对全角标点（U+3000-303F / U+FF01-FF60 / 弯引号 / …）按 1em 估宽，SHALL NOT 压缩为 0.5em；DOM SHALL NOT 存在 `.pptx-punct` 半宽渲染（WPS 页 42 客户需求框 6 行转录实证标点按 1em 占宽） | 实测:WPS 截图转录（页 42，16pt、boxW=4235032 EMU）；决策:D16 修订 |
| A-14.2 | state-machine | 避头尾悬挂 | `wrapRunsToLines` SHALL 让行头禁则字符（`）` `，` `。` 等）悬挂到当前行行尾，SHALL NOT 落在行头；行尾禁则字符（`（` 等）SHALL 断点前移，SHALL NOT 落行尾；信创页 39 `中信银行（大信创）` SHALL 为 1 行（闭区间 `）` 悬挂行尾，非半宽） | 实测:WPS 截图（页 39 一行）；决策:D16 修订 |
| A-14.3 | state-machine | WPS 行断复现 | 协同页 42 para1 SHALL 3 行（`在非信创环境财务司、人事司等司局已在司局` / `范围内使用协同办公系统（公文、审批、文档` / `等）。`）、para2 SHALL 3 行（`在本次AQKK试点建设中，致远作为核心供应商，` / `承建总局13个司局的公文处理与协同办公系统` / `建设。`）；应用价值 bullet SHALL 断 `…替代，完` / `成了局内全部应用迁移或整合` | 实测:WPS 截图逐行转录（页 42）；决策:D16 修订 |
| A-14.4 | exact | 首行正 indent 容量计入 | `layoutParagraphs` / `paraBlockHeightEmu` 与 `wrapRunsToLines` SHALL 支持首行容量 = `boxW - marL - max(0, indent)`（非圆点段），续行 = `boxW - marL`；页 26「2.把原有…」`indent=2.917cqw` SHALL 计入首行容量，SHALL NOT 因未计入致 DOM 二次折出 `库集` 孤行 | 实测:页 26 DOM probe；决策:D16 修订 |
| A-14.5 | state-machine | 预排行不二次折行 | `RenderTreeLines` 预排 `<p>` SHALL 加 `white-space: pre`（不二次折行，残余几 px 悬挂标点自然溢出而不是被浏览器折行）；`Paragraphs` 回退（表格）SHALL 保持自然 `pre-wrap`；e2e 每个 `.pptx-paragraph` SHALL 只有 1 个 line box | 实测:DOM probe（19 个 `.pptx-paragraph` 跨 2 行而 JS 算 1 行）；决策:D16 修订 |
| A-14.6 | exact | ASCII 实测字宽表 | `charEmWidth` SHALL 用 PingFang SC 实测逐字宽表（数字 / 大小写 / 常用标点，如 A .657…Q .767…W .93、AQKK=2.8em、数字 0.6 多数、1 .401、7 .547 等），SHALL NOT 用 0.62/0.52/0.56/0.35 近似分档或统一 0.5em 低估 PingFang 实际宽度 | 实测:PingFang SC 逐字标定；决策:D16 修订 |
| A-14.7 | state-machine | spAutoFit 不缩字号且形状向下长高 | `spAutoFit` SHALL NOT 走 `normAutofit` 式二分缩字（文字保持原字号）；`buildRenderNode` SHALL 在渲染口径高度（`measureParagraphsHeightEmu` = `blockHeightEmu(..., 100)`）超过原 `boxH` 时把 `node.rect.h` 长高（顶边固定、向下），`ShapeNode` SHALL 以 `node.rect` 定位 / 定高（边框 / 底色随之长高）；页 42 客户需求 / 应用价值红框 SHALL 包住全部行（WPS 6 行），SHALL NOT 把字体缩到 99.12%（`fontScalePct=99.12`）而断行少一行；`normAutofit` SHALL 仍收缩 | 实测:WPS 对齐复测（页 42 字体 99.12%、5 行 vs WPS 6 行；`shape h=1672253` > `boxH=1580813`）；决策:D16 补丁 |
| A-14.8 | state-machine | spaceBefore / spaceAfter 只在段首 / 段末行生效 | `layoutParagraphs` SHALL 把 `spaceBefore` 只挂段首行、`spaceAfter` 只挂段末行，SHALL NOT 复制到每个折行（否则 `RenderTreeLines` 每行一个 `<p>` 使段距按行重复、高度虚增，而 `paraBlockHeightEmu` 按段计一次） | 实测:WPS 对齐复测（段距按行重复致高度虚增）；决策:D16 补丁 |

## R-15 pptx 组旋转 / flip 合成（泪滴形徽章朝向）

`walk_sp_tree` 的 `Map` 合成组 `rot`（绕组框中心顺时针）与 flip；子形状 rotation = normalize(子 rot + 累计 rot)；slide27 泪滴 134.45+270→44.45° 尖角朝右。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-15.1 | exact | 组旋转合成 | `grpSp` 的 `xfrm rot` SHALL 绕组框中心顺时针合成；子形状 `rotation = normalize(xfrm.rot + 累计 rot)`；协同 slide27 泪滴形（自身 `rot=8067191`=134.45°）在组 `rot=16200000`=270° 下 SHALL 得 134.45+270=404.45→44.45°，尖角朝右（与 WPS 一致），SHALL NOT 只带自身 134.45° 朝下 | 实测:真实 deck 探针（slide27 组 xfrm rot=16200000、泪滴 rot=8067191）；决策:D17 |
| A-15.2 | exact | 子形状 center 按组旋转映射 | 子形状 center SHALL 按组旋转映射，不对称子形状位置 SHALL 正确 | 决策:D17 |
| A-15.3 | state-machine | flip 合成 | 组 flip SHALL 合成；至少无旋转 flip 组 SHALL 正确 | 决策:D17 |
| A-15.4 | state-machine | 既有 rot=0 组行为不变 | `rot=0` 的组 SHALL 保持既有行为（只平移缩放），SHALL NOT 因本要求改变 | 决策:D17 |

## R-16 pptx 斜体确定性斜切（WKWebView CJK 兜底）

斜体 run 渲染为 `skewX(-12deg)`（font-style normal，inline-block）；非斜体不受影响；（商密）等 6 处斜体在真机可辨。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-16.1 | exact | 斜体 run 渲染为斜切 | 斜体 run SHALL 渲染为 `font-style: normal` + `display:inline-block` + `transform: skewX(-12deg)`（transform 不影响布局宽度），`RenderTreeLines` 与 `Paragraphs` 两路统一 | 实测:DOM probe（6 个斜体 span 已挂 `font-style: italic`、模型 italic=true 正确，真机 WKWebView 不倾斜）；决策:D18 |
| A-16.2 | state-machine | 非斜体不受影响 | 非斜体 run SHALL 保持既有渲染（无 skewX / 无 inline-block 副作用） | 决策:D18 |
| A-16.3 | state-machine | 真机可辨 | （商密）（蓝红）（大信创）（小信创）（中信创）（最大）等 6 处斜体 SHALL 在真机 WKWebView 可辨（需真机确认） | 实测:DOM probe（6 处）；决策:D18 |

## R-17 pptx 正文页选中态可感知但不抢眼

活动页 section 带 accent 环（token-only：color-mix --app-accent 45%）+ 轻阴影；与缩略图选中 / activeIndex 同步（含快捷键翻页）；非活动页无该状态。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-17.1 | exact | 活动页 accent 环 + 轻阴影 | 活动页 slide section SHALL 带 accent 环：`outline: 0.125rem solid color-mix(in srgb, var(--app-accent) 45%, transparent)` + `outline-offset: 0.25rem`，并带轻阴影 `0 0.25rem 1rem color-mix(in srgb, var(--app-accent) 12%, transparent)`（token-only，弱于缩略图 active），SHALL NOT 用几乎不可见的 `--app-accent-soft`（10% alpha） | 实测:DOM probe（`data-slide-active` 已挂 ACTIVE=1，但 `--app-accent-soft` 10% alpha + `--shadow-card` 3.5% 黑几乎不可见）；决策:D19 |
| A-17.2 | state-machine | 与缩略图选中 / activeIndex 同步 | 翻页（含快捷键）时正文选中态与右侧缩略图 is-active / `activeIndex` SHALL 同步指向同一页 | 决策:D19 |
| A-17.3 | state-machine | 非活动页无该状态 | 非活动页 slide section SHALL NOT 带该 accent 环状态 | 决策:D19 |
