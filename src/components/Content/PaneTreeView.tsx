import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { useStore, isReadonlyPreviewKind } from "../../stores";
import { getPanelScrollEl } from "../../editors/editorRef";
import { saveAppConfig } from "../../hooks/useConfig";
import {
  usePaneDragController,
  type DropOverlayState,
} from "../../hooks/usePaneDragController";
import {
  containsLeaf,
  isLeaf,
  MIN_PANE_PX,
  NARROW_PANE_PX,
  type PaneLayout,
} from "../../lib/paneTree";
import {
  paneDegradationOff,
  paneDegradationOn,
} from "../../lib/paneResizeDegradation";
import { nextPaneMode, type PaneMenuAction } from "../../lib/paneHeaderMenu";
import {
  RAIL_HOVER_DWELL_MS,
  RAIL_HOVER_GRACE_MS,
  RAIL_OVERLAY_FOCUSABLE_SELECTOR,
  isOutsideUnion,
  planClose,
  railAriaExpanded,
} from "../../lib/railHover";
import ReadingRail from "../Rail/ReadingRail";
import { getMenuItems, type MenuItem } from "../../lib/dataSurfaces/store";
import { useAiEntryStore } from "../../hooks/useAiEntry";
import { log } from "../../utils/log";
import { fullscreenProbe } from "../../utils/fullscreenProbe";
import { popOverlay, pushOverlay } from "../../lib/overlayGate";
import { setSinkPopupExempt } from "../../lib/browserHost";
import type { EditorMode, Tab } from "../../types";
import TabBar from "../TabBar";
import ErrorBoundary from "../ErrorBoundary";
import Icon from "../Icon";
import ContentArea from "./ContentArea";
import BrowserView from "./BrowserView";
import MediaPlayerHost from "./MediaPlayerHost";
import PaneDivider from "./PaneDivider";
import AiDockedPane from "../ai/AiDockedPane";

type PaneDragStarter = (leafId: string, e: ReactPointerEvent) => void;
const PaneDragContext = createContext<PaneDragStarter>(() => {});

const ROOT_BAND_PX = 48;

/**
 * macOS 红黄绿灯簇避让宽度：本机实测三枚 14px 按钮、间距 9px、左起 9px，
 * 簇右缘 69px；保留区取 78px（含 9px 右余量）。数值出处见设计台账
 * 「macOS 红黄绿灯簇宽度 → 页签条避让保留区」。
 */
const WINDOW_CONTROLS_RESERVE_PX = 78;
/** 全局右侧栏切换图标宽度避让（p-0.5×2 + 图标 18 + padding-right 2）。 */
const PANE_TOGGLES_RESERVE_PX = 28;

/** 窗口按钮位于窗口左上角，仅最左上那一格的页签条需要避让。 */
function topLeftLeafId(node: PaneLayout): string {
  let current = node;
  while (!isLeaf(current)) current = current.children[0];
  return current.id;
}

/** 全局右侧栏切换图标贴在右上角，仅最右上那一格的格头按钮需避让。 */
function topRightLeafId(node: PaneLayout): string {
  let current = node;
  while (!isLeaf(current)) current = current.children[1];
  return current.id;
}

/** 落区指示层（layout-portal 5.1）：只做视觉反馈，pointer-events:none 不挡命中判定。 */
function PaneDropIndicators({ overlay }: { overlay: DropOverlayState }) {
  if (typeof document === "undefined") return null;
  let node = null;
  if (overlay.rootZone && overlay.viewport) {
    const { width, height } = overlay.viewport;
    const top = overlay.rootZone === "root-top";
    const bottom = overlay.rootZone === "root-bottom";
    const style: CSSProperties = {
      position: "fixed",
      top: top ? 0 : bottom ? height - ROOT_BAND_PX : 0,
      left:
        top || bottom
          ? 0
          : overlay.rootZone === "root-left"
            ? 0
            : width - ROOT_BAND_PX,
      width: top || bottom ? width : ROOT_BAND_PX,
      height: top || bottom ? ROOT_BAND_PX : height,
    };
    node = (
      <div
        data-testid="root-drop-indicator"
        data-drop-zone={overlay.rootZone}
        className="pane-root-drop"
        style={style}
      />
    );
  } else if (overlay.zone && overlay.rect) {
    const { x, y, width, height } = overlay.rect;
    const zone = overlay.zone;
    const inner: CSSProperties =
      zone === "left"
        ? { left: 0, top: 0, width: "50%", height: "100%" }
        : zone === "right"
          ? { right: 0, top: 0, width: "50%", height: "100%" }
          : zone === "top"
            ? { left: 0, top: 0, width: "100%", height: "50%" }
            : zone === "bottom"
              ? { left: 0, bottom: 0, width: "100%", height: "50%" }
              : { inset: 0 };
    node = (
      <div
        data-testid="pane-drop-indicator"
        data-drop-zone={zone}
        className="pane-drop-overlay"
        style={{ position: "fixed", left: x, top: y, width, height }}
      >
        <div
          className={zone === "center" ? "pane-drop-center" : "pane-drop-zone"}
          style={inner}
        />
      </div>
    );
  }
  if (!node) return null;
  return createPortal(node, document.body);
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    log.warn("PaneHeader", "复制失败", e);
    return false;
  }
}

