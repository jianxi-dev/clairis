import { useEffect, useRef, useState, type RefObject } from "react";
import { useDragResize } from "../../hooks/useDragResize";
import { setSinkExemptRect, setSinkPopupExempt } from "../../lib/browserHost";
import { clampRatio, type PaneBranch } from "../../lib/paneTree";
import {
  paneDegradationOff,
  paneDegradationOn,
} from "../../lib/paneResizeDegradation";
import { useStore } from "../../stores";

interface PaneDividerProps {
  branch: PaneBranch;
  containerRef: RefObject<HTMLDivElement | null>;
}

/** 分隔条 ::before 命中区外扩量（CSS inset -6px，取 8px 覆盖亚像素）。 */
const HIT_EXEMPT_PAD_PX = 8;
/** 指针位移超过该像素才开始调宽与预览降级（纯点击不触发布局重排）。 */
const DRAG_ACTIVATE_PX = 4;

/** 两格之间的可拖拽分隔条（双向拖拽，比例经钳制，双击复位 0.5）。 */
export default function PaneDivider({
  branch,
  containerRef,
}: PaneDividerProps) {
  const [dragging, setDragging] = useState(false);
  const isRow = branch.dir === "row";
  // 一侧被拖到 0 宽时，分隔条贴到窗口/格边缘：若仍保留 16px 放大的命中区，
  // 会盖住可见格最右缘的垂直滚动条，拖滚动条会被识别成分隔条拖拽并把视口
  // / 格宽弹回。收起态只用 4px 视觉条自身，不再外扩命中区/登记豁免矩形。
  const collapsed = branch.ratio >= 1 || branch.ratio <= 0;
  const dividerRef = useRef<HTMLDivElement | null>(null);
  const popupExemptRef = useRef(false);
  const pushExemptRef = useRef<() => void>(() => {});
  const dragStartRef = useRef<{ x: number; y: number; active: boolean } | null>(
    null,
  );
  const exemptSource = `pane-divider-${branch.id}`;
  const popupSource = `pane-resize-${branch.id}`;

  // 卸载兜底：拖拽中途格被删（如拖动时另一侧关格）时标记不能残留，
  // 否则预览会一直停在降级排版（跳过视口外内容）。
  useEffect(() => () => paneDegradationOff(), []);

  // 分隔条 16px 命中区与浏览器占位区重叠：登记区域豁免，否则主 webview
  // hitTest 挖除会把靠近网页一侧的按下吞掉（#2806）。拖动期由 popup 豁免
  // 整体兜底，比例变化后这里重测最终 rect。
  useEffect(() => {
    const el = dividerRef.current;
    if (!el) return;
    if (collapsed) {
      setSinkExemptRect(exemptSource, false);
      return () => setSinkExemptRect(exemptSource, false);
    }
    const push = () => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      setSinkExemptRect(
        exemptSource,
        true,
        new DOMRect(
          r.left - HIT_EXEMPT_PAD_PX,
          r.top - HIT_EXEMPT_PAD_PX,
          r.width + HIT_EXEMPT_PAD_PX * 2,
          r.height + HIT_EXEMPT_PAD_PX * 2,
        ),
      );
    };
    pushExemptRef.current = push;
    push();
    const ro =
      typeof ResizeObserver === "function" ? new ResizeObserver(push) : null;
    ro?.observe(el);
    if (containerRef.current) ro?.observe(containerRef.current);
    window.addEventListener("resize", push);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", push);
      setSinkExemptRect(exemptSource, false);
    };
  }, [exemptSource, containerRef, collapsed]);

  // 拖动中不更新（popup 豁免已覆盖整窗）；松手/键盘调宽后补测最终 rect。
  useEffect(() => {
    if (!dragging && !collapsed) pushExemptRef.current();
  }, [branch.ratio, dragging, collapsed]);

  const beginPopupExempt = () => {
    if (popupExemptRef.current) return;
    popupExemptRef.current = true;
    setSinkPopupExempt(popupSource, true);
  };

  const endPopupExempt = () => {
    if (!popupExemptRef.current) return;
    popupExemptRef.current = false;
    setSinkPopupExempt(popupSource, false);
  };

  useEffect(() => () => setSinkPopupExempt(popupSource, false), [popupSource]);

  const sizeOf = (): number => {
    const container = containerRef.current;
    if (!container) return 0;
    const rect = container.getBoundingClientRect();
    return isRow ? rect.width : rect.height;
  };

  const drag = useDragResize({
    onDrag: (e) => {
      const start = dragStartRef.current;
      if (start && !start.active) {
        if (
          Math.hypot(e.clientX - start.x, e.clientY - start.y) <
          DRAG_ACTIVATE_PX
        ) {
          return;
        }
        start.active = true;
        paneDegradationOn();
      }
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const raw = isRow
        ? (e.clientX - rect.left) / rect.width
        : (e.clientY - rect.top) / rect.height;
      useStore
        .getState()
        .setPaneRatio(
          branch.id,
          clampRatio(raw, isRow ? rect.width : rect.height),
        );
    },
    onEnd: () => {
      dragStartRef.current = null;
      setDragging(false);
      endPopupExempt();
      paneDegradationOff();
    },
  });

  const adjust = (delta: number) => {
    useStore
      .getState()
      .setPaneRatio(branch.id, clampRatio(branch.ratio + delta, sizeOf()));
  };

  return (
    <div
      ref={dividerRef}
      data-testid="pane-divider"
      data-pane-divider={branch.id}
      role="separator"
      aria-orientation={isRow ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(branch.ratio * 100)}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        setDragging(true);
        dragStartRef.current = { x: e.clientX, y: e.clientY, active: false };
        // 拖动期 cutout 经 IPC 异步更新滞后；临时停用 hitTest 挖除，避免
        // 指针越过旧挖除区后主 webview 丢 move/up 导致拖动卡死（#2806）。
        beginPopupExempt();
        drag.startDrag(
          isRow ? "col-resize" : "row-resize",
          e.currentTarget,
          e.pointerId,
        );
      }}
      onLostPointerCapture={() => {
        dragStartRef.current = null;
        setDragging(false);
        endPopupExempt();
        paneDegradationOff();
      }}
      onPointerCancel={() => {
        dragStartRef.current = null;
        setDragging(false);
        endPopupExempt();
        paneDegradationOff();
      }}
      onDoubleClick={() => useStore.getState().setPaneRatio(branch.id, 0.5)}
      onKeyDown={(e) => {
        if (isRow && e.key === "ArrowLeft") {
          e.preventDefault();
          adjust(-0.05);
        } else if (isRow && e.key === "ArrowRight") {
          e.preventDefault();
          adjust(0.05);
        } else if (!isRow && e.key === "ArrowUp") {
          e.preventDefault();
          adjust(-0.05);
        } else if (!isRow && e.key === "ArrowDown") {
          e.preventDefault();
          adjust(0.05);
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          useStore.getState().setPaneRatio(branch.id, 0.5);
        }
      }}
      data-collapsed={collapsed ? "true" : undefined}
      className={`pane-divider shrink-0 ${isRow ? "pane-divider-h" : "pane-divider-v"} ${
        dragging ? "dragging" : ""
      }`}
    />
  );
}
