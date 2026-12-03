import { describe, expect, it } from "vitest";
import {
  DOUBLE_CLICK_THRESHOLD_PX,
  shouldToggleTitleCollapse,
} from "../lib/searchTitleCollapse";

describe("shouldToggleTitleCollapse（#1985 双击收起意图判定）", () => {
  it("阈值常量为 4px（S-3）", () => {
    expect(DOUBLE_CLICK_THRESHOLD_PX).toBe(4);
  });

  it("干净双击（两次 tap 位移都小、都未起拖）→ 收起", () => {
    expect(
      shouldToggleTitleCollapse({
        tapMove: 2,
        prevTapDragged: false,
        lastTapDragged: false,
      }),
    ).toBe(true);
  });

  it("位移恰好 4px（边界，≤4 算双击意图）→ 收起", () => {
    expect(
      shouldToggleTitleCollapse({
        tapMove: DOUBLE_CLICK_THRESHOLD_PX,
        prevTapDragged: false,
        lastTapDragged: false,
      }),
    ).toBe(true);
  });

  it("位移 5px（>4）→ 不收起", () => {
    expect(
      shouldToggleTitleCollapse({
        tapMove: 5,
        prevTapDragged: false,
        lastTapDragged: false,
      }),
    ).toBe(false);
  });

  it("最近一次 tap 起拖（位移 5px）→ 不收起", () => {
    expect(
      shouldToggleTitleCollapse({
        tapMove: 5,
        prevTapDragged: false,
        lastTapDragged: true,
      }),
    ).toBe(false);
  });

  it("前一次 tap 起拖、最近一次位移小 → 不收起（抖动双击的核心否决）", () => {
    expect(
      shouldToggleTitleCollapse({
        tapMove: 1,
        prevTapDragged: true,
        lastTapDragged: false,
      }),
    ).toBe(false);
  });

  it("两次 tap 都起拖 → 不收起", () => {
    expect(
      shouldToggleTitleCollapse({
        tapMove: 8,
        prevTapDragged: true,
        lastTapDragged: true,
      }),
    ).toBe(false);
  });

  it("连续干净双击（前次已收敛为未起拖）→ 仍收起", () => {
    // 第一次干净双击后，两个 dragged 标记都被清掉。
    expect(
      shouldToggleTitleCollapse({
        tapMove: 2,
        prevTapDragged: false,
        lastTapDragged: false,
      }),
    ).toBe(true);
    // 第二次干净双击：同样收敛。
    expect(
      shouldToggleTitleCollapse({
        tapMove: 2,
        prevTapDragged: false,
        lastTapDragged: false,
      }),
    ).toBe(true);
  });
});
