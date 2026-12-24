/* excalidraw 受控静态场景 → 只读 SVG 的共享渲染（excalidraw-editor 2.4）。
 *
 * 页签只读查看器（`ExcalidrawViewer`）与 Markdown 内嵌白板
 * （`editors/decorations/fileEmbed`）必须画同一份几何：抽到这里，避免两处
 * 各写一套 roughjs 路径而漂移。本模块只读渲染，不加载官方编辑引擎 chunk。
 *
 * 输出是命令式 DOM（`<svg>`），不经 React：CM6 widget 与查看器都能直接挂。
 */
import rough from "roughjs";

export interface ExcalidrawElement {
  id?: string;
  kind: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  strokeColor: string;
  backgroundColor: string;
  text: string | null;
  fontSize: number | null;
  points: [number, number][];
  containerId?: string | null;
  textAlign?: string | null;
  verticalAlign?: string | null;
  strokeWidth?: number | null;
  roughness?: number | null;
  seed?: number | null;
  opacity?: number | null;
  rounded?: boolean;
  strokeStyle?: string | null;
  arrowheadStart?: string | null;
  arrowheadEnd?: string | null;
  fillStyle?: string | null;
  fontFamily?: string | null;
  imageId?: string | null;
  pressures?: number[] | null;
  isDeleted?: boolean;
}

export interface ExcalidrawFile {
  id: string;
  mimeType: string;
  dataURL: string;
}

export interface ExcalidrawDiagnostic {
  kind: string;
  elementId?: string | null;
  detail: string;
}

export interface ExcalidrawScene {
  elements: ExcalidrawElement[];
  files?: ExcalidrawFile[];
  diagnostics?: ExcalidrawDiagnostic[];
}

const SVG_NS = "http://www.w3.org/2000/svg";

function strokeDasharray(
  strokeStyle: string | null | undefined,
): string | undefined {
  if (strokeStyle === "dashed") return "12 8";
  if (strokeStyle === "dotted") return "2 6";
  return undefined;
}

/** Excalidraw 官方 `adjustRoughness`：小尺寸 / 非圆角线性元素降低抖动幅度。 */
function adjustRoughness(el: ExcalidrawElement, roughness: number): number {
  const maxSize = Math.max(el.width, el.height);
  const minSize = Math.min(el.width, el.height);
  const linear = el.kind === "arrow" || el.kind === "line";
  if (
    (minSize >= 20 && maxSize >= 50) ||
    (minSize >= 15 && !!el.rounded && el.kind === "rectangle") ||
    (linear && maxSize >= 50)
  ) {
    return roughness;
  }
  return Math.min(roughness / (maxSize < 10 ? 3 : 2), 2.5);
}

/** 对应 Excalidraw `generateRoughOptions`（continuousPath 用于圆角矩形）。 */
function generateRoughOptions(
  el: ExcalidrawElement,
  strokeWidth: number,
  roughness: number,
  seed: number,
  continuousPath = false,
) {
  const dashed = el.strokeStyle === "dashed";
  const dotted = el.strokeStyle === "dotted";
  return {
    seed,
    strokeLineDash: dashed
      ? [8, 8 + strokeWidth]
      : dotted
        ? [1.5, 6 + strokeWidth]
        : undefined,
    disableMultiStroke: el.strokeStyle !== "solid",
    strokeWidth: el.strokeStyle !== "solid" ? strokeWidth + 0.5 : strokeWidth,
    fillWeight: strokeWidth / 2,
    hachureGap: strokeWidth * 4,
    roughness: adjustRoughness(el, roughness),
    stroke: el.strokeColor || "none",
    preserveVertices: continuousPath || roughness < 2,
  };
}

function isTransparentColor(color: string): boolean {
  const rgbTransparent = color.length === 5 && color.slice(4, 5) === "0";
  const rrggbbTransparent = color.length === 9 && color.slice(7, 9) === "00";
  return rgbTransparent || rrggbbTransparent || color === "transparent";
}

/** 圆角矩形路径（与 Excalidraw `getCornerRadius` 比例一致）。 */
function roundedRectPath(w: number, h: number, r: number): string {
  return `M ${r} 0 L ${w - r} 0 Q ${w} 0, ${w} ${r} L ${w} ${h - r} Q ${w} ${h}, ${w - r} ${h} L ${r} ${h} Q 0 ${h}, 0 ${h - r} L 0 ${r} Q 0 0, ${r} 0`;
}

