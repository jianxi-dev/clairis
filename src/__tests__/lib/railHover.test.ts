import { describe, expect, it } from "vitest";
import {
  RAIL_HOVER_DWELL_MS,
  RAIL_HOVER_GRACE_MS,
  RAIL_HOVER_OVERLAY_WIDTH_PX,
  RAIL_OVERLAY_FOCUSABLE_SELECTOR,
  isOutsideUnion,
  planClose,
  planOpen,
  railAriaExpanded,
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

describe("railAriaExpanded（R6 三态）", () => {
  it("隐藏态（collapsed 无浮层）→ false", () => {
    expect(railAriaExpanded(false, false)).toBe(false);
  });

  it("浮层开 → true", () => {
    expect(railAriaExpanded(false, true)).toBe(true);
  });

  it("持久显示态（pinned）→ true", () => {
    expect(railAriaExpanded(true, false)).toBe(true);
  });

  it("pinned 且浮层开 → true（显示态浮层永不出现，但语义仍为 true）", () => {
    expect(railAriaExpanded(true, true)).toBe(true);
  });
});

describe("isOutsideUnion（R3 外部点击守卫）", () => {
  const entry = {
    contains: (n: Node) => n === entry,
  } as unknown as Node;
  const panel = {
    contains: (n: Node) => n === panel,
  } as unknown as Node;

  it("target 落在入口内 → 不算外部（不关）", () => {
    expect(isOutsideUnion(entry, { entry, panel })).toBe(false);
  });

  it("target 落在面板内 → 不算外部（不关）", () => {
    expect(isOutsideUnion(panel, { entry, panel })).toBe(false);
  });

  it("target 落在并集外 → 算外部（关）", () => {
    expect(isOutsideUnion({} as Node, { entry, panel })).toBe(true);
  });

  it("target 为 null → 算外部（关）", () => {
    expect(isOutsideUnion(null, { entry, panel })).toBe(true);
  });

  it("并集两侧都为空 → 算外部（关）", () => {
    expect(isOutsideUnion({} as Node, { entry: null, panel: null })).toBe(
      true,
    );
  });
});

describe("RAIL_OVERLAY_FOCUSABLE_SELECTOR（R6 键盘通路）", () => {
  it("覆盖 button / input / [tabindex] 且排除 disabled 与 tabindex=-1", () => {
    expect(RAIL_OVERLAY_FOCUSABLE_SELECTOR).toContain("button:not([disabled])");
    expect(RAIL_OVERLAY_FOCUSABLE_SELECTOR).toContain("input:not([disabled])");
    expect(RAIL_OVERLAY_FOCUSABLE_SELECTOR).toContain(
      '[tabindex]:not([tabindex="-1"])',
    );
  });
});
