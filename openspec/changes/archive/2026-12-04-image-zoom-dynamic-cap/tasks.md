# 任务 — image-zoom-dynamic-cap

> 代码/单测/e2e 已在分支 `fix/image-zoom-dynamic-cap-2091` 完成（commit 129f69ed）；本 change 为补建的规格闭环制品。
> 归档在合并后执行（`/opsx-archive` 并把 delta 同步进主规格）。

## 1. 实现

- [x] 1.1 `effectiveMaxScale` 纯函数与 `MAXIMIZE_SAFE_LAYOUT_PX`
  - `src/lib/imageMaximize.ts` 新增 `MAXIMIZE_SAFE_LAYOUT_PX = 12000` 与 `effectiveMaxScale(baseW, baseH, naturalWidth?, naturalHeight?)`：`min(20, max(0.2, 12000 / max(baseW, baseH)))`；基准 ≤0 退回 natural，均不可用返回 20×
  - 基准口径与 `maximizeApplyTransform` 一致（base → client → natural）
  - **数据面**: 无

- [x] 1.2 `maximizeZoom` / `refreshZoomUi` 上界改用 `effectiveMaxScale`
  - `src/editors/decorations/imageToolbar.ts`：`maximizeZoom` 上界改用 `effectiveMaxScale`；`refreshZoomUi` 的 zoomIn 禁用态与百分比读数同步同一口径
  - 滚轮/手势/± 按钮/`maximizeScaleBy` 全部经 `maximizeZoom`，自动生效
  - **数据面**: 无

## 2. 测试

- [x] 2.1 `effectiveMaxScale` 单测
  - `src/__tests__/lib/imageMaximize.test.ts`：小图/大图/竖图/0 基准/均不可用/极大图触底/边界/安全上限不变式
  - **数据面**: 无

- [x] 2.2 e2e 大图动态封顶
  - `e2e/image-zoom-cap.spec.ts`：大图（2400×1600）放大到顶时 `max(imgW,imgH) ≤ 12002`、纵横比与 natural 偏差 ≤0.5%、百分比等于按 1× 适配基准独立重算的实际上限、到顶继续滚轮尺寸/读数都不变；小图（200×150）仍可达 2000%
  - **数据面**: 无

- [x] 2.3 e2e 手势规格语义更新
  - `e2e/image-viewer-gesture-2087.spec.ts`：②③ 由「固定 20×」改为「上限倍率」，语义随 #2091 更新
  - **数据面**: 无
