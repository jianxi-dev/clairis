import { useEffect, useCallback, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { DEFAULT_HEADING_COLORS, useEditorStore } from "../stores/editorStore";
import { useStore } from "../stores/index";
import {
  normalizeDocPropertyVariant,
  useDocPropertyPanelStore,
} from "../stores/docPropertyPanel";
import { isTauriEnv } from "../utils/tauri";
import { isWebUrlPath } from "../lib/browserHost";
import { widthProbe } from "../utils/widthProbe";
import { log } from "../utils/log";
import type {
  AppConfig,
  HeadingColors,
  HeadingFonts,
  ScrollPosition,
  MediaPlaylistEntry,
  Theme,
} from "../types";
import { normalizePropertyBar } from "../lib/propertyBarConfig";
import { normalizeSearchPanel } from "../lib/searchPanelConfig";
import {
  normalizePropTemplates,
  type RawPropTemplate,
} from "../lib/propTemplates";
import {
  applyCapabilityConfig,
  serializeCapabilities,
} from "../lib/capabilities";
import {
  listLeaves,
  parseSerializedLayout,
  restoreLayout,
  type SerializedNode,
} from "../lib/paneTree";
import {
  DEFAULT_RAIL_VIEW_SPEC,
  type RailDensity,
  type RailLayout,
  type RailViewSpec,
} from "../lib/railView";
import { DENSITY_HEIGHT, clampCardHeight } from "../lib/railCards";
import { normalizePreviewSettings } from "../lib/previewAnchor";
import { normalizePropAliasMap } from "../lib/frontmatter";
import {
  DEFAULT_VIEW_SPEC,
  normalizeViewSpec,
  type ViewSpec,
} from "../lib/aiViewSpec";
import { normalizeHeadingFonts, normalizeBodyFont } from "../lib/headingFonts";
import {
  getCareScaleItems,
  getPaneModeItems,
  getSurfaceItems,
  subscribeSurfaces,
} from "../lib/dataSurfaces/store";

/** Snake-case config from Rust, mapped to camelCase in the store. */
interface RustAppConfig {
  fontSize: number | null;
  headingColors: Record<string, string> | null;
  headingFonts?: Partial<HeadingFonts> | null;
  bodyFont?: string | null;
  readerFontSize: number | null;
  readerWidth: number | null;
  readerSkin: string | null;
  paneMode?: string | null;
  paneScale?: string | null;
  defaultSavePath?: string | null;
  ollamaEndpoint: string | null;
  openaiEndpoint: string | null;
  openaiModel: string | null;
  translationProvider: string | null;
  sourceLang: string | null;
  targetLang: string | null;
  theme: string | null;
  mediaTheme?: string | null;
  outlineW?: number | null;
  outlineMaxH?: number | null;
  searchFloatW?: number | null;
  festivalThemeEnabled?: boolean | null;
  festivalManualThemeId?: string | null;
  lampPetEnabled?: boolean | null;
  lampPetMotionEnabled?: boolean | null;
  lampPetSoundEnabled?: boolean | null;
  lampPetSkinId?: string | null;
  aiConfirmDensity: string | null;
  iconLabel: string | null;
  sidebarLeftVisible: boolean | null;
  sidebarRightVisible: boolean | null;
  sidebarLeftWidth: number | null;
  sidebarRightWidth: number | null;
  horizontalSplitRatio: number | null;
  verticalSplitRatio: number | null;
  recentFiles: Array<{
    path: string;
    title: string;
    openedAt: string;
    excerpt?: string;
  }> | null;
  scrollPositions: Record<string, ScrollPosition> | null;
  embedScrollPositions: Record<string, ScrollPosition> | null;
  mediaPlaylists?: Record<string, MediaPlaylistEntry[]> | null;
  capabilities?: Record<string, boolean> | null;
  rouletteSectors?: string[] | null;
  rouletteHotkey?: string | null;
  rouletteForm?: string | null;
  roulettePosition?: { x: number; y: number } | null;
  noticeDuration?: number | null;
  htmlToolbarItems?: string[] | null;
  paneLayout?: string | null;
  railPinHidden?: boolean | null;
  searchHoverPreview?: boolean | null;
  docPropertyVariant?: string | null;
  browserHome?: string | null;
  propertyBar?: {
    displayStyle?: string | null;
    displayDefault?: {
      preview?: string | null;
      edit?: string | null;
    } | null;
    newDocVisible?: boolean | null;
  } | null;
  searchPanel?: {
    defaultPos?: string | null;
  } | null;
  propTemplates?: RawPropTemplate[] | null;
  propAliasMap?: Record<string, string> | null;
  railViewSpec?: {
    layout: string | null;
    density: string | null;
    cardHeight?: number | null;
  } | null;
  previewSettings?: {
    railHover: boolean | null;
    gridMode: string | null;
    enabled: boolean | null;
  } | null;
  aiViewSpec?: {
    railLayout?: string | null;
    railDensity?: string | null;
    railCardHeight?: number | null;
    blockColors?: boolean | null;
    iconLabel?: string | null;
    previewEnabled?: boolean | null;
    railPinnedWidth?: number | null;
    gridMode?: string | null;
    gridGrouping?: string | null;
    gridSort?: string | null;
    unreadOnly?: boolean | null;
    themeGroups?: boolean | null;
    pinnedAndRecentOnly?: boolean | null;
    pinnedSegmentScale?: number | null;
  } | null;
}

const DEBOUNCE_MS = 500;

/** 本地保存后的 echo 窗口：窗口内的外部写入事件延迟到窗口末合并补一次。 */
export const SAVE_ECHO_WINDOW_MS = 1500;
let lastLocalSaveAt = 0;

/**
 * AI 写类工具（bug #1484）：回合内一旦调用这些工具，回合结束必须 force 重载，
 * 否则写入会落进 echo 窗口被吞掉。放这里导出，避免 useAiEntry ↔ useConfig 循环依赖。
 */
export const WRITE_TOOLS: ReadonlySet<string> = new Set([
  "patch_config",
  "patch_data_surface",
  "shape_library_add",
  "shape_library_remove",
  "shape_library_restore",
]);

/** echo 窗口内待补的 reload 调度状态（模块级，与 lastLocalSaveAt 同源）。 */
let pendingReload = false;
let pendingReloadTimer: ReturnType<typeof setTimeout> | null = null;

function clearPendingReload(): void {
  if (pendingReloadTimer) {
    clearTimeout(pendingReloadTimer);
    pendingReloadTimer = null;
  }
  pendingReload = false;
}

/** 测试隔离用：清空 echo 调度状态与 lastLocalSaveAt。 */
export function __resetEchoScheduler(): void {
  clearPendingReload();
  if (deferredReloadTimer) {
    clearTimeout(deferredReloadTimer);
    deferredReloadTimer = null;
  }
  lastLocalSaveAt = 0;
}

/**
 * 配置重载守卫（bug #1494）：重载后的窗口内 scheduleSave 直接返回，
 * 确立不变量「配置重载不得触发保存」，否则写盘 → watcher → config-changed
 * → 重载会形成 ~2s 自持环，把 AI 写入的配置全量覆盖掉。
 */
const RELOAD_SAVE_GUARD_MS = 1000;
let lastRemoteApplyAt = 0;
/** 上一次外部重载落地的配置指纹：用于区分「纯 echo」与「用户真实改动」 */
let lastAppliedFingerprint: string | null = null;

/** 配置内容的稳定指纹（键递归排序），避免键序差异造成误判。 */
function configFingerprint(config: unknown): string {
  const sortDeep = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sortDeep);
    if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      return Object.keys(record)
        .sort()
        .reduce<Record<string, unknown>>((acc, key) => {
          acc[key] = sortDeep(record[key]);
          return acc;
        }, {});
    }
    return value;
  };
  return JSON.stringify(sortDeep(config));
}

