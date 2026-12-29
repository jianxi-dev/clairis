# 任务 — docx-viewport-virtualization

> 1 任务 = 1 票；票标题前缀 `[change=docx-viewport-virtualization/<任务号>]`。
> 验收锚点：`openspec/changes/docx-viewport-virtualization/anchors.md`（TBD）。
> 依赖：P1-1 需先完成；P1-2 需 P1-1 的卸载机制；P1-3 需 P1-1 + P1-2。

## P1 视口虚拟化

- [ ] P1-1 视口虚拟化核心：占位高度 + 卸载远片 + 重挂协议
- [ ] P1-2 跨片编号 counter offset（Rust manifest 预计算 → 前端 `counter-reset`）
- [ ] P1-3 大纲增量维护（结构层驱动，不逐片扫描 DOM）
- [ ] P1-4 真机探针 + 内存/长任务/首帧/补片全量验证 + 锚点修订 + 缺陷票收口
