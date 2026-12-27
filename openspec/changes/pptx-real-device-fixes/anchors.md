# 验收锚点 — pptx-real-device-fixes

> 本 change 由用户 2026-12-24 / 2026-12-25（含第二轮、第三轮复测）真机测试反馈直接驱动（本地流程，无 GitHub spec issue / 票）。锚点来源为 Atlas 核验的源码事实（2026-12-24 / 2026-12-25）、用户真机反馈与显式设计决策（design.md D1–D19）。断言含具体期望值与来源。
> R-1..R-3 对应 2026-12-24 轮次三条 ADDED Requirement；R-4..R-8 对应 2026-12-25 第一轮五条 ADDED Requirement；R-9..R-13 对应 2026-12-25 第二轮五条 ADDED Requirement；R-14..R-17 对应 2026-12-25 第三轮复测四条 ADDED Requirement；R-18..R-21 对应 2026-12-26 第四轮真机反馈四条（几何/连接符、SmartArt 预渲染、EMF+duotone、a:br/表格）；R-22 对应 2026-12-26 第五轮复测修正（连接符原始 adj / marker / dash、EMF POLYPOLYGON16、duotone 线性 shade）；R-23 对应 2026-12-26 正文页点击选中态需求对账后实施；R-24 对应 2026-12-27 三角 adj 方向与缩略图页码居左；R-25 对应 2026-12-27 选中视觉方案 A（强浮起三层影+上浮）；R-26 对应 2026-12-27 选中光晕精修（对称环绕+圆角+留白，替代 A 的偏移/上浮）；R-27 对应 2026-12-27 选中光晕随主题变化（暗色可见）；R-28 对应 2026-12-27 放大改为布局宽度缩放（替代 CSS zoom，防文字越界/重叠）；R-29 对应 2026-12-27 选中光晕再明显一档（12%/40% 与暗色 26%/68%）。协同办公 slide11 OLE Visio EMF 预览为已知限制，不设锚点（见 design D9 后 Non-goal 说明）。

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


## R-18 pptx 预设几何调整值（avLst）与连接符走位（D20/D21）

`PptxShape.adjust` 透出 `prstGeom/avLst` 原始 val；箭头 / 梯形 / 角 / 人字形 / 大括号按 OOXML guide 公式（相对短边 `ss=min(w,h)`，adj 钳制）；`straightConnector1`/`line` 只画对角直线，肘形仅用于 `bentConnector2..5` / `curvedConnector2..5` 并按 adj1/adj2/adj3 折点；箭头 marker 约 3×线宽。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-18.1 | exact | 后端透出 avLst | `PptxShape` SHALL 含可选的 `adjust: Record<string, number>`（serde camelCase），由 `spPr/prstGeom/avLst/gd[@name,@fmla="val N"]` 解析（含 `cxnSp` 与 SmartArt `dsp:sp`）；缺省不输出 | 实测:模型 /tmp/kb_model.json（页 6 trapezoid adj=110714、页 10 corner adj1=16120/adj2=16110、页 30 rightArrow adj1=60000、页 59 upArrow adj2=102565、页 52 bentConnector4 adj1/adj2）；决策:D20 |
| A-18.2 | exact | 箭头调整值生效 | `upArrow/downArrow/leftArrow/rightArrow/leftRightArrow/upDownArrow` 的 `presetGeometrySvgPath` SHALL 按 `maxAdj=100000*轴长/ss` 钳制 `adj1/adj2`，头长 = `ss*adj2/100000`、杆宽 = `轴长*adj1/200000`；页 59 upArrow 14.2×397pt adj2=102565 → 头长约 14.56pt（SHALL NOT 35% 头长 117pt） | 实测:DOM path（e2e pptx-round4）+真实模型截图；决策:D20 |
| A-18.3 | exact | 梯形/chevron/角用 ss | `trapezoid`：`a=clamp(adj,0,50000*w/ss)`、`x2=ss*a/100000`（937×47 adj=110714 → 52.0pt）；`chevron`：`x1=ss*clamp(adj,0,100000)/100000`（168×35 缺省 → 17.5pt）；`corner`：`x1=ss*a2/100000`、`y1=h-ss*a1/100000`（97×182 adj1=16120/adj2=16110 → x1≈15.63pt、y1≈166.36pt） | 实测:单元测试 + e2e（trapezoid 661404.33 EMU / chevron 222250 / corner x1≈198550 y1≈2112950）；决策:D20 |
| A-18.4 | exact | 直线连接符不肘形化 | `line` / `straightConnector1` SHALL 渲染为 `(0,0)→(w,h)` 单段直线（flipH/flipV 经 fx/fy 反射）；SHALL NOT 被归入肘形分支；页 49 直接箭头连接符 90–97 须为斜线扇形 | 实测:真实模型页 49 截图（紫色斜线扇）+ e2e straightConnector1 单段断言；决策:D21 |
| A-18.5 | exact | 肘形连接符按 adj 折点 | `bentConnector2`: (0,0)→(w,0)→(w,h)；`bentConnector3`: x1=w*clamp(adj1/100000,0,1)；`bentConnector4`: x1=w*adj1/100000、y1=h*adj2/100000；`bentConnector5`: x1,y1,x2；支持 flipH/flipV 与 rot | 实测:DOM path 断言（e2e bentConnector4 adj1=17720/adj2=454423 → 折点 x≈173406 EMU、y=523875 EMU 钳到 1.0）+ 真实模型页 52 截图；决策:D21 |
| A-18.6 | exact | 箭头 marker 尺寸 | 连接符箭头 marker SHALL 为 `markerWidth="3.2" markerHeight="3.2"`（约 3×线宽，refX=9），SHALL NOT 5×（15pt 色块） | 实测:e2e marker 属性 + 页 49/52 截图；决策:D21 |

