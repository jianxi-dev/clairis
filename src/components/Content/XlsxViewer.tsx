import { invoke } from "@tauri-apps/api/core";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";
import {
  colorToCss,
  formatXlsxCell,
  type XlsxNumberFormat,
} from "../../lib/xlsxFormat";
import { ViewerZoomBar, useViewerZoom } from "./ViewerZoom";

/**
 * xlsx 只读查看（format-fidelity-a §3.2 / design D4）。
 *
 * 后端 `read_xlsx_model` 把 `xl/workbook.xml` + `sharedStrings.xml` +
 * `worksheets/sheetN.xml` + `styles.xml` 解析为受控表格模型（sheet → 行 → 单元格，
 * 含列宽 / 行高 / 合并 / 冻结 / 样式 / 数字格式），本组件渲染为虚拟网格：
 * - 不进 CM6、不经 Markdown 中间表示、不注入任意 HTML（零执行）；
 * - 无 contenteditable、无编辑 / 保存入口；
 * - 虚拟滚动：只渲染可视行区间 + 缓冲，滚动只重算区间、释放旧区间（DOM 有界）；
 * - 列宽 / 行高按原文件渲染（宽表横向滚动不挤压）；行高 OOXML 为 pt，渲染前转 px；
 * - 单元格按 `reference` 的列号落位（稀疏行不左移）；
 * - 合并单元格按 merge range 渲染（grid 跨列；跨行按合并区行高总和铺高，被合并格不渲染）；
 * - 冻结窗格在视口常驻（sticky）；隐藏行列不渲染；
 * - 数字格式按格式串显示（千分位 / 百分比 / 货币 / 日期时间）；
 *   单元格文本裁剪在自身盒内（wrap 长文本不溢出到邻行）。
 * - 契约上限（单块 ~256 行 / 单次区间单元格 ~100k / 区间等待 ~750ms）超限或不安全
 *   fail-closed 整体失败 + 聚合告警，不静默降级成纯文本。
 */

// ── 受控模型类型（与 Rust serde camelCase 逐字段对齐，见 xlsx_viewer.rs / xlsx_styles.rs）──

/** 单元格类型标记（`XlsxCellKind` 的 camelCase 变体名）。 */
export type XlsxCellKind = "text" | "number" | "bool" | "empty";

/** 颜色（`XlsxColor` 的 internally-tagged 序列化：`{ type: "rgb" | "indexed" | "theme" }`）。 */
export interface XlsxColor {
  type: "rgb" | "indexed" | "theme";
  rgb?: string;
  indexed?: number;
  theme?: number;
  tint?: number;
}

/** 字体（`XlsxFont` camelCase）。 */
export interface XlsxFont {
  name: string;
  size?: number | null;
  bold: boolean;
  italic: boolean;
  color?: XlsxColor | null;
}

/** 填充（`XlsxFill` camelCase；pattern 为 camelCase 变体名或 `{ value }`）。 */
export interface XlsxFill {
  pattern: string | { value: string };
  fgColor?: XlsxColor | null;
  bgColor?: XlsxColor | null;
}

/** 单条边框（`XlsxBorderEdge` camelCase）。 */
export interface XlsxBorderEdge {
  style: string;
  color?: XlsxColor | null;
}

/** 边框（`XlsxBorder` camelCase）。 */
export interface XlsxBorder {
  left: XlsxBorderEdge;
  right: XlsxBorderEdge;
  top: XlsxBorderEdge;
  bottom: XlsxBorderEdge;
  diagonal: XlsxBorderEdge;
}

/** 对齐（`XlsxAlignment` camelCase）。 */
export interface XlsxAlignment {
  horizontal?: string | null;
  vertical?: string | null;
  wrapText: boolean;
  textRotation?: number | null;
}

/** 单元格样式（`XlsxCellStyle` camelCase）。 */
export interface XlsxCellStyle {
  font?: XlsxFont | null;
  fill?: XlsxFill | null;
  border?: XlsxBorder | null;
  alignment?: XlsxAlignment | null;
  numberFormat?: XlsxNumberFormat | null;
}

/** 受控单元格（`XlsxCell` camelCase）。 */
export interface XlsxCell {
  reference: string;
  value: string;
  /** 缺省 `text`（Rust 不下发缺省类型）；旧模型 / mock 可能带显式值。 */
  kind?: XlsxCellKind;
  styleId?: number | null;
  style?: XlsxCellStyle | null;
  formula?: string | null;
  dateValue?: string | null;
}

/** 受控行（`XlsxRow` camelCase）。 */
export interface XlsxRow {
  cells: XlsxCell[];
  rowIndex?: number | null;
  height?: number | null;
  hidden: boolean;
}

/** 列布局（`XlsxColumn` camelCase）。 */
export interface XlsxColumn {
  min: number;
  max: number;
  width?: number | null;
  hidden: boolean;
}

/** 合并 range（`XlsxMerge` camelCase）。 */
export interface XlsxMerge {
  range: string;
}

/** 行布局（`XlsxRowLayout` camelCase）。 */
export interface XlsxRowLayout {
  row: number;
  height?: number | null;
  hidden: boolean;
}

/** 冻结窗格（`XlsxFreeze` camelCase）。 */
export interface XlsxFreeze {
  xSplit?: number | null;
  ySplit?: number | null;
  topLeftCell?: string | null;
}

