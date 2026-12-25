# 验收锚点 — pptx-real-device-fixes

> 本 change 由用户 2026-12-24 / 2026-12-25 真机测试反馈直接驱动（本地流程，无 GitHub spec issue / 票）。锚点来源为 Atlas 核验的源码事实（2026-12-24 / 2026-12-25）、用户真机反馈与显式设计决策（design.md D1–D9）。断言含具体期望值与来源。
> R-1..R-3 对应 2026-12-24 轮次三条 ADDED Requirement；R-4..R-8 对应 2026-12-25 轮次五条 ADDED Requirement。协同办公 slide11 OLE Visio EMF 预览为已知限制，不设锚点（见 design D9 后 Non-goal 说明）。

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
