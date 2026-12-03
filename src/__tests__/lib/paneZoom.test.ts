import { describe, expect, it } from "vitest";
import {
  effectiveZoom,
  localToVisual,
  visualRectToLocal,
  visualToLocal,
} from "../../lib/paneZoom";

describe("paneZoom 坐标归一（#2043）", () => {
  it("zoom=1 恒等：视觉→本地不改变任何值", () => {
    expect(visualToLocal(120, 1)).toBe(120);
    expect(localToVisual(120, 1)).toBe(120);
    expect(visualRectToLocal({ x: 10, y: 20, w: 300, h: 400 }, 1)).toEqual({
      x: 10,
      y: 20,
      w: 300,
      h: 400,
    });
  });

  it("小档 0.9：视觉 270 → 本地 300；位移 120 → 本地 133.33", () => {
    expect(visualToLocal(270, 0.9)).toBeCloseTo(300, 6);
    expect(visualToLocal(120, 0.9)).toBeCloseTo(133.333333, 6);
    expect(localToVisual(300, 0.9)).toBeCloseTo(270, 6);
  });

  it("大档 1.2：视觉 360 → 本地 300；位移 120 → 本地 100", () => {
    expect(visualToLocal(360, 1.2)).toBeCloseTo(300, 6);
    expect(visualToLocal(120, 1.2)).toBeCloseTo(100, 6);
  });

  it("非法 scale（0 / NaN / Infinity）回落恒等，不产生 NaN", () => {
    for (const s of [0, Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(visualToLocal(120, s)).toBe(120);
      expect(localToVisual(120, s)).toBe(120);
    }
  });

  it("effectiveZoom：无缩放元素返回 1", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    expect(effectiveZoom(el)).toBe(1);
    el.remove();
  });

  it("effectiveZoom：自身 scale 与祖先 zoom 连乘", () => {
    const parent = document.createElement("div");
    parent.style.zoom = "1.2";
    const child = document.createElement("div");
    child.style.scale = "0.9";
    parent.appendChild(child);
    document.body.appendChild(parent);
    expect(effectiveZoom(child)).toBeCloseTo(1.08, 6);
    parent.remove();
  });
});
