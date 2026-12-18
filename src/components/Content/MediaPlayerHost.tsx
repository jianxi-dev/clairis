import { createPortal } from "react-dom";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  mediaKey,
  mediaPlayer,
  MEDIA_FULLSCREEN_EXIT_EVENT,
  type MediaPlayerState,
  type MediaSource,
} from "./mediaPlayerState";
import { useEditorStore } from "../../stores/editorStore";
import { useStore } from "../../stores";
import { findLeaf } from "../../lib/paneTree";
import VideoPlayer from "./VideoPlayer";
import { EditorView } from "@codemirror/view";
import {
  buildResizeHandles,
  RESIZE_HANDLE_TITLE,
} from "../../editors/decorations/resizeHandles";
import { applyImageSize, clampWidth } from "../../editors/decorations/image";

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 读出格内容区相对宿主父容器的 rect；leaf 的直接子元素是 [header, 内容区]。 */
function readPaneRect(host: HTMLElement, paneId: string): Rect | null {
  const pane = document.querySelector(`[data-pane-id="${paneId}"]`);
  if (!pane) return null;
  const content =
    pane.children.length > 1 ? (pane.children[1] as HTMLElement) : pane;
  const parent = host.parentElement;
  if (!parent) return null;
  const pr = parent.getBoundingClientRect();
  const r = content.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return {
    left: r.left - pr.left,
    top: r.top - pr.top,
    width: r.width,
    height: r.height,
  };
}

/**
 * 内嵌占位选择器：预览态 `data-media-slot` = paneId（单占位）；编辑态同格多
 * 视频块按 `data-media-from` 区分（#2254），故按 `paneId@from` 精确匹配。
 * `slotKey` 缺省（预览态 / 独立页签）时退化为单占位选择器。
 *
 * `slotMode` 限定占位所属模式（#2743）：`.preview-media-slot` 与
 * `.cm-media-widget` 同带 `data-media-slot`+`data-media-from`，模式切换瞬间
 * 两者可能同时在 DOM（旧态未拆、新态已建），不限定模式会测到另一态的占位 →
 * 覆盖层对到错误位置（真机「预览→编辑画面漂移」）。
 */
function slotSelector(
  paneId: string,
  slotKey?: string,
  slotMode?: "preview" | "edit" | null,
): string {
  const modeClass =
    slotMode === "edit"
      ? ".cm-media-widget"
      : slotMode === "preview"
        ? ".preview-media-slot"
        : "";
  const base =
    slotKey && slotKey !== paneId
      ? `[data-media-slot="${CSS.escape(paneId)}"][data-media-from="${CSS.escape(slotKey)}"]`
      : `[data-media-slot="${CSS.escape(paneId)}"]`;
  return modeClass ? `${modeClass}${base}` : base;
}

/** 内嵌源：定位到占位元素（MD 内嵌视频在正文流中的位置）。 */
function readSlotRect(
  host: HTMLElement,
  paneId: string,
  slotKey?: string,
  slotMode?: "preview" | "edit" | null,
): Rect | null {
  const slot = document.querySelector(slotSelector(paneId, slotKey, slotMode));
  if (!slot) return null;
  const parent = host.parentElement;
  if (!parent) return null;
  const pr = parent.getBoundingClientRect();
  const r = slot.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  // 编辑态内嵌视频（#2812）：宿主挂进 .cm-scroller，坐标取滚动内容坐标系
  // （加 scrollLeft/scrollTop）。这样滚动由浏览器原生带动，不再需要每帧
  // getBoundingClientRect 追赶，WKWebView 合成器滚动下也不会相位漂移。
  if (parent.classList.contains("cm-scroller")) {
    const scroller = parent;
    return {
      left: r.left - pr.left - scroller.clientLeft + scroller.scrollLeft,
      top: r.top - pr.top - scroller.clientTop + scroller.scrollTop,
      width: r.width,
      height: r.height,
    };
  }
  return {
    left: r.left - pr.left,
    top: r.top - pr.top,
    width: r.width,
    height: r.height,
  };
}

/** 0.5px 阈值判定两个 rect 是否等价：小于阈值的位移视为相同，不触发写回。 */
function rectsEqual(a: Rect | null, b: Rect | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
}

