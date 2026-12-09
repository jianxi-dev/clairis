import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { useStore } from "../../stores";
import Icon from "../Icon";
import {
  PREVIEW_LEAVE_CLOSE_MS,
  PREVIEW_MIN_H,
  PREVIEW_MIN_W,
  PREVIEW_RAIL_NARROW_MIN_W,
  RESIZE_EDGES,
  flipAnchor,
  resizePreview,
  shouldScheduleLeaveClose,
  type Box,
  type PreviewState,
  type Rect,
  type ResizeEdge,
  type Viewport,
} from "../../lib/previewAnchor";
import { fileTypeOf, type FileTypeKind } from "../../lib/fileType";
import { parentFolderNameOf, parentPathOf } from "../../lib/railCards";
import { revealInFinder } from "../../lib/finder";
import {
  buildAssetUrl,
  renderMarkdown,
  renderTextPreview,
} from "../../renderers";
import { mediaUrlForPath, resolveDocMediaHref } from "../../lib/mediaUrl";
import VideoPlayer from "../Content/VideoPlayer";
import { hydrateFloatingMediaSlot } from "../Content/mediaSlotHydrate";
import { mediaPlayer } from "../Content/mediaPlayerState";
import { isTauriEnv } from "../../utils/tauri";
import { pdfThumbOf } from "../../lib/pdfThumb";
import { log } from "../../utils/log";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { createExtensions } from "../../editors/setup";

/**
 * 悬浮预览窗（layout-portal 8.1）。
 *
 * 经 createPortal 渲到 document.body：逃出工作区的层叠上下文/overflow 裁剪，
 * 不卸载任何 pane 或 EditorView。渲染真文档内容（读 `open_file_direct`），
 * 标题栏可拖动、四边 + 四角可缩放、贴边翻转锚定边。
 * 位置是瞬态的——关闭再触发一律回默认锚定，不保留拖动后的旧坐标。
 */

const HANDLE_CURSOR: Record<ResizeEdge, string> = {
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
};

/** 手柄在窗内的定位：贴内边缘，避免被 overflow-hidden 裁掉而命中不到。 */
const HANDLE_STYLE: Record<ResizeEdge, React.CSSProperties> = {
  n: { top: 0, left: 12, right: 12, height: 8 },
  s: { bottom: 0, left: 12, right: 12, height: 8 },
  e: { right: 0, top: 12, bottom: 12, width: 8 },
  w: { left: 0, top: 12, bottom: 12, width: 8 },
  ne: { top: 0, right: 0, width: 16, height: 16 },
  nw: { top: 0, left: 0, width: 16, height: 16 },
  se: { bottom: 0, right: 0, width: 16, height: 16 },
  sw: { bottom: 0, left: 0, width: 16, height: 16 },
};

const PREVIEW_ACTIONS_ICON = 14;

const ACTIONS_TRIGGER_H = 24;

function viewportOf(): Viewport {
  return { width: window.innerWidth, height: window.innerHeight };
}

function boxOf(el: HTMLElement | null): Box | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

function railBox(): Box | null {
  return boxOf(document.querySelector<HTMLElement>(".rail-root"));
}

/** 媒体真实渲染：图片 img、视频/音频播放器；PDF 与非 Tauri 环境回占位。 */
function PdfPreviewBody({ path, title }: { path: string; title: string }) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void pdfThumbOf(path).then((url) => {
      if (alive) setSrc(url);
    });
    return () => {
      alive = false;
    };
  }, [path]);

  if (!src) {
    return (
      <div
        data-testid="preview-pdf"
        className="flex h-full w-full items-center justify-center bg-white text-xs text-[var(--app-text-3)]"
      >
        PDF 预览
      </div>
    );
  }

  return (
    <img
      data-testid="preview-pdf"
      src={src}
      alt={title}
      className="h-full w-full bg-white object-contain"
    />
  );
}

