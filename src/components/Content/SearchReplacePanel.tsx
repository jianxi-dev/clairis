import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { EditorView } from "@codemirror/view";
import {
  searchScan,
  searchHitSnippetWithRange,
  splitSearchBlocks,
  type SearchScanHit,
} from "../../lib/searchScan";
import {
  isMarkdownTable,
  plainTableSnippet,
} from "../../lib/searchSnippetText";
import {
  applyReplaceChanges,
  buildReplaceChanges,
} from "../../lib/searchReplace";
import { RESIZE_EDGES, type ResizeEdge } from "../../lib/previewAnchor";
import { findPreviewMatchNode } from "../../lib/previewLocate";
import { applyPreviewHits, clearPreviewHits } from "../../lib/previewLocate";
import {
  SEARCH_FLOAT_DEFAULT_W,
  SEARCH_FLOAT_MIN,
  resolveSearchFloatW,
  resizeSearchFloat,
} from "../../lib/searchFloatResize";
import { effectiveZoom, localToVisual, visualToLocal } from "../../lib/paneZoom";
import {
  DOUBLE_CLICK_THRESHOLD_PX,
  shouldToggleTitleCollapse,
} from "../../lib/searchTitleCollapse";
import { activateLocalContext } from "../../lib/shortcuts";
import {
  localDigitLabel,
  localPickDigit,
} from "../../lib/keybindings/localHotkeys";
import { renderInlineWithHit } from "../../renderers/inline";
import Icon from "../Icon";
import { useSearchFloatStore } from "../../stores/searchFloat";
import { useEditorStore } from "../../stores/editorStore";
import { useConfig } from "../../hooks/useConfig";
import { getEditorView } from "../../editors/editorRef";
import { setSearchHighlight } from "../../editors/searchHighlight";
import type { EditorMode, SearchPanelDefaultPos } from "../../types";

const BLOCK_TYPE_LABELS: Record<string, string> = {
  heading: "标题",
  paragraph: "段落",
  fencedCode: "代码块",
  blockquote: "引用",
  list: "列表",
  frontmatter: "前置元数据",
  thematicBreak: "分隔线",
};

/** 与 shortcuts.ts 的 local-search-row-pick 条目一致。 */
const LOCAL_CONTEXT = "搜索浮窗打开且焦点在浮窗内";
/** 与 shortcuts.ts 的 local-search-arrow 条目一致。 */
const FRONT_CONTEXT = "搜索浮窗打开且前台可见";

/** 默认位置三档（左 / 右）距宿主边缘的边距。 */
const EDGE_MARGIN = 24;
const DRAG_THRESHOLD_PX = 3;
/**
 * 双击标题栏 vs 拖动标题栏移动的意图区分阈值（#1853 / D8 / #1985）。
 * 阈值常量与判定函数已抽到 `lib/searchTitleCollapse.ts`（纯函数 + 单测）；
 * 此处保留常量仅为缩放把手的 3px 起拖（与移动标题栏的起拖阈值解耦）。
 * 移动标题栏的起拖条件改为 `> DOUBLE_CLICK_THRESHOLD_PX`：位移 ≤4px 不拖、
 * 仍算双击意图，避免 (3,4] 区间「既起拖又算点击」的抖动（#1985）。
 */

/**
 * 8 向手柄的命中区与光标（呈现层，与 FloatingPreview 同构；
 * 几何计算不在此处——一律走 previewAnchor 的 resizeSearchFloat）。
 */
const RESIZE_HANDLE_CURSOR: Record<ResizeEdge, string> = {
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
};

/**
 * 缩放手柄只占真正的边框条：边 4px、角 10px（#1745）。
 *
 * 旧值（边 8px、角 16px）把标题栏两端与顶边盖住——从标题栏左端按下会命中
 * 左上角手柄，左拖走「西边缩放」：x 变小、宽度变大、东边锚死，表现为
 * 「拖窗越拖越宽」。收窄后标题栏主体（含抓手图标与标题文字）稳定走移动，
 * 只有贴边 4px / 贴角 10px 才缩放；桌面鼠标仍可稳定命中边框。
 */
const RESIZE_HANDLE_STYLE: Record<ResizeEdge, CSSProperties> = {
  n: { top: 0, left: 12, right: 12, height: 4 },
  s: { bottom: 0, left: 12, right: 12, height: 4 },
  e: { right: 0, top: 12, bottom: 12, width: 4 },
  w: { left: 0, top: 12, bottom: 12, width: 4 },
  ne: { top: 0, right: 0, width: 10, height: 10 },
  nw: { top: 0, left: 0, width: 10, height: 10 },
  se: { bottom: 0, right: 0, width: 10, height: 10 },
  sw: { bottom: 0, left: 0, width: 10, height: 10 },
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/**
 * 焦点是否在浮窗之外的普通可编辑元素内（属性 / 设置面板输入框等）。
 * 此时 ↑↓ 归该输入框（光标移动 / 输入历史），搜索换选不劫持。
 * CM6 正文本身也是 contenteditable，但它是 #1851 主场景（编辑器焦点），
 * 故 `.cm-editor` 内的焦点不算普通输入框，继续拦截。
 */
function isPlainEditableFocus(): boolean {
  const active = document.activeElement as HTMLElement | null;
  if (active === null || active === document.body) return false;
  if (active.closest(".cm-editor") !== null) return false;
  return (
    active.tagName === "INPUT" ||
    active.tagName === "TEXTAREA" ||
    active.tagName === "SELECT" ||
    active.isContentEditable
  );
}

/** 结果行上下文片段半径，与 searchHitSnippet 的默认一致。 */
const SNIPPET_RADIUS = 44;

export const SEARCH_FLOAT_MAX_ROWS = 9;

/** 状态栏在「指针离开 + 失焦」同时满足后的自动隐藏延迟（S-6 / D2）。 */
const STATUS_BAR_HIDE_DELAY_MS = 2000;

interface SearchFloatStatusBarProps {
  rootRef: { current: HTMLDivElement | null };
}

function SearchFloatStatusBar({ rootRef }: SearchFloatStatusBarProps) {
  const [visible, setVisible] = useState(true);
  const pointerInRef = useRef(false);
  const focusInRef = useRef(true);
  const hideTimerRef = useRef<number | null>(null);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const show = useCallback(() => {
    clearHideTimer();
    setVisible(true);
  }, [clearHideTimer]);

  const scheduleHide = useCallback(() => {
    clearHideTimer();
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      if (!pointerInRef.current && !focusInRef.current) {
        setVisible(false);
      }
    }, STATUS_BAR_HIDE_DELAY_MS);
  }, [clearHideTimer]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onFocusIn = () => {
      focusInRef.current = true;
      show();
    };
    const onFocusOut = (event: FocusEvent) => {
      if (!root.contains(event.relatedTarget as Node | null)) {
        focusInRef.current = false;
        scheduleHide();
      }
    };
    const onPointerEnter = () => {
      pointerInRef.current = true;
      show();
    };
    const onPointerLeave = () => {
      pointerInRef.current = false;
      scheduleHide();
    };
    root.addEventListener("focusin", onFocusIn);
    root.addEventListener("focusout", onFocusOut);
    root.addEventListener("pointerenter", onPointerEnter);
    root.addEventListener("pointerleave", onPointerLeave);
    return () => {
      clearHideTimer();
      root.removeEventListener("focusin", onFocusIn);
      root.removeEventListener("focusout", onFocusOut);
      root.removeEventListener("pointerenter", onPointerEnter);
      root.removeEventListener("pointerleave", onPointerLeave);
    };
  }, [rootRef, show, scheduleHide, clearHideTimer]);

  return (
    <div
      className={`search-float-statusbar${
        visible ? "" : " search-float-statusbar-hidden"
      }`}
      data-testid="search-float-statusbar"
    >
      ↑↓ 切换 · ↵ 定位选中 · ⌘1~9 直达 · Esc 关闭
    </div>
  );
}