/** 测试隔离用：清空重载守卫时间戳。 */
export function __resetRemoteApplyGuard(): void {
  lastRemoteApplyAt = 0;
  lastAppliedFingerprint = null;
}

/** 测试隔离用：允许布局恢复再次执行（守卫与生产语义不变）。 */
export function __resetPaneRestoreGuard(): void {
  paneRestoreStarted = false;
}

/** 重载序号：并发重载时只让最新一次生效。 */
let loadSeq = 0;
/** 保存纪元：每完成一次落盘 +1，用来识别「读盘期间发生过保存」的过期快照。 */
let saveEpoch = 0;

/**
 * 实际执行一次全量重载（force 越过 echo 窗口）。
 *
 * bug #1748（真机日志定位）：读盘是异步的，结果返回时可能**已经过期**——
 * `SAVE 1020` 之后 22ms 的 `APPLY raw=960` 就是「保存前发起的 load 在保存后才返回」。
 * 因此应用前必须校验：期间没有保存、没有被更新的重载取代、也没有未保存的本地改动。
 */
function performReload(): void {
  const seq = ++loadSeq;
  const epochAtStart = saveEpoch;
  invoke<RustAppConfig>("load_config")
    .then((raw) => {
      if (seq !== loadSeq) return;
      const savedDuringLoad = saveEpoch !== epochAtStart;
      if (savedDuringLoad || hasUnsavedLocalChanges()) {
        widthProbe("APPLY_DROP", {
          raw: raw.readerWidth ?? null,
          savedDuringLoad,
        });
        scheduleExternalReload();
        return;
      }
      applyRustConfig(raw);
    })
    .catch((e) => log.error("Config", "Failed to reload config", e));
}

/**
 * 外部（AI / 外部编辑器）写入后的重载调度（bug #1484）。
 *
 * 旧语义：命中 SAVE_ECHO_WINDOW_MS 就整包丢弃 → AI 密集写 + 一次前端保存后，
 * 后续 config-changed 全被吞，patch 提示成功但 UI 永不应用。
 * 新语义：窗口内不立即 reload，而是合并成一次 trailing 补 reload（窗口剩余时长
 * 到点后 force 执行）；窗口外保持立即 reload。
 *
 * @param now 当前时间戳（测试用 fake timers 注入；生产不传，走 Date.now()）
 */
/**
 * 配置控件交互锁（bug #1748）。
 *
 * 用户正在拖动宽度滑块这类连续控件时，中途落地的 reload 一定是**过期**的
 * （它来自上一次保存的 echo），直接应用会把正在调整的值打回旧值。
 * 交互期间到达的重载一律丢弃：本地值会在交互结束后经 debounce 保存，
 * 由那次保存的 echo 再触发一次读到新值的重载。
 */
let configInteractionDepth = 0;

/** 本地有未落盘改动时，重载推迟执行的定时器 */
let deferredReloadTimer: ReturnType<typeof setTimeout> | null = null;

/** 拖动/窗口缩放期挂起的 config-changed 补载定时器（#2814）。 */
let paneResizingReloadTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * 内存配置是否与「已知磁盘值」不同（即存在尚未落盘的本地改动）。
 * bug #1748：重载一旦在 debounce 窗口内落地，会把用户刚改的值覆盖回文件里的旧值，
 * 用户看到的就是「被还原上一次」。因此这类重载必须先推迟。
 */
function hasUnsavedLocalChanges(): boolean {
  if (lastAppliedFingerprint === null) return false;
  return (
    configFingerprint(useEditorStore.getState().config) !==
    lastAppliedFingerprint
  );
}

export function beginConfigInteraction(): void {
  configInteractionDepth += 1;
}

export function endConfigInteraction(): void {
  configInteractionDepth = Math.max(0, configInteractionDepth - 1);
}

