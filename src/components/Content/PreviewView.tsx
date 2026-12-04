import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import {
  renderMarkdown,
  renderMermaid,
  takeDarkVars,
  wireVideoFirstFrames,
} from "../../renderers";
import {
  highlightCodeBlock,
  MAX_PREVIEW_HIGHLIGHT_CHARS,
} from "../../renderers/highlight";
import {
  mediaUrlForPath,
  mediaUrlToPath,
  resolveDocMediaHref,
  resolveRelativeToDoc,
} from "../../lib/mediaUrl";
import { anchorFromGrid, clampPreviewSize } from "../../lib/previewAnchor";
import {
  isCapabilityEnabled,
  subscribeCapability,
} from "../../lib/capabilities";
import HtmlPreview from "./HtmlPreview";
import PdfViewer from "./PdfViewer";
import { mediaPlayer } from "./mediaPlayerState";
import { useEditorStore } from "../../stores/editorStore";
import { useStore } from "../../stores";
import { applyReaderSkin } from "../../hooks/useConfig";
import { HEADING_LEVELS } from "../../lib/headingFonts";
import { renderPreviewLineNumbers } from "../../lib/previewLineNumbers";
import { isTauriEnv } from "../../utils/tauri";
import { revealInFinder } from "../../lib/finder";
import { log } from "../../utils/log";
import {
  closeImageMaximize,
  maximizeScaleBy,
  openImageMaximize,
} from "../../editors/decorations/imageToolbar";
import ContextMenu, { type ContextMenuItem } from "../ContextMenu";
import { getMenuItems, type MenuItem } from "../../lib/dataSurfaces/store";
import type { FileKind } from "../../types";

interface PreviewViewProps {
  content?: string;
  fileKind?: FileKind;
  filePath?: string | null;
  leading?: React.ReactNode;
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
function usePreviewZoom() {
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);
  const startZoomRef = useRef(1);
  zoomRef.current = zoom;

  const onWheel = useCallback((e: React.WheelEvent) => {
    if (!isCapabilityEnabled("preview-zoom")) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      setZoom(clampPreviewZoom(zoomRef.current * (e.deltaY < 0 ? 1.1 : 0.9)));
    }
  }, []);

  const resetZoom = useCallback(() => setZoom(1), []);

  // 触摸板双指捏合（WebKit gesture 事件）。监听挂在 document 捕获阶段，
  // 使 iframe 内（HTML/PDF 预览）的手势也能被父文档捕获；用容器包含判断过滤多实例。
  const bindGesture = useCallback((el: HTMLElement | null) => {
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
  }, []);

  return { zoom, onWheel, resetZoom, bindGesture };
}

/** 视频/音频预览：注册到常驻播放器，由 MediaPlayerHost 限制在所属格内；卸载时保持播放移出视口（无迷你条） */
function MediaPreviewRegistrar({
  filePath,
  fileKind,
  embedded = false,
}: {
  filePath: string;
  fileKind: "video" | "audio";
  /** MD 内嵌视频 → embedded=true（#1863）；独立媒体页签 → false（#1859） */
  embedded?: boolean;
}) {
  const placeholderRef = useRef<HTMLDivElement | null>(null);
  // 占位节点重新挂载（页签被移到别的格）时自增，触发下面的 effect 重跑。
  const [mountEpoch, setMountEpoch] = useState(0);
  const refCallback = useCallback((el: HTMLDivElement | null) => {
    placeholderRef.current = el;
    setMountEpoch((n) => n + 1);
  }, []);

  useEffect(() => {
    // effect 在 ref 挂载后运行，此刻读到正确的所属格；直接读 DOM 避免首帧
    // 以「无格信息」注册、播放器先铺满整屏再收敛到格内。
    const paneId =
      placeholderRef.current
        ?.closest("[data-pane-id]")
        ?.getAttribute("data-pane-id") ?? undefined;
    mediaPlayer.show({
      filePath,
      url: mediaUrlForPath(filePath),
      fileKind,
      paneId,
      embedded,
    });
    return () => mediaPlayer.minimize(paneId);
  }, [filePath, fileKind, mountEpoch, embedded]);

  return (
    <div
      ref={refCallback}
      data-media-preview
      style={{
        width: "100%",
        height: "100%",
        minHeight: 200,
      }}
    />
  );
}