/** 受控工作表（`XlsxSheet` camelCase）。 */
export interface XlsxSheet {
  name: string;
  rows: XlsxRow[];
  cols?: XlsxColumn[];
  rowHeights?: XlsxRowLayout[];
  merges?: XlsxMerge[];
  freeze?: XlsxFreeze | null;
}

/**
 * 样式表 + 工作表（`XlsxModel` camelCase）。
 *
 * 后端把重复样式去重为 `styles`，单元格只带 `styleId`；前端建
 * `Map<styleId, style>` 查表，渲染结果与内联样式等价。
 */
export interface XlsxModel {
  styles: XlsxCellStyle[];
  sheets: XlsxSheet[];
}

// ── 契约上限与换算常数（§16.2 / design D3）─────────────────

/** 单块最大行数（分块供数粒度）。 */
const CHUNK_ROWS = 256;
/** 单次区间单元格上限：超限整体失败。 */
const MAX_RANGE_CELLS = 100_000;
/** 区间等待上限（ms）：超时整体失败。 */
const RANGE_TIMEOUT_MS = 750;
/** 可视区上下各渲染的缓冲行数。 */
const BUFFER_ROWS = 8;
/** 列宽换算：Excel 字符宽 → px 的经验系数（Calibri 11 基准）。 */
const CHAR_WIDTH_PX = 7;
/** 默认列宽（Excel 默认 8.43 字符）。 */
const DEFAULT_COL_CHARS = 8.43;
/** 默认行高（px）。 */
const DEFAULT_ROW_HEIGHT_PX = 20;
/** 空表（无单元格、无合并区）回落到的默认列数。 */
const DEFAULT_EMPTY_COLS = 20;
/** OOXML 行高单位为 pt，CSS 用 px（96dpi：1pt = 96/72 px = 4/3 px）。 */
const PT_TO_PX = 4 / 3;
/** 单元格无显式字号时的测量基准（px）。 */
const DEFAULT_FONT_PX = 16;
/** 自动行高只对中等规模表格启用（超大表保留文件行高，避免逐格测量拖慢打开）。 */
const AUTO_HEIGHT_CELL_LIMIT = 20_000;
/** 文件行高超过内容所需 3 倍时按内容收敛，去掉源文件遗留的大段空白。 */
const TALL_ROW_SHRINK_FACTOR = 3;
/** 源文件未声明换行（wrapText=false）的单元格最多自动折 3 行；更长的保持单行裁切。 */
const MAX_AUTO_WRAP_LINES = 3;
/** 空单元格占位符（全角空格，避免空单元格塌成一条线）。 */
const EMPTY_CELL = "　";

interface XlsxViewerProps {
  /** xlsx 绝对路径；为空时显示占位。 */
  filePath: string | null;
  /** 页签级会话键：切换文件回来仍保持缩放，关页签/重启重置。 */
  sessionKey?: string | null;
}

/** 聚合告警条：整体失败时给出可读原因（不静默降级成纯文本）。 */
interface FailureState {
  title: string;
  detail?: string;
}

/** 解析 `A1` 引用为 0 起列号 / 行号。 */
function parseCellRef(ref: string): { col: number; row: number } | null {
  const m = /^([A-Z]+)(\d+)$/i.exec(ref.trim());
  if (!m) return null;
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(m[2]) - 1 };
}

/** 解析合并 range（如 `A25:B25`）为 0 起列行区间。 */
function parseMergeRange(range: string): {
  startCol: number;
  endCol: number;
  startRow: number;
  endRow: number;
} | null {
  const parts = range.split(":");
  if (parts.length !== 2) return null;
  const a = parseCellRef(parts[0]);
  const b = parseCellRef(parts[1]);
  if (!a || !b) return null;
  return {
    startCol: Math.min(a.col, b.col),
    endCol: Math.max(a.col, b.col),
    startRow: Math.min(a.row, b.row),
    endRow: Math.max(a.row, b.row),
  };
}

/** 边框边线样式 → CSS border-width + style。 */
function borderEdgeCss(
  edge: XlsxBorderEdge,
): { width: string; style: string } | null {
  const style = edge.style?.toLowerCase() ?? "";
  if (!style || style === "none") return null;
  const width =
    style === "thick"
      ? "0.1875rem"
      : style === "medium"
        ? "0.125rem"
        : style === "double"
          ? "0.1875rem"
          : "0.0625rem";
  return { width, style: style === "double" ? "double" : "solid" };
}

