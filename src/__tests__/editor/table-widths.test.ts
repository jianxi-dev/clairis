import { describe, expect, it } from "vitest";
import {
  createTableDecorations,
  parseTableWidths,
  tableCellRange,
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