/**
 * MD 内嵌视频占位：把渲染器出的 `.preview-media-slot` 换成常驻 VideoPlayer 的
 * 注册容器（embedded=true，#1863）。占位自身留在 DOM 里供 MediaPlayerHost
 * 内嵌分支定位（`data-media-slot` = 所属格 id）。
 */
function hydratePreviewMediaSlots(root: HTMLElement): void {
  root
    .querySelectorAll<HTMLElement>(".preview-media-slot[data-media-src]")
    .forEach((slot) => {
      // 同一占位只挂一次：StrictMode 下 effect 会重入，重复 createRoot 会撞
      // 「React is already rendering」把占位清空。占位随 dangerouslySetInnerHTML
      // 一起被替换，旧 root 无需显式卸载。
      if (slot.dataset.mediaSlotMounted === "true") return;
      const src = slot.dataset.mediaSrc ?? "";
      const filePath = mediaUrlToPath(src);
      if (!filePath) return;
      const paneId =
        slot.closest("[data-pane-id]")?.getAttribute("data-pane-id") ?? "";
      if (!paneId) return;
      slot.dataset.mediaSlot = paneId;
      slot.dataset.mediaSlotMounted = "true";
      createRoot(slot).render(
        <MediaPreviewRegistrar filePath={filePath} fileKind="video" embedded />,
      );
    });
}

export default function PreviewView({
  content = "",
  fileKind = "markdown",
  filePath = null,
  leading,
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
      vars["--type-measure-wide"] = `${Math.min(readerWidth + 120, 1400)}px`;
    }
    return vars as React.CSSProperties;
  }, [readerFontSize, readerWidth]);

  useEffect(() => {
    if (readerSkin) applyReaderSkin(readerSkin);
  }, [readerSkin]);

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
  }, [content, fileKind, capabilityEpoch, emojiEpoch, filePath]);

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
      return <ImagePreview filePath={filePath} />;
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
      headingVars={headingVars}
      typeVars={typeVars}
      leading={leading}
      filePath={filePath}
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
) {
  useEffect(() => {
    const onScale = (e: Event) => {
      const delta = (e as CustomEvent<number>).detail;
      if (delta === 0) onReset();
      else if (delta > 0) onZoomIn();
      else onZoomOut();
    };
    window.addEventListener("preview-scale", onScale);
    return () => window.removeEventListener("preview-scale", onScale);
  }, [onZoomIn, onZoomOut, onReset]);
}

/** HTML/PDF 帧缩放状态：Cmd+±/0 与 Ctrl+滚轮 */
function useFrameScale() {
  const [scale, setScale] = useState(1);
  const scaleRef = useRef(1);
  scaleRef.current = scale;

  const zoomIn = useCallback(
    () => setScale(clampFrameScale(scaleRef.current * 1.1)),
    [],
  );
  const zoomOut = useCallback(
    () => setScale(clampFrameScale(scaleRef.current / 1.1)),
    [],
  );
  const reset = useCallback(() => setScale(1), []);
  usePreviewScaleEvent(zoomIn, zoomOut, reset);

  const onWheel = useCallback((e: React.WheelEvent) => {
    if (!isCapabilityEnabled("preview-zoom")) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      setScale(clampFrameScale(scaleRef.current * (e.deltaY < 0 ? 1.1 : 0.9)));
    }
  }, []);

  return { scale, onWheel, onDoubleClick: reset };
}

/** HTML 预览帧：iframe 元素 zoom 整体缩放（不重排，避免视口变宽导致内容偏移） */
function FramePreview({
  content,
  fileKind,
  filePath,
  live,
}: {
  content: string;
  fileKind: FileKind;
  filePath?: string | null;
  live: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { scale, onWheel, onDoubleClick } = useFrameScale();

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
    try {
      const res = await invoke<{ content: string; path: string }>(
        "open_file_direct",
        { path: embedPath },
      );
      if (!host.isConnected) return;
      host.innerHTML = renderMarkdown(res.content, {
        resolveMedia: (href) => resolveDocMediaHref(href, res.path ?? docPath),
      });
    } catch {
      if (host.isConnected) host.textContent = "无法读取内嵌 Markdown";
    }
  }
}