/** 单元格 → inline style（字体 / 填充 / 边框 / 对齐按 style 映射）。 */
function cellInlineStyle(
  cell: XlsxCell,
  styleTable: XlsxCellStyle[],
): React.CSSProperties {
  const style = cell.style ?? resolveCellStyle(cell, styleTable);
  if (!style) return {};
  const css: React.CSSProperties = {};

  const fill = style.fill;
  let fillBg: string | null = null;
  if (fill) {
    const pattern =
      typeof fill.pattern === "string" ? fill.pattern : fill.pattern.value;
    if (pattern === "solid") fillBg = colorToCss(fill.fgColor);
  }

  const font = style.font;
  if (font) {
    if (font.name) {
      css.fontFamily = `"${font.name.replace(/"/g, "")}", -apple-system, "PingFang SC", sans-serif`;
    }
    if (font.size != null) css.fontSize = `${font.size}pt`;
    if (font.bold) css.fontWeight = 700;
    if (font.italic) css.fontStyle = "italic";
    const fc = colorToCss(font.color);
    if (fc) {
      const defaultDark =
        (font.color?.type === "theme" && font.color.theme === 1) ||
        (font.color?.type === "indexed" && font.color.indexed === 8) ||
        (font.color?.type === "rgb" &&
          /^(?:[0-9A-Fa-f]{2})?000000$/.test(font.color.rgb ?? ""));
      css.color = defaultDark && !fillBg ? "var(--viewer-ink)" : fc;
    }
  }

  if (fillBg) css.backgroundColor = fillBg;

  const border = style.border;
  if (border) {
    const sides: Array<["left" | "right" | "top" | "bottom", XlsxBorderEdge]> =
      [
        ["left", border.left],
        ["right", border.right],
        ["top", border.top],
        ["bottom", border.bottom],
      ];
    for (const [side, edge] of sides) {
      const b = borderEdgeCss(edge);
      if (!b) continue;
      const color = colorToCss(edge.color) ?? "var(--viewer-line)";
      const prop = `border${side[0].toUpperCase()}${side.slice(1)}` as
        "borderLeft" | "borderRight" | "borderTop" | "borderBottom";
      css[prop] = `${b.width} ${b.style} ${color}`;
    }
  }

  const align = style.alignment;
  if (align) {
    const h = align.horizontal?.toLowerCase();
    if (h === "left" || h === "center" || h === "right" || h === "justify") {
      css.textAlign = h;
    } else if (cellKind(cell) === "number") {
      css.textAlign = "right";
    }
    const v = align.vertical?.toLowerCase();
    if (v === "top" || v === "center" || v === "bottom") {
      // `.xlsx-cell` 是纵向 flex 容器；align-items 控制文本在行高内的垂直位置。
      css.alignItems =
        v === "top" ? "flex-start" : v === "bottom" ? "flex-end" : "center";
    }
    if (align.wrapText) css.whiteSpace = "pre-wrap";
    const rot = align.textRotation ?? 0;
    if (rot === 90) {
      css.writingMode = "vertical-rl";
      css.textOrientation = "mixed";
    }
  } else if (cellKind(cell) === "number") {
    css.textAlign = "right";
  }

  return css;
}

/**
 * 单元格样式：优先用内联 `style`（旧模型 / mock），否则按 `styleId` 查表。
 * 查不到返回 `null`（前端按无样式渲染，不崩溃）。
 */
/** 单元格类型：缺省按 text（Rust 序列化省略缺省 kind）。 */
function cellKind(cell: XlsxCell): XlsxCellKind {
  return cell.kind ?? "text";
}

function resolveCellStyle(
  cell: XlsxCell,
  styleTable: XlsxCellStyle[],
): XlsxCellStyle | null {
  if (cell.style) return cell.style;
  const id = cell.styleId;
  if (id == null || id < 0 || id >= styleTable.length) return null;
  return styleTable[id] ?? null;
}

/** 单元格显示值（数字格式 / 日期换算）；空串按全角空格占位。 */
function displayValue(cell: XlsxCell, styleTable: XlsxCellStyle[]): string {
  const text = formatXlsxCell({
    value: cell.value,
    format: resolveCellStyle(cell, styleTable)?.numberFormat ?? null,
    dateValue: cell.dateValue ?? null,
  });
  return text === "" ? EMPTY_CELL : text;
}

/** 可见行（隐藏行不渲染）+ 文件行高 + 按列号索引的单元格。 */
interface GridRow {
  /** 在可见行序列中的序号（key / 冻结判定用）。 */
  seq: number;
  /** 0 起原始工作表行号（合并区 / 冻结 / 定位用）。 */
  sheetRow: number;
  /** 文件声明的行高（px，pt 已换算）。 */
  fileHeight: number;
  /** 列号（0 起）→ 单元格；按 `reference` 解析，稀疏行不左移。 */
  cellsByCol: Map<number, XlsxCell>;
}

/** 把一行的单元格按 `reference` 列号建索引。 */
function indexCellsByColumn(cells: XlsxCell[]): Map<number, XlsxCell> {
  const map = new Map<number, XlsxCell>();
  let fallback = 0;
  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i];
    const ref = parseCellRef(cell.reference);
    // 空单元格的 reference 被裁剪（列号可由行内序号推出），故先按序号兜底。
    let col = ref ? ref.col : i;
    if (col < 0 || map.has(col)) {
      // 引用缺失或重复（坏样本 / 越界字母引用）时按下一空闲列落位，不丢格。
      while (map.has(fallback)) fallback += 1;
      col = fallback;
    }
    map.set(col, cell);
    fallback = col + 1;
  }
  return map;
}

/** Excel 列宽（字符单位）→ 像素：7px/字符 + 单元格左右内边距基准（与 Excel 默认 8.43 字符 ≈ 64px 对齐）。 */
function columnWidthToPx(chars: number): number {
  return chars * CHAR_WIDTH_PX + 5;
}

/** 把列布局展开为逐列宽度（px）+ 隐藏标记。 */
function expandColumns(cols: XlsxColumn[] | undefined, maxCol: number) {
  const widths: number[] = [];
  const hidden: boolean[] = [];
  for (let c = 0; c < maxCol; c += 1) {
    widths.push(columnWidthToPx(DEFAULT_COL_CHARS));
    hidden.push(false);
  }
  if (!cols) return { widths, hidden };
  for (const col of cols) {
    const width =
      col.width != null
        ? columnWidthToPx(col.width)
        : columnWidthToPx(DEFAULT_COL_CHARS);
    for (let c = col.min - 1; c < col.max; c += 1) {
      if (c >= 0 && c < maxCol) {
        widths[c] = width;
        hidden[c] = col.hidden;
      }
    }
  }
  return { widths, hidden };
}

