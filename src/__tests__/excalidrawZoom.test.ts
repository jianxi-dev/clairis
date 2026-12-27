import { describe, expect, it } from "vitest";
import {
  EXCALIDRAW_ZOOM_MAX,
  EXCALIDRAW_ZOOM_MIN,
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
