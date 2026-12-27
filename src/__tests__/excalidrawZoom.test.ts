import { describe, expect, it } from "vitest";
import {
  EXCALIDRAW_ZOOM_MAX,
  EXCALIDRAW_ZOOM_MIN,
  elementsBounds,
  fitToWidth,
  nextExcalidrawZoom,
  normalizeExcalidrawZoom,
  readExcalidrawZoom,
  readPreviewScaleDetail,
} from "../components/Content/excalidrawZoom";

describe("excalidrawZoom 官方缩放通道", () => {
  it("delta 正负按步长缩放，0 复位 1", () => {
    expect(nextExcalidrawZoom(1, 1)).toBeCloseTo(1.1);
    expect(nextExcalidrawZoom(1.1, -1)).toBeCloseTo(1);
    expect(nextExcalidrawZoom(1.5, 0)).toBe(1);
  });

  it("范围夹到官方 MIN/MAX", () => {
    expect(normalizeExcalidrawZoom(0.01)).toBe(EXCALIDRAW_ZOOM_MIN);
    expect(normalizeExcalidrawZoom(999)).toBe(EXCALIDRAW_ZOOM_MAX);
    expect(nextExcalidrawZoom(EXCALIDRAW_ZOOM_MAX, 1)).toBe(EXCALIDRAW_ZOOM_MAX);
    expect(nextExcalidrawZoom(EXCALIDRAW_ZOOM_MIN, -1)).toBe(EXCALIDRAW_ZOOM_MIN);
  });

  it("读官方 appState.zoom.value，缺省回落 1", () => {
    expect(readExcalidrawZoom({ zoom: { value: 1.25 } })).toBe(1.25);
    expect(readExcalidrawZoom({})).toBe(1);
    expect(readExcalidrawZoom(null)).toBe(1);
    expect(readExcalidrawZoom({ zoom: { value: "x" } })).toBe(1);
  });

  it("preview-scale 事件负载：数字与 { delta, paneId } 两种形态", () => {
    expect(
      readPreviewScaleDetail(
        new CustomEvent("preview-scale", { detail: 1 }),
      ).delta,
    ).toBe(1);
    const detail = readPreviewScaleDetail(
      new CustomEvent("preview-scale", {
        detail: { delta: -1, paneId: "p1" },
      }),
    );
    expect(detail.delta).toBe(-1);
    expect(detail.paneId).toBe("p1");
  });
});

describe("fitToWidth", () => {
  it("按容器宽 / 内容宽算 zoom 并让内容中心 = 容器中心", () => {
    const plan = fitToWidth({
      bounds: { minX: 0, minY: 0, maxX: 2000, maxY: 500 },
      containerWidth: 1000,
      containerHeight: 600,
    });
    // 内容宽 2000 → zoom 0.5（roundToStepFloor(2) = 0.5）。
    expect(plan.zoom).toBeCloseTo(0.5);
    // 内容中心 (1000, 250) → scroll 使屏幕中心 = 容器中心。
    expect(plan.scrollX).toBeCloseTo(1000 / 2 / 0.5 - 1000);
    expect(plan.scrollY).toBeCloseTo(600 / 2 / 0.5 - 250);
  });

  it("宽场景下右边界不越界（zoom ≤ 容器宽 / 内容宽）", () => {
    const plan = fitToWidth({
      bounds: { minX: 0, minY: 0, maxX: 4000, maxY: 800 },
      containerWidth: 1200,
      containerHeight: 700,
    });
    const rightEdge = (4000 + plan.scrollX) * plan.zoom;
    expect(rightEdge).toBeLessThanOrEqual(1200 + 1e-6);
    const leftEdge = (0 + plan.scrollX) * plan.zoom;
    expect(leftEdge).toBeGreaterThanOrEqual(-1e-6);
  });

  it("内容比容器窄时放大到 fitToViewport（不夹 1）", () => {
    const plan = fitToWidth({
      bounds: { minX: 0, minY: 0, maxX: 100, maxY: 50 },
      containerWidth: 1000,
      containerHeight: 600,
    });
    expect(plan.zoom).toBeGreaterThan(1);
  });

  it("内容宽为 0 时退化为按高度适配", () => {
    const plan = fitToWidth({
      bounds: { minX: 5, minY: 0, maxX: 5, maxY: 200 },
      containerWidth: 1000,
      containerHeight: 600,
    });
    expect(plan.zoom).toBeCloseTo(3);
  });

  it("zoom 夹到官方 MIN / MAX", () => {
    const tiny = fitToWidth({
      bounds: { minX: 0, minY: 0, maxX: 1e-9, maxY: 1e-9 },
      containerWidth: 1000,
      containerHeight: 600,
    });
    expect(tiny.zoom).toBe(EXCALIDRAW_ZOOM_MAX);
    const huge = fitToWidth({
      bounds: { minX: 0, minY: 0, maxX: 1e9, maxY: 1e9 },
      containerWidth: 1000,
      containerHeight: 600,
    });
    expect(huge.zoom).toBe(EXCALIDRAW_ZOOM_MIN);
  });
});

describe("elementsBounds", () => {
  it("跳过已删除元素，取 |width| / |height| 包围盒", () => {
    const bounds = elementsBounds([
      { x: 0, y: 0, width: 100, height: 50, isDeleted: false },
      { x: 200, y: 100, width: -80, height: 60, isDeleted: false },
      { x: 999, y: 999, width: 10, height: 10, isDeleted: true },
    ]);
    expect(bounds).toEqual({ minX: 0, minY: 0, maxX: 280, maxY: 160 });
  });

  it("空数组 / 全删除返回 null", () => {
    expect(elementsBounds([])).toBeNull();
    expect(
      elementsBounds([{ x: 1, y: 1, width: 1, height: 1, isDeleted: true }]),
    ).toBeNull();
  });
});