/** 可见列（隐藏列剔除）及其在网格内的左侧偏移（px）。 */
interface VisibleCol {
  /** 0 起工作表列号。 */
  col: number;
  /** 列宽（px）。 */
  width: number;
  /** 相对网格左缘的偏移（px），冻结列 sticky 用。 */
  left: number;
}

/** 解析后的合并区间（0 起行 / 列，含两端）。 */
interface ParsedMerge {
  startRow: number;
  endRow: number;
  startCol: number;
  endCol: number;
}

function parseMerges(merges: XlsxMerge[] | undefined): ParsedMerge[] {
  const out: ParsedMerge[] = [];
  for (const merge of merges ?? []) {
    const r = parseMergeRange(merge.range);
    if (r) out.push(r);
  }
  return out;
}

/** 行高布局：逐可见行高度（px）、顶边偏移、总高与保持单行裁切的单元格。 */
interface RowLayout {
  heights: number[];
  tops: number[];
  totalHeight: number;
  /** `sheetRow:col`（主格）→ 内容过长且未声明换行，渲染时强制 nowrap。 */
  nowrapKeys: Set<string>;
}

function buildRowLayout(
  heights: number[],
  nowrapKeys: Set<string> = new Set(),
): RowLayout {
  const tops: number[] = [];
  let acc = 0;
  for (const height of heights) {
    tops.push(acc);
    acc += height;
  }
  return { heights, tops, totalHeight: acc, nowrapKeys };
}

let measureContext: CanvasRenderingContext2D | null | undefined;
const charWidthCache = new Map<string, number>();

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (measureContext !== undefined) return measureContext;
  try {
    const canvas = document.createElement("canvas");
    measureContext = canvas.getContext("2d");
  } catch {
    measureContext = null;
  }
  return measureContext ?? null;
}

function fontPxForCell(cell: XlsxCell, styleTable: XlsxCellStyle[]): number {
  const size = resolveCellStyle(cell, styleTable)?.font?.size;
  return size != null ? size * PT_TO_PX : DEFAULT_FONT_PX;
}

function cssFontForCell(
  cell: XlsxCell,
  fontPx: number,
  styleTable: XlsxCellStyle[],
): string {
  const font = resolveCellStyle(cell, styleTable)?.font;
  const name = font?.name?.trim();
  const family = name
    ? `"${name.replace(/"/g, "")}", -apple-system, "PingFang SC", sans-serif`
    : '-apple-system, "PingFang SC", sans-serif';
  return `${font?.italic ? "italic " : ""}${font?.bold ? "bold " : ""}${fontPx}px ${family}`;
}

function measureCharWidth(ch: string, cssFont: string, fontPx: number): number {
  const key = `${cssFont}\u0000${ch}`;
  const cached = charWidthCache.get(key);
  if (cached !== undefined) return cached;
  let width: number;
  const ctx = getMeasureContext();
  if (ctx) {
    ctx.font = cssFont;
    width = ctx.measureText(ch).width;
  } else {
    const code = ch.codePointAt(0) ?? 0;
    width = code >= 0x2e80 ? fontPx : fontPx * 0.56;
  }
  charWidthCache.set(key, width);
  return width;
}

function countWrappedLines(
  text: string,
  width: number,
  cell: XlsxCell,
  styleTable: XlsxCellStyle[],
): number {
  const fontPx = fontPxForCell(cell, styleTable);
  const cssFont = cssFontForCell(cell, fontPx, styleTable);
  const contentWidth = Math.max(8, width - fontPx * 0.5 - 2);
  let lines = 0;
  for (const paragraph of text.split("\n")) {
    if (paragraph === "") {
      lines += 1;
      continue;
    }
    let lineWidth = 0;
    let hasChar = false;
    for (const ch of paragraph) {
      hasChar = true;
      const chWidth = measureCharWidth(ch, cssFont, fontPx);
      if (lineWidth > 0 && lineWidth + chWidth > contentWidth) {
        lines += 1;
        lineWidth = 0;
      }
      lineWidth += chWidth;
    }
    if (hasChar && lineWidth > 0) lines += 1;
  }
  return Math.max(1, lines);
}

/** 行高布局：按内容折行计算；未声明换行的短文本也自动折行，过长文本保持单行裁切。 */
function contentHeightForCell(
  cell: XlsxCell | undefined,
  width: number,
  key: string,
  nowrapKeys: Set<string>,
  styleTable: XlsxCellStyle[],
): number {
  if (!cell) return 0;
  const text = displayValue(cell, styleTable);
  if (!text || text === EMPTY_CELL) return 0;
  const fontPx = fontPxForCell(cell, styleTable);
  let lines = countWrappedLines(text, width, cell, styleTable);
  const declaredWrap =
    resolveCellStyle(cell, styleTable)?.alignment?.wrapText === true;
  if (!declaredWrap && lines > MAX_AUTO_WRAP_LINES) {
    nowrapKeys.add(key);
    lines = 1;
  }
  return Math.ceil(lines * fontPx * 1.3 + fontPx * 0.2 + 2);
}

/**
 * 自动行高：按换行后的内容高度撑开行、收敛源文件里异常大的空白行；
 * 跨行合并单元格的需求高度按可见行分摊（只补足、不压缩其它行）。
 */
