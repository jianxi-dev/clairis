# 验收锚点 — viewer-stream-open

> 无原型 change；锚点来源为真实文件实测（`.artifacts/perf-baseline/`，33MB docx 全量渲染 6.4s / DOM 19.3 万 / parseAsync ≈3s）与显式设计决策（design.md D1–D5）。断言含具体期望值与来源。
> R-1..R-4 对应 spec delta 的 A-21 修订（MODIFIED，条款号沿用）。

## R-1 超大 docx 流式首帧全保真（对账 #1 / #2 / #5）

33MB docx 打开首帧 ≤1.5s 且为全保真内容；完整内容 ≤8s 全部挂载；全程无 >1s 长任务；内存峰值 ≤512MB。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 33MB 首帧全保真 ≤1.5s | 打开 33MB docx（`document.xml` 45.7MB），首帧（片 0 渲染完成首帧绘制）≤1.5s，且首屏含真实样式 / 表格 / 图片 / 编号（无简化占位；改前全量管线首屏 6.4–9.8s、3s 白等） | 实测:perf-baseline;决策:D1 |
| A-1.2 | exact | 完整内容 ≤8s | 全部分片挂载完成 ≤8s（15 片 × 每片工作单元 ≈620ms + 开销预算，design D1/Risks） | 决策:D1;决策:D2 |
| A-1.3 | exact | 全程无 >1s 长任务 | 打开到完整挂载全程 `PerformanceObserver('longtask')` 无 >1s 记录（每片工作单元 ≈620ms < 1s；改前 parseAsync 3s 单条长任务） | 决策:D1;决策:D5 |
| A-1.4 | exact | 内存峰值 ≤512MB | 打开 33MB docx 全程 `performance.memory` 峰值 ≤512MB（改前负载下 493MB 已贴近；逐片释放纪律见 design D2） | 实测:perf-baseline;决策:D2 |

## R-2 分片渐现与滚动补片（对账 #3）

后续片 idle 逐片挂载；滚动到未挂载区时该处内容 ≤2s 可见；滚动到底正文完整。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 滚动到底正文完整 | 打开 33MB docx 滚动到底，正文 DOM 增长到全量（>15 万节点）内容不缺失 | 实测:perf-baseline;决策:D2 |
| A-2.2 | state-machine | 滚动补片 ≤2s | 首帧后立即滚动到未挂载中部区，该处内容 ≤2s 出现（滚动处优先跳过队列） | 决策:D2 |
| A-2.3 | state-machine | 渐现过程可见 | 首帧后 DOM 随分片挂载单调增长（≥2 次观测节点数递增），无空白死等 | 决策:D2 |

## R-3 编号跨片连续（对账 #4）

跨片自动编号列表编号连续无重启；实验结论与所选修复方案回写 design D3 台账。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 跨片编号连续 | 合成测试 docx（编号列表横跨片边界，>3MB）打开完整挂载后，跨片列表编号连续（如片 0 末项 12、片 1 首项 13），无重启 | 决策:D3 |

## R-4 降级回退与全格式定标（对账 #6 / #7）

切片失败回退全量渲染不白屏；全格式首帧台账落档（pdf / 大 pptx / 大 xlsx 实测 + 逐格式判定）。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | 首帧切片失败回退 / 后续单片失败跳过 | 切片扫描失败或首帧片（片 0）zip 组装失败时状态迁移「流式 → 全量回退」完成打开（不白屏、不拒绝），损坏文件展示既有错误态文案「无法读取文件」；后续单片（片 1+）取字节 / 组装 / 渲染失败时跳过该片并继续挂载其余片（不整页回退、失败片容器不残留） | 决策:D1 |
| A-4.2 | exact | 全格式首帧台账落档 | `.artifacts/perf-baseline/format-first-frame.md` + 原始 JSON 存在，含 pdf 应用内首帧、大 pptx / 大 xlsx 首帧实测数字与逐格式判定（≤1.5s 口径；html 维持 A-22 口径）；缺口处置（达标收档 / 追加票 / 另立 change）有结论 | 决策:D4 |
| A-4.3 | exact | 常规文件回归不变 | 常规 docx（1.6MB / 9.2MB）打开行为与首屏指标不劣于改前基线（289–500ms 量级） | 实测:perf-baseline;决策:D5 |
