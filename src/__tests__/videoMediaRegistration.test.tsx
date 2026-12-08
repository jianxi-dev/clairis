import { describe, it, expect, afterEach, vi, beforeEach } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";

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
  filePath: "/tmp/clip.mp4",
  url: "media://localhost/tmp/clip.mp4",
  fileKind: "video" as const,
};

/**
 * #2322：media:// 只服务登记过的路径，未登记即 404。VideoPlayer 必须在把
 * media:// 交给 <video>.src（ArtPlayer 构造 + 进度条缩略图）**之前**完成
 * register_media_path，否则 WKWebView 抢跑请求 → 404 → 黑框且无重试。
 *
 * 断言走真实行为：记录 invoke 与 video.src 赋值的先后，而不是内部标志。
 */
describe("VideoPlayer media:// 注册先于起播（#2322）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
  });

  it("register_media_path 在任何 video.src 被赋为 media:// 之前完成", async () => {
    const order: string[] = [];
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "register_media_path") {
        // 模拟 IPC 往返：注册完成时才记录，确保断言的是「已完成」而非「已发起」。
        await new Promise((r) => setTimeout(r, 0));
        order.push("register");
      }
      return null;
    });
    const proto = HTMLMediaElement.prototype as unknown as Record<string, unknown>;
    const desc = Object.getOwnPropertyDescriptor(proto, "src");
    const origSet = desc?.set;
    Object.defineProperty(proto, "src", {
      configurable: true,
      get: desc?.get,
      set(this: HTMLMediaElement, value: string) {
        if (typeof value === "string" && value.startsWith("media://")) {
          order.push(`src:${value}`);
        }
        origSet?.call(this, value);
      },
    });

    try {
      render(<VideoPlayer {...baseProps} />);
      await waitFor(() => {
        expect(order).toContain("register");
      });
      expect(order.length).toBeGreaterThan(0);
      const registerAt = order.indexOf("register");
      const firstSrcAt = order.findIndex((e) => e.startsWith("src:"));
      expect(firstSrcAt).toBeGreaterThan(-1);
      expect(registerAt).toBeLessThan(firstSrcAt);
    } finally {
      Object.defineProperty(proto, "src", {
        configurable: true,
        get: desc?.get,
        set: origSet,
      });
    }
  });

  it("注册失败不阻断播放器挂载（降级仍出控件，不白屏）", async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "register_media_path") throw new Error("ipc down");
      return null;
    });
    const { container } = render(<VideoPlayer {...baseProps} />);
    await waitFor(() => {
      expect(container.querySelector(".art-video-player")).not.toBeNull();
    });
  });
});