export function scheduleExternalReload(now: number = Date.now()): void {
  if (!isTauriEnv()) return;
  if (configInteractionDepth > 0) return;
  // 有未落盘的本地改动：此刻读盘一定是旧值，先推迟，等保存落地后再读（#1748）。
  if (hasUnsavedLocalChanges()) {
    widthProbe("EVT_DEFER", {
      w: useEditorStore.getState().config.readerWidth ?? null,
    });
    if (deferredReloadTimer) return;
    deferredReloadTimer = setTimeout(() => {
      deferredReloadTimer = null;
      if (hasUnsavedLocalChanges()) {
        scheduleExternalReload();
        return;
      }
      performReload();
    }, 300);
    return;
  }
  const elapsed = now - lastLocalSaveAt;
  if (elapsed >= SAVE_ECHO_WINDOW_MS) {
    performReload();
    return;
  }
  if (pendingReload) return; // 窗口内多次事件合并
  pendingReload = true;
  pendingReloadTimer = setTimeout(() => {
    pendingReloadTimer = null;
    pendingReload = false;
    performReload();
  }, SAVE_ECHO_WINDOW_MS - elapsed);
}

/** Apply theme to <html> element. */
export function applyTheme(theme: string): void {
  const root = document.documentElement;
  if (!root) return;
  const isDark =
    theme === "dark" ||
    (theme === "system" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);

  root.classList.toggle("dark", isDark);
  root.classList.toggle("warm", !isDark && theme === "warm");
  // #2079：窗口 grow/全屏的新暴露区显示 WKWebView under-page 底色（默认跟随
  // 系统深色外观 = 黑，CSS 设不到它）。主题 class 切换后把解析出的 --app-bg
  // 同步给原生层，原生窗口底色与 under-page 都随主题实时跟随。
  const bg = getComputedStyle(root).getPropertyValue("--app-bg").trim();
  if (bg && isTauriEnv()) {
    void invoke("set_window_underpage_color", { color: bg }).catch((e) =>
      log.warn("Config", "under-page 背景色同步失败", e),
    );
  }
}

/** Apply theme to <html> element. */
export function applyReaderSkin(skin: string): void {
  document.documentElement.dataset.skin = skin || "paper";
}

/**
 * 把 paneMode 映射到 <html> 的 data-pane-mode（G-9），并从 pane-modes 面解析
 * 选中档的热区高度 / 提示线厚度写 CSS 变量（DS-11 / §7.7）。选 <html> 是因为
 * .app-chrome（每格页头）与 .app-status-bar 都是它的后代，且 .immersive 类
 * 也挂在同一节点上——优先级 readingMode > paneMode 可用同一节点的类/属性
 * 选择器表达（.immersive 规则写在 [data-pane-mode] 之后即自然覆盖）。
 * 缺省 / 未知 id / 面未加载 → 两变量不设（CSS 回落 16px / 1px，保持今天行为）。
 */
export function applyPaneMode(mode: string): void {
  const root = document.documentElement;
  const next =
    mode === "simple" || mode === "standard" || mode === "hardcore"
      ? mode
      : "standard";
  root.dataset.paneMode = next;
  const items = getPaneModeItems();
  const hit = items.find((item) => item.id === next);
  if (hit) {
    root.style.setProperty("--pane-hotzone-px", `${hit.hotzonePx}px`);
    root.style.setProperty("--pane-hint-px", `${hit.hintLinePx}px`);
  } else {
    root.style.removeProperty("--pane-hotzone-px");
    root.style.removeProperty("--pane-hint-px");
  }
}

/**
 * 把 paneScale（选中 id）映射到 <html> 的 data-pane-scale 与缩放 CSS 变量
 * （CF-8 / DS-10）。倍率来自 care-scale 面：选中项 scale → `--pane-scale-factor`，
 * 仅因子 ≠ 1 时设 `data-pane-scale-active="true"`（CSS 据此施加 zoom）。
 * 缺省 / 未知 id / 面未加载 → 因子 1、不设 active；data-pane-scale 仍写选中 id。
 */
export function applyPaneScale(scale: string): void {
  const root = document.documentElement;
  const items = getCareScaleItems();
  const hit = items.find((item) => item.id === scale);
  const factor = hit ? hit.scale : 1;
  root.dataset.paneScale = scale;
  root.style.setProperty("--pane-scale-factor", String(factor));
  if (factor !== 1) {
    root.dataset.paneScaleActive = "true";
  } else {
    delete root.dataset.paneScaleActive;
  }
}

