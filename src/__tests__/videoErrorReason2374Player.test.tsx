// #2374 组件级契约：VideoPlayer 的 video:error 处理。
//
// 真根因（读代码确认）：
// - 旧实现 `let mediaRetried = false` 只重试一次，第二次失败即落同一句
//   「视频加载失败（可能编码不受支持或文件不可访问）」，不区分原因。
// - 新契约：media:// 失败重试 2 次（第二次前退避），仍失败按
//   `classifyVideoError` 的原因分流文案；非 media:// 不重试、按原因分流。
//
// jsdom 不跑真实解码/网络，但能锁「重试次数 + 文案分流」这条行为契约：
// 直接对 <video> 派发 error 事件（ArtPlayer 的 eventInit 用 addEventListener
// 代理到 video:error），观察 register_media_path 次数与最终文案。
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

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const baseProps = {
  filePath: "/tmp/clip.mp4",
  url: "media://localhost/tmp/clip.mp4",
  fileKind: "video" as const,
};

function mediaRegisters(): number {
  return invokeMock.mock.calls.filter((c) => c[0] === "register_media_path")
    .length;
}

/** 对播放器内的 <video> 派发 error（ArtPlayer 代理为 video:error）。 */
function emitVideoError(code?: number): void {
  const video = document.querySelector("video");
  if (!video) throw new Error("no <video> mounted");
  if (code != null) {
    Object.defineProperty(video, "error", {
      configurable: true,
      value: { code },
    });
  }
  video.dispatchEvent(new Event("error"));
}

describe("#2374 VideoPlayer media:// 失败重试与文案分流", () => {
  it("media:// 连续失败：重登记重试 2 次后才落 access 文案", async () => {
    const { container } = render(<VideoPlayer {...baseProps} />);
    await waitFor(() => {
      expect(container.querySelector(".art-video-player")).not.toBeNull();
    });
    // 首次注册（起播前）已发生 1 次。
    const baseline = mediaRegisters();

    // 第一次失败 → 第 1 次重试（立即）。
    emitVideoError();
    await waitFor(() => {
      expect(mediaRegisters()).toBe(baseline + 1);
    });

    // 第二次失败 → 第 2 次重试（退避 600ms 后）。
    emitVideoError();
    await waitFor(
      () => {
        expect(mediaRegisters()).toBe(baseline + 2);
      },
      { timeout: 2000 },
    );

    // 第三次失败 → 不再重试，落 access 文案。
    emitVideoError();
    await waitFor(() => {
      expect(container.textContent).toContain("不可访问");
    });
    expect(mediaRegisters()).toBe(baseline + 2);
    expect(container.textContent).not.toContain("可能编码不受支持");
  }, 8000);

  it("video.error.code=3（解码失败）→ codec 文案，不重试", async () => {
    const { container } = render(<VideoPlayer {...baseProps} />);
    await waitFor(() => {
      expect(container.querySelector(".art-video-player")).not.toBeNull();
    });
    const baseline = mediaRegisters();
    emitVideoError(3);
    await waitFor(() => {
      expect(container.textContent).toContain("编码不受支持");
    });
    // 解码失败不该再走 media:// 重登记。
    expect(mediaRegisters()).toBe(baseline);
  });

  it("media:// + code=4（404）→ 重登记重试，用尽后落 access 文案而非编码不支持", async () => {
    const { container } = render(<VideoPlayer {...baseProps} />);
    await waitFor(() => {
      expect(container.querySelector(".art-video-player")).not.toBeNull();
    });
    const baseline = mediaRegisters();

    // code=4 是 media:// 404 的浏览器表现：仍应重登记重试。
    emitVideoError(4);
    await waitFor(() => {
      expect(mediaRegisters()).toBe(baseline + 1);
    });

    emitVideoError(4);
    await waitFor(
      () => {
        expect(mediaRegisters()).toBe(baseline + 2);
      },
      { timeout: 2000 },
    );

    // 重试耗尽 → access 文案，绝不落「编码不受支持」。
    emitVideoError(4);
    await waitFor(() => {
      expect(container.textContent).toContain("不可访问");
    });
    expect(mediaRegisters()).toBe(baseline + 2);
    expect(container.textContent).not.toContain("编码不受支持");
  }, 8000);

  it("远程 http 失败不重试，按 network 文案分流", async () => {
    const { container } = render(<VideoPlayer {...baseProps} url="https://a.com/c.mp4" />);
    await waitFor(() => {
      expect(container.querySelector(".art-video-player")).not.toBeNull();
    });
    const baseline = mediaRegisters();
    const video = document.querySelector("video")!;
    Object.defineProperty(video, "error", {
      configurable: true,
      value: { code: 2 },
    });
    Object.defineProperty(video, "networkState", {
      configurable: true,
      value: 3,
    });
    video.dispatchEvent(new Event("error"));
    await waitFor(() => {
      expect(container.textContent).toContain("网络中断");
    });
    expect(mediaRegisters()).toBe(baseline);
  });
});
