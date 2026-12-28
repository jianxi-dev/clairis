import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import {
  renderMarkdown,
  renderMermaid,
  takeDarkVars,
  wireMediaFallbacks,
  wirePreviewCropImages,
  wireVideoFirstFrames,
} from "../../renderers";
import {
  highlightCodeBlock,
  MAX_PREVIEW_HIGHLIGHT_CHARS,
} from "../../renderers/highlight";
import {
  isExternalHref,
  resolveDocMediaHref,
  resolveRelativeToDoc,
  mediaUrlToPath,
  mediaKindOf,
  stripAngleWrappers,
} from "../../lib/mediaUrl";
import {
  clampWidth,
  findFencedRanges,
  isInsideRange,
  scanImageReference,
  parseImageAttributes,
} from "../../editors/decorations/image";
import { openImageMaximize } from "../../editors/decorations/imageLightbox";
import { buildResizeHandles } from "../../editors/decorations/resizeHandles";
import { registerPreviewMediaHandleLayer } from "./previewMediaSelection";
import { anchorFromGrid, clampPreviewSize } from "../../lib/previewAnchor";
import { renderExcalidrawEmbedBody } from "./excalidrawEmbedBody";
import { isExcalidrawMarkdownContent } from "../../lib/excalidrawContent";
import {
  isCapabilityEnabled,
  subscribeCapability,
} from "../../lib/capabilities";
import HtmlPreview from "./HtmlPreview";
import PdfViewer from "./PdfViewer";
import { MediaPreviewRegistrar } from "./previewMedia";
import {
  hydratePreviewMediaSlots,
  releasePreviewMediaSlots,
} from "./mediaSlotHydrate";
import { useEditorStore } from "../../stores/editorStore";
import { useStore } from "../../stores";
import { leafOfTab } from "../../lib/paneTree";
import { applyReaderSkin } from "../../hooks/useConfig";
import { HEADING_LEVELS } from "../../lib/headingFonts";
import { renderPreviewLineNumbers } from "../../lib/previewLineNumbers";
import { isTauriEnv } from "../../utils/tauri";
import { revealInFinder } from "../../lib/finder";
import { log } from "../../utils/log";
import {
  getViewerZoomMemory,
  setViewerZoomMemory,
} from "../../lib/viewerZoomMemory";
import { renderIcon } from "../../editors/icons";
import {
  distributeColumnWidths,
  tableWidthsFromMarkdown,
} from "../../editors/decorations/table";
import ContextMenu, { type ContextMenuItem } from "../ContextMenu";
import { getMenuItems, type MenuItem } from "../../lib/dataSurfaces/store";
import type { FileKind } from "../../types";

interface PreviewViewProps {
  content?: string;
  fileKind?: FileKind;
  filePath?: string | null;
  leading?: React.ReactNode;
  /**
   * 预览态内联媒体（视频）拖拽写回 `{width=…}` 的落文档回调（#2456）。
   * 缺省时预览态不出拖拽手柄（浮窗 / 独立页签等无文档上下文场景）。
   */
  onMediaResize?: (from: number, width: number) => void;
  /** 页签级会话键：切换文件回来仍保持缩放，关页签/重启重置。 */
  sessionKey?: string | null;
}

const PLAIN_TEXT_KINDS: FileKind[] = [
  "text",
  "css",
  "python",
  "json",
  "javascript",
  "yaml",
  "csv",
];

const PREVIEW_MIN_ZOOM = 0.5;
const PREVIEW_MAX_ZOOM = 4;

function clampPreviewZoom(z: number): number {
  return Math.min(PREVIEW_MAX_ZOOM, Math.max(PREVIEW_MIN_ZOOM, z));
}

/** 文档预览缩放：双指捏合 / Ctrl+滚轮 / 双击复位 */
function usePreviewZoom(sessionKey?: string | null) {
  const [zoom, setZoomState] = useState(() =>
    clampPreviewZoom(getViewerZoomMemory(sessionKey) ?? 1),
  );
  const zoomRef = useRef(zoom);
  const keyRef = useRef(sessionKey);
  const startZoomRef = useRef(1);
  zoomRef.current = zoom;

  useEffect(() => {
    if (keyRef.current === sessionKey) return;
    keyRef.current = sessionKey;
    const next = clampPreviewZoom(getViewerZoomMemory(sessionKey) ?? 1);
    zoomRef.current = next;
    setZoomState(next);
  }, [sessionKey]);

  const setZoom = useCallback(
    (updater: number | ((prev: number) => number)) => {
      const next = clampPreviewZoom(
        typeof updater === "function" ? updater(zoomRef.current) : updater,
      );
      zoomRef.current = next;
      setZoomState(next);
      setViewerZoomMemory(keyRef.current, next);
    },
    [],
  );

  const onWheel = useCallback(
    (e: React.WheelEvent) => {
      if (!isCapabilityEnabled("preview-zoom")) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        setZoom(zoomRef.current * (e.deltaY < 0 ? 1.1 : 0.9));
      }
    },
    [setZoom],
  );

  const resetZoom = useCallback(() => setZoom(1), [setZoom]);

  // 触摸板双指捏合（WebKit gesture 事件）。监听挂在 document 捕获阶段，
  // 使 iframe 内（HTML/PDF 预览）的手势也能被父文档捕获；用容器包含判断过滤多实例。
  const bindGesture = useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      const isInside = (target: EventTarget | null): boolean => {
        const node = target instanceof Element ? target : null;
        return !!node && (el.contains(node) || node === el);
      };
      const onStart = (e: Event) => {
        if (!isInside(e.target)) return;
        startZoomRef.current = zoomRef.current;
      };
      const onChange = (e: Event) => {
        if (!isCapabilityEnabled("preview-zoom")) return;
        if (!isInside(e.target)) return;
        const scale = (e as unknown as { scale?: number }).scale;
        if (scale) setZoom(clampPreviewZoom(startZoomRef.current * scale));
      };
      document.addEventListener("gesturestart", onStart, true);
      document.addEventListener("gesturechange", onChange, true);
      return () => {
        document.removeEventListener("gesturestart", onStart, true);
        document.removeEventListener("gesturechange", onChange, true);
      };
    },
    [setZoom],
  );

  return { zoom, onWheel, resetZoom, bindGesture };
}

export default function PreviewView({
  content = "",
  fileKind = "markdown",
  filePath = null,
  leading,
  onMediaResize,
  sessionKey,
}: PreviewViewProps) {
  const headingColors = useEditorStore((s) => s.headingColors);
  const headingFonts = useEditorStore((s) => s.config.headingFonts);
  const bodyFont = useEditorStore((s) => s.config.bodyFont);
  const readerFontSize = useEditorStore((s) => s.config.readerFontSize);
  const readerWidth = useEditorStore((s) => s.config.readerWidth);
  const readerSkin = useEditorStore((s) => s.config.readerSkin);
  // 能力开关变化时重算 HTML：关闭公式/高亮后当前文档要立刻反映，而不是等下次改内容。
  const [capabilityEpoch, setCapabilityEpoch] = useState(0);

  useEffect(
    () => subscribeCapability(() => setCapabilityEpoch((n) => n + 1)),
    [],
  );

  // 编辑态改 emoji 后立刻重算 HTML：会话快照已更新，预览要跟上，不等下次内容变化。
  const [emojiEpoch, setEmojiEpoch] = useState(0);

  useEffect(() => {
    const onChanged = () => setEmojiEpoch((v) => v + 1);
    document.addEventListener("biaoyue:callout-emoji-changed", onChanged);
    return () => {
      document.removeEventListener("biaoyue:callout-emoji-changed", onChanged);
    };
  }, []);

  const headingVars = useMemo(() => {
    const vars: Record<string, string> = {};
    if (headingColors) {
      for (const level of HEADING_LEVELS) {
        if (headingColors[level])
          vars[`--heading-${level}`] = headingColors[level];
      }
    }
    // 与 ContentArea 的 editorThemeVars 同源：仅显式配置注入，未配置走 CSS 回退。
    if (headingFonts) {
      for (const level of HEADING_LEVELS) {
        const font = headingFonts[level];
        if (font) vars[`--heading-${level}-font`] = font;
      }
    }
    if (bodyFont) vars["--type-font-body"] = bodyFont;
    return vars as React.CSSProperties;
  }, [headingColors, headingFonts, bodyFont]);

  const typeVars = useMemo(() => {
    const vars: Record<string, string> = {};
    if (readerFontSize) vars["--type-font-size"] = `${readerFontSize}px`;
    if (readerWidth) {
      vars["--type-measure"] = `${readerWidth}px`;
      // 表格 / 代码块 / 图片走更宽的通道，宽内容不被正文宽度卡住
      vars["--type-measure-wide"] = `${readerWidth + 120}px`;
    }
    return vars as React.CSSProperties;
  }, [readerFontSize, readerWidth]);

  useEffect(() => {
    if (readerSkin) applyReaderSkin(readerSkin);
  }, [readerSkin]);

  const videoWidthKey = useMemo(
    () => canonicalizeVideoWidths(content),
    [content],
  );

  const html = useMemo(() => {
    if (PLAIN_TEXT_KINDS.includes(fileKind)) {
      return renderTextContent(content, previewLanguageOf(filePath));
    }
    switch (fileKind) {
      case "html":
        return null; // HtmlPreview handles rendering
      default:
        // 相对引用按当前文档目录解析：`assets/pic.png` 才能在预览里显示。
        return renderMarkdown(content, {
          resolveMedia: (href) => resolveDocMediaHref(href, filePath),
        });
    }
    // 视频宽度变化不重算 HTML（见 canonicalizeVideoWidths）；占位宽度由
    // ZoomablePreview 的同步 effect 直接写内联样式。
    // eslint-disable-next-line react-hooks/exhaustive-deps -- content 的变化若只在视频 {width} 上则保持同一 HTML 字符串，避免整篇 DOM 重建
  }, [videoWidthKey, fileKind, capabilityEpoch, emojiEpoch, filePath]);

  // HTML 预览：磁盘文件且未 dirty 才 asset 直载（脚本/外链可跑）；dirty 回退 srcdoc。
  const htmlLive = useStore((s) => {
    if (!filePath || !isTauriEnv()) return false;
    const tab = Object.values(s.tabs).find((t) => t.path === filePath);
    return tab ? !tab.dirty : false;
  });

  // 图片/视频/音频/HTML/PDF 保持各自渲染（HTML 用整体缩放，避免重排偏移）
  if (fileKind === "html") {
    return (
      <FramePreview
        content={content}
        fileKind={fileKind}
        filePath={filePath}
        live={htmlLive}
        sessionKey={sessionKey}
      />
    );
  }
  if (fileKind === "pdf") {
    if (!filePath) {
      return (
        <div style={{ padding: "24px", textAlign: "center", color: "#666" }}>
          无法预览：文件路径缺失
        </div>
      );
    }
    return <PdfViewer filePath={filePath} />;
  }
  if (fileKind === "image" || fileKind === "video" || fileKind === "audio") {
    if (!filePath) {
      return (
        <div style={{ padding: "24px", textAlign: "center", color: "#666" }}>
          无法预览：文件路径缺失
        </div>
      );
    }
    if (fileKind === "image") {
      return <ImagePreview path={filePath} sessionKey={sessionKey} />;
    }
    // 视频/音频：由常驻播放器（MediaPlayerHost）覆盖本格内容区
    return (
      <MediaPreviewRegistrar
        filePath={filePath}
        fileKind={fileKind === "audio" ? "audio" : "video"}
      />
    );
  }

  // markdown / 文本类走缩放容器
  return (
    <ZoomablePreview
      html={html}
      content={content}
      headingVars={headingVars}
      typeVars={typeVars}
      leading={leading}
      filePath={filePath}
      onMediaResize={onMediaResize}
      sessionKey={sessionKey}
    />
  );
}

const FRAME_MIN_SCALE = 0.5;
const FRAME_MAX_SCALE = 3;

function clampFrameScale(z: number): number {
  return Math.min(FRAME_MAX_SCALE, Math.max(FRAME_MIN_SCALE, z));
}

/**
 * 响应 App 层分发的 preview-scale 事件（Cmd/Ctrl+±/0）。
 * 由 App 的 bubble 阶段 keydown 统一分发（真机 WKWebView 中 Cmd 组合键
 * 不触发 capture 阶段监听，故缩放入口集中在 App 层）。
 */
function usePreviewScaleEvent(
  onZoomIn: () => void,
  onZoomOut: () => void,
  onReset: () => void,
  containerRef?: React.RefObject<HTMLDivElement | null>,
) {
  useEffect(() => {
    const onScale = (e: Event) => {
      const detail = (e as CustomEvent<number>).detail as
        number | { delta?: number; paneId?: string };
      const delta = typeof detail === "number" ? detail : detail?.delta;
      const paneId = typeof detail === "number" ? undefined : detail?.paneId;
      const host = containerRef?.current?.closest("[data-pane-id]");
      if (paneId !== undefined && host?.getAttribute("data-pane-id") !== paneId)
        return;
      if (delta === undefined) return;
      if (delta === 0) onReset();
      else if (delta > 0) onZoomIn();
      else onZoomOut();
    };
    window.addEventListener("preview-scale", onScale);
    return () => window.removeEventListener("preview-scale", onScale);
  }, [onZoomIn, onZoomOut, onReset, containerRef]);
}

/** HTML/PDF 帧缩放状态：Cmd+±/0 与 Ctrl+滚轮 */
function useFrameScale(
  sessionKey?: string | null,
  containerRef?: React.RefObject<HTMLDivElement | null>,
) {
  const [scale, setScaleState] = useState(() =>
    clampFrameScale(getViewerZoomMemory(sessionKey) ?? 1),
  );
  const scaleRef = useRef(scale);
  const keyRef = useRef(sessionKey);
  scaleRef.current = scale;

  useEffect(() => {
    if (keyRef.current === sessionKey) return;
    keyRef.current = sessionKey;
    const next = clampFrameScale(getViewerZoomMemory(sessionKey) ?? 1);
    scaleRef.current = next;
    setScaleState(next);
  }, [sessionKey]);

  const setScale = useCallback(
    (updater: number | ((prev: number) => number)) => {
      const next = clampFrameScale(
        typeof updater === "function" ? updater(scaleRef.current) : updater,
      );
      scaleRef.current = next;
      setScaleState(next);
      setViewerZoomMemory(keyRef.current, next);
    },
    [],
  );

  const zoomIn = useCallback(
    () => setScale(scaleRef.current * 1.1),
    [setScale],
  );
  const zoomOut = useCallback(
    () => setScale(scaleRef.current / 1.1),
    [setScale],
  );
  const reset = useCallback(() => setScale(1), [setScale]);
  usePreviewScaleEvent(zoomIn, zoomOut, reset, containerRef);

  const onWheel = useCallback(
    (e: React.WheelEvent) => {
      if (!isCapabilityEnabled("preview-zoom")) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        setScale(scaleRef.current * (e.deltaY < 0 ? 1.1 : 0.9));
      }
    },
    [setScale],
  );

  return { scale, onWheel, onDoubleClick: reset };
}

/** HTML 预览帧：iframe 元素 zoom 整体缩放（不重排，避免视口变宽导致内容偏移） */
function FramePreview({
  content,
  fileKind,
  filePath,
  live,
  sessionKey,
}: {
  content: string;
  fileKind: FileKind;
  filePath?: string | null;
  live: boolean;
  sessionKey?: string | null;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { scale, onWheel, onDoubleClick } = useFrameScale(
    sessionKey,
    containerRef,
  );

  // 跨源 iframe（asset://）聚焦后，父文档收不到任何输入事件（focusin/pointerdown 均不跨文档传播），
  // 键盘焦点留在 iframe 文档内导致 Cmd+±/0 失效。唯一可靠手段是轮询 activeElement 抢回焦点。
  // 但立即抢焦点会让 iframe 内原生控件（<select> 下拉 / <input type="color"> 取色器）
  // 失焦即关闭（"点击闪一下就消失"）。故进入 iframe 或抢回后各留一个交互窗口，窗口内不抢。
  useEffect(() => {
    const GRACE_MS = 2500;
    let graceUntil = 0;
    let lastInIframe = false;
    const id = setInterval(() => {
      const el = containerRef.current;
      if (!el) return;
      const active = document.activeElement;
      const inIframe =
        active instanceof HTMLIFrameElement && el.contains(active);
      if (!inIframe) {
        lastInIframe = false;
        return;
      }
      if (!lastInIframe) graceUntil = Date.now() + GRACE_MS;
      lastInIframe = true;
      if (Date.now() >= graceUntil) {
        el.focus({ preventScroll: true });
        graceUntil = Date.now() + GRACE_MS;
      }
    }, 200);
    return () => clearInterval(id);
  }, []);

  if (!filePath) {
    return (
      <div style={{ padding: "24px", textAlign: "center", color: "#666" }}>
        无法预览：文件路径缺失
      </div>
    );
  }
  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      style={{ height: "100%", overflow: "auto" }}
      onWheel={onWheel}
      onDoubleClick={onDoubleClick}
    >
      {fileKind === "html" ? (
        <HtmlPreview
          content={content}
          filePath={filePath}
          zoom={scale}
          live={live}
        />
      ) : null}
      <div
        style={{
          textAlign: "center",
          color: "#999",
          fontSize: 12,
          marginTop: 4,
          userSelect: "none",
        }}
      >
        ⌘+/⌘- 缩放 · ⌘0 复位 · Ctrl+滚轮
      </div>
    </div>
  );
}

/** 预览态标题折叠：给有下级的标题插入三角，点击隐藏后续兄弟直到下一同级/更高级标题。 */
function decoratePreviewHeadings(root: HTMLElement | null): void {
  if (!root) return;
  const content = root.querySelector<HTMLElement>(".preview-content");
  if (!content) return;
  // #1252：#1243 起正文包在 .preview-prose 内，标题不再是 .preview-content 的直接子节点。
  const scope =
    content.querySelector<HTMLElement>(":scope > .preview-prose") ?? content;
  const nodes = Array.from(scope.children) as HTMLElement[];
  const headings = nodes.filter((el) => /^H[1-6]$/.test(el.tagName));
  for (const heading of headings) {
    if (heading.querySelector(":scope > .preview-heading-fold")) continue;
    const level = Number(heading.tagName.slice(1));
    const start = nodes.indexOf(heading);
    let hasChild = false;
    for (let i = start + 1; i < nodes.length; i += 1) {
      const el = nodes[i];
      if (/^H[1-6]$/.test(el.tagName) && Number(el.tagName.slice(1)) <= level) {
        break;
      }
      if (el.textContent?.trim()) {
        hasChild = true;
        break;
      }
    }
    if (!hasChild) continue;
    heading.classList.add("preview-heading");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "preview-heading-fold";
    btn.dataset.folded = "false";
    btn.setAttribute("aria-label", "折叠");
    btn.innerHTML =
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 4 L14.5 10 L7 16 Z" fill="currentColor"/></svg>';
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const folded = btn.dataset.folded === "true";
      btn.dataset.folded = String(!folded);
      btn.setAttribute("aria-label", folded ? "折叠" : "展开");
      for (let i = start + 1; i < nodes.length; i += 1) {
        const el = nodes[i];
        if (
          /^H[1-6]$/.test(el.tagName) &&
          Number(el.tagName.slice(1)) <= level
        ) {
          break;
        }
        el.classList.toggle("preview-fold-hidden", !folded);
      }
    });
    heading.insertBefore(btn, heading.firstChild);
  }
}

/**
 * 预览态内嵌 md 卡：渲染器只出容器，这里读文件内容并用同一 `renderMarkdown`
 * 管线填充（与编辑态 `.cm-embed-md` 同排版）。读不到就留容器，不伪造内容。
 */
async function hydratePreviewEmbeds(
  root: HTMLElement,
  docPath: string | null,
): Promise<void> {
  const hosts = Array.from(
    root.querySelectorAll<HTMLElement>(".preview-embed-md[data-embed-path]"),
  );
  if (hosts.length === 0) return;
  if (!isTauriEnv()) {
    for (const host of hosts)
      host.textContent = "无法读取内嵌 Markdown：需在 Tauri 桌面环境中运行";
    return;
  }
  for (const host of hosts) {
    const embedPath = host.dataset.embedPath;
    if (!embedPath) continue;
    // 本地相对引用（`![x](assets/note.md)`）必须落到文档目录再读：渲染器只把
    // 原始 href 写进 data-embed-path，直接 invoke 会拿相对路径找文件 → 读不到 →
    // 「无法读取内嵌 Markdown」。绝对路径与外部 URL 保持原样（外部 URL 的 .md
    // 由渲染器出 iframe，不进这里）。
    const localPath = isExternalHref(embedPath) ? null : embedPath;
    const absolute = localPath
      ? resolveRelativeToDoc(localPath, docPath ?? "")
      : null;
    const readPath = absolute ?? embedPath;
    try {
      const res = await invoke<{ content: string; path: string }>(
        "open_file_direct",
        { path: readPath },
      );
      if (!host.isConnected) return;
      // 裸 `.md` 可能是 Obsidian 白板（1.3 / D4）：内容嗅探命中则改挂内嵌白板
      // （与普通 md 内嵌同一条读盘结果，不重复读）。
      if (
        isBareMarkdownPath(embedPath) &&
        isExcalidrawMarkdownContent(res.content)
      ) {
        host.classList.remove("preview-embed-md");
        host.classList.add("preview-embed-excalidraw");
        const loading = document.createElement("div");
        loading.className = "cm-embed-loading";
        loading.textContent = "正在加载白板…";
        host.replaceChildren(loading);
        renderExcalidrawEmbedBody(host, loading, readPath, undefined, "preview");
        continue;
      }
      host.innerHTML = renderMarkdown(res.content, {
        resolveMedia: (href) =>
          resolveDocMediaHref(href, res.path ?? absolute ?? docPath),
      });
    } catch {
      if (host.isConnected) host.textContent = "无法读取内嵌 Markdown";
    }
  }
}

