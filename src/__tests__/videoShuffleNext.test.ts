import { describe, expect, it } from "vitest";
import {
  decideNextIndex,
  shuffleRoundNeedsReset,
} from "../components/Content/VideoPlayer";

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

describe("shuffleRoundNeedsReset 轮次重置探测", () => {
  it("仍有未播项 → 不重置", () => {
    expect(shuffleRoundNeedsReset(3, 0, new Set([0]))).toBe(false);
    expect(shuffleRoundNeedsReset(3, 0, new Set([0, 1]))).toBe(false);
    expect(shuffleRoundNeedsReset(3, 2, new Set([2]))).toBe(false);
  });

  it("一轮播完（列表除去当前项后全部已播）→ 重置（重开新一轮）", () => {
    expect(shuffleRoundNeedsReset(3, 2, new Set([0, 1, 2]))).toBe(true);
    expect(shuffleRoundNeedsReset(3, 2, new Set([0, 2]))).toBe(false);
    expect(shuffleRoundNeedsReset(3, 2, new Set([2]))).toBe(false);
  });

  it("单项 / 空列表不重置（无可选池，由 decideNextIndex 兜底）", () => {
    expect(shuffleRoundNeedsReset(1, 0, new Set([0]))).toBe(false);
    expect(shuffleRoundNeedsReset(0, -1, new Set())).toBe(false);
  });

  it("当前项已移出列表（-1）：全部项已播才重置", () => {
    expect(shuffleRoundNeedsReset(3, -1, new Set([0, 1, 2]))).toBe(true);
    expect(shuffleRoundNeedsReset(3, -1, new Set([0, 1]))).toBe(false);
  });
});

describe("随机轮次语义（重开 = 新一轮从空集重跟踪）", () => {
  /**
   * 模拟组件入口：先探测未播池（排除当前项）是否为空，为空则清零已播集合，
   * 再取下一项并把结果落回已播集合。
   */
  const pick = (
    listLength: number,
    currentIndex: number,
    played: Set<number>,
  ): { next: number; played: Set<number> } => {
    const base = shuffleRoundNeedsReset(listLength, currentIndex, played)
      ? new Set<number>()
      : played;
    const next = decideNextIndex({
      listLength,
      currentIndex,
      mode: "shuffle",
      played: base,
    });
    return { next, played: new Set(base).add(next) };
  };

  it("重开后新轮内不重复：跨轮不连续同一项且新轮覆盖全部项", () => {
    // 3 项：起始项 0 已播。走完一轮（0 → a → b，三者互不重复），
    // 第 4 次 pick 触发重开，之后新轮内再次不重复。
    let played = new Set([0]);
    let cur = 0;
    const round1: number[] = [];
    for (let i = 0; i < 2; i++) {
      const r = pick(3, cur, played);
      round1.push(r.next);
      played = r.played;
      cur = r.next;
    }
    // 第一轮：起始 + 两次转移 = 三项互不重复。
    expect(new Set([0, ...round1]).size).toBe(3);

    // 重开：此时未播池（排除当前项）为空 → 清零重跟踪。
    const reopened = pick(3, cur, played);
    expect(reopened.played).toEqual(new Set([reopened.next]));
    // 不连续同一项：重开项异于上一项。
    expect(reopened.next).not.toBe(cur);

    // 新轮内不重复：再走两次，新轮三项互不重复。
    const round2: number[] = [reopened.next];
    let c = reopened.next;
    let p = reopened.played;
    for (let i = 0; i < 2; i++) {
      const r = pick(3, c, p);
      round2.push(r.next);
      p = r.played;
      c = r.next;
    }
    expect(new Set(round2).size).toBe(3);
  });

  it("重开后不把上一轮已播项当作本轮已播（轮次真正重启）", () => {
    // 上一轮已播 {0,1,2}，当前 2。旧实现（不清零）会走重开池但仍保留全集，
    // 之后每次 pick 都从「全部-当前项」取，轮次永不重启。
    let played = new Set([0, 1, 2]);
    let cur = 2;
    const seen = new Set<number>();
    for (let i = 0; i < 6; i++) {
      const r = pick(3, cur, played);
      // 每次 pick 后已播集合只含本轮项（大小 ≤ 3，且重开后从 1 项起累加）。
      expect(r.played.size).toBeLessThanOrEqual(3);
      seen.add(r.next);
      played = r.played;
      cur = r.next;
    }
    // 6 次 pick 覆盖全部三项（轮次重启后池重新展开）。
    expect(seen).toEqual(new Set([0, 1, 2]));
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
