import { create } from "zustand";
import type {
  Tab,
  EditorMode,
  FileKind,
  RecentFile,
  Scene,
  ScrollPosition,
  MediaPlaylistEntry,
} from "../types";
import type { FileTypeKind } from "../lib/fileType";
import { migrateDocFieldTypes } from "../lib/docFieldTypes";
import { isExcalidrawMarkdownContent } from "../lib/excalidrawContent";
import { useEditorStore } from "./editorStore";
import { useDocPropertyPanelStore } from "./docPropertyPanel";
import { mediaPlayer } from "../components/Content/mediaPlayerState";
import { clearMediaMuted } from "../components/Content/mediaMute";
import { clearViewerSessionMemory } from "../lib/viewerZoomMemory";
import {
  DEFAULT_NO_SOURCE_SECTION,
  DEFAULT_RAIL_VIEW_SPEC,
  DEFAULT_SOURCE_SECTION,
  NO_SOURCE_SECTIONS,
  SOURCE_SECTIONS,
  clearRailHidden,
  nextRailState,
  normalizeRailState,
  readRailHidden,
  resolveAutoRailState,
  writeRailHidden,
  type RailChipKind,
  type RailDensity,
  type RailLayout,
  type RailSection,
  type RailState,
  type RailViewSpec,
} from "../lib/railView";
import {
  DENSITY_HEIGHT,
  clampCardHeight,
  excerptOf,
  mergeRecentFileList,
} from "../lib/railCards";
import {
  DEFAULT_VIEW_SPEC,
  applySpec as applyViewSpecPatch,
  normalizeViewSpec,
  type ViewSpec,
} from "../lib/aiViewSpec";
import {
  DEFAULT_PREVIEW_SETTINGS,
  type PreviewSettings,
  type PreviewState,
} from "../lib/previewAnchor";
import type { GridGroupMode, GridSort } from "../lib/gridView";
import {
  addTab,
  createLeaf,
  leafCount,
  createRootLeaf,
  findLeaf,
  generateLeafId,
  leafOfTab,
  listLeaves,
  mapLeaves,
  moveLeaf,
  moveLeafToRoot,
  removeLeaf,
  removeTab,
  reorderLeafTabs,
  serializeLayout,
  setBranchRatio,
  siblingLeafId,
  splitLeaf,
  splitLeafSide,
  swapLeaves,
  updateLeaf,
  type PaneDir,
  type PaneLayout,
  type PaneLeaf,
  type PaneSide,
} from "../lib/paneTree";
import { autoLayoutPanes as buildAutoLayout } from "../lib/paneAutoLayout";
import {
  findTitleField,
  newDocFrontmatter,
  parseFrontmatter,
  setFrontmatterField,
} from "../lib/frontmatter";
import { splitStemExt } from "../lib/pathName";
import { getNewDocSpec } from "../lib/dataSurfaces/store";
import { todayStamp } from "../lib/extensions/templates";
import {
  resolveSourceScope,
  type Source,
  type SourceScope,
} from "../lib/dataSources";
import {
  getDecorationBuildCount,
  getDecorationBuildMs,
  resetDecorationGuards,
} from "../editors/decorations";

type SplitDirection = "horizontal" | "vertical";

/** 滚动位置表逐条目比较（bug #1494）：键集合与每个数值字段都相等才算相同。 */
function sameScrollPositions(
  a: Record<string, ScrollPosition>,
  b: Record<string, ScrollPosition>,
): boolean {
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  return ak.every(
    (k) =>
      k in b &&
      a[k].scrollPos === b[k].scrollPos &&
      a[k].contentHeight === b[k].contentHeight,
  );
}

/** 播放列表逐条目比较（#1858）：键集合与每个条目的四个字段都相等才算相同。 */
function sameMediaPlaylists(
  a: Record<string, MediaPlaylistEntry[]>,
  b: Record<string, MediaPlaylistEntry[]>,
): boolean {
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  return ak.every((k) => {
    const av = a[k];
    const bv = b[k];
    if (!Array.isArray(bv) || av.length !== bv.length) return false;
    return av.every(
      (entry, i) =>
        entry.path === bv[i].path &&
        entry.name === bv[i].name &&
        entry.kind === bv[i].kind &&
        entry.target === bv[i].target,
    );
  });
}

/** 选择能承载文件页签的普通栏：聚焦普通栏 → 最近普通栏 → 首个普通栏。 */
export function tabsHostLeaf(
  root: PaneLayout,
  focusedId: string,
  lastTabsId: string,
): PaneLeaf | null {
  const focused = findLeaf(root, focusedId);
  if (focused) return focused;
  const last = findLeaf(root, lastTabsId);
  if (last) return last;
  return listLeaves(root)[0] ?? null;
}

let nextId = 1;
function generateId(): string {
  return `tab-${nextId++}`;
}

/** 浏览器页签默认起始页（Rust 侧同协议白名单）。 */
export const DEFAULT_BROWSER_URL = "https://www.bing.com";

/** 浏览器页签初始标题：URL 域名（解析失败退回「浏览器」）。 */
function browserTabTitle(url: string): string {
  try {
    return new URL(url).hostname || "浏览器";
  } catch {
    return "浏览器";
  }
}

/**
 * 新 leaf id。统一走 paneTree 的全局唯一生成器：模块级计数器重启后会与
 * 持久化布局里的 `pane-N` 撞车，造成 `findLeaf` / `data-pane-id` / React key
 * 命中错误格（看起来像「复制栏目」）。见 #272。
 */
function generatePaneId(): string {
  return generateLeafId();
}

/**
 * 内容写入的唯一收口：内容真变了才推修订号 + 记写入者。
 *
 * 没变的写入直接返回原对象——否则每次 effect 回写都会把修订号推高，订阅者白跑
 * 一遍同步（订阅 `tab.content` 的组件也会跟着重渲染）。
 */
function withTabContent(
  tab: Tab,
  content: string,
  writer: string,
  dirty: boolean,
  force = false,
): Tab {
  if (!force && tab.content === content) {
    // 内容没变仍要落 dirty 标志：refreshTabContent（磁盘内容 == 内存内容）
    // 与重开同内容文件都必须把页签带回干净态；但内容真没变时不推修订号、
    // 不记写入者（否则订阅者白跑）。
    // 例外：「重新加载」走 force 通道——即使内容一致也要推修订号，让编辑器
    // 同步 effect 重灌视图，保证刷新动作总有可见效果（#2829）。
    return tab.dirty === dirty ? tab : { ...tab, dirty };
  }
  return {
    ...tab,
    content,
    dirty,
    contentRevision: (tab.contentRevision ?? 0) + 1,
    lastWriter: writer,
  };
}

const TEXT_EXTENSIONS: Record<string, FileKind> = {
  md: "markdown",
  markdown: "markdown",
  mdown: "markdown",
  mdwn: "markdown",
  html: "html",
  htm: "html",
  css: "css",
  py: "python",
  pyw: "python",
  json: "json",
  jsonc: "json",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "javascript",
  tsx: "javascript",
  yaml: "yaml",
  yml: "yaml",
  csv: "csv",
  sh: "text",
  bash: "text",
  zsh: "text",
  fish: "text",
  ps1: "text",
};

const SCRIPT_EXTENSIONS = new Set(["sh", "bash", "zsh", "fish", "ps1"]);

const MEDIA_EXTENSIONS: Record<string, FileKind> = {
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  svg: "image",
  webp: "image",
  bmp: "image",
  ico: "image",
  mp4: "video",
  mov: "video",
  webm: "video",
  m4v: "video",
  mkv: "video",
  avi: "video",
  wmv: "video",
  mpg: "video",
  mpeg: "video",
  mp3: "audio",
  m4a: "audio",
  wav: "audio",
  flac: "audio",
  ogg: "audio",
  aac: "audio",
  heif: "image",
  heic: "image",
  pdf: "pdf",
  docx: "docx",
  xlsx: "xlsx",
  pptx: "pptx",
  xmind: "xmind",
  excalidraw: "excalidraw",
  drawio: "drawio",
  vsdx: "vsdx",
  vsd: "vsd",
};

const CODE_KINDS: FileKind[] = [
  "css",
  "python",
  "json",
  "javascript",
  "yaml",
  "csv",
];

function detectFileKind(path: string): FileKind {
  // 复合扩展名（`.excalidraw.md` / `.excalidraw.svg` / `.excalidraw.png`）须先于
  // 末段扩展名匹配，否则会误判为 markdown / 图片。
  const lower = path.toLowerCase();
  if (
    lower.endsWith(".excalidraw.md") ||
    lower.endsWith(".excalidraw.svg") ||
    lower.endsWith(".excalidraw.png")
  ) {
    return "excalidraw";
  }
  const dot = path.lastIndexOf(".");
  if (dot === -1) return "text";
  const ext = path.slice(dot + 1).toLowerCase();
  return TEXT_EXTENSIONS[ext] ?? MEDIA_EXTENSIONS[ext] ?? "text";
}

/**
 * 带内容的类型判定：裸 `.md` 的 Obsidian Excalidraw 白板（frontmatter 含
 * `excalidraw-plugin:` + 正文含 `## Drawing`）升级为 excalidraw（1.3 / D4）。
 * 普通 `.md` 不受影响；无内容时退回纯路径判定（骨架页签恢复前无内容）。
 */
function detectFileKindWithContent(path: string, content: string): FileKind {
  const byPath = detectFileKind(path);
  if (byPath !== "markdown" || !content) return byPath;
  return isExcalidrawMarkdownContent(content) ? "excalidraw" : byPath;
}

export function isMediaKind(kind: FileKind): boolean {
  return (
    kind === "image" || kind === "video" || kind === "audio" || kind === "pdf"
  );
}

/**
 * 只读预览类（format-readonly-docx / format-readonly-xlsx-pptx /
 * format-readonly-diagrams）：docx / xlsx / pptx / xmind / excalidraw / drawio
 * 与媒体类同构——恒预览、禁止切编辑 / 源码、禁止保存 / 自动保存回写，单独走
 * 只读 viewer 分支。
 */
