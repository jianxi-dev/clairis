/**
 * 页签内真实浏览器视图。
 *
 * 原生子 webview 浮在 DOM 上，本组件只做两件事：
 *  1. 渲染一个占位 div —— 它的 DOM 矩形就是子 webview 应覆盖的位置；
 *  2. 渲染浏览器工具栏（地址栏 + 后退/前进/刷新），并把用户操作转成 IPC。
 *
 * 关键约束（AGENTS.md）：WKWebView 焦点/滚动/输入法差异只在真机可见，本地
 * headless 绿灯不是验收证据。bounds 取 getBoundingClientRect 的逻辑像素，
 * 相对主窗口直接传 Rust（Tauri 内部按 scale_factor 换算）。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { useStore, DEFAULT_BROWSER_URL } from "../../stores";
import {
  boundsFromRect,
  boundsKey,
  browserFind,
  openOrNavigate,
  browserHistory,
  closeBrowser,
  compactAddress,
  completionGhost,
  dispatchBridgeMessage,
  displayAddress,
  ensureBrowser,
  getBrowserZoom,
  hasBrowserWebview,
  hideBrowser,
  inlineCompletion,
  isPublicHttpUrl,
  matchHistorySuggestions,
  matchingOpenTab,
  onBridgeMessage,
  onBrowserZoomChange,
  parseAddress,
  scaleSelectionRect,
  searchUrl,
  showBrowser,
  setSinkPopupExempt,
  setSinkStyle,
  suppressBrowserWebviews,
  restoreBrowserWebviews,
  syncBounds,
  type BridgeMessage,
  type BrowserExtractRect,
  type BrowserFindResult,
  type BrowserHistoryEntry,
} from "../../lib/browserHost";
import { isTauriEnv } from "../../utils/tauri";
import { useBrowserFindStore } from "../../stores/browserFind";
import { useBrowserSettingsStore } from "../../stores/browserSettings";
import { useEditorStore } from "../../stores/editorStore";
import { useConfig } from "../../hooks/useConfig";
import { useAiEntryStore } from "../../hooks/useAiEntry";
import { useSinkExemptRect } from "../../hooks/useSinkExemptRect";
import {
  makeUniqueEvidenceId,
  makeWebPageEvidence,
} from "../../lib/agent/evidence";
import { focusBrowserTabFromBridge } from "../../lib/browserTabFocus";
import { routeAddLibrary } from "./excalidrawLibraryBridge";
import BrowserSettingsPanel from "../BrowserSettingsPanel";
import Icon from "../Icon";
import FaviconImg from "../FaviconImg";
import BrowserStartPage from "../BrowserStartPage";

interface BrowserViewProps {
  tabId: string;
  /** 当前 pane 是否激活（非激活 pane 的 webview 也要隐藏）。 */
  active: boolean;
}

interface BrowserViewProps {
  tabId: string;
  /** 当前 pane 是否激活（非激活 pane 的 webview 也要隐藏）。 */
  active: boolean;
}

/**
 * 页内查找条（BR-14）：输入防抖 200ms 下发 find，桥 'find' 回传更新计数；
 * Enter 向后 / Shift+Enter 向前环形跳转，Esc 关闭。状态自持，卸载即复位
 * （guest 高亮清除由父层在关闭/卸载时机下发 clear）。
 */
function BrowserFindBar({
  tabId,
  onClose,
}: {
  tabId: string;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState(0);
  const [total, setTotal] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<number | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    // 桥 'find' 结果回传 → 计数更新（订阅票 1.1 分发表）。
    const off = onBridgeMessage("find", (msg) => {
      const payload = msg.payload as BrowserFindResult;
      if (payload?.action !== "result") return;
      setTotal(payload.total);
      setCurrent(payload.current);
    });
    return () => {
      off();
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
      }
    };
  }, []);

  const onFindChange = (value: string) => {
    setQuery(value);
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
    }
    if (!value.trim()) {
      void browserFind(tabId, "clear");
      return;
    }
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      void browserFind(tabId, "find", value);
    }, 200);
  };

  const gotoMatch = (next: number) => {
    if (total <= 0) return;
    setCurrent(next);
    void browserFind(tabId, "goto", String(next));
  };
  // 环形步进（1 起始）：dir=1 向后、-1 向前。
  const step = (dir: number) =>
    gotoMatch(((((current - 1 + dir) % total) + total) % total) + 1);

  const onFindKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === "Enter" && total > 0) {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    }
  };

  return (
    <div
      data-testid="browser-find-bar"
      className="app-chrome shrink-0 flex items-center gap-2 px-2 py-1.5 border-b border-[var(--app-border)]"
    >
      <Icon
        name="search"
        size={14}
        className="shrink-0 text-[var(--app-text-3)]"
      />
      <input
        ref={inputRef}
        data-testid="browser-find-input"
        value={query}
        onChange={(e) => onFindChange(e.target.value)}
        onKeyDown={onFindKeyDown}
        placeholder="页内查找"
        className="flex-1 min-w-0 bg-transparent outline-none text-[13px] text-[var(--app-text)]"
      />
      <button
        type="button"
        data-testid="browser-find-prev"
        title="上一个（Shift+Enter）"
        aria-label="上一个匹配"
        disabled={total <= 0}
        onClick={() => step(-1)}
        className="shrink-0 p-0.5 rounded text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)] disabled:opacity-40 disabled:pointer-events-none"
      >
        <Icon name="arrowUp" size={14} />
      </button>
      <button
        type="button"
        data-testid="browser-find-next"
        title="下一个（Enter）"
        aria-label="下一个匹配"
        disabled={total <= 0}
        onClick={() => step(1)}
        className="shrink-0 p-0.5 rounded text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)] disabled:opacity-40 disabled:pointer-events-none"
      >
        <Icon name="chevronDown" size={14} />
      </button>
      <span
        data-testid="browser-find-count"
        className="shrink-0 text-[12px] text-[var(--app-text-3)]"
      >
        {total > 0 ? `${current}/${total}` : "0/0"}
      </span>
      <button
        type="button"
        data-testid="browser-find-close"
        title="关闭查找（Esc）"
        aria-label="关闭查找"
        onClick={onClose}
        className="shrink-0 p-0.5 rounded text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)]"
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

interface StatePayload {
  tabId: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

interface ExternalPayload {
  tabId: string;
  url: string;
}

// BR-11 会话记忆：用户确认过的外部 host 本次会话直接放行，不再重复询问。
const acceptedExternalHosts = new Set<string>();
function externalHostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return url;
  }
}

