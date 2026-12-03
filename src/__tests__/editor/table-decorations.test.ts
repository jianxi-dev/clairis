/**
 * 表格装饰纯助手测试。
 *
 * widget 的 DOM 无关那一半：文档范围查找、布局可测量前使用的回退列几何、
 * 单元格文本净化与行内渲染。
 *
 * 移植自 md-bundle `test/decorations-table.test.ts`。
 */
import { describe, expect, it } from "vitest";
import {
  cellHitRanges,
  evenColumnWidths,
  renderCellText,
  sanitizeCellText,
  tableCellRange,
} from "../../editors/decorations/table";

const DOC = ["| A | B |", "| --- | --- |", "| 1 | 2 |", "| 3 | 4 |"].join("\n");

describe("tableCellRange", () => {
  it("locates a header cell (row -1)", () => {
    expect(tableCellRange(DOC, 0, -1, 0)).toEqual({ from: 2, to: 3 });
    expect(tableCellRange(DOC, 0, -1, 1)).toEqual({ from: 6, to: 7 });
  });

  it("locates body cells and slices back the cell text", () => {
    const cell = tableCellRange(DOC, 0, 0, 1);
    expect(cell).toEqual({ from: 30, to: 31 });
    expect(DOC.slice(cell?.from, cell?.to)).toBe("2");

    const last = tableCellRange(DOC, 0, 1, 0);
    expect(DOC.slice(last?.from, last?.to)).toBe("3");
  });

  it("locates an empty cell as a collapsed range", () => {
    const doc = ["| A | B |", "| --- | --- |", "|  | 2 |"].join("\n");
    expect(tableCellRange(doc, 0, 0, 0)).toEqual({ from: 27, to: 27 });
  });

  it("addresses the second table independently", () => {
    const doc = [
      "| A |",
      "| --- |",
      "| 1 |",
      "",
      "| X |",
      "| --- |",
      "| 9 |",
    ].join("\n");
    expect(tableCellRange(doc, 0, 0, 0)).toEqual({ from: 16, to: 17 });
    expect(tableCellRange(doc, 1, -1, 0)).toEqual({ from: 23, to: 24 });
    expect(tableCellRange(doc, 1, 0, 0)).toEqual({ from: 37, to: 38 });
  });

  it("returns null for missing tables and out-of-range ordinals", () => {
    expect(tableCellRange(DOC, 1, 0, 0)).toBeNull();
    expect(tableCellRange(DOC, 0, 9, 0)).toBeNull();
    expect(tableCellRange(DOC, 0, 0, 9)).toBeNull();
    expect(tableCellRange("no table here", 0, 0, 0)).toBeNull();
  });

  it("ignores a pipe row that has no separator line", () => {
    expect(
      tableCellRange(["| A | B |", "| 1 | 2 |"].join("\n"), 0, 0, 0),
    ).toBeNull();
  });
});

describe("evenColumnWidths", () => {
  it("returns nothing for a non-positive count", () => {
    expect(evenColumnWidths(0, 600)).toEqual([]);
    expect(evenColumnWidths(-2, 600)).toEqual([]);
  });

  it("splits evenly when total divides cleanly", () => {
    expect(evenColumnWidths(3, 600)).toEqual([200, 200, 200]);
    expect(evenColumnWidths(1, 5)).toEqual([5]);
  });

  it("hands out the remainder one pixel at a time", () => {
    expect(evenColumnWidths(2, 601)).toEqual([301, 300]);
    expect(evenColumnWidths(4, 10)).toEqual([3, 3, 2, 2]);
  });

  it("always sums back to total and never exceeds 1px spread", () => {
    for (const [count, total] of [
      [2, 601],
      [3, 100],
      [7, 13],
      [4, 0],
    ] as const) {
      const widths = evenColumnWidths(count, total);
      expect(widths).toHaveLength(count);
      expect(widths.reduce((a, b) => a + b, 0)).toBe(total);
      expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
    }
  });
});

