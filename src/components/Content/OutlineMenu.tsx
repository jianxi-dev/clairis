import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { EditorView as CM } from "@codemirror/view";
import {
  applyOutlineOrder,
  clearOutlineOrder,
  extractHeadings,
  headingsFromDom,
  outlineHeadingId,
  outlineSectionRunEnd,
  readOutlineOrder,
  reorderSections,
  writeOutlineOrder,
  type OutlineHeading,
} from "../../lib/outline";
import { getPanelEditorView } from "../../editors/editorRef";
import { useStore } from "../../stores/index";

type OutlineMode = "edit" | "source" | "preview";

/** 拖动与点击的分界：位移不足 4px 仍按点击导航（AGENTS.md 硬约定）。 */
const DRAG_THRESHOLD_PX = 4;

interface OutlineMenuProps {
  mode: OutlineMode;
  /** 当前页签的 markdown 文本（编辑/源码模式解析用）。 */
  documentText: string;
  /** 当前页签的 CM6 实例（编辑/源码模式滚动用）。 */
  view: EditorView | null;
  /** 当前面板容器：预览模式在其范围内取 `.preview-content` 的 h1–h6。 */
  container: HTMLElement | null;
  /** 面板 ID：正文同步只走本格 EditorView（#1016），不用全局活动视图。 */
  panelId?: string;
}

function positionOfLine(view: EditorView, line: number): number {
  const doc = view.state.doc;
  if (line < 0) return 0;
  return doc.line(Math.min(line + 1, doc.lines)).from;
}

/**
 * 订阅滚动元素的 scrollTop（#1840 / E-10）：编辑/源码传 CM6 视图（读 scrollDOM），
 * 预览传共享容器。rAF 合帧，卸载时退订并撤销挂起的帧。
 */
function useScrollTop(
  previewContainer: HTMLElement | null,
  view: EditorView | null,
): number {
  const [scrollTop, setScrollTop] = useState(0);
  useEffect(() => {
    const el = previewContainer ?? view?.scrollDOM ?? null;
    if (!el) return;
    let frame = -1;
    const read = () => {
      frame = -1;
      setScrollTop(el.scrollTop);
    };
    const onScroll = () => {
      if (frame < 0) frame = requestAnimationFrame(read);
    };
    read();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (frame >= 0) cancelAnimationFrame(frame);
    };
  }, [previewContainer, view]);
  return scrollTop;
}

function scrollInEditor(view: EditorView, line: number): void {
  const pos = positionOfLine(view, line);
  view.dispatch({
    selection: { anchor: pos },
    effects: CM.scrollIntoView(pos, { y: "start" }),
  });
  view.focus();
}

/**
 * 编辑器大纲浮层（移植自 md-bundle app-kit/outline/OutlineMenu.tsx）。
 *
 * 悬停展开、点击钉住、Esc 收起；列表跳过代码块内的 `#`；点击只做导航
 * （滚动到标题行），不做折叠/块拖拽。
 */
