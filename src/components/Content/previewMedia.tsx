import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { mediaUrlForPath, mediaUrlToPath } from "../../lib/mediaUrl";
import { mediaPlayer } from "./mediaPlayerState";
import VideoPlayer from "./VideoPlayer";

/**
 * MD 内嵌视频占位的共享 hydrate（#1863 / #2255）。
 *
 * 格内预览（PreviewView）：占位带 `[data-pane-id]` 祖先，注册到该格，由
 * MediaPlayerHost 的 embedded 分支按 `data-media-slot` 定位覆盖。
 *
 * 悬浮窗（FloatingPreview）：浮层经 createPortal 挂 body，不在任何格内，
 * MediaPlayerHost（挂在格树）定位不到、只会全尺寸铺满工作区。故浮层内嵌视频
 * 走「占位内联 VideoPlayer」——与浮层独立视频文件（PreviewVideo）同构，
 * 播放器实例收在浮层内，关窗即卸载。
 */

/** 视频/音频预览：注册到常驻播放器，由 MediaPlayerHost 限制在所属格内；卸载时保持播放移出视口（无迷你条） */
export function MediaPreviewRegistrar({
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
/** 占位解析结果；`mounted` 为真表示已挂载过（StrictMode / 重复 effect 守卫）。 */
interface SlotSource {
  filePath: string;
  mounted: boolean;
}

/** 读占位上的媒体源；解析不出本地路径（非 Tauri / 远程链接）返回 null。 */
function readSlotSource(slot: HTMLElement): SlotSource | null {
  if (slot.dataset.mediaSlotMounted === "true") return null;
  const filePath = mediaUrlToPath(slot.dataset.mediaSrc ?? "");
  return filePath ? { filePath, mounted: false } : null;
}

/** 占位挂载守卫：同一占位只挂一次（重复 createRoot 会撞「React is already rendering」）。 */
function markSlotMounted(slot: HTMLElement): void {
  slot.dataset.mediaSlotMounted = "true";
}

/**
 * MD 内嵌视频占位：把渲染器出的 `.preview-media-slot` 换成常驻 VideoPlayer 的
 * 注册容器（embedded=true，#1863）。占位自身留在 DOM 里供 MediaPlayerHost
 * 内嵌分支定位（`data-media-slot` = 所属格 id）。
 */
export function hydratePreviewMediaSlots(root: HTMLElement): void {
  root
    .querySelectorAll<HTMLElement>(".preview-media-slot[data-media-src]")
    .forEach((slot) => {
      const source = readSlotSource(slot);
      if (!source) return;
      const paneId =
        slot.closest("[data-pane-id]")?.getAttribute("data-pane-id") ?? "";
      if (!paneId) return;
      slot.dataset.mediaSlot = paneId;
      markSlotMounted(slot);
      createRoot(slot).render(
        <MediaPreviewRegistrar
          filePath={source.filePath}
          fileKind="video"
          embedded
        />,
      );
    });
}

/** 浮层内嵌视频：占位内联 VideoPlayer（embedded），关窗随浮层卸载（#2255）。 */
function FloatingMediaPlayer({ filePath }: { filePath: string }) {
  const [registered, setRegistered] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void invoke("register_media_path", { path: filePath })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setRegistered(true);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  return (
    <div
      data-media-preview
      style={{ position: "absolute", inset: 0, background: "#000" }}
    >
      {registered && (
        <VideoPlayer
          filePath={filePath}
          url={mediaUrlForPath(filePath)}
          fileKind="video"
          embedded
        />
      )}
    </div>
  );
}

/**
 * 浮层内嵌视频占位（#2255）：占位内联 VideoPlayer（embedded），不注册到
 * MediaPlayerHost（浮层不在格内，宿主定位不到）。
 */
export function hydrateFloatingMediaSlot(slot: HTMLElement): void {
  const source = readSlotSource(slot);
  if (!source) return;
  markSlotMounted(slot);
  // 占位在正文流里只有宽度无高度（未加载时视频无 intrinsic ratio），
  // 故补 minHeight 并转 positioning context 让播放器铺满自身。
  slot.style.position = "relative";
  slot.style.minHeight = "200px";
  createRoot(slot).render(
    <FloatingMediaPlayer filePath={source.filePath} />,
  );
}

