import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useStore } from "./stores/index";
import { defaultSaveName } from "./lib/pathName";
import { isMediaKind } from "./stores/index";
import { useEditorStore } from "./stores/editorStore";
import { useCaptureOverlayStore } from "./stores/captureOverlay";
import { useDocPropertyPanelStore } from "./stores/docPropertyPanel";
import { useSearchFloatStore } from "./stores/searchFloat";
import StatusBar from "./components/StatusBar";
import TooltipLayer from "./components/TooltipLayer";
import TemplatePicker from "./components/TemplatePicker";
import SettingsView from "./components/SettingsView";
import PaneTreeView from "./components/Content/PaneTreeView";
import { togglePdfToolbarPin } from "./components/Content/pdfToolbarPin";
import ReadingRail from "./components/Rail/ReadingRail";
import { FloatingPreviewList } from "./components/Preview/FloatingPreview";
import PortalView from "./components/PortalView";
import GridView from "./components/GridView";
import ShortcutOverlay from "./components/ShortcutOverlay";
import QuickOpen from "./components/QuickOpen";
import CaptureOverlay from "./components/CaptureOverlay";
import CommandOverlay from "./components/ai/CommandOverlay";
import UndoBar from "./components/ai/UndoBar";
import SnapshotPanel from "./components/ai/SnapshotPanel";
import SelectionPill from "./components/ai/SelectionPill";
import AiBubble from "./components/ai/AiBubble";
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
import { getPaneModeItems } from "./lib/dataSurfaces/store";
import { flushAllContent, flushTabContent } from "./editors/contentSync";
import { RAIL_KIND_ORDER } from "./lib/railView";
import type { RailState } from "./lib/railView";
import type { FileTypeKind } from "./lib/fileType";
import { installCropJumpProbe } from "./utils/cropJumpProbe";
import { log } from "./utils/log";
import { popOverlay, pushOverlay } from "./lib/overlayGate";
import { loadExtensionBundle } from "./lib/extensions/bundle";
import type { ExtensionBundle } from "./lib/extensions/bundle";
import { loadSurfaces } from "./lib/dataSurfaces/loader";
import { reloadSurface, setSurfaces } from "./lib/dataSurfaces/store";
import {
  applyTemplatePlaceholders,
  todayStamp,
} from "./lib/extensions/templates";
import type { Template } from "./lib/extensions/templates";
import { applyThemeTokens } from "./lib/extensions/theme-tokens";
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

/** ⌥1–8 → 八类；⌥0 → null（全部）；非数字键 → undefined。 */
function kindFromDigitCode(code: string): FileTypeKind | null | undefined {
  const m = /^Digit([0-8])$/.exec(code);
  if (!m) return undefined;
  const n = Number(m[1]);
  return n === 0 ? null : RAIL_KIND_ORDER[n - 1];
}

/** 底边热区高度，与 editor.css 的 .status-hotzone 同源（设计系统 §3 `--space-16`）。 */
const STATUS_HOTZONE_HEIGHT = 16;

