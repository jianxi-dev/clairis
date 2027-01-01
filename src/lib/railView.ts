/**
 * 阅读空间竖排栏（layout-portal 6.1）——纯逻辑层。
 *
 * 两态状态机、段定义、分类 chips 与搜索过滤全部放在这里，无 DOM / 无 store，
 * 渲染侧（components/Rail/ReadingRail.tsx）只订阅结果、不自己推状态。
 */

import { fileTypeOf, type FileTypeKind } from "./fileType";
import { stripMarkdownOf } from "./railCards";
import type { WorkspaceHit } from "./dataSources";
import type { RecentFile, SearchHit } from "../types";

/** 钉住常驻的默认栏宽（240 → 280，viewer-document-foundations D4）。 */
export const RAIL_WIDTH_PX = 280;
/** 钉住栏右缘拖拽手柄的视觉宽度（命中区再向外扩）。 */
export const RAIL_RESIZE_HANDLE_PX = 4;

/**
 * 自动显示阈值（data-sources-local-index / design D6）。
 *
 * 数值唯一来源是 CSS token `--rail-auto-show-min-width`（tokens.css / tokens.ts）；
 * 这里只在其不可读时回落到 960，绝不在此另立数值。
 */
export const RAIL_AUTO_SHOW_MIN_WIDTH = 960;

/**
 * 手动隐藏记忆的 localStorage 键（data-sources-local-index / design D6）。
 * 值为 `"1"` 表示用户手动隐藏过；手动展开时清除。
 */
export const RAIL_HIDDEN_STORAGE_KEY = "biaoyue.railHidden";

