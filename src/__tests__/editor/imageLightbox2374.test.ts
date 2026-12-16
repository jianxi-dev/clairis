/**
 * E-24：编辑态双击图片打开放大浮层。
 *
 * 契约：双击 `.cm-image-widget` → 出现 `[data-testid="image-lightbox"]`；
 * Esc / 点遮罩 / 双击浮层 / 点关闭按钮都移除浮层；全程不改文档。
 * 裁剪会话期间双击不介入（归裁剪确认）。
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
}

const stubResolver: ImageResolver = (path: string) =>
  path === "photo.png" ? "data:image/png;base64,abc123" : null;

function lightbox(): HTMLElement | null {
  return document.querySelector('[data-testid="image-lightbox"]');
}

describe("E-24 编辑态双击图片放大浮层", () => {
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
    document.querySelector('[data-testid="image-lightbox"]')?.remove();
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

  it("双击图片打开浮层，Esc 关闭且文档不变", () => {
    const doc = "![alt](photo.png)";
    view = createEditor(doc, { resolveImage: stubResolver });
    const widget = view.dom.querySelector(".cm-image-widget") as HTMLElement;
    expect(widget).not.toBeNull();

    widget.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const overlay = lightbox();
    expect(overlay).not.toBeNull();
    expect(overlay?.querySelector("img")?.getAttribute("src")).toBe(
      "data:image/png;base64,abc123",
    );
    expect(overlay?.querySelector("img")?.getAttribute("alt")).toBe("alt");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(lightbox()).toBeNull();
    expect(view.state.doc.toString()).toBe(doc);
  });

  it("点遮罩关闭浮层", () => {
    view = createEditor("![alt](photo.png)", { resolveImage: stubResolver });
    const widget = view.dom.querySelector(".cm-image-widget") as HTMLElement;
    widget.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(lightbox()).not.toBeNull();

    lightbox()!.dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    expect(lightbox()).toBeNull();
  });

  it("点关闭按钮关闭浮层", () => {
    view = createEditor("![alt](photo.png)", { resolveImage: stubResolver });
    const widget = view.dom.querySelector(".cm-image-widget") as HTMLElement;
    widget.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const closeBtn = lightbox()!.querySelector(
      ".cm-image-lightbox-close",
    ) as HTMLElement;
    expect(closeBtn.getAttribute("aria-label")).toBe("关闭");
    closeBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(lightbox()).toBeNull();
  });

  it("双击浮层关闭浮层", () => {
    view = createEditor("![alt](photo.png)", { resolveImage: stubResolver });
    const widget = view.dom.querySelector(".cm-image-widget") as HTMLElement;
    widget.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    lightbox()!.dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true }),
    );
    expect(lightbox()).toBeNull();
  });

  it("解析不出 URL 的图片双击不打开浮层", () => {
    view = createEditor("![alt](missing.png)", { resolveImage: stubResolver });
    const widget = view.dom.querySelector(".cm-image-widget") as HTMLElement;
    widget.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(lightbox()).toBeNull();
  });

  it("开新浮层先关旧浮层（单例）", () => {
    view = createEditor(
      "![a](photo.png)\n\n![b](photo.png)",
      { resolveImage: stubResolver },
    );
    const widgets = view.dom.querySelectorAll(
      ".cm-image-widget",
    ) as NodeListOf<HTMLElement>;
    expect(widgets.length).toBe(2);
    widgets[0]!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(document.querySelectorAll('[data-testid="image-lightbox"]').length).toBe(1);
    widgets[1]!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(document.querySelectorAll('[data-testid="image-lightbox"]').length).toBe(1);
  });

  function openLightbox(): HTMLElement {
    view = createEditor("![alt](photo.png)", { resolveImage: stubResolver });
    const widget = view.dom.querySelector(".cm-image-widget") as HTMLElement;
    widget.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    return lightbox()!;
  }

  function tool(testid: string): HTMLElement {
    return lightbox()!.querySelector(
      `[data-testid="${testid}"]`,
    ) as HTMLElement;
  }

  it("浮层含工具条：缩放 ±、百分比复位、左/右旋", () => {
    openLightbox();
    expect(tool("image-lightbox-toolbar")).not.toBeNull();
    expect(
      lightbox()!.querySelector(".cm-image-lightbox-bar"),
    ).not.toBeNull();
    expect(tool("image-lightbox-zoom-out")).not.toBeNull();
    expect(tool("image-lightbox-zoom-in")).not.toBeNull();
    expect(tool("image-lightbox-scale")).not.toBeNull();
    expect(tool("image-lightbox-rotate-left")).not.toBeNull();
    expect(tool("image-lightbox-rotate-right")).not.toBeNull();
    expect(tool("image-lightbox-scale").textContent).toBe("100%");
  });

  it("放大/缩小改变百分比与 transform，并夹在 25%–400%", () => {
    openLightbox();
    const img = lightbox()!.querySelector("img") as HTMLImageElement;
    tool("image-lightbox-zoom-in").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    expect(tool("image-lightbox-scale").textContent).toBe("125%");
    expect(img.style.transform).toContain("scale(1.25)");

    for (let i = 0; i < 20; i += 1) {
      tool("image-lightbox-zoom-in").dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      );
    }
    expect(tool("image-lightbox-scale").textContent).toBe("400%");

    for (let i = 0; i < 30; i += 1) {
      tool("image-lightbox-zoom-out").dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      );
    }
    expect(tool("image-lightbox-scale").textContent).toBe("25%");
  });

  it("复位按钮恢复 100% 与 0°", () => {
    openLightbox();
    const img = lightbox()!.querySelector("img") as HTMLImageElement;
    tool("image-lightbox-zoom-in").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    tool("image-lightbox-rotate-right").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    tool("image-lightbox-scale").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    expect(tool("image-lightbox-scale").textContent).toBe("100%");
    expect(img.style.transform).toContain("scale(1)");
    expect(img.style.transform).toContain("rotate(0deg)");
  });

  it("左旋/右旋更新旋转角", () => {
    openLightbox();
    const img = lightbox()!.querySelector("img") as HTMLImageElement;
    tool("image-lightbox-rotate-right").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    expect(img.style.transform).toContain("rotate(90deg)");
    tool("image-lightbox-rotate-left").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    expect(img.style.transform).toContain("rotate(0deg)");
    tool("image-lightbox-rotate-left").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    expect(img.style.transform).toContain("rotate(270deg)");
  });

  it("点工具条按钮不关闭浮层", () => {
    openLightbox();
    tool("image-lightbox-zoom-in").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    expect(lightbox()).not.toBeNull();
    tool("image-lightbox-rotate-right").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    expect(lightbox()).not.toBeNull();
  });

  it("工具条上双击不关闭浮层", () => {
    openLightbox();
    tool("image-lightbox-toolbar").dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true }),
    );
    expect(lightbox()).not.toBeNull();
  });
});