/**
 * 媒体播放器宿主（挂在 PaneTreeView/ContentSplitView 层，不随 tab 卸载）
 *
 * - 媒体 tab 激活 → 覆盖**所属格**内容区（visible=true），不遮挡 rail / 其它格
 * - 切到其他 tab → 播放器移出视口继续播放（无迷你条 UI）
 * - 播放器实例始终挂载，源切换走 switchUrl，画中画不丢失
 * - 无格信息（旧调用 / 独立挂载）时退回全尺寸覆盖
 */
export default function MediaPlayerHost() {
  const [state, setState] = useState<MediaPlayerState>(() =>
    mediaPlayer.getState(),
  );

  useEffect(
    () => mediaPlayer.subscribe(() => setState(mediaPlayer.getState())),
    [],
  );

  // 预览态嵌入源由占位内联 VideoPlayer 渲染（随滚动原生移动）；
  // 编辑态嵌入源与独立媒体页签（slotMode=preview 但 embedded=false，无正文占位）仍走 overlay。
  // 注意：编辑源（syncEditMediaSlots）没有 docPath，不能按 docPath 过滤。
  const visibleSources = state.sources.filter(
    (s) => !(s.slotMode === "preview" && s.embedded === true),
  );
  if (visibleSources.length === 0) return null;
  return (
    <>
      {visibleSources.map((source) => (
        <PaneMediaPlayer
          key={mediaKey(source)}
          source={source}
          visible={state.visibility[mediaKey(source)] === true}
          handleVisible={state.handleVisible[mediaKey(source)] === true}
        />
      ))}
    </>
  );
}