## R-19 pptx SmartArt 预渲染 drawing 形状（D22）

存在 `diagramDrawing` 关系时解析 `ppt/diagrams/drawingN.xml` 的 `dsp:sp` 为具体形状替换 diagram 兜底（梯形漏斗 / 圆形卡片+箭头 / 人字形）；`txXfrm` 拆出独立正立文本形状；无 drawing 时保留原 diagram 兜底。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-19.1 | exact | 读取 drawing 替换兜底 | slide rels 中 `…/diagramDrawing` 目标在 `parts.diagrams` 时，SHALL 解析 `dsp:drawing/dsp:spTree/dsp:sp` 为 concrete `PptxShape`（kind shape）替换 `kind:"diagram"` 兜底节点；无 drawing 关系时 SHALL 保留 diagram 兜底 | 实测:模型（kb 页 6/30/49 形状数 46/26/79，无 kind diagram）+ Rust 单测 smartart_drawing_*；决策:D22 |
| A-19.2 | exact | dsp 几何/文本/变换 | `dsp:sp` 的 `spPr/xfrm`（局部坐标按 graphicFrame 归一化 + 缩放 + 旋转）、`prstGeom`（含 avLst→adjust）、fill/ln/style、txBody 段落/字号/颜色 SHALL 正确解析；slide6 9 梯形（rot=180、adj=110714、fill #308FF0、白字13pt）、slide30 4 roundRect(adj10000)+3 rightArrow(60000/50000)、slide49 6 chevron(#0070C0/白字19pt) | 实测:模型 + 截图对照 WPS（页 6 漏斗/页 30 卡片/页 49 顶部 chevron）；决策:D22 |
| A-19.3 | exact | txXfrm 文本形状 | `dsp:sp` 含 `txXfrm` 时主几何形状 SHALL `paragraphs=[]`，另产出独立文本形状（rect/无填充描边，rect=txXfrm 经形状局部 xfrm 变换，rotation=shape_rot+tx_rot；slide6 180+(-180)=0 文字正立；slide49 文本框宽 1696400 EMU）；段落为空则跳过 | 实测:Rust 单测 smartart_tx_xfrm_*（含 90° 旋转符号）+ 模型（页 6 9 个 text shape rot=0）；决策:D22 |

## R-20 pptx EMF 图片与 duotone 着色（D23）

