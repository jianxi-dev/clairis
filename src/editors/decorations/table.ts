/**
 * 表格 widget —— 把 GFM 管道表格渲染成真正的 `<table>`，而 markdown 源码保持
 * 唯一真相源。
 *
 * 编辑如何工作
 * ------------
 * widget 根是 `contenteditable="false"`，把表格从 CM6 的可编辑区里拿出来。
 * 点击单元格会在该单元格里打开一个真正的 `<input>`：表单控件永远不是 CM6
 * 可编辑内容的一部分，不产生其观察者会响应的 DOM 变更，并且有原生焦点、
 * 光标、IME 和撤销。
 *
 * CM6 在 mousedown 捕获阶段重建 widget DOM，所以点击的 event target 在处理器
 * 运行时已被分离。因此编辑器在下一帧打开，按行/列重新查找活动单元格。
 *
 * 输入的文本暂存在按视图的 map 里（这样能跨 widget 重建存活），并在编辑落定
 * 时用**一个**事务写回：blur、Enter/Tab、表格外的 mousedown，或编辑器拆除
 * （模式切换）。flush 绝不在 CM6 update 内派发——它会延到下一个 tick。
 */
import { Transaction, type Extension, type Range } from "@codemirror/state";
import {
  Decoration,
  ViewPlugin,
  WidgetType,
  type EditorView,
} from "@codemirror/view";
import {
  getSlashCommands,
  openInsertMenu,
  openContextMenu,
  releaseInsertMenu,
  slashMenuApply,
  slashMenuClose,
  slashMenuSelectNext,
  slashMenuSelectPrev,
  updateSlashMenuQuery,
  isSlashMenuOpen,
  addHandleCommands,
} from "../slash";

import { renderIcon, ADD_ICON_NAME } from "../icons";
import { BACKGROUND_COLORS, FONT_COLORS } from "../orchestration/color-palette";
import {
  createCapsuleToolbar,
  type CapsuleItem,
} from "../orchestration/capsule-toolbar";
import { stripInlineMarks } from "../orchestration/toolbar-shared";
import { normalizePastedText } from "../../lib/pasteNormalize";
import {
  applyCellUnderlineStyle,
  cellDomToMarkdown,
  parseCellBackground,
  parseCellColor,
  readCellUnderlineStyle,
  renderCellText,
  sanitizeCellText,
  stripCellBackground,
  stripCellColor,
  U_STYLE_PART_RE,
} from "./cell-text";
import { renderBlockDomWithHits } from "./block-dom";
import { fencedCodeRanges } from "./code";
import { TABLE_WIDTHS_RE, TABLE_REWRITE } from "./table-widths-comment";
import type { EditorDecorationsOptions } from "./index";
import {
  cellRect,
  clearCellSelection,
  getCellSelection,
  isCellInSelection,
  setCellSelection,
  subscribeCellSelection,
  type CellSelection,
  type CellSelectionKind,
} from "./cell-selection";

const TABLE_ROW_RE = /^\s*\|.*\|\s*$/;
const TABLE_SEP_RE = /^\s*\|(\s*:?-+:?\s*\|)+\s*$/;

/** 布局可测量前（隐藏行 / jsdom）使用的回退几何。 */
const FALLBACK_TABLE_WIDTH = 600;
const FALLBACK_ROW_HEIGHT = 32;

/** 列宽拖拽热区：内部列边界线两侧共 10px（左缘 = 边界 −7px）。 */
const RESIZE_HOT_ZONE = 10;
/** 热区上缘下移量：给落在上边框交叉点的插入 pin 留出空间。 */
const RESIZE_ZONE_TOP = 12;
/** 插入 pin 半径（20×20 圆的一半）：边缘 pin 内缩量，保证整圆落在 wrap 内。 */
const PIN_RADIUS = 10;
/** 列宽下限（px）。 */
const MIN_COLUMN_WIDTH = 50;
/** 拖拽 vs 点击阈值（px）：小于它视为点击，不进入调宽。 */
const DRAG_THRESHOLD = 2;
/** 行列条拖拽 vs 点击阈值（px）：小于它视为点击（选中），大于它才移动整列/行。 */
const BAR_DRAG_THRESHOLD = 4;

interface CellSpan {
  /** `-1` 表示表头行。 */
  row: number;
  col: number;
  from: number;
  to: number;
  /** 文档选区当前是否落在此单元格内。 */
  active: boolean;
}

/** GFM 分隔行对齐：`:---` 左、`:---:` 中、`---:` 右、`---` 缺省。 */
export type Align = "left" | "center" | "right";

export interface TableBlock {
  index: number;
  from: number;
  to: number;
  header: string[];
  rows: string[][];
  cells: CellSpan[];
  /** 落在该表格内的命中区间（文档偏移，与 `searchHighlight` 字段同源）。 */
  hits: { from: number; to: number }[];
  /** 列宽百分比（和 = 100）；注释缺失 / 非法时由 `evenColumnWidths` 均分。 */
  widths: number[];
  /** 每列对齐（来自分隔行）；缺省 null。 */
  aligns: (Align | null)[];
}

/**
 * 解析分隔行某单元格的对齐标记。纯函数，供 `findTables` 与单测共用。
 * `---` / `:--` / `--:` 之外的形状（含 `:-:`）一律返回 null。
 */
export function parseAlignCell(cell: string): Align | null {
  const m = /^\s*:?-{1,}:?\s*$/.exec(cell);
  if (!m) return null;
  const left = cell.trimStart().startsWith(":");
  const right = cell.trimEnd().endsWith(":");
  if (left && right) return "center";
  if (left) return "left";
  if (right) return "right";
  return null;
}

/** 把整条分隔行按 `|` 切成各列对齐（与 `splitCells` 同形）。 */
export function parseAlignRow(line: string): (Align | null)[] {
  return splitCells(line).map(parseAlignCell);
}

/** 对齐 → 分隔行单元格文本。 */
export function formatAlignCell(align: Align | null): string {
  if (align === "left") return ":---";
  if (align === "center") return ":---:";
  if (align === "right") return "---:";
  return "---";
}

/** 列对齐循环：缺省 → 左 → 中 → 右 → 缺省。 */
export function cycleAlign(align: Align | null): Align | null {
  if (align === null) return "left";
  if (align === "left") return "center";
  if (align === "center") return "right";
  return null;
}

// --- 纯解析助手 --------------------------------------------------------------

/**
 * 把单元格手柄的状态写进去：图标、可访问名、data-cell-empty。
 *
 * 图标与文案全表统一：所有非表头单元格手柄都是同一个表格图标，不再按空 /
 * 有内容切换（#739）。图标名与 `block-handle.ts` 的 `BLOCK_ICON_NAME.table`
 * 是同一词汇，两处必须一致；`data-cell-empty` 按 当前内容记录（#108 的
 * 空态标记语义，e2e 断言读取）。
 *
 * updateDOM 每次刷新单元格都会调这里，所以签名保留 text 参数维持空态标记
 * 的重算；图标现为常量，`dataset.icon` 相同即跳过重建。
 */
function applyCellHandleState(handle: HTMLElement, text: string): void {
  const empty = text.trim() === "";
  handle.dataset.cellEmpty = String(empty);
  // 用户⑤：表格内悬停图标不可见，故不再给 title（原生提示也不出现）。
  handle.setAttribute("data-no-tip", "");
  // 与 block-handle.ts `BLOCK_ICON_NAME.table` 同词汇（#739 统一后）。
  const iconName = "TableGridOutlined";
  if (handle.dataset.icon === iconName) return;
  handle.dataset.icon = iconName;
  handle.replaceChildren(renderIcon(iconName));
}

function splitCells(line: string): string[] {
  const parts = line.split("|");
  return parts.slice(1, parts.length - 1).map((cell) => cell.trim());
}

/**
 * 剪贴板 TSV → 单元格网格（#2367）。
 *
 * 含制表符 = 多列网格，按 `\t` 分列；否则整段是单值（多行文本也视为单值，
 * 与 quiet `parse_clipboard` 对齐）。引号包裹的字段按 CSV 规则去引号并还原
 * 内部 `\t` / `\n` / `""`，让 Excel 复制的带引号单元格能原样落回。
 */
export function parseClipboardTsv(text: string): string[][] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!normalized.includes("\t")) {
    const single = normalized.replace(/\n$/, "");
    return [[single]];
  }
  const rows: string[][] = [];
  let cells: string[] = [];
  let current = "";
  let inQuotes = false;
  const pushCell = (): void => {
    cells.push(current);
    current = "";
  };
  const pushRow = (): void => {
    pushCell();
    rows.push(cells);
    cells = [];
  };
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === "\t") {
      pushCell();
    } else if (ch === "\n") {
      pushRow();
    } else {
      current += ch;
    }
  }
  pushRow();
  while (
    rows.length > 1 &&
    rows[rows.length - 1]!.length === 1 &&
    rows[rows.length - 1]![0] === ""
  ) {
    rows.pop();
  }
  return rows;
}

/** 单元格网格 → 剪贴板 TSV（#2367）；含 `\t` / `\n` / `"` 的字段加引号转义。 */
export function toClipboardTsv(grid: string[][]): string {
  return grid
    .map((row) =>
      row
        .map((cell) =>
          /[\t\n"]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell,
        )
        .join("\t"),
    )
    .join("\n");
}

function cellSpans(
  line: string,
  lineStart: number,
  row: number,
  active: CellActivity,
): CellSpan[] {
  const spans: CellSpan[] = [];
  const pipes: number[] = [];
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === "|") pipes.push(i);
  }
  for (let k = 0; k + 1 < pipes.length; k += 1) {
    let start = pipes[k] + 1;
    let end = pipes[k + 1];
    while (start < end && /\s/.test(line[start])) start += 1;
    while (end > start && /\s/.test(line[end - 1])) end -= 1;
    const from = lineStart + start;
    spans.push({
      row,
      col: k,
      from,
      to: lineStart + end,
      active: isActive(active, from, lineStart + end),
    });
  }
  return spans;
}

/** 光标占据的文档范围，用于标记活动单元格。 */
interface CellActivity {
  from: number;
  to: number;
  active: boolean;
}

function isActive(activity: CellActivity, from: number, to: number): boolean {
  if (!activity.active) return false;
  if (activity.from < 0) return false;
  // 折叠光标也算在空单元格内（from === to）。
  return activity.from >= from && activity.from <= to && activity.to >= from;
}

/**
 * 解析列宽注释行的百分比。合法 = 整数、列数与 `columns` 一致、和为 100；
 * 否则返回 null（调用方回退均分）。纯函数，供单测与 `findTables` 共用。
 */
export function parseTableWidths(
  line: string,
  columns: number,
): number[] | null {
  if (columns <= 0) return null;
  const match = TABLE_WIDTHS_RE.exec(line.trim());
  if (!match) return null;
  const parts = match[1].split(",").map((p) => p.trim());
  if (parts.length !== columns) return null;
  const widths: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    widths.push(Number(part));
  }
  if (widths.reduce((a, b) => a + b, 0) !== 100) return null;
  return widths;
}

/** 把百分比整数数组序列化成注释行内容（不含首尾换行）。 */
function formatTableWidths(widths: number[]): string {
  return `<!-- table-widths: ${widths.join(",")} -->`;
}

export function findTables(
  text: string,
  activity: CellActivity = { from: -1, to: -1, active: false },
  hits: { from: number; to: number }[] = [],
): TableBlock[] {
  const lines = text.split("\n");
  const offsets: number[] = [];
  let acc = 0;
  for (const line of lines) {
    offsets.push(acc);
    acc += line.length + 1;
  }

  const tables: TableBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const isTable =
      TABLE_ROW_RE.test(lines[i]) &&
      i + 1 < lines.length &&
      TABLE_SEP_RE.test(lines[i + 1]);
    if (!isTable) {
      i += 1;
      continue;
    }

    let endLine = i + 1;
    while (
      endLine + 1 < lines.length &&
      TABLE_ROW_RE.test(lines[endLine + 1])
    ) {
      endLine += 1;
    }

    const header = splitCells(lines[i]);
    const rows: string[][] = [];
    for (let r = i + 2; r <= endLine; r += 1) rows.push(splitCells(lines[r]));

    const cells: CellSpan[] = cellSpans(lines[i], offsets[i], -1, activity);
    for (let r = i + 2; r <= endLine; r += 1) {
      cells.push(...cellSpans(lines[r], offsets[r], r - i - 2, activity));
    }

    // 列宽注释行在表头行上方（可隔空行，与预览侧 `tableWidthsBefore` 同口径）：
    // 并入被替换区间（`from` 上移到注释行），这样 buildTableMarkdown 重写整块时
    // 注释行一起更新，单元格偏移不受影响；同时注释行始终被 widget 覆盖，不会裸露。
    let from = offsets[i];
    let commentLine = i - 1;
    while (commentLine > 0 && lines[commentLine]!.trim() === "")
      commentLine -= 1;
    const widthsComment =
      commentLine >= 0
        ? parseTableWidths(lines[commentLine]!, header.length)
        : null;
    if (widthsComment) from = offsets[commentLine]!;

    const to = offsets[endLine] + lines[endLine].length;
    tables.push({
      index: tables.length,
      from,
      to,
      header,
      rows,
      cells,
      hits: hits.filter((h) => h.from < to && h.to > from),
      widths: widthsComment ?? contentColumnWidths(header, rows),
      aligns:
        parseAlignRow(lines[i + 1]).length === header.length
          ? parseAlignRow(lines[i + 1])
          : header.map(() => null),
    });
    i = endLine + 1;
  }
  return tables;
}

/**
 * 把文档偏移的命中区间换算成某单元格**显示文本**内的局部区间。
 *
 * 单元格文本 `text` 由 `splitCells`（trim）得到，`cell.from/to` 是它在文档里
 * 的范围；背景 span（`<span class="mdb-bg-*">…</span>`）包裹时显示文本是
 * `inner`，起点随包裹长度后移。命中区间与单元格求交后按此偏移换算，越界 /
 * 零宽 / 被背景包裹吃掉的区间丢弃。
 *
 * 纯函数——不碰 DOM——供 `TableWidget.buildCell` 与单测共用。
 */
export function cellHitRanges(
  text: string,
  cellFrom: number,
  cellTo: number,
  hits: { from: number; to: number }[],
): { from: number; to: number }[] {
  const background = parseCellBackground(text);
  const display = background ? background.inner : text;
  const displayStart = background ? text.indexOf(background.inner) : 0;

  const ranges: { from: number; to: number }[] = [];
  for (const hit of hits) {
    const from = Math.max(hit.from, cellFrom);
    const to = Math.min(hit.to, cellTo);
    if (from >= to) continue;
    const localFrom = from - cellFrom - displayStart;
    const localTo = to - cellFrom - displayStart;
    if (localFrom < 0 || localTo > display.length || localFrom >= localTo) {
      continue;
    }
    ranges.push({ from: localFrom, to: localTo });
  }
  return ranges.sort((a, b) => a.from - b.from);
}

/**
 * 重新解析文档并按序号定位某表格的某个单元格。
 *
 * flush **不能**复用 widget 构建时的偏移：同一批次里更早的写回已经移动了
 * 其后所有位置。查找因此走**当前**文档文本。
 */
export function tableCellRange(
  docText: string,
  tableIndex: number,
  row: number,
  col: number,
): { from: number; to: number } | null {
  const table = findTables(docText)[tableIndex];
  if (!table) return null;
  const cell = table.cells.find((c) => c.row === row && c.col === col);
  return cell ? { from: cell.from, to: cell.to } : null;
}

/**
 * 把 `total` px 拆成 `count` 列，宽度最多相差 1px，余数一次一像素地发完。
 * 纯函数——不碰 DOM——所以可单测，也能在 widget 还没测量时顶替布局。
 */
export function evenColumnWidths(count: number, total: number): number[] {
  if (count <= 0) return [];
  const base = Math.floor(total / count);
  const remainder = total - base * count;
  return Array.from(
    { length: count },
    (_, i) => base + (i < remainder ? 1 : 0),
  );
}

/** CJK 全角字符（含扩展 A / 兼容区）计 2 个显示单元，其余计 1。 */
const CJK_CHAR_RE = /[\u2e80-\u9fff\uf900-\ufaff]/;

/**
 * 单元格**可见文本**：剥掉外层 `mdb-bg-*` 背景 span，再去掉行内 markdown / HTML
 * 标记（粗斜体删除线、行内代码、下划线、文字色 span、链接、行内公式），只留
 * 真正占宽度的字符。`$…$` 的 tex 与 `[t](url)` 的 url 都不计入——它们渲染后
 * 分别是公式与链接文字。
 */
export function cellDisplayText(text: string): string {
  let inner = parseCellBackground(text)?.inner ?? text;
  // 放行标签（`<u>` / `mdb-color-*` span）整段剥壳，递归到内部文本。
  inner = inner.replace(
    /<(u|span class="mdb-color-(?:red|orange|yellow|green|cyan|blue|purple|gray)")>([\s\S]*?)<\/(?:u|span)>/g,
    (_m, _tag, body: string) => body,
  );
  // 链接 `[label](url)` → label；行内公式 `$tex$` → tex。
  inner = inner.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  inner = inner.replace(/\$([^$\n]*?)\$/g, "$1");
  // 强调 / 删除线 / 行内代码标记。
  inner = inner
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1");
  return inner;
}

/** 单元格显示宽度（单元数）：CJK 2、ASCII 1，按可见文本计。 */
export function measureCellWidth(text: string): number {
  const display = cellDisplayText(text);
  let width = 0;
  for (const char of display) width += CJK_CHAR_RE.test(char) ? 2 : 1;
  return width;
}

/**
 * 无列宽注释时的默认列宽：**以最少行数为目标**分配 100%。
 *
 * 旧策略取每列最宽单元格再按比例分，长列被 48 单元上限压平、且完全忽略换行
 * 行数——一张「长文本列 + 短文本列」的表会被压成高个子；某些本可压缩的短列还被
 * 无谓撑宽。这里在每列至少 `minPct`% 的约束下，用**连续**高度模型（不取 ceil）
 * 逐 1% 贪心加宽：某单元格在占比 `pct` 下的连续行数 = `units / max(1, pct *
 * totalUnits / 100)`，整表高度 = 各行（表头 + 各数据行）各列连续行数最大者之和。
 * 连续模型下长列边际恒为正、从不担当行最大的短列边际恰为 0，故预算只流向撑高
 * 表格的长列，短列被压到 `minPct`。
 *
 * 某行各列并列最大（无严格最大列）时单列加宽不降该行高度，此时只在「关键列」
 * （在某行取得行最大的列）间均衡发放剩余预算，绝不把预算匀给可压缩的短列；整表
 * 无内容时才退化为全列均分。最终返回整数百分比，和 = 100，每列 ≥ `minPct`。
 *
 * `totalUnits` 近似正文内容宽的单元数（默认 130 ≈ 1080px 内容宽）。纯函数——
 * 不碰 DOM——供 `contentColumnWidths`、`widthsAfterColumnDelete` 与单测共用。
 */
export function minRowsColumnWidths(
  header: string[],
  rows: string[][],
  totalUnits = 130,
): number[] {
  const count = header.length;
  if (count <= 0) return [];
  if (count === 1) return [100];

  const minPct = Math.min(12, Math.floor(100 / count));
  const units = (text: string): number => measureCellWidth(text);

  // 每列各单元格的显示宽度（含表头行，表头与正文同权）。
  const columnUnits: number[][] = [];
  for (let col = 0; col < count; col += 1) {
    const list = [units(header[col] ?? "")];
    for (const row of rows) list.push(units(row[col] ?? ""));
    columnUnits.push(list);
  }

  // 连续行数（不取 ceil）：贪心按它的边际选列。长列边际恒正；从不成为某行
  // 最大的短列边际恰为 0，预算不会流向本可压缩的短列。
  const continuousLines = (cellUnits: number, pct: number): number =>
    cellUnits / Math.max(1, (pct * totalUnits) / 100);

  const rowMaxes = (pcts: number[]): number[] => {
    const maxes: number[] = [];
    let headerMax = 0;
    for (let col = 0; col < count; col += 1) {
      headerMax = Math.max(
        headerMax,
        continuousLines(columnUnits[col]![0]!, pcts[col]!),
      );
    }
    maxes.push(headerMax);
    for (let r = 0; r < rows.length; r += 1) {
      let rowMax = 0;
      for (let col = 0; col < count; col += 1) {
        rowMax = Math.max(
          rowMax,
          continuousLines(columnUnits[col]![r + 1]!, pcts[col]!),
        );
      }
      maxes.push(rowMax);
    }
    return maxes;
  };

  const totalHeight = (pcts: number[]): number =>
    rowMaxes(pcts).reduce((sum, value) => sum + value, 0);

  const isCriticalColumn = (
    col: number,
    pcts: number[],
    maxes: number[],
  ): boolean => {
    for (let r = 0; r <= rows.length; r += 1) {
      if (
        continuousLines(columnUnits[col]![r]!, pcts[col]!) >=
        maxes[r]! - 1e-9
      ) {
        return true;
      }
    }
    return false;
  };

  const pcts = new Array<number>(count).fill(minPct);
  let budget = 100 - minPct * count;
  const EPS = 1e-12;
  while (budget > 0) {
    const base = totalHeight(pcts);
    let best = 0;
    let bestGain = -Infinity;
    for (let col = 0; col < count; col += 1) {
      pcts[col]! += 1;
      const gain = base - totalHeight(pcts);
      pcts[col]! -= 1;
      if (gain > bestGain) {
        bestGain = gain;
        best = col;
      }
    }
    if (bestGain > EPS) {
      pcts[best]! += 1;
      budget -= 1;
      continue;
    }
    // 无严格最大列（某行各列并列最大，或整表无内容）：只在关键列间均衡发放，
    // 绝不把预算匀给从不担当行最大的短列；整表无内容时才退化为全列均分。
    const maxes = rowMaxes(pcts);
    const pool: number[] = [];
    for (let col = 0; col < count; col += 1) {
      if (isCriticalColumn(col, pcts, maxes)) pool.push(col);
    }
    if (pool.length === 0) {
      for (let col = 0; col < count; col += 1) pool.push(col);
    }
    let target = pool[0]!;
    for (const col of pool) {
      if (pcts[col]! < pcts[target]!) target = col;
    }
    pcts[target]! += 1;
    budget -= 1;
  }
  return pcts;
}

/**
 * 无列宽注释时按内容估算列宽：以最少行数为目标（见 `minRowsColumnWidths`）。
 * `totalUnits` 可选，近似正文内容宽的单元数（默认 130 ≈ 1080px）。
 */
export function contentColumnWidths(
  header: string[],
  rows: string[][],
  totalUnits = 130,
): number[] {
  return minRowsColumnWidths(header, rows, totalUnits);
}

/**
 * 删除列后的列宽：并掉被删列的宽度，再按剩余列内容重算并归一到 100（用户④）。
 * 纯函数，供 `TableWidget.widthsAfterDelete` 与单测共用。
 */
export function widthsAfterColumnDelete(
  widths: number[],
  at: number,
  header: string[],
  rows: string[][],
): number[] {
  const next = [...widths];
  next.splice(at, 1);
  const recomputed = contentColumnWidths(header, rows);
  return recomputed.length === next.length ? recomputed : next;
}

/**
 * 把一列从 `from` 移到 `to`（插入语义：先摘出再插到 `to` 位置）。
 * `to` 会 clamp 到 `[0, count-1]`；`from` 越界时原样返回副本。
 * 纯函数，不改输入。
 */
export function moveArrayItem<T>(items: T[], from: number, to: number): T[] {
  const count = items.length;
  if (count === 0) return [...items];
  if (from < 0 || from >= count) return [...items];
  const target = Math.min(Math.max(to, 0), count - 1);
  if (target === from) return [...items];
  const next = [...items];
  const [picked] = next.splice(from, 1);
  next.splice(target, 0, picked!);
  return next;
}

/**
 * 列重排：表头 + 每行同索引单元格 + `widths` / `aligns` 一起移动。
 * 返回新数组，输入不被改动。
 */
