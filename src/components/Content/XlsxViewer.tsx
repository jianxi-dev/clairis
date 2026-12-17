import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";
import { formatXlsxCell, type XlsxNumberFormat } from "../../lib/xlsxFormat";

/**
 * xlsx 只读查看（format-fidelity-a §3.2 / design D4）。
 *
 * 后端 `read_xlsx_model` 把 `xl/workbook.xml` + `sharedStrings.xml` +
 * `worksheets/sheetN.xml` + `styles.xml` 解析为受控表格模型（sheet → 行 → 单元格，
 * 含列宽 / 行高 / 合并 / 冻结 / 样式 / 数字格式），本组件渲染为虚拟网格：
 * - 不进 CM6、不经 Markdown 中间表示、不注入任意 HTML（零执行）；
 * - 无 contenteditable、无编辑 / 保存入口；
 * - 虚拟滚动：只渲染可视行区间 + 缓冲，滚动只重算区间、释放旧区间（DOM 有界）；
 * - 列宽 / 行高按原文件渲染（宽表横向滚动不挤压）；
 * - 合并单元格按 merge range 渲染（grid 跨列 / 跨行，被合并格不渲染）；
 * - 冻结窗格在视口常驻（sticky）；隐藏行列不渲染；
 * - 数字格式按格式串显示（千分位 / 百分比 / 货币 / 日期时间）；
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
  kind: XlsxCellKind;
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
/** 空单元格占位符（全角空格，避免空单元格塌成一条线）。 */
const EMPTY_CELL = "　";

