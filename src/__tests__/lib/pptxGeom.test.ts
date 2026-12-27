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

describe("presetGeometrySvgPath adjust（OOXML avLst 引导值）", () => {
  it("uparrow adj2=102565 在 11×336 上箭头长度 ≈11.28pt（短边计量）", () => {
    const w = 11;
    const h = 336;
    const d = presetGeometrySvgPath("uparrow", w, h, {
      adj1: 50000,
      adj2: 102565,
    })!;
    // 头部底边 y = ss*adj2/100000 = 11*1.02565 = 11.28215
    const ss = Math.min(w, h);
    const headBaseY = (ss * 102565) / 100000;
    expect(headBaseY).toBeCloseTo(11.28215, 5);
    expect(d).toContain(`M 0.00 ${headBaseY.toFixed(2)}`);
    expect(d).toContain(`L 5.50 0.00`);
    expect(d).toContain(`L 8.25 336.00`);
  });

  it("uparrow 缺省 adj 与显式 50000/50000 等价", () => {
    expect(presetGeometrySvgPath("uparrow", 100, 200)).toBe(
      presetGeometrySvgPath("uparrow", 100, 200, { adj1: 50000, adj2: 50000 }),
    );
  });

  it("downarrow 镜像：头底 y = h - dy，尖端在底部", () => {
    const d = presetGeometrySvgPath("downarrow", 100, 200, {
      adj1: 50000,
      adj2: 50000,
    })!;
    const ss = Math.min(100, 200);
    const y1 = 200 - (ss * 50000) / 100000;
    expect(d).toContain(`M 0.00 ${y1.toFixed(2)}`);
    expect(d).toContain("L 50.00 200.00");
  });

  it("rightarrow adj2 控制头长、adj1 控制杆厚", () => {
    const d = presetGeometrySvgPath("rightarrow", 200, 100, {
      adj1: 50000,
      adj2: 50000,
    })!;
    // x1 = w - ss*a2/100000 = 200-50 = 150；y1 = 25, y2 = 75
    expect(d).toContain("L 150.00 25.00");
    expect(d).toContain("L 200.00 50.00");
  });

  it("leftarrow 镜像水平：x1 = dx", () => {
    const d = presetGeometrySvgPath("leftarrow", 200, 100, {
      adj1: 50000,
      adj2: 50000,
    })!;
    expect(d).toContain("L 50.00 25.00");
    expect(d).toContain("L 0.00 50.00");
  });

  it("leftrightarrow 两端箭头", () => {
    const d = presetGeometrySvgPath("leftrightarrow", 200, 100, {
      adj1: 50000,
      adj2: 50000,
    })!;
    expect(d).toContain("M 0.00 50.00");
    expect(d).toContain("L 200.00 50.00");
  });

  it("updownarrow 两端箭头", () => {
    const d = presetGeometrySvgPath("updownarrow", 100, 200, {
      adj1: 50000,
      adj2: 50000,
    })!;
    expect(d).toContain("M 50.00 0.00");
    expect(d).toContain("L 50.00 200.00");
  });

  it("trapezoid adj=110714 在 937×47 上 x2=ss*a/100000（短边计量）", () => {
    const w = 937;
    const h = 47;
    const d = presetGeometrySvgPath("trapezoid", w, h, { adj: 110714 })!;
    const ss = Math.min(w, h);
    const x2 = (ss * 110714) / 100000;
    expect(x2).toBeCloseTo(52.0, 1);
    expect(d).toContain(`L ${x2.toFixed(2)} 0.00`);
    expect(d).toContain(`L ${(w - x2).toFixed(2)} 0.00`);
  });

  it("corner adj1=16120 adj2=16110 在 97×182 上 x1≈15.63, y1≈166.36", () => {
    const w = 97;
    const h = 182;
    const d = presetGeometrySvgPath("corner", w, h, {
      adj1: 16120,
      adj2: 16110,
    })!;
    const ss = Math.min(w, h);
    const x1 = (ss * 16110) / 100000;
    const y1 = h - (ss * 16120) / 100000;
    expect(x1).toBeCloseTo(15.63, 2);
    expect(y1).toBeCloseTo(166.36, 2);
    expect(d).toContain(`L ${x1.toFixed(2)} 0.00`);
    expect(d).toContain(`L 97.00 ${y1.toFixed(2)}`);
  });

  it("chevron 缺省 adj=50000 在 168×35 上凹口半宽 x1=17.5", () => {
    const d = presetGeometrySvgPath("chevron", 168, 35)!;
    expect(d).toContain("L 150.50 0.00");
    expect(d).toContain("L 17.50 17.50");
  });

  it("leftBrace / rightBrace adjust 产出有限路径（无 NaN）", () => {
    for (const token of ["leftbrace", "rightbrace"]) {
      const d = presetGeometrySvgPath(token, 15, 544, {
        adj1: 8333,
        adj2: 50000,
      })!;
      expect(d).toBeTruthy();
      expect(d).not.toMatch(BAD_TOKEN);
      expect(d).toContain("C ");
    }
  });

  it("adjust 缺省 / null 时行为与不传一致（向后兼容）", () => {
    for (const token of ["uparrow", "trapezoid", "corner", "chevron"]) {
      expect(presetGeometrySvgPath(token, 100, 50)).toBe(
        presetGeometrySvgPath(token, 100, 50, null),
      );
      expect(presetGeometrySvgPath(token, 100, 50)).toBe(
        presetGeometrySvgPath(token, 100, 50, undefined),
      );
    }
  });

  it("triangle 缺省 adj 为等腰（顶点 0.5w,0）", () => {
    const d = presetGeometrySvgPath("triangle", 280, 280)!;
    expect(d).toBe("M 140.00 0.00 L 280.00 280.00 L 0.00 280.00 Z");
  });

  it("triangle adj=100000 顶点在右上（直角三角形，同 WPS）", () => {
    const d = presetGeometrySvgPath("triangle", 280, 280, { adj: 100000 })!;
    expect(d).toContain("M 280.00 0.00");
    expect(d).toContain("L 280.00 280.00");
    expect(d).toContain("L 0.00 280.00");
    expect(d).not.toContain("140.00 0.00");
  });

  it("triangle adj=25000 顶点 x=70", () => {
    const d = presetGeometrySvgPath("triangle", 280, 280, { adj: 25000 })!;
    expect(d).toContain("M 70.00 0.00");
  });

  it("triangle adj 越界钳制到 [0,100000]", () => {
    expect(presetGeometrySvgPath("triangle", 280, 280, { adj: 200000 })).toBe(
      presetGeometrySvgPath("triangle", 280, 280, { adj: 100000 }),
    );
    const neg = presetGeometrySvgPath("triangle", 280, 280, { adj: -5000 })!;
    expect(neg).toContain("M 0.00 0.00");
  });

  it("isoscelestriangle / flowchartextract 不受 adj 影响", () => {
    for (const token of ["isoscelestriangle", "flowchartextract"]) {
      expect(presetGeometrySvgPath(token, 280, 280, { adj: 100000 })).toBe(
        "M 140.00 0.00 L 280.00 280.00 L 0.00 280.00 Z",
      );
    }
  });
});