export function isReadonlyPreviewKind(kind: FileKind): boolean {
  return (
    isMediaKind(kind) ||
    kind === "docx" ||
    kind === "xlsx" ||
    kind === "pptx" ||
    kind === "xmind" ||
    kind === "excalidraw" ||
    kind === "drawio" ||
    kind === "vsdx" ||
    kind === "vsd"
  );
}

/** 浏览器页签不落盘、不做内容同步；所有 save/flush 入口据此跳过。 */
export function isBrowserKind(kind: FileKind): boolean {
  return kind === "browser";
}

function extractFileName(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] || path;
}

/**
 * 把 AI 视图规格里的分组维度翻译成网格的 gridGroup（layout-portal 10.1）。
 * 主题分组优先；其余按规格声明（默认「时间」）。
 */
function gridGroupFromSpec(spec: ViewSpec): GridGroupMode {
  if (spec.themeGroups) return "theme";
  return spec.gridGrouping;
}

interface AppStore {
  activeTabId: string | null;
  tabs: Record<string, Tab>;
  sidebarLeftVisible: boolean;
  sidebarRightVisible: boolean;
  readingMode: boolean;
  immersiveChromeVisible: boolean;
  immersivePeekPaneId: string | null;
  /** 页签拖拽进行中：抑制沉浸热区 2s 收起，避免拖拽被浮层卸载打断。 */
  tabDragActive: boolean;
  scrollPositions: Record<string, ScrollPosition>;
  /** 内嵌文件滚动定格（D10 / B5b）：键 = `文档路径\u0000内嵌路径`。 */
  embedScrollPositions: Record<string, ScrollPosition>;
  /** 视频播放列表（#1858）：键 = 媒体所在目录；派生状态，持久化在 state 层。 */
  mediaPlaylists: Record<string, MediaPlaylistEntry[]>;
  recentFiles: RecentFile[];
  /** 当前场景：门户 / 工作区 / 网格 / 设置（Layout Portal §1） */
  scene: Scene;
  /** 网格按类型过滤（门户分类磁贴点击后带入） */
  gridTypeFilter: FileTypeKind | null;
  // ── 网格概览会话状态（change layout-portal / 10.1）──
  /** 网格搜索词；与阅读空间搜索完全独立。 */
  gridQuery: string;
  /** 网格排序：最近 / 名称 / 类型。 */
  gridSort: GridSort;
  /** 网格分组：时间 / 类型 / 主题 / 不分组。 */
  gridGroup: GridGroupMode;
  /** 只显示收藏条目。 */
  gridPinnedOnly: boolean;
  /** 当前选中条目路径；null = 无选中。 */
  gridSelectedPath: string | null;
  /** 收藏条目路径（网格与阅读空间共享；会话级，不持久化）。 */
  pinnedPaths: string[];
  // Split panel — each panel holds its own tab refs
  splitDirection: SplitDirection | null;
  splitTabIds: string[];
  splitActiveTabId: string | null;
  splitEditorMode: EditorMode;
  horizontalSplitRatio: number;
  verticalSplitRatio: number;

  // ── Pane 递归树（change layout-portal / 3.1）──
  /** 工作区分栏树。根 leaf id 固定 `"main"`。 */
  paneRoot: PaneLayout;
  /** 当前聚焦的 leaf id（⌘⌥→ / ⌘⌥↓ 作用于此格）。 */
  focusedPaneId: string;
  /** 最近一次聚焦的普通栏（跳过 AI 停靠栏），供打开文件选宿主。 */
  lastTabsPaneId: string;
  /** 全屏格 id；null = 正常多格布局。 */
  fullscreenPaneId: string | null;
  /** 正在被拖拽的格 id；仅 UI 预览，不持久化。 */
  dragPaneSourceId: string | null;
  /** 正在被拖拽的文件路径；仅 UI 预览，不持久化。 */
  draggingFilePath: string | null;

  // ── 阅读空间竖排栏（change layout-portal / 6.1）──
  /** 栏两态：隐藏（collapsed）/ 显示（pinned）。瞬态，不持久化。 */
  railState: RailState;
  /** 是否钉住（= railState === 'pinned' 的镜像）。 */
  railPinned: boolean;
  /** 栏内布局：段叠放 / 分段页签。 */
  railLayout: RailLayout;
  /** 栏内密度：紧凑 / 舒适 / 卡片。 */
  railDensity: RailDensity;
  /** 卡片档高度（88–160，默认 112）；只影响卡片密度。 */
  railCardHeight: number;
  /** 顶部搜索是否处于展开（聚焦）状态。 */
  railSearchOpen: boolean;
  /** 栏内搜索词；与网格搜索完全独立。 */
  railQuery: string;
  /** 当前段（标签布局下的活动签 / 堆叠布局下无强约束）。 */
  railSection: RailSection;
  /** 分类段的活动 chip。 */
  railChip: RailChipKind;
  /** 「设为默认」保存的视图规格，持久化到 Rust `rail_view_spec`。 */
  railViewSpec: RailViewSpec;

  // ── 数据源作用域（data-sources-local-index 4.1 / D12）──
  /** 全部数据源（含已归档）；会话级，不持久化。 */
  sources: Source[];
  /** 当前源作用域：源 id / `"all"` / `null`（无可选源）。不持久化。 */
  currentSourceId: SourceScope;
  /** 设置源列表并把 currentSourceId 归一到合法值。 */
  setSourceList: (sources: Source[]) => void;
  /** 切换当前源；`"all"` 仅在存在 active 源时接受。 */
  setCurrentSourceId: (id: SourceScope) => void;
  /**
   * 请求设置页打开的区段（data-sources-local-index 4.1：rail「管理数据源」）。
   * 由 SettingsView 消费；默认 `"appearance"`。
   */
  settingsSectionRequest: string;
  requestSettingsSection: (section: string) => void;

