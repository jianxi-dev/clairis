/**
 * 播放列表条目分流（#2375）。
 *
 * 后端 `list_media_in_dir` 会连同目录里的图片（png/jpg/…）一起返回——图片
 * 是给图片查看器（`PreviewView` 同目录切图/缩略图，#2153）用的，不是播放列表
 * 的条目。消费端必须按**白名单**只收视频/音频（可播）与字幕（轨道），不能
 * 用「排除 subtitle」这类黑名单：黑名单漏掉 image，图片就进了播放列表。
 *
 * 抽成纯函数（组件文件只导出组件，避免 react-refresh 告警），单测见
 * `__tests__/videoTrackFilter2375.test.ts`。
 */

/** 播放列表可播条目：视频/音频。 */
const PLAYABLE_KINDS = new Set(["video", "audio"]);

export interface TrackEntry {
  path: string;
  name: string;
  kind: string;
  target: string;
}

export interface SplitTrackEntries {
  /** 可播条目（视频/音频），供播放列表渲染与切集。 */
  media: TrackEntry[];
  /** 字幕条目（subtitle），供字幕轨道选择。 */
  subs: TrackEntry[];
}

/**
 * 把后端返回的混合条目按白名单拆成「可播」与「字幕」两路。
 * kind 不在 {video, audio, subtitle} 内的一律丢弃（image 等）。
 */
export function splitPlaylistEntries(items: TrackEntry[]): SplitTrackEntries {
  const media: TrackEntry[] = [];
  const subs: TrackEntry[] = [];
  for (const item of items) {
    if (PLAYABLE_KINDS.has(item.kind)) media.push(item);
    else if (item.kind === "subtitle") subs.push(item);
  }
  return { media, subs };
}
