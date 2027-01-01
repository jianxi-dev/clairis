import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { log } from "../../utils/log";
import {
  excalidrawErrorMessage,
  registerExcalidrawSave,
  unregisterExcalidrawSave,
} from "./excalidrawSaveBridge";
import {
  registerExcalidrawLibraryImport,
  unregisterExcalidrawLibraryImport,
} from "./excalidrawLibraryBridge";
import { mergeExcalidrawSavedScene } from "./excalidrawMerge";
import {
  loadExcalidraw,
  registerSystemFontFamilies,
  type ExcalidrawElementData,
  type ExcalidrawModule,
} from "./excalidrawInitialData";
import Icon from "../Icon";
import type { IconName } from "../../ui/icons";
import { useStore } from "../../stores/index";
import { useEditorStore } from "../../stores/editorStore";
import {
  exportExcalidrawImage,
  type ExcalidrawImageFormat,
} from "./excalidrawExport";
import { preferredExcalidrawLang } from "../../lib/excalidrawLocale";
import { defaultSaveNameFor } from "../../lib/pathName";
import {
  applyViewBackgroundColor,
  resolveCanvasBackgroundColor,
  resolveEngineTheme,
  type ExcalidrawAppTheme,
} from "../../lib/excalidrawTheme";
import {
  nextExcalidrawZoom,
  readExcalidrawZoom,
  readPreviewScaleDetail,
  previewScaleMatchesPane,
} from "./excalidrawZoom";

/** 字节 → base64（浏览器安全实现，避免依赖 Node Buffer）。 */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** 素材库「浏览素材库」允许打开的官方域名（1.6 / D6）。 */
const LIBRARY_BROWSE_HOSTS = new Set([
  "plus.excalidraw.com",
  "excalidraw.com",
  "libraries.excalidraw.com",
]);

/** 校验素材库浏览链接：仅 https 且 host 在允许名单内。 */
function isAllowedLibraryBrowseUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && LIBRARY_BROWSE_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

/** 路径是否为图片容器（`.excalidraw.svg` / `.excalidraw.png`），返回格式或 null。 */
function excalidrawImageFormatOf(
  filePath: string,
): ExcalidrawImageFormat | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".excalidraw.svg")) return "svg";
  if (lower.endsWith(".excalidraw.png")) return "png";
  return null;
}

type ExcalidrawTheme = ExcalidrawAppTheme;

interface ExcalidrawImperativeAPI {
  getSceneElements: () => readonly ExcalidrawElementData[];
  getAppState: () => Record<string, unknown>;
  getFiles: () => Record<string, unknown>;
  scrollToContent: (
    target: readonly unknown[],
    opts?: { fitToContent?: boolean; animate?: boolean },
  ) => void;
  updateScene: (scene: { appState?: Record<string, unknown> }) => void;
  /** 官方库导入通路（1.7 / D7b）：接受库 Blob，merge 进当前编辑器素材库。 */
  updateLibrary: (opts: {
    libraryItems: Blob;
    merge?: boolean;
    defaultStatus?: "published" | "unpublished";
    openLibraryMenu?: boolean;
  }) => Promise<unknown>;
}

const IS_DARWIN =
  typeof navigator !== "undefined" &&
  /Mac|iPod|iPhone|iPad/.test(navigator.platform);

/** 官方 `CTRL_OR_CMD` 在 mac 上是 `metaKey`，mac 下 Ctrl+Z / Ctrl+Shift+Z 不触发。
 *  把 Ctrl 变体合成为官方认识的 meta 变体派发到画布容器，复用官方 keyTest。 */
function forwardCtrlHistoryAsMeta(
  container: HTMLElement,
  event: KeyboardEvent,
) {
  container.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: event.key,
      code: event.code,
      ctrlKey: false,
      metaKey: true,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      bubbles: true,
      cancelable: true,
    }),
  );
}

function isCtrlHistoryKey(event: KeyboardEvent): boolean {
  return (
    IS_DARWIN &&
    event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    event.key.toLowerCase() === "z"
  );
}

