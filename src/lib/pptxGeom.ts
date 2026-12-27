/**
 * PPTX 预设几何共享契约（pptx-element-coverage / P1）。
 *
 * 后端诊断与前端 ShapeNode 共用同一份受支持预设列表；SVG path 生成器把
 * OOXML prstGeom 令牌映射为归一化 0..1 坐标下的 `d`（调用方按 viewBox 缩放）。
 * 纯函数、无外部依赖；所有路径坐标保留 ≤2 位小数，绝不产生 NaN/Infinity。
 */

import presetList from "./pptxPresetGeometries.json";

/** 受支持的预设几何令牌（小写、唯一），与 JSON 列表一致。 */
export const SUPPORTED_PRESETS: readonly string[] = presetList.map((p) =>
  String(p).toLowerCase(),
);

const PRESET_SET: ReadonlySet<string> = new Set(SUPPORTED_PRESETS);

/** 名称是否为受支持的预设几何（大小写不敏感）。 */
export function isSupportedPresetGeometry(
  name: string | null | undefined,
): boolean {
  if (typeof name !== "string") return false;
  return PRESET_SET.has(name.toLowerCase());
}

/** 归一化坐标 → 实际坐标字符串（≤2 位小数）。 */
function P(x: number, y: number, w: number, h: number): string {
  return `${(x * w).toFixed(2)} ${(y * h).toFixed(2)}`;
}

/** 椭圆弧段（rx=0.5w, ry=0.5h）。 */
function A(x: number, y: number, w: number, h: number, sweep: number): string {
  return `A ${(0.5 * w).toFixed(2)} ${(0.5 * h).toFixed(2)} 0 0 ${sweep} ${P(x, y, w, h)}`;
}

/** 圆角半径（绝对像素，clamp ≤0.5·min）。 */
function radius(w: number, h: number, ratio: number): number {
  return Math.min(w, h) * Math.min(ratio, 0.5);
}

/** 圆角矩形（统一半径比例）。 */
function roundRect(w: number, h: number, ratio: number): string {
  const r = radius(w, h, ratio);
  const rx = r / w;
  const ry = r / h;
  return [
    `M ${P(rx, 0, w, h)}`,
    `L ${P(1 - rx, 0, w, h)}`,
    `Q ${P(1, 0, w, h)} ${P(1, ry, w, h)}`,
    `L ${P(1, 1 - ry, w, h)}`,
    `Q ${P(1, 1, w, h)} ${P(1 - rx, 1, w, h)}`,
    `L ${P(rx, 1, w, h)}`,
    `Q ${P(0, 1, w, h)} ${P(0, 1 - ry, w, h)}`,
    `L ${P(0, ry, w, h)}`,
    `Q ${P(0, 0, w, h)} ${P(rx, 0, w, h)}`,
    "Z",
  ].join(" ");
}

/** 单角矩形（左上角 round | snip）。 */
function oneCorner(
  w: number,
  h: number,
  ratio: number,
  mode: "round" | "snip",
): string {
  const r = radius(w, h, ratio);
  const rx = r / w;
  const ry = r / h;
  const corner =
    mode === "round"
      ? [`L ${P(0, ry, w, h)}`, `Q ${P(0, 0, w, h)} ${P(rx, 0, w, h)}`]
      : [`L ${P(0, ry, w, h)}`, `L ${P(rx, 0, w, h)}`];
  return [
    `M ${P(rx, 0, w, h)}`,
    `L ${P(1, 0, w, h)}`,
    `L ${P(1, 1, w, h)}`,
    `L ${P(0, 1, w, h)}`,
    ...corner,
    "Z",
  ].join(" ");
}

/** 同侧两角（左上 + 左下）。 */
function twoSame(
  w: number,
  h: number,
  ratio: number,
  mode: "round" | "snip",
): string {
  const r = radius(w, h, ratio);
  const rx = r / w;
  const ry = r / h;
  const mid =
    mode === "round"
      ? [
          `Q ${P(0, 1, w, h)} ${P(0, 1 - ry, w, h)}`,
          `L ${P(0, ry, w, h)}`,
          `Q ${P(0, 0, w, h)} ${P(rx, 0, w, h)}`,
        ]
      : [
          `L ${P(0, 1 - ry, w, h)}`,
          `L ${P(0, ry, w, h)}`,
          `L ${P(rx, 0, w, h)}`,
        ];
  return [
    `M ${P(rx, 0, w, h)}`,
    `L ${P(1, 0, w, h)}`,
    `L ${P(1, 1, w, h)}`,
    `L ${P(rx, 1, w, h)}`,
    ...mid,
    "Z",
  ].join(" ");
}

/** 对角两角（左上 + 右下）。 */
function twoDiag(
  w: number,
  h: number,
  ratio: number,
  mode: "round" | "snip",
): string {
  const r = radius(w, h, ratio);
  const rx = r / w;
  const ry = r / h;
  const br =
    mode === "round"
      ? [`L ${P(1, 1 - ry, w, h)}`, `Q ${P(1, 1, w, h)} ${P(1 - rx, 1, w, h)}`]
      : [`L ${P(1, 1 - ry, w, h)}`, `L ${P(1 - rx, 1, w, h)}`];
  return [
    `M ${P(rx, 0, w, h)}`,
    `L ${P(1, 0, w, h)}`,
    ...br,
    `L ${P(0, 1, w, h)}`,
    `L ${P(0, ry, w, h)}`,
    `L ${P(rx, 0, w, h)}`,
    "Z",
  ].join(" ");
}

/** 切角 + 圆角（左上切、右下圆）。 */
function snipRound(w: number, h: number, ratio: number): string {
  const r = radius(w, h, ratio);
  const rx = r / w;
  const ry = r / h;
  return [
    `M ${P(rx, 0, w, h)}`,
    `L ${P(1, 0, w, h)}`,
    `L ${P(1, 1 - ry, w, h)}`,
    `Q ${P(1, 1, w, h)} ${P(1 - rx, 1, w, h)}`,
    `L ${P(0, 1, w, h)}`,
    `L ${P(0, ry, w, h)}`,
    `L ${P(rx, 0, w, h)}`,
    "Z",
  ].join(" ");
}

/** 椭圆（两段圆弧）。 */
function ellipse(w: number, h: number): string {
  return [
    `M ${P(0.5, 0, w, h)}`,
    A(1, 0.5, w, h, 1),
    A(0.5, 1, w, h, 1),
    A(0, 0.5, w, h, 1),
    A(0.5, 0, w, h, 1),
    "Z",
  ].join(" ");
}

/** 正多边形（顶点朝上，n 边）。 */
function polygon(w: number, h: number, n: number): string {
  const pts: string[] = [];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    pts.push(P(0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a), w, h));
  }
  return `M ${pts.join(" L ")} Z`;
}

/** n 角星（顶角朝外，内半径比例）。 */
function star(w: number, h: number, n: number, inner: number): string {
  const pts: string[] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    const r = i % 2 === 0 ? 0.5 : 0.5 * inner;
    pts.push(P(0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a), w, h));
  }
  return `M ${pts.join(" L ")} Z`;
}