/** 读手动隐藏标记；非 `"1"` 一律视为未隐藏（脏值降级，不抛错）。 */
export function readRailHidden(): boolean {
  try {
    return localStorage.getItem(RAIL_HIDDEN_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** 写手动隐藏标记（用户主动收起）。 */
export function writeRailHidden(): void {
  try {
    localStorage.setItem(RAIL_HIDDEN_STORAGE_KEY, "1");
  } catch {
    /* localStorage 不可用（隐私模式 / 配额）：仅会话内隐藏 */
  }
}

/** 清除手动隐藏标记（用户主动展开）。 */
export function clearRailHidden(): void {
  try {
    localStorage.removeItem(RAIL_HIDDEN_STORAGE_KEY);
  } catch {
    /* 同上 */
  }
}

/**
 * 自动默认态解析（data-sources-local-index / design D6，纯函数，可单测）。
 *
 * 优先级链（高 → 低）：
 *   1. `manualHidden`：用户手动隐藏记忆 → 恒 `collapsed`；
 *   2. 窗口内宽 ≥ 阈值 且（有当前数据源 或 首次进入工作区）→ `pinned`；
 *   3. 其余（窄窗 / 无源且非首进）→ `collapsed`。
 *
 * `railPinHidden`（config 固定隐藏）不在此函数内——它在 ReadingRail 渲染层
 * 直接 return null，优先级高于本函数（固定隐藏 > 手动隐藏 > 自动显示）。
 */
export function resolveAutoRailState(
  width: number,
  hasSource: boolean,
  firstEnter: boolean,
  manualHidden: boolean,
): RailState {
  if (manualHidden) return "collapsed";
  const wideEnough =
    Number.isFinite(width) && width >= RAIL_AUTO_SHOW_MIN_WIDTH;
  return wideEnough && (hasSource || firstEnter) ? "pinned" : "collapsed";
}

/** 同时渲染的 HTML iframe 缩略图上限，超出后回退到 glyph 占位。 */
/** 布局 / 密度 / 快照菜单的最大高度，超出滚动。 */
export const RAIL_MENU_MAX_HEIGHT = "calc(100vh - 48px)";

/**
 * 两态：隐藏（collapsed，不占宽度）/ 显示（pinned，flex 常驻）。
 * 复用现名，语义即显示 / 隐藏；旧持久值 `hover` 读时归一为 `collapsed`。
 */
export type RailState = "collapsed" | "pinned";

export interface RailEvent {
  type: "toggle-pin" | "collapse" | "toggle-key";
}

/**
 * 两态状态机。`toggle-key` 即 ⌘\ 的语义——在「显示」与「隐藏」之间来回。
 */
export function nextRailState(current: RailState, event: RailEvent): RailState {
  switch (event.type) {
    case "toggle-pin":
      return current === "pinned" ? "collapsed" : "pinned";
    case "collapse":
      return "collapsed";
    case "toggle-key":
      return current === "pinned" ? "collapsed" : "pinned";
  }
}

/** 旧持久值 `hover` 读时归一为 `collapsed`（两态收敛，viewer-document-foundations D4）。 */
export function normalizeRailState(value: unknown): RailState {
  return value === "pinned" ? "pinned" : "collapsed";
}

/**
 * 拖拽预览的下限（rail-hover-overlay / 1.3，design D6）。
 *
 * 显示态向左拖分隔线时允许预览到低于最小宽度（240px）——拖动中不实时收起，
 * 松手才判定。预览下限取 0：拖到最左即完全空出正文列，视觉上「即将收起」。
 */
export const RAIL_DRAG_PREVIEW_MIN = 0;

/** 拖拽松手后的处置：`collapse` 收起为隐藏态；`persist` 保持显示并持久化该宽度。 */
export type RailDragRelease = "collapse" | "persist";

/**
 * 分隔线拖拽松手判定（rail-hover-overlay / 1.3，design D6，★释放判定）。
 *
 * 松手位置 < `min`（最小宽度 240px）→ 收起为隐藏态（宽度记忆保留，不写持久值）；
 * ≥ `min` → 保持显示并持久化该宽度。拖动中不实时收起，判定只发生在松手。
 */
export function planRailDragRelease(
  width: number,
  min: number,
): RailDragRelease {
  return width < min ? "collapse" : "persist";
}

/**
 * 段键。`data`（资料）仅在有当前数据源时出现；其余四段恒在。
 * 旧 AI 视图规格里的 `pinnedAndRecentOnly` 过滤对 `data` 无效——资料与最近
 * 同级保留（design D5）。
 */
export type RailSection = "data" | "now" | "pinned" | "recent" | "category";

export interface RailSectionDef {
  key: RailSection;
  label: string;
}

/** 无数据源时的回退段（现有四段，默认最近）。 */
export const NO_SOURCE_SECTIONS: ReadonlyArray<RailSectionDef> = [
  { key: "now", label: "现在" },
  { key: "pinned", label: "收藏" },
  { key: "recent", label: "最近" },
  { key: "category", label: "分类" },
];

/** 有当前数据源时的段（资料打头，无「现在」，默认资料）。 */
export const SOURCE_SECTIONS: ReadonlyArray<RailSectionDef> = [
  { key: "data", label: "资料" },
  { key: "recent", label: "最近" },
  { key: "pinned", label: "收藏" },
  { key: "category", label: "分类" },
];

/**
 * 段的固定顺序与中文名；竖排栏按此顺序渲染，标签页也按此顺序出签。
 * 保留为全量四段（无源态），有源态由 `resolveRailSections` 派生。
 */
export const RAIL_SECTIONS: ReadonlyArray<RailSectionDef> = NO_SOURCE_SECTIONS;

/** 有源时的默认段；无源时默认最近。 */
export const DEFAULT_SOURCE_SECTION: RailSection = "data";
export const DEFAULT_NO_SOURCE_SECTION: RailSection = "recent";

/**
 * 按「是否有当前数据源」选段集合（纯函数，可单测）。
 *
 * `hasSource` = 存在 ≥1 个 active 源（currentSourceId 为 `"all"` 也算有源：
 * 切换条与资料树按逐源分组呈现，见 ReadingRail）。
 */
export function resolveRailSections(
  hasSource: boolean,
): ReadonlyArray<RailSectionDef> {
  return hasSource ? SOURCE_SECTIONS : NO_SOURCE_SECTIONS;
}

/**
 * 在给定段集合里挑出当前应激活的段（纯函数，可单测）。
 *
 * `railSection` 不在集合里（例如切源后从 `data` 回退、或旧持久值）→ 回落该
 * 集合的首段。`pinnedAndRecentOnly` 只裁剪集合，不改变回落优先级。
 */
export function resolveActiveSection(
  sections: ReadonlyArray<RailSectionDef>,
  railSection: RailSection,
): RailSection {
  return sections.some((s) => s.key === railSection)
    ? railSection
    : (sections[0]?.key ?? DEFAULT_NO_SOURCE_SECTION);
}

/**
 * `pinnedAndRecentOnly`（旧 AI 视图规格）裁剪：只保留资料 / 收藏 / 最近。
 * 资料与最近同级——有源时不得把资料一起裁掉（design D5）。
 */
export function applyPinnedAndRecentOnly(
  sections: ReadonlyArray<RailSectionDef>,
): ReadonlyArray<RailSectionDef> {
  return sections.filter(
    (s) => s.key === "data" || s.key === "pinned" || s.key === "recent",
  );
}

export type RailLayout = "stacked" | "tabs";
export type RailDensity = "compact" | "comfortable" | "card";

/** 「设为默认」保存的视图规格（持久化到 Rust `rail_view_spec`）。 */
export interface RailViewSpec {
  layout: RailLayout;
  density: RailDensity;
  /** 卡片档高度；88–160。旧配置缺省时由 normalize 补 112。 */
  cardHeight?: number;
}

export const DEFAULT_RAIL_VIEW_SPEC: RailViewSpec = {
  layout: "stacked",
  // 7.1 起默认卡片档（112px）；布局仍是堆叠
  density: "card",
  cardHeight: 112,
};

/** 8 类固定顺序（与门户磁贴、fileType 词表一致）。 */
export const RAIL_KIND_ORDER: readonly FileTypeKind[] = [
  "markdown",
  "html",
  "text",
  "pdf",
  "video",
  "image",
  "code",
  "audio",
  "xmind",
  "excalidraw",
  "drawio",
  "vsdx",
  "docx",
  "xlsx",
  "pptx",
];

export const RAIL_KIND_LABELS: Record<FileTypeKind, string> = {
  markdown: "Markdown",
  html: "HTML",
  text: "文本",
  pdf: "PDF",
  video: "视频",
  image: "图片",
  code: "代码",
  audio: "音频",
  xmind: "思维导图",
  excalidraw: "白板",
  drawio: "流程图",
  vsdx: "Visio 图",
  vsd: "老式 Visio 图",
  docx: "Word",
  xlsx: "Excel",
  pptx: "PPT",
};

export type RailChipKind = "all" | FileTypeKind;

export interface RailChip {
  kind: RailChipKind;
  label: string;
  count: number;
}

/**
 * 分类过滤 chips：恒为 9 个（全部 + 8 类），带计数。纯过滤行，不做瀑布式分类行。
 */
export function fileTypeChips(
  items: ReadonlyArray<{ path: string }>,
): RailChip[] {
  const counts = new Map<FileTypeKind, number>();
  for (const item of items) {
    const kind = fileTypeOf(item.path);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return [
    { kind: "all", label: "全部", count: items.length },
    ...RAIL_KIND_ORDER.map((kind) => ({
      kind,
      label: RAIL_KIND_LABELS[kind],
      count: counts.get(kind) ?? 0,
    })),
  ];
}

export type RailSearchTime = "all" | "today" | "week" | "older";

export const RAIL_SEARCH_TIMES: ReadonlyArray<{
  key: RailSearchTime;
  label: string;
}> = [
  { key: "all", label: "全部" },
  { key: "today", label: "今天" },
  { key: "week", label: "本周" },
  { key: "older", label: "更早" },
];

const DAY_MS = 86_400_000;

function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function timeBucketOf(
  openedAt: string,
  now: number = Date.now(),
): Exclude<RailSearchTime, "all"> {
  const t = new Date(openedAt).getTime();
  if (!Number.isFinite(t)) return "older";
  if (t >= startOfLocalDay(now)) return "today";
  if (t >= now - 7 * DAY_MS) return "week";
  return "older";
}

export interface SearchMatch {
  hit: SearchHit;
  /** 标题里需要高亮的区间。 */
  ranges: MatchRange[];
  /** 命中片段里需要高亮的区间。 */
  excerptRanges: MatchRange[];
}

/**
 * 本机检索结果过滤：类型 chip + 时间段 + query 命中区间。
 * Rust 侧已按 query 过滤，这里再算一次高亮区间（标题与片段各自独立）。
 */
export function filterSearchHits(
  hits: ReadonlyArray<SearchHit>,
  opts: {
    chip: RailChipKind;
    time: RailSearchTime;
    query: string;
    now?: number;
  },
): SearchMatch[] {
  const { chip, time, query, now } = opts;
  const needle = query.trim();
  const out: SearchMatch[] = [];
  for (const hit of hits) {
    if (chip !== "all" && fileTypeOf(hit.path) !== chip) continue;
    if (time !== "all" && timeBucketOf(hit.openedAt, now) !== time) continue;
    const ranges = matchRanges(hit.title, needle);
    // 高亮区间按「展示文本」算：Markdown 卡片渲染时会剥掉语法，若这里按原文算，
    // 区间会整体错位。是否保留命中仍看原文，避免 query 只命中语法时被误丢。
    const displayExcerpt =
      fileTypeOf(hit.path) === "markdown"
        ? stripMarkdownOf(hit.excerpt)
        : hit.excerpt;
    const rawExcerptRanges = matchRanges(hit.excerpt, needle);
    const excerptRanges = matchRanges(displayExcerpt, needle);
    if (needle && ranges.length === 0 && rawExcerptRanges.length === 0)
      continue;
    out.push({ hit, ranges, excerptRanges });
  }
  return out;
}

/** 一处命中：`[start, end)` 的半开区间（单位是字符下标）。 */
export type MatchRange = [number, number];

/** 大小写不敏感地找出 query 在 text 中的全部命中区间（非重叠、顺着扫）。 */
export function matchRanges(text: string, query: string): MatchRange[] {
  if (!query) return [];
  const hay = text.toLowerCase();
  const needle = query.toLowerCase();
  if (!needle) return [];
  const ranges: MatchRange[] = [];
  let from = 0;
  for (;;) {
    const idx = hay.indexOf(needle, from);
    if (idx === -1) break;
    ranges.push([idx, idx + needle.length]);
    from = idx + needle.length;
  }
  return ranges;
}

export interface WorkspaceMatch {
  hit: WorkspaceHit;
  /** 标题里需要高亮的区间。 */
  ranges: MatchRange[];
  /** 命中片段里需要高亮的区间。 */
  excerptRanges: MatchRange[];
}

/**
 * 工作区检索结果过滤：类型 chip + query 命中区间。
 * 源内命中无 mtime，时间过滤不适用（调用侧不渲染时间签）。
 */
export function filterWorkspaceHits(
  hits: ReadonlyArray<WorkspaceHit>,
  opts: { chip: RailChipKind; query: string },
): WorkspaceMatch[] {
  const { chip, query } = opts;
  const needle = query.trim();
  const out: WorkspaceMatch[] = [];
  for (const hit of hits) {
    if (chip !== "all" && fileTypeOf(hit.relPath) !== chip) continue;
    const ranges = matchRanges(hit.title, needle);
    const displayExcerpt =
      fileTypeOf(hit.relPath) === "markdown"
        ? stripMarkdownOf(hit.excerpt)
        : hit.excerpt;
    const rawExcerptRanges = matchRanges(hit.excerpt, needle);
    const excerptRanges = matchRanges(displayExcerpt, needle);
    if (needle && ranges.length === 0 && rawExcerptRanges.length === 0)
      continue;
    out.push({ hit, ranges, excerptRanges });
  }
  return out;
}

export interface WorkspaceGroup {
  sourceId: string;
  sourceName: string;
  matches: WorkspaceMatch[];
}

/** 全源结果按 sourceName 分组（稳定跟随命中顺序，未命中源不出现）。 */
export function groupWorkspaceHits(
  matches: ReadonlyArray<WorkspaceMatch>,
): WorkspaceGroup[] {
  const groups: WorkspaceGroup[] = [];
  const byId = new Map<string, WorkspaceGroup>();
  for (const m of matches) {
    const id = m.hit.sourceId;
    let group = byId.get(id);
    if (!group) {
      group = { sourceId: id, sourceName: m.hit.sourceName, matches: [] };
      byId.set(id, group);
      groups.push(group);
    }
    group.matches.push(m);
  }
  return groups;
}

export interface RailMatch {
  item: RecentFile;
  /** 标题里需要高亮的区间；query 为空时为空数组。 */
  ranges: MatchRange[];
}

/**
 * 过滤 + 命中高亮。chip 是严格类型相等（非 all 时只留该类型，类型不符的绝不出现在
 * 结果里）；query 走标题的大小写不敏感子串匹配，空 query 即不过滤、无命中区间。
 */
export function filterRailItems(
  items: RecentFile[],
  opts: { chip: RailChipKind; query: string },
): RailMatch[] {
  const { chip, query } = opts;
  const out: RailMatch[] = [];
  for (const item of items) {
    if (chip !== "all" && fileTypeOf(item.path) !== chip) continue;
    if (!query) {
      out.push({ item, ranges: [] });
      continue;
    }
    const ranges = matchRanges(item.title, query);
    if (ranges.length > 0) out.push({ item, ranges });
  }
  return out;
}

/**
 * 把标题按命中区间切成片段，供渲染层插入 `<mark>`。
 * 命中区间不重叠且有序（见 matchRanges），这里不再去重。
 */
export function splitByRanges(
  text: string,
  ranges: MatchRange[],
): Array<{ text: string; hit: boolean }> {
  if (ranges.length === 0) return [{ text, hit: false }];
  const parts: Array<{ text: string; hit: boolean }> = [];
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start > cursor)
      parts.push({ text: text.slice(cursor, start), hit: false });
    parts.push({ text: text.slice(start, end), hit: true });
    cursor = end;
  }
  if (cursor < text.length)
    parts.push({ text: text.slice(cursor), hit: false });
  return parts;
}