function ZoomablePreview({
  html,
  headingVars,
  typeVars,
  leading,
  filePath,
}: {
  html: string | null;
  headingVars: React.CSSProperties | undefined;
  typeVars: React.CSSProperties;
  leading?: React.ReactNode;
  filePath?: string | null;
}) {
  const { zoom, onWheel, resetZoom, bindGesture } = usePreviewZoom();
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

  // 预览态图片双击 → 复用编辑态放大层（#1565）。预览 DOM 由 dangerouslySetInnerHTML
  // 注入，无法用 React 逐个绑定，故挂载后事件委托：命中 `figure img` 时按文档顺序
  // 收集全部图片（含裁剪属性）传入放大层。不传 `from`——预览为只读渲染，放大层
  // 的「重置图片」按钮因此不出现（无文档写回通道）。
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onDblClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const img = target?.closest("figure img") as HTMLImageElement | null;
      if (!img) return;
      const imgs = Array.from(
        el.querySelectorAll<HTMLImageElement>("figure img"),
      );
      const index = imgs.indexOf(img);
      if (index < 0) return;
      const images = imgs.map((node) => {
        const cropRaw = node.closest("figure")?.getAttribute("data-img-crop");
        const crop = cropRaw
          ? (cropRaw.split(",").map(Number) as [number, number, number, number])
          : null;
        return {
          src: node.getAttribute("src"),
          alt: node.getAttribute("alt") ?? "",
          crop,
        };
      });
      openImageMaximize(
        img.getAttribute("src"),
        img.getAttribute("alt") ?? "",
        null,
        undefined,
        { images, index },
      );
    };
    el.addEventListener("dblclick", onDblClick);
    return () => el.removeEventListener("dblclick", onDblClick);
  }, [html]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    // 深浅色切换由 CSS 变量跟随（design D5），不重渲；源码仍留在 DOM 里可重复渲染
    void renderMermaid(el);
    decoratePreviewHeadings(el);
    wireVideoFirstFrames(el);
    void hydratePreviewEmbeds(el, filePath ?? null);
    hydratePreviewMediaSlots(el);
  }, [html, filePath]);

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

function ImagePreview({ filePath }: { filePath: string }) {
  // 默认内嵌预览（#1924）：不再打开即进查看层，由 img 双击进入。
  const [viewerOpen, setViewerOpen] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const closeCtxMenu = useCallback(() => setCtxMenu(null), []);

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
        runPreviewAction(item.action, filePath);
      },
    }));
  }, [filePath, runPreviewAction]);

  // 页签卸载（关闭页签）时关掉命令式放大层：它挂 body，不随 React 卸载自动消失。
  useEffect(() => () => closeImageMaximize(), []);

  // 放大层关闭（Esc / 关闭按钮）→ 回到内嵌预览态。轮询节点存在性：放大层由
  // 命令式实现挂 body，React 侧无回调可用，且关闭路径不止一条（Esc/按钮/点遮罩）。
  useEffect(() => {
    if (!viewerOpen) return;
    const timer = window.setInterval(() => {
      if (!document.querySelector('[data-testid="img-maximize"]')) {
        window.clearInterval(timer);
        setViewerOpen(false);
      }
    }, 150);
    return () => window.clearInterval(timer);
  }, [viewerOpen]);

  // Cmd/Ctrl+±/0 → 放大层缩放/复位（与 ± 按钮同一实现）。
  useEffect(() => {
    if (!viewerOpen) return;
    const onScale = (e: Event) => {
      maximizeScaleBy((e as CustomEvent<number>).detail);
    };
    window.addEventListener("preview-scale", onScale);
    return () => window.removeEventListener("preview-scale", onScale);
  }, [viewerOpen]);

  if (!isTauriEnv()) {
    return (
      <div style={{ padding: 24, textAlign: "center", color: "#666" }}>
        无法预览图片：需在 Tauri 桌面环境中运行
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      data-testid="image-preview"
      tabIndex={-1}
      style={{
        height: "100%",
        overflow: "auto",
        padding: 16,
        // #2088：从容器 padding 起手拖拽不再原生选中整图（user-select 抑制拖选）。
        userSelect: "none",
        WebkitUserSelect: "none",
      }}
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
      <img
        data-testid="image-preview-img"
        src={convertFileSrc(filePath)}
        alt=""
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        onDoubleClick={() => {
          const name = filePath.split("/").pop() || "image";
          openImageMaximize(convertFileSrc(filePath), name, null, undefined, {
            // 浮层盖住内嵌图，右键事件落在浮层：交回 React 渲染 preview-context 菜单。
            onContextMenu: (x, y) => setCtxMenu({ x, y }),
          });
          setViewerOpen(true);
        }}
        style={{
          width: "100%",
          height: "auto",
          objectFit: "contain",
          display: "block",
          userSelect: "none",
          WebkitUserSelect: "none",
        }}
      />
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
