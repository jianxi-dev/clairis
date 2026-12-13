/**
 * 表格单元格选区 + 工具条测试（#328 / change editor-fidelity 7.1）。
 *
 * 覆盖视图级单元格选区模型（拖拽 / shift-click）、合并写回、单元格背景 span
 * 约定，以及单元格工具条的合并禁用规则。jsdom 缺 requestAnimationFrame /
 * ResizeObserver；CM6 两者都用，所以在这里 polyfill。
 *
 * 移植自 md-bundle `test/decorations-cell-toolbar.test.ts`。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import {
  editorDecorations,
  resetDecorationGuards,
} from "../../editors/decorations";
import {
  cellRect,
  cellSelectionCount,
  getCellSelection,
  setCellSelection,
  type CellSelection,
} from "../../editors/decorations/cell-selection";
import {
  liveTableWidget,
  parseClipboardTsv,
  toClipboardTsv,
} from "../../editors/decorations/table";

const DOC = [
  "Intro paragraph.",
  "",
  "| A | B |",
  "| --- | --- |",
  "| 1 | 2 |",
  "| 3 | 4 |",
].join("\n");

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
  // jsdom 的 Range 没有 getClientRects；CM6 的坐标扫描在真实 mousedown 上调用它。
  // 空 rects 就够——处理器只需要它不抛。
  if (typeof Range !== "undefined" && !("getClientRects" in Range.prototype)) {
    (
      Range.prototype as unknown as { getClientRects: () => DOMRectList }
    ).getClientRects = () => [] as unknown as DOMRectList;
  }
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 40));
}

describe("table cell selection + toolbar (ticket #328)", () => {
  let parent: HTMLElement;
  let view: EditorView;

  beforeEach(() => {
    installPolyfills();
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

  function cell(row: number, col: number): HTMLElement {
    const el = view.dom.querySelector<HTMLElement>(
      `.cm-table [data-row="${row}"][data-col="${col}"]`,
    );
    if (!el) throw new Error(`cell ${row}:${col} not found`);
    return el;
  }

  function mousedown(el: HTMLElement, shiftKey = false): void {
    el.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        shiftKey,
      }),
    );
  }

  function mouseenter(el: HTMLElement): void {
    el.dispatchEvent(new MouseEvent("mouseenter"));
  }

  function docMouseup(): void {
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  }

  it("renders the table widget so cells are addressable", () => {
    expect(view.dom.querySelector(".cm-table")).not.toBeNull();
    expect(cell(0, 0).textContent).toContain("1");
  });

  it("drag from one cell to another selects a rectangle without opening an editor", () => {
    mousedown(cell(0, 0));
    mouseenter(cell(0, 1));
    docMouseup();

    const selection = getCellSelection(view);
    expect(selection).not.toBeNull();
    expect(cellSelectionCount(selection!)).toBe(2);
    expect(cell(0, 0).classList.contains("cm-table-cell-selected")).toBe(true);
    expect(cell(0, 1).classList.contains("cm-table-cell-selected")).toBe(true);
    expect(view.dom.querySelector(".cm-table-cell-input")).toBeNull();
  });

  it("shift-click extends the existing anchor to a second cell", () => {
    mousedown(cell(0, 0));
    docMouseup();
    mousedown(cell(1, 1), true);

    const selection = getCellSelection(view);
    expect(cellSelectionCount(selection!)).toBe(4);
    expect(cell(1, 1).classList.contains("cm-table-cell-selected")).toBe(true);
  });

  it("maps a selection onto its inclusive rectangle", () => {
    const selection = {
      tableIndex: 0,
      anchorRow: 1,
      anchorCol: 1,
      headRow: 0,
      headCol: 0,
    };
    expect(cellRect(selection)).toEqual({
      minRow: 0,
      maxRow: 1,
      minCol: 0,
      maxCol: 1,
    });
    expect(cellSelectionCount(selection)).toBe(4);
  });
});

/**
 * 票 #2367（change editor-surface-batch22/8.1）：多行多列选区。
 *
 * 矩形几何与拖拽 / shift 延伸复用既有 `cell-selection.ts` + `beginCellDrag` /
 * `wireCell`；这里锁死票面三条验收：shift 区间高亮格数 = 矩形面积、拖拽跨行
 * 跨列高亮、整行 / 整列选区删除后源码只少目标。
 */
