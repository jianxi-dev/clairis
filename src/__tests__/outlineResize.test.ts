import { describe, expect, it } from "vitest";
import type { Rect, ResizeEdge } from "../lib/previewAnchor";
import {
  OUTLINE_MIN,
  OUTLINE_DEFAULT_W,
  clampOutlineSize,
  resizeOutline,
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
    };
    const edges = Object.keys(shrink) as ResizeEdge[];
    for (const edge of edges) {
      const [dx, dy] = shrink[edge];
      const r = resizeOutline(edge, START, dx, dy);
      if (edge.includes("e")) expect(r.w).toBe(OUTLINE_MIN.w);
      else expect(r.w).toBe(START.w);
      if (edge.includes("s")) expect(r.h).toBe(OUTLINE_MIN.h);
      else expect(r.h).toBe(START.h);
      expect(r.w).toBeGreaterThan(0);
      expect(r.h).toBeGreaterThan(0);
    }
  });
});
