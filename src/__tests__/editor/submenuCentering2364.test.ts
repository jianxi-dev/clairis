/**
 * #2364：二级菜单定位——小三角与父图标水平居中、二级面板与触发行垂直居中。
 *
 * jsdom 无布局且 offsetHeight 恒为 0：用注入的 rect 打桩 + 原型 offsetHeight
 * 打桩（模拟真实浏览器「先渲染再定位」时高度可得）驱动真实链路，断言写回的
 * 内联样式。面板只在首次 pointerenter 定位（keep-open 早退不重算），故打桩
 * 必须先于打开。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import {
  editorDecorations,
  resetDecorationGuards,
} from "../../editors/decorations";
import {
  closeBlockMenu,
  openBlockMenu,
} from "../../editors/orchestration/block-menu";
import {
  createCapsuleToolbar,
  type CapsuleItem,
} from "../../editors/orchestration/capsule-toolbar";
import { FONT_COLORS } from "../../editors/orchestration/color-palette";
import { getBlocks } from "../../editors/block-model";

const DOC = "# 标题\n\n正文段落\n";

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
  bottom: number;
  right: number;
}

function rect(partial: Partial<Rect>): Rect {
  const left = partial.left ?? 0;
  const top = partial.top ?? 0;
  const width = partial.width ?? 0;
  const height = partial.height ?? 0;
  return {
    left,
    top,
    width,
    height,
    right: partial.right ?? left + width,
    bottom: partial.bottom ?? top + height,
  };
}

function stubRect(el: Element, r: Rect): void {
  el.getBoundingClientRect = () =>
    ({
      ...r,
      x: r.left,
      y: r.top,
      toJSON: () => ({}),
    }) as DOMRect;
}

function stubPrototypeOffset(height: number, width: number): void {
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get: () => height,
  });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get: () => width,
  });
}

function restorePrototypeOffset(): void {
  delete (HTMLElement.prototype as unknown as Record<string, unknown>)
    .offsetHeight;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>)
    .offsetWidth;
}

describe("#2364 二级面板与触发行垂直居中", () => {
  let parent: HTMLElement;
  let view: EditorView | undefined;

  beforeEach(() => {
    if (typeof globalThis.requestAnimationFrame !== "function") {
      globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
        setTimeout(
          () => cb(performance.now()),
          16,
        )) as unknown as typeof requestAnimationFrame;
      globalThis.cancelAnimationFrame = ((id: number) =>
        clearTimeout(id)) as unknown as typeof cancelAnimationFrame;
    }
    resetDecorationGuards();
    parent = document.createElement("div");
    document.body.appendChild(parent);
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: DOC,
        extensions: [markdown(), editorDecorations()],
      }),
    });
  });

  afterEach(() => {
    if (view) closeBlockMenu(view);
    view?.destroy();
    parent.remove();
    resetDecorationGuards();
  });

  function paragraphBlock() {
    const blocks = getBlocks(view!.state);
    return blocks.find((b) => b.type === "paragraph")!;
  }

  function openAlignPanel(): HTMLElement {
    const block = paragraphBlock();
    openBlockMenu(view!, block, block.from, null);
    const row = view!.dom.querySelector<HTMLElement>(
      '[data-testid="block-menu-align"]',
    )!;
    stubRect(row, rect({ left: 10, top: 100, width: 176, height: 32 }));
    stubRect(view!.dom, rect({ left: 0, top: 0, width: 800, height: 600 }));
    return row;
  }

  it("「对齐与缩进」面板垂直中心 = 触发行垂直中心", () => {
    const row = openAlignPanel();
    stubPrototypeOffset(200, 240);
    try {
      row.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
      const panel = view!.dom.querySelector<HTMLElement>(
        '[data-testid="block-menu-align-panel"]',
      )!;
      // 面板顶 = 行中心 116 - 面板半高 100 = 16。
      expect(panel.style.top).toBe("16px");
    } finally {
      restorePrototypeOffset();
    }
  });

  it("面板比触发行矮时同样居中（不贴行顶）", () => {
    const row = openAlignPanel();
    stubPrototypeOffset(20, 240);
    try {
      row.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
      const panel = view!.dom.querySelector<HTMLElement>(
        '[data-testid="block-menu-align-panel"]',
      )!;
      // 面板顶 = 116 - 10 = 106。
      expect(panel.style.top).toBe("106px");
    } finally {
      restorePrototypeOffset();
    }
  });
});

describe("#2364 胶囊面板与按钮垂直居中", () => {
  let parent: HTMLElement;
  let originalRaf: typeof globalThis.requestAnimationFrame | undefined;

  beforeEach(() => {
    originalRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
      setTimeout(
        () => cb(performance.now()),
        16,
      )) as unknown as typeof requestAnimationFrame;
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalRaf) {
      globalThis.requestAnimationFrame = originalRaf;
    } else {
      delete (globalThis as unknown as Record<string, unknown>)
        .requestAnimationFrame;
    }
    parent.remove();
  });

  function item(id: string): CapsuleItem {
    return { id, label: id, icon: "bold", run: () => {} };
  }

  function mount() {
    const handle = createCapsuleToolbar(
      [item("align")],
      [],
      () => {},
      {
        font: FONT_COLORS,
        background: FONT_COLORS,
        apply: () => {},
        current: () => ({ font: "", background: "" }),
      },
      { x: 100, y: 100 },
      { current: "left", run: () => {} },
    );
    document.body.appendChild(handle.element);
    return handle;
  }

  it("面板顶边 = 按钮下缘 + 4px，左边 = 按钮中心 - 面板半宽", async () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const btn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;
    stubRect(btn, rect({ left: 50, top: 200, width: 28, height: 26 }));
    stubRect(element, rect({ left: 0, top: 0, width: 200, height: 60 }));
    stubPrototypeOffset(120, 160);
    try {
      btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(20);
      const panel = element.querySelector<HTMLElement>(
        '[data-testid="capsule-align-panel"]',
      )!;
      // 顶边 = 按钮下缘 226 + 4 = 230。
      expect(panel.style.top).toBe("230px");
      // 左边 = 按钮中心 64 - 面板半宽 80 = -16，夹到视口左缘 8。
      expect(panel.style.left).toBe("8px");
    } finally {
      restorePrototypeOffset();
    }
    destroy();
  });

  it("下方空间不足时翻到按钮上方", async () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const btn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;
    stubRect(btn, rect({ left: 50, top: 700, width: 28, height: 26 }));
    stubRect(element, rect({ left: 0, top: 0, width: 200, height: 60 }));
    stubPrototypeOffset(120, 160);
    try {
      btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(20);
      const panel = element.querySelector<HTMLElement>(
        '[data-testid="capsule-align-panel"]',
      )!;
      // 下方 730 + 120 > 760 → 翻上：底边 = 按钮上缘 700 - 4 = 696，顶 = 696 - 120 = 576。
      expect(panel.style.top).toBe("576px");
    } finally {
      restorePrototypeOffset();
    }
    destroy();
  });

  it("三角右缘贴图标右缘 + 4px、中线对齐图标中线", async () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const btn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;
    const icon = btn.querySelector<HTMLElement>(".capsule-btn-icon")!;
    const caret = btn.querySelector<HTMLElement>(".capsule-caret")!;
    stubRect(btn, rect({ left: 50, top: 200, width: 28, height: 26 }));
    stubRect(icon, rect({ left: 56, top: 205, width: 16, height: 16 }));
    stubRect(element, rect({ left: 0, top: 0, width: 200, height: 60 }));
    stubPrototypeOffset(120, 160);
    Object.defineProperty(caret, "offsetWidth", {
      configurable: true,
      get: () => 6,
    });
    Object.defineProperty(caret, "offsetHeight", {
      configurable: true,
      get: () => 6,
    });
    try {
      btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(20);
      // 相对按钮：图标右缘 72 - 按钮左 50 = 22；left = 22 + 4 - 6 = 20。
      // top = 图标中线 213 - 按钮顶 200 - 3 = 10。
      expect(caret.style.left).toBe("20px");
      expect(caret.style.top).toBe("10px");
    } finally {
      restorePrototypeOffset();
    }
    destroy();
  });
});
