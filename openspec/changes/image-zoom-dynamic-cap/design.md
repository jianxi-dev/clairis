# 设计 — image-zoom-dynamic-cap

来源：用户 2026-12-04 真机反馈（#2087 后续，#2091）。

## Context

图片查看放大层（`imageToolbar.ts`）已支持 0.2–20× 无级缩放。20× 时布局尺寸 ≈ base × 20，典型竖图可达 2.7 万 × 4 万 px，超 WebKit 单图层/纹理上限（约 16384px）。浏览器分块重栅格化后，继续捏合时块拼接顺序变化，视觉「先变宽再变高」。代码层 scale 已封顶（百分比不动、UI 不放大），属渲染器大图层伪影。

## Goals / Non-Goals

**Goals:** 消除大图高倍率下的分块重栅格化伪影；小图行为不变；上限口径单一可测。

**Non-Goals:** 改缩放下限/1× 适配/中心锚定/滚动补偿；改手势拦截；引入 GPU transform 方案；改其他查看态。

## Decisions

### D1 方案 A：按 1× 适配基准动态封顶（用户 2026-12-04 确认）

- 新增 `MAXIMIZE_SAFE_LAYOUT_PX = 12000`（留 16384 余量）。
- 新增纯函数 `effectiveMaxScale(baseW, baseH, naturalWidth?, naturalHeight?)`：返回 `min(MAXIMIZE_MAX_SCALE, max(MAXIMIZE_MIN_SCALE, SAFE / maxDim))`。
- 大图（maxDim 大）被压到安全布局对应倍率（约 800–900%）；小图（maxDim 小）仍可达 20×；极大图触底 0.2×（不低于既有下限）。

### D2 基准口径：base → client → natural 回退

- `baseW/baseH` 为 1× 适配基准（`maximizeFitBase` 对 natural 取整后的尺寸），与 `maximizeApplyTransform` 同一口径。
- 基准 ≤0（异步链失手、natural 未就绪）时退回 `naturalWidth/Height`；两者都不可用时返回 20×（不因缺基准而锁死小倍率）。
- 保证「上限倍率」与「实际布局尺寸」始终同源，避免基准漂移导致封顶失效。

### D3 UI zoomIn 禁用态与百分比同源

- `refreshZoomUi` 的 `zoomInBtn.disabled` 与百分比读数改用同一 `effectiveMaxScale` 口径。
- 避免出现「读数已封顶但按钮仍可点」或「按钮禁用但读数未到顶」的不一致。

### D4 为何不用 GPU transform

- 滚动可达性依赖布局尺寸：横向滚动（`overflow-x: auto`）与平移钳制（`clampPan`）都按布局宽高计算。若改用 GPU transform 缩放，布局尺寸不变，滚动/平移/捏合补偿全部失准，风险大。
- 故选择「压低布局倍率」而非「保留布局倍率 + GPU 缩放」。

## 风险与真机确认项

- [真机] 高倍率下继续捏合不再「先变宽再变高」（headless 不复现 WKWebView 大图层渲染）。
- [真机] 大图最大倍率显示约 800–900%（按 1× 适配基准，随窗口尺寸浮动）。
- [真机] 小图仍可 2000%。
- [基准口径] 窗口尺寸变化后 1× 适配基准重算，上限倍率随之浮动（预期行为）。

## Open Questions

- 无（方案已由用户确认）。