interface Placement {
  x: number;
  y: number;
  width: number;
}

interface DragStateBase {
  pointerId: number;
  startX: number;
  startY: number;
  origX: number;
  origY: number;
  width: number;
  height: number;
  active: boolean;
}

type DragState = DragStateBase &
  ({ mode: "move"; edge: null } | { mode: "resize"; edge: ResizeEdge });

interface HoverAnchor {
  index: number;
  x: number;
  y: number;
  altX: number;
  bounds: { left: number; top: number; right: number; bottom: number };
}

interface SearchReplacePanelProps {
  open: boolean;
  content: string;
  mode: EditorMode;
  defaultPos: SearchPanelDefaultPos;
  container: HTMLElement | null;
  panelId: string;
}

export default function SearchReplacePanel({
  open,
  content,
  mode,
  defaultPos,
  container,
  panelId,
}: SearchReplacePanelProps) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [prevQuery, setPrevQuery] = useState(query);
  const [collapsed, setCollapsed] = useState(false);
  const [placement, setPlacement] = useState<Placement | null>(null);
  // 拖拽高度只在本次打开周期内覆盖默认高度；重开即回自适应。
  const [sessionHeight, setSessionHeight] = useState<number | null>(null);
  const [replacement, setReplacement] = useState("");
  const [replaceMode, setReplaceMode] = useState(false);
  const [status, setStatus] = useState("");
  const [hover, setHover] = useState<HoverAnchor | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [wasOpen, setWasOpen] = useState(open);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  // 缩放 / 移动拖拽中：文档级禁文本选择（#2034），松手 / 取消 / 丢捕获统一恢复。
  const draggingRef = useRef(false);
  // 最近一次 tap 的指针位移与是否起拖，供标题栏 dblclick 判定（#1853 / #1985）。
  const lastTapMoveRef = useRef(0);
  const prevTapDraggedRef = useRef(false);
  const lastTapDraggedRef = useRef(false);
  const prevOpenRef = useRef(false);
  const rowRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const resultsRef = useRef<HTMLDivElement>(null);
  const [resultsMaxHeight, setResultsMaxHeight] = useState(0);
  const [firstVisibleIndex, setFirstVisibleIndex] = useState(0);
  const firstVisibleIndexRef = useRef(0);

  const close = useCallback(() => {
    useSearchFloatStore.getState().close(panelId);
  }, [panelId]);

  const hits = useMemo(() => searchScan(content, query), [content, query]);

  // 正文搜索命中持久高亮（#1841）：把命中区间派发给 CM6 正文装饰字段。
  // 预览态 / 空查询 / 浮窗关闭时清除，避免编辑态残留。既有 locate / 替换逻辑不变。
  // 去重键必须纳入派发的全部依赖（mode / open）：编辑↔预览回环后 ranges 不变，
  // 若键只由 ranges 组成会命中旧键早退、不重派，编辑器字段仍是 null → 无高亮
  // （#2031）。预览态 / 关闭的 null 派发保持幂等（键同为 "off"）。
  const appliedKeyRef = useRef("null");
  useEffect(() => {
    const view = getEditorView(panelId);
    if (!view) return;
    const active = open && mode !== "preview" && query.trim() !== "";
    const ranges = active
      ? hits.map((hit) => ({ from: hit.from, to: hit.to }))
      : null;
    const key =
      ranges !== null
        ? `on|${ranges.map((range) => `${range.from}:${range.to}`).join(",")}`
        : "off";
    if (key === appliedKeyRef.current) return;
    appliedKeyRef.current = key;
    view.dispatch({ effects: setSearchHighlight.of(ranges) });
  }, [hits, open, mode, panelId, query]);

  // 预览态正文命中持久高亮（editor-surface-batch27 C.1 / design D5）：预览是
  // 渲染 HTML，无 CM 装饰层，改在 `.preview-content` 内注入 `<mark>`。查询变化 /
  // 一键清空 / 重开清词 / 关闭浮窗 / 切换模式都经此 effect 清理，不残留、不泄漏
  // 到编辑态。去抖键与编辑态同源（query + content + mode + open），避免 React
  // 重渲染重复包裹。
  const previewAppliedKeyRef = useRef("null");
  useEffect(() => {
    const root = container?.querySelector<HTMLElement>(".preview-content");
    if (!root) return;
    const active = open && mode === "preview" && query.trim() !== "";
    const key = active ? `${query.trim()}|${content}` : "null";
    if (key === previewAppliedKeyRef.current) return;
    previewAppliedKeyRef.current = key;
    if (!active) {
      clearPreviewHits(root);
      return;
    }
    applyPreviewHits(root, query.trim());
  }, [container, open, mode, query, content]);
  const blocks = useMemo(() => splitSearchBlocks(content), [content]);
  const snippetHits = useMemo(
    () =>
      hits.map((hit) =>
        searchHitSnippetWithRange(content, hit, SNIPPET_RADIUS, blocks),
      ),
    [content, hits, blocks],
  );
  // 只有表格块在展示层文本化：命中区间经映射换算，高亮落点不变。
  const tableBlocks = useMemo(
    () =>
      new Set(
        blocks
          .filter((block) => isMarkdownTable(block.text))
          .map((b) => b.index),
      ),
    [blocks],
  );
  const displaySnippets = useMemo(
    () =>
      hits.map((hit, index) => {
        const entry = snippetHits[index];
        const raw = entry?.snippet ?? hit.context;
        if (!tableBlocks.has(hit.blockIndex)) {
          return { snippet: raw, hit: entry?.hit };
        }
        const plain = plainTableSnippet(raw);
        const range = entry?.hit;
        return {
          snippet: plain.text,
          hit: range
            ? { from: plain.map[range.from], to: plain.map[range.to] }
            : undefined,
        };
      }),
    [hits, snippetHits, tableBlocks],
  );
  const safeSelected =
    hits.length === 0 ? -1 : Math.min(selected, hits.length - 1);

  /** ↑↓ 换选：根节点 capture 与浮窗前台（焦点在编辑器）两条路径共用。 */
  const stepSelected = useCallback(
    (delta: number) =>
      setSelected((s) => Math.min(hits.length - 1, Math.max(0, s + delta))),
    [hits.length],
  );

  if (prevQuery !== query) {
    setPrevQuery(query);
    setSelected(0);
    // 重新输入关键词 → 从收起态展开（#1853）。
    setCollapsed(false);
  }

  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      // 重开即清关键词（#1994）：输入框为空、结果区 0 节点、正文高亮随 query
      // 清空由 #1841 的 effect 自动清除。prevQuery 同步清空，避免下一渲染
      // 被 `prevQuery !== query` 分支用旧值回写。位置（placement）与尺寸
      // （sessionHeight 除外——既有「重开回自适应」语义）不动。
      setQuery("");
      setPrevQuery("");
      setHover(null);
      setHoverPos(null);
      setSelected(0);
      setSessionHeight(null);
      setCollapsed(false);
    } else {
      setStatus("");
    }
  }

  const locate = useCallback(
    (hit: SearchScanHit, ordinal: number) => {
      if (mode === "preview") {
        const preview =
          container?.querySelector<HTMLElement>(".preview-content");
        if (!preview) return;
        // 按序数定位第 ordinal 处命中：与 ⌘N target / Enter / 点击的选中 index 对齐。
        const target = findPreviewMatchNode(preview, hit.text, ordinal);
        target?.scrollIntoView({ behavior: "auto", block: "center" });
        return;
      }
      const view = getEditorView(panelId);
      if (!view) return;
      view.dispatch({
        selection: { anchor: hit.from, head: hit.to },
        effects: EditorView.scrollIntoView(hit.from, { y: "center" }),
      });
      view.focus();
      // 焦点落回浮窗外会让根的 capture 键处理与局部键上下文一起失效，↑↓ 随之失灵。
      inputRef.current?.focus();
    },
    [mode, container, panelId],
  );

  // 结果区首个完整可见行：键位列显示与 ⌘N 直达共用这一份索引，避免两处各算导致所见与所绑不一致。
  const syncFirstVisible = useCallback(() => {
    const el = resultsRef.current;
    if (!el) return;
    const rowEls = el.querySelectorAll<HTMLElement>(".search-float-hit");
    if (rowEls.length === 0) {
      firstVisibleIndexRef.current = 0;
      setFirstVisibleIndex((prev) => (prev === 0 ? prev : 0));
      return;
    }
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const top = rect.top + (parseFloat(style.paddingTop) || 0);
    const bottom = rect.bottom - (parseFloat(style.paddingBottom) || 0);
    let first = -1;
    for (let i = 0; i < rowEls.length; i++) {
      const r = rowEls[i].getBoundingClientRect();
      if (r.top >= top - 1 && r.bottom <= bottom + 1) {
        first = i;
        break;
      }
    }
    if (first < 0) {
      // 容器内没有完整行（行高超过容器）时退化为首个越过顶部的行。
      for (let i = 0; i < rowEls.length; i++) {
        const r = rowEls[i].getBoundingClientRect();
        if (r.bottom > top) {
          first = i;
          break;
        }
      }
    }
    if (first < 0) first = 0;
    firstVisibleIndexRef.current = first;
    setFirstVisibleIndex((prev) => (prev === first ? prev : first));
  }, []);

  useEffect(() => {
    const el = resultsRef.current;
    if (!el) return;
    let raf = 0;
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        syncFirstVisible();
      });
    };
    syncFirstVisible();
    el.addEventListener("scroll", schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", schedule);
      observer.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [syncFirstVisible, open, collapsed, query, content, mode, replaceMode]);

  const keyTextFor = useCallback(
    (index: number): string => {
      if (index === safeSelected) return "↵";
      const rel = index - firstVisibleIndex;
      return rel >= 0 && rel < SEARCH_FLOAT_MAX_ROWS
        ? localDigitLabel("local-search-row-pick", rel)
        : "";
    },
    [safeSelected, firstVisibleIndex],
  );

  const canReplace = mode !== "preview";
  const hoverPreviewEnabled =
    useEditorStore((s) => s.config.searchHoverPreview) ?? false;
  // 宽度配置（editor-surface-batch28 / C.1）：placement 为 null（默认态）时取
  // searchFloatW；缺省（老用户）回落既有 300，行为与现状一致。
  const searchFloatW = useEditorStore((s) => s.config.searchFloatW);
  const { scheduleSave } = useConfig();

  const toggleReplace = () => {
    if (!canReplace) return;
    const next = !replaceMode;
    setReplaceMode(next);
    if (!next) {
      setReplacement("");
      setHover(null);
      setHoverPos(null);
    }
  };

  const replaceOne = () => {
    const view = getEditorView(panelId);
    const hit = hits[safeSelected];
    if (!view || !hit) return;
    const changes = buildReplaceChanges([hit], replacement);
    if (changes.length === 0) return;
    const nextContent = applyReplaceChanges(content, changes);
    const nextHits = searchScan(nextContent, query);
    const nextFrom = hit.from + replacement.length;
    let nextIndex = nextHits.findIndex((h) => h.from >= nextFrom);
    if (nextIndex < 0) nextIndex = Math.max(0, nextHits.length - 1);
    const nextHit = nextHits[nextIndex];
    setSelected(nextHits.length > 0 ? nextIndex : 0);
    setHover(null);
    setHoverPos(null);
    view.dispatch(
      nextHit
        ? { changes, selection: { anchor: nextHit.from, head: nextHit.to } }
        : { changes },
    );
  };

  const replaceAll = () => {
    const view = getEditorView(panelId);
    if (!view || hits.length === 0) return;
    const changes = buildReplaceChanges(hits, replacement);
    if (changes.length === 0) return;
    view.dispatch({ changes });
    setSelected(0);
    setHover(null);
    setHoverPos(null);
    setStatus(`已替换 ${changes.length} 处`);
  };

  const buildHover = useCallback(
    (index: number, rowEl: HTMLElement): HoverAnchor | null => {
      if (!container) return null;
      const b = container.getBoundingClientRect();
      const r = rowEl.getBoundingClientRect();
      return {
        index,
        x: r.right + 8,
        y: r.top,
        altX: r.left,
        bounds: { left: b.left, top: b.top, right: b.right, bottom: b.bottom },
      };
    },
    [container],
  );

  /** 右 1/3 判定：指针 x ≥ 行宽 2/3 才唤出预览卡，左 2/3 不唤出（enter / move 共用）。 */
  const isRightThird = (
    event: ReactMouseEvent<HTMLElement>,
    rowEl: HTMLElement,
  ) => {
    const r = rowEl.getBoundingClientRect();
    return event.clientX >= r.left + r.width * (2 / 3);
  };

  const onHitMouseEnter = (
    event: ReactMouseEvent<HTMLElement>,
    index: number,
  ) => {
    setSelected(index);
    if (!canReplace) return;
    if (!hoverPreviewEnabled) {
      setHover(null);
      return;
    }
    // 进入即判区间：左 2/3 直接进入不挂卡，不依赖随后的 mousemove 纠正。
    if (!isRightThird(event, event.currentTarget)) {
      setHover(null);
      return;
    }
    setHoverPos(null);
    setHover(buildHover(index, event.currentTarget));
  };

  const onHitMouseMove = (
    event: ReactMouseEvent<HTMLElement>,
    index: number,
  ) => {
    if (!hoverPreviewEnabled) return;
    if (!isRightThird(event, event.currentTarget)) {
      setHover(null);
      return;
    }
    if (hover) return;
    setHover(buildHover(index, event.currentTarget));
  };

  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 2000);
    return () => clearTimeout(timer);
  }, [status]);

  useLayoutEffect(() => {
    if (!hover) return;
    const card = cardRef.current;
    if (!card) return;
    const w = card.offsetWidth;
    const h = card.offsetHeight;
    const m = 8;
    let x = hover.x + w <= hover.bounds.right - m ? hover.x : hover.altX - w;
    if (x < hover.bounds.left + m) x = hover.bounds.left + m;
    let y = hover.y;
    if (y + h > hover.bounds.bottom - m) y = hover.bounds.bottom - m - h;
    if (y < hover.bounds.top + m) y = hover.bounds.top + m;
    setHoverPos((prev) =>
      prev && prev.x === x && prev.y === y ? prev : { x, y },
    );
  }, [hover]);

  useLayoutEffect(() => {
    const results = resultsRef.current;
    if (!results) return;
    const measure = () => {
      const first = results.querySelector<HTMLElement>(".search-float-hit");
      if (!first) {
        setResultsMaxHeight(0);
        return;
      }
      const cs = getComputedStyle(results);
      const padding = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      // 行高 rect 是视觉像素；内联 maxHeight 是本地像素，需 ÷scale（#2043）。
      const rowH = visualToLocal(
        first.getBoundingClientRect().height,
        effectiveZoom(results),
      );
      const next =
        Math.min(hits.length, SEARCH_FLOAT_MAX_ROWS) * rowH + padding;
      setResultsMaxHeight((prev) =>
        Math.abs(prev - next) > 0.5 ? next : prev,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(results);
    const first = results.querySelector<HTMLElement>(".search-float-hit");
    if (first) observer.observe(first);
    return () => observer.disconnect();
  }, [open, query, content, hits, snippetHits, mode, replaceMode]);

  const hoverHit = hover ? hits[hover.index] : null;
  const hoverBlock = hoverHit
    ? (blocks.find((b) => b.index === hoverHit.blockIndex) ?? null)
    : null;
  const hoverLocalFrom =
    hoverHit && hoverBlock ? Math.max(0, hoverHit.from - hoverBlock.from) : 0;
  const hoverLocalTo =
    hoverHit && hoverBlock
      ? Math.min(hoverBlock.text.length, hoverHit.to - hoverBlock.from)
      : 0;

  useEffect(() => {
    if (!open || safeSelected < 0) return;
    rowRefs.current.get(safeSelected)?.scrollIntoView({ block: "nearest" });
  }, [safeSelected, open, hits.length]);

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
    } else if (prevOpenRef.current) {
      getEditorView(panelId)?.focus();
    }
    prevOpenRef.current = open;
  }, [open, panelId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, close]);

  // 浮窗挂载即注册局部键上下文；焦点离开浮窗或关闭即归还，避免残留占用。
  useEffect(() => {
    if (!open) return;
    const root = rootRef.current;
    let off = activateLocalContext(LOCAL_CONTEXT);
    let active = true;
    const onFocusOut = (event: FocusEvent) => {
      if (!active || !root) return;
      if (!root.contains(event.relatedTarget as Node | null)) {
        off();
        active = false;
      }
    };
    const onFocusIn = () => {
      if (active) return;
      off = activateLocalContext(LOCAL_CONTEXT);
      active = true;
    };
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      if (active) off();
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [open]);

  // 浮窗在前台（打开且所属窗格可见）时注册 ↑↓ 换选上下文：焦点在编辑器 /
  // 预览面也能换选；焦点回到浮窗输入框即归还（光标 / 输入历史归输入框）。
  useEffect(() => {
    if (!open) return;
    const off = activateLocalContext(FRONT_CONTEXT);
    return off;
  }, [open]);

  // 浮窗前台时，焦点在编辑器 / 预览面的 ↑↓ 也换选（#1851）。
  // 仅拦截「浮窗打开 + 所属窗格可见 + 焦点不在浮窗内 + 焦点不在浮窗外的
  // 普通可编辑元素内」的 ↑↓；输入框内放行（光标移动 / 输入历史归输入框），
  // 浮窗关闭即随 effect 解绑，零残留。
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      const root = rootRef.current;
      if (!root) return;
      // 焦点在浮窗内（含输入框）：根节点 capture 已处理，此处不重复拦截。
      if (root.contains(document.activeElement)) return;
      // 焦点在浮窗外的普通可编辑元素（属性面板 / 设置面板输入框等）：
      // ↑↓ 归该输入框（光标 / 历史），不劫持。
      if (isPlainEditableFocus()) return;
      const pane = root.closest("[data-pane-id]") as HTMLElement | null;
      // 所属窗格不可见（全屏让位 / 沉浸隐藏）时浮窗不在前台，不拦截。
      if (!pane || pane.offsetParent === null) return;
      if (hits.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      stepSelected(event.key === "ArrowDown" ? 1 : -1);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, hits.length, stepSelected]);

  // 浮窗前台时，焦点在编辑器 / 预览面的 ⌘1~9 直达与 Enter 定位（#1987）。
  // 与上方 ↑↓ 同构：仅拦截「浮窗打开 + 所属窗格可见 + 焦点不在浮窗内 +
  // 焦点不在浮窗外的普通可编辑元素内」的键；stopPropagation 阻止全局
  // 「卡片直开 ⌘1–9」抢占。焦点在浮窗内时根节点 capture 已处理，不重复。
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      const isEnter = event.key === "Enter";
      const digit = isEnter
        ? null
        : localPickDigit("local-search-row-pick", event);
      if (!isEnter && digit === null) return;
      const root = rootRef.current;
      if (!root) return;
      // 焦点在浮窗内（含输入框）：根节点 capture 已处理，此处不重复拦截。
      if (root.contains(document.activeElement)) return;
      // 焦点在浮窗外的普通可编辑元素（属性 / 设置面板输入框等）：
      // ⌘N / Enter 归该输入框，不劫持。
      if (isPlainEditableFocus()) return;
      const pane = root.closest("[data-pane-id]") as HTMLElement | null;
      // 所属窗格不可见（全屏让位 / 沉浸隐藏）时浮窗不在前台，不拦截。
      if (!pane || pane.offsetParent === null) return;
      if (hits.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      if (isEnter) {
        const hit = hits[safeSelected];
        if (hit) locate(hit, safeSelected);
        return;
      }
      if (digit !== null && digit >= 1 && digit <= hits.length) {
        const target = Math.min(
          firstVisibleIndexRef.current + digit - 1,
          hits.length - 1,
        );
        setSelected(target);
        // 直达复用鼠标点击行的 locate，一步滚动 + 高亮，避免第二套定位逻辑。
        locate(hits[target], target);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, hits, safeSelected, locate]);

  // 浮窗根节点 capture 拦截：⌘1~9 直达、↑↓ 换选、Enter 定位、Esc 关闭，
  // stopPropagation 使全局「卡片直开 ⌘1–9」等 window 冒泡监听收不到。
  useEffect(() => {
    if (!open) return;
    const root = rootRef.current;
    if (!root) return;
    const onKey = (event: KeyboardEvent) => {
      let handled = true;
      if (event.key === "ArrowDown") {
        if (hits.length === 0) handled = false;
        else stepSelected(1);
      } else if (event.key === "ArrowUp") {
        if (hits.length === 0) handled = false;
        else stepSelected(-1);
      } else if (event.key === "Enter") {
        const hit = hits[safeSelected];
        if (hit) locate(hit, safeSelected);
        else handled = false;
      } else if (event.key === "Escape") {
        close();
      } else {
        const digit = localPickDigit("local-search-row-pick", event);
        if (digit !== null && digit >= 1 && digit <= hits.length) {
          const target = Math.min(
            firstVisibleIndexRef.current + digit - 1,
            hits.length - 1,
          );
          setSelected(target);
          // 直达复用鼠标点击行的 locate，一步滚动 + 高亮，避免第二套定位逻辑。
          locate(hits[target], target);
        } else {
          handled = false;
        }
      }
      if (handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    root.addEventListener("keydown", onKey, true);
    return () => root.removeEventListener("keydown", onKey, true);
  }, [open, hits, safeSelected, close, locate, stepSelected]);

  const onHandlePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    const root = rootRef.current;
    const host = root?.offsetParent as HTMLElement | null;
    if (!root || !host) return;
    const hostRect = host.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    // 关爱缩放（#2043 / #2074）：placement 的 left/top 是宿主本地坐标，视觉
    // 位置 = 本地 × 宿主 zoom；浮窗视觉尺寸 = 本地尺寸 × 浮窗 zoom。宿主与
    // 浮窗的 zoom 未必相同（浮窗自带 scale），位置换算只用宿主 zoom。
    const zoomHost = effectiveZoom(host);
    const zoomFloat = effectiveZoom(root);
    event.preventDefault();
    beginSelectSuppress();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origX: visualToLocal(rootRect.left - hostRect.left, zoomHost),
      origY: visualToLocal(rootRect.top - hostRect.top, zoomHost),
      width: visualToLocal(rootRect.width, zoomFloat),
      height: visualToLocal(rootRect.height, zoomFloat),
      mode: "move",
      edge: null,
      active: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onResizePointerDown = (
    edge: ResizeEdge,
    event: ReactPointerEvent<HTMLElement>,
  ) => {
    if (event.button !== 0) return;
    const root = rootRef.current;
    const host = root?.offsetParent as HTMLElement | null;
    if (!root || !host) return;
    const hostRect = host.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    const zoomHost = effectiveZoom(host);
    const zoomFloat = effectiveZoom(root);
    event.preventDefault();
    beginSelectSuppress();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origX: visualToLocal(rootRect.left - hostRect.left, zoomHost),
      origY: visualToLocal(rootRect.top - hostRect.top, zoomHost),
      width: visualToLocal(rootRect.width, zoomFloat),
      height: visualToLocal(rootRect.height, zoomFloat),
      mode: "resize",
      edge,
      active: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const root = rootRef.current;
    if (!root) return;
    const host = root.offsetParent as HTMLElement | null;
    if (!host) return;
    const zoomHost = effectiveZoom(host);
    const zoomFloat = effectiveZoom(root);
    // 指针位移是视觉像素。placement 的 left/top 是宿主本地坐标（÷zoomHost），
    // 而 placement 的 width/height 是浮窗本地坐标（÷zoomFloat）——两者 zoom
    // 不同（#2074）：尺寸增量用 zoomFloat，位置增量用 zoomHost。
    const dxVisual = event.clientX - drag.startX;
    const dyVisual = event.clientY - drag.startY;
    const dx = visualToLocal(dxVisual, zoomHost);
    const dy = visualToLocal(dyVisual, zoomHost);
    const dxSize = visualToLocal(dxVisual, zoomFloat);
    const dySize = visualToLocal(dyVisual, zoomFloat);
    if (!drag.active) {
      const threshold =
        drag.mode === "move" ? DOUBLE_CLICK_THRESHOLD_PX : DRAG_THRESHOLD_PX;
      if (Math.abs(dx) + Math.abs(dy) <= threshold) return;
      drag.active = true;
    }
    const hostRect = host.getBoundingClientRect();
    const hostW = visualToLocal(hostRect.width, zoomHost);
    const hostH = visualToLocal(hostRect.height, zoomHost);
    // 浮窗相对宿主的净缩放：视觉尺寸 = 本地尺寸 × relativeScale。
    const relativeScale = zoomFloat / zoomHost;
    if (drag.mode === "move") {
      // 视觉右/下缘 = 本地坐标 × zoomHost + 本地尺寸 × zoomFloat，钳到宿主
      // 视觉边界即本地坐标 ≤ hostW - 本地尺寸 × relativeScale（#2074）。
      setPlacement({
        x: clamp(
          drag.origX + dx,
          0,
          hostW - localToVisual(drag.width, relativeScale),
        ),
        y: clamp(
          drag.origY + dy,
          0,
          hostH - localToVisual(drag.height, relativeScale),
        ),
        width: drag.width,
      });
      return;
    }
    const rect = resizeSearchFloat(
      drag.edge,
      { x: drag.origX, y: drag.origY, w: drag.width, h: drag.height },
      dxSize,
      dySize,
    );
    // host 边界钳制：先钳尺寸保持锚定边，再钳位置保持对边锚死。
    // 南/东向：北/西边锚死（x/y 不动），尺寸上限 = host 剩余空间（不低于最小尺寸）。
    // 北/西向：南/东边锚死——先钳位置再收回尺寸，保证对边精确不动。
    // 右/下缘按视觉边界换算：本地尺寸 × relativeScale 才是视觉尺寸（#2074）。
    let { x, y, w, h } = rect;
    if (drag.edge.includes("s")) {
      h = Math.min(
        h,
        Math.max(SEARCH_FLOAT_MIN.h, (hostH - y) / relativeScale),
      );
    }
    if (drag.edge.includes("e")) {
      w = Math.min(
        w,
        Math.max(SEARCH_FLOAT_MIN.w, (hostW - x) / relativeScale),
      );
    }
    if (drag.edge.includes("n")) {
      // 北边拖拽：南边锚死。resizeSearchFloat 用尺寸增量反推 y，但尺寸增量
      // 用 zoomFloat、位置增量用 zoomHost，两者不等（#2074）——把差值补回，
      // 保证南边精确锚死且不越顶。
      y = Math.max(0, rect.y + (dy - dySize));
      h = Math.min(h, drag.origY + drag.height - y);
    }
    if (drag.edge.includes("w")) {
      x = Math.max(0, rect.x + (dx - dxSize));
      w = Math.min(w, drag.origX + drag.width - x);
    }
    setPlacement({ x, y, width: w });
    // 空结果（无关键字 / 无命中）时结果区本就不存在，写 sessionHeight 会让
    // 高度从 auto 变 flex 分配而凭空展开一块（#2074 症状 3）。
    if (query.trim() !== "" && hits.length > 0) {
      setSessionHeight(h);
    }
  };

  const beginSelectSuppress = useCallback(() => {
    draggingRef.current = true;
    document.body.style.userSelect = "none";
  }, []);

  const endSelectSuppress = useCallback(() => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    document.body.style.userSelect = "";
  }, []);

  const onPointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    endSelectSuppress();
    if (drag.mode === "resize") {
      // 拖拽落定才写配置（design D3）：仅当宽度相对拖拽起点变化才落盘，
      // 避免纯点击把手也触发一次无意义保存。
      const root = rootRef.current;
      const host = root?.offsetParent as HTMLElement | null;
      if (root && host) {
        const zoomHost = effectiveZoom(host);
        const zoomFloat = effectiveZoom(root);
        const w = visualToLocal(root.getBoundingClientRect().width, zoomFloat);
        const hostW = visualToLocal(host.getBoundingClientRect().width, zoomHost);
        const next = Math.round(Math.min(w, Math.max(SEARCH_FLOAT_MIN.w, hostW)));
        const config = useEditorStore.getState().config;
        if (config.searchFloatW !== next) {
          useEditorStore.getState().setConfig({ searchFloatW: next });
          scheduleSave();
        }
      }
      return;
    }
    const move =
      Math.abs(event.clientX - drag.startX) +
      Math.abs(event.clientY - drag.startY);
    prevTapDraggedRef.current = lastTapDraggedRef.current;
    lastTapDraggedRef.current = drag.active;
    lastTapMoveRef.current = move;
  };

  // 窗口 / 窗格变窄不会重挂组件：已拖出的位置与宽度必须夹回宿主，
  // 否则关闭重开时仍按旧坐标打开、左边或右边落在窗外（#1750）。
  useLayoutEffect(() => {
    if (!open) return;
    const host = rootRef.current?.offsetParent as HTMLElement | null;
    if (!host) return;
    const clampToHost = () => {
      const hostRect = host.getBoundingClientRect();
      const rootRect = rootRef.current?.getBoundingClientRect();
      if (!rootRect || hostRect.width <= 0 || hostRect.height <= 0) return;
      const zoomHost = effectiveZoom(host);
      const zoomFloat = effectiveZoom(rootRef.current!);
      const hostW = visualToLocal(hostRect.width, zoomHost);
      const hostH = visualToLocal(hostRect.height, zoomHost);
      const rootH = visualToLocal(rootRect.height, zoomFloat);
      const relativeScale = zoomFloat / zoomHost;
      setPlacement((prev) => {
        if (!prev) return prev;
        // 视觉宽度 = width × zoomFloat ≤ 宿主视觉宽 = hostW × zoomHost
        // → width ≤ hostW / relativeScale（#2074）。
        const width = Math.min(prev.width, hostW / relativeScale);
        // 视觉右缘 = x × zoomHost + width × zoomFloat，钳到宿主视觉边界
        // 即本地坐标 ≤ hostW - width × relativeScale（#2074）。
        const x = clamp(
          prev.x,
          0,
          hostW - localToVisual(width, relativeScale),
        );
        const height = Math.min(rootH, hostH / relativeScale);
        const y = clamp(
          prev.y,
          0,
          hostH - localToVisual(height, relativeScale),
        );
        if (x === prev.x && y === prev.y && width === prev.width) return prev;
        return { x, y, width };
      });
    };
    clampToHost();
    const observer = new ResizeObserver(clampToHost);
    observer.observe(host);
    return () => observer.disconnect();
  }, [open]);

  // 默认态定位（未拖拽过）：CSS 的 right/left 是本地坐标，但浮窗 scale 只缩放
  // 宽高、不缩放 left/top，视觉右缘 = 本地坐标 + 本地宽 × relativeScale——
  // zoom≠1 时会越出宿主右缘（#2074 症状 1）。用 calc 按倍率补偿右/居中偏移，
  // 保留 CSS 的 min(100% - 48px) 响应式钳制。
  const defaultScaleComp = `calc((var(--pane-scale-factor, 1) - 1) * min(var(--search-float-w, ${SEARCH_FLOAT_DEFAULT_W}px), 100% - 48px))`;
  const style: CSSProperties = {
    position: "absolute",
    display: open ? "flex" : "none",
    // 收起态（#2017）：高度回内容驱动，sessionHeight 保留、展开时恢复。
    // 否则 resize 写入的 px 会压过收起态自适应，留下空白窗口。
    ...(!collapsed && sessionHeight !== null
      ? { height: sessionHeight }
      : { height: "auto" }),
    ...(placement
      ? {
          left: placement.x,
          top: placement.y,
          width: placement.width,
          transform: "none",
        }
      : {
          // 默认态（未拖拽过）：宽度由 CSS 变量 --search-float-w 承载配置值
          // （缺省 300，与现状 min(300px, 100%-48px) 同形）；仍受可用宽钳制。
          ["--search-float-w" as string]: `${resolveSearchFloatW(searchFloatW)}px`,
          ...(defaultPos === "center"
            ? {
                // translateX(-50%) 的平移量随 scale 缩放，恰好抵消宽度放大，
                // 视觉中心恒等于 left（50%）——无需补偿（#2074）。
                left: "50%",
                top: EDGE_MARGIN,
                transform: "translateX(-50%)",
              }
            : defaultPos === "left"
              ? { left: EDGE_MARGIN, top: EDGE_MARGIN }
              : {
                  right: `calc(${EDGE_MARGIN}px + ${defaultScaleComp})`,
                  top: EDGE_MARGIN,
                }),
        }),
  };

  return (
    <div
      ref={rootRef}
      className="search-float"
      data-testid="search-float"
      data-search-float-form="floating"
      role="dialog"
      aria-label="搜索当前文档"
      style={style}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onLostPointerCapture={endSelectSuppress}
    >
      <div
        className="search-float-handle"
        data-testid="search-float-handle"
        onPointerDown={onHandlePointerDown}
        onDoubleClick={() => {
          if (
            shouldToggleTitleCollapse({
              tapMove: lastTapMoveRef.current,
              prevTapDragged: prevTapDraggedRef.current,
              lastTapDragged: lastTapDraggedRef.current,
            })
          ) {
            setCollapsed((c) => !c);
          }
        }}
      >
        <svg
          viewBox="0 0 24 24"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        >
          <path d="M8 6h8M8 12h8M8 18h8" />
        </svg>
        <span className="search-float-title">搜索和替换</span>
        <button
          type="button"
          className="search-float-close"
          data-testid="search-float-close"
          aria-label="关闭搜索"
          title="关闭搜索"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={close}
        >
          <Icon name="close" size={18} />
        </button>
      </div>

      <div className="search-float-inputrow">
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
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <div className={`search-float-inputbox${query ? " has-clear" : ""}`}>
          <input
            ref={inputRef}
            data-testid="search-float-input"
            type="text"
            value={query}
            placeholder="搜索当前文档"
            onChange={(event) => setQuery(event.target.value)}
          />
          {query !== "" && (
            <button
              type="button"
              className="search-float-clear"
              data-testid="search-float-clear"
              aria-label="清空关键词"
              title="清空关键词"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
            >
              <Icon name="close" size={14} />
            </button>
          )}
        </div>
        <span className="search-float-count" data-testid="search-float-count">
          {query ? `${hits.length} 处` : ""}
        </span>
        <button
          type="button"
          className={`search-float-replace-toggle${replaceMode ? " on" : ""}`}
          data-testid="search-float-replace-toggle"
          aria-label="切换替换"
          aria-pressed={replaceMode}
          disabled={!canReplace}
          title={canReplace ? "切换替换" : "预览态不可替换"}
          onClick={toggleReplace}
        >
          ⇄
        </button>
      </div>

      {canReplace && replaceMode && (
        <div
          className="search-float-replacerow"
          data-testid="search-float-replace-row"
        >
          <div
            className={`search-float-inputbox${replacement ? " has-clear" : ""}`}
          >
            <input
              ref={replaceInputRef}
              data-testid="search-float-replace-input"
              type="text"
              value={replacement}
              placeholder="替换为…"
              onChange={(event) => setReplacement(event.target.value)}
            />
            {replacement !== "" && (
              <button
                type="button"
                className="search-float-clear"
                data-testid="search-float-replace-clear"
                aria-label="清空替换词"
                title="清空替换词"
                onClick={() => {
                  setReplacement("");
                  replaceInputRef.current?.focus();
                }}
              >
                <Icon name="close" size={14} />
              </button>
            )}
          </div>
          <button
            type="button"
            className="search-float-replace-btn"
            data-testid="search-float-replace-one"
            onClick={replaceOne}
          >
            逐个替换
          </button>
          <button
            type="button"
            className="search-float-replace-btn primary"
            data-testid="search-float-replace-all"
            onClick={replaceAll}
          >
            全部替换
          </button>
        </div>
      )}

      {hits.length > 0 && (
        <div
          className="search-float-dist"
          data-testid="search-float-dist"
          title="命中分布（点刻度跳转）"
        >
          {hits.map((hit, index) => (
            <button
              key={`dist-${hit.from}-${index}`}
              type="button"
              className={`search-float-dist-tick${
                index === safeSelected ? " cur" : ""
              }`}
              data-testid="search-float-dist-tick"
              data-index={index}
              style={{ left: `${((index + 0.5) / hits.length) * 100}%` }}
              title={`第 ${index + 1} 处 · L${hit.line}`}
              aria-label={`第 ${index + 1} 处 · L${hit.line}`}
              onClick={() => {
                setSelected(index);
                setCollapsed(false);
                locate(hit, index);
              }}
            />
          ))}
        </div>
      )}

      {query.trim() !== "" && !collapsed && (
        <div
          ref={resultsRef}
          className="search-float-results"
          data-testid="search-float-results"
          style={
            resultsMaxHeight > 0
              ? { maxHeight: `${resultsMaxHeight}px` }
              : undefined
          }
        >
          {hits.length === 0 && <p className="search-float-empty">无命中</p>}
          {hits.map((hit, index) => (
            <button
              key={`${hit.from}-${index}`}
              type="button"
              className={`search-float-hit${
                index === safeSelected ? " search-float-hit-cur" : ""
              }`}
              data-testid="search-float-hit"
              data-index={index}
              ref={(el) => {
                if (el) rowRefs.current.set(index, el);
                else rowRefs.current.delete(index);
              }}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={(event) => onHitMouseEnter(event, index)}
              onMouseMove={(event) => onHitMouseMove(event, index)}
              onMouseLeave={() => setHover(null)}
              onClick={() => {
                setSelected(index);
                locate(hit, index);
              }}
            >
              <span className="search-float-main">
                <span className="search-float-top">
                  <span className="search-float-loc">
                    L{hit.line} · {BLOCK_TYPE_LABELS[hit.blockType] ?? "段落"}
                  </span>
                </span>
                <span
                  className="search-float-context"
                  dangerouslySetInnerHTML={{
                    __html: renderInlineWithHit(
                      displaySnippets[index]?.snippet ?? hit.context,
                      displaySnippets[index]?.hit,
                    ),
                  }}
                />
              </span>
              <span
                className="search-float-key"
                aria-label={index === safeSelected ? "回车" : undefined}
              >
                {keyTextFor(index)}
              </span>
            </button>
          ))}
        </div>
      )}

      {open && <SearchFloatStatusBar rootRef={rootRef} />}

      {status && (
        <div
          className="search-float-status"
          data-testid="search-float-status"
          role="status"
        >
          {status}
        </div>
      )}

      {open &&
        hoverPreviewEnabled &&
        hover &&
        hoverHit &&
        createPortal(
          <div
            ref={cardRef}
            className="search-float-hover"
            data-testid="search-float-hover-card"
            style={{
              left: `${(hoverPos ?? hover).x}px`,
              top: `${(hoverPos ?? hover).y}px`,
            }}
          >
            <div className="search-float-hover-head">
              <b>
                L{hoverHit.line} ·{" "}
                {BLOCK_TYPE_LABELS[hoverHit.blockType] ?? "段落"}
              </b>
              <span>悬浮预览</span>
            </div>
            <div
              className="search-float-hover-body"
              dangerouslySetInnerHTML={{
                __html: renderInlineWithHit(
                  hoverBlock?.text ?? hoverHit.context,
                  hoverBlock
                    ? { from: hoverLocalFrom, to: hoverLocalTo }
                    : undefined,
                ),
              }}
            />
          </div>,
          document.body,
        )}

      {RESIZE_EDGES.map((edge) => (
        <div
          key={edge}
          className="search-float-resize-handle"
          data-testid={`search-float-resize-${edge}`}
          aria-hidden="true"
          onPointerDown={(event) => onResizePointerDown(edge, event)}
          style={{
            cursor: RESIZE_HANDLE_CURSOR[edge],
            ...RESIZE_HANDLE_STYLE[edge],
          }}
        />
      ))}
    </div>
  );
}