`ppt/media/*.emf` 纳入图片媒体并经 EMF→SVG 转换缓存；`a:duotone` 两色解析并通过内联 SVG 滤镜（saturate 0 + feComponentTransfer）着色；页 57 绿色块箭头可见且无 missing-media 占位。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-20.1 | exact | EMF 纳入并可解析 | `is_media_image` SHALL 接受 `emf`；`resolve_pptx_image` 对 `.emf` 读取字节经 `emf_to_svg` 写缓存 `{key}.svg` 返回路径；转换失败返回中文 Validation 错误；解析期 `media_names` 含 emf，不产生 missing-media | 实测:模型 kb 页 57 diagnostics=0、placeholders=0、13 image 中 11 张 EMF；Rust 单测 emf_image_entry_is_converted_to_svg；决策:D23 |
| A-20.2 | exact | EMF GDI 语义 | EMF 转换 SHALL 按真实句柄（ihBrush/ihPen/ihFont）存取对象、按 ihBrush/ihPen 解析 LOGBRUSH/EXTLOGPEN 字段、填充用 brush 颜色、描边宽度用 pen width × xform 缩放（不再强制 1.0）；stock object 用独立合成键；畸形输入返回 Err | 实测:真实 image221..226.emf 转出 SVG 含 fill #4472C4/#4672C4、stroke #2F528F 等且 stroke-width 0.25/0.50/0.88（非全 1.00）；Rust 单测 explicit_brush_handle_drives_fill / explicit_pen_handle_drives_stroke_width / stock_objects_still_selectable / createpen_handle_sets_width_and_color；决策:D23 |
| A-20.3 | exact | duotone 解析与渲染 | `parse_pic_shape` 解析 `blip/a:duotone` 两端颜色（含 schemeClr + shade/satMod 等，output #RRGGBB）→ `PptxShape.duotone`；前端有 duotone 的图片 SHALL 渲染为内联 `<svg>`：`feColorMatrix type="saturate" values="0"` + `feComponentTransfer` 三通道 `feFunc* type="table"`（暗端→亮端），无 duotone 仍为 `<img>` | 实测:模型 slide57 duotone=[#3D2871,#FFFFFF]×2 + [#004E36,#FFFFFF]×9，slide60/61 #06407B、slide66 #4A4A4A、slide68 #686767；Rust 单测 pic_duotone_resolves_scheme_and_prst_colors/color_mods_shade_and_sat_mod；TS/e2e duotone 滤镜断言；决策:D23 |
| A-20.4 | state-machine | 页 57 箭头可见 | 信创页 57 的 11 张 EMF 块箭头 SHALL 以 duotone 色实心可见（蓝底源经绿/紫 duotone 映射），无「媒体 · 暂不支持」chip；OLE Visio 卡片维持已知限制 | 实测:真实模型 + 转换 SVG 注入截图（11 svg 图片、0 placeholder、箭头实心绿/青色）；决策:D23 |

## R-21 pptx `<a:br/>` 硬换行与表格单元格段距（D24）

`<a:br/>` 在 block 与 shape 文本均归一一致且渲染为硬换行（不再页下倾倒多余文字）；表格单元格忽略首段 spaceBefore / 末段 spaceAfter，行高不虚增，页 17 表格 11 行全部落在画布内。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-21.1 | exact | block 与 shape 文本一致 | `parse_slide` SHALL 在 `<a:br/>`（Start/Empty）向段落追加分隔，使 `blocks` 与形状段落折叠文本一致；页 30 `2）人员密级 3）人员密级可访问的文件密级范围` 不再作为 uncovered 块在页面下方渲染 | 实测:模型 kb 页 30 blocks=[]、DOM `.pptx-block`=0；Rust 单测 slide_br_matches_shape_paragraph_text；决策:D24 |
| A-21.2 | exact | 硬换行渲染 | 段落 run 内 `\n`（来自 `<a:br/>`）SHALL 在文本布局/渲染中强制断行：页 30 首列 `2）人员密级` 与 `3）人员密级可访问…` 分两行；`RenderTreeLines` 输出两个行盒/段落 | 实测:模型页 30 截图首列分行；TS 单测（pptxRenderTree）+ e2e 2 个 .pptx-paragraph；决策:D24 |
| A-21.3 | exact | 表格单元格首末段距裁剪 | `TableShape` 渲染单元格 SHALL 清除首段 `spaceBefore` 与末段 `spaceAfter`（不改模型共享对象）；协同 deck slide17 表格 11 行全部显示（DOM table bottom ≤ canvas bottom；行高 [16,51,51,51,65,33,51,51,33,16,16]px） | 实测:DOM（frame/tbl 435px=rowSum，canvas bottom 677 > tbl bottom 639；修复前 498px 截断）；e2e/单测；决策:D24 |
| A-21.4 | state-machine | 无表格内容截断 | 无 autofit 溢出不参与：单元格自然高度 ≤ 画布剩余空间，最后一行（客户端 / X 台）完整可见（与 WPS 表格截图一致） | 实测:真实模型截图 tj17 全 11 行可见；决策:D24 |


