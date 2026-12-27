import { describe, expect, it } from "vitest";
import { assertZhLocale } from "../../scripts/excalidraw-patches.mjs";

describe("zh-CN 语言包缺失键", () => {
  it("补齐后缺失键数为 0", () => {
    expect(assertZhLocale().missing).toBe(0);
  });
});

describe("字体分类按钮中文提示（excalidraw-editor-4 1.4 / A-4.1）", () => {
  it("zh-CN 与 en 默认词典都为中文，英文残留 0", () => {
    const report = assertZhLocale();
    expect(report.fontCategoryResidual).toBe(0);
    expect(report.enFontCategoryOk).toBe(true);
  });
});