function computeRowLayout(
  gridRows: GridRow[],
  widths: number[],
  hiddenCols: boolean[],
  parsedMerges: ParsedMerge[],
  styleTable: XlsxCellStyle[],
): RowLayout {
  const count = gridRows.length;
  if (count === 0) {
    return { heights: [], tops: [], totalHeight: 0, nowrapKeys: new Set() };
  }
  let cellCount = 0;
  for (const row of gridRows) cellCount += row.cellsByCol.size;
  if (cellCount > AUTO_HEIGHT_CELL_LIMIT) {
    return buildRowLayout(gridRows.map((row) => row.fileHeight));
  }

  const seqByRow = new Map<number, number>();
  gridRows.forEach((row, index) => seqByRow.set(row.sheetRow, index));

  const rowNeed = new Array<number>(count).fill(0);
  const mergeNeeds: Array<{ seqs: number[]; height: number }> = [];
  const nowrapKeys = new Set<string>();

  const spanWidth = (startCol: number, endCol: number): number => {
    let total = 0;
    for (let c = startCol; c <= endCol; c += 1) {
      if (c >= 0 && c < widths.length && !hiddenCols[c]) total += widths[c];
    }
    return total;
  };

  for (let index = 0; index < count; index += 1) {
    const row = gridRows[index];
    const rowMerges = parsedMerges.filter(
      (merge) => merge.startRow <= row.sheetRow && row.sheetRow <= merge.endRow,
    );
    for (const [col, cell] of row.cellsByCol) {
      if (col < 0 || col >= widths.length || hiddenCols[col]) continue;
      const merge = rowMerges.find((m) => col >= m.startCol && col <= m.endCol);
      if (merge) {
        if (row.sheetRow !== merge.startRow || col !== merge.startCol) continue;
        const needed = contentHeightForCell(
          cell,
          spanWidth(merge.startCol, merge.endCol),
          `${row.sheetRow}:${col}`,
          nowrapKeys,
          styleTable,
        );
        if (needed <= 0) continue;
        if (merge.startRow === merge.endRow) {
          rowNeed[index] = Math.max(rowNeed[index], needed);
          continue;
        }
        const seqs: number[] = [];
        for (let r = merge.startRow; r <= merge.endRow; r += 1) {
          const seq = seqByRow.get(r);
          if (seq != null) seqs.push(seq);
        }
        if (seqs.length > 0) mergeNeeds.push({ seqs, height: needed });
        continue;
      }
      const needed = contentHeightForCell(
        cell,
        widths[col],
        `${row.sheetRow}:${col}`,
        nowrapKeys,
        styleTable,
      );
      if (needed > rowNeed[index]) rowNeed[index] = needed;
    }
  }

  const heights = gridRows.map((row, index) => {
    const content = Math.max(DEFAULT_ROW_HEIGHT_PX, rowNeed[index]);
    if (row.fileHeight > content * TALL_ROW_SHRINK_FACTOR) return content;
    return Math.max(row.fileHeight, content);
  });

  for (const need of mergeNeeds) {
    let total = 0;
    for (const seq of need.seqs) total += heights[seq];
    if (total >= need.height) continue;
    heights[need.seqs[need.seqs.length - 1]] += need.height - total;
  }

  return buildRowLayout(heights, nowrapKeys);
}

const EMPTY_COL_OVERRIDES: Record<number, number> = {};

