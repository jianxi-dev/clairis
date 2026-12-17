/**
 * 编辑态视频占位注册（video-embed-artplayer / #2254）。
 *
 * 契约：widget 出占位（data-media-slot / data-media-src / data-media-from），
 * 伴生插件扫 DOM 注册到 mediaPlayer（embedded=true）；占位移除时按源所属文档
 * 是否仍打开分流 minimize / destroy。同格多块按 slotKey 区分，互不覆盖。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import {
  editorDecorations,
  resetDecorationGuards,
} from "../../editors/decorations";
import { mediaPlayer } from "../../components/Content/mediaPlayerState";
import { resetEditMediaSlotsForTest } from "../../editors/decorations/mediaSlot";

function installPolyfills(): void {
  if (typeof globalThis.requestAnimationFrame !== "function") {
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
      setTimeout(() => cb(performance.now()), 16)) as unknown as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) =>
      clearTimeout(id)) as unknown as typeof cancelAnimationFrame;
  }
  if (typeof globalThis.ResizeObserver === "function") {
    globalThis.ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    } as unknown as typeof ResizeObserver;
  }
}

function makeSlot(
  paneId: string,
  from: string,
  src: string,
): HTMLElement {
  const el = document.createElement("div");
  el.setAttribute("data-media-slot", paneId);
  el.setAttribute("data-media-src", src);
  el.setAttribute("data-media-from", from);
  return el;
}

describe("编辑态视频占位注册（#2254）", () => {
  let parent: HTMLElement;
  let view: EditorView | null = null;

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    resetEditMediaSlotsForTest();
    mediaPlayer.stop();
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    view?.destroy();
    view = null;
    parent.remove();
    resetEditMediaSlotsForTest();
    mediaPlayer.stop();
  });

  it("widget 占位带注册所需 data 属性", () => {
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "![clip](clip.mp4)",
        extensions: [
          markdown(),
          editorDecorations({
            resolveImage: () => "media://localhost/tmp/clip.mp4",
            paneId: "pane-1",
          }),
        ],
      }),
    });
    const slot = view.dom.querySelector<HTMLElement>(".cm-media-widget");
    expect(slot).not.toBeNull();
    expect(slot!.getAttribute("data-media-slot")).toBe("pane-1");
    expect(slot!.getAttribute("data-media-src")).toBe(
      "media://localhost/tmp/clip.mp4",
    );
    expect(slot!.getAttribute("data-media-from")).toBe("0");
  });

  it("占位注册到 mediaPlayer（embedded + paneId + slotKey）", async () => {
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "![clip](clip.mp4)",
        extensions: [
          markdown(),
          editorDecorations({
            resolveImage: () => "media://localhost/tmp/clip.mp4",
            paneId: "pane-1",
          }),
        ],
      }),
    });
    await vi.waitFor(() => {
      const src = mediaPlayer
        .getState()
        .sources.find((s) => s.paneId === "pane-1");
      expect(src).toBeTruthy();
      expect(src!.embedded).toBe(true);
      expect(src!.slotKey).toBe("0");
      expect(src!.url).toBe("media://localhost/tmp/clip.mp4");
    });
  });

  it("同格两个视频块各持一个源（slotKey 区分，互不覆盖）", async () => {
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "![a](a.mp4)\n\n![b](b.mp4)",
        extensions: [
          markdown(),
          editorDecorations({
            resolveImage: (p) => `media://localhost/tmp/${p}`,
            paneId: "pane-1",
          }),
        ],
      }),
    });
    await vi.waitFor(() => {
      const paneSources = mediaPlayer
        .getState()
        .sources.filter((s) => s.paneId === "pane-1");
      expect(paneSources).toHaveLength(2);
      expect(new Set(paneSources.map((s) => s.slotKey))).toEqual(
        new Set(["0", "13"]),
      );
    });
  });

  it("eq 纳入 _from（CM6 两段式）：偏移漂移命中 updateDOM，占位 DOM 不重建", () => {
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "![clip](clip.mp4)",
        extensions: [
          markdown(),
          editorDecorations({
            resolveImage: () => "media://localhost/tmp/clip.mp4",
            paneId: "pane-1",
          }),
        ],
      }),
    });
    const slot = view.dom.querySelector<HTMLElement>(".cm-media-widget")!;
    const before = slot;
    // 在上方插入一行：媒体引用偏移漂移，但业务内容不变。
    view.dispatch({ changes: { from: 0, insert: "新行\n" } });
    view.requestMeasure();
    const after = view.dom.querySelector<HTMLElement>(".cm-media-widget");
    expect(after).toBe(before);
    expect(after!.getAttribute("data-media-from")).toBe("3");
  });

  it("占位注册后源 URL 变化才更新（重复注册不重复 show）", async () => {
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "![clip](clip.mp4)",
        extensions: [
          markdown(),
          editorDecorations({
            resolveImage: () => "media://localhost/tmp/clip.mp4",
            paneId: "pane-1",
          }),
        ],
      }),
    });
    await vi.waitFor(() => {
      expect(
        mediaPlayer.getState().sources.some((s) => s.paneId === "pane-1"),
      ).toBe(true);
    });
    const first = mediaPlayer
      .getState()
      .sources.find((s) => s.paneId === "pane-1");
    view.dispatch({ changes: { from: 0, insert: "" } });
    await vi.waitFor(() => {
      const second = mediaPlayer
        .getState()
        .sources.find((s) => s.paneId === "pane-1");
      expect(second).toBe(first);
    });
  });

  it("占位移除（块被删）→ 销毁该源（#2376：源不再残留）", async () => {
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "![clip](clip.mp4)",
        extensions: [
          markdown(),
          editorDecorations({
            resolveImage: () => "media://localhost/tmp/clip.mp4",
            paneId: "pane-1",
          }),
        ],
      }),
    });
    await vi.waitFor(() => {
      expect(
        mediaPlayer.getState().sources.some((s) => s.paneId === "pane-1"),
      ).toBe(true);
    });
    view.dispatch({ changes: { from: 0, to: 16 } });
    await vi.waitFor(() => {
      expect(
        mediaPlayer.getState().sources.some((s) => s.paneId === "pane-1"),
      ).toBe(false);
    });
  });

  it("无 paneId（嵌套容器编辑器）→ 不注册，占位仍渲染", () => {
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "![clip](clip.mp4)",
        extensions: [
          markdown(),
          editorDecorations({
            resolveImage: () => "media://localhost/tmp/clip.mp4",
          }),
        ],
      }),
    });
    const slot = view.dom.querySelector<HTMLElement>(".cm-media-widget");
    expect(slot).not.toBeNull();
    expect(slot!.getAttribute("data-media-slot")).toBe("");
    expect(mediaPlayer.getState().sources).toHaveLength(0);
  });
});

describe("视频块选中态（#2745）", () => {
  let parent: HTMLElement;
  let view: EditorView | null = null;

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    resetEditMediaSlotsForTest();
    mediaPlayer.stop();
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    view?.destroy();
    view = null;
    parent.remove();
    resetEditMediaSlotsForTest();
    mediaPlayer.stop();
  });

  function rectOf(el: HTMLElement, l: number, t: number, w: number, h: number): void {
    el.getBoundingClientRect = () =>
      ({
        left: l,
        top: t,
        right: l + w,
        bottom: t + h,
        width: w,
        height: h,
        x: l,
        y: t,
        toJSON: () => ({}),
      }) as DOMRect;
  }

  function openEditor(): HTMLElement {
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "![clip](clip.mp4)",
        extensions: [
          markdown(),
          editorDecorations({
            resolveImage: () => "media://localhost/tmp/clip.mp4",
            paneId: "pane-1",
          }),
        ],
      }),
    });
    const slot = view.dom.querySelector<HTMLElement>(
      '.cm-media-widget[data-media-kind="video"]',
    )!;
    rectOf(slot, 100, 200, 640, 360);
    return slot;
  }

  it("点击选中后指针移出块不清除选中（#2745：选中保持到点外部）", () => {
    const slot = openEditor();
    slot.dispatchEvent(
      new MouseEvent("click", { bubbles: true, clientX: 400, clientY: 380 }),
    );
    expect(slot.dataset.selected).toBe("true");

    document.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        clientX: 10,
        clientY: 10,
      }),
    );
    expect(slot.dataset.selected).toBe("true");
  });

  it("点击块外清除选中", () => {
    const slot = openEditor();
    slot.dispatchEvent(
      new MouseEvent("click", { bubbles: true, clientX: 400, clientY: 380 }),
    );
    expect(slot.dataset.selected).toBe("true");

    document.body.dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    expect(slot.dataset.selected).toBe("false");
  });

  it("点击画面左右空白（命中盒 ::before 区）不选中视频", () => {
    const slot = openEditor();
    // 命中盒向左右各伸半行；真实容器 rect 为 100..740。点击 rect 左侧空白。
    slot.dispatchEvent(
      new MouseEvent("click", { bubbles: true, clientX: 40, clientY: 380 }),
    );
    expect(slot.dataset.selected).toBe("false");

    // 点击 rect 内才选中。
    slot.dispatchEvent(
      new MouseEvent("click", { bubbles: true, clientX: 400, clientY: 380 }),
    );
    expect(slot.dataset.selected).toBe("true");
  });

  it("视频占位 mousedown 被 preventDefault（防 CM6 光标/滚动跳动）", () => {
    const slot = openEditor();
    const event = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      clientX: 400,
      clientY: 380,
    });
    slot.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("点击命中盒带外（widget 内、容器 rect 外）清除选中（round-10）", () => {
    const slot = openEditor();
    slot.dispatchEvent(
      new MouseEvent("click", { bubbles: true, clientX: 400, clientY: 380 }),
    );
    expect(slot.dataset.selected).toBe("true");

    // 命中盒 ::before 向左右各伸 50vw：点击落在 widget 上、容器 rect 之外。
    // 冒泡到 document 的处理器按真实 rect 判定为「点外面」。
    document.body.dispatchEvent(
      new MouseEvent("click", { bubbles: true, clientX: 40, clientY: 380 }),
    );
    expect(slot.dataset.selected).toBe("false");
  });

  it("点击容器 rect 内保留选中（不误清除）", () => {
    const slot = openEditor();
    slot.dispatchEvent(
      new MouseEvent("click", { bubbles: true, clientX: 400, clientY: 380 }),
    );
    expect(slot.dataset.selected).toBe("true");

    slot.dispatchEvent(
      new MouseEvent("click", { bubbles: true, clientX: 700, clientY: 220 }),
    );
    expect(slot.dataset.selected).toBe("true");
  });

  it("双击视频占位：拦截默认行为与冒泡，并保持选中（round-10）", () => {
    const slot = openEditor();
    const event = new MouseEvent("dblclick", {
      bubbles: true,
      cancelable: true,
      clientX: 400,
      clientY: 380,
    });
    slot.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(slot.dataset.selected).toBe("true");
  });

  it("双击画面左右空白（命中盒 ::before 区）不选中视频（round-11）", () => {
    const slot = openEditor();
    // 先清掉上一测试遗留的模块级选中态（selectedMediaFrom 跨测试存活）。
    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(slot.dataset.selected).toBe("false");

    // 命中盒向左右各伸半行；真实容器 rect 为 100..740。双击 rect 左侧空白。
    const outside = new MouseEvent("dblclick", {
      bubbles: true,
      cancelable: true,
      clientX: 40,
      clientY: 380,
    });
    slot.dispatchEvent(outside);
    expect(slot.dataset.selected).toBe("false");
    // 矩形外不拦截默认行为，交给 document 的点击外部逻辑。
    expect(outside.defaultPrevented).toBe(false);

    // 双击 rect 内才选中。
    const inside = new MouseEvent("dblclick", {
      bubbles: true,
      cancelable: true,
      clientX: 400,
      clientY: 380,
    });
    slot.dispatchEvent(inside);
    expect(slot.dataset.selected).toBe("true");
    expect(inside.defaultPrevented).toBe(true);
  });
});
