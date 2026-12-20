import { describe, expect, it } from "vitest";
import {
  READER_WIDTH_HARD_MAX,
  READER_WIDTH_MAX,
  resolveReaderWidthMax,
} from "../lib/readerWidth";

describe("readerWidth 滑块上限", () => {
  it("窄屏保持 1400，宽屏放大到窗口宽度，超过硬上限封顶", () => {
    expect(resolveReaderWidthMax(1200)).toBe(READER_WIDTH_MAX);
    expect(resolveReaderWidthMax(2400)).toBe(2400);
    expect(resolveReaderWidthMax(6000)).toBe(READER_WIDTH_HARD_MAX);
    expect(resolveReaderWidthMax(undefined)).toBeGreaterThanOrEqual(
      READER_WIDTH_MAX,
    );
  });
});
