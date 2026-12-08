/* 容器内部块的 DOM 渲染（表格单元格 / 分栏 / 高亮块内容区）。
 *
 * 为什么存在
 * --------------------------------------------------------------------------
 * 正文装饰（`heading.ts` / `list.ts` / `boldItalic.ts` / `code.ts`）输出的是
 * CM6 `Decoration` 范围，只能落在**可编辑**的文档文本上。单元格与分栏的内容区
 * 是 widget 内的 DOM，CM6 装饰到不了——过去只能 `textContent` 贴源码，于是
 * `## 标题` / `- 列表` 这类块级语法在容器内退化成源码格式（A5）。
 *
 * 本模块是正文装饰的 **DOM 孪生**：标题 / 列表 / 引用 / 行内复用同一批解析助手
 * 与类名词汇（`headingRegex` / `classifyListLine` / `createContentLineElement` /
 * `renderCellText`）；代码块 / 表格交给预览渲染器（`renderers/markdown.ts`）；
 * 媒体（图片 / 视频 / 音频 / 文件）用 `mediaKindOf` + 调用方传入的
 * `resolveImage` / `resolveEmbed` 造**真元素**——编辑态与预览态因此走同一条
 * 渲染语言，容器内容不再各自漂移（E-8 / A-5.3 / #2059）。
 *
 * 复用点：
 * - 标题：`heading.ts` 的 `headingRegex` 与 `HEADING_CLASS` / `cm-hN`。
 * - 列表：`list.ts` 的 `classifyListLine` 与 `createContentLineElement`。
 * - 行内：`cell-text.ts` 的 `renderCellText`。
 * - 块级：`renderers/markdown.ts` 的 `renderMarkdown`（已 DOMPurify 净化）。
 * - 媒体：`lib/mediaUrl.ts` 的 `mediaKindOf` + `EditorDecorationsOptions` 的
 *   `resolveImage` / `resolveEmbed`。
 */
import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HEADING_CLASS, headingRegex } from "./heading";
import { classifyListLine, createContentLineElement } from "./list";
import { computeOrderedNumbers, listLineDepths } from "../list-number";
import { renderCellText, type CellHitRange } from "./cell-text";
import { QUOTE_CLASS } from "./quote";
import { findCalloutBlocks } from "./callout";
import { resolveCalloutType } from "../callout-types";
import { calloutCssVars, highlightCssVars } from "../callout-attrs";
import {
  buildColumnShell,
  columnShellFromGrid,
  type ColumnShellBlock,
} from "./columns";
import { parseColumns } from "../block-tree/index";
import { renderMarkdown } from "../../renderers/markdown";
import { mediaKindOf, mediaUrlForPath } from "../../lib/mediaUrl";
import {
  renderContainerMediaSlot,
  MEDIA_KIND_ATTR,
} from "./mediaSlot";
import { appendUnresolvedPlaceholder } from "./image";
import type { EditorDecorationsOptions } from "./index";