function MediaBody({ path, kind }: { path: string; kind: FileTypeKind }) {
  if (!isTauriEnv()) return <MediaPlaceholder path={path} />;
  if (kind === "image") {
    return (
      <div
        data-testid="preview-media"
        data-media-kind="image"
        className="h-full overflow-auto bg-[var(--app-sunken)]"
      >
        <img
          src={convertFileSrc(path)}
          alt={path}
          className="block h-auto max-w-full"
        />
      </div>
    );
  }
  const url = mediaUrlForPath(path);
  if (kind === "video") {
    return <PreviewVideo url={url} path={path} />;
  }
  return (
    <div
      data-testid="preview-media"
      data-media-kind="audio"
      className="flex h-full flex-col items-center justify-center gap-3 p-4"
    >
      <Icon name="audio" size={24} className="text-[var(--app-text-3)]" />
      <audio src={url} controls className="w-full" />
    </div>
  );
}

function PreviewVideo({ url, path }: { url: string; path: string }) {
  const [ready, setReady] = useState(false);
  const [follow, setFollow] = useState<{ url: string; time: number } | null>(
    null,
  );
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    void invoke("register_media_path", { path })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  // 跟随当前源与播放位置（#1837）：订阅 mediaPlayerState，当前源即本悬浮窗文件时
  // 取其 url 与 currentTime；源切走或位置未更新时回落到捕获 url 的首帧。
  useEffect(() => {
    const sync = () => {
      const state = mediaPlayer.getState();
      const current = state.source;
      if (!current || current.filePath !== path) {
        setFollow(null);
        return;
      }
      setFollow({ url: current.url, time: state.currentTime });
    };
    sync();
    return mediaPlayer.subscribe(sync);
  }, [path]);

  if (!ready) {
    return (
      <div
        data-testid="preview-media"
        data-media-kind="video"
        className="flex h-full items-center justify-center bg-black"
      />
    );
  }

  const src = follow?.url ?? url;
  return (
    <div
      data-testid="preview-media"
      data-media-kind="video"
      className="flex h-full items-center justify-center bg-black"
    >
      <VideoPlayer
        filePath={path}
        url={src}
        fileKind="video"
        embedded
        initialTime={follow?.time ?? 0}
      />
    </div>
  );
}

function MediaPlaceholder({ path }: { path: string }) {
  const kind = fileTypeOf(path);
  const label =
    kind === "pdf"
      ? "PDF 预览"
      : kind === "video"
        ? "视频预览"
        : kind === "audio"
          ? "音频预览"
          : "图片预览";
  return (
    <div
      data-testid="preview-media-placeholder"
      data-media-kind={kind}
      className="flex h-full min-h-[120px] flex-col items-center justify-center gap-2 p-4 text-center text-xs text-[var(--app-text-3)]"
    >
      <Icon name={kind} size={24} />
      <span>{label}</span>
      <span className="break-all px-2 text-[10px] text-[var(--app-text-3)]">
        {path}
      </span>
    </div>
  );
}

export function FloatingPreviewList({
  onOpenPath,
}: {
  onOpenPath: (path: string) => void | Promise<void>;
}) {
  const current = useStore((s) => s.preview);
  const pinned = useStore((s) => s.pinnedPreviews);
  const windows = [...pinned];
  if (current && !windows.some((p) => p.id === current.id)) {
    windows.push(current);
  }
  return (
    <>
      {windows.map((p) => (
        <FloatingPreview key={p.id} preview={p} onOpenPath={onOpenPath} />
      ))}
    </>
  );
}

