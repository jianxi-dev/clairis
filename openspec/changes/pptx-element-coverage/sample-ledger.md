# PPTX 真实样本台账 — pptx-element-coverage

> 扫描日期：2026-12-23。扫描器：`scripts/pptx-sample-ledger.py`（Python3 标准库，只读、聚合、不含文件名）。
> 方法：递归扫描 `~/Downloads/**/*.pptx`，对每个文件以 `zipfile` 只读打开，解析 `ppt/slides/slide*.xml`（prstGeom / custGeom / AlternateContent / graphicData uri / oleObj）与 `ppt/charts/chart*.xml`（图表族）；zip 条目数 >2000 的文件按后端 `MAX_ZIP_ENTRIES` 上限记为「被拒」，不计入可读。
> 复现：`python3 scripts/pptx-sample-ledger.py ~/Downloads --top 40`（输出即本文「原始输出」段）。

## 结论摘要

- **实际样本文件总数 60**（用户早前审计口径为 37，本次以磁盘实扫为准；`~/Downloads` 顶层 35 份，递归含子目录共 60 份）。
- 可读 pptx **59**；损坏 / 不可读 **0**；zip 条目 >2000 被拒 **1**（该文件正是用户提到的「条目超限」样本，属独立限制问题，不在本 change 范围）。
- 出现过的 `a:prstGeom/@prst` 令牌 **69 种**，**全部 69 种均被共享列表 `src/lib/pptxPresetGeometries.json`（148 令牌）覆盖**（大小写不敏感匹配）；**未观察到任何未覆盖令牌**。
- 高频令牌（出现次数 / 文件数）：rect 17465/57、roundRect 4769/45、ellipse 1531/40、straightConnector1 1404/24、line 1314/47、bentConnector3 437/19、chevron 237/20、triangle 230/18、snip2DiagRect 189/2、flowChartDocument 170/3、flowChartProcess 141/2、parallelogram 99/6、rightArrow 95/19、bentConnector2 90/15、downArrow 81/12、homePlate 81/13、flowChartTerminator 77/3、flowChartDecision 64/3、hexagon 53/9、snip1Rect 51/2。
- 其他元素：含 `a:custGeom` 的文件 **39**；含 `mc:AlternateContent` 的文件 **30**（全部出现在 `p:spTree` 内）；含 `p:oleObj` 的文件 **5**。
- graphicData uri：table 111 次/33 文件、diagram 29 次/9 文件、chart 4 次/2 文件、ole 16 次/5 文件。
- 图表族（`c:*Chart`）：barChart 1 文件、pieChart 1 文件（样本内图表极少，P2 子集须以合成夹具补足验证）。

## P1 高频预设几何 → 共享列表覆盖映射

共享契约：后端 `include_str!` + `OnceLock` 集合与前端 `src/lib/pptxGeom.ts` 共用 `src/lib/pptxPresetGeometries.json`（148 令牌，小写唯一）。下表为出现次数前 40 的令牌（小写）与覆盖情况。

| 令牌（小写） | 出现次数 | 文件数 | 共享列表覆盖 |
|---|---|---|---|
| rect | 17465 | 57 | 是 |
| roundrect | 4769 | 45 | 是 |
| ellipse | 1531 | 40 | 是 |
| straightconnector1 | 1404 | 24 | 是 |
| line | 1314 | 47 | 是 |
| bentconnector3 | 437 | 19 | 是 |
| chevron | 237 | 20 | 是 |
| triangle | 230 | 18 | 是 |
| snip2diagrect | 189 | 2 | 是 |
| flowchartdocument | 170 | 3 | 是 |
| flowchartprocess | 141 | 2 | 是 |
| parallelogram | 99 | 6 | 是 |
| rightarrow | 95 | 19 | 是 |
| bentconnector2 | 90 | 15 | 是 |
| downarrow | 81 | 12 | 是 |
| homeplate | 81 | 13 | 是 |
| flowchartterminator | 77 | 3 | 是 |
| flowchartdecision | 64 | 3 | 是 |
| hexagon | 53 | 9 | 是 |
| snip1rect | 51 | 2 | 是 |
| flowchartconnector | 46 | 6 | 是 |
| wedgerectcallout | 38 | 3 | 是 |
| flowchartinputoutput | 37 | 3 | 是 |
| leftbrace | 35 | 8 | 是 |
| round2diagrect | 34 | 2 | 是 |
| arc | 33 | 5 | 是 |
| can | 26 | 3 | 是 |
| horizontalscroll | 26 | 1 | 是 |
| halfframe | 24 | 1 | 是 |
| rttriangle | 24 | 6 | 是 |
| uparrow | 24 | 7 | 是 |
| notchedrightarrow | 23 | 2 | 是 |
| round2samerect | 23 | 6 | 是 |
| flowchartmagneticdrum | 22 | 3 | 是 |
| diamond | 19 | 3 | 是 |
| bentconnector4 | 17 | 6 | 是 |
| flowchartalternateprocess | 17 | 2 | 是 |
| leftrightarrow | 15 | 5 | 是 |
| trapezoid | 13 | 3 | 是 |
| teardrop | 12 | 3 | 是 |