const FENCE_OPEN_RE = /^ {0,3}(?:(`{3,})|(~{3,}))/;
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})\s*$/;
const TABLE_ROW_RE = /^ {0,3}\|/;
const DELIM_ROW_RE = /^ {0,3}(?=[-\s|:]*\|)(?=[-\s|:]*-)[-\s|:]*$/;

/** 独占一行的 HTML 注释（如 `<!-- table-widths: … -->`）：显示态隐藏。 */
const HTML_COMMENT_LINE_RE = /^\s*<!--[\s\S]*?-->\s*$/;
/** 水平分割线：`---` / `***` / `___`（同字符 ≥3，允许字符间空格）。 */
const HR_LINE_RE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
/** 表格列宽注释行：`<!-- table-widths: 40,35,25 -->`（百分比整数，和 = 100）。 */
const TABLE_WIDTHS_LINE_RE = /^\s*<!--\s*table-widths:\s*([0-9,\s]+?)\s*-->\s*$/;
/** markdown 图片：`![alt](path)`，可选同行属性块 `{…}`。 */
const MD_IMAGE_LINE_RE = /^ {0,3}!\[([^\]]*)\]\(([^)]+)\)\s*(?:\{([^}]*)\})?\s*$/;
/** 本仓自定义媒体语法：`!路径.ext`（可带空格/中文），可选同行 `{…}`。 */
const BARE_MEDIA_LINE_RE = /^ {0,3}!([^\[][\s\S]*?)(?:\{([^}]*)\})?\s*$/;

/**
 * 把容器内部的一段文本渲染成块级 DOM。
 *
 * `options` 提供 `resolveImage` / `resolveEmbed` 时，媒体行渲染成真
 * `<img>` / `<video>` / `<audio>` / 附件卡；缺省时媒体行回退为普通文本（不回归）。
 */
export function renderBlockDom(
  text: string,
  options?: EditorDecorationsOptions,
): HTMLElement {
  return renderBlockDomWithHits(text, [], options);
}

/**
 * `renderBlockDom` 的命中版：`hits` 是 `text` 的局部命中区间，按行拆分后
 * 换算成各行局部区间再交给 `renderCellText` 包裹标记。
 */
export function renderBlockDomWithHits(
  text: string,
  hits: CellHitRange[] = [],
  options?: EditorDecorationsOptions,
): HTMLElement {
  const container = document.createElement("div");
  if (text === "") return container;

  let lineStart = 0;
  for (const run of splitBlockRuns(text)) {
    if (run.kind === "block") {
      const el = renderMarkdownElement(run.text);
      if (run.widths) applyTableWidths(el, run.widths);
      container.appendChild(el);
      lineStart = run.end;
      continue;
    }
    if (run.kind === "callout") {
      container.appendChild(renderCalloutElement(run.block, options));
      lineStart = run.end;
      continue;
    }
    if (run.kind === "columns") {
      container.appendChild(buildColumnShell(run.block, options));
      lineStart = run.end;
      continue;
    }
    if (run.kind === "media") {
      const media = renderMediaElement(run.text, run.from, options);
      container.appendChild(media ?? renderPlainLine(run.text.split("\n")[0]!));
      lineStart = run.end;
      continue;
    }
    if (run.kind === "comment") {
      // 独占行 HTML 注释：显示态隐藏，不产出可见元素。
      lineStart = run.end;
      continue;
    }
    const runText = run.text;
    const lines = runText.split("\n");
    const orderedNumbers = new Map(
      computeOrderedNumbers(lines).map((entry) => [entry.line, entry.number]),
    );
    const depths = listDepthsOfLines(lines);
    let offset = 0;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]!;
      const absStart = lineStart + offset;
      const absEnd = absStart + line.length;
      const lineHits = hits
        .filter((h) => h.from < absEnd && h.to > absStart)
        .map((h) => ({
          from: Math.max(h.from, absStart) - absStart,
          to: Math.min(h.to, absEnd) - absStart,
        }));
      container.appendChild(
        renderBlockLine(
          line,
          orderedNumbers.get(index + 1),
          lineHits.length > 0 ? lineHits : undefined,
          depths.get(index),
        ),
      );
      offset += line.length + 1;
    }
    lineStart = run.end;
  }
  return container;
}

type BlockRun =
  | { kind: "block"; text: string; end: number; widths?: number[] }
  | { kind: "callout"; block: CalloutBlock; end: number }
  | { kind: "columns"; block: ColumnShellBlock; end: number }
  | { kind: "media"; text: string; from: number; end: number }
  | { kind: "comment"; text: string; end: number }
  | { kind: "lines"; text: string; end: number };

type CalloutBlock = ReturnType<typeof findCalloutBlocks>[number];

/** 一段容器文本里的一个分栏块：行下标区间 + 只读骨架。 */
interface ColumnRun {
  startIdx: number;
  endIdx: number;
  end: number;
  shell: ColumnShellBlock;
}

/**
 * 把文本里的分栏围栏解析成 run 列表。
 *
 * 栏切分与宽度取自块树 `parseColumns`（与顶层分栏同源，第 k 个顶层块落第 k 栏）；
 * 非 col 围栏与未闭合围栏不产出，回落成普通行。
 */
function columnRunsOf(text: string, lines: string[]): ColumnRun[] {
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  const runs: ColumnRun[] = [];
  for (const grid of parseColumns(text)) {
    const startIdx = starts.findIndex((s) => s === grid.from);
    if (startIdx < 0) continue;
    let endIdx = startIdx;
    while (endIdx + 1 < lines.length && starts[endIdx + 1]! < grid.to) {
      endIdx += 1;
    }
    runs.push({
      startIdx,
      endIdx,
      end: grid.to,
      shell: columnShellFromGrid(grid),
    });
  }
  return runs;
}

/**
 * 把一段容器文本切成「块级结构 / 标注 / 分栏 / 媒体 / 注释 / 普通行」六类 run。
 *
 * 块级结构（围栏代码块 / 管道表格）交预览渲染器；标注（`> [!TYPE]`）交
 * `renderCalloutElement` 建卡片；分栏（`::: {.col-N}`）交 `buildColumnShell`
 * 建布局容器；媒体行交 `renderMediaElement` 造真元素；独占行注释隐藏；其余逐行
 * 走 DOM 孪生，保留 `cm-*` 类名词汇。
 */
function splitBlockRuns(text: string): BlockRun[] {
  const lines = text.split("\n");
  const runs: BlockRun[] = [];
  let i = 0;
  let lineStart = 0;

  const pushLines = (from: number, to: number): void => {
    if (from >= to) return;
    const start = lineOffset(lines, from);
    const end = lineOffset(lines, to - 1) + (lines[to - 1]?.length ?? 0);
    runs.push({ kind: "lines", text: text.slice(start, end), end });
  };

  // 标注块按行下标建索引：一行是否某标注块的首行 / 是否落在某标注块内。
  // `findCalloutBlocks` 的 from/to 是相对本段文本的偏移，与行下标同源。
  const calloutStartByIndex = new Map<number, CalloutBlock>();
  const calloutEndByIndex = new Map<number, number>();
  {
    let offset = 0;
    const starts: number[] = [];
    for (const line of lines) {
      starts.push(offset);
      offset += line.length + 1;
    }
    for (const block of findCalloutBlocks(text)) {
      const startIdx = starts.findIndex((s) => s === block.from);
      if (startIdx < 0) continue;
      calloutStartByIndex.set(startIdx, block);
      let endIdx = startIdx;
      while (endIdx + 1 < lines.length && starts[endIdx + 1]! < block.to) {
        endIdx += 1;
      }
      calloutEndByIndex.set(startIdx, endIdx);
    }
  }

  // 分栏块按行下标建索引，与标注同构。
  const columnStartByIndex = new Map<number, ColumnRun>();
  for (const run of columnRunsOf(text, lines)) {
    columnStartByIndex.set(run.startIdx, run);
  }

  while (i < lines.length) {
    const callout = calloutStartByIndex.get(i);
    if (callout) {
      pushLines(lineStart, i);
      const endIdx = calloutEndByIndex.get(i)!;
      runs.push({ kind: "callout", block: callout, end: callout.to });
      i = endIdx + 1;
      lineStart = i;
      continue;
    }
    const columns = columnStartByIndex.get(i);
    if (columns) {
      pushLines(lineStart, i);
      runs.push({
        kind: "columns",
        block: columns.shell,
        end: columns.end,
      });
      i = columns.endIdx + 1;
      lineStart = i;
      continue;
    }
    const fence = fenceRunEnd(lines, i);
    if (fence !== null) {
      pushLines(lineStart, i);
      const start = lineOffset(lines, i);
      const end = lineOffset(lines, fence) + (lines[fence]?.length ?? 0);
      runs.push({ kind: "block", text: text.slice(start, end), end });
      i = fence + 1;
      lineStart = i;
      continue;
    }
    const table = tableRunEnd(lines, i);
    if (table !== null) {
      pushLines(lineStart, i);
      const start = lineOffset(lines, i);
      const end = lineOffset(lines, table) + (lines[table]?.length ?? 0);
      const widths = tableWidthsBefore(lines, i);
      runs.push({
        kind: "block",
        text: text.slice(start, end),
        end,
        widths: widths ?? undefined,
      });
      i = table + 1;
      lineStart = i;
      continue;
    }
    const mediaEnd = mediaRunEnd(lines, i);
    if (mediaEnd !== null) {
      pushLines(lineStart, i);
      const start = lineOffset(lines, i);
      const end = lineOffset(lines, mediaEnd) + (lines[mediaEnd]?.length ?? 0);
      runs.push({ kind: "media", text: text.slice(start, end), from: start, end });
      i = mediaEnd + 1;
      lineStart = i;
      continue;
    }
    if (HTML_COMMENT_LINE_RE.test(lines[i]!)) {
      pushLines(lineStart, i);
      const end = lineOffset(lines, i) + lines[i]!.length;
      runs.push({ kind: "comment", text: lines[i]!, end });
      i += 1;
      lineStart = i;
      continue;
    }
    i += 1;
  }
  pushLines(lineStart, lines.length);
  return runs;
}

function lineOffset(lines: string[], index: number): number {
  let offset = 0;
  for (let i = 0; i < index; i += 1) offset += (lines[i]?.length ?? 0) + 1;
  return offset;
}

/**
 * 从 `start` 起是围栏代码块则返回闭合行下标，否则 null。 */
function fenceRunEnd(lines: string[], start: number): number | null {
  const open = FENCE_OPEN_RE.exec(lines[start] ?? "");
  if (open === null) return null;
  const marker = open[1] ?? open[2] ?? "```";
  const char = marker[0]!;
  const len = marker.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    const close = FENCE_CLOSE_RE.exec(lines[i]!);
    if (close !== null && close[1]![0] === char && close[1]!.length >= len) {
      return i;
    }
  }
  return null;
}

