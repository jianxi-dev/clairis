/**
 * 只读查看器缩放状态的内存记忆（按页签 id 会话级保存）。
 *
 * - 切换页签 / 文件后回来仍保持缩放大小；
 * - 关闭页签或重启应用后清空，重新打开文件回到 100%；
 * - 不落盘，符合「未重启或重新打开文件需要保持」。
 */
const viewerZoomMemory = new Map<string, number>();
const drawioScaleMemory = new Map<string, number>();
const sorterZoomMemory = new Map<string, number>();

export function getViewerZoomMemory(key?: string | null): number | undefined {
  if (!key) return undefined;
  return viewerZoomMemory.get(key);
}

export function setViewerZoomMemory(
  key: string | null | undefined,
  zoom: number,
): void {
  if (!key || !Number.isFinite(zoom)) return;
  viewerZoomMemory.set(key, zoom);
}

export function getDrawioScaleMemory(key?: string | null): number | undefined {
  if (!key) return undefined;
  return drawioScaleMemory.get(key);
}

export function setDrawioScaleMemory(
  key: string | null | undefined,
  scale: number,
): void {
  if (!key || !Number.isFinite(scale) || scale <= 0) return;
  drawioScaleMemory.set(key, scale);
}

// 与阅读态 viewerZoomMemory 各自独立，互不覆写。
export function getViewerSorterZoomMemory(key?: string | null): number | undefined {
  if (!key) return undefined;
  return sorterZoomMemory.get(key);
}

export function setViewerSorterZoomMemory(
  key: string | null | undefined,
  zoom: number,
): void {
  if (!key || !Number.isFinite(zoom)) return;
  sorterZoomMemory.set(key, zoom);
}

/** 页签关闭时清理，重新打开同一文件不继承旧缩放。 */
export function clearViewerSessionMemory(key?: string | null): void {
  if (!key) return;
  viewerZoomMemory.delete(key);
  sorterZoomMemory.delete(key);
  drawioScaleMemory.delete(key);
}
