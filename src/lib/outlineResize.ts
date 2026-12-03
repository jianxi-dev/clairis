/**
 * 大纲面板缩放的壳层包装（editor-surface-batch26 / 1.1）。
 *
 * 几何一律复用 `previewAnchor`：缩放走 `resizePreview`，尺寸钳制走
 * `clampPreviewSize`。这里只做一件事——把大纲面板的最小尺寸（宽 160、高 120）
 * 与默认宽度（240）固定注入，避免 `previewAnchor` 的默认钳制（260×200）
 * 把大纲面板误钳到预览窗最小值。组件侧禁止另写一套钳制/方向判定数学。
 */

import {
  clampPreviewSize,
  resizePreview,
  type Rect,
  type ResizeEdge,
  type Size,
} from "./previewAnchor";

/** 大纲面板最小尺寸（宽 160、高 120）——显式注入 previewAnchor。 */
export const OUTLINE_MIN: Size = { w: 160, h: 120 };

/** 大纲面板默认宽度（会话内；高度由内容决定，仅受 max-height 约束）。 */
export const OUTLINE_DEFAULT_W = 240;

/** 大纲面板暴露的缩放把手：右缘 / 下缘 / 右下角。 */
export const OUTLINE_RESIZE_EDGES = ["e", "s", "se"] as const;

/** 尺寸钳制：固定注入大纲面板最小尺寸（非有限值回最小、小数取整）。 */
export function clampOutlineSize(size: Size): Size {
  return clampPreviewSize(size, OUTLINE_MIN.w, OUTLINE_MIN.h);
}

/**
 * 缩放：固定注入大纲面板最小尺寸。
 * 被拖动的那条边跟随指针，对边锚死；任一维触底即钳到 160×120。
 * 大纲面板只暴露右缘 / 下缘 / 右下角三个把手（e / s / se）。
 */
export function resizeOutline(
  edge: ResizeEdge,
  start: Rect,
  dx: number,
  dy: number,
): Rect {
  const rect = resizePreview(edge, start, dx, dy, OUTLINE_MIN);
  const size = clampOutlineSize({ w: rect.w, h: rect.h });
  return { x: rect.x, y: rect.y, w: size.w, h: size.h };
}