export function moveColumnData(
  header: string[],
  rows: string[][],
  widths: number[],
  aligns: (Align | null)[],
  from: number,
  to: number,
): {
  header: string[];
  rows: string[][];
  widths: number[];
  aligns: (Align | null)[];
} {
  return {
    header: moveArrayItem(header, from, to),
    rows: rows.map((row) => moveArrayItem(row, from, to)),
    widths: moveArrayItem(widths, from, to),
    aligns: moveArrayItem(aligns, from, to),
  };
}

/** 行重排：整行按 `from` → `to` 移动。纯函数，不改输入。 */
export function moveRows(
  rows: string[][],
  from: number,
  to: number,
): string[][] {
  return moveArrayItem(rows, from, to);
}

/**
 * 拖拽缩略图的文本内容（#2289）。列：表头 + 每行同列单元格，换行连接；
 * 行：该行各单元格，用 ` · ` 连接。越界 / 空值一律回退成空串——缩略图只是
 * 拖拽中的视觉提示，不值得为它抛错。纯函数，供 `startBarDrag` 与单测共用。
 */
export function buildBarDragThumbText(
  kind: "col" | "row",
  from: number,
  header: string[],
  rows: string[][],
): string {
  if (kind === "col") {
    if (from < 0 || from >= header.length) return "";
    const lines = [header[from] ?? ""];
    for (const row of rows) lines.push(row[from] ?? "");
    return lines.join("\n");
  }
  const row = rows[from];
  if (!row) return "";
  return row.join(" · ");
}

/** 把各列权重分配到 100%，带最小占比并保证整数和为 100。 */
export function distributeColumnWidths(weights: number[]): number[] {
  const count = weights.length;
  if (count <= 0) return [];
  const total = weights.reduce((a, b) => a + b, 0) || count;
  const minPct = Math.min(12, Math.floor(100 / count));
  const pct = weights.map((w) =>
    Math.max(minPct, Math.round((w / total) * 100)),
  );
  let sum = pct.reduce((a, b) => a + b, 0);
  let guard = 0;
  while (sum !== 100 && guard < 1000) {
    const growing = sum < 100;
    let target = 0;
    for (let i = 1; i < pct.length; i += 1) {
      if (growing ? pct[i] < pct[target] : pct[i] > pct[target]) target = i;
    }
    pct[target] += growing ? 1 : -1;
    sum += growing ? 1 : -1;
    guard += 1;
  }
  return pct;
}

export function buildTableMarkdown(
  header: string[],
  rows: string[][],
  widths?: number[],
  aligns?: (Align | null)[],
): string {
  const headerLine = `| ${header.join(" | ")} |`;
  const sepCells =
    aligns && aligns.length === header.length
      ? header.map((_h, i) => formatAlignCell(aligns[i] ?? null))
      : header.map(() => "---");
  const sepLine = `| ${sepCells.join(" | ")} |`;
  const bodyLines = rows.map((row) => `| ${row.join(" | ")} |`);
  const columnWidths =
    widths && widths.length === header.length
      ? widths
      : evenColumnWidths(header.length, 100);
  return [
    formatTableWidths(columnWidths),
    headerLine,
    sepLine,
    ...bodyLines,
  ].join("\n");
}

export { renderCellText, sanitizeCellText } from "./cell-text";

/**
 * 在单元格**内层文本**上加 / 去一层开闭标记。已包裹则剥掉，未包裹则包上。
 * 纯函数，供 `applyInlineMark` 与单测共用。
 */
export function toggleMark(inner: string, open: string, close: string): string {
  const wrapped =
    inner.length > open.length + close.length &&
    inner.startsWith(open) &&
    inner.endsWith(close);
  if (wrapped) return inner.slice(open.length, -close.length);
  return `${open}${inner}${close}`;
}

/**
 * 在单元格**内层文本**上加 / 去文字色 span。`color` 为空表示清除：剥掉最外层
 * `mdb-color-*`（若有）。纯函数，供工具条 T 与单测共用。
 */
export function applyCellColor(inner: string, color: string): string {
  if (color === "") return stripCellColor(inner);
  const current = parseCellColor(inner);
  if (current?.color === color) return inner;
  if (current) {
    return `<span class="mdb-color-${color}">${current.inner}</span>`;
  }
  return `<span class="mdb-color-${color}">${inner}</span>`;
}

/**
 * 在单元格文本**外层**加 / 换 / 剥背景 span。`color` 为空表示清除：剥掉最外层
 * `mdb-bg-*`（若有）。背景 span 永远在最外，文字色 / 标记 / 公式 span 留在内层。
 * 纯函数，供工具条「背景」与单测共用。
 */
export function applyCellBackground(text: string, color: string): string {
  if (color === "") return stripCellBackground(text);
  const current = parseCellBackground(text);
  if (current?.colorClass === `mdb-bg-${color}`) return text;
  const inner = current ? current.inner : text;
  return `<span class="mdb-bg-${color}">${inner}</span>`;
}

/** 把 `mdb-bg-*` span 类映射到 `<td>` 背景类。 */
function cellBackgroundClass(colorClass: string): string {
  return colorClass.replace("mdb-bg-", "cm-table-cell-bg-");
}

/**
 * 表格单元格选区的进行中指针拖拽。
 *
 * 指针一到达另一个单元格 `moved` 就翻真，这正是区分拖拽（保留范围、不开
 * 编辑器）与普通点击（松手时打开编辑器）的依据。
 */
interface CellDragState {
  readonly tableIndex: number;
  readonly anchorRow: number;
  readonly anchorCol: number;
  moved: boolean;
}

const activeCellDrags = new Map<EditorView, CellDragState>();

/**
 * 进行中的列宽拖拽（#11）。与 `activeCellDrags` 同构：widget 在 CM6 更新时
 * 重建，热区监听器绑在旧 DOM 上会失效，所以状态存模块级。工具条渲染据此
 * 抑制，松手时清掉可能残留的单元格选区。
 */
const activeColumnResizes = new WeakSet<EditorView>();

/**
 * 行列条拖拽的进行中状态（列 / 行共用一个 map，同时只可能有一个拖拽）。
 *
 * 存模块级而不是 widget 里：widget 在 CM6 更新时会被重建，拖拽中重建会让
 * 绑在旧 DOM 上的监听器失效（同 `activeCellDrags` 的理由）。
 */
interface BarDragState {
  readonly view: EditorView;
  readonly tableIndex: number;
  readonly kind: "col" | "row";
  readonly from: number;
  readonly startX: number;
  readonly startY: number;
  active: boolean;
  target: number;
  line: HTMLElement | null;
  thumb: HTMLElement | null;
  readonly wrap: HTMLElement;
  /**
   * 本次拖拽是「扩选」还是「移动」（#2367 quiet 式）。
   * - `select`：从尚未选中的条起手，沿条拖动扩展整行 / 整列选区（quiet
   *   `Drag::Bars`）。松手落定为选区。
   * - `move`：从已选中的条起手，沿条移动整行 / 整列（既有行为，R-8）。
   * 起手时按「该条是否已在同型选区内」判定，与 quiet `bar_down` 同构。
   */
  readonly mode: "select" | "move";
  /** 扩选模式下的锚点（起手的行 / 列），head 随指针移动。 */
  readonly anchor: number;
  /** 起手时的修饰键（#2367 quiet 式 Shift 扩选 / ⌘ 加减）。 */
  readonly shiftKey: boolean;
  readonly platformKey: boolean;
}

const activeBarDrags = new Map<EditorView, BarDragState>();

/**
 * 清掉一次行列条拖拽留下的全部表面痕迹：插入线、wrap 类、data 标记、body 类。
 *
 * 抽成单一函数，让所有取消路径（pointerup / pointercancel / Escape / 窗口失焦 /
 * 指针落到表格外 / widget 重建）都走同一清理，避免某条路径漏清导致 2px 主色插入
 * 线残留（#2227）。
 */
function clearBarDragArtifacts(drag: BarDragState): void {
  drag.line?.remove();
  drag.thumb?.remove();
  drag.wrap.classList.remove(BAR_DRAG_CLASS.col, BAR_DRAG_CLASS.row);
  drag.wrap.removeAttribute(BAR_DRAG_DATA);
  document.body.classList.remove("cm-table-bar-dragging");
}

/** 清掉某视图的活动拖拽（若有）。返回是否真的清掉了。 */
function abortBarDrag(view: EditorView): boolean {
  const drag = activeBarDrags.get(view);
  if (!drag) return false;
  activeBarDrags.delete(view);
  clearBarDragArtifacts(drag);
  return true;
}

/**
 * 某行 / 列是否落在选区的行 / 列区间内（#2367）。用于判定「在已选中的条上
 * 起手 = 移动，未选中的条上起手 = 扩选」，与 quiet `bar_down` 同构。
 */
function barIndexInRange(
  selection: CellSelection,
  kind: "col" | "row",
  index: number,
): boolean {
  const rect = cellRect(selection);
  if (kind === "col") return index >= rect.minCol && index <= rect.maxCol;
  return index >= rect.minRow && index <= rect.maxRow;
}

/** `[from, to]` 闭区间展开成升序索引数组（from/to 任意先后）。 */
function rangeIndices(from: number, to: number): number[] {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const out: number[] = [];
  for (let i = lo; i <= hi; i += 1) out.push(i);
  return out;
}

/**
 * 按指针位置求目标插入索引：取最近边界的安全侧。
 * 列用 `clientX`、行用 `clientY`；`boundaries[i]` 是第 i 列前 / 第 i 行上的边界，
 * 共 count+1 条。返回 clamp 到 `[0, count]` 的插入位置。
 */
