/**
 * 分栏块树接线测试（#2059）。
 *
 * 两条契约：
 * 1. 编辑态分栏的单元格派生走块树 `parseColumns`——围栏内顶层块（代码块/
 *    表格内部的空行不再切断）按块级切分，块 i → 栏 i，溢出并入末栏，缺块补空。
 * 2. `renderBlockDom`（容器内部块的 DOM 孪生）对代码块 / 表格输出真正的
 *    块级元素，而不是源码文本。
 */
import { describe, expect, it } from "vitest";
import { parseColumns as parseBlockTreeColumns } from "../editors/block-tree/index";
import { createColumnsDecorations } from "../editors/decorations/columns";
import { renderBlockDom } from "../editors/decorations/block-dom";

interface WidgetLike {
  toDOM(): HTMLElement;
}

/** 从装饰里取出 widget 并构建 DOM（不依赖 CM6 视图）。 */
function columnDom(doc: string): HTMLElement {
  const decos = createColumnsDecorations(doc);
  expect(decos.length).toBe(1);
  const widget = decos[0]!.value.spec.widget as unknown as WidgetLike;
  return widget.toDOM();
}

function cellTexts(doc: string): string[] {
  const dom = columnDom(doc);
  return Array.from(dom.querySelectorAll<HTMLElement>(".cm-column")).map(
    (col) => col.querySelector(".cm-column-body")?.textContent?.trim() ?? "",
  );
}

describe("分栏单元格走块树派生（#2059）", () => {
  it("代码块内部的空行不再把单元格切成两块", () => {
    const doc =
      "::: {.col-2}\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\n右栏\n:::";
    const cells = cellTexts(doc);
    expect(cells).toHaveLength(2);
    expect(cells[0]).toContain("const a = 1;");
    expect(cells[0]).toContain("const b = 2;");
    expect(cells[1]).toBe("右栏");
  });

  it("块 i 归入栏 i，溢出块并入末栏", () => {
    const doc = "::: {.col-2}\n甲\n\n乙\n\n丙\n:::";
    const cells = cellTexts(doc);
    expect(cells).toHaveLength(2);
    expect(cells[0].trim()).toBe("甲");
    // 第三块溢出，并入末栏（与 parseColumns 的 min(b, count-1) 一致）。
    expect(cells[1]).toContain("乙");
    expect(cells[1]).toContain("丙");
  });

  it("缺块补空栏（栏数多于块数）", () => {
    const doc = "::: {.col-3}\n只有甲\n:::";
    const cells = cellTexts(doc);
    expect(cells).toHaveLength(3);
    expect(cells[0].trim()).toBe("只有甲");
    expect(cells[1].trim()).toBe("");
    expect(cells[2].trim()).toBe("");
  });

  it("表格整体是一个单元格（渲染成 table，不残留管道源码）", () => {
    const doc =
      "::: {.col-2}\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n右栏\n:::";
    const dom = columnDom(doc);
    const cols = Array.from(dom.querySelectorAll<HTMLElement>(".cm-column"));
    expect(cols).toHaveLength(2);
    expect(cols[0]!.querySelector("table")).not.toBeNull();
    expect(cols[0]!.textContent).not.toContain("| --- |");
    expect(cols[1]!.textContent?.trim()).toBe("右栏");
  });

  it("与块树 parseColumns 的栏分配逐栏一致（栏数与栏序）", () => {
    const doc =
      "::: {.col-2}\n```js\na\n\nb\n```\n\n| x |\n| - |\n| 1 |\n\n## 标题\n\n- 列表\n:::";
    const expected = parseBlockTreeColumns(doc)[0]!.columns.map(
      (col) => col.blocks.length,
    );
    const dom = columnDom(doc);
    const cols = Array.from(dom.querySelectorAll<HTMLElement>(".cm-column"));
    expect(cols).toHaveLength(expected.length);
    // 第 1 栏是代码块（一个 pre），第 2 栏含表格 + 标题 + 列表。
    expect(cols[0]!.querySelectorAll("pre")).toHaveLength(1);
    expect(cols[1]!.querySelector("table")).not.toBeNull();
    expect(cols[1]!.querySelector(".cm-heading")).not.toBeNull();
    expect(cols[1]!.querySelectorAll(".cm-list")).toHaveLength(1);
  });
});

describe("renderBlockDom 容器内容渲染（#2059）", () => {
  it("围栏代码块渲染成 pre 代码块，不残留 ``` 源码", () => {
    const el = renderBlockDom("```js\nconst a = 1;\n```");
    expect(el.querySelector("pre")).not.toBeNull();
    expect(el.querySelector("code")).not.toBeNull();
    expect(el.textContent).not.toContain("```");
    expect(el.textContent).toContain("const a = 1;");
  });

  it("代码块内部空行保留在 pre 内", () => {
    const el = renderBlockDom("```js\nconst a = 1;\n\nconst b = 2;\n```");
    const pre = el.querySelector("pre");
    expect(pre).not.toBeNull();
    expect(pre!.textContent).toContain("const a = 1;");
    expect(pre!.textContent).toContain("const b = 2;");
    // 整个围栏只产出一个 pre（不被空行切成两段）。
    expect(el.querySelectorAll("pre")).toHaveLength(1);
  });

  it("管道表格渲染成 table 元素，不残留 | --- | 源码", () => {
    const el = renderBlockDom("| a | b |\n| --- | --- |\n| 1 | 2 |");
    expect(el.querySelector("table")).not.toBeNull();
    expect(el.textContent).not.toContain("| --- |");
    expect(el.textContent).not.toContain("| a | b |");
    expect(el.textContent).toContain("a");
    expect(el.textContent).toContain("1");
  });

  it("标题 / 列表保持既有 cm-* 类名词汇", () => {
    const heading = renderBlockDom("## 标题");
    expect(heading.querySelector(".cm-heading.cm-h2")).not.toBeNull();

    const list = renderBlockDom("- 甲\n- 乙");
    expect(list.querySelectorAll(".cm-list")).toHaveLength(2);
  });
});
