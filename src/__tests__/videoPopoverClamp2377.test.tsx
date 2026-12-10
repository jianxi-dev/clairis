// @vitest-environment jsdom
// #2377：视频浮层（hints）底缘越出播放器容器。
//
// 真根因（真实浏览器实测确认）：
// - 浮层 `position: absolute`，定位基准是 rootRef（VideoPlayer 根 div，
//   `position: relative`），但 `anchorFor` 用 containerRef（artplayer 父级）
//   的 rect 算 `bottom = cr.bottom - br.top`。
// - rootRef 比 containerRef 高（rootRef 内容溢出，实测差 72px），于是面板
//   底边落在 containerRef 底缘之外 → 越界。
// - 右缘不越：rootRef 与 containerRef 同 left/width，故 left 计算正确。
//
// 修法：`bottom` 改用 rootRef 底缘（定位基准）计算，与 absolute 的基准一致。
import { describe, it, expect, afterEach, vi, beforeEach } from "vitest";
import { cleanup, render, waitFor, fireEvent } from "@testing-library/react";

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

function rect(over: Partial<DOMRect>): DOMRect {
  return {
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    x: 0,
    y: 0,
    toJSON: () => ({}),
    ...over,
  } as DOMRect;
}

const CONTAINER_W = 400;
const CONTAINER_H = 300;
const ROOT_EXTRA_H = 72;
const BTN_W = 24;
const MARGIN = 8;

function installGeometry(): void {
  const art = document.querySelector<HTMLElement>(".art-video-player");
  const btn = document.querySelector<HTMLElement>(".art-control-hints");
  if (!art || !btn) throw new Error("几何探针缺少元素");
  const container = art.parentElement as HTMLElement;
  const root = container.parentElement as HTMLElement;

  container.getBoundingClientRect = () =>
    rect({
      left: 0,
      top: 0,
      right: CONTAINER_W,
      bottom: CONTAINER_H,
      width: CONTAINER_W,
      height: CONTAINER_H,
    });
  root.getBoundingClientRect = () =>
    rect({
      left: 0,
      top: 0,
      right: CONTAINER_W,
      bottom: CONTAINER_H + ROOT_EXTRA_H,
      width: CONTAINER_W,
      height: CONTAINER_H + ROOT_EXTRA_H,
    });
  btn.getBoundingClientRect = () =>
    rect({
      left: CONTAINER_W - BTN_W,
      top: CONTAINER_H - 46,
      right: CONTAINER_W,
      bottom: CONTAINER_H,
      width: BTN_W,
      height: 46,
    });
}

function panelStyle(): { left: number; bottom: number } {
  const panel = document.querySelector<HTMLElement>('[data-testid="hints-panel"]');
  if (!panel) throw new Error("hints 面板未渲染");
  return {
    left: Number.parseFloat(panel.style.left),
    bottom: Number.parseFloat(panel.style.bottom),
  };
}

describe("#2377 hints 浮层底缘不越出容器", () => {
  it("rootRef 高于 containerRef 时，bottom 按 rootRef 底缘算（面板底 ≤ 容器底）", async () => {
    const { container } = render(<VideoPlayer {...baseProps} />);
    await waitFor(() => {
      expect(container.querySelector(".art-video-player")).not.toBeNull();
    });
    const btn = document.querySelector<HTMLElement>(".art-control-hints");
    expect(btn).not.toBeNull();

    installGeometry();
    fireEvent.click(btn!);
    await waitFor(() => {
      expect(document.querySelector('[data-testid="hints-panel"]')).not.toBeNull();
    });

    const { bottom } = panelStyle();
    // 面板底边 = rootRef.bottom - bottom = (CONTAINER_H + ROOT_EXTRA_H) - bottom
    // 期望 ≤ CONTAINER_H（容器底缘）
    const panelBottom = CONTAINER_H + ROOT_EXTRA_H - bottom;
    expect(panelBottom).toBeLessThanOrEqual(CONTAINER_H);
  });
});
