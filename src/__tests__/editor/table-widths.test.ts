import { describe, expect, it } from "vitest";
import {
  cellDisplayText,
  contentColumnWidths,
  createTableDecorations,
  createTableWidthsCommentDecorations,
  distributeColumnWidths,
  findTables,
  measureCellWidth,
  minRowsColumnWidths,
  parseTableWidths,
  tableCellRange,
  widthsAfterColumnDelete,
} from "../../editors/decorations/table";

const COMMENT = "<!-- table-widths: 40,35,25 -->";
const DOC = [
  COMMENT,
  "| A | B | C |",
  "| --- | --- | --- |",
  "| 1 | 2 | 3 |",
].join("\n");

describe("parseTableWidths", () => {
  it("parses valid integer percentages summing to 100", () => {
    expect(parseTableWidths(COMMENT, 3)).toEqual([40, 35, 25]);
    expect(parseTableWidths("<!-- table-widths: 50,50 -->", 2)).toEqual([
      50, 50,
    ]);
    expect(parseTableWidths("  <!-- table-widths: 100 -->  ", 1)).toEqual([
      100,
    ]);
  });

  it("rejects missing / malformed / mismatched lines", () => {
    expect(parseTableWidths("plain text", 3)).toBeNull();
    expect(parseTableWidths("<!-- table-widths: 40,35 -->", 3)).toBeNull();
    expect(parseTableWidths("<!-- table-widths: 40,35,26 -->", 3)).toBeNull();
    expect(parseTableWidths("<!-- table-widths: 40,35,x -->", 3)).toBeNull();
    expect(
      parseTableWidths("<!-- table-widths: 40.5,35,24.5 -->", 3),
    ).toBeNull();
    expect(parseTableWidths("<!-- table-widths:  -->", 0)).toBeNull();
  });
});

describe("tableCellRange with a widths comment line", () => {
  it("keeps cell offsets correct with the comment line present", () => {
    const header = tableCellRange(DOC, 0, -1, 0);
    expect(header).not.toBeNull();
    expect(DOC.slice(header!.from, header!.to)).toBe("A");
    const last = tableCellRange(DOC, 0, 0, 2);
    expect(last).not.toBeNull();
    expect(DOC.slice(last!.from, last!.to)).toBe("3");
  });

  it("finds the table without a comment line", () => {
    const plain = ["| A | B |", "| --- | --- |", "| 1 | 2 |"].join("\n");
    const cell = tableCellRange(plain, 0, 0, 0);
    expect(plain.slice(cell!.from, cell!.to)).toBe("1");
  });
});

describe("createTableDecorations with a widths comment", () => {
  it("includes the comment line in the replaced range", () => {
    const decos = createTableDecorations(DOC);
    expect(decos).toHaveLength(1);
    expect(decos[0]!.from).toBe(0);
    expect(DOC.slice(decos[0]!.from, decos[0]!.to)).toBe(DOC);
  });

  it("does not treat the comment as a table without a following table", () => {
    const decos = createTableDecorations(`${COMMENT}\n正文`);
    expect(decos).toHaveLength(0);
  });
});

