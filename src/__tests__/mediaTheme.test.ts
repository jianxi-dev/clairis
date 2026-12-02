import { describe, expect, it } from "vitest";
import { normalizeMediaTheme } from "../hooks/useConfig";

describe("normalizeMediaTheme（media-player-theme-switch / #1973）", () => {
  it("缺省 / null / 未知值一律回落 dark", () => {
    expect(normalizeMediaTheme(undefined)).toBe("dark");
    expect(normalizeMediaTheme(null)).toBe("dark");
    expect(normalizeMediaTheme("light")).toBe("dark");
    expect(normalizeMediaTheme("DARK")).toBe("dark");
    expect(normalizeMediaTheme("")).toBe("dark");
  });

  it("仅精确 follow 保留", () => {
    expect(normalizeMediaTheme("follow")).toBe("follow");
    expect(normalizeMediaTheme("follow ")).toBe("dark");
    expect(normalizeMediaTheme("Follow")).toBe("dark");
  });
});
