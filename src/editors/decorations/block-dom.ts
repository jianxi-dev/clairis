/* 容器内部块的 DOM 渲染（表格单元格 / 分栏内容区）。
 *
 * 为什么存在
 * --------------------------------------------------------------------------
 * 正文装饰（`heading.ts` / `list.ts` / `boldItalic.ts` / `code.ts`）输出的是
 * CM6 `Decoration` 范围，只能落在**可编辑**的文档文本上。单元格与分栏的内容区
 * 是 widget 内的 DOM，CM6 装饰到不了——过去只能 `textContent` 贴源码，于是
 * `## 标题` / `- 列表` 这类块级语法在容器内退化成源码格式（A5）。
 *
 * 本模块是正文装饰的 **DOM 孪生**：标题 / 列表 / 行内复用同一批解析助手与
 * 类名词汇（`headingRegex` / `classifyListLine` / `createContentLineElement` /
 * `renderCellText`）；代码块 / 表格等块级结构交给预览渲染器
 * （`renderers/markdown.ts`）——编辑态与预览态因此走同一条渲染语言，容器内容
 * 不再各自漂移（E-8 / A-5.3 / #2059）。
 *
 * 复用点：
 * - 标题：`heading.ts` 的 `headingRegex` 与 `HEADING_CLASS` / `cm-hN`。
 * - 列表：`list.ts` 的 `classifyListLine` 与 `createContentLineElement`
 *   （高亮块正文早已用它，见 `callout.ts`）。
 * - 行内：`cell-text.ts` 的 `renderCellText`（与单元格显示态同一条路径，
 *   含 URL scheme 白名单与 HTML 转义）。
 * - 块级：`renderers/markdown.ts` 的 `renderMarkdown`（已 DOMPurify 净化）。
 */
import { HEADING_CLASS, headingRegex } from "./heading";
import { classifyListLine, createContentLineElement } from "./list";
import { computeOrderedNumbers } from "../list-number";
import { renderCellText, type CellHitRange } from "./cell-text";
import { QUOTE_CLASS } from "./quote";
import { renderMarkdown } from "../../renderers/markdown";

const FENCE_OPEN_RE = /^ {0,3}(?:(`{3,})|(~{3,}))/;
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})\s*$/;
const TABLE_ROW_RE = /^ {0,3}\|/;
const DELIM_ROW_RE = /^ {0,3}(?=[-\s|:]*\|)(?=[-\s|:]*-)[-\s|:]*$/;

/**
 * 把容器内部的一段文本渲染成块级 DOM。
 *
 * 逐行判定：标题行 → 标题元素；列表行 → 列表元素（复用高亮块正文的孪生）；
 * 其余 → 普通行。每行的行内 markdown 都交给 `renderCellText`，与单元格显示态
 * 完全一致。空文本返回空容器（调用方据此保留 `:empty` 占位）。
 *
 * 若整段是一个围栏代码块或管道表格，改走预览渲染器，输出真正的块级元素
 * （`pre` / `table`），与预览态同源。
 */
export function renderBlockDom(text: string): HTMLElement {
  return renderBlockDomWithHits(text);
}

/**
 * `renderBlockDom` 的命中版：`hits` 是 `text` 的局部命中区间，按行拆分后
 * 换算成各行局部区间再交给 `renderCellText` 包裹标记。
 */
export function renderBlockDomWithHits(
  text: string,
  hits: CellHitRange[] = [],
): HTMLElement {
  const container = document.createElement("div");
  if (text === "") return container;

  let lineStart = 0;
  for (const run of splitBlockRuns(text)) {
    if (run.kind === "block") {
      container.appendChild(renderMarkdownElement(run.text));
      lineStart = run.end;
      continue;
    }
    const runText = run.text;
    const lines = runText.split("\n");
    const orderedNumbers = new Map(
      computeOrderedNumbers(lines).map((entry) => [entry.line, entry.number]),
    );
    let offset = 0;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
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
        ),
      );
      offset += line.length + 1;
    }
    lineStart = run.end;
  }
  return container;
}

type BlockRun =
  | { kind: "block"; text: string; end: number }
  | { kind: "lines"; text: string; end: number };

/**
 * 把一段容器文本切成「块级结构」与「普通行」两类 run。
 *
 * 块级结构 = 围栏代码块 / 管道表格：交给预览渲染器产出真正的 `pre` / `table`。
 * 其余（标题 / 列表 / 行内）走既有的逐行 DOM 孪生，保留 `cm-*` 类名词汇。
 * 命中标记（`hits`）只落在普通行 run 上——块级内容不参与行内命中包裹，与
 * 既有单元格行为一致。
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

  while (i < lines.length) {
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
      runs.push({ kind: "block", text: text.slice(start, end), end });
      i = table + 1;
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

/** 从 `start` 起是围栏代码块则返回闭合行下标，否则 null。 */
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

/** 把块级结构文本经预览渲染器转成元素（已 DOMPurify 净化）。 */
function renderMarkdownElement(text: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderMarkdown(text);
  const el = host.firstElementChild;
  return el instanceof HTMLElement ? el : host;
}

/**
 * 引用行：`> ` 前缀剥掉，正文走行内渲染，外观复用正文引用的 `cm-quote` 词汇
 * （左竖线 + 底色）。容器内容区是 widget DOM，CM6 的引用装饰到不了，所以这里
 * 补上同一条渲染语言；否则 `> 引用` 在卡片/分栏里会露成源码 `&gt;`。
 */
const BLOCKQUOTE_RE = /^ {0,3}>\s?(.*)$/;

/** 一行源码 → 一个块级元素；`hits` 给定时行内命中子串包裹标记。 */
function renderBlockLine(
  line: string,
  orderedNumber?: number,
  hits?: CellHitRange[],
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

  if (classifyListLine(line).kind !== "plain") {
    return renderListLine(line, orderedNumber, hits);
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
): HTMLElement {
  const el = createContentLineElement(line, orderedNumber);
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