describe("表格多行多列选区（#2367）", () => {
  let parent: HTMLElement;
  let view: EditorView;

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    parent = document.createElement("div");
    document.body.appendChild(parent);
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: [
          "前段。",
          "",
          "| A | B | C |",
          "| --- | --- | --- |",
          "| 1 | 2 | 3 |",
          "| 4 | 5 | 6 |",
          "| 7 | 8 | 9 |",
          "",
          "后段。",
        ].join("\n"),
        extensions: [markdown(), editorDecorations()],
      }),
    });
    view.requestMeasure();
  });

  afterEach(() => {
    view.destroy();
    parent.remove();
    resetDecorationGuards();
  });

  function nextFrame(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 40));
  }

  function cell(row: number, col: number): HTMLElement {
    const el = view.dom.querySelector<HTMLElement>(
      `.cm-table [data-row="${row}"][data-col="${col}"]`,
    );
    if (!el) throw new Error(`cell ${row}:${col} not found`);
    return el;
  }

  function selectedCells(): HTMLElement[] {
    return Array.from(
      view.dom.querySelectorAll<HTMLElement>(
        ".cm-table .cm-table-cell-selected",
      ),
    );
  }

  function mousedown(el: HTMLElement, shiftKey = false): void {
    el.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        shiftKey,
      }),
    );
  }

  function mouseenter(el: HTMLElement): void {
    el.dispatchEvent(new MouseEvent("mouseenter"));
  }

  function docMouseup(): void {
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  }

  it("shift 区间：两格为对角，高亮格数 = 矩形面积", async () => {
    mousedown(cell(0, 0));
    docMouseup();
    mousedown(cell(2, 2), true);
    await nextFrame();

    const selection = getCellSelection(view);
    expect(selection).not.toBeNull();
    // 3 行 × 3 列 = 9。
    expect(cellSelectionCount(selection!)).toBe(9);
    expect(selectedCells()).toHaveLength(9);
    for (let r = 0; r <= 2; r += 1) {
      for (let c = 0; c <= 2; c += 1) {
        expect(cell(r, c).classList.contains("cm-table-cell-selected")).toBe(
          true,
        );
      }
    }
  });

  it("拖拽跨行跨列：跨越区域全部高亮", async () => {
    mousedown(cell(0, 0));
    mouseenter(cell(1, 1));
    mouseenter(cell(2, 2));
    docMouseup();
    await nextFrame();

    const selection = getCellSelection(view);
    expect(selection).not.toBeNull();
    expect(cellSelectionCount(selection!)).toBe(9);
    expect(selectedCells()).toHaveLength(9);
    expect(cell(2, 2).classList.contains("cm-table-cell-selected")).toBe(true);
    // 拖拽不开编辑器。
    expect(view.dom.querySelector(".cm-table-cell-input")).toBeNull();
  });

  it("整行选区删除：源码只少目标行，其余字节不变", async () => {
    const before = view.state.doc.toString();
    mousedown(cell(1, 0));
    docMouseup();
    mousedown(cell(1, 2), true);
    await nextFrame();

    const selection = getCellSelection(view);
    expect(selection).not.toBeNull();
    // 整行 = 1 行 × 3 列。
    expect(cellSelectionCount(selection!)).toBe(3);
    expect(selectedCells()).toHaveLength(3);

    clickDelete();
    await nextFrame();

    const after = view.state.doc.toString();
    const afterLines = after.split("\n");
    // 删行重算列宽后写入宽度注释行，净增 0 行；表格本体外字节不变。
    expect(afterLines).toEqual([
      "前段。",
      "",
      "<!-- table-widths: 34,33,33 -->",
      "| A | B | C |",
      "| --- | --- | --- |",
      "| 1 | 2 | 3 |",
      "| 7 | 8 | 9 |",
      "",
      "后段。",
    ]);
    expect(afterLines).not.toContain("| 4 | 5 | 6 |");
  });

  it("整列选区删除：源码只少目标列，其余字节不变", async () => {
    const before = view.state.doc.toString();
    mousedown(cell(-1, 1));
    docMouseup();
    mousedown(cell(2, 1), true);
    await nextFrame();

    const selection = getCellSelection(view);
    expect(selection).not.toBeNull();
    // 整列 = 表头 + 3 行 = 4 格。
    expect(cellSelectionCount(selection!)).toBe(4);
    expect(selectedCells()).toHaveLength(4);

    clickDelete();
    await nextFrame();

    const after = view.state.doc.toString();
    const afterLines = after.split("\n");
    // 删列会重算列宽并写入宽度注释行（既有 rewrite 行为），表格本体外字节不变。
    expect(afterLines[0]).toBe("前段。");
    expect(afterLines[1]).toBe("");
    expect(afterLines[2]).toBe("<!-- table-widths: 50,50 -->");
    expect(afterLines[3]).toBe("| A | C |");
    expect(afterLines[4]).toBe("| --- | --- |");
    expect(afterLines[5]).toBe("| 1 | 3 |");
    expect(afterLines[6]).toBe("| 4 | 6 |");
    expect(afterLines[7]).toBe("| 7 | 9 |");
    expect(afterLines[8]).toBe("");
    expect(afterLines[9]).toBe("后段。");
    expect(afterLines).toHaveLength(10);
  });

  function clickDelete(): void {
    const capsule = document.querySelector<HTMLElement>(
      '[data-testid="selection-capsule"]',
    );
    const del = capsule?.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="history-delete"]',
    );
    if (!del) throw new Error("delete entry not mounted");
    del.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  }
});