interface PaneNodeProps {
  node: PaneLayout;
  style?: CSSProperties;
  fullscreenId: string | null;
  /** 整棵树的根就是这一个 leaf 时，它的关闭按钮不出现。 */
  rootIsLeaf: boolean;
  focusedPaneId: string;
  /** 窗口左上角那一格的 leaf id；只有它需要为原生窗口按钮避让。 */
  topLeftId: string;
  /** 窗口右上角那一格的 leaf id；只有它需要为全局右侧栏切换图标避让。 */
  topRightId: string;
}

function PaneNode({
  node,
  style,
  fullscreenId,
  rootIsLeaf,
  focusedPaneId,
  topLeftId,
  topRightId,
}: PaneNodeProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const readingMode = useStore((s) => s.readingMode);
  const peekPaneId = useStore((s) => s.immersivePeekPaneId);

  // 窄格常驻降级（#2069 真机反馈）：格宽低于阈值时给叶格置 data-narrow，
  // reader.css 据此让该格预览正文常驻走降级排版——拖没（拖到 0 宽）后松手
  // 不再有一次性全量重排的卡顿；拖宽过阈值即恢复。分支容器也观测但 CSS
  // 选择器只匹配 .pane-leaf[data-narrow]，分支上的属性无效果、无副作用。
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (width < NARROW_PANE_PX) el.dataset.narrow = "true";
      else delete el.dataset.narrow;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (isLeaf(node)) {
    const hidden = fullscreenId !== null && fullscreenId !== node.id;
    const fullscreen = fullscreenId !== null && fullscreenId === node.id;
    const isAi = node.kind === "ai";
    const leafStyle: CSSProperties = {
      ...style,
      // 内联兜底：父级传下来的 minWidth:0 会盖过 CSS 类的 240px，这里显式再压一次
      minWidth: MIN_PANE_PX,
      minHeight: MIN_PANE_PX,
      ...(hidden ? { display: "none" } : null),
      ...(fullscreen ? { position: "absolute", inset: 0, zIndex: 30 } : null),
    };
    return (
      <div
        ref={containerRef}
        style={leafStyle}
        className="pane-leaf flex flex-col min-w-0 min-h-0 overflow-hidden"
        data-pane-id={node.id}
        data-pane-kind={isAi ? "ai" : "tabs"}
        data-focused={focusedPaneId === node.id ? "true" : "false"}
        data-fullscreen={fullscreen ? "true" : "false"}
        data-immersive-peek={
          readingMode && peekPaneId === node.id ? "true" : undefined
        }
        onMouseDownCapture={() => useStore.getState().focusPane(node.id)}
      >
        <div
          onPointerLeave={() => {
            if (!readingMode) return;
            window.setTimeout(() => {
              const st = useStore.getState();
              if (st.tabDragActive) return;
              if (st.immersivePeekPaneId === node.id) {
                st.setImmersivePeekPaneId(null);
              }
            }, 400);
          }}
        >
          {isAi ? (
            <AiPaneHeader leafId={node.id} />
          ) : (
            <PaneHeader
              leafId={node.id}
              tabs={node.tabs}
              activeTabId={node.activeTabId}
              editorMode={node.editorMode}
              showFullscreen={true}
              showClosePane={!rootIsLeaf}
              paneFocused={focusedPaneId === node.id}
              topLeft={node.id === topLeftId}
              topRight={node.id === topRightId}
              containerRef={containerRef}
            />
          )}
        </div>
        <div className="relative flex-1 overflow-hidden">
          {readingMode && (
            <div
              data-testid="pane-tab-hotzone"
              data-pane-hotzone={node.id}
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                top: 0,
                height: 16,
                zIndex: 20,
              }}
              onPointerEnter={() =>
                useStore.getState().setImmersivePeekPaneId(node.id)
              }
            />
          )}
          {isAi ? (
            <AiDockedPane />
          ) : (
            <ErrorBoundary panelId={node.id}>
              <PaneBody
                leafId={node.id}
                activeTabId={node.activeTabId}
                editorMode={node.editorMode}
                paneVisible={!hidden}
              />
            </ErrorBoundary>
          )}
        </div>
      </div>
    );
  }

  const isRow = node.dir === "row";
  // 全屏时：不在这条路径上的子树整体隐藏（保持挂载，只 display:none）
  const onPath = fullscreenId === null || containsLeaf(node, fullscreenId);
  if (!onPath) {
    return (
      <div
        style={{ ...style, display: "none" }}
        className={`pane-branch flex ${isRow ? "flex-row" : "flex-col"} min-w-0 min-h-0 overflow-hidden`}
        data-pane-branch={node.id}
      />
    );
  }

  return (
    <div
      ref={containerRef}
      style={style}
      className={`pane-branch flex ${isRow ? "flex-row" : "flex-col"} min-w-0 min-h-0 overflow-hidden`}
      data-pane-branch={node.id}
    >
      <PaneNode
        key={node.children[0].id}
        node={node.children[0]}
        style={{ flex: `${node.ratio} 1 0%`, minWidth: 0, minHeight: 0 }}
        fullscreenId={fullscreenId}
        rootIsLeaf={rootIsLeaf}
        focusedPaneId={focusedPaneId}
        topLeftId={topLeftId}
        topRightId={topRightId}
      />
      {fullscreenId === null && (
        <PaneDivider branch={node} containerRef={containerRef} />
      )}
      <PaneNode
        key={node.children[1].id}
        node={node.children[1]}
        style={{ flex: `${1 - node.ratio} 1 0%`, minWidth: 0, minHeight: 0 }}
        fullscreenId={fullscreenId}
        rootIsLeaf={rootIsLeaf}
        focusedPaneId={focusedPaneId}
        topLeftId={topLeftId}
        topRightId={topRightId}
      />
    </div>
  );
}