describe("createTableWidthsCommentDecorations（孤立注释隐藏）", () => {
  it("隐藏与表格隔空行的孤立注释行", () => {
    const doc = [
      "前言",
      "",
      "<!-- table-widths: 12,54,18,16 -->",
      "",
      "<!-- table-widths: 14,12,61,13 -->",
      "| 状态 | 模块 | 已实现内容 | 依据 |",
      "| --- | --- | --- | --- |",
      "| 已搭 | 安全组织 | 内容 | [1] |",
    ].join("\n");
    const decos = createTableWidthsCommentDecorations(doc);
    const hidden = decos.map((d) => doc.slice(d.from, d.to));
    expect(hidden).toContain("<!-- table-widths: 12,54,18,16 -->");
    // 紧邻表头的注释已被表格替换区间覆盖，不重复隐藏。
    expect(hidden).not.toContain("<!-- table-widths: 14,12,61,13 -->");
  });

  it("注释与表格之间无空行时已被表格区间覆盖，不重复隐藏", () => {
    const doc = ["前言", "", COMMENT, "| A | B | C |", "| --- | --- | --- |", "| 1 | 2 | 3 |"].join(
      "\n",
    );
    expect(createTableWidthsCommentDecorations(doc)).toHaveLength(0);
  });

  it("围栏代码块内的同名注释不隐藏", () => {
    const doc = ["```", COMMENT, "```", "", "正文"].join("\n");
    expect(createTableWidthsCommentDecorations(doc)).toHaveLength(0);
  });

  it("带尾随空白的注释行同样隐藏", () => {
    const doc = ["前言", "", `${COMMENT}   `, "", "正文"].join("\n");
    const decos = createTableWidthsCommentDecorations(doc);
    expect(decos).toHaveLength(1);
    expect(doc.slice(decos[0]!.from, decos[0]!.to)).toBe(`${COMMENT}   `);
  });
});

describe("findTables 列宽注释与表格之间隔空行（#2726）", () => {
  const TABLE = ["| A | B | C |", "| --- | --- | --- |", "| 1 | 2 | 3 |"].join(
    "\n",
  );

  it("注释与表格之间隔空行时仍取到列宽", () => {
    const doc = `${COMMENT}\n\n${TABLE}`;
    expect(findTables(doc)[0]!.widths).toEqual([40, 35, 25]);
  });

  it("注释与表格紧邻时同样取到列宽（回归）", () => {
    const doc = `${COMMENT}\n${TABLE}`;
    expect(findTables(doc)[0]!.widths).toEqual([40, 35, 25]);
  });

  it("注释上方还有标题时按最近注释取列宽", () => {
    const doc = `# 标题\n\n${COMMENT}\n\n${TABLE}`;
    expect(findTables(doc)[0]!.widths).toEqual([40, 35, 25]);
  });

  it("注释与表格之间的空行属于被替换区间（不裸露）", () => {
    const doc = `${COMMENT}\n\n${TABLE}`;
    const decos = createTableDecorations(doc);
    expect(decos).toHaveLength(1);
    expect(doc.slice(decos[0]!.from, decos[0]!.to)).toBe(doc);
  });
});

describe("contentColumnWidths", () => {
  it("sums to 100 and gives wider content more width", () => {
    const widths = contentColumnWidths(
      ["A", "B"],
      [["short", "a very very long piece of content here"]],
    );
    expect(widths.reduce((a, b) => a + b, 0)).toBe(100);
    expect(widths[1]).toBeGreaterThan(widths[0]);
  });

  it("floors short columns so they do not collapse to one character", () => {
    const widths = contentColumnWidths(
      ["A", "B", "C", "D"],
      [["x", "y", "z", "a very very long piece of content here"]],
    );
    expect(widths.reduce((a, b) => a + b, 0)).toBe(100);
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(12);
  });

  it("keeps equal content equal", () => {
    expect(contentColumnWidths(["A", "B"], [["x", "y"]])).toEqual([50, 50]);
  });
});