/** Persist the current editor + app config (module-level, callable outside hooks). */
export async function saveAppConfig(): Promise<void> {
  if (!isTauriEnv()) return;
  lastLocalSaveAt = Date.now();
  const es = useEditorStore.getState();
  const config: RustAppConfig = {
    fontSize: es.fontSize,
    headingColors: es.headingColors
      ? ({ ...es.headingColors } as unknown as Record<string, string>)
      : null,
    headingFonts: es.config.headingFonts ?? null,
    bodyFont: es.config.bodyFont ?? null,
    readerFontSize: es.config.readerFontSize ?? null,
    readerWidth: es.config.readerWidth ?? null,
    readerSkin: es.config.readerSkin ?? null,
    paneMode: es.config.paneMode ?? null,
    paneScale: es.config.paneScale ?? null,
    defaultSavePath: es.config.defaultSavePath ?? null,
    ollamaEndpoint: es.config.ollamaEndpoint ?? null,
    openaiEndpoint: es.config.openaiEndpoint ?? null,
    openaiModel: es.config.openaiModel ?? null,
    translationProvider: es.config.translationProvider ?? null,
    sourceLang: es.config.langPair?.source ?? null,
    targetLang: es.config.langPair?.target ?? null,
    theme: es.config.theme ?? null,
    mediaTheme: es.config.mediaTheme ?? null,
    outlineW: es.config.outlineW ?? null,
    outlineMaxH: es.config.outlineMaxH ?? null,
    searchFloatW: es.config.searchFloatW ?? null,
    festivalThemeEnabled: es.config.festivalThemeEnabled ?? null,
    festivalManualThemeId: es.config.festivalManualThemeId ?? null,
    lampPetEnabled: es.config.lampPetEnabled ?? null,
    lampPetMotionEnabled: es.config.lampPetMotionEnabled ?? null,
    lampPetSoundEnabled: es.config.lampPetSoundEnabled ?? null,
    lampPetSkinId: es.config.lampPetSkinId ?? null,
    aiConfirmDensity: es.config.aiConfirmDensity ?? null,
    iconLabel: es.config.iconLabel ?? null,
    sidebarLeftVisible: es.config.sidebarLeftVisible ?? null,
    sidebarRightVisible: es.config.sidebarRightVisible ?? null,
    sidebarLeftWidth: es.config.sidebarLeftWidth ?? null,
    sidebarRightWidth: es.config.sidebarRightWidth ?? null,
    horizontalSplitRatio: es.config.horizontalSplitRatio ?? null,
    verticalSplitRatio: es.config.verticalSplitRatio ?? null,
    // 读 store 的实时值，不是加载时的陈旧快照——否则本次会话新开的文件
    // 永远不会被持久化，门户下次启动又变成空的
    recentFiles: useStore.getState().recentFiles,
    scrollPositions: useStore.getState().scrollPositions ?? null,
    embedScrollPositions: useStore.getState().embedScrollPositions ?? null,
    mediaPlaylists: useStore.getState().mediaPlaylists ?? null,
    capabilities: serializeCapabilities(),
    rouletteSectors: es.config.rouletteSectors ?? null,
    rouletteHotkey: es.config.rouletteHotkey ?? null,
    rouletteForm: es.config.rouletteForm ?? null,
    roulettePosition: es.config.roulettePosition ?? null,
    noticeDuration: es.config.noticeDuration ?? null,
    htmlToolbarItems: es.config.htmlToolbarItems ?? null,
    // 读实时值：本次会话分裂/调整的比例要能持久化
    paneLayout: useStore.getState().paneLayoutJson(),
    railPinHidden: es.config.railPinHidden ?? null,
    searchHoverPreview: es.config.searchHoverPreview ?? null,
    docPropertyVariant: useDocPropertyPanelStore.getState().preference ?? null,
    propertyBar: es.config.propertyBar ?? null,
    searchPanel: es.config.searchPanel ?? null,
    propTemplates: es.config.propTemplates ?? null,
    propAliasMap: es.config.propAliasMap ?? null,
    // 阅读空间栏「设为默认」规格（layout-portal 6.1）
    railViewSpec: useStore.getState().railViewSpec,
    // 悬浮预览窗双轨开关（layout-portal 8.1）
    previewSettings: useStore.getState().previewSettings,
    // AI 视图改写规格（layout-portal 9.1）
    aiViewSpec: useStore.getState().captureViewSpec(),
  };
  widthProbe("SAVE", {
    w: config.readerWidth,
    mem: es.config.readerWidth ?? null,
  });
  try {
    await invoke("save_config", { config });
    // 写成功后刷新「已知磁盘值」，后续 echo 重载才不会被误判为「有未保存改动」。
    lastAppliedFingerprint = configFingerprint(
      useEditorStore.getState().config,
    );
    // 保存纪元 +1：期间仍在飞的读盘结果一律作废（#1748）。
    saveEpoch += 1;
  } catch (e) {
    log.error("Config", "Failed to save config", e);
  }
}

/**
 * 启动时恢复工作区布局树（layout-portal 3.1；渐进恢复 #2078）。
 *
 * 骨架先上屏、内容异步逐格回填：先把分栏树与页签标题画出来，再把 N 次读盘
 * 与全量预览渲染从「启动窗口内 N 连发」摊成「逐格分帧」，消除白屏。
 * 读盘失败的骨架页签随即移除（文件已不在，沿用旧 catch 语义不抛错）。
 * 只在首次配置加载时跑一次（reloadAppConfig 重入由 guard 拦掉）。
 */
let paneRestoreStarted = false;

async function restorePaneLayout(
  paneLayoutJson: string | null | undefined,
): Promise<void> {
  if (paneRestoreStarted) return;
  paneRestoreStarted = true;
  if (!paneLayoutJson) return;

  const parsed = parseSerializedLayout(paneLayoutJson);
  if (!parsed) {
    log.warn("Config", "paneLayout 解析失败，退回默认单格");
    return;
  }

  const paths = new Set<string>();
  const collect = (node: SerializedNode) => {
    if (node.type === "leaf") {
      for (const p of node.tabs) paths.add(typeof p === "string" ? p : p.path);
      if (node.activePath) paths.add(node.activePath);
    } else {
      collect(node.children[0]);
      collect(node.children[1]);
    }
  };
  collect(parsed.root);
  if (paths.size === 0) return;

  const store = useStore.getState();
  const skeletonPaths: string[] = [];
  for (const path of paths) {
    if (Object.values(store.tabs).some((t) => t.path === path)) continue;
    if (isWebUrlPath(path)) {
      // 浏览器页签骨架（BR-10）：按 URL 重建，不走文件读取回填；
      // 加载失败由子 webview 显示站点错误页，页签保留不静默移除。
      // 标题回填：paneLayout 持久化的网页标题（无则退 URL 域名）。
      store.newBrowserTab(path, parsed.titles?.[path]);
      continue;
    }
    if (path === "") {
      // BR-21 初始页页签：空 path 序列化还原为初始页（不载地址）。
      store.newBrowserTab();
      continue;
    }
    store.openFileSkeleton(path);
    skeletonPaths.push(path);
  }

  const idOfPath = (path: string): string | null => {
    const tab = Object.values(useStore.getState().tabs).find(
      (t) => t.path === path,
    );
    return tab ? tab.id : null;
  };

  const { root, focusedId } = restoreLayout(parsed, idOfPath);
  useStore.getState().restorePaneLayout(root, focusedId);

  const leaves = listLeaves(root);
  const order = [...leaves].sort((a, b) => {
    const af = a.id === focusedId ? 0 : 1;
    const bf = b.id === focusedId ? 0 : 1;
    if (af !== bf) return af - bf;
    return leaves.indexOf(a) - leaves.indexOf(b);
  });
  const fillOrder: string[] = [];
  for (const leaf of order) {
    const ids = leaf.activeTabId ? [leaf.activeTabId, ...leaf.tabs] : leaf.tabs;
    for (const id of ids) {
      if (!id || fillOrder.includes(id)) continue;
      fillOrder.push(id);
    }
  }

  for (const tabId of fillOrder) {
    const tab = useStore.getState().tabs[tabId];
    const path = tab?.path;
    if (!tab || !path || !skeletonPaths.includes(path)) continue;
    try {
      const result = await invoke<{
        content: string;
        path: string;
        file_size: number;
      }>("open_file_direct", { path });
      // 恢复回填是磁盘内容灌回内存，不是用户输入：必须走干净语义（#2226）。
      // 上面的 updateTabContent 无条件置脏，会让恢复出的页签全部带蓝点。
      useStore.getState().refreshTabContent(tabId, result.content, "external");
    } catch (e) {
      log.warn("Config", `布局恢复：文件打不开，移除骨架页签 ${path}`, e);
      useStore.getState().closeTab(tabId);
    }
  }
}