/** 圆柱（top/bottom 为归一化 y）。 */
function cylinder(w: number, h: number, top: number, bottom: number): string {
  const ry = ((h * (bottom - top)) / 2).toFixed(2);
  return [
    `M ${P(0, top, w, h)}`,
    `A ${(0.5 * w).toFixed(2)} ${ry} 0 0 1 ${P(1, top, w, h)}`,
    `L ${P(1, bottom, w, h)}`,
    `A ${(0.5 * w).toFixed(2)} ${ry} 0 0 0 ${P(0, bottom, w, h)}`,
    "Z",
  ].join(" ");
}

/** 云朵状闭合路径（多段圆弧）。 */
function cloud(w: number, h: number): string {
  return [
    `M ${P(0.2, 0.8, w, h)}`,
    `A ${P(0.15, 0.15, w, h)} 0 0 1 ${P(0.2, 0.45, w, h)}`,
    `A ${P(0.2, 0.2, w, h)} 0 0 1 ${P(0.5, 0.3, w, h)}`,
    `A ${P(0.2, 0.2, w, h)} 0 0 1 ${P(0.75, 0.4, w, h)}`,
    `A ${P(0.15, 0.15, w, h)} 0 0 1 ${P(0.85, 0.75, w, h)}`,
    `A ${P(0.15, 0.15, w, h)} 0 0 1 ${P(0.6, 0.85, w, h)}`,
    `L ${P(0.25, 0.85, w, h)}`,
    `A ${P(0.12, 0.12, w, h)} 0 0 1 ${P(0.2, 0.8, w, h)}`,
    "Z",
  ].join(" ");
}

/** adjust 值钳制到 [lo, hi]（非有限值回落到 lo）。 */
function clampAdj(value: number | undefined, lo: number, hi: number): number {
  if (value === undefined || !Number.isFinite(value)) return lo;
  return Math.min(hi, Math.max(lo, value));
}

/** 取 adjust[name] 的数值（缺省回退 def）。 */
function adj(
  adjust: Record<string, number> | null | undefined,
  name: string,
  def: number,
): number {
  const v = adjust?.[name];
  return typeof v === "number" && Number.isFinite(v) ? v : def;
}

/**
 * 生成预设几何的 SVG path（归一化 0..1 缩放到 w×h）。
 *
 * `adjust` 为 OOXML avLst 引导值（name → 原始 val，单位 1/100000）；缺省时
 * 使用各预设的 OOXML 默认值。仅对可调几何（箭头 / 梯形 / 角 / 人字形 / 括号）
 * 生效，其余预设忽略该参数（向后兼容）。
 */
