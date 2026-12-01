import { describe, expect, it } from "vitest";
import { decideNextIndex } from "../components/Content/VideoPlayer";

const shuffle = (listLength: number, currentIndex: number, played: number[]) =>
  decideNextIndex({
    listLength,
    currentIndex,
    mode: "shuffle",
    played: new Set(played),
  });

describe("decideNextIndex 随机池", () => {
  it("排除当前项", () => {
    for (let i = 0; i < 200; i++) {
      expect(shuffle(3, 1, [1])).not.toBe(1);
    }
  });

  it("一轮内不重复：已播集合内不二次命中", () => {
    for (let i = 0; i < 200; i++) {
      const next = shuffle(4, 0, [0, 1]);
      expect([1]).not.toContain(next);
      expect([2, 3]).toContain(next);
    }
  });

  it("一轮播完重开且不连续同一项", () => {
    // 3 项，当前 2，已播 {0,1,2} → 池空 → 重开且排除当前项 2。
    for (let i = 0; i < 200; i++) {
      expect([0, 1]).toContain(shuffle(3, 2, [0, 1, 2]));
    }
  });

  it("重开后仍可命中上轮项（只排除当前项）", () => {
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) {
      seen.add(shuffle(3, 2, [0, 1, 2]));
    }
    expect(seen).toEqual(new Set([0, 1]));
  });

  it("单项列表返回 0", () => {
    expect(shuffle(1, 0, [0])).toBe(0);
  });

  it("两项列表交替且不重复", () => {
    // 当前 0，已播 {0} → 只能 1；再 1 已播 {0,1} → 重开排除 1 → 0。
    expect(shuffle(2, 0, [0])).toBe(1);
    expect(shuffle(2, 1, [0, 1])).toBe(0);
  });
});

describe("decideNextIndex 顺序档", () => {
  it("列表循环：环绕到下一项", () => {
    expect(
      decideNextIndex({
        listLength: 3,
        currentIndex: 2,
        mode: "playlist",
        played: new Set(),
      }),
    ).toBe(0);
    expect(
      decideNextIndex({
        listLength: 3,
        currentIndex: 0,
        mode: "playlist",
        played: new Set(),
      }),
    ).toBe(1);
  });

  it("默认档：同样环绕（既有顺序语义不变）", () => {
    expect(
      decideNextIndex({
        listLength: 3,
        currentIndex: 1,
        mode: "none",
        played: new Set(),
      }),
    ).toBe(2);
  });

  it("空列表返回 -1", () => {
    expect(
      decideNextIndex({
        listLength: 0,
        currentIndex: -1,
        mode: "shuffle",
        played: new Set(),
      }),
    ).toBe(-1);
  });
});
