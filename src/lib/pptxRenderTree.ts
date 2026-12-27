/**
 * PPTX 纯数据 RenderTree 层（format-fidelity-b / 1.3，#2983）。
 *
 * 在既有 `PptxSlide` EMU 模型（`PptxViewer.tsx` 导出的受控接口）之上，把
 * 坐标归一化与文本排版抽成**无 DOM / 无 canvas / 无 react** 依赖的纯函数层，
 * 供 2.2–2.4 的 `PptxViewer.tsx` 渲染票消费（本票不接线）。
 *
 * 文本排版纯函数（字宽 / 断行 / 行距 / autofit）在 `pptxTextLayout.ts`，
 * 本文件再导出以保持单一入口。单位：EMU，1 pt = 12700 EMU。
 */

import type {
  PptxShape,
  PptxSlide,
  PptxTable,
} from "../components/Content/PptxViewer";
import { layoutParagraphs, measureParagraphsHeightEmu } from "./pptxTextLayout";

export {
  charEmWidth,
  estimateTextEmu,
  layoutParagraphs,
  lineHeightFactor,
  measureParagraphsHeightEmu,
  normAutofit,
  wrapRunsToLines,
  EMU_PER_PT,
  MIN_FONT_SCALE_PCT,
} from "./pptxTextLayout";

/** 未声明幻灯片尺寸时的 16:9 兜底（EMU）。 */
export const FALLBACK_WIDTH_EMU = 12_192_000;
export const FALLBACK_HEIGHT_EMU = 6_858_000;

/** 归一化填充：solid 或 ≥2 stop 线性渐变（与 Rust PptxFill 对齐）。 */
export type PptxFill =
  | { type: "solid"; color: string }
  | { type: "linearGradient"; stops: { pos: number; color: string }[]; angle?: number | null }
  | { type: "none" };

export interface PptxRenderRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PptxRenderStyle {
  fill?: PptxFill;
  stroke?: string;
  strokeWidthEmu?: number;
  shadow?: PptxShape["shadow"];
  rotationDeg?: number;
  flipH?: boolean;
  flipV?: boolean;
}

export interface PptxRenderRun {
  text: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  sizePt?: number;
}

export interface PptxRenderLine {
  runs: PptxRenderRun[];
  align: "left" | "center" | "right" | "justify";
  bullet?: string;
  /** 段落左缩进（EMU）；与 marginLeft / indent 一起决定首行位置。 */
  marginLeft?: number;
  indent?: number;
  /** 段落制表位（EMU）；run 文本里的 \t 按这些位展开。 */
  tabs?: number[];
  spaceBefore?: number;
  spaceAfter?: number;
  /** 行距倍率（>1）或固定 pt（lineSpacingPt）。 */
  lineSpacing?: number;
  lineSpacingPt?: number;
}

export interface PptxTextLayout {
  lines: PptxRenderLine[];
  anchor: "top" | "middle" | "bottom";
  fontScalePct: number;
  lnSpcReductionPct: number;
  /** 收缩到下限仍装不下（或 wrap=none）时为 true。 */
  overflow: boolean;
}

export interface PptxRenderNode {
  kind: "shape" | "image" | "table" | "placeholder";
  shapeId?: string;
  rect: PptxRenderRect;
  style: PptxRenderStyle;
  text?: PptxTextLayout;
  diagnostics?: { kind: string; detail: string }[];
}

export interface PptxRenderTree {
  widthEmu: number;
  heightEmu: number;
  nodes: PptxRenderNode[];
}

export interface LayoutOpts {
  /** 是否二分收缩字号以装下文本框；默认 true。 */
  autofit?: boolean;
  /** 收缩下限（百分比）；默认 MIN_FONT_SCALE_PCT。 */
  minFontScalePct?: number;
  /** 显式字号缩放（百分比）：设置后跳过二分，字号严格等于 pt × scale/100。 */
  fontScalePct?: number;
  /** 文本框内边距 [top, right, bottom, left]（EMU）。 */
  padding?: [number, number, number, number];
  /** 垂直锚点；默认 top。 */
  anchor?: PptxTextLayout["anchor"];
}

function normAnchor(raw: string | null | undefined): PptxTextLayout["anchor"] {
  if (raw === "middle" || raw === "bottom") return raw;
  return "top";
}

function fillOf(shape: PptxShape): PptxFill {
  const raw = shape.fill;
  if (!raw) return { type: "none" };
  if (raw.type === "solid") return { type: "solid", color: raw.color };
  if (raw.type === "linearGradient") {
    return {
      type: "linearGradient",
      stops: raw.stops.map((s) => ({ pos: s.pos, color: s.color })),
      angle: raw.angle ?? undefined,
    };
  }
  return { type: "none" };
}

