/**
 * 预览态内嵌视频注册带块级 key（#2743）。
 *
 * 预览态与编辑态对同一视频块必须共用同一 mediaKey（`paneId@from`）：
 * 预览→编辑切换时旧播放器实例被复用，rect 连续，不再走「首帧 slot 未布局 →
 * 屏外 → rAF 兜底」的跳变（真机「视频画面漂移、浮层错位压住正文」）。
 */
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

import { hydratePreviewMediaSlots } from "../components/Content/mediaSlotHydrate";
import { mediaPlayer } from "../components/Content/mediaPlayerState";

afterEach(() => {
  cleanup();
  mediaPlayer.stop();
  document.body.innerHTML = "";
});

describe("预览态内嵌视频注册（#2743）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
    mediaPlayer.stop();
    document.body.innerHTML = "";
  });

  function mountSlot(): HTMLElement {
    const pane = document.createElement("div");
    pane.setAttribute("data-pane-id", "pane-1");
    const slot = document.createElement("div");
    slot.className = "preview-media-slot";
    slot.dataset.mediaKind = "video";
    slot.dataset.mediaSrc =
      "media://localhost/tmp/assets/clip.mp4";
    pane.appendChild(slot);
    document.body.appendChild(pane);
    return slot;
  }

  it("注册到 mediaPlayer 时带 slotKey（与编辑态同 key）", async () => {
    const slot = mountSlot();
    hydratePreviewMediaSlots(
      document.body,
      undefined,
      () => "42",
    );
    await waitFor(() => {
      const src = mediaPlayer
        .getState()
        .sources.find((s) => s.paneId === "pane-1");
      expect(src).toBeTruthy();
      expect(src!.slotKey).toBe("42");
      expect(src!.embedded).toBe(true);
    });
  });

  it("slotKey 缺省（解析不出引用）时退化为单占位 key", async () => {
    const slot = mountSlot();
    hydratePreviewMediaSlots(document.body, undefined, () => null);
    await waitFor(() => {
      const src = mediaPlayer
        .getState()
        .sources.find((s) => s.paneId === "pane-1");
      expect(src).toBeTruthy();
      expect(src!.slotKey).toBeUndefined();
    });
  });
});