describe("sanitizeCellText", () => {
  it("passes plain text through untouched", () => {
    expect(sanitizeCellText("plain text")).toBe("plain text");
    expect(sanitizeCellText("")).toBe("");
    expect(sanitizeCellText("  keeps\ttabs  ")).toBe("  keeps\ttabs  ");
  });

  it("flattens newlines so a cell cannot start a new block", () => {
    expect(sanitizeCellText("a\nb")).toBe("a b");
    expect(sanitizeCellText("a\r\nb")).toBe("a b");
  });

  it("replaces pipes so a cell cannot add a column", () => {
    expect(sanitizeCellText("a|b")).toBe("a b");
    expect(sanitizeCellText("|a|")).toBe(" a ");
  });

  it("keeps the table structure intact after sanitising", () => {
    const doc = [
      "| A | B |",
      "| --- | --- |",
      `| 1 | ${sanitizeCellText("x | y")} |`,
    ].join("\n");
    expect(tableCellRange(doc, 0, 0, 1)).not.toBeNull();
    expect(tableCellRange(doc, 0, 0, 2)).toBeNull();
  });
});

describe("renderCellText", () => {
  it("passes plain text through untouched", () => {
    expect(renderCellText("plain text")).toBe("plain text");
    expect(renderCellText("")).toBe("");
  });

  it("renders **bold** as <strong>", () => {
    expect(renderCellText("**bold**")).toBe("<strong>bold</strong>");
    expect(renderCellText("**bold** and normal")).toBe(
      "<strong>bold</strong> and normal",
    );
    expect(renderCellText("normal and **bold**")).toBe(
      "normal and <strong>bold</strong>",
    );
    expect(renderCellText("**a** **b**")).toBe(
      "<strong>a</strong> <strong>b</strong>",
    );
  });

  it("renders *italic* as <em>", () => {
    expect(renderCellText("*italic*")).toBe("<em>italic</em>");
    expect(renderCellText("*italic* and normal")).toBe(
      "<em>italic</em> and normal",
    );
    expect(renderCellText("normal and *italic*")).toBe(
      "normal and <em>italic</em>",
    );
    expect(renderCellText("*a* *b*")).toBe("<em>a</em> <em>b</em>");
  });

  it("renders `code` as <code>", () => {
    expect(renderCellText("`code`")).toBe("<code>code</code>");
    expect(renderCellText("`code` and normal")).toBe(
      "<code>code</code> and normal",
    );
    expect(renderCellText("normal and `code`")).toBe(
      "normal and <code>code</code>",
    );
    expect(renderCellText("`a` `b`")).toBe("<code>a</code> <code>b</code>");
  });

  it("renders ~~strikethrough~~ as <del>", () => {
    expect(renderCellText("~~strike~~")).toBe("<del>strike</del>");
    expect(renderCellText("~~strike~~ and normal")).toBe(
      "<del>strike</del> and normal",
    );
  });

  it("renders [link](url) as <a> with security attributes", () => {
    const result = renderCellText("[link](https://example.com)");
    expect(result).toBe(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer">link</a>',
    );
    expect(renderCellText("[link](url) and normal")).toBe(
      '<a href="url" target="_blank" rel="noopener noreferrer">link</a> and normal',
    );
  });

  it("drops anchors whose URL scheme is executable (XSS allow-list)", () => {
    const javascript = renderCellText("[x](javascript:alert%281%29)");
    expect(javascript).not.toContain("javascript:");
    expect(javascript).not.toContain("<a ");

    const vbscript = renderCellText("[x](vbscript:msgbox(1))");
    expect(vbscript).not.toContain("vbscript:");
    expect(vbscript).not.toContain("<a ");

    const data = renderCellText("[x](data:text/html,x)");
    expect(data).not.toContain("data:text/html");
    expect(data).not.toContain("<a ");

    const file = renderCellText("[x](file:///etc/passwd)");
    expect(file).not.toContain("file:");
    expect(file).not.toContain("<a ");
  });

  it("keeps anchors for allow-listed and scheme-less URLs", () => {
    expect(renderCellText("[x](https://ok.com)")).toBe(
      '<a href="https://ok.com" target="_blank" rel="noopener noreferrer">x</a>',
    );
    expect(renderCellText("[x](http://ok.com)")).toContain(
      'href="http://ok.com"',
    );
    expect(renderCellText("[x](mailto:a@b.c)")).toContain(
      'href="mailto:a@b.c"',
    );
    expect(renderCellText("[x](/rel)")).toContain('href="/rel"');
    expect(renderCellText("[x](#frag)")).toContain('href="#frag"');
    expect(renderCellText("[x](./rel)")).toContain('href="./rel"');
    expect(renderCellText("[x](../rel)")).toContain('href="../rel"');
  });

  it("leaves underscores inside a link URL literal (emphasis must not touch URLs)", () => {
    const result = renderCellText("[x](https://a_b_c.com)");
    expect(result).toContain('href="https://a_b_c.com"');
    expect(result).not.toContain("<em>");
  });

  it("renders inline emphasis inside a link label", () => {
    expect(renderCellText("[**b**](https://ok.com)")).toBe(
      '<a href="https://ok.com" target="_blank" rel="noopener noreferrer"><strong>b</strong></a>',
    );
  });

  it("handles nested/combined inline markdown", () => {
    expect(renderCellText("**bold** and *italic* and `code`")).toBe(
      "<strong>bold</strong> and <em>italic</em> and <code>code</code>",
    );
    expect(renderCellText("**bold *italic* bold**")).toBe(
      "<strong>bold <em>italic</em> bold</strong>",
    );
  });

  it("escapes HTML in text content", () => {
    expect(renderCellText("<script>alert(1)</script>")).toBe(
      "&lt;script&gt;alert(1)&lt;/script&gt;",
    );
    expect(renderCellText("<img src=x onerror=alert(1)>")).toBe(
      "&lt;img src=x onerror=alert(1)&gt;",
    );
    expect(renderCellText("**<b>bold</b>**")).toBe(
      "<strong>&lt;b&gt;bold&lt;/b&gt;</strong>",
    );
  });

  it("does not execute XSS payloads - no script/img elements in output", () => {
    const scriptResult = renderCellText("<script>alert(1)</script>");
    const imgResult = renderCellText("<img src=x onerror=alert(1)>");
    const svgResult = renderCellText("<svg onload=alert(1)>");

    expect(scriptResult).not.toContain("<script>");
    expect(imgResult).not.toContain("<img");
    expect(svgResult).not.toContain("<svg");
  });

  it("neutralizes attribute injection via quote in link URL", () => {
    const result = renderCellText('[x](a"onmouseover="alert(1))');
    expect(result).not.toContain('onmouseover="');
    expect(result).toContain("&quot;");
  });

  it("still renders markdown syntax after escaping", () => {
    expect(renderCellText("**bold**")).toBe("<strong>bold</strong>");
    expect(renderCellText("*italic*")).toBe("<em>italic</em>");
    expect(renderCellText("`code`")).toBe("<code>code</code>");
    expect(renderCellText("~~strike~~")).toBe("<del>strike</del>");
    expect(renderCellText("[link](https://example.com)")).toBe(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer">link</a>',
    );
  });

  it("extracts inner text from background span wrapper", () => {
    const withBg = '<span class="mdb-bg-blue">hello</span>';
    expect(renderCellText(withBg)).toBe("hello");
    const withBgAndMarkdown = '<span class="mdb-bg-blue">**bold**</span>';
    expect(renderCellText(withBgAndMarkdown)).toBe("<strong>bold</strong>");
  });
});