function App() {
  installCropJumpProbe();
  const activeTabId = useStore((s) => s.activeTabId);
  const tabs = useStore((s) => s.tabs);
  const activeTab = activeTabId ? tabs[activeTabId] : null;
  const readingMode = useStore((s) => s.readingMode);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [quickOpenQuery, setQuickOpenQuery] = useState("");
  const settingsReturnRef = useRef<Scene>("workspace");

  // Init config loading + theme on mount
  const { setTheme, scheduleSave } = useConfig();
  useEffect(() => {
    installWidthProbe();
  }, []);
  const theme = useEditorStore((s) => s.config.theme ?? "system");
  const paneMode = useEditorStore((s) => s.config.paneMode ?? "standard");
  const scene = useStore((s) => s.scene);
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
      if (hardcoreTimer.current !== null) window.clearTimeout(hardcoreTimer.current);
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
    } catch (e) {
      if (String(e) !== "Operation cancelled") {
        log.error("App", "Failed to open file", e);
      }
    }
  }, [scheduleSave]);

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
      } catch (e) {
        log.error("App", "Failed to open recent file", e);
      }
    },
    [scheduleSave],
  );

  const handleSaveFile = useCallback(async () => {
    if (!isTauri || !activeTab) return;
    if (isMediaKind(activeTab.fileKind)) return;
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
      await invoke("save_file", {
        path: fresh.path,
        content: fresh.content,
      });
      useStore.getState().markClean();
    } catch (e) {
      log.error("App", "Failed to save file", e);
    }
  }, [activeTab?.id, activeTab?.fileKind]);

  const handleNewFile = useCallback(() => {
    if (templates.length > 0) {
      setPickerOpen(true);
      return;
    }
    useStore.getState().newTab();
  }, [templates]);

  // 启动时读一次扩展 bundle：模板供新建页选择，theme token 覆盖内置变量。
  // 加载失败静默（空 bundle → 无模板选择器、无 token 覆盖）。
  useEffect(() => {
    void loadExtensionBundle(invoke).then((bundle: ExtensionBundle) => {
      setTemplates(bundle.templates);
      applyThemeTokens(bundle.themeTokens);
    });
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

  // ── Capture Overlay — Cmd+Shift+. global shortcut ─────────────────

  useEffect(() => {
    const captureOverlayStore = useCaptureOverlayStore.getState();

    (window as unknown as Record<string, unknown>).__biaoyue_toggle_capture__ =
      () => {
        captureOverlayStore.toggle();
      };

    const capturePeriodHandler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === ".") {
        e.preventDefault();
        e.stopPropagation();
        captureOverlayStore.toggle();
      }
    };

    document.addEventListener("keydown", capturePeriodHandler, {
      capture: true,
    });

    return () => {
      document.removeEventListener("keydown", capturePeriodHandler, {
        capture: true,
      });
      delete (window as unknown as Record<string, unknown>)
        .__biaoyue_toggle_capture__;
    };
  }, []);

  // ── Auto-save (2s debounce) ──────────────────────────────────

  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!activeTab?.dirty || !activeTab?.path) return;
    if (isMediaKind(activeTab.fileKind)) return;
    const tabId = activeTab.id;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);

    autoSaveTimerRef.current = setTimeout(() => {
      if (!isTauri) return;
      // 自动保存是最容易丢字的地方：定时器到点时快照可能还停在节流窗口里。
      flushTabContent(tabId);
      const fresh = useStore.getState().tabs[tabId];
      if (!fresh?.path) return;
      invoke("save_file", { path: fresh.path, content: fresh.content })
        .then(() => useStore.getState().markClean())
        .catch((e: unknown) => log.error("App", "Auto-save failed", e));
    }, 2000);

    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [
    activeTab?.dirty,
    activeTab?.content,
    activeTab?.path,
    activeTab?.fileKind,
    activeTab?.id,
  ]);

  // ── Keyboard shortcuts ───────────────────────────────────────

  // 缩放统一入口：Cmd/Ctrl+=/-/0 由键盘（Ctrl）或原生菜单（Cmd，macOS 菜单拦截）驱动，
  // 分流到字号（markdown/文本/编辑态）或预览帧缩放（图片/HTML/PDF）。
  const handleScaleDelta = useCallback(
    (delta: number) => {
      const tab = useStore.getState().activeTabId
        ? useStore.getState().tabs[useStore.getState().activeTabId!]
        : null;

      // PDF 缩放由查看器自带控件/缩放菜单处理（T5 实测可用）；App 层不干预，
      // 避免 preview-scale 事件无人消费、或误落字号分支改动全局字号。
      if (tab?.fileKind === "pdf") return;

      const viewportPreview =
        tab?.editorMode === "preview" &&
        (tab.fileKind === "image" || tab.fileKind === "html");
      if (viewportPreview) {
        window.dispatchEvent(
          new CustomEvent("preview-scale", { detail: delta }),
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

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const meta = e.metaKey || e.ctrlKey;
      const store = useStore.getState();

      // Cmd/Ctrl+P：阻止浏览器原生打印，改为打开快速打开（页签/最近文件/命令）。
      // 已打开时再按一次关闭；输入法组合态（e.isComposing）不拦截，避免打断上屏。
      if (
        meta &&
        !e.shiftKey &&
        e.key.toLowerCase() === "p" &&
        !e.isComposing
      ) {
        e.preventDefault();
        setQuickOpenQuery("");
        setQuickOpenOpen((v) => !v);
        return;
      }

      // 快速打开打开时，其余全局快捷键让位（Esc/↑↓/Enter 由 QuickOpen 自行拦截）。
      if (quickOpenOpen) return;

      const questionKey = e.key === "?" || (e.key === "/" && e.shiftKey);
      if (questionKey && !meta && !e.altKey && !isEditableTarget(e.target)) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      if (e.altKey && !meta && !e.shiftKey) {
        if (isEditableTarget(e.target)) return;
        const kind = kindFromDigitCode(e.code);
        if (kind !== undefined) {
          e.preventDefault();
          if (store.scene === "grid") {
            store.setGridTypeFilter(kind);
          } else if (store.scene === "workspace") {
            store.setRailChip(kind ?? "all");
            store.setRailSection("category");
            if (store.railState === "collapsed") store.setRailState("hover");
          }
          return;
        }
      }

      // Cmd+Shift+\ : 打开网格概览（任意场景可用，门户里也能直接进）
      if (meta && e.shiftKey && (e.key === "\\" || e.key === "|")) {
        e.preventDefault();
        openGridOverview();
        return;
      }

      // Cmd+Shift+X: 左边栏固定隐藏 / 取消（C3 / D14）。隐藏后箭头热区收起，滑入不唤出。
      if (meta && e.shiftKey && e.key.toLowerCase() === "x") {
        // 设置场景是覆盖层：底下 rails 不可见，静默改隐藏态用户无从察觉（对抗复审 #924 越界）。
        if (store.scene === "settings") return;
        e.preventDefault();
        const es = useEditorStore.getState();
        const next = !(es.config.railPinHidden ?? false);
        es.setConfig({ railPinHidden: next });
        if (next) store.setRailState("collapsed");
        void saveAppConfig();
        return;
      }

      // 门户/网格是覆盖层：底下的编辑器不可见，快捷键作用上去用户看不见后果
      // （⌘W 关掉隐藏页签、⌘B 改隐藏文档……）。这里只放行不触碰隐藏状态的键。
      if (store.scene !== "workspace") {
        if (!meta) return;
        const k = e.key.toLowerCase();
        if (!["o", "n", ",", "p", "k", "a"].includes(k)) return;
      }

      // Cmd+O: Open file
      if (meta && e.key === "o") {
        e.preventDefault();
        handleOpenFile();
      }

      // Cmd+S: Save
      if (meta && e.key === "s") {
        e.preventDefault();
        handleSaveFile();
      }

      // Cmd+N: New file
      if (meta && e.key === "n") {
        e.preventDefault();
        handleNewFile();
      }

      // Cmd+T: New tab in the focused pane
      if (meta && !e.shiftKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        store.newTab();
      }

      // Cmd+W: Close active tab
      if (meta && e.key === "w" && activeTabId) {
        e.preventDefault();
        store.closeTab(activeTabId);
      }

      // 固定隐藏是 collapsed 的强化态：其它可见性快捷键先取消隐藏，
      // 再按「视 hidden = collapsed」走既有语义。
      const revealIfHidden = (): boolean => {
        const es = useEditorStore.getState();
        if (es.config.railPinHidden ?? false) {
          es.setConfig({ railPinHidden: false });
          void saveAppConfig();
          return true;
        }
        return false;
      };

      // Cmd+Alt+\ : 固定 / 取消固定左边栏（layout-portal 6.1 / D4）。
      // 钉住 ↔ 悬停；折叠态先展开为钉住。必须排在 ⌘\ 之前（同键，先判 alt）。
      if (meta && e.altKey && e.key === "\\") {
        e.preventDefault();
        const base = revealIfHidden() ? "collapsed" : store.railState;
        store.setRailState(base === "pinned" ? "hover" : "pinned");
        return;
      }

      // Cmd+\ : 统一切换左边栏可见性——折叠态切到钉住，钉住 / 悬停切到折叠。
      // 不再在折叠态兼作沉浸阅读（沉浸阅读由 ⌘⇧F 专责）。
      if (meta && e.key === "\\") {
        e.preventDefault();
        const base = revealIfHidden() ? "collapsed" : store.railState;
        store.setRailState(base === "collapsed" ? "pinned" : "collapsed");
        return;
      }

      // Cmd+Shift+T : Toggle chrome visibility inside immersive mode — A-5
      // 沉浸态保留旧语义；非沉浸态让位给 AI 翻译（layout-portal 15.1 裁定）。
      if (
        meta &&
        e.shiftKey &&
        e.key.toLowerCase() === "t" &&
        store.readingMode
      ) {
        e.preventDefault();
        store.setImmersiveChromeVisible(!store.immersiveChromeVisible);
      }

      if (
        meta &&
        e.shiftKey &&
        e.key.toLowerCase() === "t" &&
        !store.readingMode
      ) {
        e.preventDefault();
        store.setScene("workspace");
        const ai = useAiEntryStore.getState();
        ai.setInput("翻译选中的内容");
        ai.openOverlay();
      }

      // Cmd+Shift+U: hardcore 档临时显现 chrome（G-9）。readingMode 优先：
      // 沉浸态不接管，仍走 ⌘⇧T 的沉浸显隐语义。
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

      // Cmd+Shift+E: 生成学习页（layout-portal 15.1）
      if (meta && e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        store.setScene("workspace");
        const ai = useAiEntryStore.getState();
        ai.setInput("把这篇文档整理成一份学习页：要点、例子、自测题。");
        ai.openOverlay();
      }

      // Cmd+Shift+S: collapse panes back to a single root leaf
      if (meta && e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        store.collapsePanes();
      }

      // Cmd+Shift+H: split the focused pane right
      if (meta && e.shiftKey && e.key.toLowerCase() === "h") {
        e.preventDefault();
        store.splitPane("row");
      }

      // Cmd+Shift+V: 悬浮预览总开关（layout-portal 8.1）。
      // 旧「向下分屏」的 ⌘⇧V 已移除——它与 ⌘⌥↓ 语义重复，让位给预览开关。
      if (meta && e.shiftKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        store.togglePreviewEnabled();
      }

      // Cmd+Shift+Y: 属性面板显隐（doc-property-panel / P-2）。
      // 只切显示状态，不改文档内容；隐藏时面板位置显示恢复提示。
      if (meta && e.shiftKey && e.key.toLowerCase() === "y") {
        e.preventDefault();
        useDocPropertyPanelStore.getState().toggleHidden();
      }

      // Cmd/Ctrl+F：自研搜索浮窗（#981 / S-1）。CM6 内置 searchKeymap 已移除，
      // 全局接管开关；仅工作区生效（设置 / 门户 / 网格没有编辑器窗格）。
      if (
        meta &&
        !e.shiftKey &&
        e.key.toLowerCase() === "f" &&
        !e.isComposing &&
        store.scene === "workspace"
      ) {
        e.preventDefault();
        useSearchFloatStore.getState().toggle(store.focusedPaneId || "main");
        return;
      }

      // Cmd+Shift+F: 沉浸阅读开关（layout-portal 15.1）
      if (meta && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        store.setReadingMode(!store.readingMode);
      }

      // Cmd+Shift+P: 收藏当前文件（layout-portal 15.1）
      if (meta && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        const tab = store.activeTabId ? store.tabs[store.activeTabId] : null;
        if (tab?.path) store.togglePinnedPath(tab.path);
      }

      // Cmd+Shift+D 的 ⌘⇧D 分支已移到下方 document capture 阶段（见 captureHandler）：
      // PDF 视图是 shadow DOM，内部控件可能消费按键，window 冒泡阶段收不到。

      // Cmd+Alt+Right / Cmd+Alt+Down: split the focused pane (layout-portal 3.1)
      if (meta && e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        store.splitPane("row");
      }
      if (meta && e.altKey && e.key === "ArrowDown") {
        e.preventDefault();
        store.splitPane("col");
      }

      // Cmd+Shift+Enter: fullscreen the focused pane
      if (meta && e.shiftKey && e.key === "Enter") {
        e.preventDefault();
        store.toggleFullscreenPane();
      }

      // Cmd+Shift+M: Toggle editor mode
      if (meta && e.shiftKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        const current = activeTab?.editorMode || "preview";
        const next =
          current === "preview"
            ? "edit"
            : current === "edit"
              ? "source"
              : "preview";
        store.setEditorMode(next);
      }

      // Cmd+Z / Cmd+Shift+Z：焦点不在编辑器时把撤销/重做转给活动编辑器
      if (meta && !e.altKey && e.key.toLowerCase() === "z") {
        const inEditor =
          e.target instanceof Element && e.target.closest(".cm-editor");
        if (
          !inEditor &&
          !isEditableTarget(e.target) &&
          activeTab?.editorMode !== "preview"
        ) {
          // 目标必须是**当前聚焦格**的编辑器。`getActiveEditorView()` 返回最后
          // 一次 CM6 聚焦的面板；分屏下点另一格的页头（focusPane 只更新
          // focusedPaneId，不碰 CM6 焦点）后，撤销会落到上一格的文档上（#915）。
          const view =
            getEditorView(store.focusedPaneId) ?? getActiveEditorView();
          if (view) {
            e.preventDefault();
            if (e.shiftKey) redoOnce(view);
            else undoOnce(view);
            view.focus();
          }
        }
      }

      // Cmd+B: Bold
      if (meta && e.key === "b") {
        e.preventDefault();
        const view = getActiveEditorView();
        if (view && activeTab?.editorMode !== "preview") {
          toggleBold(view);
        }
      }

      // Cmd/Ctrl+= / - / 0：markdown/文本/编辑态走字号，图片/HTML/PDF 预览走帧缩放
      if (meta && (e.key === "=" || e.key === "-" || e.key === "0")) {
        e.preventDefault();
        const delta = e.key === "0" ? 0 : e.key === "=" ? 1 : -1;
        handleScaleDelta(delta);
      }

      // Cmd+,: 打开设置场景
      if (meta && e.key === ",") {
        e.preventDefault();
        openSettings();
        return;
      }

      if (meta && e.key.toLowerCase() === "k") {
        e.preventDefault();
        useAiEntryStore.getState().toggleOverlay();
      }

      // Cmd+Shift+A: 切换 AI 小窗 ⇄ 停靠窗格
      if (meta && e.shiftKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        useAiEntryStore.getState().toggleForm();
      }

      // Escape: 待确认改动 → 取消；否则按形态关闭 AI；再否则退回全屏/阅读态
      if (e.key === "Escape") {
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        const ai = useAiEntryStore.getState();
        if (ai.pendingConfirm) {
          ai.cancelPendingSubmit();
        } else if (ai.form === "docked") {
          ai.undock();
          ai.closeBubble();
        } else if (ai.bubbleOpen) {
          ai.closeBubble();
        } else if (hardcoreRevealedRef.current) {
          hideHardcore();
        } else if (store.fullscreenPaneId) {
          store.toggleFullscreenPane();
        } else if (readingMode) {
          store.setReadingMode(false);
        }
      }
    };

    window.addEventListener("keydown", handler);

    // Capture-phase listener for Cmd+I (macOS WKWebView intercepts it)
    const captureHandler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "i") {
        e.preventDefault();
        e.stopPropagation();
        const view = getActiveEditorView();
        if (view) toggleItalic(view);
      }
      // Cmd+Shift+D: PDF 按钮栏固定显示 / 隐藏（仅活动 PDF 视图，视图级状态）。
      // 与 Cmd+I 同阶段：PDF 视图是 shadow DOM，内部控件可能消费按键。
      if (
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === "d" &&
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
    },
    [runMagicLayout, scheduleSave],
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

  // Persist pane layout whenever the tree or focus changes (debounced)
  const paneRoot = useStore((s) => s.paneRoot);
  const focusedPaneId = useStore((s) => s.focusedPaneId);
  useEffect(() => {
    scheduleSave();
  }, [paneRoot, focusedPaneId, scheduleSave]);

  // Persist scroll positions after each update (A-9; switch/close flushes via saveAppConfig)
  const scrollPositions = useStore((s) => s.scrollPositions);
  const embedScrollPositions = useStore((s) => s.embedScrollPositions);
  useEffect(() => {
    scheduleSave();
  }, [scrollPositions, embedScrollPositions, scheduleSave]);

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
      ) : paneMode === "hardcore" && !hardcoreRevealed && !readingMode ? null : (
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
      <SelectionPill />
      <CommandOverlay />
      <UndoBar />
      <SnapshotPanel />
      <AiBubble />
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
      <QuickOpen
        open={quickOpenOpen}
        query={quickOpenQuery}
        onQueryChange={setQuickOpenQuery}
        onClose={handleQuickOpenClose}
        onOpenTab={handleQuickOpenTab}
        onOpenPath={handleQuickOpenPath}
        onOpenGrid={handleQuickOpenGrid}
        onOpenSettings={handleQuickOpenSettings}
      />
    </div>
  );
}

export default App;