const ROUGH_GENERATOR = rough.generator();

interface RoughPath {
  d: string;
  stroke: string;
  strokeWidth: number;
  fill?: string;
}

/** 生成元素的手绘路径（局部坐标，调用方负责平移/旋转）。 */
function roughPaths(el: ExcalidrawElement): RoughPath[] {
  const strokeWidth = el.strokeWidth ?? 2;
  const roughness = el.roughness ?? 1;
  const seed = el.seed ?? 1;
  const fill = el.backgroundColor || "transparent";
  const hasFill = !isTransparentColor(fill);
  const base = generateRoughOptions(el, strokeWidth, roughness, seed);

  switch (el.kind) {
    case "rectangle": {
      if (el.rounded) {
        const r = Math.min(el.width, el.height) * 0.125;
        const drawable = ROUGH_GENERATOR.path(
          roundedRectPath(el.width, el.height, r),
          {
            ...base,
            fillStyle: "solid",
            fill: hasFill ? fill : undefined,
          },
        );
        return ROUGH_GENERATOR.toPaths(drawable);
      }
      const drawable = ROUGH_GENERATOR.rectangle(0, 0, el.width, el.height, {
        ...base,
        fillStyle: "solid",
        fill: hasFill ? fill : undefined,
      });
      return ROUGH_GENERATOR.toPaths(drawable);
    }
    case "ellipse": {
      const drawable = ROUGH_GENERATOR.ellipse(
        el.width / 2,
        el.height / 2,
        el.width,
        el.height,
        {
          ...base,
          curveFitting: 1,
          fillStyle: "solid",
          fill: hasFill ? fill : undefined,
        },
      );
      return ROUGH_GENERATOR.toPaths(drawable);
    }
    case "diamond": {
      const points: [number, number][] = [
        [el.width / 2, 0],
        [el.width, el.height / 2],
        [el.width / 2, el.height],
        [0, el.height / 2],
      ];
      const drawable = ROUGH_GENERATOR.polygon(points, {
        ...base,
        fillStyle: "solid",
        fill: hasFill ? fill : undefined,
      });
      return ROUGH_GENERATOR.toPaths(drawable);
    }
    case "arrow":
    case "line":
    case "freedraw": {
      const pts: [number, number][] =
        el.points.length > 0 ? el.points : ([[0, 0]] as [number, number][]);
      const drawable =
        pts.length >= 3 && el.rounded
          ? ROUGH_GENERATOR.curve(pts, base)
          : ROUGH_GENERATOR.linearPath(pts, base);
      return ROUGH_GENERATOR.toPaths(drawable);
    }
    default:
      return [];
  }
}

function appendMarker(
  defs: SVGDefsElement,
  kind: string,
  id: string,
  color: string,
): void {
  const marker = document.createElementNS(SVG_NS, "marker");
  marker.setAttribute("id", id);
  marker.setAttribute("markerWidth", "8");
  marker.setAttribute("markerHeight", "8");
  marker.setAttribute("refX", "6");
  marker.setAttribute("refY", "4");
  marker.setAttribute("orient", "auto");
  marker.setAttribute("markerUnits", "strokeWidth");
  if (kind === "arrow") {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", "M0,0 L8,4 L0,8 z");
    path.setAttribute("fill", color);
    marker.appendChild(path);
  } else if (kind === "triangle") {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", "M0,0.5 L8,4 L0,7.5");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", color);
    path.setAttribute("stroke-width", "1.2");
    marker.appendChild(path);
  } else if (kind === "dot") {
    const circle = document.createElementNS(SVG_NS, "circle");
    circle.setAttribute("cx", "4");
    circle.setAttribute("cy", "4");
    circle.setAttribute("r", "2.6");
    circle.setAttribute("fill", color);
    marker.appendChild(circle);
  } else if (kind === "bar") {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", "M7,0.5 L7,7.5");
    path.setAttribute("stroke", color);
    path.setAttribute("stroke-width", "1.4");
    marker.appendChild(path);
  } else {
    return;
  }
  defs.appendChild(marker);
}

/** 估算字符宽度（px）：CJK 全宽 1em、ASCII 半宽，用于绑定文字折行。 */
function charUnits(ch: string): number {
  const code = ch.codePointAt(0) ?? 0;
  if (code >= 0x2e80) return 1;
  if (ch === " ") return 0.32;
  if (/[A-Z]/.test(ch)) return 0.68;
  if (/[a-z0-9]/.test(ch)) return 0.56;
  return 0.5;
}