describe("cellHitRanges", () => {
  const DOC = ["| A | B |", "| --- | --- |", "| foo | bar |"].join("\n");

  it("maps a document-offset hit into the cell's local text", () => {
    const cell = tableCellRange(DOC, 0, 0, 0);
    expect(cell).not.toBeNull();
    const text = DOC.slice(cell!.from, cell!.to);
    expect(text).toBe("foo");
    const hits = cellHitRanges(text, cell!.from, cell!.to, [
      { from: cell!.from + 1, to: cell!.from + 3 },
    ]);
    expect(hits).toEqual([{ from: 1, to: 3 }]);
  });

  it("clips a hit that spans past the cell boundary", () => {
    const cell = tableCellRange(DOC, 0, 0, 0);
    const text = DOC.slice(cell!.from, cell!.to);
    const hits = cellHitRanges(text, cell!.from, cell!.to, [
      { from: cell!.from, to: cell!.from + 99 },
    ]);
    expect(hits).toEqual([{ from: 0, to: text.length }]);
  });

  it("drops hits that do not intersect the cell", () => {
    const cell = tableCellRange(DOC, 0, 0, 0);
    const text = DOC.slice(cell!.from, cell!.to);
    expect(
      cellHitRanges(text, cell!.from, cell!.to, [{ from: 0, to: 1 }]),
    ).toEqual([]);
  });

  it("drops zero-width hits", () => {
    const cell = tableCellRange(DOC, 0, 0, 0);
    const text = DOC.slice(cell!.from, cell!.to);
    expect(
      cellHitRanges(text, cell!.from, cell!.to, [
        { from: cell!.from + 1, to: cell!.from + 1 },
      ]),
    ).toEqual([]);
  });

  it("shifts the offset for a background-span wrapped cell", () => {
    const wrapped = '<span class="mdb-bg-blue">hello</span>';
    const cellFrom = 10;
    const hits = cellHitRanges(wrapped, cellFrom, cellFrom + wrapped.length, [
      { from: cellFrom + wrapped.indexOf("hello") + 1, to: cellFrom + wrapped.indexOf("hello") + 4 },
    ]);
    expect(hits).toEqual([{ from: 1, to: 4 }]);
  });

  it("returns an empty array when there are no hits", () => {
    expect(cellHitRanges("foo", 0, 3, [])).toEqual([]);
  });
});