## R-22 pptx 第五轮复测修正（连接符原始 adj / marker / 虚线 / EMF 图标 / duotone shade）

连接符 `adj` 接受原始值（>100000 与负数）；箭头 marker 采用用户单位并按 `max(3.2×线宽, 7.5pt)` 设最小尺寸；`a:prstDash` 虚线渲染；EMF `POLYPOLYGON16/POLYPOLYLINE16` 补 `rclBounds+cPoints` 还原电脑图标；duotone 端点 `shade` 用线性光 `×(1-val/100000)`。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-22.1 | exact | 连接符 adj 不钳制 | `LineNode` 的 `bentConnector2..5` 折点 SHALL 使用原始 `adj/100000`（允许 >1 与负数，仅防非有限与极端量级）；slide52 `bentConnector3 adj1=1800000/6830142` → 18pt/68.3pt 横段与 x≈311 竖段、`bentConnector4 adj2=454423` → y1=4.544h 绕行 x≈195、`bentConnector4 adj1=-47940` → x≈310 折点；箭头 marker SHALL `markerUnits="userSpaceOnUse"` 且 `markerWidth/Height = max(sw*3.2, 95250)`（0.75pt 线 7.5pt、3pt 线 9.6pt） | 实测:真实模型截图页 52 与 WPS 对齐（公文交换左箭头、长绕行、督办/三级箭头）；e2e pptx-round4-bent4 + 单测；决策:D21 | 
| A-22.2 | exact | 虚线线型 | `PptxShape.dash`（`a:ln/a:prstDash/@val`，solid→None）；CSS 边框形状 SHALL `borderStyle`（dot/sysDot→dotted，其余→dashed）；SVG path/line SHALL `strokeDasharray`（按线宽倍数：sysDash [3,1]、dot [1,1] 等）；slide52 矩形13/圆角矩形110 sysDash 渲染为虚线外框 | 实测:模型 dash=['14':sysDash,'21':sysDash] + 截图页 52 虚线框与 WPS 一致；TS 单测与 inspect；决策:D21 | 
| A-22.3 | exact | EMF POLYPOLYGON16 解析 | `emf.rs` 的 91 POLYPOLYGON16 与 90 POLYPOLYLINE16 SHALL 按 MS-EMF：跳 16 字节 rclBounds、读 cPolygons/cPoints、读 counts[cPolygons]、按 count 读 POINTL16（sum(counts) ≤ cPoints）；image221 转出 30 polygon + 3 polyline、坐标 0..64×0..52、仅 #4672C4/#FFFFFF/#C8C8C8（显示器+支架+键盘，不再出现白三角垃圾多边形） | 实测:`/tmp/emf_svg/image221.svg`（viewBox 2.25 2.00 61.50 49.25）；截图页 57 两台紫色显示器；Rust 单测；决策:D23 | 
| A-22.4 | exact | duotone shade 线性光 | `a:duotone` 端点颜色的 `shade val` SHALL 按线性光乘 `(1 - val/100000)`（仅 duotone 路径，不动通用 `apply_color_mods`）：accent6 #00AE79 → #00855B（WPS 目标 #00855C），accent2 #906DE5 → #6642C0，第二色 white #FFFFFF；前端 sRGB 表滤镜后渲染约 #6EBAA2（WPS 采样 #6CBC9C） | 实测:模型 slide57 duotone=[#6642C0,#FFFFFF]×2+[#00855B,#FFFFFF]×9；截图页 57 绿箭头颜色对齐 WPS；Rust 单测更新；决策:D23 | 
| A-22.5 | state-machine | 其余回归 | 通用 shape 颜色 `shade`（slide10 lnRef 80000 / slide52 lnRef 50000）SHALL 保持既有行为；EMF 222..226 转换正常；既有 e2e/单测通过 | 实测:cargo 1368 passed；vitest 4252 passed；e2e round4 4/4 + 回归 10/10 + 全文件 24/4 基线；决策:D23 | 


## R-23 pptx 正文页点击选中 + 缩略图联动 + 画布阴影选中态（D26）