/**
 * 阅读空间栏视图规格的合法取值；非法 / 缺失一律退回默认。
 * 老配置没有 `rail_view_spec` 时走默认值，绝不抛错。
 */
function normalizeRailViewSpec(
  raw: RustAppConfig["railViewSpec"],
): RailViewSpec {
  const layouts: RailLayout[] = ["stacked", "tabs"];
  const densities: RailDensity[] = ["compact", "comfortable", "card"];
  const layout = layouts.includes(raw?.layout as RailLayout)
    ? (raw?.layout as RailLayout)
    : DEFAULT_RAIL_VIEW_SPEC.layout;
  const density = densities.includes(raw?.density as RailDensity)
    ? (raw?.density as RailDensity)
    : DEFAULT_RAIL_VIEW_SPEC.density;
  const cardHeight = clampCardHeight(
    raw?.cardHeight ?? DEFAULT_RAIL_VIEW_SPEC.cardHeight ?? DENSITY_HEIGHT.card,
  );
  // 卡片高度只属于卡片档；紧凑/舒适档保持 6.1 的规格形状（无该字段）
  return density === "card"
    ? { layout, density, cardHeight }
    : { layout, density };
}

/**
 * Map a Rust config onto the stores and the document.
 * Touches config/theme only; never rewrites editor content.
 */
const ROULETTE_SECTOR_IDS = [
  "smart",
  "convert",
  "align",
  "columns",
  "history",
  "clear",
  "format",
  "color",
] as const;

export function normalizeRouletteSectors(
  raw: string[] | null | undefined,
): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: string[] = [];
  for (const id of raw) {
    if (!ROULETTE_SECTOR_IDS.some((known) => known === id)) {
      log.warn("Config", `忽略未知轮盘扇区: ${id}`);
      continue;
    }
    if (!out.includes(id)) out.push(id);
  }
  return out.length > 0 ? out : null;
}

export function normalizeHtmlToolbarItems(
  raw: string[] | null | undefined,
): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const known = new Set(
    getSurfaceItems<{ id: string }>("html-toolbar").map((item) => item.id),
  );
  const out: string[] = [];
  for (const id of raw) {
    if (!known.has(id)) {
      log.warn("Config", `忽略未知工具条动作: ${id}`);
      continue;
    }
    if (!out.includes(id)) out.push(id);
  }
  return out.length > 0 ? out : null;
}

/**
 * 媒体表面主题档位归一化（media-player-theme-switch / #1973）：
 * 只有精确 "follow" 保留，其余（含缺失 / null / 未知值）一律回落 "dark"。
 */
export function normalizeMediaTheme(
  raw: string | null | undefined,
): "dark" | "follow" {
  return raw === "follow" ? "follow" : "dark";
}

/** 大纲宽度（editor-surface-batch28 / B.1）：有限数且落在 [160,600] 才有效，否则回落 null。 */
export function normalizeOutlineW(
  raw: number | null | undefined,
): number | null {
  if (raw == null || !Number.isFinite(raw)) return null;
  if (raw < 160 || raw > 600) return null;
  return raw;
}

/** 大纲高度上限（editor-surface-batch28 / B.1）：有限数且落在 [120,1200] 才有效，否则回落 null。 */
export function normalizeOutlineMaxH(
  raw: number | null | undefined,
): number | null {
  if (raw == null || !Number.isFinite(raw)) return null;
  if (raw < 120 || raw > 1200) return null;
  return raw;
}

/** 搜索浮窗宽度（editor-surface-batch28 / C.1）：有限数且落在 [280,900] 才有效，否则回落 null。 */
export function normalizeSearchFloatW(
  raw: number | null | undefined,
): number | null {
  if (raw == null || !Number.isFinite(raw)) return null;
  if (raw < 280 || raw > 900) return null;
  return raw;
}

/**
 * 提示时长（ui-polish-batch15 4.1）：有限数、0.1–10、1 位小数才有效，
 * 其余（含缺失）一律回落 null，消费端按默认 3 秒处理。
 */
export function normalizeNoticeDuration(
  raw: number | null | undefined,
): number | null {
  if (raw == null || !Number.isFinite(raw)) return null;
  if (raw < 0.1 || raw > 10) return null;
  if (Math.abs(raw * 10 - Math.round(raw * 10)) > 1e-9) return null;
  return raw;
}

/** 未配置「提示时长」时的回退延迟（ms）：tooltip 与页签信息窗共用（Q-缺陷4b 钉死 400ms）。 */
export const NOTICE_DURATION_FALLBACK_MS = 400;
const NOTICE_DURATION_MIN_MS = 100;
const NOTICE_DURATION_MAX_MS = 10_000;