/**
 * 票 #2367 批量操作：TSV 解析 / 序列化往返，与选区批量复制 / 粘贴 / 清空。
 */
describe("表格选区批量操作（#2367）", () => {
  let parent: HTMLElement;
  let view: EditorView;

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    parent = document.createElement("div");
    document.body.appendChild(parent);
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: [
          "前段。",
          "",
          "| A | B | C |",
          "| --- | --- | --- |",
          "| 1 | 2 | 3 |",
          "| 4 | 5 | 6 |",
          "| 7 | 8 | 9 |",
          "",
          "后段。",
        ].join("\n"),
        extensions: [markdown(), editorDecorations()],
      }),
    });
    view.requestMeasure();
  });

  afterEach(() => {
    view.destroy();
    parent.remove();
    resetDecorationGuards();
  });

  function cell(row: number, col: number): HTMLElement {
    const el = view.dom.querySelector<HTMLElement>(
      `.cm-table [data-row="${row}"][data-col="${col}"]`,
    );
    if (!el) throw new Error(`cell ${row}:${col} not found`);
    return el;
  }

  function mousedown(el: HTMLElement, shiftKey = false): void {
    el.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        shiftKey,
      }),
    );
  }

  function docMouseup(): void {
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  }

  function selectRange(r0: number, c0: number, r1: number, c1: number): void {
    mousedown(cell(r0, c0));
    docMouseup();
    mousedown(cell(r1, c1), true);
  }

  function widget(): {
    copySelectionFor: (v: EditorView) => boolean;
    cutSelectionFor: (v: EditorView) => boolean;
    clearSelectionFor: (v: EditorView) => boolean;
    pasteTextIntoSelectionFor: (v: EditorView, text: string) => boolean;
    selectionGridFor: (v: EditorView) => string[][] | null;
  } {
    const w = liveTableWidget(view);
    if (!w) throw new Error("table widget not registered");
    return w;
  }

  it("TSV 往返：网格序列化后解析回同形", () => {
    const grid = [
      ["a", "b"],
      ["c", "d"],
    ];
    expect(parseClipboardTsv(toClipboardTsv(grid))).toEqual(grid);
  });

  it("TSV 解析：含引号 / 制表符 / 换行的字段原样还原", () => {
    const text = '"a\tb"\t"c\nd"\n"say ""hi"""';
    expect(parseClipboardTsv(text)).toEqual([
      ["a\tb", "c\nd"],
      ['say "hi"'],
    ]);
  });

  it("TSV 解析：无制表符的多行文本视为单值", () => {
    expect(parseClipboardTsv("hello\nworld\n")).toEqual([["hello\nworld"]]);
  });

  it("复制：选区网格读出为 TSV", () => {
    selectRange(0, 0, 1, 1);
    const grid = widget().selectionGridFor(view);
    expect(grid).toEqual([
      ["1", "2"],
      ["4", "5"],
    ]);
    expect(toClipboardTsv(grid!)).toBe("1\t2\n4\t5");
  });

  it("粘贴：单值填满多格选区", () => {
    selectRange(0, 0, 1, 1);
    const ok = widget().pasteTextIntoSelectionFor(view, "X");
    expect(ok).toBe(true);
    const after = view.state.doc.toString();
    expect(after).toContain("| X | X | 3 |");
    expect(after).toContain("| X | X | 6 |");
    expect(after).toContain("| A | B | C |");
    expect(after).toContain("| 7 | 8 | 9 |");
  });

  it("粘贴：网格从选区左上角写入", () => {
    selectRange(1, 1, 2, 2);
    const ok = widget().pasteTextIntoSelectionFor(view, "a\tb\nc\td");
    expect(ok).toBe(true);
    const after = view.state.doc.toString();
    expect(after).toContain("| 4 | a | b |");
    expect(after).toContain("| 7 | c | d |");
    expect(after).toContain("| 1 | 2 | 3 |");
    expect(after).toContain("| A | B | C |");
  });

  it("清空：部分选区单元格清空，其余字节不变", () => {
    const before = view.state.doc.toString();
    selectRange(0, 0, 1, 1);
    const ok = widget().clearSelectionFor(view);
    expect(ok).toBe(true);
    const after = view.state.doc.toString();
    expect(after).toContain("|  |  | 3 |");
    expect(after).toContain("|  |  | 6 |");
    expect(after).toContain("| 7 | 8 | 9 |");
    expect(after).toContain("前段。");
    expect(after).toContain("后段。");
    expect(before).not.toBe(after);
  });
});