function wrapLines(text: string, maxWidth: number, fontSize: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (paragraph === "") {
      lines.push("");
      continue;
    }
    if (!Number.isFinite(maxWidth) || maxWidth <= 0) {
      lines.push(paragraph);
      continue;
    }
    let current = "";
    let width = 0;
    for (const ch of paragraph) {
      const chWidth = charUnits(ch) * fontSize;
      if (current && width + chWidth > maxWidth) {
        lines.push(current);
        current = "";
        width = 0;
      }
      current += ch;
      width += chWidth;
    }
    if (current || lines.length === 0) lines.push(current);
  }
  return lines.length > 0 ? lines : [""];
}

interface TextLayout {
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  lines: string[];
  lineHeight: number;
  fontSize: number;
  boxWidth: number;
}

function layoutText(
  el: ExcalidrawElement,
  container: ExcalidrawElement | undefined,
): TextLayout {
  const raw = el.text ?? "";
  const fontSize = el.fontSize ?? 20;
  const lineHeight = fontSize * 1.25;
  const align = el.textAlign ?? (container ? "center" : "left");

  if (container) {
    const innerWidth = Math.max(8, container.width - 8);
    const lines = wrapLines(raw, innerWidth, fontSize);
    const blockHeight = lines.length * lineHeight;
    const vertical = el.verticalAlign ?? "middle";
    const top =
      vertical === "top"
        ? container.y + 4
        : vertical === "bottom"
          ? container.y + container.height - blockHeight - 4
          : container.y + (container.height - blockHeight) / 2;
    const x =
      align === "left"
        ? container.x + 4
        : align === "right"
          ? container.x + container.width - 4
          : container.x + container.width / 2;
    return {
      x,
      y: top + lineHeight / 2,
      anchor: align === "left" ? "start" : align === "right" ? "end" : "middle",
      lines,
      lineHeight,
      fontSize,
      boxWidth: container.width,
    };
  }

  const boxWidth = el.width > 0 ? el.width : Number.POSITIVE_INFINITY;
  const lines = wrapLines(raw, boxWidth, fontSize);
  const measured =
    Number.isFinite(boxWidth) && boxWidth > 0
      ? boxWidth
      : Math.max(
          1,
          ...lines.map((line) =>
            Array.from(line).reduce(
              (sum, ch) => sum + charUnits(ch) * fontSize,
              0,
            ),
          ),
        );
  const x =
    align === "center"
      ? el.x + measured / 2
      : align === "right"
        ? el.x + measured
        : el.x;
  return {
    x,
    y: el.y + lineHeight / 2,
    anchor: align === "center" ? "middle" : align === "right" ? "end" : "start",
    lines,
    lineHeight,
    fontSize,
    boxWidth: measured,
  };
}

function appendTextNode(
  svg: SVGSVGElement,
  el: ExcalidrawElement,
  container: ExcalidrawElement | undefined,
): void {
  const layout = layoutText(el, container);
  const text = document.createElementNS(SVG_NS, "text");
  text.setAttribute("data-kind", "text");
  text.setAttribute("x", String(layout.x));
  text.setAttribute("y", String(layout.y));
  text.setAttribute("fill", el.strokeColor || "currentColor");
  text.setAttribute("font-size", String(layout.fontSize));
  text.setAttribute("text-anchor", layout.anchor);
  text.setAttribute("dominant-baseline", "central");
  if (el.opacity != null) text.setAttribute("opacity", String(el.opacity));
  text.style.whiteSpace = "pre";
  layout.lines.forEach((line, index) => {
    const tspan = document.createElementNS(SVG_NS, "tspan");
    tspan.setAttribute("x", String(layout.x));
    tspan.setAttribute("dy", index === 0 ? "0" : String(layout.lineHeight));
    tspan.textContent = line;
    text.appendChild(tspan);
  });
  svg.appendChild(text);
}

