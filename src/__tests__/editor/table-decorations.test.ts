/**
 * 表格装饰纯助手测试。
 *
 * widget 的 DOM 无关那一半：文档范围查找、布局可测量前使用的回退列几何、
 * 单元格文本净化与行内渲染。
 *
 * 移植自 md-bundle `test/decorations-table.test.ts`。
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
  applyCellBackground,
  applyCellColor,
  cellHitRanges,
  createTableDecorations,
  cycleAlign,
  evenColumnWidths,
  formatAlignCell,
  parseAlignCell,
  parseAlignRow,
  renderCellText,
  sanitizeCellText,
  tableCellRange,
  toggleMark,
} from "../../editors/decorations/table";
import {
  applyCellUnderlineStyle,
  cellDomToMarkdown,
  parseCellBackground,
  parseCellColor,
  parseCellMath,
  readCellUnderlineStyle,
  stripCellBackground,
  stripCellColor,
} from "../../editors/decorations/cell-text";
import { disableCapability, resetCapabilities } from "../../lib/capabilities";

function roundTrip(markdown: string): string {
  const host = document.createElement("div");
  host.innerHTML = renderCellText(markdown);
  return cellDomToMarkdown(host);
}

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

describe("renderCellText 工具条补全 marks", () => {
  it("renders <u>…</u> and keeps inner markdown", () => {
    expect(renderCellText("<u>hi</u>")).toBe("<u>hi</u>");
    expect(renderCellText("<u>**b**</u>")).toBe("<u><strong>b</strong></u>");
    expect(renderCellText("<u>*i*</u>")).toBe("<u><em>i</em></u>");
  });

  it("下划线样式面板的 <u style> 受控形状往返保留", () => {
    expect(roundTrip('<u style="text-decoration-style:dashed">hi</u>')).toBe(
      '<u style="text-decoration-style:dashed">hi</u>',
    );
    expect(
      roundTrip(
        '<u style="text-decoration-style:dashed;text-decoration-color:#ff0000">hi</u>',
      ),
    ).toBe(
      '<u style="text-decoration-style:dashed;text-decoration-color:#ff0000">hi</u>',
    );
  });

  it("自绘线型的 <u style> 受控形状往返保留（#2366）", () => {
    for (const value of [
      "hollow-dot",
      "filled-dot",
      "sketch-pencil",
      "sketch-marker",
    ]) {
      expect(
        roundTrip(`<u style="text-decoration-style:${value}">hi</u>`),
      ).toBe(`<u style="text-decoration-style:${value}">hi</u>`);
    }
  });

  it("自绘线型的 <u> 渲染补 cm-underline-* 类（否则原生线再画一条）", () => {
    for (const value of [
      "hollow-dot",
      "filled-dot",
      "sketch-pencil",
      "sketch-marker",
    ]) {
      expect(
        renderCellText(`<u style="text-decoration-style:${value}">hi</u>`),
      ).toBe(
        `<u class="cm-underline-${value}" style="text-decoration-style:${value}">hi</u>`,
      );
    }
  });

  it("原生线型不补 cm-underline-* 类（保留原生渲染）", () => {
    for (const value of ["solid", "dashed", "dotted", "wavy"]) {
      expect(
        renderCellText(`<u style="text-decoration-style:${value}">hi</u>`),
      ).toBe(`<u style="text-decoration-style:${value}">hi</u>`);
    }
  });

  it("嵌套 <u> 往返折叠成单层（每层各画一条线 = 多一条线）", () => {
    const nested =
      '<u style="text-decoration-style:hollow-dot"><u style="text-decoration-style:hollow-dot">hi</u></u>';
    const out = roundTrip(nested);
    expect(out).not.toContain("<u><u");
    expect(out).not.toContain("</u></u>");
    expect(out).toBe('<u style="text-decoration-style:hollow-dot">hi</u>');
  });

  it("三层嵌套 <u> 同样折叠成单层", () => {
    const nested =
      '<u style="text-decoration-style:hollow-dot"><u style="text-decoration-style:hollow-dot"><u style="text-decoration-style:hollow-dot">hi</u></u></u>';
    expect(roundTrip(nested)).toBe(
      '<u style="text-decoration-style:hollow-dot">hi</u>',
    );
  });

  it("显示态折叠嵌套 <u>：外层线型 + 内层颜色合并成单条", () => {
    const nested =
      '<u style="text-decoration-style:wavy"><u style="text-decoration-color:#20b2aa;--u-color:#20b2aa">事故/会议/</u></u>';
    const out = renderCellText(nested);
    expect(out).not.toContain("<u><u");
    expect(out).not.toContain("</u></u>");
    expect(out).toContain("text-decoration-style:wavy");
    expect(out).toContain("text-decoration-color:#20b2aa");
    expect(out).toContain("--u-color:#20b2aa");
    expect(out).toContain("事故/会议/");
    expect(out.match(/<u\b/g)).toHaveLength(1);
  });

  it("显示态折叠保留内层自绘线型的 cm-underline-* 类", () => {
    const nested =
      '<u style="text-decoration-style:filled-dot"><u style="text-decoration-color:#419e34;--u-color:#419e34">表→正文从</u></u>';
    const out = renderCellText(nested);
    expect(out).toContain("cm-underline-filled-dot");
    expect(out.match(/<u\b/g)).toHaveLength(1);
  });

  it("显示态折叠三层嵌套 <u>", () => {
    const nested =
      '<u style="text-decoration-style:hollow-dot"><u style="text-decoration-style:hollow-dot"><u style="text-decoration-style:hollow-dot">hi</u></u></u>';
    const out = renderCellText(nested);
    expect(out.match(/<u\b/g)).toHaveLength(1);
    expect(out).toContain("cm-underline-hollow-dot");
  });

  it("非受控 style 的 <u> 不作为格式存活（字面转义往返）", () => {
    expect(renderCellText('<u style="color:red">hi</u>')).not.toMatch(/^<u /);
    expect(roundTrip('<u style="color:red">hi</u>')).toBe(
      '<u style="color:red">hi</u>',
    );
  });

  it("renders 8 色 mdb-color-* span", () => {
    for (const name of [
      "red",
      "orange",
      "yellow",
      "green",
      "cyan",
      "blue",
      "purple",
      "gray",
    ]) {
      expect(renderCellText(`<span class="mdb-color-${name}">hi</span>`)).toBe(
        `<span class="mdb-color-${name}">hi</span>`,
      );
    }
    expect(renderCellText('<span class="mdb-color-red">**b**</span>')).toBe(
      '<span class="mdb-color-red"><strong>b</strong></span>',
    );
  });

  it("背景 span 内嵌 <u> / mdb-color 仍各自渲染", () => {
    expect(renderCellText('<span class="mdb-bg-blue"><u>hi</u></span>')).toBe(
      "<u>hi</u>",
    );
    expect(
      renderCellText(
        '<span class="mdb-bg-blue"><span class="mdb-color-red">hi</span></span>',
      ),
    ).toBe('<span class="mdb-color-red">hi</span>');
  });

  it("行内公式 $…$ 渲染为 KaTeX", () => {
    expect(renderCellText("$x^2$")).toContain("katex");
    expect(renderCellText("$x^2$")).not.toContain("$x^2$");
    expect(renderCellText("价格 $100 元")).toBe("价格 $100 元");
    expect(renderCellText("$ x$")).toBe("$ x$");
  });

  it("math 能力关闭时输出原文 $…$", () => {
    disableCapability("math");
    try {
      expect(renderCellText("$x^2$")).toBe("$x^2$");
    } finally {
      resetCapabilities();
    }
  });

  it("公式在背景 span 内仍渲染", () => {
    expect(renderCellText('<span class="mdb-bg-blue">$x$</span>')).toContain(
      "katex",
    );
  });

  it("未登记的 mdb-color 类名不被放行", () => {
    const out = renderCellText('<span class="mdb-color-unknown">hi</span>');
    expect(out).not.toContain("<span");
    expect(out).toContain("&lt;span");
  });

  it("script / img 在放行标签内仍被转义", () => {
    expect(
      renderCellText('<span class="mdb-color-red"><script>x</script></span>'),
    ).not.toContain("<script>");
    expect(renderCellText("<u><script>x</script></u>")).not.toContain(
      "<script>",
    );
    expect(
      renderCellText(
        '<span class="mdb-color-red"><img src=x onerror=alert(1)></span>',
      ),
    ).not.toContain("<img");
  });

  it("命中标记仍工作", () => {
    expect(renderCellText("foo bar", [{ from: 4, to: 7 }])).toBe(
      'foo <mark class="cm-search-hit">bar</mark>',
    );
  });
});

describe("单元格文字色纯函数", () => {
  it("parseCellColor / stripCellColor 解析 8 色", () => {
    for (const name of [
      "red",
      "orange",
      "yellow",
      "green",
      "cyan",
      "blue",
      "purple",
      "gray",
    ]) {
      const raw = `<span class="mdb-color-${name}">hi</span>`;
      expect(parseCellColor(raw)).toEqual({ color: name, inner: "hi" });
      expect(stripCellColor(raw)).toBe("hi");
    }
    expect(
      parseCellColor('<span class="mdb-color-unknown">x</span>'),
    ).toBeNull();
    expect(parseCellColor("plain")).toBeNull();
  });

  it("applyCellColor 包裹 / 换色 / 清除", () => {
    expect(applyCellColor("hi", "red")).toBe(
      '<span class="mdb-color-red">hi</span>',
    );
    expect(
      applyCellColor('<span class="mdb-color-red">hi</span>', "blue"),
    ).toBe('<span class="mdb-color-blue">hi</span>');
    expect(applyCellColor('<span class="mdb-color-red">hi</span>', "red")).toBe(
      '<span class="mdb-color-red">hi</span>',
    );
    expect(applyCellColor('<span class="mdb-color-red">hi</span>', "")).toBe(
      "hi",
    );
    expect(applyCellColor("hi", "")).toBe("hi");
  });

  it("parseCellMath 认行内公式（与预览 tokenizer 同形）", () => {
    expect(parseCellMath("$x^2$")).toBe("x^2");
    expect(parseCellMath("$ x$")).toBeNull();
    expect(parseCellMath("价格 $100 元")).toBeNull();
    expect(parseCellMath("前 $x$ 后")).toBe("x");
  });
});

describe("单元格背景色纯函数", () => {
  it("parseCellBackground / stripCellBackground 解析 15 色", () => {
    for (const name of [
      "red",
      "orange",
      "yellow",
      "green",
      "cyan",
      "blue",
      "purple",
      "gray",
      "darkred",
      "brown",
      "olive",
      "darkgreen",
      "navy",
      "indigo",
      "slate",
    ]) {
      const raw = `<span class="mdb-bg-${name}">hi</span>`;
      expect(parseCellBackground(raw)).toEqual({
        colorClass: `mdb-bg-${name}`,
        inner: "hi",
      });
      expect(stripCellBackground(raw)).toBe("hi");
    }
    expect(
      parseCellBackground('<span class="mdb-bg-unknown">x</span>'),
    ).toBeNull();
    expect(parseCellBackground("plain")).toBeNull();
  });

  it("applyCellBackground 包裹 / 换色 / 清除 / 幂等", () => {
    expect(applyCellBackground("hi", "blue")).toBe(
      '<span class="mdb-bg-blue">hi</span>',
    );
    expect(
      applyCellBackground('<span class="mdb-bg-red">hi</span>', "blue"),
    ).toBe('<span class="mdb-bg-blue">hi</span>');
    expect(
      applyCellBackground('<span class="mdb-bg-blue">hi</span>', "blue"),
    ).toBe('<span class="mdb-bg-blue">hi</span>');
    expect(applyCellBackground('<span class="mdb-bg-red">hi</span>', "")).toBe(
      "hi",
    );
    expect(applyCellBackground("hi", "")).toBe("hi");
  });

  it("applyCellBackground 保留内层文字色 span 与标记", () => {
    const inner = '<span class="mdb-color-red">**hi**</span>';
    expect(applyCellBackground(inner, "blue")).toBe(
      `<span class="mdb-bg-blue">${inner}</span>`,
    );
    // 先文字色再背景：背景在最外、文字色在内。
    expect(applyCellBackground(applyCellColor("x", "red"), "green")).toBe(
      '<span class="mdb-bg-green"><span class="mdb-color-red">x</span></span>',
    );
    // 换背景不丢内层文字色。
    expect(
      applyCellBackground(
        '<span class="mdb-bg-green"><span class="mdb-color-red">x</span></span>',
        "blue",
      ),
    ).toBe(
      '<span class="mdb-bg-blue"><span class="mdb-color-red">x</span></span>',
    );
  });
});

describe("toggleMark", () => {
  it("同标记开闭：包裹 / 剥离", () => {
    expect(toggleMark("hi", "**", "**")).toBe("**hi**");
    expect(toggleMark("**hi**", "**", "**")).toBe("hi");
    expect(toggleMark("hi", "<u>", "</u>")).toBe("<u>hi</u>");
    expect(toggleMark("<u>hi</u>", "<u>", "</u>")).toBe("hi");
    expect(toggleMark("hi", "$", "$")).toBe("$hi$");
    expect(toggleMark("$hi$", "$", "$")).toBe("hi");
  });

  it("不重复包裹已包文本", () => {
    expect(toggleMark("**hi**", "**", "**")).toBe("hi");
    expect(toggleMark("hi", "`", "`")).toBe("`hi`");
    expect(toggleMark("`hi`", "`", "`")).toBe("hi");
  });
});

describe("readCellUnderlineStyle", () => {
  it("无 <u> 返回空对象", () => {
    expect(readCellUnderlineStyle("hi")).toEqual({});
  });

  it("读最外层 <u> 的线型与线色", () => {
    expect(
      readCellUnderlineStyle(
        '<u style="text-decoration-style:hollow-dot;text-decoration-color:#419e34;--u-color:#419e34">hi</u>',
      ),
    ).toEqual({ style: "hollow-dot", color: "#419e34" });
  });

  it("只读最外层：内层嵌套 <u> 不参与", () => {
    expect(
      readCellUnderlineStyle(
        '<u style="text-decoration-style:dashed">a<u style="text-decoration-style:wavy">b</u></u>',
      ),
    ).toEqual({ style: "dashed" });
  });

  it("裸 <u> 读出默认实线（#2727）", () => {
    expect(readCellUnderlineStyle("<u>hi</u>")).toEqual({ style: "solid" });
  });

  it("部分包裹的裸内层 <u> 也读出默认实线", () => {
    expect(readCellUnderlineStyle('甲<u style="">乙</u>丙')).toEqual({
      style: "solid",
    });
  });
});

describe("applyCellUnderlineStyle", () => {
  it("无 <u>：整段包一层并补自绘线型类", () => {
    expect(
      applyCellUnderlineStyle("hi", {
        style: "filled-dot",
        color: "#f2962c",
      }),
    ).toBe(
      '<u class="cm-underline-filled-dot" style="text-decoration-style:filled-dot;text-decoration-color:#f2962c;--u-color:#f2962c">hi</u>',
    );
  });

  it("已有 <u>：改线型只留一条，颜色同时写 --u-color", () => {
    expect(
      applyCellUnderlineStyle(
        '<u style="text-decoration-style:solid;text-decoration-color:#419e34">hi</u>',
        { style: "wavy", color: "#20b2aa" },
      ),
    ).toBe(
      '<u style="text-decoration-style:wavy;text-decoration-color:#20b2aa;--u-color:#20b2aa">hi</u>',
    );
  });

  it("已有 <u>：只改线型时保留原颜色", () => {
    expect(
      applyCellUnderlineStyle(
        '<u style="text-decoration-style:solid;text-decoration-color:#419e34;--u-color:#419e34">hi</u>',
        { style: "dashed" },
      ),
    ).toBe(
      '<u style="text-decoration-color:#419e34;--u-color:#419e34;text-decoration-style:dashed">hi</u>',
    );
  });

  it("restore 剥掉最外层 <u> 壳，保留内部文本", () => {
    expect(
      applyCellUnderlineStyle(
        '<u style="text-decoration-style:dashed">a**b**</u>',
        "restore",
      ),
    ).toBe("a**b**");
    expect(applyCellUnderlineStyle("hi", "restore")).toBe("hi");
  });

  it("不制造嵌套 <u>", () => {
    const out = applyCellUnderlineStyle("<u>hi</u>", { style: "dotted" });
    expect(out).not.toContain("<u><u");
    expect(out.match(/<u\b/g)).toHaveLength(1);
  });

  it("往返：写回后再读出同线型 / 线色", () => {
    const written = applyCellUnderlineStyle("hi", {
      style: "sketch-pencil",
      color: "#f2962c",
    });
    expect(readCellUnderlineStyle(written)).toEqual({
      style: "sketch-pencil",
      color: "#f2962c",
    });
    // 显示层补的 cm-underline-* 类在序列化回源码时归一掉，只剩受控 style。
    expect(roundTrip(written)).toBe(written.replace(/^<u class="[^"]*"/, "<u"));
  });
});

describe("列对齐解析 / 生成 / 循环", () => {
  it("parseAlignCell 认四种形状", () => {
    expect(parseAlignCell("---")).toBeNull();
    expect(parseAlignCell(":---")).toBe("left");
    expect(parseAlignCell(":---:")).toBe("center");
    expect(parseAlignCell("---:")).toBe("right");
    expect(parseAlignCell("  :--  ")).toBe("left");
  });

  it("parseAlignCell 拒绝非法形状", () => {
    expect(parseAlignCell(":-:")).toBe("center");
    expect(parseAlignCell("::")).toBeNull();
    expect(parseAlignCell("abc")).toBeNull();
    expect(parseAlignCell("")).toBeNull();
  });

  it("parseAlignRow 按列切分", () => {
    expect(parseAlignRow("| --- | :--- | :---: | ---: |")).toEqual([
      null,
      "left",
      "center",
      "right",
    ]);
    expect(parseAlignRow("| --- | --- |")).toEqual([null, null]);
  });

  it("formatAlignCell 往返一致", () => {
    expect(formatAlignCell(null)).toBe("---");
    expect(formatAlignCell("left")).toBe(":---");
    expect(formatAlignCell("center")).toBe(":---:");
    expect(formatAlignCell("right")).toBe("---:");
    for (const a of [null, "left", "center", "right"] as const) {
      expect(parseAlignCell(formatAlignCell(a))).toBe(a);
    }
  });

  it("cycleAlign 缺省→左→中→右→缺省", () => {
    expect(cycleAlign(null)).toBe("left");
    expect(cycleAlign("left")).toBe("center");
    expect(cycleAlign("center")).toBe("right");
    expect(cycleAlign("right")).toBeNull();
  });
});

describe("createTableDecorations 对齐解析", () => {
  it("从分隔行读出 aligns", () => {
    const doc = ["| A | B | C |", "| :-- | :-: | --: |", "| 1 | 2 | 3 |"].join(
      "\n",
    );
    const decos = createTableDecorations(doc);
    expect(decos).toHaveLength(1);
  });

  it("纯 --- 表格仍解析（回归）", () => {
    const doc = ["| A | B |", "| --- | --- |", "| 1 | 2 |"].join("\n");
    expect(createTableDecorations(doc)).toHaveLength(1);
    expect(tableCellRange(doc, 0, 0, 0)).toEqual({ from: 26, to: 27 });
  });

  it("带对齐的表格单元格偏移不变", () => {
    const doc = ["| A | B |", "| :--- | ---: |", "| 1 | 2 |"].join("\n");
    expect(tableCellRange(doc, 0, -1, 0)).toEqual({ from: 2, to: 3 });
    expect(tableCellRange(doc, 0, 0, 1)).not.toBeNull();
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
      {
        from: cellFrom + wrapped.indexOf("hello") + 1,
        to: cellFrom + wrapped.indexOf("hello") + 4,
      },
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

  it("命中落在放行标签内仍精确包裹（槽位偏移已修正）", () => {
    expect(renderCellText("<u>foo</u>", [{ from: 3, to: 6 }])).toBe(
      '<u><mark class="cm-search-hit">foo</mark></u>',
    );
    expect(renderCellText("x <u>foo</u> bar", [{ from: 5, to: 8 }])).toBe(
      'x <u><mark class="cm-search-hit">foo</mark></u> bar',
    );
  });

  it("命中落在公式内不泄漏私用区码点且公式仍渲染", () => {
    const m = renderCellText("$x+1$ tail", [{ from: 0, to: 5 }]);
    expect(m).toContain("katex");
    expect(m).not.toMatch(/[\uE000-\uE003]/);
  });

  it("math 关闭时公式内的 script 被转义（XSS 回退分支）", () => {
    disableCapability("math");
    try {
      const out = renderCellText("$<script>x</script>$");
      expect(out).not.toContain("<script>");
      expect(out).toContain("&lt;script&gt;");
    } finally {
      resetCapabilities();
    }
  });

  it("标签 / 公式 / 命中的任意组合都不泄漏私用区槽位码点", () => {
    const cases = [
      "<u>foo</u>",
      '<span class="mdb-color-red">bar</span>',
      "$x+1$",
      "x <u>$y$</u> z",
      '<u>foo</u> $x$ <span class="mdb-color-blue">b</span>',
    ];
    for (const c of cases) {
      expect(
        renderCellText(c, [{ from: 0, to: Math.min(3, c.length) }]),
      ).not.toMatch(/[\uE000-\uE003]/);
    }
  });
});

describe("cellDomToMarkdown（WYSIWYG 单元格序列化）", () => {
  it("往返受支持标记：**bold** / *italic* / ~~strike~~ / <u> / `code`", () => {
    expect(roundTrip("**bold**")).toBe("**bold**");
    expect(roundTrip("*italic*")).toBe("*italic*");
    expect(roundTrip("~~strike~~")).toBe("~~strike~~");
    expect(roundTrip("<u>u</u>")).toBe("<u>u</u>");
    expect(roundTrip("`code`")).toBe("`code`");
    expect(roundTrip("a **b** c *i* d")).toBe("a **b** c *i* d");
  });

  it("往返链接（安全 scheme）", () => {
    expect(roundTrip("[text](https://ok.com)")).toBe("[text](https://ok.com)");
    expect(roundTrip("[x](/rel)")).toBe("[x](/rel)");
  });

  it("丢弃可执行 scheme 的链接目标，只留文字", () => {
    expect(roundTrip("[x](javascript:alert(1))")).toBe("x)");
    expect(roundTrip("[x](data:text/html,x)")).toBe("x");
  });

  it("往返文字色 span；背景 span 由单元格外层保留（内层只回显文字）", () => {
    expect(roundTrip('<span class="mdb-color-red">hi</span>')).toBe(
      '<span class="mdb-color-red">hi</span>',
    );
    expect(roundTrip('<span class="mdb-bg-blue">hi</span>')).toBe("hi");
  });

  it("往返行内公式（data-tex 原子）", () => {
    expect(roundTrip("$x^2$")).toBe("$x^2$");
    expect(roundTrip("a $y$ b")).toBe("a $y$ b");
  });

  it("往返 code 包裹的公式（`$…$` 不丢）", () => {
    expect(roundTrip("`$x$`")).toBe("`$x$`");
    expect(roundTrip("`code`")).toBe("`code`");
  });

  it("未知行内节点降级为纯文本", () => {
    const host = document.createElement("div");
    host.innerHTML = '<span class="mdb-unknown">a<em>b</em>c</span>';
    expect(cellDomToMarkdown(host)).toBe("a*b*c");
  });

  it("execCommand 产出的 style span 映射回 markdown 标记（#21）", () => {
    const bold = document.createElement("div");
    bold.innerHTML = '<span style="font-weight:bold">hi</span>';
    expect(cellDomToMarkdown(bold)).toBe("**hi**");

    const bold700 = document.createElement("div");
    bold700.innerHTML = '<span style="font-weight:700">hi</span>';
    expect(cellDomToMarkdown(bold700)).toBe("**hi**");

    const italic = document.createElement("div");
    italic.innerHTML = '<span style="font-style:italic">hi</span>';
    expect(cellDomToMarkdown(italic)).toBe("*hi*");

    const strike = document.createElement("div");
    strike.innerHTML = '<span style="text-decoration:line-through">hi</span>';
    expect(cellDomToMarkdown(strike)).toBe("~~hi~~");

    const mixed = document.createElement("div");
    mixed.innerHTML =
      'a <span style="font-weight:bold">b</span> <span style="font-style:italic">c</span>';
    expect(cellDomToMarkdown(mixed)).toBe("a **b** *c*");
  });

  it("<br> 保留为行内换行；块级边界降级为空格（单元格不含真换行）", () => {
    const host = document.createElement("div");
    host.innerHTML = "a<br>b";
    expect(cellDomToMarkdown(host)).toBe("a<br>b");
    const block = document.createElement("div");
    block.innerHTML = "<div>a</div><div>b</div>";
    expect(cellDomToMarkdown(block)).toBe("a b");
  });

  it("<script> / <img> 标签永不存活", () => {
    const host = document.createElement("div");
    host.innerHTML = "<script>alert(1)</script><img src=x onerror=alert(1)>y";
    const out = cellDomToMarkdown(host);
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("<img");
    expect(out).toContain("alert(1)");
    expect(out).toContain("y");
  });

  it("序列化结果过 sanitizeCellText（无真换行 / 无裸竖线）", () => {
    const host = document.createElement("div");
    host.innerHTML = "a<br>b|c";
    expect(cellDomToMarkdown(host)).toBe("a<br>b c");
  });
});

/**
 * 单元格 contenteditable 里的下划线归一（#20 / normalizeUnderline）。
 *
 * 走真实路径：打开表头单元格编辑层 → 在编辑层内建选区 → selectionchange →
 * 胶囊下划线面板点「虚线」。jsdom 无布局 / getBoundingClientRect，补 polyfill。
 */
