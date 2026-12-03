/**
 * 大纲面板缩放的壳层包装（editor-surface-batch26 / 1.1）。
 *
 * 几何一律复用 `previewAnchor`：缩放走 `resizePreview`，尺寸钳制走
 * `clampPreviewSize`。这里只做一件事——把大纲面板的最小尺寸（宽 160、高 120）
 * 与默认宽度（240）固定注入，避免 `previewAnchor` 的默认钳制（260×200）
 * 把大纲面板误钳到预览窗最小值。组件侧禁止另写一套钳制/方向判定数学。
 *
 * batch27 / A.1：把手扩为右 / 下 / 右下 / 左 / 左下（e / s / se / w / sw）。
 * 西缘拖拽的左缘跟随指针、右缘锚死由 `resizePreview` 的 west 分支给出；
 * 这里额外把 x 钳进窗格左界（不越界），底边钳进窗格可用高。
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

/** 大纲面板默认宽度（未配置时的回落值；高度由内容决定，仅受 max-height 约束）。 */
export const OUTLINE_DEFAULT_W = 240;

/** 大纲面板默认高度上限（未配置时的回落值，design-system:§3 的既有 420 档）。 */
export const OUTLINE_DEFAULT_MAX_H = 420;

/** 配置值归一：非有限数或越界一律回落默认（与 Rust `validate_config` 同界）。 */
export function resolveOutlineW(raw: number | null | undefined): number {
  return raw != null && Number.isFinite(raw) && raw >= 160 && raw <= 600
    ? raw
    : OUTLINE_DEFAULT_W;
}

/** 配置值归一：非有限数或越界一律回落默认（与 Rust `validate_config` 同界）。 */
export function resolveOutlineMaxH(raw: number | null | undefined): number {
  return raw != null && Number.isFinite(raw) && raw >= 120 && raw <= 1200
    ? raw
    : OUTLINE_DEFAULT_MAX_H;
}

/** 大纲面板暴露的缩放把手：右缘 / 下缘 / 右下角 / 左缘 / 左下角。 */
export const OUTLINE_RESIZE_EDGES = ["e", "s", "se", "w", "sw"] as const;

/** 尺寸钳制：固定注入大纲面板最小尺寸（非有限值回最小、小数取整）。 */
export function clampOutlineSize(size: Size): Size {
  return clampPreviewSize(size, OUTLINE_MIN.w, OUTLINE_MIN.h);
}

/**
 * 矩形钳制：在最小尺寸基础上，把 x 钳进窗格左界、底边钳进窗格可用高。
 *
 * `pane` 为面板所在窗格的矩形（左缘 x 与可用高）；缺省（0×0）时退化为纯尺寸
 * 钳制，保持既有 `resizeOutline` 的调用契约。西缘拖拽左缘跟随指针，若指针
 * 拖过窗格左界，x 钳回窗格左缘、宽度相应收窄（右缘锚死不变）。
 */
export function clampOutlineRect(
  rect: Rect,
  pane: { left: number; height: number } = { left: 0, height: 0 },
): Rect {
  const size = clampOutlineSize({ w: rect.w, h: rect.h });
  const maxH = pane.height > 0 ? Math.max(0, pane.height) : size.h;
  const h = Math.min(size.h, maxH);
  // 窗格左界：x 不得小于 pane.left；钳后宽度同步收窄（右缘 = x + w 锚死）。
  const minX = pane.left;
  const x = Math.max(minX, rect.x);
  const w = Math.max(OUTLINE_MIN.w, Math.min(size.w, rect.x + size.w - x));
  return { x: Math.round(x), y: rect.y, w: Math.round(w), h: Math.round(h) };
}

/**
 * 缩放：固定注入大纲面板最小尺寸。
 * 被拖动的那条边跟随指针，对边锚死；任一维触底即钳到 160×120。
 * 大纲面板暴露右 / 下 / 右下 / 左 / 左下五个把手（e / s / se / w / sw）。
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

/**
 * 带窗格边界的缩放：在 `resizeOutline` 之上钳 x 不越窗格左界、底不越窗格可用高。
 * 面板为 CSS `position: absolute`，西缘拖拽写入的 x 偏移必须经此钳制。
 */
export function resizeOutlineRect(
  edge: ResizeEdge,
  start: Rect,
  dx: number,
  dy: number,
  pane: { left: number; height: number } = { left: 0, height: 0 },
): Rect {
  const rect = resizeOutline(edge, start, dx, dy);
  return clampOutlineRect(rect, pane);
}