function appendElementNode(
  svg: SVGSVGElement,
  el: ExcalidrawElement,
  container: ExcalidrawElement | undefined,
  markerIdPrefix: string,
  fileById: Map<string, ExcalidrawFile>,
): void {
  const stroke = el.strokeColor || "none";
  const strokeWidth = el.strokeWidth ?? 2;
  const center = { cx: el.x + el.width / 2, cy: el.y + el.height / 2 };
  const rotate =
    el.angle !== 0
      ? `rotate(${el.angle} ${center.cx} ${center.cy})`
      : undefined;
  const localTransform = `translate(${el.x} ${el.y})`;

  if (el.kind === "text") {
    appendTextNode(svg, el, container);
    return;
  }

  if (
    el.kind === "rectangle" ||
    el.kind === "ellipse" ||
    el.kind === "diamond"
  ) {
    const group = document.createElementNS(SVG_NS, "g");
    group.setAttribute("data-kind", el.kind);
    if (el.opacity != null) group.setAttribute("opacity", String(el.opacity));
    if (rotate) group.setAttribute("transform", rotate);
    for (const p of roughPaths(el)) {
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", p.d);
      path.setAttribute("stroke", p.stroke);
      path.setAttribute("stroke-width", String(p.strokeWidth));
      path.setAttribute("fill", p.fill ?? "none");
      path.setAttribute("transform", localTransform);
      group.appendChild(path);
    }
    svg.appendChild(group);
    return;
  }

  if (el.kind === "image") {
    const file = el.imageId ? fileById.get(el.imageId) : undefined;
    if (!file) {
      const rect = document.createElementNS(SVG_NS, "rect");
      rect.setAttribute("x", String(el.x));
      rect.setAttribute("y", String(el.y));
      rect.setAttribute("width", String(el.width));
      rect.setAttribute("height", String(el.height));
      rect.setAttribute("fill", "none");
      rect.setAttribute("stroke", stroke);
      rect.setAttribute("stroke-width", String(strokeWidth));
      rect.setAttribute("stroke-dasharray", "4 4");
      if (el.opacity != null) rect.setAttribute("opacity", String(el.opacity));
      rect.setAttribute("data-kind", el.kind);
      rect.setAttribute("data-image-missing", "true");
      if (rotate) rect.setAttribute("transform", rotate);
      svg.appendChild(rect);
      return;
    }
    const image = document.createElementNS(SVG_NS, "image");
    image.setAttribute("href", file.dataURL);
    image.setAttribute("x", String(el.x));
    image.setAttribute("y", String(el.y));
    image.setAttribute("width", String(el.width));
    image.setAttribute("height", String(el.height));
    image.setAttribute("preserveAspectRatio", "none");
    if (el.opacity != null) image.setAttribute("opacity", String(el.opacity));
    image.setAttribute("data-kind", el.kind);
    if (rotate) image.setAttribute("transform", rotate);
    svg.appendChild(image);
    return;
  }

  if (el.kind === "arrow" || el.kind === "line" || el.kind === "freedraw") {
    const isFreedraw = el.kind === "freedraw";
    const startHead = isFreedraw ? undefined : el.arrowheadStart;
    const endHead = isFreedraw
      ? undefined
      : el.arrowheadEnd === undefined
        ? "arrow"
        : el.arrowheadEnd;
    let defs: SVGDefsElement | null = null;
    let markerStart: string | undefined;
    let markerEnd: string | undefined;
    if (startHead || endHead) {
      defs = document.createElementNS(SVG_NS, "defs");
      if (startHead) {
        const id = `${markerIdPrefix}-start`;
        appendMarker(defs, startHead, id, stroke);
        markerStart = `url(#${id})`;
      }
      if (endHead) {
        const id = `${markerIdPrefix}-end`;
        appendMarker(defs, endHead, id, stroke);
        markerEnd = `url(#${id})`;
      }
      svg.appendChild(defs);
    }
    const dash = strokeDasharray(el.strokeStyle);
    const group = document.createElementNS(SVG_NS, "g");
    group.setAttribute("data-kind", el.kind);
    if (el.opacity != null) group.setAttribute("opacity", String(el.opacity));
    if (rotate) group.setAttribute("transform", rotate);
    const paths = roughPaths(el);
    paths.forEach((p, i) => {
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", p.d);
      path.setAttribute("stroke", p.stroke);
      path.setAttribute("stroke-width", String(p.strokeWidth));
      path.setAttribute("fill", p.fill ?? "none");
      if (dash) path.setAttribute("stroke-dasharray", dash);
      if (i === paths.length - 1) {
        if (markerStart) path.setAttribute("marker-start", markerStart);
        if (markerEnd) path.setAttribute("marker-end", markerEnd);
      }
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      path.setAttribute("transform", localTransform);
      if (el.kind === "freedraw" && el.pressures) {
        path.setAttribute("data-pressures-unrendered", "true");
      }
      group.appendChild(path);
    });
    svg.appendChild(group);
  }
}

