import { useCallback, useEffect, useRef, useState } from "react";
import { mediaUrlForPath } from "../../lib/mediaUrl";
import { mediaPlayer } from "./mediaPlayerState";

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
  slotKey,
  onResizeHandle,
}: {
  filePath: string;
  fileKind: "video" | "audio";
  /** MD 内嵌视频 → embedded=true（#1863）；独立媒体页签 → false（#1859） */
  embedded?: boolean;
  /** 块级 key（预览态内嵌按媒体引用文档偏移，与编辑态同 key，#2743）。 */
  slotKey?: string;
  /** 预览态宽度拖拽手柄（#2456）：由宿主注入，渲染进 React 管理的占位内。 */
  onResizeHandle?: (el: HTMLElement) => void;
}) {
  const placeholderRef = useRef<HTMLDivElement | null>(null);
  // 占位节点重新挂载（页签被移到别的格）时自增，触发下面的 effect 重跑。
  const [mountEpoch, setMountEpoch] = useState(0);
  const refCallback = useCallback(
    (el: HTMLDivElement | null) => {
      placeholderRef.current = el;
      setMountEpoch((n) => n + 1);
      if (el && onResizeHandle) onResizeHandle(el);
    },
    [onResizeHandle],
  );

  useEffect(() => {
    // effect 在 ref 挂载后运行，此刻读到正确的所属格；直接读 DOM 避免首帧
    // 以「无格信息」注册、播放器先铺满整屏再收敛到格内。
    const paneId =
      placeholderRef.current
        ?.closest("[data-pane-id]")
        ?.getAttribute("data-pane-id") ?? undefined;
    const key = slotKey ? `${paneId}@${slotKey}` : paneId;
    mediaPlayer.show({
      filePath,
      url: mediaUrlForPath(filePath),
      fileKind,
      paneId,
      embedded,
      slotKey,
    });
    return () => mediaPlayer.minimize(key);
  }, [filePath, fileKind, mountEpoch, embedded, slotKey]);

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
