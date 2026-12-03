/**
 * 关爱缩放（#1606 / D7）下的坐标归一（#2043）。
 *
 * 机制：关爱界面对 chrome 容器施加 `zoom`（in-flow，如 .app-chrome）或独立
 * `scale` 属性（锚定浮层，如 .search-float / .biaoyue-outline，origin: top left）。
 * 两者都让 `getBoundingClientRect()` 返回视觉像素（本地布局 × 倍率），而内联
 * `width/height/left/top` 与 `offsetWidth/offsetHeight` 是本地像素；指针
 * `clientX/clientY` 是视觉像素。
 *
 * 拖拽链若把视觉 rect 直接写回本地、或把视觉位移直接加到本地尺寸，就会按
 * 倍率累积漂移（小档越拖越缩、大档越大）。本模块提供单向换算：视觉 → 本地。
 * 倍率为 1 时全部恒等，中档行为逐字节不变。
 */

/** 读取元素有效缩放：自身与所有祖先的 zoom / scale / transform 乘积。 */
export function effectiveZoom(el: HTMLElement): number {
  let scale = 1;
  let node: HTMLElement | null = el;
  while (node) {
    const cs = getComputedStyle(node);
    if (cs.zoom !== "normal") {
      const z = parseFloat(cs.zoom);
      if (Number.isFinite(z) && z > 0) scale *= z;
    }
    const s = cs.getPropertyValue("scale");
    if (s && s !== "none") {
      const v = parseFloat(s);
      if (Number.isFinite(v) && v > 0) scale *= v;
    }
    if (cs.transform && cs.transform !== "none") {
      const MatrixCtor = globalThis.DOMMatrixReadOnly;
      if (typeof MatrixCtor === "function") {
        const m = new MatrixCtor(cs.transform);
        const t = Math.hypot(m.a, m.b);
        if (Number.isFinite(t) && t > 0) scale *= t;
      }
    }
    node = node.parentElement;
  }
  return scale;
}

/** 视觉像素 → 本地像素。scale <= 0 或非有限时按 1 处理（恒等）。 */
export function visualToLocal(visual: number, scale: number): number {
  return scale > 0 && Number.isFinite(scale) ? visual / scale : visual;
}

/** 本地像素 → 视觉像素。 */
export function localToVisual(local: number, scale: number): number {
  return scale > 0 && Number.isFinite(scale) ? local * scale : local;
}

export interface VisualRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 把 getBoundingClientRect 的视觉包围盒换算到本地布局坐标。 */
export function visualRectToLocal(
  rect: VisualRect,
  scale: number,
): { x: number; y: number; w: number; h: number } {
  return {
    x: visualToLocal(rect.x, scale),
    y: visualToLocal(rect.y, scale),
    w: visualToLocal(rect.w, scale),
    h: visualToLocal(rect.h, scale),
  };
}