正文任意页点击即选中（不滚动正文）；缩略图高亮同步并滚入缩略图栏可见区（已可见不跳）；无 scroll-spy；选中视觉为画布中性柔影 + 主题 accent 色晕，无 outline/线框、页码不参与；缩略图选中样式不变。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-23.1 | exact | 正文点击选中且不滚正文 | 点击任意结构化/文本回退 slide section SHALL 更新 activeIndex / presentIndex（工具条「第 x / N 页」、`data-slide-active`、`.pptx-slide-active`），SHALL NOT 触发正文 scrollIntoView（`pendingScrollRef=null`）；点击媒体/OLE 按钮仍执行原动作并冒泡选中该页；正文滚动 SHALL NOT 改变选中（无 scroll-spy） | 实测:DOM/Playwright（3 页夹具点击第 2 页：toolbar 第 2 / 3 页、active index=1、正文 scroll 0→0、scrollIntoView 未调用）；单测 + e2e；决策:D26 |
| A-23.2 | exact | 缩略图联动与 rail 自动滚入视野 | 选中页变更 SHALL 同步缩略图 `.is-active` / `aria-current="true"`；缩略图 rail（`.pptx-thumbnails`）SHALL 仅在选中缩略图不可见时调整自身 scrollTop 使其以 nearest 语义可见（已可见时不动），SHALL NOT 滚动外层页面；缩略图点击仍走 goToSlide 滚正文到该页 | 实测:12 页 rail 探针（选第 11 页 scrollTop=611、thumb 落入可见区；点已可见第 10 张 scrollTop 保持 611）；单测 + e2e；决策:D26 |
| A-23.3 | exact | 选中视觉=画布阴影（无框/不含页码） | `.pptx-slide-active` section SHALL `outline:none` 且无 box-shadow/背景；选中效果 SHALL 只落在 `.pptx-slide-active .pptx-slide-canvas`：`box-shadow: 0 0.375rem 1.25rem color-mix(in srgb, var(--app-text) 14%, transparent), 0 0.5rem 1.75rem color-mix(in srgb, var(--app-accent) 28%, transparent)`（token-only，过渡 160ms）；`.pptx-slide-number` SHALL 保持普通样式（无 outline/shadow）；未选中画布保持基础单层阴影；缩略图 `.is-active` 样式不变 | 实测:DOM computed（section outline none/boxShadow none；canvas 双层 color(srgb…) 14%/28%；number outline none/shadow none；未选中 base 12%）；截图 /tmp/shots6/selection.png；单测 + e2e；决策:D26 |
| A-23.4 | state-machine | 初始与既有导航 | 初始第 1 页选中；键盘翻页/上一页/下一页/缩略图点击/演示模式行为不变；文本回退页可点击选中（仅状态、无阴影） | 实测:既有单测/ e2e 全绿；决策:D26 |


## R-24 pptx 三角 adj 顶点位置 + 缩略图页码居左

`triangle` 预设按 `adj`（默认 50000）决定顶点 X：`apexX = w*clamp(adj,0,100000)/100000`，默认保持等腰朝上，`adj=100000` 为右下直角/右上尖角直角三角（页 10 与 WPS 一致）；缩略图页码渲染在缩略图左侧（数字在前、画布在后，顶左对齐），缩略图选中样式不变。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-24.1 | exact | triangle 顶点按 adj 偏移 | `presetGeometrySvgPath("triangle", w, h, {adj})` SHALL 输出顶点 `(w*clamp(adj,0,100000)/100000, 0)` + `(w,h)` + `(0,h)`；缺省 50000 输出与旧等腰 `TRI_UP` 完全一致；`adj=100000` 为顶点在右上角的直角三角（页 10 核高基/去IOE/芯片半导体/全面信创均 adj=100000，与 WPS 方向/位置一致）；`isoscelestriangle`/`flowchartextract` 不受 adj 影响 | 实测:模型 slide10 4 个 triangle adj=100000；截图 /tmp/shots7/kb10.png 与 WPS 对照；单测 pptxGeom 33 passed；决策:D20 补 |
| A-24.2 | exact | 缩略图页码居左 | 缩略图按钮内 `.pptx-thumbnail-index` SHALL 渲染在 `.pptx-thumbnail-canvas` 之前（flex 行，页码在图左侧顶左对齐，text-align center，padding-top .1rem）；`.pptx-thumbnail.is-active` 边框/底色与激活页码 accent 规则保持不变 | 实测:截图 /tmp/shots7/thumbs.png（1..6 页码均在缩略图左侧）；PptxViewer 78 单测 + e2e round4 8/8；决策:D27 |