export function sceneBounds(elements: ExcalidrawElement[]) {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const el of elements) {
    const xs = [el.x, el.x + el.width];
    const ys = [el.y, el.y + el.height];
    for (const [dx, dy] of el.points) {
      xs.push(el.x + dx);
      ys.push(el.y + dy);
    }
    minX = Math.min(minX, ...xs);
    minY = Math.min(minY, ...ys);
    maxX = Math.max(maxX, ...xs);
    maxY = Math.max(maxY, ...ys);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 100, height: 100 };
  const pad = 16;
  return {
    x: minX - pad,
    y: minY - pad,
    width: Math.max(1, maxX - minX + pad * 2),
    height: Math.max(1, maxY - minY + pad * 2),
  };
}

/** 诊断 kind → 占位卡类型名（未知 token 原样显示）。 */
export function diagnosticLabel(kind: string): string {
  switch (kind) {
    case "unsupported-fill":
      return "填充纹理";
    case "unsupported-font":
      return "字体";
    case "unsupported-pressures":
      return "压感笔迹";
    case "unsupported-frame":
      return "画框";
    case "unknown-element":
      return "未知元素";
    case "file-invalid":
      return "嵌入文件";
    case "file-too-large":
      return "嵌入文件";
    default:
      return kind;
  }
}

interface PlaceholderRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function placeholderRects(
  diagnostics: ExcalidrawDiagnostic[],
  elements: ExcalidrawElement[],
): { label: string; rect: PlaceholderRect }[] {
  if (diagnostics.length === 0) return [];
  const byId = new Map<string, ExcalidrawElement>();
  elements.forEach((el) => {
    if (el.id) byId.set(el.id, el);
  });
  const out: { label: string; rect: PlaceholderRect }[] = [];
  for (const diag of diagnostics) {
    const id = diag.elementId;
    if (!id) continue;
    const el = byId.get(id);
    if (!el) continue;
    out.push({
      label: diagnosticLabel(diag.kind),
      rect: { x: el.x, y: el.y, w: el.width, h: el.height },
    });
  }
  return out;
}

export interface ExcalidrawStaticSvgProps {
  scene: ExcalidrawScene;
  /** marker id 前缀（多实例共存时避免冲突）。 */
  markerScope: string;
  testId?: string;
  className?: string;
  ariaLabel?: string;
}

/** 受控静态场景 → 只读 SVG（无缩放 / 无交互，供内嵌与查看器共用）。 */
export function renderExcalidrawStaticSvg({
  scene,
  markerScope,
  testId,
  className,
  ariaLabel,
}: ExcalidrawStaticSvgProps): SVGSVGElement {
  const elements = scene.elements.filter((el) => !el.isDeleted);
  const fileById = new Map<string, ExcalidrawFile>();
  (scene.files ?? []).forEach((f) => fileById.set(f.id, f));
  const containerById = new Map<string, ExcalidrawElement>();
  elements.forEach((el) => {
    if (el.kind !== "text" && el.id) containerById.set(el.id, el);
  });
  const bounds = sceneBounds(elements);
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", className ?? "excalidraw-svg");
  if (testId) svg.setAttribute("data-testid", testId);
  svg.setAttribute(
    "viewBox",
    `${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`,
  );
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", ariaLabel ?? "Excalidraw 静态画布");
  elements.forEach((el, i) => {
    appendElementNode(
      svg,
      el,
      el.containerId ? containerById.get(el.containerId) : undefined,
      `${markerScope}-${i}`,
      fileById,
    );
  });
  for (const ph of placeholderRects(scene.diagnostics ?? [], elements)) {
    const fo = document.createElementNS(SVG_NS, "foreignObject");
    fo.setAttribute("x", String(ph.rect.x));
    fo.setAttribute("y", String(ph.rect.y));
    fo.setAttribute("width", String(Math.max(ph.rect.w, 1)));
    fo.setAttribute("height", String(Math.max(ph.rect.h, 1)));
    fo.setAttribute("data-testid", "excalidraw-placeholder-card");
    fo.setAttribute("data-diagnostic-kind", ph.label);
    const card = document.createElement("div");
    card.className = "excalidraw-placeholder-card";
    const text = document.createElement("span");
    text.className = "excalidraw-placeholder-text";
    text.textContent = `${ph.label} · 暂不支持`;
    card.appendChild(text);
    fo.appendChild(card);
    svg.appendChild(fo);
  }
  return svg;
}
