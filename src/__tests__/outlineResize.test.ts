import { describe, expect, it } from "vitest";
import type { Rect, ResizeEdge } from "../lib/previewAnchor";
import {
  OUTLINE_MIN,
  OUTLINE_DEFAULT_W,
  OUTLINE_DEFAULT_MAX_H,
  OUTLINE_RESIZE_EDGES,
  clampOutlineRect,
  clampOutlineSize,
  resizeOutline,
  resizeOutlineRect,
  resolveOutlineW,
  resolveOutlineMaxH,
} from "../lib/outlineResize";

const START: Rect = { x: 0, y: 0, w: 240, h: 300 };

describe("outlineResize 包装（#1989：固定最小 160×120，默认宽 240）", () => {
  it("最小尺寸常量为 160×120，默认宽 240", () => {
    expect(OUTLINE_MIN).toEqual({ w: 160, h: 120 });
    expect(OUTLINE_DEFAULT_W).toBe(240);
  });

  it("默认 240×300 不被 previewAnchor 默认钳制（260×200）误钳", () => {
    expect(clampOutlineSize({ w: 240, h: 300 })).toEqual({ w: 240, h: 300 });
    expect(resizeOutline("se", START, 0, 0)).toEqual(START);
  });

  it("小于最小值时严格钳到 160×120，非有限值回最小", () => {
    expect(clampOutlineSize({ w: 100, h: 50 })).toEqual({ w: 160, h: 120 });
    expect(clampOutlineSize({ w: 0, h: 0 })).toEqual({ w: 160, h: 120 });
    expect(
      clampOutlineSize({ w: Number.NaN, h: Number.POSITIVE_INFINITY }),
    ).toEqual({ w: 160, h: 120 });
  });

  it("东边拖拽只改宽，南边拖拽只改高", () => {
    expect(resizeOutline("e", START, 60, 0)).toEqual({
      x: 0,
      y: 0,
      w: 300,
      h: 300,
    });
    expect(resizeOutline("s", START, 0, 60)).toEqual({
      x: 0,
      y: 0,
      w: 240,
      h: 360,
    });
  });

  it("右下角同时改宽高", () => {
    expect(resizeOutline("se", START, 60, 60)).toEqual({
      x: 0,
      y: 0,
      w: 300,
      h: 360,
    });
  });

  it("每个把手向内拖到底：对应轴钳到 160×120，绝无负尺寸", () => {
    const shrink: Record<string, [number, number]> = {
      e: [-9999, 0],
      s: [0, -9999],
      se: [-9999, -9999],
      w: [9999, 0],
      sw: [9999, -9999],
    };
    const edges = Object.keys(shrink) as ResizeEdge[];
    for (const edge of edges) {
      const [dx, dy] = shrink[edge];
      const r = resizeOutline(edge, START, dx, dy);
      if (edge.includes("e") || edge.includes("w")) expect(r.w).toBe(OUTLINE_MIN.w);
      else expect(r.w).toBe(START.w);
      if (edge.includes("s")) expect(r.h).toBe(OUTLINE_MIN.h);
      else expect(r.h).toBe(START.h);
      expect(r.w).toBeGreaterThan(0);
      expect(r.h).toBeGreaterThan(0);
    }
  });
});

describe("outlineResize 西缘 / 左下角（batch27 / A.1）", () => {
  const WEST_START: Rect = { x: 300, y: 0, w: 240, h: 300 };

  it("把手集扩为 e / s / se / w / sw", () => {
    expect([...OUTLINE_RESIZE_EDGES]).toEqual(["e", "s", "se", "w", "sw"]);
  });

  it("西边拖拽改 x 同时收窄宽度（东边锚死）", () => {
    const r = resizeOutline("w", WEST_START, 60, 0);
    expect(r.x).toBe(360);
    expect(r.w).toBe(180);
    // 东边不变
    expect(r.x + r.w).toBe(WEST_START.x + WEST_START.w);
  });

  it("西南角同时改 x / 宽 / 高，对边锚死", () => {
    const r = resizeOutline("sw", WEST_START, 60, 60);
    expect(r.x).toBe(360);
    expect(r.w).toBe(180);
    expect(r.h).toBe(360);
    expect(r.x + r.w).toBe(WEST_START.x + WEST_START.w);
  });

  it("西边收到底：宽度钳到 160，东边仍锚死，x 相应右移", () => {
    const r = resizeOutline("w", WEST_START, 9999, 0);
    expect(r.w).toBe(OUTLINE_MIN.w);
    expect(r.x).toBe(WEST_START.x + WEST_START.w - OUTLINE_MIN.w);
  });

  it("clampOutlineRect：x 钳进窗格左界，宽度同步收窄（右缘锚死）", () => {
    // 面板右缘 540，指针把左缘拖到 100（窗格左界 200）→ x 钳到 200、宽 340。
    const r = clampOutlineRect({ x: 100, y: 0, w: 440, h: 300 }, { left: 200, height: 800 });
    expect(r.x).toBe(200);
    expect(r.w).toBe(340);
    expect(r.x + r.w).toBe(540);
  });

  it("clampOutlineRect：底边钳进窗格可用高", () => {
    const r = clampOutlineRect({ x: 300, y: 0, w: 240, h: 900 }, { left: 0, height: 500 });
    expect(r.h).toBe(500);
  });

  it("resizeOutlineRect：西缘拖拽越过窗格左界时被钳回，不越界", () => {
    // 起点 x=300，向左拖 9999（dx=-9999 对 west 是收窄；此处用 dx=9999 让左缘左移）
    const r = resizeOutlineRect("w", WEST_START, 9999, 0, { left: 200, height: 800 });
    expect(r.x).toBeGreaterThanOrEqual(200);
    expect(r.w).toBe(OUTLINE_MIN.w);
  });

  it("resizeOutlineRect：无窗格信息时退化为纯尺寸钳制", () => {
    expect(resizeOutlineRect("w", WEST_START, 60, 0)).toEqual(
      resizeOutline("w", WEST_START, 60, 0),
    );
  });
});

describe("outlineResize 配置归一（batch28 / B.1）", () => {
  it("默认高度上限常量 = 420（design-system:§3 既有档）", () => {
    expect(OUTLINE_DEFAULT_MAX_H).toBe(420);
  });

  it("resolveOutlineW：缺省 / 非法回落 240，区间内原样", () => {
    expect(resolveOutlineW(null)).toBe(240);
    expect(resolveOutlineW(undefined)).toBe(240);
    expect(resolveOutlineW(Number.NaN)).toBe(240);
    expect(resolveOutlineW(Number.POSITIVE_INFINITY)).toBe(240);
    expect(resolveOutlineW(159)).toBe(240);
    expect(resolveOutlineW(601)).toBe(240);
    expect(resolveOutlineW(160)).toBe(160);
    expect(resolveOutlineW(240)).toBe(240);
    expect(resolveOutlineW(600)).toBe(600);
  });

  it("resolveOutlineMaxH：缺省 / 非法回落 420，区间内原样", () => {
    expect(resolveOutlineMaxH(null)).toBe(420);
    expect(resolveOutlineMaxH(undefined)).toBe(420);
    expect(resolveOutlineMaxH(Number.NaN)).toBe(420);
    expect(resolveOutlineMaxH(119)).toBe(420);
    expect(resolveOutlineMaxH(1201)).toBe(420);
    expect(resolveOutlineMaxH(120)).toBe(120);
    expect(resolveOutlineMaxH(420)).toBe(420);
    expect(resolveOutlineMaxH(1200)).toBe(1200);
  });
});
