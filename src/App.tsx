import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useStore } from "./stores/index";
import { defaultSaveName } from "./lib/pathName";
import { getFileInfo } from "./lib/fileInfo";
import { withManagedDatesForSave } from "./lib/managedDatesOnSave";
import { isBrowserKind, isReadonlyPreviewKind } from "./stores/index";
import { browserZoomStep, closeBrowser } from "./lib/browserHost";
import { useEditorStore } from "./stores/editorStore";
import { useCaptureOverlayStore } from "./stores/captureOverlay";
import { useDocPropertyPanelStore } from "./stores/docPropertyPanel";
import { useSearchFloatStore } from "./stores/searchFloat";
import { isTauriEnv } from "./utils/tauri";
import { useBrowserSettingsStore } from "./stores/browserSettings";
import { useBrowserFindStore } from "./stores/browserFind";
import StatusBar from "./components/StatusBar";
import TooltipLayer from "./components/TooltipLayer";
import TemplatePicker from "./components/TemplatePicker";
import SettingsView from "./components/SettingsView";
import PaneTreeView from "./components/Content/PaneTreeView";
import { togglePdfToolbarPin } from "./components/Content/pdfToolbarPin";
import { getExcalidrawSave } from "./components/Content/excalidrawSaveBridge";
import ExcalidrawUnsavedCloseDialog from "./components/Content/ExcalidrawUnsavedCloseDialog";
import { getDrawioSave } from "./components/Content/drawioSaveBridge";
import DrawioUnsavedCloseDialog from "./components/Content/DrawioUnsavedCloseDialog";
import ReadingRail from "./components/Rail/ReadingRail";
import { FloatingPreviewList } from "./components/Preview/FloatingPreview";
import PortalView from "./components/PortalView";
import GridView from "./components/GridView";
import ShortcutOverlay from "./components/ShortcutOverlay";
import QuickOpen from "./components/QuickOpen";
import CommandConfirmCard from "./components/CommandConfirmCard";
import {
  useCommandCatalogStore,
  enabledPluginCommandIds,
} from "./stores/commandCatalog";
import { useCommandConfirmStore } from "./stores/commandConfirm";
import { executeCommand } from "./lib/commands/registry";
import CaptureOverlay from "./components/CaptureOverlay";
import CommandOverlay from "./components/ai/CommandOverlay";
import UndoBar from "./components/ai/UndoBar";
import SnapshotPanel from "./components/ai/SnapshotPanel";
import SelectionPill from "./components/ai/SelectionPill";
import AgentSidebar from "./components/ai/AgentSidebar";
import { useAiEntryStore } from "./hooks/useAiEntry";
import {
  getActiveEditorView,
  getEditorView,
  getPanelScrollEl,
} from "./editors/editorRef";
import {
  redoOnce,
  toggleBold,
  toggleItalic,
  undoOnce,
} from "./editors/keybindings";
import { saveAppConfig, useConfig } from "./hooks/useConfig";
import { installWidthProbe, widthProbe } from "./utils/widthProbe";
import { installFullscreenProbe } from "./utils/fullscreenProbe";
import { getPaneModeItems } from "./lib/dataSurfaces/store";
import { flushAllContent, flushTabContent } from "./editors/contentSync";
import { RAIL_KIND_ORDER } from "./lib/railView";
import type { RailState } from "./lib/railView";
import { log } from "./utils/log";
import { popOverlay, pushOverlay } from "./lib/overlayGate";
import Presentation from "./components/Content/Presentation";
import { paginateSlides } from "./lib/presentation/paginate";
import { canPresent, resolvePresentationMedia } from "./lib/presentation/entry";
import { loadExtensionBundle } from "./lib/extensions/bundle";
import type { ExtensionBundle } from "./lib/extensions/bundle";
import LampPet from "./components/LampPet";
import { deriveLampState } from "./lib/lampPet";
import { mediaPlayer } from "./components/Content/mediaPlayerState";
import { loadSurfaces } from "./lib/dataSurfaces/loader";
import {
  getNewDocSpec,
  getSurfaceItems,
  getSurfacesVersion,
  reloadSurface,
  setSurfaces,
} from "./lib/dataSurfaces/store";
import type { KeybindingSpec } from "./lib/dataSurfaces/loader";
import {
  matchAppBinding,
  reportBindingWarnings,
  syncAppBindings,
} from "./lib/keybindings/appDispatch";
import { notifyApp } from "./lib/appNotice";
import AppNotice from "./components/AppNotice";
import { applyThemeTokens } from "./lib/extensions/theme-tokens";
import {
  applyTemplatePlaceholders,
  todayStamp,
} from "./lib/extensions/templates";
import type { Template } from "./lib/extensions/templates";
import type { Scene } from "./types";

const isTauri =
  typeof window !== "undefined" &&
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ !==
    undefined;

/** 输入态（INPUT/TEXTAREA/SELECT/contenteditable）：此时不触发全局单键快捷键。 */
function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  const tag = el.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    el.isContentEditable === true
  );
}

/** 底边热区高度，与 editor.css 的 .status-hotzone 同源（设计系统 §3 `--space-16`）。 */
const STATUS_HOTZONE_HEIGHT = 16;

// ⌘⌥T 双路径触发去重：Rust global_shortcut 转发与网页 keydown 可能同拍到达
// （一次按键建两个页签，真机实测）。400ms 内只建一个；⌃⌥T/QuickOpen 等其余
// 入口共用，快速连按最多也只建一个。
let lastBrowserTabAt = 0;
function openBrowserTabDeduped(): string {
  const now = Date.now();
  if (now - lastBrowserTabAt < 400) {
    return useStore.getState().activeTabId ?? "";
  }
  lastBrowserTabAt = now;
  return useStore.getState().newBrowserTab();
}