function insertionIndexAt(
  pointer: number,
  boundaries: readonly number[],
): number {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < boundaries.length; i += 1) {
    const dist = Math.abs(pointer - boundaries[i]!);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

/**
 * 按指针位置求「指针落在哪根条」：条 i 覆盖 `[boundaries[i], boundaries[i+1])`，
 * 共 count 根。扩选模式的 head 用它而不是插入位——条带中心常落在两条边界正中，
 * 插入位会因平局偏一格（第四轮反馈的拖拽错位）。
 */
function barIndexAt(
  pointer: number,
  boundaries: readonly number[],
  count: number,
): number {
  for (let i = 0; i < count; i += 1) {
    const left = boundaries[i]!;
    const right = boundaries[i + 1] ?? left;
    if (pointer < right) return i;
  }
  return count - 1;
}

/** 拖拽中给 wrap 打的标记，供 CSS 显示抓取态。 */
const BAR_DRAG_CLASS = {
  col: "cm-table-col-bar-dragging",
  row: "cm-table-row-bar-dragging",
} as const;

/** 拖拽中 wrap 上的 data 标记：CSS 用它把整表光标压成 grabbing（含单元格）。 */
const BAR_DRAG_DATA = "data-bar-dragging";

/**
 * 暂存的单元格文本，按视图再按 `tableIndex:row:col` 存。
 *
 * 存在视图上而不是 widget 里，因为 CM6 在更新时重建 widget DOM——以及 widget
 * 实例；能跨重建存活的暂存不能。
 */
interface PendingCell {
  tableIndex: number;
  row: number;
  col: number;
  text: string;
}

const dirtyCells = new WeakMap<EditorView, Map<string, PendingCell>>();

const externalFlushWired = new WeakSet<EditorView>();

/** 已接线单元格批量操作（复制/剪切/粘贴/删除）的视图。 */
const tableClipboardWired = new WeakSet<EditorView>();

/**
 * 某视图当前渲染的 widget 实例。指针动作是**委托**的（见
 * `installTablePointer`），因为 widget——及其内部每个节点——在 CM6 的 mousedown
 * 处理期间被重建，这会让绑在单个元素上的监听器所依附的节点被分离（#492）。
 */
const liveTableWidgets = new WeakMap<EditorView, TableWidget>();

/**
 * 某视图当前渲染的**全部**表格 widget。document 捕获委托要按指针位置命中
 * 正确的那张表——只存「最后渲染的一张」时，多表格文档里点击非最后一张的
 * 条带会查错 widget（`barHitAt` 落在另一张表的几何上，返回 null），拖拽
 * 无反应（第四轮反馈「一次能选中，下一次无法选中」的剩余 race）。
 */
const liveTableWidgetsAll = new WeakMap<EditorView, Set<TableWidget>>();

function registerLiveTableWidget(view: EditorView, widget: TableWidget): void {
  liveTableWidgets.set(view, widget);
  let set = liveTableWidgetsAll.get(view);
  if (!set) {
    set = new Set<TableWidget>();
    liveTableWidgetsAll.set(view, set);
  }
  set.add(widget);
}

function unregisterLiveTableWidget(
  view: EditorView,
  widget: TableWidget,
): void {
  const set = liveTableWidgetsAll.get(view);
  if (!set) return;
  set.delete(widget);
  if (set.size === 0) liveTableWidgetsAll.delete(view);
  // 「最后渲染」语义：被删的正是当前记录的那张时，用集合里剩下的任意一张顶上，
  // 避免 `liveTableWidget(view)` 返回已销毁实例。
  if (liveTableWidgets.get(view) === widget) {
    const next = set.values().next().value as TableWidget | undefined;
    if (next) liveTableWidgets.set(view, next);
    else liveTableWidgets.delete(view);
  }
}

/** 某视图当前渲染的表格 widget（测试 / 调试用）。 */
export function liveTableWidget(view: EditorView): TableWidget | null {
  return liveTableWidgets.get(view) ?? null;
}

const tablePointerWired = new WeakSet<EditorView>();

/** 已排队 flush 的视图——避免落定点堆叠定时器。 */
const flushScheduled = new WeakSet<EditorView>();

/** 派发中的视图——让更新期间的重入 flush 成为无操作。 */
const flushingViews = new WeakSet<EditorView>();

/**
 * 把 flush 排到下一个宏任务。
 *
 * CM6 正在 update 时派发是非法的——会抛「Calls to EditorView.update are not
 * allowed while an update is in progress」——而 widget/plugin 的拆除钩子正好在
 * 那里运行。延后让暂存文本在下一个 tick 发出，而不是被 catch 吞掉。
 */
export function scheduleTableFlush(view: EditorView): void {
  if (flushScheduled.has(view)) return;
  flushScheduled.add(view);
  setTimeout(() => {
    flushScheduled.delete(view);
    flushDirtyTables(view);
  }, 0);
}

/**
 * 用一个事务把每个暂存单元格写回文档。
 *
 * 有事务派发时返回 true。可从任何落定点安全调用（没有脏数据时也无操作），
 * 这正是让多个监听器竞争而不重复写入的原因。
 */
export function flushDirtyTables(view: EditorView): boolean {
  const pending = dirtyCells.get(view);
  if (!pending || pending.size === 0 || flushingViews.has(view)) return false;

  const docText = view.state.doc.toString();
  const changes: { from: number; to: number; insert: string }[] = [];
  for (const cell of pending.values()) {
    const range = tableCellRange(docText, cell.tableIndex, cell.row, cell.col);
    if (!range) continue;
    const insert = sanitizeCellText(cell.text);
    if (insert === docText.slice(range.from, range.to)) continue;
    changes.push({ from: range.from, to: range.to, insert });
  }

  if (changes.length === 0) {
    pending.clear();
    return false;
  }

  // CM6 要求升序、不重叠的变更。单元格永不重叠，所以按起点排序就够。
  changes.sort((a, b) => a.from - b.from);
  flushingViews.add(view);
  const scroller = view.scrollDOM;
  const scrollTop = scroller.scrollTop;
  try {
    // 单元格编辑时 CM6 选区可能还停在文档别处（例如底部标注块）；直接派发
    // 提交事务会把那个陈旧选区记进历史，随后恢复/撤销快捷键就把光标和视口
    // 带到旧位置。先把选择锚到首个改动单元格（不进历史），撤销就会回到表格处。
    const anchor = changes[0]!.from;
    const main = view.state.selection.main;
    if (main.anchor !== anchor || main.head !== anchor) {
      view.dispatch({
        selection: { anchor },
        annotations: Transaction.addToHistory.of(false),
        scrollIntoView: false,
      });
    }
    view.dispatch({ changes, scrollIntoView: false });
  } catch {
    // 只在更新周期内可达：保留暂存文本，等 CM6 空闲后由延后的 flush 重试。
    scheduleTableFlush(view);
    return false;
  } finally {
    flushingViews.delete(view);
    if (scroller.scrollTop !== scrollTop) scroller.scrollTop = scrollTop;
  }
  pending.clear();
  return true;
}

function markDirty(
  view: EditorView,
  tableIndex: number,
  row: number,
  col: number,
  text: string,
): void {
  let pending = dirtyCells.get(view);
  if (!pending) {
    pending = new Map<string, PendingCell>();
    dirtyCells.set(view, pending);
  }
  pending.set(`${tableIndex}:${row}:${col}`, { tableIndex, row, col, text });
}

function clearDirty(
  view: EditorView,
  tableIndex: number,
  row: number,
  col: number,
): void {
  dirtyCells.get(view)?.delete(`${tableIndex}:${row}:${col}`);
}

// --- 单元格级写回（合并 / 背景）---------------------------------------------

/**
 * 按存储的选区切换每个活动单元格的 `.cm-table-cell-selected`。在原始拖拽事件
 * 后调用（没有 CM6 事务），让范围立刻高亮；`buildCell`/`updateDOM` 在重建后
 * 重新应用它。
 */
export function paintCellSelection(view: EditorView): void {
  const selection = getCellSelection(view);
  const tables = view.dom.querySelectorAll<HTMLTableElement>("table.cm-table");
  tables.forEach((table) => {
    const tableIndex = Number(table.dataset.tableIndex ?? "-1");
    const cells = table.querySelectorAll<HTMLElement>(
      "th[data-row], td[data-row]",
    );
    cells.forEach((cell) => {
      const row = Number(cell.dataset.row);
      const col = Number(cell.dataset.col);
      const selected =
        selection !== null &&
        selection.tableIndex === tableIndex &&
        isCellInSelection(selection, row, col);
      cell.classList.toggle("cm-table-cell-selected", selected);
      // 整行 / 整列选区用不同类（#2367）：视觉上与单元格矩形区分。
      const kind =
        selection?.tableIndex === tableIndex
          ? (selection.kind ?? "range")
          : "range";
      cell.classList.toggle(
        "cm-table-row-selected",
        selected && kind === "rows",
      );
      cell.classList.toggle(
        "cm-table-col-selected",
        selected && kind === "cols",
      );
    });
    const rowCount = table.tBodies[0]?.rows.length ?? 0;
    const colCount = table.tHead?.rows[0]?.cells.length ?? 0;
    let showDelete = false;
    if (
      selection &&
      selection.tableIndex === tableIndex &&
      selection.explicit
    ) {
      const rect = cellRect(selection);
      const fullColumn =
        rect.minRow === -1 &&
        rect.maxRow === rowCount - 1 &&
        rect.minCol === rect.maxCol;
      const fullRow =
        rect.minCol === 0 &&
        rect.maxCol === colCount - 1 &&
        rect.minRow === rect.maxRow;
      showDelete = (fullColumn || fullRow) && !(fullColumn && colCount <= 1);
    }
    if (!showDelete) {
      table
        .closest(".cm-table-wrap")
        ?.querySelectorAll(".cm-table-selection-delete")
        .forEach((node) => node.remove());
    }
    if (!selection) {
      closeCellSelectionCapsule();
      table
        .closest(".cm-table-wrap")
        ?.querySelectorAll(".cm-table-toolbar, .cm-table-selection-delete")
        .forEach((node) => node.remove());
    }
  });
}

/**
 * 视图选区变化时重绘选区类的 ViewPlugin。与工具条分开，这样即使工具条没挂载
 * 高亮也能工作。
 */
export function tableCellSelectionPainter(): Extension {
  return ViewPlugin.fromClass(
    class {
      private readonly unsubscribe: () => void;

      constructor(private readonly view: EditorView) {
        this.unsubscribe = subscribeCellSelection(view, () =>
          paintCellSelection(view),
        );
      }

      destroy(): void {
        this.unsubscribe();
        activeCellDrags.delete(this.view);
        activeColumnResizes.delete(this.view);
        abortBarDrag(this.view);
      }
    },
  );
}

/** 该表格的列数（用于 Tab 右移时判断是否换行）。 */
function widgetColumns(view: EditorView, tableIndex: number): number {
  const table = view.dom.querySelector(
    `.cm-table[data-table-index="${tableIndex}"]`,
  );
  const firstRow = table?.querySelector("tr");
  return firstRow ? firstRow.querySelectorAll("th, td").length : 0;
}

/**
 * 打开某单元格的 WYSIWYG `contenteditable` 编辑器。
 *
 * 模块作用域（不是 widget 闭包），因为点击是在**文档** mouseup 上解析的：
 * widget 可能在 mousedown 捕获期间已重建，所以活动单元格按行/列查找，而不是
 * 通过捕获的 DOM 节点。
 *
 * 编辑器是一个 `contenteditable` 区域，`innerHTML = renderCellText(raw)`——
 * 与显示态同一条渲染源，所以点击单元格不再塌成单行源码：粗/斜/下划线/代码/
 * 链接/颜色/背景/公式按所见样式显示并编辑，长内容按列宽**视觉换行**。提交时
 * `cellDomToMarkdown` 把 DOM 序列化回受控 markdown 子集，走既有 dirty/flush
 * 路径；原文仍是真相源。IME / 撤销 / 选区走 contenteditable 原生能力。
 */
/**
 * 单元格胶囊（5.1）：单元格 `contenteditable` 内出现选区时的复用工具条。
 * 只挂 contenteditable 安全的动作（行内格式 + 复制 + 颜色面板）；块级/文档级
 * 动作（对齐/转换/AI）不进单元格（与 #744 菜单裁决一致）。
 * 生命周期：选区塌陷或单元格提交/拆除时销毁；按钮 pointerdown 阻默认防丢选区。
 */
let cellCapsule: ReturnType<typeof createCapsuleToolbar> | null = null;
let cellCapsuleAnchor: HTMLElement | null = null;
/** 表格选区胶囊（#2146）句柄与其所属视图；同一视图只保留一个。 */
let cellSelectionCapsule: ReturnType<typeof createCapsuleToolbar> | null = null;
let cellCapsuleView: EditorView | null = null;
/** 已挂载胶囊的选区签名；选区变化时重建，resize 时不变则复用。 */
let cellCapsuleSignature = "";

function closeCellCapsule(): void {
  cellCapsule?.destroy();
  cellCapsule = null;
  cellCapsuleAnchor = null;
}

/** 销毁表格选区胶囊（#2146）；模块级，供 openCellEditor 等模块函数调用。 */
function closeCellSelectionCapsule(): void {
  cellSelectionCapsule?.destroy();
  cellSelectionCapsule = null;
  cellCapsuleView = null;
  cellCapsuleSignature = "";
}

function wrapCellSelection(
  kind: "font" | "background",
  className: string,
  onStage: () => void,
): void {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
  const range = sel.getRangeAt(0);
  if (kind === "background" && cellCapsuleAnchor) {
    cellCapsuleAnchor.dataset.cellBg =
      className === "" ? undefined : (className ?? undefined);
    onStage();
    return;
  }
  if (className === "") {
    // 恢复默认：脱掉选区首层的 mdb span。
    const startEl =
      range.startContainer instanceof HTMLElement
        ? range.startContainer
        : range.startContainer.parentElement;
    const span = startEl?.closest('span[class^="mdb-color-"]');
    if (span && span.textContent === range.toString()) {
      const parent = span.parentNode;
      if (parent) {
        while (span.firstChild) parent.insertBefore(span.firstChild, span);
        parent.removeChild(span);
      }
      onStage();
      return;
    }
    return;
  }
  canonicalizeTextRange(range);
  if (range.collapsed) return;
  wrapSelectedRange(
    range,
    () => {
      const span = document.createElement("span");
      span.className = className;
      return span;
    },
    false,
  );
  onStage();
}

/**
 * 把**选区相交**的嵌套 `<u>` 归一成单条：嵌套 / 重复的 `<u>` 会产生两条下划线
 * （一条来自元素本身、一条来自嵌套），序列化再渲染就成了「一横一波」（#20）。
 *
 * 作用域严格限定在 `range`：只合并与选区相交的 `<u>` 对，选区外的 `<u>` 一律
 * 不碰——否则给纯文本选区加下划线会顺手剥掉单元格里所有无关的 `<u>`。
 *
 * 做法：从 `startContainer` / `endContainer` 向上走到公共祖先，收集这条链上每个
 * 被 `range.intersectsNode` 命中的 `<u>`（含两端容器本身若是 `<u>`）；只在这些
 * `<u>` 之间按「祖先—后代」合并，把内层 style 并入外层后剥掉内层壳。
 */
/** 按 <u> 的 text-decoration-style 同步 cm-underline-* 类（自绘线型才需要）。 */
const UNDERLINE_CUSTOM_CLASS_VALUES = new Set([
  "hollow-dot",
  "filled-dot",
  "sketch-pencil",
  "sketch-marker",
]);

function syncUnderlineClass(u: HTMLElement): void {
  const style = /text-decoration-style:\s*([\w-]+)/.exec(
    u.getAttribute("style") ?? "",
  )?.[1];
  for (const cls of [...u.classList]) {
    if (cls.startsWith("cm-underline-")) u.classList.remove(cls);
  }
  if (style && UNDERLINE_CUSTOM_CLASS_VALUES.has(style)) {
    u.classList.add(`cm-underline-${style}`);
  }
}

/**
 * 用 `makeU()` 包裹 `range` 的选中内容，作为 `surroundContents` 的兜底。
 *
 * `surroundContents` 要求选区是「单个元素的完整内容」，跨节点 / 部分节点的选区
 * （多行 `<br>`、跨 `<u>` 边界）会抛错。这里改为 `extractContents` 一次取出全部
 * 选中内容（它总是成功），把取出的顶层节点按「是否已被 `<u>` 包裹」分成连续
 * 片段：已包裹的片段原样保留，未包裹的片段各自裹一层 `<u>`。片段按原顺序插回
 * 选区起点，段间未被选中的节点不受影响。
 */
/**
 * 把选区边界收紧到实际覆盖文本的首尾：WebKit 拖选跨文本节点时，起点可能落在
 * 前一个文本节点末尾（选中字符数为 0），直接 `surroundContents` 会因「部分包含
 * 元素」抛 InvalidStateError。先剥掉零宽边界，选区落在单文本节点时可走原生
 * surround；跨节点时再走 extract/insert 兜底。
 */
function canonicalizeTextRange(range: globalThis.Range): void {
  if (range.collapsed) return;
  const root = range.commonAncestorContainer;
  if (root.nodeType === Node.TEXT_NODE) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let first: { node: Text; offset: number } | null = null;
  let last: { node: Text; offset: number } | null = null;
  let node = walker.nextNode();
  while (node) {
    const text = node as Text;
    if (range.intersectsNode(text)) {
      const start =
        text === range.startContainer
          ? Math.max(0, Math.min(range.startOffset, text.length))
          : 0;
      const end =
        text === range.endContainer
          ? Math.max(0, Math.min(range.endOffset, text.length))
          : text.length;
      if (start < end) {
        if (!first) first = { node: text, offset: start };
        last = { node: text, offset: end };
      }
    }
    node = walker.nextNode();
  }
  if (first && last) {
    try {
      range.setStart(first.node, first.offset);
      range.setEnd(last.node, last.offset);
    } catch {
      // 节点在读取期间失效时保留原选区。
    }
  }
}

/** 浏览器 Range 边界 → 编辑层纯文本偏移，用于 DOM 变动后恢复相同选区。 */
function rangeTextOffset(
  root: HTMLElement,
  container: Node,
  offset: number,
): number {
  try {
    const pre = document.createRange();
    pre.selectNodeContents(root);
    pre.setEnd(container, offset);
    return pre.toString().length;
  } catch {
    return 0;
  }
}

const isUnderlineElement = (node: Node): boolean =>
  node.nodeType === Node.ELEMENT_NODE &&
  (node as Element).tagName.toLowerCase() === "u";

/**
 * 用 `make()` 包裹选区内容。
 *
 * 优先 `surroundContents`；跨节点失败时 `extractContents` 后在原位置
 * `insertNode`，再把 range 重置为覆盖新插入内容（调用方会用它恢复浏览器
 * 选区）。`preserveUnderline` 为真时，已在 `<u>` 内的片段原样保留，避免
 * 对已有下划线再套一层 `<u>`。
 */
function wrapSelectedRange(
  range: globalThis.Range,
  make: () => HTMLElement,
  preserveUnderline: boolean,
): void {
  try {
    range.surroundContents(make());
    return;
  } catch {
    // 跨越元素边界（颜色 span / 多行 <br> / 已有 <u>）：走 extract + insert。
  }
  const taken = range.extractContents();
  const out = document.createDocumentFragment();
  if (!preserveUnderline) {
    const wrapper = make();
    wrapper.appendChild(taken);
    out.appendChild(wrapper);
  } else {
    let segment: HTMLElement | null = null;
    const flush = (): void => {
      if (segment) {
        out.appendChild(segment);
        segment = null;
      }
    };
    for (const node of [...taken.childNodes]) {
      if (isUnderlineElement(node)) {
        flush();
        out.appendChild(node);
      } else {
        if (!segment) segment = make();
        segment.appendChild(node);
      }
    }
    flush();
  }
  const inserted = [...out.childNodes];
  if (inserted.length === 0) return;
  range.insertNode(out);
  const firstNode = inserted[0]!;
  const lastNode = inserted[inserted.length - 1]!;
  try {
    range.setStartBefore(firstNode);
    range.setEndAfter(lastNode);
  } catch {
    // 保留插入结果，选区退回浏览器默认即可。
  }
}

/** `<u>` 内容在 editor 纯文本中的起止偏移（与 rangeTextOffset 同口径）。 */
function underlineTextBounds(
  editor: HTMLElement,
  u: HTMLElement,
): { from: number; to: number } {
  const from = rangeTextOffset(editor, u, 0);
  const contents = document.createRange();
  contents.selectNodeContents(u);
  return { from, to: from + contents.toString().length };
}

/** 在 offset 处把 `<u>` 切成左右两个同样式元素；仅处理严格落在内容内部的边界。 */
function splitUnderlineAtOffset(
  editor: HTMLElement,
  u: HTMLElement,
  offset: number,
): boolean {
  const bounds = underlineTextBounds(editor, u);
  if (offset <= bounds.from || offset >= bounds.to) return false;
  const point = textNodeAt(u, offset - bounds.from);
  if (point.node === u || !u.contains(point.node)) return false;
  const after = document.createRange();
  after.selectNodeContents(u);
  try {
    after.setStart(point.node, point.offset);
  } catch {
    return false;
  }
  let fragment: DocumentFragment;
  try {
    fragment = after.extractContents();
  } catch {
    return false;
  }
  const right = u.cloneNode(false) as HTMLElement;
  right.appendChild(fragment);
  const parent = u.parentNode;
  if (!parent) return false;
  parent.insertBefore(right, u.nextSibling);
  return true;
}

/**
 * 把与选区边界相交的 `<u>` 沿边界拆开，使每个 `<u>` 要么完整选中、要么完整在
 * 选区外。拆分后选区内已有 `<u>` 可整体改样式，选区外部分保留原样式。
 */
function splitUnderlinesAtSelection(
  editor: HTMLElement,
  start: number,
  end: number,
): void {
  for (let guard = 0; guard < 64; guard += 1) {
    let changed = false;
    for (const u of Array.from(editor.querySelectorAll("u"))) {
      const { from, to } = underlineTextBounds(editor, u);
      for (const boundary of [start, end]) {
        if (boundary > from && boundary < to) {
          if (splitUnderlineAtOffset(editor, u, boundary)) {
            changed = true;
            break;
          }
        }
      }
      if (changed) break;
    }
    if (!changed) break;
  }
}

/** 纯文本偏移 → 文本节点边界。start 偏向后一个字符，end 偏向前一个字符。 */
function textPointAtOffset(
  editor: HTMLElement,
  offset: number,
  prefer: "start" | "end",
): { node: Node; offset: number } {
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  let remaining = offset;
  let lastText: Text | null = null;
  let node = walker.nextNode() as Text | null;
  while (node) {
    const len = node.data.length;
    if (len > 0) {
      const hit =
        prefer === "start"
          ? remaining < len
          : remaining > 0 && remaining <= len;
      if (hit) return { node, offset: Math.max(0, remaining) };
      remaining -= len;
      lastText = node;
    }
    node = walker.nextNode() as Text | null;
  }
  if (lastText) {
    return {
      node: lastText,
      offset: prefer === "end" ? lastText.data.length : 0,
    };
  }
  return { node: editor, offset: 0 };
}

function rangeFromTextOffsets(
  editor: HTMLElement,
  start: number,
  end: number,
): globalThis.Range {
  const range = document.createRange();
  const startPoint = textPointAtOffset(editor, start, "start");
  const endPoint = textPointAtOffset(editor, end, "end");
  try {
    range.setStart(startPoint.node, startPoint.offset);
    range.setEnd(endPoint.node, endPoint.offset);
  } catch {
    range.selectNodeContents(editor);
    range.collapse(true);
  }
  return range;
}

/** 选区中尚未被 `<u>` 包裹的纯文本片段（按文本偏移返回连续区间）。 */
function selectedPlainTextRuns(
  editor: HTMLElement,
  start: number,
  end: number,
): Array<{ from: number; to: number }> {
  const runs: Array<{ from: number; to: number }> = [];
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  let offset = 0;
  let node = walker.nextNode() as Text | null;
  while (node) {
    const len = node.data.length;
    const nodeFrom = offset;
    const nodeTo = offset + len;
    offset = nodeTo;
    if (len === 0 || nodeTo <= start || nodeFrom >= end) {
      node = walker.nextNode() as Text | null;
      continue;
    }
    const from = Math.max(start, nodeFrom);
    const to = Math.min(end, nodeTo);
    if (from >= to) {
      node = walker.nextNode() as Text | null;
      continue;
    }
    const inUnderline = Boolean(node.parentElement?.closest("u"));
    if (!inUnderline) {
      const last = runs[runs.length - 1];
      if (last && last.to === from) last.to = to;
      else runs.push({ from, to });
    }
    node = walker.nextNode() as Text | null;
  }
  return runs;
}

function patchUnderlineElementStyle(
  u: HTMLElement,
  patch: { style?: string; color?: string },
): void {
  const parts = (u.getAttribute("style") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => U_STYLE_PART_RE.test(part));
  if (patch.style) {
    const kept = parts.filter(
      (part) => !part.startsWith("text-decoration-style:"),
    );
    kept.push(`text-decoration-style:${patch.style}`);
    parts.length = 0;
    parts.push(...kept);
  }
  if (patch.color) {
    const kept = parts.filter(
      (part) => !part.startsWith("text-decoration-color:"),
    );
    kept.push(`text-decoration-color:${patch.color}`);
    // 自绘线型从 --u-color 取色（currentColor 不跟随 text-decoration-color，#2461）
    kept.push(`--u-color:${patch.color}`);
    parts.length = 0;
    parts.push(...kept);
  }
  if (parts.length > 0) u.setAttribute("style", parts.join(";"));
  else u.removeAttribute("style");
  syncUnderlineClass(u);
}

function normalizeUnderline(range: globalThis.Range): void {
  const boundary = (node: Node): HTMLElement | null =>
    node instanceof HTMLElement ? node : (node.parentElement ?? null);

  const startEl = boundary(range.startContainer);
  const endEl = boundary(range.endContainer);
  if (!startEl || !endEl) return;

  const chain = (el: HTMLElement): HTMLElement[] => {
    const out: HTMLElement[] = [];
    for (let node: HTMLElement | null = el; node; node = node.parentElement) {
      if (node.tagName.toLowerCase() !== "u") continue;
      if (range.intersectsNode(node)) out.push(node);
    }
    return out;
  };
  const fromStart = chain(startEl);
  const fromEnd = chain(endEl);

  const candidates = new Set<HTMLElement>([...fromStart, ...fromEnd]);
  // 全选时起点 / 终点在编辑器根，祖先链为空，range 内部的嵌套 `<u>` 会漏网
  // （每层各画一条自绘线）。公共祖先子树里、被 range 命中的 `<u>` 一并纳入。
  const rootEl = boundary(range.commonAncestorContainer);
  if (rootEl) {
    for (const u of rootEl.querySelectorAll<HTMLElement>("u")) {
      if (range.intersectsNode(u)) candidates.add(u);
    }
  }

  const ordered = [...candidates].sort((a, b) => {
    const rel = a.compareDocumentPosition(b);
    return rel & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
  });

  for (const inner of ordered) {
    let outer: HTMLElement | null = inner.parentElement;
    while (
      outer &&
      outer.tagName.toLowerCase() === "u" &&
      !candidates.has(outer)
    ) {
      outer = outer.parentElement;
    }
    if (!outer || outer === inner) continue;
    if (outer.tagName.toLowerCase() !== "u") continue;

    const outerStyle = outer.getAttribute("style") ?? "";
    const innerStyle = inner.getAttribute("style") ?? "";
    if (innerStyle && !outerStyle) outer.setAttribute("style", innerStyle);
    const parent = inner.parentNode;
    if (!parent) continue;
    while (inner.firstChild) parent.insertBefore(inner.firstChild, inner);
    parent.removeChild(inner);
    candidates.delete(inner);
  }
}

function openCellCapsule(
  view: EditorView,
  editor: HTMLElement,
  onStage: () => void,
  onBeforeMutate?: () => void,
): void {
  if (cellCapsuleAnchor === editor && cellCapsule) return;
  closeCellCapsule();
  cellCapsuleAnchor = editor;
  // 同一格上只允许一个工具条：文本编辑胶囊打开时无条件摘掉可能残留的旧表格
  // 工具条 DOM（#12；旧 cm-table-toolbar 已废弃，路径保留兼容历史残留）。
  editor
    .closest(".cm-table-wrap")
    ?.querySelector(".cm-table-toolbar")
    ?.remove();
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
  const rect = sel.getRangeAt(0).getBoundingClientRect();
  const runCmd = (cmd: string) => () => {
    editor.focus({ preventScroll: true });
    // styleWithCSS=false：让 bold/italic/strikeThrough 产出语义标签（<b>/<i>/
    // <s>），序列化才能稳定映射回 markdown；默认 true 会产出
    // `<span style="font-weight:bold">`，旧序列化会把它丢掉（#21）。
    try {
      document.execCommand("styleWithCSS", false, "false");
    } catch {
      // 老浏览器不支持时忽略；序列化仍会兜底识别 style span。
    }
    onBeforeMutate?.();
    document.execCommand(cmd);
    onStage();
  };
  const readDomUnderline = (): { style?: string; color?: string } => {
    const current = window.getSelection();
    if (!current || current.rangeCount === 0) return {};
    const range = current.getRangeAt(0);
    const startNode = range.startContainer;
    const startEl =
      startNode instanceof HTMLElement ? startNode : startNode.parentElement;
    const u =
      startEl?.closest("u") ??
      Array.from(editor.querySelectorAll("u")).find((node) =>
        range.intersectsNode(node),
      );
    if (!u) return {};
    const styleAttr = u.getAttribute("style") ?? "";
    return {
      // 裸 <u> 即默认实线（#2727）：无 style 属性时回落 solid，与「无 <u>」
      // 返回 {} 区分开，避免面板对无下划线选区误高亮。
      style:
        /text-decoration-style:\s*([\w-]+)/.exec(styleAttr)?.[1] ?? "solid",
      color: /text-decoration-color:\s*(#[0-9a-fA-F]{3,8})/.exec(
        styleAttr,
      )?.[1],
    };
  };
  let underlineState = readDomUnderline();

  // 下划线样式面板（正文 3.1 同款）：单元格是 contenteditable，patch 走 DOM
  // 而不是 CM 事务——命中选区首层的 `<u>` 改写 style 属性，未命中则包裹选区。
  const underlineRun = (
    patch: { style?: string; color?: string } | "restore",
  ): void => {
    const current = window.getSelection();
    if (!current || current.rangeCount === 0 || current.isCollapsed) return;
    const range = current.getRangeAt(0);
    canonicalizeTextRange(range);
    if (range.collapsed) return;
    const selectedStart = rangeTextOffset(
      editor,
      range.startContainer,
      range.startOffset,
    );
    const selectedEnd = rangeTextOffset(
      editor,
      range.endContainer,
      range.endOffset,
    );
    // 命中所有与选区相交的 `<u>`（嵌套 / 多段都算）：WebKit 拖选的起点可能
    // 在 span 文本末尾，单靠 closest 会漏掉；恢复也须一次剥干净。
    const targets = Array.from(editor.querySelectorAll("u")).filter((node) =>
      range.intersectsNode(node),
    );
    if (targets.length === 0 && patch === "restore") return;
    onBeforeMutate?.();
    if (patch === "restore") {
      // 内层先剥再剥外层，子节点原位放回（#19）。
      targets.sort((a, b) => (a.contains(b) ? 1 : b.contains(a) ? -1 : 0));
      for (const u of targets) {
        const parent = u.parentNode;
        if (!parent) continue;
        while (u.firstChild) parent.insertBefore(u.firstChild, u);
        parent.removeChild(u);
      }
    } else {
      const parts: string[] = [];
      if (patch.style) parts.push(`text-decoration-style:${patch.style}`);
      if (patch.color) {
        parts.push(`text-decoration-color:${patch.color}`);
        // 自绘线型从 --u-color 取色（currentColor 不跟随 text-decoration-color，#2461）
        parts.push(`--u-color:${patch.color}`);
      }
      const makeU = (): HTMLElement => {
        const el = document.createElement("u");
        if (parts.length > 0) el.setAttribute("style", parts.join(";"));
        syncUnderlineClass(el);
        return el;
      };
      if (targets.length === 0) {
        wrapSelectedRange(range, makeU, false);
      } else {
        // 先按选区边界拆开相交的 `<u>`：只有选中的那段改样式，前后保留原样式。
        splitUnderlinesAtSelection(editor, selectedStart, selectedEnd);
        for (const u of Array.from(editor.querySelectorAll("u"))) {
          const { from, to } = underlineTextBounds(editor, u);
          if (from < selectedEnd && to > selectedStart) {
            patchUnderlineElementStyle(u, patch);
          }
        }
        // 选区里未被 `<u>` 覆盖的文字仍补新下划线；已选中的 `<u>` 不能被再包一层。
        for (const run of selectedPlainTextRuns(
          editor,
          selectedStart,
          selectedEnd,
        )) {
          const runRange = rangeFromTextOffsets(editor, run.from, run.to);
          if (!runRange.collapsed) wrapSelectedRange(runRange, makeU, false);
        }
      }
    }
    // DOM 换壳 / 剥壳可能让浏览器自动收掉原 Range；按纯文本偏移重建同一
    // 段选区，恢复按钮面板与下一次 patch 的选区上下文。
    try {
      const startPoint = textNodeAt(editor, selectedStart);
      const endPoint = textNodeAt(editor, selectedEnd);
      range.setStart(startPoint.node, startPoint.offset);
      range.setEnd(endPoint.node, endPoint.offset);
    } catch {
      // 选区节点失效时保持编辑器焦点即可。
    }
    normalizeUnderline(range);
    underlineState =
      patch === "restore"
        ? {}
        : {
            style: patch.style ?? underlineState.style,
            color:
              patch.color !== undefined
                ? patch.color || undefined
                : underlineState.color,
          };
    onStage();
    if (editor.isConnected) {
      editor.focus({ preventScroll: true });
      try {
        const restored = window.getSelection();
        restored?.removeAllRanges();
        restored?.addRange(range);
      } catch {
        // 选区节点在 normalize 后失效时保持编辑层焦点即可。
      }
    }
  };
  const items = [
    { id: "format-bold", label: "加粗", icon: "bold" as const },
    { id: "format-italic", label: "斜体", icon: "italic" as const },
    { id: "format-underline", label: "下划线", icon: "underline" as const },
    { id: "format-strike", label: "删除线", icon: "strike" as const },
    { id: "capsule-font", label: "颜色", icon: "palette" as const },
    { id: "history-copy", label: "复制", icon: "copy" as const },
  ].map((item) => ({
    id: item.id,
    label: item.label,
    icon: item.icon,
    run:
      item.id === "history-copy"
        ? () => {
            void navigator.clipboard
              ?.writeText(window.getSelection()?.toString() ?? "")
              .catch(() => {});
          }
        : item.id === "capsule-font"
          ? () => {}
          : runCmd(
              item.id === "format-bold"
                ? "bold"
                : item.id === "format-italic"
                  ? "italic"
                  : item.id === "format-underline"
                    ? "underline"
                    : "strikeThrough",
            ),
    row: "bottom" as const,
  }));
  cellCapsule = createCapsuleToolbar(
    [],
    items,
    () => {
      cellCapsule = null;
      cellCapsuleAnchor = null;
    },
    {
      font: FONT_COLORS,
      background: BACKGROUND_COLORS,
      apply: (kind, className) => {
        onBeforeMutate?.();
        wrapCellSelection(kind, className, onStage);
      },
      current: () => {
        const current = window.getSelection();
        const startEl =
          current && current.rangeCount > 0
            ? current.getRangeAt(0).startContainer
            : null;
        const host =
          startEl instanceof HTMLElement
            ? startEl
            : (startEl?.parentElement ?? null);
        const span = host?.closest<HTMLElement>('span[class*="mdb-color-"]');
        return {
          font: span?.className.match(/\bmdb-color-[\w-]+\b/)?.[0] ?? "",
          background: cellCapsuleAnchor?.dataset.cellBg ?? "",
        };
      },
    },
    {
      x: rect.left + rect.width / 2,
      y: rect.top,
      avoid: { top: rect.top, bottom: rect.bottom },
    },
    undefined,
    {
      run: underlineRun,
      current: () => {
        const dom = readDomUnderline();
        return Object.keys(dom).length > 0 ? dom : underlineState;
      },
    },
  );
}

/**
 * 落定正在编辑的单元格（提交 + 拆编辑层），供 shift 选区延伸前调用。
 *
 * 编辑层的提交挂在 `blur` 上，而 `blur()` 只在元素真有焦点时才触发。shift
 * 按压已先 `preventDefault`（焦点没进编辑层），所以这里显式派发 `blur`，让
 * 提交路径一定跑到；编辑层拆掉后选区工具条才允许渲染。
 */
function settleOpenCellEditor(view: EditorView): void {
  const input = view.dom.querySelector<HTMLElement>(".cm-table-cell-input");
  if (!input) return;
  input.dispatchEvent(new FocusEvent("blur"));
  if (input.isConnected) input.blur();
  if (input.isConnected) input.remove();
}

function openCellEditor(
  view: EditorView,
  tableIndex: number,
  row: number,
  col: number,
): void {
  flushDirtyTables(view);
  const table = view.dom.querySelector(
    `.cm-table[data-table-index="${tableIndex}"]`,
  );
  const host = table?.querySelector(`[data-row="${row}"][data-col="${col}"]`);
  if (!(host instanceof HTMLElement)) return;
  const existing = host.querySelector<HTMLElement>(".cm-table-cell-input");
  if (existing) {
    existing.focus({ preventScroll: true });
    return;
  }
  // 编辑时保留单元格背景：背景 span 由 host 的 `data-cell-bg` 承担，编辑层只
  // 显示内部文本，颜色不会丢。
  const backgroundClass = host.dataset.cellBg ?? null;
  const span = host.querySelector<HTMLElement>(".cm-table-cell-text");
  const initial = span?.dataset.rawText ?? span?.textContent ?? "";
  const editor = document.createElement("div");
  editor.className = "cm-table-cell-input";
  editor.setAttribute("data-testid", "cm-table-cell-input");
  editor.contentEditable = "true";
  editor.spellcheck = false;
  editor.setAttribute("role", "textbox");
  editor.setAttribute("aria-multiline", "false");
  editor.setAttribute("aria-label", "单元格内容");
  editor.innerHTML = renderCellText(initial);
  // 公式在编辑中是原子：KaTeX 的渲染子树不可被逐字改动，序列化始终以
  // `data-tex` 为真相源（D1「公式……原子，编辑中不可拆分」）。
  editor
    .querySelectorAll<HTMLElement>(".mdb-math")
    .forEach((node) => (node.contentEditable = "false"));
  host.classList.add("cm-table-cell-editing");
  host.insertBefore(editor, host.querySelector(".cm-table-cell-handle"));
  // 兜底：编辑器开起前 overlay 可能已渲染过表格选区胶囊（历史选区刷新），编辑态
  // 它必须消失——只挡住「刷新时渲染」不够，已渲染的 DOM 要摘掉。旧 cm-table-toolbar
  // 清理路径保留，兼容可能残留的历史 DOM。
  closeCellSelectionCapsule();
  host.closest(".cm-table-wrap")?.querySelector(".cm-table-toolbar")?.remove();
  // preventScroll：浏览器默认把焦点元素滚进视口，单元格编辑层在表格里，
  // 点击另一格时这次「reveal」会让整篇文档跳位（第四轮反馈④）。编辑层
  // 本就在指针下、必然可见，无需滚动。
  editor.focus({ preventScroll: true });
  placeCaretAt(editor, initial.length);

  let composing = false;
  let advancing = false;
  const stage = (): void => {
    const text = backgroundClass
      ? `<span class="${backgroundClass}">${cellDomToMarkdown(editor)}</span>`
      : cellDomToMarkdown(editor);
    markDirty(view, tableIndex, row, col, text);
  };
  // 跨格式粘贴（#2882）：单元格内粘贴富文本时只取纯文本（去标签/样式），
  // 不让浏览器把 <b>/<p> 等原始 HTML 元素塞进 contenteditable。
  editor.addEventListener("paste", (event) => {
    const data = event.clipboardData;
    if (!data) return;
    event.preventDefault();
    event.stopPropagation();
    const text = normalizePastedText(
      {
        html: data.getData("text/html"),
        plain: data.getData("text/plain"),
      },
      "plain",
    );
    if (!text) return;
    pushUndoState();
    document.execCommand("insertText", false, text);
    stage();
  });
  interface CellUndoSnapshot {
    html: string;
    from: number;
    to: number;
  }
  const undoStack: CellUndoSnapshot[] = [];
  const redoStack: CellUndoSnapshot[] = [];
  const snapshotSelection = (): { from: number; to: number } => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return { from: 0, to: 0 };
    const range = sel.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) {
      const end = editor.textContent?.length ?? 0;
      return { from: end, to: end };
    }
    return {
      from: rangeTextOffset(editor, range.startContainer, range.startOffset),
      to: rangeTextOffset(editor, range.endContainer, range.endOffset),
    };
  };
  const snapshotEditor = (): CellUndoSnapshot => ({
    html: editor.innerHTML,
    ...snapshotSelection(),
  });
  const pushUndoState = (): void => {
    const snapshot = snapshotEditor();
    if (undoStack[undoStack.length - 1]?.html === snapshot.html) return;
    undoStack.push(snapshot);
    redoStack.length = 0;
    if (undoStack.length > 200) undoStack.shift();
  };
  const restoreEditorSelection = (from: number, to: number): void => {
    const length = editor.textContent?.length ?? 0;
    const startOffset = Math.max(0, Math.min(Math.min(from, to), length));
    const endOffset = Math.max(0, Math.min(Math.max(from, to), length));
    const start = textNodeAt(editor, startOffset);
    const end = textNodeAt(editor, endOffset);
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  };
  const restoreEditorSnapshot = (snapshot: CellUndoSnapshot): void => {
    editor.innerHTML = snapshot.html;
    editor.querySelectorAll<HTMLElement>(".mdb-math").forEach((node) => {
      node.contentEditable = "false";
    });
    stage();
    editor.focus({ preventScroll: true });
    // 恢复当时的选区 / 光标，不再一律落到文本末尾（表格下划线恢复后 Ctrl+Z
    // 首次经常把光标甩到单元格末尾）。
    restoreEditorSelection(snapshot.from, snapshot.to);
  };
  const onCellKeyDown = (event: KeyboardEvent): void => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    if (key === "y" && !event.ctrlKey) return;
    const isRedo = key === "y" || event.shiftKey;
    const stack = isRedo ? redoStack : undoStack;
    event.preventDefault();
    event.stopPropagation();
    // 单元格编辑中不要把 Ctrl/Cmd+Z 冒泡给 CM6 变成整篇文档撤销（可能
    // 回退到旧视图 / 空文档）；本地栈空即无操作。
    if (stack.length === 0) return;
    const snapshot = stack.pop() as CellUndoSnapshot;
    const current = snapshotEditor();
    if (isRedo) undoStack.push(current);
    else redoStack.push(current);
    restoreEditorSnapshot(snapshot);
  };
  editor.addEventListener("beforeinput", pushUndoState);
  // 单元格编辑期间撤销/重做一律走本格快照，即使焦点因工具条/WKWebView 焦点
  // 行为落到面板按钮或 body 上——否则事件落到 App 全局 undo/redo，会去撤销
  // CM6 旧事务并把光标/视口带回文档其他位置（真机：表格下划线后按恢复快捷键
  // 光标跳到文档底部最后一个标注块）。
  const onCellDocKeyDown = (event: KeyboardEvent): void => {
    if (!editor.isConnected) return;
    const target = event.target;
    if (
      target instanceof Element &&
      target !== editor &&
      !editor.contains(target) &&
      target.closest("input, textarea, select, [contenteditable='true']") &&
      !target.closest(".app-capsule-toolbar")
    ) {
      return;
    }
    onCellKeyDown(event);
  };
  document.addEventListener("keydown", onCellDocKeyDown, true);
  const onCellSelectionChange = (): void => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      if (cellCapsuleAnchor === editor) closeCellCapsule();
      return;
    }
    const range = sel.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) {
      if (cellCapsuleAnchor === editor) closeCellCapsule();
      return;
    }
    openCellCapsule(view, editor, stage, pushUndoState);
  };
  const teardown = (): void => {
    document.removeEventListener("keydown", onCellDocKeyDown, true);
    document.removeEventListener("selectionchange", onCellSelectionChange);
    if (cellCapsuleAnchor === editor) closeCellCapsule();
    editor.remove();
    host.classList.remove("cm-table-cell-editing");
  };
  const commit = (): void => {
    // 菜单还开着就失焦（Alt-Tab 等）：先取消回滚，绝不让 `/query` 进文档
    // （#741）。外点路径已由 outsideClickDismiss 先行回滚，这里是兜底。
    if (contextQueryStart >= 0 && isSlashMenuOpen(view)) slashMenuClose(view);
    cancelContext();
    // CM6 在指针捕获期间重建 widget，所以 blur 落地时 editor 可能已被分离。
    // 暂存文本存在按 table/row/col 的脏 map 里，所以 flush 不能依赖 editor
    // 仍在 DOM 中——在这里退出会让编辑一直保持未 flush，直到某个无关的 flush
    // 运行（#433）。
    if (editor.isConnected) teardown();
    flushDirtyTables(view);
    clearDirty(view, tableIndex, row, col);
    // 让我们失焦的那次按压在 pointerdown 时 flush，而 editor 仍挂着——
    // updateDOM 故意跳过正在编辑的单元格，等 teardown 运行时已没有后续事务
    // 刷新它。在这里把可见单元格与文档同步，显示与源码永不可能不一致（#433）。
    syncCellDom(view, tableIndex, row, col);
  };

  // ── 选区 / 光标工具（contenteditable 无 selectionStart，用 Range 换算）────
  const caretOffset = (): number => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return editor.textContent?.length ?? 0;
    const range = sel.getRangeAt(0);
    const pre = range.cloneRange();
    pre.selectNodeContents(editor);
    pre.setEnd(range.startContainer, range.startOffset);
    return pre.toString().length;
  };
  const textBeforeCaret = (): string =>
    editor.textContent?.slice(0, caretOffset()) ?? "";

  editor.addEventListener("compositionstart", () => {
    composing = true;
  });
  editor.addEventListener("compositionend", () => {
    composing = false;
    stage();
  });
  // 内容输入上下文（#741）："/" 保留在编辑层内作查询锚点；`contextQueryStart`
  // 是 "/" 的文本下标，-1 表示菜单未开。取消回滚 = 从编辑层里去掉 "/query"。
  let contextQueryStart = -1;
  const closeContext = (): void => {
    contextQueryStart = -1;
    releaseInsertMenu(view, "context");
  };
  const cancelContext = (): void => {
    if (contextQueryStart < 0) return;
    // 回滚 = 只切除尾部 "/query" 的 DOM 文本区间（触发符一并消失，E-6 取消
    // 无残留）。用 Range 精确删除而非重写 textContent，否则会把单元格里已有
    // 的粗/斜/颜色/公式压平成裸文本（D1「编辑中保留…」）。
    const from = contextQueryStart - 1;
    replaceTextRange(editor, from, Math.max(caretOffset(), from), "");
    closeContext();
    stage();
  };
  const writeContext = (text: string): void => {
    if (contextQueryStart < 0) return;
    const sanitized = sanitizeCellText(text);
    const from = contextQueryStart - 1;
    // 只替换 "/query" 那段文本，保留单元格其余行内标记（D1）。
    replaceTextRange(editor, from, Math.max(caretOffset(), from), sanitized);
    closeContext();
    stage();
    editor.focus({ preventScroll: true });
  };
  const openContext = (): void => {
    const widget = liveTableWidgets.get(view);
    if (!widget) return;
    contextQueryStart = caretOffset();
    const rect = editor.getBoundingClientRect();
    // 与文档级一致：菜单全开期间不 flush 暂存文本——文档里不该出现 "/query"，
    // 写回/回滚都只动编辑层（#741）。
    // 单元格语境与 anchor 菜单同款过滤：只列行内命令（GFM 单元格只有一行，
    // 块级模板进单元格会被压平）。#744 起单元格菜单 = 行内内置命令 + 单行用户
    // 片段：snippetToCommand 已按正文单行性标注 inline，这里用同一标记收敛。
    const inlineCommands = getSlashCommands().filter(
      (cmd) => cmd.inline === true,
    );
    openContextMenu(view, inlineCommands, {
      anchorRect: () => {
        const r = editor.isConnected ? editor.getBoundingClientRect() : rect;
        return {
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
        };
      },
      applyText: writeContext,
      cancel: cancelContext,
    });
  };
  editor.addEventListener("input", () => {
    stage();
    if (composing) return;
    if (contextQueryStart >= 0) {
      // 菜单开着：触发符被删 = 查询锚点失效，直接关菜单（无残留可回滚）。
      if (textBeforeCaret()[contextQueryStart - 1] !== "/") {
        closeContext();
        return;
      }
      // 光标退到触发符之前也算放弃查询。
      if (caretOffset() < contextQueryStart) {
        closeContext();
        return;
      }
      updateSlashMenuQuery(
        view,
        (editor.textContent ?? "").slice(contextQueryStart, caretOffset()),
      );
      return;
    }
    // 行内插入入口：在末尾打 `/` 就地打开插入菜单（沿用旧行为——任意末尾
    // `/` 都触发；文档级的词首判定不引入单元格，#741 评审裁决）。
    if (!(editor.textContent ?? "").endsWith("/")) return;
    openContext();
  });
  editor.addEventListener("keydown", (event) => {
    event.stopPropagation();
    // 上下文菜单开着：键盘驱动菜单（焦点在编辑层，CM6 keymap 不可达，#741）。
    if (contextQueryStart >= 0 && isSlashMenuOpen(view)) {
      if (event.key === "Enter") {
        event.preventDefault();
        slashMenuApply(view);
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        slashMenuSelectNext(view);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        slashMenuSelectPrev(view);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        slashMenuClose(view);
        return;
      }
    }
    // 边界处吞掉左右方向键：否则焦点交给 CM6 外层，blur 会意外提交。
    if (
      (event.key === "ArrowLeft" && caretOffset() === 0) ||
      (event.key === "ArrowRight" &&
        caretOffset() >= (editor.textContent?.length ?? 0))
    ) {
      event.preventDefault();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      // Shift+Enter：单元格内手动换行（#2215）。GFM 单元格不能含真换行，
      // 用行内 `<br>`（合法），序列化保留、显示/预览渲染为换行；Enter 仍提交。
      if (event.shiftKey) {
        editor.focus({ preventScroll: true });
        pushUndoState();
        document.execCommand("insertHTML", false, "<br>\u200b");
        stage();
        return;
      }
      commit();
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      // 右移一格：单元格是网格，Tab 的语义就是「下一个」。越过最后一列时
      // 落到下一行首列；没下一行就停在原地。
      const columns = widgetColumns(view, tableIndex);
      const nextRow = col + 1 >= columns ? row + 1 : row;
      const nextCol = col + 1 >= columns ? 0 : col + 1;
      const exists = view.dom.querySelector(
        `.cm-table td[data-row="${nextRow}"][data-col="${nextCol}"], .cm-table th[data-row="${nextRow}"][data-col="${nextCol}"]`,
      );
      advancing = true;
      commit();
      if (exists) openCellEditor(view, tableIndex, nextRow, nextCol);
      advancing = false;
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      clearDirty(view, tableIndex, row, col);
      teardown();
    }
  });
  editor.addEventListener("blur", () => {
    if (composing) return;
    if (advancing) return;
    commit();
  });
  // shift 按压要放行给 `view.dom` 的委托处理器（`installTablePointer`）：
  // 编辑态下 shift 点另一格是「从当前格延伸选区」，被这里吞掉就永远只是编辑
  // 当前格。非 shift 仍拦住，避免点击落进文档把光标移到表格源码。
  editor.addEventListener("mousedown", (event) => {
    if (event.shiftKey) return;
    event.stopPropagation();
  });
  document.addEventListener("selectionchange", onCellSelectionChange);
}

