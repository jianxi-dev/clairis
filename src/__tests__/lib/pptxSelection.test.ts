import { describe, expect, it } from "vitest";
import {
  groupSelection,
  marqueeHits,
  rangeSelection,
  singleSelection,
  toggleSelection,
} from "../../lib/pptxSelection";

describe("pptxSelection 选中模型纯函数", () => {
  it("singleSelection 只保留一项", () => {
    expect([...singleSelection(2)]).toEqual([2]);
    expect(singleSelection(0).size).toBe(1);
  });

  it("toggleSelection：未选加入、已选移除，不改原集合", () => {
    const base = new Set([1, 3]);
    const added = toggleSelection(base, 2);
    expect([...added].sort()).toEqual([1, 2, 3]);
    const removed = toggleSelection(base, 1);
    expect([...removed]).toEqual([3]);
    // 纯函数：原集合不被就地修改。
    expect([...base]).toEqual([1, 3]);
  });

  it("rangeSelection：双向闭区间且两端顺序无关", () => {
    expect([...rangeSelection(1, 4)].sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4,
    ]);
    expect([...rangeSelection(4, 1)].sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4,
    ]);
    expect([...rangeSelection(2, 2)]).toEqual([2]);
  });

  it("groupSelection：并入整组、空组不变、不改原集合", () => {
    const base = new Set([4]);
    const merged = groupSelection(base, [0, 1, 2]);
    expect([...merged].sort((a, b) => a - b)).toEqual([0, 1, 2, 4]);
    // 重复点击幂等：并集不取消已选项。
    expect([...groupSelection(merged, [0, 1, 2])].sort((a, b) => a - b)).toEqual(
      [0, 1, 2, 4],
    );
    // indices 内重复项只计一次。
    expect([...groupSelection(new Set(), [1, 1, 2])].sort((a, b) => a - b)).toEqual(
      [1, 2],
    );
    // 空组：返回原集合副本，不就地修改。
    const empty = groupSelection(base, []);
    expect([...empty]).toEqual([4]);
    expect(empty).not.toBe(base);
    expect([...base]).toEqual([4]);
  });

  it("marqueeHits：相交命中、边界相切不算命中", () => {
    const items = [
      { index: 0, left: 0, top: 0, right: 10, bottom: 10 },
      { index: 1, left: 20, top: 0, right: 30, bottom: 10 },
      { index: 2, left: 0, top: 20, right: 10, bottom: 30 },
    ];
    // 只与第 0 项相交。
    expect([
      ...marqueeHits(items, { left: 5, top: 5, right: 15, bottom: 15 }),
    ]).toEqual([0]);
    // 覆盖第 0、1 项（横向跨过间隙）。
    expect(
      [...marqueeHits(items, { left: 5, top: 5, right: 25, bottom: 8 })].sort(),
    ).toEqual([0, 1]);
    // 右边界与第 1 项左边界相切：不算命中（左闭右开）。
    expect([
      ...marqueeHits(items, { left: 10, top: 0, right: 20, bottom: 10 }),
    ]).toEqual([]);
    // 完全不相交。
    expect(
      marqueeHits(items, { left: 100, top: 100, right: 110, bottom: 110 }).size,
    ).toBe(0);
  });
});