  reset: () => void;
  openFile: (path: string, content: string) => void;
  /**
   * 只建页签骨架（#2078）：不读盘、content 留空，按 openFile 的落格规则挂进树；
   * 内容由调用方随后用 updateTabContent 异步回填。同 path 已存在则返回其 id。
   */
  openFileSkeleton: (path: string) => string;
  newTab: () => void;
  /** 新建无标题页签；`fileKind` 缺省 markdown，传入图表类型时内容原样保留。 */
  newTabWith: (title: string, content: string, fileKind?: FileKind) => void;
  /** 在当前窗格新建浏览器页签；url 省略时用默认起始页；title 有值时
   * 覆盖域名初始标题（重启恢复回填，BR-10）。 */
  newBrowserTab: (url?: string, title?: string) => string;
  /** 回灌 browser://state 事件，更新浏览器页签运行态。 */
  updateBrowserState: (
    tabId: string,
    patch: Partial<import("../types").TabBrowserState>,
  ) => void;
  switchTab: (id: string) => void;
  closeTab: (id: string) => void;
  /**
   * 强制关闭页签（excalidraw-editor 1.3 未保存拦截的「仍然关闭」）：
   * 绕过脏页签拦截，并清掉该页签的拦截态。
   */
  forceCloseTab: (id: string) => void;
  /** 被未保存拦截挡下的页签 id；null = 无拦截。App 据此渲染确认浮层。 */
  blockedCloseTabId: string | null;
  /** 关掉未保存拦截浮层（不改页签脏态、不关页签）。 */
  dismissBlockedClose: () => void;
  /**
   * `writer` = 写入者面板 id 或 `"external"`；省略按 `"external"` 处理。
   * 返回写入后的 `contentRevision`（内容未变时即原值），供写入方登记「已应用」。
   */
  updateContent: (content: string, writer?: string) => number;
  updateTabContent: (tabId: string, content: string, writer?: string) => number;
  /**
   * 首键立即把页签标脏，但不碰内容 / 修订号 / 写入者。
   *
   * 节流期间 store 快照滞后于 live 视图（ADR 0003），`dirty` 是唯一需要「立即」
   * 的信号：自动保存与状态栏都读它。已是脏页签时返回原对象，避免无谓重渲染。
   */
  markTabDirty: (tabId: string) => void;
  /**
   * 显式设置页签脏态（excalidraw-editor 1.3）：编辑画布脏生命周期由 ExcalidrawEditor
   * 同步进 store（进入 false / 交互 true / 保存 false / 卸载 false），供 TabBar 圆点与
   * 未保存关闭拦截读取。幂等：值未变时不动对象。
   */
  setTabDirty: (tabId: string, dirty: boolean) => void;
  /** 用磁盘内容覆盖页签内容（刷新）：内容以磁盘为准，页签回到干净态。
   *  force=true 时即使内容与内存一致也推修订号（编辑器同步 effect 重灌视图）。 */
  refreshTabContent: (
    tabId: string,
    content: string,
    writer?: string,
    opts?: { force?: boolean },
  ) => number;
  renameTab: (tabId: string, title: string) => void;
  /** 只改页签标题，不回写文档（面板改标题的正向同步）。 */
  setTabTitle: (tabId: string, title: string) => void;
  /** 文件在磁盘上被移动后，同步页签的路径与标题。 */
  setTabPath: (tabId: string, path: string) => void;
  /** 登记临时文档句柄（票 2.1）：经界面打开文件后由宿主签发，只读、只对当前文档。 */
  setTabDocumentHandle: (
    tabId: string,
    handle: import("../types").DocumentHandle,
  ) => void;
  setEditorMode: (mode: EditorMode) => void;
  setReadingMode: (on: boolean) => void;
  setImmersiveChromeVisible: (v: boolean) => void;
  setImmersivePeekPaneId: (id: string | null) => void;
  setTabDragActive: (v: boolean) => void;
  updateScrollPos: (
    tabId: string,
    scrollPos: number,
    contentHeight: number,
  ) => void;
  setScrollPositions: (positions: Record<string, ScrollPosition>) => void;
  setEmbedScrollPos: (
    key: string,
    scrollPos: number,
    contentHeight: number,
  ) => void;
  setEmbedScrollPositions: (positions: Record<string, ScrollPosition>) => void;
  /** 内嵌白板「编辑」请求：打开该路径页签并进入编辑态（excalidraw-editor 2.4；1.3 入口移入官方菜单）。 */
  excalidrawEditRequest: string | null;
  requestExcalidrawEdit: (path: string) => void;
  consumeExcalidrawEditRequest: (path: string) => void;
  /**
   * 白板编辑会话（excalidraw-editor-4 1.7 / D7a）：按页签 id 记忆「是否处于
   * 编辑态」。`ExcalidrawViewer` 的 `editing` 曾是组件本地 state，切应用内
   * 浏览器页签 / 重挂载即丢 → 回到只读预览。提升到 store 后，切页签（keep-alive
   * 隐藏而非卸载）与 LRU 淘汰重挂都能恢复编辑态；页签关闭时清空。
   */
  excalidrawEditSessions: Record<string, boolean>;
  setExcalidrawEditSession: (tabId: string, editing: boolean) => void;
  /**
   * 白板编辑草稿（1.7 / D7a）：按页签 id 存最近一次未保存场景（官方序列化 JSON
   * + 进入编辑时的磁盘 sha）。切页签 / 浏览器页签激活会卸载编辑宿主，切回时
   * 用草稿恢复，避免未保存内容丢失。保存成功 / 退出编辑时清空。
   */
  excalidrawDrafts: Record<
    string,
    { content: string; baseSha256: string; format: string }
  >;
  setExcalidrawDraft: (
    tabId: string,
    draft: { content: string; baseSha256: string; format: string } | null,
  ) => void;
  /**
   * 待导入素材库（1.7 / D7b）：addLibrary 深链到达时若当前无编辑中的白板，
   * 先存这里，等用户进入编辑态后由 `ExcalidrawEditor` 消费导入。
   */
  pendingLibraryImport: { libraryUrl: string; idToken: string | null } | null;
  setPendingLibraryImport: (
    pending: { libraryUrl: string; idToken: string | null } | null,
  ) => void;
  setMediaPlaylists: (playlists: Record<string, MediaPlaylistEntry[]>) => void;
  setMediaPlaylist: (dir: string, entries: MediaPlaylistEntry[]) => void;
  markClean: () => void;
  toggleLeftSidebar: () => void;
  toggleRightSidebar: () => void;
  setSidebarLeftVisible: (v: boolean) => void;
  setSidebarRightVisible: (v: boolean) => void;
  addRecentFile: (path: string, title: string, excerpt?: string) => void;
  mergeRecentFiles: (incoming: RecentFile[]) => void;
  setScene: (scene: Scene) => void;
  setGridTypeFilter: (kind: FileTypeKind | null) => void;
  setGridQuery: (query: string) => void;
  setGridSort: (sort: GridSort) => void;
  setGridGroup: (group: GridGroupMode) => void;
  setGridPinnedOnly: (only: boolean) => void;
  setGridSelectedPath: (path: string | null) => void;
  togglePinnedPath: (path: string) => void;
  clearRecentFiles: () => void;
  // Split actions
  splitTab: (tabId: string, direction: SplitDirection) => void;
  unsplit: () => void;
  moveTabToSplit: (tabId: string) => void;
  moveTabToMain: (tabId: string) => void;
  setSplitEditorMode: (mode: EditorMode) => void;
  setSplitActiveTab: (id: string) => void;
  setSplitRatio: (direction: SplitDirection, ratio: number) => void;
  setSplitRatios: (ratios: { horizontal?: number; vertical?: number }) => void;
  // Pane 递归树 actions（layout-portal 3.1）
  splitPane: (dir: PaneDir) => void;
  /** 在 tabId 所在格的指定方向新建一格，并把该页签搬进去（页签右键分栏）。 */
  splitPaneWithTab: (dir: PaneDir, tabId: string) => void;
  /** 页签迁移四向：把页签移到目标侧新格（左 / 上 = 新格在左 / 上）。 */
  moveTabToSide: (tabId: string, side: PaneSide) => void;
  closePane: (leafId: string) => void;
  focusPane: (id: string) => void;
  toggleFullscreenPane: () => void;
  setPaneRatio: (branchId: string, ratio: number) => void;
  setPaneEditorMode: (leafId: string, mode: EditorMode) => void;
  reorderPaneTabs: (leafId: string, from: number, to: number) => void;
  /** 把页签移到目标格；源格与目标格相同则只聚焦。不删空源格。 */
  moveTabToPane: (tabId: string, targetLeafId: string) => void;
  restorePaneLayout: (root: PaneLayout, focusedId: string) => void;
  collapsePanes: () => void;
  autoLayoutPanes: () => void;
  paneLayoutJson: () => string;
  // 拖拽换位 actions（layout-portal 5.1）
  swapPanes: (a: string, b: string) => void;
  movePane: (sourceId: string, targetId: string, side: PaneSide) => void;
  movePaneToRoot: (sourceId: string, side: PaneSide) => void;
  dropFileOnPane: (
    path: string,
    content: string,
    targetLeafId: string,
    side: PaneSide,
  ) => void;
  setDragPaneSource: (id: string | null) => void;
  setDraggingFilePath: (path: string | null) => void;
  // 阅读空间栏 actions（layout-portal 6.1）
  setRailState: (state: RailState) => void;
  toggleRailPin: () => void;
  /** 手动收起（写 railHidden 记忆）；与自动规则区分。 */
  collapseRail: () => void;
  /** 手动展开（清 railHidden 记忆）。 */
  expandRail: () => void;
  /**
   * 按自动默认规则刷新栏态（data-sources-local-index / design D6）。
   * width = 窗口内宽；hasSource = 有当前数据源；firstEnter = 会话内首次进入工作区。
   * 手动隐藏记忆优先（readRailHidden）。
   */
  applyAutoRailState: (
    width: number,
    hasSource: boolean,
    firstEnter: boolean,
  ) => void;
  setRailLayout: (layout: RailLayout) => void;
  setRailDensity: (density: RailDensity) => void;
  setRailCardHeight: (height: number) => void;
  openRailSearch: () => void;
  closeRailSearch: () => void;
  setRailQuery: (query: string) => void;
  setRailSection: (section: RailSection) => void;
  setRailChip: (chip: RailChipKind) => void;
  saveRailViewSpec: () => void;

  // ── 悬浮预览窗（change layout-portal / 8.1）──
  /** 当前悬浮预览窗；null = 不显示。瞬态，不持久化（重开回默认锚定）。 */
  preview: PreviewState | null;
  /** 已钉住的悬浮窗；钉住后继续打开新窗不会替换这些实例。 */
  pinnedPreviews: PreviewState[];
  /** 双轨开关：阅读空间悬停 / 网格触发方式 / 总开关。持久化到 Rust `preview_settings`。 */
  previewSettings: PreviewSettings;
  openPreview: (payload: Omit<PreviewState, "pinned" | "id">) => void;
  closePreview: (id?: string) => void;
  movePreview: (
    id: string,
    x: number,
    y: number,
    flippedX: boolean,
    flippedY: boolean,
  ) => void;
  resizePreviewTo: (
    id: string,
    rect: { x: number; y: number; w: number; h: number },
    flippedX: boolean,
    flippedY: boolean,
  ) => void;
  togglePreviewPin: (id?: string) => void;
  setPreviewSettings: (patch: Partial<PreviewSettings>) => void;
  togglePreviewEnabled: () => void;

  // ── AI 视图规格（change layout-portal / 9.1）──
  /** AI 可改写的整体视图规格；唯一真相，镜像到 rail/preview/editor 各域。 */
  viewSpec: ViewSpec;
  /** 整体写入（归一化 + 夹取）并镜像各域。 */
  setViewSpec: (spec: ViewSpec) => void;
  /** 在现有规格上叠加补丁并镜像各域。 */
  applyViewSpec: (patch: Partial<ViewSpec>) => void;
  /** 返回当前规格快照（供持久化）。 */
  captureViewSpec: () => ViewSpec;
}

let previewSeq = 0;
function nextPreviewId(): string {
  previewSeq += 1;
  return `preview-${Date.now().toString(36)}-${previewSeq}`;
}

/**
 * 关闭页签的实际收口（excalidraw-editor 1.3 把 closeTab 的拦截判断前移后抽出）：
 * 媒体源停止 / 静音与缩放记忆清理 / 从格移除 / 必要时删格并移焦点。
 * `closeTab` 与 `forceCloseTab` 共用，避免两条关闭路径行为漂移。
 */
function performClose(
  set: (partial: Partial<AppStore>) => void,
  get: () => AppStore,
  id: string,
): void {
  const state = get();
  // 关闭的页签正是当前媒体源 → 立即停止并释放，否则播放器在后台继续放。
  // 媒体源按文件路径标识，因此无论该页签在哪个格、是否聚焦都能命中。
  const closedTab = state.tabs[id];
  if (closedTab?.path) {
    mediaPlayer.stop(closedTab.path);
    // 静音状态按文件记录，页签关闭即清理，避免重开同一文件残留静音。
    clearMediaMuted(closedTab.path);
  }
  // 页签关闭即清掉其查看器缩放记忆；重开同一文件回到新打开大小。
  clearViewerSessionMemory(id);
  // 编辑会话随页签关闭清空（1.7 / D7a）：重开同一文件回到只读预览。
  const sessions = get().excalidrawEditSessions;
  if (sessions[id]) {
    set({
      excalidrawEditSessions: Object.fromEntries(
        Object.entries(sessions).filter(([tabId]) => tabId !== id),
      ),
    });
  }
  // 草稿随页签关闭清空（1.7 / D7a）：重开同一文件不恢复旧草稿。
  const drafts = get().excalidrawDrafts;
  if (drafts[id]) {
    set({
      excalidrawDrafts: Object.fromEntries(
        Object.entries(drafts).filter(([tabId]) => tabId !== id),
      ),
    });
  }
  const { [id]: _removed, ...remaining } = state.tabs;
  const leaf = leafOfTab(state.paneRoot, id);

  // 页签不在任何格（历史遗留）：只处理 tabs / activeTabId
  if (!leaf) {
    let activeTabId = state.activeTabId;
    if (activeTabId === id) {
      const remainingIds = Object.keys(remaining);
      activeTabId = remainingIds.length > 0 ? remainingIds[0] : null;
    }
    set({ tabs: remaining, activeTabId });
    return;
  }

  const newTabs = leaf.tabs.filter((t) => t !== id);
  let paneRoot: PaneLayout;
  let focusedPaneId = state.focusedPaneId;

  if (newTabs.length === 0 && state.paneRoot.type !== "leaf") {
    // 关掉该格最后一签：删格，兄弟扩展，焦点移到兄弟
    const sibling = siblingLeafId(state.paneRoot, leaf.id);
    const { root } = removeLeaf(state.paneRoot, leaf.id);
    paneRoot = root;
    focusedPaneId =
      state.focusedPaneId === leaf.id
        ? (sibling ?? listLeaves(root)[0]?.id ?? "main")
        : state.focusedPaneId;
  } else {
    let activeTabId = leaf.activeTabId;
    if (activeTabId === id) activeTabId = newTabs[0] ?? null;
    paneRoot = updateLeaf(state.paneRoot, leaf.id, {
      tabs: newTabs,
      activeTabId,
    });
  }

  // 扁平 activeTabId 始终镜像聚焦格
  const activeTabId = findLeaf(paneRoot, focusedPaneId)?.activeTabId ?? null;
  set({ tabs: remaining, activeTabId, paneRoot, focusedPaneId });
}