/** 把光标放到 contenteditable 元素文本的第 `offset` 个字符处。 */
function placeCaretAt(el: HTMLElement, offset: number): void {
  const range = document.createRange();
  const sel = window.getSelection();
  const target = textNodeAt(el, offset);
  range.setStart(target.node, target.offset);
  range.collapse(true);
  sel?.removeAllRanges();
  sel?.addRange(range);
}

/** 找到第 `offset` 个字符所在的文本节点与其局部偏移。 */
function textNodeAt(
  el: HTMLElement,
  offset: number,
): { node: Node; offset: number } {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let remaining = offset;
  let node = walker.nextNode();
  while (node) {
    const len = node.textContent?.length ?? 0;
    if (remaining <= len) return { node, offset: remaining };
    remaining -= len;
    node = walker.nextNode();
  }
  return { node: el, offset: el.childNodes.length };
}

/**
 * 用 Range 精确替换 contenteditable 文本的 [from,to) 区间，并把光标落到替换
 * 文本之后。
 *
 * 与 `el.textContent = …` 不同，它只动区间内的文本节点，保留区间外的全部行内
 * 标记（strong/em/颜色 span/公式）。#741 的 "/query" 回滚与写回都走这里，格式化
 * 单元格不会被压平（D1「编辑中保留背景/文字色/公式」）。
 */
function replaceTextRange(
  el: HTMLElement,
  from: number,
  to: number,
  replacement: string,
): void {
  const start = textNodeAt(el, Math.min(from, to));
  const end = textNodeAt(el, Math.max(from, to));
  const range = document.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  range.deleteContents();
  if (replacement) {
    const node = document.createTextNode(replacement);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
  }
  const sel = window.getSelection();
  if (sel) {
    sel.removeAllRanges();
    sel.addRange(range);
  }
}

/**
 * 让某单元格的渲染 DOM 重新与文档一致。
 *
 * `updateDOM` 跳过仍挂着 `<input>` 的单元格（它的文本在 input 里直到编辑落定）。
 * 当结束编辑的指针按压先 flush 暂存文本时，由此产生的事务对该单元格被跳过，
 * 之后也没有别的事务——源码前进了，而卡片仍显示编辑前的值（#433）。这里重新
 * 从文档读取该单元格并只重绘那个 span。
 */
function syncCellDom(
  view: EditorView,
  tableIndex: number,
  row: number,
  col: number,
): void {
  const table = view.dom.querySelector(
    `.cm-table[data-table-index="${tableIndex}"]`,
  );
  const host = table?.querySelector(`[data-row="${row}"][data-col="${col}"]`);
  const body = host?.querySelector<HTMLElement>(".cm-table-cell-text");
  if (!(body instanceof HTMLElement) || !(host instanceof HTMLElement)) return;
  const range = tableCellRange(view.state.doc.toString(), tableIndex, row, col);
  if (!range) return;
  const raw = view.state.doc.sliceString(range.from, range.to);
  const background = parseCellBackground(raw);
  const displayText = background ? background.inner : raw;
  const hits = liveTableWidgets.get(view)?.hits ?? [];
  const cellHits = cellHitRanges(raw, range.from, range.to, hits);
  const hitsKey = JSON.stringify(cellHits);
  // 背景 span 变化（工具条选色 / 清除）时同样要同步 `<td>` 本身：这个单元格
  // 曾被 `<input>` 占据，updateDOM 跳过了它，所以这里的提交路径是它唯一的落点。
  const bgClass = background ? cellBackgroundClass(background.colorClass) : "";
  const prevBg = host.dataset.cellBg ?? "";
  if (background && bgClass) {
    host.dataset.cellBg = background.colorClass;
    if (prevBg !== bgClass) {
      for (const cls of [...host.classList]) {
        if (cls.startsWith("cm-table-cell-bg-")) host.classList.remove(cls);
      }
    }
    host.classList.add(bgClass);
  } else {
    delete host.dataset.cellBg;
    for (const cls of [...host.classList]) {
      if (cls.startsWith("cm-table-cell-bg-")) host.classList.remove(cls);
    }
  }
  if (
    (body.dataset.rawText ?? "") === displayText &&
    body.dataset.hits === hitsKey
  ) {
    return;
  }
  body.dataset.rawText = displayText;
  body.dataset.hits = hitsKey;
  const widget = liveTableWidgets.get(view);
  body.replaceChildren(
    renderBlockDomWithHits(displayText, cellHits, {
      ...widget?.options,
      mediaFromBase: widget?.from ?? 0,
    }),
  );
}

/**
 * 工具条改写落在**正在编辑**的单元格上时，同步更新编辑层与暂存文本。
 *
 * `updateDOM` 故意跳过挂着 `.cm-table-cell-input` 的单元格（文本活在编辑层里
 * 直到落定），所以工具条的改写对那个单元格不可见——用户必须再点一次才看到，
 * 且提交后会被旧文本覆盖（#2181）。这里把新 markdown 直接渲染进编辑层、把
 * 同一文本写进 dirty map，让「块源码 = 编辑层」始终一致。
 */
function applyToOpenEditor(
  view: EditorView,
  tableIndex: number,
  row: number,
  col: number,
  nextRaw: string,
): boolean {
  const table = view.dom.querySelector(
    `.cm-table[data-table-index="${tableIndex}"]`,
  );
  const host = table?.querySelector<HTMLElement>(
    `[data-row="${row}"][data-col="${col}"]`,
  );
  const editor = host?.querySelector<HTMLElement>(".cm-table-cell-input");
  if (!host || !editor) return false;
  const background = parseCellBackground(nextRaw);
  editor.innerHTML = renderCellText(background ? background.inner : nextRaw);
  editor
    .querySelectorAll<HTMLElement>(".mdb-math")
    .forEach((node) => (node.contentEditable = "false"));
  if (background) {
    host.dataset.cellBg = background.colorClass;
    for (const cls of [...host.classList]) {
      if (cls.startsWith("cm-table-cell-bg-")) host.classList.remove(cls);
    }
    host.classList.add(cellBackgroundClass(background.colorClass));
  } else {
    delete host.dataset.cellBg;
    for (const cls of [...host.classList]) {
      if (cls.startsWith("cm-table-cell-bg-")) host.classList.remove(cls);
    }
  }
  markDirty(view, tableIndex, row, col, nextRaw);
  placeCaretAt(editor, editor.textContent?.length ?? 0);
  return true;
}

/** 派发前后夹住 `scrollDOM.scrollTop`，避免工具条改写让表格跳位。 */
function dispatchKeepingScroll(view: EditorView, dispatch: () => void): void {
  const scroller = view.scrollDOM;
  const top = scroller.scrollTop;
  dispatch();
  if (scroller.scrollTop !== top) scroller.scrollTop = top;
}

/**
 * 指针释放时落定每个进行中的单元格拖拽。
 *
 * 从未到达另一个单元格的拖拽是普通点击：编辑器在下一帧打开，等 widget 落定。
 * 确实移动过的拖拽保留选区，什么都不打开。
 *
 * 打开哪个视图由**按下时**的 `activeCellDrags` 键决定，而不是事件目标：嵌套在
 * 分栏 / 高亮块里的表格是子 `EditorView`，它的单元格 DOM 挂在子视图上；用主
 * 视图去 `openCellEditor` 会找不到那张表，点击最终把光标落进子文档的表格源码。
 */
if (typeof document !== "undefined") {
  document.addEventListener("mouseup", () => {
    for (const [view, drag] of [...activeCellDrags]) {
      activeCellDrags.delete(view);
      if (drag.moved) {
        // 拖选落定后补刷 overlay：按压期间工具条被抑制不渲染（点击防闪现），
        // 松手时选区已定且无进行中按压，此时才允许表格工具条出现。
        liveTableWidgets.get(view)?.refreshOverlay(view);
        continue;
      }
      const open = (): void =>
        openCellEditor(view, drag.tableIndex, drag.anchorRow, drag.anchorCol);
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          // 起手按压排的这一发可能晚于用户的 shift 延伸落地：选区已是显式
          // 范围时不再开编辑器，否则编辑层会盖回刚延伸出的选区工具条。
          const current = getCellSelection(view);
          if (current?.explicit) return;
          open();
        });
      } else {
        open();
      }
    }
  });
}

// --- Widget ------------------------------------------------------------------

/**
 * 编辑器根上的委托 `mousedown` 处理单元格把手 / 新增「+」的菜单锚点，以及
 * 普通单元格点击（选区 anchor + 松手开编辑器）。
 *
 * 边界 pin、选择条、列宽热区、删除入口改为控件自身 `pointerdown` 直连（见
 * `renderBoundaries`），避免 WKWebView 下委托 mousedown 与 CM6 重建的时序差异
 * 导致点击无响应。
 *
 * 单元格点击必须走**委托**：widget 在 mousedown 捕获期间被 CM6 重建，绑在
 * 单元格元素上的逐节点监听器随旧节点一起被分离，永不触发——`activeCellDrags`
 * 因此为空，松手时什么也不打开，点击穿透成「把光标放进文档」。嵌套在分栏 /
 * 高亮块里的表格尤其明显（子视图的重建时序与主视图不同）。`composedPath()`
 * 是事件派发时取的快照，所以即使节点被分离，target 仍然可读（#492）。
 */