/**
 * 提示延迟（ms）：取配置「提示时长」（秒），钳制 100–10000ms，未配置回退 400ms。
 * 悬停胶囊与页签信息窗共用同一回退值（单一来源）。
 */
export function noticeDurationMs(seconds: number | null | undefined): number {
  if (seconds == null || !Number.isFinite(seconds))
    return NOTICE_DURATION_FALLBACK_MS;
  const ms = Math.round(seconds * 1000);
  return Math.min(NOTICE_DURATION_MAX_MS, Math.max(NOTICE_DURATION_MIN_MS, ms));
}

/**
 * 把 Rust 配置映射到各 store 与 document。
 * 导出仅供测试与 reload 路径使用（模块外不直接调用）。
 */
export function applyRustConfig(raw: RustAppConfig): void {
  const { config: propertyBarConfig, warnings } = normalizePropertyBar(
    raw.propertyBar,
  );
  const { config: searchPanelConfig, warnings: searchPanelWarnings } =
    normalizeSearchPanel(raw.searchPanel);
  const { config: propTemplates, warnings: propTemplateWarnings } =
    normalizePropTemplates(raw.propTemplates);
  const { config: propAliasMap, warnings: propAliasWarnings } =
    normalizePropAliasMap(raw.propAliasMap);
  const configWarnings = [
    ...warnings,
    ...searchPanelWarnings,
    ...propTemplateWarnings,
    ...propAliasWarnings,
  ];
  if (configWarnings.length > 0) {
    log.warn("Config", configWarnings.join("；"));
  }
  const config: Partial<AppConfig> = {
    fontSize: raw.fontSize ?? 17,
    headingColors: raw.headingColors
      ? (raw.headingColors as unknown as AppConfig["headingColors"])
      : undefined,
    headingFonts: normalizeHeadingFonts(raw.headingFonts),
    bodyFont: normalizeBodyFont(raw.bodyFont),
    readerFontSize: raw.readerFontSize ?? 17,
    readerWidth: raw.readerWidth ?? 1080,
    readerSkin: raw.readerSkin ?? "paper",
    paneMode:
      raw.paneMode === "simple" ||
      raw.paneMode === "standard" ||
      raw.paneMode === "hardcore"
        ? raw.paneMode
        : "standard",
    paneScale:
      raw.paneScale === "small" ||
      raw.paneScale === "medium" ||
      raw.paneScale === "large" ||
      raw.paneScale === "xlarge"
        ? raw.paneScale
        : "medium",
    defaultSavePath: raw.defaultSavePath ?? null,
    ollamaEndpoint: raw.ollamaEndpoint ?? "http://localhost:11434",
    openaiEndpoint: raw.openaiEndpoint ?? "https://api.openai.com",
    openaiModel: raw.openaiModel ?? "gpt-4o-mini",
    translationProvider:
      (raw.translationProvider as AppConfig["translationProvider"]) ?? "ollama",
    langPair: {
      source: raw.sourceLang ?? "en",
      target: raw.targetLang ?? "zh-CN",
    },
    theme: (raw.theme as Theme) ?? "system",
    mediaTheme: normalizeMediaTheme(raw.mediaTheme),
    outlineW: normalizeOutlineW(raw.outlineW),
    outlineMaxH: normalizeOutlineMaxH(raw.outlineMaxH),
    searchFloatW: normalizeSearchFloatW(raw.searchFloatW),
    festivalThemeEnabled: raw.festivalThemeEnabled ?? null,
    festivalManualThemeId: raw.festivalManualThemeId ?? null,
    lampPetEnabled: raw.lampPetEnabled ?? null,
    lampPetMotionEnabled: raw.lampPetMotionEnabled ?? null,
    lampPetSoundEnabled: raw.lampPetSoundEnabled ?? null,
    lampPetSkinId: raw.lampPetSkinId ?? null,
    browserHome: raw.browserHome ?? null,
    aiConfirmDensity:
      (raw.aiConfirmDensity as AppConfig["aiConfirmDensity"]) ??
      "session-silent",
    iconLabel: (raw.iconLabel as AppConfig["iconLabel"]) ?? "text",
    sidebarLeftVisible: raw.sidebarLeftVisible ?? true,
    sidebarRightVisible: raw.sidebarRightVisible ?? false,
    sidebarLeftWidth: raw.sidebarLeftWidth ?? 220,
    sidebarRightWidth: raw.sidebarRightWidth ?? 320,
    horizontalSplitRatio: raw.horizontalSplitRatio ?? 0.5,
    verticalSplitRatio: raw.verticalSplitRatio ?? 0.5,
    recentFiles: raw.recentFiles ?? [],
    capabilities: raw.capabilities ?? {},
    rouletteSectors: normalizeRouletteSectors(raw.rouletteSectors),
    rouletteHotkey: raw.rouletteHotkey ? raw.rouletteHotkey : null,
    rouletteForm:
      raw.rouletteForm === "hub" || raw.rouletteForm === "disk"
        ? raw.rouletteForm
        : null,
    roulettePosition:
      raw.roulettePosition &&
      Number.isFinite(raw.roulettePosition.x) &&
      Number.isFinite(raw.roulettePosition.y)
        ? { x: raw.roulettePosition.x, y: raw.roulettePosition.y }
        : null,
    noticeDuration: normalizeNoticeDuration(raw.noticeDuration),
    htmlToolbarItems: normalizeHtmlToolbarItems(raw.htmlToolbarItems),
    railPinHidden: raw.railPinHidden ?? false,
    searchHoverPreview: raw.searchHoverPreview ?? false,
    propertyBar: propertyBarConfig,
    searchPanel: searchPanelConfig,
    propTemplates,
    propAliasMap,
  };

  const es = useEditorStore.getState();
  es.setConfig(config);
  // 桥接修复（bug #1482）：消费链（PreviewView / ContentArea）读顶层
  // s.headingColors，而 setConfig 只合并 config 子对象，重载路径必须同步
  // setHeadingColors，否则写盘成功的补丁在 UI 上永远不生效。
  es.setHeadingColors(
    (config.headingColors as HeadingColors | undefined) ??
      DEFAULT_HEADING_COLORS,
  );
  es.setFontSize(config.fontSize ?? 17);
  es.setConfigLoaded(true);
  useDocPropertyPanelStore.getState().applyLoadedPreference(
    normalizeDocPropertyVariant(raw.docPropertyVariant),
    // docPropertyVariant 是面板形态的唯一来源；displayStyle 为 legacy 镜像，
    // 不再驱动形态（否则历史遗留的 dual 会绕过显式偏好继续短路窄窗，#1147）。
    "A",
  );

  // Restore scroll positions (A-9)
  useStore.getState().setScrollPositions(raw.scrollPositions ?? {});
  // Restore embedded scroll freezes (D10 / B5b)
  useStore.getState().setEmbedScrollPositions(raw.embedScrollPositions ?? {});
  // Restore media playlists (#1858)
  useStore.getState().setMediaPlaylists(raw.mediaPlaylists ?? {});

  // Restore sidebar state
  if (config.sidebarLeftVisible !== undefined) {
    useStore.getState().setSidebarLeftVisible(config.sidebarLeftVisible);
  }
  if (config.sidebarRightVisible !== undefined) {
    useStore.getState().setSidebarRightVisible(config.sidebarRightVisible);
  }

  // Restore split ratios
  const splitRatios = {
    horizontal: config.horizontalSplitRatio,
    vertical: config.verticalSplitRatio,
  };
  useStore.getState().setSplitRatios(splitRatios);

  // Sync recent files
  if (config.recentFiles && config.recentFiles.length > 0) {
    const { recentFiles } = useStore.getState();
    if (recentFiles.length === 0) {
      // 整体赋值而不是逐条 addRecentFile：那个 API 是前置插入，逐条加会把
      // 持久化的「最近优先」顺序翻反——重启后门户 hero 会显示最旧的一份。
      // 直接放回数组也保住了原来的 openedAt（否则相对时间全变成「刚刚」）。
      useStore.setState({
        recentFiles: config.recentFiles
          .map((f) => ({
            path: f.path,
            title: f.title,
            openedAt: f.openedAt,
            excerpt: f.excerpt,
          }))
          .slice(0, 10),
      });
    }
  }

  applyTheme(config.theme ?? "system");
  applyReaderSkin(config.readerSkin ?? "paper");
  applyPaneMode(config.paneMode ?? "standard");
  applyPaneScale(config.paneScale ?? "medium");
  applyCapabilityConfig(raw.capabilities);

  // 阅读空间栏视图规格（layout-portal 6.1）：老配置缺字段 → 默认；重启后与所设严格相等
  const railSpec = normalizeRailViewSpec(raw.railViewSpec);
  useStore.setState({
    railViewSpec: railSpec,
    railLayout: railSpec.layout,
    railDensity: railSpec.density,
    railCardHeight:
      railSpec.cardHeight ??
      clampCardHeight(
        raw.railViewSpec?.cardHeight ??
          DEFAULT_RAIL_VIEW_SPEC.cardHeight ??
          DENSITY_HEIGHT.card,
      ),
  });

  // 悬浮预览窗开关（layout-portal 8.1）：老配置缺字段 → 默认；非法值归一化
  const previewSpec = normalizePreviewSettings(raw.previewSettings);
  useStore.setState({ previewSettings: previewSpec });

  // AI 视图规格（layout-portal 9.1）：最后应用，覆盖 rail/preview；缺字段回落
  const baseViewSpec: ViewSpec = {
    ...DEFAULT_VIEW_SPEC,
    railLayout: railSpec.layout,
    railDensity: railSpec.density,
    railCardHeight: railSpec.cardHeight ?? DEFAULT_VIEW_SPEC.railCardHeight,
    previewEnabled: previewSpec.enabled,
    iconLabel: config.iconLabel ?? DEFAULT_VIEW_SPEC.iconLabel,
  };
  useStore
    .getState()
    .setViewSpec(normalizeViewSpec(raw.aiViewSpec, baseViewSpec));

  // 布局树恢复放在配置生效之后：它依赖 tabs 记录与页签打开流程
  void restorePaneLayout(raw.paneLayout);

  // bug #1494：标记本次为「配置重载」，窗口内的 scheduleSave 一律早退，
  // 断开「重载 → 保存 → watcher → 重载」的自持环。
  lastAppliedFingerprint = configFingerprint(useEditorStore.getState().config);
  lastRemoteApplyAt = Date.now();
  widthProbe("APPLY", {
    raw: raw.readerWidth ?? null,
    now: useEditorStore.getState().config.readerWidth ?? null,
  });
}