/** 引用是否为裸 `.md`（非 `.excalidraw.md`）——可能按内容嗅探为白板。 */
function isBareMarkdownPath(path: string): boolean {
  const clean = stripAngleWrappers(path).split(/[?#]/)[0].toLowerCase();
  return clean.endsWith(".md") && !clean.endsWith(".excalidraw.md");
}

/**
 * 预览态内嵌白板（excalidraw-editor-2 1.1；1.7 收口到共享渲染）：读受控静态
 * 场景 → 挂官方只读视图（与页签预览、编辑态内嵌同一组件）；编辑入口在官方
 * 主菜单第一项（1.3 / D3）。读不到出可读回退，不留空白白板块。
 */
async function hydratePreviewExcalidrawEmbeds(
  root: HTMLElement,
  docPath: string | null,
): Promise<void> {
  const hosts = Array.from(
    root.querySelectorAll<HTMLElement>(
      ".preview-embed-excalidraw[data-embed-path]",
    ),
  );
  if (hosts.length === 0) return;
  if (!isTauriEnv()) {
    for (const host of hosts)
      host.textContent = "无法读取白板：需在 Tauri 桌面环境中运行";
    return;
  }
  for (const host of hosts) {
    const embedPath = host.dataset.embedPath;
    if (!embedPath) continue;
    const localPath = isExternalHref(embedPath) ? null : embedPath;
    const absolute = localPath
      ? resolveRelativeToDoc(localPath, docPath ?? "")
      : null;
    const readPath = absolute ?? embedPath;
    const loading = document.createElement("div");
    loading.className = "cm-embed-loading";
    loading.textContent = "正在加载白板…";
    host.replaceChildren(loading);
    renderExcalidrawEmbedBody(host, loading, readPath, undefined, "preview");
  }
}

/** 拖拽阈值：位移 < 3px 视为点击，不写文档（与编辑态 beginResize 同口径）。 */
const PREVIEW_MEDIA_DRAG_THRESHOLD = 3;
/**
 * 预览态内嵌视频拖拽改宽（#2456 / round-10）。
 *
 * 预览态是只读渲染，没有 EditorView——写回经 `onWrite(from, width)` 交回宿主
 * （ContentArea），由宿主用同一套解析 / 序列化（`applyMediaWidthToText`）落
 * 文档。占位 `.preview-media-slot` 带 `data-media-src`（media:// URL），据它
 * 反查文档里的媒体引用起点：URL → 绝对路径 → 引用路径 → `scanImageReference`。
 *
 * 8 个把手与编辑态共用 `buildResizeHandles`，画在占位内的
 * `.cm-media-resize-layer.preview-media-resize-layer`（绝对定位 inset 0，
 * z-index 41）。选中态由 `previewMediaSelection` 管理：点击画面非中心区域
 * 选中 → 出 8 把手；点外部清除。拖拽松手**不还原**槽宽（还原会让 React 重
 * 渲染前画面弹回旧值，真机「回弹」），直接写回文档。
 */
function makePreviewMediaResizeHandler(
  content: string,
  docPath: string | null,
  onWrite: (from: number, width: number) => void,
): (el: HTMLElement) => void {
  return (el) => {
    // onResizeHandle 收到的是 React 管理的内层占位 div；媒体源在祖先
    // `.preview-media-slot` 上，把手也挂到那一层（z-index 才压得住播放器覆盖层）。
    const slot = (el.closest(".preview-media-slot") as HTMLElement) ?? el;
    if (slot.dataset.resizeHandle === "true") return;
    slot.dataset.resizeHandle = "true";

    const layer = document.createElement("div");
    layer.className = "cm-media-resize-layer preview-media-resize-layer";
    const handles = buildResizeHandles();
    for (const { el: handleEl } of handles) layer.appendChild(handleEl);
    slot.appendChild(layer);
    registerPreviewMediaHandleLayer(slot, layer, docPath);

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
      const startX = event.clientX;
      const startY = event.clientY;
      const startW = slot.getBoundingClientRect().width;
      const startH = slot.getBoundingClientRect().height;
      if (startW <= 0) return;
      const ratio = startH > 0 ? startW / startH : 16 / 9;
      // 占位 CSS 有 max-width:100%：拖过容器宽后宽度会被夹在容器宽，下次拖拽
      // 的起点（实测 rect 宽）与写回的 {width} 不再一致 → 真机「放大变缩小/
      // 忽大忽小」。夹到容器宽，写回值始终等于可见宽。上限取父盒内容宽（扣
      // padding，与 CSS max-width:100% 同口径）。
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
      const from = mediaSlotDocFrom(slot, content, docPath);
      if (from === null) return;

      // 提交最后一帧 mousemove 显示的宽度（mouseup 坐标在真机上可能与最后
      // 一帧差几像素，用 up 坐标重算会写回略窄的值）。
      let lastWidth: number | null = null;
      const onMove = (move: MouseEvent): void => {
        const width = widthAt(move.clientX - startX, move.clientY - startY);
        lastWidth = width;
        slot.style.width = `${Math.round(width)}px`;
      };
      const onUp = (up: MouseEvent): void => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        const dx = up.clientX - startX;
        const dy = up.clientY - startY;
        // 与编辑态 beginResize 同口径：位移 < 3px 视为点击，不写文档。
        if (Math.hypot(dx, dy) < PREVIEW_MEDIA_DRAG_THRESHOLD) {
          slot.style.width = originalWidth;
          return;
        }
        onWrite(from, lastWidth ?? widthAt(dx, dy));
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    };

    layer.addEventListener("mousedown", onMouseDown);
  };
}

/**
 * 把文档里**视频引用**的 `{width=N}` 归一成 `width=0`，作为预览 HTML 的 memo key。
 *
 * 预览态拖宽写回的是内容里的 `{width}`：若 HTML 跟着重算，整篇 innerHTML 会被换掉，
 * 占位 / 内联播放器 / 把手层全部重建——真机上慢，且重渲染会与下一次拖拽打架（拖拽
 * 中途旧节点被替换 → 画面跳回旧宽后又被下一次写回覆盖，表现为「忽大忽小」）。
 * 宽度变化只改现存占位的内联宽（见 ZoomablePreview 的同步 effect），不重建 DOM；
 * 其它内容的任何变化仍走正常重渲染。图片宽度不参与归一，照旧重渲染。
 */
function canonicalizeVideoWidths(content: string): string {
  let out = "";
  let pos = 0;
  while (pos < content.length) {
    const idx = content.indexOf("![", pos);
    if (idx < 0) {
      out += content.slice(pos);
      break;
    }
    const ref = scanImageReference(content, idx);
    if (!ref) {
      out += content.slice(pos, idx + 2);
      pos = idx + 2;
      continue;
    }
    const end = ref.attrEnd ?? ref.end;
    const raw = content.slice(pos, end);
    let piece = raw;
    if (mediaKindOf(ref.path) === "video" && ref.attrText !== null) {
      const rest = ref.attrText
        .replace(/\bwidth=\d+/, "")
        .replace(/^[\s,]+|[\s,]+$/g, "");
      // 仅含 width 的属性块（含「从无属性到首次写入 width」）一律归一为无属性块：
      // 这样首次拖宽也不重算 HTML，占位/播放器节点自始至终不重建。
      piece =
        rest === ""
          ? content.slice(pos, ref.end)
          : raw.replace(/\bwidth=\d+/, "width=0");
    }
    out += piece;
    pos = end;
  }
  return out;
}

/** 读 `from` 处视频引用现有的 `{width}`；没有返回 null。 */
function videoWidthAt(content: string, from: number): number | null {
  const ref = scanImageReference(content, from);
  if (!ref || ref.attrText === null) return null;
  return parseImageAttributes(ref.attrText).width;
}

/**
 * 由占位的 `data-media-src`（media:// URL）反查它在 `content` 里的引用起点。
 *
 * URL → 绝对路径（`mediaUrlToPath`）→ 逐引用比对解析后的目标路径。解析不出
 * （远程链接 / 非 Tauri）返回 null，手柄不写回。
 */
function mediaSlotDocFrom(
  slot: HTMLElement,
  content: string,
  docPath: string | null,
): number | null {
  const src = slot.dataset.mediaSrc ?? "";
  const absolute = mediaUrlToPath(src);
  if (!absolute || !docPath) return null;
  const fenced = findFencedRanges(content);
  let pos = 0;
  while (pos < content.length) {
    const idx = content.indexOf("![", pos);
    if (idx < 0) break;
    const ref = scanImageReference(content, idx);
    if (!ref) {
      pos = idx + 2;
      continue;
    }
    pos = ref.attrEnd ?? ref.end;
    if (isInsideRange(idx, fenced)) continue;
    const resolved = resolveRelativeToDoc(ref.path, docPath);
    if (resolved === absolute) return ref.start;
  }
  return null;
}

function ZoomablePreview({
  html,
  content = "",
  headingVars,
  typeVars,
  leading,
  filePath,
  onMediaResize,
  sessionKey,
}: {
  html: string | null;
  content?: string;
  headingVars: React.CSSProperties | undefined;
  typeVars: React.CSSProperties;
  leading?: React.ReactNode;
  filePath?: string | null;
  onMediaResize?: (from: number, width: number) => void;
  sessionKey?: string | null;
}) {
  const { zoom, onWheel, resetZoom, bindGesture } = usePreviewZoom(sessionKey);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // 内嵌 HTML 内联颜色的深色替代值：--dc-N 定义在 .dark 下，原色作兜底
  const darkVarsCss = useMemo(() => {
    const vars = takeDarkVars();
    const body = Object.entries(vars)
      .map(([k, v]) => `--${k}:${v}`)
      .join(";");
    return body ? `.dark .preview-content{${body}}` : "";
  }, [html]);

  useEffect(() => bindGesture(containerRef.current), [bindGesture]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    // 深浅色切换由 CSS 变量跟随（design D5），不重渲；源码仍留在 DOM 里可重复渲染
    void renderMermaid(el);
    decoratePreviewHeadings(el);
    wireVideoFirstFrames(el);
    wireMediaFallbacks(el);
    const cleanupCropImages = wirePreviewCropImages(el);
    void hydratePreviewEmbeds(el, filePath ?? null);
    void hydratePreviewExcalidrawEmbeds(el, filePath ?? null);
    // 换 HTML 前先卸载已出 DOM 的旧占位 root：否则其媒体源保持可见，
    // 浮层残留到下一份文档（#2746）。
    releasePreviewMediaSlots(el);
    const slotKeyOf = (slot: HTMLElement): string | null => {
      const from = mediaSlotDocFrom(slot, content, filePath ?? null);
      return from === null ? null : String(from);
    };
    if (onMediaResize) {
      hydratePreviewMediaSlots(
        el,
        makePreviewMediaResizeHandler(content, filePath ?? null, onMediaResize),
        slotKeyOf,
        filePath ?? undefined,
      );
    } else {
      hydratePreviewMediaSlots(el, undefined, slotKeyOf, filePath ?? undefined);
    }
    return () => cleanupCropImages();
  }, [html, filePath, content, onMediaResize]);

  // 视频拖宽写回只改内容里的 {width}：HTML 不重算（见 canonicalizeVideoWidths），
  // 这里把新宽度直接写到现存占位上——不换 DOM、不重建内联播放器与把手层。
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.querySelectorAll<HTMLElement>(
      ".preview-media-slot[data-media-src]",
    ).forEach((slot) => {
      const from = mediaSlotDocFrom(slot, content, filePath ?? null);
      if (from === null) return;
      const width = videoWidthAt(content, from);
      const next = width !== null ? `${width}px` : "";
      if (slot.style.width !== next) slot.style.width = next;
    });
  }, [content, filePath]);

  // 预览表格复用编辑态的内容列宽策略：按单元格文本估算并落 colgroup，
  // 与编辑态默认宽度一致，避免短列竖排、长列挤压。
  useEffect(() => {
    const host = containerRef.current?.querySelector(".preview-prose");
    if (!host) return;
    const sourceWidths = tableWidthsFromMarkdown(content);
    host.querySelectorAll<HTMLTableElement>("table").forEach((table, index) => {
      if (table.dataset.widthsApplied === "1") return;
      const header = Array.from(table.querySelectorAll("thead th")).map(
        (th) => th.textContent ?? "",
      );
      if (header.length === 0) return;
      const body = Array.from(table.querySelectorAll("tbody tr")).map((tr) =>
        Array.from(tr.querySelectorAll("td")).map((td) => td.textContent ?? ""),
      );
      const weights = header.map((head, col) => {
        let widest = 0;
        for (const text of [head, ...body.map((row) => row[col] ?? "")]) {
          let width = 0;
          for (const char of text) {
            width += /[\u2e80-\u9fff\uf900-\ufaff]/.test(char) ? 2 : 1;
          }
          widest = Math.max(widest, width);
        }
        return Math.min(48, Math.max(6, widest));
      });
      const colgroup = document.createElement("colgroup");
      (sourceWidths[index] ?? distributeColumnWidths(weights)).forEach(
        (width) => {
          const col = document.createElement("col");
          col.style.width = `${width}%`;
          colgroup.appendChild(col);
        },
      );
      table.insertBefore(colgroup, table.firstChild);
      table.style.tableLayout = "fixed";
      table.dataset.widthsApplied = "1";
    });
  }, [html, content]);

  // 本地文档链接：点击在本产品打开（open_file_direct → openFile）。
  const openLocalDoc = useCallback(
    async (href: string) => {
      const abs = resolveRelativeToDoc(href, filePath ?? "");
      if (!abs) return;
      try {
        const res = await invoke<{
          content: string;
          path: string;
          file_size: number;
        }>("open_file_direct", { path: abs });
        useStore.getState().openFile(res.path, res.content);
      } catch {
        // 打不开的（二进制/不存在）保留系统默认行为。
        window.open(href, "_blank");
      }
    },
    [filePath],
  );

  // ⌘/Ctrl + 悬停本地文档链接 → 文件卡片式悬浮窗（复用 FloatingPreview）。
  const onMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const el = (e.target as HTMLElement).closest?.(
        "[data-local-doc]",
      ) as HTMLElement | null;
      if (!el) return;
      const st = useStore.getState();
      if (!st.previewSettings.enabled) return;
      const href = el.dataset.localDoc ?? "";
      const abs = resolveRelativeToDoc(href, filePath ?? "");
      if (!abs) return;
      const rect = el.getBoundingClientRect();
      const size = clampPreviewSize({ w: 420, h: 320 });
      const anchor = anchorFromGrid({
        cardRightX: rect.right,
        cardTopY: rect.top,
        size,
        viewport: { width: window.innerWidth, height: window.innerHeight },
      });
      st.openPreview({
        path: abs,
        title: el.textContent || href,
        x: anchor.x,
        y: anchor.y,
        w: size.w,
        h: size.h,
        flippedX: anchor.flipped.x,
        flippedY: anchor.flipped.y,
        source: "tab",
      });
    },
    [filePath],
  );

  // 代码块复制按钮：事件委托，避免给每个代码块单独挂监听
  const onClick = useCallback((e: React.MouseEvent) => {
    const localDoc = (e.target as HTMLElement).closest?.(
      "[data-local-doc]",
    ) as HTMLElement | null;
    if (localDoc) {
      e.preventDefault();
      void openLocalDoc(localDoc.dataset.localDoc ?? "");
      return;
    }
    const btn = (e.target as HTMLElement).closest?.(".code-copy");
    if (!(btn instanceof HTMLElement)) return;
    const code = btn.parentElement?.querySelector("pre")?.textContent ?? "";
    const label = btn.textContent;
    btn.textContent = "已复制";
    setTimeout(() => {
      btn.textContent = label;
    }, 1500);
    void navigator.clipboard?.writeText(code).catch(() => {});
  }, []);

  const onDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const img = target?.closest("img") as HTMLImageElement | null;
      if (img && containerRef.current?.contains(img)) {
        const src = img.currentSrc || img.src;
        if (src) {
          e.preventDefault();
          e.stopPropagation();
          openImageMaximize(src, img.alt || "");
        }
        return;
      }
      if (target?.closest("figure")) return;
      resetZoom();
    },
    [resetZoom],
  );

  return (
    <div
      ref={containerRef}
      className="preview-shell"
      style={{ zoom }}
      onWheel={onWheel}
      onDoubleClick={onDoubleClick}
      onClick={onClick}
      onMouseMove={onMouseMove}
    >
      {darkVarsCss && <style>{darkVarsCss}</style>}
      <div className="preview-content" style={{ ...typeVars, ...headingVars }}>
        {leading}
        <div
          className="preview-prose"
          dangerouslySetInnerHTML={{ __html: html ?? "" }}
        />
      </div>
    </div>
  );
}

/** 窗格查看器基准宽上限（design D2）：min(960, 容器 contentWidth)。 */
const IMAGE_VIEW_BASE_MAX = 960;
/** 缩放区间（design D3）：25%–400%。 */
const IMAGE_VIEW_MIN_SCALE = 0.25;
const IMAGE_VIEW_MAX_SCALE = 4;
/** 步进（design D3）：按钮/键盘固定步长 <10%。 */
const IMAGE_VIEW_WHEEL_STEP = 1.08;
/**
 * #3196：Ctrl/⌘+滚轮的每帧倍率钳制。旧实现按事件连乘 1.08，触控板一次
 * 滚动（几十个事件）同帧累积直接飞到 400% 上限 → 1600px 预览被拉伸变虚。
 * 改为按滚动距离累积 delta、每帧 exp 映射并夹到 [0.8, 1.25]：鼠标滚轮
 * 一格（deltaY=-120）≈1.062，两步（-240）≈1.127 仍守 design D3「步进 <10%」；
 * 触控板小步（deltaY=-4）≈1.002，累积随滚动距离成正比而非事件数；单帧
 * 突发夹到 ±25%，任何输入都到不了 400%。
 * #3215：k 由 0.00037 上调到 0.0005。真机探针（/tmp/biaoyue-zoom.log）实测
 * 每 50ms 帧 delta 12-181、1.75s 手势累计 2070，旧 k 下每帧仅 2-4%（2s 约
 * 2.1×），用户反馈「太慢」；0.0005 下一格 ≈6.2%、2s 触控板 ≈3.6×，仍 <10%/格。
 * #3248：再上调到 0.0007（真机「滚轮缩放仍有位移和晃、不跟手」）。一格
 * （-120）≈8.76% 仍守 design D3「步进 <10%」；7 格突发仍被单帧 1.25 钳住；
 * 触控板 20×(-4) ≈5.7%。配合 content 层 transform-only（见 ImageViewer 的
 * contentRef），预览期不再触发重栅格，跟手性由呈现模型保证。
 */
const WHEEL_FRAME_MIN_FACTOR = 0.8;
const WHEEL_FRAME_MAX_FACTOR = 1.25;
const WHEEL_DELTA_TO_FACTOR = 0.0007;
/**
 * #3199：滚轮停顿多久提交布局。逐帧只写合成层 transform（与捏合预览同几何），
 * 停顿后一次性 setScale 走既有 useLayoutEffect 清 transform + 补滚动，避免每帧
 * 改 wrapper 宽高触发 WKWebView 对 35MP 长图重排/重栅格化（频闪→突跳→变虚）。
 */
const WHEEL_SETTLE_MS = 140;
/**
 * #3287：手势去重窗口（同 imageLightbox #2085）——WKWebView 捏合会同时派发
 * `gesture*` 与 `ctrlKey wheel` 两条事件流。gesture 活跃期及结束后 200ms 内的
 * ctrl/meta wheel 只拦默认行为、不缩放；否则尾部 wheel 会另起滚轮会话（鼠标位
 * 锚点 + 再乘一档倍率，且 scale 可能是提交前旧值），真机表现为捏合「左右小晃、
 * 位置位移」。
 */
const GESTURE_WHEEL_DEDUP_MS = 200;
/** 键盘平移步长（design D1）：水平/垂直各 48px。 */
const IMAGE_VIEW_PAN_STEP = 48;
/** 拖动阈值（design D2）：位移 ≤4px 视为点击，不启动拖动（保住双击复位）。 */
const IMAGE_VIEW_DRAG_THRESHOLD = 4;
/** 同目录图片上限（design D2）：超出截断，避免大目录一次性解码。 */
const IMAGE_VIEW_DIR_LIMIT = 500;
/** 缩略图单元格尺寸（design D5）：96–240，缺省 132。 */
const IMAGE_VIEW_THUMB_MIN = 96;
const IMAGE_VIEW_THUMB_MAX = 240;
const IMAGE_VIEW_THUMB_DEFAULT = 132;
const IMAGE_VIEW_THUMB_KEY = "biaoyue:image-thumb-size";
// #2129：真机 WKWebView 缩放跳动探针，仅 DEV + localStorage 显式开启。
const ZOOM_PROBE_KEY = "biaoyue:zoom-probe";
const ZOOM_PROBE_WINDOW_MS = 500;
// #3271：切图 outgoing 交接层兜底撤下时限（从切图起算的硬上限）。新画面就绪
// 后走 scheduleOutgoingClear（2 rAF + grace）撤下；异常/慢加载时保证旧帧不永久
// 停留（覆盖层挡新图）。600 → 3000：交接层现在从切图开始就存在，需覆盖真机
// 大图（34MP）解码 + 预取的数秒窗口。
const OUTGOING_PREVIEW_SAFETY_MS = 3000;
// #3271：交接层撤下前的绘制宽限——新画面 commit 后等两帧（绘制完成）+ 短 grace，
// 避免 WKWebView 异步栅格化未完成时撤层露黑底（「先黑再亮」）。
const OUTGOING_PAINT_GRACE_MS = 120;
// #3211：真机缩放探针落盘（DEV-only）。滚轮/捏合/切图的几何与帧序列追加到
// /tmp/biaoyue-zoom.log，供下一轮按真机数据标定 deltaY→factor 常数（0.00037 是
// 盲标，WKWebView 与 Chromium 事件尺度不同）。
const ZOOM_LOG_PATH = "/tmp/biaoyue-zoom.log";
// #3213：不再用全局行数上限（80 行会被 80 次切图事件占满，滚轮/捏合/切图帧
// 一行都落不下来）。改为 flush 时环形裁剪：只保留最后 600 行，旧行自然滚出，
// 新事件（wheel/pinch/switch-frame）永远有位置。
// #3269：240 → 600——真机反馈「左右晃/上下漂移」需要更长的提交后序列才能
// 覆盖一次完整的滚轮会话 + 提交后 settle 采样。
const ZOOM_LOG_KEEP_LINES = 600;
const zoomLogState = {
  buf: [] as string[],
  timer: null as ReturnType<typeof setTimeout> | null,
};
// #3269：切图探针（DEV-only）。与缩放探针同构但独立缓冲/裁剪——切图时序
// （invoke→解码→swap→交接层撤下）与缩放帧混在一条日志里会互相挤掉环形
// 窗口，故拆成 /tmp/biaoyue-switch.log，专记「切图仍闪」的时间线。
const SWITCH_LOG_PATH = "/tmp/biaoyue-switch.log";
const SWITCH_LOG_KEEP_LINES = 600;
const switchLogState = {
  buf: [] as string[],
  timer: null as ReturnType<typeof setTimeout> | null,
};