const initialState = {
  activeTabId: null as string | null,
  tabs: {} as Record<string, Tab>,
  sidebarLeftVisible: true,
  sidebarRightVisible: false,
  readingMode: false,
  immersiveChromeVisible: false,
  immersivePeekPaneId: null,
  tabDragActive: false,
  scrollPositions: {} as Record<string, ScrollPosition>,
  embedScrollPositions: {} as Record<string, ScrollPosition>,
  excalidrawEditRequest: null as string | null,
  excalidrawEditSessions: {} as Record<string, boolean>,
  excalidrawDrafts: {} as Record<
    string,
    { content: string; baseSha256: string; format: string }
  >,
  pendingLibraryImport: null as {
    libraryUrl: string;
    idToken: string | null;
  } | null,
  mediaPlaylists: {} as Record<string, MediaPlaylistEntry[]>,
  recentFiles: [] as RecentFile[],
  scene: "portal" as Scene,
  gridTypeFilter: null as FileTypeKind | null,
  gridQuery: "",
  gridSort: "recent" as GridSort,
  gridGroup: "time" as GridGroupMode,
  gridPinnedOnly: false,
  gridSelectedPath: null as string | null,
  pinnedPaths: [] as string[],
  splitDirection: null as SplitDirection | null,
  splitTabIds: [] as string[],
  splitActiveTabId: null as string | null,
  splitEditorMode: "preview" as EditorMode,
  horizontalSplitRatio: 0.5,
  verticalSplitRatio: 0.5,
  blockedCloseTabId: null as string | null,
  paneRoot: createRootLeaf() as PaneLayout,
  focusedPaneId: "main",
  lastTabsPaneId: "main",
  fullscreenPaneId: null as string | null,
  dragPaneSourceId: null as string | null,
  draggingFilePath: null as string | null,
  railState: "collapsed" as RailState,
  railPinned: false,
  railLayout: DEFAULT_RAIL_VIEW_SPEC.layout,
  railDensity: DEFAULT_RAIL_VIEW_SPEC.density,
  railCardHeight: DEFAULT_RAIL_VIEW_SPEC.cardHeight ?? DENSITY_HEIGHT.card,
  railSearchOpen: false,
  railQuery: "",
  railSection: "data" as RailSection,
  railChip: "all" as RailChipKind,
  railViewSpec: { ...DEFAULT_RAIL_VIEW_SPEC },
  sources: [] as Source[],
  currentSourceId: null as SourceScope,
  settingsSectionRequest: "appearance",
  preview: null as PreviewState | null,
  pinnedPreviews: [] as PreviewState[],
  previewSettings: { ...DEFAULT_PREVIEW_SETTINGS },
  viewSpec: { ...DEFAULT_VIEW_SPEC },
};