function nodeKindOf(shape: PptxShape): PptxRenderNode["kind"] {
  if (shape.kind === "image") return "image";
  if (shape.kind === "table") return "table";
  if (shape.kind === "line") return "placeholder";
  return "shape";
}

/** 表格单元格文本排版（每格一段，行结构供渲染层展开）。 */
function layoutTableText(
  table: PptxTable,
  boxW: number,
  boxH: number,
): PptxTextLayout {
  const lines: PptxRenderLine[] = [];
  const colCount = Math.max(table.colWidths.length, 1);
  const cellW = boxW / colCount;
  for (const row of table.rows) {
    for (const cell of row.cells) {
      if (cell.hidden) continue;
      lines.push(...layoutParagraphs(cell.paragraphs, cellW, boxH).lines);
    }
  }
  return {
    lines,
    anchor: "top",
    fontScalePct: 100,
    lnSpcReductionPct: 0,
    overflow: false,
  };
}

/** 单形状 → 渲染节点（含文本排版）。 */
export function buildRenderNode(shape: PptxShape): PptxRenderNode {
  const kind = nodeKindOf(shape);
  const pad = shape.padding ?? [45720, 91440, 45720, 91440];
  const boxW = Math.max(shape.w - pad[1] - pad[3], 1);
  const boxH = Math.max(shape.h - pad[0] - pad[2], 0);
  const hasText =
    kind === "shape" && (shape.paragraphs?.length ?? 0) > 0 && !shape.noWrap;
  const node: PptxRenderNode = {
    kind,
    shapeId: shape.shapeId != null ? String(shape.shapeId) : undefined,
    rect: { x: shape.x, y: shape.y, w: shape.w, h: shape.h },
    style: {
      fill: fillOf(shape),
      stroke: shape.stroke ?? undefined,
      strokeWidthEmu: shape.strokeWidth ?? undefined,
      shadow: shape.shadow ?? undefined,
      rotationDeg: shape.rotation ?? undefined,
      flipH: shape.flipH ?? undefined,
      flipV: shape.flipV ?? undefined,
    },
  };
  if (hasText) {
    const opts: LayoutOpts = { anchor: normAnchor(shape.anchor) };
    // normAutofit（norm）→ 二分收缩文字以装下形状框。
    // spAutoFit（sp）→ OOXML「按形状调整」：文字保持原字号，形状自行增高容纳，
    // 前端不缩文字（溢出按自然换行渲染，与 WPS 一致）；显式 fontScale 只对 norm 生效。
    // 无 autofit 字段 / noAutofit（none）→ 不收缩。
    const autofitKind = shape.autofit;
    if (autofitKind === "norm") {
      opts.autofit = true;
      if (typeof shape.fontScale === "number" && shape.fontScale > 0) {
        opts.fontScalePct = shape.fontScale;
      }
    } else {
      opts.autofit = false;
    }
    node.text = layoutParagraphs(shape.paragraphs ?? [], boxW, boxH, opts);
    if (
      typeof shape.fontScale === "number" &&
      shape.fontScale > 0 &&
      typeof shape.lnSpcReduction === "number"
    ) {
      node.text = { ...node.text, lnSpcReductionPct: shape.lnSpcReduction };
    }
    // spAutoFit（OOXML「按形状调整」）：文字保持原字号，形状向下增高以容纳文本
    // （顶部固定，与 PowerPoint / WPS 一致）。所需高度按渲染同口径测算；仅当
    // 文本确实超出原框时才长高，避免无谓改变形状几何。
    if (autofitKind === "sp") {
      const needBoxH = measureParagraphsHeightEmu(shape.paragraphs ?? [], boxW);
      if (needBoxH > boxH + 1) {
        node.rect = { ...node.rect, h: shape.h + (needBoxH - boxH) };
      }
    }
  } else if (kind === "table" && shape.table) {
    node.text = layoutTableText(shape.table, boxW, boxH);
  }
  return node;
}

/** 幻灯片 → 归一化渲染树。 */
export function buildPptxRenderTree(slide: PptxSlide): PptxRenderTree {
  const widthEmu =
    slide.width && slide.width > 0 ? slide.width : FALLBACK_WIDTH_EMU;
  const heightEmu =
    slide.height && slide.height > 0 ? slide.height : FALLBACK_HEIGHT_EMU;
  const nodes = (slide.shapes ?? []).map(buildRenderNode);
  return { widthEmu, heightEmu, nodes };
}
