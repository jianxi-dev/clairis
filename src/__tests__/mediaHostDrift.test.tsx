/**
 * 宿主 rect 跟随（#2371 / #2373 / round-8 布局位移）。
 *
 * #2373：readSlotRect/readPaneRect 用视口相对坐标，滚动时占位在动、覆盖层
 * 不动 → 漂移。宿主须监听 scroll（捕获阶段吃内滚容器）并重算 rect。
 * #2371：首帧 slot 可能尚未布局（rect 为 0 → readXxxRect 返回 null →
 * offscreen），此后无事件触发重算 → 黑屏。宿主须有首帧 rAF 兜底。
 * round-8：占位尺寸不变、仅被上方内容推着移动时 ResizeObserver 不触发，
 * 覆盖层停在旧 rect。宿主须同时观察内容区 / `.cm-content` 等布局祖先。
 *
 * jsdom 无布局：getBoundingClientRect 恒 0，故对 pane / slot 打桩。
 */
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, act, waitFor } from "@testing-library/react";
import MediaPlayerHost from "../components/Content/MediaPlayerHost";
import { mediaPlayer } from "../components/Content/mediaPlayerState";
import { useEditorStore } from "../stores/editorStore";

/** 记录被 observe 的元素，并允许手动触发回调（模拟祖先尺寸变化）。 */
class RecordingResizeObserver {
  static instances: RecordingResizeObserver[] = [];
  observed: Element[] = [];
  constructor(private readonly cb: ResizeObserverCallback) {
    RecordingResizeObserver.instances.push(this);
  }
  observe(el: Element): void {
    this.observed.push(el);
  }
  unobserve(): void {}
  disconnect(): void {}
  fire(): void {
    this.cb([], this as unknown as ResizeObserver);
  }
}

beforeEach(() => {
  mediaPlayer.stop();
  useEditorStore.getState().reset();
  document.body.innerHTML = "";
  RecordingResizeObserver.instances = [];
  vi.stubGlobal("ResizeObserver", RecordingResizeObserver);
});