/** 深拷贝纯 JSON 值（官方 restore 会就地改写 initialData，merge 底必须是快照）。 */
function clonePlain<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 场景元素指纹：选中 / 平移等 appState 变化不改变元素，不记脏。 */
function sceneFingerprint(elements: unknown): string {
  if (!Array.isArray(elements)) return "";
  return elements
    .map((raw) => {
      const el = (raw ?? {}) as Record<string, unknown>;
      return `${String(el.id ?? "")}:${String(el.version ?? "")}:${String(el.versionNonce ?? "")}:${el.isDeleted ? "1" : "0"}`;
    })
    .join("|");
}

type EditorModule = ExcalidrawModule;

/** 有界等待官方 API 就绪（挂载早期 apiRef 为 null）。 */
function waitForApi(
  ref: React.MutableRefObject<ExcalidrawImperativeAPI | null>,
  timeoutMs: number,
): Promise<ExcalidrawImperativeAPI | null> {
  const start = Date.now();
  return new Promise((resolve) => {
    const tick = () => {
      const api = ref.current;
      if (api) {
        resolve(api);
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        resolve(null);
        return;
      }
      setTimeout(tick, 50);
    };
    tick();
  });
}

export interface ExcalidrawEditorProps {
  tabId: string;
  filePath: string;
  initialData: unknown;
  theme: ExcalidrawTheme;
  baseSha256: string;
  /** 容器格式（excalidraw / excalidraw-md / excalidraw-svg / excalidraw-png）。 */
  format: string;
  onExit: () => void;
  onSaved: (sha256: string) => void;
}

/** 编辑态官方主菜单顶部三项（excalidraw-editor-6 1.2 / D2）。
 *  图标在既有 IconName 内定稿：取消 = close（X），保存 = save 语义用 export 形
 *  （既有无 save 键，export 为「落盘 / 导出」最接近者），退出编辑 = undo（回退
 *  到预览）。order 0/1/2 固定菜单顶部顺序。 */
const EDIT_MENU_ICONS = {
  cancel: "close",
  save: "export",
  exit: "undo",
} as const satisfies Record<string, IconName>;