export function presetGeometrySvgPath(
  name: string | null | undefined,
  w: number,
  h: number,
  adjust?: Record<string, number> | null,
): string | null {
  if (typeof name !== "string") return null;
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0)
    return null;
  const key = name.toLowerCase();
  if (!PRESET_SET.has(key)) return null;

  const r16 = 1 / 6;
  const RECT = `M ${P(0, 0, w, h)} L ${P(1, 0, w, h)} L ${P(1, 1, w, h)} L ${P(0, 1, w, h)} Z`;
  const TRI_UP = `M ${P(0.5, 0, w, h)} L ${P(1, 1, w, h)} L ${P(0, 1, w, h)} Z`;
  const TRI_DOWN = `M ${P(0, 0, w, h)} L ${P(1, 0, w, h)} L ${P(0.5, 1, w, h)} Z`;
  const DIAMOND = `M ${P(0.5, 0, w, h)} L ${P(1, 0.5, w, h)} L ${P(0.5, 1, w, h)} L ${P(0, 0.5, w, h)} Z`;

  switch (key) {
    // ── 矩形族 ────────────────────────────────────────────────
    case "rect":
    case "flowchartprocess":
    case "flowchartpredefinedprocess":
    case "flowchartinternalstorage":
      return RECT;
    case "roundrect":
    case "flowchartalternateprocess":
      return roundRect(w, h, r16);
    case "round1rect":
      return oneCorner(w, h, r16, "round");
    case "round2samerect":
      return twoSame(w, h, r16, "round");
    case "round2diagrect":
      return twoDiag(w, h, r16, "round");
    case "snip1rect":
      return oneCorner(w, h, r16, "snip");
    case "snip2samerect":
      return twoSame(w, h, r16, "snip");
    case "snip2diagrect":
      return twoDiag(w, h, r16, "snip");
    case "sniproundrect":
      return snipRound(w, h, r16);

    // ── 椭圆 / 圆 ─────────────────────────────────────────────
    case "ellipse":
    case "oval":
    case "flowchartconnector":
    case "flowchartsummingjunction":
    case "flowchartor":
      return ellipse(w, h);

    // ── 三角形族 ───────────────────────────────────────────────
    case "triangle": {
      const apexX = (w * clampAdj(adj(adjust, "adj", 50000), 0, 100000)) / 100000;
      return `M ${P(apexX / w, 0, w, h)} L ${P(1, 1, w, h)} L ${P(0, 1, w, h)} Z`;
    }
    case "isoscelestriangle":
    case "flowchartextract":
      return TRI_UP;
    case "rttriangle":
      return `M ${P(0, 0, w, h)} L ${P(0, 1, w, h)} L ${P(1, 1, w, h)} Z`;
    case "flowchartmerge":
      return TRI_DOWN;
    case "flowchartcollate":
      return [
        `M ${P(0, 0, w, h)} L ${P(0.5, 0, w, h)} L ${P(0.5, 1, w, h)} L ${P(0, 1, w, h)} Z`,
        `M ${P(0.5, 0, w, h)} L ${P(1, 0, w, h)} L ${P(1, 1, w, h)} L ${P(0.5, 1, w, h)} Z`,
      ].join(" ");

    // ── 四边形 / 多边形 ────────────────────────────────────────
    case "diamond":
    case "flowchartdecision":
    case "flowchartsort":
      return DIAMOND;
    case "parallelogram":
    case "flowchartinputoutput":
      return `M ${P(0.2, 0, w, h)} L ${P(1, 0, w, h)} L ${P(0.8, 1, w, h)} L ${P(0, 1, w, h)} Z`;
    case "trapezoid": {
      // OOXML：adj 相对短边 ss=min(w,h)，钳制到 50%·ss（否则 x2>x3 会翻成蝴蝶结）。
      const ss = Math.min(w, h);
      const a = clampAdj(adj(adjust, "adj", 25000), 0, (50000 * w) / ss);
      const x2 = (ss * a) / 100000;
      const x3 = w - x2;
      return `M ${P(0, 1, w, h)} L ${P(x2 / w, 0, w, h)} L ${P(x3 / w, 0, w, h)} L ${P(1, 1, w, h)} Z`;
    }
    case "flowchartmanualoperation":
      return `M ${P(0.2, 0, w, h)} L ${P(0.8, 0, w, h)} L ${P(1, 1, w, h)} L ${P(0, 1, w, h)} Z`;
    case "nonisoscelestrapezoid":
      return `M ${P(0.1, 0, w, h)} L ${P(0.7, 0, w, h)} L ${P(1, 1, w, h)} L ${P(0, 1, w, h)} Z`;
    case "pentagon":
    case "homeplate":
      return `M ${P(0, 0, w, h)} L ${P(0.85, 0, w, h)} L ${P(1, 0.5, w, h)} L ${P(0.85, 1, w, h)} L ${P(0, 1, w, h)} Z`;
    case "chevron": {
      // OOXML：凹口半宽相对短边 ss，钳制到 100%·ss。
      const ss = Math.min(w, h);
      const x1 = (ss * clampAdj(adj(adjust, "adj", 50000), 0, 100000)) / 100000;
      return `M ${P(0, 0, w, h)} L ${P((w - x1) / w, 0, w, h)} L ${P(1, 0.5, w, h)} L ${P((w - x1) / w, 1, w, h)} L ${P(0, 1, w, h)} L ${P(x1 / w, 0.5, w, h)} Z`;
    }
    case "hexagon":
    case "flowchartpreparation":
      return `M ${P(0.25, 0, w, h)} L ${P(0.75, 0, w, h)} L ${P(1, 0.5, w, h)} L ${P(0.75, 1, w, h)} L ${P(0.25, 1, w, h)} L ${P(0, 0.5, w, h)} Z`;
    case "heptagon":
      return polygon(w, h, 7);
    case "octagon":
      return `M ${P(0.3, 0, w, h)} L ${P(0.7, 0, w, h)} L ${P(1, 0.3, w, h)} L ${P(1, 0.7, w, h)} L ${P(0.7, 1, w, h)} L ${P(0.3, 1, w, h)} L ${P(0, 0.7, w, h)} L ${P(0, 0.3, w, h)} Z`;
    case "decagon":
      return polygon(w, h, 10);
    case "dodecagon":
      return polygon(w, h, 12);

    // ── 星形 ──────────────────────────────────────────────────
    case "star4":
      return star(w, h, 4, 0.4);
    case "star5":
      return star(w, h, 5, 0.382);
    case "star6":
      return star(w, h, 6, 0.5);
    case "star8":
      return star(w, h, 8, 0.55);
    case "star12":
      return star(w, h, 12, 0.6);
    case "star16":
      return star(w, h, 16, 0.65);
    case "star24":
      return star(w, h, 24, 0.7);
    case "star32":
      return star(w, h, 32, 0.75);

    // ── 箭头 ──────────────────────────────────────────────────
    case "rightarrow": {
      const ss = Math.min(w, h);
      const a1 = clampAdj(adj(adjust, "adj1", 50000), 0, 100000);
      const a2 = clampAdj(adj(adjust, "adj2", 50000), 0, (100000 * w) / ss);
      const dx = (ss * a2) / 100000;
      const x1 = w - dx;
      const dy = (h * a1) / 200000;
      const y1 = h / 2 - dy;
      const y2 = h / 2 + dy;
      return `M ${P(0, y1 / h, w, h)} L ${P(x1 / w, y1 / h, w, h)} L ${P(x1 / w, 0, w, h)} L ${P(1, 0.5, w, h)} L ${P(x1 / w, 1, w, h)} L ${P(x1 / w, y2 / h, w, h)} L ${P(0, y2 / h, w, h)} Z`;
    }
    case "leftarrow": {
      const ss = Math.min(w, h);
      const a1 = clampAdj(adj(adjust, "adj1", 50000), 0, 100000);
      const a2 = clampAdj(adj(adjust, "adj2", 50000), 0, (100000 * w) / ss);
      const dx = (ss * a2) / 100000;
      const x1 = dx;
      const dy = (h * a1) / 200000;
      const y1 = h / 2 - dy;
      const y2 = h / 2 + dy;
      return `M ${P(1, y1 / h, w, h)} L ${P(x1 / w, y1 / h, w, h)} L ${P(x1 / w, 0, w, h)} L ${P(0, 0.5, w, h)} L ${P(x1 / w, 1, w, h)} L ${P(x1 / w, y2 / h, w, h)} L ${P(1, y2 / h, w, h)} Z`;
    }
    case "uparrow": {
      const ss = Math.min(w, h);
      const a1 = clampAdj(adj(adjust, "adj1", 50000), 0, 100000);
      const a2 = clampAdj(adj(adjust, "adj2", 50000), 0, (100000 * h) / ss);
      const dy = (ss * a2) / 100000;
      const y2 = dy;
      const dx = (w * a1) / 200000;
      const x1 = w / 2 - dx;
      const x2 = w / 2 + dx;
      return `M ${P(0, y2 / h, w, h)} L ${P(0.5, 0, w, h)} L ${P(1, y2 / h, w, h)} L ${P(x2 / w, y2 / h, w, h)} L ${P(x2 / w, 1, w, h)} L ${P(x1 / w, 1, w, h)} L ${P(x1 / w, y2 / h, w, h)} Z`;
    }
    case "downarrow": {
      const ss = Math.min(w, h);
      const a1 = clampAdj(adj(adjust, "adj1", 50000), 0, 100000);
      const a2 = clampAdj(adj(adjust, "adj2", 50000), 0, (100000 * h) / ss);
      const dy = (ss * a2) / 100000;
      const y1 = h - dy;
      const dx = (w * a1) / 200000;
      const x1 = w / 2 - dx;
      const x2 = w / 2 + dx;
      return `M ${P(0, y1 / h, w, h)} L ${P(x1 / w, y1 / h, w, h)} L ${P(x1 / w, 0, w, h)} L ${P(x2 / w, 0, w, h)} L ${P(x2 / w, y1 / h, w, h)} L ${P(1, y1 / h, w, h)} L ${P(0.5, 1, w, h)} Z`;
    }
    case "leftrightarrow": {
      const ss = Math.min(w, h);
      const a1 = clampAdj(adj(adjust, "adj1", 50000), 0, 100000);
      const a2 = clampAdj(adj(adjust, "adj2", 50000), 0, (100000 * w) / ss);
      const dx = (ss * a2) / 100000;
      const x1 = dx;
      const x2 = w - dx;
      const dy = (h * a1) / 200000;
      const y1 = h / 2 - dy;
      const y2 = h / 2 + dy;
      return `M ${P(0, 0.5, w, h)} L ${P(x1 / w, 0, w, h)} L ${P(x1 / w, y1 / h, w, h)} L ${P(x2 / w, y1 / h, w, h)} L ${P(x2 / w, 0, w, h)} L ${P(1, 0.5, w, h)} L ${P(x2 / w, 1, w, h)} L ${P(x2 / w, y2 / h, w, h)} L ${P(x1 / w, y2 / h, w, h)} L ${P(x1 / w, 1, w, h)} Z`;
    }
    case "updownarrow": {
      const ss = Math.min(w, h);
      const a1 = clampAdj(adj(adjust, "adj1", 50000), 0, 100000);
      const a2 = clampAdj(adj(adjust, "adj2", 50000), 0, (100000 * h) / ss);
      const dy = (ss * a2) / 100000;
      const y1 = dy;
      const y2 = h - dy;
      const dx = (w * a1) / 200000;
      const x1 = w / 2 - dx;
      const x2 = w / 2 + dx;
      return `M ${P(0.5, 0, w, h)} L ${P(1, y1 / h, w, h)} L ${P(x2 / w, y1 / h, w, h)} L ${P(x2 / w, y2 / h, w, h)} L ${P(1, y2 / h, w, h)} L ${P(0.5, 1, w, h)} L ${P(0, y2 / h, w, h)} L ${P(x1 / w, y2 / h, w, h)} L ${P(x1 / w, y1 / h, w, h)} L ${P(0, y1 / h, w, h)} Z`;
    }
    case "notchedrightarrow":
      return `M ${P(0, 0.25, w, h)} L ${P(0.65, 0.25, w, h)} L ${P(0.65, 0, w, h)} L ${P(1, 0.5, w, h)} L ${P(0.65, 1, w, h)} L ${P(0.65, 0.75, w, h)} L ${P(0, 0.75, w, h)} L ${P(0.1, 0.5, w, h)} Z`;
    case "stripedrightarrow":
      return [
        `M ${P(0, 0.25, w, h)} L ${P(0.55, 0.25, w, h)} L ${P(0.55, 0, w, h)} L ${P(1, 0.5, w, h)} L ${P(0.55, 1, w, h)} L ${P(0.55, 0.75, w, h)} L ${P(0, 0.75, w, h)} Z`,
        `M ${P(0.05, 0.35, w, h)} L ${P(0.05, 0.65, w, h)}`,
        `M ${P(0.15, 0.35, w, h)} L ${P(0.15, 0.65, w, h)}`,
        `M ${P(0.25, 0.35, w, h)} L ${P(0.25, 0.65, w, h)}`,
      ].join(" ");
    case "curvedrightarrow":
      return `M ${P(0, 0.4, w, h)} C ${P(0.4, 0.1, w, h)} ${P(0.6, 0.1, w, h)} ${P(0.85, 0.5, w, h)} L ${P(0.7, 0.35, w, h)} L ${P(0.7, 0.65, w, h)} L ${P(0.95, 0.5, w, h)} L ${P(0.85, 0.85, w, h)} L ${P(0.7, 0.85, w, h)} L ${P(0.7, 1, w, h)} L ${P(0.55, 0.85, w, h)} C ${P(0.3, 0.5, w, h)} ${P(0.15, 0.6, w, h)} ${P(0, 0.7, w, h)} Z`;
    case "curvedleftarrow":
      return `M ${P(1, 0.4, w, h)} C ${P(0.6, 0.1, w, h)} ${P(0.4, 0.1, w, h)} ${P(0.15, 0.5, w, h)} L ${P(0.3, 0.35, w, h)} L ${P(0.3, 0.65, w, h)} L ${P(0.05, 0.5, w, h)} L ${P(0.15, 0.85, w, h)} L ${P(0.3, 0.85, w, h)} L ${P(0.3, 1, w, h)} L ${P(0.45, 0.85, w, h)} C ${P(0.7, 0.5, w, h)} ${P(0.85, 0.6, w, h)} ${P(1, 0.7, w, h)} Z`;
    case "curveduparrow":
      return `M ${P(0.4, 1, w, h)} C ${P(0.1, 0.6, w, h)} ${P(0.1, 0.4, w, h)} ${P(0.5, 0.15, w, h)} L ${P(0.35, 0.3, w, h)} L ${P(0.65, 0.3, w, h)} L ${P(0.5, 0.05, w, h)} L ${P(0.85, 0.15, w, h)} L ${P(0.85, 0.3, w, h)} L ${P(1, 0.3, w, h)} L ${P(0.85, 0.45, w, h)} C ${P(0.5, 0.7, w, h)} ${P(0.6, 0.85, w, h)} ${P(0.7, 1, w, h)} Z`;
    case "curveddownarrow":
      return `M ${P(0.4, 0, w, h)} C ${P(0.1, 0.4, w, h)} ${P(0.1, 0.6, w, h)} ${P(0.5, 0.85, w, h)} L ${P(0.35, 0.7, w, h)} L ${P(0.65, 0.7, w, h)} L ${P(0.5, 0.95, w, h)} L ${P(0.85, 0.85, w, h)} L ${P(0.85, 0.7, w, h)} L ${P(1, 0.7, w, h)} L ${P(0.85, 0.55, w, h)} C ${P(0.5, 0.3, w, h)} ${P(0.6, 0.15, w, h)} ${P(0.7, 0, w, h)} Z`;
    case "bentarrow":
      return `M ${P(0, 0.8, w, h)} L ${P(0.5, 0.8, w, h)} L ${P(0.5, 0.2, w, h)} L ${P(0.35, 0.2, w, h)} L ${P(0.55, 0, w, h)} L ${P(0.75, 0.2, w, h)} L ${P(0.6, 0.2, w, h)} L ${P(0.6, 0.8, w, h)} Z`;
    case "circulararrow":
      return `M ${P(0.8, 0.5, w, h)} A ${P(0.3, 0.3, w, h)} 0 1 0 ${P(0.2, 0.5, w, h)} L ${P(0.35, 0.35, w, h)} L ${P(0.5, 0.5, w, h)} L ${P(0.35, 0.65, w, h)} L ${P(0.2, 0.5, w, h)} A ${P(0.3, 0.3, w, h)} 0 1 1 ${P(0.8, 0.5, w, h)} Z`;
    case "uturnarrow":
      return `M ${P(0, 0.8, w, h)} L ${P(0, 0.3, w, h)} A ${P(0.25, 0.25, w, h)} 0 0 1 ${P(0.5, 0.55, w, h)} L ${P(0.5, 0.8, w, h)} L ${P(0.8, 0.8, w, h)} L ${P(0.8, 0.2, w, h)} L ${P(0.65, 0.2, w, h)} L ${P(0.8, 0, w, h)} L ${P(0.95, 0.2, w, h)} L ${P(0.8, 0.4, w, h)} L ${P(0.8, 0.6, w, h)} L ${P(0.65, 0.6, w, h)} L ${P(0.65, 0.3, w, h)} L ${P(0.5, 0.3, w, h)} L ${P(0.35, 0.55, w, h)} L ${P(0.35, 0.8, w, h)} Z`;
    case "quadarrow":
      return `M ${P(0.4, 0, w, h)} L ${P(0.6, 0, w, h)} L ${P(0.6, 0.2, w, h)} L ${P(0.8, 0.2, w, h)} L ${P(0.8, 0, w, h)} L ${P(1, 0.4, w, h)} L ${P(0.8, 0.8, w, h)} L ${P(0.8, 0.6, w, h)} L ${P(0.6, 0.6, w, h)} L ${P(0.6, 0.8, w, h)} L ${P(0.4, 0.8, w, h)} L ${P(0.4, 0.6, w, h)} L ${P(0.2, 0.6, w, h)} L ${P(0.2, 0.8, w, h)} L ${P(0, 0.4, w, h)} L ${P(0.2, 0, w, h)} L ${P(0.2, 0.2, w, h)} L ${P(0.4, 0.2, w, h)} Z`;
    case "quadarrowcallout":
      return `M ${P(0.3, 0.1, w, h)} L ${P(0.7, 0.1, w, h)} L ${P(0.7, 0.3, w, h)} L ${P(0.9, 0.3, w, h)} L ${P(0.9, 0.1, w, h)} L ${P(1, 0.4, w, h)} L ${P(0.9, 0.7, w, h)} L ${P(0.9, 0.5, w, h)} L ${P(0.7, 0.5, w, h)} L ${P(0.7, 0.9, w, h)} L ${P(0.3, 0.9, w, h)} L ${P(0.3, 0.5, w, h)} L ${P(0.1, 0.5, w, h)} L ${P(0.1, 0.7, w, h)} L ${P(0, 0.4, w, h)} L ${P(0.1, 0.1, w, h)} L ${P(0.1, 0.3, w, h)} L ${P(0.3, 0.3, w, h)} Z`;
    case "leftrightuparrow":
    case "leftuparrow":
      return `M ${P(0, 0.5, w, h)} L ${P(0.15, 0.3, w, h)} L ${P(0.15, 0.45, w, h)} L ${P(0.85, 0.45, w, h)} L ${P(0.85, 0.3, w, h)} L ${P(1, 0.5, w, h)} L ${P(0.85, 0.7, w, h)} L ${P(0.85, 0.55, w, h)} L ${P(0.15, 0.55, w, h)} L ${P(0.15, 0.7, w, h)} Z ${P(0.5, 0.2, w, h)} L ${P(0.65, 0.35, w, h)} L ${P(0.55, 0.35, w, h)} L ${P(0.55, 0.9, w, h)} L ${P(0.45, 0.9, w, h)} L ${P(0.45, 0.35, w, h)} L ${P(0.35, 0.35, w, h)} Z`;

    // ── 流程图 ────────────────────────────────────────────────
    case "flowchartterminator":
      return roundRect(w, h, 0.5);
    case "flowchartdocument":
      return [
        `M ${P(0, 0, w, h)}`,
        `L ${P(1, 0, w, h)}`,
        `L ${P(1, 0.82, w, h)}`,
        `C ${P(0.85, 1.02, w, h)} ${P(0.65, 0.78, w, h)} ${P(0.5, 0.92, w, h)}`,
        `C ${P(0.35, 1.02, w, h)} ${P(0.15, 0.78, w, h)} ${P(0, 0.88, w, h)}`,
        "Z",
      ].join(" ");
    case "flowchartmultidocument":
      return [
        `M ${P(0.05, 0.05, w, h)} L ${P(0.75, 0.05, w, h)} L ${P(0.75, 0.75, w, h)} C ${P(0.65, 0.9, w, h)} ${P(0.5, 0.7, w, h)} ${P(0.4, 0.82, w, h)} C ${P(0.3, 0.9, w, h)} ${P(0.15, 0.7, w, h)} ${P(0.05, 0.78, w, h)} Z`,
        `M ${P(0.2, 0, w, h)} L ${P(0.9, 0, w, h)} L ${P(0.9, 0.8, w, h)} C ${P(0.8, 0.95, w, h)} ${P(0.65, 0.75, w, h)} ${P(0.55, 0.87, w, h)} C ${P(0.45, 0.95, w, h)} ${P(0.3, 0.75, w, h)} ${P(0.2, 0.83, w, h)} Z`,
      ].join(" ");
    case "flowchartmagneticdrum":
      return cylinder(w, h, 0.15, 0.85);
    case "flowchartmagneticdisk":
      return cylinder(w, h, 0.2, 0.8);
    case "flowchartmanualinput":
      return `M ${P(0, 0.2, w, h)} L ${P(1, 0, w, h)} L ${P(1, 1, w, h)} L ${P(0, 1, w, h)} Z`;
    case "flowchartofflinestorage":
      return `M ${P(0.1, 0, w, h)} A ${P(0.4, 0.25, w, h)} 0 0 1 ${P(0.9, 0, w, h)} L ${P(0.9, 1, w, h)} A ${P(0.4, 0.25, w, h)} 0 0 0 ${P(0.1, 1, w, h)} Z`;
    case "flowchartonlinestorage":
      return cylinder(w, h, 0.1, 0.9);
    case "flowchartoffpageconnector":
      return `M ${P(0, 0, w, h)} L ${P(1, 0, w, h)} L ${P(0.8, 1, w, h)} L ${P(0.2, 1, w, h)} Z`;
    case "flowchartpunchedcard":
      return `${RECT} ${`M ${P(0.05, 0.05, w, h)} L ${P(0.95, 0.05, w, h)} L ${P(0.95, 0.95, w, h)} L ${P(0.05, 0.95, w, h)} Z`}`;
    case "flowchartpunchedtape":
      return `M ${P(0, 0.1, w, h)} L ${P(1, 0.1, w, h)} L ${P(1, 0.9, w, h)} L ${P(0, 0.9, w, h)} Z ${P(0.05, 0.2, w, h)} L ${P(0.05, 0.8, w, h)} M ${P(0.95, 0.2, w, h)} L ${P(0.95, 0.8, w, h)}`;
    case "flowchartdisplay":
      return `M ${P(0, 0.5, w, h)} L ${P(0.2, 0, w, h)} L ${P(0.8, 0, w, h)} L ${P(1, 0.5, w, h)} L ${P(0.8, 1, w, h)} L ${P(0.2, 1, w, h)} Z`;
    case "flowchartdelay":
      return `M ${P(0, 0, w, h)} L ${P(0.7, 0, w, h)} A ${P(0.3, 0.5, w, h)} 0 0 1 ${P(0.7, 1, w, h)} L ${P(0, 1, w, h)} Z`;
    case "flowchartsequentialaccessstorage":
      return `M ${P(0.7, 0, w, h)} A ${P(0.3, 0.5, w, h)} 0 0 1 ${P(0.7, 1, w, h)} L ${P(0, 1, w, h)} L ${P(0, 0, w, h)} Z ${P(0.7, 0, w, h)} L ${P(1, 0.2, w, h)} L ${P(1, 0.8, w, h)} L ${P(0.7, 1, w, h)}`;

    // ── 标注 ──────────────────────────────────────────────────
    case "wedgerectcallout":
      return `M ${P(0, 0, w, h)} L ${P(1, 0, w, h)} L ${P(1, 1, w, h)} L ${P(0.2, 1, w, h)} L ${P(0, 0.7, w, h)} Z`;
    case "wedgeroundrectcallout":
      return [
        `M ${P(0.1, 0, w, h)}`,
        `L ${P(1, 0, w, h)}`,
        `L ${P(1, 1, w, h)}`,
        `L ${P(0.2, 1, w, h)}`,
        `L ${P(0, 0.7, w, h)}`,
        `Q ${P(0, 1, w, h)} ${P(0.1, 1, w, h)}`,
        `L ${P(0, 0.1, w, h)}`,
        `Q ${P(0, 0, w, h)} ${P(0.1, 0, w, h)}`,
        "Z",
      ].join(" ");
    case "wedgeellipsecallout":
      return [
        `M ${P(0.5, 0, w, h)}`,
        A(1, 0.5, w, h, 1),
        A(0.5, 1, w, h, 1),
        `L ${P(0.2, 1, w, h)}`,
        `L ${P(0, 0.7, w, h)}`,
        A(0, 0.5, w, h, 1),
        A(0.5, 0, w, h, 1),
        "Z",
      ].join(" ");
    case "cloudcallout":
    case "cloud":
      return cloud(w, h);
    case "callout1":
    case "accentcallout1":
    case "bordercallout1":
      return `M ${P(0, 0, w, h)} L ${P(1, 0, w, h)} L ${P(1, 1, w, h)} L ${P(0.15, 1, w, h)} L ${P(0, 0.8, w, h)} Z`;
    case "callout2":
    case "accentcallout2":
    case "bordercallout2":
      return `M ${P(0, 0, w, h)} L ${P(1, 0, w, h)} L ${P(1, 1, w, h)} L ${P(0.3, 1, w, h)} L ${P(0, 0.7, w, h)} Z`;
    case "callout3":
    case "accentcallout3":
    case "bordercallout3":
      return `M ${P(0, 0, w, h)} L ${P(1, 0, w, h)} L ${P(1, 1, w, h)} L ${P(0.45, 1, w, h)} L ${P(0, 0.55, w, h)} Z`;

    case "leftbrace":
    case "rightbrace": {
      const a2 = clampAdj(adj(adjust, "adj2", 50000), 0, 100000);
      const ss = Math.min(w, h);
      const a1 = clampAdj(
        adj(adjust, "adj1", 8333),
        0,
        (Math.min(100000 - a2, a2) / 2) * (h / ss),
      );
      const y1 = (ss * a1) / 100000;
      const y3 = (h * a2) / 100000;
      const hc = w / 2;
      const tipX = key === "leftbrace" ? w : 0;
      const midX = key === "leftbrace" ? 0 : w;
      const c = (sx: number, sy: number, cx: number, cy: number, ex: number, ey: number) =>
        `C ${P(sx, sy, w, h)} ${P(cx, cy, w, h)} ${P(ex, ey, w, h)}`;
      return [
        `M ${P(tipX / w, 1, w, h)}`,
        c(tipX / w, 1 - y1 / h, hc / w, 1 - y1 / h, hc / w, 1 - (2 * y1) / h),
        `L ${P(hc / w, (y3 + y1) / h, w, h)}`,
        c(hc / w, y3 / h, hc / w, y3 / h, midX / w, y3 / h),
        c(hc / w, y3 / h, hc / w, y3 / h, hc / w, (y3 - y1) / h),
        `L ${P(hc / w, y1 / h, w, h)}`,
        c(hc / w, y1 / h, hc / w, 0, tipX / w, 0),
      ].join(" ");
    }
    case "leftbracket":
      return `M ${P(0.6, 0, w, h)} L ${P(0.3, 0, w, h)} L ${P(0.3, 1, w, h)} L ${P(0.6, 1, w, h)} L ${P(0.6, 0.9, w, h)} L ${P(0.4, 0.9, w, h)} L ${P(0.4, 0.1, w, h)} L ${P(0.6, 0.1, w, h)} Z`;
    case "rightbracket":
      return `M ${P(0.4, 0, w, h)} L ${P(0.7, 0, w, h)} L ${P(0.7, 1, w, h)} L ${P(0.4, 1, w, h)} L ${P(0.4, 0.9, w, h)} L ${P(0.6, 0.9, w, h)} L ${P(0.6, 0.1, w, h)} L ${P(0.4, 0.1, w, h)} Z`;
    case "bracepair":
      return `M ${P(0.4, 0, w, h)} L ${P(0.2, 0, w, h)} L ${P(0.2, 1, w, h)} L ${P(0.4, 1, w, h)} L ${P(0.4, 0.9, w, h)} L ${P(0.3, 0.9, w, h)} L ${P(0.3, 0.1, w, h)} L ${P(0.4, 0.1, w, h)} Z ${P(0.6, 0, w, h)} L ${P(0.8, 0, w, h)} L ${P(0.8, 1, w, h)} L ${P(0.6, 1, w, h)} L ${P(0.6, 0.9, w, h)} L ${P(0.7, 0.9, w, h)} L ${P(0.7, 0.1, w, h)} L ${P(0.6, 0.1, w, h)} Z`;
    case "bracketpair":
      return `M ${P(0.35, 0, w, h)} L ${P(0.15, 0, w, h)} L ${P(0.15, 1, w, h)} L ${P(0.35, 1, w, h)} L ${P(0.35, 0.9, w, h)} L ${P(0.25, 0.9, w, h)} L ${P(0.25, 0.1, w, h)} L ${P(0.35, 0.1, w, h)} Z ${P(0.65, 0, w, h)} L ${P(0.85, 0, w, h)} L ${P(0.85, 1, w, h)} L ${P(0.65, 1, w, h)} L ${P(0.65, 0.9, w, h)} L ${P(0.75, 0.9, w, h)} L ${P(0.75, 0.1, w, h)} L ${P(0.65, 0.1, w, h)} Z`;

    // ── 装饰 ──────────────────────────────────────────────────
    case "frame":
      return `${RECT} ${`M ${P(0.08, 0.08, w, h)} L ${P(0.08, 0.92, w, h)} L ${P(0.92, 0.92, w, h)} L ${P(0.92, 0.08, w, h)} Z`}`;
    case "halfframe":
      return `M ${P(0, 0, w, h)} L ${P(0.8, 0, w, h)} L ${P(0.8, 0.08, w, h)} L ${P(0.08, 0.08, w, h)} L ${P(0.08, 0.92, w, h)} L ${P(0.8, 0.92, w, h)} L ${P(0.8, 1, w, h)} L ${P(0, 1, w, h)} Z`;
    case "corner": {
      // OOXML：adj1/adj2 分别沿竖臂/横臂相对短边 ss 计量。
      const ss = Math.min(w, h);
      const a1 = clampAdj(adj(adjust, "adj1", 50000), 0, (100000 * h) / ss);
      const a2 = clampAdj(adj(adjust, "adj2", 50000), 0, (100000 * w) / ss);
      const x1 = (ss * a2) / 100000;
      const y1 = h - (ss * a1) / 100000;
      return `M ${P(0, 0, w, h)} L ${P(x1 / w, 0, w, h)} L ${P(x1 / w, y1 / h, w, h)} L ${P(1, y1 / h, w, h)} L ${P(1, 1, w, h)} L ${P(0, 1, w, h)} Z`;
    }
    case "foldedcorner":
      return `M ${P(0, 0, w, h)} L ${P(0.8, 0, w, h)} L ${P(1, 0.2, w, h)} L ${P(1, 1, w, h)} L ${P(0, 1, w, h)} Z ${P(0.8, 0, w, h)} L ${P(0.8, 0.2, w, h)} L ${P(1, 0.2, w, h)}`;
    case "plaque":
      return `M ${P(0.1, 0, w, h)} L ${P(0.9, 0, w, h)} L ${P(1, 0.2, w, h)} L ${P(1, 0.8, w, h)} L ${P(0.9, 1, w, h)} L ${P(0.1, 1, w, h)} L ${P(0, 0.8, w, h)} L ${P(0, 0.2, w, h)} Z`;
    case "bevel":
      return `M ${P(0.15, 0, w, h)} L ${P(0.85, 0, w, h)} L ${P(1, 0.15, w, h)} L ${P(1, 0.85, w, h)} L ${P(0.85, 1, w, h)} L ${P(0.15, 1, w, h)} L ${P(0, 0.85, w, h)} L ${P(0, 0.15, w, h)} Z`;
    case "cube":
      return `M ${P(0, 0.2, w, h)} L ${P(0.2, 0, w, h)} L ${P(1, 0, w, h)} L ${P(1, 0.8, w, h)} L ${P(0.8, 1, w, h)} L ${P(0, 1, w, h)} Z ${P(0.2, 0, w, h)} L ${P(0.2, 0.8, w, h)} L ${P(1, 0.8, w, h)} M ${P(0.2, 0.8, w, h)} L ${P(0, 1, w, h)}`;
    case "can":
      return cylinder(w, h, 0.1, 0.9);
    case "plus":
    case "mathplus":
      return `M ${P(0.4, 0, w, h)} L ${P(0.6, 0, w, h)} L ${P(0.6, 0.4, w, h)} L ${P(1, 0.4, w, h)} L ${P(1, 0.6, w, h)} L ${P(0.6, 0.6, w, h)} L ${P(0.6, 1, w, h)} L ${P(0.4, 1, w, h)} L ${P(0.4, 0.6, w, h)} L ${P(0, 0.6, w, h)} L ${P(0, 0.4, w, h)} L ${P(0.4, 0.4, w, h)} Z`;
    case "mathminus":
      return `M ${P(0, 0.4, w, h)} L ${P(1, 0.4, w, h)} L ${P(1, 0.6, w, h)} L ${P(0, 0.6, w, h)} Z`;
    case "mathmultiply":
      return `M ${P(0.15, 0.15, w, h)} L ${P(0.3, 0.15, w, h)} L ${P(0.5, 0.35, w, h)} L ${P(0.7, 0.15, w, h)} L ${P(0.85, 0.15, w, h)} L ${P(0.65, 0.5, w, h)} L ${P(0.85, 0.85, w, h)} L ${P(0.7, 0.85, w, h)} L ${P(0.5, 0.65, w, h)} L ${P(0.3, 0.85, w, h)} L ${P(0.15, 0.85, w, h)} L ${P(0.35, 0.5, w, h)} Z`;
    case "mathdivide":
      return `M ${P(0, 0.4, w, h)} L ${P(1, 0.4, w, h)} L ${P(1, 0.6, w, h)} L ${P(0, 0.6, w, h)} Z ${P(0.45, 0.1, w, h)} L ${P(0.55, 0.1, w, h)} L ${P(0.55, 0.2, w, h)} L ${P(0.45, 0.2, w, h)} Z ${P(0.45, 0.8, w, h)} L ${P(0.55, 0.8, w, h)} L ${P(0.55, 0.9, w, h)} L ${P(0.45, 0.9, w, h)} Z`;
    case "mathequal":
      return `M ${P(0, 0.3, w, h)} L ${P(1, 0.3, w, h)} L ${P(1, 0.45, w, h)} L ${P(0, 0.45, w, h)} Z ${P(0, 0.55, w, h)} L ${P(1, 0.55, w, h)} L ${P(1, 0.7, w, h)} L ${P(0, 0.7, w, h)} Z`;
    case "mathnotequal":
      return `M ${P(0, 0.3, w, h)} L ${P(1, 0.3, w, h)} L ${P(1, 0.45, w, h)} L ${P(0, 0.45, w, h)} Z ${P(0, 0.55, w, h)} L ${P(1, 0.55, w, h)} L ${P(1, 0.7, w, h)} L ${P(0, 0.7, w, h)} Z ${P(0.7, 0, w, h)} L ${P(0.85, 0, w, h)} L ${P(0.3, 1, w, h)} L ${P(0.15, 1, w, h)} Z`;
    case "moon":
      return `M ${P(0.6, 0, w, h)} C ${P(0.3, 0.1, w, h)} ${P(0.1, 0.35, w, h)} ${P(0.1, 0.6, w, h)} C ${P(0.1, 0.85, w, h)} ${P(0.35, 1, w, h)} ${P(0.65, 1, w, h)} C ${P(0.4, 0.85, w, h)} ${P(0.25, 0.6, w, h)} ${P(0.25, 0.4, w, h)} C ${P(0.25, 0.2, w, h)} ${P(0.4, 0.05, w, h)} ${P(0.6, 0, w, h)} Z`;
    case "heart":
      return `M ${P(0.5, 0.9, w, h)} C ${P(0.1, 0.6, w, h)} ${P(0, 0.35, w, h)} ${P(0.15, 0.12, w, h)} C ${P(0.28, 0, w, h)} ${P(0.45, 0.02, w, h)} ${P(0.5, 0.15, w, h)} C ${P(0.55, 0.02, w, h)} ${P(0.72, 0, w, h)} ${P(0.85, 0.12, w, h)} C ${P(1, 0.35, w, h)} ${P(0.9, 0.6, w, h)} ${P(0.5, 0.9, w, h)} Z`;
    case "smileyface":
      return [
        ellipse(w, h),
        `M ${P(0.35, 0.35, w, h)} L ${P(0.42, 0.35, w, h)} L ${P(0.42, 0.45, w, h)} L ${P(0.35, 0.45, w, h)} Z`,
        `M ${P(0.58, 0.35, w, h)} L ${P(0.65, 0.35, w, h)} L ${P(0.65, 0.45, w, h)} L ${P(0.58, 0.45, w, h)} Z`,
        `M ${P(0.3, 0.6, w, h)} C ${P(0.4, 0.75, w, h)} ${P(0.6, 0.75, w, h)} ${P(0.7, 0.6, w, h)}`,
      ].join(" ");
    case "sun":
      return [
        star(w, h, 8, 0.7),
        `M ${P(0.5, 0.5, w, h)} m ${P(-0.12, 0, w, h)} a ${P(0.12, 0.12, w, h)} 0 1 0 ${P(0.24, 0, w, h)} a ${P(0.12, 0.12, w, h)} 0 1 0 ${P(-0.24, 0, w, h)}`,
      ].join(" ");
    case "tear":
    case "teardrop":
      // OOXML teardrop：圆的右上象限被两条直线取代，尖角在包围盒右上角 (1,0)。
      return `M ${P(0.5, 0, w, h)} L ${P(1, 0, w, h)} L ${P(1, 0.5, w, h)} A ${(0.5 * w).toFixed(2)} ${(0.5 * h).toFixed(2)} 0 1 1 ${P(0.5, 0, w, h)} Z`;
    case "wave":
      return `M ${P(0, 0.5, w, h)} C ${P(0.15, 0.2, w, h)} ${P(0.3, 0.8, w, h)} ${P(0.5, 0.5, w, h)} C ${P(0.7, 0.2, w, h)} ${P(0.85, 0.8, w, h)} ${P(1, 0.5, w, h)} L ${P(1, 0.7, w, h)} C ${P(0.85, 1, w, h)} ${P(0.7, 0.4, w, h)} ${P(0.5, 0.7, w, h)} C ${P(0.3, 1, w, h)} ${P(0.15, 0.4, w, h)} ${P(0, 0.7, w, h)} Z`;
    case "doublewave":
      return `M ${P(0, 0.3, w, h)} C ${P(0.15, 0, w, h)} ${P(0.3, 0.6, w, h)} ${P(0.5, 0.3, w, h)} C ${P(0.7, 0, w, h)} ${P(0.85, 0.6, w, h)} ${P(1, 0.3, w, h)} L ${P(1, 0.5, w, h)} C ${P(0.85, 0.8, w, h)} ${P(0.7, 0.2, w, h)} ${P(0.5, 0.5, w, h)} C ${P(0.3, 0.8, w, h)} ${P(0.15, 0.2, w, h)} ${P(0, 0.5, w, h)} Z ${P(0, 0.7, w, h)} C ${P(0.15, 0.4, w, h)} ${P(0.3, 1, w, h)} ${P(0.5, 0.7, w, h)} C ${P(0.7, 0.4, w, h)} ${P(0.85, 1, w, h)} ${P(1, 0.7, w, h)} L ${P(1, 0.9, w, h)} C ${P(0.85, 1, w, h)} ${P(0.7, 0.6, w, h)} ${P(0.5, 0.9, w, h)} C ${P(0.3, 1, w, h)} ${P(0.15, 0.6, w, h)} ${P(0, 0.9, w, h)} Z`;
    case "donut": {
      const irx = (0.25 * w).toFixed(2);
      const iry = (0.25 * h).toFixed(2);
      return [
        ellipse(w, h),
        `M ${P(0.5, 0.25, w, h)}`,
        `A ${irx} ${iry} 0 0 0 ${P(0.75, 0.5, w, h)}`,
        `A ${irx} ${iry} 0 0 0 ${P(0.5, 0.75, w, h)}`,
        `A ${irx} ${iry} 0 0 0 ${P(0.25, 0.5, w, h)}`,
        `A ${irx} ${iry} 0 0 0 ${P(0.5, 0.25, w, h)}`,
        "Z",
      ].join(" ");
    }
    case "arc":
      return `M ${P(0, 0.8, w, h)} A ${P(0.5, 0.5, w, h)} 0 0 1 ${P(1, 0.8, w, h)}`;
    case "blockarc":
      return `M ${P(0, 0.8, w, h)} A ${P(0.5, 0.5, w, h)} 0 0 1 ${P(1, 0.8, w, h)} L ${P(1, 1, w, h)} L ${P(0, 1, w, h)} Z`;
    case "pie":
      return `M ${P(0.5, 0.5, w, h)} L ${P(0.5, 0, w, h)} A ${P(0.5, 0.5, w, h)} 0 0 1 ${P(1, 0.5, w, h)} Z`;
    case "piewedge":
      return `M ${P(0.5, 0.5, w, h)} L ${P(0.5, 0, w, h)} A ${P(0.5, 0.5, w, h)} 0 0 1 ${P(1, 0.8, w, h)} Z`;
    case "chord":
      return `M ${P(0.8, 0.2, w, h)} A ${P(0.5, 0.5, w, h)} 0 0 1 ${P(0.2, 0.8, w, h)} Z`;
    case "horizontalscroll":
      return `M ${P(0, 0.2, w, h)} A ${P(0.2, 0.2, w, h)} 0 0 1 ${P(0.2, 0, w, h)} L ${P(0.8, 0, w, h)} A ${P(0.2, 0.2, w, h)} 0 0 1 ${P(0.8, 0.2, w, h)} L ${P(0.8, 0.8, w, h)} A ${P(0.2, 0.2, w, h)} 0 0 1 ${P(0.8, 1, w, h)} L ${P(0.2, 1, w, h)} A ${P(0.2, 0.2, w, h)} 0 0 1 ${P(0.2, 0.8, w, h)} Z`;
    case "verticalscroll":
      return `M ${P(0.2, 0, w, h)} A ${P(0.2, 0.2, w, h)} 0 0 0 ${P(0, 0.2, w, h)} L ${P(0, 0.8, w, h)} A ${P(0.2, 0.2, w, h)} 0 0 0 ${P(0.2, 0.8, w, h)} L ${P(0.8, 0.8, w, h)} A ${P(0.2, 0.2, w, h)} 0 0 0 ${P(1, 0.8, w, h)} L ${P(1, 0.2, w, h)} A ${P(0.2, 0.2, w, h)} 0 0 0 ${P(0.8, 0.2, w, h)} Z`;
    case "cornertabs":
      return `M ${P(0, 0, w, h)} L ${P(0.7, 0, w, h)} L ${P(0.7, 0.3, w, h)} L ${P(1, 0.3, w, h)} L ${P(1, 1, w, h)} L ${P(0.3, 1, w, h)} L ${P(0.3, 0.7, w, h)} L ${P(0, 0.7, w, h)} Z`;
    case "squaretabs":
      return `M ${P(0, 0, w, h)} L ${P(0.6, 0, w, h)} L ${P(0.6, 0.4, w, h)} L ${P(1, 0.4, w, h)} L ${P(1, 1, w, h)} L ${P(0.4, 1, w, h)} L ${P(0.4, 0.6, w, h)} L ${P(0, 0.6, w, h)} Z`;
    case "scroll":
      return `M ${P(0.2, 0, w, h)} C ${P(0.1, 0, w, h)} ${P(0, 0.1, w, h)} ${P(0, 0.2, w, h)} L ${P(0, 0.8, w, h)} C ${P(0, 0.9, w, h)} ${P(0.1, 1, w, h)} ${P(0.2, 1, w, h)} L ${P(0.8, 1, w, h)} C ${P(0.9, 1, w, h)} ${P(1, 0.9, w, h)} ${P(1, 0.8, w, h)} L ${P(1, 0.2, w, h)} C ${P(1, 0.1, w, h)} ${P(0.9, 0, w, h)} ${P(0.8, 0, w, h)} Z ${P(0.2, 0, w, h)} C ${P(0.35, 0.15, w, h)} ${P(0.65, 0.15, w, h)} ${P(0.8, 0, w, h)}`;
    case "tape":
      return `M ${P(0, 0.2, w, h)} L ${P(0.1, 0, w, h)} L ${P(0.9, 0, w, h)} L ${P(1, 0.2, w, h)} L ${P(1, 0.8, w, h)} L ${P(0.9, 1, w, h)} L ${P(0.1, 1, w, h)} L ${P(0, 0.8, w, h)} Z ${P(0.1, 0.2, w, h)} L ${P(0.9, 0.2, w, h)} L ${P(0.9, 0.8, w, h)} L ${P(0.1, 0.8, w, h)} Z`;
    case "diagstripe":
      return `M ${P(0, 1, w, h)} L ${P(1, 0, w, h)} L ${P(1, 0.2, w, h)} L ${P(0.2, 1, w, h)} Z`;

    // ── 连接线（描边友好）─────────────────────────────────────
    case "line":
    case "straightconnector1":
      return `M ${P(0, 0, w, h)} L ${P(1, 1, w, h)}`;
    case "bentconnector2":
      return `M ${P(0, 0, w, h)} L ${P(0.5, 0, w, h)} L ${P(0.5, 1, w, h)}`;
    case "bentconnector3":
      return `M ${P(0, 0, w, h)} L ${P(0.5, 0, w, h)} L ${P(0.5, 1, w, h)} L ${P(1, 1, w, h)}`;
    case "bentconnector4":
      return `M ${P(0, 0, w, h)} L ${P(0.35, 0, w, h)} L ${P(0.35, 0.7, w, h)} L ${P(0.65, 0.7, w, h)} L ${P(0.65, 1, w, h)} L ${P(1, 1, w, h)}`;
    case "bentconnector5":
      return `M ${P(0, 0, w, h)} L ${P(0.25, 0, w, h)} L ${P(0.25, 0.5, w, h)} L ${P(0.5, 0.5, w, h)} L ${P(0.5, 1, w, h)} L ${P(0.75, 1, w, h)} L ${P(0.75, 0.5, w, h)} L ${P(1, 0.5, w, h)}`;
    case "curvedconnector2":
      return `M ${P(0, 0, w, h)} C ${P(0.5, 0, w, h)} ${P(0.5, 1, w, h)} ${P(1, 1, w, h)}`;
    case "curvedconnector3":
      return `M ${P(0, 0, w, h)} C ${P(0.5, 0, w, h)} ${P(0.5, 0.5, w, h)} ${P(1, 0.5, w, h)} C ${P(0.5, 0.5, w, h)} ${P(0.5, 1, w, h)} ${P(0, 1, w, h)}`;
    case "curvedconnector4":
      return `M ${P(0, 0, w, h)} C ${P(0.7, 0, w, h)} ${P(0.7, 1, w, h)} ${P(0, 1, w, h)}`;
    case "curvedconnector5":
      return `M ${P(0, 0, w, h)} C ${P(0.6, 0, w, h)} ${P(0.4, 0.5, w, h)} ${P(0.8, 0.5, w, h)} C ${P(0.4, 0.5, w, h)} ${P(0.6, 1, w, h)} ${P(0, 1, w, h)}`;

    default:
      return null;
  }
}
