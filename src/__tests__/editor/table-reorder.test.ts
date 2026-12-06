import { describe, expect, it } from "vitest";
import {
  moveArrayItem,
  moveColumnData,
  moveRows,
} from "../../editors/decorations/table";

const HEADER = ["A", "B", "C"];
const ROWS = [
  ["1", "2", "3"],
  ["4", "5", "6"],
];
const WIDTHS = [40, 35, 25];
const ALIGNS = ["left", null, "right"] as const;

describe("moveArrayItem", () => {
  it("0 → 2 把首项移到末尾", () => {
    expect(moveArrayItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
  });

  it("2 → 0 把末项移到开头", () => {
    expect(moveArrayItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
  });

  it("目标越界被 clamp 到 [0, count-1]", () => {
    expect(moveArrayItem(["a", "b", "c"], 0, 99)).toEqual(["b", "c", "a"]);
    expect(moveArrayItem(["a", "b", "c"], 2, -5)).toEqual(["c", "a", "b"]);
  });

  it("from 越界原样返回副本", () => {
    const input = ["a", "b"];
    expect(moveArrayItem(input, 5, 0)).toEqual(["a", "b"]);
    expect(moveArrayItem(input, -1, 0)).toEqual(["a", "b"]);
  });

  it("from === to 返回副本", () => {
    const input = ["a", "b", "c"];
    expect(moveArrayItem(input, 1, 1)).toEqual(["a", "b", "c"]);
  });

  it("不改输入，返回新数组", () => {
    const input = ["a", "b", "c"];
    const out = moveArrayItem(input, 0, 2);
    expect(input).toEqual(["a", "b", "c"]);
    expect(out).not.toBe(input);
  });

  it("空数组安全", () => {
    expect(moveArrayItem([], 0, 0)).toEqual([]);
  });
});

describe("moveColumnData", () => {
  it("0 → 2：表头 / 每行 / widths / aligns 一起移动", () => {
    const moved = moveColumnData(
      [...HEADER],
      ROWS.map((r) => [...r]),
      [...WIDTHS],
      [...ALIGNS],
      0,
      2,
    );
    expect(moved.header).toEqual(["B", "C", "A"]);
    expect(moved.rows).toEqual([
      ["2", "3", "1"],
      ["5", "6", "4"],
    ]);
    expect(moved.widths).toEqual([35, 25, 40]);
    expect(moved.aligns).toEqual([null, "right", "left"]);
  });

  it("1 → 0：中间列移到开头", () => {
    const moved = moveColumnData(
      [...HEADER],
      ROWS.map((r) => [...r]),
      [...WIDTHS],
      [...ALIGNS],
      1,
      0,
    );
    expect(moved.header).toEqual(["B", "A", "C"]);
    expect(moved.rows[0]).toEqual(["2", "1", "3"]);
    expect(moved.widths).toEqual([35, 40, 25]);
    expect(moved.aligns).toEqual([null, "left", "right"]);
  });

  it("目标 clamp 到末尾", () => {
    const moved = moveColumnData(
      [...HEADER],
      ROWS.map((r) => [...r]),
      [...WIDTHS],
      [...ALIGNS],
      0,
      99,
    );
    expect(moved.header).toEqual(["B", "C", "A"]);
  });

  it("不改输入（表头 / 行 / widths / aligns）", () => {
    const header = [...HEADER];
    const rows = ROWS.map((r) => [...r]);
    const widths = [...WIDTHS];
    const aligns = [...ALIGNS];
    moveColumnData(header, rows, widths, aligns, 0, 2);
    expect(header).toEqual(HEADER);
    expect(rows).toEqual(ROWS);
    expect(widths).toEqual(WIDTHS);
    expect(aligns).toEqual([...ALIGNS]);
  });

  it("单列表格重排是恒等", () => {
    const moved = moveColumnData(["A"], [["1"]], [100], [null], 0, 0);
    expect(moved.header).toEqual(["A"]);
    expect(moved.rows).toEqual([["1"]]);
    expect(moved.widths).toEqual([100]);
  });
});

describe("moveRows", () => {
  it("0 → 2：首行移到末尾", () => {
    const rows = [
      ["1", "2"],
      ["3", "4"],
      ["5", "6"],
    ];
    expect(moveRows(rows, 0, 2)).toEqual([
      ["3", "4"],
      ["5", "6"],
      ["1", "2"],
    ]);
  });

  it("2 → 0：末行移到开头", () => {
    const rows = [
      ["1", "2"],
      ["3", "4"],
      ["5", "6"],
    ];
    expect(moveRows(rows, 2, 0)).toEqual([
      ["5", "6"],
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  it("目标 clamp 到 [0, count-1]", () => {
    const rows = [
      ["1"],
      ["2"],
    ];
    expect(moveRows(rows, 0, 99)).toEqual([["2"], ["1"]]);
    expect(moveRows(rows, 1, -1)).toEqual([["2"], ["1"]]);
  });

  it("不改输入", () => {
    const rows = [
      ["1", "2"],
      ["3", "4"],
    ];
    const out = moveRows(rows, 0, 1);
    expect(rows).toEqual([
      ["1", "2"],
      ["3", "4"],
    ]);
    expect(out).not.toBe(rows);
  });
});
