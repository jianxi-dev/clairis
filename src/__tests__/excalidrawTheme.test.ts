import { afterEach, describe, expect, it } from "vitest";
import {
  applyViewBackgroundColor,
  precompensateForDarkCanvas,
  resolveAppTheme,
  resolveCanvasBackgroundColor,
  resolveEngineTheme,
} from "../lib/excalidrawTheme";

const DARK_APP_BG = "#131316";

function setThemeClass(classes: string): void {
  document.documentElement.className = classes;
}

function setAppBg(value: string): void {
  document.documentElement.style.setProperty("--app-bg", value);
}

afterEach(() => {
  document.documentElement.className = "";
  document.documentElement.style.removeProperty("--app-bg");
});

describe("resolveAppTheme", () => {
  it("html class 判定三态：dark / warm / 其余 light", () => {
    setThemeClass("dark");
    expect(resolveAppTheme(document.documentElement)).toBe("dark");
    setThemeClass("warm");
    expect(resolveAppTheme(document.documentElement)).toBe("warm");
    setThemeClass("");
    expect(resolveAppTheme(document.documentElement)).toBe("light");
  });
});

describe("resolveEngineTheme", () => {
  it("暗色 → dark，亮 / 暖 → light（暖色 UI 由 CSS 覆盖接管）", () => {
    expect(resolveEngineTheme("dark")).toBe("dark");
    expect(resolveEngineTheme("light")).toBe("light");
    expect(resolveEngineTheme("warm")).toBe("light");
  });
});

describe("precompensateForDarkCanvas", () => {
  it("暗色 --app-bg 预补偿后落在官方 invert(93%) 逆运算上", () => {
    const pre = precompensateForDarkCanvas(DARK_APP_BG);
    // 与官方 filter 同口径：invert(0.93) 后接 hue-rotate(180deg) 矩阵，
    // 8bit round 量化后应落在目标（±1，矩阵近似 + 量化误差）。
    const matrix = [
      [-0.574, 1.43, 0.144],
      [0.426, 0.43, 0.144],
      [0.426, 1.43, -0.856],
    ];
    const preChannels = pre
      .slice(1)
      .match(/../g)!
      .map((h) => parseInt(h, 16) / 255);
    const amount = 0.93;
    const inverted = preChannels.map((v) => amount + v * (1 - 2 * amount));
    const out = [0, 1, 2].map((i) =>
      Math.round(
        (matrix[i][0] * inverted[0] +
          matrix[i][1] * inverted[1] +
          matrix[i][2] * inverted[2]) *
          255,
      ),
    );
    // 矩阵近似 + 8bit 量化下允许 ±1/通道。
    expect(out.every((v, i) => Math.abs(v - [0x13, 0x13, 0x16][i]) <= 1)).toBe(
      true,
    );
  });

  it("非十六进制颜色原样返回（不猜测）", () => {
    expect(precompensateForDarkCanvas("rgb(19, 19, 22)")).toBe(
      "rgb(19, 19, 22)",
    );
  });
});

describe("resolveCanvasBackgroundColor", () => {
  it("亮 / 暖直接用 --app-bg 原始值", () => {
    setThemeClass("");
    setAppBg("#f7f7f6");
    expect(resolveCanvasBackgroundColor()).toBe("#f7f7f6");
    setThemeClass("warm");
    setAppBg("#f2e9da");
    expect(resolveCanvasBackgroundColor()).toBe("#f2e9da");
  });

  it("暗色返回预补偿色而非 --app-bg 原值", () => {
    setThemeClass("dark");
    setAppBg(DARK_APP_BG);
    expect(resolveCanvasBackgroundColor()).not.toBe(DARK_APP_BG);
    expect(resolveCanvasBackgroundColor()).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("applyViewBackgroundColor", () => {
  it("只覆盖 appState.viewBackgroundColor，其余结构保留", () => {
    const initial = {
      type: "excalidraw",
      source: "biaoyue",
      elements: [{ id: "r1" }],
      appState: { viewBackgroundColor: "#ff0000", scrollX: 4 },
      files: {},
    };
    const out = applyViewBackgroundColor(initial, "#f2e9da") as typeof initial;
    expect(out.appState.viewBackgroundColor).toBe("#f2e9da");
    expect(out.appState.scrollX).toBe(4);
    expect(out.elements).toEqual([{ id: "r1" }]);
    expect(out.source).toBe("biaoyue");
    expect(initial.appState.viewBackgroundColor).toBe("#ff0000");
  });

  it("appState 缺失时补出，只带 viewBackgroundColor", () => {
    const out = applyViewBackgroundColor({ elements: [] }, "#131316") as {
      appState: Record<string, unknown>;
    };
    expect(out.appState).toEqual({ viewBackgroundColor: "#131316" });
  });

  it("非对象输入原样返回", () => {
    expect(applyViewBackgroundColor(null, "#000000")).toBeNull();
    expect(applyViewBackgroundColor("x", "#000000")).toBe("x");
  });
});