/** 从 `start` 起是管道表格则返回末行下标，否则 null。 */
function tableRunEnd(lines: string[], start: number): number | null {
  if (start + 1 >= lines.length) return null;
  if (!TABLE_ROW_RE.test(lines[start]!)) return null;
  if (!DELIM_ROW_RE.test(lines[start + 1]!)) return null;
  let end = start + 1;
  while (end + 1 < lines.length && TABLE_ROW_RE.test(lines[end + 1]!)) {
    end += 1;
  }
  return end;
}

/** 向上跳过空行，取表格前最近的列宽注释（注释与表头之间可隔空行）。 */
function tableWidthsBefore(lines: string[], tableStart: number): number[] | null {
  for (let j = tableStart - 1; j >= 0; j -= 1) {
    const line = lines[j]!;
    if (line.trim() === "") continue;
    return parseTableWidthsLine(line);
  }
  return null;
}

/** 解析表头上一行的列宽注释；非注释或百分比和不为 100 返回 null。 */
function parseTableWidthsLine(line: string): number[] | null {
  const m = TABLE_WIDTHS_LINE_RE.exec(line);
  if (!m) return null;
  const widths = m[1]!
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isFinite(n));
  if (widths.length === 0) return null;
  if (widths.reduce((a, b) => a + b, 0) !== 100) return null;
  return widths;
}

