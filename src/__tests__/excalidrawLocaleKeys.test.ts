import { describe, expect, it } from "vitest";
import { assertZhLocale } from "../../scripts/excalidraw-patches.mjs";

describe("zh-CN 语言包缺失键", () => {
  it("补齐后缺失键数为 0", () => {
    expect(assertZhLocale()).toEqual({ missing: 0 });
  });
});
