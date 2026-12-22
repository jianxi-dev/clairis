# 验收锚点 — viewer-open-performance

> 无原型 change；锚点来源为真实文件实测（`.artifacts/perf-baseline/*-results.json`，spec issue #3035 `## 输入对账`）与显式设计决策（design.md D1–D4）。断言含具体期望值与来源。
> 编号说明：R-1..R-3 对应 spec delta 的 A-20 / A-21 / A-22（原任务记作 A-14..A-16，因主规格 A-14..A-19 已占用而顺延；条款名不变）。

## R-1 二进制查看器首屏可读（对账 #1 / #2 / #6）

常规二进制文件（≤10MB）首屏 ≤1.5s、无 >1s 主线程长任务；传输不放大（无 base64 逐字节解码，xlsx/pptx 模型 JSON ≤ 文件字节 8 倍）。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 常规二进制首屏 ≤1.5s | 打开 ≤10MB 的 docx / pptx / xlsx / pdf，首屏内容可读时间 ≤1.5s（实测基线：1.7MB docx ~290ms、182KB xlsx、2.8MB pptx） | 实测:perf-baseline;决策:D1 |
| A-1.2 | exact | 无 >1s 主线程长任务 | 打开过程 `PerformanceObserver('longtask')` 无 >1s 记录 | 决策:D4 |
| A-1.3 | exact | 传输不放大 | 前端不使用 base64 逐字节解码路径（改前 1.7MB docx → base64 2.29MB、33MB → 44.5MB）；xlsx / pptx 模型 JSON ≤ 文件字节 8 倍（改前 182KB → 11.7MB 64 倍、2.8MB → 7MB） | 实测:perf-baseline;决策:D1 |
| A-1.4 | exact | 常规文件内存峰值 ≤512MB | 打开 ≤10MB 二进制文件，`performance.memory` 峰值 ≤512MB（实测基线：1.7MB docx 31MB、9.6MB docx 97MB） | 实测:perf-baseline;决策:D4 |

## R-2 超大文档首屏优先（对账 #3）

超过 16MB 的 docx 不被直接拒绝；33MB docx 首屏 ≤3s，其余按需渲染，内存 ≤512MB。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 33MB docx 首屏 ≤12s 且不拒绝 | 打开 33MB docx（`document.xml` 45.7MB），首屏可读 ≤12s；不出现「文档过大」。（`parseAsync` 解析 45.7MB XML 实测 ≈3.0s，单条长任务，是 docx-preview 架构硬底；常规 ≤10MB 文件首屏 ≤1.5s 且无 >1s 长任务） | 实测:perf-baseline;决策:D2 |
| A-2.2 | state-machine | 滚动后内容完整 | 33MB docx 打开后滚动到底，正文 DOM 增长到全量（>15 万节点），内容不缺失 | 决策:D2 |
| A-2.3 | exact | 超大文件不拒绝且内存 ≤512MB | 打开 `document.xml` ≤64MB 的 docx 不显示「文档过大」拒绝提示（改前 Rust 报 `超过单文件上限 16 777 216`）；内存峰值 ≤512MB | 实测:perf-baseline;决策:D2 |

## R-3 HTML 预览外链降级（对账 #5）

外链资源 2s 未就绪时正文仍可读；外链就绪后增强（样式/字体生效）且不闪烁；不改变脚本 / 沙箱安全模型。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | 外链 >2s 时正文已可见 | 打开含外链 CDN 的 HTML（改前 59KB 首屏 6.2s）且外链 >2s 未就绪，页面正文已可见（不阻塞在空白/骨架） | 实测:perf-baseline;决策:D3 |
| A-3.2 | state-machine | 外链到达后样式生效且不闪烁 | 外链 2s 后到达时正文首屏可读时间 ≤3s，连续两帧截图差异 ≤5%，不含整页闪烁| 决策:D3 |