function ExcalidrawCanvas({
  initialData,
  theme,
  canvasBackground,
  saving,
  onCancel,
  onSave,
  onExit,
  onStatus,
  onApi,
  onDirty,
  onCleanBaseline,
}: {
  initialData: unknown;
  theme: ExcalidrawTheme;
  canvasBackground: string;
  saving: boolean;
  onCancel: () => void;
  onSave: () => void;
  onExit: () => void;
  onStatus: (status: "loading" | "ready" | "error", message?: string) => void;
  onApi: (api: ExcalidrawImperativeAPI | null) => void;
  onDirty: () => void;
  onCleanBaseline: (fn: () => void) => void;
}) {
  const themedInitialData = useMemo(
    () => applyViewBackgroundColor(initialData, canvasBackground),
    [initialData, canvasBackground],
  );
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<Root | null>(null);
  const onChangeRef = useRef(onDirty);
  onChangeRef.current = onDirty;
  // 菜单回调走 ref：官方 <Excalidraw> 只在挂载时读一次，回调变化通过 ref 同步，
  // 避免把回调放进挂载 effect 依赖导致引擎反复卸载重建。
  const menuActionsRef = useRef({ onCancel, onSave, onExit });
  menuActionsRef.current = { onCancel, onSave, onExit };
  // saving 需驱动菜单项禁用 / 文案，但同样不能进挂载 effect 依赖：用 ref + 强制
  // 重渲染，由独立 effect 同步（见下方 savingSyncEffect）。
  const savingUiRef = useRef(saving);
  const renderEditorRef = useRef<() => void>(() => {});
  const [, forceMenuRender] = useState(0);
  const baselineRef = useRef<string | null>(null);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  // 只记录用户真实交互之后的元素变化：Excalidraw 挂载/restore 会规范化元素并触发
  // 若干次 onChange，不能用它们把刚进编辑态误标 dirty（否则未改即脏）。
  const interactedRef = useRef(false);
  // 1.3 / D2：进入编辑的「按内容适配居中」只跑一次。官方 restore 阶段已用
  // `scrollToContent: true` 按内容中心覆盖 scroll（见 excalidrawInitialData），
  // 但那是用构造期的 window 尺寸算的；真正决定 zoom 的 fit 必须等容器布局
  // 完成、官方 `state.width/height` 已等于容器尺寸后再跑（见下方 fit 调度）。
  const didInitialFitRef = useRef(false);
  const fitTimerRef = useRef(0);
  const fitRetryCountRef = useRef(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    onStatus("loading");
    const onInteract = (ev: Event) => {
      const target = ev.target as Node | null;
      if (target && host.contains(target)) interactedRef.current = true;
    };
    window.addEventListener("pointerdown", onInteract, true);
    window.addEventListener("keydown", onInteract, true);

    // macOS 补 Ctrl 变体：官方引擎只认 metaKey，Ctrl+Z 落不到官方 keyTest。
    // 在捕获阶段把 Ctrl 变体合成为 meta 变体派发给画布容器，让官方按既有
    // 撤销/重做动作处理；非 mac（官方 CTRL_OR_CMD 即 ctrlKey）不转发。
    const onCtrlHistory = (event: KeyboardEvent) => {
      if (!IS_DARWIN) return;
      if (!isCtrlHistoryKey(event)) return;
      const container = host.querySelector<HTMLElement>(
        ".excalidraw.excalidraw-container",
      );
      if (!container) return;
      event.preventDefault();
      forwardCtrlHistoryAsMeta(container, event);
    };
    window.addEventListener("keydown", onCtrlHistory, true);

    // 素材库「浏览素材库」：官方 `<a target="_excalidraw_libraries">` 在 WKWebView
    // 无命名窗口处理器 → 点击无响应。捕获阶段拦下，校验 https + 官方域名后经
    // 既有 newBrowserTab 在应用内浏览器页签打开（1.6 / D6）。非白名单链接不拦截。
    const onLibraryBrowse = (event: Event) => {
      const anchor = (event.target as Element | null)?.closest?.(
        ".library-menu-browse-button",
      );
      if (!(anchor instanceof HTMLAnchorElement)) return;
      // 一律阻止默认 target=_excalidraw_libraries 新窗口行为；仅白名单 https 链接转应用内浏览器页签。
      event.preventDefault();
      event.stopPropagation();
      const raw = anchor.href;
      if (!isAllowedLibraryBrowseUrl(raw)) return;
      useStore.getState().newBrowserTab(raw);
    };
    host.addEventListener("click", onLibraryBrowse, true);

    // ⌘+ / ⌘- / ⌘0：App 层 preview-scale 事件 → 官方引擎 zoom（1.10 / D10）。
    // 分屏隔离：带 paneId 时只由该窗格的编辑器消费。
    const onScale = (event: Event) => {
      if (!previewScaleMatchesPane(event, hostRef.current)) return;
      const { delta } = readPreviewScaleDetail(event);
      const api = apiRef.current;
      if (delta === undefined || !Number.isFinite(delta) || !api) return;
      const current = readExcalidrawZoom(api.getAppState());
      api.updateScene({
        appState: { zoom: { value: nextExcalidrawZoom(current, delta) } },
      });
    };
    window.addEventListener("preview-scale", onScale);

    loadExcalidraw()
      .then(({ Excalidraw, MainMenu }) => {
        if (cancelled) return;
        // 1.9 / A-9.2：先把本机已安装字体注入官方注册表，再挂载编辑器，
        // 字体选择器才能列出本地字族。枚举失败时静默降级（内置字族仍可用）。
        registerSystemFontFamilies(invoke).catch(() => {});
        const root = createRoot(host);
        rootRef.current = root;
        const renderEditor = () => {
          // 编辑态官方主菜单（1.2 / D2）：自定义 <MainMenu> 作为 children 覆盖
          // 官方 fallback，顶部前三项「取消」「保存」「退出编辑」（各带图标），
          // 其后组合官方默认项。saving 时保存项禁用 + 文案「保存中…」。
          const actions = menuActionsRef.current;
          const mainMenu = MainMenu ? (
            <MainMenu>
              <MainMenu.Item
                icon={<Icon name={EDIT_MENU_ICONS.cancel} size={18} />}
                order={0}
                onSelect={actions.onCancel}
              >
                取消
              </MainMenu.Item>
              <MainMenu.Item
                icon={<Icon name={EDIT_MENU_ICONS.save} size={18} />}
                order={1}
                disabled={savingUiRef.current}
                onSelect={actions.onSave}
              >
                {savingUiRef.current ? "保存中…" : "保存"}
              </MainMenu.Item>
              <MainMenu.Item
                icon={<Icon name={EDIT_MENU_ICONS.exit} size={18} />}
                order={2}
                onSelect={actions.onExit}
              >
                退出编辑
              </MainMenu.Item>
              <MainMenu.DefaultItems.LoadScene />
              <MainMenu.DefaultItems.SaveToActiveFile />
              <MainMenu.DefaultItems.SaveAsImage />
              <MainMenu.DefaultItems.SearchMenu />
              <MainMenu.DefaultItems.Help />
              <MainMenu.DefaultItems.ClearCanvas />
              <MainMenu.Separator />
              <MainMenu.Group title="Excalidraw links">
                <MainMenu.DefaultItems.Socials />
              </MainMenu.Group>
              <MainMenu.Separator />
              <MainMenu.DefaultItems.ToggleTheme />
              <MainMenu.DefaultItems.ChangeCanvasBackground />
            </MainMenu>
          ) : null;
          root.render(
            <Excalidraw
              initialData={themedInitialData as never}
              theme={resolveEngineTheme(theme)}
              langCode={preferredExcalidrawLang(
                useEditorStore.getState().config,
              )}
              UIOptions={
                {
                  canvasActions: {
                    loadScene: false,
                    saveToActiveFile: false,
                    // `false` 隐藏官方「保存到...」菜单项：应用自带保存 / ⌘S，
                    // 官方 save-to-disk 与主机文件模型冲突（1.6 / D6）。
                    export: false,
                  },
                } as never
              }
              excalidrawAPI={(api) => {
                if (rootRef.current !== root) return;
                const imperative = api as ExcalidrawImperativeAPI;
                apiRef.current = imperative;
                onApi(imperative);
                baselineRef.current = sceneFingerprint(
                  imperative.getSceneElements(),
                );
                // 1.2 / D2：restore 只覆盖 scroll 不重算 zoom，故就绪后再按内容适配。
                // 1.3 / D2：fit 必须等官方 `state.width/height` 已等于容器尺寸——
                // 回调在构造期触发，那时官方 state 仍是 `window.innerWidth/innerHeight`
                // （构造函数初值），`updateDOMRect`（量容器）在 componentDidMount 才跑，
                // ResizeObserver 更晚。用 rAF 跑 fit 时尺寸常未就绪：zoom 按 window
                // 高夹到 1、scroll 按 window 尺寸算，内容偏左上角。轮询到官方 size
                // 与容器实测尺寸一致后再 fit，与直接进编辑同口径。
                const runFit = () => {
                  if (didInitialFitRef.current) return;
                  const state = imperative.getAppState();
                  const width = Number(state.width);
                  const height = Number(state.height);
                  const hostWidth = host.clientWidth;
                  const hostHeight = host.clientHeight;
                  const sized =
                    Number.isFinite(width) &&
                    Number.isFinite(height) &&
                    width > 0 &&
                    height > 0 &&
                    hostWidth > 0 &&
                    hostHeight > 0 &&
                    Math.abs(width - hostWidth) <= 1 &&
                    Math.abs(height - hostHeight) <= 1;
                  if (!sized) {
                    fitRetryCountRef.current += 1;
                    if (fitRetryCountRef.current <= 120) {
                      fitTimerRef.current = window.setTimeout(runFit, 16);
                    }
                    return;
                  }
                  didInitialFitRef.current = true;
                  imperative.scrollToContent(imperative.getSceneElements(), {
                    fitToContent: true,
                    animate: false,
                  });
                };
                runFit();
              }}
              onChange={(elements) => {
                const next = sceneFingerprint(elements);
                if (baselineRef.current === null) {
                  baselineRef.current = next;
                  return;
                }
                if (interactedRef.current && next !== baselineRef.current) {
                  onChangeRef.current();
                }
              }}
            >
              {mainMenu}
            </Excalidraw>,
          );
        };
        renderEditorRef.current = renderEditor;
        renderEditor();
        onStatus("ready");
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        log.warn("ExcalidrawEditor", "加载编辑引擎失败", e);
        onStatus("error", excalidrawErrorMessage(e, "无法加载编辑引擎"));
      });

    return () => {
      cancelled = true;
      window.removeEventListener("pointerdown", onInteract, true);
      window.removeEventListener("keydown", onInteract, true);
      window.removeEventListener("keydown", onCtrlHistory, true);
      window.removeEventListener("preview-scale", onScale);
      host.removeEventListener("click", onLibraryBrowse, true);
      window.clearTimeout(fitTimerRef.current);
      apiRef.current = null;
      onApi(null);
    };
  }, [themedInitialData, theme, onStatus, onApi]);

  // saving 变化：同步到菜单 ref 并触发一次重渲染（不重建官方引擎）。
  useEffect(() => {
    savingUiRef.current = saving;
    renderEditorRef.current();
    forceMenuRender((n) => n + 1);
  }, [saving]);

  // 保存成功后把脏基线推进到当前元素：官方 onChange 在保存触发的重渲染里
  // 仍会比对「进编辑态时的快照」，不推进会把已保存的画布再次标脏（1.4 / D5）。
  useEffect(() => {
    onCleanBaseline(() => {
      const api = apiRef.current;
      if (!api) return;
      baselineRef.current = sceneFingerprint(api.getSceneElements());
    });
  }, [onCleanBaseline]);

  useEffect(() => {
    return () => {
      // 父组件卸载时同步 unmount 会落进 React 正在渲染的窗口（并发/重入警告）；
      // 推迟到微任务再卸，保证离开编辑态回只读预览时无警告、无残留节点。
      const root = rootRef.current;
      rootRef.current = null;
      if (root) queueMicrotask(() => root.unmount());
    };
  }, []);

  return (
    <div
      className="excalidraw-editor-canvas"
      data-testid="excalidraw-editor-canvas"
      ref={hostRef}
    />
  );
}