export const useStore = create<AppStore>((set, get) => ({
  ...initialState,

  reset: () => set(initialState),
  openFile: (path: string, content: string) => {
    const state = get();

    // Check if tab for this path already exists
    const existing = Object.values(state.tabs).find((t) => t.path === path);
    if (existing) {
      const hostLeaf =
        leafOfTab(state.paneRoot, existing.id) ??
        tabsHostLeaf(state.paneRoot, state.focusedPaneId, state.lastTabsPaneId);
      const paneRoot = hostLeaf
        ? updateLeaf(state.paneRoot, hostLeaf.id, {
            tabs: hostLeaf.tabs.includes(existing.id)
              ? hostLeaf.tabs
              : [...hostLeaf.tabs, existing.id],
            activeTabId: existing.id,
            editorMode: existing.editorMode,
          })
        : state.paneRoot;
      // 重开同一路径：磁盘内容可能已变（普通 md ↔ 裸 md 白板互转），按内容重判
      // 类型，避免页签停留在旧 fileKind（1.3 / D4）。
      const fileKind = detectFileKindWithContent(path, content);
      set({
        tabs: {
          ...state.tabs,
          [existing.id]: {
            ...withTabContent(existing, content, "external", false),
            fileKind,
          },
        },
        activeTabId: existing.id,
        focusedPaneId: hostLeaf?.id ?? state.focusedPaneId,
        paneRoot,
        scene: "workspace",
        // 重开已存在的文件也要把它顶到最近列表最前：否则"最近"会停留在很久以前
        recentFiles: [
          {
            path,
            title: existing.title,
            openedAt: new Date().toISOString(),
            excerpt: excerptOf(content, path),
          },
          ...state.recentFiles.filter((f) => f.path !== path),
        ].slice(0, 10),
      });
      return;
    }

    const fileKind = detectFileKindWithContent(path, content);
    const title = extractFileName(path);
    const id = generateId();

    // 代码类与脚本默认编辑模式（C-1 源码打开）；媒体类恒预览；阅读类保持预览
    const ext = path.includes(".") ? path.split(".").pop()!.toLowerCase() : "";
    const defaultEditorMode: EditorMode =
      CODE_KINDS.includes(fileKind) || SCRIPT_EXTENSIONS.has(ext)
        ? "edit"
        : "preview";

    const tab: Tab = {
      id,
      title,
      path,
      fileKind,
      content,
      dirty: false,
      editorMode: defaultEditorMode,
      scrollPos: 0,
      contentHeight: 0,
      contentRevision: 0,
      lastWriter: "external",
    };

    // 新页签只落普通栏：AI 停靠栏不接收文件页签（#453）
    const hostLeaf = tabsHostLeaf(
      state.paneRoot,
      state.focusedPaneId,
      state.lastTabsPaneId,
    );
    let paneRoot = state.paneRoot;
    if (hostLeaf) {
      paneRoot = updateLeaf(state.paneRoot, hostLeaf.id, {
        editorMode: defaultEditorMode,
      });
      paneRoot = addTab(paneRoot, hostLeaf.id, id);
    }

    set({
      tabs: { ...state.tabs, [id]: tab },
      activeTabId: id,
      focusedPaneId: hostLeaf?.id ?? state.focusedPaneId,
      paneRoot,
      // 打开文件即离开门户（Layout Portal §1 场景图）
      scene: "workspace",
      recentFiles: [
        {
          path,
          title,
          openedAt: new Date().toISOString(),
          excerpt: excerptOf(content, path),
        },
        ...state.recentFiles.filter((f) => f.path !== path),
      ].slice(0, 10),
    });
  },

  openFileSkeleton: (path: string) => {
    const state = get();
    const existing = Object.values(state.tabs).find((t) => t.path === path);
    if (existing) return existing.id;

    const fileKind = detectFileKind(path);
    const ext = path.includes(".") ? path.split(".").pop()!.toLowerCase() : "";
    const id = generateId();
    const tab: Tab = {
      id,
      title: extractFileName(path),
      path,
      fileKind,
      content: "",
      dirty: false,
      editorMode:
        CODE_KINDS.includes(fileKind) || SCRIPT_EXTENSIONS.has(ext)
          ? "edit"
          : "preview",
      scrollPos: 0,
      contentHeight: 0,
      contentRevision: 0,
      lastWriter: "external",
    };

    // 落格规则与 openFile 同源：新页签只落普通栏（AI 停靠栏不接收文件页签）
    const hostLeaf = tabsHostLeaf(
      state.paneRoot,
      state.focusedPaneId,
      state.lastTabsPaneId,
    );
    let paneRoot = state.paneRoot;
    if (hostLeaf) {
      paneRoot = updateLeaf(state.paneRoot, hostLeaf.id, {
        editorMode: tab.editorMode,
      });
      paneRoot = addTab(paneRoot, hostLeaf.id, id);
    }

    set({
      tabs: { ...state.tabs, [id]: tab },
      activeTabId: id,
      focusedPaneId: hostLeaf?.id ?? state.focusedPaneId,
      paneRoot,
      scene: "workspace",
    });
    return id;
  },

  switchTab: (id: string) => {
    const state = get();
    const leaf = leafOfTab(state.paneRoot, id);
    if (!leaf) {
      set({ activeTabId: id });
      return;
    }
    const tab = state.tabs[id];
    set({
      activeTabId: id,
      focusedPaneId: leaf.id,
      paneRoot: updateLeaf(state.paneRoot, leaf.id, {
        activeTabId: id,
        editorMode: tab ? tab.editorMode : leaf.editorMode,
      }),
    });
  },

  closeTab: (id: string) => {
    const state = get();
    const tab = state.tabs[id];
    // 编辑态未保存拦截（excalidraw 1.3 / drawio 1.3）：脏页签直接关闭被挡下，
    // 改渲染确认浮层。只挡编辑类（只读类其余页签不受影响）；forceCloseTab 绕过。
    if (
      tab &&
      (tab.fileKind === "excalidraw" || tab.fileKind === "drawio") &&
      tab.dirty
    ) {
      if (state.blockedCloseTabId !== id) {
        set({ blockedCloseTabId: id });
      }
      return;
    }
    performClose(set, get, id);
  },

  forceCloseTab: (id: string) => {
    const state = get();
    if (state.blockedCloseTabId === id) {
      set({ blockedCloseTabId: null });
    }
    performClose(set, get, id);
  },

  dismissBlockedClose: () => set({ blockedCloseTabId: null }),

  updateContent: (content, writer = "external") => {
    const state = get();
    const { activeTabId, tabs } = state;
    if (!activeTabId) return 0;

    const tab = tabs[activeTabId];
    if (!tab) return 0;

    const next = withTabContent(tab, content, writer, true);
    set({ tabs: { ...tabs, [activeTabId]: next } });
    return next.contentRevision ?? 0;
  },

  updateTabContent: (tabId, content, writer = "external") => {
    const { tabs } = get();
    const tab = tabs[tabId];
    if (!tab) return 0;
    const next = withTabContent(tab, content, writer, true);
    set({ tabs: { ...tabs, [tabId]: next } });
    return next.contentRevision ?? 0;
  },

  refreshTabContent: (tabId, content, writer = "external", opts) => {
    const { tabs } = get();
    const tab = tabs[tabId];
    if (!tab) return 0;
    const next = withTabContent(
      tab,
      content,
      writer,
      false,
      opts?.force === true,
    );
    set({ tabs: { ...tabs, [tabId]: next } });
    return next.contentRevision ?? 0;
  },

  markTabDirty: (tabId) => {
    const { tabs } = get();
    const tab = tabs[tabId];
    // 已经脏：返回原对象，不触发订阅者（与 withTabContent 的等值早退同源）。
    if (!tab || tab.dirty) return;
    set({ tabs: { ...tabs, [tabId]: { ...tab, dirty: true } } });
  },

  setTabDirty: (tabId, dirty) => {
    const { tabs, blockedCloseTabId } = get();
    const tab = tabs[tabId];
    // 页签回到干净态（保存成功 / 退出编辑）时，未保存关闭拦截浮层一并收起。
    const nextBlocked =
      !dirty && blockedCloseTabId === tabId ? null : blockedCloseTabId;
    if (tab && tab.dirty !== dirty) {
      set({
        tabs: { ...tabs, [tabId]: { ...tab, dirty } },
        blockedCloseTabId: nextBlocked,
      });
    } else if (nextBlocked !== blockedCloseTabId) {
      set({ blockedCloseTabId: nextBlocked });
    }
  },

  renameTab: (tabId: string, title: string) => {
    const next = title.trim();
    if (!next) return;
    get().setTabTitle(tabId, next);
  },

  setTabTitle: (tabId: string, title: string) => {
    const { tabs } = get();
    const tab = tabs[tabId];
    if (!tab) return;
    const next = title.trim() || tab.title;
    const stem = splitStemExt(next).stem;
    const parsed = parseFrontmatter(tab.content);
    const titleField = parsed.present
      ? findTitleField(
          parsed.fields,
          useEditorStore.getState().config.propAliasMap,
        )
      : undefined;
    const needDoc = !!titleField && titleField.value !== stem;
    if (next === tab.title && !needDoc) return;
    const content = needDoc
      ? setFrontmatterField(tab.content, titleField.key, stem).text
      : tab.content;
    set({
      tabs: {
        ...tabs,
        [tabId]: {
          ...withTabContent(
            tab,
            content,
            "external",
            tab.dirty || content !== tab.content,
          ),
          title: next,
        },
      },
    });
  },

  setTabDocumentHandle: (tabId, handle) => {
    const { tabs } = get();
    const tab = tabs[tabId];
    if (!tab) return;
    set({ tabs: { ...tabs, [tabId]: { ...tab, documentHandle: handle } } });
  },

  setTabPath: (tabId, path) => {
    const { tabs } = get();
    const tab = tabs[tabId];
    if (!tab) return;
    const title = path.split("/").pop() || tab.title;
    // #2337：类型覆盖按路径持久，改路径（保存为新文件 / 重命名）时迁移到新键，
    // 否则旧键被孤立、新键为空，标签 / 多选 / 电话等类型回落为推断列表。
    migrateDocFieldTypes(tab.path ?? tab.id, path);
    set({
      tabs: { ...tabs, [tabId]: { ...tab, path, title, dirty: false } },
    });
  },

  setEditorMode: (mode: EditorMode) => {
    const state = get();
    const { activeTabId, tabs } = state;
    if (!activeTabId) return;

    const tab = tabs[activeTabId];
    if (!tab) return;
    if (isMediaKind(tab.fileKind)) return;

    const leaf = findLeaf(state.paneRoot, state.focusedPaneId);
    const paneRoot =
      leaf && leaf.activeTabId === activeTabId
        ? updateLeaf(state.paneRoot, leaf.id, { editorMode: mode })
        : state.paneRoot;

    set({
      tabs: {
        ...tabs,
        [activeTabId]: { ...tab, editorMode: mode },
      },
      paneRoot,
    });
  },

  setReadingMode: (on: boolean) => {
    set({
      readingMode: on,
      immersiveChromeVisible: false,
      immersivePeekPaneId: null,
    });
  },

  setImmersiveChromeVisible: (v: boolean) => {
    set({ immersiveChromeVisible: v });
  },

  setImmersivePeekPaneId: (id) => set({ immersivePeekPaneId: id }),

  setTabDragActive: (v: boolean) => {
    set({ tabDragActive: v });
  },

  updateScrollPos: (
    tabId: string,
    scrollPos: number,
    contentHeight: number,
  ) => {
    const { tabs, scrollPositions } = get();
    const tab = tabs[tabId];
    if (!tab) return;

    const patch: Record<string, Tab> = {
      [tabId]: { ...tab, scrollPos, contentHeight },
    };
    const scrollPatch: Record<string, ScrollPosition> = {};
    if (tab.path) {
      scrollPatch[tab.path] = { scrollPos, contentHeight };
    }
    set({
      tabs: { ...tabs, ...patch },
      scrollPositions: { ...scrollPositions, ...scrollPatch },
    });
  },

  setScrollPositions: (positions: Record<string, ScrollPosition>) => {
    // bug #1494：内容相等时保持既有引用，避免重载路径反复触发持久化 effect
    // （引用变 → scheduleSave → 写盘 → watcher → 重载的自持环）。
    if (sameScrollPositions(get().scrollPositions, positions)) return;
    set({ scrollPositions: positions });
  },

  setEmbedScrollPos: (key, scrollPos, contentHeight) => {
    if (!key) return;
    set((s) => ({
      embedScrollPositions: {
        ...s.embedScrollPositions,
        [key]: { scrollPos, contentHeight },
      },
    }));
  },

  setEmbedScrollPositions: (positions: Record<string, ScrollPosition>) => {
    // 同 setScrollPositions：内容相等时保持既有引用（bug #1494）。
    if (sameScrollPositions(get().embedScrollPositions, positions)) return;
    set({ embedScrollPositions: positions });
  },

  requestExcalidrawEdit: (path) => set({ excalidrawEditRequest: path }),

  consumeExcalidrawEditRequest: (path) => {
    if (get().excalidrawEditRequest !== path) return;
    set({ excalidrawEditRequest: null });
  },

  setExcalidrawEditSession: (tabId, editing) => {
    const sessions = get().excalidrawEditSessions;
    if (editing === !!sessions[tabId]) return;
    set({
      excalidrawEditSessions: editing
        ? { ...sessions, [tabId]: true }
        : Object.fromEntries(
            Object.entries(sessions).filter(([id]) => id !== tabId),
          ),
    });
  },

  setExcalidrawDraft: (tabId, draft) => {
    const drafts = get().excalidrawDrafts;
    const next = { ...drafts };
    if (draft) next[tabId] = draft;
    else delete next[tabId];
    if (Object.keys(next).length === Object.keys(drafts).length && !draft)
      return;
    set({ excalidrawDrafts: next });
  },

  setPendingLibraryImport: (pending) => set({ pendingLibraryImport: pending }),

  setMediaPlaylists: (playlists: Record<string, MediaPlaylistEntry[]>) => {
    // 同 setScrollPositions：内容相等时保持既有引用（bug #1494）。
    if (sameMediaPlaylists(get().mediaPlaylists, playlists)) return;
    set({ mediaPlaylists: playlists });
  },

  setMediaPlaylist: (dir: string, entries: MediaPlaylistEntry[]) => {
    if (!dir) return;
    set((s) => ({
      mediaPlaylists: { ...s.mediaPlaylists, [dir]: entries },
    }));
  },

  markClean: () => {
    const state = get();
    const { activeTabId, tabs } = state;
    if (!activeTabId) return;
    const tab = tabs[activeTabId];
    if (!tab) return;
    set({
      tabs: {
        ...tabs,
        [activeTabId]: { ...tab, dirty: false },
      },
    });
  },

  newTab: () => {
    const spec = getNewDocSpec();
    const date = todayStamp();
    const title = (spec.filenamePattern.trim() || "未命名")
      .replace(/\{\{date\}\}/g, date)
      .replace(/\{date\}/g, date);
    get().newTabWith(title, spec.initialContent);
  },

  newTabWith: (
    title: string,
    content: string,
    fileKind: FileKind = "markdown",
  ) => {
    const state = get();
    const id = generateId();
    const body =
      fileKind === "markdown" && content.trim() === ""
        ? newDocFrontmatter(new Date())
        : content;
    const tab: Tab = {
      id,
      title,
      path: null,
      fileKind,
      content: body,
      dirty: false,
      editorMode: "edit",
      scrollPos: 0,
      contentHeight: 0,
      contentRevision: 0,
      lastWriter: "external",
    };
    const hostLeaf = tabsHostLeaf(
      state.paneRoot,
      state.focusedPaneId,
      state.lastTabsPaneId,
    );
    let paneRoot = state.paneRoot;
    if (hostLeaf) {
      paneRoot = updateLeaf(state.paneRoot, hostLeaf.id, {
        editorMode: "edit",
      });
      paneRoot = addTab(paneRoot, hostLeaf.id, id);
    }
    set({
      tabs: { ...state.tabs, [id]: tab },
      activeTabId: id,
      focusedPaneId: hostLeaf?.id ?? state.focusedPaneId,
      paneRoot,
      scene: "workspace",
    });
    // 新建文档默认显隐（第七轮回滚 #2670）：新文档只有托管日期，面板默认显示
    // （由 DocPropertyBar 仅日期逻辑折叠）。`newDocVisible` 显式设为隐藏时以其
    // 为准；恢复入口 = ⌘⇧Y 与页签信息窗的「显示字段」。
    useDocPropertyPanelStore
      .getState()
      .setHidden(
        id,
        !(useEditorStore.getState().config.propertyBar?.newDocVisible ?? true),
      );
  },

  newBrowserTab: (url?: string, title?: string) => {
    const state = get();
    const id = generateId();
    // BR-21 初始页（browser-batch7）：调用方未指定 URL 时读 browserHome——
    // 有配置直达主页，无配置建 path 为空的初始页页签（不创建子 webview，
    // BrowserView 渲染 BrowserStartPage，首次导航时才 ensure）。
    const home = useEditorStore.getState().config.browserHome?.trim() ?? "";
    const target = url ?? (home !== "" ? home : "");
    // 初始标题：恢复回填的历史标题 > URL 域名（重启恢复的非激活页签在
    // 子 webview 加载出 title 事件前不再显示笼统的「浏览器」）；初始页为
    // 「新标签页」。
    const initialTitle = title?.trim()
      ? title.trim()
      : target !== ""
        ? browserTabTitle(target)
        : "新标签页";
    const tab: Tab = {
      id,
      title: initialTitle,
      path: target,
      fileKind: "browser",
      content: "",
      dirty: false,
      editorMode: "preview",
      scrollPos: 0,
      contentHeight: 0,
      contentRevision: 0,
      lastWriter: "external",
      browserState: {
        url: target,
        title: initialTitle,
        loading: target !== "",
        canGoBack: false,
        canGoForward: false,
      },
    };
    const hostLeaf = tabsHostLeaf(
      state.paneRoot,
      state.focusedPaneId,
      state.lastTabsPaneId,
    );
    let paneRoot = state.paneRoot;
    if (hostLeaf) {
      paneRoot = addTab(paneRoot, hostLeaf.id, id);
    }
    set({
      tabs: { ...state.tabs, [id]: tab },
      activeTabId: id,
      focusedPaneId: hostLeaf?.id ?? state.focusedPaneId,
      paneRoot,
      scene: "workspace",
    });
    return id;
  },

  updateBrowserState: (tabId, patch) => {
    const state = get();
    const tab = state.tabs[tabId];
    if (!tab || tab.fileKind !== "browser") return;
    const next: Tab = {
      ...tab,
      // path 跟随当前 URL（BR-10 会话恢复）：paneLayout 序列化按 path 存，
      // 不跟随则重启只能还原初始 URL 而非最后访问页。
      ...(patch.url ? { path: patch.url } : {}),
      browserState: {
        ...(tab.browserState ?? {
          url: tab.path ?? DEFAULT_BROWSER_URL,
          title: tab.title,
          loading: false,
          canGoBack: false,
          canGoForward: false,
        }),
        ...patch,
      },
    };
    // 标题跟随页面。
    if (patch.title) next.title = patch.title;
    set({ tabs: { ...state.tabs, [tabId]: next } });
  },

  toggleLeftSidebar: () =>
    set((s) => ({ sidebarLeftVisible: !s.sidebarLeftVisible })),

  toggleRightSidebar: () =>
    set((s) => ({ sidebarRightVisible: !s.sidebarRightVisible })),

  setSidebarLeftVisible: (v: boolean) => set({ sidebarLeftVisible: v }),
  setSidebarRightVisible: (v: boolean) => set({ sidebarRightVisible: v }),

  setScene: (scene: Scene) => set({ scene }),
  setGridTypeFilter: (kind: FileTypeKind | null) =>
    set({ gridTypeFilter: kind }),
  setGridQuery: (query: string) => set({ gridQuery: query }),
  setGridSort: (sort: GridSort) =>
    set((s) => ({
      gridSort: sort,
      // 同步回 viewSpec，避免之后配置重载（setViewSpec）把用户手选的排序悄悄改掉
      viewSpec: { ...s.viewSpec, gridSort: sort },
    })),
  setGridGroup: (group: GridGroupMode) =>
    set((s) => ({
      gridGroup: group,
      // 同步回 viewSpec，避免之后配置重载（setViewSpec）把用户手选的分组悄悄改掉
      viewSpec: {
        ...s.viewSpec,
        themeGroups: group === "theme",
        gridGrouping:
          group === "type" ? "type" : group === "time" ? "time" : "none",
      },
    })),
  setGridPinnedOnly: (only: boolean) => set({ gridPinnedOnly: only }),
  setGridSelectedPath: (path: string | null) => set({ gridSelectedPath: path }),
  togglePinnedPath: (path: string) =>
    set((s) => ({
      pinnedPaths: s.pinnedPaths.includes(path)
        ? s.pinnedPaths.filter((p) => p !== path)
        : [...s.pinnedPaths, path],
    })),

  addRecentFile: (path: string, title: string, excerpt?: string) => {
    set((s) => {
      const prev = s.recentFiles.find((f) => f.path === path);
      const filtered = s.recentFiles.filter((f) => f.path !== path);
      const entry: RecentFile = {
        path,
        title,
        openedAt: new Date().toISOString(),
        // 没带摘要时沿用已有的：调用点常常只有路径与标题，
        // 直接覆盖会把 openFile 时截下的真摘要抹掉
        excerpt: excerpt?.slice(0, 160) ?? prev?.excerpt,
      };
      return { recentFiles: [entry, ...filtered].slice(0, 10) };
    });
  },

  mergeRecentFiles: (incoming) => {
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    set((s) => ({
      recentFiles: mergeRecentFileList(s.recentFiles, incoming, 10),
    }));
  },

  clearRecentFiles: () => set({ recentFiles: [] }),

  // ── Split panel actions ──
  splitTab: (tabId: string, direction: SplitDirection) =>
    set((s) => {
      // Move the tab to the split panel
      const newSplitIds = [tabId];
      // Keep any existing split tabs that are still valid
      for (const id of s.splitTabIds) {
        if (id !== tabId && s.tabs[id] && !newSplitIds.includes(id)) {
          newSplitIds.push(id);
        }
      }
      return {
        splitDirection: direction,
        splitTabIds: newSplitIds,
        splitActiveTabId: tabId,
        // If the split tab was the main active tab, switch main to another tab
        activeTabId:
          s.activeTabId === tabId
            ? Object.keys(s.tabs).find(
                (id) => id !== tabId && !newSplitIds.includes(id),
              ) || null
            : s.activeTabId,
      };
    }),

  unsplit: () =>
    set({
      splitDirection: null,
      splitTabIds: [],
      splitActiveTabId: null,
    }),

  moveTabToSplit: (tabId: string) =>
    set((s) => {
      if (s.splitTabIds.includes(tabId)) return {};
      return {
        splitTabIds: [...s.splitTabIds, tabId],
        splitActiveTabId: tabId,
        activeTabId:
          s.activeTabId === tabId
            ? Object.keys(s.tabs).find(
                (id) => id !== tabId && !s.splitTabIds.includes(id),
              ) || null
            : s.activeTabId,
      };
    }),

  moveTabToMain: (tabId: string) =>
    set((s) => ({
      splitTabIds: s.splitTabIds.filter((id) => id !== tabId),
      splitActiveTabId:
        s.splitActiveTabId === tabId
          ? s.splitTabIds.find((id) => id !== tabId) || null
          : s.splitActiveTabId,
      activeTabId: tabId,
    })),

  setSplitEditorMode: (mode: EditorMode) => set({ splitEditorMode: mode }),

  setSplitActiveTab: (id: string) => set({ splitActiveTabId: id }),

  setSplitRatio: (direction: SplitDirection, ratio: number) => {
    const clamped = Math.max(0.1, Math.min(0.9, ratio));
    if (direction === "horizontal") {
      set({ horizontalSplitRatio: clamped });
    } else {
      set({ verticalSplitRatio: clamped });
    }
  },

  setSplitRatios: (ratios) => {
    const patch: Partial<
      Pick<AppStore, "horizontalSplitRatio" | "verticalSplitRatio">
    > = {};
    if (ratios.horizontal !== undefined) {
      patch.horizontalSplitRatio = Math.max(
        0.1,
        Math.min(0.9, ratios.horizontal),
      );
    }
    if (ratios.vertical !== undefined) {
      patch.verticalSplitRatio = Math.max(0.1, Math.min(0.9, ratios.vertical));
    }
    set(patch as Partial<AppStore>);
  },

  // ── Pane 递归树 actions（layout-portal 3.1）──

  splitPane: (dir) => {
    const state = get();
    if (!findLeaf(state.paneRoot, state.focusedPaneId)) return;
    const newLeaf = createLeaf(generatePaneId());
    // 新格为空并获得焦点 → 扁平 activeTabId 同步为 null（镜像聚焦格）
    set({
      paneRoot: splitLeaf(state.paneRoot, state.focusedPaneId, dir, newLeaf),
      focusedPaneId: newLeaf.id,
      activeTabId: newLeaf.activeTabId,
      fullscreenPaneId: null,
    });
  },

  splitPaneWithTab: (dir, tabId) => {
    const state = get();
    const source = leafOfTab(state.paneRoot, tabId);
    if (!source) return;
    const newLeaf = createLeaf(generatePaneId());
    const split = splitLeaf(state.paneRoot, source.id, dir, newLeaf);
    if (split === state.paneRoot) return;
    // 先移除源格页签再落入新格：先加后删会让同一 tabId 短暂出现在两格。
    const paneRoot = addTab(
      removeTab(split, source.id, tabId),
      newLeaf.id,
      tabId,
    );
    set({
      paneRoot,
      focusedPaneId: newLeaf.id,
      activeTabId: tabId,
      fullscreenPaneId: null,
      scene: "workspace",
    });
  },

  moveTabToSide: (tabId, side) => {
    // 右 / 下与既有 splitPaneWithTab 同语义（新格在右 / 下）；左 / 上走
    // splitLeafSide，把新格放到该侧。
    if (side === "right" || side === "bottom") {
      get().splitPaneWithTab(side === "right" ? "row" : "col", tabId);
      return;
    }
    const state = get();
    const source = leafOfTab(state.paneRoot, tabId);
    if (!source) return;
    const newLeaf = createLeaf(generatePaneId());
    const split = splitLeafSide(state.paneRoot, source.id, side, newLeaf);
    if (split === state.paneRoot) return;
    const paneRoot = addTab(
      removeTab(split, source.id, tabId),
      newLeaf.id,
      tabId,
    );
    set({
      paneRoot,
      focusedPaneId: newLeaf.id,
      activeTabId: tabId,
      fullscreenPaneId: null,
      scene: "workspace",
    });
  },

  closePane: (leafId) => {
    const state = get();
    if (state.paneRoot.type === "leaf") return;
    const leaf = findLeaf(state.paneRoot, leafId);
    if (!leaf) return;
    const sibling = siblingLeafId(state.paneRoot, leafId);
    const { root, removed } = removeLeaf(state.paneRoot, leafId);
    if (!removed) return;

    // 关格连带关掉它的页签（页签是全局记录）
    const tabs = { ...state.tabs };
    for (const t of leaf.tabs) delete tabs[t];

    const focusedPaneId =
      state.focusedPaneId === leafId
        ? (sibling ?? listLeaves(root)[0]?.id ?? "main")
        : state.focusedPaneId;
    const activeTabId = findLeaf(root, focusedPaneId)?.activeTabId ?? null;
    set({
      paneRoot: root,
      tabs,
      focusedPaneId,
      activeTabId,
      fullscreenPaneId:
        state.fullscreenPaneId === leafId ? null : state.fullscreenPaneId,
    });
  },

  moveTabToPane: (tabId, targetLeafId) => {
    const state = get();
    const source = leafOfTab(state.paneRoot, tabId);
    const target = findLeaf(state.paneRoot, targetLeafId);
    if (!source || !target) return;
    if (source.id === target.id) {
      set({
        focusedPaneId: target.id,
        activeTabId: tabId,
        scene: "workspace",
      });
      return;
    }
    // 搬走页签但保留空源格：分屏必须持久存在
    let paneRoot = removeTab(state.paneRoot, source.id, tabId);
    paneRoot = addTab(paneRoot, target.id, tabId);
    set({
      paneRoot,
      focusedPaneId: target.id,
      activeTabId: tabId,
      scene: "workspace",
    });
  },

  focusPane: (id) => {
    const state = get();
    const leaf = findLeaf(state.paneRoot, id);
    if (!leaf) return;
    set({
      focusedPaneId: id,
      activeTabId: leaf.activeTabId,
      lastTabsPaneId: id,
    });
  },

  toggleFullscreenPane: () => {
    const state = get();
    set({
      fullscreenPaneId: state.fullscreenPaneId ? null : state.focusedPaneId,
    });
  },

  setPaneRatio: (branchId, ratio) => {
    const state = get();
    set({ paneRoot: setBranchRatio(state.paneRoot, branchId, ratio) });
  },

  setPaneEditorMode: (leafId, mode) => {
    const state = get();
    const leaf = findLeaf(state.paneRoot, leafId);
    if (!leaf) return;
    const activeTab = leaf.activeTabId ? state.tabs[leaf.activeTabId] : null;
    if (activeTab && isMediaKind(activeTab.fileKind)) return;
    const tabs = activeTab
      ? { ...state.tabs, [activeTab.id]: { ...activeTab, editorMode: mode } }
      : state.tabs;
    set({
      paneRoot: updateLeaf(state.paneRoot, leafId, { editorMode: mode }),
      tabs,
    });
  },

  reorderPaneTabs: (leafId, from, to) => {
    const state = get();
    const paneRoot = reorderLeafTabs(state.paneRoot, leafId, from, to);
    if (paneRoot !== state.paneRoot) set({ paneRoot });
  },

  restorePaneLayout: (root, focusedId) => {
    const leaf = findLeaf(root, focusedId);
    // leaf 的 editorMode 来自持久化布局，tab 上的同名字段却是默认值——两者
    // 必须对齐，否则依赖 tabs[activeTabId].editorMode 的判断（轮盘热键、胶囊
    // 显隐）在恢复后全部误判为 preview（#2728 真机根因）。
    const tabs = { ...get().tabs };
    for (const l of listLeaves(root)) {
      if (!l.activeTabId) continue;
      const tab = tabs[l.activeTabId];
      if (tab && tab.editorMode !== l.editorMode) {
        tabs[l.activeTabId] = { ...tab, editorMode: l.editorMode };
      }
    }
    set({
      paneRoot: root,
      focusedPaneId: focusedId,
      fullscreenPaneId: null,
      activeTabId: leaf?.activeTabId ?? null,
      tabs,
    });
  },

  collapsePanes: () => {
    const state = get();
    const activeTab = state.activeTabId ? state.tabs[state.activeTabId] : null;
    const root: PaneLayout = {
      ...createRootLeaf(),
      tabs: Object.keys(state.tabs),
      activeTabId: state.activeTabId,
      editorMode: activeTab ? activeTab.editorMode : "preview",
    };
    set({ paneRoot: root, focusedPaneId: "main", fullscreenPaneId: null });
  },

  autoLayoutPanes: () => {
    const state = get();
    if (listLeaves(state.paneRoot).length < 2) return;
    const isMedia = (leaf: PaneLeaf) => {
      const tab = leaf.activeTabId ? state.tabs[leaf.activeTabId] : null;
      return !!tab && isMediaKind(tab.fileKind);
    };
    set({
      paneRoot: buildAutoLayout({ root: state.paneRoot, isMedia }),
      fullscreenPaneId: null,
    });
  },

  paneLayoutJson: () => {
    const { paneRoot, focusedPaneId, tabs } = get();
    const pathOf = (tabId: string | null) =>
      tabId && tabs[tabId]?.path ? tabs[tabId].path : null;
    // 浏览器页签标题随 paneLayout 持久化（BR-10）：重启恢复的非激活页签
    // 直接显示原网页标题，不再退化为域名。
    const titleOf = (tabId: string | null) => {
      const t = tabId ? tabs[tabId] : null;
      return t?.fileKind === "browser" && t.title ? t.title : null;
    };
    return JSON.stringify(
      serializeLayout(paneRoot, focusedPaneId, pathOf, titleOf),
    );
  },

  // ── 拖拽换位 actions（layout-portal 5.1）──

  swapPanes: (a, b) => {
    const state = get();
    const paneRoot = swapLeaves(state.paneRoot, a, b);
    if (paneRoot !== state.paneRoot) set({ paneRoot });
  },

  movePane: (sourceId, targetId, side) => {
    const state = get();
    const paneRoot = moveLeaf(state.paneRoot, sourceId, targetId, side);
    if (paneRoot === state.paneRoot) return;
    set({ paneRoot, focusedPaneId: sourceId, fullscreenPaneId: null });
  },

  movePaneToRoot: (sourceId, side) => {
    const state = get();
    const paneRoot = moveLeafToRoot(state.paneRoot, sourceId, side);
    if (paneRoot === state.paneRoot) return;
    set({ paneRoot, focusedPaneId: sourceId, fullscreenPaneId: null });
  },

  dropFileOnPane: (path, content, targetLeafId, side) => {
    const state = get();
    const target = findLeaf(state.paneRoot, targetLeafId);
    if (!target) return;

    const existing = Object.values(state.tabs).find((t) => t.path === path);
    const source = existing ? leafOfTab(state.paneRoot, existing.id) : null;
    const tabId = existing ? existing.id : generateId();
    const fileKind =
      existing?.fileKind ?? detectFileKindWithContent(path, content);
    const title = existing?.title ?? extractFileName(path);
    const editorMode: EditorMode =
      existing?.editorMode ??
      (CODE_KINDS.includes(fileKind) ? "edit" : "preview");
    const tab: Tab = existing
      ? { ...existing, content, dirty: false }
      : {
          id: tabId,
          title,
          path,
          fileKind,
          content,
          dirty: false,
          editorMode,
          scrollPos: 0,
          contentHeight: 0,
        };
    const tabs = { ...state.tabs, [tabId]: tab };
    const recentFiles = [
      {
        path,
        title,
        openedAt: new Date().toISOString(),
        excerpt: excerptOf(content, path),
      },
      ...state.recentFiles.filter((f) => f.path !== path),
    ].slice(0, 10);

    // 文件已经在目标格：只聚焦并切到它。绝不「先清空目标格再新建一格」——
    // 那会留下一个空格，看起来像把栏目复制了一份（#272）。
    if (existing && source?.id === target.id) {
      set({
        tabs,
        focusedPaneId: target.id,
        activeTabId: tabId,
        scene: "workspace",
        fullscreenPaneId: null,
        recentFiles,
      });
      return;
    }

    // 去重：从所有格移除该页签，保证只出现在新格。
    const stripped = mapLeaves(state.paneRoot, (leaf) => {
      if (!leaf.tabs.includes(tabId)) return leaf;
      const nextTabs = leaf.tabs.filter((t) => t !== tabId);
      const activeTabId =
        leaf.activeTabId === tabId ? (nextTabs[0] ?? null) : leaf.activeTabId;
      return { ...leaf, tabs: nextTabs, activeTabId };
    });

    const newLeaf: PaneLeaf = {
      type: "leaf",
      id: generatePaneId(),
      tabs: [tabId],
      activeTabId: tabId,
      editorMode,
    };
    let root = splitLeafSide(stripped, targetLeafId, side, newLeaf);
    // 目标格已消失（并发关闭）：保持原布局，不丢页签。
    if (root === stripped || leafCount(root) === leafCount(stripped)) {
      set({ tabs, recentFiles });
      return;
    }
    root = addTab(root, newLeaf.id, tabId);

    // 源格被搬空且不是根 → 塌缩，避免留下与目标格并排的空格。
    if (source && source.id !== target.id && root.type !== "leaf") {
      const emptied = findLeaf(root, source.id);
      if (emptied && emptied.tabs.length === 0) {
        root = removeLeaf(root, source.id).root;
      }
    }

    set({
      tabs,
      paneRoot: root,
      focusedPaneId: newLeaf.id,
      activeTabId: tabId,
      scene: "workspace",
      fullscreenPaneId: null,
      recentFiles,
    });
  },

  setDragPaneSource: (id) => set({ dragPaneSourceId: id }),

  setDraggingFilePath: (path) => set({ draggingFilePath: path }),

  // ── 阅读空间栏 actions（layout-portal 6.1）──

  setRailState: (state) =>
    set({
      railState: normalizeRailState(state),
      railPinned: normalizeRailState(state) === "pinned",
    }),

  toggleRailPin: () => {
    const { railState } = get();
    const next = nextRailState(railState, { type: "toggle-pin" });
    set({ railState: next, railPinned: next === "pinned" });
    if (next === "pinned") clearRailHidden();
    else writeRailHidden();
  },

  applyAutoRailState: (width, hasSource, firstEnter) => {
    const next = resolveAutoRailState(
      width,
      hasSource,
      firstEnter,
      readRailHidden(),
    );
    set({ railState: next, railPinned: next === "pinned" });
  },

  collapseRail: () => {
    writeRailHidden();
    set({ railState: "collapsed", railPinned: false });
  },

  expandRail: () => {
    clearRailHidden();
    set({ railState: "pinned", railPinned: true });
  },

  setRailLayout: (layout) =>
    set((s) => ({
      railLayout: layout,
      viewSpec: normalizeViewSpec(
        { ...s.viewSpec, railLayout: layout },
        s.viewSpec,
      ),
    })),

  setRailDensity: (density) =>
    set((s) => ({
      railDensity: density,
      viewSpec: normalizeViewSpec(
        { ...s.viewSpec, railDensity: density },
        s.viewSpec,
      ),
    })),

  setRailCardHeight: (height) =>
    set({ railCardHeight: clampCardHeight(height) }),

  openRailSearch: () => set({ railSearchOpen: true }),

  closeRailSearch: () => set({ railSearchOpen: false, railQuery: "" }),

  setRailQuery: (query) => set({ railQuery: query, railSearchOpen: true }),

  setRailSection: (section) => set({ railSection: section }),

  setRailChip: (chip) => set({ railChip: chip }),

  saveRailViewSpec: () => {
    const { railLayout, railDensity, railCardHeight } = get();
    // 卡片高度只在卡片档有意义；紧凑/舒适档不写这个字段，保持 6.1 旧规格形状
    const railViewSpec: RailViewSpec =
      railDensity === "card"
        ? {
            layout: railLayout,
            density: railDensity,
            cardHeight: clampCardHeight(railCardHeight),
          }
        : { layout: railLayout, density: railDensity };
    set({ railViewSpec });
    // 动态导入避免 stores ↔ useConfig 的静态循环依赖（useConfig 依赖本模块）
    void import("../hooks/useConfig").then((m) => m.saveAppConfig());
  },

  // ── 数据源作用域 actions（data-sources-local-index 4.1 / D12）──

  setSourceList: (sources) =>
    set((state) => {
      const currentSourceId = resolveSourceScope(
        sources,
        state.currentSourceId,
      );
      const hasSource = currentSourceId !== null;
      const railSections = hasSource ? SOURCE_SECTIONS : NO_SOURCE_SECTIONS;
      const railSection = railSections.some((s) => s.key === state.railSection)
        ? state.railSection
        : hasSource
          ? DEFAULT_SOURCE_SECTION
          : state.railSection;
      return { sources, currentSourceId, railSection };
    }),

  setCurrentSourceId: (id) =>
    set((state) => {
      const currentSourceId = resolveSourceScope(state.sources, id);
      const hasSource = currentSourceId !== null;
      const railSections = hasSource ? SOURCE_SECTIONS : NO_SOURCE_SECTIONS;
      const railSection = railSections.some((s) => s.key === state.railSection)
        ? state.railSection
        : hasSource
          ? DEFAULT_SOURCE_SECTION
          : state.railSection;
      return { currentSourceId, railSection };
    }),

  requestSettingsSection: (section) => set({ settingsSectionRequest: section }),

  // ── 悬浮预览窗 actions（layout-portal 8.1）──

  openPreview: (payload) =>
    set(() => ({
      // 新打开的窗口恒为未钉住；已钉住的实例留在 pinnedPreviews，不被替换。
      preview: { ...payload, id: nextPreviewId(), pinned: false },
    })),

  closePreview: (id) =>
    set((s) => {
      const targetId = id ?? s.preview?.id;
      if (!targetId) return {};
      return {
        preview: s.preview?.id === targetId ? null : s.preview,
        pinnedPreviews: s.pinnedPreviews.filter((p) => p.id !== targetId),
      };
    }),

  movePreview: (id, x, y, flippedX, flippedY) =>
    set((s) => ({
      preview:
        s.preview?.id === id
          ? { ...s.preview, x, y, flippedX, flippedY }
          : s.preview,
      pinnedPreviews: s.pinnedPreviews.map((p) =>
        p.id === id ? { ...p, x, y, flippedX, flippedY } : p,
      ),
    })),

  resizePreviewTo: (id, rect, flippedX, flippedY) =>
    set((s) => {
      const patch = {
        x: rect.x,
        y: rect.y,
        w: rect.w,
        h: rect.h,
        flippedX,
        flippedY,
      };
      return {
        preview: s.preview?.id === id ? { ...s.preview, ...patch } : s.preview,
        pinnedPreviews: s.pinnedPreviews.map((p) =>
          p.id === id ? { ...p, ...patch } : p,
        ),
      };
    }),

  togglePreviewPin: (id) =>
    set((s) => {
      const target = id
        ? s.preview?.id === id
          ? s.preview
          : s.pinnedPreviews.find((p) => p.id === id)
        : s.preview;
      if (!target) return {};
      if (target.pinned) {
        return {
          preview:
            s.preview?.id === target.id
              ? { ...s.preview, pinned: false }
              : s.preview,
          pinnedPreviews: s.pinnedPreviews.map((p) =>
            p.id === target.id ? { ...p, pinned: false } : p,
          ),
        };
      }
      const pinned = { ...target, pinned: true };
      return {
        preview: s.preview?.id === target.id ? pinned : s.preview,
        pinnedPreviews: s.pinnedPreviews.some((p) => p.id === target.id)
          ? s.pinnedPreviews.map((p) => (p.id === target.id ? pinned : p))
          : [...s.pinnedPreviews, pinned],
      };
    }),

  setPreviewSettings: (patch) =>
    set((s) => ({ previewSettings: { ...s.previewSettings, ...patch } })),

  togglePreviewEnabled: () =>
    set((s) => {
      const enabled = !s.previewSettings.enabled;
      return {
        previewSettings: { ...s.previewSettings, enabled },
        preview: enabled ? s.preview : null,
        pinnedPreviews: enabled ? s.pinnedPreviews : [],
      };
    }),

  // ── AI 视图规格（layout-portal 9.1）──

  setViewSpec: (spec) => {
    const next = normalizeViewSpec(spec);
    set((s) => ({
      viewSpec: next,
      gridGroup: gridGroupFromSpec(next),
      gridSort: next.gridSort,
      railLayout: next.railLayout,
      railDensity: next.railDensity,
      railCardHeight: next.railCardHeight,
      previewSettings: { ...s.previewSettings, enabled: next.previewEnabled },
      preview: next.previewEnabled ? s.preview : null,
      pinnedPreviews: next.previewEnabled ? s.pinnedPreviews : [],
    }));
    useEditorStore.getState().setConfig({ iconLabel: next.iconLabel });
  },

  applyViewSpec: (patch) => {
    const next = applyViewSpecPatch(get().captureViewSpec(), patch);
    // 只有补丁真的碰了分组维度才镜像到 gridGroup，避免网格/列表切换覆盖用户所选分组
    const touchesGrouping = "themeGroups" in patch || "gridGrouping" in patch;
    const grouped = touchesGrouping ? gridGroupFromSpec(next) : null;
    set((s) => ({
      viewSpec: next,
      gridGroup: grouped ?? s.gridGroup,
      gridSort: next.gridSort,
      railLayout: next.railLayout,
      railDensity: next.railDensity,
      railCardHeight: next.railCardHeight,
      previewSettings: { ...s.previewSettings, enabled: next.previewEnabled },
      preview: next.previewEnabled ? s.preview : null,
      pinnedPreviews: next.previewEnabled ? s.pinnedPreviews : [],
    }));
    useEditorStore.getState().setConfig({ iconLabel: next.iconLabel });
  },

  captureViewSpec: () => {
    const s = get();
    return normalizeViewSpec(
      {
        ...s.viewSpec,
        railLayout: s.railLayout,
        railDensity: s.railDensity,
        railCardHeight: s.railCardHeight,
        previewEnabled: s.previewSettings.enabled,
        gridSort: s.gridSort,
        iconLabel:
          useEditorStore.getState().config.iconLabel ?? s.viewSpec.iconLabel,
      },
      s.viewSpec,
    );
  },
}));

// Expose store for E2E testing (Tauri Mock bridge)
if (typeof window !== "undefined") {
  (window as unknown as Record<string, unknown>).__biaoyue_store__ = useStore;
  (window as unknown as Record<string, unknown>).__biaoyue_editor_store__ =
    useEditorStore;
  (window as unknown as Record<string, unknown>).__biaoyue_decor_perf__ = {
    getDecorationBuildCount,
    getDecorationBuildMs,
    resetDecorationGuards,
  };
}

// Re-export capture overlay store
export { useCaptureOverlayStore } from "./captureOverlay";
export type { CaptureOverlayStore } from "./captureOverlay";
