import { describe, expect, it } from "vitest";
import {
  contentColumnWidths,
  createTableDecorations,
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
    expect(parseTableWidths("<!-- table-widths: 40.5,35,24.5 -->", 3)).toBeNull();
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
    expect(after).toEqual(contentColumnWidths(header.slice(0, 2), [["x", "y"]]));
  });

  it("删掉的宽度不再并给邻列（旧实现会留下已删列的比例）", () => {
    const header = ["A", "B", "C"];
    const rows = [["1", "2", "3"]];
    const after = widthsAfterColumnDelete([80, 10, 10], 0, ["B", "C"], [
      ["2", "3"],
    ]);
    expect(after).toEqual([50, 50]);
  });

  it("尾部删除同样按剩余内容重算", () => {
    const header = ["A", "B", "C"];
    const rows = [["1", "2", "3"]];
    const after = widthsAfterColumnDelete([10, 10, 80], 2, ["A", "B"], [
      ["1", "2"],
    ]);
    expect(after).toEqual([50, 50]);
  });

  it("只剩一列时归一到 100", () => {
    const after = widthsAfterColumnDelete([30, 70], 0, ["B"], [["2"]]);
    expect(after).toEqual([100]);
  });
});