/**
 * #3211 探针追加：行入缓冲，定时（0ms）批量落盘——读一次旧内容 + 写一次。
 * #3213：落盘前环形裁剪到最後 240 行（split 非空行 → slice(-240)），
 * 取代原 80 行全局上限。写火异步合并，错误全吞。
 */
function appendZoomLog(line: Record<string, unknown>): void {
  if (!import.meta.env.DEV) return;
  zoomLogState.buf.push(JSON.stringify({ t: Date.now(), ...line }));
  if (zoomLogState.timer !== null) return;
  zoomLogState.timer = setTimeout(() => {
    zoomLogState.timer = null;
    const chunk = zoomLogState.buf.join("\n");
    zoomLogState.buf = [];
    void (async () => {
      try {
        const existing = await invoke<{ content?: string }>(
          "open_file_direct",
          { path: ZOOM_LOG_PATH },
        ).catch(() => null);
        const prev = existing?.content ?? "";
        const combined = `${prev}${chunk}\n`;
        const kept = combined
          .split("\n")
          .filter(Boolean)
          .slice(-ZOOM_LOG_KEEP_LINES);
        await invoke("save_file", {
          path: ZOOM_LOG_PATH,
          content: `${kept.join("\n")}\n`,
        });
      } catch {
        /* 落盘失败静默：探针绝不影响主流程 */
      }
    })();
  }, 0);
}

/**
 * #3269 切图探针追加：与 appendZoomLog 同构（0ms 批量、环形裁剪、错误全吞），
 * 独立路径 /tmp/biaoyue-switch.log 与独立 600 行窗口。
 */
/** #3271：探针安全的 DOMRect 序列化——jsdom 的 getBoundingClientRect 结果无
 * toJSON（vitest 下直接调用会未捕获异常），统一转普通对象。 */
function rectPlain(r: {
  x: number;
  y: number;
  width: number;
  height: number;
  top: number;
  right: number;
  bottom: number;
  left: number;
}): Record<string, number> {
  return {
    x: r.x,
    y: r.y,
    width: r.width,
    height: r.height,
    top: r.top,
    right: r.right,
    bottom: r.bottom,
    left: r.left,
  };
}

function appendSwitchLog(line: Record<string, unknown>): void {
  if (!import.meta.env.DEV) return;
  switchLogState.buf.push(JSON.stringify({ t: Date.now(), ...line }));
  if (switchLogState.timer !== null) return;
  switchLogState.timer = setTimeout(() => {
    switchLogState.timer = null;
    const chunk = switchLogState.buf.join("\n");
    switchLogState.buf = [];
    void (async () => {
      try {
        const existing = await invoke<{ content?: string }>(
          "open_file_direct",
          { path: SWITCH_LOG_PATH },
        ).catch(() => null);
        const prev = existing?.content ?? "";
        const combined = `${prev}${chunk}\n`;
        const kept = combined
          .split("\n")
          .filter(Boolean)
          .slice(-SWITCH_LOG_KEEP_LINES);
        await invoke("save_file", {
          path: SWITCH_LOG_PATH,
          content: `${kept.join("\n")}\n`,
        });
      } catch {
        /* 落盘失败静默：探针绝不影响主流程 */
      }
    })();
  }, 0);
}

// #3287：拖拽平移探针（DEV-only）。真机反馈「拖拽移动画面、鼠标移出窗口后画面
// 开始哆嗦（鼠标本身不抖）」——记录每个 pointer 事件的 clientX/Y、buttons 与
// scroll 落位，供下一轮读 /tmp/biaoyue-drag.log 判断是坐标抖动还是滚定抖动。
const DRAG_LOG_PATH = "/tmp/biaoyue-drag.log";
const DRAG_LOG_KEEP_LINES = 600;
const dragLogState = {
  buf: [] as string[],
  timer: null as ReturnType<typeof setTimeout> | null,
};

function appendDragLog(line: Record<string, unknown>): void {
  if (!import.meta.env.DEV) return;
  dragLogState.buf.push(JSON.stringify({ t: Date.now(), ...line }));
  if (dragLogState.timer !== null) return;
  dragLogState.timer = setTimeout(() => {
    dragLogState.timer = null;
    const chunk = dragLogState.buf.join("\n");
    dragLogState.buf = [];
    void (async () => {
      try {
        const existing = await invoke<{ content?: string }>(
          "open_file_direct",
          { path: DRAG_LOG_PATH },
        ).catch(() => null);
        const prev = existing?.content ?? "";
        const combined = `${prev}${chunk}\n`;
        const kept = combined
          .split("\n")
          .filter(Boolean)
          .slice(-DRAG_LOG_KEEP_LINES);
        await invoke("save_file", {
          path: DRAG_LOG_PATH,
          content: `${kept.join("\n")}\n`,
        });
      } catch {
        /* 落盘失败静默：探针绝不影响主流程 */
      }
    })();
  }, 0);
}

/** #3269：取 URL 末段（探针只记尾部，避免日志被完整路径撑爆）。 */
function urlTail(url: string | null | undefined, n = 24): string | null {
  if (!url) return null;
  return url.length <= n ? url : url.slice(-n);
}

function clampViewerScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(IMAGE_VIEW_MAX_SCALE, Math.max(IMAGE_VIEW_MIN_SCALE, scale));
}

/** 缩略图尺寸读取（design D5）：非有限数 / 越界一律回落缺省 132。 */
function readThumbSize(): number {
  const stored = window.localStorage.getItem(IMAGE_VIEW_THUMB_KEY);
  if (stored === null) return IMAGE_VIEW_THUMB_DEFAULT;
  const raw = Number(stored);
  if (!Number.isFinite(raw)) return IMAGE_VIEW_THUMB_DEFAULT;
  return Math.min(IMAGE_VIEW_THUMB_MAX, Math.max(IMAGE_VIEW_THUMB_MIN, raw));
}

/** 滚动位移夹取到 `[0, max]`（design D1/D2）：按键与拖动共用，逐次夹取。 */
function clampScroll(value: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(0, max), Math.max(0, value));
}

/** 旋转 90°/270° 时布局包围盒交换宽高（design D2）。 */
function rotatedSize(
  width: number,
  height: number,
  rotation: number,
): { width: number; height: number } {
  return rotation % 180 === 0
    ? { width, height }
    : { width: height, height: width };
}