describe("单元格下划线归一（normalizeUnderline 选区作用域）", () => {
  let parent: HTMLElement;
  let view: EditorView;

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
    if (typeof Range !== "undefined") {
      const proto = Range.prototype as unknown as Record<string, unknown>;
      if (!("getClientRects" in proto)) {
        proto.getClientRects = () => [] as unknown as DOMRectList;
      }
      if (!("getBoundingClientRect" in proto)) {
        proto.getBoundingClientRect = () =>
          ({
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            width: 0,
            height: 0,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          }) as DOMRect;
      }
    }
  }

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    view.destroy();
    parent.remove();
    resetDecorationGuards();
  });

  function nextFrame(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 40));
  }

  function makeView(header: string): EditorView {
    const doc = [`| ${header} | B |`, "| --- | --- |", "| 甲 | 乙 |"].join(
      "\n",
    );
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: [markdown(), editorDecorations()],
      }),
    });
    view.requestMeasure();
    return view;
  }

  async function openHeaderEditor(): Promise<HTMLElement> {
    const cell = view.dom.querySelector<HTMLElement>(
      'th[data-row="-1"][data-col="0"]',
    );
    if (!cell) throw new Error("header cell not found");
    cell.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    await nextFrame();
    const editor = view.dom.querySelector<HTMLElement>(".cm-table-cell-input");
    if (!editor) throw new Error("cell editor not opened");
    return editor;
  }

  function selectRange(
    start: Node,
    startOffset: number,
    end: Node,
    endOffset: number,
  ): void {
    const sel = window.getSelection();
    if (!sel) throw new Error("no window selection");
    const range = document.createRange();
    range.setStart(start, startOffset);
    range.setEnd(end, endOffset);
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new Event("selectionchange", { bubbles: true }));
  }

  async function applyUnderlineStyle(label: string): Promise<void> {
    const capsule = document.querySelector<HTMLElement>(
      '[data-testid="selection-capsule"]',
    );
    if (!capsule) throw new Error("capsule not open");
    capsule
      .querySelector<HTMLButtonElement>(
        '.capsule-btn[data-action="format-underline"]',
      )!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextFrame();
    const panel = capsule.querySelector(
      '[data-testid="capsule-underline-panel"]',
    );
    if (!panel) throw new Error("underline panel not open");
    panel
      .querySelector<HTMLButtonElement>(
        `.capsule-panel-sample[aria-label="${label}"]`,
      )!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextFrame();
  }

  it("给两个 <u> 之间的纯文本加下划线，两个 <u> 都保留", async () => {
    makeView("<u>A</u> and <u>B</u>");
    const editor = await openHeaderEditor();
    const between = editor.childNodes[1]!;
    selectRange(between, 0, between, between.textContent!.length);

    await applyUnderlineStyle("下划线虚线");

    expect(editor.querySelectorAll("u")).toHaveLength(3);
    const markdown = cellDomToMarkdown(editor);
    expect(markdown).toContain("<u>A</u>");
    expect(markdown).toContain("<u>B</u>");
    expect(markdown).toContain('<u style="text-decoration-style:dashed">');
  });

  it("嵌套 <u><u>x</u></u> 覆盖选区归一成单条 <u>", async () => {
    makeView("<u><u>x</u></u>");
    const editor = await openHeaderEditor();
    // 显示 / 编辑层渲染已折叠嵌套 <u>（renderCellText 统一处理），
    // 编辑层起手就是单条 <u>。
    const u = editor.querySelector("u")!;
    expect(editor.querySelectorAll("u")).toHaveLength(1);
    const textNode = u.firstChild!;
    selectRange(textNode, 0, textNode, textNode.textContent!.length);

    await applyUnderlineStyle("下划线虚线");

    expect(editor.querySelectorAll("u")).toHaveLength(1);
    expect(cellDomToMarkdown(editor)).toBe(
      '<u style="text-decoration-style:dashed">x</u>',
    );
  });

  it("恢复默认只脱掉选区命中的 <u>，无关 <u> 不动", async () => {
    makeView("<u>A</u> and <u>B</u>");
    const editor = await openHeaderEditor();
    const firstU = editor.querySelector("u")!;
    selectRange(firstU.firstChild!, 0, firstU.firstChild!, 1);

    const capsule = document.querySelector<HTMLElement>(
      '[data-testid="selection-capsule"]',
    );
    if (!capsule) throw new Error("capsule not open");
    capsule
      .querySelector<HTMLButtonElement>(
        '.capsule-btn[data-action="format-underline"]',
      )!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextFrame();
    capsule
      .querySelector<HTMLButtonElement>(
        '[data-testid="capsule-underline-restore"]',
      )!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextFrame();

    expect(editor.querySelectorAll("u")).toHaveLength(1);
    expect(cellDomToMarkdown(editor)).toBe("A and <u>B</u>");
  });
});

