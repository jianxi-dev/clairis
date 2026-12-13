/**
 * 表格行列条拖拽缩略图（#2289）。
 *
 * 纯部分：`buildBarDragThumbText` 的列 / 行文本拼接与越界回退。
 * DOM 部分：合成 pointer 序列驱动 `startColumnDrag`，断言激活时创建
 * `.cm-table-drag-thumb`、移动时跟随指针、松手后移除。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import {
  editorDecorations,
  resetDecorationGuards,
} from "../../editors/decorations";
import { buildBarDragThumbText } from "../../editors/decorations/table";

const DOC = [
  "Intro paragraph.",
  "",
  "| A | B | C |",
  "| --- | --- | --- |",
  "| 1 | 2 | 3 |",
  "| 4 | 5 | 6 |",
].join("\n");

describe("buildBarDragThumbText", () => {
  const header = ["A", "B", "C"];
  const rows = [
    ["1", "2", "3"],
    ["4", "5", "6"],
  ];

  it("列：表头 + 每行同列，换行连接", () => {
    expect(buildBarDragThumbText("col", 0, header, rows)).toBe("A\n1\n4");
    expect(buildBarDragThumbText("col", 2, header, rows)).toBe("C\n3\n6");
  });

  it("行：该行各单元格用 · 连接", () => {
    expect(buildBarDragThumbText("row", 0, header, rows)).toBe("1 · 2 · 3");
    expect(buildBarDragThumbText("row", 1, header, rows)).toBe("4 · 5 · 6");
  });

  it("越界回退空串", () => {
    expect(buildBarDragThumbText("col", -1, header, rows)).toBe("");
    expect(buildBarDragThumbText("col", 9, header, rows)).toBe("");
    expect(buildBarDragThumbText("row", -1, header, rows)).toBe("");
    expect(buildBarDragThumbText("row", 9, header, rows)).toBe("");
  });

  it("空表安全", () => {
    expect(buildBarDragThumbText("col", 0, [], [])).toBe("");
    expect(buildBarDragThumbText("row", 0, [], [])).toBe("");
  });

  it("缺格回退空串而不是 undefined", () => {
    expect(buildBarDragThumbText("col", 1, ["A", "B"], [["1"]])).toBe("B\n");
    expect(buildBarDragThumbText("row", 0, [], [[]])).toBe("");
  });
});

describe("bar drag thumbnail overlay (#2289)", () => {
  let parent: HTMLElement;
  let view: EditorView;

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
    if (typeof globalThis.ResizeObserver !== "function") {
      globalThis.ResizeObserver = class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      } as unknown as typeof ResizeObserver;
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
    view.destroy();
    parent.remove();
    resetDecorationGuards();
  });

  function colBar(index: number): HTMLElement {
    const el = view.dom.querySelector<HTMLElement>(
      `.cm-table-col-bar[data-col="${index}"]`,
    );
    if (!el) throw new Error(`col bar ${index} not found`);
    return el;
  }

  function pointer(type: string, x: number, y: number): void {
    window.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        pointerId: 1,
      }),
    );
  }

  /**
   * 先单击选中某列（#2367 后，未选中条上拖动 = 扩选，选中条上拖动 = 移动）。
   * 移动缩略图用例必须先选中，否则起手是扩选模式，不创建缩略图。
   */
  function selectColumnFirst(index: number): void {
    const bar = colBar(index);
    bar.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 100,
        clientY: 50,
        pointerId: 1,
      }),
    );
    pointer("pointerup", 100, 50);
  }

  function nextFrame(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 40));
  }

  it("激活时创建、移动时跟随、松手后移除", async () => {
    await nextFrame();
    selectColumnFirst(0);
    const bar = colBar(0);
    bar.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 100,
        clientY: 50,
        pointerId: 1,
      }),
    );

    expect(document.querySelector(".cm-table-drag-thumb")).toBeNull();

    pointer("pointermove", 120, 60);
    const thumb = document.querySelector<HTMLElement>(".cm-table-drag-thumb");
    expect(thumb).not.toBeNull();
    expect(thumb!.textContent).toBe("A\n1\n4");
    expect(thumb!.style.left).toBe("132px");
    expect(thumb!.style.top).toBe("72px");

    pointer("pointermove", 200, 90);
    expect(thumb!.style.left).toBe("212px");
    expect(thumb!.style.top).toBe("102px");

    pointer("pointerup", 200, 90);
    expect(document.querySelector(".cm-table-drag-thumb")).toBeNull();
  });

  it("未过阈值不创建缩略图", async () => {
    await nextFrame();
    selectColumnFirst(0);
    const bar = colBar(0);
    bar.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 100,
        clientY: 50,
        pointerId: 1,
      }),
    );
    pointer("pointermove", 102, 50);
    expect(document.querySelector(".cm-table-drag-thumb")).toBeNull();
    pointer("pointerup", 102, 50);
  });

  it("Escape 取消时也移除缩略图", async () => {
    await nextFrame();
    selectColumnFirst(0);
    const bar = colBar(0);
    bar.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 100,
        clientY: 50,
        pointerId: 1,
      }),
    );
    pointer("pointermove", 140, 60);
    expect(document.querySelector(".cm-table-drag-thumb")).not.toBeNull();

    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(document.querySelector(".cm-table-drag-thumb")).toBeNull();
  });
});