/** 单个格的播放器：常驻挂载，按格定位；隐藏时移出视口但继续播放。 */
function PaneMediaPlayer({
  source,
  visible,
  handleVisible,
}: {
  source: MediaSource;
  visible: boolean;
  handleVisible: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const mediaDark = useEditorStore(
    (s) => (s.config.mediaTheme ?? "dark") !== "follow",
  );
  const paneId = source.paneId ?? null;
  const embedded = source.embedded === true;
  const slotKey = source.slotKey ?? undefined;
  const slotMode = source.slotMode ?? null;
  // 编辑态内嵌视频（#2812）：覆盖层挂进所属格的 .cm-scroller，以内容坐标
  // 绝对定位 → 与正文占位同属一个滚动容器，滚动原生同步、不再漂移。
  // 预览态内嵌走内联 VideoPlayer；独立媒体页签（embedded=false）仍挂格层。
  const scrollerMount = embedded && !!slotKey && slotMode === "edit";
  const [scrollerEl, setScrollerEl] = useState<HTMLElement | null>(() => {
    if (!scrollerMount || !paneId) return null;
    return (
      document.querySelector<HTMLElement>(
        `[data-pane-id="${CSS.escape(paneId)}"] .cm-scroller`,
      ) ?? null
    );
  });
  useEffect(() => {
    if (!scrollerMount || !paneId) return;
    if (scrollerEl?.isConnected) return;
    let cancelled = false;
    let raf = 0;
    const find = () =>
      document.querySelector<HTMLElement>(
        `[data-pane-id="${CSS.escape(paneId)}"] .cm-scroller`,
      );
    const retry = (): void => {
      if (cancelled) return;
      const el = find();
      if (el) {
        setScrollerEl((prev) => (prev === el ? prev : el));
        return;
      }
      raf = requestAnimationFrame(retry);
    };
    raf = requestAnimationFrame(retry);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [scrollerMount, paneId, scrollerEl]);
  const scrollerPortal = scrollerMount && scrollerEl ? scrollerEl : null;
  const [paneRect, setPaneRect] = useState<{
    paneId: string;
    slotMode: string | null;
    rect: Rect | null;
  } | null>(null);
  const probed = paneRect?.paneId === paneId && paneRect.slotMode === slotMode;
  const rect = probed ? paneRect.rect : null;
  /**
   * 屏外判定（#2722）。
   *
   * `rect === null` 有两种成因，必须分开：
   * - 占位被 CM6 虚拟化回收（滚出视口）：文档仍打开，占位装回后继续定位。
   *   此时覆盖层须留在原位，写屏外再拉回就是真机「视频块颤抖」的来源。
   * - 源所属文档已关闭 / 视图已拆：占位不会回来，覆盖层须移出视口。
   *
   * 判据与 `mediaSlot.ts` 的卸载分流一致：按源 filePath 的目录是否仍在打开的
   * 页签里。`visible=false`（切 tab / 源销毁）仍直接屏外。
   */
  const openDirsKey = useStore((s) =>
    Object.values(s.tabs)
      .map((t) => t.path)
      .filter((p): p is string => p !== null)
      .map((p) => p.slice(0, p.lastIndexOf("/") + 1))
      .join("\n"),
  );
  const docOpen = useMemo(() => {
    if (!paneId) return true;
    const dir = source.filePath.slice(0, source.filePath.lastIndexOf("/") + 1);
    return openDirsKey
      .split("\n")
      .some((open) => open !== "" && dir.startsWith(open));
  }, [paneId, source.filePath, openDirsKey]);
  // 本格活动页签的文档路径：源可见性绑定活动文档门禁（切页签残留）。
  const activeTabPath = useStore((s) => {
    if (!paneId) return null;
    const leaf = findLeaf(s.paneRoot, paneId);
    const tid = leaf?.activeTabId ?? null;
    return tid ? (s.tabs[tid]?.path ?? null) : null;
  });
  const foreignDoc =
    slotMode !== null &&
    !!source.docPath &&
    !!activeTabPath &&
    source.docPath !== activeTabPath;
  const offscreen =
    !visible ||
    foreignDoc ||
    (paneId !== null && (!probed || (rect === null && !docOpen)));
  /**
   * 每次渲染刷新的 offscreen 快照，供 `apply` 的同步直写分支读取。
   *
   * 同步直写必须尊重最新 offscreen：minimize（visible=false）后 RO / 滚动触发
   * 的 `apply(sync=true)` 会按「保留上次位置」把覆盖层写回屏内，撤销 minimize
   * ——e2e tab-switch 残留用例 4 failed 的根因。事件回调里 state 可能滞后一拍，
   * 但 ref 随渲染刷新，minimize 的 emit 总在下一个 RO / 滚动事件前完成渲染。
   */
  const offscreenRef = useRef(offscreen);
  offscreenRef.current = offscreen;
  /**
   * 最近一次实测 rect（含 paneId）：滚动路径同步写 DOM 时更新。
   *
   * 滚动事件与绘制同帧，同步分支直接写 DOM 纠正本帧，但 React state 要等
   * rAF 后的提交才更新（#2465）。这期间任何重渲染（媒体 timeupdate、hover
   * 状态、popover 开关…）都会用**旧 state** 重写 style，把刚纠正的 top 覆盖
   * 回去 → 真机「视频上下跳」。故同步路径同时更新 ref 与 state：ref 供绘制前
   * 的 layout effect 读最新值回填 DOM，state 维持重渲染语义。
   */
  const liveRectRef = useRef<{
    paneId: string;
    slotKey: string;
    slotMode: string | null;
    rect: Rect | null;
  } | null>(null);
  /**
   * 重绑 ResizeObserver 到当前占位（round-10 真机「缩小后再拉大，画面不跟随」）。
   *
   * 拖动改宽后 CM6 会重建 widget DOM（`MediaWidget.updateDOM` 宽度变化返回
   * false → 新节点），RO 观察的旧节点已脱离文档 → 后续拖动不再重测，覆盖层
   * 停在旧 rect。把手层每帧改围时调它：重绑 RO 到当前占位并补一次实测。
   */
  const reobserveRef = useRef<() => void>(() => {});

  // 绘制前把最新实测 rect 回填 DOM：滚动同步分支已写过的帧不被随后到达的
  // 过期 state 提交覆盖。隐藏态（visible=false / 屏外）不得回填——否则
  // style 已置 left:-99999 又被 live rect 拉回，视频会停在错误的格上。
  useLayoutEffect(() => {
    if (!visible || offscreen) return;
    const host = hostRef.current;
    if (!host) return;
    const live = liveRectRef.current;
    if (!live || live.paneId !== paneId || live.slotMode !== slotMode) return;
    if (!live.rect) return;
    host.style.left = `${live.rect.left}px`;
    host.style.top = `${live.rect.top}px`;
    host.style.width = `${live.rect.width}px`;
    host.style.height = `${live.rect.height}px`;
  });

  // 首帧 / 占位延迟挂载 / 切模式：slot 在宿主首次布局后才进 DOM（CM6 虚拟化），
  // 此时既无 scroll 事件也无 ResizeObserver 触发，覆盖层会停在旧 rect。
  // 绘制后补一帧实测，把覆盖层对到占位。切模式（预览↔编辑）后占位几何不同，
  // 必须重测，否则沿用另一态 rect（#2743 真机「预览→编辑画面漂移」）。
  useLayoutEffect(() => {
    if (!paneId || (probed && rect !== null)) return;
    const raf = requestAnimationFrame(() => {
      const host = hostRef.current;
      if (!host) return;
      const next = embedded
        ? readSlotRect(host, paneId, slotKey, slotMode)
        : readPaneRect(host, paneId);
      if (!next) return;
      liveRectRef.current = {
        paneId,
        slotKey: slotKey ?? "",
        slotMode,
        rect: next,
      };
      setPaneRect({ paneId, slotMode, rect: next });
    });
    return () => cancelAnimationFrame(raf);
  }, [paneId, embedded, slotKey, slotMode, probed, rect]);

  // 回顶 / 占位重挂 / 切回可见：slot 重新进 DOM 或源从隐藏恢复时同样无
  // scroll 事件，主动补一次实测。
  useLayoutEffect(() => {
    if (!paneId || !visible) return;
    const host = hostRef.current;
    if (!host) return;
    const next = embedded
      ? readSlotRect(host, paneId, slotKey, slotMode)
      : readPaneRect(host, paneId);
    if (!next) return;
    const prev = liveRectRef.current;
    if (
      prev &&
      prev.paneId === paneId &&
      prev.slotMode === slotMode &&
      rectsEqual(prev.rect, next)
    ) {
      return;
    }
    liveRectRef.current = {
      paneId,
      slotKey: slotKey ?? "",
      slotMode,
      rect: next,
    };
    setPaneRect({ paneId, slotMode, rect: next });
  }, [paneId, embedded, slotKey, slotMode, visible]);

  useEffect(() => {
    if (!paneId) {
      setPaneRect(null);
      liveRectRef.current = null;
      return;
    }
    const host = hostRef.current;
    if (!host) return;
    let raf = 0;
    let probeRaf = 0;
    /**
     * 写回 rect。
     *
     * `sync` 用于滚动路径：滚动事件与浏览器绘制同帧，若只走 rAF，本帧仍画
     * 旧 top（rAF 在绘制后跑）→ 覆盖层相对占位漂移**一个滚动步长**（真机
     * round-6 反馈的「视频上下跳」；headless 逐帧实测 Δtop 达 120px）。
     * 同步分支直接写 DOM（不经 React state），把这一帧的绘制纠正回来；
     * 非滚动路径仍走 state，保持既有去重与重渲染语义。
     *
     * 占位被 CM6 虚拟化回收（滚出视口）时 `readSlotRect` 返回 null。此时
     * **不能**把覆盖层写成屏外：滚动帧里占位会反复进出 DOM，写屏外再拉回
     * 就是真机「视频块颤抖」的另一半来源（#2722）。回收是临时的——文档仍
     * 打开、块仍在文档里，占位装回后继续定位即可。故 null 时保留上一次实测
     * 值用于绘制（`liveRectRef` + DOM），但 `paneRect` state 仍记 null，让
     * `offscreen` 的「文档已关」判据不被保留值糊住。
     */
    const apply = (next: Rect | null, sync: boolean): void => {
      const prev = liveRectRef.current;
      // 保留旧值仅限「同一块占位被 CM6 虚拟化临时回收」：paneId / slotKey /
      // slotMode 都相同才可能是同一占位。切模式（预览↔编辑）后几何不同，
      // 保留即「视频画面漂移」（#2743）。
      const sameSlot =
        prev !== null &&
        prev.paneId === paneId &&
        prev.slotKey === (slotKey ?? "") &&
        prev.slotMode === slotMode;
      const kept = !next && sameSlot ? prev.rect : next;
      // 去重针对**实测值**：保留值与实测值相等不等于「state 已同步」——
      // 回收帧里实测为 null、保留为旧值，若在此早退，`paneRect` 永远停在
      // 旧值，`offscreen` 判据就永远不触发。
      if (prev && sameSlot && rectsEqual(prev.rect, next)) {
        return;
      }
      liveRectRef.current = {
        paneId,
        slotKey: slotKey ?? "",
        slotMode,
        rect: kept,
      };
      if (sync) {
        // minimize 后滚动 / RO 触发的同步直写会按保留值拉回屏内、撤销
        // minimize——offscreenRef 读最新屏外态防此。
        if (!kept || offscreenRef.current) {
          host.style.left = "-99999px";
        } else {
          host.style.left = `${kept.left}px`;
          host.style.top = `${kept.top}px`;
          host.style.width = `${kept.width}px`;
          host.style.height = `${kept.height}px`;
        }
        // 同步路径也提交 state：既有去重（rectsEqual）已挡住亚像素抖动，
        // 提交让重渲染语义完整（可见性 / 把手层依赖 paneRect）。
        setPaneRect({ paneId, slotMode, rect: next });
        return;
      }
      setPaneRect({ paneId, slotMode, rect: next });
    };
    const update = (): void => {
      raf = 0;
      apply(
        embedded
          ? readSlotRect(host, paneId, slotKey, slotMode)
          : readPaneRect(host, paneId),
        false,
      );
    };
    const schedule = (): void => {
      if (raf) return;
      raf = requestAnimationFrame(update);
    };
    update();
    // 首帧兜底（#2371）：slot / 内容区首帧可能尚未布局（rect 为 0 → readXxxRect
    // 返回 null → offscreen），此后无事件再触发重算。双帧后再补一次；仍为 0
    // 则再追一帧（封顶 3 次），避免覆盖层永久停在屏外。
    let retries = 0;
    const probe = (): void => {
      if (retries >= 3) return;
      retries += 1;
      schedule();
      if (retries < 3) {
        probeRaf = requestAnimationFrame(probe);
      }
    };
    probeRaf = requestAnimationFrame(probe);
    const pane = document.querySelector(`[data-pane-id="${paneId}"]`);
    const content =
      pane && pane.children.length > 1
        ? (pane.children[1] as HTMLElement)
        : pane;
    const slot = embedded
      ? document.querySelector(slotSelector(paneId, slotKey, slotMode))
      : null;
    const target = slot ?? content;
    // 滚动重算（#2373）：readXxxRect 用视口相对坐标，滚动时占位在动、覆盖层
    // 不动 → 漂移。scroll 不冒泡，但捕获阶段能吃到内滚容器（.preview-content /
    // .cm-scroller / .content-scroll）。
    //
    // 滚动路径同步写回（round-6）：rAF 在绘制后跑，本帧仍画旧 top，覆盖层
    // 相对占位漂移一个滚动步长。捕获阶段直接改 DOM，纠正本帧绘制。
    //
    // 滚动活动期逐帧纠正（round-10）：WKWebView 惯性滚动以低频派发 scroll
    // 事件，而画面 16ms/帧——两次事件之间合成器已滚动、覆盖层无人纠正 = 肉眼
    // 顿挫。rAF 回调在所有引擎的「绘制步骤」之前执行，故滚动活动期逐帧读占位
    // 实测并同步写回，纠正必然落在绘制前，不依赖事件频率；静默 200ms 后自停。
    // #2812：宿主挂进 .cm-scroller 时，滚动由同一个滚动容器原生带动（内容坐标
    // 定位），不再监听 scroll / 每帧 rAF 追赶——WKWebView 惯性/合成器滚动下
    // getBoundingClientRect 与 scrollOut 事件相位不一致，追赶恰恰造成漂移。
    const nativeScroll =
      host.parentElement?.classList.contains("cm-scroller") === true;
    let scrollLoopRaf = 0;
    let lastScrollAt = 0;
    const SCROLL_IDLE_MS = 200;
    const scrollLoop = (): void => {
      scrollLoopRaf = 0;
      apply(
        embedded
          ? readSlotRect(host, paneId, slotKey, slotMode)
          : readPaneRect(host, paneId),
        true,
      );
      if (performance.now() - lastScrollAt < SCROLL_IDLE_MS) {
        scrollLoopRaf = requestAnimationFrame(scrollLoop);
      }
    };
    const onScroll = (): void => {
      lastScrollAt = performance.now();
      apply(
        embedded
          ? readSlotRect(host, paneId, slotKey, slotMode)
          : readPaneRect(host, paneId),
        true,
      );
      if (!scrollLoopRaf) scrollLoopRaf = requestAnimationFrame(scrollLoop);
    };
    if (!nativeScroll) {
      window.addEventListener("scroll", onScroll, {
        capture: true,
        passive: true,
      });
    }
    // 全屏退出重测（#2466）：网页全屏把 $player 移入 body，退出经 ArtPlayer
    // 还原 cssText 并插回原容器；宿主 rect 在此期间可能已过期，而 window
    // resize 在 WKWebView 下未必触发。显式事件让宿主重读 slot / 内容区，
    // 并（经 VideoPlayer 订阅）触发一次 autoSize，使画面回到占位。
    window.addEventListener(MEDIA_FULLSCREEN_EXIT_EVENT, schedule);
    // 拖动改宽与滚动同属「同帧必须对位」：滚动路径直接写 DOM（sync=true），
    // 拖动若走 rAF + React state 会晚一帧 → 放大时占位与覆盖层之间出现细缝。
    const syncMeasure = (): void => {
      apply(
        embedded
          ? readSlotRect(host, paneId, slotKey, slotMode)
          : readPaneRect(host, paneId),
        true,
      );
    };
    if (typeof ResizeObserver === "undefined" || !target) {
      reobserveRef.current = () => syncMeasure();
      window.addEventListener("resize", schedule);
      return () => {
        reobserveRef.current = () => {};
        if (raf) cancelAnimationFrame(raf);
        if (probeRaf) cancelAnimationFrame(probeRaf);
        if (scrollLoopRaf) cancelAnimationFrame(scrollLoopRaf);
        window.removeEventListener("scroll", onScroll, { capture: true });
        window.removeEventListener("resize", schedule);
        window.removeEventListener(MEDIA_FULLSCREEN_EXIT_EVENT, schedule);
      };
    }
    const ro = new ResizeObserver(schedule);
    const observeTargets = (): void => {
      ro.disconnect();
      if (embedded) {
        const cur = document.querySelector(
          slotSelector(paneId, slotKey, slotMode),
        );
        if (cur) ro.observe(cur);
        if (nativeScroll) {
          // 内容坐标系下滚动不改变占位内容坐标；观察滚动容器与 .cm-content
          // 仅用于分栏改宽 / 上方布局变化后的重排对齐，滚动事件本身不触发。
          ro.observe(host.parentElement as HTMLElement);
          const cmContent =
            cur?.closest(".cm-content") ??
            document.querySelector(
              `[data-pane-id="${CSS.escape(paneId)}"] .cm-content`,
            );
          if (cmContent) ro.observe(cmContent);
        }
      } else if (target) {
        ro.observe(target);
      }
    };
    observeTargets();
    reobserveRef.current = () => {
      observeTargets();
      syncMeasure();
    };
    window.addEventListener("resize", schedule);
    return () => {
      reobserveRef.current = () => {};
      if (raf) cancelAnimationFrame(raf);
      if (probeRaf) cancelAnimationFrame(probeRaf);
      if (scrollLoopRaf) cancelAnimationFrame(scrollLoopRaf);
      ro.disconnect();
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", schedule);
      window.removeEventListener(MEDIA_FULLSCREEN_EXIT_EVENT, schedule);
    };
  }, [paneId, embedded, slotKey, slotMode, scrollerPortal]);

  const style: CSSProperties = {
    position: "absolute",
    left: offscreen ? -99999 : rect ? rect.left : 0,
    top: rect ? rect.top : 0,
    width: rect ? rect.width : "100%",
    height: rect ? rect.height : "100%",
    zIndex: 40,
    background: "var(--app-bg, #fff)",
    // 画面圆角：与预览态 .preview-media-slot / 图片同一 token，四角裁在
    // 播放器画面与宿主背景上。非原生宿主 overflow:hidden 裁画面；原生滚动
    // 宿主外盒 overflow:visible 让把手外探，画面圆角交给内层 clip 盒。
    borderRadius: "var(--media-radius)",
    overflow: "hidden",
    // 编辑态（带块级 slotKey）：覆盖层根不 intercept，占位才能被选中 / 缩放手柄
    // （#2254）；交互由播放器内部控件承担。预览态与独立页签保持全交互。
    pointerEvents: slotKey ? "none" : visible ? "auto" : "none",
  };

  const player = (
    <VideoPlayer
      filePath={source.filePath}
      url={source.url}
      fileKind={source.fileKind}
      embedded={source.embedded === true}
      paneId={paneId ?? undefined}
      slotKey={slotKey}
      slotOverlay
      onTimeUpdate={(time) =>
        mediaPlayer.setCurrentTime(mediaKey(source), time)
      }
    />
  );
  if (!scrollerPortal) {
    return (
      <div
        ref={hostRef}
        style={style}
        data-media-pane={paneId ?? undefined}
        data-media-theme={mediaDark ? "dark" : undefined}
        data-media-edit={slotKey ? "true" : undefined}
      >
        {player}
        {handleVisible && slotKey && !offscreen ? (
          <MediaResizeHandleLayer
            paneId={paneId}
            slotKey={slotKey}
            slotMode={slotMode}
            onGeometryChange={() => reobserveRef.current()}
          />
        ) : null}
      </div>
    );
  }
  // 原生滚动宿主（#2812）：整个 [data-media-pane] 挂进 .cm-scroller，与占位
  // 同处内容坐标系，滚动由浏览器原生带动；外盒 overflow:visible 让把手层
  // 可外探 5px，画面圆角由内层 clip 负责（宿主 overflow 测试仍语义等价）。
  return createPortal(
    <div
      ref={hostRef}
      style={{ ...style, overflow: "visible" }}
      data-media-pane={paneId ?? undefined}
      data-media-theme={mediaDark ? "dark" : undefined}
      data-media-edit={slotKey ? "true" : undefined}
    >
      <div
        data-media-clip="true"
        style={{
          position: "absolute",
          inset: 0,
          overflow: "hidden",
          borderRadius: "var(--media-radius)",
        }}
      >
        {player}
      </div>
      {handleVisible && slotKey && !offscreen ? (
        <MediaResizeHandleLayer
          paneId={paneId}
          slotKey={slotKey}
          slotMode={slotMode}
          nativeScroll
          onGeometryChange={() => reobserveRef.current()}
        />
      ) : null}
    </div>,
    scrollerPortal,
  );
}

/**
 * 编辑态视频块的缩放手柄层（#2456）。
 *
 * 画在覆盖层内（`[data-media-pane]` 内，z-index 40 之上），避免被播放器画面
 * 压住——这是「把手在真机上不可见」的根因。几何与图片 / 预览态共用
 * `buildResizeHandles`（同一份 8 向定义）。
 *
 * 拖拽只改宽度（与编辑态 `MediaWidget.beginResize` 同口径）：预览改槽宽，
 * 松手写回 `{width=…}`。写回经 `applyImageSize` 派发到该占位所属的视图。
 */
function MediaResizeHandleLayer({
  paneId,
  slotKey,
  slotMode,
  nativeScroll = false,
  onGeometryChange,
}: {
  paneId: string | null;
  slotKey: string;
  slotMode: "preview" | "edit" | null;
  /** 宿主挂在 .cm-scroller 内容流：把手层随宿主原生滚动，不再 fixed + rAF 追赶（#2812）。 */
  nativeScroll?: boolean;
  onGeometryChange?: () => void;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  // 回调经 ref 读取：父组件每次渲染都传新函数，若进 effect 依赖，
  // 滚动期每帧 setPaneRect 重渲染都会拆掉重建把手层（会重新颤抖）。
  const onGeometryChangeRef = useRef(onGeometryChange);
  onGeometryChangeRef.current = onGeometryChange;

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const handles = buildResizeHandles();
    for (const { el } of handles) layer.appendChild(el);

    const readSlot = (): HTMLElement | null =>
      document.querySelector<HTMLElement>(
        slotSelector(paneId ?? "", slotKey, slotMode),
      );

    // 原生滚动宿主（#2812）：把手层用 CSS absolute inset:0 跟着宿主内容盒，
    // 随 .cm-scroller 原生滚动；不再 fixed + 每帧读 slot getBoundingClientRect，
    // 消除 WKWebView 滚动帧相位差造成的画面/把手漂移。
    let raf = 0;
    if (nativeScroll) {
      layer.style.position = "";
      layer.style.left = "";
      layer.style.top = "";
      layer.style.width = "";
      layer.style.height = "";
      layer.style.zIndex = "41";
      layer.style.pointerEvents = "none";
    } else {
      // 把手层 fixed 定位：宿主 [data-media-pane] 的 overflow:hidden 会裁掉
      // 外探 5px 的 e/w/s 把手（中心落在宿主外即不可命中）。fixed 脱离裁切，
      // 每帧按 slot 视口 rect 重定位，跟随滚动。
      layer.style.position = "fixed";
      layer.style.zIndex = "41";
      layer.style.pointerEvents = "none";
      const sync = (): void => {
        const slot = readSlot();
        if (!slot) return;
        const r = slot.getBoundingClientRect();
        layer.style.left = `${r.left}px`;
        layer.style.top = `${r.top}px`;
        layer.style.width = `${r.width}px`;
        layer.style.height = `${r.height}px`;
      };
      sync();
      const loop = (): void => {
        sync();
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    }

    const onMouseDown = (event: MouseEvent): void => {
      if (event.button !== 0) return;
      const handleEl = (event.target as Element | null)?.closest(
        "[data-handle]",
      ) as HTMLElement | null;
      if (!handleEl) return;
      event.preventDefault();
      event.stopPropagation();
      const spec = handles.find((h) => h.el === handleEl)?.spec;
      if (!spec) return;
      const slot = readSlot();
      if (!slot) return;
      const startX = event.clientX;
      const startY = event.clientY;
      const startW = slot.getBoundingClientRect().width;
      const startH = slot.getBoundingClientRect().height;
      if (startW <= 0) return;
      const ratio = startH > 0 ? startW / startH : 16 / 9;
      // widget max-width:100% 相对包含块内容盒：上限取父行内容宽（扣 padding，
      // 与 CSS max-width:100% 同口径）。用 clientWidth 会多出行的左右内边距
      // （实测 6+2px）→ 拖到上限时可见宽比写回值小一截。
      const parentEl = slot.parentElement;
      const parentW = parentEl
        ? parentEl.clientWidth -
          parseFloat(getComputedStyle(parentEl).paddingLeft) -
          parseFloat(getComputedStyle(parentEl).paddingRight)
        : 0;
      const maxW = parentW > 0 ? parentW : Infinity;
      const rawWidthAt = (dx: number, dy: number): number =>
        spec.width
          ? clampWidth(startW + spec.signX * dx)
          : clampWidth(
              startH > 0 ? (startH + spec.signY * dy) * ratio : startW,
            );
      const widthAt = (dx: number, dy: number): number =>
        Math.min(rawWidthAt(dx, dy), maxW);
      const originalWidth = slot.style.width;

      // 记住最后一帧 onMove 的宽度：松手时 mouseup 的坐标与最后一帧 mousemove
      // 在真机上可能差几像素（指针采样/合并）→ 用 up 坐标重算会写回比拖拽时
      // 看到的略窄的值（真机「拉大后回缩一点」）。提交用户看到的值。
      let lastWidth: number | null = null;
      const onMove = (move: MouseEvent): void => {
        const width = widthAt(move.clientX - startX, move.clientY - startY);
        lastWidth = width;
        slot.style.width = `${Math.round(width)}px`;
        onGeometryChangeRef.current?.();
      };
      const onUp = (up: MouseEvent): void => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        const dx = up.clientX - startX;
        const dy = up.clientY - startY;
        slot.style.width = originalWidth;
        if (Math.hypot(dx, dy) < 3) return;
        const width = lastWidth ?? widthAt(dx, dy);
        const view = EditorView.findFromDOM(slot);
        if (!view) return;
        const liveFrom = Number(slot.dataset.mediaFrom);
        applyImageSize(
          view,
          Number.isFinite(liveFrom) ? liveFrom : 0,
          Math.round(width),
          null,
        );
        onGeometryChangeRef.current?.();
        requestAnimationFrame(() => onGeometryChangeRef.current?.());
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    };

    layer.addEventListener("mousedown", onMouseDown);
    return () => {
      cancelAnimationFrame(raf);
      layer.removeEventListener("mousedown", onMouseDown);
      layer.replaceChildren();
    };
  }, [paneId, slotKey, slotMode, nativeScroll]);

  return (
    <div
      ref={layerRef}
      className="cm-media-resize-layer"
      data-media-resize-layer={slotKey}
      aria-label={RESIZE_HANDLE_TITLE}
    />
  );
}
