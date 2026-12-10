/**
 * #2375：VideoPlayer 播放列表不得混入同目录图片（png/jpg）。
 *
 * 组件级回归：后端 `list_media_in_dir` 返回含 image 的混合条目时，播放列表
 * 面板只渲染 video/audio，图片不出现。走真实渲染 + invoke mock。
 */
import { describe, it, expect, afterEach, vi, beforeEach } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (p: string) => `asset://localhost/${encodeURIComponent(p)}`,
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    setDecorations: vi.fn(async () => {}),
    setFullscreen: vi.fn(async () => {}),
    isFullscreen: vi.fn(async () => false),
    onResized: vi.fn(async () => () => {}),
  }),
}));

import VideoPlayer from "../components/Content/VideoPlayer";

afterEach(() => cleanup());

const baseProps = {
  filePath: "/tmp/movies/ep1.mp4",
  url: "media://localhost/tmp/movies/ep1.mp4",
  fileKind: "video" as const,
};

const mixedItems = [
  { path: "/tmp/movies/ep1.mp4", name: "ep1.mp4", kind: "video", target: "" },
  { path: "/tmp/movies/ep2.mp4", name: "ep2.mp4", kind: "video", target: "" },
  { path: "/tmp/movies/cover.png", name: "cover.png", kind: "image", target: "" },
  { path: "/tmp/movies/photo.jpg", name: "photo.jpg", kind: "image", target: "" },
  { path: "/tmp/movies/ep1.srt", name: "ep1.srt", kind: "subtitle", target: "ep1" },
];

describe("VideoPlayer 播放列表过滤（#2375）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "list_media_in_dir") return mixedItems;
      return null;
    });
  });

  it("播放列表只含视频/音频，图片不出现", async () => {
    const { container, getByTestId } = render(<VideoPlayer {...baseProps} />);
    await waitFor(() => {
      expect(container.querySelector(".art-video-player")).not.toBeNull();
    });
    fireEvent.click(container.querySelector("[data-name='playlist']")!);
    const panel = await waitFor(() => {
      const el = getByTestId("playlist-panel");
      expect(el).not.toBeNull();
      return el;
    });
    const names = Array.from(
      panel.querySelectorAll("[data-testid='playlist-item-name']"),
    ).map((el) => el.textContent);
    expect(names).toEqual(["ep1.mp4", "ep2.mp4"]);
    expect(names).not.toContain("cover.png");
    expect(names).not.toContain("photo.jpg");
    expect(panel.textContent).toContain("播放列表（2）");
  });
});