function PreviewRichEditor({
  value,
  fileKind,
  onChange,
  onSave,
}: {
  value: string;
  fileKind: "markdown" | "html" | "text";
  onChange: (next: string) => void;
  onSave: () => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const initialRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  onChangeRef.current = onChange;
  onSaveRef.current = onSave;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: initialRef.current,
        extensions: [
          ...createExtensions(fileKind),
          keymap.of([
            {
              key: "Mod-s",
              run: () => {
                onSaveRef.current();
                return true;
              },
            },
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              onChangeRef.current(update.state.doc.toString());
            }
          }),
          EditorView.domEventHandlers({
            blur: () => {
              onSaveRef.current();
              return false;
            },
          }),
        ],
      }),
    });
    view.focus();
    return () => {
      view.destroy();
    };
  }, []);

  return (
    <div
      ref={hostRef}
      data-testid="preview-editor"
      className="h-full w-full overflow-auto p-3 text-[var(--app-text)]"
    />
  );
}

export default function FloatingPreview({
  onOpenPath,
  preview: previewProp,
}: {
  onOpenPath: (path: string) => void | Promise<void>;
  preview?: PreviewState | null;
}) {
  const storePreview = useStore((s) => s.preview);
  const preview = previewProp !== undefined ? previewProp : storePreview;
  const previewId = preview?.id ?? null;
  const previewIdRef = useRef(previewId);
  const previewStateRef = useRef(preview);
  previewIdRef.current = previewId;
  previewStateRef.current = preview;
  const closePreview = useStore((s) => s.closePreview);
  const togglePreviewPin = useStore((s) => s.togglePreviewPin);

  const [loaded, setLoaded] = useState<{
    path: string;
    content: string;
  } | null>(null);
  const [actionsVisible, setActionsVisible] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saveState, setSaveState] = useState<"idle" | "saved" | "error">(
    "idle",
  );
  const [dragging, setDragging] = useState(false);
  const [resizeEdge, setResizeEdge] = useState<ResizeEdge | null>(null);
  const dragOrigin = useRef({ px: 0, py: 0, ox: 0, oy: 0 });
  const resizeOrigin = useRef<{ rect: Rect; px: number; py: number } | null>(
    null,
  );
  const previewRef = useRef<HTMLDivElement>(null);
  const docHostRef = useRef<HTMLDivElement>(null);
  const interactingRef = useRef(false);
  /** 拖拽/缩放期间被捕获指针的元素：跨 iframe 仍能收到 move/up。 */
  const captureRef = useRef<{ el: Element; pointerId: number } | null>(null);

  const releaseCapture = useCallback(() => {
    const cap = captureRef.current;
    captureRef.current = null;
    if (cap && cap.el.hasPointerCapture?.(cap.pointerId)) {
      cap.el.releasePointerCapture(cap.pointerId);
    }
  }, []);

  const previewPath = preview?.path ?? null;
  const previewTitle = preview?.title ?? "";

  // 读真文档内容：只有 path 变化才重新拉取，拖动/缩放不触发。
  // 二进制与 HTML 由渲染器直接加载，不走 IPC 预读（大文件读全文只会拖慢首屏）。
  const needsTextContent = useMemo(() => {
    if (!previewPath) return false;
    const kind = fileTypeOf(previewPath);
    return (
      kind === "markdown" ||
      kind === "text" ||
      kind === "code" ||
      kind === "html"
    );
  }, [previewPath]);

  useEffect(() => {
    if (!previewPath || !isTauriEnv() || !needsTextContent) return;
    let cancelled = false;
    invoke<{ content: string; path: string; file_size: number }>(
      "open_file_direct",
      { path: previewPath },
    )
      .then((res) => {
        if (!cancelled) setLoaded({ path: previewPath, content: res.content });
      })
      .catch((e) => log.warn("Preview", "读取预览内容失败", e));
    return () => {
      cancelled = true;
    };
  }, [previewPath, needsTextContent]);

  const content = loaded && loaded.path === previewPath ? loaded.content : "";

  // 标题栏拖动：全局 pointermove/pointerup，起止成对清理。
  // pointermove 只记录最新坐标并调度一帧 rAF；rAF 里写一次 store，
  // 避免每个 pointermove 都触发整棵订阅树重渲染（卡顿根因）。
  useEffect(() => {
    if (!dragging) return;
    let rafId: number | null = null;
    let pending: { x: number; y: number } | null = null;
    const commit = () => {
      rafId = null;
      const next = pending;
      pending = null;
      if (!next) return;
      const p = previewStateRef.current;
      if (!p || p.id !== previewIdRef.current) return;
      const flipped = flipAnchor(
        { x: next.x, y: next.y, w: p.w, h: p.h },
        viewportOf(),
      );
      useStore
        .getState()
        .movePreview(p.id, next.x, next.y, flipped.x, flipped.y);
    };
    const move = (e: PointerEvent) => {
      const p = previewStateRef.current;
      if (!p || p.id !== previewIdRef.current) return;
      pending = {
        x: Math.round(
          dragOrigin.current.ox + (e.clientX - dragOrigin.current.px),
        ),
        y: Math.round(
          dragOrigin.current.oy + (e.clientY - dragOrigin.current.py),
        ),
      };
      if (rafId === null) rafId = requestAnimationFrame(commit);
    };
    const up = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      commit();
      releaseCapture();
      setDragging(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = null;
      pending = null;
    };
  }, [dragging, releaseCapture]);

  // 缩放：按手柄语义改 x/y/w/h，最小值钳制 + 贴边翻转。
  // rAF 合并：pointermove 只记最新偏移，一帧写一次 store。
  useEffect(() => {
    if (!resizeEdge) return;
    let rafId: number | null = null;
    let pending: { dx: number; dy: number } | null = null;
    const commit = () => {
      rafId = null;
      const next = pending;
      pending = null;
      if (!next) return;
      const origin = resizeOrigin.current;
      if (!origin) return;
      const p = previewStateRef.current;
      if (!p || p.id !== previewIdRef.current) return;
      const rect = resizePreview(resizeEdge, origin.rect, next.dx, next.dy, {
        w: p.narrow ? PREVIEW_RAIL_NARROW_MIN_W : PREVIEW_MIN_W,
        h: PREVIEW_MIN_H,
      });
      const flipped = flipAnchor(rect, viewportOf());
      useStore.getState().resizePreviewTo(p.id, rect, flipped.x, flipped.y);
    };
    const move = (e: PointerEvent) => {
      const origin = resizeOrigin.current;
      if (!origin) return;
      pending = { dx: e.clientX - origin.px, dy: e.clientY - origin.py };
      if (rafId === null) rafId = requestAnimationFrame(commit);
    };
    const up = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      commit();
      releaseCapture();
      setResizeEdge(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = null;
      pending = null;
    };
  }, [resizeEdge, releaseCapture]);

  useEffect(() => {
    interactingRef.current = dragging || resizeEdge !== null;
  }, [dragging, resizeEdge]);

  const previewSource = preview?.source ?? null;

  // rail 源离窗关闭：全局 pointermove 180ms 防抖；钉住/拖拽/缩放豁免，指针仍在 rail 保持
  useEffect(() => {
    if (previewSource !== "rail") return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clear = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const onMove = (e: PointerEvent) => {
      clear();
      const p = previewStateRef.current;
      if (!p || p.id !== previewIdRef.current || p.source !== "rail") return;
      if (
        !shouldScheduleLeaveClose({
          pointer: { x: e.clientX, y: e.clientY },
          previewBox: boxOf(previewRef.current),
          railBox: railBox(),
          pinned: p.pinned,
          interacting: interactingRef.current,
        })
      ) {
        return;
      }
      timer = setTimeout(() => {
        timer = null;
        const cur = previewStateRef.current;
        if (!cur || cur.id !== previewIdRef.current) return;
        if (cur.source !== "rail" || cur.pinned) return;
        // 拖拽/缩放可能在首个 pointermove 之前就把 interactingRef 置真；
        // 到期时再确认一次，避免把进行中的拖动误关。
        if (interactingRef.current) return;
        useStore.getState().closePreview(cur.id);
      }, PREVIEW_LEAVE_CLOSE_MS);
    };
    window.addEventListener("pointermove", onMove);
    return () => {
      clear();
      window.removeEventListener("pointermove", onMove);
    };
  }, [previewSource]);

  const onHeaderPointerDown = useCallback((e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const p = previewStateRef.current;
    if (!p || p.id !== previewIdRef.current) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture?.(e.pointerId);
    captureRef.current = { el, pointerId: e.pointerId };
    dragOrigin.current = { px: e.clientX, py: e.clientY, ox: p.x, oy: p.y };
    setDragging(true);
  }, []);

  const onHandlePointerDown = useCallback(
    (edge: ResizeEdge, e: React.PointerEvent) => {
      const p = previewStateRef.current;
      if (!p || p.id !== previewIdRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      const el = e.currentTarget;
      el.setPointerCapture?.(e.pointerId);
      captureRef.current = { el, pointerId: e.pointerId };
      resizeOrigin.current = {
        rect: { x: p.x, y: p.y, w: p.w, h: p.h },
        px: e.clientX,
        py: e.clientY,
      };
      setResizeEdge(edge);
    },
    [],
  );

  const kind = previewPath ? fileTypeOf(previewPath) : "text";
  const textEditable =
    kind === "markdown" ||
    kind === "text" ||
    kind === "code" ||
    kind === "html";

  useEffect(() => {
    if (editing) return;
    if (loaded && loaded.path === previewPath) setDraft(loaded.content);
  }, [loaded, previewPath, editing]);

  const saveDraft = useCallback(async () => {
    if (!previewPath || !textEditable) return;
    if (loaded?.path === previewPath && loaded.content === draft) return;
    try {
      await invoke("save_file", { path: previewPath, content: draft });
      setLoaded({ path: previewPath, content: draft });
      setSaveState("saved");
    } catch (e) {
      log.warn("Preview", "保存小窗内容失败", e);
      setSaveState("error");
    }
  }, [draft, loaded, previewPath, textEditable]);

  // 视频/音频经 media:// 播放：先注册到白名单，否则协议 404 只剩控件
  useEffect(() => {
    if (!previewPath) return;
    if (kind !== "video" && kind !== "audio") return;
    void invoke("register_media_path", { path: previewPath }).catch(() => {});
  }, [kind, previewPath]);

  // MD 内嵌视频 hydrate（#2255）：浮层不在格内，占位取不到 [data-pane-id]，
  // 走浮层专用的内联播放器（MediaPlayerHost 定位不到浮层）。
  useEffect(() => {
    const host = docHostRef.current;
    if (!host || kind !== "markdown" || editing) return;
    host
      .querySelectorAll<HTMLElement>(".preview-media-slot[data-media-src]")
      .forEach((slot) => hydrateFloatingMediaSlot(slot));
  }, [content, kind, editing, previewPath]);

  const body = useMemo(() => {
    if (!previewPath) return null;
    if (editing && textEditable) {
      return (
        <PreviewRichEditor
          value={draft}
          fileKind={
            kind === "html" ? "html" : kind === "text" ? "text" : "markdown"
          }
          onChange={(next) => {
            setDraft(next);
            setSaveState("idle");
          }}
          onSave={() => void saveDraft()}
        />
      );
    }
    if (kind === "image" || kind === "video" || kind === "audio") {
      return <MediaBody path={previewPath} kind={kind} />;
    }
    if (kind === "pdf") {
      return <PdfPreviewBody path={previewPath} title={previewTitle} />;
    }
    if (kind === "html") {
      return (
        <iframe
          data-testid="preview-html"
          title={previewTitle}
          sandbox="allow-scripts allow-same-origin allow-popups"
          src={buildAssetUrl(previewPath)}
          className="h-full w-full border-0 bg-white"
        />
      );
    }
    const html =
      kind === "markdown"
        ? renderMarkdown(content, {
            resolveMedia: (href) => resolveDocMediaHref(href, previewPath),
          })
        : renderTextPreview(content);
    return (
      <div
        ref={docHostRef}
        data-testid="preview-doc"
        data-doc-kind={kind}
        className="preview-content px-3 py-2 text-sm"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }, [
    content,
    draft,
    editing,
    kind,
    previewPath,
    previewTitle,
    saveDraft,
    textEditable,
  ]);

  if (!preview) return null;

  const { x, y, w, h, flippedX, flippedY, pinned } = preview;

  const split = (dir: "row" | "col") => {
    useStore.getState().splitPane(dir);
    void Promise.resolve(onOpenPath(preview.path));
  };

  return createPortal(
    <div
      ref={previewRef}
      data-testid="floating-preview"
      data-preview-path={preview.path}
      data-flipped-x={flippedX ? "true" : "false"}
      data-flipped-y={flippedY ? "true" : "false"}
      data-pinned={pinned ? "true" : "false"}
      data-dragging={dragging ? "true" : "false"}
      style={{
        position: "fixed",
        left: x,
        top: y,
        width: w,
        height: h,
        zIndex: 60,
        minWidth: preview.narrow ? PREVIEW_RAIL_NARROW_MIN_W : PREVIEW_MIN_W,
        minHeight: PREVIEW_MIN_H,
      }}
      className="flex flex-col overflow-hidden rounded-[var(--radius-12)] border border-[var(--app-border)] bg-[var(--app-surface)] [box-shadow:var(--shadow-panel)]"
      onPointerMove={(e) => {
        const el = previewRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        setActionsVisible(e.clientY >= r.bottom - ACTIONS_TRIGGER_H);
      }}
      onMouseLeave={() => {
        setActionsVisible(false);
        // rail 源的离窗关闭由全局 pointermove 防抖处理；网格源保持即关
        if (preview.source === "rail") return;
        if (pinned || dragging || resizeEdge) return;
        if (previewId) closePreview(previewId);
      }}
    >
      <div
        data-testid="preview-titlebar"
        onPointerDown={onHeaderPointerDown}
        onLostPointerCapture={() => setDragging(false)}
        className={`flex shrink-0 touch-none select-none items-center gap-1 border-b border-[var(--app-border)] px-2 py-0.5 ${
          dragging ? "cursor-grabbing" : "cursor-grab"
        }`}
      >
        <Icon name={kind} size={18} />
        <span
          data-testid="preview-title"
          className="mr-auto min-w-0 flex-1 truncate text-xs font-medium text-[var(--app-text-2)]"
          title={preview.path}
        >
          {preview.title}
        </span>
        <button
          type="button"
          data-testid="preview-pin"
          data-pinned={pinned ? "true" : "false"}
          aria-pressed={pinned}
          title={pinned ? "取消钉住" : "钉住"}
          aria-label={pinned ? "取消钉住" : "钉住"}
          onClick={() => {
            if (previewId) togglePreviewPin(previewId);
          }}
          className="shrink-0 rounded p-0.5 text-[var(--app-text-3)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-text-2)]"
        >
          <Icon
            name={pinned ? "pinOff" : "pin"}
            size={18}
            color={pinned ? "var(--app-accent)" : undefined}
          />
        </button>
        {textEditable && (
          <button
            type="button"
            data-testid="preview-edit-toggle"
            data-editing={editing ? "true" : "false"}
            title={editing ? "切换到预览" : "切换到编辑"}
            aria-label={editing ? "切换到预览" : "切换到编辑"}
            onClick={() => {
              setSaveState("idle");
              if (!editing) setDraft(content);
              setEditing((prev) => !prev);
            }}
            className="shrink-0 rounded p-0.5 text-[var(--app-text-3)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-text-2)]"
          >
            <Icon name={editing ? "pencil" : "eye"} size={18} />
          </button>
        )}
        {saveState !== "idle" && (
          <span
            data-testid="preview-save-state"
            className="shrink-0 text-[10px] text-[var(--app-text-3)]"
          >
            {saveState === "saved" ? "已保存" : "保存失败"}
          </span>
        )}
        <button
          type="button"
          data-testid="preview-close"
          title="关闭"
          aria-label="关闭"
          onClick={() => {
            if (previewId) closePreview(previewId);
          }}
          className="shrink-0 rounded p-0.5 text-[var(--app-text-3)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-text-2)]"
        >
          <Icon name="close" size={18} />
        </button>
      </div>

      <div
        data-testid="preview-content"
        className="min-h-0 flex-1 overflow-auto"
      >
        {body}
      </div>

      {actionsVisible && (
        <div
          data-testid="preview-actions"
          onPointerEnter={() => setActionsVisible(true)}
          onPointerLeave={() => setActionsVisible(false)}
          className="absolute bottom-0 left-0 right-0 z-10 flex items-center gap-0.5 border-t border-[var(--app-border)] bg-[var(--app-surface)] py-0.5 pr-2 text-[11px]"
          style={{ paddingLeft: 24 }}
        >
          <button
            type="button"
            data-testid="preview-action"
            data-action="open"
            title="打开"
            aria-label="打开"
            onClick={() => void Promise.resolve(onOpenPath(preview.path))}
            className="rounded p-0.5 text-[var(--app-chrome-rest)] hover:text-[var(--app-chrome-hover)]"
          >
            <Icon name="eye" size={PREVIEW_ACTIONS_ICON} />
          </button>
          <button
            type="button"
            data-testid="preview-action"
            data-action="split-right"
            title="向右分屏"
            aria-label="向右分屏"
            onClick={() => split("row")}
            className="rounded p-0.5 text-[var(--app-chrome-rest)] hover:text-[var(--app-chrome-hover)]"
          >
            <Icon name="splitRight" size={PREVIEW_ACTIONS_ICON} />
          </button>
          <button
            type="button"
            data-testid="preview-action"
            data-action="split-down"
            title="向下分屏"
            aria-label="向下分屏"
            onClick={() => split("col")}
            className="rounded p-0.5 text-[var(--app-chrome-rest)] hover:text-[var(--app-chrome-hover)]"
          >
            <Icon name="splitDown" size={PREVIEW_ACTIONS_ICON} />
          </button>
          <button
            type="button"
            data-testid="preview-action"
            data-action="path"
            title={preview.path}
            aria-label={`打开文件位置 ${parentFolderNameOf(preview.path)}`}
            onClick={() => void revealInFinder(parentPathOf(preview.path))}
            className="flex min-w-0 items-center gap-0.5 truncate rounded p-0.5 text-left text-[10px] text-[var(--app-chrome-rest)] hover:text-[var(--app-chrome-hover)]"
          >
            <Icon name="folder" size={PREVIEW_ACTIONS_ICON} />
            <span className="truncate">{parentFolderNameOf(preview.path)}</span>
          </button>
        </div>
      )}

      {RESIZE_EDGES.map((edge) => (
        <div
          key={edge}
          data-testid={`preview-handle-${edge}`}
          onPointerDown={(e) => onHandlePointerDown(edge, e)}
          onLostPointerCapture={() => setResizeEdge(null)}
          style={{
            position: "absolute",
            // 底栏也是 absolute（z-10）且出现条件覆盖底边命中带：
            // 手柄必须压在底栏之上，否则底边/角部拖拽的 pointerdown 落在底栏上。
            zIndex: 20,
            cursor: HANDLE_CURSOR[edge],
            ...HANDLE_STYLE[edge],
          }}
          className="select-none"
        />
      ))}
    </div>,
    document.body,
  );
}
