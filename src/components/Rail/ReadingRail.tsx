import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { fileDragHandlers } from "../../hooks/fileDrag";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useStore } from "../../stores";
import { useEditorStore } from "../../stores/editorStore";
import { reloadAppConfig, saveAppConfig } from "../../hooks/useConfig";
import Icon from "../Icon";
import { IconButton } from "../../ui/primitives/IconButton";
import {
  colorOfType,
  fileTypeOf,
  iconOfType,
  type FileTypeKind,
} from "../../lib/fileType";
import {
  NO_SOURCE_SECTIONS,
  RAIL_DRAG_PREVIEW_MIN,
  RAIL_MENU_MAX_HEIGHT,
  RAIL_RESIZE_HANDLE_PX,
  RAIL_SEARCH_TIMES,
  SOURCE_SECTIONS,
  applyPinnedAndRecentOnly,
  filterRailItems,
  filterSearchHits,
  filterWorkspaceHits,
  fileTypeChips,
  groupWorkspaceHits,
  planRailDragRelease,
  resolveActiveSection,
  splitByRanges,
  type MatchRange,
  type RailChip,
  type RailChipKind,
  type RailDensity,
  type RailLayout,
  type RailSearchTime,
  type RailSection,
  type RailState,
  type WorkspaceMatch,
} from "../../lib/railView";
import {
  RAIL_PINNED_WIDTH_MAX,
  RAIL_PINNED_WIDTH_MIN,
} from "../../lib/aiViewSpec";
import { isUnread } from "../../lib/aiViewSpec";
import { pdfThumbCacheGet, pdfThumbOf } from "../../lib/pdfThumb";
import {
  CARD_MAX,
  CARD_MIN,
  DENSITY_HEIGHT,
  metaLine,
  parentFolderNameOf,
  parentPathOf,
  readPercentOf,
  relativeDate,
  stripMarkdownOf,
  taskProgressOf,
  thumbDescriptorOf,
  thumbnailBox,
  type MetaKind,
  type ThumbDescriptor,
} from "../../lib/railCards";
import { assetSrc } from "../../lib/assetSrc";
import { mediaUrlForPath } from "../../lib/mediaUrl";
import { revealInFinder } from "../../lib/finder";
import {
  HOVER_DELAY_MS,
  PREVIEW_DEFAULT_H,
  PREVIEW_RAIL_NARROW_MIN_W,
  PREVIEW_RAIL_NARROW_W,
  anchorFromRail,
  clampPreviewSize,
  isThumbZoneOfBox,
  type Box,
} from "../../lib/previewAnchor";
import { log } from "../../utils/log";
import { isTauriEnv } from "../../utils/tauri";
import {
  addSource,
  aggregateIndexStatus,
  getIndexStatus,
  INDEX_STATUS_LABELS,
  listSourceDir,
  rebuildIndex,
  rescanIndex,
  workspaceSearch,
  type IndexSourceStatus,
  type SourceDirEntry,
  type SourceDirResult,
  type WorkspaceHit,
} from "../../lib/dataSources";
import {
  readExpandedRelPaths,
  writeExpandedRelPaths,
} from "../../lib/railTree";
import {
  openSourceDocument,
  openSourceDocumentInSplit,
} from "../../lib/openSourceDocument";
import {
  notifySourcesChanged,
  refreshSourceScope,
  useDataSourceScope,
} from "../../hooks/useDataSourceScope";
import type { RecentFile, SearchHit } from "../../types";

const SEARCH_DEBOUNCE_MS = 300;
const SEARCH_LIMIT = 30;

const RAIL_STATUS_DOT_TOKEN: Record<IndexSourceStatus, string> = {
  unindexed: "--app-text-3",
  indexing: "--app-accent",
  ready: "--app-text-2",
  partial_failed: "--app-danger",
  archived: "--app-text-4",
};

const SOURCE_SWITCHER_DWELL_MS = 90;
const SOURCE_SWITCHER_GRACE_MS = 150;

const LAYOUT_LABELS: Record<RailLayout, string> = {
  stacked: "堆叠",
  tabs: "标签",
};

const DENSITY_LABELS: Record<RailDensity, string> = {
  compact: "紧凑",
  comfortable: "舒适",
  card: "卡片",
};

const EMPTY_TEXT: Record<RailSection, string> = {
  data: "该数据源暂无文件",
  now: "暂无正在阅读",
  pinned: "还没有收藏条目",
  recent: "暂无最近文件",
  category: "该类型下暂无条目",
};

const TREE_ROOT = "";

interface RailSourceTreeProps {
  sourceId: string;
  sourceName: string;
  expanded: ReadonlySet<string>;
  entriesByPath: Map<string, SourceDirEntry[]>;
  loadingPaths: ReadonlySet<string>;
  errorByPath: Map<string, string>;
  pinnedPaths: string[];
  readPercentFor: (key: string) => number | undefined;
  blockColors: boolean;
  onToggle: (relPath: string) => void;
  onOpenFile: (relPath: string) => void;
  onSplitFile: (relPath: string, dir: "row" | "col") => void;
  onRevealFile: (relPath: string) => void;
  onTogglePinFile: (relPath: string) => void;
  onRowMove: (
    item: RecentFile,
    el: HTMLElement,
    e: ReactMouseEvent<HTMLElement>,
  ) => void;
  onRowLeave: () => void;
}

function TreeFileRow({
  sourceId,
  entry,
  depth,
  pinned,
  blockColors,
  onOpenFile,
  onSplitFile,
  onRevealFile,
  onTogglePinFile,
  onRowMove,
  onRowLeave,
}: {
  sourceId: string;
  entry: SourceDirEntry;
  depth: number;
  pinned: boolean;
  blockColors: boolean;
  onOpenFile: (relPath: string) => void;
  onSplitFile: (relPath: string, dir: "row" | "col") => void;
  onRevealFile: (relPath: string) => void;
  onTogglePinFile: (relPath: string) => void;
  onRowMove: (
    item: RecentFile,
    el: HTMLElement,
    e: ReactMouseEvent<HTMLElement>,
  ) => void;
  onRowLeave: () => void;
}) {
  const kind = fileTypeOf(entry.name);
  const iconColor = blockColors ? colorOfType(kind) : undefined;
  const key = `${sourceId}::${entry.relPath}`;
  const item: RecentFile = {
    path: key,
    title: entry.name,
    openedAt: new Date(0).toISOString(),
    excerpt: entry.relPath,
  };
  return (
    <div
      data-testid={`rail-tree-file-${entry.relPath}`}
      data-rail-tree-depth={depth}
      data-kind={kind}
      onMouseMove={(e) => onRowMove(item, e.currentTarget, e)}
      onMouseEnter={(e) => onRowMove(item, e.currentTarget, e)}
      onMouseLeave={onRowLeave}
      className="group relative flex items-center gap-1 rounded px-2 py-1 text-[11px] hover:bg-gray-100 dark:hover:bg-gray-800"
      style={{ paddingLeft: `calc(var(--rail-tree-indent) * ${depth})` }}
    >
      <button
        type="button"
        onClick={() => onOpenFile(entry.relPath)}
        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
      >
        <Icon name={iconOfType(kind)} size={14} color={iconColor} />
        <span className="truncate text-gray-700 dark:text-gray-200">
          {entry.name}
        </span>
      </button>
      {pinned && (
        <span className="shrink-0 rounded-full bg-[var(--app-accent-soft)] px-1 text-[9px] leading-tight text-[var(--app-accent)]">
          收藏
        </span>
      )}
      <button
        type="button"
        data-testid="rail-item-pin"
        data-pinned={pinned ? "true" : "false"}
        aria-label={pinned ? "取消收藏" : "收藏"}
        title={pinned ? "取消收藏" : "收藏"}
        onClick={() => onTogglePinFile(entry.relPath)}
        className="shrink-0 rounded p-0.5 text-gray-300 hover:text-gray-600 dark:text-gray-600 dark:hover:text-gray-300"
      >
        <Icon
          name={pinned ? "pinOff" : "pin"}
          size={14}
          color={pinned ? "var(--app-accent)" : undefined}
        />
      </button>
      <button
        type="button"
        data-testid="rail-tree-split"
        aria-label="向右分屏"
        title="向右分屏"
        onClick={() => onSplitFile(entry.relPath, "row")}
        className="shrink-0 rounded p-0.5 text-gray-300 hover:text-gray-600 dark:text-gray-600 dark:hover:text-gray-300"
      >
        <Icon name="splitRight" size={14} />
      </button>
      <button
        type="button"
        data-testid="rail-tree-reveal"
        aria-label="打开文件位置"
        title="打开文件位置"
        onClick={() => onRevealFile(entry.relPath)}
        className="shrink-0 rounded p-0.5 text-gray-300 hover:text-gray-600 dark:text-gray-600 dark:hover:text-gray-300"
      >
        <Icon name="folder" size={14} />
      </button>
    </div>
  );
}

function TreeLevel({
  sourceId,
  relPath,
  depth,
  expanded,
  entriesByPath,
  loadingPaths,
  errorByPath,
  pinnedPaths,
  readPercentFor,
  blockColors,
  onToggle,
  onOpenFile,
  onSplitFile,
  onRevealFile,
  onTogglePinFile,
  onRowMove,
  onRowLeave,
}: {
  sourceId: string;
  relPath: string;
  depth: number;
  expanded: ReadonlySet<string>;
  entriesByPath: Map<string, SourceDirEntry[]>;
  loadingPaths: ReadonlySet<string>;
  errorByPath: Map<string, string>;
  pinnedPaths: string[];
  readPercentFor: (key: string) => number | undefined;
  blockColors: boolean;
  onToggle: (relPath: string) => void;
  onOpenFile: (relPath: string) => void;
  onSplitFile: (relPath: string, dir: "row" | "col") => void;
  onRevealFile: (relPath: string) => void;
  onTogglePinFile: (relPath: string) => void;
  onRowMove: (
    item: RecentFile,
    el: HTMLElement,
    e: ReactMouseEvent<HTMLElement>,
  ) => void;
  onRowLeave: () => void;
}) {
  const entries = entriesByPath.get(relPath) ?? null;
  const error = errorByPath.get(relPath) ?? null;
  const loading = loadingPaths.has(relPath);
  const isOpen = expanded.has(relPath);
  return (
    <>
      {relPath !== TREE_ROOT && (
        <div
          data-testid={`rail-tree-dir-${relPath}`}
          data-rail-tree-depth={depth}
          className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
          style={{ paddingLeft: `calc(var(--rail-tree-indent) * ${depth})` }}
        >
          <button
            type="button"
            aria-label={isOpen ? "折叠" : "展开"}
            aria-expanded={isOpen}
            onClick={() => onToggle(relPath)}
            className="shrink-0 rounded p-0.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
          >
            <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={14} />
          </button>
          <Icon name="folder" size={14} color="var(--app-text-3)" />
          <span className="min-w-0 flex-1 truncate">
            {relPath.split("/").filter(Boolean).pop() ?? relPath}
          </span>
          {loading && (
            <span
              data-testid="rail-tree-loading"
              className="shrink-0 text-[10px] text-gray-400 dark:text-gray-500"
            >
              加载中…
            </span>
          )}
        </div>
      )}
      {isOpen && (
        <div data-testid={`rail-tree-children-${relPath}`}>
          {error ? (
            <div
              data-testid="rail-tree-error"
              className="px-3 py-2 text-[11px] text-[var(--app-danger)]"
              style={{
                paddingLeft: `calc(var(--rail-tree-indent) * ${depth + 1})`,
              }}
            >
              {error}
            </div>
          ) : entries && entries.length === 0 ? (
            <div
              data-testid="rail-tree-empty"
              className="px-3 py-2 text-[11px] text-gray-400 dark:text-gray-500"
              style={{
                paddingLeft: `calc(var(--rail-tree-indent) * ${depth + 1})`,
              }}
            >
              空文件夹
            </div>
          ) : (
            (entries ?? []).map((entry) =>
              entry.isDir ? (
                <TreeLevel
                  key={entry.relPath}
                  sourceId={sourceId}
                  relPath={entry.relPath}
                  depth={depth + 1}
                  expanded={expanded}
                  entriesByPath={entriesByPath}
                  loadingPaths={loadingPaths}
                  errorByPath={errorByPath}
                  pinnedPaths={pinnedPaths}
                  readPercentFor={readPercentFor}
                  blockColors={blockColors}
                  onToggle={onToggle}
                  onOpenFile={onOpenFile}
                  onSplitFile={onSplitFile}
                  onRevealFile={onRevealFile}
                  onTogglePinFile={onTogglePinFile}
                  onRowMove={onRowMove}
                  onRowLeave={onRowLeave}
                />
              ) : (
                <TreeFileRow
                  key={entry.relPath}
                  sourceId={sourceId}
                  entry={entry}
                  depth={depth + 1}
                  pinned={pinnedPaths.includes(`${sourceId}::${entry.relPath}`)}
                  blockColors={blockColors}
                  onOpenFile={onOpenFile}
                  onSplitFile={onSplitFile}
                  onRevealFile={onRevealFile}
                  onTogglePinFile={onTogglePinFile}
                  onRowMove={onRowMove}
                  onRowLeave={onRowLeave}
                />
              ),
            )
          )}
        </div>
      )}
    </>
  );
}