interface ScrollSlack {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const ZERO_SLACK: ScrollSlack = { left: 0, top: 0, right: 0, bottom: 0 };

interface PinchTarget {
  newW: number;
  newH: number;
  left: number;
  top: number;
  scrollLeft: number;
  scrollTop: number;
  slack: ScrollSlack;
  r: number;
  tx: number;
  ty: number;
}

/**
 * 捏合单一数据源：由「手势开始时的布局几何 + 目标倍率」算出提交后的布局几何
 * 与预览 transform。预览（gesturechange）与提交（gestureend）共用本函数，
 * 保证预览视觉几何与提交后布局几何逐帧一致（含夹取与 fit/overflow 切换）。
 *
 * 坐标约定：left/top 为内容坐标（容器内容盒左上角为 0，padding=16）；
 * layoutLeft/layoutTop 为手势开始时图片布局盒的内容坐标（随滚动不变）；
 * fx/fy 为视口中心落在图片布局盒上的比例（手势开始时记录）。
 */
function computePinchTarget(
  nextScale: number,
  baseW: number,
  baseH: number,
  rotation: number,
  contentW: number,
  contentH: number,
  clientW: number,
  clientH: number,
  layoutLeft: number,
  layoutTop: number,
  scrollLeftAtStart: number,
  scrollTopAtStart: number,
  fx: number,
  fy: number,
  imgW: number,
  ax?: number,
  ay?: number,
): PinchTarget {
  const sized = rotatedSize(
    Math.round(baseW * nextScale),
    Math.round(baseH * nextScale),
    rotation,
  );
  const newW = sized.width;
  const newH = sized.height;
  // #3192：锚点缺省为视口中心（无捏合中点时保持旧行为）；有中点时用中点，
  // 并夹进视口内，出视口的中点退化为边缘锚点。
  // #3228：ax/ay 是「中点 − 容器 padding 16」的视口局部偏移（见手势/滚轮捕获处），
  // 而下面提交公式把 anchorX 当视口局部坐标消费（left + fx·newW − anchorX），
  // 必须补回 16 才是指针/中点真实视口位置；否则每次手势/滚轮提交内容向左上漂 16px。
  const anchorX = clampScroll(
    ax === undefined ? clientW / 2 : ax + 16,
    clientW,
  );
  const anchorY = clampScroll(
    ay === undefined ? clientH / 2 : ay + 16,
    clientH,
  );
  // #3290：锚点夹取滑动修复——旧实现把 fits 可视 left/top 夹回内容盒
  // `[16, 16+(contentW−newW)]`，newW≈contentW 时区间塌缩 → 指针锚点被钉边，
  // 真机复算误差高达 wheel +142.8px / pinch +187.6px（缩放途中画面随锚点滑动，
  // commit 后新会话重取 fx 才归零 → "左右小晃 + 位置位移"；Y 同理至 −48.7px）。
  // 改为「锚点要求 + 动态滚动余量（slack）」：可视位 `visLeft = anchorX − clamp01(fx)·newW`
  // 不夹取；超出默认滚动范围的部分由内层 flex 的 padding（slack）扩出滚动区来达成，
  // 使跨 fits/overflow 的每一帧都精确满足锚点、且被推出盒外的部分仍可拖回查看：
  //   base0 = 16 + max(0,(contentW−newW)/2)（无 slack 时布局位）
  //   overflow = max(0, newW − contentW)
  //   slackLeft = max(0, visLeft − base0)；slackRight = max(0, base0 − overflow − visLeft)
  //   scrollLeft = base0 + slackLeft − visLeft（∈ [0, overflow+slackLeft+slackRight]）
  // 中心锚点（fx=0.5 且图居中）时 slack=0、scroll 与旧公式逐式等价；预览期不改
  // 布局/滚动，tx/ty 直接落目标视觉位（不扣 scrollLeft）。
  const fx01 = Math.min(1, Math.max(0, fx));
  const fy01 = Math.min(1, Math.max(0, fy));
  const visLeft = anchorX - fx01 * newW;
  const visTop = anchorY - fy01 * newH;
  const baseLeft = 16 + Math.max(0, (contentW - newW) / 2);
  const baseTop = 16 + Math.max(0, (contentH - newH) / 2);
  const overflowX = Math.max(0, newW - contentW);
  const overflowY = Math.max(0, newH - contentH);
  const slack: ScrollSlack = {
    left: Math.max(0, visLeft - baseLeft),
    top: Math.max(0, visTop - baseTop),
    right: Math.max(0, baseLeft - overflowX - visLeft),
    bottom: Math.max(0, baseTop - overflowY - visTop),
  };
  const scrollLeft = baseLeft + slack.left - visLeft;
  const scrollTop = baseTop + slack.top - visTop;
  const left = visLeft;
  const top = visTop;
  const r = imgW > 0 ? newW / imgW : 1;
  const tx = visLeft - layoutLeft + scrollLeftAtStart;
  const ty = visTop - layoutTop + scrollTopAtStart;
  return {
    newW,
    newH,
    left,
    top,
    scrollLeft,
    scrollTop,
    slack,
    r,
    tx,
    ty,
  };
}

function zoomProbeEnabled(): boolean {
  if (!import.meta.env.DEV) return false;
  try {
    return localStorage.getItem(ZOOM_PROBE_KEY) === "1";
  } catch {
    return false;
  }
}

interface ZoomProbeFrame {
  t: number;
  scale: number;
  imgW: number;
  imgH: number;
  scrollLeft: number;
  scrollTop: number;
  clientW: number;
  clientH: number;
}

/**
 * #2129 真机取证：每次缩放后 500ms 内逐帧采样布局与滚动，一次性打印。
 * 纯观察者，默认关闭；不写文件、不改行为。
 */
function useZoomProbe(
  stageRef: React.RefObject<HTMLDivElement | null>,
  boxRef: React.RefObject<HTMLElement | null>,
) {
  const framesRef = useRef<ZoomProbeFrame[]>([]);
  const startedAtRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  const begin = useCallback(
    (scale: number): void => {
      if (!zoomProbeEnabled()) return;
      const stage = stageRef.current;
      const box = boxRef.current;
      if (!stage || !box) return;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      framesRef.current = [];
      startedAtRef.current = performance.now();
      const tick = (): void => {
        const elapsed = performance.now() - startedAtRef.current;
        if (elapsed > ZOOM_PROBE_WINDOW_MS) {
          rafRef.current = null;
          // eslint-disable-next-line no-console -- #2129 真机探针约定输出前缀，用户从 devtools 复制
          console.log(
            "[zoomprobe]",
            JSON.stringify({ scale, frames: framesRef.current }),
          );
          return;
        }
        framesRef.current.push({
          t: Math.round(elapsed),
          scale,
          imgW: box.offsetWidth,
          imgH: box.offsetHeight,
          scrollLeft: Math.round(stage.scrollLeft * 100) / 100,
          scrollTop: Math.round(stage.scrollTop * 100) / 100,
          clientW: stage.clientWidth,
          clientH: stage.clientHeight,
        });
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [stageRef, boxRef],
  );

  useEffect(
    () => () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  return begin;
}

function ImagePreview({
  path,
  sessionKey,
}: {
  path: string;
  sessionKey?: string | null;
}) {
  const [fullscreen, setFullscreen] = useState(false);
  const activeTabId = useStore((s) => s.activeTabId);
  // #3230：查看器自有页签 id 优先（常驻层的 sessionKey），全局 activeTabId 只用于
  // 「本层是否活动」判定。分栏时全局 id 是聚焦格的页签，若拿它当 tabId 用，
  // 切图/键盘会改到另一格的页签文件。
  const ownTabId = sessionKey ?? activeTabId;
  return (
    <ImageViewer
      path={path}
      mode={fullscreen ? "fullscreen" : "pane"}
      tabId={ownTabId}
      activeTabId={activeTabId}
      sessionKey={sessionKey}
      onExit={() => setFullscreen(false)}
      onFullscreenChange={setFullscreen}
    />
  );
}

function ImageViewer({
  path,
  mode,
  tabId,
  activeTabId,
  sessionKey,
  onExit,
  onFullscreenChange,
}: {
  path: string;
  mode: "pane" | "fullscreen";
  /**
   * 查看器自有页签 id：切图同步 path/title、isActivePane 判定（内联图片无此 id）。
   * #3230：必须是本查看器所在页签，不能是全局 activeTabId（分栏时会指向另一格）。
   */
  tabId?: string | null;
  /** 全局活动页签 id：仅用于「本层是否活动」判定（重栅格化/探针）。 */
  activeTabId?: string | null;
  /** 页签级会话键：与 tabId 不等即本查看器不在活动页签（常驻隐藏层）。 */
  sessionKey?: string | null;
  onExit?: () => void;
  onFullscreenChange?: (fullscreen: boolean) => void;
}) {
  const fullscreen = mode === "fullscreen";
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  // 图片盒（原图/预览层的共同父级，尺寸与显示中的 img 一致）：缩放几何/手势/
  // 探针统一用它，双 img 叠层下不再依赖会消失的某个 img 元素（#3185）。
  // #3248：只作 **sizer**（布局盒，宽高 = base×scale，随提交变化），不再写 transform。
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  // #3248：sizer 内的 **content 层**——固定 1× 基准布局（rotatedSize(baseW,baseH)），
  // 缩放/平移只写它的 style.transform（transform-origin 0 0），常驻 will-change。
  // 参照 imageLightbox 的 transform-only 模型：预览期零重排/零重栅格（修叠影/卡跳）。
  const contentRef = useRef<HTMLDivElement | null>(null);
  // #3196：查看器根（image-preview）——激活时强制重栅格化一次（WKWebView 陈旧瓦片）。
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const [naturalSize, setNaturalSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [contentWidth, setContentWidth] = useState(0);
  // 容器内容盒（clientWidth - 32 padding）：canPan 判据，随窗口尺寸更新。
  const [containerBox, setContainerBox] = useState({ width: 0, height: 0 });
  const contentWidthRef = useRef(0);
  const containerBoxRef = useRef({ width: 0, height: 0 });
  const [scale, setScale] = useState(1);
  const scaleRef = useRef(1);
  const [rotation, setRotation] = useState(0);
  // #3271：content 层平移补偿——fits 锚定时 computePinchTarget 算出的 left/top
  // 与 flex 居中布局（sizer offsetLeft）的差值，以 translate 承载（布局不变）。
  const [contentOffset, setContentOffset] = useState({ x: 0, y: 0 });
  // #3290：锚点提交后的滚动余量（内层 flex padding）——由 commit target 算出，
  // 与 scale 同批渲染，使被锚点推出盒外的部分仍可拖回查看。
  const [scrollSlack, setScrollSlack] = useState<ScrollSlack>(ZERO_SLACK);
  // #3290：提交 tick——手势回到原倍率（scale 不变）时 setScale 不触发重渲染，
  // useLayoutEffect 依赖需靠它重跑，提交目标才能落地。
  const [commitTick, setCommitTick] = useState(0);
  // 加载无空白（#2948 / R-6）：已解码的当前帧 src 与加载态。
  // previousSrc 让同查看器切图时保留上一帧；首次打开（无上一帧）用占位兜底，
  // 二者都避免整页空白。就绪直接替换，不淡入（img 恒 opacity 1、无 transition）。
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [imgLoading, setImgLoading] = useState(true);
  // #3179：大图后端预览（Rust sips 生成 960px 宽 JPEG，缓存命中复用）。首开等预览
  //（约 0.3–0.5s）后直接显示低清位图，滚动栅格化更轻；缩放 >100% 时切回原图。
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);
  // #3248：切图交接层——swap 时把「当前显示的预览」冻结为 absolute 覆盖层，
  // 新预览 onLoad 前旧 <img> 已随 key 重挂消失，覆盖层顶住空档（修切图仍闪）。
  // #3277：改为「整屏不透明覆盖层 + 旧内容矩形」——旧帧按切换瞬间的**视觉盒**
  // （相对查看器根，含缩放/滚动/旋转）画在不透明底上，新内容永不从旁边/底下
  // 透出（真机 epoch 10「两张图同框」根因：旧 outgoing 是透明绝对 img）。
  const [outgoingPreview, setOutgoingPreview] = useState<{
    src: string;
    left: number;
    top: number;
    width: number;
    height: number;
    rotation: number;
  } | null>(null);
  const [previewReady, setPreviewReady] = useState(false);
  const [previewResolved, setPreviewResolved] = useState(() => !isTauriEnv());
  // 原图按需挂载（#3185）：只在放大/无预览时挂载解码，平时不驻留 35MP 位图。
  const [fullReady, setFullReady] = useState(false);
  // 应用切回可见：先显示占位两帧，避免大位图重合成黑屏直出。
  const [appReturning, setAppReturning] = useState(false);
  // 微缩图（240px）：应用切回/重解码期间的即时兜底层（几十 KB，解码即时）。
  const [tinySrc, setTinySrc] = useState<string | null>(null);
  const previewEpochRef = useRef(0);
  // #3192：原图加载失败一次性重试（换 key 强制重建元素重新取），每路径最多一次。
  const [fullNonce, setFullNonce] = useState(0);
  const [fullFailed, setFullFailed] = useState(false);
  const fullRetriedRef = useRef(false);
  // #3196：DEV 空白异常探针节流器（模块级，避免触发渲染）。
  const blankProbeLastRef = useRef(0);
  const fullImgRef = useRef<HTMLImageElement | null>(null);
  const previewImgRef = useRef<HTMLImageElement | null>(null);
  // #3211：探针读取的镜像 ref（避免探针逻辑依赖 React 状态闭包）。
  const naturalSizeRef = useRef<{ width: number; height: number } | null>(null);
  // #3248：outgoing 交接层用的当前 rendered 尺寸镜像（避免回调闭包捕获旧值）。
  const renderedRef = useRef({ width: 0, height: 0 });
  const outgoingTimerRef = useRef<number | null>(null);
  // #3271：交接层撤下的绘制宽限句柄（rAF×2 + grace timeout）与目标 outgoing。
  const outgoingRafRef = useRef<number | null>(null);
  const outgoingGraceRef = useRef<number | null>(null);
  const outgoingClearTargetRef = useRef<{
    src: string;
    left: number;
    top: number;
    width: number;
    height: number;
    rotation: number;
  } | null>(null);
  // #3271：切图开始时判定「旧显示帧」用的状态镜像（延迟重置 #3244 下 state 仍
  // 描述旧图，但回调闭包会捕获旧值，故用 ref 镜像）。
  const loadedSrcRef = useRef<string | null>(null);
  const tinySrcRef = useRef<string | null>(null);
  // #3271：content 层平移补偿镜像（几何读取用，避免闭包捕获旧值）。
  const contentOffsetRef = useRef({ x: 0, y: 0 });
  // #3248：outgoing 捕获用的状态镜像（避免把 previewSrc/previewReady 加进
  // applyDisplaySwap 依赖，导致每次渲染重建该回调）。
  const previewSrcRef = useRef<string | null>(null);
  const previewReadyRef = useRef(false);
  const previewResolvedRef = useRef(false);
  const fullReadyRef = useRef(false);
  const outgoingPreviewRef = useRef<{
    src: string;
    left: number;
    top: number;
    width: number;
    height: number;
    rotation: number;
  } | null>(null);
  // #3248：当前 outgoing 是哪个 epoch 设的（防同帧批处理被 epoch effect 秒清）。
  const outgoingEpochRef = useRef(-1);
  const switchFrameTimerRef = useRef<number | null>(null);
  const switchFrameStartRef = useRef(0);
  // #3269：切图探针状态。switchStartRef 记切换起点（performance.now），
  // switchRafRef 为快照采样句柄，switchEpochRef 防旧 epoch 的采样/定时器越界
  // 写入新一次切换；switchSettleTimersRef 集中持有提交后采样定时器，卸载清掉。
  const switchStartRef = useRef(0);
  const switchRafRef = useRef<number | null>(null);
  const switchEpochRef = useRef(-1);
  const switchPathRef = useRef<string | null>(null);
  const switchLastSnapRef = useRef<string>("");
  const switchLastLogAtRef = useRef(0);
  const switchSettleTimersRef = useRef<number[]>([]);
  // #3269：提交后 rAF 采样句柄（与 switch 快照采样器分开登记，卸载一并清）。
  const probeRafsRef = useRef<number[]>([]);
  // #3244：延迟重置 + 原子 swap 所需的暂存与守卫。
  // swappedPathRef/swappedEpochRef：本次切图（path + epoch）是否已完成原子 swap。
  // markFullLoaded 只在 swap 已完成时才允许改 naturalSize（否则旧预览还在显示
  // 就被新图比例重排 = 窄竖条）；未 swap 且预览确定不可用时才走「原图 load
  // 触发 swap」的回退路径。
  const pendingTinyRef = useRef<{ path: string; src: string | null } | null>(
    null,
  );
  const previewUnavailablePathRef = useRef<string | null>(null);
  const swappedPathRef = useRef<string | null>(null);
  const swappedEpochRef = useRef(-1);
  // 每次原子 swap 自增：layout effect 据此消费 swapScrollResetRef（不能挂
  // [scale, rotation]——100% 切图两者都没变化，effect 不会重跑）。
  const [swapTick, setSwapTick] = useState(0);
  // 原图当前已处理 load 的 key（path#fullNonce）：延迟重置下 fullReady 保留旧值
  // 时，complete 补检查仍能对「缓存命中、load 早于 handler」的新原图收敛。
  const fullLoadedKeyRef = useRef("");
  // swap 时把 stage 滚动归零（旧图的滚动位置不得残留到新图）。
  const swapScrollResetRef = useRef(false);
  // 缩放锚点（#2124）：以「视口中心落在图片上的比例」为基准，而非 scrollWidth 比值。
  // 后者把容器 padding 计入坐标，居中/溢出切换时基准漂移。
  const zoomAnchorRef = useRef<{
    fx: number;
    fy: number;
    imgW: number;
    imgH: number;
  } | null>(null);

  const tinyForPath = useCallback((): string | null => {
    const pending = pendingTinyRef.current;
    return pending && pending.path === path ? pending.src : null;
  }, [path]);

  const isSwappedForCurrentEpoch = useCallback(
    (targetPath: string): boolean =>
      swappedPathRef.current === targetPath &&
      swappedEpochRef.current === previewEpochRef.current,
    [],
  );

  // #3277：交接层的唯一设值口——ref 与 state 同步写入。此前 ref 只在 render 期间
  // 镜像（`outgoingPreviewRef.current = outgoingPreview`），切图当帧的
  // scheduleOutgoingClear（swap-fallback 与 switch 同 tick 调用）读到的还是旧值
  // null → 直接 return，无人重排 → 只能等 3s safety 兜底（真机「卡 3 秒」）。
  const armOutgoing = useCallback(
    (next: {
      src: string;
      left: number;
      top: number;
      width: number;
      height: number;
      rotation: number;
    } | null): void => {
      outgoingPreviewRef.current = next;
      setOutgoingPreview(next);
    },
    [],
  );

  // #3269：交接层撤下的唯一出口——把原先散落各处的 inline setOutgoingPreview(null)
  // 收敛到一个带 reason 的辅助函数，纯探针（不改变撤下时机/条件，只加一行日志）。
  // #3277：与 armOutgoing 对称，ref 同步清空。
  const clearOutgoing = useCallback(
    (reason: string): void => {
      if (outgoingTimerRef.current !== null) {
        window.clearTimeout(outgoingTimerRef.current);
        outgoingTimerRef.current = null;
      }
      if (outgoingPreviewRef.current === null) return;
      outgoingPreviewRef.current = null;
      setOutgoingPreview(null);
      appendSwitchLog({
        ev: "outgoing-clear",
        ms: Math.round(performance.now() - switchStartRef.current),
        reason,
      });
    },
    [],
  );

  /**
   * #3271：交接层撤下的唯一正常路径——新画面就绪后调用。等两帧（commit 绘制
   * 完成）+ 短 grace 再撤，避免 WKWebView 异步栅格化未完成时露黑底。幂等：
   * 只撤调用时仍是当前 outgoing 的那一帧；新 swap/epoch/错误/卸载会取消句柄。
   */
  const scheduleOutgoingClear = useCallback((reason: string): void => {
    const target = outgoingPreviewRef.current;
    if (!target) return;
    outgoingClearTargetRef.current = target;
    if (outgoingGraceRef.current !== null) {
      window.clearTimeout(outgoingGraceRef.current);
      outgoingGraceRef.current = null;
    }
    if (outgoingRafRef.current !== null) {
      cancelAnimationFrame(outgoingRafRef.current);
      outgoingRafRef.current = null;
    }
    const clear = (): void => {
      outgoingRafRef.current = null;
      outgoingGraceRef.current = null;
      const t = outgoingClearTargetRef.current;
      if (
        !t ||
        outgoingPreviewRef.current?.src !== t.src ||
        outgoingPreviewRef.current?.left !== t.left ||
        outgoingPreviewRef.current?.top !== t.top ||
        outgoingPreviewRef.current?.width !== t.width ||
        outgoingPreviewRef.current?.height !== t.height ||
        outgoingPreviewRef.current?.rotation !== t.rotation
      ) {
        return;
      }
      outgoingClearTargetRef.current = null;
      clearOutgoing(reason);
    };
    const scheduleGrace = (): void => {
      outgoingRafRef.current = null;
      outgoingGraceRef.current = window.setTimeout(
        clear,
        OUTGOING_PAINT_GRACE_MS,
      );
    };
    const secondFrame = (): void => {
      outgoingRafRef.current = requestAnimationFrame(scheduleGrace);
    };
    outgoingRafRef.current = requestAnimationFrame(secondFrame);
  }, [clearOutgoing]);

  // #3244：原子 swap 的唯一落点——一个 React 批次里换显示内容、尺寸、
  // 缩放/旋转、滚动复位。fullLoaded=false 用于预览 swap（原图重新等待 load）；
  // fullLoaded=true 用于「无预览」回退到原图（原图就是当前显示层）。
  const applyDisplaySwap = useCallback(
    (opts: {
      previewSrc: string | null;
      previewReady: boolean;
      dims: { width: number; height: number } | null;
      tiny: string | null;
      fullLoaded: boolean;
    }): void => {
      // #3271：交接层不再在 swap 时设——切图开始（[path] epoch effect）已按
      // 「旧显示帧」设好，覆盖全场景（含原图层显示、无预览回退）。这里只换显示态。
      const prevSrc = previewSrcRef.current;
      setPreviewSrc(opts.previewSrc);
      setPreviewReady(opts.previewReady);
      if (opts.dims) setNaturalSize(opts.dims);
      setTinySrc(opts.tiny);
      setPreviewResolved(true);
      setFullReady(opts.fullLoaded);
      setImgLoading(false);
      setFullFailed(false);
      setScale(1);
      setRotation(0);
      zoomAnchorRef.current = null;
      // #3271：新图基准布局，平移补偿归零。
      contentOffsetRef.current = { x: 0, y: 0 };
      setContentOffset({ x: 0, y: 0 });
      setScrollSlack(ZERO_SLACK);
      swapScrollResetRef.current = true;
      setSwapTick((n) => n + 1);
      swappedPathRef.current = path;
      swappedEpochRef.current = previewEpochRef.current;
      appendSwitchLog({
        ev: "swap",
        ms: Math.round(performance.now() - switchStartRef.current),
        prevSrc: !!prevSrc,
        previewReady: opts.previewReady,
        dims: opts.dims,
        fullLoaded: opts.fullLoaded,
      });
    },
    [path],
  );

  // #3244：预览不可用（invoke 返回 null / 预解码失败 / 请求异常）时的回退——
  // 用原图 load 触发 swap。原图可能先于预览就绪（本地文件很快），此时立即以
  // 原图尺寸落地；否则等 markFullLoaded 再调本函数。
  const tryFullFallbackSwap = useCallback((): void => {
    if (previewUnavailablePathRef.current !== path) return;
    if (isSwappedForCurrentEpoch(path)) return;
    const img = fullImgRef.current;
    if (
      !img ||
      !img.complete ||
      img.naturalWidth <= 0 ||
      img.naturalHeight <= 0
    ) {
      return;
    }
    setFullReady(true);
    setLoadedSrc(img.currentSrc);
    setImgLoading(false);
    applyDisplaySwap({
      previewSrc: null,
      previewReady: false,
      dims: { width: img.naturalWidth, height: img.naturalHeight },
      tiny: tinyForPath(),
      fullLoaded: true,
    });
    // #3271：原图回退 swap 的原图在 swap 前已 complete（tryFullFallbackSwap 的
    // 前提），swap 即新画面就绪 → 按绘制宽限撤下交接层。
    scheduleOutgoingClear("swap-fallback");
  }, [
    path,
    isSwappedForCurrentEpoch,
    applyDisplaySwap,
    tinyForPath,
    scheduleOutgoingClear,
  ]);
  // #3278：切图预效应帧——path 变化后的 DOM commit 会把新原图 <img> 按新 path 重挂
  // （旧原图因 key 变化立即卸载），而「旧帧冻结成交接层（armOutgoing）」原先在被动
  // useEffect（绘制之后）才执行 → 浏览器先绘出一帧「新图已挂进旧尺寸盒 / 只剩背景」
  // 的中间态；新图是长海报时旧宽盒里就是一条竖窄条（真机「切长海报偶发竖窄条/横条、
  // 时闪时不闪」）。改为 useLayoutEffect：绘制前冻结旧帧，armOutgoing 的 setState 在
  // layout 阶段同步重渲染，整屏不透明交接层与本帧一起交回绘制，不再有未覆盖的中间帧。
  useLayoutEffect(() => {
    previewEpochRef.current += 1;
    const epoch = previewEpochRef.current;
    // #3269：切图时间线起点。旧 epoch 的采样器/定时器全部作废（越界写入会
    // 污染新一次切换的日志）。
    if (switchRafRef.current !== null) {
      cancelAnimationFrame(switchRafRef.current);
      switchRafRef.current = null;
    }
    switchEpochRef.current = epoch;
    switchStartRef.current = performance.now();
    switchLastSnapRef.current = "";
    switchLastLogAtRef.current = 0;
    appendSwitchLog({ ev: "switch", from: switchPathRef.current, to: path, epoch });
    // #3271：切图开始即冻结「旧显示帧」为交接层（不再等 swap）。延迟重置（#3244）
    // 下此 effect 运行时 state/refs 仍描述旧图，故按旧态判定哪一层可见：
    //   - 预览层可见：previewReady && previewSrc && !(needFull && fullReady)
    //   - 否则原图层可见（needFull && fullReady）→ 用已加载 src 或新路径兜底
    //   - 再否则 tiny 兜底层
    // 覆盖 #3248 漏掉的场景：原图层显示（无预览，如 <700KB 图）切图时旧帧随 key
    // 重挂即消失 → 新原图未解码完露黑；以及预览→预览热缓存时 complete-check 秒清。
    const prevPath = switchPathRef.current;
    switchPathRef.current = path;
    // #3211：路径变更即停掉上一张的 switch-frame 采样链。
    if (switchFrameTimerRef.current !== null) {
      window.clearTimeout(switchFrameTimerRef.current);
      switchFrameTimerRef.current = null;
    }
    // #3271：新 epoch 先取消上一张未完成的绘制宽限句柄（旧帧不得停留）。
    if (outgoingRafRef.current !== null) {
      cancelAnimationFrame(outgoingRafRef.current);
      outgoingRafRef.current = null;
    }
    if (outgoingGraceRef.current !== null) {
      window.clearTimeout(outgoingGraceRef.current);
      outgoingGraceRef.current = null;
    }
    outgoingClearTargetRef.current = null;
    if (
      outgoingPreviewRef.current !== null &&
      outgoingEpochRef.current !== epoch
    ) {
      clearOutgoing("epoch");
    }
    // #3271：旧帧捕获（本 epoch 的 outgoing 在本 effect 内设置，不会被上面的
    // epoch 清理误清——清理只针对 outgoingEpochRef !== epoch 的旧帧）。
    {
      const needFull =
        !previewResolvedRef.current ||
        scaleRef.current > 1.001 ||
        !previewSrcRef.current;
      const previewVisible =
        !!previewReadyRef.current &&
        !!previewSrcRef.current &&
        !(needFull && fullReadyRef.current);
      const fullVisible = needFull && !!fullReadyRef.current;
      // #3277：旧帧视觉盒按**切换瞬间**的 content 层矩形（含缩放/滚动/旋转的
      // 呈现结果）换算到查看器根坐标——不再用 sizer 布局盒 + centered 猜测，
      // 否则缩放/滚动态切图会把旧帧画错位置（真机「切图交接层露底」的另一半成因）。
      const content = contentRef.current;
      const root = viewerRef.current;
      let outLeft = 0;
      let outTop = 0;
      let outW = 0;
      let outH = 0;
      if (content && root) {
        const cr = content.getBoundingClientRect();
        const vr = root.getBoundingClientRect();
        outLeft = cr.left - vr.left;
        outTop = cr.top - vr.top;
        outW = cr.width;
        outH = cr.height;
      } else {
        const r = renderedRef.current;
        outW = r.width;
        outH = r.height;
      }
      let outSrc: string | null = null;
      if (previewVisible) {
        outSrc = previewSrcRef.current;
      } else if (fullVisible) {
        outSrc = loadedSrcRef.current ?? (prevPath ? convertFileSrc(prevPath) : null);
      } else if (tinySrcRef.current) {
        outSrc = tinySrcRef.current;
      }
      if (outSrc && outW > 0 && outH > 0) {
        armOutgoing({
          src: outSrc,
          left: outLeft,
          top: outTop,
          width: outW,
          height: outH,
          rotation: rotationRef.current,
        });
        outgoingEpochRef.current = epoch;
        if (outgoingTimerRef.current !== null) {
          window.clearTimeout(outgoingTimerRef.current);
        }
        // #3271：硬上限兜底从切图起算（3s），慢加载不被截断也不永久停留。
        outgoingTimerRef.current = window.setTimeout(() => {
          outgoingTimerRef.current = null;
          clearOutgoing("safety");
        }, OUTGOING_PREVIEW_SAFETY_MS);
        appendSwitchLog({
          ev: "outgoing-set",
          ms: Math.round(performance.now() - switchStartRef.current),
          left: Math.round(outLeft),
          top: Math.round(outTop),
          w: Math.round(outW),
          h: Math.round(outH),
          rotation: rotationRef.current,
          srcTail: urlTail(outSrc),
        });
      }
    }
  }, [path, armOutgoing, clearOutgoing]);
  useEffect(() => {
    // #3278：epoch 自增与旧帧冻结已在 layout 阶段（绘制前）完成；这里沿用当前 epoch。
    // 同一帧内再次切图（连按切图）时旧 path 的被动 effect 作废——新 path 的 layout
    // 已另起 epoch 并冻结新旧帧。
    if (switchPathRef.current !== path) return;
    const epoch = previewEpochRef.current;
    // #3244：延迟重置 —— 不在切图时清空显示态。旧预览 img 保持挂载（旧 src/
    // 旧 naturalSize），画面在切换瞬间毫无变化；新预览在后台预取/预解码完成后
    // 一次性原子替换。旧实现立即清 previewSrc/previewReady/naturalSize/scale/
    // scroll，再靠 #3239 离场覆盖层等补丁挽救，仍会闪（旧帧被新比例重排成
    // 窄条/拉伸、模糊→清晰）。
    // 首开（无上一帧）时旧态本就是「未就绪」，下面的 fetch 会立刻补上预览。
    fullRetriedRef.current = false;
    // 上一张的 tiny 暂存不得跟着新图 swap 落地；等本 epoch 的 240px 返回。
    pendingTinyRef.current = null;
    // 原子 swap：一个批次里换 src、换尺寸、复位缩放/旋转/滚动。
    const swapTo = (
      next: string,
      dims: { width: number; height: number } | null,
    ): void => {
      if (epoch !== previewEpochRef.current) return;
      applyDisplaySwap({
        previewSrc: next,
        previewReady: true,
        dims,
        tiny: tinyForPath(),
        fullLoaded: false,
      });
    };
    // 预览确定不可用：回退原图路径（原图已就绪则立即 swap，否则等其 load）。
    const previewUnavailable = (): void => {
      if (epoch !== previewEpochRef.current) return;
      previewUnavailablePathRef.current = path;
      setPreviewResolved(true);
      tryFullFallbackSwap();
    };
    // #3213：switch-frame 采样链在这里启动（原在 switchTo 里排程，但本
    // [path] effect 紧随其后清掉 timer → 一行都采不到）。用 effect 闭包里的
    // `path`（而非 switchTo 的 nextPath），采样期间路径稳定。
    switchFrameStartRef.current = Date.now();
    const tick = (): void => {
      const el = viewerRef.current;
      const box = wrapperRef.current;
      if (!el || !box) return;
      const vis = (t: string): boolean => {
        const img = el.querySelector(t) as HTMLImageElement | null;
        if (!img) return false;
        const s = getComputedStyle(img);
        const r = img.getBoundingClientRect();
        return s.visibility !== "hidden" && r.width > 0 && r.height > 0;
      };
      appendZoomLog({
        ev: "switch-frame",
        path,
        scale: scaleRef.current,
        naturalSize: naturalSizeRef.current,
        wrapperRect: rectPlain(box.getBoundingClientRect()),
        visible: {
          full: vis('[data-testid="image-preview-img"]'),
          preview: vis('[data-testid="image-preview-lowres"]'),
          tiny: vis('[data-testid="image-preview-tiny"]'),
        },
      });
      if (Date.now() - switchFrameStartRef.current < 1200) {
        switchFrameTimerRef.current = window.setTimeout(tick, 120);
      } else {
        switchFrameTimerRef.current = null;
      }
    };
    switchFrameTimerRef.current = window.setTimeout(tick, 120);
    // #3269：切换帧快照采样器（rAF，~1500ms）。逐帧记录「哪一层可见 + 各层
    // 矩形 + content transform + 滚动」，只在快照变化或 ≥300ms 心跳时落一行，
    // 用来在真机上看到「切图瞬间旧帧→新帧」的逐帧交接与任何回闪。
    const snapRound = (r: DOMRect): number[] => [
      Math.round(r.x),
      Math.round(r.y),
      Math.round(r.width),
      Math.round(r.height),
    ];
    const takeSnapshot = (): Record<string, unknown> | null => {
      const el = viewerRef.current;
      const box = wrapperRef.current;
      const content = contentRef.current;
      const stage = containerRef.current;
      if (!el || !box || !content || !stage) return null;
      const pick = (
        testid: string,
      ): { el: HTMLImageElement | null; vis: boolean; rect: number[] } => {
        const img = el.querySelector('[data-testid="' + testid + '"]') as
          | HTMLImageElement
          | null;
        if (!img) return { el: null, vis: false, rect: [] };
        const s = getComputedStyle(img);
        const r = img.getBoundingClientRect();
        return {
          el: img,
          vis: s.visibility !== "hidden" && r.width > 0 && r.height > 0,
          rect: snapRound(r),
        };
      };
      const out = pick("image-preview-outgoing");
      const prev = pick("image-preview-lowres");
      const full = pick("image-preview-img");
      const tiny = pick("image-preview-tiny");
      const cr = content.getBoundingClientRect();
      return {
        out: {
          present: !!out.el,
          vis: out.vis,
          rect: out.rect,
        },
        prev: {
          vis: prev.vis,
          complete: prev.el ? prev.el.complete : false,
          nw: prev.el ? prev.el.naturalWidth : 0,
          srcTail: urlTail(prev.el?.getAttribute("src") ?? null, 18),
        },
        full: {
          vis: full.vis,
          complete: full.el ? full.el.complete : false,
          nw: full.el ? full.el.naturalWidth : 0,
        },
        tiny: { vis: tiny.vis },
        content: { rect: snapRound(cr), tf: content.style.transform },
        sizer: [
          box.offsetLeft,
          box.offsetTop,
          box.offsetWidth,
          box.offsetHeight,
        ],
        scroll: [Math.round(stage.scrollLeft), Math.round(stage.scrollTop)],
        ph: !!el.querySelector('[data-testid="image-preview-placeholder"]'),
        err: !!el.querySelector('[data-testid="image-preview-error"]'),
      };
    };
    const snapTick = (): void => {
      if (epoch !== switchEpochRef.current) {
        switchRafRef.current = null;
        return;
      }
      const elapsed = performance.now() - switchStartRef.current;
      if (elapsed >= 1500) {
        switchRafRef.current = null;
        return;
      }
      try {
        const snap = takeSnapshot();
        if (snap) {
          const key = JSON.stringify(snap);
          const now = performance.now();
          if (
            key !== switchLastSnapRef.current ||
            now - switchLastLogAtRef.current >= 300
          ) {
            switchLastSnapRef.current = key;
            switchLastLogAtRef.current = now;
            appendSwitchLog({
              ev: "sf",
              path: urlTail(path, 40),
              t: Math.round(now - switchStartRef.current),
              ...snap,
            });
          }
        }
      } catch {
        /* 探针异常全吞 */
      }
      switchRafRef.current = requestAnimationFrame(snapTick);
    };
    switchRafRef.current = requestAnimationFrame(snapTick);
    if (!isTauriEnv()) return;
    // #3179：按设备像素比生成预览（Retina 960 CSS 宽需 1920 物理像素，默认 100% 才清晰）；
    // 预览未就绪前只显示占位，不让 35MP 原图先绘制（避免滚动空白/中途换 src 闪跳）。
    const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
    // #3203：上限 1600 → 1920。100% 显示宽 960×DPR2=1920 物理像素，1600 有 1.2×
    // 放大发虚；1920 与物理像素 1:1，默认态即锐利。
    const maxWidth = Math.min(Math.round(IMAGE_VIEW_BASE_MAX * dpr), 1920);
    // #3244：后台预取 + 预解码新预览。预解码用 detached Image（与可见 <img>
    // 同 URL，共享 WebKit 解码缓存）；解码完成后才原子 swap，保证新图一帧到位、
    // 无中间比例帧。
    const preloadAndSwap = (url: string): void => {
      const img = new Image();
      img.src = url;
      const decodeStart = performance.now();
      const done = (): void => {
        if (epoch !== previewEpochRef.current) return;
        appendSwitchLog({
          ev: "decode-res",
          ms: Math.round(performance.now() - decodeStart),
          nw: img.naturalWidth,
          nh: img.naturalHeight,
        });
        // 解码失败（naturalWidth=0）不 swap：回退到原图路径。否则 0×0 尺寸
        // 会把旧预览层拉成 0 高（错误块也被门控挡住）。
        if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
          previewUnavailable();
          return;
        }
        swapTo(url, {
          width: img.naturalWidth,
          height: img.naturalHeight,
        });
      };
      if (typeof img.decode === "function") {
        img
          .decode()
          .then(done)
          .catch(() => {
            appendSwitchLog({
              ev: "decode-fail",
              ms: Math.round(performance.now() - decodeStart),
            });
            if (epoch !== previewEpochRef.current) return;
            previewUnavailable();
          });
      } else {
        img.onload = done;
        img.onerror = () => {
          appendSwitchLog({
            ev: "decode-fail",
            ms: Math.round(performance.now() - decodeStart),
          });
          if (epoch !== previewEpochRef.current) return;
          previewUnavailable();
        };
      }
    };
    // 微缩图独立请求（240px；与主预览并行，失败静默）：swap 前暂存、swap 后
    // 到达直接补落地（同一 epoch）。
    appendSwitchLog({ ev: "invoke-start", kind: "tiny" });
    void invoke<string | null>("read_image_preview", { path, maxWidth: 240 })
      .then((res) => {
        appendSwitchLog({
          ev: "invoke-res",
          kind: "tiny",
          ms: Math.round(performance.now() - switchStartRef.current),
          ok: !!res,
          urlTail: urlTail(res ? convertFileSrc(res) : null),
        });
        if (epoch !== previewEpochRef.current) return;
        const tiny = res ? convertFileSrc(res) : null;
        if (
          swappedPathRef.current === path &&
          swappedEpochRef.current === epoch
        ) {
          setTinySrc(tiny);
          appendSwitchLog({ ev: "tiny-arrive", ok: true });
        } else {
          pendingTinyRef.current = { path, src: tiny };
        }
      })
      .catch(() => {
        appendSwitchLog({
          ev: "invoke-res",
          kind: "tiny",
          ms: Math.round(performance.now() - switchStartRef.current),
          ok: false,
          urlTail: null,
        });
        /* 无微缩图保持无兜底层 */
      });
    appendSwitchLog({ ev: "invoke-start", kind: "preview" });
    void invoke<string | null>("read_image_preview", { path, maxWidth })
      .then((res) => {
        appendSwitchLog({
          ev: "invoke-res",
          kind: "preview",
          ms: Math.round(performance.now() - switchStartRef.current),
          ok: !!res,
          urlTail: urlTail(res ? convertFileSrc(res) : null),
        });
        if (epoch !== previewEpochRef.current) return;
        if (!res) {
          // #3244：无预览可 swap —— 回退到原图路径。原图 img 已按 path 重挂，
          // 旧帧（若是原图层）随 key 重建而消失，但 naturalSize 保留旧值 →
          // 新原图在旧盒内加载（不空白）；加载期 tiny 兜底，原图 load 触发
          // 原子 swap（previewSrc=null → 显示原图，naturalSize 换新）。
          previewUnavailable();
          return;
        }
        preloadAndSwap(convertFileSrc(res));
      })
      .catch(() => {
        appendSwitchLog({
          ev: "invoke-res",
          kind: "preview",
          ms: Math.round(performance.now() - switchStartRef.current),
          ok: false,
          urlTail: null,
        });
        previewUnavailable();
      });
  }, [
    path,
    applyDisplaySwap,
    tinyForPath,
    tryFullFallbackSwap,
    armOutgoing,
    clearOutgoing,
    scheduleOutgoingClear,
  ]);
  // 控制条显隐（#2112，参考 #1603 终版）：热区/条 hover 或 focus-within 时显示。
  // 只做视觉淡出，不关 pointer-events——淡出态仍可点（#1603 的 pointer-events
  // 教训）。inline 只写 hover 标记，opacity 由 CSS 类决定，避免 inline 压过
  // :hover。
  const [controlsHover, setControlsHover] = useState(false);
  const rotationRef = useRef(0);
  const gestureStartScaleRef = useRef(1);
  // 捏合预览态：手势期间只写合成层 transform（#2116），不 setState / 不改宽高。
  // rafRef 合并同帧多次 gesturechange，pendingScaleRef 保存最新 k。
  const gestureRafRef = useRef<number | null>(null);
  const gesturePendingScaleRef = useRef(1);
  const gestureActiveRef = useRef(false);
  // #3287：gesture 活跃期 + 结束后去重窗口（见 GESTURE_WHEEL_DEDUP_MS）。
  const gestureWheelDedupUntilRef = useRef(0);
  const gestureCleanupRef = useRef(false);
  // #3269：捏合手势起点（performance.now），供 pinch-frame / pinch-commit 记 tRel。
  const gestureStartPerfRef = useRef(0);
  // 手势开始时的布局几何（内容坐标）与视口中心锚点；预览与提交共用。
  const gestureGeoRef = useRef<{
    baseW: number;
    baseH: number;
    rotation: number;
    contentW: number;
    contentH: number;
    clientW: number;
    clientH: number;
    layoutLeft: number;
    layoutTop: number;
    scrollLeftAtStart: number;
    scrollTopAtStart: number;
    fx: number;
    fy: number;
    imgW: number;
    imgH: number;
    ax: number;
    ay: number;
  } | null>(null);
  const gestureTargetRef = useRef<PinchTarget | null>(null);
  const gestureCommitTargetRef = useRef<PinchTarget | null>(null);
  // #3215：提交来源（wheel/pinch）。commit* 只设 target，布局 effect 应用
  // 滚动后按来源补探针行——此前在 commit* 内读 scrollTop/Left 是「应用前」值。
  const commitSourceRef = useRef<"wheel" | "pinch" | null>(null);
  // #2129：滚轮逐事件重排 → 同帧只提交一次；#3196：累积滚动距离（非倍率）；
  // #3199：逐帧只写 transform 预览，停顿后一次性提交布局（见 commitWheel）。
  const wheelRafRef = useRef<number | null>(null);
  const wheelPendingDeltaRef = useRef(0);
  const wheelCommitTimerRef = useRef<number | null>(null);
  // #3211：滚轮帧探针节流（40ms 一行）。
  const lastWheelFrameAtRef = useRef(0);
  // 滚轮会话：几何与捏合共用（computePinchTarget），锚点固定在视口中心。
  const wheelSessionRef = useRef<{
    geo: {
      baseW: number;
      baseH: number;
      rotation: number;
      contentW: number;
      contentH: number;
      clientW: number;
      clientH: number;
      layoutLeft: number;
      layoutTop: number;
      scrollLeftAtStart: number;
      scrollTopAtStart: number;
      fx: number;
      fy: number;
      imgW: number;
      imgH: number;
      ax: number;
      ay: number;
    };
    baseScale: number;
    totalDelta: number;
    lastAppliedDelta: number;
    targetScale: number;
    target: PinchTarget | null;
    // #3269：会话事件计数与末次指针位置——真机「左右晃」需对照光标是否移动。
    events: number;
    lastPointer: { cx: number; cy: number };
    startPerf: number;
  } | null>(null);
  // 拖动平移候选态（design D2）：仅溢出时进入，位移 > 阈值才转真拖动。
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startLeft: number;
    startTop: number;
    active: boolean;
    // #3290：本轮拖动的最新目标滚动（浮点）；scroll 守卫据此写回/判定外部改动。
    targetLeft: number;
    targetTop: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  // 同目录图片列表（design D2）：只扫一次，切图复用；读取失败/空则隐藏切换。
  const [folderImages, setFolderImages] = useState<string[]>([]);
  // 缩略图抽屉（design D5）：开合与单元格尺寸；尺寸持久化到 localStorage。
  const [thumbsOpen, setThumbsOpen] = useState(false);
  const [thumbSize, setThumbSize] = useState<number>(readThumbSize);
  const thumbItemsRef = useRef<Array<HTMLButtonElement | null>>([]);
  const thumbGridRef = useRef<HTMLDivElement | null>(null);
  const [thumbCols, setThumbCols] = useState(1);
  const beginZoomProbe = useZoomProbe(containerRef, wrapperRef);
  scaleRef.current = scale;
  rotationRef.current = rotation;
  naturalSizeRef.current = naturalSize;
  previewSrcRef.current = previewSrc;
  previewReadyRef.current = previewReady;
  previewResolvedRef.current = previewResolved;
  fullReadyRef.current = fullReady;
  // #3277：outgoingPreviewRef 不再在 render 期镜像——由 armOutgoing/clearOutgoing
  // 同步写入（切图当帧即可读到，见 #3277 卡 3 秒根因）。
  loadedSrcRef.current = loadedSrc;
  tinySrcRef.current = tinySrc;
  contentOffsetRef.current = contentOffset;

  const closeCtxMenu = useCallback(() => setCtxMenu(null), []);

  // 基准宽只由容器内容宽与 960 决定（design D2）：缩放不改基准。
  const baseWidth = Math.min(IMAGE_VIEW_BASE_MAX, contentWidth);
  const baseHeight =
    naturalSize && baseWidth > 0
      ? Math.round((baseWidth * naturalSize.height) / naturalSize.width)
      : 0;
  const rendered = rotatedSize(
    Math.round(baseWidth * scale),
    Math.round(baseHeight * scale),
    rotation,
  );
  // #3248：content 层固定 1× 基准布局（不随 scale 变），旋转时才交换宽高。
  const contentSize = rotatedSize(
    Math.round(baseWidth),
    Math.round(baseHeight),
    rotation,
  );
  renderedRef.current = rendered;
  // design D2：仅内容溢出容器时可拖；未溢出不给抓手指针。
  // #3290：锚点提交带出的滚动余量（slack）同样是可拖动区。
  const canPan =
    rendered.width > containerBox.width ||
    rendered.height > containerBox.height ||
    scrollSlack.left + scrollSlack.right + scrollSlack.top + scrollSlack.bottom >
      0;

  // 容器内容盒：padding 16 两侧，按 clientWidth - 32 计。宽供基准宽，高供 canPan。
  // #3115：用 useLayoutEffect 在首帧绘制前量到真实宽度——原先 useEffect 晚一拍，
  // 首渲染 contentWidth=0 → 占位 1×1、图宽 0，首帧就是空白；现在首帧即按真实
  // 容器宽布局。隐藏态（keep-alive display:none）量到 0 时保留上次可见尺寸，
  // 重新显示后 ResizeObserver 会再测一次。
  // fullscreen 切换经 createPortal 重挂子树（pane↔body），必须把 mode 放进依赖：
  // 否则观察器仍绑在已卸载的旧节点，contentWidth 停留在窗格宽度 → 全屏基准宽
  // 错误、退出后按窗格基准重算放大（#2153）。
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = (): void => {
      const rawW = el.clientWidth;
      const rawH = el.clientHeight;
      if (rawW <= 0 && rawH <= 0) return;
      const nextW = Math.max(0, rawW - 32);
      const nextH = Math.max(0, rawH - 32);
      const changed =
        Math.abs(contentWidthRef.current - nextW) > 0.5 ||
        Math.abs(containerBoxRef.current.height - nextH) > 0.5;
      contentWidthRef.current = nextW;
      containerBoxRef.current = { width: nextW, height: nextH };
      setContentWidth((prev) => (Math.abs(prev - nextW) > 0.5 ? nextW : prev));
      setContainerBox((prev) =>
        Math.abs(prev.width - nextW) > 0.5 ||
        Math.abs(prev.height - nextH) > 0.5
          ? { width: nextW, height: nextH }
          : prev,
      );
      if (changed) zoomAnchorRef.current = null;
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [fullscreen]);

  const applyScale = useCallback(
    (nextScale: number): void => {
      const clamped = clampViewerScale(nextScale);
      const stage = containerRef.current;
      const box = wrapperRef.current;
      if (!stage || !box) {
        // #3271：按钮/⌘± 缩放走视口中心补偿，平移补偿归零。
        contentOffsetRef.current = { x: 0, y: 0 };
        setContentOffset({ x: 0, y: 0 });
        setScrollSlack(ZERO_SLACK);
        setScale(clamped);
        beginZoomProbe(clamped);
        return;
      }
      // #3271：平移补偿归零（视口中心锚点与居中布局等价，无需 translate）。
      contentOffsetRef.current = { x: 0, y: 0 };
      setContentOffset({ x: 0, y: 0 });
      // #3290：按钮/⌘± 是居中范式，锚点留下的滚动余量一并清掉，恢复默认滚动区。
      setScrollSlack(ZERO_SLACK);
      const imgW = box.offsetWidth;
      const imgH = box.offsetHeight;
      if (imgW > 0 && imgH > 0) {
        zoomAnchorRef.current = {
          fx:
            (stage.scrollLeft + stage.clientWidth / 2 - box.offsetLeft) / imgW,
          fy: (stage.scrollTop + stage.clientHeight / 2 - box.offsetTop) / imgH,
          imgW,
          imgH,
        };
      } else {
        zoomAnchorRef.current = null;
      }
      setScale(clamped);
      beginZoomProbe(clamped);
    },
    [beginZoomProbe],
  );

  // 绘制前阶段（#2124 滚动补偿 + #2129 提交时序）：与新布局同帧落地，
  // 不存在「旧布局 + 已清 transform」的中间帧。锚点消费后立即清空，
  // 避免旋转等后续更新复用旧锚点。
  useLayoutEffect(() => {
    const stage = containerRef.current;
    const box = wrapperRef.current;
    if (!stage || !box) return;
    const content = contentRef.current;
    // #3248：每次 scale/rotation 变化都把 content 层设为纯 scale（清掉预览期
    // 写的 translate/scale），与 sizer 布局变化、滚动补偿同帧落地，无中间帧。
    if (content) content.style.transform = `scale(${scale})`;
    if (gestureCleanupRef.current) {
      gestureCleanupRef.current = false;
      // #3248：清的是 content 层（预览期只写它），sizer 从不写 transform。
      if (content) content.style.transform = `scale(${scale})`;
    }
    const commitTarget = gestureCommitTargetRef.current;
    gestureCommitTargetRef.current = null;
    if (commitTarget) {
      stage.scrollLeft = commitTarget.scrollLeft;
      stage.scrollTop = commitTarget.scrollTop;
      // #3271：fits 锚定时目标 left/top 与 flex 居中布局（sizer offsetLeft/Top）
      // 的差值以 content 层 translate 承载；溢出时 left=16、offsetLeft=0 → 0。
      // #3290：left/top 现为「目标视觉位」（不夹取），平移补偿需补回 scrollLeft/Top：
      // 视觉 left = 16 + offsetLeft + ox − scrollLeft = commitTarget.left。
      const ox = commitTarget.left - 16 - box.offsetLeft + commitTarget.scrollLeft;
      const oy = commitTarget.top - 16 - box.offsetTop + commitTarget.scrollTop;
      contentOffsetRef.current = { x: ox, y: oy };
      setContentOffset({ x: ox, y: oy });
      if (content) {
        content.style.transform = `translate(${ox}px, ${oy}px) scale(${scale})`;
      }
      // #3215：滚动已应用后再记提交行（此前在 commit* 里记的是应用前值）。
      const source = commitSourceRef.current;
      commitSourceRef.current = null;
      if (source) {
        // #3269：提交后布局实测——content/stage 矩形、sizer 盒与偏移，供真机
        // 对照「提交瞬间的盒位置」与后续帧是否一致（漂移/抖动看这里）。
        appendZoomLog({
          ev: `${source}-commit`,
          scale,
          contentOffset: { x: Math.round(ox), y: Math.round(oy) },
          scrollLeft: stage.scrollLeft,
          scrollTop: stage.scrollTop,
          boxRect: rectPlain(box.getBoundingClientRect()),
          contentRect: content ? rectPlain(content.getBoundingClientRect()) : null,
          stageRect: rectPlain(stage.getBoundingClientRect()),
          offsetLeft: box.offsetLeft,
          offsetTop: box.offsetTop,
          sizerW: box.offsetWidth,
          sizerH: box.offsetHeight,
        });
        // #3269：提交后 +1raf/+2raf/+120ms 各采一帧——WKWebView 的提交后回跳/
        // 抖动只在这几个时点显现，commit 当帧看不到。
        const sampleSettle = (phase: string): void => {
          try {
            const c = contentRef.current;
            const st = containerRef.current;
            if (!c || !st) return;
            appendZoomLog({
              ev: `${source}-settle-frame`,
              phase,
              transform: c.style.transform,
              ox: Math.round(contentOffsetRef.current.x),
              oy: Math.round(contentOffsetRef.current.y),
              contentRect: rectPlain(c.getBoundingClientRect()),
              scrollLeft: st.scrollLeft,
              scrollTop: st.scrollTop,
              scale: scaleRef.current,
            });
          } catch {
            /* 探针异常全吞 */
          }
        };
        const raf1 = requestAnimationFrame(() => {
          sampleSettle("+1raf");
          const raf2 = requestAnimationFrame(() => sampleSettle("+2raf"));
          probeRafsRef.current.push(raf2);
        });
        probeRafsRef.current.push(raf1);
        const id120 = window.setTimeout(() => {
          sampleSettle("+120ms");
        }, 120);
        switchSettleTimersRef.current.push(id120);
      }
    }
    const anchor = zoomAnchorRef.current;
    zoomAnchorRef.current = null;
    if (!anchor) return;
    const imgW = box.offsetWidth;
    const imgH = box.offsetHeight;
    if (imgW <= 0 || imgH <= 0) return;
    const maxLeft = Math.max(0, stage.scrollWidth - stage.clientWidth);
    const maxTop = Math.max(0, stage.scrollHeight - stage.clientHeight);
    const nextLeft = clampScroll(
      box.offsetLeft + anchor.fx * imgW - stage.clientWidth / 2,
      maxLeft,
    );
    const nextTop = clampScroll(
      box.offsetTop + anchor.fy * imgH - stage.clientHeight / 2,
      maxTop,
    );
    stage.scrollLeft = nextLeft;
    stage.scrollTop = nextTop;
  }, [scale, rotation, commitTick]);

  // #3244：原子 swap 时把旧图的滚动位置归零（新图按自己的比例从顶部起）。
  // 用 swapTick 触发——100% 切图时 scale/rotation 都不变，不能挂在上面的
  // useLayoutEffect([scale, rotation]) 上。
  useLayoutEffect(() => {
    if (!swapScrollResetRef.current) return;
    swapScrollResetRef.current = false;
    const stage = containerRef.current;
    if (!stage) return;
    stage.scrollLeft = 0;
    stage.scrollTop = 0;
    // #3248：swap 可能发生在 scale 已为 1 时（[scale,rotation] effect 不重跑），
    // 这里显式把 content 层复位到 scale(1)，清掉预览期残留的 translate/scale。
    const content = contentRef.current;
    if (content) content.style.transform = "scale(1)";
    // #3271：新图基准布局，平移补偿归零。
    contentOffsetRef.current = { x: 0, y: 0 };
    setContentOffset({ x: 0, y: 0 });
    setScrollSlack(ZERO_SLACK);
  }, [swapTick]);

  const reset = useCallback(() => {
    setScale(1);
    setRotation(0);
    zoomAnchorRef.current = null;
    // #3271：复位后 content 层只保留 scale，平移补偿归零。
    contentOffsetRef.current = { x: 0, y: 0 };
    setContentOffset({ x: 0, y: 0 });
    setScrollSlack(ZERO_SLACK);
    const c = contentRef.current;
    if (c) c.style.transform = "scale(1)";
    const stage = containerRef.current;
    if (stage) {
      stage.scrollLeft = 0;
      stage.scrollTop = 0;
    }
  }, []);

  // 同目录图片列表（design D2）：进入查看器时扫一次，切图复用同一份。
  // 失败/空 → 空数组，切换控件隐藏。
  useEffect(() => {
    let cancelled = false;
    void invoke<{ path: string; name: string; kind: string }[]>(
      "list_media_in_dir",
      { path },
    )
      .then((items) => {
        if (cancelled) return;
        const images = (items ?? [])
          .filter((i) => i.kind === "image")
          .sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { numeric: true }),
          )
          .slice(0, IMAGE_VIEW_DIR_LIMIT)
          .map((i) => i.path);
        setFolderImages(images);
      })
      .catch(() => {
        if (!cancelled) setFolderImages([]);
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  const dirIndex = folderImages.indexOf(path);
  const hasDir = folderImages.length > 1 && dirIndex >= 0;

  const changeThumbSize = useCallback((next: number) => {
    const clamped = Math.min(
      IMAGE_VIEW_THUMB_MAX,
      Math.max(IMAGE_VIEW_THUMB_MIN, Math.round(next)),
    );
    setThumbSize(clamped);
    window.localStorage.setItem(IMAGE_VIEW_THUMB_KEY, String(clamped));
  }, []);

  useEffect(() => {
    if (!thumbsOpen) return;
    const el = thumbItemsRef.current[dirIndex];
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [thumbsOpen, dirIndex]);

  // 网格列数（design D5）：按实测宽度实时计算，尺寸/窗口变化不陈旧。
  useEffect(() => {
    if (!thumbsOpen) return;
    const grid = thumbGridRef.current;
    if (!grid) return;
    const measure = (): void => {
      const cols = Math.max(
        1,
        Math.floor((grid.clientWidth + 8) / (thumbSize + 8)),
      );
      setThumbCols((prev) => (prev === cols ? prev : cols));
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [thumbsOpen, thumbSize]);

  // 抽屉外点关闭（design D2）：捕获阶段判断目标是否在抽屉内或「缩略图」开关上；
  // 关闭后焦点回查看器，键盘立即可用。全屏内同一逻辑（背景即抽屉外）。
  useEffect(() => {
    if (!thumbsOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (!target) return;
      if (target.closest('[data-testid="image-thumb-drawer"]')) return;
      if (target.closest('[data-testid="image-view-thumbs"]')) return;
      setThumbsOpen(false);
      containerRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [thumbsOpen]);

  // 切图（design D3）：重置缩放/旋转/滚动，取消在途手势与滚轮 rAF，
  // 清预览 transform；新图 onLoad 后按 960 基准重测。独立页签同步 path/title。
  const switchTo = useCallback(
    (nextPath: string) => {
      if (nextPath === path) return;
      if (gestureRafRef.current !== null) {
        cancelAnimationFrame(gestureRafRef.current);
        gestureRafRef.current = null;
      }
      if (wheelRafRef.current !== null) {
        cancelAnimationFrame(wheelRafRef.current);
        wheelRafRef.current = null;
      }
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
        wheelCommitTimerRef.current = null;
      }
      wheelPendingDeltaRef.current = 0;
      wheelSessionRef.current = null;
      gestureActiveRef.current = false;
      gesturePendingScaleRef.current = 1;
      gestureTargetRef.current = null;
      gestureCommitTargetRef.current = null;
      gestureGeoRef.current = null;
      gestureCleanupRef.current = true;
      const content = contentRef.current;
      if (content) {
        // #3248：清预览期写在 content 层的 transform，恢复为当前 scale。
        content.style.transform = `scale(${scaleRef.current})`;
      }
      zoomAnchorRef.current = null;
      // #3271：切图即换基准布局，平移补偿归零。
      contentOffsetRef.current = { x: 0, y: 0 };
      setContentOffset({ x: 0, y: 0 });
      setScrollSlack(ZERO_SLACK);
      // #3244：缩放/旋转/滚动/加载态的复位全部延迟到原子 swap（[path] epoch
      // effect 内），切换瞬间保持旧画面与旧尺寸不动；这里只取消在途手势/滚轮
      // 并清预览 transform。
      if (tabId) {
        const st = useStore.getState();
        st.setTabPath(tabId, nextPath);
        st.setTabTitle(tabId, nextPath.split("/").pop() || nextPath);
      }
      // #3213：switch-frame 采样链已移到 [path] epoch effect（见该处说明）。
      // #3269：switch 时间线事件也移到 epoch effect（与 switchStartRef 同帧）。
    },
    [path, tabId],
  );

  const goPrev = useCallback(() => {
    if (!hasDir) return;
    const i = folderImages.indexOf(path);
    if (i < 0) return;
    switchTo(folderImages[(i - 1 + folderImages.length) % folderImages.length]);
  }, [hasDir, folderImages, path, switchTo]);

  const goNext = useCallback(() => {
    if (!hasDir) return;
    const i = folderImages.indexOf(path);
    if (i < 0) return;
    switchTo(folderImages[(i + 1) % folderImages.length]);
  }, [hasDir, folderImages, path, switchTo]);

  const zoomIn = useCallback(
    () => applyScale(scaleRef.current * IMAGE_VIEW_WHEEL_STEP),
    [applyScale],
  );
  const zoomOut = useCallback(
    () => applyScale(scaleRef.current / IMAGE_VIEW_WHEEL_STEP),
    [applyScale],
  );

  // ⌘/Ctrl+±/0（App 层 preview-scale 事件通道，design D3）。
  // 分屏隔离（1.8 / D8）：事件带 paneId 时只由该窗格的图片查看器消费。
  useEffect(() => {
    const onScale = (e: Event) => {
      const detail = (e as CustomEvent<number>).detail as
        number | { delta?: number; paneId?: string };
      const delta = typeof detail === "number" ? detail : detail?.delta;
      const paneId = typeof detail === "number" ? undefined : detail?.paneId;
      const host = viewerRef.current?.closest("[data-pane-id]");
      if (paneId !== undefined && host?.getAttribute("data-pane-id") !== paneId)
        return;
      if (delta === undefined) return;
      if (delta === 0) reset();
      else if (delta > 0) zoomIn();
      else zoomOut();
    };
    window.addEventListener("preview-scale", onScale);
    return () => window.removeEventListener("preview-scale", onScale);
  }, [zoomIn, zoomOut, reset]);

  // 提交捏合结果：只提交状态。清 transform 与滚动补偿都在 useLayoutEffect
  // （绘制前）完成，避免「旧布局 + 已清 transform」的中间帧（#2129）。
  const commitGesture = useCallback((): void => {
    if (!gestureActiveRef.current) return;
    gestureActiveRef.current = false;
    gestureCleanupRef.current = true;
    if (gestureRafRef.current !== null) {
      cancelAnimationFrame(gestureRafRef.current);
      gestureRafRef.current = null;
    }
    const nextScale = clampViewerScale(gesturePendingScaleRef.current);
    gesturePendingScaleRef.current = 1;
    // #3277：gesturechange 可能在上一次 rAF 之后才到（rAF 已被上面的
    // cancelAnimationFrame 取消，不会再算），此时 gestureTargetRef 仍是**旧倍率**
    // 的目标，而 setScale 用更新的 nextScale → 提交布局与倍率错配，指针锚点跳位
    // （真机 pinch-commit scale=2.0397 但滚动用的是 2.1623 的目标，X 漂 ~66px）。
    // 有几何时按最终倍率重算，保证「提交倍率 ↔ 提交目标」同源于一次计算。
    const geo = gestureGeoRef.current;
    const target = geo
      ? computePinchTarget(
          nextScale,
          geo.baseW,
          geo.baseH,
          geo.rotation,
          geo.contentW,
          geo.contentH,
          geo.clientW,
          geo.clientH,
          geo.layoutLeft,
          geo.layoutTop,
          geo.scrollLeftAtStart,
          geo.scrollTopAtStart,
          geo.fx,
          geo.fy,
          geo.imgW,
          geo.ax,
          geo.ay,
        )
      : gestureTargetRef.current;
    gestureTargetRef.current = target;
    gestureCommitTargetRef.current = target;
    commitSourceRef.current = "pinch";
    gestureGeoRef.current = null;
    setScrollSlack(target ? target.slack : ZERO_SLACK);
    setCommitTick((n) => n + 1);
    setScale(nextScale);
    beginZoomProbe(nextScale);
  }, [beginZoomProbe]);

  // #3199：滚轮停顿提交。把会话累积的目标倍率/目标几何一次性落到 React
  // 状态，复用 useLayoutEffect 的 gestureCleanupRef / gestureCommitTargetRef
  // 在同一绘制前帧清 transform + 补滚动（与捏合提交同路径，无中间帧）。
  const commitWheel = useCallback((): void => {
    if (wheelCommitTimerRef.current !== null) {
      window.clearTimeout(wheelCommitTimerRef.current);
      wheelCommitTimerRef.current = null;
    }
    const session = wheelSessionRef.current;
    wheelSessionRef.current = null;
    if (!session) return;
    if (!session.target || session.targetScale === scaleRef.current) {
      // 无变化：只清 content 层预览 transform，不 setScale（布局 effect 不跑）。
      const content = contentRef.current;
      if (content) {
        content.style.transform = `translate(${contentOffsetRef.current.x}px, ${contentOffsetRef.current.y}px) scale(${scaleRef.current})`;
      }
      return;
    }
    gestureCommitTargetRef.current = session.target;
    commitSourceRef.current = "wheel";
    gestureCleanupRef.current = true;
    setScrollSlack(session.target.slack);
    setCommitTick((n) => n + 1);
    setScale(session.targetScale);
    beginZoomProbe(session.targetScale);
  }, [beginZoomProbe]);

  // Ctrl/⌘+滚轮缩放；普通滚轮不拦截（滚动）。手势只作用于本页签容器。
  // 依赖含 fullscreen：pane↔fullscreen 经 createPortal 重挂子树后 effect 必须重跑，
  // 否则 wheel 监听仍绑已卸载的旧容器、gesture 的 isInside 捕获旧 el（contains 为 false），
  // 全屏内缩放全部失灵（#2162；与 #2153 的 ResizeObserver 同源）。
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const isInside = (target: EventTarget | null): boolean => {
      const node = target instanceof Element ? target : null;
      return !!node && el.contains(node);
    };
    const onWheel = (event: WheelEvent): void => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      // #3248：阻断冒泡——避免 ctrl+滚轮缩放到 document/其他部件（如 excalidraw）。
      event.stopPropagation();
      // #3287：捏合双派发去重（见 GESTURE_WHEEL_DEDUP_MS）。
      if (
        gestureActiveRef.current ||
        performance.now() < gestureWheelDedupUntilRef.current
      ) {
        return;
      }
      // deltaMode 归一：1=行（×16）、2=页（×400）、0=像素。符号保留，
      // deltaY<0 为放大。累积到同帧一次性映射，避免逐事件连乘 runaway。
      const raw = event.deltaY;
      const normalized =
        event.deltaMode === 1
          ? raw * 16
          : event.deltaMode === 2
            ? raw * 400
            : raw;
      const stage = containerRef.current;
      const box = wrapperRef.current;
      const content = contentRef.current;
      if (!stage || !box || !content) return;
      let session = wheelSessionRef.current;
      if (!session) {
        // 会话几何与 onGestureStart 同构。#3215：锚点由视口中心改为事件
        // 光标位置——真机探针显示「晃动/漂移」来自中心锚定（滚轮会话期间
        // 光标未动，画面却绕视口中心收缩）。真实滚轮/触控板事件必带坐标；
        // 合成事件（e2e wheelBurst 等）clientX/clientY 为 0（非 undefined），
        // 视为缺失 → 回退视口中心，避免锚到左上角负偏移。
        const contentW = stage.clientWidth - 32;
        const contentH = stage.clientHeight - 32;
        const stageRect = stage.getBoundingClientRect();
        const cx =
          typeof event.clientX === "number" &&
          !(event.clientX === 0 && event.clientY === 0)
            ? event.clientX
            : stageRect.left + stage.clientWidth / 2;
        const cy =
          typeof event.clientY === "number" &&
          !(event.clientX === 0 && event.clientY === 0)
            ? event.clientY
            : stageRect.top + stage.clientHeight / 2;
        const ax = cx - stageRect.left - 16;
        const ay = cy - stageRect.top - 16;
        // #3278：fx/fy 改取「内容层视觉矩形」的比例——旧式
        // (scroll+ax−offsetLeft−offset)/sizer.offsetWidth 用的是 round(base×scale)
        // 的 sizer 宽，与实际视觉宽 base×scale 差 ≤0.5px，放大到 4× 后会变成
        // 提交瞬间 ~3px 的锚点漂移；getBoundingClientRect 已含 translate/scale。
        const cr = content.getBoundingClientRect();
        // #3290：fx/fy 夹到 [0,1]——指针落在 padding 空白（图外）时按最近边缘锚定，
        // 避免锚点自由模型把图拉出视口外。
        const fx =
          cr.width > 0
            ? Math.min(1, Math.max(0, (cx - cr.left) / cr.width))
            : 0.5;
        const fy =
          cr.height > 0
            ? Math.min(1, Math.max(0, (cy - cr.top) / cr.height))
            : 0.5;
        session = {
          geo: {
            baseW: baseWidth,
            baseH: baseHeight,
            rotation: rotationRef.current,
            contentW,
            contentH,
            clientW: stage.clientWidth,
            clientH: stage.clientHeight,
            layoutLeft: box.offsetLeft,
            layoutTop: box.offsetTop,
            scrollLeftAtStart: stage.scrollLeft,
            scrollTopAtStart: stage.scrollTop,
            fx,
            fy,
            imgW: box.offsetWidth,
            imgH: box.offsetHeight,
            ax,
            ay,
          },
          baseScale: scaleRef.current,
          totalDelta: 0,
          lastAppliedDelta: 0,
          targetScale: scaleRef.current,
          target: null,
          events: 0,
          lastPointer: { cx, cy },
          startPerf: performance.now(),
        };
        wheelSessionRef.current = session;
        appendZoomLog({
          ev: "wheel-start",
          path,
          scale: scaleRef.current,
          // #3215：首帧原始事件参数，供真机/合成事件对比标定。
          firstDelta: {
            dy: event.deltaY,
            mode: event.deltaMode,
            cx: event.clientX,
            cy: event.clientY,
          },
          // #3269：指针/DPR/容器与内容矩形——「左右晃/上下漂移」需对照光标与
          // 布局盒的相对关系，单看 transform 无法区分是锚点错还是重排抖。
          pointer: { cx, cy },
          dpr: window.devicePixelRatio,
          stageRect: rectPlain(stageRect),
          contentRect: rectPlain(content.getBoundingClientRect()),
          geo: {
            imgW: session.geo.imgW,
            imgH: session.geo.imgH,
            layoutLeft: session.geo.layoutLeft,
            layoutTop: session.geo.layoutTop,
            scrollLeftAtStart: session.geo.scrollLeftAtStart,
            scrollTopAtStart: session.geo.scrollTopAtStart,
            ax: session.geo.ax,
            ay: session.geo.ay,
            fx: session.geo.fx,
            fy: session.geo.fy,
            contentOffset: {
              x: Math.round(contentOffsetRef.current.x),
              y: Math.round(contentOffsetRef.current.y),
            },
          },
          ox: Math.round(contentOffsetRef.current.x),
          oy: Math.round(contentOffsetRef.current.y),
        });
      }
      session.totalDelta += normalized;
      session.events += 1;
      session.lastPointer = { cx: event.clientX, cy: event.clientY };
      if (wheelRafRef.current === null) {
        wheelRafRef.current = requestAnimationFrame(() => {
          wheelRafRef.current = null;
          const s = wheelSessionRef.current;
          if (!s) return;
          const deltaSince = s.totalDelta - s.lastAppliedDelta;
          s.lastAppliedDelta = s.totalDelta;
          const raw2 = Math.exp(-deltaSince * WHEEL_DELTA_TO_FACTOR);
          const factor = Math.min(
            WHEEL_FRAME_MAX_FACTOR,
            Math.max(WHEEL_FRAME_MIN_FACTOR, raw2),
          );
          s.targetScale = clampViewerScale(s.targetScale * factor);
          const geo = s.geo;
          const target = computePinchTarget(
            s.targetScale,
            geo.baseW,
            geo.baseH,
            geo.rotation,
            geo.contentW,
            geo.contentH,
            geo.clientW,
            geo.clientH,
            geo.layoutLeft,
            geo.layoutTop,
            geo.scrollLeftAtStart,
            geo.scrollTopAtStart,
            geo.fx,
            geo.fy,
            geo.imgW,
            geo.ax,
            geo.ay,
          );
          s.target = target;
          // #3248：content 层 transform-origin 0 0，缩放用绝对 targetScale；
          // 平移只补 padding 16（content 在 sizer 内 (0,0)，sizer 内容坐标含 16）。
          // #3271：预览 transform 以「目标视觉 left = left − scrollLeft」为基准
          // （target.tx 已按 fits 锚定的 left 与当前 layoutLeft 折算）；会话的
          // fx 已扣过当前 contentOffset，故这里不能再叠加 ox/oy（会双计 → 预览
          // 偏移 2×ox、提交时再弹回）。
          const dx = target.tx - 16;
          const dy = target.ty - 16;
          if (content) {
            content.style.transform = `translate(${dx}px, ${dy}px) scale(${s.targetScale})`;
          }
          const now = performance.now();
          if (now - lastWheelFrameAtRef.current >= 40) {
            lastWheelFrameAtRef.current = now;
            appendZoomLog({
              ev: "wheel-frame",
              targetScale: s.targetScale,
              r: target.r,
              fx: geo.fx,
              fy: geo.fy,
              ax: geo.ax,
              ay: geo.ay,
              baseW: geo.baseW,
              baseH: geo.baseH,
              tx: dx,
              ty: dy,
              ox: Math.round(contentOffsetRef.current.x),
              oy: Math.round(contentOffsetRef.current.y),
              transform: content?.style.transform ?? "",
              // #3269：提交前目标几何 + 强制布局读后的 content 实测矩形 + 时序。
              target: {
                left: target.left,
                top: target.top,
                scrollLeft: target.scrollLeft,
                scrollTop: target.scrollTop,
              },
              // 强制布局读（getBoundingClientRect）——仅 DEV 探针，接受这次 reflow。
              contentRect: content ? rectPlain(content.getBoundingClientRect()) : null,
              tRel: Math.round(now - s.startPerf),
              events: s.events,
              lastPointer: s.lastPointer,
              totalDelta: Math.round(s.totalDelta),
            });
          }
        });
      }
      // 停顿即提交：每次滚轮事件重置定时器。
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
      }
      wheelCommitTimerRef.current = window.setTimeout(
        commitWheel,
        WHEEL_SETTLE_MS,
      );
    };
    const onGestureStart = (event: Event): void => {
      if (!isInside(event.target)) return;
      event.preventDefault();
      // #3248：阻断冒泡——Excalidraw 在 document 冒泡阶段监听 gesture* 且不检查
      // target，不 stopPropagation 会让捏合左图时连带缩放右 excalidraw 画布。
      event.stopPropagation();
      gestureWheelDedupUntilRef.current =
        performance.now() + GESTURE_WHEEL_DEDUP_MS;
      // #3287：进入捏合时若还有未提交的滚轮会话，它多半就是本次捏合同步派发的
      // ctrl+wheel（#2085）——丢弃（清预览 transform 回已提交态），不再 commitWheel：
      // ① 同一次捏合会被 wheel 再缩一档；② commitWheel 是 setState 异步落地，此处
      // 捕获的 scale/scroll 仍是提交前旧值 → 捏合目标与提交倍率错配。
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
        wheelCommitTimerRef.current = null;
      }
      if (wheelRafRef.current !== null) {
        cancelAnimationFrame(wheelRafRef.current);
        wheelRafRef.current = null;
      }
      wheelPendingDeltaRef.current = 0;
      if (wheelSessionRef.current) {
        wheelSessionRef.current = null;
        const c = contentRef.current;
        if (c) {
          c.style.transform = `translate(${contentOffsetRef.current.x}px, ${contentOffsetRef.current.y}px) scale(${scaleRef.current})`;
        }
      }
      const stage = containerRef.current;
      const box = wrapperRef.current;
      gestureStartScaleRef.current = scaleRef.current;
      gestureStartPerfRef.current = performance.now();
      gestureActiveRef.current = true;
      gesturePendingScaleRef.current = scaleRef.current;
      if (stage && box && box.offsetWidth > 0 && box.offsetHeight > 0) {
        const contentW = stage.clientWidth - 32;
        const contentH = stage.clientHeight - 32;
        const stageRect = stage.getBoundingClientRect();
        const midX =
          (event as unknown as { clientX?: number }).clientX ??
          stageRect.left + stage.clientWidth / 2;
        const midY =
          (event as unknown as { clientY?: number }).clientY ??
          stageRect.top + stage.clientHeight / 2;
        const ax = midX - stageRect.left - 16;
        const ay = midY - stageRect.top - 16;
        // #3278：同滚轮会话——取内容层视觉矩形比例（见 onWheel 说明）。
        const content = contentRef.current;
        const cr = content
          ? content.getBoundingClientRect()
          : { left: 0, top: 0, width: 0, height: 0 };
        gestureGeoRef.current = {
          baseW: baseWidth,
          baseH: baseHeight,
          rotation: rotationRef.current,
          contentW,
          contentH,
          clientW: stage.clientWidth,
          clientH: stage.clientHeight,
          layoutLeft: box.offsetLeft,
          layoutTop: box.offsetTop,
          scrollLeftAtStart: stage.scrollLeft,
          scrollTopAtStart: stage.scrollTop,
          // #3290：同滚轮，夹到 [0,1]（图外空白按最近边缘锚定）。
          fx:
            cr.width > 0
              ? Math.min(1, Math.max(0, (midX - cr.left) / cr.width))
              : 0.5,
          fy:
            cr.height > 0
              ? Math.min(1, Math.max(0, (midY - cr.top) / cr.height))
              : 0.5,
          imgW: box.offsetWidth,
          imgH: box.offsetHeight,
          ax,
          ay,
        };
      } else {
        gestureGeoRef.current = null;
      }
      appendZoomLog({
        ev: "pinch-start",
        path,
        scale: scaleRef.current,
        geo: gestureGeoRef.current
          ? {
              imgW: gestureGeoRef.current.imgW,
              imgH: gestureGeoRef.current.imgH,
              layoutLeft: gestureGeoRef.current.layoutLeft,
              layoutTop: gestureGeoRef.current.layoutTop,
              scrollLeftAtStart: gestureGeoRef.current.scrollLeftAtStart,
              scrollTopAtStart: gestureGeoRef.current.scrollTopAtStart,
              ax: gestureGeoRef.current.ax,
              ay: gestureGeoRef.current.ay,
              fx: gestureGeoRef.current.fx,
              fy: gestureGeoRef.current.fy,
              contentOffset: {
                x: Math.round(contentOffsetRef.current.x),
                y: Math.round(contentOffsetRef.current.y),
              },
            }
          : null,
        ox: Math.round(contentOffsetRef.current.x),
        oy: Math.round(contentOffsetRef.current.y),
      });
    };
    const onGestureChange = (event: Event): void => {
      if (!isInside(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      gestureWheelDedupUntilRef.current =
        performance.now() + GESTURE_WHEEL_DEDUP_MS;
      const s = (event as unknown as { scale?: number }).scale;
      if (!s) return;
      const next = clampViewerScale(gestureStartScaleRef.current * s);
      gesturePendingScaleRef.current = next;
      if (gestureRafRef.current !== null) return;
      gestureRafRef.current = requestAnimationFrame(() => {
        gestureRafRef.current = null;
        const content = contentRef.current;
        const geo = gestureGeoRef.current;
        if (!content || !geo) return;
        const target = computePinchTarget(
          gesturePendingScaleRef.current,
          geo.baseW,
          geo.baseH,
          geo.rotation,
          geo.contentW,
          geo.contentH,
          geo.clientW,
          geo.clientH,
          geo.layoutLeft,
          geo.layoutTop,
          geo.scrollLeftAtStart,
          geo.scrollTopAtStart,
          geo.fx,
          geo.fy,
          geo.imgW,
          geo.ax,
          geo.ay,
        );
        gestureTargetRef.current = target;
        // #3248：content 层 transform-origin 0 0，缩放用绝对倍率；平移只补 padding 16。
        // #3271：同滚轮——预览基准已是目标视觉 left，不叠加 contentOffset
        // （fx 已扣过偏移；再叠加会双计并在提交时弹回）。
        const dx = target.tx - 16;
        const dy = target.ty - 16;
        content.style.transform = `translate(${dx}px, ${dy}px) scale(${gesturePendingScaleRef.current})`;
        const now = performance.now();
        if (now - lastWheelFrameAtRef.current >= 40) {
          lastWheelFrameAtRef.current = now;
          appendZoomLog({
            ev: "pinch-frame",
            targetScale: gesturePendingScaleRef.current,
            r: target.r,
            fx: geo.fx,
            fy: geo.fy,
            ax: geo.ax,
            ay: geo.ay,
            baseW: geo.baseW,
            baseH: geo.baseH,
            tx: dx,
            ty: dy,
            ox: Math.round(contentOffsetRef.current.x),
            oy: Math.round(contentOffsetRef.current.y),
            transform: content.style.transform,
            // #3269：与 wheel-frame 对齐——目标几何 + 强制布局读 + 时序。
            target: {
              left: target.left,
              top: target.top,
              scrollLeft: target.scrollLeft,
              scrollTop: target.scrollTop,
            },
            contentRect: rectPlain(content.getBoundingClientRect()),
            tRel: Math.round(now - gestureStartPerfRef.current),
          });
        }
      });
    };
    const onGestureEnd = (event: Event): void => {
      if (!isInside(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      gestureWheelDedupUntilRef.current =
        performance.now() + GESTURE_WHEEL_DEDUP_MS;
      commitGesture();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    document.addEventListener("gesturestart", onGestureStart, true);
    document.addEventListener("gesturechange", onGestureChange, true);
    document.addEventListener("gestureend", onGestureEnd, true);
    return () => {
      el.removeEventListener("wheel", onWheel);
      document.removeEventListener("gesturestart", onGestureStart, true);
      document.removeEventListener("gesturechange", onGestureChange, true);
      document.removeEventListener("gestureend", onGestureEnd, true);
      if (gestureRafRef.current !== null) {
        cancelAnimationFrame(gestureRafRef.current);
        gestureRafRef.current = null;
      }
      if (wheelRafRef.current !== null) {
        cancelAnimationFrame(wheelRafRef.current);
        wheelRafRef.current = null;
      }
      wheelPendingDeltaRef.current = 0;
      // 重挂（如 fullscreen 切换）前落盘未提交的滚轮缩放，避免丢失。
      commitWheel();
    };
  }, [
    applyScale,
    commitGesture,
    commitWheel,
    baseWidth,
    baseHeight,
    fullscreen,
  ]);

  const rotateBy = useCallback((delta: number) => {
    setRotation((prev) => (((prev + delta) % 360) + 360) % 360);
  }, []);

  // 键盘（design D4）：窗口级捕获（无需先点图片）+ 容器 onKeyDown 双通道。
  // 仅「本格活动页签是本查看器」或全屏时响应；输入态 / 修饰键 / 对话框内不拦截。
  const isActivePane = useCallback((): boolean => {
    const st = useStore.getState();
    if (fullscreen) return true;
    if (!tabId) return false;
    const leaf = leafOfTab(st.paneRoot, tabId);
    return !!leaf && leaf.id === st.focusedPaneId && leaf.activeTabId === tabId;
  }, [fullscreen, tabId]);

  const panBy = useCallback((dy: number) => {
    const el = containerRef.current;
    if (!el) return;
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    el.scrollTop = clampScroll(el.scrollTop + dy, maxTop);
  }, []);

  const handleViewerKey = useCallback(
    (e: KeyboardEvent): boolean => {
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      if (e.key === "Escape") {
        if (thumbsOpen) {
          setThumbsOpen(false);
          containerRef.current?.focus({ preventScroll: true });
          return true;
        }
        if (fullscreen) {
          onExit?.();
          return true;
        }
        return false;
      }
      if (e.key === "t" || e.key === "T") {
        if (!hasDir) return false;
        setThumbsOpen((v) => !v);
        return true;
      }
      if (e.key === "ArrowLeft") {
        goPrev();
        return true;
      }
      if (e.key === "ArrowRight") {
        goNext();
        return true;
      }
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        if (thumbsOpen) {
          if (!hasDir) return false;
          const i = folderImages.indexOf(path);
          if (i < 0) return false;
          const delta = e.key === "ArrowDown" ? thumbCols : -thumbCols;
          const next = Math.min(
            folderImages.length - 1,
            Math.max(0, i + delta),
          );
          switchTo(folderImages[next]);
          return true;
        }
        const step = e.shiftKey ? IMAGE_VIEW_PAN_STEP * 3 : IMAGE_VIEW_PAN_STEP;
        panBy(e.key === "ArrowDown" ? step : -step);
        return true;
      }
      return false;
    },
    [
      thumbsOpen,
      fullscreen,
      hasDir,
      goPrev,
      goNext,
      panBy,
      onExit,
      thumbCols,
      folderImages,
      path,
      switchTo,
    ],
  );

  // 窗口级捕获：仅活动图片页签（或全屏）时拦截；输入态 / 修饰键 / 对话框内放行。
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isActivePane()) return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (
        el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.isContentEditable ||
          el.closest('[role="dialog"]'))
      ) {
        return;
      }
      if (handleViewerKey(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isActivePane, handleViewerKey]);

  // 容器聚焦态的既有 onKeyDown（点击图片后焦点在容器内）：与窗口级同语义。
  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (handleViewerKey(e.nativeEvent)) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    [handleViewerKey],
  );

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = containerRef.current;
    if (!el) return;
    const overflowX = el.scrollWidth > el.clientWidth;
    const overflowY = el.scrollHeight > el.clientHeight;
    if (!overflowX && !overflowY) return;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startLeft: el.scrollLeft,
      startTop: el.scrollTop,
      active: false,
      targetLeft: el.scrollLeft,
      targetTop: el.scrollTop,
    };
    appendDragLog({
      ev: "drag-down",
      cx: e.clientX,
      cy: e.clientY,
      pid: e.pointerId,
      ptype: e.pointerType,
      buttons: e.buttons,
      scroll: [Math.round(el.scrollLeft), Math.round(el.scrollTop)],
      max: [
        Math.max(0, el.scrollWidth - el.clientWidth),
        Math.max(0, el.scrollHeight - el.clientHeight),
      ],
    });
  }, []);

  // #3290：拖动期间锁住滚动——真机拖拽移出窗口后 pointerup 读到 scrollTop=545
  // 而最后一次写值 630（差 85.8px，见 /tmp/biaoyue-drag.log）：有本应用之外的
  // 滚动改动（原生滚动/自动滚动）在事件之间改 scroll，与指针目标互相打架 → "画面
  // 哆嗦"。判到外部改动即写回指针目标并记 scroll-drift 探针（下轮可定根因）。
  useEffect(() => {
    if (!dragging) return;
    const el = containerRef.current;
    if (!el) return;
    const onScroll = (): void => {
      const drag = dragRef.current;
      if (!drag || !drag.active) return;
      const dl = el.scrollLeft - drag.targetLeft;
      const dt = el.scrollTop - drag.targetTop;
      if (Math.abs(dl) <= 1 && Math.abs(dt) <= 1) return;
      appendDragLog({
        ev: "scroll-drift",
        got: [el.scrollLeft, el.scrollTop],
        want: [
          Math.round(drag.targetLeft * 100) / 100,
          Math.round(drag.targetTop * 100) / 100,
        ],
        max: [
          Math.max(0, el.scrollWidth - el.clientWidth),
          Math.max(0, el.scrollHeight - el.clientHeight),
        ],
      });
      el.scrollLeft = drag.targetLeft;
      el.scrollTop = drag.targetTop;
    };
    el.addEventListener("scroll", onScroll);
    return () => el.removeEventListener("scroll", onScroll);
  }, [dragging]);

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const el = containerRef.current;
    if (!drag || !el || e.pointerId !== drag.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.active) {
      if (
        Math.abs(dx) < IMAGE_VIEW_DRAG_THRESHOLD &&
        Math.abs(dy) < IMAGE_VIEW_DRAG_THRESHOLD
      ) {
        return;
      }
      drag.active = true;
      el.setPointerCapture(e.pointerId);
      setDragging(true);
    }
    const maxLeft = Math.max(0, el.scrollWidth - el.clientWidth);
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    drag.targetLeft = clampScroll(drag.startLeft - dx, maxLeft);
    drag.targetTop = clampScroll(drag.startTop - dy, maxTop);
    el.scrollLeft = drag.targetLeft;
    el.scrollTop = drag.targetTop;
    appendDragLog({
      ev: "drag-move",
      cx: e.clientX,
      cy: e.clientY,
      pid: e.pointerId,
      buttons: e.buttons,
      scroll: [el.scrollLeft, el.scrollTop],
      max: [maxLeft, maxTop],
    });
  }, []);