describe("minRowsColumnWidths（#2176：默认列宽按最少行数优化）", () => {
  const LONG = "a very very long piece of content here";

  /** 复刻高度模型：表头行 + 各数据行的最大行数之和。 */
  const heightOf = (widths: number[], header: string[], rows: string[][]) => {
    const units = (t: string) => measureCellWidth(t);
    const lines = (u: number, pct: number) =>
      Math.max(1, Math.ceil(u / Math.max(1, (pct * 130) / 100)));
    let h = Math.max(...header.map((t, c) => lines(units(t), widths[c]!)));
    for (const row of rows) {
      h += Math.max(...row.map((t, c) => lines(units(t), widths[c]!)));
    }
    return h;
  };

  /** 复刻旧默认算法：每列取最宽单元格 clamp 6..48，再按比例分 100（min 12）。 */
  const oldWidestWidths = (header: string[], rows: string[][]) => {
    const weights = header.map((head, col) => {
      let widest = measureCellWidth(head);
      for (const row of rows) {
        widest = Math.max(widest, measureCellWidth(row[col] ?? ""));
      }
      return Math.min(48, Math.max(6, widest));
    });
    return distributeColumnWidths(weights);
  };

  it("长列拿到比短列更多宽度，且总高不高于均分与旧算法", () => {
    const header = ["A", "B", "C"];
    const rows = [["1", LONG, "3"]];
    const widths = minRowsColumnWidths(header, rows);
    const old = oldWidestWidths(header, rows);
    expect(widths.reduce((a, b) => a + b, 0)).toBe(100);
    expect(widths[0]).toBeLessThanOrEqual(15);
    expect(widths[1]).toBeGreaterThan(widths[0]);
    expect(widths[1]).toBeGreaterThan(widths[2]);
    const even = [34, 33, 33];
    expect(heightOf(widths, header, rows)).toBeLessThanOrEqual(
      heightOf(even, header, rows),
    );
    expect(heightOf(widths, header, rows)).toBeLessThanOrEqual(
      heightOf(old, header, rows),
    );
  });

  it("病因 / Quiet 形状：长文本列更宽，短列被压缩", () => {
    const header = ["#", "病因", "Quiet 的对应做法"];
    const rows = [
      ["1", "很长的病因文本很长的病因文本很长的病因文本", "短"],
      ["2", "另一个很长的病因描述另一个很长的病因描述", "做法"],
    ];
    const widths = minRowsColumnWidths(header, rows);
    expect(widths.reduce((a, b) => a + b, 0)).toBe(100);
    expect(widths[0]).toBeLessThanOrEqual(15);
    expect(widths[1]).toBeGreaterThan(widths[0]);
    expect(widths[1]).toBeGreaterThan(widths[2]);
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(12);
  });

  it("Quiet 中等时：短 # 压到最小、病因最宽、总高 ≤ 旧最宽算法", () => {
    const header = ["#", "病因", "Quiet 的对应做法"];
    const rows = [
      [
        "1",
        "很长的病因文本很长的病因文本很长的病因文本",
        "对应的做法是把内容拆成结构化块",
      ],
      ["2", "另一个很长的病因描述另一个很长的病因描述", "按语义分组逐块渲染"],
    ];
    const widths = minRowsColumnWidths(header, rows);
    const old = oldWidestWidths(header, rows);
    expect(widths.reduce((a, b) => a + b, 0)).toBe(100);
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(12);
    expect(widths[0]).toBeLessThanOrEqual(15);
    expect(widths[1]).toBeGreaterThan(widths[0]);
    expect(widths[1]).toBeGreaterThanOrEqual(widths[2]);
    expect(heightOf(widths, header, rows)).toBeLessThanOrEqual(
      heightOf(old, header, rows),
    );
  });

  it("用户真实长行：短列压到最小、病因最宽且 ≥ 旧最宽、总高 ≤ 旧", () => {
    const header = ["#", "病因", "Quiet 的对应做法"];
    const rows = [
      [
        "1",
        "栏正文渲染是逐行 DOM 孪生，只认标题/列表/行内。renderBlockDom（block-dom.ts:33-56）逐行 renderBlockLine：headingRegex → 标题；classifyListLine → 列表行；其余全是普通行 + renderCellText 行内渲染。代码围栏、表格、callout、图片、数学块在栏内统统按普通文本行输出。",
        "栏内 children 就是完整的块列表，走与正文同一条渲染路径（grid.rs:206），任何块类型无需栏内特判。",
      ],
      [
        "2",
        "splitCells 按空行切顶层块。多行结构（表格、代码块内部的空行、块间空行）会被切成多个 cell，与栏数错位后 padded 重排，内容跨栏串位。且 rebuildColumns 对嵌套围栏直接返回 null 拒绝，嵌套 ::: 静默失效。",
        "模型上栏的 children 是显式块列表，哪一块属于哪栏由树结构回答，不需要文本启发式。",
      ],
    ];
    const widths = minRowsColumnWidths(header, rows);
    const old = oldWidestWidths(header, rows);
    expect(widths.reduce((a, b) => a + b, 0)).toBe(100);
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(12);
    expect(widths[0]).toBeLessThanOrEqual(15);
    expect(widths[1]).toBeGreaterThanOrEqual(widths[2]);
    expect(widths[1]).toBeGreaterThanOrEqual(old[1]!);
    expect(heightOf(widths, header, rows)).toBeLessThanOrEqual(
      heightOf(old, header, rows),
    );
  });

  it("边界：单列 [100]、空行、表头比正文长、≥9 列动态 min", () => {
    expect(minRowsColumnWidths(["A"], [["x"]])).toEqual([100]);
    expect(minRowsColumnWidths([], [])).toEqual([]);
    const emptyRows = minRowsColumnWidths(["A", "B", "C"], []);
    expect(emptyRows.reduce((a, b) => a + b, 0)).toBe(100);
    const headLong = minRowsColumnWidths(["很长的表头", "B"], [["x", "y"]]);
    expect(headLong[0]).toBeGreaterThanOrEqual(headLong[1]);
    const nine = minRowsColumnWidths(
      ["A", "B", "C", "D", "E", "F", "G", "H", "I"],
      [["1", "2", "3", "4", "5", "6", "7", "8", "9"]],
    );
    expect(nine.reduce((a, b) => a + b, 0)).toBe(100);
    expect(Math.min(...nine)).toBeGreaterThanOrEqual(11);
  });

  it("可见文本计量：剥掉背景 span 与 markdown / HTML 标记", () => {
    expect(cellDisplayText('<span class="mdb-bg-blue">hello</span>')).toBe(
      "hello",
    );
    expect(cellDisplayText("**b** `c` <u>u</u> [t](url) $x$")).toBe(
      "b c u t x",
    );
    expect(measureCellWidth("**bold**")).toBe(measureCellWidth("bold"));
    expect(measureCellWidth("[t](https://long.url)")).toBe(
      measureCellWidth("t"),
    );
  });
});