function installTablePointer(view: EditorView): void {
  if (tablePointerWired.has(view)) return;
  tablePointerWired.add(view);

  // 把手 / 「+」：捕获阶段。它们是指针一按下就要响应的控件，且要抢在 CM6 的
  // mousedown 之前（#492）。
  view.dom.addEventListener(
    "mousedown",
    (event) => {
      const widget = liveTableWidgets.get(view);
      if (!widget) return;
      const path = event.composedPath();
      const pick = (selector: string): HTMLElement | undefined =>
        path.find(
          (node): node is HTMLElement =>
            node instanceof HTMLElement && node.matches?.(selector) === true,
        );

      const cellHandle = pick(".cm-table-cell-handle");
      const cellAdd = pick(".cm-table-cell-add");
      if (!cellHandle && !cellAdd) return;

      event.preventDefault();
      event.stopPropagation();

      const cell = pick("td[data-row], th[data-row]");
      const row = Number(cell?.dataset.row ?? "-1");
      const col = Number(cell?.dataset.col ?? "-1");
      const anchor = cellHandle ?? cellAdd;
      if (anchor) widget.openCellMenuFor(view, row, col, anchor);
    },
    true,
  );

  // 行列条：document 捕获阶段按几何兜底。选区胶囊是 fixed 浮层（z-index 3000，
  // 挂在 body 下而非 view.dom 内），会盖住表格左缘 / 上缘的条带——指针落在条带
  // 上实际命中胶囊图标，条自身的 pointerdown 收不到，拖拽无反应（第四轮反馈）。
  // 绑 document 才收得到胶囊上的事件（view.dom 是 .cm-content，胶囊是它的兄弟）。
  // 条自身监听仍是主路径，这里只在「命中区含指针但事件没落在条上」时补一次。
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0) return;
      // 遍历本视图的全部表格 widget：指针落在哪张表的条带上就用哪张，
      // 不能只查「最后渲染的一张」（多表格文档会查错表 → 拖拽无反应）。
      const widgets = liveTableWidgetsAll.get(view);
      if (!widgets || widgets.size === 0) return;
      for (const widget of widgets) {
        const hit = widget.barHitAt(event.clientX, event.clientY);
        if (!hit) continue;
        const target = event.target as HTMLElement | null;
        if (
          target instanceof HTMLElement &&
          (target.matches?.(".cm-table-col-bar") ||
            target.matches?.(".cm-table-row-bar"))
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (hit.kind === "col") widget.startColumnDrag(view, hit.index, event);
        else widget.startRowDrag(view, hit.index, event);
        return;
      }
    },
    true,
  );

  // 普通单元格点击：冒泡阶段，与旧的逐节点监听同相位。提前到捕获阶段会拦住
  // CM6 自己的 mousedown（它据此重建 widget），改变单元格 DOM 的重建时序，
  // 让「下一帧开编辑器」落到旧节点上。
  view.dom.addEventListener("mousedown", (event) => {
    const widget = liveTableWidgets.get(view);
    if (!widget) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest(".cm-table-cell-handle")) return;
    const cell = target?.closest<HTMLElement>("td[data-row], th[data-row]");
    if (!cell) return;

    widget.beginCellDrag(
      view,
      cell,
      widget.tableIndex,
      Number(cell.dataset.row),
      Number(cell.dataset.col),
      event,
    );
  });

  // Escape 清掉单元格选区与残留旧工具条（#13）。捕获阶段绑定，焦点在单元格
  // contenteditable 外（body / 工具条按钮）时也生效。不 stopPropagation：拖拽
  // 取消（startBarDrag 的 window Escape）与胶囊关闭各自独立，不互相吞掉。
  view.dom.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape") return;
      if (!getCellSelection(view)) return;
      clearCellSelection(view);
      closeCellSelectionCapsule();
      view.dom
        .querySelectorAll(".cm-table-toolbar")
        .forEach((node) => node.remove());
    },
    true,
  );

  installTableClipboard(view);
}

/**
 * 单元格选区的批量操作接线（#2367）：键盘 Cmd/Ctrl+C/X/V/Delete 与剪贴板
 * `copy` / `cut` / `paste` 事件。
 *
 * 只在**显式单元格选区**存在时接管：没有选区就完全不拦，正文的原生复制 / 粘贴
 * 与 CM6 默认行为不受影响。捕获阶段绑定，焦点在表格 widget（`contenteditable=false`）
 * 或单元格编辑层时都能抢在浏览器默认行为之前。
 */
function installTableClipboard(view: EditorView): void {
  if (tableClipboardWired.has(view)) return;
  tableClipboardWired.add(view);

  const modKey = (event: KeyboardEvent): boolean =>
    event.metaKey || event.ctrlKey;

  view.dom.addEventListener(
    "keydown",
    (event) => {
      if (!getCellSelection(view)) return;
      // 单元格编辑层（contenteditable）内的按键一律交给单元格自己：即使视图上
      // 还挂着点击时留下的单格选区，Delete / Backspace 也必须删字符而不是清空
      // 整格（第七轮反馈①）。复制 / 剪切 / 粘贴同理——编辑层有自己的原生语义。
      // 只认 `.cm-table-cell-input`：CM6 的 `.cm-content` 本身也是
      // contenteditable，用 isContentEditable 会把表格选区上的批量删除一起放过。
      const target = event.target as HTMLElement | null;
      if (target?.closest?.(".cm-table-cell-input")) return;
      const widget = liveTableWidgets.get(view);
      if (!widget) return;

      if (modKey(event) && !event.shiftKey && event.key.toLowerCase() === "c") {
        event.preventDefault();
        event.stopPropagation();
        widget.copySelectionFor(view);
        return;
      }
      if (modKey(event) && !event.shiftKey && event.key.toLowerCase() === "x") {
        event.preventDefault();
        event.stopPropagation();
        widget.cutSelectionFor(view);
        return;
      }
      if (modKey(event) && !event.shiftKey && event.key.toLowerCase() === "v") {
        event.preventDefault();
        event.stopPropagation();
        void widget.pasteIntoSelectionFor(view);
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        if (!event.metaKey && !event.ctrlKey && !event.altKey) {
          event.preventDefault();
          event.stopPropagation();
          widget.clearSelectionFor(view);
        }
      }
    },
    true,
  );

  const handleCopy = (event: ClipboardEvent): void => {
    if (!getCellSelection(view)) return;
    const widget = liveTableWidgets.get(view);
    if (!widget) return;
    event.preventDefault();
    event.stopPropagation();
    const grid = widget.selectionGridFor(view);
    if (!grid) return;
    event.clipboardData?.setData("text/plain", toClipboardTsv(grid));
    if (!event.clipboardData) widget.copySelectionFor(view);
  };

  const handleCut = (event: ClipboardEvent): void => {
    if (!getCellSelection(view)) return;
    const widget = liveTableWidgets.get(view);
    if (!widget) return;
    event.preventDefault();
    event.stopPropagation();
    const grid = widget.selectionGridFor(view);
    if (!grid) return;
    event.clipboardData?.setData("text/plain", toClipboardTsv(grid));
    if (!event.clipboardData) widget.cutSelectionFor(view);
    else widget.clearSelectionFor(view);
  };

  const handlePaste = (event: ClipboardEvent): void => {
    if (!getCellSelection(view)) return;
    const widget = liveTableWidgets.get(view);
    if (!widget) return;
    event.preventDefault();
    event.stopPropagation();
    const text = normalizePastedText(
      {
        html: event.clipboardData?.getData("text/html") ?? "",
        plain: event.clipboardData?.getData("text/plain") ?? "",
      },
      "plain",
    );
    if (!text) {
      void widget.pasteIntoSelectionFor(view);
      return;
    }
    void widget.pasteTextIntoSelectionFor(view, text);
  };

  view.dom.addEventListener("copy", handleCopy, true);
  view.dom.addEventListener("cut", handleCut, true);
  view.dom.addEventListener("paste", handlePaste, true);
}