interface XlsxViewerProps {
  /** xlsx 绝对路径；为空时显示占位。 */
  filePath: string | null;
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
function parseMergeRange(
  range: string,
): { startCol: number; endCol: number; startRow: number; endRow: number } | null {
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

/** 颜色 → CSS 颜色串（仅 rgb 可直接落地；indexed / theme 无调色板，回落透明）。 */
function colorToCss(color: XlsxColor | null | undefined): string | null {
  if (!color) return null;
  if (color.type === "rgb" && color.rgb) {
    const hex = color.rgb.padStart(8, "0");
    if (hex.length === 8) {
      const r = parseInt(hex.slice(2, 4), 16);
      const g = parseInt(hex.slice(4, 6), 16);
      const b = parseInt(hex.slice(6, 8), 16);
      return `rgb(${r}, ${g}, ${b})`;
    }
  }
  return null;
}

/** 边框边线样式 → CSS border-width + style。 */
function borderEdgeCss(edge: XlsxBorderEdge): { width: string; style: string } | null {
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
function cellInlineStyle(cell: XlsxCell): React.CSSProperties {
  const style = cell.style;
  if (!style) return {};
  const css: React.CSSProperties = {};

  const font = style.font;
  if (font) {
    if (font.name) css.fontFamily = font.name;
    if (font.size != null) css.fontSize = `${font.size}pt`;
    if (font.bold) css.fontWeight = 700;
    if (font.italic) css.fontStyle = "italic";
    const fc = colorToCss(font.color);
    if (fc) css.color = fc;
  }

  const fill = style.fill;
  if (fill) {
    const pattern = typeof fill.pattern === "string" ? fill.pattern : fill.pattern.value;
    if (pattern === "solid") {
      const bg = colorToCss(fill.fgColor);
      if (bg) css.backgroundColor = bg;
    }
  }

  const border = style.border;
  if (border) {
    const sides: Array<["left" | "right" | "top" | "bottom", XlsxBorderEdge]> = [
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
        | "borderLeft"
        | "borderRight"
        | "borderTop"
        | "borderBottom";
      css[prop] = `${b.width} ${b.style} ${color}`;
    }
  }

  const align = style.alignment;
  if (align) {
    const h = align.horizontal?.toLowerCase();
    if (h === "left" || h === "center" || h === "right" || h === "justify") {
      css.textAlign = h;
    } else if (cell.kind === "number") {
      css.textAlign = "right";
    }
    const v = align.vertical?.toLowerCase();
    if (v === "top" || v === "center" || v === "bottom") {
      css.verticalAlign = v;
    }
    if (align.wrapText) css.whiteSpace = "pre-wrap";
    const rot = align.textRotation ?? 0;
    if (rot === 90) {
      css.writingMode = "vertical-rl";
      css.textOrientation = "mixed";
    }
  } else if (cell.kind === "number") {
    css.textAlign = "right";
  }

  return css;
}

/** 单元格显示值（数字格式 / 日期换算）；空串按全角空格占位。 */
function displayValue(cell: XlsxCell): string {
  const text = formatXlsxCell({
    value: cell.value,
    format: cell.style?.numberFormat ?? null,
    dateValue: cell.dateValue ?? null,
  });
  return text === "" ? EMPTY_CELL : text;
}

/** 可见行（隐藏行不渲染）+ 行高 + 行布局定位用下标。 */
interface GridRow {
  /** 在可见行序列中的序号（key / 冻结判定用）。 */
  seq: number;
  /** 行高（px）。 */
  height: number;
  cells: XlsxCell[];
}

/** 把列布局展开为逐列宽度（px）+ 隐藏标记。 */
function expandColumns(cols: XlsxColumn[] | undefined, maxCol: number) {
  const widths: number[] = [];
  const hidden: boolean[] = [];
  for (let c = 0; c < maxCol; c += 1) {
    widths.push(DEFAULT_COL_CHARS * CHAR_WIDTH_PX);
    hidden.push(false);
  }
  if (!cols) return { widths, hidden };
  for (const col of cols) {
    const width =
      col.width != null ? col.width * CHAR_WIDTH_PX : DEFAULT_COL_CHARS * CHAR_WIDTH_PX;
    for (let c = col.min - 1; c < col.max; c += 1) {
      if (c >= 0 && c < maxCol) {
        widths[c] = width;
        hidden[c] = col.hidden;
      }
    }
  }
  return { widths, hidden };
}

/**
 * 合并区间索引：`row:col` → 主格信息。
 * 主格（区间左上角）带 colSpan / rowSpan；被合并格标记 ownerKey（不渲染）。
 */
interface MergeInfo {
  colSpan: number;
  rowSpan: number;
  ownerKey: string;
}

function buildMergeMap(merges: XlsxMerge[] | undefined): Map<string, MergeInfo> {
  const map = new Map<string, MergeInfo>();
  if (!merges) return map;
  for (const m of merges) {
    const r = parseMergeRange(m.range);
    if (!r) continue;
    const colSpan = r.endCol - r.startCol + 1;
    const rowSpan = r.endRow - r.startRow + 1;
    const ownerKey = `${r.startRow}:${r.startCol}`;
    map.set(ownerKey, { colSpan, rowSpan, ownerKey });
    for (let row = r.startRow; row <= r.endRow; row += 1) {
      for (let col = r.startCol; col <= r.endCol; col += 1) {
        const key = `${row}:${col}`;
        if (key === ownerKey) continue;
        map.set(key, { colSpan, rowSpan, ownerKey });
      }
    }
  }
  return map;
}

export default function XlsxViewer({ filePath }: XlsxViewerProps) {
  const [sheets, setSheets] = useState<XlsxSheet[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [failure, setFailure] = useState<FailureState | null>(null);
  const [loading, setLoading] = useState(false);

  // 虚拟滚动状态：可视行区间（0 起，含缓冲）。
  const [rangeVersion, setRangeVersion] = useState(0);
  const rangeStartRef = useRef(0);
  const rangeEndRef = useRef(CHUNK_ROWS);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!filePath) {
      setSheets([]);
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
    invoke<XlsxSheet[]>("read_xlsx_model", { path: filePath })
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
        const list = result ?? [];
        // 契约上限：单 sheet 单元格总数超限 → 整体失败。
        const overLimit = list.find(
          (s) => s.rows.length * Math.max(1, s.cols?.length ?? 0) > MAX_RANGE_CELLS,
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

  // 可见行序列（隐藏行不渲染）。
  const gridRows: GridRow[] = useMemo(() => {
    if (!sheet) return [];
    const out: GridRow[] = [];
    for (let i = 0; i < sheet.rows.length; i += 1) {
      const row = sheet.rows[i];
      if (row.hidden) continue;
      const layout = sheet.rowHeights?.find((r) => r.row === (row.rowIndex ?? i + 1));
      const height = row.height ?? layout?.height ?? DEFAULT_ROW_HEIGHT_PX;
      out.push({ seq: out.length, height, cells: row.cells });
    }
    return out;
  }, [sheet]);

  // 列布局（按可见行最大列数展开）。
  const { widths, hidden: hiddenCols } = useMemo(() => {
    let maxCol = 0;
    for (const row of gridRows) maxCol = Math.max(maxCol, row.cells.length);
    return expandColumns(sheet?.cols, maxCol);
  }, [sheet, gridRows]);

  const mergeMap = useMemo(() => buildMergeMap(sheet?.merges), [sheet]);

  const freeze = sheet?.freeze ?? null;
  const frozenRows = freeze?.ySplit ?? 0;
  const frozenCols = freeze?.xSplit ?? 0;

  // 行区间累计高度（用于绝对定位）。
  const rowTops = useMemo(() => {
    const tops: number[] = [];
    let acc = 0;
    for (const row of gridRows) {
      tops.push(acc);
      acc += row.height;
    }
    return tops;
  }, [gridRows]);

  const totalHeight = rowTops.length
    ? rowTops[rowTops.length - 1] + gridRows[gridRows.length - 1].height
    : 0;

  // 滚动：只重算可视区间（释放旧区间）。
  const recomputeRange = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const scrollTop = el.scrollTop;
    const rowsPerPage = Math.max(1, Math.ceil(el.clientHeight / DEFAULT_ROW_HEIGHT_PX));
    let acc = 0;
    let start = 0;
    for (let i = 0; i < gridRows.length; i += 1) {
      if (acc + gridRows[i].height > scrollTop) {
        start = i;
        break;
      }
      acc += gridRows[i].height;
      start = i + 1;
    }
    // 滚动正文区间：起点不得越过冻结行数（冻结行由 visibleRows 单独拼接常驻）。
    const from = Math.max(frozenRows, start - BUFFER_ROWS);
    const to = Math.min(gridRows.length, start + rowsPerPage + BUFFER_ROWS);
    if (from === rangeStartRef.current && to === rangeEndRef.current) return;
    rangeStartRef.current = from;
    rangeEndRef.current = to;
    // 强制同步重渲染：滚动事件里普通 setState 会被批处理合并，渲染仍用旧区间
    // 导致 DOM 累积。version 自增触发同步提交，保证渲染读到新 ref。
    setRangeVersion((v) => v + 1);
  }, [gridRows, frozenRows]);

  useEffect(() => {
    rangeStartRef.current = 0;
    rangeEndRef.current = Math.min(gridRows.length, CHUNK_ROWS + BUFFER_ROWS);
    setRangeVersion((v) => v + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gridRows.length]);

  const rangeStart = rangeStartRef.current;
  const rangeEnd = rangeEndRef.current;
  void rangeVersion;
  const visibleRows = useMemo(() => {
    // 冻结行常驻：单独拼接，正文区间起点已在 frozenRows 之后，不重复。
    const frozen = frozenRows > 0 ? gridRows.slice(0, frozenRows) : [];
    return [...frozen, ...gridRows.slice(rangeStart, rangeEnd)];
  }, [gridRows, rangeStart, rangeEnd, frozenRows]);
  const visibleWidths = widths.filter((_, c) => !hiddenCols[c]);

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
            <div
              style={{ fontSize: "0.85em", color: "var(--viewer-ink-3)" }}
            >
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
            ref={scrollRef}
            data-testid="xlsx-grid-scroll"
            onScroll={recomputeRange}
          >
            <div
              className="xlsx-grid"
              data-testid="xlsx-table"
              style={{
                height: `${totalHeight}px`,
                width: `${visibleWidths.reduce((a, b) => a + b, 0)}px`,
                gridTemplateColumns: visibleWidths.map((w) => `${w}px`).join(" "),
              }}
            >
              {visibleRows.map((row) => {
                const top = rowTops[row.seq] ?? 0;
                const isFrozen = row.seq < frozenRows;
                const cells: React.ReactNode[] = [];
                let col = 0;
                for (let c = 0; c < widths.length; c += 1) {
                  if (hiddenCols[c]) continue;
                  const key = `${row.seq}:${c}`;
                  const merge = mergeMap.get(key);
                  // 被合并格不渲染（由主格的 grid 跨列 / 跨行覆盖）。
                  if (merge && merge.ownerKey !== key) continue;
                  const cell = row.cells[c];
                  const isFrozenCol = col < frozenCols;
                  const span = merge
                    ? {
                        gridColumn: `span ${merge.colSpan}`,
                        gridRow: `span ${merge.rowSpan}`,
                      }
                    : {};
                  const pos: React.CSSProperties = { gridColumnStart: col + 1 };
                  if (isFrozenCol) {
                    pos.position = "sticky";
                    pos.left = `${widths
                      .slice(0, c)
                      .reduce((a, b) => a + b, 0)}px`;
                    pos.zIndex = 2;
                  }
                  col += merge?.colSpan ?? 1;
                  if (!cell) {
                    cells.push(
                      <div
                        key={key}
                        className="xlsx-cell xlsx-cell-empty"
                        data-kind="empty"
                        data-testid="xlsx-cell"
                        style={{ width: `${widths[c]}px`, ...span, ...pos }}
                      >
                        {EMPTY_CELL}
                      </div>,
                    );
                    continue;
                  }
                  cells.push(
                    <div
                      key={key}
                      className="xlsx-cell"
                      data-kind={cell.kind}
                      data-testid="xlsx-cell"
                      title={cell.reference || undefined}
                      style={{
                        ...cellInlineStyle(cell),
                        width: `${widths[c]}px`,
                        ...span,
                        ...pos,
                      }}
                    >
                      {displayValue(cell)}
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
                      height: `${row.height}px`,
                      width: `${visibleWidths.reduce((a, b) => a + b, 0)}px`,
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