export default function ExcalidrawEditor({
  tabId,
  filePath,
  initialData,
  theme,
  baseSha256,
  format,
  onExit,
  onSaved,
}: ExcalidrawEditorProps) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [alert, setAlert] = useState<string | null>(null);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const savingRef = useRef(false);
  // 保存成功后 Rust 返回的新磁盘 sha256：作为下一次保存的冲突校验基线（1.4 / D5）。
  const baseShaRef = useRef(baseSha256);
  // 保存 merge 的原始场景底（深拷贝快照，官方 restore 不改到它）。惰性只克隆一次，
  // 避免编辑态每次重渲染都对大画布重复 JSON.parse/stringify。
  const [originalScene] = useState<unknown>(() => clonePlain(initialData));

  const [handleStatus] = useState(
    () => (next: "loading" | "ready" | "error", message?: string) => {
      setStatus(next);
      setError(message ?? null);
    },
  );

  const [handleApi] = useState(() => (api: ExcalidrawImperativeAPI | null) => {
    apiRef.current = api;
  });

  const [handleDirty] = useState(() => () => {
    setDirty(true);
    useStore.getState().setTabDirty?.(tabId, true);
  });

  // 1.7 / D7a：脏时把当前场景序列化进 store 草稿，切页签 / 浏览器页签激活卸载
  // 编辑宿主后切回可恢复未保存内容（否则重新进编辑会从磁盘重载，丢失改动）。
  const storeDraft = useCallback(async () => {
    const api = apiRef.current;
    if (!api) return;
    try {
      const mod = await loadExcalidraw();
      const serialized = mod.serializeAsJSON(
        api.getSceneElements(),
        api.getAppState(),
        api.getFiles(),
        "local",
      );
      useStore.getState().setExcalidrawDraft(tabId, {
        content: serialized,
        baseSha256: baseShaRef.current,
        format,
      });
    } catch {
      // 草稿失败不阻塞编辑（仅影响切回恢复）。
    }
  }, [tabId, format]);

  const [handleDirtyWithDraft] = useState(() => () => {
    handleDirty();
    void storeDraft();
  });

  const cleanBaselineRef = useRef<() => void>(() => {});
  const [handleCleanBaseline] = useState(() => () => {
    cleanBaselineRef.current();
  });

  const save = useCallback(async () => {
    const api = apiRef.current;
    if (!api || savingRef.current) return;
    const mod = await loadExcalidraw();
    const elements = api.getSceneElements();
    const appState = api.getAppState();
    const files = api.getFiles();
    const serialized = mod.serializeAsJSON(elements, appState, files, "local");
    // 原始 JSON 合并：保留原 source / 未知顶层字段，序列化的 elements / appState /
    // files / type / version 胜出（excalidraw-editor 1.3 / A-3.1）。
    const content = mergeExcalidrawSavedScene(originalScene, serialized);
    // 图片容器（`.excalidraw.svg` / `.excalidraw.png`）：走官方导出重绘整图并内嵌
    // scene（2.2 / D4）；原生 / Markdown 容器仍传场景 JSON 由 Rust 重嵌。
    const imageFormat = excalidrawImageFormatOf(filePath);
    const isImage = imageFormat !== null;
    const payload = isImage
      ? bytesToBase64(
          await exportExcalidrawImage(imageFormat, {
            elements,
            appState,
            files,
          }),
        )
      : content;
    savingRef.current = true;
    setSaving(true);
    setAlert(null);
    try {
      // 未落盘新建白板（filePath 为空）：走另存为落盘 `.excalidraw`，回写路径与标题。
      if (filePath === "") {
        const tab = useStore.getState().tabs[tabId];
        const saved = await invoke<{ path: string }>("save_as_file", {
          content: payload,
          defaultName: defaultSaveNameFor(tab?.title ?? "", "excalidraw"),
          defaultDir: useEditorStore.getState().config.defaultSavePath ?? null,
        });
        if (saved?.path) {
          useStore.getState().setTabPath(tabId, saved.path);
          useStore.getState().markClean();
        }
        // 另存为落盘后磁盘 sha 才是冲突校验基线：save_as_file 不返回 sha，
        // 回读新路径取 baseSha256（否则再次 ⌘S 用空基线必被 Rust 拒收）。
        let sha = "";
        try {
          const source = await invoke<{ baseSha256: string }>(
            "read_excalidraw_source",
            { path: saved?.path ?? "" },
          );
          sha = source.baseSha256;
        } catch {
          // 回读失败不阻塞保存（磁盘已写）；基线留空，下次保存按既有冲突态处理。
        }
        baseShaRef.current = sha;
        handleCleanBaseline();
        setDirty(false);
        useStore.getState().setTabDirty?.(tabId, false);
        useStore.getState().setExcalidrawDraft(tabId, null);
        onSaved(sha);
        return;
      }
      const result = await invoke<{ sha256: string; bytes: number }>(
        "save_excalidraw_document",
        {
          path: filePath,
          content: payload,
          baseSha256: baseShaRef.current,
          format: isImage ? imageFormat : undefined,
        },
      );
      baseShaRef.current = result.sha256;
      handleCleanBaseline();
      setDirty(false);
      useStore.getState().setTabDirty?.(tabId, false);
      // 保存成功清草稿（1.7 / D7a）：磁盘已是新内容，切回无需恢复。
      useStore.getState().setExcalidrawDraft(tabId, null);
      onSaved(result.sha256);
    } catch (e: unknown) {
      // 另存为取消（Rust AppError::Cancelled 序列化为 "Cancelled"）：保持编辑态、不弹错误。
      if (excalidrawErrorMessage(e, "") === "Cancelled") return;
      log.warn("ExcalidrawEditor", "保存 excalidraw 失败", e);
      setAlert(excalidrawErrorMessage(e, "保存失败，请重试"));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [filePath, onSaved, tabId, originalScene, handleCleanBaseline]);

  // 进入编辑态即把页签带回干净基线（restore 规范化不算改动）；卸载时清干净，
  // 避免取消 / 退出 / 强制关闭后残留脏标志。
  useEffect(() => {
    useStore.getState().setTabDirty?.(tabId, false);
    return () => {
      useStore.getState().setTabDirty?.(tabId, false);
    };
  }, [tabId]);

  useEffect(() => {
    registerExcalidrawSave(tabId, save);
    return () => {
      unregisterExcalidrawSave(tabId);
    };
  }, [tabId, save]);

  // 1.7 / D7b：把库 URL 导入当前编辑器。官方 `updateLibrary` 接受 Blob 作
  // source（与官方 `useHandleLibrary` 同路径）；fetch 失败给可读错误。
  const importLibrary = useCallback(async (libraryUrl: string) => {
    // 挂载早期 API 可能未就绪（Canvas 异步挂载）：有界等待，避免导入请求
    // 在 apiRef 为 null 时被静默丢弃。
    const api = await waitForApi(apiRef, 2000);
    if (!api) return;
    setAlert(null);
    try {
      const res = await fetch(libraryUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      await api.updateLibrary({
        libraryItems: blob,
        merge: true,
        defaultStatus: "published",
        openLibraryMenu: true,
      });
    } catch (e: unknown) {
      log.warn("ExcalidrawEditor", "导入素材库失败", e);
      setAlert(excalidrawErrorMessage(e, "无法导入素材库，请重试"));
    }
  }, []);

  useEffect(() => {
    registerExcalidrawLibraryImport(tabId, importLibrary);
    return () => {
      unregisterExcalidrawLibraryImport(tabId);
    };
  }, [tabId, importLibrary]);

  // 1.7 / D7b：无编辑中编辑器时到达的 addLibrary 先存 store，进入编辑态后在此消费。
  // 用 ref 记已消费的 URL：StrictMode 双挂载会让 effect 同帧跑两次，读到同一份
  // pending 闭包 → 重复导入（库条目翻倍）。
  const consumedPendingRef = useRef<string | null>(null);
  const pendingLibraryImport = useStore((s) => s.pendingLibraryImport);
  useEffect(() => {
    if (!pendingLibraryImport) return;
    if (consumedPendingRef.current === pendingLibraryImport.libraryUrl) return;
    consumedPendingRef.current = pendingLibraryImport.libraryUrl;
    useStore.getState().setPendingLibraryImport(null);
    void importLibrary(pendingLibraryImport.libraryUrl);
  }, [pendingLibraryImport, importLibrary]);

  const canvasBackground = resolveCanvasBackgroundColor();

  return (
    <div
      className="excalidraw-editor-host"
      data-testid="excalidraw-editor-host"
      data-status={status}
      data-dirty={dirty ? "true" : "false"}
      data-theme={theme}
      data-canvas-bg={canvasBackground}
    >
      {alert ? (
        <div
          className="excalidraw-editor-alert"
          data-testid="excalidraw-editor-alert"
          role="alert"
        >
          {alert}
        </div>
      ) : null}
      {status === "loading" || status === "error" ? (
        <div className="excalidraw-editor-status" role="alert">
          {status === "loading"
            ? "正在加载编辑引擎…"
            : (error ?? "无法加载编辑引擎")}
        </div>
      ) : null}
      <ExcalidrawCanvas
        initialData={initialData}
        theme={theme}
        canvasBackground={canvasBackground}
        saving={saving}
        onCancel={onExit}
        onSave={() => void save()}
        onExit={onExit}
        onStatus={handleStatus}
        onApi={handleApi}
        onDirty={handleDirtyWithDraft}
        onCleanBaseline={(fn) => {
          cleanBaselineRef.current = fn;
        }}
      />
    </div>
  );
}