export default function OutlineMenu({
  mode,
  documentText,
  view,
  container,
  panelId,
}: OutlineMenuProps) {
  const [pinned, setPinned] = useState(false);
  const [hovering, setHovering] = useState(false);
  /**
   * 收起延迟。按钮与面板之间有一条缝，指针跨过去时会先触发一次 mouseleave——
   * 立即收起的话面板在指针到达前就没了（#107）。留一点时间让指针走进面板，
   * 进去即取消。
   */
  const closeTimer = useRef<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [domHeadings, setDomHeadings] = useState<OutlineHeading[]>([]);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // 持久化键按文档路径隔离；未保存页签（path 为 null）只做会话内排序。
  const docPath = useStore((s) => {
    const id = s.activeTabId;
    const tab = id ? s.tabs[id] : undefined;
    return tab?.path ?? null;
  });
  const [savedOrder, setSavedOrder] = useState<string[] | null>(() =>
    docPath ? readOutlineOrder(docPath) : null,
  );
  const [dragOrder, setDragOrder] = useState<OutlineHeading[] | null>(null);
  const [draggingHeading, setDraggingHeading] = useState<OutlineHeading | null>(
    null,
  );
  const [ghost, setGhost] = useState<{
    text: string;
    level: number;
    x: number;
    y: number;
  } | null>(null);
  /** 插入位置指示条相对 `<ul>` 内容盒的 top；null = 未拖动。 */
  const [indicatorTop, setIndicatorTop] = useState<number | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    itemHeight: number;
    fromIndex: number;
    order: OutlineHeading[];
    moved: OutlineHeading;
    run: OutlineHeading[];
    active: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const visible = pinned || hovering;

  useEffect(() => {
    setSavedOrder(docPath ? readOutlineOrder(docPath) : null);
  }, [docPath]);

  const cancelClose = useCallback(() => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setHovering(false);
    }, 200);
  }, [cancelClose]);

  useEffect(() => cancelClose, [cancelClose]);

  /** 拖拽取消：清掉进行中的拖拽与轨迹，不改文档、不改显示顺序。 */
  const cancelDrag = useCallback(() => {
    dragRef.current = null;
    setDragOrder(null);
    setDraggingHeading(null);
    setGhost(null);
    setIndicatorTop(null);
  }, []);

  // 面板在拖拽期间被外部关掉（如点到面板外）时收尾，避免留下半截拖拽状态。
  useEffect(() => {
    if (!visible && dragRef.current?.active) cancelDrag();
  }, [visible, cancelDrag]);

  // 预览的 DOM 在 commit 阶段才更新，必须在布局效果里读，避免拿到上一份文档的标题。
  useLayoutEffect(() => {
    if (mode !== "preview" || !container) {
      setDomHeadings([]);
      return;
    }
    const preview = container.querySelector<HTMLElement>(".preview-content");
    setDomHeadings(preview ? headingsFromDom(preview) : []);
  }, [mode, documentText, container]);

  const headings = useMemo(
    () => (mode === "preview" ? domHeadings : extractHeadings(documentText)),
    [mode, documentText, domHeadings],
  );

  // 拖拽重排要求 key 稳定：编辑/源码用行号，预览用标题在文档中的序号。
  const docIndex = useMemo(() => {
    const map = new Map<OutlineHeading, number>();
    headings.forEach((heading, index) => map.set(heading, index));
    return map;
  }, [headings]);

  const orderedHeadings = useMemo(
    () => applyOutlineOrder(headings, savedOrder),
    [headings, savedOrder],
  );
  const shownHeadings = dragOrder ?? orderedHeadings;

  /**
   * 滚动位置（#1840 / E-10 滚动高亮）：编辑/源码取 CM6 scrollDOM 的 scrollTop，
   * 预览取共享容器 `.content-scroll` 的 scrollTop。滚动不冒泡，直接订阅元素；
   * rAF 合帧避免每像素一次重算。
   */
  const scrollTop = useScrollTop(
    mode === "preview" ? container : null,
    mode === "preview" ? null : view,
  );

  const currentIndex = useMemo(() => {
    if (shownHeadings.length === 0) return -1;
    if (mode === "preview") {
      const top = container?.getBoundingClientRect().top ?? 0;
      return shownHeadings.findIndex((heading) => {
        if (!heading.element) return false;
        return heading.element.getBoundingClientRect().top >= top;
      });
    }
    if (!view) return 0;
    // 视口顶部所在的文档位置：由 scrollTop 反查，不依赖 CM6 viewport 的
    // 1000px 边距（viewport.from 可能尚未推进到实际滚动位置）。
    const docPos = view.lineBlockAtHeight(scrollTop).from;
    for (let i = shownHeadings.length - 1; i >= 0; i -= 1) {
      if (positionOfLine(view, shownHeadings[i].line) <= docPos + 1) {
        return i;
      }
    }
    return 0;
  }, [shownHeadings, mode, view, container, scrollTop]);

  const jump = useCallback(
    (heading: OutlineHeading, index: number) => {
      setActiveIndex(index);
      if (mode === "preview") {
        heading.element?.scrollIntoView({
          behavior: "instant",
          block: "start",
        });
        return;
      }
      if (view) scrollInEditor(view, heading.line);
    },
    [mode, view],
  );

  const onItemPointerDown = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>, index: number) => {
      if (event.button !== 0) return;
      const element = event.currentTarget;
      const order = shownHeadings;
      const runEnd = outlineSectionRunEnd(order, index);
      dragRef.current = {
        pointerId: event.pointerId,
        startY: event.clientY,
        itemHeight: element.getBoundingClientRect().height,
        fromIndex: index,
        order,
        moved: order[index],
        run: order.slice(index, runEnd + 1),
        active: false,
      };
      suppressClickRef.current = false;
      element.setPointerCapture(event.pointerId);
    },
    [shownHeadings],
  );

  const onItemPointerMove = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const deltaY = event.clientY - drag.startY;
      if (!drag.active) {
        if (Math.abs(deltaY) < DRAG_THRESHOLD_PX) return;
        drag.active = true;
        suppressClickRef.current = true;
        setDraggingHeading(drag.moved);
      }
      const height = drag.itemHeight > 0 ? drag.itemHeight : 1;
      const runSet = new Set(drag.run);
      const rest = drag.order.filter((heading) => !runSet.has(heading));
      const to = Math.min(
        Math.max(drag.fromIndex + Math.round(deltaY / height), 0),
        rest.length,
      );
      const next = rest.slice();
      next.splice(to, 0, ...drag.run);

      // 指示条锚在落点边界：`to` 是移除被拖区段后剩余列表里的插入下标，
      // 对应新顺序中第 to 项的上缘（0=列表顶，rest.length=列表底）。
      const listEl = listRef.current;
      if (listEl) {
        const rows = Array.from(
          listEl.querySelectorAll<HTMLElement>(".biaoyue-outline-item"),
        );
        const ulRect = listEl.getBoundingClientRect();
        let boundary = ulRect.top;
        if (rows.length > 0) {
          if (to <= 0) boundary = rows[0].getBoundingClientRect().top;
          else if (to >= rows.length) {
            boundary = rows[rows.length - 1].getBoundingClientRect().bottom;
          } else {
            boundary = rows[to].getBoundingClientRect().top;
          }
        }
        setIndicatorTop(boundary - ulRect.top);
      }

      if (next.every((heading, i) => heading === drag.order[i])) return;
      drag.order = next;
      setDragOrder(next);
      setGhost({
        text: drag.moved.text,
        level: drag.moved.level,
        x: event.clientX + 12,
        y: event.clientY + 14,
      });
    },
    [],
  );

  const onItemPointerUp = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      dragRef.current = null;
      setGhost(null);
      setDraggingHeading(null);
      setIndicatorTop(null);
      if (!drag.active) return;
      const nextOrder = drag.order;
      setDragOrder(null);

      const fromDoc = headings.indexOf(drag.moved);
      const runLen =
        fromDoc >= 0
          ? outlineSectionRunEnd(headings, fromDoc) - fromDoc + 1
          : 0;
      const toDoc =
        fromDoc >= 0
          ? Math.min(
              Math.max(nextOrder.indexOf(drag.moved), 0),
              headings.length - runLen,
            )
          : -1;
      const nextMarkdown =
        fromDoc >= 0 ? reorderSections(documentText, fromDoc, toDoc) : null;

      // 正文同步只走本格 EditorView（#1016）：预览态默认不预热 CM，先把文档
      // 同步到位（不进历史），再以单个 history 事务写入重排——一次 Ctrl+Z
      // 回到重排前，而不是空文档。
      const panelView = (panelId ? getPanelEditorView(panelId) : null) ?? view;
      if (nextMarkdown && nextMarkdown !== documentText && panelView) {
        const current = panelView.state.doc.toString();
        if (current !== documentText) {
          panelView.dispatch({
            changes: { from: 0, to: current.length, insert: documentText },
            annotations: Transaction.addToHistory.of(false),
          });
        }
        panelView.dispatch({
          changes: {
            from: 0,
            to: panelView.state.doc.length,
            insert: nextMarkdown,
          },
          annotations: Transaction.addToHistory.of(true),
        });
        if (docPath) clearOutlineOrder(docPath);
        setSavedOrder(null);
        return;
      }

      // 无可写视图 / 无变化：沿用既有显示顺序持久化，至少大纲内部自洽。
      const ids = nextOrder.map(outlineHeadingId);
      if (docPath) writeOutlineOrder(docPath, ids);
      setSavedOrder(ids);
    },
    [docPath, view, panelId, headings, documentText],
  );

  useEffect(() => {
    setActiveIndex(-1);
  }, [documentText, mode]);

  useEffect(() => {
    if (!visible) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      // 拖拽中 Esc = 取消本次拖动，不收起面板（收起会丢掉指针捕获）。
      if (dragRef.current?.active) {
        cancelDrag();
        return;
      }
      setPinned(false);
      setHovering(false);
      btnRef.current?.focus();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [visible, cancelDrag]);

  useEffect(() => {
    if (!visible) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (btnRef.current?.contains(target)) return;
      setPinned(false);
      setHovering(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [visible]);

  // 面板底/标题行 pointer-events:none 后，指针在其上不触发 mouseenter；
  // 改用几何判定：指针在按钮或面板盒内即保留，出盒才延迟收起。
  useEffect(() => {
    if (!visible) return;
    const onMove = (event: PointerEvent) => {
      // 拖拽期间指针跟着 ghost 走，可能出盒：此时不得收起，否则条目卸载、拖拽丢失。
      if (dragRef.current?.active) {
        cancelClose();
        return;
      }
      const btn = btnRef.current?.getBoundingClientRect();
      const panel = menuRef.current?.getBoundingClientRect();
      const { clientX: x, clientY: y } = event;
      const inside =
        !!(
          btn &&
          x >= btn.left &&
          x <= btn.right &&
          y >= btn.top &&
          y <= btn.bottom
        ) ||
        !!(
          panel &&
          x >= panel.left &&
          x <= panel.right &&
          y >= panel.top &&
          y <= panel.bottom
        );
      if (inside) cancelClose();
      else scheduleClose();
    };
    document.addEventListener("pointermove", onMove);
    return () => document.removeEventListener("pointermove", onMove);
  }, [visible, cancelClose, scheduleClose]);

  const highlighted = activeIndex >= 0 ? activeIndex : currentIndex;

  // 没有大纲就没有入口：一个点开是「无标题」的按钮只是噪声。
  if (headings.length === 0) return null;

  return (
    <div
      ref={wrapRef}
      className="biaoyue-outline"
      data-testid="outline-wrap"
      onMouseEnter={() => {
        cancelClose();
        setHovering(true);
      }}
      onMouseLeave={() => {
        if (pinned || dragRef.current?.active) return;
        scheduleClose();
      }}
    >
      <button
        ref={btnRef}
        type="button"
        className="biaoyue-outline-button"
        data-testid="outline-btn"
        data-pinned={pinned ? "true" : "false"}
        title="大纲"
        aria-label="大纲"
        aria-expanded={visible}
        onClick={() => setPinned((prev) => !prev)}
      >
        <svg
          viewBox="0 0 24 24"
          width="15"
          height="15"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M4 6h10M4 12h10M4 18h10M18 6h2M18 12h2M18 18h2" />
        </svg>
      </button>

      {visible && (
        <div
          ref={menuRef}
          className="biaoyue-outline-panel"
          data-pinned={pinned ? "true" : "false"}
          data-testid="outline-menu"
          role="menu"
          aria-label="文档大纲"
        >
          <div className="biaoyue-outline-head">
            <span className="biaoyue-outline-title">文档大纲</span>
            <span className="biaoyue-outline-hint">点击图标钉住</span>
          </div>
          {headings.length === 0 ? (
            <p className="biaoyue-outline-empty">无标题</p>
          ) : (
            <ul role="list" ref={listRef}>
              {indicatorTop !== null && (
                <div
                  className="biaoyue-outline-indicator"
                  data-testid="outline-drop-indicator"
                  aria-hidden="true"
                  style={{ top: `${indicatorTop}px` }}
                />
              )}
              {shownHeadings.map((heading, index) => (
                <li
                  key={
                    heading.line >= 0
                      ? `L${heading.line}`
                      : `D${docIndex.get(heading) ?? 0}`
                  }
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="biaoyue-outline-item"
                    data-testid={`outline-item-${index}`}
                    data-current={index === highlighted ? "true" : "false"}
                    data-level={heading.level}
                    data-dragging={
                      draggingHeading === heading ? "true" : "false"
                    }
                    style={{
                      paddingInlineStart: `${(heading.level - 1) * 12 + 10}px`,
                    }}
                    onPointerDown={(event) => onItemPointerDown(event, index)}
                    onPointerMove={onItemPointerMove}
                    onPointerUp={onItemPointerUp}
                    onPointerCancel={cancelDrag}
                    onClick={() => {
                      if (suppressClickRef.current) {
                        suppressClickRef.current = false;
                        return;
                      }
                      jump(heading, index);
                    }}
                  >
                    <span
                      className="biaoyue-outline-level"
                      data-outline-level={`H${heading.level}`}
                    >
                      {`H${heading.level}`}
                    </span>
                    <span className="biaoyue-outline-text">{heading.text}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {ghost && (
        <div
          className="biaoyue-outline-ghost"
          data-testid="outline-ghost"
          aria-hidden="true"
          style={{
            transform: `translate(${ghost.x}px, ${ghost.y}px)`,
          }}
        >
          <span className="biaoyue-outline-level">{`H${ghost.level}`}</span>
          <span className="biaoyue-outline-text">{ghost.text}</span>
        </div>
      )}
    </div>
  );
}
