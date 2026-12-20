import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { EditorView as CM } from "@codemirror/view";
import {
  applyOutlineOrder,
  clearOutlineOrder,
  extractHeadings,
  headingsFromDom,
  outlineChildrenEnd,
  outlineHeadingId,
  outlineHiddenByCollapse,
  outlineSectionRunEnd,
  outlineVisibleIndex,
  readOutlineOrder,
  reorderSections,
  writeOutlineOrder,
  type OutlineHeading,
} from "../../lib/outline";
import {
  OUTLINE_RESIZE_EDGES,
  resizeOutlineRect,
  resolveOutlineMaxH,
  resolveOutlineW,
} from "../../lib/outlineResize";
import { effectiveZoom, visualToLocal } from "../../lib/paneZoom";
import type { ResizeEdge } from "../../lib/previewAnchor";
import { getPanelEditorView } from "../../editors/editorRef";
import { useStore } from "../../stores/index";
import { useEditorStore } from "../../stores/editorStore";
import { useConfig } from "../../hooks/useConfig";

type OutlineMode = "edit" | "source" | "preview";

/** 拖动与点击的分界：位移不足 4px 仍按点击导航（AGENTS.md 硬约定）。 */
const DRAG_THRESHOLD_PX = 4;

/** 面板与窗格边缘的最小间距（窗格可用高 = 窗格高 - 本边距）。 */
const OUTLINE_PANE_MARGIN = 8;
/** 把手命中区厚度（与 search-float 同档：边 4px、角 10px）。 */
const HANDLE_EDGE = 4;
const HANDLE_CORNER = 10;

type OutlineHandleEdge = (typeof OUTLINE_RESIZE_EDGES)[number];

const RESIZE_HANDLE_STYLE: Record<OutlineHandleEdge, CSSProperties> = {
  e: {
    right: 0,
    top: HANDLE_CORNER,
    bottom: HANDLE_CORNER,
    width: HANDLE_EDGE,
  },
  s: {
    bottom: 0,
    left: HANDLE_CORNER,
    right: HANDLE_CORNER,
    height: HANDLE_EDGE,
  },
  se: { bottom: 0, right: 0, width: HANDLE_CORNER, height: HANDLE_CORNER },
  w: { left: 0, top: HANDLE_CORNER, bottom: HANDLE_CORNER, width: HANDLE_EDGE },
  sw: { bottom: 0, left: 0, width: HANDLE_CORNER, height: HANDLE_CORNER },
};

const RESIZE_HANDLE_CURSOR: Record<OutlineHandleEdge, string> = {
  e: "ew-resize",
  s: "ns-resize",
  se: "nwse-resize",
  w: "ew-resize",
  sw: "nesw-resize",
};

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
const SCROLL_OUTLINE_RESTORE_MS = 550;

