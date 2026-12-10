/**
 * #2375：播放列表不得混入同目录图片（png/jpg/…）。
 *
 * 后端 `list_media_in_dir` 返回 video/audio/subtitle/**image** 混合条目，
 * 消费端 `VideoPlayer` 必须按白名单只收 video/audio（可播）与 subtitle（轨道）。
 * 旧实现是黑名单 `kind !== "subtitle"`，漏掉 image → png 出现在播放列表。
 */
import { describe, expect, it } from "vitest";
import {
  splitPlaylistEntries,
  type TrackEntry,
} from "../components/Content/videoTrackFilter";

const entry = (name: string, kind: string, target = ""): TrackEntry => ({
  path: `/tmp/movies/${name}`,
  name,
  kind,
  target,
});

describe("splitPlaylistEntries 播放列表白名单（#2375）", () => {
  it("png/jpg 等图片被排除，可播与字幕保留", () => {
    const { media, subs } = splitPlaylistEntries([
      entry("ep1.mp4", "video"),
      entry("ep2.mp4", "video"),
      entry("cover.png", "image"),
      entry("photo.jpg", "image"),
      entry("ep1.srt", "subtitle", "ep1"),
      entry("ep1.vtt", "subtitle", "ep1"),
      entry("ep1.ass", "subtitle", "ep1"),
      entry("song.mp3", "audio"),
    ]);

    expect(media.map((e) => e.name)).toEqual(["ep1.mp4", "ep2.mp4", "song.mp3"]);
    expect(subs.map((e) => e.name)).toEqual(["ep1.srt", "ep1.vtt", "ep1.ass"]);
  });

  it("只有图片时媒体列表为空", () => {
    const { media, subs } = splitPlaylistEntries([
      entry("a.png", "image"),
      entry("b.JPG", "image"),
    ]);
    expect(media).toEqual([]);
    expect(subs).toEqual([]);
  });

  it("未知 kind 一律丢弃（白名单语义）", () => {
    const { media, subs } = splitPlaylistEntries([
      entry("clip.mp4", "video"),
      entry("blob.xyz", "file"),
      entry("doc.md", "text"),
    ]);
    expect(media.map((e) => e.name)).toEqual(["clip.mp4"]);
    expect(subs).toEqual([]);
  });

  it("空输入返回两个空数组", () => {
    expect(splitPlaylistEntries([])).toEqual({ media: [], subs: [] });
  });
});