/** 把列宽百分比落到渲染后表格的 `<colgroup>`，固定布局据此分配，与编辑态一致。 */
function applyTableWidths(host: HTMLElement, widths: number[]): void {
  const table = host.matches("table") ? host : host.querySelector("table");
  if (!(table instanceof HTMLTableElement)) return;
  const colgroup = document.createElement("colgroup");
  for (const width of widths) {
    const col = document.createElement("col");
    col.style.width = `${width}%`;
    colgroup.appendChild(col);
  }
  table.insertBefore(colgroup, table.firstChild);
  table.style.tableLayout = "fixed";
}

/**
 * 从 `start` 起是媒体引用行则返回末行下标（含紧随的 `{…}` 属性行），否则 null。
 *
 * 媒体语法两种：markdown `![alt](path)` 与本仓自定义 `!path.ext`；属性块可同行
 * `{…}`，也可紧随下一行 `{…}`——后者一并并入同一 run 交给 `renderMediaElement`。
 */
function mediaRunEnd(lines: string[], start: number): number | null {
  const line = lines[start] ?? "";
  const md = MD_IMAGE_LINE_RE.exec(line);
  const bare = md ? null : BARE_MEDIA_LINE_RE.exec(line);
  if (!md && !bare) return null;
  const path = (md ? md[2] : bare![1])?.trim() ?? "";
  if (!path) return null;
  // 只有带已知媒体扩展名才当媒体（避免误伤 `!注意` 之类的普通感叹）。
  const kind = mediaKindOf(path);
  if (kind === "file" && !/\.[A-Za-z0-9]+$/.test(path)) return null;
  // 同行已带属性块则不再吞下一行。
  const hasInlineAttrs = Boolean(md ? md[3] : bare![2]);
  if (hasInlineAttrs) return start;
  const next = lines[start + 1];
  if (next !== undefined && /^\s*\{[^}]*\}\s*$/.test(next)) return start + 1;
  return start;
}