function useScrollTop(
  previewContainer: HTMLElement | null,
  view: EditorView | null,
  onScrollStart?: () => void,
): { scrollTop: number; scrolling: boolean } {
  const [scrollTop, setScrollTop] = useState(0);
  const [scrolling, setScrolling] = useState(false);
  useEffect(() => {
    const el = previewContainer ?? view?.scrollDOM ?? null;
    if (!el) return;
    let frame = -1;
    let idleTimer = -1;
    const read = () => {
      frame = -1;
      setScrollTop(el.scrollTop);
    };
    const onScroll = () => {
      setScrolling(true);
      onScrollStart?.();
      if (idleTimer >= 0) window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        idleTimer = -1;
        setScrolling(false);
      }, SCROLL_OUTLINE_RESTORE_MS);
      if (frame < 0) frame = requestAnimationFrame(read);
    };
    read();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (frame >= 0) cancelAnimationFrame(frame);
      if (idleTimer >= 0) window.clearTimeout(idleTimer);
      setScrolling(false);
    };
  }, [previewContainer, view, onScrollStart]);
  return { scrollTop, scrolling };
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

  /**
   * 面板尺寸（会话内，重开回默认）。w/h 为 null 时表示未拖拽过：
   * 宽度回落配置 `outlineW`，高度由内容决定（仅受 max-height 约束）。
   */
  const [size, setSize] = useState<{ w: number | null; h: number | null }>({
    w: null,
    h: null,
  });
  /** 面板左缘相对窗格左缘的 x 偏移（西缘拖拽改写；0 = 默认锚在右侧）。 */
  const [xOffset, setXOffset] = useState(0);
  /**
   * 面板所在窗格（.biaoyue-outline 的父级）的矩形，由 ResizeObserver 维护。
   * left 供西缘拖拽钳制不越窗格左界；height 供 max-height 取窗格可用高。
   */
  const [paneRect, setPaneRect] = useState<{ left: number; height: number }>({
    left: 0,
    height: 0,
  });
  /** 缩放手柄拖拽中：面板禁文本选择（#2016），松手/取消恢复。 */
  const [resizing, setResizing] = useState(false);
  const resizeDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    rect: { x: number; y: number; w: number; h: number };
    edge: ResizeEdge;
    /** 拖拽期实时尺寸（落定写配置取此值，不取拖拽起点）。 */
    current: { w: number; h: number };
  } | null>(null);

  const visible = pinned || hovering;

  // 尺寸配置（editor-surface-batch28 / B.1）：宽度初值与高度上限均落配置，
  // 缺省（老用户）回落既有常量，行为与现状一致。
  const outlineW = useEditorStore((s) => s.config.outlineW);
  const outlineMaxH = useEditorStore((s) => s.config.outlineMaxH);
  const { scheduleSave } = useConfig();

  // 关爱缩放（#2043）：paneRect 由 getBoundingClientRect 取得（视觉像素），
  // 而内联 maxHeight / size 是本地像素；测量时一并读有效缩放供渲染期换算。
  const [panelZoom, setPanelZoom] = useState(1);
  const paneLocalHeight = visualToLocal(paneRect.height, panelZoom);
  /** 窗格上一帧高度（本地像素）：用于识别窗格真实变化，避免仅缩放变化误清拖后高度。 */
  const prevPaneLocalHeightRef = useRef(0);

  // 窗格变化即清掉拖后写死高度（#2229）：拖拽落定写死 size.h 后，窗格变矮 / 变高
  // 时面板高度须跟随窗格，不得停在拖后值。清空 size.h 后面板回到「内容高 + maxHeight
  // 约束」，而 maxHeight 已随窗格可用高更新，故高度自然跟随窗格。
  useEffect(() => {
    if (!visible) return;
    const prev = prevPaneLocalHeightRef.current;
    prevPaneLocalHeightRef.current = paneLocalHeight;
    if (prev === 0 || paneLocalHeight === prev) return;
    setSize((s) => (s.h === null ? s : { ...s, h: null }));
  }, [visible, paneLocalHeight]);

  // 重开回默认尺寸：面板关闭即丢会话内尺寸（与搜索浮窗 sessionHeight 同语义）。
  // 折叠态同为会话内（design.md D1：不持久、重开全展开），一并清空。
  useEffect(() => {
    if (!visible) return;
    return () => {
      setSize({ w: null, h: null });
      setXOffset(0);
      setCollapsed(new Set());
    };
  }, [visible]);

  // 窗格矩形：面板的 offsetParent 是触发钮包装 .biaoyue-outline（28×28），
  // 不是窗格；真正的窗格是 .biaoyue-outline 的父级（ContentArea 根，height:100%）。
  // 窗格变矮 / 变宽时同步更新，供 max-height 取窗格可用高、西缘拖拽钳制左界。
  useEffect(() => {
    if (!visible) return;
    const pane = wrapRef.current?.parentElement ?? null;
    if (!pane) return;
    const measure = () => {
      const rect = pane.getBoundingClientRect();
      setPaneRect({ left: rect.left, height: rect.height });
      if (menuRef.current) {
        setPanelZoom(effectiveZoom(menuRef.current));
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [visible]);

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
   * 折叠态（editor-surface-batch28 / A.1）：组件内 `Set`，会话内有效，重开全展开。
   * 存的是 `shownHeadings` 里的下标（拖拽顺序 / 保存顺序变化时随之重算），仅用于
   * 过滤 `shownHeadings`，不改文档、不改 `headings` 数据、不持久。
   */
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [hoveredIndex, setHoveredIndex] = useState(-1);
  /** 有子级才显示折叠箭头：子级区间末尾 > 自身即存在更深层后代。 */
  const hasChildren = useCallback(
    (index: number) =>
      index >= 0 &&
      index < shownHeadings.length &&
      outlineChildrenEnd(shownHeadings, index) > index,
    [shownHeadings],
  );
  /** 折叠过滤后的可见项；折叠隐藏的子级不参与渲染与 currentIndex 跟随。 */
  const visibleHeadings = useMemo(() => {
    if (collapsed.size === 0) return shownHeadings;
    const hidden = outlineHiddenByCollapse(shownHeadings, collapsed);
    return shownHeadings.filter((_, index) => !hidden.has(index));
  }, [shownHeadings, collapsed]);
  /** 可见项在 `shownHeadings` 中的下标（折叠态与 data-* 属性按它判定，避免过滤后错位）。 */
  const visibleSourceIndexes = useMemo(() => {
    if (collapsed.size === 0) return shownHeadings.map((_, index) => index);
    const hidden = outlineHiddenByCollapse(shownHeadings, collapsed);
    const indexes: number[] = [];
    shownHeadings.forEach((_, index) => {
      if (!hidden.has(index)) indexes.push(index);
    });
    return indexes;
  }, [shownHeadings, collapsed]);
  /** 切换某项折叠态；无子级不响应。 */
  const toggleCollapse = useCallback(
    (index: number) => {
      if (!hasChildren(index)) return;
      setCollapsed((prev) => {
        const next = new Set(prev);
        if (next.has(index)) next.delete(index);
        else next.add(index);
        return next;
      });
    },
    [hasChildren],
  );

  /**
   * 滚动位置（#1840 / E-10 滚动高亮）：编辑/源码取 CM6 scrollDOM 的 scrollTop，
   * 预览取共享容器 `.content-scroll` 的 scrollTop。滚动不冒泡，直接订阅元素；
   * rAF 合帧避免每像素一次重算。
   */
  // 滚动期间关闭悬停态（钉住态保留，但 CSS 在滚动期一并无缝隐藏整个入口）。
  const closeHoverOnScroll = useCallback(() => {
    cancelClose();
    setHovering(false);
  }, [cancelClose]);
  const { scrollTop, scrolling } = useScrollTop(
    mode === "preview" ? container : null,
    mode === "preview" ? null : view,
    closeHoverOnScroll,
  );

  const currentIndex = useMemo(() => {
    if (visibleHeadings.length === 0) return -1;
    if (mode === "preview") {
      const top = container?.getBoundingClientRect().top ?? 0;
      return visibleHeadings.findIndex((heading) => {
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
        return outlineVisibleIndex(shownHeadings, collapsed, i);
      }
    }
    return 0;
  }, [
    shownHeadings,
    visibleHeadings,
    collapsed,
    mode,
    view,
    container,
    scrollTop,
  ]);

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

  const onResizePointerDown = useCallback(
    (edge: ResizeEdge, event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      const panel = menuRef.current;
      if (!panel) return;
      // 拖拽期间面板禁文本选择（#2016）：把手 pointerdown 起即抑制，松手/取消恢复。
      // preventDefault 兜底原生拖选；user-select 覆盖拖拽路径扫过的列表文字。
      event.preventDefault();
      const rect = panel.getBoundingClientRect();
      // 关爱缩放（#2043）：rect 是视觉像素，内联 size 是本地像素，捕获时 ÷scale。
      const zoom = effectiveZoom(panel);
      resizeDragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        rect: {
          x: visualToLocal(rect.left, zoom),
          y: visualToLocal(rect.top, zoom),
          w: visualToLocal(rect.width, zoom),
          h: visualToLocal(rect.height, zoom),
        },
        edge,
        current: {
          w: visualToLocal(rect.width, zoom),
          h: visualToLocal(rect.height, zoom),
        },
      };
      setResizing(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [],
  );

  const onResizePointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const drag = resizeDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const panel = menuRef.current;
      if (!panel) return;
      const zoom = effectiveZoom(panel);
      const dx = visualToLocal(event.clientX - drag.startX, zoom);
      const dy = visualToLocal(event.clientY - drag.startY, zoom);
      const paneZoom = {
        left: visualToLocal(paneRect.left, zoom),
        height: visualToLocal(paneRect.height, zoom),
      };
      const next = resizeOutlineRect(drag.edge, drag.rect, dx, dy, {
        left: paneZoom.left,
        height: paneZoom.height,
      });
      drag.current = { w: next.w, h: next.h };
      setSize({ w: next.w, h: next.h });
      // 右缘锚死由 CSS right:0 天然成立（width 增大只左移）；x 偏移仅用于
      // 西缘拖过窗格左界时右移补偿，钳回窗格内（design.md D2）。
      setXOffset(Math.max(0, paneZoom.left - next.x));
    },
    [paneRect.left, paneRect.height],
  );

  const endResizeDrag = useCallback(() => {
    const drag = resizeDragRef.current;
    resizeDragRef.current = null;
    setResizing(false);
    if (!drag) return;
    // 关爱缩放（#2043）：拖拽态高度上限按窗格可用高，可能超过配置上限；
    // 落定写配置时须先钳回 [120,1200]，否则越界值会被 Rust 校验拒绝。
    const w = resolveOutlineW(Math.round(drag.current.w));
    const h = resolveOutlineMaxH(Math.round(drag.current.h));
    const config = useEditorStore.getState().config;
    if (config.outlineW === w && config.outlineMaxH === h) return;
    useEditorStore.getState().setConfig({ outlineW: w, outlineMaxH: h });
    scheduleSave();
  }, [scheduleSave]);

  const onResizePointerUp = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const drag = resizeDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      endResizeDrag();
    },
    [endResizeDrag],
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

      // 落点指示条随指针连续移动（E-10「随指针位置实时移动」）：以指针在列表
      // 内容盒内的相对 Y 定位并夹进内容高度，而非吸附离散行边界——后者会与
      // 连续跟随指针的 ghost 相位错开，造成方向性间距漂移（#1839）。
      const listEl = listRef.current;
      // 关爱缩放（#2043 / E-10 指示条缩放）：指针偏移与 ghost 偏移都是视觉像素，
      // 而指示条 top / ghost translate 是 scale 容器内的本地像素；不换算会随指针
      // 线性漂移。panelZoom 由面板测量 effect 维护，与指针同帧。
      if (listEl) {
        const ulRect = listEl.getBoundingClientRect();
        // scrollHeight 本是本地像素，仅视觉兜底值（ulRect.height）需换算。
        const listHeight =
          listEl.scrollHeight || visualToLocal(ulRect.height, panelZoom);
        const pointerTop = Math.max(
          0,
          Math.min(
            visualToLocal(event.clientY - ulRect.top, panelZoom),
            listHeight,
          ),
        );
        setIndicatorTop(pointerTop);
      }

      // ghost 与指示条同源跟随指针，保持恒定间距（不再只在落点变化时更新）。
      setGhost({
        text: drag.moved.text,
        level: drag.moved.level,
        x: visualToLocal(event.clientX + 12, panelZoom),
        y: visualToLocal(event.clientY + 14, panelZoom),
      });

      if (next.every((heading, i) => heading === drag.order[i])) return;
      drag.order = next;
      setDragOrder(next);
    },
    [panelZoom],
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
      // 钉住后点击外部不收起：仅再次点击图钉或 Esc 关闭（#1984）。
      if (pinned) return;
      const target = event.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (btnRef.current?.contains(target)) return;
      setPinned(false);
      setHovering(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [visible, pinned]);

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

  // 列表跟随当前标题（#1990）：高亮项越界时滚进可视区；nearest 保证已可见不动。
  // 拖拽重排 / 面板缩放手柄进行中跳过，避免跟随与用户操作抢滚动。
  useEffect(() => {
    if (!visible || highlighted < 0) return;
    if (dragRef.current || resizeDragRef.current) return;
    const list = listRef.current;
    if (!list) return;
    const item = list.querySelector<HTMLElement>(
      `[data-testid="outline-item-${highlighted}"]`,
    );
    item?.scrollIntoView({ block: "nearest" });
  }, [visible, highlighted]);

  // 没有大纲就没有入口：一个点开是「无标题」的按钮只是噪声。
  if (headings.length === 0) return null;

  return (
    <div
      ref={wrapRef}
      className="biaoyue-outline"
      data-testid="outline-wrap"
      data-scrolling={scrolling ? "true" : undefined}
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
          style={{
            width: `${size.w ?? resolveOutlineW(outlineW)}px`,
            // 高度上限分态（design-system:§3）：默认态（未拖拽过，size.h === null）
            // 受配置上限约束（缺省 420 档）；拖拽态放宽到窗格可用高，可拉高至接近窗格底。
            // 两态都再与窗格可用高取较小者，避免拖高后溢出窗格。
            maxHeight: `${
              paneLocalHeight > 0
                ? Math.min(
                    size.h !== null
                      ? paneLocalHeight
                      : resolveOutlineMaxH(outlineMaxH),
                    Math.max(
                      OUTLINE_PANE_MARGIN,
                      paneLocalHeight - OUTLINE_PANE_MARGIN,
                    ),
                  )
                : resolveOutlineMaxH(outlineMaxH)
            }px`,
            // 西缘拖拽的 x 偏移：面板右缘锚死（CSS right:0），左缘随拖拽左移。
            // 关爱缩放（#2043）：xOffset 是本地像素，但面板在 scale 容器内，
            // translateX 会被容器再放大；÷scale 后位移才等于指针视觉位移。
            ...(xOffset !== 0
              ? {
                  transform: `translateX(${visualToLocal(
                    xOffset,
                    panelZoom,
                  )}px)`,
                }
              : null),
            ...(size.h !== null ? { height: `${size.h}px` } : null),
            ...(resizing ? { userSelect: "none" as const } : null),
          }}
        >
          <div className="biaoyue-outline-head">
            <span className="biaoyue-outline-title">文档大纲</span>
            <span className="biaoyue-outline-hint">点击图标钉住</span>
          </div>
          {headings.length === 0 ? (
            <p className="biaoyue-outline-empty">无标题</p>
          ) : (
            <ul role="list" ref={listRef} className="biaoyue-outline-list">
              {indicatorTop !== null && (
                <div
                  className="biaoyue-outline-indicator"
                  data-testid="outline-drop-indicator"
                  aria-hidden="true"
                  style={{ top: `${indicatorTop}px` }}
                />
              )}
              {visibleHeadings.map((heading, index) => (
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
                    data-collapsed={
                      collapsed.has(visibleSourceIndexes[index])
                        ? "true"
                        : "false"
                    }
                    style={{
                      paddingInlineStart: `${(heading.level - 1) * 12 + 10}px`,
                    }}
                    onPointerDown={(event) => onItemPointerDown(event, index)}
                    onPointerMove={onItemPointerMove}
                    onPointerUp={onItemPointerUp}
                    onPointerCancel={cancelDrag}
                    onMouseEnter={() => setHoveredIndex(index)}
                    onMouseLeave={() =>
                      setHoveredIndex((prev) => (prev === index ? -1 : prev))
                    }
                    onClick={(event) => {
                      if (suppressClickRef.current) {
                        suppressClickRef.current = false;
                        return;
                      }
                      // 折叠触发挂在条目层：按钮的 pointer capture 会把 span 的
                      // pointerup/click 重定向回按钮，span 自身收不到点击。按落点
                      // 是否在层级徽标内判定（design.md D1：点击徽标折叠）。
                      const sourceIndex = visibleSourceIndexes[index];
                      if (hasChildren(sourceIndex)) {
                        const badge = event.currentTarget.querySelector(
                          ".biaoyue-outline-level",
                        );
                        const rect = badge?.getBoundingClientRect();
                        if (
                          rect &&
                          event.clientX >= rect.left &&
                          event.clientX <= rect.right &&
                          event.clientY >= rect.top &&
                          event.clientY <= rect.bottom
                        ) {
                          event.stopPropagation();
                          toggleCollapse(sourceIndex);
                          return;
                        }
                      }
                      jump(heading, index);
                    }}
                  >
                    <span
                      className="biaoyue-outline-level"
                      data-outline-level={`H${heading.level}`}
                      data-collapsible={
                        hasChildren(visibleSourceIndexes[index])
                          ? "true"
                          : "false"
                      }
                      data-expanded={
                        collapsed.has(visibleSourceIndexes[index])
                          ? "false"
                          : "true"
                      }
                    >
                      {hasChildren(visibleSourceIndexes[index]) &&
                      hoveredIndex === index ? (
                        <svg
                          className="biaoyue-outline-chevron"
                          viewBox="0 0 24 24"
                          width="12"
                          height="12"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                          data-expanded={
                            collapsed.has(visibleSourceIndexes[index])
                              ? "false"
                              : "true"
                          }
                        >
                          <path d="M6 9l6 6 6-6" />
                        </svg>
                      ) : (
                        `H${heading.level}`
                      )}
                    </span>
                    <span className="biaoyue-outline-text">{heading.text}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {OUTLINE_RESIZE_EDGES.map((edge) => (
            <div
              key={edge}
              className="biaoyue-outline-resize-handle"
              data-edge={edge}
              data-testid={`outline-resize-${edge}`}
              aria-hidden="true"
              onPointerDown={(event) => onResizePointerDown(edge, event)}
              onPointerMove={onResizePointerMove}
              onPointerUp={onResizePointerUp}
              onPointerCancel={onResizePointerUp}
              style={{
                cursor: RESIZE_HANDLE_CURSOR[edge],
                ...RESIZE_HANDLE_STYLE[edge],
              }}
            />
          ))}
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
