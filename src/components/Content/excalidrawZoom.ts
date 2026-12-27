/**
 * 白板官方引擎缩放通道（excalidraw-editor-3 1.10 / D10）。
 *
 * ⌘+ / ⌘- / ⌘0 由 App 层 `preview-scale` 事件派发（原生菜单 / global_shortcut
 * 同样转发到该事件）。白板只读预览与编辑态共用同一消费入口：按 paneId 过滤后
 * 调官方 `excalidrawAPI.updateScene({ appState: { zoom } })`，只改白板缩放，
 * 不落到全局字号。
 *
 * 步长与官方 `actionZoomIn` / `actionZoomOut` 对齐（±0.1），范围取官方
 * MIN_ZOOM / MAX_ZOOM（0.1–30）；delta=0 复位 100%。
 */

/** 与官方 ZOOM_STEP 对齐的单步增量。 */
export const EXCALIDRAW_ZOOM_STEP = 0.1;
/** 与官方 MIN_ZOOM / MAX_ZOOM 对齐的缩放范围。 */
export const EXCALIDRAW_ZOOM_MIN = 0.1;
export const EXCALIDRAW_ZOOM_MAX = 30;

/** 官方 `getNormalizedZoom`：round 6 位后夹到 [MIN_ZOOM, MAX_ZOOM]。 */
export function normalizeExcalidrawZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  const rounded = Math.round((value + Number.EPSILON) * 1e6) / 1e6;
  return Math.min(
    EXCALIDRAW_ZOOM_MAX,
    Math.max(EXCALIDRAW_ZOOM_MIN, rounded),
  );
}

/** 由当前 zoom 与 delta 计算下一个 zoom（delta=0 复位 1）。 */
export function nextExcalidrawZoom(current: number, delta: number): number {
  if (delta === 0) return 1;
  return normalizeExcalidrawZoom(
    current + (delta > 0 ? EXCALIDRAW_ZOOM_STEP : -EXCALIDRAW_ZOOM_STEP),
  );
}

/** 读官方 appState.zoom.value（只读视图与编辑态共用）。 */
export function readExcalidrawZoom(appState: unknown): number {
  if (typeof appState !== "object" || appState === null) return 1;
  const zoom = (appState as Record<string, unknown>).zoom;
  if (typeof zoom !== "object" || zoom === null) return 1;
  const value = (zoom as Record<string, unknown>).value;
  return typeof value === "number" && Number.isFinite(value) ? value : 1;
}

/** `preview-scale` 事件负载：数字（旧）或 `{ delta, paneId }`（App 层）。 */
export interface PreviewScaleDetail {
  delta?: number;
  paneId?: string;
}

export function readPreviewScaleDetail(event: Event): PreviewScaleDetail {
  const detail = (event as CustomEvent<number | PreviewScaleDetail>).detail;
  if (typeof detail === "number") return { delta: detail };
  if (typeof detail === "object" && detail !== null) {
    return {
      delta: typeof detail.delta === "number" ? detail.delta : undefined,
      paneId: typeof detail.paneId === "string" ? detail.paneId : undefined,
    };
  }
  return {};
}

/** 事件是否属于本窗格：带 paneId 时要求宿主在 `[data-pane-id]` 内且匹配。 */
export function previewScaleMatchesPane(
  event: Event,
  host: HTMLElement | null,
): boolean {
  const { paneId } = readPreviewScaleDetail(event);
  if (paneId === undefined) return true;
  const paneEl = host?.closest("[data-pane-id]");
  return !!paneEl && paneEl.getAttribute("data-pane-id") === paneId;
}

/** 事件目标是否落在宿主内（捏合手势按容器隔离用）。 */
export function eventTargetInside(
  event: Event,
  host: HTMLElement | null,
): boolean {
  const target = event.target;
  if (!(target instanceof Node)) return false;
  return !!host && (target === host || host.contains(target));
}

