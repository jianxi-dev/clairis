import { useEffect, useState, type RefObject } from "react";
import { useDragResize } from "../../hooks/useDragResize";
import { clampRatio, type PaneBranch } from "../../lib/paneTree";
import { useStore } from "../../stores";

interface PaneDividerProps {
  branch: PaneBranch;
  containerRef: RefObject<HTMLDivElement | null>;
}

/**
 * 拖动期降级开关（#2069）：把「正在拖分隔线」写到根元素 dataset（不走 React
 * 状态，避免又触发重渲染）。reader.css 据此让预览正文在拖动期跳过视口外块
 * 布局并退到普通换行——窄格 × 长文档在 WKWebView 下每帧全量重排会卡住。
 * 仅拖动期间生效，松手即恢复完整排版。
 */
const resizingOn = (): void => {
  document.documentElement.dataset.paneResizing = "true";
};
const resizingOff = (): void => {
  delete document.documentElement.dataset.paneResizing;
};

/** 两格之间的可拖拽分隔条（双向拖拽，比例经钳制，双击复位 0.5）。 */
export default function PaneDivider({
  branch,
  containerRef,
}: PaneDividerProps) {
  const [dragging, setDragging] = useState(false);
  const isRow = branch.dir === "row";

  // 卸载兜底：拖拽中途格被删（如拖动时另一侧关格）时标记不能残留，
  // 否则预览会一直停在降级排版（跳过视口外内容）。
  useEffect(() => () => resizingOff(), []);

  const sizeOf = (): number => {
    const container = containerRef.current;
    if (!container) return 0;
    const rect = container.getBoundingClientRect();
    return isRow ? rect.width : rect.height;
  };

  const drag = useDragResize({
    onDrag: (e) => {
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
      setDragging(false);
      resizingOff();
    },
  });

  const adjust = (delta: number) => {
    useStore
      .getState()
      .setPaneRatio(branch.id, clampRatio(branch.ratio + delta, sizeOf()));
  };

  return (
    <div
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
        resizingOn();
        drag.startDrag(
          isRow ? "col-resize" : "row-resize",
          e.currentTarget,
          e.pointerId,
        );
      }}
      onLostPointerCapture={() => {
        setDragging(false);
        resizingOff();
      }}
      onPointerCancel={() => {
        setDragging(false);
        resizingOff();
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
      className={`pane-divider shrink-0 ${isRow ? "pane-divider-h" : "pane-divider-v"} ${
        dragging ? "dragging" : ""
      }`}
    />
  );
}