export class TableWidget extends WidgetType {
  header: string[];
  rows: string[][];
  cells: CellSpan[];
  hits: { from: number; to: number }[];
  from: number;
  to: number;
  readonly tableIndex: number;
  /** 列宽百分比（和 = 100）；拖拽时按索引重分配。 */
  widths: number[];
  /** 每列对齐（来自分隔行）；缺省 null。 */
  aligns: (Align | null)[];
  private view: EditorView | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private resizing = false;
  private wrapEl: HTMLElement | null = null;
  private tableEl: HTMLTableElement | null = null;
  private boundariesEl: HTMLElement | null = null;
  /**
   * 指针是否落在某根行列条上（按实时 DOM 几何判定，不用缓存矩形——滚动 /
   * resize 后缓存会过期）。供 `installTablePointer` 的 document 捕获委托用：
   * 选区胶囊是 fixed 浮层，会盖住表格左缘 / 上缘的条带，指针落在条带上实际
   * 命中胶囊图标，条自身的 pointerdown 收不到，拖拽无反应（第四轮反馈）。
   */
  barHitAt(
    clientX: number,
    clientY: number,
  ): { kind: "col" | "row"; index: number } | null {
    const wrap = this.wrapEl?.isConnected
      ? this.wrapEl
      : this.view?.dom.querySelector<HTMLElement>(
          `.cm-table-wrap[data-table-index="${this.tableIndex}"]`,
        );
    if (!wrap) return null;
    const bars = wrap.querySelectorAll<HTMLElement>(
      ".cm-table-col-bar, .cm-table-row-bar",
    );
    for (const bar of bars) {
      const rect = bar.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        const kind = bar.classList.contains("cm-table-col-bar") ? "col" : "row";
        const raw = bar.dataset.col ?? bar.dataset.row ?? "";
        const index = Number(raw);
        if (Number.isInteger(index)) return { kind, index };
      }
    }
    return null;
  }

  constructor(
    block: TableBlock,
    readonly options?: EditorDecorationsOptions,
  ) {
    super();
    this.header = block.header;
    this.rows = block.rows;
    this.cells = block.cells;
    this.hits = block.hits;
    this.from = block.from;
    this.to = block.to;
    this.tableIndex = block.index;
    this.widths = block.widths;
    this.aligns = block.aligns;
  }

  /** 从**当前**文档重读表格——flush 后偏移会移动。 */
  private currentBlock(view: EditorView): TableBlock | null {
    return findTables(view.state.doc.toString())[this.tableIndex] ?? null;
  }

  private cellText(row: number, col: number): string {
    if (row === -1) return this.header[col] ?? "";
    return this.rows[row]?.[col] ?? "";
  }

  protected rewrite(
    view: EditorView,
    block: TableBlock,
    header: string[],
    rows: string[][],
    widths?: number[],
    aligns?: (Align | null)[],
  ): void {
    // 表格 widget 不接 CM6 选区（ignoreEvent），交互后永久选区可能还停在文档
    // 开头；整表替换事务会把陈旧选区记进撤销历史，Ctrl+Z 撤销时 CM6 揭示该
    // 选区 → 视口跳回文档顶部（表格下划线后撤销实测）。先在表首落一个不进历史
    // 的选区，让本次改写的撤销快照锚在表格处，撤销后停留在当前视口。
    const anchor = Math.min(block.from, view.state.doc.length);
    const main = view.state.selection.main;
    if (main.anchor !== anchor || main.head !== anchor) {
      view.dispatch({
        selection: { anchor },
        annotations: Transaction.addToHistory.of(false),
      });
    }
    view.dispatch({
      changes: {
        from: block.from,
        to: block.to,
        insert: buildTableMarkdown(header, rows, widths, aligns),
      },
      // 整表替换会重写列宽注释行，必须让注释行守卫放行（见 TABLE_REWRITE）。
      annotations: TABLE_REWRITE.of(true),
    });
  }

  /**
   * 插入列后重排列宽：新列从相邻列「借」一份宽度，保持和 = 100。
   * 借自左侧（尾部追加借自右侧），不足 1% 时从最宽的列补足。
   */
  private widthsAfterInsert(widths: number[], at: number): number[] {
    const next = [...widths];
    const minPct = Math.min(12, Math.floor(100 / (widths.length + 1)));
    const widest = widths.reduce(
      (best, w, i) => (w > widths[best] ? i : best),
      0,
    );
    const adjacent = at > 0 && widths[at - 1] > minPct ? at - 1 : -1;
    const donor = adjacent >= 0 ? adjacent : widest;
    const room = next[donor] - minPct;
    const take = Math.max(1, Math.min(room, Math.round(next[donor] / 2)));
    next[donor] -= take;
    next.splice(at, 0, take);
    return next;
  }

  private widthsAfterDelete(
    widths: number[],
    at: number,
    header: string[],
    rows: string[][],
  ): number[] {
    return widthsAfterColumnDelete(widths, at, header, rows);
  }

  /** 插入列后重排对齐：新列继承相邻列（尾部继承右邻不存在则左邻）。 */
  private alignsAfterInsert(
    aligns: (Align | null)[],
    at: number,
  ): (Align | null)[] {
    const next = [...aligns];
    const inherited = next[at - 1] ?? next[at] ?? null;
    next.splice(at, 0, inherited);
    return next;
  }

  /** 删除列后重排对齐：直接 splice 掉该列。 */
  private alignsAfterDelete(
    aligns: (Align | null)[],
    at: number,
  ): (Align | null)[] {
    const next = [...aligns];
    next.splice(at, 1);
    return next;
  }

  private addColumn(view: EditorView, at: number): void {
    flushDirtyTables(view);
    const block = this.currentBlock(view);
    if (!block) return;
    const header = [...block.header];
    header.splice(at, 0, "");
    const rows = block.rows.map((row) => {
      const next = [...row];
      next.splice(at, 0, "");
      return next;
    });
    this.rewrite(
      view,
      block,
      header,
      rows,
      this.widthsAfterInsert(block.widths, at),
      this.alignsAfterInsert(block.aligns, at),
    );
    view.focus();
  }

  private addRow(view: EditorView, at: number): void {
    flushDirtyTables(view);
    const block = this.currentBlock(view);
    if (!block) return;
    const rows = block.rows.map((row) => [...row]);
    rows.splice(at, 0, new Array(block.header.length).fill(""));
    this.rewrite(
      view,
      block,
      [...block.header],
      rows,
      block.widths,
      block.aligns,
    );
    view.focus();
  }

  /**
   * 删除一个正文行（#469）。最后一行被替换成空行，让 markdown 表格保持结构
   * 合法。
   */
  private deleteRow(view: EditorView, at: number): void {
    flushDirtyTables(view);
    const block = this.currentBlock(view);
    if (!block || block.rows.length === 0) return;
    const rows = block.rows.map((row) => [...row]);
    if (at < 0 || at >= rows.length) return;
    rows.splice(at, 1);
    if (rows.length === 0) rows.push(new Array(block.header.length).fill(""));
    this.rewrite(
      view,
      block,
      [...block.header],
      rows,
      block.widths,
      block.aligns,
    );
    view.focus();
  }

  /**
   * 删除一列（#469）。拒绝删除最后一列：GFM 表格至少要有一列，静默产出
   * `| |` 行会毁掉这个块。
   */
  private deleteColumn(view: EditorView, at: number): void {
    flushDirtyTables(view);
    const block = this.currentBlock(view);
    if (!block || block.header.length <= 1) return;
    if (at < 0 || at >= block.header.length) return;
    const header = [...block.header];
    header.splice(at, 1);
    const rows = block.rows.map((row) => {
      const next = [...row];
      next.splice(at, 1);
      return next;
    });
    this.rewrite(
      view,
      block,
      header,
      rows,
      this.widthsAfterDelete(block.widths, at, header, rows),
      this.alignsAfterDelete(block.aligns, at),
    );
    view.focus();
  }

  /** 在单元格上打开锚定的 INSERT 菜单，锚到该单元格的范围。 */
  /**
   * 委托指针处理器的入口（#492）。
   *
   * 单元格把手打开与锚点圆点和 `/` **同一个**插入菜单——一套菜单词汇、一条
   * 定位路径——而不是把已填充的单元格路由到块菜单，后者的位置由 gutter 把手
   * 拥有，且在 widget 按压中重建时没有稳定锚点。
   */
  openCellMenuFor(
    view: EditorView,
    row: number,
    col: number,
    anchor: HTMLElement | null = null,
  ): void {
    if (row < 0 || col < 0) return;
    this.openCellMenu(view, row, col, anchor);
    // 委托的按压取消了默认焦点变化，所以把焦点还给编辑器——否则 Escape
    // 无法收起面板（#492）。
    view.focus();
  }

  deleteRowFor(view: EditorView, index: number): void {
    this.deleteRow(view, index);
  }

  deleteColumnFor(view: EditorView, index: number): void {
    this.deleteColumn(view, index);
  }

  addRowFor(view: EditorView, index: number): void {
    this.addRow(view, index);
  }

  addColumnFor(view: EditorView, index: number): void {
    this.addColumn(view, index);
  }

  /** 整列选区：anchor = 表头行（-1），head = 末行，同列。 */
  selectColumnFor(view: EditorView, col: number): void {
    this.selectColsRangeFor(view, col, col);
  }

  /** 整行选区：anchor = 首列，head = 末列，同行。 */
  selectRowFor(view: EditorView, row: number): void {
    this.selectRowsRangeFor(view, row, row);
  }

  /**
   * 整行区间选区（#2367 quiet 式）：行 `from..to` 跨所有列。
   * `kind: "rows"` 让消费者知道这是整行选区（复制整行 / 删除整行）。
   */
  selectRowsRangeFor(view: EditorView, from: number, to: number): void {
    flushDirtyTables(view);
    const block = this.currentBlock(view);
    if (!block) return;
    const lastCol = block.header.length - 1;
    const min = Math.min(from, to);
    const max = Math.max(from, to);
    setCellSelection(view, {
      tableIndex: this.tableIndex,
      anchorRow: min,
      anchorCol: 0,
      headRow: max,
      headCol: lastCol,
      explicit: true,
      kind: "rows",
    });
    this.refreshOverlay(view);
    view.focus();
  }

  /**
   * 整列区间选区（#2367 quiet 式）：列 `from..to` 跨表头到末行。
   * `kind: "cols"` 让消费者知道这是整列选区（复制整列 / 删除整列）。
   */
  selectColsRangeFor(view: EditorView, from: number, to: number): void {
    flushDirtyTables(view);
    const block = this.currentBlock(view);
    if (!block) return;
    const lastRow = block.rows.length - 1;
    const min = Math.min(from, to);
    const max = Math.max(from, to);
    setCellSelection(view, {
      tableIndex: this.tableIndex,
      anchorRow: -1,
      anchorCol: min,
      headRow: lastRow,
      headCol: max,
      explicit: true,
      kind: "cols",
    });
    this.refreshOverlay(view);
    view.focus();
  }

  /**
   * 拖拽中的整行 / 整列选区更新（#2367）：只改选区状态，不刷 overlay——
   * 高亮由 `paintCellSelection` 订阅即时切换，胶囊等松手再挂（避免拖拽中
   * 每帧重建工具条）。松手路径随后调 `refreshOverlay`。
   */
  private setBarSelection(
    view: EditorView,
    kind: "col" | "row",
    anchor: number,
    head: number,
  ): void {
    const block = this.currentBlock(view);
    if (!block) return;
    const min = Math.min(anchor, head);
    const max = Math.max(anchor, head);
    if (kind === "col") {
      setCellSelection(view, {
        tableIndex: this.tableIndex,
        anchorRow: -1,
        anchorCol: min,
        headRow: block.rows.length - 1,
        headCol: max,
        explicit: true,
        kind: "cols",
        fromBarDrag: true,
      });
    } else {
      setCellSelection(view, {
        tableIndex: this.tableIndex,
        anchorRow: min,
        anchorCol: 0,
        headRow: max,
        headCol: block.header.length - 1,
        explicit: true,
        kind: "rows",
        fromBarDrag: true,
      });
    }
  }

  /** 删除当前整列 / 整行选区（含多行 / 多列区间）；最后一列受保护。 */
  deleteSelectionFor(view: EditorView): void {
    const selection = getCellSelection(view);
    if (!selection || selection.tableIndex !== this.tableIndex) return;
    const rect = cellRect(selection);
    const block = this.currentBlock(view);
    if (!block) return;
    const kind = selection.kind ?? "range";
    if (kind === "cols") {
      if (block.header.length <= 1) return;
      const cols = rangeIndices(rect.minCol, rect.maxCol).filter(
        (c) => c >= 0 && c < block.header.length,
      );
      if (cols.length === 0) return;
      for (const c of [...cols].sort((a, b) => b - a)) {
        this.deleteColumn(view, c);
      }
      return;
    }
    if (kind === "rows") {
      const rows = rangeIndices(rect.minRow, rect.maxRow).filter(
        (r) => r >= 0 && r < block.rows.length,
      );
      if (rows.length === 0) return;
      for (const r of [...rows].sort((a, b) => b - a)) this.deleteRow(view, r);
      return;
    }
    if (rect.minRow === -1 && rect.maxRow === block.rows.length - 1) {
      if (block.header.length <= 1) return;
      this.deleteColumn(view, rect.minCol);
      return;
    }
    if (rect.minCol === 0 && rect.maxCol === block.header.length - 1) {
      const rows = new Set<number>();
      for (let r = rect.minRow; r <= rect.maxRow; r += 1) rows.add(r);
      if (rows.size === 0) return;
      for (const r of [...rows].sort((a, b) => b - a)) this.deleteRow(view, r);
      return;
    }
  }

  /**
   * 选区单元格读成网格（#2367）：整行选区取这些行的所有列；整列选区取这些
   * 列的所有行（含表头）；矩形取矩形。供复制 / 粘贴规划复用。
   */
  selectionGridFor(view: EditorView): string[][] | null {
    const selection = getCellSelection(view);
    if (!selection || selection.tableIndex !== this.tableIndex) return null;
    const block = this.currentBlock(view);
    if (!block) return null;
    const kind = selection.kind ?? "range";
    const rect = cellRect(selection);
    const raw = (r: number, c: number): string =>
      r === -1 ? (block.header[c] ?? "") : (block.rows[r]?.[c] ?? "");
    if (kind === "rows") {
      const rows = rangeIndices(rect.minRow, rect.maxRow).filter(
        (r) => r >= 0 && r < block.rows.length,
      );
      return rows.map((r) =>
        rangeIndices(0, block.header.length - 1).map((c) => raw(r, c)),
      );
    }
    if (kind === "cols") {
      const cols = rangeIndices(rect.minCol, rect.maxCol).filter(
        (c) => c >= 0 && c < block.header.length,
      );
      const out: string[][] = [];
      for (let r = -1; r < block.rows.length; r += 1) {
        out.push(cols.map((c) => raw(r, c)));
      }
      return out;
    }
    const grid: string[][] = [];
    for (let r = Math.max(0, rect.minRow); r <= rect.maxRow; r += 1) {
      const row: string[] = [];
      for (let c = rect.minCol; c <= rect.maxCol; c += 1) {
        row.push(stripCellBackground(raw(r, c)));
      }
      grid.push(row);
    }
    return grid;
  }

  /** 复制选区单元格为 TSV（#2367）；无选区返回 false。 */
  copySelectionFor(view: EditorView): boolean {
    const grid = this.selectionGridFor(view);
    if (!grid) return false;
    void navigator.clipboard?.writeText(toClipboardTsv(grid)).catch(() => {});
    return true;
  }

  /** 剪切：复制后清空选区单元格（#2367）。 */
  cutSelectionFor(view: EditorView): boolean {
    const copied = this.copySelectionFor(view);
    if (!copied) return false;
    this.clearSelectionFor(view);
    return true;
  }

  /**
   * 清空选区单元格（#2367）。整行 / 整列选区仍走结构删除（`deleteSelectionFor`），
   * 只有部分单元格选区被清空。
   */
  clearSelectionFor(view: EditorView): boolean {
    const selection = getCellSelection(view);
    if (!selection || selection.tableIndex !== this.tableIndex) return false;
    const block = this.currentBlock(view);
    if (!block) return false;
    const rect = cellRect(selection);
    const kind = selection.kind ?? "range";
    const isFullColumn =
      kind === "cols" ||
      (rect.minRow === -1 && rect.maxRow === block.rows.length - 1);
    const isFullRow =
      kind === "rows" ||
      (rect.minCol === 0 && rect.maxCol === block.header.length - 1);
    if (isFullColumn || isFullRow) {
      this.deleteSelectionFor(view);
      return true;
    }
    const header = [...block.header];
    const rows = block.rows.map((row) => [...row]);
    for (let r = rect.minRow; r <= rect.maxRow; r += 1) {
      for (let c = rect.minCol; c <= rect.maxCol; c += 1) {
        if (r === -1) header[c] = "";
        else if (rows[r]) rows[r][c] = "";
      }
    }
    this.applyTableRewrite(
      view,
      block,
      header,
      rows,
      rect,
      block.widths,
      block.aligns,
    );
    return true;
  }

  /**
   * 粘贴剪贴板 TSV（#2367）。剪贴板不可读（非安全上下文 / 权限拒绝）时返回 false。
   */
  async pasteIntoSelectionFor(view: EditorView): Promise<boolean> {
    const text = await navigator.clipboard?.readText().catch(() => "");
    if (!text) return false;
    return this.pasteTextIntoSelectionFor(view, text);
  }

  /**
   * 把给定 TSV 文本写进选区（#2367）。
   *
   * 单值 + 多格选区 → 全部填满；网格 → 从选区左上角写入，行 / 列不足时按 quiet
   * 语义追加。整行 / 整列选区按整行 / 整列的目标形状写入。返回是否真的写入了。
   */
  pasteTextIntoSelectionFor(view: EditorView, text: string): boolean {
    const grid = parseClipboardTsv(text);
    if (grid.length === 0) return false;
    const selection = getCellSelection(view);
    if (!selection || selection.tableIndex !== this.tableIndex) return false;
    const block = this.currentBlock(view);
    if (!block) return false;
    const rect = cellRect(selection);

    let plan: string[][];
    if (grid.length === 1 && grid[0]!.length === 1) {
      const single = grid[0]![0]!;
      const width = rect.maxCol - rect.minCol + 1;
      const height = rect.maxRow - rect.minRow + 1;
      plan = Array.from({ length: height }, () =>
        Array.from({ length: width }, () => single),
      );
    } else {
      plan = grid;
    }

    const neededCols = rect.minCol + plan[0]!.length;
    const neededRows = rect.minRow + plan.length;
    const header = [...block.header];
    const rows = block.rows.map((row) => [...row]);
    while (header.length < neededCols) header.push("");
    for (const row of rows) while (row.length < neededCols) row.push("");
    while (rows.length < neededRows) {
      rows.push(new Array(header.length).fill(""));
    }

    for (let dr = 0; dr < plan.length; dr += 1) {
      const targetRow = rect.minRow + dr;
      for (let dc = 0; dc < plan[dr]!.length; dc += 1) {
        const targetCol = rect.minCol + dc;
        const value = sanitizeCellText(plan[dr]![dc]!);
        if (targetRow === -1) header[targetCol] = value;
        else if (rows[targetRow]) rows[targetRow]![targetCol] = value;
      }
    }

    const grownRect = {
      minRow: rect.minRow,
      maxRow: Math.max(rect.maxRow, neededRows - 1),
      minCol: rect.minCol,
      maxCol: Math.max(rect.maxCol, neededCols - 1),
    };
    const widths =
      header.length === block.header.length
        ? block.widths
        : contentColumnWidths(header, rows);
    const aligns =
      header.length === block.header.length
        ? block.aligns
        : header.map((_, i) => block.aligns[i] ?? null);
    this.applyTableRewrite(
      view,
      block,
      header,
      rows,
      grownRect,
      widths,
      aligns,
    );
    return true;
  }

  /** 对选区单元格整体切换一种行内 mark（粗体 / 斜体 / 删除线 / 行内代码 / 下划线 / 公式 / 文字色）。 */
  private applyInlineMark(
    view: EditorView,
    mark: { open: string; close: string },
  ): void {
    const selection = getCellSelection(view);
    if (!selection) return;
    const block = this.currentBlock(view);
    if (!block) return;
    const rect = cellRect(selection);
    const toggle = (text: string): string => {
      const background = parseCellBackground(text);
      const inner = background ? background.inner : text;
      const next = toggleMark(inner, mark.open, mark.close);
      return background
        ? `<span class="${background.colorClass}">${next}</span>`
        : next;
    };
    const header = [...block.header];
    const rows = block.rows.map((row) => [...row]);
    for (let r = rect.minRow; r <= rect.maxRow; r += 1) {
      for (let c = rect.minCol; c <= rect.maxCol; c += 1) {
        if (r === -1) header[c] = toggle(header[c] ?? "");
        else if (rows[r]) rows[r][c] = toggle(rows[r][c] ?? "");
      }
    }
    this.applyTableRewrite(
      view,
      block,
      header,
      rows,
      rect,
      block.widths,
      block.aligns,
    );
  }

  /**
   * 对选区单元格应用下划线线型 / 线色（选区胶囊面板写回）。
   *
   * 与 `applyInlineMark` 的 toggle 语义不同：面板的 patch 是**设定**而非切换——
   * 逐格把内层文本交给 `applyCellUnderlineStyle`（已有 `<u>` 改 style，无则整段
   * 包一层），背景 span 保留在外。`restore` 剥掉最外层 `<u>` 壳。
   */
  private applyCellUnderlineToSelection(
    view: EditorView,
    patch: { style?: string; color?: string } | "restore",
  ): void {
    const selection = getCellSelection(view);
    if (!selection) return;
    const block = this.currentBlock(view);
    if (!block) return;
    const rect = cellRect(selection);
    const apply = (text: string): string => {
      const background = parseCellBackground(text);
      const inner = background ? background.inner : text;
      const next = applyCellUnderlineStyle(inner, patch);
      return background
        ? `<span class="${background.colorClass}">${next}</span>`
        : next;
    };
    const header = [...block.header];
    const rows = block.rows.map((row) => [...row]);
    for (let r = rect.minRow; r <= rect.maxRow; r += 1) {
      for (let c = rect.minCol; c <= rect.maxCol; c += 1) {
        if (r === -1) header[c] = apply(header[c] ?? "");
        else if (rows[r]) rows[r][c] = apply(rows[r][c] ?? "");
      }
    }
    this.applyTableRewrite(
      view,
      block,
      header,
      rows,
      rect,
      block.widths,
      block.aligns,
    );
  }

  /**
   * 给选区单元格的整段文本包链接 `[text](url)`（#2146）。
   *
   * 已整体是 `[…](…)` 时剥壳还原纯文本（再点一次 = 取消链接）；否则把内层文本
   * （去背景 span）包成 `[内层](url)`，背景 span 保留在外。空单元格不写。
   */
  private applyCellLink(view: EditorView): void {
    const selection = getCellSelection(view);
    if (!selection) return;
    const block = this.currentBlock(view);
    if (!block) return;
    const rect = cellRect(selection);
    const LINK_RE = /^\[([^\]]*)\]\([^)]*\)$/;
    const apply = (text: string): string => {
      const background = parseCellBackground(text);
      const inner = background ? background.inner : text;
      const trimmed = inner.trim();
      const next = LINK_RE.test(trimmed)
        ? inner.replace(trimmed, trimmed.replace(LINK_RE, "$1"))
        : `[${inner}]()`;
      return background
        ? `<span class="${background.colorClass}">${next}</span>`
        : next;
    };
    const header = [...block.header];
    const rows = block.rows.map((row) => [...row]);
    for (let r = rect.minRow; r <= rect.maxRow; r += 1) {
      for (let c = rect.minCol; c <= rect.maxCol; c += 1) {
        if (r === -1) header[c] = apply(header[c] ?? "");
        else if (rows[r]) rows[r][c] = apply(rows[r][c] ?? "");
      }
    }
    this.applyTableRewrite(
      view,
      block,
      header,
      rows,
      rect,
      block.widths,
      block.aligns,
    );
  }

  /**
   * 清除选区单元格的行内格式（#2146）：对每个单元格内层文本跑 `stripInlineMarks`，
   * 剥掉粗 / 斜 / 删除线 / 代码 / `<u>` / 颜色 span，保留链接与背景 span。
   */
  private clearCellFormat(view: EditorView): void {
    const selection = getCellSelection(view);
    if (!selection) return;
    const block = this.currentBlock(view);
    if (!block) return;
    const rect = cellRect(selection);
    const apply = (text: string): string => {
      const background = parseCellBackground(text);
      const inner = background ? background.inner : text;
      const next = stripInlineMarks(inner);
      return background
        ? `<span class="${background.colorClass}">${next}</span>`
        : next;
    };
    const header = [...block.header];
    const rows = block.rows.map((row) => [...row]);
    for (let r = rect.minRow; r <= rect.maxRow; r += 1) {
      for (let c = rect.minCol; c <= rect.maxCol; c += 1) {
        if (r === -1) header[c] = apply(header[c] ?? "");
        else if (rows[r]) rows[r][c] = apply(rows[r][c] ?? "");
      }
    }
    this.applyTableRewrite(
      view,
      block,
      header,
      rows,
      rect,
      block.widths,
      block.aligns,
    );
  }

  /**
   * 写回表格并让正在编辑的单元格即时可见。
   *
   * 先派发（块源码前进），再把新文本渲染进该单元格的编辑层——`updateDOM` 会
   * 跳过它，所以这是编辑态唯一的落点。不 `view.focus()`：那会模糊编辑层，
   * 用户得再点一次才看得到效果（#2181）。
   */
  private applyTableRewrite(
    view: EditorView,
    block: TableBlock,
    header: string[],
    rows: string[][],
    rect: { minRow: number; maxRow: number; minCol: number; maxCol: number },
    widths?: number[],
    aligns?: (Align | null)[],
  ): void {
    dispatchKeepingScroll(view, () => {
      this.rewrite(view, block, header, rows, widths, aligns);
    });
    for (let r = rect.minRow; r <= rect.maxRow; r += 1) {
      for (let c = rect.minCol; c <= rect.maxCol; c += 1) {
        const raw = r === -1 ? (header[c] ?? "") : (rows[r]?.[c] ?? "");
        applyToOpenEditor(view, block.index, r, c, raw);
      }
    }
  }

  /** 循环所选列的对齐（缺省 → 左 → 中 → 右 → 缺省）。 */
  private cycleColumnAlign(view: EditorView): void {
    const selection = getCellSelection(view);
    if (!selection) return;
    const block = this.currentBlock(view);
    if (!block) return;
    const rect = cellRect(selection);
    const aligns = [...block.aligns];
    for (let c = rect.minCol; c <= rect.maxCol; c += 1) {
      aligns[c] = cycleAlign(aligns[c] ?? null);
    }
    this.applyTableRewrite(
      view,
      block,
      [...block.header],
      block.rows,
      rect,
      block.widths,
      aligns,
    );
  }

  /** 把所选列设为指定对齐（胶囊对齐面板左 / 中 / 右三项）。 */
  private setColumnAlign(view: EditorView, align: Align): void {
    const selection = getCellSelection(view);
    if (!selection) return;
    const block = this.currentBlock(view);
    if (!block) return;
    const rect = cellRect(selection);
    const aligns = [...block.aligns];
    for (let c = rect.minCol; c <= rect.maxCol; c += 1) {
      aligns[c] = align;
    }
    this.applyTableRewrite(
      view,
      block,
      [...block.header],
      block.rows,
      rect,
      block.widths,
      aligns,
    );
  }

  /** 给选区单元格的内层文本上 / 换 / 剥文字色 span。 */
  private applyCellColorToSelection(view: EditorView, color: string): void {
    const selection = getCellSelection(view);
    if (!selection) return;
    const block = this.currentBlock(view);
    if (!block) return;
    const rect = cellRect(selection);
    const apply = (text: string): string => {
      const background = parseCellBackground(text);
      const inner = background ? background.inner : text;
      const next = applyCellColor(inner, color);
      return background
        ? `<span class="${background.colorClass}">${next}</span>`
        : next;
    };
    const header = [...block.header];
    const rows = block.rows.map((row) => [...row]);
    for (let r = rect.minRow; r <= rect.maxRow; r += 1) {
      for (let c = rect.minCol; c <= rect.maxCol; c += 1) {
        if (r === -1) header[c] = apply(header[c] ?? "");
        else if (rows[r]) rows[r][c] = apply(rows[r][c] ?? "");
      }
    }
    this.applyTableRewrite(
      view,
      block,
      header,
      rows,
      rect,
      block.widths,
      block.aligns,
    );
  }

  /** 给选区单元格的外层文本上 / 换 / 剥背景 span。 */
  private applyCellBackgroundToSelection(
    view: EditorView,
    color: string,
  ): void {
    const selection = getCellSelection(view);
    if (!selection) return;
    const block = this.currentBlock(view);
    if (!block) return;
    const rect = cellRect(selection);
    const apply = (text: string): string => applyCellBackground(text, color);
    const header = [...block.header];
    const rows = block.rows.map((row) => [...row]);
    for (let r = rect.minRow; r <= rect.maxRow; r += 1) {
      for (let c = rect.minCol; c <= rect.maxCol; c += 1) {
        if (r === -1) header[c] = apply(header[c] ?? "");
        else if (rows[r]) rows[r][c] = apply(rows[r][c] ?? "");
      }
    }
    this.applyTableRewrite(
      view,
      block,
      header,
      rows,
      rect,
      block.widths,
      block.aligns,
    );
  }
  refreshOverlay(view: EditorView): void {
    const wrap = this.wrapEl?.isConnected
      ? this.wrapEl
      : view.dom.querySelector<HTMLElement>(
          `.cm-table-wrap[data-table-index="${this.tableIndex}"]`,
        );
    const table = wrap?.querySelector<HTMLTableElement>("table.cm-table");
    const boundaries = wrap?.querySelector<HTMLElement>(".cm-table-boundaries");
    if (wrap && table && boundaries)
      this.renderBoundaries(boundaries, wrap, table);
  }

  /**
   * 列宽拖拽：在内部列边界 `index`（index 与 index+1 之间）上按下。
   * 拖动中只改 widget 内联样式（`<col>` 宽度），松手提交一个事务。
   */
  startColumnResize(view: EditorView, index: number, startX: number): void {
    flushDirtyTables(view);
    view.dom.querySelector<HTMLElement>(".cm-table-cell-input")?.blur();
    const block = this.currentBlock(view);
    if (!block || index < 0 || index + 1 >= block.header.length) return;
    const table = this.tableEl?.isConnected
      ? this.tableEl
      : view.dom.querySelector<HTMLTableElement>(
          `table.cm-table[data-table-index="${this.tableIndex}"]`,
        );
    const colgroup = table?.querySelector("colgroup");
    if (!table || !colgroup) return;
    const cols = Array.from(colgroup.children) as HTMLTableColElement[];
    if (cols.length !== block.header.length) return;

    const widths = [...block.widths];
    const pairTotal = widths[index] + widths[index + 1];
    const tableWidth = table.getBoundingClientRect().width || 1;
    const minPct = Math.max(
      4,
      Math.min(45, Math.ceil((MIN_COLUMN_WIDTH / tableWidth) * 100)),
    );
    const upper = 100 - minPct;
    this.resizing = true;
    // 列宽拖拽期间抑制单元格选区工具条，并清掉按压前可能存在的选区（#11）：
    // 热区按压不该留下选区，否则松手会浮出旧工具条。
    activeColumnResizes.add(view);
    clearCellSelection(view);

    let lastLeft = widths[index];
    let moved = false;
    let raf = 0;
    let pending: number[] | null = null;

    const apply = (next: number[]): void => {
      const liveTable = this.tableEl?.isConnected
        ? this.tableEl
        : view.dom.querySelector<HTMLTableElement>(
            `table.cm-table[data-table-index="${this.tableIndex}"]`,
          );
      const liveCols = liveTable
        ? Array.from(liveTable.querySelectorAll("colgroup col"))
        : [];
      if (liveCols.length !== next.length) return;
      next.forEach((w, i) => {
        (liveCols[i] as HTMLTableColElement).style.width = `${w}%`;
      });
    };
    const schedule = (next: number[]): void => {
      pending = next;
      if (raf) return;
      if (typeof requestAnimationFrame !== "function") {
        apply(next);
        return;
      }
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (pending) apply(pending);
      });
    };

    const onMove = (event: PointerEvent): void => {
      const width = table.getBoundingClientRect().width || 1;
      const dx = event.clientX - startX;
      if (!moved && Math.abs(dx) < DRAG_THRESHOLD) return;
      moved = true;
      const ratio = (dx / width) * 100;
      let left = Math.min(upper, Math.max(minPct, widths[index] + ratio));
      if (pairTotal - left < minPct) left = pairTotal - minPct;
      if (left < minPct) left = minPct;
      lastLeft = left;
      const next = [...widths];
      next[index] = left;
      next[index + 1] = pairTotal - left;
      schedule(next);
    };

    const finish = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish, true);
      window.removeEventListener("pointercancel", finish);
      if (raf && typeof cancelAnimationFrame === "function")
        cancelAnimationFrame(raf);
      raf = 0;
      this.resizing = false;
      activeColumnResizes.delete(view);
      // 松手时清掉拖拽期间可能残留的选区与旧工具条（#11）。
      clearCellSelection(view);
      closeCellSelectionCapsule();
      view.dom
        .querySelectorAll(".cm-table-toolbar")
        .forEach((node) => node.remove());
      if (!moved) return;
      const left = Math.min(upper, Math.max(minPct, Math.round(lastLeft)));
      const next = [...block.widths];
      next[index] = left;
      next[index + 1] = pairTotal - left;
      const sum = next.reduce((a, b) => a + b, 0);
      next[index + 1] += 100 - sum;
      this.commitWidths(view, next);
      this.refreshOverlay(view);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish, true);
    window.addEventListener("pointercancel", finish);
  }

  /**
   * 列条拖拽：pointerdown 记录起点，移动超过 `BAR_DRAG_THRESHOLD` 才进入拖拽
   * （否则松手仍是选中）；拖动中显示竖直插入线，松手按目标索引重排。
   */
  startColumnDrag(view: EditorView, from: number, event: PointerEvent): void {
    this.startBarDrag(view, "col", from, event);
  }

  /** 行条拖拽：同 `startColumnDrag`，指示线为水平线。 */
  startRowDrag(view: EditorView, from: number, event: PointerEvent): void {
    this.startBarDrag(view, "row", from, event);
  }

  private startBarDrag(
    view: EditorView,
    kind: "col" | "row",
    from: number,
    event: PointerEvent,
  ): void {
    if (activeBarDrags.has(view)) return;
    flushDirtyTables(view);
    view.dom.querySelector<HTMLElement>(".cm-table-cell-input")?.blur();
    const block = this.currentBlock(view);
    if (!block) return;
    const wrap =
      this.wrapEl?.isConnected === true
        ? this.wrapEl
        : view.dom.querySelector<HTMLElement>(
            `.cm-table-wrap[data-table-index="${this.tableIndex}"]`,
          );
    const table = wrap?.querySelector<HTMLTableElement>("table.cm-table");
    if (!wrap || !table) return;

    const count = kind === "col" ? block.header.length : block.rows.length;
    if (from < 0 || from >= count) return;

    // quiet 式判定（#2367）：该条已在同型整行 / 整列选区内 → 本次拖动是「移动」
    // （既有 R-8 行为）；否则是「扩选」——起手选中该条，沿条拖动扩展选区。
    //
    // `fromBarDrag` 排除上一条拖拽留下的整行 / 整列选区：它是扩选的结果，不是
    // 用户单击 / Shift 点出来的「已选中」状态。不排除的话，连续第二次拖拽会被
    // 判成移动 → 用户看到「拖了没反应」（实为静默重排，第四轮反馈）。
    const existing = getCellSelection(view);
    const selectionKind = kind === "col" ? "cols" : "rows";
    const alreadySelected =
      existing !== null &&
      !existing.fromBarDrag &&
      existing.tableIndex === this.tableIndex &&
      (existing.kind ?? "range") === selectionKind &&
      barIndexInRange(existing, kind, from);
    const mode: "select" | "move" = alreadySelected ? "move" : "select";

    const tableRect = table.getBoundingClientRect();
    const boundaries: number[] = [];
    if (kind === "col") {
      const head = table.rows[0];
      for (let col = 0; col <= count; col += 1) {
        if (col === 0) boundaries.push(tableRect.left);
        else if (col === count) boundaries.push(tableRect.right);
        else {
          const cell = head?.cells[col];
          boundaries.push(
            cell ? cell.getBoundingClientRect().left : tableRect.left,
          );
        }
      }
    } else {
      for (let r = 0; r <= count; r += 1) {
        if (r === count) boundaries.push(tableRect.bottom);
        else {
          const tr = table.rows[r + 1];
          boundaries.push(tr ? tr.getBoundingClientRect().top : tableRect.top);
        }
      }
    }

    const wrapRect = wrap.getBoundingClientRect();
    const originX = tableRect.left - wrapRect.left;
    const originY = tableRect.top - wrapRect.top;

    const line = document.createElement("div");
    line.className =
      kind === "col"
        ? "cm-table-drop-line cm-table-drop-line-col"
        : "cm-table-drop-line cm-table-drop-line-row";
    line.style.position = "absolute";
    line.style.pointerEvents = "none";
    line.style.zIndex = "8";
    line.style.opacity = "0";

    const state: BarDragState = {
      view,
      tableIndex: this.tableIndex,
      kind,
      from,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      target: from,
      line: null,
      thumb: null,
      wrap,
      mode,
      anchor: from,
      shiftKey: event.shiftKey,
      platformKey: event.metaKey || event.ctrlKey,
    };

    const placeLine = (target: number): void => {
      if (!line.isConnected) return;
      const clamped = Math.min(Math.max(target, 0), count);
      if (kind === "col") {
        const x =
          clamped === 0
            ? 0
            : clamped === count
              ? tableRect.width
              : boundaries[clamped]! - tableRect.left;
        line.style.left = `${originX + x}px`;
        line.style.top = `${originY}px`;
        line.style.width = "2px";
        line.style.height = `${tableRect.height}px`;
      } else {
        const y =
          clamped === count
            ? tableRect.height
            : boundaries[clamped]! - tableRect.top;
        line.style.left = `${originX}px`;
        line.style.top = `${originY + y}px`;
        line.style.width = `${tableRect.width}px`;
        line.style.height = "2px";
      }
    };

    const clearLine = (): void => {
      clearBarDragArtifacts(state);
    };

    // 缩略图（#2289）：拖拽激活时创建，跟随指针，松手 / 取消时随
    // `clearBarDragArtifacts` 一起移除。内容取表格文本的紧凑表示。
    const makeThumb = (): HTMLElement => {
      const thumb = document.createElement("div");
      thumb.className = "cm-table-drag-thumb";
      thumb.style.position = "fixed";
      thumb.style.pointerEvents = "none";
      thumb.style.zIndex = "20";
      thumb.style.opacity = "0";
      thumb.textContent = buildBarDragThumbText(
        kind,
        from,
        block.header,
        block.rows,
      );
      document.body.appendChild(thumb);
      return thumb;
    };

    const placeThumb = (moveEvent: PointerEvent): void => {
      const thumb = state.thumb;
      if (!thumb) return;
      const margin = 12;
      const maxLeft = window.innerWidth - thumb.offsetWidth - margin;
      const maxTop = window.innerHeight - thumb.offsetHeight - margin;
      thumb.style.left = `${Math.min(
        Math.max(moveEvent.clientX + margin, margin),
        Math.max(margin, maxLeft),
      )}px`;
      thumb.style.top = `${Math.min(
        Math.max(moveEvent.clientY + margin, margin),
        Math.max(margin, maxTop),
      )}px`;
    };

    const onMove = (moveEvent: PointerEvent): void => {
      const dx = moveEvent.clientX - state.startX;
      const dy = moveEvent.clientY - state.startY;
      const travelled = kind === "col" ? Math.abs(dx) : Math.abs(dy);
      if (!state.active && travelled < BAR_DRAG_THRESHOLD) return;
      const pointer = kind === "col" ? moveEvent.clientX : moveEvent.clientY;
      if (!state.active) {
        state.active = true;
        if (state.mode === "select") {
          // 扩选起手即落定锚点行 / 列，随后 head 跟指针（quiet Drag::Bars）。
          this.setBarSelection(view, kind, state.anchor, state.anchor);
        } else {
          state.line = line;
          state.thumb = makeThumb();
          wrap.appendChild(line);
          wrap.classList.add(BAR_DRAG_CLASS[kind]);
          wrap.dataset.barDragging = "1";
          document.body.classList.add("cm-table-bar-dragging");
          line.style.opacity = "1";
        }
      }
      if (state.mode === "select") {
        state.target = barIndexAt(pointer, boundaries, count);
        this.setBarSelection(view, kind, state.anchor, state.target);
        return;
      }
      state.target = insertionIndexAt(pointer, boundaries);
      placeLine(state.target);
      placeThumb(moveEvent);
      if (state.thumb) state.thumb.style.opacity = "1";
    };

    const detach = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("keydown", onWindowKey, true);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("pointerdown", onOutsidePointerdown, true);
      view.dom.removeEventListener("keydown", onKey, true);
    };

    const finish = (): void => {
      detach();
      const wasActive = state.active;
      const target = state.target;
      const mode = state.mode;
      activeBarDrags.delete(view);
      clearLine();

      // 单击（未拖动）带修饰键：Shift 从现有同型选区锚点扩选；⌘/Ctrl 加 / 减。
      // 这条路径先于 mode 分支——无论起手是选中还是未选中，Shift/⌘ 都按「修改
      // 现有选区」处理（quiet bar_down 的 shift 语义）。
      if (!wasActive && (state.shiftKey || state.platformKey)) {
        const existing = getCellSelection(view);
        const sameKind =
          existing !== null &&
          existing.tableIndex === this.tableIndex &&
          (existing.kind ?? "range") === (kind === "col" ? "cols" : "rows");
        if (sameKind) {
          const anchor =
            kind === "col" ? existing!.anchorCol : existing!.anchorRow;
          if (state.platformKey && !state.shiftKey) {
            const inRange = barIndexInRange(existing!, kind, from);
            if (inRange) {
              // ⌘ 在选区内：收窄成只有该条（quiet 的「选中段单击」）。
              this.setBarSelection(view, kind, from, from);
            } else {
              this.setBarSelection(view, kind, anchor, from);
            }
          } else {
            this.setBarSelection(view, kind, anchor, from);
          }
          this.refreshOverlay(view);
          view.focus();
          return;
        }
      }

      if (mode === "select") {
        // 扩选：过阈值 = 落定 anchor..target 整行 / 整列（fromBarDrag 标记，
        // 让下一次拖拽不被误判成移动）；未过阈值 = 单击选中该条（走
        // selectColumnFor / selectRowFor，不带 fromBarDrag——否则 R-8 的
        // 「先单击选中该条，再拖」永远判不出移动）。
        if (wasActive) {
          this.setBarSelection(view, kind, state.anchor, target);
        } else if (kind === "col") {
          this.selectColumnFor(view, from);
        } else {
          this.selectRowFor(view, from);
        }
        this.refreshOverlay(view);
        view.focus();
        return;
      }
      if (!wasActive) {
        if (kind === "col") this.selectColumnFor(view, from);
        else this.selectRowFor(view, from);
        this.refreshOverlay(view);
        view.focus();
        return;
      }
      if (kind === "col") this.commitColumnMove(view, from, target);
      else this.commitRowMove(view, from, target);
    };

    const cancel = (): void => {
      detach();
      activeBarDrags.delete(view);
      clearLine();
    };

    const onKey = (keyEvent: KeyboardEvent): void => {
      if (keyEvent.key !== "Escape") return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      cancel();
    };

    // Escape 绑在 window 捕获阶段：拖拽中焦点常在条 / 按钮上，view.dom 的
    // keydown 收不到，残留（#2227）。capture 保证任何焦点下都取消。
    const onWindowKey = (keyEvent: KeyboardEvent): void => {
      if (keyEvent.key !== "Escape") return;
      if (!activeBarDrags.has(view)) return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      cancel();
    };

    // 窗口失焦（切应用 / Alt-Tab）与指针落到表格外，都是「拖拽被打断」——
    // 不取消就留下 2px 主色插入线（#2227）。
    const onWindowBlur = (): void => {
      cancel();
    };
    const onOutsidePointerdown = (pointerEvent: PointerEvent): void => {
      const path = pointerEvent.composedPath();
      const inside = path.some(
        (node) =>
          node instanceof HTMLElement &&
          node.matches?.(".cm-table-wrap") === true,
      );
      if (inside) return;
      cancel();
    };

    activeBarDrags.set(view, state);

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish, true);
    window.addEventListener("pointercancel", cancel, true);
    window.addEventListener("keydown", onWindowKey, true);
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("pointerdown", onOutsidePointerdown, true);
    view.dom.addEventListener("keydown", onKey, true);
  }

  private commitColumnMove(view: EditorView, from: number, to: number): void {
    flushDirtyTables(view);
    const block = this.currentBlock(view);
    if (!block) return;
    const moved = moveColumnData(
      block.header,
      block.rows,
      block.widths,
      block.aligns,
      from,
      to,
    );
    this.rewrite(
      view,
      block,
      moved.header,
      moved.rows,
      moved.widths,
      moved.aligns,
    );
    view.focus();
  }

  private commitRowMove(view: EditorView, from: number, to: number): void {
    flushDirtyTables(view);
    const block = this.currentBlock(view);
    if (!block) return;
    const rows = moveRows(block.rows, from, to);
    this.rewrite(
      view,
      block,
      [...block.header],
      rows,
      block.widths,
      block.aligns,
    );
    view.focus();
  }

  /** 一个事务写回列宽（重写注释行 + 表格）。 */
  private commitWidths(view: EditorView, widths: number[]): void {
    flushDirtyTables(view);
    const block = this.currentBlock(view);
    if (!block) return;
    this.rewrite(
      view,
      block,
      [...block.header],
      block.rows,
      widths,
      block.aligns,
    );
    view.focus();
  }

  private openCellMenu(
    view: EditorView,
    row: number,
    col: number,
    anchor: HTMLElement | null,
  ): void {
    flushDirtyTables(view);
    const block = this.currentBlock(view);
    const cell = block?.cells.find((c) => c.row === row && c.col === col);
    if (!cell) return;
    // 零宽锚点：菜单在单元格起点插入，锚范围是单元格正文，所以关闭菜单绝不会
    // 吃掉单元格文本。项集直接用全局新增手柄的 `addHandleCommands`（A-9.3：
    // 单元格菜单项集与全局菜单严格相等），不再另立一份；落点仍按单元格净化。
    // 锚到实际画出的那个手柄（转换或新增），让面板总开在它旁边，而不是
    // `coordsAtPos` 恰好落下的位置（#492）。
    const anchorRect = anchor?.getBoundingClientRect();
    const rect =
      anchorRect && anchorRect.width > 0
        ? {
            left: anchorRect.left,
            right: anchorRect.right,
            top: anchorRect.top,
            bottom: anchorRect.bottom,
          }
        : undefined;
    openInsertMenu(
      view,
      cell.from,
      addHandleCommands,
      { from: cell.from, to: cell.to },
      "cell",
      rect,
    );
  }

  toDOM(view?: EditorView): HTMLElement {
    this.view = view ?? null;
    const wrap = document.createElement("div");
    wrap.className = "cm-table-wrap";
    wrap.dataset.tableIndex = String(this.tableIndex);
    this.wrapEl = wrap;
    // 把表格拿出 CM6 的可编辑区：没有这个，浏览器会在点击单元格间隙时把原生
    // 光标放进外层 contenteditable，按键会落进 CM6 丢弃的 DOM。
    wrap.setAttribute("contenteditable", "false");

    const table = document.createElement("table");
    table.className = "cm-table";
    table.setAttribute("data-testid", "cm-table");
    table.dataset.tableIndex = String(this.tableIndex);
    this.tableEl = table;
    table.appendChild(this.buildColGroup());

    // ── 表头行 ────────────────────────────────────────────────────────────
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    this.header.forEach((text, col) => {
      headRow.appendChild(this.buildCell(view ?? null, "th", -1, col, text));
    });
    thead.appendChild(headRow);
    table.appendChild(thead);

    // ── 正文行 ─────────────────────────────────────────────────────────────
    const tbody = document.createElement("tbody");
    this.rows.forEach((row, r) => {
      const tr = document.createElement("tr");
      row.forEach((text, col) => {
        tr.appendChild(this.buildCell(view ?? null, "td", r, col, text));
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);

    wrap.appendChild(table);

    const boundaries = document.createElement("div");
    boundaries.className = "cm-table-boundaries";
    wrap.appendChild(boundaries);
    this.boundariesEl = boundaries;

    if (view) {
      registerLiveTableWidget(view, this);
      installTablePointer(view);
      this.wireExternalFlush(view);
      // 圆点显隐与线显隐解耦（#740）：圆点在 wrap 内全显，最近的 2px 线作插入
      // 位置反馈，离开 widget 清空。
      this.wireBoundaryReveal(wrap, boundaries);
      // 真机布局（字体/纸面）完成晚于 toDOM；尺寸变化时重算边界层，避免 pin /
      // 拖拽热区停留在旧几何上导致点击无响应。
      if (typeof ResizeObserver === "function") {
        this.resizeObserver?.disconnect();
        this.resizeObserver = new ResizeObserver(() => {
          if (!this.resizing && wrap.isConnected) this.refreshOverlay(view);
        });
        this.resizeObserver.observe(table);
      }
      // 布局在 toDOM 里同步不可用，所以下一帧测量。node 环境单测可能没有 rAF。
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() =>
          this.renderBoundaries(boundaries, wrap, table),
        );
      } else {
        this.renderBoundaries(boundaries, wrap, table);
      }
    }

    return wrap;
  }

  /** 构建一个 `th`/`td`，带文本 span 与插入把手。 */
  private buildCell(
    view: EditorView | null,
    tag: "th" | "td",
    row: number,
    col: number,
    text: string,
  ): HTMLElement {
    const el = document.createElement(tag);
    el.dataset.row = String(row);
    el.dataset.col = String(col);
    const align = this.aligns[col] ?? null;
    if (align) el.style.textAlign = align;
    if (this.cells.some((c) => c.active && c.row === row && c.col === col)) {
      el.classList.add("cm-table-cell-active");
    }

    // 整个文本是 `mdb-bg-*` span 的单元格把单元格本身上色，只显示内部文本——
    // span 标记永远不进 DOM。
    const background = parseCellBackground(text);
    if (background) {
      el.dataset.cellBg = background.colorClass;
      el.classList.add(cellBackgroundClass(background.colorClass));
    }

    // 块级内容（标题 / 列表）需要块级容器：span 里塞 div 不是合法 HTML。
    const body = document.createElement("div");
    body.className = "cm-table-cell-text";
    body.setAttribute("data-testid", "cm-table-cell-text");
    body.dataset.row = String(row);
    body.dataset.col = String(col);
    const displayText = background ? background.inner : text;
    body.dataset.rawText = displayText;
    const cellSpan = this.cells.find((c) => c.row === row && c.col === col);
    const cellHits = cellSpan
      ? cellHitRanges(text, cellSpan.from, cellSpan.to, this.hits)
      : [];
    body.dataset.hits = JSON.stringify(cellHits);
    body.replaceChildren(
      renderBlockDomWithHits(displayText, cellHits, {
        ...this.options,
        mediaFromBase: this.from,
      }),
    );
    el.appendChild(body);

    const selection = view ? getCellSelection(view) : null;
    if (
      selection &&
      selection.tableIndex === this.tableIndex &&
      isCellInSelection(selection, row, col)
    ) {
      el.classList.add("cm-table-cell-selected");
      const kind = selection.kind ?? "range";
      if (kind === "rows") el.classList.add("cm-table-row-selected");
      if (kind === "cols") el.classList.add("cm-table-col-selected");
    }

    // 表头单元格不渲染手柄（#739）：手柄是内容菜单入口，表头没有可转换的内容块。
    let handle: HTMLElement | null = null;
    if (row >= 0) {
      handle = document.createElement("div");
      // `.cm-table-cell-handle` 是接线/外部点击守卫（`slash.ts`）；`.mdb-table-cell-handle`
      // 是公开一致性锚点（R-TABLE-04）。两者指同一个节点。
      handle.className = "cm-table-cell-handle";
      handle.classList.add("mdb-table-cell-handle");
      handle.setAttribute("data-testid", "cm-table-cell-handle");
      handle.dataset.row = String(row);
      handle.dataset.col = String(col);
      applyCellHandleState(handle, text);
      el.appendChild(handle);

      // 单元格新增「+」（A-9.2）：与转换手柄并列，位于单元格内左边线内侧，
      // 菜单项集与转换手柄、全局新增手柄三者相同（A-9.3）。用户⑤：表格内
      // 悬停图标一律不可见，故 CSS 让 .cm-table-cell-add 常驻 opacity:0 +
      // pointer-events:none；节点保留给 slash 外部点击守卫（slash.ts）。
      const add = document.createElement("div");
      add.className = "cm-table-cell-add";
      add.setAttribute("data-testid", "cm-table-cell-add");
      add.dataset.row = String(row);
      add.dataset.col = String(col);
      add.setAttribute("aria-label", "插入内容");
      add.setAttribute("data-no-tip", "");
      add.replaceChildren(renderIcon(ADD_ICON_NAME));
      el.appendChild(add);
    }

    if (view) this.wireCell(view, el, handle, row, col);
    return el;
  }

  /** `<colgroup>` 把列宽百分比落到 `<col>`，固定布局据此分配宽度。 */
  private buildColGroup(): HTMLTableColElement {
    const colgroup = document.createElement("colgroup");
    const widths =
      this.widths.length === this.header.length
        ? this.widths
        : evenColumnWidths(this.header.length, 100);
    for (const width of widths) {
      const col = document.createElement("col");
      col.style.width = `${width}%`;
      colgroup.appendChild(col);
    }
    return colgroup;
  }

  /** 就地刷新 `<colgroup>`（列数或百分比变化时）。 */
  private syncColGroup(table: HTMLTableElement): void {
    const colgroup = table.querySelector("colgroup");
    if (!colgroup) return;
    const widths =
      this.widths.length === this.header.length
        ? this.widths
        : evenColumnWidths(this.header.length, 100);
    while (colgroup.children.length > widths.length)
      colgroup.removeChild(colgroup.lastElementChild as Node);
    for (let i = 0; i < widths.length; i += 1) {
      let col = colgroup.children[i] as HTMLTableColElement | undefined;
      if (!col) {
        col = document.createElement("col");
        colgroup.appendChild(col);
      }
      col.style.width = `${widths[i]}%`;
    }
  }

  /**
   * 让活动的 `<table>` 形状匹配当前 header/rows，而不重建已存在的单元格
   * （#385c）。插入路径过去在维度变化时返回假 `eq`，于是 CM6 把整个 widget
   * 扔掉重建——每个单元格、每个把手监听器，外加一遍全新的边界遍历——只为
   * 一行/一列的差异。新单元格被构建并接线；多余单元格被丢弃；存活的单元格
   * 保留监听器并由 `updateDOM` 刷新。
   */
  private reconcileStructure(table: HTMLTableElement, view: EditorView): void {
    const headRow = table.tHead?.rows[0];
    if (headRow) {
      while (headRow.cells.length > this.header.length) headRow.deleteCell(-1);
      for (let col = 0; col < this.header.length; col += 1) {
        if (!headRow.cells[col]) {
          headRow.appendChild(
            this.buildCell(view, "th", -1, col, this.header[col] ?? ""),
          );
        }
      }
    }

    const tbody = table.tBodies[0];
    if (tbody) {
      while (tbody.rows.length > this.rows.length) tbody.deleteRow(-1);
      for (let r = 0; r < this.rows.length; r += 1) {
        let tr = tbody.rows[r];
        if (!tr) tr = tbody.insertRow(-1);
        while (tr.cells.length > this.header.length) tr.deleteCell(-1);
        for (let col = 0; col < this.header.length; col += 1) {
          if (!tr.cells[col]) {
            tr.appendChild(
              this.buildCell(view, "td", r, col, this.rows[r]?.[col] ?? ""),
            );
          }
        }
      }
    }
    this.syncColGroup(table);
  }

  /**
   * 接线一个单元格：指针选区（点击 = 编辑，拖拽/shift = 范围）加插入把手。
   *
   * 编辑器本身由 `openCellEditor` 在文档 mouseup 上构建；这里只跟踪选区矩形，
   * 因为拖拽不能打开编辑器。选区存在视图级状态（`cell-selection.ts`），所以
   * 它能跨 mousedown 捕获期间发生的 widget 重建存活。
   */
  /**
   * 单元格按压：记录选区 anchor 并把指针事件拦在 widget 内。
   *
   * 由 `installTablePointer` 的 `view.dom` 委托调用（`composedPath()` 读快照），
   * 不绑在单元格元素上——widget 在 mousedown 捕获期间被 CM6 重建，逐节点监听器
   * 随旧节点被分离，嵌套视图里因此完全收不到点击。
   */
  beginCellDrag(
    view: EditorView,
    cellEl: HTMLElement,
    tableIndex: number,
    row: number,
    col: number,
    event: MouseEvent,
  ): void {
    event.preventDefault();
    event.stopPropagation();

    // 立刻提交任何仍开在另一个单元格上的编辑器。本次按压的编辑器在 mouseup
    // 打开（这样拖拽可以改为选择），在那之前旧 input 会保持焦点并吞掉第一个
    // 按键。
    view.dom.querySelector<HTMLElement>(".cm-table-cell-input")?.blur();

    const existing = getCellSelection(view);
    if (event.shiftKey) {
      // Shift 按压一律不进编辑态：已有选区则延伸成矩形，没有则把本次按压记成
      // anchor 并标记 `moved`，松手时保留选区而不开编辑器（否则 shift 起手
      // 的那一格会被当成普通点击，编辑层吞掉选区胶囊）。
      //
      // 编辑层可能还挂在当前格上（用户点 A 格进入编辑，再 shift 点 B）。它
      // 挡住了选区工具条（`renderBoundaries` 见 input 即不渲染），所以先落定
      // 编辑再延伸选区——选区操作优先于编辑。
      settleOpenCellEditor(view);
      if (existing && existing.tableIndex === tableIndex) {
        setCellSelection(view, {
          ...existing,
          headRow: row,
          headCol: col,
          explicit: true,
        });
      } else {
        setCellSelection(view, {
          tableIndex,
          anchorRow: row,
          anchorCol: col,
          headRow: row,
          headCol: col,
          explicit: true,
        });
        activeCellDrags.set(view, {
          tableIndex,
          anchorRow: row,
          anchorCol: col,
          moved: true,
        });
      }
      this.refreshOverlay(view);
      return;
    }

    // 记录 anchor。`moved` 在指针第一次移到另一个单元格时翻真，这正是松手时
    // 区分拖拽（保留范围）与点击（打开编辑器）的依据。
    activeCellDrags.set(view, {
      tableIndex,
      anchorRow: row,
      anchorCol: col,
      moved: false,
    });
    const selection: CellSelection = {
      tableIndex,
      anchorRow: row,
      anchorCol: col,
      headRow: row,
      headCol: col,
    };
    setCellSelection(view, selection);
    this.refreshOverlay(view);
  }

  private wireCell(
    view: EditorView,
    cellEl: HTMLElement,
    handle: HTMLElement | null,
    row: number,
    col: number,
  ): void {
    const tableIndex = this.tableIndex;

    cellEl.addEventListener("mouseenter", () => {
      const drag = activeCellDrags.get(view);
      if (!drag || drag.tableIndex !== tableIndex) return;
      if (row === drag.anchorRow && col === drag.anchorCol) return;
      drag.moved = true;
      setCellSelection(view, {
        tableIndex,
        anchorRow: drag.anchorRow,
        anchorCol: drag.anchorCol,
        headRow: row,
        headCol: col,
        explicit: true,
      });
      this.refreshOverlay(view);
    });

    // 把手：按压打开，悬停只标记入口。仅进入就打开会在指针只是擦过把手时触发
    // 插入菜单（#385b）——最后一列最糟，它的把手贴在 wrap 边缘。
    if (handle) {
      handle.addEventListener("mouseenter", () => {
        handle.classList.add("cm-table-cell-handle-active");
      });
      handle.addEventListener("mouseleave", () => {
        handle.classList.remove("cm-table-cell-handle-active");
      });
    }
  }

  /**
   * 指针按压落在所有单元格之外时落定暂存单元格。捕获阶段，这样即使单元格自己
   * 的监听器阻止了传播它仍会触发。
   */
  private wireExternalFlush(view: EditorView): void {
    if (externalFlushWired.has(view)) return;
    externalFlushWired.add(view);
    view.dom.addEventListener(
      "mousedown",
      (event) => {
        if (event.defaultPrevented) return;
        const path = event.composedPath();
        const wrapNode = path.find(
          (node): node is HTMLElement =>
            node instanceof HTMLElement &&
            node.matches?.(".cm-table-wrap") === true,
        );
        if (wrapNode) {
          // 按压落在 wrap 内但不是单元格 / 工具条 / 编辑层 / 把手：视为「点空白
          // 取消选区」（#13）。点单元格由 beginCellDrag 自己设选区。
          const onInteractive = path.some(
            (node) =>
              node instanceof HTMLElement &&
              (node.matches?.("td[data-row], th[data-row]") ||
                node.matches?.(".cm-table-cell-input") ||
                node.matches?.(".cm-table-toolbar") ||
                node.matches?.(".cm-table-cell-handle") ||
                node.matches?.(".cm-table-cell-add") ||
                node.matches?.(".cm-table-pin") ||
                node.matches?.(".cm-table-col-bar") ||
                node.matches?.(".cm-table-row-bar") ||
                node.matches?.(".cm-table-resize") ||
                node.matches?.(".mdb-slash-menu")),
          );
          if (onInteractive) return;
          flushDirtyTables(view);
          clearCellSelection(view);
          return;
        }
        const inside = path.some(
          (node) =>
            node instanceof HTMLElement &&
            (node.matches?.(".cm-table-wrap") ||
              node.matches?.(".mdb-slash-menu")),
        );
        if (inside) return;
        flushDirtyTables(view);
        clearCellSelection(view);
      },
      true,
    );
  }

  /**
   * wrap 指针进入即点亮全部插入 pin（Quiet 式边界手柄）；离开隐藏。
   *
   * pin 落在真实列/行**边界**（不是中点）：列 pin 在表格上边框之上、行 pin 在
   * 左边框之左；悬停放大并点亮该边界的 2px 主色插入线，点击在该边界直插。
   * 单元格手柄 / 「+」的可交互态跟随同一 `data-pe-on`（#1320 症状 B）。
   */
  private wireBoundaryReveal(
    wrap: HTMLElement,
    _boundaries: HTMLElement,
  ): void {
    wrap.addEventListener("mouseenter", () => {
      wrap.dataset.peOn = "1";
    });
    wrap.addEventListener("mousemove", () => {
      wrap.dataset.peOn = "1";
    });
    wrap.addEventListener("mouseleave", () => {
      delete wrap.dataset.peOn;
    });
  }

  /**
   * 在测量后的表格上构建插入 pin 层。
   *
   * 列 pin 位于上边框之上、与列边界对齐（含首列前 / 尾列后追加点）；行 pin 位于
   * 左边框之左、与行边界对齐（含表头前 / 尾行后追加点）。pin 接收指针（点击直
   * 插，由 `installTablePointer` 委托）；列宽拖拽热区在表格**内部**边界线上，
   * 与 pin 空间分离。
   */
  private renderBoundaries(
    container: HTMLElement,
    wrap: HTMLElement,
    table: HTMLTableElement,
  ): void {
    if (!container.isConnected && wrap.isConnected) return;
    container.textContent = "";
    if (this.view && !activeBarDrags.has(this.view)) {
      wrap.classList.remove(BAR_DRAG_CLASS.col, BAR_DRAG_CLASS.row);
      wrap.removeAttribute(BAR_DRAG_DATA);
    }

    const wrapRect = wrap.getBoundingClientRect();
    const tableRect = table.getBoundingClientRect();
    const measured = tableRect.width > 0 && tableRect.height > 0;
    const originX = measured ? tableRect.left - wrapRect.left : 0;
    const originY = measured ? tableRect.top - wrapRect.top : 0;
    const totalWidth = measured ? tableRect.width : FALLBACK_TABLE_WIDTH;
    const totalHeight = measured
      ? tableRect.height
      : FALLBACK_ROW_HEIGHT * (this.rows.length + 1);

    const owner = this.view;
    const onPress = (
      el: HTMLElement,
      handler: (event: PointerEvent) => void,
    ): void => {
      el.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        event.stopPropagation();
        handler(event);
      });
      // CM6 自己的 mousedown 处理器仍会跑（工具条在 cm-content 内），它把焦点
      // 抢回 cm-content，正在编辑的单元格因此失焦提交、编辑层被拆掉——用户得
      // 再点一次才看得到工具条效果（#2181）。这里拦掉 mousedown 的默认行为。
      el.addEventListener("mousedown", (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
    };

    const addPin = (
      kind: "col" | "row",
      index: number,
      left: number,
      top: number,
    ): void => {
      const pin = document.createElement("div");
      pin.className = `cm-table-pin cm-table-pin-${kind}`;
      // 首/尾列 pin 的插入高亮是表格自己的外框（用户⑥），不另画一条线：
      // 悬停时给表格加 edge-insert 类点亮外框，pin 自身不画 ::after 线。
      if (kind === "col" && (index === 0 || index === this.header.length)) {
        pin.classList.add(
          index === 0
            ? "cm-table-pin-col-edge-start"
            : "cm-table-pin-col-edge-end",
        );
      }
      pin.setAttribute("data-testid", "cm-table-pin");
      pin.dataset.type = kind;
      if (kind === "col") pin.dataset.col = String(index);
      else pin.dataset.row = String(index);
      pin.style.position = "absolute";
      // 「+」十字心落在边框交叉点：列 pin 中心 =（列边界 x, 表格上边 y），
      // 行 pin 中心 =（表格左边 x, 行边界 y）。CSS 用 translate(-50%,-50%)
      // 把 left/top 当中心点。首/尾交叉点在表格外缘，内缩半个身位让整圆落在
      // wrap 内——边界层不裁切（裁切会切掉半圆，overflow:clip 又会计入
      // scrollWidth 破坏零滚动条）。
      // 只在左右方向内缩：上/下边缘的列 pin 十字心仍须落在表格上/下边框上。
      const inset = PIN_RADIUS;
      pin.style.left = `${Math.min(
        Math.max(left, originX + inset),
        originX + totalWidth - inset,
      )}px`;
      pin.style.top = `${top}px`;
      // 贯穿插入线长度：列 pin 画竖线（= 表格高）、行 pin 画横线（= 表格宽）。
      // 由 CSS 的 ::after 用 var(--line-length) 消费。
      pin.style.setProperty(
        "--line-length",
        `${kind === "col" ? totalHeight : totalWidth}px`,
      );
      pin.style.zIndex = "5";
      pin.addEventListener("mouseenter", () => {
        if (kind === "col" && index === 0)
          table.classList.add("cm-table-edge-insert-left");
        if (kind === "col" && index === this.header.length)
          table.classList.add("cm-table-edge-insert-right");
      });
      pin.addEventListener("mouseleave", () => {
        table.classList.remove(
          "cm-table-edge-insert-left",
          "cm-table-edge-insert-right",
        );
      });
      container.appendChild(pin);
      if (owner) {
        onPress(pin, () => {
          if (kind === "col") this.addColumnFor(owner, index);
          else this.addRowFor(owner, index);
        });
      }
    };

    // 列边界 x：首列前 0、每两列之间（测量值，缺省用百分比）、尾列后 totalWidth。
    const head = table.rows[0];
    const colX: (number | null)[] = [];
    if (measured && head) {
      for (let col = 1; col < this.header.length; col += 1) {
        const cell = head.cells[col];
        colX.push(
          cell ? cell.getBoundingClientRect().left - tableRect.left : null,
        );
      }
    }
    const pctLeft = (col: number): number =>
      this.widths.slice(0, col).reduce((a, b) => a + b, 0) * (totalWidth / 100);

    for (let col = 0; col <= this.header.length; col += 1) {
      const x =
        col === 0
          ? 0
          : col === this.header.length
            ? totalWidth
            : (colX[col - 1] ?? pctLeft(col));
      addPin("col", col, originX + x, originY);
      // 列宽拖拽热区：内部列边界两侧共 10px（左缘 = 边界 −7px）。pin 的十字心
      // 现在落在上边框交叉点，故热区从上边框下方开始，给 pin 留出交叉点。
      if (col > 0 && col < this.header.length) {
        const zone = document.createElement("div");
        zone.className = "cm-table-resize";
        zone.setAttribute("data-testid", "cm-table-resize");
        zone.dataset.index = String(col - 1);
        zone.style.position = "absolute";
        zone.style.left = `${originX + x - 7}px`;
        zone.style.top = `${originY + RESIZE_ZONE_TOP}px`;
        zone.style.width = `${RESIZE_HOT_ZONE}px`;
        zone.style.height = `${totalHeight - RESIZE_ZONE_TOP}px`;
        zone.style.zIndex = "6";
        zone.style.cursor = "col-resize";
        container.appendChild(zone);
        if (owner) {
          onPress(zone, (event) =>
            this.startColumnResize(owner, col - 1, event.clientX),
          );
        }
      }
    }

    // 行边界 y：表头分隔线、每个正文行顶边、尾行下追加。
    const rowY: (number | null)[] = [];
    if (measured) {
      for (let r = 0; r < this.rows.length; r += 1) {
        const tr = table.rows[r + 1];
        rowY.push(tr ? tr.getBoundingClientRect().top - tableRect.top : null);
      }
    }
    for (let r = 0; r <= this.rows.length; r += 1) {
      const y =
        r === this.rows.length
          ? totalHeight
          : (rowY[r] ?? ((r + 1) / (this.rows.length + 1)) * totalHeight);
      addPin("row", r, originX, originY + y);
    }

    // 列条（顶部）/ 行条（左侧）：点击选中整列 / 整行，供删除入口使用。
    for (let col = 0; col < this.header.length; col += 1) {
      const left = col === 0 ? 0 : (colX[col - 1] ?? pctLeft(col));
      const width =
        col === this.header.length - 1
          ? totalWidth - left
          : (colX[col] ?? pctLeft(col + 1)) - left;
      const bar = document.createElement("div");
      bar.className = "cm-table-col-bar";
      bar.setAttribute("data-testid", "cm-table-col-bar");
      bar.dataset.col = String(col);
      bar.style.position = "absolute";
      bar.style.left = `${originX + left}px`;
      bar.style.top = `${originY}px`;
      bar.style.width = `${width}px`;
      bar.style.height = "6px";
      bar.style.zIndex = "5";
      container.appendChild(bar);
      if (owner)
        onPress(bar, (event) => this.startColumnDrag(owner, col, event));
    }
    for (let r = 0; r < this.rows.length; r += 1) {
      const top = rowY[r] ?? ((r + 1) / (this.rows.length + 1)) * totalHeight;
      const height =
        r === this.rows.length - 1
          ? totalHeight - top
          : (rowY[r + 1] ?? ((r + 2) / (this.rows.length + 1)) * totalHeight) -
            top;
      const bar = document.createElement("div");
      bar.className = "cm-table-row-bar";
      bar.setAttribute("data-testid", "cm-table-row-bar");
      bar.dataset.row = String(r);
      bar.style.position = "absolute";
      // 行条进左边框内（与列条进上边框内对称）：条带完全落在表格左缘之内。
      bar.style.left = `${originX}px`;
      bar.style.top = `${originY + top}px`;
      bar.style.height = `${height}px`;
      bar.style.zIndex = "5";
      container.appendChild(bar);
      if (owner) onPress(bar, (event) => this.startRowDrag(owner, r, event));
    }

    // 选区存在时浮出表格选区胶囊（#2146）：与正文选区工具条同一组件、同一视觉
    // 语言，按钮集为单元格可适用的子集（链接 / 对齐 / 清除格式 + 粗斜下划删除线
    // 代码 / 颜色 / 复制，整行整列再加删除）。单元格文本编辑态不显示：编辑格的
    // 行内格式已由正文同款选区胶囊承担（selectionchange → openCellCapsule），
    // 两套工具条叠在同一格上会互相盖住。按压进行中也不渲染：点击路径 mousedown
    // 就设选区、mouseup 才开编辑器，中途渲染的工具条会闪现一帧再残留（反馈⑤）。
    const selection = this.view ? getCellSelection(this.view) : null;
    if (
      selection &&
      selection.tableIndex === this.tableIndex &&
      owner &&
      !wrap.querySelector(".cm-table-cell-input") &&
      !(this.view && activeCellDrags.has(this.view)) &&
      !(this.view && activeColumnResizes.has(this.view))
    ) {
      const rect = cellRect(selection);
      const kind = selection.kind ?? "range";
      const isColumn =
        kind === "cols" ||
        (rect.minRow === -1 &&
          rect.maxRow === this.rows.length - 1 &&
          rect.minCol === rect.maxCol);
      const isRow =
        kind === "rows" ||
        (rect.minCol === 0 &&
          rect.maxCol === this.header.length - 1 &&
          rect.minRow === rect.maxRow);
      const anchor = this.cellSelectionAnchor(rect, originX, originY);
      this.mountCellCapsule(
        owner,
        rect,
        {
          delete: (isColumn && this.header.length > 1) || isRow,
          kind,
        },
        anchor,
      );
    } else {
      this.closeCellSelectionCapsule();
    }

    if (wrap.matches(":hover")) wrap.dataset.peOn = "1";
  }

  /**
   * 选区胶囊的视口锚点：取选区左上角单元格的矩形，水平居中、放在单元格上方。
   * 胶囊 `place` 会再按自身尺寸夹进视口，这里只给一个大致落点。
   */
  private cellSelectionAnchor(
    rect: { minRow: number; maxRow: number; minCol: number; maxCol: number },
    originX: number,
    originY: number,
  ): { x: number; y: number } {
    const host = this.view?.dom.querySelector<HTMLElement>(
      `.cm-table[data-table-index="${this.tableIndex}"]`,
    );
    const row = rect.minRow === -1 ? -1 : rect.minRow;
    const cell = host?.querySelector<HTMLElement>(
      `[data-row="${row}"][data-col="${rect.minCol}"]`,
    );
    const cellRect = cell?.getBoundingClientRect();
    if (cellRect && cellRect.width > 0) {
      return {
        x: cellRect.left + cellRect.width / 2,
        y: cellRect.top,
      };
    }
    return {
      x:
        originX +
        (this.widths.slice(0, rect.minCol).reduce((a, b) => a + b, 0) / 100) *
          FALLBACK_TABLE_WIDTH,
      y:
        originY +
        (rect.minRow === -1 ? 0 : FALLBACK_ROW_HEIGHT * (rect.minRow + 1)),
    };
  }

  /**
   * 挂载（或重挂）表格选区胶囊。同一视图只保留一个：先销毁旧的，避免
   * renderBoundaries 因 resize / 重建反复调用时叠出多条工具条。
   */
  private mountCellCapsule(
    view: EditorView,
    rect: { minRow: number; maxRow: number; minCol: number; maxCol: number },
    options: { delete: boolean; kind: CellSelectionKind },
    anchor: { x: number; y: number },
  ): void {
    const signature = `${rect.minRow},${rect.maxRow},${rect.minCol},${rect.maxCol}/${options.delete}/${options.kind}`;
    if (cellCapsuleView === view && cellCapsuleSignature === signature) return;
    this.closeCellSelectionCapsule();
    cellCapsuleView = view;
    cellCapsuleSignature = signature;

    const block = this.currentBlock(view);
    const aligns = block?.aligns ?? [];
    const currentAlign = (() => {
      for (let c = rect.minCol; c <= rect.maxCol; c += 1) {
        const a = aligns[c];
        if (a) return a;
      }
      return null;
    })();

    const primary: CapsuleItem[] = [
      {
        id: "format-link",
        label: "链接",
        icon: "link",
        run: () => this.applyCellLink(view),
      },
      {
        id: "align",
        label: "对齐",
        icon: "alignLeft",
        run: () => this.cycleColumnAlign(view),
      },
      {
        id: "clear-format",
        label: "清除格式",
        icon: "brush",
        run: () => this.clearCellFormat(view),
      },
    ];
    const secondary: CapsuleItem[] = [
      {
        id: "format-bold",
        label: "加粗",
        icon: "bold",
        run: () => this.applyInlineMark(view, { open: "**", close: "**" }),
      },
      {
        id: "format-italic",
        label: "斜体",
        icon: "italic",
        run: () => this.applyInlineMark(view, { open: "*", close: "*" }),
      },
      {
        id: "format-underline",
        label: "下划线",
        icon: "underline",
        run: () => this.applyInlineMark(view, { open: "<u>", close: "</u>" }),
      },
      {
        id: "format-strike",
        label: "删除线",
        icon: "strike",
        run: () => this.applyInlineMark(view, { open: "~~", close: "~~" }),
      },
      {
        id: "format-code",
        label: "行内代码",
        icon: "code",
        run: () => this.applyInlineMark(view, { open: "`", close: "`" }),
      },
      {
        id: "capsule-font",
        label: "颜色",
        icon: "palette",
        run: () => {},
      },
      {
        id: "history-copy",
        label: "复制",
        icon: "copy",
        run: () => this.copySelectionFor(view),
      },
      {
        id: "history-cut",
        label: "剪切",
        icon: "cut",
        run: () => this.cutSelectionFor(view),
      },
      {
        id: "history-paste",
        label: "粘贴",
        icon: "paste",
        run: () => {
          void this.pasteIntoSelectionFor(view);
        },
      },
    ];
    if (options.delete) {
      secondary.push({
        id: "history-delete",
        label: "删除",
        icon: "trash",
        run: () => this.deleteSelectionFor(view),
      });
    }

    const handle = createCapsuleToolbar(
      primary,
      secondary,
      () => {
        if (cellCapsuleView === view) cellCapsuleView = null;
      },
      {
        font: FONT_COLORS,
        background: BACKGROUND_COLORS,
        apply: (kind, className) => {
          if (kind === "font") this.applyCellColorToSelection(view, className);
          else this.applyCellBackgroundToSelection(view, className);
        },
        current: () => {
          const text = this.selectedCellsText(rect);
          const font = /<span class="mdb-color-/.test(text)
            ? ((text.match(/<span class="(mdb-color-[\w-]+)"/) ?? [])[1] ?? "")
            : "";
          const background = /<span class="mdb-bg-/.test(text)
            ? ((text.match(/<span class="(mdb-bg-[\w-]+)"/) ?? [])[1] ?? "")
            : "";
          return { font, background };
        },
      },
      anchor,
      {
        current: currentAlign,
        run: (value) => {
          if (value === "left" || value === "center" || value === "right") {
            this.setColumnAlign(view, value);
            return;
          }
          this.cycleColumnAlign(view);
        },
      },
      {
        run: (patch) => {
          this.applyCellUnderlineToSelection(view, patch);
        },
        current: () => {
          const block = this.currentBlock(view);
          if (!block) return {};
          for (let r = rect.minRow; r <= rect.maxRow; r += 1) {
            for (let c = rect.minCol; c <= rect.maxCol; c += 1) {
              const raw =
                r === -1 ? (block.header[c] ?? "") : (block.rows[r]?.[c] ?? "");
              const state = readCellUnderlineStyle(stripCellBackground(raw));
              if (state.style || state.color) return state;
            }
          }
          return {};
        },
      },
    );
    cellSelectionCapsule = handle;
  }

  /** 销毁表格选区胶囊（#2146）。 */
  private closeCellSelectionCapsule(): void {
    closeCellSelectionCapsule();
  }

  /** 选区矩形内所有单元格文本（制表符分隔），供复制与色板当前态读取。 */
  private selectedCellsText(rect: {
    minRow: number;
    maxRow: number;
    minCol: number;
    maxCol: number;
  }): string {
    const block = this.currentBlock(this.view!);
    if (!block) return "";
    const lines: string[] = [];
    for (let r = rect.minRow; r <= rect.maxRow; r += 1) {
      const cells: string[] = [];
      for (let c = rect.minCol; c <= rect.maxCol; c += 1) {
        const raw =
          r === -1 ? (block.header[c] ?? "") : (block.rows[r]?.[c] ?? "");
        cells.push(stripCellBackground(raw));
      }
      lines.push(cells.join("\t"));
    }
    return lines.join("\n");
  }

  /**
   * 采纳新状态，同时**保留**现有 DOM。
   *
   * 在 `eq` 里改 `this` 是 CM6 在保留我们 DOM 的同时把新状态交给我们的唯一
   * 地方。内容或维度变化返回 false 会走 `updateDOM`，它就地协调结构（#385c），
   * 而不是丢弃并重建每个单元格；只有不同的表格序号才强制重画，因为 DOM 是
   * 表格专属的。
   */
  eq(other: WidgetType): boolean {
    if (!(other instanceof TableWidget)) return false;
    if (this.tableIndex !== other.tableIndex) return false;
    if (this.header.length !== other.header.length) return false;
    if (this.rows.length !== other.rows.length) return false;
    if (JSON.stringify(this.header) !== JSON.stringify(other.header))
      return false;
    if (JSON.stringify(this.rows) !== JSON.stringify(other.rows)) return false;
    // 命中区间变化必须让 eq 返回 false：CM6 只在 eq 为假时才调 updateDOM
    // （eq 为真会整块复用 DOM、跳过刷新），而 updateDOM 才会按命中重画单元格。
    if (JSON.stringify(this.hits) !== JSON.stringify(other.hits)) return false;
    // 列宽变化（拖拽提交）同理：eq 为真会跳过 colgroup 刷新。
    if (JSON.stringify(this.widths) !== JSON.stringify(other.widths))
      return false;
    // 对齐变化（≡ 循环）同理：eq 为真会跳过单元格 text-align 刷新。
    if (JSON.stringify(this.aligns) !== JSON.stringify(other.aligns))
      return false;
    this.header = other.header;
    this.rows = other.rows;
    this.cells = other.cells;
    this.hits = other.hits;
    this.widths = other.widths;
    this.aligns = other.aligns;
    this.from = other.from;
    this.to = other.to;
    return true;
  }

  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    this.view = view;
    // 重建可能在这个单元格 input 的 blur 落地前替换掉这个 widget；暂存文本必须
    // 仍到达文档，所以每次更新都是落定点（#433）。
    scheduleTableFlush(view);
    const wrap = dom as HTMLElement;
    const table = wrap.querySelector<HTMLTableElement>("table.cm-table");
    const boundaries = wrap.querySelector<HTMLElement>(".cm-table-boundaries");
    if (!table || !boundaries) return false;
    wrap.dataset.tableIndex = String(this.tableIndex);
    table.dataset.tableIndex = String(this.tableIndex);
    this.wrapEl = wrap;
    this.tableEl = table;
    this.boundariesEl = boundaries;

    // 在刷新文本前先把 DOM 增/缩到新维度：单元格按 data-row/data-col 寻址，
    // 所以复用的单元格不需要重建。
    this.reconcileStructure(table, view);

    const selection = getCellSelection(view);
    // 跳过正在编辑的单元格：它的文本在 input 里直到编辑落定，所以在这里从文档
    // 刷新会覆盖它。
    for (const cell of this.cells) {
      const body = wrap.querySelector<HTMLElement>(
        `.cm-table-cell-text[data-row="${cell.row}"][data-col="${cell.col}"]`,
      );
      if (!body) continue;
      const cellEl = body.parentElement;
      if (cellEl && !cellEl.querySelector(".cm-table-cell-input")) {
        const raw = this.cellText(cell.row, cell.col);
        const background = parseCellBackground(raw);
        const displayText = background ? background.inner : raw;
        const previousRaw = body.dataset.rawText ?? "";
        const cellHits = cellHitRanges(raw, cell.from, cell.to, this.hits);
        const hitsKey = JSON.stringify(cellHits);
        // 文本或命中区间任一变化都要重画：命中变化时文本不变，单看 previousRaw
        // 会跳过刷新，标记就永不更新。
        if (previousRaw !== displayText || body.dataset.hits !== hitsKey) {
          body.dataset.rawText = displayText;
          body.dataset.hits = hitsKey;
          body.replaceChildren(
            renderBlockDomWithHits(displayText, cellHits, {
              ...this.options,
              mediaFromBase: this.from,
            }),
          );
        }
        // 手柄图标跟着内容走：空 <-> 有内容 两态都要立刻切（#108）。
        const cellHandle = cellEl?.querySelector<HTMLElement>(
          ".cm-table-cell-handle",
        );
        if (cellHandle) applyCellHandleState(cellHandle, displayText);
        if (background) {
          cellEl.dataset.cellBg = background.colorClass;
          cellEl.classList.add(cellBackgroundClass(background.colorClass));
        } else {
          delete cellEl.dataset.cellBg;
          for (const cls of [...cellEl.classList]) {
            if (cls.startsWith("cm-table-cell-bg-"))
              cellEl.classList.remove(cls);
          }
        }
      }
      if (cellEl) {
        cellEl.classList.toggle("cm-table-cell-active", cell.active);
        const align = this.aligns[cell.col] ?? null;
        if (align) cellEl.style.textAlign = align;
        else cellEl.style.removeProperty("text-align");
        const selected =
          selection !== null &&
          selection.tableIndex === this.tableIndex &&
          isCellInSelection(selection, cell.row, cell.col);
        cellEl.classList.toggle("cm-table-cell-selected", selected);
        const kind =
          selection && selection.tableIndex === this.tableIndex
            ? (selection.kind ?? "range")
            : "range";
        cellEl.classList.toggle(
          "cm-table-row-selected",
          selected && kind === "rows",
        );
        cellEl.classList.toggle(
          "cm-table-col-selected",
          selected && kind === "cols",
        );
      }
    }

    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() =>
        this.renderBoundaries(boundaries, wrap, table),
      );
    } else {
      this.renderBoundaries(boundaries, wrap, table);
    }
    return true;
  }

  /**
   * widget 消失了（表格被删，或编辑器因模式切换被拆除）。丢掉它拥有的任何锚定
   * 菜单，而不是让孤儿面板浮在另一个视图上。
   */
  destroy(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.resizing = false;
    const drag = this.view ? activeBarDrags.get(this.view) : undefined;
    if (drag && drag.tableIndex === this.tableIndex) {
      abortBarDrag(this.view!);
    }
    if (!this.view) return;
    unregisterLiveTableWidget(this.view, this);
    // widget 正在消失（表格被删，或视图拆除）。flush 任何暂存单元格，让编辑
    // 永不因重建而丢失（#433）。
    scheduleTableFlush(this.view);
    releaseInsertMenu(this.view, "anchor");
    releaseInsertMenu(this.view, "cell");
    releaseInsertMenu(this.view, "context");
    // 拆除运行在 CM6 update 内，所以同步 flush 会抛并丢失暂存文本。改为延后
    // （没有暂存时是 no-op）。
    scheduleTableFlush(this.view);
  }

  /**
   * 让 CM6 自己的处理器进不了 widget DOM。这与默认一致，这里显式说明，让单元格
   * 依赖的隔离不是无声的。
   */
  ignoreEvent(): boolean {
    return true;
  }
}