function RailSourceTree(props: RailSourceTreeProps) {
  return (
    <div data-testid="rail-source-tree" className="flex flex-col">
      <div className="px-3 py-1 text-[10px] uppercase text-[var(--app-text-3)]">
        {props.sourceName}
      </div>
      <TreeLevel
        sourceId={props.sourceId}
        relPath={TREE_ROOT}
        depth={0}
        expanded={props.expanded}
        entriesByPath={props.entriesByPath}
        loadingPaths={props.loadingPaths}
        errorByPath={props.errorByPath}
        pinnedPaths={props.pinnedPaths}
        readPercentFor={props.readPercentFor}
        blockColors={props.blockColors}
        onToggle={props.onToggle}
        onOpenFile={props.onOpenFile}
        onSplitFile={props.onSplitFile}
        onRevealFile={props.onRevealFile}
        onTogglePinFile={props.onTogglePinFile}
        onRowMove={props.onRowMove}
        onRowLeave={props.onRowLeave}
      />
    </div>
  );
}
/** 本机最近文件只扫描一次（React StrictMode 下 effect 会双跑）。 */
let recentScanStarted = false;

function boxOf(el: HTMLElement): Box {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

interface RailRowProps {
  item: RecentFile;
  ranges: MatchRange[];
  excerptRanges?: MatchRange[];
  density: RailDensity;
  cardHeight: number;
  pinned: boolean;
  readPercent?: number;
  /** 条目高度倍率（收藏段放大）；默认 1。 */
  scale?: number;
  /** 是否给类型图标上色；false 时单色。 */
  blockColors?: boolean;
  onOpen: (path: string) => void;
  onSplit: (path: string, dir: "row" | "col") => void;
  onReveal: (path: string) => void;
  onTogglePin: (path: string) => void;
  onRowMove?: (e: ReactMouseEvent<HTMLElement>) => void;
  onRowLeave?: () => void;
}

/**
 * 文本卡片（无缩略图）标题右侧预留宽度（px）：避开右上进度/时间簇叠压。
 * 簇最宽情形 ≈ 进度「100%」22px + gap 4px +「59 分钟前」44px ≈ 70px。
 */
const CARD_TOPRIGHT_RESERVE_PX = 88;

/**
 * 卡片右侧 4:3 缩略图（64×48）。
 *
 * 图片 / MD 首图 = 真 <img>；视频 = <video> 首帧；HTML = sandbox iframe 缩略
 * （并发超限回退 glyph）；PDF / 音频 = 确定性离线图形。纯文本与无图 MD 不会
 * 调用到这里。
 */
function RailThumb({ descriptor }: { descriptor: ThumbDescriptor }) {
  const box = thumbnailBox();
  const size = { width: box.w, height: box.h };
  const kind = descriptor.kind;
  const src = descriptor.src ?? "";

  const [mediaReady, setMediaReady] = useState(false);
  const [htmlReady, setHtmlReady] = useState(false);
  const [pdfThumb, setPdfThumb] = useState<string | null | undefined>(() =>
    descriptor.kind === "pdf-page" && descriptor.src
      ? pdfThumbCacheGet(descriptor.src)
      : null,
  );
  useEffect(() => {
    if (kind !== "video-poster" || !isTauriEnv() || !src) return;
    let cancelled = false;
    setMediaReady(false);
    void invoke("register_media_path", { path: src })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setMediaReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [kind, src]);

  useEffect(() => {
    if (kind !== "pdf-page" || !src) return;
    let cancelled = false;
    void pdfThumbOf(src).then((url) => {
      if (!cancelled) setPdfThumb(url);
    });
    return () => {
      cancelled = true;
    };
  }, [kind, src]);

  if (kind === "image" || kind === "md-cover") {
    return (
      <div
        data-testid="rail-thumb"
        data-thumb-kind={kind}
        style={size}
        className="rail-thumb shrink-0"
      >
        <img
          src={assetSrc(descriptor.src ?? "")}
          alt=""
          width={box.w}
          height={box.h}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  if (kind === "video-poster") {
    const showVideo = isTauriEnv() && !!src;
    return (
      <div
        data-testid="rail-thumb"
        data-thumb-kind={kind}
        style={{
          ...size,
          background:
            "color-mix(in srgb, var(--type-video) 26%, var(--app-surface))",
        }}
        className="rail-thumb shrink-0"
      >
        <span className="rail-thumb-play">
          <Icon name="play" size={24} color="var(--app-surface)" />
        </span>
        {showVideo && mediaReady && (
          <video
            src={mediaUrlForPath(src)}
            preload="auto"
            muted
            playsInline
            onLoadedMetadata={(e) => {
              const video = e.currentTarget;
              try {
                video.currentTime = Math.min(0.1, video.duration || 0.1);
              } catch {
                /* 元数据未就绪时忽略 */
              }
            }}
            className="relative h-full w-full object-cover"
          />
        )}
      </div>
    );
  }

  if (kind === "audio-wave") {
    return (
      <div
        data-testid="rail-thumb"
        data-thumb-kind={kind}
        style={{
          ...size,
          background:
            "color-mix(in srgb, var(--type-audio) 20%, var(--app-surface))",
          color: "var(--type-audio)",
        }}
        className="rail-thumb rail-thumb-wave shrink-0"
      >
        {[6, 12, 18, 10, 16, 8, 14].map((h, i) => (
          <span key={i} className="rail-thumb-bar" style={{ height: h }} />
        ))}
      </div>
    );
  }

  if (kind === "html-page") {
    // 真实首屏缩略图（#569）：受控 iframe 10% 缩放；类型色占位在底层，
    // 加载完成才淡入。加载失败时 iframe 保持透明，占位仍可见，不出现白块。
    return (
      <div
        data-testid="rail-thumb"
        data-thumb-kind={kind}
        style={{
          ...size,
          background:
            "color-mix(in srgb, var(--type-html) 10%, var(--app-surface))",
          borderColor: "var(--type-html)",
          color: "var(--type-html)",
        }}
        className="rail-thumb relative flex shrink-0 items-center justify-center overflow-hidden border"
      >
        <Icon name="html" size={24} color="var(--type-html)" />
        {src && (
          <iframe
            data-testid="rail-thumb-html-frame"
            sandbox="allow-scripts"
            src={assetSrc(src)}
            title=""
            tabIndex={-1}
            loading="lazy"
            onLoad={() => setHtmlReady(true)}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: 720,
              height: 540,
              border: "none",
              transform: "scale(0.1)",
              transformOrigin: "top left",
              pointerEvents: "none",
              opacity: htmlReady ? 1 : 0,
              transition: "opacity 120ms ease",
            }}
          />
        )}
      </div>
    );
  }

  if (kind === "pdf-page") {
    if (pdfThumb) {
      return (
        <div
          data-testid="rail-thumb"
          data-thumb-kind={kind}
          style={size}
          className="rail-thumb shrink-0 overflow-hidden"
        >
          <img
            data-testid="rail-thumb-pdf-img"
            src={pdfThumb}
            alt=""
            width={box.w}
            height={box.h}
            className="h-full w-full object-cover object-top"
          />
        </div>
      );
    }
    // 卡片缩略图**不嵌入** PDF 查看器（#286）：macOS WKWebView 用 PDFKit
    // 渲染 iframe，忽略 `#toolbar=0`；它的悬浮控制条是原生视图层，
    // CSS `pointer-events:none` 也拦不住。唯一可靠的做法是不给卡片加载
    // 查看器——保留类型色占位。悬浮预览窗是用户主动阅读面，继续用 iframe。
    return (
      <div
        data-testid="rail-thumb"
        data-thumb-kind={kind}
        style={{
          ...size,
          background: `color-mix(in srgb, var(--type-pdf) 16%, var(--app-surface))`,
          color: "var(--type-pdf)",
        }}
        className="rail-thumb rail-thumb-page relative shrink-0 overflow-hidden"
      >
        <span className="rail-thumb-line" />
        <span className="rail-thumb-line" />
        <span className="rail-thumb-line" />
      </div>
    );
  }

  return (
    <div
      data-testid="rail-thumb"
      data-thumb-kind={kind}
      style={{
        ...size,
        background: `color-mix(in srgb, var(--type-pdf) 16%, var(--app-surface))`,
        color: "var(--type-pdf)",
      }}
      className="rail-thumb rail-thumb-page shrink-0"
    >
      <span className="rail-thumb-line" />
      <span className="rail-thumb-line" />
      <span className="rail-thumb-line" />
    </div>
  );
}

function RailProgress({
  pct,
  text,
  kind,
}: {
  pct: number;
  text: string;
  kind: MetaKind;
}) {
  return (
    <span
      data-testid="rail-meta-progress"
      data-meta-kind={kind}
      className="flex shrink-0 items-center gap-1 text-[10px]"
    >
      <span className="inline-block h-0.5 w-4 overflow-hidden rounded bg-gray-200 dark:bg-gray-700">
        <span
          className="block h-full bg-[var(--app-accent)]"
          style={{ width: `${pct}%` }}
        />
      </span>
      <span>{text}</span>
    </span>
  );
}

function RailCardProgress({
  text,
  kind,
}: {
  text: string;
  kind: Exclude<MetaKind, "none">;
}) {
  if (kind === "read") {
    return (
      <span
        data-testid="rail-card-progress"
        data-meta-kind={kind}
        className="group/progress flex shrink-0 items-center text-[10px]"
      >
        <span className="group-hover/progress:hidden">{text}</span>
        <span className="hidden group-hover/progress:inline">已读</span>
      </span>
    );
  }
  return (
    <span
      data-testid="rail-card-progress"
      data-meta-kind={kind}
      className="shrink-0 text-[10px]"
    >
      {text}
    </span>
  );
}

function RailRow({
  item,
  ranges,
  excerptRanges,
  density,
  cardHeight,
  pinned,
  readPercent,
  scale = 1,
  blockColors = true,
  onOpen,
  onSplit,
  onReveal,
  onTogglePin,
  onRowMove,
  onRowLeave,
}: RailRowProps) {
  const kind: FileTypeKind = fileTypeOf(item.path);
  const iconColor = blockColors ? colorOfType(kind) : undefined;
  const segments = splitByRanges(item.title, ranges);
  const meta = metaLine(item, readPercent);
  const tasks = taskProgressOf(item.excerpt);
  const readPct =
    typeof readPercent === "number" && Number.isFinite(readPercent)
      ? Math.min(100, Math.max(0, Math.round(readPercent)))
      : null;
  const progressPct = tasks
    ? Math.round((tasks.done / tasks.total) * 100)
    : meta.kind === "read"
      ? readPct
      : null;
  const progressNode =
    progressPct !== null ? (
      <RailProgress
        pct={progressPct}
        text={tasks ? `${tasks.done}/${tasks.total}` : `已读 ${readPct ?? 0}%`}
        kind={tasks ? "task" : "read"}
      />
    ) : null;
  const cardProgressNode =
    progressPct !== null ? (
      <RailCardProgress
        kind={tasks ? "task" : "read"}
        text={tasks ? `${tasks.done}/${tasks.total}` : `${progressPct}%`}
      />
    ) : null;
  const pinButton = (
    <button
      type="button"
      data-testid="rail-item-pin"
      data-pinned={pinned ? "true" : "false"}
      aria-label={pinned ? "取消收藏" : "收藏"}
      title={pinned ? "取消收藏" : "收藏"}
      onClick={(e) => {
        e.stopPropagation();
        onTogglePin(item.path);
      }}
      className="shrink-0 rounded p-0.5 text-gray-300 hover:text-gray-600 dark:text-gray-600 dark:hover:text-gray-300"
    >
      <Icon
        name={pinned ? "pinOff" : "pin"}
        size={18}
        color={pinned ? "var(--app-accent)" : undefined}
      />
    </button>
  );

  const title = (className: string) => (
    <span className={className}>
      {segments.map((seg, i) =>
        seg.hit ? (
          <mark key={i} data-testid="rail-hit" className="rail-hit">
            {seg.text}
          </mark>
        ) : (
          <span key={i}>{seg.text}</span>
        ),
      )}
    </span>
  );

  if (density === "compact") {
    return (
      <div
        data-testid="rail-item"
        data-rail-path={item.path}
        data-file-path={item.path}
        {...fileDragHandlers(item.path)}
        data-kind={kind}
        data-density="compact"
        style={{ height: Math.round(DENSITY_HEIGHT.compact * scale) }}
        onMouseMove={onRowMove}
        onMouseEnter={onRowMove}
        onMouseLeave={onRowLeave}
        className="group relative box-border flex items-center gap-1 px-2"
      >
        <button
          type="button"
          onClick={() => onOpen(item.path)}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 text-left hover:bg-gray-100 dark:hover:bg-gray-800"
        >
          <Icon name={iconOfType(kind)} size={18} color={iconColor} />
          {title("truncate text-xs text-gray-700 dark:text-gray-200")}
        </button>
        {progressNode}
        <span
          data-testid="rail-item-time"
          className="shrink-0 text-[10px] text-gray-400 dark:text-gray-500"
        >
          {relativeDate(item.openedAt)}
        </span>
        {pinButton}
      </div>
    );
  }

  if (density === "comfortable") {
    return (
      <div
        data-testid="rail-item"
        data-rail-path={item.path}
        data-file-path={item.path}
        {...fileDragHandlers(item.path)}
        data-kind={kind}
        data-density="comfortable"
        style={{ height: Math.round(DENSITY_HEIGHT.comfortable * scale) }}
        onMouseMove={onRowMove}
        onMouseEnter={onRowMove}
        onMouseLeave={onRowLeave}
        className="group relative box-border flex flex-col justify-center px-2 py-1"
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onOpen(item.path)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            <Icon name={iconOfType(kind)} size={18} color={iconColor} />
            {title("truncate text-xs text-gray-700 dark:text-gray-200")}
          </button>
          {pinButton}
        </div>
        <div
          data-testid="rail-item-sub"
          className="mt-0.5 flex min-w-0 items-center gap-1 pl-[22px] text-[10px] text-gray-400 dark:text-gray-500"
        >
          <Icon name="folder" size={18} />
          <span className="truncate">{parentFolderNameOf(item.path)}</span>
          <span>·</span>
          {progressNode}
          <span className="shrink-0">{relativeDate(item.openedAt)}</span>
          {pinned && (
            <span
              data-testid="rail-item-pinned"
              className="shrink-0 rounded-full bg-[var(--app-accent-soft)] px-1 text-[9px] leading-tight text-[var(--app-accent)]"
            >
              收藏
            </span>
          )}
        </div>
      </div>
    );
  }

  const thumb = thumbDescriptorOf(item);
  const rawExcerpt = item.excerpt || "（暂无正文）";
  const displayExcerpt =
    kind === "markdown" ? stripMarkdownOf(rawExcerpt) : rawExcerpt;
  const excerptSegments = splitByRanges(
    displayExcerpt || rawExcerpt,
    excerptRanges ?? [],
  );

  const actions = (
    <div
      data-testid="rail-card-actions"
      className="absolute bottom-0.5 left-1 z-10 flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
    >
      <IconButton
        icon="eye"
        label="打开"
        size={14}
        tone="chrome"
        data-testid="rail-card-action"
        data-action="open"
        onClick={() => onOpen(item.path)}
      />
      <IconButton
        icon="splitRight"
        label="向右分屏"
        size={14}
        tone="chrome"
        data-testid="rail-card-action"
        data-action="split-right"
        onClick={() => onSplit(item.path, "row")}
      />
      <IconButton
        icon="splitDown"
        label="向下分屏"
        size={14}
        tone="chrome"
        data-testid="rail-card-action"
        data-action="split-down"
        onClick={() => onSplit(item.path, "col")}
      />
      <button
        type="button"
        data-testid="rail-card-action"
        data-action="pin"
        data-pinned={pinned ? "true" : "false"}
        title={pinned ? "取消收藏" : "收藏"}
        aria-label={pinned ? "取消收藏" : "收藏"}
        onClick={() => onTogglePin(item.path)}
        className={`flex items-center gap-0.5 rounded p-0.5 ${
          pinned
            ? "text-[var(--app-accent)]"
            : "text-[var(--app-chrome-rest)] hover:text-[var(--app-chrome-hover)]"
        }`}
      >
        <Icon name={pinned ? "heartFilled" : "heart"} size={14} />
      </button>
      <button
        type="button"
        data-testid="rail-card-action"
        data-action="path"
        title={item.path}
        aria-label={`打开文件位置 ${parentFolderNameOf(item.path)}`}
        onClick={() => onReveal(parentPathOf(item.path))}
        className="flex min-w-0 items-center gap-0.5 truncate rounded p-0.5 text-left text-[10px] text-[var(--app-chrome-rest)] hover:text-[var(--app-chrome-hover)]"
      >
        <Icon name="folder" size={14} />
        <span className="truncate">{parentFolderNameOf(item.path)}</span>
      </button>
    </div>
  );

  return (
    <div
      data-testid="rail-item"
      data-rail-path={item.path}
      data-file-path={item.path}
      {...fileDragHandlers(item.path)}
      data-kind={kind}
      data-density="card"
      style={{ height: Math.round(cardHeight * scale) }}
      onMouseMove={onRowMove}
      onMouseEnter={onRowMove}
      onMouseLeave={onRowLeave}
      className="group relative my-1 box-border flex flex-col justify-between overflow-hidden rounded border border-gray-200 px-2 pb-4 pt-1.5 dark:border-gray-700"
    >
      <div className="flex min-h-0 flex-1 gap-1.5 overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden pr-2">
          <button
            type="button"
            data-testid="rail-card-title"
            onClick={() => onOpen(item.path)}
            className="flex min-w-0 items-start gap-1.5 text-left"
            style={
              thumb
                ? undefined
                : { width: `calc(100% - ${CARD_TOPRIGHT_RESERVE_PX}px)` }
            }
          >
            <Icon name={iconOfType(kind)} size={18} color={iconColor} />
            {title(
              "line-clamp-2 text-xs font-semibold leading-snug text-gray-800 dark:text-gray-100",
            )}
          </button>
          <p
            data-testid="rail-card-excerpt"
            className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-gray-500 dark:text-gray-400"
          >
            {excerptSegments.map((seg, i) =>
              seg.hit ? (
                <mark key={i} data-testid="rail-hit" className="rail-hit">
                  {seg.text}
                </mark>
              ) : (
                <span key={i}>{seg.text}</span>
              ),
            )}
          </p>
        </div>
        {thumb && (
          <div className="mt-3 flex shrink-0 items-center justify-center">
            <RailThumb descriptor={thumb} />
          </div>
        )}
      </div>

      <div
        data-testid="rail-card-topright"
        className="absolute right-1 top-1 z-10 flex items-center gap-1 text-[10px] text-gray-400 dark:text-gray-500"
      >
        {cardProgressNode}
        <span data-testid="rail-card-time" className="shrink-0">
          {meta.date}
        </span>
      </div>

      {actions}
    </div>
  );
}

function RailChips({
  chips,
  active,
  onPick,
}: {
  chips: RailChip[];
  active: RailChipKind;
  onPick: (kind: RailChipKind) => void;
}) {
  return (
    <div data-testid="rail-chips" className="flex flex-wrap gap-1 px-2 pb-1">
      {chips.map((chip) => (
        <button
          key={chip.kind}
          type="button"
          data-testid="rail-chip"
          data-chip={chip.kind}
          data-active={chip.kind === active ? "true" : "false"}
          onClick={() => onPick(chip.kind)}
          className={`rounded-full border px-2 py-0.5 text-[11px] ${
            chip.kind === active
              ? "border-transparent bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
              : "border-gray-200 text-gray-500 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-400 dark:hover:bg-gray-800"
          }`}
        >
          {chip.label}
          <span className="ml-1 text-gray-400 dark:text-gray-500">
            {chip.count}
          </span>
        </button>
      ))}
    </div>
  );
}

function RailSectionHead({
  label,
  sticky,
}: {
  label: string;
  sticky: boolean;
}) {
  return (
    <h3
      className={`${sticky ? "sticky top-0 z-10 " : ""}bg-gray-50/95 px-3 py-1 text-[11px] font-medium text-gray-500 backdrop-blur-sm dark:bg-gray-900/95 dark:text-gray-400`}
    >
      {label}
    </h3>
  );
}

/**
 * 阅读空间竖排栏（layout-portal 6.1）。
 *
 * 两态：隐藏（不渲染，正文满宽）/ 显示（280px flex 常驻，正文 min-width:0 变窄）。
 * 无 12px 边缘条、无鼠标滑入唤出（viewer-document-foundations D4）。
 *
 * 熟练模式（pane-presets-coverage-v1 / G-13）会话内呈现态覆盖：
 * - simple：强制显示（flex 常驻），不写 railState；
 * - hardcore：强制隐藏（不渲染面板）；
 * - standard：不覆盖，按用户 railState 原样。
 * override 由 App.tsx 持有（进入档位时记住 railState、切回 standard 恢复），
 * 本组件只消费，不写 store、不写配置。
 */
export default function ReadingRail({
  onOpenPath,
  railOverride,
  railRevealed,
  overlay = false,
  overlayOpen = false,
  overlayEntryRef,
  overlayPanelRef,
  overlayOnEnter,
  overlayOnLeave,
}: {
  onOpenPath: (path: string) => void | Promise<void>;
  /** 会话内呈现态覆盖：simple 强制展开 / hardcore 强制隐藏 / standard 不覆盖。 */
  railOverride?: "simple" | "standard" | "hardcore";
  /** hardcore 临时显现期（Cmd+Shift+U）：与 railOverride 同一次渲染生效。 */
  railRevealed?: boolean;
  /** 隐藏态悬停浮层形态（rail-hover-overlay / 1.1）：portal 到 body、贴左缘、不挤压正文。 */
  overlay?: boolean;
  /** 浮层开合（由入口 dwell/宽限驱动）；false 时不渲染浮层。 */
  overlayOpen?: boolean;
  /** 入口按钮 ref：浮层 pointerleave 用 relatedTarget 判定是否真离并集（R1）。 */
  overlayEntryRef?: RefObject<HTMLElement | null>;
  /** 浮层面板 ref：供入口 pointerleave 判定并集（R1）。 */
  overlayPanelRef?: RefObject<HTMLDivElement>;
  /** 浮层 pointerenter：进入即取消已排期关闭（R1）。 */
  overlayOnEnter?: () => void;
  /** 浮层 pointerleave：relatedTarget 判定后决定是否排期关闭（R1）。 */
  overlayOnLeave?: (e: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  const railState = useStore((s) => s.railState);
  const scene = useStore((s) => s.scene);
  const readingMode = useStore((s) => s.readingMode);
  const railLayout = useStore((s) => s.railLayout);
  const railDensity = useStore((s) => s.railDensity);
  const railCardHeight = useStore((s) => s.railCardHeight);
  const railQuery = useStore((s) => s.railQuery);
  const railSearchOpen = useStore((s) => s.railSearchOpen);
  const railSection = useStore((s) => s.railSection);
  const railChip = useStore((s) => s.railChip);
  const recentFiles = useStore((s) => s.recentFiles);
  const tabs = useStore((s) => s.tabs);
  const activeTabId = useStore((s) => s.activeTabId);
  const scrollPositions = useStore((s) => s.scrollPositions);
  const previewEnabled = useStore((s) => s.previewSettings.enabled);
  const viewSpec = useStore((s) => s.viewSpec);
  const pinnedPaths = useStore((s) => s.pinnedPaths);
  const togglePinnedPath = useStore((s) => s.togglePinnedPath);
  const configLoaded = useEditorStore((s) => s.configLoaded);
  const railPinHidden = useEditorStore((s) => s.config.railPinHidden ?? false);

  const toggleRailPin = useStore((s) => s.toggleRailPin);
  const applyAutoRailState = useStore((s) => s.applyAutoRailState);
  const setRailLayout = useStore((s) => s.setRailLayout);
  const setRailDensity = useStore((s) => s.setRailDensity);
  const setRailCardHeight = useStore((s) => s.setRailCardHeight);
  const setRailQuery = useStore((s) => s.setRailQuery);
  const openRailSearch = useStore((s) => s.openRailSearch);
  const closeRailSearch = useStore((s) => s.closeRailSearch);
  const setRailSection = useStore((s) => s.setRailSection);
  const setRailChip = useStore((s) => s.setRailChip);
  const saveRailViewSpec = useStore((s) => s.saveRailViewSpec);

  const [menuOpen, setMenuOpen] = useState(false);
  const [snapshots, setSnapshots] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [locatedPath, setLocatedPath] = useState<string | null>(null);
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [workspaceHits, setWorkspaceHits] = useState<WorkspaceHit[]>([]);
  const [searchedQuery, setSearchedQuery] = useState("");
  const [searchingMode, setSearchingMode] = useState<"local" | "workspace">(
    "local",
  );
  const [searchedScopeKey, setSearchedScopeKey] = useState<string>("none");
  const [searchChip, setSearchChip] = useState<RailChipKind>("all");
  const [searchTime, setSearchTime] = useState<RailSearchTime>("all");
  const [railWidth, setRailWidthState] = useState(viewSpec.railPinnedWidth);
  const [menuFlip, setMenuFlip] = useState(false);

  const sources = useStore((s) => s.sources);
  const currentSourceId = useStore((s) => s.currentSourceId);
  const setCurrentSourceId = useStore((s) => s.setCurrentSourceId);

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [sourceStatus, setSourceStatus] = useState<IndexSourceStatus | null>(
    null,
  );
  const [sourceBusy, setSourceBusy] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);
  const switcherHoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const locateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchSeq = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuHoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverOpenMenu = (): void => {
    if (menuHoverTimer.current) clearTimeout(menuHoverTimer.current);
    menuHoverTimer.current = setTimeout(() => {
      setMenuOpen(true);
      loadSnapshots();
    }, 120);
  };
  const hoverCloseMenu = (): void => {
    if (menuHoverTimer.current) clearTimeout(menuHoverTimer.current);
    menuHoverTimer.current = setTimeout(() => setMenuOpen(false), 240);
  };
  const railPanelRef = useRef<HTMLDivElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const hoverZoneRef = useRef<{ path: string; zone: "left" | "right" } | null>(
    null,
  );

  const clearTimer = useCallback(
    (ref: { current: ReturnType<typeof setTimeout> | null }) => {
      if (ref.current) {
        clearTimeout(ref.current);
        ref.current = null;
      }
    },
    [],
  );

  // 配置重载（快照恢复 / 启动）后同步外部写入的宽度：渲染期调整，避免 effect 回写
  const [prevSpecWidth, setPrevSpecWidth] = useState(viewSpec.railPinnedWidth);
  if (prevSpecWidth !== viewSpec.railPinnedWidth) {
    setPrevSpecWidth(viewSpec.railPinnedWidth);
    setRailWidthState(viewSpec.railPinnedWidth);
  }

  const onResizeStart = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startWidth = railWidth;
      let last = startWidth;
      const handle = e.currentTarget;
      handle.setPointerCapture(e.pointerId);
      const detach = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      const onMove = (ev: PointerEvent) => {
        // 拖动中允许预览到低于最小宽度（不实时收起，松手才判定，design D6）。
        last = Math.min(
          RAIL_PINNED_WIDTH_MAX,
          Math.max(
            RAIL_DRAG_PREVIEW_MIN,
            Math.round(startWidth + ev.clientX - startX),
          ),
        );
        setRailWidthState(last);
      };
      const onUp = () => {
        detach();
        if (handle.hasPointerCapture?.(e.pointerId)) {
          handle.releasePointerCapture(e.pointerId);
        }
        // 松手判定：<240 收起为隐藏态（宽度记忆保留，不写持久值）；≥240 持久化。
        if (planRailDragRelease(last, RAIL_PINNED_WIDTH_MIN) === "collapse") {
          // 收起时把本地宽度回滚到记忆值：拖拽预览值（<240）不覆盖记忆，
          // 再次展开恢复收起前宽度（A-3.2）。
          setRailWidthState(useStore.getState().viewSpec.railPinnedWidth);
          useStore.getState().collapseRail();
          return;
        }
        useStore.getState().applyViewSpec({ railPinnedWidth: last });
        void saveAppConfig();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [railWidth],
  );

  // 状态变化时清掉预览计时器：避免过期回调把预览拉回旧态
  useEffect(() => {
    clearTimer(previewTimer);
  }, [railState, clearTimer]);

  // 预览总开关关闭时取消待触发的悬停计时器，避免关闭后仍弹出
  useEffect(() => {
    if (!previewEnabled) clearTimer(previewTimer);
  }, [previewEnabled, clearTimer]);

  // 折叠即清空搜索：不留残余过滤
  useEffect(() => {
    if (railState === "collapsed") closeRailSearch();
  }, [railState, closeRailSearch]);

  useEffect(() => {
    if (railSearchOpen) inputRef.current?.focus();
  }, [railSearchOpen, railQuery]);

  useEffect(() => {
    const onLocate = (e: Event) => {
      const path = (e as CustomEvent<string>).detail;
      if (typeof path === "string") setLocatedPath(path);
    };
    window.addEventListener("rail-locate", onLocate);
    return () => window.removeEventListener("rail-locate", onLocate);
  }, []);

  useEffect(() => {
    if (recentScanStarted || !configLoaded || !isTauriEnv()) return;
    recentScanStarted = true;
    let cancelled = false;
    invoke<RecentFile[]>("list_recent_documents")
      .then((files) => {
        if (cancelled || !Array.isArray(files)) return;
        useStore.getState().mergeRecentFiles(files);
      })
      .catch((e) => log.warn("Rail", "读取本机最近文件失败", e));
    return () => {
      cancelled = true;
    };
  }, [configLoaded]);

  // 检索：query 去抖 300ms；序号丢弃过期响应。有源走 workspace_search（源作用域），
  // 无源回退本机 search_documents。searchingMode 记住已回包的通道，避免切源时
  // 用另一通道的结果覆盖。
  useEffect(() => {
    const query = railQuery.trim();
    const scopeKey = currentSourceId ?? "none";
    // 仅当 query 与作用域都未变才跳过；切源/切全部/切无源必须重发，否则
    // searching 转 true 却永远不回包（旧结果残留 + 卡在「检索中…」）。
    if (
      !query ||
      !isTauriEnv() ||
      (query === searchedQuery && scopeKey === searchedScopeKey)
    ) {
      searchSeq.current += 1;
      return;
    }
    const seq = ++searchSeq.current;
    clearTimer(searchTimer);
    searchTimer.current = setTimeout(() => {
      searchTimer.current = null;
      const isSourceScope = currentSourceId !== null;
      const request = isSourceScope
        ? workspaceSearch(query, {
            limit: SEARCH_LIMIT,
            ...(currentSourceId === "all"
              ? { allSources: true }
              : { sourceId: currentSourceId }),
          })
        : invoke<SearchHit[]>("search_documents", {
            query,
            limit: SEARCH_LIMIT,
          });
      request
        .then((hits) => {
          if (searchSeq.current !== seq) return;
          if (isSourceScope) {
            setWorkspaceHits(Array.isArray(hits) ? (hits as WorkspaceHit[]) : []);
            setSearchHits([]);
            setSearchingMode("workspace");
          } else {
            setSearchHits(Array.isArray(hits) ? (hits as SearchHit[]) : []);
            setWorkspaceHits([]);
            setSearchingMode("local");
          }
          setSearchedQuery(query);
          setSearchedScopeKey(scopeKey);
        })
        .catch(() => {
          if (searchSeq.current !== seq) return;
          setSearchHits([]);
          setWorkspaceHits([]);
          setSearchedQuery(query);
          setSearchedScopeKey(scopeKey);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimer(searchTimer);
  }, [
    railQuery,
    searchedQuery,
    searchedScopeKey,
    currentSourceId,
    clearTimer,
  ]);

  const scopeKey = currentSourceId ?? "none";
  const searching =
    railQuery.trim() !== "" &&
    (railQuery.trim() !== searchedQuery || scopeKey !== searchedScopeKey);

  useEffect(() => {
    if (!locatedPath) return;
    const panel = railPanelRef.current;
    if (!panel) return;
    const matches = Array.from(
      panel.querySelectorAll<HTMLElement>(
        `[data-rail-path="${CSS.escape(locatedPath)}"]`,
      ),
    );
    if (matches.length === 0) return;
    matches[0].scrollIntoView({ block: "nearest" });
    for (const el of matches) {
      el.setAttribute("data-located", "true");
      el.classList.add("rail-located");
    }
    clearTimer(locateTimer);
    locateTimer.current = setTimeout(() => {
      locateTimer.current = null;
      for (const el of matches) {
        el.removeAttribute("data-located");
        el.classList.remove("rail-located");
      }
    }, 1600);
    return () => {
      clearTimer(locateTimer);
      for (const el of matches) {
        el.removeAttribute("data-located");
        el.classList.remove("rail-located");
      }
    };
  }, [locatedPath, railState, clearTimer]);

  useEffect(
    () => () => {
      clearTimer(noticeTimer);
      clearTimer(locateTimer);
    },
    [clearTimer],
  );

  // 栏宽小于菜单宽度时，right-0 会把菜单顶到视口左缘之外，改用 left-0 翻转
  useLayoutEffect(() => {
    if (!menuOpen) return;
    const anchor = menuRef.current;
    const menuEl = anchor?.querySelector<HTMLElement>(
      '[data-testid="rail-menu"]',
    );
    if (!anchor || !menuEl) return;
    setMenuFlip(anchor.getBoundingClientRect().right - menuEl.offsetWidth < 0);
  }, [menuOpen, railWidth]);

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

  const showNotice = useCallback(
    (message: string) => {
      setNotice(message);
      clearTimer(noticeTimer);
      noticeTimer.current = setTimeout(() => setNotice(null), 2400);
    },
    [clearTimer],
  );

  // readingMode 优先：沉浸态下档位覆盖不生效（G-13），轨按沉浸规则走。
  const overrideActive = railOverride !== "standard" && !readingMode;

  // 布局 / 密度 / 筛选变化后列表回顶
  useEffect(() => {
    const el = listScrollRef.current;
    if (el) el.scrollTop = 0;
  }, [railLayout, railDensity, railChip, searchChip, searchTime]);

  const readPercentFor = useCallback(
    (path: string): number | undefined => readPercentOf(scrollPositions[path]),
    [scrollPositions],
  );

  const openInSplit = useCallback(
    (path: string, dir: "row" | "col") => {
      useStore.getState().splitPane(dir);
      void Promise.resolve(onOpenPath(path));
    },
    [onOpenPath],
  );

  // 悬浮预览锚定：x 恒 = 栏右缘 + 12（item 满宽，右缘 = 栏右缘），y 跟随行顶
  const openRowPreview = useCallback((item: RecentFile, el: HTMLElement) => {
    const st = useStore.getState();
    if (!st.previewSettings.enabled || !st.previewSettings.railHover) return;
    const rect = el.getBoundingClientRect();
    const current = st.preview?.source === "rail" ? st.preview : null;
    const size = clampPreviewSize(
      current
        ? { w: current.w, h: current.h }
        : { w: PREVIEW_RAIL_NARROW_W, h: PREVIEW_DEFAULT_H },
      PREVIEW_RAIL_NARROW_MIN_W,
    );
    const anchor = anchorFromRail({
      railRightX: rect.right,
      rowTopY: rect.top,
      rowHeight: rect.height,
      size,
      viewport: { width: window.innerWidth, height: window.innerHeight },
    });
    st.openPreview({
      path: item.path,
      title: item.title,
      x: anchor.x,
      y: anchor.y,
      w: size.w,
      h: size.h,
      flippedX: anchor.flipped.x,
      flippedY: anchor.flipped.y,
      source: "rail",
      narrow: true,
    });
  }, []);

  const onRowEnter = useCallback(
    (item: RecentFile, el: HTMLElement) => {
      const st = useStore.getState();
      if (!st.previewSettings.enabled || !st.previewSettings.railHover) return;
      clearTimer(previewTimer);
      // 已开则立即重锚到新行（x 不变、y 跟随），首次打开才走 250ms 延时
      if (st.preview?.source === "rail") {
        openRowPreview(item, el);
        return;
      }
      previewTimer.current = setTimeout(() => {
        previewTimer.current = null;
        openRowPreview(item, el);
      }, HOVER_DELAY_MS);
    },
    [clearTimer, openRowPreview],
  );

  const onRowLeftHalf = useCallback(() => {
    clearTimer(previewTimer);
    const st = useStore.getState();
    const p = st.preview;
    if (!p || p.source !== "rail" || p.pinned) return;
    st.closePreview();
  }, [clearTimer]);

  const handleRowMove = useCallback(
    (item: RecentFile, el: HTMLElement, e: ReactMouseEvent<HTMLElement>) => {
      const st = useStore.getState();
      if (!st.previewSettings.enabled || !st.previewSettings.railHover) return;
      const zone = isThumbZoneOfBox({ x: e.clientX, y: e.clientY }, boxOf(el))
        ? ("right" as const)
        : ("left" as const);
      const prev = hoverZoneRef.current;
      if (prev && prev.path === item.path && prev.zone === zone) return;
      hoverZoneRef.current = { path: item.path, zone };
      if (zone === "right") onRowEnter(item, el);
      else onRowLeftHalf();
    },
    [onRowEnter, onRowLeftHalf],
  );

  const onRowLeave = useCallback(() => {
    hoverZoneRef.current = null;
    clearTimer(previewTimer);
  }, [clearTimer]);

  const loadSnapshots = useCallback(() => {
    if (!isTauriEnv()) return;
    invoke<string[]>("list_config_snapshots")
      .then(setSnapshots)
      .catch((e) => log.warn("Rail", "读取快照失败", e));
  }, []);

  const loadRailSourceStatus = useCallback(() => {
    if (!isTauriEnv()) {
      setSourceStatus(null);
      return;
    }
    getIndexStatus()
      .then((status) => {
        const current = useStore.getState().currentSourceId;
        if (current === "all") {
          setSourceStatus(aggregateIndexStatus(status.sources));
          return;
        }
        const entry = status.sources.find((s) => s.sourceId === current) ?? null;
        setSourceStatus(entry ? entry.status : null);
      })
      .catch((e) => log.warn("Rail", "读取索引状态失败", e));
  }, []);

  useEffect(() => {
    loadRailSourceStatus();
    window.addEventListener("focus", loadRailSourceStatus);
    return () => window.removeEventListener("focus", loadRailSourceStatus);
  }, [loadRailSourceStatus, railState, currentSourceId, sources]);

  // 自动默认态（data-sources-local-index / design D6）：workspace 场景下按
  // 窗口内宽 + （有源 / 首进）决定显示；窄窗自动折叠；手动隐藏记忆优先。
  // 挂载即解析一次（首进），之后 resize 去抖跟随，避免拖拽窗口抖动。
  const hasEnteredWorkspaceRef = useRef(false);
  useEffect(() => {
    if (scene !== "workspace") return;
    const firstEnter = !hasEnteredWorkspaceRef.current;
    hasEnteredWorkspaceRef.current = true;
    applyAutoRailState(
      window.innerWidth,
      useStore.getState().currentSourceId !== null,
      firstEnter,
    );
  }, [scene, applyAutoRailState]);

  useEffect(() => {
    if (scene !== "workspace") return;
    const onResize = (): void => {
      applyAutoRailState(
        window.innerWidth,
        useStore.getState().currentSourceId !== null,
        false,
      );
    };
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onResizeDebounced = (): void => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(onResize, 120);
    };
    window.addEventListener("resize", onResizeDebounced);
    return () => {
      window.removeEventListener("resize", onResizeDebounced);
      if (timer) clearTimeout(timer);
    };
  }, [scene, applyAutoRailState]);

  useDataSourceScope();

  const activeSources = useMemo(
    () => sources.filter((s) => !s.archivedAt),
    [sources],
  );
  const currentSource =
    currentSourceId && currentSourceId !== "all"
      ? sources.find((s) => s.id === currentSourceId) ?? null
      : null;
  const switcherLabel =
    currentSourceId === "all"
      ? "全部数据源"
      : (currentSource?.name ?? "全部数据源");
  const switcherRoot = currentSource?.roots[0] ?? null;

  const hasSource = activeSources.length > 0;
  const searchPlaceholder = hasSource
    ? currentSourceId === "all"
      ? "搜索全部数据源…"
      : "搜索当前数据源…"
    : "搜索本机文件";
  const treeSourceIds = useMemo(
    () =>
      currentSourceId === "all"
        ? activeSources.map((s) => s.id)
        : (currentSource ? [currentSource.id] : []),
    [activeSources, currentSourceId, currentSource],
  );

  const [treeEntries, setTreeEntries] = useState<
    Record<string, SourceDirEntry[]>
  >({});
  const [treeExpanded, setTreeExpanded] = useState<Record<string, string[]>>(
    {},
  );
  const [treeLoading, setTreeLoading] = useState<Record<string, string[]>>({});
  const [treeErrors, setTreeErrors] = useState<Record<string, string>>({});
  const treeLoadedFor = useRef<Set<string>>(new Set());

  const loadTreeDir = useCallback(
    async (sourceId: string, relPath: string) => {
      setTreeLoading((prev) => ({
        ...prev,
        [sourceId]: [...(prev[sourceId] ?? []), relPath],
      }));
      try {
        const result: SourceDirResult = await listSourceDir(
          sourceId,
          relPath || undefined,
        );
        const normalized = result.relPath || TREE_ROOT;
        setTreeEntries((prev) => ({
          ...prev,
          [`${sourceId} ${normalized}`]: result.entries,
        }));
        setTreeErrors((prev) => {
          if (!(sourceId in prev)) return prev;
          const next = { ...prev };
          delete next[sourceId];
          return next;
        });
      } catch (e) {
        setTreeErrors((prev) => ({
          ...prev,
          [sourceId]: `读取目录失败：${
            e instanceof Error ? e.message : String(e)
          }`,
        }));
      } finally {
        setTreeLoading((prev) => ({
          ...prev,
          [sourceId]: (prev[sourceId] ?? []).filter((p) => p !== relPath),
        }));
      }
    },
    [],
  );

  useEffect(() => {
    if (!hasSource) {
      treeLoadedFor.current = new Set();
      setTreeEntries({});
      setTreeExpanded({});
      setTreeLoading({});
      setTreeErrors({});
      return;
    }
    for (const sourceId of treeSourceIds) {
      if (treeLoadedFor.current.has(sourceId)) continue;
      treeLoadedFor.current.add(sourceId);
      const restored = readExpandedRelPaths(sourceId).filter(
        (p) => p !== TREE_ROOT,
      );
      setTreeExpanded((prev) => ({
        ...prev,
        [sourceId]: restored.length > 0 ? [...restored, TREE_ROOT] : [TREE_ROOT],
      }));
      void loadTreeDir(sourceId, TREE_ROOT);
      for (const relPath of restored) {
        if (treeLoadedFor.current.has(`${sourceId} ${relPath}`)) continue;
        treeLoadedFor.current.add(`${sourceId} ${relPath}`);
        void loadTreeDir(sourceId, relPath);
      }
    }
  }, [hasSource, treeSourceIds, loadTreeDir]);

  const onToggleTreeDir = useCallback(
    (sourceId: string, relPath: string) => {
      setTreeExpanded((prev) => {
        const current = prev[sourceId] ?? [];
        const expanding = !current.includes(relPath);
        const next = expanding
          ? [...current, relPath]
          : current.filter((p) => p !== relPath);
        writeExpandedRelPaths(
          sourceId,
          next.filter((p) => p !== TREE_ROOT),
        );
        return { ...prev, [sourceId]: next };
      });
      if (
        treeLoadedFor.current.has(`${sourceId} ${relPath}`) ||
        relPath === TREE_ROOT
      ) {
        return;
      }
      treeLoadedFor.current.add(`${sourceId} ${relPath}`);
      void loadTreeDir(sourceId, relPath);
    },
    [loadTreeDir],
  );

  const openTreeFile = useCallback(
    (sourceId: string, relPath: string) => {
      void openSourceDocument(sourceId, relPath);
    },
    [],
  );

  const splitTreeFile = useCallback(
    (sourceId: string, relPath: string, dir: "row" | "col") => {
      void openSourceDocumentInSplit(sourceId, relPath, dir);
    },
    [],
  );

  const revealTreeFile = useCallback(
    (sourceId: string, relPath: string) => {
      const source = sources.find((s) => s.id === sourceId);
      const root = source?.roots[0];
      if (!root) return;
      revealInFinder(`${root}/${relPath}`);
    },
    [sources],
  );

  const toggleTreePin = useCallback(
    (sourceId: string, relPath: string) => {
      const source = sources.find((s) => s.id === sourceId);
      const root = source?.roots[0];
      if (!root) return;
      togglePinnedPath(`${root}/${relPath}`);
    },
    [sources, togglePinnedPath],
  );

  const treePinnedPaths = useMemo(
    () =>
      pinnedPaths.filter((p) =>
        treeSourceIds.some((id) => {
          const source = sources.find((s) => s.id === id);
          const root = source?.roots[0];
          return root ? p.startsWith(`${root}/`) : false;
        }),
      ),
    [pinnedPaths, treeSourceIds, sources],
  );

  const treeReadPercentFor = useCallback(
    (key: string): number | undefined => {
      const sourceId = treeSourceIds[0];
      const source = sources.find((s) => s.id === sourceId);
      const root = source?.roots[0];
      if (!root) return undefined;
      const relPath = key.startsWith(`${sourceId}::`) ? key.slice(sourceId.length + 2) : key;
      return readPercentOf(scrollPositions[`${root}/${relPath}`]);
    },
    [treeSourceIds, sources, scrollPositions],
  );

  const closeSwitcher = useCallback(() => {
    if (switcherHoverTimer.current) {
      clearTimeout(switcherHoverTimer.current);
      switcherHoverTimer.current = null;
    }
    setSwitcherOpen(false);
  }, []);

  const hoverOpenSwitcher = useCallback(() => {
    if (switcherHoverTimer.current) clearTimeout(switcherHoverTimer.current);
    switcherHoverTimer.current = setTimeout(
      () => setSwitcherOpen(true),
      SOURCE_SWITCHER_DWELL_MS,
    );
  }, []);

  // dwell 语义是「停稳 90ms 才开」，不是「容器内累计驻留 90ms」。
  // 切换条是全宽（w-full），沿条方向扫过整条天然 >90ms，若只在 enter 布防、
  // 移动不重置，快速掠过也会到点开面板（#3027）。故指针移动即清掉并重排
  // dwell；已打开时不动定时器，避免干扰既有宽限关闭与面板内移动。
  const hoverMoveSwitcher = useCallback(() => {
    if (switcherOpen) return;
    if (switcherHoverTimer.current) clearTimeout(switcherHoverTimer.current);
    switcherHoverTimer.current = setTimeout(
      () => setSwitcherOpen(true),
      SOURCE_SWITCHER_DWELL_MS,
    );
  }, [switcherOpen]);

  const hoverCloseSwitcher = useCallback(() => {
    if (switcherHoverTimer.current) clearTimeout(switcherHoverTimer.current);
    switcherHoverTimer.current = setTimeout(
      () => setSwitcherOpen(false),
      SOURCE_SWITCHER_GRACE_MS,
    );
  }, []);

  useEffect(() => {
    if (!switcherOpen) return;
    const onDown = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSwitcherOpen(false);
    };
    const onScroll = () => setSwitcherOpen(false);
    const onResize = () => setSwitcherOpen(false);
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [switcherOpen]);

  useEffect(() => {
    return () => {
      if (switcherHoverTimer.current) clearTimeout(switcherHoverTimer.current);
    };
  }, []);

  const runSourceAction = useCallback(
    async (action: () => Promise<unknown>, doneMessage: string) => {
      setSourceBusy(true);
      try {
        await action();
        await loadRailSourceStatus();
        showNotice(doneMessage);
      } catch (e) {
        log.warn("Rail", "数据源操作失败", e);
        showNotice("操作失败");
      } finally {
        setSourceBusy(false);
      }
    },
    [loadRailSourceStatus, showNotice],
  );

  const onAddSource = useCallback(async () => {
    setSwitcherOpen(false);
    try {
      const picked = await open({ directory: true, multiple: false });
      if (typeof picked !== "string" || picked === null) return;
      setSourceBusy(true);
      const created = await addSource(picked);
      await refreshSourceScope();
      useStore.getState().setCurrentSourceId(created.id);
      await loadRailSourceStatus();
      notifySourcesChanged();
      showNotice("已添加数据源。");
    } catch (e) {
      log.warn("Rail", "添加数据源失败", e);
      showNotice("添加数据源失败");
    } finally {
      setSourceBusy(false);
    }
  }, [loadRailSourceStatus, showNotice]);

  const onRevealRoot = useCallback(() => {
    setSwitcherOpen(false);
    if (switcherRoot) revealInFinder(switcherRoot);
  }, [switcherRoot]);

  const onRescan = useCallback(() => {
    setSwitcherOpen(false);
    const id = currentSourceId && currentSourceId !== "all" ? currentSourceId : undefined;
    void runSourceAction(() => rescanIndex(id), "已重新扫描。");
  }, [currentSourceId, runSourceAction]);

  const onRebuild = useCallback(() => {
    setSwitcherOpen(false);
    const id = currentSourceId && currentSourceId !== "all" ? currentSourceId : undefined;
    void runSourceAction(() => rebuildIndex(id), "已重建索引。");
  }, [currentSourceId, runSourceAction]);

  const onManageSources = useCallback(() => {
    setSwitcherOpen(false);
    useStore.getState().requestSettingsSection("data");
    useStore.getState().setScene("settings");
  }, []);

  const restoreSnapshot = useCallback(
    (name: string) => {
      if (!isTauriEnv()) return;
      invoke("restore_config_snapshot", { name })
        .then(() => {
          reloadAppConfig();
          showNotice("已恢复快照");
        })
        .catch((e) => log.error("Rail", "恢复快照失败", e));
    },
    [showNotice],
  );

  const chips = useMemo(() => fileTypeChips(recentFiles), [recentFiles]);

  const searchMatches = useMemo(
    () =>
      searchingMode === "local" &&
      railQuery.trim() === searchedQuery &&
      scopeKey === searchedScopeKey
        ? filterSearchHits(searchHits, {
            chip: searchChip,
            time: searchTime,
            query: railQuery,
          })
        : [],
    [
      searchHits,
      searchedQuery,
      searchedScopeKey,
      scopeKey,
      searchChip,
      searchTime,
      railQuery,
      searchingMode,
    ],
  );
  const workspaceMatches = useMemo(
    () =>
      searchingMode === "workspace" &&
      railQuery.trim() === searchedQuery &&
      scopeKey === searchedScopeKey
        ? filterWorkspaceHits(workspaceHits, {
            chip: searchChip,
            query: railQuery,
          })
        : [],
    [
      workspaceHits,
      searchedQuery,
      searchedScopeKey,
      scopeKey,
      searchChip,
      railQuery,
      searchingMode,
    ],
  );
  const workspaceGroups = useMemo(
    () => groupWorkspaceHits(workspaceMatches),
    [workspaceMatches],
  );
  const searchChips = useMemo(
    () =>
      fileTypeChips(
        railQuery.trim() === searchedQuery && scopeKey === searchedScopeKey
          ? searchingMode === "workspace"
            ? workspaceHits.map((h) => ({ path: h.relPath }))
            : searchHits
          : [],
      ),
    [
      searchHits,
      workspaceHits,
      searchedQuery,
      searchedScopeKey,
      scopeKey,
      railQuery,
      searchingMode,
    ],
  );

  const panelWidth = railWidth;
  const railSections = hasSource
    ? viewSpec.pinnedAndRecentOnly
      ? applyPinnedAndRecentOnly(SOURCE_SECTIONS)
      : SOURCE_SECTIONS
    : NO_SOURCE_SECTIONS;
  const activeSection = hasSource
    ? resolveActiveSection(railSections, railSection)
    : (NO_SOURCE_SECTIONS.some((s) => s.key === railSection)
        ? railSection
        : "recent");

  const itemsForSection = useCallback(
    (section: RailSection): RecentFile[] => {
      if (section === "now") {
        const tab = activeTabId ? tabs[activeTabId] : null;
        return tab?.path ? recentFiles.filter((f) => f.path === tab.path) : [];
      }
      if (section === "pinned") {
        return recentFiles.filter((f) => pinnedPaths.includes(f.path));
      }
      return recentFiles;
    },
    [activeTabId, tabs, recentFiles, pinnedPaths],
  );

  const renderList = (section: RailSection): ReactNode => {
    if (section === "data") {
      if (!hasSource) {
        return (
          <div
            data-testid="rail-empty"
            data-section="data"
            className="px-3 py-3 text-[11px] text-gray-400 dark:text-gray-500"
          >
            {EMPTY_TEXT.data}
          </div>
        );
      }
      return (
        <div data-testid="rail-tree">
          {treeSourceIds.map((sourceId) => {
            const source = sources.find((s) => s.id === sourceId);
            const expanded = new Set(treeExpanded[sourceId] ?? []);
            const entriesByPath = new Map<string, SourceDirEntry[]>();
            for (const [key, entries] of Object.entries(treeEntries)) {
              const sep = key.indexOf(" ");
              if (sep < 0) continue;
              const keySource = key.slice(0, sep);
              if (keySource !== sourceId) continue;
              entriesByPath.set(key.slice(sep + 1), entries);
            }
            const loadingPaths = new Set(treeLoading[sourceId] ?? []);
            const errorByPath = new Map<string, string>();
            const error = treeErrors[sourceId];
            if (error) errorByPath.set(TREE_ROOT, error);
            return (
              <RailSourceTree
                key={sourceId}
                sourceId={sourceId}
                sourceName={source?.name ?? sourceId}
                expanded={expanded}
                entriesByPath={entriesByPath}
                loadingPaths={loadingPaths}
                errorByPath={errorByPath}
                pinnedPaths={treePinnedPaths}
                readPercentFor={treeReadPercentFor}
                blockColors={viewSpec.blockColors}
                onToggle={(relPath) => onToggleTreeDir(sourceId, relPath)}
                onOpenFile={(relPath) => openTreeFile(sourceId, relPath)}
                onSplitFile={(relPath, dir) =>
                  splitTreeFile(sourceId, relPath, dir)
                }
                onRevealFile={(relPath) => revealTreeFile(sourceId, relPath)}
                onTogglePinFile={(relPath) => toggleTreePin(sourceId, relPath)}
                onRowMove={handleRowMove}
                onRowLeave={onRowLeave}
              />
            );
          })}
        </div>
      );
    }
    const chip: RailChipKind = section === "category" ? railChip : "all";
    const matches = filterRailItems(itemsForSection(section), {
      chip,
      query: railQuery,
    }).filter(
      (m) => !viewSpec.unreadOnly || isUnread(m.item.path, scrollPositions),
    );
    return (
      <>
        {section === "category" && (
          <RailChips chips={chips} active={railChip} onPick={setRailChip} />
        )}
        {matches.length === 0 ? (
          <div
            data-testid="rail-empty"
            data-section={section}
            className="px-3 py-3 text-[11px] text-gray-400 dark:text-gray-500"
          >
            {EMPTY_TEXT[section]}
          </div>
        ) : (
          matches.map((m) => (
            <RailRow
              key={m.item.path}
              item={m.item}
              ranges={m.ranges}
              density={railDensity}
              cardHeight={railCardHeight}
              pinned={pinnedPaths.includes(m.item.path)}
              readPercent={readPercentFor(m.item.path)}
              scale={section === "pinned" ? viewSpec.pinnedSegmentScale : 1}
              blockColors={viewSpec.blockColors}
              onOpen={onOpenPath}
              onSplit={openInSplit}
              onReveal={revealInFinder}
              onTogglePin={togglePinnedPath}
              onRowMove={(e) => handleRowMove(m.item, e.currentTarget, e)}
              onRowLeave={onRowLeave}
            />
          ))
        )}
      </>
    );
  };

  const onSearchKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    if (railQuery !== "") {
      setRailQuery("");
      inputRef.current?.focus();
    } else {
      closeRailSearch();
      useStore.getState().collapseRail();
    }
  };

  const sourceDotStatus: IndexSourceStatus | null =
    currentSourceId === "all" ? sourceStatus : (sourceStatus ?? null);

  const sourceSwitcher = activeSources.length > 0 && (
    <div
      ref={switcherRef}
      className="relative"
      onPointerEnter={hoverOpenSwitcher}
      onPointerMove={hoverMoveSwitcher}
      onPointerLeave={hoverCloseSwitcher}
    >
      <button
        type="button"
        data-testid="rail-source-switcher"
        aria-haspopup="menu"
        aria-expanded={switcherOpen}
        title={`${switcherLabel} · ${sourceDotStatus ? INDEX_STATUS_LABELS[sourceDotStatus] : ""}`}
        onClick={() => setSwitcherOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-[11px] text-[var(--app-text-2)] hover:bg-[var(--app-sunken)]"
        style={{ minHeight: "var(--rail-source-bar-height)" }}
      >
        {sourceDotStatus && (
          <span
            data-testid="rail-source-status-dot"
            data-status={sourceDotStatus}
            aria-label={`数据源状态：${INDEX_STATUS_LABELS[sourceDotStatus]}`}
            className="rail-source-status-dot shrink-0 rounded-full"
            style={{
              width: "var(--rail-status-dot)",
              height: "var(--rail-status-dot)",
              backgroundColor: `var(${RAIL_STATUS_DOT_TOKEN[sourceDotStatus]})`,
            }}
          />
        )}
        <span className="min-w-0 flex-1 truncate">{switcherLabel}</span>
        <Icon name="chevronDown" size={14} />
      </button>
      {switcherOpen && (
        <div
          data-testid="rail-source-menu"
          role="menu"
          aria-label="数据源"
          className="absolute left-0 top-full z-50 mt-1 w-60 rounded border border-[var(--app-border)] bg-[var(--app-surface)] py-1 text-xs shadow-lg"
        >
          <div className="px-3 py-1 text-[10px] uppercase text-[var(--app-text-3)]">
            数据源
          </div>
          {activeSources.map((source) => (
            <button
              key={source.id}
              type="button"
              role="menuitemradio"
              aria-checked={currentSourceId === source.id}
              data-testid={`rail-source-option-${source.id}`}
              onClick={() => {
                setCurrentSourceId(source.id);
                closeSwitcher();
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--app-sunken)]"
            >
              {currentSourceId === source.id ? (
                <Icon name="check" size={18} />
              ) : (
                <span className="w-[18px]" />
              )}
              <span className="truncate">{source.name}</span>
            </button>
          ))}
          <button
            type="button"
            role="menuitemradio"
            aria-checked={currentSourceId === "all"}
            data-testid="rail-source-option-all"
            onClick={() => {
              setCurrentSourceId("all");
              closeSwitcher();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--app-sunken)]"
          >
            {currentSourceId === "all" ? (
              <Icon name="check" size={18} />
            ) : (
              <span className="w-[18px]" />
            )}
            全部数据源
          </button>
          <div className="mt-1 border-t border-[var(--app-border)]" />
          <button
            type="button"
            role="menuitem"
            data-testid="rail-source-add"
            disabled={sourceBusy}
            onClick={() => void onAddSource()}
            className="block w-full px-3 py-1.5 text-left hover:bg-[var(--app-sunken)] disabled:opacity-50"
          >
            添加数据源…
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="rail-source-manage"
            onClick={onManageSources}
            className="block w-full px-3 py-1.5 text-left hover:bg-[var(--app-sunken)]"
          >
            管理数据源
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="rail-source-reveal"
            disabled={!switcherRoot}
            onClick={onRevealRoot}
            className="block w-full px-3 py-1.5 text-left hover:bg-[var(--app-sunken)] disabled:opacity-50"
          >
            在 Finder 显示根目录
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="rail-source-rescan"
            disabled={sourceBusy}
            onClick={onRescan}
            className="block w-full px-3 py-1.5 text-left hover:bg-[var(--app-sunken)] disabled:opacity-50"
          >
            重新扫描索引
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="rail-source-rebuild"
            disabled={sourceBusy}
            onClick={onRebuild}
            className="block w-full px-3 py-1.5 text-left hover:bg-[var(--app-sunken)] disabled:opacity-50"
          >
            重建索引
          </button>
        </div>
      )}
    </div>
  );

  const header = (
    <div className="flex flex-col gap-1 border-b border-[var(--app-border)] px-2 py-1.5">
      {sourceSwitcher}
      <div className="flex items-center gap-1">
      {(["stacked", "tabs"] as RailLayout[]).map((layout, index) => (
        <button
          key={layout}
          type="button"
          data-testid={`rail-mode-${layout}`}
          data-active={railLayout === layout ? "true" : "false"}
          aria-pressed={railLayout === layout}
          onClick={() => setRailLayout(layout)}
          className={`rounded px-1.5 py-0.5 text-[11px] ${
            index === 0 ? "ml-auto" : ""
          } ${
            railLayout === layout
              ? "bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
              : "text-[var(--app-text-3)] hover:bg-[var(--app-sunken)]"
          }`}
        >
          {LAYOUT_LABELS[layout]}
        </button>
      ))}
      <div
        className="relative"
        ref={menuRef}
        onPointerEnter={hoverOpenMenu}
        onPointerLeave={hoverCloseMenu}
      >
        <button
          type="button"
          data-testid="rail-settings"
          title="布局 / 密度 / 快照"
          aria-label="布局 / 密度 / 快照"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => {
            const next = !menuOpen;
            setMenuOpen(next);
            if (next) loadSnapshots();
          }}
          className="rounded p-0.5 text-[var(--app-text-3)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-text-2)]"
        >
          <Icon name="settings" size={18} />
        </button>
        {menuOpen && (
          <div
            data-testid="rail-menu"
            role="menu"
            style={{
              ...(menuFlip
                ? { left: 0, right: "auto" }
                : { right: 0, left: "auto" }),
              maxHeight: RAIL_MENU_MAX_HEIGHT,
              overflowY: "auto",
            }}
            className="absolute top-full z-50 mt-1 w-56 rounded border border-[var(--app-border)] bg-[var(--app-surface)] py-1 text-xs shadow-lg"
          >
            <div className="px-3 py-1 text-[10px] uppercase text-[var(--app-text-3)]">
              布局
            </div>
            {(["stacked", "tabs"] as RailLayout[]).map((layout) => (
              <button
                key={layout}
                type="button"
                role="menuitemradio"
                aria-checked={railLayout === layout}
                data-testid={`rail-layout-${layout}`}
                onClick={() => setRailLayout(layout)}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--app-sunken)]"
              >
                {railLayout === layout ? (
                  <Icon name="check" size={18} />
                ) : (
                  <span className="w-[18px]" />
                )}
                {LAYOUT_LABELS[layout]}
              </button>
            ))}
            <div className="mt-1 px-3 py-1 text-[10px] uppercase text-[var(--app-text-3)]">
              密度
            </div>
            {(["compact", "comfortable", "card"] as RailDensity[]).map((d) => (
              <button
                key={d}
                type="button"
                role="menuitemradio"
                aria-checked={railDensity === d}
                data-testid={`rail-density-${d}`}
                onClick={() => setRailDensity(d)}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--app-sunken)]"
              >
                {railDensity === d ? (
                  <Icon name="check" size={18} />
                ) : (
                  <span className="w-[18px]" />
                )}
                {DENSITY_LABELS[d]}
              </button>
            ))}
            <div className="px-3 py-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--app-text-2)]">
                <span>卡片高度</span>
                <span data-testid="rail-card-height-value">
                  {railCardHeight}px
                </span>
              </div>
              <input
                type="range"
                min={CARD_MIN}
                max={CARD_MAX}
                step={1}
                value={railCardHeight}
                data-testid="rail-card-height"
                aria-label="卡片高度"
                onChange={(e) => setRailCardHeight(Number(e.target.value))}
                className="mt-1 w-full accent-[var(--app-accent)]"
              />
            </div>
            <div className="mt-1 border-t border-[var(--app-border)] px-3 py-1 text-[10px] uppercase text-[var(--app-text-3)]">
              快照
            </div>
            {snapshots.length === 0 ? (
              <div className="px-3 py-1.5 text-[11px] text-[var(--app-text-3)]">
                暂无快照
              </div>
            ) : (
              snapshots.slice(-5).map((name) => (
                <button
                  key={name}
                  type="button"
                  data-testid="rail-snapshot"
                  onClick={() => restoreSnapshot(name)}
                  className="block w-full truncate px-3 py-1.5 text-left text-[11px] hover:bg-[var(--app-sunken)]"
                  title={name}
                >
                  {name}
                </button>
              ))
            )}
            <div className="mt-1 border-t border-[var(--app-border)]">
              <button
                type="button"
                data-testid="rail-save-default"
                onClick={() => {
                  saveRailViewSpec();
                  showNotice("已设为默认");
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-[var(--app-sunken)]"
              >
                设为默认
              </button>
            </div>
          </div>
        )}
      </div>
      <button
        type="button"
        data-testid="rail-pin"
        data-pinned={railState === "pinned" ? "true" : "false"}
        aria-pressed={railState === "pinned"}
        title={railState === "pinned" ? "取消钉住" : "钉住"}
        aria-label={railState === "pinned" ? "取消钉住" : "钉住"}
        onClick={toggleRailPin}
        className="rounded p-0.5 text-[var(--app-text-3)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-text-2)]"
      >
        <Icon
          name={railState === "pinned" ? "pinOff" : "pin"}
          size={18}
          color={railState === "pinned" ? "var(--app-accent)" : undefined}
        />
      </button>
      <button
        type="button"
        data-testid="rail-collapse"
        title="收起"
        aria-label="收起"
        onClick={() => useStore.getState().collapseRail()}
        className="rounded p-0.5 text-[var(--app-text-3)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-text-2)]"
      >
        <Icon name="chevronLeft" size={18} />
      </button>
      </div>
    </div>
  );

  const search = (
    <div
      data-testid="rail-search"
      data-search-open={railSearchOpen ? "true" : "false"}
      data-search-mode={searchingMode}
      className="sticky top-0 z-20 flex items-center gap-1 border-b border-gray-100 bg-gray-50 px-2 py-1 dark:border-gray-800 dark:bg-gray-900"
    >
      <Icon name="search" size={18} color="var(--app-text-3)" />
      <input
        ref={inputRef}
        data-testid="rail-search-input"
        value={railQuery}
        placeholder={searchPlaceholder}
        onChange={(e) => setRailQuery(e.target.value)}
        onFocus={openRailSearch}
        onKeyDown={onSearchKeyDown}
        className="min-w-0 flex-1 bg-transparent text-xs text-gray-700 outline-none placeholder:text-gray-400 dark:text-gray-200"
      />
      {railQuery !== "" && (
        <button
          type="button"
          data-testid="rail-search-clear"
          aria-label="清除"
          title="清除"
          onClick={() => {
            setRailQuery("");
            inputRef.current?.focus();
          }}
          className="rounded p-0.5 text-[var(--app-chrome-rest)] hover:text-[var(--app-chrome-hover)]"
        >
          <Icon name="close" size={18} />
        </button>
      )}
    </div>
  );

  const openWorkspaceHit = useCallback((hit: WorkspaceHit) => {
    void openSourceDocument(hit.sourceId, hit.relPath);
  }, []);

  const splitWorkspaceHit = useCallback(
    (hit: WorkspaceHit, dir: "row" | "col") => {
      void openSourceDocumentInSplit(hit.sourceId, hit.relPath, dir);
    },
    [],
  );

  const revealWorkspaceHit = useCallback(
    (hit: WorkspaceHit) => {
      const source = sources.find((s) => s.id === hit.sourceId);
      const root = source?.roots[0];
      if (!root) return;
      revealInFinder(`${root}/${hit.relPath}`);
    },
    [sources],
  );

  const workspaceHitNode = (m: WorkspaceMatch) => {
    const { hit } = m;
    const item: RecentFile = {
      path: `${hit.sourceId}::${hit.relPath}`,
      title: hit.title,
      openedAt: new Date(0).toISOString(),
      excerpt: hit.excerpt || hit.relPath,
    };
    return (
      <div
        key={`${hit.sourceId}::${hit.relPath}`}
        data-testid="rail-workspace-hit"
        data-source-id={hit.sourceId}
        data-source-name={hit.sourceName}
        data-rel-path={hit.relPath}
        data-folder-path={hit.folderPath}
        data-matched-in={hit.matchedIn}
        data-kind={fileTypeOf(hit.relPath)}
      >
        <RailRow
          item={item}
          ranges={m.ranges}
          excerptRanges={m.excerptRanges}
          density={railDensity}
          cardHeight={railCardHeight}
          pinned={pinnedPaths.includes(item.path)}
          readPercent={readPercentFor(item.path)}
          blockColors={viewSpec.blockColors}
          onOpen={() => openWorkspaceHit(hit)}
          onSplit={(_path, dir) => splitWorkspaceHit(hit, dir)}
          onReveal={() => revealWorkspaceHit(hit)}
          onTogglePin={() => togglePinnedPath(item.path)}
          onRowMove={(e) => handleRowMove(item, e.currentTarget, e)}
          onRowLeave={onRowLeave}
        />
      </div>
    );
  };

  const searchBlock =
    railSearchOpen && railQuery.trim() !== "" ? (
      <div
        data-testid="rail-search-results"
        className="border-b border-gray-100 pb-1 dark:border-gray-800"
      >
        <div className="flex items-center gap-1 px-3 py-1 text-[11px] text-gray-500 dark:text-gray-400">
          <span className="mr-auto font-medium">
            {searchingMode === "workspace" ? "数据源检索" : "本机检索"}
          </span>
          <span data-testid="rail-search-count">
            {searching
              ? "检索中…"
              : `${
                  searchingMode === "workspace"
                    ? workspaceMatches.length
                    : searchMatches.length
                } 条`}
          </span>
        </div>
        <RailChips
          chips={searchChips}
          active={searchChip}
          onPick={setSearchChip}
        />
        {searchingMode === "local" && (
          <div
            data-testid="rail-search-times"
            className="flex flex-wrap gap-1 px-2 pb-1"
          >
            {RAIL_SEARCH_TIMES.map((t) => (
              <button
                key={t.key}
                type="button"
                data-testid="rail-search-time"
                data-time={t.key}
                data-active={searchTime === t.key ? "true" : "false"}
                onClick={() => setSearchTime(t.key)}
                className={`rounded-full border px-2 py-0.5 text-[11px] ${
                  searchTime === t.key
                    ? "border-transparent bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                    : "border-gray-200 text-gray-500 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-400 dark:hover:bg-gray-800"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
        {searchingMode === "workspace" &&
          (workspaceMatches.length === 0 ? (
            <div
              data-testid="rail-search-empty"
              className="px-3 py-3 text-[11px] text-gray-400 dark:text-gray-500"
            >
              {searching ? "检索中…" : "无命中"}
            </div>
          ) : (
            workspaceGroups.map((group) => (
              <div
                key={group.sourceId}
                data-testid="rail-source-group"
                data-source-id={group.sourceId}
                data-source-name={group.sourceName}
              >
                <div className="px-3 py-1 text-[10px] uppercase text-[var(--app-text-3)]">
                  {group.sourceName}
                </div>
                {group.matches.map(workspaceHitNode)}
              </div>
            ))
          ))}
        {searchingMode === "local" &&
          (searchMatches.length === 0 ? (
            <div
              data-testid="rail-search-empty"
              className="px-3 py-3 text-[11px] text-gray-400 dark:text-gray-500"
            >
              {searching ? "检索中…" : "无命中"}
            </div>
          ) : (
            searchMatches.map((m) => {
              const item: RecentFile = {
                path: m.hit.path,
                title: m.hit.title,
                openedAt: m.hit.openedAt,
                excerpt: m.hit.excerpt,
              };
              return (
                <RailRow
                  key={m.hit.path}
                  item={item}
                  ranges={m.ranges}
                  excerptRanges={m.excerptRanges}
                  density={railDensity}
                  cardHeight={railCardHeight}
                  pinned={pinnedPaths.includes(m.hit.path)}
                  readPercent={readPercentFor(m.hit.path)}
                  blockColors={viewSpec.blockColors}
                  onOpen={onOpenPath}
                  onSplit={openInSplit}
                  onReveal={revealInFinder}
                  onTogglePin={togglePinnedPath}
                  onRowMove={(e) => handleRowMove(item, e.currentTarget, e)}
                  onRowLeave={onRowLeave}
                />
              );
            })
          ))}
      </div>
    ) : null;

  const listBody =
    railLayout === "stacked" ? (
      <div data-testid="rail-layout-stacked">
        {railSections.map((section) => (
          <section
            key={section.key}
            data-testid="rail-section"
            data-section={section.key}
          >
            <RailSectionHead label={section.label} sticky />
            {renderList(section.key)}
          </section>
        ))}
      </div>
    ) : (
      <div data-testid="rail-layout-tabs">
        <div className="flex border-b border-gray-100 dark:border-gray-800">
          {railSections.map((section) => (
            <button
              key={section.key}
              type="button"
              data-testid="rail-tab"
              data-section={section.key}
              data-active={activeSection === section.key ? "true" : "false"}
              onClick={() => setRailSection(section.key)}
              className={`flex-1 px-1 py-1 text-[11px] ${
                activeSection === section.key
                  ? "border-b-2 border-[var(--app-accent)] text-[var(--app-accent)]"
                  : "text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
              }`}
            >
              {section.label}
            </button>
          ))}
        </div>
        <div data-testid="rail-list">{renderList(activeSection)}</div>
      </div>
    );

  const panel = (
    <div
      ref={railPanelRef}
      className="rail-panel flex h-full flex-col bg-gray-50 text-sm dark:bg-gray-900"
    >
      {header}
      {search}
      <div
        ref={listScrollRef}
        data-testid="rail-scroll"
        className="flex-1 overflow-y-auto"
      >
        {searchBlock}
        {listBody}
      </div>
    </div>
  );

  if (railPinHidden) return null;
  if (readingMode && railState !== "pinned") return null;

  // 隐藏态悬停浮层（rail-hover-overlay / 1.1）：portal 到 body、贴窗口左缘、
  // 宽度 280px、浮于正文之上不挤压。内容走同一 panel 渲染路径（不复制列表逻辑）。
  if (overlay) {
    if (!overlayOpen) return null;
    return createPortal(
      <div
        data-testid="rail-hover-overlay"
        data-rail-state="overlay"
        role="dialog"
        aria-label="阅读空间"
        aria-modal="false"
        className="rail-hover-overlay"
      >
        <div
          ref={overlayPanelRef}
          className="rail-hover-overlay-body"
          onPointerEnter={overlayOnEnter}
          onPointerLeave={overlayOnLeave}
        >
          {panel}
        </div>
      </div>,
      document.body,
    );
  }

  // 会话内呈现态覆盖（pane-presets-coverage-v1 / G-13）：
  // hardcore 强制隐藏，临时显现期（Cmd+Shift+U）按显示态一并显现；
  // simple 强制按显示态（flex 常驻）展开。均不写 railState / railPinHidden。
  const hardcoreReveal =
    overrideActive && railOverride === "hardcore" && railRevealed;
  const effectiveState: RailState = hardcoreReveal
    ? "pinned"
    : !overrideActive
      ? railState
      : railOverride === "hardcore"
        ? "collapsed"
        : "pinned";

  // hardcore 非显现期：面板不渲染（CSS 兜住残留挂载）。
  if (overrideActive && railOverride === "hardcore" && !railRevealed) return null;

  if (effectiveState === "pinned") {
    return (
      <div
        data-testid="rail-panel"
        data-rail-state="pinned"
        data-rail-pinned-width={panelWidth}
        data-rail-scale={viewSpec.pinnedSegmentScale}
        data-rail-block-colors={viewSpec.blockColors ? "true" : "false"}
        style={{ width: panelWidth }}
        className="rail-root relative shrink-0 border-r border-gray-200 dark:border-gray-700"
      >
        {panel}
        <div
          data-testid="rail-resize-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label="拖动调整阅读空间宽度"
          title="拖动调整宽度"
          onPointerDown={onResizeStart}
          className="absolute right-0 top-0 z-20 h-full cursor-col-resize hover:bg-[var(--app-accent-soft)]"
          style={{ width: RAIL_RESIZE_HANDLE_PX }}
        />
        {notice && <RailNotice text={notice} />}
      </div>
    );
  }

  return null;
}

function RailNotice({ text }: { text: string }) {
  return (
    <div
      role="status"
      data-testid="rail-notice"
      className="fixed bottom-6 left-1/2 z-[2147483000] -translate-x-1/2 rounded-full bg-gray-900/90 px-4 py-2 text-sm text-white shadow-lg dark:bg-gray-700/95"
    >
      {text}
    </div>
  );
}
