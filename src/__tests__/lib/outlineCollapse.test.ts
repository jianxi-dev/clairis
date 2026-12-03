import { describe, it, expect } from "vitest";
import {
  outlineChildrenEnd,
  outlineHiddenByCollapse,
  outlineVisibleIndex,
  type OutlineHeading,
} from "../../lib/outline";

/**
 * editor-surface-batch28 / A.1：大纲层级折叠的子级区间与可见下标纯函数。
 * 折叠态只过滤 shownHeadings，不改文档；隐藏项不参与 currentIndex 跟随，
 * 定位收敛到最近可见祖先。
 */

const H = (level: number, text: string): OutlineHeading => ({
  level,
  text,
  line: 0,
});

describe("outlineChildrenEnd（子级区间末尾下标）", () => {
  const headings = [
    H(1, "甲"),
    H(2, "甲一"),
    H(3, "甲一一"),
    H(2, "甲二"),
    H(1, "乙"),
  ];

  it("含全部连续更深层级", () => {
    expect(outlineChildrenEnd(headings, 0)).toBe(3);
  });

  it("同级即停止", () => {
    expect(outlineChildrenEnd(headings, 1)).toBe(2);
  });

  it("无子级返回自身", () => {
    expect(outlineChildrenEnd(headings, 4)).toBe(4);
  });

  it("越界返回入参", () => {
    expect(outlineChildrenEnd(headings, -1)).toBe(-1);
    expect(outlineChildrenEnd(headings, 99)).toBe(99);
  });
});

describe("outlineHiddenByCollapse（折叠后被隐藏的下标集）", () => {
  const headings = [
    H(1, "甲"),
    H(2, "甲一"),
    H(3, "甲一一"),
    H(2, "甲二"),
    H(1, "乙"),
    H(2, "乙一"),
  ];

  it("折叠父标题隐藏其子级区间（不含自身）", () => {
    expect([...outlineHiddenByCollapse(headings, new Set([0]))].sort()).toEqual(
      [1, 2, 3],
    );
  });

  it("无子级折叠不隐藏任何项", () => {
    // 乙（下标 4）有子级 乙一（下标 5），折叠即隐藏 5。
    expect([...outlineHiddenByCollapse(headings, new Set([4]))]).toEqual([5]);
    // 乙一（下标 5）无子级，折叠不隐藏任何项。
    expect(outlineHiddenByCollapse(headings, new Set([5])).size).toBe(0);
  });

  it("多个折叠取并集", () => {
    const hidden = outlineHiddenByCollapse(headings, new Set([0, 4]));
    expect([...hidden].sort()).toEqual([1, 2, 3, 5]);
  });

  it("越界下标忽略", () => {
    expect(outlineHiddenByCollapse(headings, new Set([99])).size).toBe(0);
  });
});

describe("outlineVisibleIndex（文档下标 → 可见下标）", () => {
  const headings = [
    H(1, "甲"),
    H(2, "甲一"),
    H(3, "甲一一"),
    H(2, "甲二"),
    H(1, "乙"),
    H(2, "乙一"),
  ];

  it("无折叠时即文档下标", () => {
    expect(outlineVisibleIndex(headings, new Set(), 3)).toBe(3);
  });

  it("可见项收敛到可见序列中的次序", () => {
    // 折叠 0 → 隐藏 1,2,3；可见序列 [甲, 乙, 乙一]，文档下标 4 → 可见 1。
    expect(outlineVisibleIndex(headings, new Set([0]), 4)).toBe(1);
  });

  it("被隐藏时收敛到最近可见祖先", () => {
    // 折叠 0 → 隐藏 1,2,3；文档下标 2（甲一一）→ 可见祖先 甲（可见下标 0）。
    expect(outlineVisibleIndex(headings, new Set([0]), 2)).toBe(0);
  });

  it("隐藏项收敛到其直接可见父级", () => {
    // 折叠 1（甲一）→ 隐藏 2；文档下标 2 → 可见祖先 甲一（可见下标 1）。
    expect(outlineVisibleIndex(headings, new Set([1]), 2)).toBe(1);
  });

  it("可见项在折叠后按可见序列重排", () => {
    // 折叠 0 → 可见 [甲, 乙, 乙一]；文档下标 5（乙一）→ 可见下标 2。
    expect(outlineVisibleIndex(headings, new Set([0]), 5)).toBe(2);
  });

  it("首项即被隐藏时收敛到首个可见项", () => {
    // 折叠 0 与 1 → 隐藏 1,2,3；文档下标 1 → 首个可见项 甲（可见下标 0）。
    expect(outlineVisibleIndex(headings, new Set([0, 1]), 1)).toBe(0);
  });
});