export default function BrowserView({ tabId, active }: BrowserViewProps) {
  const tab = useStore((s) => s.tabs[tabId]);
  const updateBrowserState = useStore((s) => s.updateBrowserState);
  const placeholderRef = useRef<HTMLDivElement>(null);
  const addressInputRef = useRef<HTMLInputElement>(null);
  const [address, setAddress] = useState(
    tab?.browserState?.url ?? tab?.path ?? "",
  );
  // 首屏加载遮罩：新建子 webview 到页面绘制完成之间，原生层是未绘制的黑。
  // pageReady 期间用不透明盖板盖住占位区（不盖工具栏），隐藏黑底。
  const [pageReady, setPageReady] = useState(true);
  const loadTimerRef = useRef<number | null>(null);

  const clearLoadTimer = useCallback(() => {
    if (loadTimerRef.current !== null) {
      window.clearTimeout(loadTimerRef.current);
      loadTimerRef.current = null;
    }
  }, []);

  // 新建页签（仍在默认起始页）时聚焦地址栏，直接输入网址即可导航；
  // 已导航过的页签切回来不抢焦点（页面交互优先）。
  useEffect(() => {
    if ((tab?.browserState?.url ?? tab?.path ?? "") === DEFAULT_BROWSER_URL) {
      addressInputRef.current?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 回灌 browser://state 事件 → store + 地址栏。
  useEffect(() => {
    if (!isTauriEnv()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen("browser://state", (event) => {
      const payload = event.payload as StatePayload;
      if (payload.tabId !== tabId) return;
      updateBrowserState(tabId, {
        url: payload.url,
        title: payload.title,
        loading: payload.loading,
        canGoBack: payload.canGoBack,
        canGoForward: payload.canGoForward,
      });
      if (payload.url) setAddress(payload.url);
      // 页面绘制完成 → 撤首屏遮罩；loading=true 的中间态不撤（旧页面仍
      // 可见则不遮，见 pageReady 初值策略）。
      if (!payload.loading && payload.url) {
        clearLoadTimer();
        setPageReady(true);
      }
    }).then((fn) => {
      // StrictMode 双挂载：清理先于 resolve 时迟到反注册，防监听器泄漏
      //（晨测五轮：泄漏监听曾使 linkroute 建签两次）。
      if (disposed) {
        fn();
        return;
      }
      unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [tabId, updateBrowserState, clearLoadTimer]);

  // 外部 scheme 确认（BR-11）：Rust 取消导航并广播，本页签弹出确认条；
  // 同 URL 已在确认中则去重，防 iframe/重复触发刷屏。
  const [externalConfirm, setExternalConfirm] = useState<string | null>(null);
  useEffect(() => {
    if (!isTauriEnv()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen("browser://external", (event) => {
      const payload = event.payload as ExternalPayload;
      if (payload.tabId !== tabId) return;
      // 已接受的 host：直接走系统打开，不再弹确认条。
      if (acceptedExternalHosts.has(externalHostOf(payload.url))) {
        void invoke("browser_open_external", { url: payload.url }).catch((e) =>
          console.error("[browser] open external failed", e),
        );
        return;
      }
      setExternalConfirm((current) =>
        current === payload.url ? current : payload.url,
      );
    }).then((fn) => {
      // StrictMode 双挂载：清理先于 resolve 时迟到反注册，防监听器泄漏
      //（晨测五轮：泄漏监听曾使 linkroute 建签两次）。
      if (disposed) {
        fn();
        return;
      }
      unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [tabId]);

  // guest ⌘F（BR-14 晨测三轮）：焦点在原生子 webview 内时主界面收不到按键，
  // guest 层拦截后经桥上报 → 打开查找条。
  // ⌘P/⌘O（晨测七轮）：同理转发——合成同键位 KeyboardEvent 派回 window，
  // 走 App 既有 keydown 分发（matchAppBinding 读 ctrlKey，ctrl 由
  // appDispatch 归一 ⌘），不复制命令语义。
  useEffect(() => {
    const off = onBridgeMessage("hotkey", (msg) => {
      const payload = msg.payload as { key?: string };
      if (payload?.key === "find") {
        useBrowserFindStore.getState().open(tabId);
      } else if (
        payload?.key === "quick-open" ||
        payload?.key === "file-open"
      ) {
        const key = payload.key === "quick-open" ? "p" : "o";
        window.dispatchEvent(
          new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true }),
        );
      }
    });
    return off;
  }, [tabId]);

  // JS 注入桥（design D1）：guest→宿主消息经 Rust 转发至此，按类型分发；
  // 消费方（页内查找/右键菜单）经 onBridgeMessage 订阅，未消费类型静默忽略。
  useEffect(() => {
    if (!isTauriEnv()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen("browser://bridge", (event) => {
      const payload = event.payload as BridgeMessage;
      if (payload.tabId !== tabId) return;
      if (import.meta.env.DEV) {
        // 真机取证探针：确认桥消息真实到达（headless 不复现 WKWebView 行为）。
        console.info(
          "[browser] bridge tab=",
          payload.tabId,
          "type=",
          payload.type,
        );
      }
      dispatchBridgeMessage(payload);
      if (payload.type === "addLibrary") {
        routeAddLibrary(payload.payload);
      }
    }).then((fn) => {
      // StrictMode 双挂载：清理先于 resolve 时迟到反注册，防监听器泄漏
      //（晨测五轮：泄漏监听曾使 linkroute 建签两次）。
      if (disposed) {
        fn();
        return;
      }
      unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [tabId]);

  const [pageSelection, setPageSelection] = useState<{
    tabId: string;
    text: string;
    rect: BrowserExtractRect | null;
    title: string;
    url: string;
  } | null>(null);
  if (pageSelection !== null && pageSelection.tabId !== tabId) {
    setPageSelection(null);
  }
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pageZoom, setPageZoom] = useState(() => getBrowserZoom(tabId));
  const evidenceSaveBtnRef = useRef<HTMLButtonElement>(null);
  const selectionVisible =
    pageSelection !== null && pageSelection.text.trim() !== "";
  useSinkExemptRect(
    `browser-evidence-save-${tabId}`,
    evidenceSaveBtnRef,
    selectionVisible,
  );

  useEffect(() => {
    setPageZoom(getBrowserZoom(tabId));
    return onBrowserZoomChange((id, zoom) => {
      if (id === tabId) setPageZoom(zoom);
    });
  }, [tabId]);

  // #3405：原生子 webview 点击不上报宿主 DOM 事件，靠 guest focus 桥更新当前页签。
  useEffect(() => {
    const off = onBridgeMessage("focus", (msg) => {
      focusBrowserTabFromBridge(msg.tabId, tabId);
    });
    return off;
  }, [tabId]);

  useEffect(() => {
    const off = onBridgeMessage("selection", (msg) => {
      if (msg.tabId !== tabId) return;
      const payload = msg.payload as {
        text?: unknown;
        rect?: unknown;
        title?: unknown;
        url?: unknown;
      } | null;
      const text = typeof payload?.text === "string" ? payload.text : "";
      if (!text) {
        setPageSelection(null);
        setSaveError(null);
        return;
      }
      const rawRect = payload?.rect as Partial<BrowserExtractRect> | null;
      const rect = rawRect
        ? {
            x: Number(rawRect.x) || 0,
            y: Number(rawRect.y) || 0,
            w: Number(rawRect.w) || 0,
            h: Number(rawRect.h) || 0,
          }
        : null;
      setSaveError(null);
      setPageSelection({
        tabId,
        text,
        rect,
        title: typeof payload?.title === "string" ? payload.title : "",
        url: typeof payload?.url === "string" ? payload.url : "",
      });
    });
    return off;
  }, [tabId]);

  const savePageSelection = useCallback(() => {
    const sel = pageSelection;
    if (!sel || !sel.text.trim()) return;
    const scope = useStore.getState().currentSourceId;
    const sourceId = scope && scope !== "all" ? scope : "web";
    const host = (() => {
      try {
        return new URL(sel.url).host;
      } catch {
        return "";
      }
    })();
    const ai = useAiEntryStore.getState();
    const card = makeWebPageEvidence({
      evidenceId: makeUniqueEvidenceId(
        ai.evidenceCards.map((c) => c.evidenceId),
      ),
      text: sel.text,
      title: sel.title || host || "网页",
      url: sel.url,
      sourceId,
      extraction: "selection",
    });
    setSaveError(null);
    void ai
      .saveEvidenceCard(card)
      .then(() => setPageSelection(null))
      .catch((e) => {
        console.error("[browser] save evidence card failed", e);
        setSaveError("保存失败，点击重试");
      });
  }, [pageSelection]);

  const scaledSelectionRect = scaleSelectionRect(
    pageSelection?.rect ?? null,
    pageZoom,
  );
  const evidenceSaveStyle = selectionVisible
    ? {
        position: "absolute" as const,
        left: `${Math.max(0, scaledSelectionRect?.x ?? 0)}px`,
        top: `${Math.max(
          0,
          (scaledSelectionRect?.y ?? 0) + (scaledSelectionRect?.h ?? 0) + 8,
        )}px`,
        zIndex: 2,
      }
    : undefined;

  // 计算占位区 bounds。同步派发（分屏拖动/窗口 resize 期间子 webview 必须
  // 同帧跟随，rAF 延后会露出底层黑块）；相同 bounds 去重，避免 ResizeObserver
  // 同帧多次回调打满 IPC。
  const lastBoundsRef = useRef<string>("");
  const pushBounds = useCallback(() => {
    const el = placeholderRef.current;
    if (!el) return;
    const bounds = boundsFromRect(el.getBoundingClientRect());
    const key = boundsKey(bounds);
    if (key === lastBoundsRef.current) return;
    lastBoundsRef.current = key;
    void syncBounds(tabId, bounds);
  }, [tabId]);

  // 卸载 / tabId 变更清理：无论此前是否已导航（起始页 url 为空也走这里），
  // 都必须 hide 子 webview 并清下沉样式——漏掉会让原生层一直浮在 DOM 上盖住
  // 新页签（真机实测：切页签无视觉变化，直到再次点击该页签）。
  const desiredRef = useRef(new Map<string, boolean>());
  // useLayoutEffect：切走/关闭页签时 html.sink-probe 必须在同一 commit
  // 同步移除，否则浏览器窗口已恢复不透明而 DOM 仍透明 → 闪黑一帧。
  useLayoutEffect(() => {
    const desired = desiredRef.current;
    return () => {
      desired.delete(tabId);
      lastBoundsRef.current = "";
      clearLoadTimer();
      setSinkStyle(tabId, false);
      void hideBrowser(tabId);
    };
  }, [tabId, clearLoadTimer]);

  // 切页签（同组件换 tabId）/ 直达 URL 挂载的遮罩复位：
  // ① 上一张页签的 pageReady 不得漏给新页签（切走再切回若新页签仍在加载，
  //    盖板会缺失露出黑底）；② 直接带 URL 挂载（browserHome 直达 / 会话恢复）
  //    且尚无子 webview 时，新层未绘制 → 立即盖板 + 兜底定时。
  // 只依赖 [tabId]：navigateTo 的 URL/loading 更新不重跑本 effect，故同页签
  // 首次导航时 navigateTo 先 setPageReady(false)，不会被这里翻回 true。
  // 必须排在下面 ensure（hasUrl effect）之前：直达 URL 挂载时 ensure 会先
  // opened.add(tabId)，若在其后跑本 effect 则 hasBrowserWebview 已为真，
  // 盖板永不出现。coverDecidedRef 防 StrictMode 双挂载：第一次已决定后，
  // 第二次（ensure 已跑、hasBrowserWebview 翻真）不得把盖板翻回 true。
  const coverDecidedRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (coverDecidedRef.current === tabId) return;
    coverDecidedRef.current = tabId;
    clearLoadTimer();
    const currentUrl = tab?.browserState?.url ?? tab?.path ?? "";
    if (
      currentUrl !== "" &&
      !hasBrowserWebview(tabId) &&
      (tab?.browserState?.loading ?? false)
    ) {
      setPageReady(false);
      loadTimerRef.current = window.setTimeout(() => {
        loadTimerRef.current = null;
        setPageReady(true);
      }, 10_000);
    } else {
      setPageReady(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId, clearLoadTimer]);

  // 可见性 / 首次导航：active 翻转或 URL 由空变非空时执行。
  // 起始页（url 为空）不建 webview；首次导航经 updateBrowserState 让 hasUrl
  // 翻转后本 effect 才跑，ensure → show → setSinkStyle 一次补齐。
  const url = tab?.browserState?.url ?? tab?.path ?? "";
  const hasUrl = url !== "";
  // useLayoutEffect：激活态切换（切页签/分屏）时 class 同 commit 落地，
  // 避免「窗口已透明、DOM 未透明」的一帧黑。
  useLayoutEffect(() => {
    if (!hasUrl) return;
    const el = placeholderRef.current;
    if (!el) return;

    const desired = desiredRef.current;
    desired.set(tabId, active);
    if (!active) {
      void hideBrowser(tabId);
      setSinkStyle(tabId, false);
      return;
    }
    void ensureBrowser(tabId, url, boundsFromRect(el.getBoundingClientRect()))
      .then(() => {
        if (desired.get(tabId)) {
          void showBrowser(tabId);
          // 下沉透明样式跟随展示态（Rust 侧层级反转由 browser_show 触发）
          setSinkStyle(tabId, true);
        } else {
          void hideBrowser(tabId);
        }
      })
      .catch((e) => console.error("[browser] open failed", e));
    // url 不进依赖：后续导航走 browser_navigate，不重建 webview；只有
    // 「空 → 非空」这一次翻转需要建签。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId, active, hasUrl]);

  // 占位区尺寸 / 窗口 resize 跟随。
  useEffect(() => {
    const el = placeholderRef.current;
    if (!el) return;
    const ro = new ResizeObserver(pushBounds);
    ro.observe(el);
    window.addEventListener("resize", pushBounds);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", pushBounds);
    };
  }, [pushBounds]);

  // 地址栏历史建议（BR-9）：聚焦时拉一次全局历史，输入实时过滤；
  // 行 0 是「Enter 将执行的动作」提示，↓ 从行 0 进入历史建议。
  const [history, setHistory] = useState<BrowserHistoryEntry[]>([]);
  const [historyDismissed, setHistoryDismissed] = useState(false);
  const [sugIndex, setSugIndex] = useState<number | null>(null);
  const [addressFocused, setAddressFocused] = useState(false);
  const suggestions = useMemo(
    () => matchHistorySuggestions(address, history),
    [address, history],
  );
  // BR-17：行内补全候选（聚焦且有候选时出幽灵文字，Tab 接受）与已开页签命中。
  const allTabs = useStore((s) => s.tabs);
  const switchTab = useStore((s) => s.switchTab);
  const completion = useMemo(
    () =>
      addressFocused && !historyDismissed
        ? inlineCompletion(address, history)
        : null,
    [address, history, addressFocused, historyDismissed],
  );
  const openTabMatch = useMemo(
    () =>
      addressFocused && !historyDismissed
        ? matchingOpenTab(address, Object.values(allTabs))
        : null,
    [address, allTabs, addressFocused, historyDismissed],
  );
  const showSuggestions =
    addressFocused &&
    !historyDismissed &&
    (suggestions.length > 0 || openTabMatch !== null);
  const defaultActionLabel = useMemo(() => {
    const parsed = parseAddress(address.trim());
    return parsed.kind === "url"
      ? `打开 ${compactAddress(parsed.url)}`
      : `搜索 “${parsed.query}”`;
  }, [address]);
  const loadHistory = useCallback(() => {
    if (!isTauriEnv()) return;
    invoke<BrowserHistoryEntry[]>("browser_history_list")
      .then((list) => setHistory([...list].reverse()))
      .catch((e) => console.error("[browser] history load failed", e));
  }, []);
  // BR-22 浏览器设置面板（双入口：工具栏齿轮 / QuickOpen，均落 browserSettings store）。
  const settingsOpen = useBrowserSettingsStore((s) => s.openTabId === tabId);
  const closeSettings = useBrowserSettingsStore((s) => s.close);
  const { scheduleSave } = useConfig();
  // 显性模态：面板打开期间抑制子 webview（页面暂隐），关闭恢复。
  useEffect(() => {
    if (!settingsOpen) return;
    suppressBrowserWebviews();
    return () => restoreBrowserWebviews();
  }, [settingsOpen]);

  const saveBrowserHome = useCallback(
    (home: string) => {
      useEditorStore.setState((st) => ({
        config: { ...st.config, browserHome: home === "" ? null : home },
      }));
      scheduleSave();
      closeSettings();
    },
    [scheduleSave, closeSettings],
  );

  // BR-21 初始页：空 path 页签拉历史供常用站点区（address 聚焦也会拉）。
  useEffect(() => {
    if (tab?.path === "") loadHistory();
  }, [tab?.path, loadHistory]);

  // 起始页首次导航必须让 hasUrl 翻转，生命周期 effect 才会 ensure+show+下沉；
  // Rust 的 browser://state 事件在真实环境会跟上，但 mock/e2e 不模拟，故此处
  // 乐观写入（后续真实事件覆盖同值）。
  const navigateTo = useCallback(
    (nextUrl: string) => {
      updateBrowserState(tabId, { url: nextUrl, loading: true });
      // 首次打开（无子 webview）：新建层尚未绘制，先盖遮罩；已开页签导航
      // 保持旧页面可见，不遮。兜底定时防加载卡死时盖板永不撤。
      if (!hasBrowserWebview(tabId)) {
        setPageReady(false);
        clearLoadTimer();
        loadTimerRef.current = window.setTimeout(() => {
          loadTimerRef.current = null;
          setPageReady(true);
        }, 10_000);
      }
      void openOrNavigate(
        tabId,
        nextUrl,
        boundsFromRect(
          placeholderRef.current?.getBoundingClientRect() ??
            new DOMRect(0, 0, 800, 600),
        ),
      ).catch((err) => console.error("[browser] navigate failed", err));
    },
    [tabId, updateBrowserState, clearLoadTimer],
  );

  const pickSuggestion = useCallback(
    (entry: BrowserHistoryEntry) => {
      navigateTo(entry.url);
      setSugIndex(null);
      setHistoryDismissed(true);
      addressInputRef.current?.blur();
    },
    [navigateTo],
  );

  const onNavigate = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      // dev-only 诊断入口：地址栏输入 `biaoyue:clear-data` 清空子 webview
      // 浏览数据（cookie/localStorage/缓存）后按当前网址重建。用于验证
      // bilibili 服务端按 buvid 指纹标记客户端的假设（2026-12-12）。
      if (import.meta.env.DEV && address.trim() === "biaoyue:clear-data") {
        void (async () => {
          await invoke("browser_clear_site_data");
          await closeBrowser(tabId);
          const el = placeholderRef.current;
          const url =
            tab?.browserState?.url ?? tab?.path ?? DEFAULT_BROWSER_URL;
          if (el) {
            await ensureBrowser(
              tabId,
              url,
              boundsFromRect(el.getBoundingClientRect()),
            );
            await showBrowser(tabId);
            setSinkStyle(tabId, true);
          }
        })().catch((err) => console.error("[browser] clear-data failed", err));
        return;
      }
      const parsed = parseAddress(address);
      const url = parsed.kind === "url" ? parsed.url : searchUrl(parsed.query);
      if (!url.trim()) return;
      // 建议选中时 Enter 取选中项而非默认动作（行 0 语义，见 suggestions 提示行）
      const picked = sugIndex !== null ? suggestions[sugIndex] : undefined;
      navigateTo(picked?.url ?? url);
      setSugIndex(null);
      setHistoryDismissed(true);
    },
    [
      address,
      navigateTo,
      sugIndex,
      suggestions,
      tabId,
      tab?.browserState?.url,
      tab?.path,
    ],
  );

  // 页内查找条（BR-14）：⌘F 分流打开（browserFind store）。条内状态由
  // BrowserFindBar 自持（卸载即复位）；关闭时机由父层下发 clear 清 guest 高亮。
  const findOpen = useBrowserFindStore((s) => s.openTabId === tabId);
  const closeFind = useBrowserFindStore((s) => s.close);
  const wasFindOpenRef = useRef(false);
  useEffect(() => {
    const was = wasFindOpenRef.current;
    wasFindOpenRef.current = findOpen;
    if (was && !findOpen) void browserFind(tabId, "clear");
  }, [findOpen, tabId]);

  // 下沉弹层豁免：任一 DOM 弹层（地址栏建议/查找条/外部 scheme 确认）打开
  // 时整体停用 hitTest 挖除，主 webview 接管指针保证弹层可点击；关闭后
  // 网页恢复直连。source 卸载时释放（false 幂等）。
  useEffect(() => {
    const anyOpen = showSuggestions || findOpen || externalConfirm !== null;
    setSinkPopupExempt(`browserview-${tabId}`, anyOpen);
    return () => setSinkPopupExempt(`browserview-${tabId}`, false);
  }, [tabId, showSuggestions, findOpen, externalConfirm]);
  // 兜底：查找条开着时切走/卸载（组件树销毁不跑上面的 effect）也清高亮。
  useEffect(
    () => () => {
      void browserFind(tabId, "clear");
    },
    [tabId],
  );

  const state = tab?.browserState;
  // BR-17：公网 http 警示（localhost/127.0.0.1 不触发）。
  const httpWarn = isPublicHttpUrl(state?.url ?? address);

  return (
    <div className="browser-root flex flex-col h-full w-full overflow-hidden bg-[var(--app-bg)]">
      <div
        data-testid="browser-toolbar"
        className="app-chrome shrink-0 flex items-center gap-1 h-9 px-2 border-b border-[var(--app-border)]"
      >
        <button
          type="button"
          data-testid="browser-back"
          title="后退"
          aria-label="后退"
          onClick={() => void browserHistory(tabId, "back")}
          disabled={!(state?.canGoBack ?? false)}
          className="p-0.5 rounded text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)] disabled:opacity-40 disabled:pointer-events-none"
        >
          <Icon name="chevronLeft" size={18} />
        </button>
        <button
          type="button"
          data-testid="browser-forward"
          title="前进"
          aria-label="前进"
          onClick={() => void browserHistory(tabId, "forward")}
          disabled={!(state?.canGoForward ?? false)}
          className="p-0.5 rounded text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)] disabled:opacity-40 disabled:pointer-events-none"
        >
          <Icon name="chevronRight" size={18} />
        </button>
        <button
          type="button"
          data-testid="browser-reload"
          title={state?.loading ? "停止/刷新" : "刷新"}
          aria-label="刷新"
          onClick={() => void browserHistory(tabId, "reload")}
          className="p-0.5 rounded text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)]"
        >
          <Icon name="refresh" size={18} />
        </button>
        <form onSubmit={onNavigate} className="flex-1 min-w-0 ml-1 relative">
          <div className="relative flex items-center gap-1 px-2 h-6 rounded-md border border-[var(--app-border)] bg-[var(--app-sunken)]">
            <Icon name="globe" size={14} />
            <input
              ref={addressInputRef}
              data-testid="browser-address"
              value={displayAddress(address, addressFocused)}
              onChange={(e) => {
                setAddress(e.target.value);
                setSugIndex(null);
                setHistoryDismissed(false);
              }}
              onFocus={(e) => {
                e.currentTarget.select();
                setAddressFocused(true);
                setHistoryDismissed(false);
                loadHistory();
              }}
              onBlur={() => setAddressFocused(false)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  if (suggestions.length === 0) return;
                  e.preventDefault();
                  setSugIndex((i) =>
                    i === null ? 0 : Math.min(i + 1, suggestions.length - 1),
                  );
                } else if (e.key === "ArrowUp") {
                  if (sugIndex === null) return;
                  e.preventDefault();
                  setSugIndex((i) => (i === null || i <= 0 ? null : i - 1));
                } else if (e.key === "Tab" && completion) {
                  // BR-17：Tab 接受行内补全。
                  e.preventDefault();
                  setAddress(completion);
                  setSugIndex(null);
                } else if (e.key === "Escape") {
                  if (showSuggestions) {
                    e.preventDefault();
                    e.stopPropagation();
                    setHistoryDismissed(true);
                    setSugIndex(null);
                  }
                }
              }}
              placeholder="输入网址或搜索"
              className={`flex-1 min-w-0 bg-transparent outline-none text-[13px] ${
                httpWarn ? "text-[var(--app-danger)]" : "text-[var(--app-text)]"
              }`}
            />
            {completion && (
              <span
                data-testid="browser-address-completion"
                aria-hidden="true"
                className="pointer-events-none absolute left-[26px] top-1/2 -translate-y-1/2 text-[13px] text-[var(--app-text-3)] whitespace-nowrap overflow-hidden max-w-[calc(100%-24px)]"
              >
                <span className="invisible">{address}</span>
                {completionGhost(address, completion)}
              </span>
            )}
          </div>
          {showSuggestions && (
            <div
              data-testid="browser-address-suggestions"
              className="absolute left-0 right-0 top-full mt-1 z-20 overflow-hidden rounded-md border border-[var(--app-border)] bg-[var(--app-bg)] shadow-lg"
              onMouseDown={(e) => e.preventDefault()}
            >
              {/* BR-17：补全候选行（晨测二轮兜底——ghost 之外给可见可点路径） */}
              {completion && !openTabMatch && (
                <div
                  data-testid="browser-address-completion-row"
                  onClick={() => {
                    setAddress(completion);
                    setSugIndex(null);
                    addressInputRef.current?.focus();
                  }}
                  className="flex items-center gap-2 px-2 py-1 text-[12px] cursor-pointer text-[var(--app-text-2)]"
                >
                  <Icon name="arrowUp" size={14} className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate">
                    补全到 {compactAddress(completion)}
                  </span>
                  <span className="shrink-0 text-[11px] text-[var(--app-text-3)]">
                    Tab
                  </span>
                </div>
              )}
              {/* BR-17：命中已开页签 → 切换提示行（选中聚焦不新建） */}
              {openTabMatch && (
                <div
                  data-testid="browser-address-switch-tab"
                  onClick={() => {
                    switchTab(openTabMatch.tabId);
                    setSugIndex(null);
                    setHistoryDismissed(true);
                    addressInputRef.current?.blur();
                  }}
                  className="flex items-center gap-2 px-2 py-1 text-[12px] cursor-pointer text-[var(--app-text)] bg-[var(--app-accent-soft)]"
                >
                  <Icon name="chevronRight" size={14} className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate">
                    切换到已开页签：{openTabMatch.title}
                  </span>
                </div>
              )}
              {/* 行 0：Enter 默认动作提示（↓ 进入历史建议） */}
              <div
                data-testid="browser-address-suggestion-default"
                data-active={sugIndex === null ? "true" : "false"}
                className={`flex items-center gap-2 px-2 py-1 text-[12px] text-[var(--app-text-2)] ${
                  sugIndex === null ? "bg-[var(--app-accent-soft)]" : ""
                }`}
              >
                <Icon name="search" size={14} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">
                  {defaultActionLabel}
                </span>
                <span className="shrink-0 text-[11px] text-[var(--app-text-3)]">
                  Enter
                </span>
              </div>
              {suggestions.map((entry, i) => (
                <div
                  key={`${entry.url}\u0000${entry.visitedAt}`}
                  data-testid="browser-address-suggestion"
                  data-active={sugIndex === i ? "true" : "false"}
                  onClick={() => pickSuggestion(entry)}
                  className={`flex items-center gap-2 px-2 py-1 text-[12px] cursor-pointer ${
                    sugIndex === i
                      ? "bg-[var(--app-accent-soft)] text-[var(--app-text)]"
                      : "text-[var(--app-text-2)]"
                  }`}
                >
                  <FaviconImg
                    url={entry.url}
                    fallback="clock"
                    size={14}
                    className="shrink-0"
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {entry.title || compactAddress(entry.url)}
                  </span>
                  <span className="shrink-0 text-[11px] text-[var(--app-text-3)]">
                    {entry.title ? compactAddress(entry.url) : ""}
                  </span>
                </div>
              ))}
            </div>
          )}
        </form>
        <button
          type="button"
          data-testid="browser-open-external"
          title="在系统浏览器打开"
          aria-label="在系统浏览器打开"
          onClick={() => {
            const u = state?.url || address;
            if (u) void invoke("browser_open_external", { url: u });
          }}
          className="p-0.5 rounded text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)]"
        >
          <Icon name="arrowUp" size={18} />
        </button>
        {/* BR-22：浏览器设置入口（晨测反馈：移到向上箭头右侧） */}
        <button
          type="button"
          data-testid="browser-settings-btn"
          title="浏览器设置"
          aria-label="浏览器设置"
          onClick={(e) => {
            e.preventDefault();
            useBrowserSettingsStore.getState().open(tabId);
          }}
          className="p-0.5 rounded text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)]"
        >
          <Icon name="settings" size={14} />
        </button>
      </div>
      {findOpen && <BrowserFindBar tabId={tabId} onClose={closeFind} />}
      {externalConfirm && (
        <div
          data-testid="browser-external-confirm"
          className="app-chrome shrink-0 flex items-center gap-2 px-2 py-1.5 border-b border-[var(--app-border)] text-[12px] text-[var(--app-text-2)]"
        >
          <Icon name="arrowUp" size={14} className="shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            用系统应用打开{" "}
            <span className="text-[var(--app-text)]">{externalConfirm}</span> ？
          </span>
          <button
            type="button"
            data-testid="browser-external-open"
            onClick={() => {
              acceptedExternalHosts.add(externalHostOf(externalConfirm));
              void invoke("browser_open_external", { url: externalConfirm });
              setExternalConfirm(null);
            }}
            className="shrink-0 rounded border border-[var(--app-border)] bg-[var(--app-sunken)] px-2 py-0.5 hover:text-[var(--app-chrome-hover)]"
          >
            打开
          </button>
          <button
            type="button"
            data-testid="browser-external-cancel"
            onClick={() => setExternalConfirm(null)}
            className="shrink-0 rounded border border-[var(--app-border)] px-2 py-0.5 text-[var(--app-text-3)] hover:text-[var(--app-chrome-hover)]"
          >
            取消
          </button>
        </div>
      )}
      <div
        ref={placeholderRef}
        data-testid="browser-placeholder"
        className="relative flex-1 min-h-0 w-full"
      >
        {/* BR-21：空 path = 初始页态（无子 webview）；有 URL 时占位区留给子 webview */}
        {tab?.path === "" && (
          <BrowserStartPage
            history={history}
            onNavigate={(url) => {
              setAddress(url);
              navigateTo(url);
            }}
            onOpenSettings={() =>
              useBrowserSettingsStore.getState().open(tabId)
            }
          />
        )}
        {/* 首屏遮罩：新建子 webview 尚未绘制时占位区透出原生黑底，用不透明
            盖板遮住（不盖工具栏/页签条）。页面 loading=false 或兜底超时后撤。 */}
        {hasUrl && !pageReady && (
          <div
            data-testid="browser-loading-cover"
            className="absolute inset-0 z-[1] flex items-center justify-center bg-[var(--app-bg)]"
          >
            <span className="text-[13px] text-[var(--app-text-3)]">正在加载…</span>
          </div>
        )}
        {selectionVisible && (
          <button
            ref={evidenceSaveBtnRef}
            type="button"
            data-browser-evidence-save
            onClick={savePageSelection}
            data-evidence-save-error={saveError ? "true" : undefined}
            style={{
              ...evidenceSaveStyle,
              display: "inline-flex",
              alignItems: "center",
              gap: "var(--space-8)",
              padding: "var(--space-8)",
              borderRadius: "var(--radius-8)",
              border: "1px solid var(--app-border)",
              background: "var(--app-surface)",
              color: saveError ? "var(--app-danger)" : "var(--app-text)",
              fontSize: "var(--fs-12)",
              boxShadow: "var(--shadow-panel)",
              cursor: "pointer",
            }}
          >
            {saveError ?? "存为证据卡"}
          </button>
        )}
      </div>
      {settingsOpen && (
        <BrowserSettingsPanel
          home={useEditorStore.getState().config.browserHome ?? ""}
          onSave={saveBrowserHome}
          onClose={closeSettings}
        />
      )}
    </div>
  );
}
