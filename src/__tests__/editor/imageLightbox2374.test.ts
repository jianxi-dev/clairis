/**
 * E-24 / E-30：编辑态双击图片打开「上版」放大查看层。
 *
 * 契约：双击 `.cm-image-widget` → 出现 `[data-testid="img-maximize"]`；
 * Esc / 点关闭按钮 / 点遮罩关闭；文档全程不变；裁剪会话期间双击不介入。
 * 工具条与独立图片查看器统一（十一轮）：顶部居中 image-viewer-bar，控件为
 * 缩小 / 百分比（点击+双击复位）/ 放大 / 左旋 / 右旋 / 下载 / 关闭，多图时
 * 含上一张 / 索引 / 下一张；无「恢复原始尺寸」按钮。缩放走 transform-only。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import {
  editorDecorations,
  resetDecorationGuards,
  type EditorDecorationsOptions,
} from "../../editors/decorations";
import { deselectImage } from "../../editors/decorations/imageToolbar";
import type { ImageResolver } from "../../editors/decorations/image";

function installPolyfills(): void {
  if (typeof globalThis.requestAnimationFrame !== "function") {
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
      setTimeout(
        () => cb(performance.now()),
        16,
      )) as unknown as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) =>
      clearTimeout(id)) as unknown as typeof cancelAnimationFrame;
  }
  if (typeof globalThis.ResizeObserver !== "function") {
    globalThis.ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    } as unknown as typeof ResizeObserver;
  }
  // jsdom 的 keydown 派发到 window 时不冒泡进 document 捕获监听；直接派发到
  // document，验证放大层自己的 Escape 处理。
}

function pressEscape(): void {
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
}

function flushRaf(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

const stubResolver: ImageResolver = (path: string) =>
  path === "photo.png" ? "data:image/png;base64,abc123" : null;

function overlay(): HTMLElement | null {
  return document.querySelector('[data-testid="img-maximize"]');
}

describe("E-24 编辑态双击图片放大查看层", () => {
  let parent: HTMLElement;
  let view: EditorView | null = null;

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    view?.destroy();
    view = null;
    parent?.remove();
    document.querySelector('[data-testid="img-maximize"]')?.remove();
    deselectImage();
    resetDecorationGuards();
  });

  function createEditor(
    doc: string,
    options?: EditorDecorationsOptions,
  ): EditorView {
    return new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: [markdown(), editorDecorations(options)],
      }),
    });
  }

  it("双击图片打开放大层，Esc 关闭且文档不变", () => {
    const doc = "![alt](photo.png)";
    view = createEditor(doc, { resolveImage: stubResolver });
    const widget = view.dom.querySelector(".cm-image-widget") as HTMLElement;
    expect(widget).not.toBeNull();

    widget.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const el = overlay();
    expect(el).not.toBeNull();
    expect(el?.querySelector("img")?.getAttribute("src")).toBe(
      "data:image/png;base64,abc123",
    );
    expect(el?.querySelector("img")?.getAttribute("alt")).toBe("alt");

    pressEscape();
    expect(overlay()).toBeNull();
    expect(view.state.doc.toString()).toBe(doc);
  });

  it("点关闭按钮关闭放大层", () => {
    view = createEditor("![alt](photo.png)", { resolveImage: stubResolver });
    const widget = view.dom.querySelector(".cm-image-widget") as HTMLElement;
    widget.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const closeBtn = overlay()!.querySelector(
      '[data-testid="img-max-close"]',
    ) as HTMLElement;
    expect(closeBtn.getAttribute("aria-label")).toBe("关闭预览");
    closeBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(overlay()).toBeNull();
  });

  it("点遮罩关闭放大层", () => {
    view = createEditor("![alt](photo.png)", { resolveImage: stubResolver });
    const widget = view.dom.querySelector(".cm-image-widget") as HTMLElement;
    widget.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const el = overlay()!;
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    // 点背景走 250ms 延迟关闭（等 dblclick 窗口）。
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        expect(overlay()).toBeNull();
        resolve();
      }, 300);
    });
  });

  it("解析不出 URL 的图片双击不打开放大层", () => {
    view = createEditor("![alt](missing.png)", { resolveImage: stubResolver });
    const widget = view.dom.querySelector(".cm-image-widget") as HTMLElement;
    widget.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(overlay()).toBeNull();
  });

  it("开新放大层先关旧放大层（单例）", () => {
    view = createEditor("![a](photo.png)\n\n![b](photo.png)", {
      resolveImage: stubResolver,
    });
    const widgets = view.dom.querySelectorAll(
      ".cm-image-widget",
    ) as NodeListOf<HTMLElement>;
    expect(widgets.length).toBe(2);
    widgets[0]!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(document.querySelectorAll('[data-testid="img-maximize"]').length).toBe(1);
    widgets[1]!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(document.querySelectorAll('[data-testid="img-maximize"]').length).toBe(1);
  });

  function openOverlay(): HTMLElement {
    view = createEditor("![alt](photo.png)", { resolveImage: stubResolver });
    const widget = view.dom.querySelector(".cm-image-widget") as HTMLElement;
    widget.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    return overlay()!;
  }

  function tool(testid: string): HTMLElement {
    return overlay()!.querySelector(
      `[data-testid="${testid}"]`,
    ) as HTMLElement;
  }

  it("工具条与独立查看器统一：顶部居中 image-viewer-bar，控件齐全且无恢复原始尺寸", () => {
    openOverlay();
    // 顶部居中结构：controls > hotzone > bar。
    expect(tool("img-max-controls")).not.toBeNull();
    expect(
      overlay()!.querySelector(".image-viewer-controls"),
    ).not.toBeNull();
    expect(overlay()!.querySelector(".image-viewer-hotzone")).not.toBeNull();
    expect(overlay()!.querySelector(".image-viewer-bar")).not.toBeNull();
    // 控件齐全。
    expect(tool("img-max-zoom-out")).not.toBeNull();
    expect(tool("img-max-zoom-in")).not.toBeNull();
    expect(tool("img-max-scale")).not.toBeNull();
    expect(tool("img-max-rotate-left")).not.toBeNull();
    expect(tool("img-max-rotate-right")).not.toBeNull();
    expect(tool("img-max-download")).not.toBeNull();
    expect(tool("img-max-close")).not.toBeNull();
    // 「恢复原始尺寸」按钮已移除（十一轮用户要求）。
    expect(tool("img-max-reset")).toBeNull();
    expect(tool("img-max-scale").textContent).toBe("100%");
    // 单图模式不出现多图导航。
    expect(tool("img-max-prev")).toBeNull();
    expect(tool("img-max-next")).toBeNull();
  });

  it("放大按钮提高百分比", () => {
    openOverlay();
    tool("img-max-zoom-in").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    expect(tool("img-max-scale").textContent).toBe("108%");
  });

  it("点击百分比复位到 100%", () => {
    openOverlay();
    tool("img-max-zoom-in").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    tool("img-max-scale").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    expect(tool("img-max-scale").textContent).toBe("100%");
  });

  it("双击百分比复位缩放与旋转", async () => {
    openOverlay();
    tool("img-max-zoom-in").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    tool("img-max-rotate-right").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    await flushRaf();
    const img = overlay()!.querySelector("img") as HTMLImageElement;
    expect(img.style.transform).toContain("rotate(90deg)");
    tool("img-max-scale").dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true }),
    );
    await flushRaf();
    expect(tool("img-max-scale").textContent).toBe("100%");
    expect(img.style.transform).toContain("rotate(0deg)");
    expect(img.style.transform).toContain("scale(1)");
  });

  it("左旋/右旋各转 90°，transform 含 rotate", async () => {
    openOverlay();
    const img = overlay()!.querySelector("img") as HTMLImageElement;
    tool("img-max-rotate-right").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    await flushRaf();
    expect(img.style.transform).toContain("rotate(90deg)");
    tool("img-max-rotate-left").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    await flushRaf();
    expect(img.style.transform).toContain("rotate(0deg)");
  });

  it("缩放走 transform-only：布局宽高固定，transform 含 scale", async () => {
    openOverlay();
    const img = overlay()!.querySelector("img") as HTMLImageElement;
    const widthBefore = img.style.width;
    const heightBefore = img.style.height;
    tool("img-max-zoom-in").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    await flushRaf();
    // 布局宽高不变（transform-only）：缩放只写 transform。
    expect(img.style.width).toBe(widthBefore);
    expect(img.style.height).toBe(heightBefore);
    expect(img.style.transform).toContain("scale(");
    expect(img.style.transform).toContain("translate(-50%, -50%)");
  });

  it("多图模式出现上一张 / 索引 / 下一张，索引 1/2", () => {
    view = createEditor("![a](photo.png)\n\n![b](photo.png)", {
      resolveImage: stubResolver,
    });
    const widgets = view.dom.querySelectorAll(
      ".cm-image-widget",
    ) as NodeListOf<HTMLElement>;
    widgets[0]!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(tool("img-max-prev")).not.toBeNull();
    expect(tool("img-max-index")).not.toBeNull();
    expect(tool("img-max-next")).not.toBeNull();
    expect(tool("img-max-index").textContent).toBe("1/2");
    tool("img-max-next").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    expect(tool("img-max-index").textContent).toBe("2/2");
  });

  it("工具条按钮点击不关闭放大层", () => {
    openOverlay();
    tool("img-max-zoom-in").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    expect(overlay()).not.toBeNull();
    tool("img-max-rotate-right").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    expect(overlay()).not.toBeNull();
  });

  it("工具条上双击不关闭放大层", () => {
    openOverlay();
    tool("img-max-controls").dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true }),
    );
    expect(overlay()).not.toBeNull();
  });
});