// --- 装饰工厂 ----------------------------------------------------------------

export function createTableDecorations(
  docText: string,
  activeFrom: number = -1,
  activeTo: number = -1,
  hits: { from: number; to: number }[] = [],
  options?: EditorDecorationsOptions,
): Range<Decoration>[] {
  const decorations: Range<Decoration>[] = [];
  const activity: CellActivity = {
    from: activeFrom,
    to: activeTo,
    active: activeFrom >= 0,
  };

  for (const table of findTables(docText, activity, hits)) {
    decorations.push(
      Decoration.replace({ widget: new TableWidget(table, options) }).range(
        table.from,
        table.to,
      ),
    );
  }

  return decorations;
}

/** 供预览态复用：按文档顺序返回每张表的列宽（注释优先，缺失回退内容估算）。 */
export function tableWidthsFromMarkdown(text: string): number[][] {
  return findTables(text).map((table) => table.widths);
}

/**
 * 隐藏独占一行的列宽注释（`<!-- table-widths: … -->`）。
 *
 * 紧邻表头的注释已被表格 widget 的替换区间覆盖（`findTables` 把 `from` 上移
 * 到注释行），这里只补**孤立**的那些——它们不与任何表格相邻（中间隔了空行），
 * 过去在编辑态渲染成一行可见源码（第四轮反馈「表格宽度源码显示」）。预览侧
 * DOMPurify 本就会剥掉注释，两态因此同貌。
 *
 * 围栏代码块内的同名行是代码内容，跳过。
 */