export default function XlsxViewer({ filePath, sessionKey }: XlsxViewerProps) {
  const [sheets, setSheets] = useState<XlsxSheet[]>([]);
  const [styleTable, setStyleTable] = useState<XlsxCellStyle[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [failure, setFailure] = useState<FailureState | null>(null);
  const [loading, setLoading] = useState(false);
  // 手动拖拽调整的列宽（按 filePath::sheet 索引隔离，切表/换文件不串用）。
  const [colWidthState, setColWidthState] = useState<{
    key: string;
    overrides: Record<number, number>;
  }>({ key: "", overrides: {} });
  const { zoom, zoomIn, zoomOut, reset, attachContainer } =
    useViewerZoom(sessionKey);
  const sheetKey = `${filePath ?? ""}::${activeIndex}`;
  const colWidthOverrides =
    colWidthState.key === sheetKey
      ? colWidthState.overrides
      : EMPTY_COL_OVERRIDES;

  // 虚拟滚动状态：可视行区间（0 起，含缓冲）。
  const [rangeVersion, setRangeVersion] = useState(0);
  const rangeStartRef = useRef(0);
  const rangeEndRef = useRef(CHUNK_ROWS);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!filePath) {
      setSheets([]);
      setStyleTable([]);
      setActiveIndex(0);
      setFailure(null);
      return;
    }
    if (!isTauriEnv()) {
      setFailure({ title: "无法预览：非桌面环境" });
      return;
    }
    let cancelled = false;
    setLoading(true);
    setFailure(null);
    const started = Date.now();
    invoke<XlsxModel | XlsxSheet[]>("read_xlsx_model", { path: filePath })
      .then((result) => {
        if (cancelled) return;
        // 区间等待上限：超时整体失败（fail-closed）。
        if (Date.now() - started > RANGE_TIMEOUT_MS) {
          setFailure({
            title: "无法预览：表格读取超时",
            detail: `超过 ${RANGE_TIMEOUT_MS}ms 未完成解析`,
          });
          setLoading(false);
          return;
        }
        // 兼容旧模型（无 styles 表、单元格内联 style）与新模型（styles + styleId）。
        const model: XlsxModel = Array.isArray(result)
          ? { styles: [], sheets: result }
          : {
              styles: result.styles ?? [],
              sheets: result.sheets ?? [],
            };
        const list = model.sheets;
        // 契约上限：单 sheet 单元格总数超限 → 整体失败。
        const overLimit = list.find(
          (s) =>
            s.rows.length * Math.max(1, s.cols?.length ?? 0) > MAX_RANGE_CELLS,
        );
        if (overLimit) {
          setFailure({
            title: "无法预览：表格超出渲染上限",
            detail: `单次区间单元格超过 ${MAX_RANGE_CELLS}，已停止渲染`,
          });
          setLoading(false);
          return;
        }
        setSheets(list);
        setStyleTable(model.styles);
        setActiveIndex(0);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        log.warn("XlsxViewer", "读取 xlsx 失败", e);
        setFailure({
          title: typeof e === "string" ? e : "无法预览：表格读取失败",
        });
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  const sheet = sheets[activeIndex];

  // 可见行序列（隐藏行不渲染）；行高 pt→px。
  const gridRows: GridRow[] = useMemo(() => {
    if (!sheet) return [];
    const out: GridRow[] = [];
    for (let i = 0; i < sheet.rows.length; i += 1) {
      const row = sheet.rows[i];
      if (row.hidden) continue;
      const rowIndex = row.rowIndex ?? i + 1;
      const layout = sheet.rowHeights?.find((r) => r.row === rowIndex);
      const heightPt = row.height ?? layout?.height ?? null;
      const height =
        heightPt != null ? heightPt * PT_TO_PX : DEFAULT_ROW_HEIGHT_PX;
      out.push({
        seq: out.length,
        sheetRow: rowIndex - 1,
        fileHeight: height,
        cellsByCol: indexCellsByColumn(row.cells),
      });
    }
    return out;
  }, [sheet]);

  const parsedMerges = useMemo(() => parseMerges(sheet?.merges), [sheet]);

  // 列布局（覆盖全部单元格 / 列定义 / 合并区）。
  // 列数只由单元格最大列 + 合并区决定：`<col min="10" max="16384">` 只描述宽度，
  // 若并入列数会把网格撑成 16384 列（#3032）。
  const { widths, hidden: hiddenCols } = useMemo(() => {
    let maxCol = 0;
    for (const row of gridRows) {
      for (const col of row.cellsByCol.keys())
        maxCol = Math.max(maxCol, col + 1);
    }
    for (const merge of parsedMerges)
      maxCol = Math.max(maxCol, merge.endCol + 1);
    if (maxCol === 0) maxCol = DEFAULT_EMPTY_COLS;
    const expanded = expandColumns(sheet?.cols, maxCol);
    for (const [colKey, width] of Object.entries(colWidthOverrides)) {
      const col = Number(colKey);
      if (col >= 0 && col < expanded.widths.length) {
        expanded.widths[col] = width;
      }
    }
    return expanded;
  }, [sheet, gridRows, parsedMerges, colWidthOverrides]);

  const { visibleCols, visibleWidths, totalWidth } = useMemo(() => {
    const cols: VisibleCol[] = [];
    let left = 0;
    for (let c = 0; c < widths.length; c += 1) {
      if (hiddenCols[c]) continue;
      cols.push({ col: c, width: widths[c], left });
      left += widths[c];
    }
    return {
      visibleCols: cols,
      visibleWidths: cols.map((col) => col.width),
      totalWidth: left,
    };
  }, [widths, hiddenCols]);

  const rowLayout = useMemo(
    () =>
      computeRowLayout(gridRows, widths, hiddenCols, parsedMerges, styleTable),
    [gridRows, widths, hiddenCols, parsedMerges, styleTable],
  );

  const rowHeightBySheetRow = useMemo(() => {
    const map = new Map<number, number>();
    gridRows.forEach((row, index) =>
      map.set(row.sheetRow, rowLayout.heights[index]),
    );
    return map;
  }, [gridRows, rowLayout]);

  const seqBySheetRow = useMemo(() => {
    const map = new Map<number, number>();
    gridRows.forEach((row, i) => map.set(row.sheetRow, i));
    return map;
  }, [gridRows]);

  const freeze = sheet?.freeze ?? null;
  const frozenRows = freeze?.ySplit ?? 0;
  const frozenCols = freeze?.xSplit ?? 0;
  // 冻结行 / 列按原始索引口径折算为可见序列计数。
  const frozenRowCount = useMemo(
    () => gridRows.filter((row) => row.sheetRow < frozenRows).length,
    [gridRows, frozenRows],
  );
  const frozenColCount = useMemo(
    () => visibleCols.filter((col) => col.col < frozenCols).length,
    [visibleCols, frozenCols],
  );

  // 行区间累计高度（用于绝对定位）。
  const rowTops = rowLayout.tops;
  const totalHeight = rowLayout.totalHeight;

  // 滚动：只重算可视区间（释放旧区间）。网格内容按 CSS zoom 缩放时，
  // scrollTop / clientHeight 是未缩放的外层像素，除以 zoom 才能对回基础行高。
  const recomputeRange = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const zoomScale = zoom > 0 ? zoom : 1;
    const scrollTop = el.scrollTop / zoomScale;
    const rowsPerPage = Math.max(
      1,
      Math.ceil(el.clientHeight / zoomScale / DEFAULT_ROW_HEIGHT_PX),
    );
    let acc = 0;
    let start = 0;
    for (let i = 0; i < gridRows.length; i += 1) {
      const height = rowLayout.heights[i];
      if (acc + height > scrollTop) {
        start = i;
        break;
      }
      acc += height;
      start = i + 1;
    }
    // 滚动正文区间：起点不得越过冻结行数（冻结行由 visibleRows 单独拼接常驻）。
    let from = Math.max(frozenRowCount, start - BUFFER_ROWS);
    const to = Math.min(gridRows.length, start + rowsPerPage + BUFFER_ROWS);
    // 跨行合并的主格若已在可视区上方，需一并拉回渲染区，否则被合并区域出现空洞。
    for (const merge of parsedMerges) {
      const ownerSeq = seqBySheetRow.get(merge.startRow);
      if (ownerSeq == null || ownerSeq >= from || ownerSeq >= to) continue;
      let lastSeq = ownerSeq;
      for (let seq = ownerSeq + 1; seq < gridRows.length; seq += 1) {
        if (gridRows[seq].sheetRow <= merge.endRow) lastSeq = seq;
        else break;
      }
      if (lastSeq >= from) from = Math.max(frozenRowCount, ownerSeq);
    }
    if (from === rangeStartRef.current && to === rangeEndRef.current) return;
    rangeStartRef.current = from;
    rangeEndRef.current = to;
    // 强制同步重渲染：滚动事件里普通 setState 会被批处理合并，渲染仍用旧区间
    // 导致 DOM 累积。version 自增触发同步提交，保证渲染读到新 ref。
    setRangeVersion((v) => v + 1);
  }, [gridRows, rowLayout, frozenRowCount, parsedMerges, seqBySheetRow, zoom]);

  useEffect(() => {
    recomputeRange();
  }, [zoom, recomputeRange]);

  // 区间随表长收敛用 useLayoutEffect：同步提交，避免「表格已提交、区间还是
  // 空集」的中间态被消费方观察到（CI coverage 慢环境曾放大该窗口致断言读到
  // 0 行——测试不能靠时序运气）。
  useLayoutEffect(() => {
    rangeStartRef.current = Math.min(frozenRowCount, gridRows.length);
    rangeEndRef.current = Math.min(
      gridRows.length,
      rangeStartRef.current + CHUNK_ROWS + BUFFER_ROWS,
    );
    setRangeVersion((v) => v + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gridRows.length, frozenRowCount]);

  const rangeStart = rangeStartRef.current;
  const rangeEnd = rangeEndRef.current;
  void rangeVersion;
  const visibleRows = useMemo(() => {
    // 冻结行常驻：单独拼接，正文区间起点已在冻结行数之后，不重复。
    const frozen = frozenRowCount > 0 ? gridRows.slice(0, frozenRowCount) : [];
    return [
      ...frozen,
      ...gridRows.slice(Math.max(rangeStart, frozenRowCount), rangeEnd),
    ];
  }, [gridRows, rangeStart, rangeEnd, frozenRowCount]);

  const startColumnResize = useCallback(
    (
      event: React.PointerEvent<HTMLDivElement>,
      col: number,
      startWidth: number,
    ) => {
      event.preventDefault();
      event.stopPropagation();
      const startX = event.clientX;
      const zoomScale = zoom > 0 ? zoom : 1;
      const key = sheetKey;
      const onMove = (ev: PointerEvent) => {
        const width = Math.max(
          24,
          Math.round(startWidth + (ev.clientX - startX) / zoomScale),
        );
        setColWidthState((prev) => ({
          key,
          overrides: {
            ...(prev.key === key ? prev.overrides : {}),
            [col]: width,
          },
        }));
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [sheetKey, zoom],
  );

  const setScrollNode = useCallback(
    (node: HTMLDivElement | null) => {
      scrollRef.current = node;
      attachContainer(node);
    },
    [attachContainer],
  );

  if (!filePath) {
    return (
      <div className="preview-shell" data-testid="xlsx-viewer">
        <div
          className="viewer-scope xlsx-readonly"
          style={{
            padding: "1.5rem",
            textAlign: "center",
            color: "var(--viewer-ink-3)",
          }}
        >
          无法预览：文件路径缺失
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="preview-shell" data-testid="xlsx-viewer">
        <div
          className="viewer-scope xlsx-readonly"
          style={{
            padding: "1.5rem",
            textAlign: "center",
            color: "var(--viewer-ink-3)",
          }}
        >
          正在读取 Excel 表格…
        </div>
      </div>
    );
  }

  if (failure) {
    return (
      <div className="preview-shell" data-testid="xlsx-viewer">
        <div
          className="viewer-scope xlsx-readonly xlsx-failure"
          role="alert"
          data-testid="xlsx-viewer-error"
          style={{
            padding: "1.5rem",
            textAlign: "center",
            color: "var(--app-danger)",
          }}
        >
          {failure.title}
          {failure.detail ? (
            <div style={{ fontSize: "0.85em", color: "var(--viewer-ink-3)" }}>
              {failure.detail}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="preview-shell" data-testid="xlsx-viewer">
      <div
        className="viewer-scope xlsx-readonly"
        data-testid="xlsx-viewer-content"
      >
        <ViewerZoomBar
          zoom={zoom}
          onZoomIn={zoomIn}
          onZoomOut={zoomOut}
          onReset={reset}
        />
        <div
          className="xlsx-sheet-tabs"
          role="tablist"
          aria-label="工作表"
          data-testid="xlsx-sheet-tabs"
        >
          {sheets.map((s, i) => (
            <button
              type="button"
              key={`${s.name}-${i}`}
              role="tab"
              aria-selected={i === activeIndex}
              className="xlsx-sheet-tab"
              data-active={i === activeIndex ? "true" : "false"}
              data-testid="xlsx-sheet-tab"
              onClick={() => setActiveIndex(i)}
            >
              {s.name}
            </button>
          ))}
        </div>
        {!sheet || gridRows.length === 0 ? (
          <p style={{ color: "var(--viewer-ink-3)" }}>（空表格）</p>
        ) : (
          <div
            className="xlsx-grid-wrap table-wrap"
            ref={setScrollNode}
            data-testid="xlsx-grid-scroll"
            onScroll={recomputeRange}
          >
            <div
              className="xlsx-grid"
              data-testid="xlsx-table"
              style={{
                height: `${totalHeight}px`,
                width: `${totalWidth}px`,
                zoom: zoom !== 1 ? zoom : undefined,
              }}
            >
              <div className="xlsx-col-resizers">
                {visibleCols.map((vc) => (
                  <div
                    key={vc.col}
                    className="xlsx-col-resizer"
                    data-testid="xlsx-col-resizer"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="调整列宽"
                    title="拖动调整列宽"
                    style={{
                      left: `${vc.left + vc.width - 3}px`,
                    }}
                    onPointerDown={(event) =>
                      startColumnResize(event, vc.col, vc.width)
                    }
                  />
                ))}
              </div>
              {visibleRows.map((row) => {
                const top = rowTops[row.seq] ?? 0;
                const isFrozen = row.seq < frozenRowCount;
                const rowMerges = parsedMerges.filter(
                  (m) => m.startRow <= row.sheetRow && row.sheetRow <= m.endRow,
                );
                const cells: React.ReactNode[] = [];
                for (let vi = 0; vi < visibleCols.length; vi += 1) {
                  const vc = visibleCols[vi];
                  const key = `${row.sheetRow}:${vc.col}`;
                  const merge = rowMerges.find(
                    (m) => vc.col >= m.startCol && vc.col <= m.endCol,
                  );
                  // 被合并格不渲染（由合并区主格覆盖）。
                  if (
                    merge &&
                    !(
                      merge.startRow === row.sheetRow &&
                      merge.startCol === vc.col
                    )
                  ) {
                    continue;
                  }
                  const mergeStyle: React.CSSProperties = {};
                  let ownerHeight = 0;
                  if (merge) {
                    // 合并区占用的可见列数（隐藏列不占轨道）。
                    let span = 0;
                    for (let c = merge.startCol; c <= merge.endCol; c += 1) {
                      if (!hiddenCols[c]) span += 1;
                    }
                    if (span === 0) continue;
                    if (span > 1) mergeStyle.gridColumnEnd = vi + 1 + span;
                    // 跨行合并：按合并区可见行高总和铺高（行盒彼此独立，无法用 grid-row span）。
                    let mergedHeight = 0;
                    for (let r = merge.startRow; r <= merge.endRow; r += 1) {
                      mergedHeight += rowHeightBySheetRow.get(r) ?? 0;
                    }
                    ownerHeight = rowHeightBySheetRow.get(merge.startRow) ?? 0;
                    if (mergedHeight > ownerHeight + 0.01) {
                      mergeStyle.alignSelf = "start";
                      mergeStyle.height = `${mergedHeight}px`;
                    }
                  }
                  const isFrozenCol = vi < frozenColCount;
                  const pos: React.CSSProperties = { gridColumnStart: vi + 1 };
                  if (isFrozenCol) {
                    pos.position = "sticky";
                    pos.left = `${vc.left}px`;
                    pos.zIndex = 2;
                  } else if (mergeStyle.height != null) {
                    // 跨行合并格要压住后续行盒的绘制（但低于冻结行/冻结列）。
                    pos.position = "relative";
                    pos.zIndex = 1;
                  }
                  const cell = row.cellsByCol.get(vc.col);
                  if (!cell) {
                    cells.push(
                      <div
                        key={key}
                        className="xlsx-cell xlsx-cell-empty"
                        data-kind="empty"
                        data-testid="xlsx-cell"
                        style={{ ...mergeStyle, ...pos }}
                      >
                        <span className="xlsx-cell-text">{EMPTY_CELL}</span>
                      </div>,
                    );
                    continue;
                  }
                  const text = displayValue(cell, styleTable);
                  const forceNowrap = rowLayout.nowrapKeys.has(key);
                  cells.push(
                    <div
                      key={key}
                      className="xlsx-cell"
                      data-kind={cellKind(cell)}
                      data-testid="xlsx-cell"
                      title={cell.reference || undefined}
                      style={{
                        ...cellInlineStyle(cell, styleTable),
                        ...(forceNowrap ? { whiteSpace: "nowrap" } : null),
                        ...mergeStyle,
                        ...pos,
                      }}
                    >
                      <span className="xlsx-cell-text" title={text}>
                        {text}
                      </span>
                    </div>,
                  );
                }
                return (
                  <div
                    key={row.seq}
                    className="xlsx-row"
                    data-testid="xlsx-row"
                    data-frozen={isFrozen ? "true" : "false"}
                    style={{
                      top: `${top}px`,
                      height: `${rowLayout.heights[row.seq] ?? DEFAULT_ROW_HEIGHT_PX}px`,
                      width: `${totalWidth}px`,
                      gridTemplateColumns: visibleWidths
                        .map((w) => `${w}px`)
                        .join(" "),
                    }}
                  >
                    {cells}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