afterEach(() => {
  mediaPlayer.stop();
  useEditorStore.getState().reset();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

function rectOf(
  el: HTMLElement,
  left: number,
  top: number,
  w: number,
  h: number,
): void {
  el.getBoundingClientRect = () =>
    ({
      left,
      top,
      right: left + w,
      bottom: top + h,
      width: w,
      height: h,
      x: left,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
}

function mountPaneWithSlot(): { slot: HTMLElement; pane: HTMLElement } {
  const pane = document.createElement("div");
  pane.setAttribute("data-pane-id", "pane-1");
  const header = document.createElement("div");
  const content = document.createElement("div");
  const slot = document.createElement("div");
  slot.setAttribute("data-media-slot", "pane-1");
  content.appendChild(slot);
  pane.appendChild(header);
  pane.appendChild(content);
  document.body.appendChild(pane);
  // pane 内容区在宿主父容器内 (0,0)；slot 在内容区 (24, 24) 尺寸 320×180。
  rectOf(pane, 0, 0, 800, 600);
  rectOf(header, 0, 0, 800, 40);
  rectOf(content, 0, 0, 800, 600);
  rectOf(slot, 24, 24, 320, 180);
  return { slot, pane };
}

describe("MediaPlayerHost rect 跟随（#2373 / #2371）", () => {
  it("滚动内容区后覆盖层 rect 跟随占位（scroll 捕获重算）", async () => {
    const { slot } = mountPaneWithSlot();
    act(() => {
      mediaPlayer.show({
        filePath: "/tmp/clip.mp4",
        url: "media://localhost/tmp/clip.mp4",
        fileKind: "video",
        paneId: "pane-1",
        embedded: true,
      });
    });
    const { container } = render(<MediaPlayerHost />);
    const host = container.querySelector<HTMLElement>("[data-media-pane]")!;
    expect(host).not.toBeNull();
    await waitFor(() => {
      expect(host.style.left).toBe("24px");
      expect(host.style.top).toBe("24px");
    });

    // 模拟内容区滚动：占位随滚动上移 120px，覆盖层须跟着上移。
    rectOf(slot, 24, -96, 320, 180);
    const scroller = document.createElement("div");
    scroller.className = "content-scroll";
    document.body.appendChild(scroller);
    act(() => {
      scroller.dispatchEvent(new Event("scroll", { bubbles: false }));
    });
    await waitFor(() => {
      expect(host.style.left).toBe("24px");
      expect(host.style.top).toBe("-96px");
    });
  });

  it("滚动位移小于 0.5px 时不重复写回（#2465 阈值去重）", async () => {
    const { slot } = mountPaneWithSlot();
    act(() => {
      mediaPlayer.show({
        filePath: "/tmp/clip.mp4",
        url: "media://localhost/tmp/clip.mp4",
        fileKind: "video",
        paneId: "pane-1",
        embedded: true,
      });
    });
    const { container } = render(<MediaPlayerHost />);
    const host = container.querySelector<HTMLElement>("[data-media-pane]")!;
    await waitFor(() => {
      expect(host.style.left).toBe("24px");
      expect(host.style.top).toBe("24px");
    });

    // 亚像素位移（0.3px）→ 视为等价，不触发重渲染；left/top 不变。
    rectOf(slot, 24.3, 24.3, 320, 180);
    const scroller = document.createElement("div");
    scroller.className = "content-scroll";
    document.body.appendChild(scroller);
    act(() => {
      scroller.dispatchEvent(new Event("scroll", { bubbles: false }));
    });
    // 等待一帧让 rAF 有机会跑；阈值命中则不更新。
    await new Promise((r) => setTimeout(r, 30));
    expect(host.style.left).toBe("24px");
    expect(host.style.top).toBe("24px");

    // 超过阈值（1px）→ 写回。
    rectOf(slot, 25, 25, 320, 180);
    act(() => {
      scroller.dispatchEvent(new Event("scroll", { bubbles: false }));
    });
    await waitFor(() => {
      expect(host.style.left).toBe("25px");
      expect(host.style.top).toBe("25px");
    });
  });

  it("首帧 rect 为 0 时 rAF 兜底重试，覆盖层最终进入视口（#2371）", async () => {
    const { slot } = mountPaneWithSlot();
    // 首帧前把占位压成 0 尺寸，模拟布局未完成。
    rectOf(slot, 0, 0, 0, 0);
    act(() => {
      mediaPlayer.show({
        filePath: "/tmp/clip.mp4",
        url: "media://localhost/tmp/clip.mp4",
        fileKind: "video",
        paneId: "pane-1",
        embedded: true,
      });
    });
    const { container } = render(<MediaPlayerHost />);
    const host = container.querySelector<HTMLElement>("[data-media-pane]")!;
    // 首帧 update 读到 0 → offscreen。
    expect(host.style.left).toBe("-99999px");
    // 布局落定后恢复尺寸，rAF 兜底应把它拉回视口。
    rectOf(slot, 24, 24, 320, 180);
    await waitFor(() => {
      expect(host.style.left).toBe("24px");
      expect(host.style.top).toBe("24px");
    });
  });

  it("观察内容区等布局祖先：祖先尺寸变化即重算（round-8 布局位移）", async () => {
    const { slot, pane } = mountPaneWithSlot();
    const content = pane.children[1] as HTMLElement;
    act(() => {
      mediaPlayer.show({
        filePath: "/tmp/clip.mp4",
        url: "media://localhost/tmp/clip.mp4",
        fileKind: "video",
        paneId: "pane-1",
        embedded: true,
      });
    });
    const { container } = render(<MediaPlayerHost />);
    const host = container.querySelector<HTMLElement>("[data-media-pane]")!;
    await waitFor(() => {
      expect(host.style.top).toBe("24px");
    });

    // 内容区（布局祖先）必须被观察，否则上方内容变化推走占位时不会重算。
    const observed = RecordingResizeObserver.instances.flatMap(
      (ro) => ro.observed,
    );
    expect(observed).toContain(content);

    // 占位尺寸不变、仅被上方内容推着下移 100px（无 scroll / 无 slot resize）。
    rectOf(slot, 24, 124, 320, 180);
    act(() => {
      for (const ro of RecordingResizeObserver.instances) ro.fire();
    });
    await waitFor(() => {
      expect(host.style.top).toBe("124px");
    });
  });

  it("编辑态观察 .cm-content：正文高度变化即重算（round-8）", async () => {
    const pane = document.createElement("div");
    pane.setAttribute("data-pane-id", "pane-1");
    const header = document.createElement("div");
    const content = document.createElement("div");
    const scroller = document.createElement("div");
    scroller.className = "cm-scroller";
    const cmContent = document.createElement("div");
    cmContent.className = "cm-content";
    const slot = document.createElement("div");
    slot.setAttribute("data-media-slot", "pane-1");
    slot.setAttribute("data-media-from", "42");
    cmContent.appendChild(slot);
    scroller.appendChild(cmContent);
    content.appendChild(scroller);
    pane.appendChild(header);
    pane.appendChild(content);
    document.body.appendChild(pane);
    rectOf(pane, 0, 0, 800, 600);
    rectOf(header, 0, 0, 800, 40);
    rectOf(content, 0, 0, 800, 600);
    rectOf(scroller, 0, 0, 800, 600);
    rectOf(cmContent, 0, 0, 800, 600);
    rectOf(slot, 24, 24, 320, 180);

    act(() => {
      mediaPlayer.show({
        filePath: "/tmp/clip.mp4",
        url: "media://localhost/tmp/clip.mp4",
        fileKind: "video",
        paneId: "pane-1",
        embedded: true,
        slotKey: "42",
      });
    });
    const { container } = render(<MediaPlayerHost />);
    const host = container.querySelector<HTMLElement>("[data-media-pane]")!;
    await waitFor(() => {
      expect(host.style.top).toBe("24px");
    });

    const observed = RecordingResizeObserver.instances.flatMap(
      (ro) => ro.observed,
    );
    expect(observed).toContain(cmContent);

    // 正文上方插入内容：.cm-content 变高，占位被推下 200px。
    rectOf(cmContent, 0, 0, 800, 800);
    rectOf(slot, 24, 224, 320, 180);
    act(() => {
      for (const ro of RecordingResizeObserver.instances) ro.fire();
    });
    await waitFor(() => {
      expect(host.style.top).toBe("224px");
    });
  });
});
