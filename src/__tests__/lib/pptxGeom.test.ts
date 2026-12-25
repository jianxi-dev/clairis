import { describe, expect, it } from "vitest";
import presetList from "../../lib/pptxPresetGeometries.json";
import {
  SUPPORTED_PRESETS,
  isSupportedPresetGeometry,
  presetGeometrySvgPath,
} from "../../lib/pptxGeom";

const BAD_TOKEN = /NaN|Infinity|undefined/;

/** 37/60 真实样本审计中的高频令牌。 */
const SAMPLE_TOKENS = [
  "snip2diagrect",
  "flowchartdocument",
  "flowchartprocess",
  "rightarrow",
  "downarrow",
  "parallelogram",
  "homeplate",
  "flowchartterminator",
  "wedgeroundrectcallout",
  "flowchartdecision",
  "hexagon",
  "snip1rect",
  "flowchartconnector",
  "arc",
  "wedgerectcallout",
  "flowchartinputoutput",
  "leftbrace",
  "flowchartalternateprocess",
  "round2diagrect",
  "uparrow",
  "round2samerect",
  "horizontalscroll",
  "can",
  "rttriangle",
  "halfframe",
  "trapezoid",
  "notchedrightarrow",
  "flowchartmagneticdrum",
  "diamond",
  "leftrightarrow",
  "teardrop",
  "flowchartmagneticdisk",
  "updownarrow",
  "rightbrace",
  "curveddownarrow",
  "corner",
  "leftarrow",
  "rightbracket",
  "flowchartmultidocument",
  "curvedconnector3",
  "curvedconnector2",
  "stripedrightarrow",
  "accentcallout2",
  "flowchartsummingjunction",
  "callout3",
  "curveduparrow",
  "circulararrow",
  "mathplus",
  "round1rect",
  "blockarc",
  "curvedleftarrow",
  "flowchartpreparation",
  "curvedconnector4",
  "bentarrow",
  "donut",
  "frame",
  "chord",
  "dodecagon",
  "doublewave",
  "plus",
  "mathequal",
];

describe("pptxPresetGeometries.json", () => {
  it("列表唯一且全部小写", () => {
    expect(presetList.length).toBeGreaterThan(0);
    expect(new Set(presetList).size).toBe(presetList.length);
    for (const token of presetList) {
      expect(token).toBe(token.toLowerCase());
      expect(token).toMatch(/^[a-z0-9]+$/);
    }
  });

  it("SUPPORTED_PRESETS 与 JSON 一致且小写", () => {
    expect([...SUPPORTED_PRESETS]).toEqual(
      [...presetList].map((p) => p.toLowerCase()),
    );
  });
});

describe("isSupportedPresetGeometry", () => {
  it("大小写不敏感", () => {
    expect(isSupportedPresetGeometry("roundRect")).toBe(true);
    expect(isSupportedPresetGeometry("flowChartDocument")).toBe(true);
    expect(isSupportedPresetGeometry("RECT")).toBe(true);
  });

  it("未知 / 空 / null 返回 false", () => {
    expect(isSupportedPresetGeometry("notageom")).toBe(false);
    expect(isSupportedPresetGeometry("")).toBe(false);
    expect(isSupportedPresetGeometry(null)).toBe(false);
    expect(isSupportedPresetGeometry(undefined)).toBe(false);
  });
});

describe("presetGeometrySvgPath", () => {
  it("每个受支持令牌在 (100,50) 与 (123,456) 都返回非空合法路径", () => {
    for (const token of SUPPORTED_PRESETS) {
      for (const [w, h] of [
        [100, 50],
        [123, 456],
      ] as const) {
        const d = presetGeometrySvgPath(token, w, h);
        expect(d, `token=${token} ${w}x${h}`).toBeTruthy();
        expect(d as string).not.toMatch(BAD_TOKEN);
      }
    }
  });

  it("未知 / 空 / null 返回 null", () => {
    expect(presetGeometrySvgPath("notageom", 100, 50)).toBeNull();
    expect(presetGeometrySvgPath("", 100, 50)).toBeNull();
    expect(presetGeometrySvgPath(null, 100, 50)).toBeNull();
    expect(presetGeometrySvgPath(undefined, 100, 50)).toBeNull();
  });

  it("w/h 非正或非有限返回 null", () => {
    expect(presetGeometrySvgPath("rect", 0, 50)).toBeNull();
    expect(presetGeometrySvgPath("rect", -1, 50)).toBeNull();
    expect(presetGeometrySvgPath("rect", 100, 0)).toBeNull();
    expect(presetGeometrySvgPath("rect", Number.NaN, 50)).toBeNull();
    expect(
      presetGeometrySvgPath("rect", 100, Number.POSITIVE_INFINITY),
    ).toBeNull();
  });

  it("样本审计高频令牌全部有路径", () => {
    for (const token of SAMPLE_TOKENS) {
      expect(
        presetGeometrySvgPath(token, 100, 50),
        `token=${token}`,
      ).toBeTruthy();
    }
  });
});

describe("几何正确性抽样", () => {
  it("diamond 含 50% 归一化坐标", () => {
    const d = presetGeometrySvgPath("diamond", 100, 100);
    expect(d).toContain("50.00 0.00");
    expect(d).toContain("100.00 50.00");
    expect(d).toContain("50.00 100.00");
    expect(d).toContain("0.00 50.00");
  });

  it("flowchartdecision === diamond 路径", () => {
    expect(presetGeometrySvgPath("flowchartdecision", 100, 50)).toBe(
      presetGeometrySvgPath("diamond", 100, 50),
    );
  });

  it("parallelogram 与 rect 不同", () => {
    expect(presetGeometrySvgPath("parallelogram", 100, 50)).not.toBe(
      presetGeometrySvgPath("rect", 100, 50),
    );
  });

  it("rect 为四角闭合路径", () => {
    const d = presetGeometrySvgPath("rect", 100, 50);
    expect(d).toContain("0.00 0.00");
    expect(d).toContain("100.00 0.00");
    expect(d).toContain("100.00 50.00");
    expect(d).toContain("0.00 50.00");
    expect(d?.endsWith("Z")).toBe(true);
  });

  it("donut 含两个子路径（外椭圆 + 内孔）", () => {
    const d = presetGeometrySvgPath("donut", 100, 100);
    expect(d?.split("Z").filter(Boolean).length).toBe(2);
  });

  it("star5 有 10 个顶点", () => {
    const d = presetGeometrySvgPath("star5", 100, 100);
    // 10 个 L 段（外 + 内交替）
    expect(d?.match(/ L /g)?.length).toBe(9);
  });

  it("teardrop 尖角在右上 (1,0)，含大弧段", () => {
    const d = presetGeometrySvgPath("teardrop", 1000, 1000);
    expect(d?.startsWith("M 500.00 0.00 L 1000.00 0.00 L 1000.00 500.00 A")).toBe(
      true,
    );
    expect(d).toContain(" A 500.00 500.00 0 1 1");
    expect(d).not.toMatch(BAD_TOKEN);
  });

  it("tear 别名与 teardrop 同路径", () => {
    expect(presetGeometrySvgPath("tear", 1000, 1000)).toBe(
      presetGeometrySvgPath("teardrop", 1000, 1000),
    );
  });
});