function App() {
  const activeTabId = useStore((s) => s.activeTabId);
  const tabs = useStore((s) => s.tabs);
  const activeTab = activeTabId ? tabs[activeTabId] : null;
  const readingMode = useStore((s) => s.readingMode);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [lampPetAssets, setLampPetAssets] = useState<
    ExtensionBundle["lampPetAssets"]
  >([]);
  const [lampPetContent, setLampPetContent] = useState<
    ExtensionBundle["lampPetContent"]
  >([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [quickOpenQuery, setQuickOpenQuery] = useState("");
  const [presentationSlides, setPresentationSlides] = useState<ReturnType<
    typeof paginateSlides
  > | null>(null);
  const settingsReturnRef = useRef<Scene>("workspace");

  // Init config loading + theme on mount
  const { setTheme, scheduleSave, scheduleSaveDerived } = useConfig();
  useEffect(() => {
    installWidthProbe();
    installFullscreenProbe();
  }, []);
  // 会话恢复（design §D7）：仅 Tauri 环境读 user-state/sessions，非 Tauri 保持默认会话。
  useEffect(() => {
    if (!isTauriEnv()) return;
    void useAiEntryStore.getState().loadSessions();
  }, []);
  // BR-16：策略②链接路由——Rust 全局事件唯一消费点（App 单实例挂载，
  // 多 pane 的 BrowserView 各挂监听会重复建签）。
  useEffect(() => {
    if (!isTauriEnv()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen("browser://linkroute", (event) => {
      const payload = event.payload as { tabId?: string; url?: string };
      if (payload?.url) {
        useStore.getState().newBrowserTab(payload.url);
      }
    }).then((fn) => {
      // StrictMode 双挂载：清理先于 resolve 时迟到反注册，防监听器泄漏
      //（晨测五轮：泄漏监听使 linkroute 建签两次）。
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
  }, []);
  const theme = useEditorStore((s) => s.config.theme ?? "system");
  const paneMode = useEditorStore((s) => s.config.paneMode ?? "standard");
  const scene = useStore((s) => s.scene);
  const lampPetEnabled = useEditorStore(
    (s) => s.config.lampPetEnabled !== false,
  );
  const lampPetMotionEnabled = useEditorStore(
    (s) => s.config.lampPetMotionEnabled !== false,
  );
  const lampPetSkinId = useEditorStore((s) => s.config.lampPetSkinId ?? null);
  const aiOpen = useAiEntryStore((s) => s.overlayOpen || s.agentSidebarOpen);
  const mediaVisible = useSyncExternalStore(
    (cb) => mediaPlayer.subscribe(cb),
    () => mediaPlayer.getState().visible,
  );
  const [statusBarHidden, setStatusBarHidden] = useState(true);
  const [statusBarPeek, setStatusBarPeek] = useState(false);
  const [statusBarPopupOpen, setStatusBarPopupOpen] = useState(false);
  const statusBarHoverRef = useRef(false);
  const statusPeekTimer = useRef<number | null>(null);
  const lastPointerYRef = useRef(0);
  // hardcore 临时显现：只切根节点属性，不重建 EditorView（G-9）。
  const [hardcoreRevealed, setHardcoreRevealed] = useState(false);
  const hardcoreRevealedRef = useRef(false);
  const hardcoreTimer = useRef<number | null>(null);

  // 阅读轨会话内呈现态覆盖（pane-presets-coverage-v1 / G-13）：
  // 进入 simple / hardcore 时记住用户 railState，切回 standard 恢复；
  // 只呈现，不写 railState / railPinHidden / 配置。
  const [railOverride, setRailOverride] = useState<
    "simple" | "standard" | "hardcore"
  >("standard");
  const railStateBeforeOverride = useRef<RailState>("collapsed");

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      lastPointerYRef.current = e.clientY;
    };
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  // 条体在指针原地挂载时可能收不到 pointerenter/leave；瞬现已开时按纵坐标兜底收起。
  useEffect(() => {
    if (!statusBarPeek) return;
    const onMove = (e: PointerEvent) => {
      if (!statusBarPopupOpen && e.clientY < window.innerHeight - 32) {
        setStatusBarPeek(false);
      }
    };
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, [statusBarPeek, statusBarPopupOpen]);

  const statusBarPopupGate = useRef(false);
  const handleStatusBarPopupOpen = useCallback(
    (open: boolean) => {
      if (open !== statusBarPopupGate.current) {
        statusBarPopupGate.current = open;
        if (open) pushOverlay();
        else popOverlay();
      }
      setStatusBarPopupOpen(open);
      if (
        !open &&
        (statusBarHidden || readingMode) &&
        !statusBarHoverRef.current
      ) {
        setStatusBarPeek(false);
      }
    },
    [statusBarHidden, readingMode],
  );

  // 退出沉浸时收回临时显现，回到隐藏前的可见性（派生，不写回用户偏好）
  useEffect(() => {
    if (!readingMode) setStatusBarPeek(false);
  }, [readingMode]);

  // 档位/沉浸变化时清空临时显现（派生，不写回用户偏好）。
  useEffect(() => {
    if (paneMode !== "hardcore" || readingMode) {
      hardcoreRevealedRef.current = false;
      setHardcoreRevealed(false);
    }
  }, [paneMode, readingMode]);

  // 阅读轨会话内呈现态：进入 simple / hardcore 记住进入前 railState，
  // 切回 standard 恢复；档内手动改 railState 以用户最后一次为准。
  const prevPaneModeRef = useRef(paneMode);
  useEffect(() => {
    const prev = prevPaneModeRef.current;
    prevPaneModeRef.current = paneMode;
    if (paneMode === prev) return;
    if (paneMode === "standard") {
      // 切回 standard：恢复进入覆盖档前的状态。
      useStore.getState().setRailState(railStateBeforeOverride.current);
      setRailOverride("standard");
      return;
    }
    // 进入 simple / hardcore：仅在从 standard 切入时记住原状态。
    if (prev === "standard") {
      railStateBeforeOverride.current = useStore.getState().railState;
    }
    setRailOverride(paneMode);
  }, [paneMode]);

  // hardcore 显现态的空闲计时：时长读 pane-modes 面选中档的 revealMs（默认 3000）。
  // 只在显现期间监听交互，重启计时。
  useEffect(() => {
    if (!hardcoreRevealed) return;
    const arm = () => {
      if (hardcoreTimer.current !== null)
        window.clearTimeout(hardcoreTimer.current);
      const items = getPaneModeItems();
      const hit = items.find((item) => item.id === paneMode);
      const revealMs = hit?.revealMs === 0 ? 3000 : (hit?.revealMs ?? 3000);
      hardcoreTimer.current = window.setTimeout(() => {
        hardcoreTimer.current = null;
        hardcoreRevealedRef.current = false;
        setHardcoreRevealed(false);
      }, revealMs);
    };
    const onActivity = () => arm();
    window.addEventListener("pointerdown", onActivity);
    window.addEventListener("keydown", onActivity);
    arm();
    return () => {
      window.removeEventListener("pointerdown", onActivity);
      window.removeEventListener("keydown", onActivity);
      if (hardcoreTimer.current !== null) {
        window.clearTimeout(hardcoreTimer.current);
        hardcoreTimer.current = null;
      }
    };
  }, [hardcoreRevealed, paneMode]);

  const revealHardcore = useCallback(() => {
    hardcoreRevealedRef.current = true;
    setHardcoreRevealed(true);
  }, []);

  const hideHardcore = useCallback(() => {
    hardcoreRevealedRef.current = false;
    setHardcoreRevealed(false);
    if (hardcoreTimer.current !== null) {
      window.clearTimeout(hardcoreTimer.current);
      hardcoreTimer.current = null;
    }
  }, []);

  // hardcore 显现态写根节点属性，CSS 按属性显隐 chrome。
  useEffect(() => {
    document.documentElement.dataset.paneRevealed =
      hardcoreRevealed && paneMode === "hardcore" && !readingMode
        ? "true"
        : "false";
  }, [hardcoreRevealed, paneMode, readingMode]);

  const openSettings = useCallback(() => {
    const st = useStore.getState();
    if (st.scene !== "settings") {
      settingsReturnRef.current = st.scene;
    }
    st.setScene("settings");
  }, []);

  const closeSettings = useCallback(() => {
    const target = settingsReturnRef.current ?? "workspace";
    settingsReturnRef.current = "workspace";
    useStore.getState().setScene(target);
  }, []);

  // ── File operations ──────────────────────────────────────────

  /**
   * 经界面打开文件后签发临时只读句柄（票 2.1）。失败不阻断打开：句柄是新增的
   * 受控读取路径，旧查看器仍走既有命令，签发失败只记日志。
   */
  const issueDocumentHandle = useCallback(async (path: string) => {
    if (!isTauri || !path) return;
    try {
      const handle = await invoke<import("./types").DocumentHandle>(
        "document_open_handle",
        { path },
      );
      const store = useStore.getState();
      const tab = Object.values(store.tabs).find((t) => t.path === path);
      if (tab) store.setTabDocumentHandle(tab.id, handle);
    } catch (e) {
      log.error("App", "Failed to issue document handle", e);
    }
  }, []);

  const handleOpenFile = useCallback(async () => {
    if (!isTauri) return;
    try {
      const result = await invoke<{
        content: string;
        path: string;
        file_size: number;
      }>("open_file");
      const store = useStore.getState();
      store.openFile(result.path, result.content);
      scheduleSave();
      void issueDocumentHandle(result.path);
    } catch (e) {
      if (String(e) !== "Operation cancelled") {
        log.error("App", "Failed to open file", e);
      }
    }
  }, [scheduleSave, issueDocumentHandle]);

  /** 按路径打开（门户 hero / 最近卡 / 网格条目用；表格里没有页签时走这条） */
  const handleOpenPath = useCallback(
    async (path: string) => {
      try {
        const result = await invoke<{
          content: string;
          path: string;
          file_size: number;
        }>("open_file_direct", { path });
        const store = useStore.getState();
        store.openFile(result.path, result.content);
        scheduleSave();
        void issueDocumentHandle(result.path);
      } catch (e) {
        log.error("App", "Failed to open recent file", e);
      }
    },
    [scheduleSave, issueDocumentHandle],
  );

  const prepareManagedDatesForSave = useCallback(async (tabId: string) => {
    const path = useStore.getState().tabs[tabId]?.path;
    if (!path) return useStore.getState().tabs[tabId]?.content ?? "";
    // 先等元信息，再 flush + 算变更区间：await 期间用户仍可能继续输入。
    const info = await getFileInfo(path);
    flushTabContent(tabId);
    const tab = useStore.getState().tabs[tabId];
    if (!tab) return "";
    const now = Math.floor(Date.now() / 1000);
    const result = withManagedDatesForSave(
      tab.content,
      info?.created ?? null,
      now,
    );
    if (!result.changed) return tab.content;
    const view = getActiveEditorView();
    // 预览态编辑器视图隐藏在 display:none 且不跟随 store 文本更新（不预热
    // 编辑器）：此时的 view 内容是过期的（不含预览态拖宽写回的 {width}），
    // 按 result 的偏移 dispatch 进它会改错位置、随后的 flush 更会把旧文本倒灌
    // 覆盖 store（真机「预览缩小后自动保存触发画面还原」）。预览/只读态直接走
    // store 文本路径；切回编辑时 sync effect 会把现行内容灌进视图。
    if (view && tab.editorMode !== "preview") {
      view.dispatch({
        changes: { from: result.from, to: result.to, insert: result.block },
      });
      flushTabContent(tabId);
    } else {
      useStore.getState().updateTabContent(tabId, result.text, "external");
    }
    return useStore.getState().tabs[tabId]?.content ?? result.text;
  }, []);

  const handleSaveFile = useCallback(async () => {
    if (!isTauri || !activeTab) return;
    // excalidraw 编辑态：⌘S 转调编辑画布的保存桥（模块级注册表，按 tabId）。
    // 只读预览态无注册函数，直接跳过。
    if (activeTab.fileKind === "excalidraw") {
      const save = getExcalidrawSave(activeTab.id);
      if (save) await save();
      return;
    }
    // drawio / vsdx 编辑态：⌘S 转调编辑画布的保存桥（模块级注册表，按 tabId）。
    if (activeTab.fileKind === "drawio" || activeTab.fileKind === "vsdx") {
      const save = getDrawioSave(activeTab.id);
      if (save) await save();
      return;
    }
    if (
      isReadonlyPreviewKind(activeTab.fileKind) ||
      isBrowserKind(activeTab.fileKind)
    )
      return;
    const tabId = activeTab.id;
    // 保存一律先 flush：节流窗口内 store 快照滞后于 live 视图，直接读会存到旧文。
    flushTabContent(tabId);
    const fresh = useStore.getState().tabs[tabId];
    if (!fresh) return;
    try {
      if (!fresh.path) {
        // 未落盘的新建文档：走「另存为」，对话框初始目录 = 配置的默认保存路径，
        // 文件名预填页签标题（ui-polish-batch12 6.1）。
        const saved = await invoke<{ path: string }>("save_as_file", {
          content: fresh.content,
          defaultName: defaultSaveName(fresh.title || "未命名"),
          defaultDir: useEditorStore.getState().config.defaultSavePath ?? null,
        });
        if (saved?.path) {
          useStore.getState().setTabPath(tabId, saved.path);
          useStore.getState().markClean();
        }
        return;
      }
      const content = await prepareManagedDatesForSave(tabId);
      await invoke("save_file", {
        path: fresh.path,
        content,
      });
      useStore.getState().markClean();
    } catch (e) {
      log.error("App", "Failed to save file", e);
    }
  }, [activeTab?.id, activeTab?.fileKind, prepareManagedDatesForSave]);

  const handleNewFile = useCallback(() => {
    const spec = getNewDocSpec();
    const date = todayStamp();
    const title = (spec.filenamePattern.trim() || "未命名")
      .replace(/\{\{date\}\}/g, date)
      .replace(/\{date\}/g, date);
    const template = spec.templateId
      ? templates.find((item) => item.name === spec.templateId)
      : undefined;
    if (template) {
      useStore
        .getState()
        .newTabWith(
          title,
          applyTemplatePlaceholders(template.body, { title, date }),
        );
      return;
    }
    if (templates.length > 0 && spec.templateId === "") {
      setPickerOpen(true);
      return;
    }
    useStore.getState().newTab();
  }, [templates]);

  // 启动时读一次扩展 bundle：模板供新建页选择，theme token 覆盖内置变量，
  // 灯宠素材 / 台词投影供浮层消费。加载失败静默（空 bundle）。
  useEffect(() => {
    void loadExtensionBundle(invoke).then((bundle: ExtensionBundle) => {
      setTemplates(bundle.templates);
      applyThemeTokens(bundle.themeTokens);
      setLampPetAssets(bundle.lampPetAssets);
      setLampPetContent(bundle.lampPetContent);
    });
  }, []);

  useEffect(() => {
    const reload = () => {
      void loadExtensionBundle(invoke).then((bundle: ExtensionBundle) => {
        setTemplates(bundle.templates);
        applyThemeTokens(bundle.themeTokens);
        setLampPetAssets(bundle.lampPetAssets);
        setLampPetContent(bundle.lampPetContent);
      });
      void loadSurfaces(invoke)
        .then((list) => setSurfaces(list))
        .catch((e) => log.warn("App", "扩展变更后数据面加载失败", e));
    };
    window.addEventListener("extensions-changed", reload);
    return () => window.removeEventListener("extensions-changed", reload);
  }, []);

  // 数据面：启动拉有效集合；`surfaces-changed` 只重载对应面，不走全量 config-changed 重放（DS-2）。
  useEffect(() => {
    if (!isTauri) {
      log.warn(
        "App",
        "非 Tauri 环境：数据面未加载，菜单/工具条/图标/胶囊将为空；请用 npm run tauri dev 预览",
      );
      return;
    }
    void loadSurfaces(invoke)
      .then((surfaces) => setSurfaces(surfaces))
      .catch((e) =>
        log.warn("App", "数据面加载失败，界面回落空集合（不崩）", e),
      );
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    listen("surfaces-changed", (event: { payload?: unknown }) => {
      const id = typeof event.payload === "string" ? event.payload : "";
      if (id) void reloadSurface(id, invoke);
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch((e) =>
        log.warn("App", "surfaces-changed listener unavailable", e),
      );
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // 原生顶栏跟随主题：system 传 null 交回系统（Tauri 语义），非 Tauri 环境跳过。
  useEffect(() => {
    if (!isTauri) return;
    let cancelled = false;
    import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => {
        if (cancelled) return;
        const native = theme === "dark" ? "dark" : "light";
        return getCurrentWindow()
          .setTheme(theme === "system" ? null : native)
          .catch(() => {});
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [theme]);

  // 原生菜单「设置…」与 Cmd+, 走同一入口；无常驻按钮。
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    listen("open-settings", () => openSettings())
      .then((un) => {
        unlisten = un;
      })
      .catch((e) => log.warn("App", "Settings listener unavailable", e));
    return () => unlisten?.();
  }, [openSettings]);

  const handleTemplateSelect = useCallback((template: Template) => {
    useStore.getState().newTabWith(
      template.name,
      applyTemplatePlaceholders(template.body, {
        title: template.name,
        date: todayStamp(),
      }),
    );
    setPickerOpen(false);
  }, []);

  const handleBlankSelect = useCallback(() => {
    useStore.getState().newTab();
    setPickerOpen(false);
  }, []);

  // ── Capture Overlay — 键盘入口已并入下方键位派发表（ai-quick-capture）──
  // 仅保留窗口桥：独立捕获窗口 / 外部驱动仍用它切换浮层。
  useEffect(() => {
    const captureOverlayStore = useCaptureOverlayStore.getState();

    (window as unknown as Record<string, unknown>).__biaoyue_toggle_capture__ =
      () => {
        captureOverlayStore.toggle();
      };

    return () => {
      delete (window as unknown as Record<string, unknown>)
        .__biaoyue_toggle_capture__;
    };
  }, []);

  // ── Auto-save (2s debounce) ──────────────────────────────────

  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!activeTab?.dirty || !activeTab?.path) return;
    if (
      isReadonlyPreviewKind(activeTab.fileKind) ||
      isBrowserKind(activeTab.fileKind)
    )
      return;
    const tabId = activeTab.id;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);

    autoSaveTimerRef.current = setTimeout(() => {
      if (!isTauri) return;
      void (async () => {
        // 自动保存是最容易丢字的地方：定时器到点时快照可能还停在节流窗口里。
        flushTabContent(tabId);
        const fresh = useStore.getState().tabs[tabId];
        if (!fresh?.path) return;
        const content = await prepareManagedDatesForSave(tabId);
        await invoke("save_file", { path: fresh.path, content });
        useStore.getState().markClean();
      })().catch((e: unknown) => log.error("App", "Auto-save failed", e));
    }, 2000);

    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [
    activeTab?.dirty,
    activeTab?.content,
    prepareManagedDatesForSave,
    activeTab?.path,
    activeTab?.fileKind,
    activeTab?.id,
  ]);

  // 演示只读：进入的是当前页签内容的分页快照，不改文档字节 / dirty / editorMode。
  const enterPresentation = useCallback(() => {
    const tab = useStore.getState().activeTabId
      ? useStore.getState().tabs[useStore.getState().activeTabId!]
      : null;
    if (!tab || tab.fileKind !== "markdown") return;
    if (!canPresent(tab.content)) return;
    if (useStore.getState().scene !== "workspace") return;
    setPresentationSlides(paginateSlides(tab.content));
    pushOverlay();
  }, []);

  const closePresentation = useCallback(() => {
    setPresentationSlides((slides) => {
      if (slides === null) return slides;
      popOverlay();
      return null;
    });
  }, []);

  // PaneTreeView 不持有 App 回调，格头菜单「演示」经 window 事件进入。
  useEffect(() => {
    const onEnter = () => enterPresentation();
    window.addEventListener("presentation-enter", onEnter);
    return () => window.removeEventListener("presentation-enter", onEnter);
  }, [enterPresentation]);

  // 隐藏态悬停浮层（rail-hover-overlay / 1.1）：浮层内打开文件经 window 事件
  // 进入 App 的 handleOpenPath（PaneTreeView 不持有 App 回调，同上「演示」）。
  // 内嵌白板的「编辑」（excalidraw-editor 2.4；1.3 入口移入官方菜单）走同一入口，附带 edit 标记：
  // 打开页签后请求进入编辑态（由 ExcalidrawViewer 挂载时消费）。
  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (
        e as CustomEvent<string | { path: string; edit?: boolean }>
      ).detail;
      if (typeof detail === "string") {
        void handleOpenPath(detail);
        return;
      }
      if (detail && typeof detail.path === "string") {
        void handleOpenPath(detail.path);
        if (detail.edit) {
          useStore.getState().requestExcalidrawEdit(detail.path);
        }
      }
    };
    window.addEventListener("rail-overlay-open-file", onOpen);
    window.addEventListener("open-document-path", onOpen);
    window.addEventListener("open-excalidraw-edit", onOpen);
    return () => {
      window.removeEventListener("rail-overlay-open-file", onOpen);
      window.removeEventListener("open-document-path", onOpen);
      window.removeEventListener("open-excalidraw-edit", onOpen);
    };
  }, [handleOpenPath]);

  // ── Keyboard shortcuts ───────────────────────────────────────

  // 缩放统一入口：Cmd/Ctrl+=/-/0 由键盘（Ctrl）或原生菜单（Cmd，macOS 菜单拦截）驱动，
  // 分流到字号（markdown/文本/编辑态）或查看器缩放（图片/HTML 预览帧与 Office /
  // 白板只读查看器，后者自行消费 preview-scale 事件，不再改动全局阅读字号）。
  const handleScaleDelta = useCallback(
    (delta: number) => {
      const tab = useStore.getState().activeTabId
        ? useStore.getState().tabs[useStore.getState().activeTabId!]
        : null;

      // #3401：浏览器页签缩放落到子 webview（browser_set_zoom），不改全局字号。
      if (tab?.fileKind === "browser") {
        void browserZoomStep(tab.id, delta);
        return;
      }

      // PDF 缩放由查看器自带控件/缩放菜单处理（T5 实测可用）；App 层不干预，
      // 避免 preview-scale 事件无人消费、或误落字号分支改动全局字号。
      if (tab?.fileKind === "pdf") return;

      // 只读文档 / 白板查看器：统一走容器缩放（查看器 Zoom 条 / preview-scale）。
      const viewerScaleKind =
        tab != null &&
        (tab.fileKind === "docx" ||
          tab.fileKind === "xlsx" ||
          tab.fileKind === "pptx" ||
          tab.fileKind === "excalidraw" ||
          tab.fileKind === "drawio" ||
          tab.fileKind === "vsdx");
      const viewportPreview =
        tab?.editorMode === "preview" &&
        (tab.fileKind === "image" || tab.fileKind === "html");
      if (viewerScaleKind || viewportPreview) {
        window.dispatchEvent(
          new CustomEvent("preview-scale", {
            detail: { delta, paneId: useStore.getState().focusedPaneId },
          }),
        );
        return;
      }
      const editorStore = useEditorStore.getState();
      // 编辑态与阅读态共用一个字号：readerFontSize 驱动 --type-font-size，
      // 编辑器的纸面排版也读它，Cmd+/- 因此不会在编辑态失效。
      const applied =
        delta === 0
          ? 17
          : Math.max(12, Math.min(32, editorStore.fontSize + delta));
      editorStore.setFontSize(applied);
      editorStore.setConfig({ readerFontSize: applied });
      document.documentElement.style.setProperty(
        "--editor-font-size",
        `${applied}px`,
      );
      scheduleSave();
    },
    [scheduleSave],
  );

  // 打开网格概览：清空筛选与选中后切场景。键盘 ⌘⇧\ 与顶栏入口共用同一动作。
  const openGridOverview = useCallback(() => {
    const store = useStore.getState();
    store.setGridTypeFilter(null);
    store.setGridSelectedPath(null);
    store.setScene("grid");
  }, []);

  // 快速打开回调保持引用稳定，避免 QuickOpen 的键盘 effect 每帧重订阅。
  const handleQuickOpenClose = useCallback(() => setQuickOpenOpen(false), []);
  // BR-22：QuickOpen「浏览器设置」→ 打开 active browser 页签的设置面板。
  const handleQuickOpenBrowserSettings = useCallback(() => {
    const st = useStore.getState();
    const tab = st.activeTabId ? st.tabs[st.activeTabId] : undefined;
    if (tab?.fileKind === "browser" && st.activeTabId) {
      useBrowserSettingsStore.getState().open(st.activeTabId);
    }
  }, []);
  const handleQuickOpenTab = useCallback((tabId: string) => {
    useStore.getState().switchTab(tabId);
    useStore.getState().setScene("workspace");
    setQuickOpenOpen(false);
  }, []);
  const handleQuickOpenPath = useCallback(
    (path: string) => {
      setQuickOpenOpen(false);
      void handleOpenPath(path);
    },
    [handleOpenPath],
  );
  const handleQuickOpenGrid = useCallback(() => {
    setQuickOpenOpen(false);
    openGridOverview();
  }, [openGridOverview]);
  const handleQuickOpenSettings = useCallback(() => {
    setQuickOpenOpen(false);
    openSettings();
  }, [openSettings]);
  const handleQuickOpenBrowser = useCallback(() => {
    setQuickOpenOpen(false);
    openBrowserTabDeduped();
  }, []);
  const handleQuickOpenHistory = useCallback(() => {
    setQuickOpenOpen(false);
    void invoke("browser_show_history_window");
  }, []);

  // 插件命令键位触发（票 1.4 / X-5）：经统一注册表执行；带 confirmation 的
  // host 命令先弹共享确认卡，确认后才派发 hostCommand。
  const dispatchPluginCommand = useCallback((id: string) => {
    const command = useCommandCatalogStore
      .getState()
      .catalog.find((c) => c.id === id);
    if (!command) return;
    const run = () => {
      const dispatchId =
        command.execution === "host" && command.hostCommand
          ? command.hostCommand
          : command.id;
      executeCommand(dispatchId, {});
    };
    if (command.execution === "host" && command.confirmation) {
      useCommandConfirmStore.getState().ask({
        label: command.label,
        pluginLabel: command.pluginId ?? "插件",
        confirmation: command.confirmation,
        run,
      });
      return;
    }
    run();
  }, []);

  // macOS 原生菜单（Cmd+=/-/0）拦截键盘，由 Rust 侧菜单项转发为 preview-scale 事件
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    listen<number>("preview-scale", (e) => handleScaleDelta(e.payload))
      .then((un) => {
        unlisten = un;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, [handleScaleDelta]);

  // ⌘⌥T 由 Rust global_shortcut 聚焦时转发为 browser-new-tab 事件（浏览器页签
  // 可见时原生子 webview 会挡住主 webview 的 keydown，Rust 路径是唯一可靠
  // 入口）；⌃⌥T 仍走网页 keydown 正常触发。
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    listen("browser-new-tab", () => openBrowserTabDeduped())
      .then((un) => {
        unlisten = un;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, []);

  // browser_action 的 open 动作（browser-agent-actions-6b D1）：Rust emit
  // browser://action-open → 前端新建浏览器页签。
  useEffect(() => {
    if (!isTauri) return;
    // StrictMode 双挂载：cleanup 可能先于 listen() resolve，未 disposed 守卫会
    // 泄漏一个监听器导致单次事件开两个相同页签（真机验出，票 4.1 后修）。
    let disposed = false;
    let unlisten: (() => void) | undefined;
    listen("browser://action-open", (e) => {
      if (disposed) return;
      const payload = e.payload as { url?: string } | null;
      const url = typeof payload?.url === "string" ? payload.url.trim() : "";
      if (!url) return;
      useStore.getState().newBrowserTab(url);
    })
      .then((un) => {
        if (disposed) {
          un();
          return;
        }
        unlisten = un;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // 下载提示（BR-13，browser-batch3-resources）：开始与完成两条事件，
  // notifyApp 文本提示（macOS 的路径由 Requested 阶段缓存回传）。
  useEffect(() => {
    if (!isTauri) return;
    let unlistenStarted: (() => void) | undefined;
    let unlistenFinished: (() => void) | undefined;
    listen("browser://download-started", (e) => {
      const payload = e.payload as { url: string; path: string };
      const name = payload.path.split("/").pop() || payload.url;
      notifyApp(`开始下载：${name}`);
    })
      .then((un) => {
        unlistenStarted = un;
      })
      .catch(() => {});
    listen("browser://download", (e) => {
      const payload = e.payload as {
        url: string;
        path: string;
        success: boolean;
      };
      // 下载完成的 docx / xlsx / pptx 通知带「用标月打开」（票 3.2 / D6）。
      const ext = payload.path.split(".").pop()?.toLowerCase() ?? "";
      const openable =
        payload.success &&
        ["docx", "xlsx", "pptx"].includes(ext) &&
        payload.path !== "";
      notifyApp(
        payload.success
          ? `下载完成：${payload.path || payload.url}`
          : `下载失败：${payload.url}`,
        openable ? { label: "用标月打开", path: payload.path } : undefined,
      );
    })
      .then((un) => {
        unlistenFinished = un;
      })
      .catch(() => {});
    return () => {
      unlistenStarted?.();
      unlistenFinished?.();
    };
  }, []);

  // 全局历史小窗（?window=history）点击条目 → 主窗口新建浏览器页签。
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    listen("browser-history-open-url", (e) => {
      const url = e.payload as string;
      useStore.getState().newBrowserTab(url);
    })
      .then((un) => {
        unlisten = un;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, []);

  // browser 页签被移除（closeTab/关格/重置）时销毁对应原生子 webview。
  // store 保持纯，不感知 IPC；这里对账 tabs 里还存在的 browser tabId。
  useEffect(() => {
    if (!isTauri) return;
    let prev = new Set(
      Object.values(useStore.getState().tabs)
        .filter((t) => t.fileKind === "browser")
        .map((t) => t.id),
    );
    return useStore.subscribe((state) => {
      const now = new Set(
        Object.values(state.tabs)
          .filter((t) => t.fileKind === "browser")
          .map((t) => t.id),
      );
      for (const id of prev) {
        if (!now.has(id)) void closeBrowser(id);
      }
      prev = now;
    });
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const meta = e.metaKey || e.ctrlKey;
      const store = useStore.getState();

      // 键位面热应用：每次 keydown 幂等同步（同版本不重建），告警经 store 去重。
      const { warnings } = syncAppBindings(
        getSurfaceItems<KeybindingSpec>("keybindings"),
        getSurfacesVersion(),
        enabledPluginCommandIds(),
      );
      reportBindingWarnings(warnings, getSurfacesVersion(), notifyApp);

      const spec = matchAppBinding(e);

      // ? 键：注册表 chord 是 `?`，但 Shift+/ 的事件 chord 是 `⇧/`；
      // 与非 meta/alt 的问号键语义一致，单独识别（既有行为）。
      // excalidraw 编辑态例外（1.4 / D4）：官方引擎自己处理 ? 打开帮助弹窗
      // （toggleShortcuts），这里拦截会抢成应用快捷键总览、画布快捷键失效。
      const questionKey = e.key === "?" || (e.key === "/" && e.shiftKey);
      const inExcalidrawEditor =
        e.target instanceof Element &&
        e.target.closest('[data-testid="excalidraw-editor-host"]');
      if (
        questionKey &&
        !meta &&
        !e.altKey &&
        !isEditableTarget(e.target) &&
        !inExcalidrawEditor
      ) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      // Cmd/Ctrl+P：阻止浏览器原生打印，改为打开快速打开（页签/最近文件/命令）。
      // 已打开时再按一次关闭；输入法组合态（e.isComposing）不拦截，避免打断上屏。
      if (spec?.command === "quick-open" && !e.isComposing) {
        e.preventDefault();
        setQuickOpenQuery("");
        setQuickOpenOpen((v) => !v);
        return;
      }

      // 快速打开打开时，其余全局快捷键让位（Esc/↑↓/Enter 由 QuickOpen 自行拦截）。
      if (quickOpenOpen) return;

      // ⌘⇧U hardcore 临时显现刻意不入键位注册表（见 FALLBACK_SHORTCUTS 注释），
      // 保持硬编码；readingMode 优先，沉浸态不接管。
      if (
        meta &&
        e.shiftKey &&
        e.key.toLowerCase() === "u" &&
        paneMode === "hardcore" &&
        !store.readingMode
      ) {
        e.preventDefault();
        if (hardcoreRevealedRef.current) hideHardcore();
        else revealHardcore();
        return;
      }

      // 以下键位不在 62 条注册表内（编辑器/原生菜单级，M4 范围外），保持硬编码；
      // 与原实现一致，只在工作区生效（网格/设置是覆盖层）。
      if (store.scene === "workspace") {
        // Cmd/Ctrl+F：按 active 页签 fileKind 分流（BR-14）——browser 页签
        // 打开页内查找条，其余走自研搜索浮窗（#981 / S-1）。不新增键位注册。
        if (
          meta &&
          !e.shiftKey &&
          e.key.toLowerCase() === "f" &&
          !e.isComposing
        ) {
          e.preventDefault();
          const activeTab = store.activeTabId
            ? store.tabs[store.activeTabId]
            : undefined;
          if (activeTab?.fileKind === "browser" && store.activeTabId) {
            useBrowserFindStore.getState().open(store.activeTabId);
            return;
          }
          useSearchFloatStore.getState().toggle(store.focusedPaneId || "main");
          return;
        }
        // Cmd+Shift+F: 沉浸阅读开关
        if (meta && e.shiftKey && e.key.toLowerCase() === "f") {
          e.preventDefault();
          store.setReadingMode(!store.readingMode);
          return;
        }
        // Cmd+Shift+S: 收拢窗格到单一根叶
        if (meta && e.shiftKey && e.key.toLowerCase() === "s") {
          e.preventDefault();
          store.collapsePanes();
          return;
        }
        // Cmd+Shift+H: 向右分屏
        if (meta && e.shiftKey && e.key.toLowerCase() === "h") {
          e.preventDefault();
          store.splitPane("row");
          return;
        }
        // Cmd+Z / Cmd+Shift+Z：焦点不在编辑器时把撤销/重做转给活动编辑器。
        // excalidraw 编辑态例外（1.6 / D7）：官方引擎自己处理撤销/重做，
        // 这里拦截会 preventDefault + 把焦点抢回 CM 编辑器，画布快捷键失效。
        if (meta && !e.altKey && e.key.toLowerCase() === "z") {
          const inEditor =
            e.target instanceof Element && e.target.closest(".cm-editor");
          const inExcalidrawEditor =
            e.target instanceof Element &&
            e.target.closest('[data-testid="excalidraw-editor-host"]');
          if (
            !inEditor &&
            !inExcalidrawEditor &&
            !isEditableTarget(e.target) &&
            activeTab?.editorMode !== "preview"
          ) {
            const view =
              getEditorView(store.focusedPaneId) ?? getActiveEditorView();
            if (view) {
              e.preventDefault();
              if (e.shiftKey) redoOnce(view);
              else undoOnce(view);
              view.focus();
            }
          }
          return;
        }
        // Cmd+B: Bold
        if (meta && e.key === "b") {
          e.preventDefault();
          const view = getActiveEditorView();
          if (view && activeTab?.editorMode !== "preview") {
            toggleBold(view);
          }
          return;
        }
        // Cmd/Ctrl+= / - / 0：markdown/文本/编辑态走字号，预览走帧缩放
        if (
          meta &&
          (e.key === "=" || e.key === "+" || e.key === "-" || e.key === "0")
        ) {
          e.preventDefault();
          const delta =
            e.key === "0" ? 0 : e.key === "=" || e.key === "+" ? 1 : -1;
          handleScaleDelta(delta);
          return;
        }
      }

      if (spec === null) return;
      const command = spec.command;

      // 插件命令（票 1.4）：键位引用 `plugin:<pkg>:<cmd>` → 经统一注册表执行；
      // 带 confirmation 的 host 命令先弹共享确认卡（X-5）。插件命令的可用性由
      // manifest contexts 声明，不受覆盖层场景白名单限制。
      if (command.startsWith("plugin:")) {
        e.preventDefault();
        dispatchPluginCommand(command);
        return;
      }

      // 门户/网格是覆盖层：底下的编辑器不可见，只放行不触碰隐藏状态的命令。
      if (store.scene !== "workspace") {
        const allowed = new Set([
          "quick-open",
          "open-file",
          "new-file",
          "new-browser-tab",
          "open-browser-history",
          "open-settings",
          "open-grid",
          "toggle-ai-overlay",
          "toggle-agent-sidebar",
          "toggle-shortcuts",
          "filter-type",
        ]);
        if (!allowed.has(command)) return;
      }

      switch (command) {
        case "open-grid":
          e.preventDefault();
          openGridOverview();
          return;

        case "filter-type": {
          if (isEditableTarget(e.target)) return;
          const kind =
            spec.id === "type-filter-all"
              ? null
              : RAIL_KIND_ORDER.find(
                  (k) => k === spec.id.slice("type-filter-".length),
                );
          if (kind === undefined) return;
          e.preventDefault();
          if (store.scene === "grid") {
            store.setGridTypeFilter(kind);
          } else if (store.scene === "workspace") {
            store.setRailChip(kind ?? "all");
            store.setRailSection("category");
            if (store.railState === "collapsed") store.setRailState("pinned");
          }
          return;
        }
        case "open-file":
          e.preventDefault();
          handleOpenFile();
          return;

        case "save-file":
          e.preventDefault();
          handleSaveFile();
          return;

        case "new-file":
          e.preventDefault();
          handleNewFile();
          return;

        case "new-excalidraw-file":
          e.preventDefault();
          executeCommand("new-excalidraw-file", {});
          return;

        case "new-drawio-file":
          e.preventDefault();
          executeCommand("new-drawio-file", {});
          return;

        case "new-tab":
          e.preventDefault();
          store.newTab();
          return;

        case "new-browser-tab":
          e.preventDefault();
          openBrowserTabDeduped();
          return;

        case "open-browser-history":
          e.preventDefault();
          // 全局历史已升级为原生小窗（?window=history），主窗口不再承载
          setQuickOpenOpen(false);
          void invoke("browser_show_history_window");
          return;

        case "closeTab":
          if (activeTabId) {
            e.preventDefault();
            store.closeTab(activeTabId);
          }
          return;

        case "toggle-reading-rail": {
          e.preventDefault();
          store.toggleRailPin();
          return;
        }

        case "toggle-rail-pin": {
          e.preventDefault();
          store.toggleRailPin();
          return;
        }

        case "ai-translate":
          if (store.readingMode) {
            e.preventDefault();
            store.setImmersiveChromeVisible(!store.immersiveChromeVisible);
            return;
          }
          e.preventDefault();
          store.setScene("workspace");
          {
            const ai = useAiEntryStore.getState();
            ai.setInput("翻译选中的内容");
            ai.openOverlay();
          }
          return;

        case "ai-study-page":
          e.preventDefault();
          store.setScene("workspace");
          {
            const ai = useAiEntryStore.getState();
            ai.setInput("把这篇文档整理成一份学习页：要点、例子、自测题。");
            ai.openOverlay();
          }
          return;

        case "toggle-preview":
          e.preventDefault();
          store.togglePreviewEnabled();
          return;

        case "toggle-property-bar":
          e.preventDefault();
          useDocPropertyPanelStore
            .getState()
            .toggleHidden(store.activeTabId ?? "");
          return;

        case "toggle-reading-mode":
          e.preventDefault();
          store.setReadingMode(!store.readingMode);
          return;

        case "presentation":
          e.preventDefault();
          // pptx 由 PptxViewer 监听的 window 事件进入全屏放映；markdown 仍走
          // 既有分页快照演示。
          if (activeTab?.fileKind === "pptx") {
            window.dispatchEvent(new CustomEvent("presentation-enter"));
          } else {
            enterPresentation();
          }
          return;

        case "toggle-pin-file":
          e.preventDefault();
          {
            const tab = store.activeTabId
              ? store.tabs[store.activeTabId]
              : null;
            if (tab?.path) store.togglePinnedPath(tab.path);
          }
          return;

        case "splitRight":
          e.preventDefault();
          store.splitPane("row");
          return;

        case "splitDown":
          e.preventDefault();
          store.splitPane("col");
          return;

        case "toggle-fullscreen-pane":
          e.preventDefault();
          store.toggleFullscreenPane();
          return;

        case "cycle-editor-mode":
          e.preventDefault();
          {
            const current = activeTab?.editorMode || "preview";
            const next =
              current === "preview"
                ? "edit"
                : current === "edit"
                  ? "source"
                  : "preview";
            store.setEditorMode(next);
          }
          return;

        case "open-settings":
          e.preventDefault();
          openSettings();
          return;

        case "toggle-ai-overlay":
          e.preventDefault();
          useAiEntryStore.getState().toggleOverlay();
          return;

        case "toggle-agent-sidebar":
          e.preventDefault();
          useAiEntryStore.getState().toggleAgentSidebar();
          return;

        case "ai-quick-capture":
          e.preventDefault();
          useCaptureOverlayStore.getState().toggle();
          return;

        case "dismiss-layer":
          if (e.key === "Escape") {
            if (shortcutsOpen) {
              setShortcutsOpen(false);
              return;
            }
            const ai = useAiEntryStore.getState();
            if (ai.pendingConfirm) {
              ai.cancelPendingSubmit();
            } else if (ai.overlayOpen) {
              ai.closeOverlay();
            } else if (ai.agentSidebarOpen) {
              ai.closeAgentSidebar();
            } else if (hardcoreRevealedRef.current) {
              hideHardcore();
            } else if (store.fullscreenPaneId) {
              store.toggleFullscreenPane();
            } else if (readingMode) {
              store.setReadingMode(false);
            }
          }
          return;

        default:
          // 未接线的命令（网格/媒体/局部/卡片）不吞键：交给既有消费者。
          return;
      }
    };
    window.addEventListener("keydown", handler);

    // Capture-phase listener：⌘I / ⌘B / ⌘Z / ⌘± 走 CM6 既有语义，仅把
    // chord 查表路由到面（键位可重映射）；⌘⇧D PDF 固定保持 capture 阶段。
    // Capture-phase listener：⌘I 是 WKWebView 拦截键，保持硬编码 capture；
    // ⌘⇧D PDF 按钮栏固定从面取 chord（PDF 是 shadow DOM，内部控件可能消费按键）。
    const captureHandler = (e: KeyboardEvent) => {
      const { warnings } = syncAppBindings(
        getSurfaceItems<KeybindingSpec>("keybindings"),
        getSurfacesVersion(),
        enabledPluginCommandIds(),
      );
      reportBindingWarnings(warnings, getSurfacesVersion(), notifyApp);
      if ((e.metaKey || e.ctrlKey) && e.key === "i") {
        e.preventDefault();
        e.stopPropagation();
        const view = getActiveEditorView();
        if (view) toggleItalic(view);
        return;
      }
      if (
        matchAppBinding(e)?.command === "toggle-pdf-toolbar" &&
        activeTab?.fileKind === "pdf" &&
        activeTab.path
      ) {
        e.preventDefault();
        e.stopPropagation();
        togglePdfToolbarPin(activeTab.path);
      }
    };
    document.addEventListener("keydown", captureHandler, { capture: true });

    return () => {
      window.removeEventListener("keydown", handler);
      document.removeEventListener("keydown", captureHandler, {
        capture: true,
      });
    };
  }, [
    handleOpenFile,
    handleSaveFile,
    handleNewFile,
    activeTab?.editorMode,
    activeTab?.fileKind,
    activeTab?.path,
    readingMode,
    activeTabId,
    handleScaleDelta,
    openGridOverview,
    openSettings,
    shortcutsOpen,
    quickOpenOpen,
    paneMode,
    revealHardcore,
    hideHardcore,
    enterPresentation,
  ]);

  // ── Drag-and-drop (Tauri v2 native event) ────────────────────

  const [magicLayout, setMagicLayout] = useState(false);
  const magicTimerRef = useRef<number | null>(null);

  const runMagicLayout = useCallback(() => {
    setMagicLayout(true);
    if (magicTimerRef.current !== null)
      window.clearTimeout(magicTimerRef.current);
    magicTimerRef.current = window.setTimeout(
      () => setMagicLayout(false),
      1000,
    );
  }, []);

  useEffect(() => {
    return () => {
      if (magicTimerRef.current !== null) {
        window.clearTimeout(magicTimerRef.current);
      }
    };
  }, []);

  const openDroppedPaths = useCallback(
    async (paths: string[]) => {
      const store = useStore.getState();
      if (store.scene === "settings") return;
      const list = paths.filter((p) => typeof p === "string" && p.length > 0);
      if (list.length === 0) return;

      if (list.length === 1) {
        try {
          const result = await invoke<{
            content: string;
            path: string;
            file_size: number;
          }>("open_file_direct", { path: list[0] });
          useStore.getState().openFile(result.path, result.content);
          scheduleSave();
          void issueDocumentHandle(result.path);
        } catch (err) {
          log.error("App", "Failed to open dropped file", err);
        }
        return;
      }

      let results: { content: string; path: string; file_size: number }[];
      try {
        results = await Promise.all(
          list.map((path) =>
            invoke<{ content: string; path: string; file_size: number }>(
              "open_file_direct",
              { path },
            ),
          ),
        );
      } catch (err) {
        log.error("App", "Failed to open dropped files", err);
        return;
      }

      const st = useStore.getState();
      st.openFile(results[0].path, results[0].content);
      const hostId = useStore.getState().focusedPaneId;
      for (let i = 1; i < results.length; i += 1) {
        st.dropFileOnPane(results[i].path, results[i].content, hostId, "right");
      }
      st.autoLayoutPanes();
      runMagicLayout();
      scheduleSave();
      for (const r of results) void issueDocumentHandle(r.path);
    },
    [runMagicLayout, scheduleSave, issueDocumentHandle],
  );

  useEffect(() => {
    (window as unknown as Record<string, unknown>).__biaoyue_dropPaths__ =
      openDroppedPaths;
    return () => {
      delete (window as unknown as Record<string, unknown>)
        .__biaoyue_dropPaths__;
    };
  }, [openDroppedPaths]);

  useEffect(() => {
    if (!isTauri) return;

    let unlisten: (() => void) | null = null;

    (async () => {
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        unlisten = await getCurrentWebview().onDragDropEvent((event) => {
          if (useStore.getState().scene === "settings") return;
          if (event.payload.type !== "drop") return;
          const paths = event.payload.paths;
          if (!paths || paths.length === 0) return;
          void openDroppedPaths(paths);
        });
      } catch (e) {
        log.warn("App", "Drag-drop listener unavailable", e);
      }
    })();

    return () => {
      unlisten?.();
    };
  }, [openDroppedPaths]);

  // ── Split ratio persistence ──────────────────────────────────

  const horizontalSplitRatio = useStore((s) => s.horizontalSplitRatio);
  const verticalSplitRatio = useStore((s) => s.verticalSplitRatio);

  // Sync split ratios to editorStore.config for persistence (debounced)
  useEffect(() => {
    const es = useEditorStore.getState();
    es.setConfig({ horizontalSplitRatio, verticalSplitRatio });
    scheduleSave();
  }, [horizontalSplitRatio, verticalSplitRatio, scheduleSave]);

  // Persist pane layout whenever the tree or focus changes (debounced).
  // paneRoot/focusedPaneId 不进 JSX：改 imperative 订阅，避免拖动/聚焦时重渲染整棵 App（#2069）。
  // #2814：拖动期 paneRoot 每帧变，照常落盘会让 watcher 把自写当外部修改，
  // 每 500ms 触发一次 config-changed 全量热应用（层栈重铺 + 编辑器 reconfigure）
  // = 百叶窗。拖动期挂起，松手事件到达后补写一次最终布局。
  const paneSavePendingRef = useRef(false);
  useEffect(() => {
    return useStore.subscribe((state, prev) => {
      if (
        state.paneRoot !== prev.paneRoot ||
        state.focusedPaneId !== prev.focusedPaneId
      ) {
        if (document.documentElement.dataset.paneResizing) {
          paneSavePendingRef.current = true;
          return;
        }
        scheduleSave();
      }
    });
  }, [scheduleSave]);

  useEffect(() => {
    const onPaneResizing = (e: Event): void => {
      const active = (e as CustomEvent<{ active?: boolean }>).detail?.active;
      if (!active && paneSavePendingRef.current) {
        paneSavePendingRef.current = false;
        scheduleSave();
      }
    };
    window.addEventListener("biaoyue:pane-resizing", onPaneResizing);
    return () =>
      window.removeEventListener("biaoyue:pane-resizing", onPaneResizing);
  }, [scheduleSave]);

  // Persist scroll positions after each update (A-9; switch/close flushes via saveAppConfig)
  const scrollPositions = useStore((s) => s.scrollPositions);
  const embedScrollPositions = useStore((s) => s.embedScrollPositions);
  const mediaPlaylists = useStore((s) => s.mediaPlaylists);
  const derivedFirstRunRef = useRef(true);
  useEffect(() => {
    // 挂载首跑只记录、不落盘：此刻派生状态还是初始值，写盘只会多一份快照。
    if (derivedFirstRunRef.current) {
      derivedFirstRunRef.current = false;
      return;
    }
    scheduleSaveDerived();
  }, [
    scrollPositions,
    embedScrollPositions,
    mediaPlaylists,
    scheduleSaveDerived,
  ]);

  // ── Window close: capture scroll positions and flush config before close (A-9) ──

  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | null = null;
    (async () => {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const win = getCurrentWindow();
        unlisten = await win.onCloseRequested(async (event) => {
          event.preventDefault();
          // 关窗前把所有页签的待写内容落 store，再持久化配置。
          flushAllContent();
          const store = useStore.getState();
          const capture = (panelId: string, tabId: string | null) => {
            if (!tabId) return;
            const el = getPanelScrollEl(panelId);
            if (!el) return;
            store.updateScrollPos(tabId, el.scrollTop, el.scrollHeight);
          };
          capture("main", store.activeTabId);
          capture("split", store.splitActiveTabId);
          await saveAppConfig();
          await win.destroy();
        });
      } catch (e) {
        log.warn("App", "Window close listener unavailable", e);
      }
    })();
    return () => {
      unlisten?.();
    };
  }, []);

  // ── Render ───────────────────────────────────────────────────

  const rootClass = [
    "h-screen w-screen flex flex-col bg-[var(--app-bg)] text-[var(--app-text)]",
    readingMode ? "immersive" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={`${rootClass} app-root`}>
      <TooltipLayer />
      <AppNotice />
      <div className="relative flex-1 flex min-w-0 overflow-hidden app-shell">
        <ReadingRail
          onOpenPath={handleOpenPath}
          railOverride={railOverride}
          railRevealed={hardcoreRevealed}
        />
        <div
          className={`flex-1 min-w-0 flex overflow-hidden${
            magicLayout ? " magic-layout" : ""
          }`}
          data-testid="workspace-body"
          onAnimationEnd={() => setMagicLayout(false)}
        >
          <PaneTreeView />
        </div>
        <AgentSidebar />
      </div>

      {(statusBarHidden || readingMode) &&
      !statusBarPeek &&
      !statusBarPopupOpen &&
      paneMode !== "simple" &&
      paneMode !== "hardcore" &&
      !hardcoreRevealed ? (
        <div
          data-testid="status-hotzone"
          className="status-hotzone"
          onPointerEnter={() => {
            const markHover = () => {
              // 条体在指针原地挂载时 pointerenter 未必派发；按最后已知纵坐标补记 hover。
              statusBarHoverRef.current =
                lastPointerYRef.current >=
                window.innerHeight - STATUS_HOTZONE_HEIGHT;
            };
            if (readingMode) {
              // 沉浸态保留 500ms 停留（spec：停留 500ms 后临时显现），避免阅读时误触。
              statusPeekTimer.current = window.setTimeout(() => {
                statusPeekTimer.current = null;
                markHover();
                setStatusBarPeek(true);
              }, 500);
              return;
            }
            // 主窗口隐藏态：滑入立即显现，与卡片悬浮动作行一致。
            if (statusPeekTimer.current !== null) {
              window.clearTimeout(statusPeekTimer.current);
              statusPeekTimer.current = null;
            }
            markHover();
            setStatusBarPeek(true);
          }}
          onPointerLeave={() => {
            if (statusPeekTimer.current !== null) {
              window.clearTimeout(statusPeekTimer.current);
              statusPeekTimer.current = null;
            }
          }}
        />
      ) : paneMode === "hardcore" &&
        !hardcoreRevealed &&
        !readingMode ? null : (
        <StatusBar
          theme={theme}
          readingMode={readingMode}
          onSetReadingMode={(on) => useStore.getState().setReadingMode(on)}
          onSetTheme={setTheme}
          onOpenGrid={openGridOverview}
          onPointerEnter={() => {
            statusBarHoverRef.current = true;
          }}
          onPointerLeave={() => {
            statusBarHoverRef.current = false;
            if ((statusBarHidden || readingMode) && !statusBarPopupOpen) {
              setStatusBarPeek(false);
            }
          }}
          floating={
            ((statusBarHidden || readingMode) && statusBarPeek) ||
            (paneMode === "hardcore" && hardcoreRevealed)
          }
          onPopupOpenChange={handleStatusBarPopupOpen}
          onSetReaderWidth={(w) => {
            widthProbe("SET", {
              to: w,
              prev: useEditorStore.getState().config.readerWidth ?? null,
            });
            useEditorStore.getState().setConfig({ readerWidth: w });
            scheduleSave();
          }}
          onToggleVisibility={() => {
            if (statusPeekTimer.current !== null) {
              window.clearTimeout(statusPeekTimer.current);
              statusPeekTimer.current = null;
            }
            setStatusBarPeek(false);
            setStatusBarHidden((v) => !v);
          }}
        />
      )}
      <CaptureOverlay />
      <ExcalidrawUnsavedCloseDialog />
      <DrawioUnsavedCloseDialog />
      <LampPet
        state={deriveLampState({
          aiOpen,
          mediaVisible,
          fileKind: activeTab?.fileKind ?? null,
          editorMode: activeTab?.editorMode ?? null,
        })}
        assets={lampPetAssets}
        content={lampPetContent}
        enabled={lampPetEnabled}
        motionEnabled={lampPetMotionEnabled}
        skinId={lampPetSkinId}
      />
      <SelectionPill />
      <CommandOverlay />
      <UndoBar />
      <SnapshotPanel />
      <FloatingPreviewList onOpenPath={handleOpenPath} />
      {scene === "portal" && (
        <div className="fixed inset-0 z-40 bg-[var(--app-surface)]">
          <PortalView
            onOpenFile={handleOpenFile}
            onNewFile={handleNewFile}
            onOpenPath={handleOpenPath}
            onAiCommand={() => {
              useStore.getState().setScene("workspace");
              useAiEntryStore.getState().openOverlay();
            }}
            onStudyPage={() => {
              useStore.getState().setScene("workspace");
              useAiEntryStore
                .getState()
                .setInput("把这篇文档整理成一份学习页：要点、例子、自测题。");
              useAiEntryStore.getState().openOverlay();
            }}
          />
        </div>
      )}
      {scene === "grid" && (
        <div className="fixed inset-0 z-40 bg-[var(--app-surface)]">
          <GridView onOpenPath={handleOpenPath} />
        </div>
      )}
      {scene === "settings" && (
        <div className="fixed inset-0 z-50">
          <SettingsView onClose={closeSettings} />
        </div>
      )}
      {pickerOpen && templates.length > 0 && (
        <TemplatePicker
          templates={templates}
          onSelect={handleTemplateSelect}
          onBlank={handleBlankSelect}
          onClose={() => setPickerOpen(false)}
        />
      )}
      <ShortcutOverlay
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />
      <CommandConfirmCard />
      <QuickOpen
        open={quickOpenOpen}
        query={quickOpenQuery}
        onQueryChange={setQuickOpenQuery}
        onClose={handleQuickOpenClose}
        onOpenTab={handleQuickOpenTab}
        onOpenPath={handleQuickOpenPath}
        onOpenGrid={handleQuickOpenGrid}
        onOpenSettings={handleQuickOpenSettings}
        onOpenBrowserSettings={handleQuickOpenBrowserSettings}
        onOpenBrowser={handleQuickOpenBrowser}
        onOpenHistory={handleQuickOpenHistory}
      />
      {presentationSlides && (
        <Presentation
          slides={presentationSlides}
          onClose={closePresentation}
          resolveMedia={resolvePresentationMedia(activeTab?.path ?? null)}
        />
      )}
    </div>
  );
}

export default App;
