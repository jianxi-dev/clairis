import { describe, expect, it } from "vitest";
import { isLiveTextSurface } from "../../editors/orchestration/floating-toolbar";

describe("isLiveTextSurface", () => {
  it("接受 markdown / html / text 的编辑态", () => {
    expect(isLiveTextSurface("markdown", "edit")).toBe(true);
    expect(isLiveTextSurface("html", "edit")).toBe(true);
    expect(isLiveTextSurface("text", "source")).toBe(true);
  });

  it("拒绝视频 / pdf / 图片", () => {
    expect(isLiveTextSurface("video", "edit")).toBe(false);
    expect(isLiveTextSurface("pdf", "edit")).toBe(false);
    expect(isLiveTextSurface("image", "edit")).toBe(false);
  });

  it("拒绝非编辑模式与缺省", () => {
    expect(isLiveTextSurface("markdown", "preview")).toBe(false);
    expect(isLiveTextSurface("markdown", undefined)).toBe(false);
    expect(isLiveTextSurface(undefined, "edit")).toBe(false);
  });
});