describe("renderCellText with hits", () => {
  it("wraps the hit substring in a cm-search-hit mark", () => {
    expect(renderCellText("foo bar", [{ from: 4, to: 7 }])).toBe(
      'foo <mark class="cm-search-hit">bar</mark>',
    );
  });

  it("keeps markdown rendering intact around the mark", () => {
    expect(renderCellText("**foo** bar", [{ from: 2, to: 5 }])).toBe(
      '<strong><mark class="cm-search-hit">foo</mark></strong> bar',
    );
  });

  it("escapes HTML inside the hit", () => {
    expect(renderCellText("<b>x</b>", [{ from: 0, to: 8 }])).toBe(
      '<mark class="cm-search-hit">&lt;b&gt;x&lt;/b&gt;</mark>',
    );
  });

  it("handles multiple hits", () => {
    expect(
      renderCellText("foo bar foo", [
        { from: 0, to: 3 },
        { from: 8, to: 11 },
      ]),
    ).toBe(
      '<mark class="cm-search-hit">foo</mark> bar <mark class="cm-search-hit">foo</mark>',
    );
  });

  it("drops overlapping and out-of-range hits", () => {
    expect(
      renderCellText("abcdef", [
        { from: 0, to: 3 },
        { from: 2, to: 5 },
        { from: 4, to: 6 },
      ]),
    ).toBe(
      '<mark class="cm-search-hit">abc</mark>d<mark class="cm-search-hit">ef</mark>',
    );
  });

  it("renders unchanged when no hits are given", () => {
    expect(renderCellText("foo bar")).toBe("foo bar");
    expect(renderCellText("foo bar", [])).toBe("foo bar");
  });
});