第 41–69 位（低频，均覆盖）：flowchartmagneticdisk 11/2、rightbrace 10/3、updownarrow 10/2、corner 7/2、curveddownarrow 7/4、leftarrow 7/4、flowchartmultidocument 6/2、rightbracket 6/3、curvedconnector3 5/2、accentcallout2 4/1、stripedrightarrow 4/1、wedgeroundrectcallout 4/2、blockarc 3/1、circulararrow 3/1、curveduparrow 3/2、round1rect 3/1、donut 2/1、flowchartpreparation 2/1、frame 2/2、chord 1/1、curvedconnector2 1/1、curvedconnector4 1/1、curvedconnector5 1/1、curvedleftarrow 1/1、dodecagon 1/1、doublewave 1/1、mathequal 1/1、mathplus 1/1、plus 1/1。

**剩余未覆盖令牌：无。** 69/69 命中 148 令牌列表。注意：样本里出现的令牌大小写为 OOXML 原生驼峰（`roundRect` / `snip2DiagRect` / `flowChartDocument` 等），共享列表存小写，匹配须大小写不敏感（`pptxGeom.ts` 的 `isSupportedPresetGeometry` 已如此）。

## 原始输出（脚本 stdout）

```
# PPTX 真实样本台账（聚合，不含文件名）

- 扫描目录: /Users/mason/Downloads
- 样本文件总数: 60
- 可读 pptx: 59
- 损坏 / 不可读: 0
- zip 条目 >2000 被拒: 1
- 出现过的 prstGeom 令牌种数: 69

## a:prstGeom/@prst 频次（前 40）

| 令牌 | 出现次数 | 文件数 |
|---|---|---|
| rect | 17465 | 57 |
| roundRect | 4769 | 45 |
| ellipse | 1531 | 40 |
| straightConnector1 | 1404 | 24 |
| line | 1314 | 47 |
| bentConnector3 | 437 | 19 |
| chevron | 237 | 20 |
| triangle | 230 | 18 |
| snip2DiagRect | 189 | 2 |
| flowChartDocument | 170 | 3 |
| flowChartProcess | 141 | 2 |
| parallelogram | 99 | 6 |
| rightArrow | 95 | 19 |
| bentConnector2 | 90 | 15 |
| downArrow | 81 | 12 |
| homePlate | 81 | 13 |
| flowChartTerminator | 77 | 3 |
| flowChartDecision | 64 | 3 |
| hexagon | 53 | 9 |
| snip1Rect | 51 | 2 |
| flowChartConnector | 46 | 6 |
| wedgeRectCallout | 38 | 3 |
| flowChartInputOutput | 37 | 3 |
| leftBrace | 35 | 8 |
| round2DiagRect | 34 | 2 |
| arc | 33 | 5 |
| can | 26 | 3 |
| horizontalScroll | 26 | 1 |
| upArrow | 24 | 7 |
| rtTriangle | 24 | 6 |
| halfFrame | 24 | 1 |
| round2SameRect | 23 | 6 |
| notchedRightArrow | 23 | 2 |
| flowChartMagneticDrum | 22 | 3 |
| diamond | 19 | 3 |
| bentConnector4 | 17 | 6 |
| flowChartAlternateProcess | 17 | 2 |
| leftRightArrow | 15 | 5 |
| trapezoid | 13 | 3 |
| teardrop | 12 | 3 |

## 其他元素

- 含 a:custGeom 的文件数: 39
- 含 mc:AlternateContent 的文件数: 30
  - 其中出现在 p:spTree 内的文件数: 30
- 含 p:oleObj 的文件数: 5

## graphicData uri 种类（出现次数 / 文件数）

| 种类 | 出现次数 | 文件数 |
|---|---|---|
| chart | 4 | 2 |
| diagram | 29 | 9 |
| ole | 16 | 5 |
| table | 111 | 33 |

## 图表族（c:*Chart，文件数）

| 图表族 | 文件数 |
|---|---|
| piechart | 1 |
| barchart | 1 |
```

> 注：上表「文件数」列为原始大小写令牌按**文件**去重后的计数（每个文件对每个令牌至多计 1 次，跨该文件所有 slide 去重）。本文件「P1 映射」表已统一小写并附共享列表覆盖列，文件数与本表一致（同一扫描）。
