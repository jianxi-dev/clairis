## Why

用户 2026-12-04 真机反馈（#2087 后续，#2091）：图片查看放大层在 20× 封顶后继续捏合，缩放百分比停在 2000% 不动、工具条不放大，但图像仍在变化（先变宽再变高）。

根因已定型：代码层缩放已正确封顶在 `MAXIMIZE_MAX_SCALE = 20`（百分比不动、UI 不放大 → 排除原生页面缩放）。但 20× 时图片布局尺寸 ≈ base × 20，典型竖图可达 **2.7 万 × 4 万 px**，远超 WebKit 单图层/纹理上限（约 16384px）。浏览器进入分块/重栅格化，继续捏合时块的拼接顺序变化 → 视觉「先变宽再变高」。代码已不再改尺寸，属渲染器大图层伪影，无法靠继续封顶百分比消除。

## What Changes

- **最大倍率按 1× 适配基准动态封顶**：`min(20, 12000 / max(baseW, baseH))`，且不低于 0.2×。布局最长边因此不超过 12000px（留 16384 余量），规避 WebKit 单图层上限触发的分块重栅格化伪影。
- **纯函数承载**：新增 `effectiveMaxScale(baseW, baseH, naturalWidth?, naturalHeight?)`（`src/lib/imageMaximize.ts`），只做算术、不触碰 DOM，便于单测覆盖几何分支。
- **基准口径**：`baseW/baseH` 为 1× 适配基准（`maximizeFitBase` 对 natural 取整后的尺寸）；基准 ≤0（异步链失手、natural 未就绪）时退回 `naturalWidth/Height`；两者都不可用时返回 20×（不因缺基准而锁死小倍率）。
- **消费点同源**：`maximizeZoom` 上界改用 `effectiveMaxScale`（基准口径与 `maximizeApplyTransform` 一致：base → client → natural）；`refreshZoomUi` 的 zoomIn 禁用态与百分比读数同步同一口径。滚轮/手势/± 按钮/`maximizeScaleBy` 全部经 `maximizeZoom`，自动生效。
- **小图行为不变**：小图（`12000 / maxDim > 20`）仍可达 20×；缩放下限、1× 适配、#1982 中心锚定、#2070 滚动补偿、#2087 natural 纵横比与手势全局拦截均未改动。

## Capabilities

### New Capabilities

- 无新增能力域。

### Modified Capabilities

- `reading`：无级缩放与横向滚动（最大倍率按 1× 适配基准动态封顶，规避大图层伪影；小图仍 20×）。

## Impact

- 前端：`src/lib/imageMaximize.ts`（新增 `MAXIMIZE_SAFE_LAYOUT_PX` 与 `effectiveMaxScale`）；`src/editors/decorations/imageToolbar.ts`（`maximizeZoom` / `refreshZoomUi` 上界改用 `effectiveMaxScale`）。
- 测试：`src/__tests__/lib/imageMaximize.test.ts`（`effectiveMaxScale` 单测）；`e2e/image-zoom-cap.spec.ts`（新增大图动态封顶断言）；`e2e/image-viewer-gesture-2087.spec.ts`（②③ 由「固定 20×」改为「上限倍率」）。
- 无新增外部依赖；无数据库迁移；不涉及配置字段/主题/图标/菜单/轮盘/开关（无数据面表）。