/**
 * 表格选区胶囊（#2146）。
 *
 * 走真实路径：点列条选中整列 → selectColumnFor → refreshOverlay → renderBoundaries
 * 挂载胶囊。jsdom 无布局，polyfill 已补 getBoundingClientRect。
 */
describe("表格选区胶囊（#2146）", () => {
  let parent: HTMLElement;
  let view: EditorView;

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
    if (typeof Range !== "undefined") {
      const proto = Range.prototype as unknown as Record<string, unknown>;
      if (!("getClientRects" in proto)) {
        proto.getClientRects = () => [] as unknown as DOMRectList;
      }
      if (!("getBoundingClientRect" in proto)) {
        proto.getBoundingClientRect = () =>
          ({
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            width: 0,
            height: 0,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          }) as DOMRect;
      }
    }
  }

  beforeEach(() => {
    installPolyfills();
    resetDecorationGuards();
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    view.destroy();
    parent.remove();
    resetDecorationGuards();
  });

  function nextFrame(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 40));
  }

  function makeView(): EditorView {
    const doc = ["| A | B |", "| --- | --- |", "| 甲 | 乙 |"].join("\n");
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: [markdown(), editorDecorations()],
      }),
    });
    view.requestMeasure();
    return view;
  }

  async function selectColumn(col: number): Promise<void> {
    const bar = view.dom.querySelector<HTMLElement>(
      `.cm-table-col-bar[data-col="${col}"]`,
    );
    if (!bar) throw new Error("column bar not found");
    bar.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, cancelable: true }),
    );
    window.dispatchEvent(
      new PointerEvent("pointerup", { bubbles: true, cancelable: true }),
    );
    await nextFrame();
  }

  function capsuleActions(): string[] {
    const capsule = document.querySelector<HTMLElement>(
      '[data-testid="selection-capsule"]',
    );
    if (!capsule) throw new Error("cell selection capsule not mounted");
    return Array.from(
      capsule.querySelectorAll<HTMLElement>(".capsule-btn"),
    ).map((btn) => btn.dataset.action ?? "");
  }

  it("整列选区挂载胶囊：链接/对齐/清除格式 + 粗斜下划删除线代码颜色复制 + 删除", async () => {
    makeView();
    await nextFrame();
    await selectColumn(0);

    const actions = capsuleActions();
    expect(actions).toContain("format-link");
    expect(actions).toContain("align");
    expect(actions).toContain("clear-format");
    expect(actions).toContain("format-bold");
    expect(actions).toContain("format-italic");
    expect(actions).toContain("format-underline");
    expect(actions).toContain("format-strike");
    expect(actions).toContain("format-code");
    expect(actions).toContain("capsule-font");
    expect(actions).toContain("history-copy");
    expect(actions).toContain("history-delete");
  });

  it("部分单元格选区（非整行整列）不出现删除按钮", async () => {
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: ["| A | B | C |", "| --- | --- | --- |", "| 甲 | 乙 | 丙 |"].join(
          "\n",
        ),
        extensions: [markdown(), editorDecorations()],
      }),
    });
    view.requestMeasure();
    await nextFrame();
    const cellA = view.dom.querySelector<HTMLElement>(
      'td[data-row="0"][data-col="0"]',
    );
    const cellB = view.dom.querySelector<HTMLElement>(
      'td[data-row="0"][data-col="1"]',
    );
    if (!cellA || !cellB) throw new Error("cells not found");
    cellA.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );
    cellB.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false }));
    document.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, cancelable: true }),
    );
    await nextFrame();
    const actions = capsuleActions();
    expect(actions).toContain("format-link");
    expect(actions).not.toContain("history-delete");
  });

  it("align 面板：点居中把所选列设为居中", async () => {
    makeView();
    await nextFrame();
    await selectColumn(0);

    const capsule = document.querySelector<HTMLElement>(
      '[data-testid="selection-capsule"]',
    );
    capsule!
      .querySelector<HTMLButtonElement>('.capsule-btn[data-action="align"]')!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextFrame();
    const panel = capsule!.querySelector('[data-testid="capsule-align-panel"]');
    if (!panel) throw new Error("align panel not open");
    panel
      .querySelector<HTMLButtonElement>('[data-testid="capsule-align-center"]')!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextFrame();

    expect(view.state.doc.toString().split("\n")[2]).toBe("| :---: | --- |");
  });

  it("format-link 把单元格文本包成 [text]()", async () => {
    makeView();
    await nextFrame();
    await selectColumn(0);

    const capsule = document.querySelector<HTMLElement>(
      '[data-testid="selection-capsule"]',
    );
    capsule!
      .querySelector<HTMLButtonElement>(
        '.capsule-btn[data-action="format-link"]',
      )!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextFrame();

    const doc = view.state.doc.toString();
    expect(doc).toContain("[A]()");
    expect(doc).toContain("[甲]()");
  });

  it("clear-format 剥掉行内标记但保留链接", async () => {
    const doc = [
      "| **A** | B |",
      "| --- | --- |",
      "| [甲](https://x) | 乙 |",
    ].join("\n");
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: [markdown(), editorDecorations()],
      }),
    });
    view.requestMeasure();
    await nextFrame();
    await selectColumn(0);

    const capsule = document.querySelector<HTMLElement>(
      '[data-testid="selection-capsule"]',
    );
    capsule!
      .querySelector<HTMLButtonElement>(
        '.capsule-btn[data-action="clear-format"]',
      )!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextFrame();

    const next = view.state.doc.toString();
    expect(next).toContain("| A |");
    expect(next).not.toContain("**");
    expect(next).toContain("[甲](https://x)");
  });

  it("选区胶囊下划线：打开面板显示当前线型 / 线色", async () => {
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: [
          '| <u style="text-decoration-style:hollow-dot;text-decoration-color:#419e34;--u-color:#419e34">A</u> | B |',
          "| --- | --- |",
          "| 甲 | 乙 |",
        ].join("\n"),
        extensions: [markdown(), editorDecorations()],
      }),
    });
    view.requestMeasure();
    await nextFrame();
    await selectColumn(0);

    const capsule = document.querySelector<HTMLElement>(
      '[data-testid="selection-capsule"]',
    );
    capsule!
      .querySelector<HTMLButtonElement>(
        '.capsule-btn[data-action="format-underline"]',
      )!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextFrame();

    const panel = capsule!.querySelector(
      '[data-testid="capsule-underline-panel"]',
    );
    if (!panel) throw new Error("underline panel not open");
    const activeStyle = panel.querySelector<HTMLElement>(
      ".capsule-panel-sample.is-active",
    );
    expect(activeStyle?.getAttribute("aria-label")).toBe("下划线空圆心");
    const activeColor = panel.querySelector<HTMLElement>(
      ".capsule-swatch.is-active",
    );
    expect(activeColor?.dataset.swatch).toBe("#419e34");
  });

  it("选区胶囊下划线：点线型写回整列单元格", async () => {
    makeView();
    await nextFrame();
    await selectColumn(0);

    const capsule = document.querySelector<HTMLElement>(
      '[data-testid="selection-capsule"]',
    );
    capsule!
      .querySelector<HTMLButtonElement>(
        '.capsule-btn[data-action="format-underline"]',
      )!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextFrame();
    capsule
      ?.querySelector<HTMLElement>('[data-testid="capsule-underline-panel"]')
      ?.querySelector<HTMLButtonElement>(
        '.capsule-panel-sample[aria-label="下划线虚线"]',
      )!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextFrame();

    const doc = view.state.doc.toString();
    expect(doc).toContain('| <u style="text-decoration-style:dashed">A</u> |');
    expect(doc).toContain('| <u style="text-decoration-style:dashed">甲</u> |');
  });

  it("选区胶囊下划线：恢复默认剥掉 <u> 壳", async () => {
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: [
          '| <u style="text-decoration-style:dashed">A</u> | B |',
          "| --- | --- |",
          "| 甲 | 乙 |",
        ].join("\n"),
        extensions: [markdown(), editorDecorations()],
      }),
    });
    view.requestMeasure();
    await nextFrame();
    await selectColumn(0);

    const capsule = document.querySelector<HTMLElement>(
      '[data-testid="selection-capsule"]',
    );
    capsule!
      .querySelector<HTMLButtonElement>(
        '.capsule-btn[data-action="format-underline"]',
      )!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextFrame();
    capsule
      ?.querySelector<HTMLElement>('[data-testid="capsule-underline-panel"]')
      ?.querySelector<HTMLButtonElement>(
        '[data-testid="capsule-underline-restore"]',
      )!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextFrame();

    const doc = view.state.doc.toString();
    expect(doc).toContain("| A |");
    expect(doc).not.toContain("<u");
  });
});
