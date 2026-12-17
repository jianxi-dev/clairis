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
import { useStore } from "../stores";
import { createRootLeaf, updateLeaf } from "../lib/paneTree";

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
  useStore.setState({
    tabs: { t1: { id: "t1", path: "/tmp/clip.md" } as never },
    activeTabId: "t1",
    // paneRoot 决定 docOpen（源所属文档是否仍在打开的页签里）：缺省时 round9 的
    // offscreen 语义（rect === null && !docOpen）判文档已关，首帧即屏外。真实
    // 应用里源出现即意味着文档已开，测试须补齐这棵树。
    paneRoot: updateLeaf(createRootLeaf(), "main", {
      tabs: ["t1"],
      activeTabId: "t1",
    }),
  });
  document.body.innerHTML = "";
  RecordingResizeObserver.instances = [];
  vi.stubGlobal("ResizeObserver", RecordingResizeObserver);
});

afterEach(() => {
  mediaPlayer.stop();
  useEditorStore.getState().reset();
  useStore.setState({ tabs: {}, activeTabId: null });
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
    // 首帧 update 读到 0，但文档仍打开（docOpen）→ round9 语义不屏外，
    // 覆盖层停在兜底位置（0,0），由 rAF 兜底在布局落定后拉到占位。
    expect(host.style.left).toBe("0px");
    // 布局落定后恢复尺寸，rAF 兜底应把它拉回视口。
    rectOf(slot, 24, 24, 320, 180);
    await waitFor(() => {
      expect(host.style.left).toBe("24px");
      expect(host.style.top).toBe("24px");
    });
  });

  it("只观察占位本身：占位几何变化即重算（round-10 收缩版）", async () => {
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

    // round-10：只观察占位自身。内容区等布局祖先在滚动虚拟化时反复变化，
    // 观察它们会在滚动中触发重测 → 重渲染 → 真机「视频块颤抖」（已移除）。
    const observed = RecordingResizeObserver.instances.flatMap(
      (ro) => ro.observed,
    );
    expect(observed).toContain(slot);
    expect(observed).not.toContain(content);

    // 占位几何变化（拖宽 / 内容重排）+ RO 回调 → 覆盖层重算对齐。
    rectOf(slot, 24, 124, 420, 236);
    act(() => {
      for (const ro of RecordingResizeObserver.instances) ro.fire();
    });
    await waitFor(() => {
      expect(host.style.top).toBe("124px");
      expect(host.style.width).toBe("420px");
    });
  });

  it("pane 源已探测但占位 rect 为 null → 屏外，不回退 100% 铺满（round-10）", async () => {
    const { slot } = mountPaneWithSlot();
    slot.setAttribute("data-media-from", "0");
    act(() => {
      mediaPlayer.show({
        filePath: "/tmp/clip.mp4",
        url: "media://localhost/tmp/clip.mp4",
        fileKind: "video",
        paneId: "pane-1",
        embedded: true,
        slotKey: "0",
      });
    });
    const { container } = render(<MediaPlayerHost />);
    const host = container.querySelector<HTMLElement>("[data-media-pane]")!;
    await waitFor(() => {
      expect(host.style.left).toBe("24px");
    });

    // 占位被 CM6 虚拟化回收（滚出视口）→ rect 为 null。文档仍打开，
    // 覆盖层保留旧 rect 不抖（#2722），但绝不能回退 100% 铺满
    // （round-10 真机「画面盖住整格 / 压住页签栏」）。
    rectOf(slot, 0, 0, 0, 0);
    const scroller = document.createElement("div");
    scroller.className = "cm-scroller";
    document.body.appendChild(scroller);
    act(() => {
      scroller.dispatchEvent(new Event("scroll", { bubbles: false }));
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(host.style.left).toBe("24px");
    expect(host.style.width).toBe("320px");
  });

  it("预览态嵌入源不走覆盖层；切到编辑态后覆盖层按新占位重测（round-10/11）", async () => {
    const { slot } = mountPaneWithSlot();
    slot.setAttribute("data-media-from", "0");
    // 预览态占位带 .preview-media-slot（round-11：选择器按模式限定）。
    slot.classList.add("preview-media-slot");
    act(() => {
      mediaPlayer.show({
        filePath: "/tmp/clip.mp4",
        url: "media://localhost/tmp/clip.mp4",
        fileKind: "video",
        paneId: "pane-1",
        embedded: true,
        slotKey: "0",
        slotMode: "preview",
      });
    });
    const { container, rerender } = render(<MediaPlayerHost />);
    // 预览态嵌入源由占位内联播放器渲染，overlay 宿主不渲染（round-10）。
    expect(container.querySelector("[data-media-pane]")).toBeNull();

    // 编辑态占位几何不同（更靠下）：切到编辑态后宿主渲染并重测到新 rect。
    slot.classList.remove("preview-media-slot");
    slot.classList.add("cm-media-widget");
    rectOf(slot, 40, 200, 320, 180);
    act(() => {
      mediaPlayer.show({
        filePath: "/tmp/clip.mp4",
        url: "media://localhost/tmp/clip.mp4",
        fileKind: "video",
        paneId: "pane-1",
        embedded: true,
        slotKey: "0",
        slotMode: "edit",
      });
    });
    rerender(<MediaPlayerHost />);
    await waitFor(() => {
      const host = container.querySelector<HTMLElement>("[data-media-pane]");
      expect(host).not.toBeNull();
      expect(host!.style.left).toBe("40px");
      expect(host!.style.top).toBe("200px");
    });
  });

  it("编辑态只观察占位：占位几何变化即重算（round-10 收缩版）", async () => {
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

    // round-10 收缩版：只观察占位自身；不观察格内容容器 / .cm-content
    // （滚动虚拟化时反复变化 → 触发重测 → 真机颤抖）。
    const observed = RecordingResizeObserver.instances.flatMap(
      (ro) => ro.observed,
    );
    expect(observed).toContain(slot);
    expect(observed).not.toContain(content);
    expect(observed).not.toContain(cmContent);

    // 正文上方插入内容：格内容容器变高，占位被推下 200px。
    rectOf(content, 0, 0, 800, 800);
    rectOf(slot, 24, 224, 320, 180);
    act(() => {
      for (const ro of RecordingResizeObserver.instances) ro.fire();
    });
    await waitFor(() => {
      expect(host.style.top).toBe("224px");
    });
  });
});
