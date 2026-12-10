/**
 * 停播即断流（#2372）。
 *
 * Web Audio 频谱通路的 AudioContext 独立于 video.pause()：art.pause() 在已
 * 暂停态不派发 video:pause → onPause 的 suspend 不保证执行 → 残留声音。
 * 卸载 cleanup 须显式 suspend + close audioCtx，不依赖事件时序。
 */
import { describe, it, expect, afterEach, vi, beforeEach } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    setDecorations: vi.fn(async () => {}),
    setFullscreen: vi.fn(async () => {}),
    isFullscreen: vi.fn(async () => false),
    onResized: vi.fn(async () => () => {}),
  }),
}));

import VideoPlayer from "../components/Content/VideoPlayer";

const suspendSpy = vi.fn(async () => {});
const closeSpy = vi.fn(async () => {});
const resumeSpy = vi.fn(async () => {});

class FakeAudioContext {
  state = "running" as AudioContextState;
  destination = {};
  createAnalyser() {
    return { fftSize: 0, frequencyBinCount: 128, connect() {}, disconnect() {}, getByteFrequencyData() {} };
  }
  createGain() {
    return { gain: { value: 1 }, connect() {}, disconnect() {} };
  }
  createMediaElementSource() {
    return { connect() {}, disconnect() {} };
  }
  resume() {
    resumeSpy();
    this.state = "running";
  }
  suspend() {
    suspendSpy();
    this.state = "suspended";
  }
  close() {
    closeSpy();
    this.state = "closed";
  }
}

beforeEach(() => {
  suspendSpy.mockClear();
  closeSpy.mockClear();
  resumeSpy.mockClear();
  Object.defineProperty(window, "AudioContext", {
    writable: true,
    configurable: true,
    value: FakeAudioContext,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const baseProps = {
  filePath: "/tmp/song.mp3",
  url: "media://localhost/tmp/song.mp3",
  fileKind: "audio" as const,
};

describe("VideoPlayer 停播即断流（#2372）", () => {
  it("卸载时暂停媒体（art.pause，避免残留声音）", async () => {
    const { container } = render(<VideoPlayer {...baseProps} />);
    await waitFor(() => {
      expect(container.querySelector(".art-video-player")).not.toBeNull();
    });
    const video = container.querySelector("video");
    expect(video).not.toBeNull();
    const pauseSpy = vi.spyOn(video!, "pause");
    cleanup();
    expect(pauseSpy).toHaveBeenCalled();
  });

  it("卸载时显式 suspend + close AudioContext（不依赖 video:pause 事件）", async () => {
    const { container } = render(<VideoPlayer {...baseProps} />);
    await waitFor(() => {
      expect(container.querySelector(".art-video-player")).not.toBeNull();
    });
    // 触发 video:play 让频谱 effect 建 AudioContext（setupAudio）。
    const video = container.querySelector("video")!;
    video.dispatchEvent(new Event("play"));
    await waitFor(() => {
      expect(resumeSpy).toHaveBeenCalled();
    });
    cleanup();
    expect(suspendSpy).toHaveBeenCalled();
    expect(closeSpy).toHaveBeenCalled();
  });
});
