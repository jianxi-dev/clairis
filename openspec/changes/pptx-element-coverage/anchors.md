# 验收锚点 — pptx-element-coverage

> 本 change 由用户直接请求（本地流程，无 GitHub spec issue / 票）。锚点来源为真实样本实测（`sample-ledger.md`，2026-12-23 实扫 `~/Downloads` 60 份）与显式设计决策（design.md D1–D5）。断言含具体期望值与来源。
> R-1..R-4 对应 spec delta 的两条 ADDED Requirement（R-1/R-2/R-3 → 元素分型与覆盖；R-4 → 非演示键盘翻页）。

## R-1 诊断分型与真实样本台账（对应 spec：pptx 不支持元素分型诊断与基础元素覆盖）

诊断内联 `shapeName` 与原始 XML 标记 `tag`，kind 限定稳定 token 集并去重；前端列表显示页 / 形状 / 标记并可定位；真实样本台账落档且数字与脚本一致。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 诊断携带原始标记 + 形状名 | 打开含未支持图表族与未命中预设几何的 pptx，诊断列表每条显示「页码 · 形状名 · 原始 XML 标记 · 说明」，点击后跳到该页并定位到该形状 | 决策:D1;实测:ledger |
| A-1.2 | exact | kind 稳定 token 集与去重 | 后端 `PptxDiagnostic.kind` 仅取 12 个稳定 token（chart / smartart / ole / table / alternate-content / unknown-element / unsupported-geometry / unsupported-effect / media / missing-media / xml-error / slide-missing）；同一 `(kind, shapeId, shapeName, tag, detail)` 仅一条 | 决策:D1 |
| A-1.3 | exact | 真实样本台账落档且可复现 | `sample-ledger.md` 由 `scripts/pptx-sample-ledger.py ~/Downloads` 生成，含 60 份 / 59 可读 / 1 份 zip 条目 >2000 被拒 / 69 种 prstGeom 令牌 / custGeom 39 / AlternateContent 30 / oleObj 5 / table 33 / diagram 9 / chart 2 / ole 5；复现命令写入文件头 | 实测:ledger |
| A-1.4 | exact | 台账 69 令牌全被共享列表覆盖 | 69/69 观察到的大小写不敏感令牌命中 `src/lib/pptxPresetGeometries.json`（148 令牌），未观察到未覆盖令牌 | 实测:ledger;决策:D2 |

## R-2 高频预设几何 SVG 覆盖（对应 spec：pptx 不支持元素分型诊断与基础元素覆盖）

共享 148 令牌列表接线；命中渲染 SVG path，未命中回退 rect + `unsupported-geometry` 诊断。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 命中令牌渲染 SVG path | `a:prstGeom/@prst` 为列表内令牌（如 `roundRect` / `snip2DiagRect` / `flowChartDocument`）时以 SVG path 渲染（非回退矩形），大小写不敏感匹配 | 决策:D2;实测:ledger |
| A-2.2 | state-machine | 未命中回退 + 诊断 | 令牌不在列表内时回退矩形渲染并产出 `unsupported-geometry` 诊断（`tag = a:prstGeom`，`detail` 含原始令牌） | 决策:D2 |
| A-2.3 | exact | 高频令牌全覆盖 | 台账前 40 高频令牌（rect 17465 / roundRect 4769 / ellipse 1531 / straightConnector1 1404 / line 1314 / bentConnector3 437 / chevron 237 / triangle 230 / snip2DiagRect 189 / flowChart* / callout / brace / arc 等）全部走 SVG path | 实测:ledger;决策:D2 |

## R-3 图表 / SmartArt / OLE 基础解析与 OLE 外部打开（对应 spec：pptx 不支持元素分型诊断与基础元素覆盖）

图表 bar / line / pie（含 3D）从 `c:cache` 渲染；SmartArt 结构化文本；OLE 提取 + 外部打开（零执行）；AlternateContent 回退解析；3D / WordArt 占位。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 图表 bar / line / pie 渲染 | 图形框 `a:graphicData/@uri` 为 chart 且族为 bar / line / pie（含 bar3D / line3D / pie3D / doughnut）时，从 `c:cache` 读类别与各系列值渲染，系列色沿用 `c:ser/c:spPr` 或主题色 | 决策:D3 |
| A-3.2 | state-machine | 不支持图表族占位 + 诊断 | 族为 area / scatter / radar / bubble / stock / surface / ofPie 等未支持族时原位占位并产出 `chart` 诊断（`tag = c:chart`，`detail` 含族名） | 决策:D3 |
| A-3.3 | exact | SmartArt 结构化文本 | 图形框为 diagram（`dgm:relIds` → `ppt/diagrams/*.xml`）时按 `dgm:pt` 顺序渲染 `dgm:t` 文本列表；节点为空产出 `smartart` 诊断 | 决策:D3 |
| A-3.4 | state-machine | OLE 外部打开（零执行） | 点击 `p:oleObj` 卡片且 `embedEntry` 存在时调 `resolve_pptx_embedding` 提取后经 `open_file_external` 交系统默认应用打开；应用内不加载 / 执行对象；缺嵌入或提取失败显示原因 | 决策:D3 |
| A-3.5 | exact | AlternateContent 回退解析 | `p:spTree` 内含 `mc:AlternateContent` 时解析 Fallback（缺失时 Choice）分支形状并产出 `alternate-content` 诊断（`tag = mc:AlternateContent`） | 决策:D1;实测:ledger |
| A-3.6 | exact | 3D / WordArt 保持占位 | 形状含 3D 挤出 / 斜面 / 光照或 WordArt 艺术字效果时保持原位占位，不解析其数据 | 决策:D3 |

## R-4 非演示模式键盘翻页（对应 spec：pptx 非演示模式键盘翻页）

非演示态 ArrowRight / PageDown / ArrowLeft / PageUp / Home / End 翻页，两端夹紧；输入态 / 修饰键 / 非活动页签忽略；演示覆盖层循环不变。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | 非演示态翻页 | 非演示态按 ArrowRight / PageDown 跳下一页，ArrowLeft / PageUp 跳上一页，Home / End 跳第一页 / 最后一页 | 决策:D4 |
| A-4.2 | state-machine | 两端夹紧不循环 | 第一页按 ArrowLeft / PageUp 或最后一页按 ArrowRight / PageDown 时停在该页（不回到另一端） | 决策:D4 |
| A-4.3 | state-machine | 忽略条件 | 焦点在 input / textarea / `[contenteditable]` / CM6，或 Ctrl / Meta / Alt 按下，或当前活动页签非本 pptx 时不翻页、不 `preventDefault` | 决策:D4 |
| A-4.4 | state-machine | 演示覆盖层行为不变 | 进入演示覆盖层后 ArrowRight / PageDown / ArrowLeft / PageUp 保持既有循环语义（末页前进回第一页、首页后退到末页） | 决策:D4 |