/** 解析属性串里的数值/枚举（`width=900 height=1989 align=left`）。 */
function attrNumber(attrs: string, name: string): number | null {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(\\d+)`).exec(attrs);
  return m ? Number(m[1]) : null;
}
function attrAlign(attrs: string): "left" | "center" | "right" | null {
  const m = /(?:^|\s)align\s*=\s*(left|center|right)/.exec(attrs);
  return m ? (m[1] as "left" | "center" | "right") : null;
}

/**
 * 把一个媒体 run（1–2 行）渲染成真元素；解析不到（无 options / 无 src）返回 null，
 * 由调用方回退为普通文本（不回归）。
 */
function renderMediaElement(
  runText: string,
  from: number,
  options?: EditorDecorationsOptions,
): HTMLElement | null {
  if (!options) return null;
  const [firstLine, secondLine] = runText.split("\n");
  const line = firstLine ?? "";
  const md = MD_IMAGE_LINE_RE.exec(line);
  const bare = md ? null : BARE_MEDIA_LINE_RE.exec(line);
  if (!md && !bare) return null;
  const alt = md ? md[1] : "";
  const path = (md ? md[2] : bare![1])?.trim() ?? "";
  if (!path) return null;
  const inlineAttrs = (md ? md[3] : bare![2]) ?? "";
  const nextAttrsMatch =
    secondLine !== undefined ? /^\s*\{([^}]*)\}\s*$/.exec(secondLine) : null;
  const attrs = inlineAttrs || (nextAttrsMatch ? nextAttrsMatch[1] : "");
  const kind = mediaKindOf(path);

  const wrap = document.createElement("div");
  wrap.className = "cm-line";

  if (kind === "image") {
    const src = options.resolveImage?.(path);
    if (!src) return null;
    const img = document.createElement("img");
    img.src = src;
    img.alt = alt;
    img.style.maxWidth = "100%";
    img.style.display = "block";
    const width = attrNumber(attrs, "width");
    const height = attrNumber(attrs, "height");
    if (width !== null) img.style.width = `${width}px`;
    if (height !== null) img.style.height = `${height}px`;
    const align = attrAlign(attrs) ?? "center";
    img.style.marginLeft = align === "left" ? "0" : "auto";
    img.style.marginRight = align === "right" ? "0" : "auto";
    wrap.appendChild(img);
    return wrap;
  }

  if (kind === "video") {
    const resolved = options.resolveEmbed?.(path);
    // 视频走 media://（支持 Range 流式，与顶层视频块同口径）；resolveEmbed 给的
    // 是 asset://，但带本地绝对路径 filePath，据此重建 media://。
    const src =
      (resolved?.filePath ? mediaUrlForPath(resolved.filePath) : null) ??
      resolved?.url ??
      null;
    const align = attrAlign(attrs) ?? "center";
    const width = attrNumber(attrs, "width");
    if (!src) {
      const box = document.createElement("div");
      box.className = "cm-media-widget";
      box.setAttribute(MEDIA_KIND_ATTR, "video");
      appendUnresolvedPlaceholder(box, "video", path);
      wrap.appendChild(box);
      return wrap;
    }
    wrap.appendChild(
      renderContainerMediaSlot({
        paneId: options.paneId ?? "",
        src,
        from,
        baseFrom: options.mediaFromBase,
        align,
        width,
      }),
    );
    return wrap;
  }

  if (kind === "audio") {
    const resolved = options.resolveEmbed?.(path);
    const src = resolved?.url ?? null;
    if (!src) return null;
    const media = document.createElement("audio");
    media.controls = true;
    media.preload = "metadata";
    media.setAttribute("src", src);
    media.style.maxWidth = "100%";
    media.style.display = "block";
    media.style.marginLeft = "auto";
    media.style.marginRight = "auto";
    wrap.appendChild(media);
    return wrap;
  }

  // file：附件卡（文件名 + 可点链接）
  const resolved = options.resolveEmbed?.(path);
  const name = path.split("/").pop() || path;
  const a = document.createElement("a");
  a.textContent = name;
  a.style.cursor = "pointer";
  if (resolved?.url) {
    a.href = resolved.url;
    a.target = "_blank";
    a.rel = "noreferrer";
  }
  wrap.appendChild(a);
  return wrap;
}

/** 媒体无法解析时的回退：按普通行渲染，避免整段丢失。 */
function renderPlainLine(line: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "cm-line";
  el.innerHTML = renderCellText(line);
  return el;
}

/** 把块级结构文本经预览渲染器转成元素（已 DOMPurify 净化）。 */
function renderMarkdownElement(text: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderMarkdown(text);
  const el = host.firstElementChild;
  return el instanceof HTMLElement ? el : host;
}

/**
 * 标注块（`> [!TYPE]`）→ 编辑态卡片。结构 / 类名词汇与 `callout.ts` 的
 * `CalloutWidget.toDOM` 对齐（头部 emoji + 标题 + `.cm-callout-content` 正文），
 * 但不挂交互（取色器 / 就地编辑）——容器显示态是只读渲染，点击整个引用卡片
 * 进嵌套 CM6 后由嵌套视图的 `createCalloutDecorations` 接管编辑。
 * 正文走 `renderBlockDom`，与标注内嵌套标注同级（递归一层由嵌套视图负责）。
 */
function renderCalloutElement(
  block: CalloutBlock,
  options?: EditorDecorationsOptions,
): HTMLElement {
  const typeInfo = resolveCalloutType(block.type);
  const container = document.createElement("div");
  container.className = "cm-callout";
  if (typeInfo) container.classList.add(`cm-callout-tone-${typeInfo.tone}`);
  if (block.type === "highlight") container.classList.add("cm-callout-mark");
  if (block.fold) container.setAttribute("data-fold", block.fold);
  const vars =
    block.type === "highlight"
      ? highlightCssVars(block.attrs)
      : calloutCssVars(block.attrs);
  if (vars.bg) container.style.setProperty("--callout-bg", vars.bg);
  if (vars.border) container.style.setProperty("--callout-border", vars.border);
  if (vars.text) container.style.setProperty("--callout-text", vars.text);
  const emoji = block.attrs.emoji ?? typeInfo?.icon ?? "";
  container.setAttribute("data-callout-emoji", emoji);
  container.setAttribute("data-callout-type", block.type);

  if (block.type === "highlight") {
    const markHeader = document.createElement("div");
    markHeader.className = "cm-callout-header cm-callout-header-mark";
    const markIcon = document.createElement("span");
    markIcon.className = "cm-callout-icon";
    markIcon.setAttribute("data-callout-emoji", emoji);
    markIcon.textContent = emoji;
    markHeader.appendChild(markIcon);
    container.appendChild(markHeader);
  } else {
    const header = document.createElement("div");
    header.className = "cm-callout-header";
    const iconEl = document.createElement("span");
    iconEl.className = "cm-callout-icon";
    iconEl.setAttribute("data-callout-emoji", emoji);
    iconEl.textContent = emoji;
    header.appendChild(iconEl);
    const titleEl = document.createElement("span");
    titleEl.className = "cm-callout-title";
    if (block.title) titleEl.textContent = block.title;
    if (!block.title) titleEl.setAttribute("data-callout-empty-title", "true");
    header.appendChild(titleEl);
    container.appendChild(header);
  }

  if (block.content) {
    const contentEl = document.createElement("div");
    contentEl.className = "cm-callout-content cm-rendered-md";
    contentEl.replaceChildren(renderBlockDom(block.content, options));
    container.appendChild(contentEl);
  }
  return container;
}

/**
 * 引用行：`> ` 前缀剥掉，正文走行内渲染，外观复用正文引用的 `cm-quote` 词汇
 * （左竖线 + 底色）。容器内容区是 widget DOM，CM6 的引用装饰到不了，所以这里
 * 补上同一条渲染语言；否则 `> 引用` 在卡片/分栏里会露成源码 `&gt;`。
 */
const BLOCKQUOTE_RE = /^ {0,3}>\s?(.*)$/;

/** 容器内容行的树深度：与正文装饰同源（`listLineDepths`），按行下标取。 */
function listDepthsOfLines(lines: readonly string[]): Map<number, number> {
  const depths = listLineDepths(
    EditorState.create({
      doc: lines.join("\n"),
      extensions: [markdown({ base: markdownLanguage })],
    }),
  );
  const byLine = new Map<number, number>();
  let pos = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const depth = depths.get(pos);
    if (depth !== undefined) byLine.set(index, depth);
    pos += (lines[index]?.length ?? 0) + 1;
  }
  return byLine;
}

/** 一行源码 → 一个块级元素；`hits` 给定时行内命中子串包裹标记。 */
function renderBlockLine(
  line: string,
  orderedNumber?: number,
  hits?: CellHitRange[],
  depth?: number,
): HTMLElement {
  // headingRegex 是 /gm 全局正则，复用前重置 lastIndex（与 heading.ts 同）。
  headingRegex.lastIndex = 0;
  const heading = headingRegex.exec(line);
  if (heading) {
    const level = heading[1].length;
    const el = document.createElement("div");
    el.className = `${HEADING_CLASS} cm-h${level}`;
    el.innerHTML = renderCellText(heading[2], hits);
    return el;
  }

  const quote = BLOCKQUOTE_RE.exec(line);
  if (quote) {
    const el = document.createElement("div");
    el.className = `cm-line ${QUOTE_CLASS}`;
    el.innerHTML = renderCellText(quote[1], hits);
    return el;
  }

  if (HR_LINE_RE.test(line)) {
    const el = document.createElement("div");
    el.className = "cm-line";
    el.appendChild(document.createElement("hr"));
    return el;
  }

  if (classifyListLine(line).kind !== "plain") {
    return renderListLine(line, orderedNumber, hits, depth);
  }

  const el = document.createElement("div");
  el.className = "cm-line";
  el.innerHTML = renderCellText(line, hits);
  return el;
}

/**
 * 列表行：复用 `createContentLineElement` 的结构（项目符号 / 有序序号 / 任务
 * 复选框），再把尾部的原始文本节点换成行内渲染，使 `- **粗**` 里的 `**` 不残留。
 */
function renderListLine(
  line: string,
  orderedNumber?: number,
  hits?: CellHitRange[],
  depth?: number,
): HTMLElement {
  const el = createContentLineElement(line, orderedNumber, depth);
  const last = el.lastChild;
  if (last && last.nodeType === Node.TEXT_NODE) {
    const raw = last.textContent ?? "";
    if (raw.trim() !== "") {
      const body = document.createElement("span");
      body.innerHTML = renderCellText(raw, hits);
      el.replaceChild(body, last);
    }
  }
  return el;
}
