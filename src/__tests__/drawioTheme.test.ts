import { afterEach, describe, expect, it } from "vitest";
import { readDrawioThemeVars } from "../lib/drawioTheme";

function setVar(name: string, value: string) {
  document.documentElement.style.setProperty(name, value);
}

afterEach(() => {
  document.documentElement.removeAttribute("style");
});

describe("readDrawioThemeVars", () => {
  it("把主题 on-accent 映射到 primary 按钮文字色（含 dark 分支）", () => {
    setVar("--app-accent", "#7c3aed");
    setVar("--app-accent-fill", "#7c3aed");
    setVar("--app-on-accent", "#101010");
    const vars = readDrawioThemeVars();
    expect(vars["--primary-color"]).toBe("#7c3aed");
    expect(vars["--primary-text-color"]).toBe("#101010");
    expect(vars["--dark-accent-text-color"]).toBe("#101010");
  });

  it("未配置 on-accent 时回退白色", () => {
    const vars = readDrawioThemeVars();
    expect(vars["--primary-text-color"]).toBe("#ffffff");
  });
});