## R-25 pptx 选中视觉方案 A（用户选定：强浮起影）

选中画布三层阴影（近景中性 18% 0.25rem/0.5rem + 远景中性 14% 1rem/2rem + 主题 accent 40% 0 0 2.25rem）+ 上浮 `translateY(-0.125rem)`（2px），过渡 160ms box-shadow+transform；不淡化其他页、页码朴素、无标记/线框、缩略图不变。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-25.1 | exact | 方案 A 三层阴影 + 上浮 | `.pptx-slide-active .pptx-slide-canvas` SHALL `box-shadow: 0 0.25rem 0.5rem color-mix(in srgb, var(--app-text) 18%, transparent), 0 1rem 2rem color-mix(in srgb, var(--app-text) 14%, transparent), 0 0 2.25rem color-mix(in srgb, var(--app-accent) 40%, transparent)` + `transform: translateY(-0.125rem)` + `transition: box-shadow 160ms ease, transform 160ms ease`；基础 `.pptx-slide-canvas` 过渡含 transform 使取消选中回弹；section 仍 `outline:none` 无阴影；未选中页不淡化、页码不变、缩略图不变 | 实测:DOM computed（三层 color(srgb…) 0.18/0.14/0.4 + transform matrix(1,0,0,1,0,-2)；section outline none；number box-shadow none）；PptxViewer 79 passed；e2e round4 8/8（含 3 层阴影/translateY/-2px/未选中 none）；截图 /tmp/shots8/selA.png；决策:D28 |


## R-26 pptx 选中视觉精修（对称环绕光晕 + 四角圆角 + 容器留白）

选中画布改为两层零偏移对称光晕（中性 9% 0 0 0.375rem + 主题 accent 26% 0 0 1.125rem），四角 `--viewer-radius-lg`（12px），无 transform/上浮；滚动容器四边对称留白 1rem（底 1.25rem）使光晕不被裁剪；其他页基础阴影/6px 圆角不动、页码/缩略图不变。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-26.1 | exact | 对称光晕（无偏移/上浮） | `.pptx-slide-active .pptx-slide-canvas` SHALL `box-shadow: 0 0 0.375rem color-mix(in srgb, var(--app-text) 9%, transparent), 0 0 1.125rem color-mix(in srgb, var(--app-accent) 26%, transparent)`（两层 x/y 偏移 0；SHALL NOT 含 y 偏移/translateY）；`transform: none`；基础画布过渡回 `box-shadow 160ms ease` | 实测:DOM computed `color(srgb .141 .149 .169 / .09) 0px 0px 6px, color(srgb .388 .4 .945 / .26) 0px 0px 18px`、transform none；PptxViewer 79 passed；e2e round4 8/8；决策:D29 |
| A-26.2 | exact | 四角圆角 + 环绕不被裁 | 选中画布 `border-radius: var(--viewer-radius-lg)`（12px，光晕随之圆角）；`.pptx-slides` 四边对称 padding `1rem 1rem 1.25rem 1rem` 替代旧右/底单侧 padding，使光晕在上下左右均完整围绕页面不裁边；未选中页保留基础单层阴影与 6px 圆角，页码朴素、缩略图不变 | 实测:computed radius 12px、shell padding 16px 16px 20px；截图 /tmp/shots9/selB.png 四边光晕对称可见；e2e round4 8/8；决策:D29 |


## R-27 pptx 选中光晕随主题变化（暗色可见）

选中光晕抽为 `--viewer-selected-shadow` token：`:root` 亮/暖沿用中性 9% 6px + accent 26% 18px（变量随 `.warm` 解析）；`.dark` 覆盖为浅色内晕 22% 0 0 6px + accent 58% 0 0 22px，使黑底上选中页可见但不抢眼；`.warm` 继承 root 自动用暖色 accent/text。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-27.1 | exact | 选中光晕 token 化+暗色覆盖 | `:root` SHALL 定义 `--viewer-selected-shadow: 0 0 0.375rem color-mix(in srgb, var(--app-text) 9%, transparent), 0 0 1.125rem color-mix(in srgb, var(--app-accent) 26%, transparent)`；`.dark, [data-media-theme="dark"]` SHALL 覆盖为 `0 0 0.375rem ... var(--app-text) 22% ... , 0 0 1.375rem ... var(--app-accent) 58%`；`.pptx-slide-active .pptx-slide-canvas` SHALL `box-shadow: var(--viewer-selected-shadow)`（圆角/过渡/无位移不变）；`.warm` 沿用 :root 变量解析 | 实测:亮色 computed `0px 0px 6px`(0.09)+`18px`(0.26)；暗色 computed `0.22 0px 0px 6px` + `0.58 0px 0px 22px`（浅色内晕 #d8dade 22% + accent #818cf8 58%）；暗色截图 /tmp/shots11/dark.png 选中页光晕清晰；PptxViewer 79 passed；e2e round4 8/8（含暗色）；决策:D30 |