describe("剪贴板 TSV 解析 / 序列化（#2367 quiet 式）", () => {
  it("普通网格：制表符分列、换行分 row", () => {
    expect(parseClipboardTsv("a\tb\nc\td")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("引号字段：内嵌制表符 / 换行 / 双引号还原", () => {
    expect(parseClipboardTsv('"a\tb"\t"c\nd"\t"say ""hi"""')).toEqual([
      ["a\tb", "c\nd", 'say "hi"'],
    ]);
  });

  it("尾换行产生的多余空行被丢弃", () => {
    expect(parseClipboardTsv("a\tb\n")).toEqual([["a", "b"]]);
    expect(parseClipboardTsv("a\tb\n\n\n")).toEqual([["a", "b"]]);
  });

  it("行尾空字段保留（列数由制表符决定）", () => {
    expect(parseClipboardTsv("a\t\n\tb")).toEqual([
      ["a", ""],
      ["", "b"],
    ]);
  });

  it("CRLF 归一", () => {
    expect(parseClipboardTsv("a\tb\r\nc\td\r\n")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("序列化往返：含制表符 / 换行 / 引号的字段加引号转义", () => {
    const grid = [
      ["a\tb", 'say "hi"'],
      ["c\nd", "plain"],
    ];
    expect(parseClipboardTsv(toClipboardTsv(grid))).toEqual(grid);
  });

  it("单值 = 1×1 网格", () => {
    expect(parseClipboardTsv("x")).toEqual([["x"]]);
  });
});

describe("整行 / 整列选区模型（#2367）", () => {
  it("kind=rows 的矩形跨所有列，行区间为 anchor..head", () => {
    const selection: CellSelection = {
      tableIndex: 0,
      anchorRow: 1,
      anchorCol: 0,
      headRow: 2,
      headCol: 99,
      kind: "rows",
    };
    expect(cellRect(selection)).toEqual({
      minRow: 1,
      maxRow: 2,
      minCol: 0,
      maxCol: 99,
    });
  });

  it("kind=cols 的矩形跨表头到末行，列区间为 anchor..head", () => {
    const selection: CellSelection = {
      tableIndex: 0,
      anchorRow: -1,
      anchorCol: 1,
      headRow: 99,
      headCol: 2,
      kind: "cols",
    };
    expect(cellRect(selection)).toEqual({
      minRow: -1,
      maxRow: 99,
      minCol: 1,
      maxCol: 2,
    });
  });

  it("缺省 kind 退化为普通矩形（向后兼容）", () => {
    const selection: CellSelection = {
      tableIndex: 0,
      anchorRow: 0,
      anchorCol: 0,
      headRow: 1,
      headCol: 1,
    };
    expect(cellRect(selection)).toEqual({
      minRow: 0,
      maxRow: 1,
      minCol: 0,
      maxCol: 1,
    });
  });
});