/**
 * 全局右边栏切换图标（viewer-document-foundations D5 / #2763）。
 *
 * 固定在窗格最右侧，全局唯一（多 pane 不复制），点击 / ⌘⇧A 切右侧 Agent 入口；
 * 所有场景可见，不压红绿灯 / 页签。左边栏图标在 PaneHeader 的窗口控件避让区内。
 */
function PaneToggleRight() {
  const aiForm = useAiEntryStore((s) => s.form);
  const aiBubbleOpen = useAiEntryStore((s) => s.bubbleOpen);
  const aiActive = aiForm === "docked" || aiBubbleOpen;

  return (
    <button
      type="button"
      data-testid="pane-toggle-right"
      aria-pressed={aiActive}
      aria-label={aiActive ? "关闭右侧 Agent 边栏" : "打开右侧 Agent 边栏"}
      title={
        aiActive ? "关闭右侧 Agent 边栏（⌘⇧A）" : "打开右侧 Agent 边栏（⌘⇧A）"
      }
      onClick={() => useAiEntryStore.getState().toggleForm()}
      className="pane-toggle pane-toggle-right p-0.5 rounded text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)] data-[active=true]:text-[var(--app-accent)] data-[active=true]:hover:text-[var(--app-accent)]"
      data-active={aiActive ? "true" : "false"}
    >
      <Icon name="panelRight" size={18} />
    </button>
  );
}