## R-28 pptx 缩放改为布局宽度缩放（替代 CSS zoom）

缩放倍率不再用 CSS `zoom`；改为 `.pptx-slides-inner` 宽度 `zoom*100%`（`.pptx-slides` 保持滚动容器）。画布内 `%` 定位 + `cqw` 字号随宽度等比，JS 预折行 EMU 不随缩放变化 → 行数不变、文字与框同比例缩放、无越界无重叠、文字清晰；`.pptx-slide-canvas` 基准字号 `1.8605cqw` 使图表等 em 子元素同步；缩略图/演示不受影响。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-28.1 | exact | 布局宽度缩放结构 | `.pptx-slides` SHALL NOT 设 CSS `zoom`（计算 zoom=1），保留 `ref={attachContainer}` 与 scroll/padding；新增 `.pptx-slides-inner`（flex column + gap 1.25rem + width 100% + transition width 120ms）内联 `width: ${zoom*100}%` 包裹 slides；`.pptx-slide-canvas` 基准 `font-size: 1.8605cqw` | 实测:DOM（110% → inner style width 110%；50%/200%/重置）；PptxViewer 81 passed；e2e zoom 4/4；决策:D31 |
| A-28.2 | exact | 缩放等比且不越界 | 50%/100%/150%/200%/300% 时画布宽度与字号 SHALL 与倍率等比（比值恒定）；段落行数 SHALL 与 100% 完全一致（无二次折行）；每段 right/bottom SHALL ≤ 形状框/画布；段落间 SHALL NOT 重叠；≥150% 时 `.pptx-slides` 可横向滚动；≤50% 仍内含于形状；重置 100% 还原 | 实测:真实模型页 30/52：画布 330/660/966/1415px（50/100/150/200%），22 段行数四档一致、无文本越界；e2e `pptx-zoom.spec.ts` 4/4；截图 /tmp/shots12/kb-z1.5.png（等比清晰可横滚）；决策:D31 |
| A-28.3 | state-machine | 缩放记忆/快捷键不变 | 工具栏 ±/点击 100%/⌘±/Ctrl-wheeling/pinch/缩放记忆 SHALL 保持既有行为与档位（0.5–3×，步进 1.1）；演示浮层与缩略图 SHALL NOT 受宽度缩放影响 | 实测:既有 ViewerZoom 单测/ e2e 通过；format-readonly 24 passed/4 基线；决策:D31 |


## R-29 pptx 选中光晕再明显一档（保持对称零偏移）

`--viewer-selected-shadow` 微调更明显但不抢眼：亮/暖 中性 12% 6px + accent 40% 20px；暗色 浅色 26% 6px + accent 68% 24px；结构/零偏移/圆角/页面其他不变。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-29.1 | exact | 选中光晕加强档 | `:root --viewer-selected-shadow` SHALL 为 `0 0 0.375rem color-mix(in srgb, var(--app-text) 12%, transparent), 0 0 1.25rem color-mix(in srgb, var(--app-accent) 40%, transparent)`；`.dark` SHALL 为 `0 0 0.375rem color-mix(in srgb, var(--app-text) 26%, transparent), 0 0 1.5rem color-mix(in srgb, var(--app-accent) 68%, transparent)`；两层仍零偏移/无 translateY/12px 圆角；未选中页/页码/缩略图不变 | 实测:亮色 computed `0px 0px 6px`(0.12)+`20px`(0.4)、暗色 `6px`(0.26)+`24px`(0.68)；截图 /tmp/shots13/light.png / dark.png 选中页光晕一圈可辨；PptxViewer 81 passed；e2e round4 8/8；决策:D32 |