describe("widthsAfterColumnDelete（用户④：删列后按剩余内容重算）", () => {
  it("删列后列数 −1、和 = 100，且比例跟随剩余内容", () => {
    const header = ["短", "中", "很长很长很长很长很长很长很长很长的列"];
    const rows = [["x", "y", "z"]];
    const before = contentColumnWidths(header, rows);
    const after = widthsAfterColumnDelete(before, 2, header.slice(0, 2), [
      ["x", "y"],
    ]);
    expect(after).toHaveLength(2);
    expect(after.reduce((a, b) => a + b, 0)).toBe(100);
    expect(after).toEqual(
      contentColumnWidths(header.slice(0, 2), [["x", "y"]]),
    );
  });

  it("删掉的宽度不再并给邻列（旧实现会留下已删列的比例）", () => {
    const header = ["A", "B", "C"];
    const rows = [["1", "2", "3"]];
    const after = widthsAfterColumnDelete(
      [80, 10, 10],
      0,
      ["B", "C"],
      [["2", "3"]],
    );
    expect(after).toEqual([50, 50]);
  });

  it("尾部删除同样按剩余内容重算", () => {
    const header = ["A", "B", "C"];
    const rows = [["1", "2", "3"]];
    const after = widthsAfterColumnDelete(
      [10, 10, 80],
      2,
      ["A", "B"],
      [["1", "2"]],
    );
    expect(after).toEqual([50, 50]);
  });

  it("只剩一列时归一到 100", () => {
    const after = widthsAfterColumnDelete([30, 70], 0, ["B"], [["2"]]);
    expect(after).toEqual([100]);
  });
});