function PaneHeader({
  leafId,
  tabs,
  activeTabId,
  editorMode,
  showFullscreen,
  showClosePane,
  paneFocused,
  topLeft,
  topRight,
  containerRef,
}: {
  leafId: string;
  tabs: string[];
  activeTabId: string | null;
  editorMode: EditorMode;
  showFullscreen: boolean;
  paneFocused: boolean;
  showClosePane: boolean;
  topLeft: boolean;
  topRight: boolean;
  containerRef: RefObject<HTMLDivElement | null>;
}) {
  const allTabs = useStore((s) => s.tabs);
  const fullscreenPaneId = useStore((s) => s.fullscreenPaneId);
  const railPinned = useStore((s) => s.railPinned);
  const leafTabs: Record<string, Tab> = {};
  for (const id of tabs) {
    if (allTabs[id]) leafTabs[id] = allTabs[id];
  }
  const activeTab = activeTabId ? allTabs[activeTabId] : null;
  const isMedia = activeTab ? isReadonlyPreviewKind(activeTab.fileKind) : false;

  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(
    null,
  );
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const menuPanelRef = useRef<HTMLDivElement | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 隐藏态悬停浮层（rail-hover-overlay / 1.1）：入口 dwell 90ms 唤出、
  // 并集保持（R1）、宽限 120ms 收起。浮层为组件内瞬态，不写 store。
  const [railOverlayOpen, setRailOverlayOpen] = useState(false);
  const railEntryRef = useRef<HTMLButtonElement | null>(null);
  const railOverlayRef = useRef<HTMLDivElement | null>(null);
  const railOpenTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const railCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 仅键盘通路（Enter / Space）打开时把焦点移入面板首项；悬停打开不抢焦点。
  const railOpenByKeyboard = useRef(false);

  const cancelRailOpen = useCallback(() => {
    if (railOpenTimer.current !== null) {
      clearTimeout(railOpenTimer.current);
      railOpenTimer.current = null;
    }
  }, []);
  const cancelRailClose = useCallback(() => {
    if (railCloseTimer.current !== null) {
      clearTimeout(railCloseTimer.current);
      railCloseTimer.current = null;
    }
  }, []);
  const scheduleRailClose = useCallback(() => {
    cancelRailClose();
    railCloseTimer.current = setTimeout(() => {
      railCloseTimer.current = null;
      railOpenByKeyboard.current = false;
      setRailOverlayOpen(false);
    }, RAIL_HOVER_GRACE_MS);
  }, [cancelRailClose]);

  // 显示态共存：pinned 时不保留浮层开态（渲染期归零，避免闪一帧）。
  if (railPinned && railOverlayOpen) {
    setRailOverlayOpen(false);
  }

  // 卸载清理（R4）：清两个 timer。
  useEffect(
    () => () => {
      cancelRailOpen();
      cancelRailClose();
    },
    [cancelRailOpen, cancelRailClose],
  );

  // 显示态共存：切到 pinned 时取消未决 timer，显示态永不唤出浮层。
  useEffect(() => {
    if (!railPinned) return;
    cancelRailOpen();
    cancelRailClose();
    railOpenByKeyboard.current = false;
  }, [railPinned, cancelRailOpen, cancelRailClose]);

  // 入口 pointerenter：隐藏态才排 dwell；显示态悬停无效果（spec 显示态悬停无效果）。
  const onRailEntryEnter = useCallback(() => {
    if (railPinned) return;
    cancelRailClose();
    cancelRailOpen();
    railOpenTimer.current = setTimeout(() => {
      railOpenTimer.current = null;
      // 等 dwell 期间切到持久显示态：不再唤出浮层。
      if (useStore.getState().railPinned) return;
      railOpenByKeyboard.current = false;
      setRailOverlayOpen(true);
    }, RAIL_HOVER_DWELL_MS);
  }, [railPinned, cancelRailClose, cancelRailOpen]);

  // 入口 pointerleave：relatedTarget 落在入口或浮层内 = 没离开并集，不排期（R1）。
  const onRailEntryLeave = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      cancelRailOpen();
      if (!railOverlayOpen) return;
      if (planClose(e.relatedTarget, { entry: railEntryRef.current, panel: railOverlayRef.current }) === null) {
        return;
      }
      scheduleRailClose();
    },
    [railOverlayOpen, cancelRailOpen, scheduleRailClose],
  );

  // 浮层 pointerenter：进入即取消已排期关闭（R1）。
  const onRailOverlayEnter = useCallback(() => {
    cancelRailClose();
  }, [cancelRailClose]);

  // 浮层 pointerleave：relatedTarget 落在入口或浮层内 = 没离开并集，不排期（R1）。
  const onRailOverlayLeave = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (planClose(e.relatedTarget, { entry: railEntryRef.current, panel: railOverlayRef.current }) === null) {
        return;
      }
      scheduleRailClose();
    },
    [scheduleRailClose],
  );

  // 立即关闭浮层（不排宽限）：逃生路径（R3）与键盘归还焦点（R6）共用。
  const closeRailOverlayNow = useCallback(() => {
    cancelRailOpen();
    cancelRailClose();
    railOpenByKeyboard.current = false;
    setRailOverlayOpen(false);
  }, [cancelRailOpen, cancelRailClose]);

  // R3 逃生：浮层展开时外部 pointerdown / Esc / 页面滚动 / 窗口 resize 都关闭。
  // 照抄 StatusBar 的 document 捕获 + window scroll capture 模式：pointerdown
  // 对入口与面板分别 contains() 守卫（落在任一之内不关）；Esc 用 stopPropagation
  // 防全局 Esc 链（退出沉浸 / 清搜索 / 关全屏）。
  useEffect(() => {
    if (!railOverlayOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        isOutsideUnion(e.target, {
          entry: railEntryRef.current,
          panel: railOverlayRef.current,
        })
      ) {
        closeRailOverlayNow();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      closeRailOverlayNow();
      railEntryRef.current?.focus();
    };
    const onScroll = (e: Event) => {
      // 面板自身列表可滚动（R3 针对页面滚动导致锚点漂移）：浮层内部滚动不误关。
      const target = e.target;
      if (target instanceof Node && railOverlayRef.current?.contains(target)) {
        return;
      }
      closeRailOverlayNow();
    };
    const onClose = () => closeRailOverlayNow();
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onClose);
    };
  }, [railOverlayOpen, closeRailOverlayNow]);

  // R6 键盘通路：入口聚焦后 Enter / Space 打开浮层（焦点移入面板首项）。
  // 点击入口仍走持久两态切换（回归防护），故 Enter 单独绑 onKeyDown。
  const onRailEntryKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLButtonElement>) => {
      if (railPinned) return;
      if (e.key !== "Enter" && e.key !== " ") return;
      // 阻止按钮默认的 click 语义（否则 Enter 会触发 onClick 切持久态）。
      e.preventDefault();
      e.stopPropagation();
      cancelRailClose();
      cancelRailOpen();
      railOpenByKeyboard.current = true;
      setRailOverlayOpen(true);
    },
    [railPinned, cancelRailClose, cancelRailOpen],
  );

  // 键盘通路打开后把焦点移入面板首项（R6）；悬停打开不抢焦点。
  useEffect(() => {
    if (!railOverlayOpen || !railOpenByKeyboard.current) return;
    const panel = railOverlayRef.current;
    if (!panel) return;
    const first = panel.querySelector<HTMLElement>(
      RAIL_OVERLAY_FOCUSABLE_SELECTOR,
    );
    first?.focus();
  }, [railOverlayOpen]);
  const hoverOpen = (): void => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => setMenuOpen(true), 120);
  };
  const hoverClose = (): void => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => setMenuOpen(false), 240);
  };
  const startPaneDrag = useContext(PaneDragContext);

  const onHeaderPointerDown = useCallback(
    (e: ReactPointerEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      // 页签本体有自己的拖拽语义；空白页签条与格头留白一样是格拖拽入口
      // （D15 只占双击：未过 4px 阈值的按下仍按点击处理）。
      if (target.closest("button, [data-tab-id], input, select, a")) return;
      // 窗口控件避让区（macOS 红黄绿灯右侧留白）属于窗口拖拽带，不是格拖拽
      // 入口：从那里起手会冒出无意义的落区浮层（#2237）。
      if (target.closest('[data-testid="window-controls-reserve"]')) return;
      startPaneDrag(leafId, e);
    },
    [startPaneDrag, leafId],
  );

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 3000);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    pushOverlay();
    return () => popOverlay();
  }, [menuOpen]);

  // 格头 ⋯ 菜单落在浏览器占位区内；下沉挖除会把菜单项点击透传给子 webview，
  // 打开期间整体豁免（#2806）。
  useEffect(() => {
    const source = `pane-menu-${leafId}`;
    setSinkPopupExempt(source, menuOpen);
    return () => setSinkPopupExempt(source, false);
  }, [leafId, menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
      }
    };
    // keydown 立即注册：Escape 不能落在延迟窗口里丢掉；
    // 只有 mousedown 需要延后一拍，避免打开菜单的那次点击立即把它关掉。
    window.addEventListener("keydown", onKey, true);
    const id = setTimeout(() => {
      window.addEventListener("mousedown", onDown, true);
    }, 0);
    return () => {
      clearTimeout(id);
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [menuOpen]);

  /**
   * 栏目「更多操作」菜单落位（ui-polish-batch15 11.1）：默认中心对齐按钮；
   * 水平方向右缘越出可视区时左移、左缘越出时右移，垂直方向下方放不下时向上
   * 展开。水平边界取视口与格容器右缘的更紧者（#2381：只按视口夹时，靠近格
   * 右缘的菜单仍会探出容器被裁切）。菜单容器（.relative）是定位基准，视口坐标
   * 需减去容器 rect 后再写成 left/top。
   */
  const measureMenu = useCallback(() => {
    const box = menuRef.current?.getBoundingClientRect();
    const btn = menuButtonRef.current?.getBoundingClientRect();
    const panel = menuPanelRef.current;
    if (!box || !btn || !panel) return;
    const margin = 8;
    const menuW = panel.offsetWidth;
    const menuH = panel.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // 格容器右缘：菜单不得越出所在格（pane-leaf overflow-hidden 会裁切）
    const paneEl = containerRef.current;
    const paneRight = paneEl?.getBoundingClientRect().right ?? vw;
    const rightBound = Math.min(vw, paneRight);
    // 水平：中心对齐按钮，越界则夹进 [margin, rightBound - margin - menuW]
    const centre = btn.left + btn.width / 2 - menuW / 2;
    const left = Math.max(
      margin,
      Math.min(centre, rightBound - margin - menuW),
    );
    // 垂直：默认按钮下方 4px，下方放不下则翻到按钮上方 4px
    let top = box.height + 4;
    if (box.bottom + 4 + menuH > vh - margin) top = -menuH - 4;
    const topViewport = Math.max(
      margin,
      Math.min(box.top + top, vh - margin - menuH),
    );
    setMenuPos({ left: left - box.left, top: topViewport - box.top });
  }, [containerRef]);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    measureMenu();
  }, [menuOpen, measureMenu]);

  useEffect(() => {
    if (!menuOpen) return;
    let raf = 0;
    const onResize = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measureMenu);
    };
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, [menuOpen, measureMenu]);

  const captureScroll = useCallback(() => {
    const store = useStore.getState();
    const tabId = store.tabs[activeTabId ?? ""] ? activeTabId : null;
    if (!tabId) return;
    const el = getPanelScrollEl(leafId);
    if (!el) return;
    store.updateScrollPos(tabId, el.scrollTop, el.scrollHeight);
    void saveAppConfig();
  }, [leafId, activeTabId]);

  const handleSwitch = useCallback(
    (id: string) => {
      captureScroll();
      useStore.getState().switchTab(id);
    },
    [captureScroll],
  );

  const handleClose = useCallback(
    (id: string) => {
      captureScroll();
      useStore.getState().closeTab(id);
    },
    [captureScroll],
  );

  const setMode = useCallback(
    (m: EditorMode) => useStore.getState().setPaneEditorMode(leafId, m),
    [leafId],
  );

  const runMenu = useCallback(
    (action: PaneMenuAction) => {
      setMenuOpen(false);
      const store = useStore.getState();
      const tab = activeTabId ? store.tabs[activeTabId] : null;
      switch (action) {
        case "new-file":
          store.newTab();
          return;
        case "share": {
          if (!tab) return;
          const text = tab.path ? `${tab.title} ${tab.path}` : tab.content;
          void copyText(text).then((ok) =>
            showNotice(ok ? "分享内容已复制" : "复制失败"),
          );
          return;
        }
        case "splitRight":
          store.splitPane("row");
          return;
        case "splitDown":
          store.splitPane("col");
          return;
        case "source":
          setMode(editorMode === "source" ? "edit" : "source");
          return;
        case "locate": {
          if (!tab?.path) {
            showNotice("此页签尚未保存，无路径可定位");
            return;
          }
          void invoke("reveal_in_finder", { path: tab.path }).catch((e) =>
            log.error("PaneHeader", "定位失败", e),
          );
          return;
        }
        case "presentation":
          window.dispatchEvent(new CustomEvent("presentation-enter"));
          return;
      }
    },
    [activeTabId, leafId, setMode, showNotice, editorMode],
  );

  return (
    <div
      data-testid="pane-header"
      onPointerDown={onHeaderPointerDown}
      className="app-chrome flex items-center shrink-0 border-b border-[var(--app-border)]"
    >
      {topLeft && (
        <div
          data-testid="window-controls-reserve"
          style={{ width: WINDOW_CONTROLS_RESERVE_PX }}
          className="self-stretch shrink-0 flex items-center justify-end pr-1"
        >
          <button
            type="button"
            ref={railEntryRef}
            data-testid="pane-toggle-left"
            aria-pressed={railPinned}
            aria-haspopup="true"
            aria-expanded={railAriaExpanded(railPinned, railOverlayOpen)}
            aria-label={railPinned ? "隐藏左边栏" : "显示左边栏"}
            title={railPinned ? "隐藏左边栏（⌘\\）" : "显示左边栏（⌘\\）"}
            onClick={() =>
              useStore
                .getState()
                .setRailState(railPinned ? "collapsed" : "pinned")
            }
            onPointerEnter={onRailEntryEnter}
            onPointerLeave={onRailEntryLeave}
            onKeyDown={onRailEntryKeyDown}
            className="pane-toggle pane-toggle-left p-0.5 rounded text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)] data-[active=true]:text-[var(--app-accent)] data-[active=true]:hover:text-[var(--app-accent)]"
            data-active={railPinned ? "true" : "false"}
          >
            <Icon name="panelLeft" size={18} />
          </button>
        </div>
      )}
      <ReadingRail
        onOpenPath={(path) => {
          window.dispatchEvent(
            new CustomEvent("rail-overlay-open-file", { detail: path }),
          );
        }}
        overlay
        overlayOpen={railOverlayOpen}
        overlayEntryRef={railEntryRef}
        overlayPanelRef={railOverlayRef}
        overlayOnEnter={onRailOverlayEnter}
        overlayOnLeave={onRailOverlayLeave}
      />
      <div className="flex-1 min-w-0 overflow-hidden">
        <TabBar
          tabs={leafTabs}
          activeTabId={activeTabId}
          onSwitchTab={handleSwitch}
          onCloseTab={handleClose}
          paneId={leafId}
          onReorderTabs={(from, to) =>
            useStore.getState().reorderPaneTabs(leafId, from, to)
          }
          onMoveToPane={(tabId, targetLeafId) =>
            useStore.getState().moveTabToPane(tabId, targetLeafId)
          }
          paneFocused={paneFocused}
        />
      </div>
      <div className="pane-actions" data-open={menuOpen ? "true" : undefined}>
        {!isMedia && (
          <button
            type="button"
            data-testid="pane-mode"
            data-mode={editorMode}
            title={
              editorMode === "preview"
                ? "切换到编辑（⌘⇧M）"
                : "切换到预览（⌘⇧M）"
            }
            aria-label={editorMode === "preview" ? "切换到编辑" : "切换到预览"}
            onClick={() => setMode(nextPaneMode(editorMode))}
            className="p-0.5 mx-1 rounded text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)] shrink-0"
          >
            <Icon
              name={editorMode === "preview" ? "eye" : "pencil"}
              size={18}
            />
          </button>
        )}
        <div className="flex items-center gap-0.5 px-1 shrink-0">
          {showFullscreen && (
            <button
              type="button"
              data-testid="pane-fullscreen"
              title={
                fullscreenPaneId === leafId
                  ? "退出全屏（Esc）"
                  : "全屏当前格 (⌘⇧↵)"
              }
              aria-label={
                fullscreenPaneId === leafId ? "退出全屏" : "全屏当前格"
              }
              aria-pressed={fullscreenPaneId === leafId}
              data-fullscreen={fullscreenPaneId === leafId ? "true" : "false"}
              onClick={() => {
                useStore.getState().focusPane(leafId);
                useStore.getState().toggleFullscreenPane();
              }}
              className="pane-fullscreen-button p-0.5 rounded text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)]"
            >
              <Icon
                name={fullscreenPaneId === leafId ? "collapse" : "expand"}
                size={18}
              />
            </button>
          )}
          <div
            className="relative"
            ref={menuRef}
            onPointerEnter={hoverOpen}
            onPointerLeave={hoverClose}
          >
            <button
              type="button"
              ref={menuButtonRef}
              data-testid="pane-menu-button"
              title="更多操作"
              aria-label="更多操作"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
              className="p-0.5 rounded text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)]"
            >
              <Icon name="more" size={18} />
            </button>
            {menuOpen && (
              <div
                data-testid="pane-menu"
                role="menu"
                ref={menuPanelRef}
                className="absolute z-50 min-w-[132px] rounded border py-1 text-xs shadow-lg"
                style={{
                  ...(menuPos
                    ? {
                        left: menuPos.left,
                        top: menuPos.top,
                        transform: "none",
                      }
                    : {
                        left: "50%",
                        top: "100%",
                        marginTop: 4,
                      }),
                  background: "var(--app-surface)",
                  borderColor: "var(--app-border)",
                  color: "var(--app-text-2)",
                }}
              >
                {getMenuItems("pane-header")
                  .filter(
                    (item) =>
                      item.action !== "presentation" ||
                      activeTab?.fileKind === "markdown",
                  )
                  .map((item: MenuItem) => {
                    const sourcePressed =
                      item.action === "source" && editorMode === "source";
                    const needsPath = item.action === "locate";
                    const pathMissing = needsPath && !activeTab?.path;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        data-menu-item={item.action}
                        aria-pressed={
                          item.action === "source" ? sourcePressed : undefined
                        }
                        disabled={pathMissing}
                        title={
                          pathMissing
                            ? "此页签尚未保存，无路径可定位"
                            : item.label
                        }
                        onClick={() => runMenu(item.action as PaneMenuAction)}
                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <Icon name={item.icon} size={18} />
                        <span>{item.label}</span>
                        {sourcePressed && (
                          <span
                            className="ml-auto"
                            data-testid="pane-menu-source-check"
                          >
                            <Icon name="check" size={14} />
                          </span>
                        )}
                      </button>
                    );
                  })}
              </div>
            )}
          </div>
          {showClosePane && (
            <button
              type="button"
              data-testid="pane-close"
              title="关闭此格"
              aria-label="关闭此格"
              onClick={() => useStore.getState().closePane(leafId)}
              className="p-0.5 rounded text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)]"
            >
              <Icon name="close" size={18} />
            </button>
          )}
          {topRight && (
            <span
              data-testid="pane-toggles-reserve"
              aria-hidden="true"
              className="shrink-0"
              style={{ width: PANE_TOGGLES_RESERVE_PX }}
            />
          )}
        </div>
      </div>
      {notice && (
        <div
          role="status"
          data-export-notice
          className="fixed bottom-6 left-1/2 z-[2147483000] -translate-x-1/2 rounded-full bg-gray-900/90 px-4 py-2 text-sm text-white shadow-lg dark:bg-gray-700/95"
        >
          {notice}
        </div>
      )}
    </div>
  );
}