/**
 * Re-read the effective config from Rust and apply it without touching content.
 * 非 force 命中 echo 窗口时不再整包丢弃，改走 scheduleExternalReload 延迟兜底。
 */
export function reloadAppConfig(force = false): void {
  if (!isTauriEnv()) return;
  if (force) {
    clearPendingReload();
    performReload();
    return;
  }
  scheduleExternalReload();
}

export function useConfig() {
  const configLoaded = useEditorStore((s) => s.configLoaded);
  const configLoading = useEditorStore((s) => s.configLoading);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadedRef = useRef(false);

  // Load config once on mount
  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;

    const editorStore = useEditorStore.getState();
    editorStore.setConfigLoading(true);

    // 浏览器环境（dev server / 无 Tauri mock 的 e2e）无 invoke：直接落默认配置。
    if (!isTauriEnv()) {
      const es = useEditorStore.getState();
      es.setConfig({
        fontSize: 17,
        headingColors: undefined,
        headingFonts: {},
        bodyFont: null,
        readerFontSize: 17,
        readerWidth: 1080,
        readerSkin: "paper",
        paneMode: "standard",
        paneScale: "medium",
        ollamaEndpoint: "http://localhost:11434",
        openaiEndpoint: "https://api.openai.com",
        openaiModel: "gpt-4o-mini",
        translationProvider: "ollama",
        langPair: { source: "en", target: "zh-CN" },
        theme: "system",
        mediaTheme: "dark",
        lampPetEnabled: null,
        lampPetMotionEnabled: null,
        lampPetSoundEnabled: null,
        lampPetSkinId: null,
        outlineW: null,
        outlineMaxH: null,
        searchFloatW: null,
        aiConfirmDensity: "session-silent",
        sidebarLeftVisible: true,
        sidebarRightVisible: false,
        sidebarLeftWidth: 220,
        sidebarRightWidth: 320,
        horizontalSplitRatio: 0.5,
        verticalSplitRatio: 0.5,
        recentFiles: [],
        propTemplates: normalizePropTemplates(null).config,
        propAliasMap: normalizePropAliasMap(null).config,
      });
      es.setConfigLoaded(true);
      es.setConfigLoading(false);
      applyTheme("system");
      applyReaderSkin("paper");
      applyPaneMode("standard");
      applyPaneScale("medium");
      return;
    }

    invoke<RustAppConfig>("load_config")
      .then(applyRustConfig)
      .catch((e) => {
        log.error("Config", "Failed to load config", e);
      })
      .finally(() => {
        useEditorStore.getState().setConfigLoading(false);
      });
  }, []); // Only run once on mount

  // Hot-apply config written by the app, the AI, or an external editor (C2).
  useEffect(() => {
    if (!isTauriEnv()) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    listen("config-changed", () => {
      widthProbe("EVT", {
        elapsed: Date.now() - lastLocalSaveAt,
        w: useEditorStore.getState().config.readerWidth ?? null,
      });
      // #2814：拖动/窗口缩放期到达的热应用一律推迟。applyRustConfig 无条件
      // setConfig + 层栈重铺 + CM6 reconfigure，拖动中执行就是百叶窗；结束
      // 400ms 后补一次读盘（届时文件已是最终值）。
      if (document.documentElement.dataset.paneResizing) {
        if (paneResizingReloadTimer) return;
        paneResizingReloadTimer = setTimeout(() => {
          paneResizingReloadTimer = null;
          reloadAppConfig();
        }, 400);
        return;
      }
      reloadAppConfig();
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch((e) => {
        log.error("Config", "Failed to subscribe config-changed", e);
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // 面集合异步到达 / 外部改动后重放：首次 applyPaneScale / applyPaneMode 可能早于
  // care-scale / pane-modes 面加载（竞态），surfaces-changed 到达时按当前选中 id
  // 各重解析一次（DS-2 / DS-11）。
  useEffect(() => {
    return subscribeSurfaces(() => {
      const config = useEditorStore.getState().config;
      applyPaneScale(config.paneScale ?? "medium");
      applyPaneMode(config.paneMode ?? "standard");
    });
  }, []);

  const saveConfig = useCallback(() => {
    void saveAppConfig();
  }, []);

  const scheduleSave = useCallback(() => {
    // bug #1494：重载刚落地的窗口内，若内存配置与刚应用的外部配置**完全一致**，
    // 这次保存只是 echo，跳过即可，否则会重新点燃「保存 → watcher → 重载」环。
    // bug #1748：用户在这 1s 内的真实改动（如状态栏页面宽度）必须落盘——
    // 无条件早退会让改动只存在于内存，下一次重载就把文件里的旧值读回来（表现为「被还原」）。
    if (Date.now() - lastRemoteApplyAt < RELOAD_SAVE_GUARD_MS) {
      const unchanged =
        lastAppliedFingerprint !== null &&
        configFingerprint(useEditorStore.getState().config) ===
          lastAppliedFingerprint;
      widthProbe("SCHED", {
        w: useEditorStore.getState().config.readerWidth,
        mode: unchanged ? "echo-skip" : "save",
      });
      if (unchanged) return;
    }
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveConfig();
    }, DEBOUNCE_MS);
  }, [saveConfig]);

  /**
   * 派生状态（滚动位置 / 播放列表等）专用：绕开 `scheduleSave` 的 echo 短路。
   *
   * 指纹只覆盖 `editorStore.config`，派生状态变化时指纹不变，会落进
   * 「指纹未变即 echo 跳过」分支被误吞（打开媒体本身先触发一次保存，把守卫
   * 窗口顶到当前，于是视频页签里改播放列表偶发不落盘）。
   */
  const scheduleSaveDerived = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      void saveAppConfig();
    }, DEBOUNCE_MS);
  }, []);

  // AB 形态切换写全局偏好：偏好变化即落盘（首次加载的回填不算）。
  const docPreference = useDocPropertyPanelStore((s) => s.preference);
  const prefLoadedRef = useRef(false);
  useEffect(() => {
    if (!prefLoadedRef.current) {
      prefLoadedRef.current = true;
      return;
    }
    if (docPreference) scheduleSave();
  }, [docPreference, scheduleSave]);

  const setTheme = useCallback(
    (theme: Theme) => {
      useEditorStore.getState().setConfig({ theme });
      applyTheme(theme);
      scheduleSave();
    },
    [scheduleSave],
  );

  const setFontSize = useCallback(
    (size: number) => {
      useEditorStore.getState().setFontSize(size);
      document.documentElement.style.setProperty(
        "--editor-font-size",
        `${size}px`,
      );
      scheduleSave();
    },
    [scheduleSave],
  );

  // Listen for system theme changes when theme is "system"
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => {
      const theme = useEditorStore.getState().config.theme;
      if (theme === "system") {
        applyTheme("system");
      }
    };
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  return {
    loadConfig: () => {}, // No-op: config loads on mount
    saveConfig,
    scheduleSave,
    scheduleSaveDerived,
    setFontSize,
    setHeadingColors: (colors: AppConfig["headingColors"]) => {
      useEditorStore.getState().setHeadingColors(colors);
      scheduleSave();
    },
    setTheme,
    configLoaded,
    configLoading,
  };
}
