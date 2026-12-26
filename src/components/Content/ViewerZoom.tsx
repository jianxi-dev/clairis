import { useCallback, useEffect, useRef, useState } from "react";
import {
  getViewerZoomMemory,
  setViewerZoomMemory,
} from "../../lib/viewerZoomMemory";

/**
 * 只读 viewer 的统一缩放通道（docx / xlsx / pptx / excalidraw 共用）。
 *
 * - Cmd/Ctrl+= / - / 0：App 层 `preview-scale` 事件（原生菜单同样转发到该事件）；
 * - Ctrl/⌘ + 滚轮：绑到内容容器，非 passive 监听以便阻止页面级缩放；
 * - 触控板双指捏合：WebKit 的 gesturestart/gesturechange，绑本查看器容器。
 *
 * 缩放只作用于查看器内容，不落入全局阅读字号（否则只会放大页签/继承 em 的 UI）。
 *
 * 分屏隔离（excalidraw-editor-2 1.8 / D8）：捏合手势只挂本查看器容器，不再挂
 * `document`；`preview-scale` 由 App 带上 `paneId`，只有聚焦窗格的查看器消费。
 * 两者共同保证左右窗格同时打开查看器时互不联动。
 */

export const VIEWER_ZOOM_MIN = 0.5;
export const VIEWER_ZOOM_MAX = 3;
export const VIEWER_ZOOM_STEP = 1.1;

export function clampViewerZoom(zoom: number): number {
  return Math.min(VIEWER_ZOOM_MAX, Math.max(VIEWER_ZOOM_MIN, zoom));
}

export interface ViewerZoomState {
  zoom: number;
  zoomIn: () => void;
  zoomOut: () => void;
  reset: () => void;
  /** 挂到需要接收 Ctrl/⌘+滚轮与捏合事件的内容容器上。 */
  attachContainer: (node: HTMLElement | null) => void;
}

export function useViewerZoom(sessionKey?: string | null): ViewerZoomState {
  const [zoom, setZoomState] = useState(() =>
    clampViewerZoom(getViewerZoomMemory(sessionKey) ?? 1),
  );
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const zoomRef = useRef(zoom);
  const keyRef = useRef(sessionKey);
  const gestureBaseRef = useRef(1);
  zoomRef.current = zoom;

  // 同一组件被复用到另一个页签时同步到新页签自己的缩放记忆。
  useEffect(() => {
    if (keyRef.current === sessionKey) return;
    keyRef.current = sessionKey;
    const next = clampViewerZoom(getViewerZoomMemory(sessionKey) ?? 1);
    zoomRef.current = next;
    setZoomState(next);
  }, [sessionKey]);

  const setZoom = useCallback(
    (updater: number | ((prev: number) => number)) => {
      const prev = zoomRef.current;
      const next = clampViewerZoom(
        typeof updater === "function" ? updater(prev) : updater,
      );
      zoomRef.current = next;
      setZoomState(next);
      setViewerZoomMemory(keyRef.current, next);
    },
    [],
  );

  useEffect(() => {
    const onScale = (event: Event) => {
      const detail = (event as CustomEvent<number>).detail as
        | number
        | { delta?: number; paneId?: string };
      const delta = typeof detail === "number" ? detail : detail?.delta;
      const paneId = typeof detail === "number" ? undefined : detail?.paneId;
      if (paneId !== undefined) {
        const paneEl = container?.closest("[data-pane-id]");
        if (!paneEl || paneEl.getAttribute("data-pane-id") !== paneId) return;
      }
      if (delta === undefined || !Number.isFinite(delta)) return;
      setZoom((prev) => {
        if (delta === 0) return 1;
        return prev * (delta > 0 ? VIEWER_ZOOM_STEP : 1 / VIEWER_ZOOM_STEP);
      });
    };
    window.addEventListener("preview-scale", onScale);
    return () => window.removeEventListener("preview-scale", onScale);
  }, [container, setZoom]);

  useEffect(() => {
    if (!container) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setZoom(
        (prev) =>
          prev * (event.deltaY < 0 ? VIEWER_ZOOM_STEP : 1 / VIEWER_ZOOM_STEP),
      );
    };
    container.addEventListener("wheel", onWheel, { passive: false });

    const isInside = (target: EventTarget | null): boolean =>
      target instanceof Node &&
      (target === container || container.contains(target));
    const onGestureStart = (event: Event) => {
      if (!isInside(event.target)) return;
      gestureBaseRef.current = zoomRef.current;
    };
    const onGestureChange = (event: Event) => {
      if (!isInside(event.target)) return;
      const scale = (event as unknown as { scale?: number }).scale;
      if (scale) {
        zoomRef.current = clampViewerZoom(gestureBaseRef.current * scale);
        setZoom(zoomRef.current);
      }
    };
    container.addEventListener("gesturestart", onGestureStart);
    container.addEventListener("gesturechange", onGestureChange);
    return () => {
      container.removeEventListener("wheel", onWheel);
      container.removeEventListener("gesturestart", onGestureStart);
      container.removeEventListener("gesturechange", onGestureChange);
    };
  }, [container, setZoom]);

  const attachContainer = useCallback((node: HTMLElement | null) => {
    setContainer(node);
  }, []);

  const zoomIn = useCallback(
    () => setZoom((prev) => prev * VIEWER_ZOOM_STEP),
    [setZoom],
  );
  const zoomOut = useCallback(
    () => setZoom((prev) => prev / VIEWER_ZOOM_STEP),
    [setZoom],
  );
  const reset = useCallback(() => setZoom(1), [setZoom]);

  return { zoom, zoomIn, zoomOut, reset, attachContainer };
}

interface ViewerZoomBarProps {
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
  /** 额外的工具条内容（如 PPTX 翻页），放在缩放条左侧。 */
  leading?: React.ReactNode;
}

/** 查看器缩放条：− / 百分比（点击复位 100%）/ +。 */
export function ViewerZoomBar({
  zoom,
  onZoomIn,
  onZoomOut,
  onReset,
  leading,
}: ViewerZoomBarProps) {
  const percent = Math.round(zoom * 100);
  return (
    <div
      className="viewer-toolbar"
      data-testid="viewer-toolbar"
      role="toolbar"
      aria-label="查看工具"
    >
      {leading ? <div className="viewer-toolbar-leading">{leading}</div> : null}
      <div
        className="viewer-zoom-bar"
        data-testid="viewer-zoom-bar"
        role="group"
        aria-label="缩放"
      >
        <button
          type="button"
          className="viewer-zoom-button"
          data-testid="viewer-zoom-out"
          aria-label="缩小"
          title="缩小（⌘-）"
          disabled={zoom <= VIEWER_ZOOM_MIN + 1e-6}
          onClick={onZoomOut}
        >
          −
        </button>
        <button
          type="button"
          className="viewer-zoom-value"
          data-testid="viewer-zoom-value"
          aria-label={`当前缩放 ${percent}%，点击恢复 100%`}
          title="恢复 100%（⌘0）"
          onClick={onReset}
        >
          {percent}%
        </button>
        <button
          type="button"
          className="viewer-zoom-button"
          data-testid="viewer-zoom-in"
          aria-label="放大"
          title="放大（⌘+）"
          disabled={zoom >= VIEWER_ZOOM_MAX - 1e-6}
          onClick={onZoomIn}
        >
          +
        </button>
      </div>
    </div>
  );
}
