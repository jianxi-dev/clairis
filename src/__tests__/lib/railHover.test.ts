import { describe, expect, it } from "vitest";
import {
  RAIL_HOVER_DWELL_MS,
  RAIL_HOVER_GRACE_MS,
  RAIL_HOVER_OVERLAY_WIDTH_PX,
  planClose,
  planOpen,
} from "../../lib/railHover";

describe("railHover 时序常量", () => {
  it("dwell 90ms、宽限 120ms（契约上限 150ms）、浮层宽 280px", () => {
    expect(RAIL_HOVER_DWELL_MS).toBe(90);
    expect(RAIL_HOVER_GRACE_MS).toBe(120);
    expect(RAIL_HOVER_GRACE_MS).toBeLessThanOrEqual(150);
    expect(RAIL_HOVER_OVERLAY_WIDTH_PX).toBe(280);
  });
});

describe("planOpen", () => {
  it("返回 dwell 时长，供入口 pointerenter 排期", () => {
    expect(planOpen()).toEqual({ delayMs: 90 });
  });
});

describe("planClose", () => {
  const entry = { contains: () => false } as unknown as Node;
  const panel = { contains: () => false } as unknown as Node;

  it("relatedTarget 落在入口内 → 不排期（仍在并集）", () => {
    const entryWithChild = {
      contains: (n: Node) => n === entry,
    } as unknown as Node;
    expect(planClose(entry, { entry: entryWithChild, panel })).toBeNull();
  });

  it("relatedTarget 落在浮层内 → 不排期（仍在并集）", () => {
    const panelWithChild = {
      contains: (n: Node) => n === panel,
    } as unknown as Node;
    expect(planClose(panel, { entry, panel: panelWithChild })).toBeNull();
  });

  it("relatedTarget 落在并集外 → 排期宽限关闭", () => {
    expect(planClose({} as Node, { entry, panel })).toEqual({
      delayMs: RAIL_HOVER_GRACE_MS,
    });
  });

  it("relatedTarget 为 null（离开窗口）→ 排期宽限关闭", () => {
    expect(planClose(null, { entry, panel })).toEqual({
      delayMs: RAIL_HOVER_GRACE_MS,
    });
  });

  it("并集两侧都为空 → 排期宽限关闭", () => {
    expect(planClose({} as Node, { entry: null, panel: null })).toEqual({
      delayMs: RAIL_HOVER_GRACE_MS,
    });
  });
});
