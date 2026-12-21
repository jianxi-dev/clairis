# 验收锚点 — format-fidelity-b

> 无原型 change（无 `baseline/*.png`）；锚点来源为定稿方案条款（§3 / §8.2 / §8.3 / §9-2、§9-8 / §16.2–16.5）、`docs/requirements/format-fidelity-b/input-package.md` 一手 `file:line` 观察与 `design.md` 决策 D1–D12。全部 `exact` / `state-machine`，无 `perceptual` 锚点。断言含具体 token（数字 / 引号串 / `#hex` / 状态迁移关键词）。R-1…R-8 对应 `tasks.md` 任务组。

## R-1 依赖审计与夹具

依赖审计（`@excalidraw/excalidraw` 四栏 + NOTICE / 字体 / Unicode / 商标）与合成夹具 / 真实样本抽检。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | `@excalidraw/excalidraw` 依赖审计四栏非空 | 审计行数 ≥1，license / 版本 / sha256 / 运行时资源四栏均非空 | 策略 §16.3;决策 D9 |
| A-1.2 | exact | 合成夹具 `sample-fidelity.pptx` 落 `e2e/fixtures/viewers/` | 文件存在且可被 e2e 打开（16:9 页面数 ≥1） | 策略 §3;决策 D8 |
| A-1.3 | exact | 真实业务 PPTX 只读抽检份数 | ≥10（缺口记 `.artifacts/`，不入库） | 策略 §9-2;决策 D8 |

## R-2 PPTX RenderTree 与标题占位

纯数据 RenderTree 层（几何 / 样式 / 文本行 / autofit）与 `p:ph type="title"` / `ctrTitle` 标题占位修复。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | RenderTree 纯函数层存在且无 canvas 依赖 | `src/lib/pptxRenderTree.ts` 导出 `buildPptxRenderTree`；vitest 用例数 ≥1 且无 canvas | 决策 D1 |
| A-2.2 | exact | 标题取自 `<p:ph type="title">` 属性而非 `p:title` 元素 | 标题文本严格等于标题占位内容；`p:title` 元素误判数 = 0 | 一手观察:input-package;策略 §3;决策 D2 |

## R-3 PPTX 支持矩阵与占位

`PptxSlide` diagnostics；不支持项原位占位卡 + 聚合诊断；不安全 fail-closed。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | `PptxSlide` 含 diagnostics 字段 | diagnostics 数组存在且长度 ≥0（`{kind, shapeId?, detail}`） | 一手观察:input-package;决策 D3 |
| A-3.2 | exact | 不支持项占位卡可见且不静默丢失 | 打开含图表 / SmartArt / OLE 样本后占位卡节点数 ≥1；静默丢弃数 = 0 | 策略 §3;决策 D3 |
| A-3.3 | state-machine | 超限 / 不安全样本 fail-closed | 打开超限样本 → 整体失败 + 聚合告警 1 条；部分结果数 = 0 | 策略 §16.1;决策 D3 |

## R-4 PPTX 渐变 / 文本 / autofit

2 段线性渐变、CJK 断行 / 垂直对齐 / 段距行距、二分 autofit。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 2 段线性渐变按两色呈现 | 渐变填充计算样式含 2 个色标（改前首色数 = 1） | 一手观察:input-package;决策 D4 |
| A-4.2 | exact | CJK 文本严格等于原文且无溢出 | 文本 `textContent` 严格等于原文；溢出行数 = 0 | 策略 §16.2;决策 D4 |
| A-4.3 | exact | `normAutofit` 二分收缩确定性 | 同输入两次调用 fontScale 差 = 0；收缩后文本不超形状边界 | 决策 D1;决策 D4 |

## R-5 EXCALIDRAW spike 与渲染

官方 `exportToSvg` spike 决策门；选定路径渲染 42 元素对照。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | spike 产出采用 / 回退结论 + 42 元素对照 | 结论落 `.artifacts/`；对照元素数 = 42 | 策略 §9-8;决策 D5 |
| A-5.2 | exact | `isDeleted` 元素被过滤 | 渲染产物中 `isDeleted` 元素数 = 0 | 一手观察:input-package;决策 D6 |
| A-5.3 | exact | `files` 图片支持或显式占位 | `files` 图片渲染数 ≥1 或占位卡数 ≥1 | 策略 §3;决策 D6 |

## R-6 EXCALIDRAW 支持矩阵与占位

未知元素可见诊断、不静默跳过；零远程请求 / 脚本执行。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 未知元素占位卡 + 聚合告警 | 未知元素占位卡数 ≥1；告警条数 ≥1；静默跳过数 = 0 | 决策 D6 |
| A-6.2 | exact | 渲染期远程请求数 | 0（断网打开渲染正常） | 策略 §3;决策 D6 |

## R-7 SourceRef 锚点

PPTX `slide` + `shapeId`；EXCALIDRAW 元素 id + kind；对齐 `SourceRef.locator`；无路径参数。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | exact | PPTX 锚点字段 | `slide` 从 1 起；`shapeId` 等于 `p:cNvPr/@id` | 一手观察:input-package;决策 D7 |
| A-7.2 | state-machine | 同文档两次解析锚点稳定 | 两次锚点逐字段差异数 = 0 | 决策 D7 |
| A-7.3 | exact | 输出结构不含路径参数 | 路径参数字段数 = 0；Agent 工具改动数 = 0 | 策略 §5.3;决策 D7 |

## R-8 e2e / 真机

两格式四态 e2e + 状态覆盖 + 真机确认清单 + QG-6 集成 checkpoint。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-8.1 | exact | 两格式 e2e 四态覆盖 | 「打开 → 渲染 → 损坏 → 不可保存」四态缺失数 = 0 | 决策 D12 |
| A-8.2 | exact | 每个 ui 票状态覆盖态数 | ≥4（打开 / 切换 / 损坏 / 空态或关闭无残留） | 决策 D12 |
| A-8.3 | exact | QG-6 集成 checkpoint 次数 | 2（≤4 票合并后 1 次 + 5.1 完成时 1 次） | QG-6;决策 D12 |
| A-8.4 | exact | 真机确认清单落档 | `.artifacts/format-fidelity-b/` 下清单文件数 ≥1 且非空 | 策略 §8.3;决策 D12 |
