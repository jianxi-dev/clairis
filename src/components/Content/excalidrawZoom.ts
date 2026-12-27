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