  const endDrag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    dragRef.current = null;
    const el = containerRef.current;
    appendDragLog({
      ev: "drag-end",
      cx: e.clientX,
      cy: e.clientY,
      pid: e.pointerId,
      active: drag.active,
      scroll: el
        ? [Math.round(el.scrollLeft), Math.round(el.scrollTop)]
        : null,
      // #3290：补记目标与滚动区尺寸——判「pointerup 偏 85px」是外部改 scroll 还是
      // 滚动区高度变化（scrollHeight 缩水会让浏览器把 scrollTop 夹到新 max）。
      want: [
        Math.round(drag.targetLeft * 100) / 100,
        Math.round(drag.targetTop * 100) / 100,
      ],
      scrollSize: el ? [el.scrollWidth, el.scrollHeight] : null,
      clientSize: el ? [el.clientWidth, el.clientHeight] : null,
    });
    if (el && drag.active) {
      const sample = (phase: string): void => {
        const cur = containerRef.current;
        if (!cur) return;
        appendDragLog({
          ev: "drag-end-late",
          phase,
          scroll: [Math.round(cur.scrollLeft), Math.round(cur.scrollTop)],
          scrollSize: [cur.scrollWidth, cur.scrollHeight],
        });
      };
      requestAnimationFrame(() => {
        sample("+1raf");
        window.setTimeout(() => sample("+120ms"), 120);
      });
    }
    if (el && drag.active && el.hasPointerCapture(e.pointerId)) {
      el.releasePointerCapture(e.pointerId);
    }
    if (drag.active) setDragging(false);
  }, []);

  // #3192：WKWebView 对缓存响应可能先于 React 挂 handler 触发 load；统一在此收敛，
  // onLoad 与「已 complete」的补检查共用同一逻辑。
  const markFullLoaded = useCallback(
    (img: HTMLImageElement) => {
      if (typeof img.decode === "function") {
        void img.decode().catch(() => {});
      }
      fullLoadedKeyRef.current = `${path}#${fullNonce}`;
      const dims =
        img.naturalWidth > 0 && img.naturalHeight > 0
          ? { width: img.naturalWidth, height: img.naturalHeight }
          : null;
      // #3244：原图 img 按 path 重挂，其 load 可能早于预览 swap 完成——此时旧预览
      // 仍在显示，绝不能把 naturalSize 改成新图比例（旧预览会被拉成窄竖条）。
      // 只有本次切图的 swap 已完成才更新。
      if (dims && isSwappedForCurrentEpoch(path)) {
        setNaturalSize(dims);
      }
    setFullReady(true);
    setLoadedSrc(img.currentSrc);
    setImgLoading(false);
    appendSwitchLog({
      ev: "full-load",
      ms: Math.round(performance.now() - switchStartRef.current),
      nw: img.naturalWidth,
      nh: img.naturalHeight,
    });
    // #3244：预览确定不可用时，原图 load 触发原子 swap（预览仍在后台预取时
    // tryFullFallbackSwap 早退，不会提前撤下旧预览）。
    if (!isSwappedForCurrentEpoch(path)) {
      tryFullFallbackSwap();
    } else if (!previewSrcRef.current) {
      // #3271：原图层显示（无预览）切图后新原图已 load → 新画面就绪，按绘制宽限
      // 撤下。预览层为目标时原图 load 不撤（新预览仍在加载，交接层需撑住）。
      scheduleOutgoingClear("full-load");
    }
  },
    [
      path,
      fullNonce,
      isSwappedForCurrentEpoch,
      tryFullFallbackSwap,
      scheduleOutgoingClear,
    ],
  );

  const onImgLoad = useCallback(
    (e: React.SyntheticEvent<HTMLImageElement>) => {
      markFullLoaded(e.currentTarget);
    },
    [markFullLoaded],
  );

  const onImgError = useCallback(() => {
    // #3192：首次失败重建元素重取一次；仍失败才置终态（每路径仅一次）。
    if (!fullRetriedRef.current) {
      fullRetriedRef.current = true;
      appendSwitchLog({
        ev: "full-error",
        ms: Math.round(performance.now() - switchStartRef.current),
        retry: true,
      });
      setFullFailed(false);
      setImgLoading(true);
      setFullNonce((n) => n + 1);
      return;
    }
    setFullFailed(true);
    setImgLoading(false);
    appendSwitchLog({
      ev: "full-error",
      ms: Math.round(performance.now() - switchStartRef.current),
    });
    // #3271：终态失败 → 立即撤下交接层（取消未完成的绘制宽限句柄，避免旧帧
    // 永久停留挡错误块）。
    if (outgoingRafRef.current !== null) {
      cancelAnimationFrame(outgoingRafRef.current);
      outgoingRafRef.current = null;
    }
    if (outgoingGraceRef.current !== null) {
      window.clearTimeout(outgoingGraceRef.current);
      outgoingGraceRef.current = null;
    }
    outgoingClearTargetRef.current = null;
    clearOutgoing("full-error");
    // #3244：预览不可用 + 原图终态失败 → 撤下保留的旧预览/旧尺寸，交回既有
    // 错误块（fullFailed && !previewVisible）；预览可见时维持既有行为。
    if (
      previewUnavailablePathRef.current === path &&
      !isSwappedForCurrentEpoch(path)
    ) {
      setPreviewSrc(null);
      setPreviewReady(false);
      setPreviewResolved(true);
      setNaturalSize(null);
    }
  }, [path, isSwappedForCurrentEpoch, clearOutgoing]);

  const runPreviewAction = useCallback((action: string, path: string) => {
    const name = path.split("/").pop() || "image.png";
    switch (action) {
      case "openFolder":
        revealInFinder(path);
        return true;
      case "saveAs":
        void (async () => {
          try {
            const base64 = await invoke<string>("read_file_base64", { path });
            await invoke("save_binary_as_file", { base64, defaultName: name });
          } catch (err) {
            log.warn("ImagePreview", "另存为失败", err);
          }
        })();
        return true;
      case "copyPath":
        void navigator.clipboard?.writeText(path).catch(() => {});
        return true;
      case "closePreview": {
        const st = useStore.getState();
        if (st.activeTabId) st.closeTab(st.activeTabId);
        return true;
      }
      default:
        return false;
    }
  }, []);

  const contextItems = useMemo<ContextMenuItem[]>(() => {
    const actions = getMenuItems("preview-context");
    return actions.map((item: MenuItem) => ({
      label: item.label,
      icon: item.icon,
      onSelect: () => {
        runPreviewAction(item.action, path);
      },
    }));
  }, [path, runPreviewAction]);

  const toggleFullscreen = useCallback(() => {
    onFullscreenChange?.(!fullscreen);
  }, [fullscreen, onFullscreenChange]);

  // 激活即聚焦（design D1）：切 tab / 进全屏 / 关抽屉后把焦点交给查看器，
  // 键盘立即可用；preventScroll 避免聚焦引发滚动跳动。
  useEffect(() => {
    if (!isActivePane()) return;
    containerRef.current?.focus({ preventScroll: true });
  }, [isActivePane, fullscreen, path]);

  // 应用切回可见：先占位两帧再显示位图（遮黑屏）。
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState !== "visible") return;
      setAppReturning(true);
      const raf = requestAnimationFrame(() => {
        requestAnimationFrame(() => setAppReturning(false));
      });
      return () => cancelAnimationFrame(raf);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const scaleLabel = `${Math.round(scale * 100)}%`;
  const fullSrc = convertFileSrc(path);
  const needFull = !previewResolved || scale > 1.001 || !previewSrc;
  // 常驻隐藏层的图片页签：sessionKey 与「全局活动页签」不等即非活动（仅用于重栅格化）。
  // #3230：比较对象是全局 activeTabId（缺省回落 tabId），不是查看器自有 tabId。
  const active = sessionKey == null || sessionKey === (activeTabId ?? tabId);
  const fullVisible = needFull && fullReady;
  const previewVisible =
    previewReady && !!previewSrc && !(needFull && fullReady);
  // 原图常驻（#3196/#3199/#3203）：解码位图随 keep-alive 层存活，切回页签原图
  // 即时清晰、不再重解码；内存代价 ~140MB/张，页签关闭 → 层卸载即释放。
  // #3196：激活（false→true 或挂载即活动）时对根节点做一帧 blur(0px) 强制
  // 重栅格化。WKWebView 只在新 filter 变化时重画陈旧瓦片，长图/详设切换后
  // 偶发整层空白（先例：callout.ts 裁剪残影、imageCrop.ts）。rAF 清回并卸载取消。
  const wasActiveRef = useRef(false);
  useEffect(() => {
    if (!active) {
      wasActiveRef.current = false;
      return;
    }
    if (wasActiveRef.current) return;
    wasActiveRef.current = true;
    const el = viewerRef.current;
    if (!el) return;
    el.style.filter = "blur(0px)";
    const raf = requestAnimationFrame(() => {
      if (el.isConnected) el.style.filter = "";
    });
    return () => {
      cancelAnimationFrame(raf);
      if (el.isConnected) el.style.filter = "";
    };
  }, [active]);
  // #3211：卸载时停掉 switch-frame 采样链。
  useEffect(
    () => () => {
      if (switchFrameTimerRef.current !== null) {
        window.clearTimeout(switchFrameTimerRef.current);
        switchFrameTimerRef.current = null;
      }
      // #3269：卸载时停掉切换快照采样器与提交后采样定时器。
      if (switchRafRef.current !== null) {
        cancelAnimationFrame(switchRafRef.current);
        switchRafRef.current = null;
      }
      for (const id of switchSettleTimersRef.current) {
        window.clearTimeout(id);
      }
      switchSettleTimersRef.current = [];
      for (const id of probeRafsRef.current) {
        cancelAnimationFrame(id);
      }
      probeRafsRef.current = [];
      // #3248：卸载时清交接层兜底定时器。
      if (outgoingTimerRef.current !== null) {
        window.clearTimeout(outgoingTimerRef.current);
        outgoingTimerRef.current = null;
      }
      // #3271：卸载时清交接层绘制宽限句柄。
      if (outgoingRafRef.current !== null) {
        cancelAnimationFrame(outgoingRafRef.current);
        outgoingRafRef.current = null;
      }
      if (outgoingGraceRef.current !== null) {
        window.clearTimeout(outgoingGraceRef.current);
        outgoingGraceRef.current = null;
      }
      outgoingClearTargetRef.current = null;
      clearOutgoing("unmount");
    },
    [clearOutgoing],
  );
  // #3196：DEV-only 空白异常探针。活动页签每 1s 检查一次：若图片层既无可见
  // 内容（原图/预览/微缩图）、也无占位、也无错误块，或视口中心被层外元素遮盖
  //（#3199：DOM 有内容但被另一层盖住 → 画布空白）→ 判为异常空白，把现场
  // （scale/位图状态/层 z-index/几何）追加到 /tmp/biaoyue-blank.log，供真机
  // 复现取证。连续两次检查都异常才记录（滤掉单帧闪烁），2s 节流，错误全吞。
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    let lastAnomaly = false;
    const id = window.setInterval(() => {
      try {
        if (!active) {
          lastAnomaly = false;
          return;
        }
        const el = viewerRef.current;
        if (!el || !el.isConnected) return;
        const vis = (t: string): boolean => {
          const img = el.querySelector(t) as HTMLImageElement | null;
          if (!img) return false;
          const s = getComputedStyle(img);
          const r = img.getBoundingClientRect();
          return s.visibility !== "hidden" && r.width > 0 && r.height > 0;
        };
        const hasContent =
          vis('[data-testid="image-preview-img"]') ||
          vis('[data-testid="image-preview-lowres"]') ||
          vis('[data-testid="image-preview-tiny"]');
        const hasPlaceholder = !!el.querySelector(
          '[data-testid="image-preview-placeholder"]',
        );
        const hasError = !!el.querySelector(
          '[data-testid="image-preview-error"]',
        );
        // #3199：DOM 有内容不等于画布有内容——被另一层（如 docx 常驻层）整层
        // 遮盖时同样表现为空白。取视口中心最上层元素，若在查看器外即判遮盖。
        const vr = el.getBoundingClientRect();
        const cx = vr.left + vr.width / 2;
        const cy = vr.top + vr.height / 2;
        const topEl = document.elementFromPoint(cx, cy);
        const covered = !!topEl && !el.contains(topEl);
        const anomaly =
          (!hasContent && !hasPlaceholder && !hasError) || covered;
        if (!anomaly || !lastAnomaly) {
          lastAnomaly = anomaly;
          return;
        }
        lastAnomaly = false;
        const now = Date.now();
        if (now - blankProbeLastRef.current < 2000) return;
        blankProbeLastRef.current = now;
        const layer = el.closest(".image-keepalive-layer");
        const scrollEl = document.querySelector(".content-scroll");
        const layerRect = layer ? rectPlain(layer.getBoundingClientRect()) : null;
        const viewerRect = rectPlain(el.getBoundingClientRect());
        const line = JSON.stringify({
          t: now,
          path,
          scale,
          contentWidth,
          baseWidth,
          naturalSize,
          fullReady,
          fullFailed,
          previewReady,
          previewSrc: !!previewSrc,
          tinySrc: !!tinySrc,
          imgLoading,
          layerZ: layer ? getComputedStyle(layer).zIndex : null,
          scrollZ: scrollEl ? getComputedStyle(scrollEl).zIndex : null,
          layerRect,
          viewerRect,
        });
        void (async () => {
          try {
            const existing = await invoke<{ content?: string }>(
              "open_file_direct",
              { path: "/tmp/biaoyue-blank.log" },
            ).catch(() => null);
            const prev = existing?.content ?? "";
            await invoke("save_file", {
              path: "/tmp/biaoyue-blank.log",
              content: `${prev}${line}\n`,
            });
          } catch {
            /* 落盘失败静默：探针绝不影响主流程 */
          }
        })();
      } catch {
        /* 探针异常全吞 */
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [
    active,
    path,
    scale,
    contentWidth,
    baseWidth,
    naturalSize,
    fullReady,
    fullFailed,
    previewReady,
    previewSrc,
    tinySrc,
    imgLoading,
  ]);
  // #3192：load 可能先于 React 挂 handler（缓存响应）——元素已 complete 时补一次收敛。
  // #3199：原图改为活动页签常驻挂载，重新激活（false→true）时重挂需重查 complete。
  // #3244：延迟重置下 fullReady 保留旧值，故同时按 path#fullNonce 判断该元素是否
  // 已处理过（缓存命中时仍能让新原图收敛）。
  useLayoutEffect(() => {
    const img = fullImgRef.current;
    const key = `${path}#${fullNonce}`;
    if (
      img &&
      img.complete &&
      img.naturalWidth > 0 &&
      (!fullReady || fullLoadedKeyRef.current !== key)
    ) {
      markFullLoaded(img);
    }
  }, [active, fullReady, fullNonce, path, markFullLoaded]);
  // #3271：交接层撤下的缓存命中兜底——新预览 <img> 可能已 complete（load 早于
  // React 挂 handler，见 #3192），此时 onLoad 不再来，需在这里按绘制宽限撤层。
  useLayoutEffect(() => {
    if (!outgoingPreview) return;
    const img = previewImgRef.current;
    // #3271：只在本次切图的 swap 完成后撤——交接层现在从切图开始就存在，
    // 旧预览 img 仍 complete，若无门控会在切图瞬间被误撤。
    if (
      img &&
      img.complete &&
      img.naturalWidth > 0 &&
      isSwappedForCurrentEpoch(path)
    ) {
      scheduleOutgoingClear("complete-check");
    }
  }, [
    outgoingPreview,
    previewSrc,
    path,
    isSwappedForCurrentEpoch,
    scheduleOutgoingClear,
  ]);
  useLayoutEffect(() => {
    const img = previewImgRef.current;
    // #3213：缓存命中时 load 可能先于 effect，元素已 complete —— 补检查必须
    // 与 onLoad 同批：先 setNaturalSize 再 setPreviewReady，否则 wrapper
    // 已按旧尺寸显示、预览层才可见（高图塞进旧宽盒 = 窄竖条）。
    // #3244：仅在本次切图的 swap 已完成时才允许（否则旧预览会被拉成新比例）。
    if (
      img &&
      img.complete &&
      img.naturalWidth > 0 &&
      !previewReady &&
      isSwappedForCurrentEpoch(path)
    ) {
      // #3271：缓存命中路径（load 早于 handler）同样按绘制宽限撤下交接层。
      scheduleOutgoingClear("complete-check");
      setNaturalSize({
        width: img.naturalWidth,
        height: img.naturalHeight,
      });
      setPreviewReady(true);
    }
  }, [
    previewReady,
    previewSrc,
    path,
    isSwappedForCurrentEpoch,
    scheduleOutgoingClear,
  ]);

  if (!isTauriEnv()) {
    return (
      <div style={{ padding: 24, textAlign: "center", color: "#666" }}>
        无法预览图片：需在 Tauri 桌面环境中运行
      </div>
    );
  }
  // #3244：切图期间旧预览层仍在显示（previewResolved/previewReady/previewSrc
  // 都保持旧值），所以下面各子句都不会命中 → 无占位、无离场覆盖层。首开
  // （无旧帧）时旧态本就不满足可见条件，占位照常兜底。
  // #3228：appReturning 只在「确实没有任何图片层可见」时才允许占位——图片已可见
  // 时占位作为 flex 兄弟与画面并排，会挤开画面闪一下（切回应用时明显）。
  const nothingVisible =
    !fullVisible && !previewVisible && !tinySrc && !fullFailed;
  const showPlaceholder =
    (appReturning && nothingVisible) ||
    !previewResolved ||
    (!!previewSrc && !previewReady) ||
    (imgLoading && !loadedSrc) ||
    nothingVisible;
  const atMin = scale <= IMAGE_VIEW_MIN_SCALE + 1e-6;
  const atMax = scale >= IMAGE_VIEW_MAX_SCALE - 1e-6;

  const viewer = (
    <div
      ref={viewerRef}
      data-testid="image-preview"
      className={fullscreen ? "image-viewer-fullscreen" : undefined}
      style={{
        height: "100%",
        position: fullscreen ? "fixed" : "relative",
        inset: fullscreen ? 0 : undefined,
        zIndex: fullscreen ? 9999 : undefined,
        background: fullscreen ? "var(--app-surface)" : undefined,
        outline: "none",
      }}
    >
      <div
        ref={containerRef}
        data-testid="image-preview-scroll"
        tabIndex={-1}
        style={{
          height: "100%",
          overflow: "auto",
          padding: 16,
          // #2088：从容器 padding 起手拖拽不再原生选中整图（user-select 抑制拖选）。
          userSelect: "none",
          WebkitUserSelect: "none",
          // design D3：抑制滚轮/触控板在边界的弹性越界回弹。
          overscrollBehavior: "contain",
          // #3278：关掉 WKWebView 原生滚动锚定（同 #1678 的 .cm-scroller / #2722 的
          // .content-scroll）。缩放提交会改 sizer 尺寸 + content 层 transform，锚定
          // 按「锚点元素布局位没动」把 scrollLeft/scrollTop 拉回缩放前的位置——真机
          // 4× 提交后 197ms 读到滚动回到提交前的 (0,198)（画面跳左上角），随后逐帧
          // 回调成过渡漂移。
          overflowAnchor: "none",
          cursor: dragging ? "grabbing" : canPan ? "grab" : "default",
        }}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onGotPointerCapture={(e) =>
          appendDragLog({
            ev: "got-capture",
            cx: e.clientX,
            cy: e.clientY,
            pid: e.pointerId,
          })
        }
        onLostPointerCapture={(e) =>
          appendDragLog({
            ev: "lost-capture",
            cx: e.clientX,
            cy: e.clientY,
            pid: e.pointerId,
          })
        }
        onDoubleClick={reset}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setCtxMenu({ x: e.clientX, y: e.clientY });
        }}
        onClick={(e) => {
          const el = containerRef.current;
          if (el && document.activeElement !== el) el.focus();
          e.stopPropagation();
        }}
      >
        <div
          style={{
            minWidth: "100%",
            minHeight: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            // 内容小于容器时仍居中；大于时 flex 居中会让上/左负溢出不可滚，
            // 故用 margin auto 的等价：width max-content 让内容盒撑开滚动区。
            width: "max-content",
            margin: "0 auto",
            position: "relative",
            // #3290：锚点提交后的滚动余量——padding 扩出滚动区，使指向任意锚点
            // 推出的内容仍可滚动查看（content-box：padding 不占内容盒尺寸）。
            boxSizing: "content-box",
            paddingLeft: scrollSlack.left,
            paddingTop: scrollSlack.top,
            paddingRight: scrollSlack.right,
            paddingBottom: scrollSlack.bottom,
          }}
        >
          {showPlaceholder && (
            <div
              data-testid="image-preview-placeholder"
              style={{
                // #3115：首帧（useLayoutEffect 先测宽）即真实容器宽、不再 1×1；
                // 已知原图尺寸时按比例，未知时用 4:3 中性占位（不再是 960×960 方块）。
                width: Math.max(baseWidth, 1),
                height:
                  baseHeight > 0
                    ? baseHeight
                    : Math.max(160, Math.round(baseWidth * 0.75)),
                background: "var(--app-sunken)",
                borderRadius: "var(--radius-4)",
              }}
            />
          )}
          {fullFailed && !previewVisible && (
            <div
              data-testid="image-preview-error"
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 8,
                padding: "16px 24px",
                background: "var(--app-sunken)",
                borderRadius: "var(--radius-4)",
                color: "var(--app-text-2)",
                fontSize: 13,
              }}
            >
              <span>图片加载失败</span>
              <button
                type="button"
                data-testid="image-preview-retry"
                onClick={() => {
                  fullRetriedRef.current = false;
                  setFullFailed(false);
                  setImgLoading(true);
                  setFullNonce((n) => n + 1);
                }}
                style={{
                  padding: "4px 12px",
                  border: "1px solid var(--app-border)",
                  borderRadius: "var(--radius-4)",
                  background: "var(--app-surface)",
                  color: "var(--app-text-2)",
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                重试
              </button>
            </div>
          )}
          <div
            ref={wrapperRef}
            style={{
              // sizer：显式尺寸 = base×scale（随提交变化），撑起滚动区与居中。
              // #3248：不再写 transform——缩放/平移全在 content 层。
              position: "relative",
              flex: "none",
              lineHeight: 0,
              width: rendered.width > 0 ? rendered.width : baseWidth,
              height: rendered.height > 0 ? rendered.height : baseHeight,
            }}
          >
            {/* #3248：content 层——固定 1× 基准布局，缩放/平移只写它的 transform
                （origin 0 0，常驻 will-change）。布局尺寸永不随缩放变化 → 预览期
                零重排/零重栅格（修叠影/跟手/卡跳）。 */}
            <div
              ref={contentRef}
              data-testid="image-preview-content"
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                width: contentSize.width > 0 ? contentSize.width : baseWidth,
                height: contentSize.height > 0 ? contentSize.height : baseHeight,
                transformOrigin: "0 0",
                // #3271：translate 承载 fits 锚定与 flex 居中布局的差值。
                transform: `translate(${contentOffset.x}px, ${contentOffset.y}px) scale(${scale})`,
                willChange: "transform",
              }}
            >
              {/* 微缩图层（240px，几十 KB）：应用切回/大位图重解码期间先显示它，
                  避免黑屏直出（#3185）。 */}
              {tinySrc && (
                <img
                  data-testid="image-preview-tiny"
                  src={tinySrc}
                  alt=""
                  draggable={false}
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    inset: 0,
                    width: "100%",
                    height: "100%",
                    objectFit: "contain",
                    transform: rotation !== 0 ? `rotate(${rotation}deg)` : undefined,
                    transformOrigin: "center",
                    pointerEvents: "none",
                    userSelect: "none",
                    WebkitUserSelect: "none",
                  }}
                />
              )}
              <img
                key={`${path}#${fullNonce}`}
                ref={fullImgRef}
                data-testid="image-preview-img"
                src={fullSrc}
                alt=""
                draggable={false}
                onLoad={onImgLoad}
                onError={onImgError}
                onDragStart={(e) => e.preventDefault()}
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  objectFit: "contain",
                  // #3248：rotation=0 时不写 rotate()，避免常驻合成层（叠影来源）。
                  transform: rotation !== 0 ? `rotate(${rotation}deg)` : undefined,
                  transformOrigin: "center",
                  zIndex: 1,
                  visibility: fullVisible ? "visible" : "hidden",
                  userSelect: "none",
                  WebkitUserSelect: "none",
                }}
              />
              {previewSrc && (
                <img
                  key={previewSrc}
                  ref={previewImgRef}
                  data-testid="image-preview-lowres"
                  src={previewSrc}
                  alt=""
                  draggable={false}
                  aria-hidden="true"
                  onLoad={(e) => {
                    const el = e.currentTarget;
                    // #3213：把「包装层换到新比例」与「新画面可见」放进同一批次，
                    // 原子替换——原实现先 setNaturalSize 再 decode().then(ready)，
                    // 中间帧会先按新比例重排（旧帧被拉成新比例的 letterbox），
                    // 随后预览层才可见，产生一次可见的形状跳变。
                    const done = () => {
                      // #3269：新预览 onLoad（含 decode 完成）时刻。
                      appendSwitchLog({
                        ev: "prev-onload",
                        ms: Math.round(
                          performance.now() - switchStartRef.current,
                        ),
                        nw: el.naturalWidth,
                        nh: el.naturalHeight,
                      });
                      // #3271：新预览就绪 → 按绘制宽限撤下交接层（不即时撤，避免
                      // WKWebView 异步栅格化未完成时露黑底）。
                      scheduleOutgoingClear("onload");
                      if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                        setNaturalSize({
                          width: el.naturalWidth,
                          height: el.naturalHeight,
                        });
                      }
                      setPreviewReady(true);
                    };
                    if (typeof el.decode === "function") {
                      void el.decode().then(done).catch(done);
                    } else {
                      done();
                    }
                  }}
                  style={{
                    position: "absolute",
                    inset: 0,
                    width: "100%",
                    height: "100%",
                    objectFit: "contain",
                    transform: rotation !== 0 ? `rotate(${rotation}deg)` : undefined,
                    transformOrigin: "center",
                    pointerEvents: "none",
                    userSelect: "none",
                    WebkitUserSelect: "none",
                    zIndex: 2,
                    visibility: previewVisible ? "visible" : "hidden",
                  }}
                />
              )}
            </div>
          </div>
        </div>
      </div>
      {/* #3277：切图交接层——整屏不透明覆盖 + 旧内容视觉盒。旧帧按切换瞬间的
        视觉矩形画在不透明底上，新内容在撤层前永不透出（修「两张图同框」）。
        z3：controls（z5）/缩略图抽屉（z4）仍在其上。 */}
      {outgoingPreview && (
        <div
          data-testid="image-preview-outgoing-layer"
          style={{
            position: "absolute",
            inset: 0,
            background: fullscreen ? "var(--app-surface)" : "var(--app-bg)",
            zIndex: 3,
            overflow: "hidden",
            pointerEvents: "none",
          }}
        >
          <img
            data-testid="image-preview-outgoing"
            src={outgoingPreview.src}
            alt=""
            draggable={false}
            aria-hidden="true"
            style={{
              position: "absolute",
              left: outgoingPreview.left,
              top: outgoingPreview.top,
              width: outgoingPreview.width,
              height: outgoingPreview.height,
              objectFit: "contain",
              transform:
                outgoingPreview.rotation !== 0
                  ? `rotate(${outgoingPreview.rotation}deg)`
                  : undefined,
              transformOrigin: "center",
              pointerEvents: "none",
              userSelect: "none",
              WebkitUserSelect: "none",
            }}
          />
        </div>
      )}
      <div
        data-testid="image-viewer-controls"
        className="image-viewer-controls"
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: 0,
          display: "flex",
          justifyContent: "center",
          pointerEvents: "none",
          zIndex: 5,
        }}
      >
        <div
          data-testid="image-viewer-hotzone"
          className="image-viewer-hotzone"
          onPointerEnter={() => setControlsHover(true)}
          onPointerLeave={() => setControlsHover(false)}
          style={{
            // 透明热区：比条上下各宽 8px，让「进入热区」与「移到条上」是两个可
            // 区分的态（0.9 / 1.0）。外层 wrapper 高 0，热区溢出但不挤压图片。
            pointerEvents: "auto",
            position: "relative",
            display: "flex",
            alignItems: "center",
            alignSelf: "flex-start",
            padding: "8px 0",
          }}
        >
          <div
            className={`image-viewer-bar${controlsHover ? " is-hover" : ""}`}
            style={{
              pointerEvents: "auto",
              display: "flex",
              alignItems: "center",
              gap: 4,
              padding: 4,
              border: "1px solid var(--app-border)",
              borderRadius: "var(--radius-12)",
              background: "var(--app-surface)",
              boxShadow: "var(--shadow-panel)",
              height: "var(--sf-ctrl-height)",
            }}
            onPointerEnter={() => setControlsHover(true)}
            onPointerLeave={() => setControlsHover(false)}
          >
            <ViewerButton
              testid="image-view-fullscreen"
              label={fullscreen ? "退出全屏" : "全屏"}
              icon={
                fullscreen ? "ExitFullscreenOutlined" : "FullscreenOutlined"
              }
              onClick={toggleFullscreen}
            />
            {hasDir && (
              <>
                <ViewerButton
                  testid="image-view-prev"
                  label="上一张"
                  icon="PrevOutlined"
                  onClick={goPrev}
                />
                <ViewerButton
                  testid="image-view-next"
                  label="下一张"
                  icon="NextOutlined"
                  onClick={goNext}
                />
              </>
            )}
            <ViewerButton
              testid="image-view-zoom-out"
              label="缩小"
              icon="ZoomOutOutlined"
              disabled={atMin}
              onClick={zoomOut}
            />
            <button
              type="button"
              data-testid="image-view-scale"
              title="复位"
              aria-label="复位"
              onClick={reset}
              style={{
                minWidth: 52,
                height: "100%",
                border: "none",
                background: "transparent",
                color: "var(--app-text-2)",
                fontSize: 12,
                fontVariantNumeric: "tabular-nums",
                cursor: "pointer",
                padding: "0 6px",
              }}
            >
              {scaleLabel}
            </button>
            <ViewerButton
              testid="image-view-zoom-in"
              label="放大"
              icon="ZoomInOutlined"
              disabled={atMax}
              onClick={zoomIn}
            />
            <ViewerButton
              testid="image-view-rotate-left"
              label="左旋"
              icon="RotateLeftOutlined"
              onClick={() => rotateBy(-90)}
            />
            <ViewerButton
              testid="image-view-rotate-right"
              label="右旋"
              icon="RotateOutlined"
              onClick={() => rotateBy(90)}
            />
            {hasDir && (
              <ViewerButton
                testid="image-view-thumbs"
                label={thumbsOpen ? "关闭缩略图" : "缩略图"}
                icon="ThumbnailsOutlined"
                onClick={() => setThumbsOpen((v) => !v)}
              />
            )}
          </div>
        </div>
      </div>
      {thumbsOpen && hasDir && (
        <div
          data-testid="image-thumb-drawer"
          className="image-thumb-drawer"
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            maxHeight: "100%",
            display: "flex",
            flexDirection: "column",
            borderTop: "1px solid var(--app-border)",
            borderRadius: "var(--radius-12) var(--radius-12) 0 0",
            background: "var(--app-surface)",
            boxShadow: "var(--shadow-panel)",
            padding: 8,
            // #3248：降到 4（controls 5 之下）。原 6 盖住顶部热区（maxHeight 100%
            // 顶到容器顶）→ 热区收不到 hover，工具条永不出现。
            zIndex: 4,
          }}
        >
          <div
            ref={thumbGridRef}
            className="image-thumb-grid"
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: "auto",
            }}
          >
            <div
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(auto-fill, ${thumbSize}px)`,
                gap: 8,
              }}
            >
              {folderImages.map((p, i) => {
                const name = p.split("/").pop() || p;
                const active = i === dirIndex;
                return (
                  <button
                    key={p}
                    type="button"
                    data-testid="image-thumb-item"
                    data-active={active ? "true" : "false"}
                    title={name}
                    onClick={() => switchTo(p)}
                    ref={(el) => {
                      thumbItemsRef.current[i] = el;
                    }}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                      padding: 4,
                      border: "1px solid var(--app-border)",
                      borderRadius: "var(--radius-4)",
                      background: active
                        ? "var(--app-accent-soft)"
                        : "transparent",
                      borderColor: active ? "var(--app-accent)" : undefined,
                      cursor: "pointer",
                    }}
                  >
                    <img
                      src={convertFileSrc(p)}
                      alt=""
                      loading="lazy"
                      draggable={false}
                      style={{
                        width: "100%",
                        height: thumbSize,
                        objectFit: "cover",
                        objectPosition: "top",
                        borderRadius: "var(--radius-4)",
                        display: "block",
                        background: "var(--app-sunken)",
                      }}
                    />
                    <span
                      style={{
                        fontSize: 11,
                        color: "var(--app-text-2)",
                        lineHeight: "16px",
                        height: 16,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <label
            className="image-thumb-size-bar"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              fontSize: 12,
              color: "var(--app-text-2)",
              flex: "none",
              height: 28,
              marginTop: 8,
            }}
          >
            <ViewerIcon name="SearchOutlined" />
            <input
              type="range"
              className="image-thumb-size"
              data-testid="image-thumb-size"
              min={IMAGE_VIEW_THUMB_MIN}
              max={IMAGE_VIEW_THUMB_MAX}
              step={4}
              value={thumbSize}
              onChange={(e) => changeThumbSize(Number(e.target.value))}
              style={{ width: 100, flex: "none" }}
            />
            <span style={{ fontVariantNumeric: "tabular-nums" }}>
              {thumbSize}
            </span>
          </label>
        </div>
      )}
      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          items={contextItems}
          onClose={closeCtxMenu}
          testId="image-context-menu"
        />
      )}
    </div>
  );

  if (!fullscreen) return viewer;
  // 全屏态挂到 body：逃出窗格层叠上下文（pane-leaf 有 transform/z-index），
  // 不用浏览器 Fullscreen API（WKWebView 不可靠，design D1）。
  return createPortal(viewer, document.body);
}

function ViewerButton({
  testid,
  label,
  icon,
  onClick,
  disabled,
}: {
  testid: string;
  label: string;
  icon: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      data-testid={testid}
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      style={{
        width: 28,
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        border: "none",
        borderRadius: "var(--radius-4)",
        background: "transparent",
        color: "inherit",
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.4 : 1,
        padding: 0,
      }}
    >
      <ViewerIcon name={icon} />
    </button>
  );
}

function ViewerIcon({ name }: { name: string }) {
  const ref = useRef<SVGSVGElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.replaceChildren(renderIcon(name));
  }, [name]);
  return (
    <svg
      ref={ref}
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="currentColor"
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0 }}
    />
  );
}

function renderTextContent(content: string, lang?: string): string {
  const numbers = renderPreviewLineNumbers(content);
  const highlighted = lang
    ? highlightCodeBlock(content, lang, MAX_PREVIEW_HIGHLIGHT_CHARS)
    : null;
  if (highlighted) {
    const label = `<div class="code-lang">${escapeHtmlText(lang ?? "")}</div>`;
    const copy = `<button class="code-copy" type="button">复制</button>`;
    return `<div class="code-block wide has-line-numbers">${label}${copy}<div class="code-lines">${numbers}<pre><code>${highlighted}</code></pre></div></div>`;
  }
  const escaped = content
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  // 纯文本预览也给复制按钮，与编辑态 copy-only 工具条一致（#921）。
  return `<div class="code-block wide has-line-numbers"><button class="code-copy" type="button">复制</button><div class="code-lines">${numbers}<pre style="white-space:pre-wrap;word-wrap:break-word">${escaped}</pre></div></div>`;
}

function escapeHtmlText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// 扩展名即 renderers/highlight.ts 的 LANGUAGES 键，表外扩展名查表失败回退纯文本。
function previewLanguageOf(filePath: string | null | undefined): string {
  if (!filePath) return "";
  const name = filePath.split("/").pop() ?? filePath;
  const dot = name.lastIndexOf(".");
  if (dot < 0) return "";
  return name.slice(dot + 1).toLowerCase();
}