/** 停靠态 AI 格的头部（layout-portal 9.1）：标题 + ⋯ 菜单 + 关闭。 */
function AiPaneHeader({ leafId }: { leafId: string }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    pushOverlay();
    return () => popOverlay();
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [menuOpen]);

  const run = (action: PaneMenuAction) => {
    setMenuOpen(false);
    if (action === "undockAi" || action === "closePane") {
      useStore.getState().closePane(leafId);
    }
  };

  return (
    <div
      data-testid="ai-pane-header"
      className="app-chrome flex items-center shrink-0 border-b border-[var(--app-border)] px-2 py-1"
    >
      <Icon name="sparkle" size={18} color="var(--app-accent)" />
      <span className="ml-1.5 text-xs font-medium text-[var(--app-text)]">
        AI
      </span>
      <div className="ml-auto flex items-center gap-0.5">
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            data-testid="ai-pane-menu-button"
            title="更多操作"
            aria-label="更多操作"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
            className="p-0.5 rounded text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)]"
          >
            <Icon name="more" size={18} />
          </button>
          {menuOpen && (
            <div
              data-testid="ai-pane-menu"
              role="menu"
              className="absolute right-0 top-full z-50 mt-1 min-w-[150px] rounded border border-[var(--app-border)] bg-[var(--app-surface)] py-1 text-xs shadow-lg"
            >
              {getMenuItems("ai-pane").map((item: MenuItem) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  data-ai-menu-item={item.action}
                  onClick={() => run(item.action as PaneMenuAction)}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--app-sunken)]"
                >
                  <Icon name={item.icon} size={18} />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          data-testid="ai-pane-close"
          title="关闭"
          aria-label="关闭 AI 窗格"
          onClick={() => useStore.getState().closePane(leafId)}
          className="p-0.5 rounded text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)]"
        >
          <Icon name="close" size={18} />
        </button>
      </div>
    </div>
  );
}

function PaneBody({
  leafId,
  activeTabId,
  editorMode,
  paneVisible = true,
}: {
  leafId: string;
  activeTabId: string | null;
  editorMode: EditorMode;
  paneVisible?: boolean;
}) {
  const allTabs = useStore((s) => s.tabs);
  const activeTab = activeTabId ? (allTabs[activeTabId] ?? null) : null;
  // 浏览器页签交给 BrowserView：原生子 webview 浮在 DOM 之上，必须绕开
  // ContentArea 的 CodeMirror / Preview 渲染与 textarea 焦点拦截。
  if (activeTab?.fileKind === "browser") {
    return <BrowserView tabId={activeTab.id} active={paneVisible} />;
  }
  return (
    <ContentArea
      panelId={leafId}
      tabOverride={activeTab}
      modeOverride={editorMode}
    />
  );
}

export default function PaneTreeView() {
  const paneRoot = useStore((s) => s.paneRoot);
  const focusedPaneId = useStore((s) => s.focusedPaneId);
  const fullscreenPaneId = useStore((s) => s.fullscreenPaneId);
  const rootIsLeaf = paneRoot.type === "leaf";
  const prevFullscreenRef = useRef<string | null>(fullscreenPaneId);

  // 全屏进出探针（#1838，DEV + opt-in）：状态切换即打点，两帧后报布局与稳定性。
  useEffect(() => {
    const prev = prevFullscreenRef.current;
    if (prev === fullscreenPaneId) return;
    prevFullscreenRef.current = fullscreenPaneId;
    void fullscreenProbe(fullscreenPaneId !== null, "store");
  }, [fullscreenPaneId]);
  const { startPaneDrag, overlay } = usePaneDragController();
  const topLeftId = fullscreenPaneId ?? topLeftLeafId(paneRoot);
  const topRightId = fullscreenPaneId ?? topRightLeafId(paneRoot);

  // 窗口 resize / 进出全屏（#2069 真机反馈）：整棵分栏树随窗口变宽高，
  // 每格预览同样面临逐帧全量重排。复用拖动期同一降级标记，resize 停止
  // 200ms 后恢复完整排版；卸载兜底清除，避免标记残留让预览停在降级态。
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onResize = (): void => {
      paneDegradationOn();
      if (timer) clearTimeout(timer);
      timer = setTimeout(paneDegradationOff, 200);
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      if (timer) clearTimeout(timer);
      paneDegradationOff();
    };
  }, []);

  return (
    <PaneDragContext.Provider value={startPaneDrag}>
      <div className="relative h-full w-full overflow-hidden pane-tree">
        <PaneNode
          node={paneRoot}
          style={{ width: "100%", height: "100%" }}
          fullscreenId={fullscreenPaneId}
          rootIsLeaf={rootIsLeaf}
          focusedPaneId={focusedPaneId}
          topLeftId={topLeftId}
          topRightId={topRightId}
        />
        <div className="pane-toggles" data-testid="pane-toggles">
          <PaneToggleRight />
        </div>
        <MediaPlayerHost />
      </div>
      <PaneDropIndicators overlay={overlay} />
    </PaneDragContext.Provider>
  );
}
