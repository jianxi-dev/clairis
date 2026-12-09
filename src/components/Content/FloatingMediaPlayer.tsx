/**
 * 浮层内嵌视频（#2255）：占位内联 VideoPlayer（embedded），不注册到
 * MediaPlayerHost（浮层不在格内，宿主定位不到）。
 *
 * 从 `previewMedia.tsx` 抽出，避免该组件文件混入非组件导出
 * （`react-refresh/only-export-components`）。
 */

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { mediaUrlForPath } from "../../lib/mediaUrl";
import VideoPlayer from "./VideoPlayer";

/** 浮层内嵌视频：占位内联 VideoPlayer（embedded），关窗随浮层卸载（#2255）。 */
export function FloatingMediaPlayer({ filePath }: { filePath: string }) {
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