/**
 * fit-to-width 适配的纯计算（excalidraw-editor-5 1.1 / D1）。
 *
 * 内嵌白板初始视图要「横向全部图形可见、右边界不越界、水平居中」，而官方
 * `scrollToContent(elements, { fitToContent: true })` 会把 zoom 夹到 ≤1，
 * 宽场景下横向仍可能越界。这里按容器可用宽 / 内容宽比算 zoom（不夹 1，允许
 * 放大到 fitToViewport），再按官方 `centerScrollOn` 同口径算 scroll，保证内容
 * 中心落在容器中心。
 *
 * 输入全部为 scene 坐标（元素 x / y / width / height），容器宽高为像素；
 * 输出 zoom 与 scroll 供宿主写回官方 `appState`。
 */
export interface FitToWidthInput {
  /** 内容包围盒（scene 坐标）。 */
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  /** 容器可用宽（像素，扣除内边距 / 工具条后的画布宽）。 */
  containerWidth: number;
  /** 容器可用高（像素）。 */
  containerHeight: number;
  /** 官方 UI 偏移（工具条 / 侧栏），默认全 0。 */
  offsets?: { top?: number; right?: number; bottom?: number; left?: number };
}

export interface FitToWidthResult {
  zoom: number;
  scrollX: number;
  scrollY: number;
}

/** 官方 `roundToStep`（step=ZOOM_STEP，floor）。 */
function roundToStepFloor(value: number): number {
  const factor = 1 / EXCALIDRAW_ZOOM_STEP;
  return Math.floor(value * factor) / factor;
}

/**
 * 按容器宽度等比适配并居中。
 *
 * - zoom：`roundToStepFloor(可用宽 / 内容宽)`，夹到 [MIN_ZOOM, MAX_ZOOM]；
 *   内容宽 ≤0（空画布 / 全零宽）时回落 1。
 * - scroll：官方 `centerScrollOn` 同口径，使内容中心 = 容器中心。
 */
export function fitToWidth({
  bounds,
  containerWidth,
  containerHeight,
  offsets,
}: FitToWidthInput): FitToWidthResult {
  const contentWidth = bounds.maxX - bounds.minX;
  const contentHeight = bounds.maxY - bounds.minY;
  const offsetLeft = offsets?.left ?? 0;
  const offsetRight = offsets?.right ?? 0;
  const offsetTop = offsets?.top ?? 0;
  const offsetBottom = offsets?.bottom ?? 0;
  const effectiveWidth = containerWidth - offsetLeft - offsetRight;
  const effectiveHeight = containerHeight - offsetTop - offsetBottom;

  let zoom = 1;
  if (contentWidth > 0 && effectiveWidth > 0) {
    zoom = roundToStepFloor(effectiveWidth / contentWidth);
    zoom = normalizeExcalidrawZoom(zoom);
  } else if (contentHeight > 0 && effectiveHeight > 0) {
    // 内容宽度为 0（竖线 / 单列）时退化为按高度适配，避免 zoom 回落 1 越界。
    zoom = normalizeExcalidrawZoom(
      roundToStepFloor(effectiveHeight / contentHeight),
    );
  }

  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  const scrollX = (containerWidth - offsetRight) / 2 / zoom - centerX;
  const scrollY = (containerHeight - offsetBottom) / 2 / zoom - centerY;
  return { zoom, scrollX, scrollY };
}

/**
 * 由元素数组算 scene 包围盒（与官方 `getCommonBounds` 同口径：只取未删除元素，
 * 用 |width| / |height| 兜住负宽高）。空数组返回 null。
 */
export function elementsBounds(
  elements: readonly Record<string, unknown>[],
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    if (el.isDeleted) continue;
    const x = Number(el.x);
    const y = Number(el.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const w = Math.abs(Number(el.width));
    const h = Math.abs(Number(el.height));
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + (Number.isFinite(w) ? w : 0));
    maxY = Math.max(maxY, y + (Number.isFinite(h) ? h : 0));
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return { minX, minY, maxX, maxY };
}