export function createTableWidthsCommentDecorations(
  docText: string,
): Range<Decoration>[] {
  const tables = findTables(docText);
  const inTable = (pos: number): boolean =>
    tables.some((table) => pos >= table.from && pos < table.to);
  const ranges: Range<Decoration>[] = [];
  const fences = fencedCodeRanges(docText);
  const inFence = (pos: number): boolean =>
    fences.some((range) => pos >= range.from && pos <= range.to);

  let offset = 0;
  for (const line of docText.split("\n")) {
    if (
      line.trim() !== "" &&
      !inFence(offset) &&
      !inTable(offset) &&
      TABLE_WIDTHS_RE.test(line.trim())
    ) {
      ranges.push(Decoration.replace({}).range(offset, offset + line.length));
    }
    offset += line.length + 1;
  }
  return ranges;
}

/**
 * 引用容器内的表格 widget：复用 `TableWidget` 的单元格编辑 / 工具条 / 列宽拖拽，
 * 只把「写回文档」换成回调（引用内容里的表格写回整块引用源码）。
 */
export class QuoteTableWidget extends TableWidget {
  constructor(
    block: TableBlock,
    options: EditorDecorationsOptions | undefined,
    private readonly onRewrite: (
      header: string[],
      rows: string[][],
      widths?: number[],
      aligns?: (Align | null)[],
    ) => void,
  ) {
    super(block, options);
  }

  override rewrite(
    _view: EditorView,
    _block: TableBlock,
    header: string[],
    rows: string[][],
    widths?: number[],
    aligns?: (Align | null)[],
  ): void {
    this.onRewrite(header, rows, widths, aligns);
  }
}
