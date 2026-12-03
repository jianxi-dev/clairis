/* 块树核心（change editor-block-tree / 票 #2057，设计 D1）。
 *
 * 纯函数、无 DOM：给 CM6 文档 / 原文本产出「派生块树」与分栏网格树，
 * 供列表编号（#2058）与分栏渲染（#2059）作为唯一解析/结构/编号真相源接线。
 *
 * - `buildBlockTree(state)`：复用 Lezer 语法树，产出带嵌套的块树（段落/标题/
 *   引用/高亮块/列表(ListItem→children)/代码/表格/图片/分割线）。
 * - `parseColumns(text)`：`::: {.col-N}` 围栏 → 网格树；单元 = 围栏内顶层块
 *   （块级切分，代码块/表格内部空行不再切断，替代旧 `splitCells` 空行正则）。
 * - `orderedNumber` / `normalizeRatios` / `normalizeColumns`：编号与比例的
 *   纯函数，供结构操作收敛调用。
 */
import type { EditorState } from "@codemirror/state";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { resolveCalloutType } from "../callout-types";

// --- 块类型 --------------------------------------------------------------------

/** 块的判别式，与 @lezer/markdown 的节点名一一对应（见 BLOCK_TYPE_MAP）。 */
export type BlockKind =
  | "paragraph"
  | "heading"
  | "blockquote"
  | "callout"
  | "list"
  | "task"
  | "fencedCode"
  | "codeBlock"
  | "table"
  | "thematicBreak"
  | "image"
  | "htmlBlock"
  | "yamlFrontMatter";

/** 文档中的一个块（`from`/`to` 是文档偏移，`to` 不含）。 */
export interface BlockNode {
  from: number;
  to: number;
  kind: BlockKind;
  /** 标题级别（仅 `heading`，1-6）。 */
  level?: number;
  /** 列表族：是否有序列表（`list`/`task`）。 */
  ordered?: boolean;
  /** 任务列表：所有项都已勾选才为 true（仅 `task`）。 */
  checked?: boolean;
  /** 列表族：直接子项（仅 `list`/`task`）。 */
  items?: ListItemNode[];
  /** 引用块 / 高亮块的内层块。 */
  children?: BlockNode[];
}

/** 列表项：`depth` 由树推导（顶层书写为 0），`children` 是项内嵌套的子块。 */
export interface ListItemNode {
  from: number;
  to: number;
  depth: number;
  children: BlockNode[];
}

// --- 网格（fence-div 分栏） ------------------------------------------------------

/** 网格内一个顶层块单元（`from`/`to` 是文档绝对偏移）。 */
export interface CellBlock {
  from: number;
  to: number;
  text: string;
}

/** 一栏：按块级切分归入本栏的单元。 */
export interface ColumnNode {
  blocks: CellBlock[];
}

/** `::: {.col-N}` 围栏解析结果。`ratios` 归一为累加 ≈ 1 的比例；未声明或非法为 null。 */
export interface GridNode {
  /** 整个围栏的范围，含首尾标记行。 */
  from: number;
  to: number;
  /** 首行围栏的范围。 */
  openFrom: number;
  openTo: number;
  /** 首行围栏原文。 */
  openText: string;
  /** `.col-N` 声明的栏数（1-6）。 */
  count: number;
  /** `cols:a,b,...` 归一比例，或 null（等分）。 */
  ratios: number[] | null;
  /** 长度恒等于 `count`；缺块的栏用空数组补齐，溢出块并入末栏。 */
  columns: ColumnNode[];
}

// --- 有序编号 ------------------------------------------------------------------

/** 有序编号计算的兄弟项最小结构：`seq` 是源码里的显式序号（无则为 null）。 */
export interface OrderedLike {
  seq?: number | null;
  ordered: boolean;
}

// --- Lezer 遍历所需的最小结构（不直接依赖 @lezer/common） -------------------------

interface BlockChildNode {
  readonly name: string;
  readonly from: number;
  readonly to: number;
  cursor(): {
    firstChild(): boolean;
    nextSibling(): boolean;
    readonly node: BlockChildNode;
  };
}

/** Lezer markdown 节点名 → BlockKind。行内节点（Emphasis、Task 等）不是块。 */
const BLOCK_TYPE_MAP: Record<string, BlockKind> = {
  Paragraph: "paragraph",
  ATXHeading1: "heading",
  ATXHeading2: "heading",
  ATXHeading3: "heading",
  ATXHeading4: "heading",
  ATXHeading5: "heading",
  ATXHeading6: "heading",
  SetextHeading1: "heading",
  SetextHeading2: "heading",
  Blockquote: "blockquote",
  BulletList: "list",
  OrderedList: "list",
  FencedCode: "fencedCode",
  CodeBlock: "codeBlock",
  Table: "table",
  HorizontalRule: "thematicBreak",
  HTMLBlock: "htmlBlock",
  Image: "image",
  // 注：当前 CM6 解析配置没有 frontmatter 扩展，`yamlFrontMatter` 暂无产生源，
  // 保留在 BlockKind 里供后续接线对齐 block-model 的类型表。
};

function headingLevel(nodeName: string): number | null {
  if (nodeName.startsWith("ATXHeading")) {
    const level = Number(nodeName.slice("ATXHeading".length));
    if (level >= 1 && level <= 6) return level;
  }
  if (nodeName.startsWith("SetextHeading")) {
    const level = Number(nodeName.slice("SetextHeading".length));
    if (level >= 1 && level <= 2) return level;
  }
  return null;
}

/** 列表项文本是否以任务标记开头。 */
function isTaskItem(text: string): boolean {
  return /^\s*[-*+] \[[ xX]\] /.test(text) || /^\s*\d+\. \[[ xX]\] /.test(text);
}

/** 任务项是否已勾选（`[x]` / `[X]`）。 */
function isTaskChecked(text: string): boolean {
  return /^\s*(?:[-*+]|\d+\.) \[[xX]\] /.test(text);
}

/** 高亮块首行：`> [!TYPE]`。 */
const CALLOUT_HEAD_RE = /^\s{0,3}>\s*\[!([A-Za-z]+)\]/;

/** 引用块是否是高亮块：首行 `[!TYPE]` 且类型合法（非法类型回落普通引用）。 */
function isCalloutText(text: string): boolean {
  const firstLine = text.split("\n")[0] ?? "";
  const match = CALLOUT_HEAD_RE.exec(firstLine);
  return match !== null && resolveCalloutType(match[1].toLowerCase()) !== null;
}

/** 图片的属性块与旧宽度注释是持久化用的，不算正文。 */
const IMAGE_TRAILING_RE = /^(?:\{[^}]*\})?(?:<!--[\s\S]*?-->)?$/;

/** 段落是否只含一张图片：`![alt](path)` 独占一行（可带属性块/宽度注释）。 */
function isImageOnlyParagraph(
  node: BlockChildNode,
  state: EditorState,
): boolean {
  const cursor = node.cursor();
  if (!cursor.firstChild()) return false;
  let imageFrom = -1;
  let imageTo = -1;
  do {
    const child = cursor.node;
    if (child.name !== "Image") continue;
    if (imageFrom !== -1) return false;
    imageFrom = child.from;
    imageTo = child.to;
  } while (cursor.nextSibling());
  if (imageFrom === -1) return false;
  const before = state.doc.sliceString(node.from, imageFrom).trim();
  const after = state.doc.sliceString(imageTo, node.to).trim();
  return before === "" && IMAGE_TRAILING_RE.test(after);
}

/** Lezer 节点 → 块类别（含标题级别；段落可升级为 image；引用可升级为 callout）。 */
function classifyKind(
  node: BlockChildNode,
  state: EditorState,
): { kind: BlockKind; level?: number } | null {
  const kind = BLOCK_TYPE_MAP[node.name];
  if (kind === undefined) return null;
  let level: number | undefined;
  if (kind === "heading") {
    const lvl = headingLevel(node.name);
    if (lvl !== null) level = lvl;
  } else if (kind === "paragraph") {
    if (isImageOnlyParagraph(node, state)) return { kind: "image" };
  } else if (kind === "blockquote") {
    if (isCalloutText(state.doc.sliceString(node.from, node.to))) {
      return { kind: "callout" };
    }
  }
  return { kind, level };
}

// --- buildBlockTree --------------------------------------------------------------

/** 列表容器的任务化判定：全部项是任务项才归 task，全部勾选才 checked。 */
function listTaskKind(
  node: BlockChildNode,
  state: EditorState,
): { kind: "list" | "task"; checked?: boolean } {
  const listCursor = node.cursor();
  if (!listCursor.firstChild()) return { kind: "list" };
  let allTask = true;
  let allChecked = true;
  let hasItems = false;
  do {
    const child = listCursor.node;
    if (child.name !== "ListItem") continue;
    hasItems = true;
    const itemText = state.doc.sliceString(child.from, child.to);
    if (!isTaskItem(itemText)) {
      allTask = false;
    } else if (!isTaskChecked(itemText)) {
      allChecked = false;
    }
  } while (listCursor.nextSibling());
  if (hasItems && allTask) return { kind: "task", checked: allChecked };
  return { kind: "list" };
}

/** `depth` 语义：本函数收到的是「我这一层列表的项深度」。 */
function toBlockNode(
  node: BlockChildNode,
  state: EditorState,
  depth: number,
): BlockNode | null {
  const info = classifyKind(node, state);
  if (info === null) return null;

  if (info.kind === "list") {
    const { kind, checked } = listTaskKind(node, state);
    const block: BlockNode = {
      from: node.from,
      to: node.to,
      kind,
      ordered: node.name === "OrderedList",
      items: listItemNodes(node, state, depth),
    };
    if (kind === "task") block.checked = checked;
    return block;
  }
  if (info.kind === "blockquote" || info.kind === "callout") {
    return {
      from: node.from,
      to: node.to,
      kind: info.kind,
      children: innerBlocks(node, state),
    };
  }
  const block: BlockNode = { from: node.from, to: node.to, kind: info.kind };
  if (info.level !== undefined) block.level = info.level;
  return block;
}

/** 容器直接子块（引用/高亮块内层；列表在这里用 `items` 表示，不走此路径）。 */
function innerBlocks(node: BlockChildNode, state: EditorState): BlockNode[] {
  const blocks: BlockNode[] = [];
  const cursor = node.cursor();
  if (!cursor.firstChild()) return blocks;
  do {
    const block = toBlockNode(cursor.node, state, 0);
    if (block !== null) blocks.push(block);
  } while (cursor.nextSibling());
  return blocks;
}

/** 列表的直接子项：`depth` 来自树（顶层 0），孙层在 itemChildren 里 +1 传导。 */
function listItemNodes(
  node: BlockChildNode,
  state: EditorState,
  depth: number,
): ListItemNode[] {
  const items: ListItemNode[] = [];
  const cursor = node.cursor();
  if (!cursor.firstChild()) return items;
  do {
    const child = cursor.node;
    if (child.name !== "ListItem") continue;
    items.push({
      from: child.from,
      to: child.to,
      depth,
      children: itemChildren(child, state, depth),
    });
  } while (cursor.nextSibling());
  return items;
}

/**
 * 列表项的结构子块：跳过 ListMark 与「首段」（首段就是条目文本本身），
 * 其余块级子节点（嵌套列表、围栏、引用等）递归成块；子列表深度 +1。
 */
function itemChildren(
  item: BlockChildNode,
  state: EditorState,
  depth: number,
): BlockNode[] {
  const children: BlockNode[] = [];
  const cursor = item.cursor();
  if (!cursor.firstChild()) return children;
  let seenText = false;
  do {
    const sub = cursor.node;
    if (sub.name === "ListMark") continue;
    const block = toBlockNode(sub, state, depth + 1);
    if (block === null) continue;
    if (!seenText && block.kind === "paragraph") {
      seenText = true;
      continue;
    }
    seenText = true;
    children.push(block);
  } while (cursor.nextSibling());
  return children;
}

/**
 * CM6 文档的顶层块树（按 `from` 升序）。
 *
 * 与 `block-model.getBlocks()` 相同的取树方式：先强制解析到文档末尾，超时
 * 退回当前树（不阻塞编辑）。列表深度由树的嵌套关系推导，不由行首缩进量推断。
 */
export function buildBlockTree(state: EditorState): BlockNode[] {
  const tree =
    ensureSyntaxTree(state, state.doc.length, 5000) ?? syntaxTree(state);
  const blocks: BlockNode[] = [];
  const cursor = tree.cursor();
  if (!cursor.firstChild()) return blocks;
  do {
    const block = toBlockNode(cursor.node, state, 0);
    if (block !== null) blocks.push(block);
  } while (cursor.nextSibling());
  return blocks;
}

// --- splitTopLevelBlocks -----------------------------------------------------------

const FENCE_OPEN_RE = /^ {0,3}(?:(`{3,})|(~{3,}))/;
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})\s*$/;
const HEADING_RE = /^ {0,3}#{1,6}(?:\s|$)/;
const LIST_RE = /^ {0,3}(?:[-*+]|\d+\.)(?:\s|$)/;
const QUOTE_RE = /^ {0,3}>/;
const TABLE_ROW_RE = /^ {0,3}\|/;
/** 表格分隔行：仅由 | - : 和空白组成，且至少含一个 | 与一个 -。 */
const DELIM_ROW_RE = /^ {0,3}(?=[-\s|:]*\|)(?=[-\s|:]*-)[-\s|:]*$/;

type SplitMode = "none" | "para" | "list" | "table" | "fence";

/**
 * 把围栏内层切分成顶层块单元（块级切分，替代旧空行正则：代码块/表格内部
 * 空行不再切断）。
 *
 * 边界规则：空行结束当前块（围栏内除外）；```/~~~ 围栏按同字符闭合符整体成块；
 * 连续 `|` 行（或分隔行）是一个表格块；标题/列表/引用行开启新块；紧凑列表
 * 连同懒续行是一个块；其余行累积成段落块。`baseOffset` 加到所有 from/to 上
 * 使之为文档绝对偏移。
 */
export function splitTopLevelBlocks(
  inner: string,
  baseOffset: number,
): CellBlock[] {
  const blocks: CellBlock[] = [];
  const lines = inner.split("\n");
  let mode: SplitMode = "none";
  let quoteLed = false;
  let start = -1;
  let end = -1;
  let fenceChar = "`";
  let fenceLen = 0;

  const flush = (): void => {
    if (mode !== "none" && start >= 0) {
      blocks.push({
        from: baseOffset + start,
        to: baseOffset + end,
        text: inner.slice(start, end),
      });
    }
    mode = "none";
    start = -1;
    quoteLed = false;
  };

  let off = 0;
  for (const line of lines) {
    const lineEnd = off + line.length;
    if (mode === "fence") {
      // 围栏内空行、管道行、标记行都只是内容；同字符且不短于开栏符才闭合。
      end = lineEnd;
      const close = FENCE_CLOSE_RE.exec(line);
      if (
        close !== null &&
        close[1]![0] === fenceChar &&
        close[1]!.length >= fenceLen
      ) {
        flush();
      }
    } else if (line.trim() === "") {
      flush();
    } else if (FENCE_OPEN_RE.test(line)) {
      flush();
      const fenceMatch = FENCE_OPEN_RE.exec(line)!;
      // 两组分别对应 ``` 与 ~~~；围栏字符决定闭合判定。
      const marker = fenceMatch[1] ?? fenceMatch[2] ?? "```";
      fenceChar = marker[0]!;
      fenceLen = marker.length;
      mode = "fence";
      start = off;
      end = lineEnd;
    } else if (HEADING_RE.test(line)) {
      flush();
      mode = "para";
      quoteLed = false;
      start = off;
      end = lineEnd;
    } else if (TABLE_ROW_RE.test(line)) {
      if (mode !== "table") {
        flush();
        start = off;
      }
      mode = "table";
      end = lineEnd;
    } else if (DELIM_ROW_RE.test(line) && mode === "table") {
      end = lineEnd;
    } else if (LIST_RE.test(line)) {
      if (mode !== "list") {
        flush();
        mode = "list";
        quoteLed = false;
        start = off;
      }
      end = lineEnd;
    } else if (QUOTE_RE.test(line)) {
      if (!(mode === "para" && quoteLed)) {
        flush();
        mode = "para";
        quoteLed = true;
        start = off;
      }
      end = lineEnd;
    } else if (mode === "table" || mode === "none") {
      flush();
      mode = "para";
      quoteLed = false;
      start = off;
      end = lineEnd;
    } else {
      // 列表/段落块上的普通行（含 setext 下划线、分隔行残段）懒续。
      end = lineEnd;
    }
    off = lineEnd + 1;
  }
  flush();
  return blocks;
}

// --- parseColumns -------------------------------------------------------------------

/** fence-div 围栏开行 / 闭行（与 columns.ts 的既有正则一致，col 放宽到 1-6）。 */
const OPEN_RE = /^ {0,3}:::\s*\{([^}]*)\}\s*$/;
const CLOSE_RE = /^ {0,3}:::\s*$/;
const COL_RE = /\.col-([1-6])/;
const COLS_ATTR_RE = /(?:^|\s)cols:([0-9]+(?:,[0-9]+)*)(?=[\s}]|$)/;

/** 从 open 行向后找配对的裸 `:::`；嵌套 `:::` 计深度，未闭合返回 null。 */
function findFenceClose(
  lines: readonly string[],
  openIdx: number,
): number | null {
  let depth = 1;
  for (let j = openIdx + 1; j < lines.length; j += 1) {
    if (OPEN_RE.test(lines[j]!)) depth += 1;
    else if (CLOSE_RE.test(lines[j]!)) {
      depth -= 1;
      if (depth === 0) return j;
    }
  }
  return null;
}

/**
 * 解析 `::: {.col-N}` fence-div 网格（只返回顶层网格：嵌套在其他 `:::`
 * 围栏内的网格不是顶层网格）。
 *
 * 单元 = 围栏内层经 `splitTopLevelBlocks` 切出的顶层块；块 i → 栏 i，多出的
 * 块并入末栏，缺块补空栏。`ratios` 为 `cols:` 归一比例（非法或缺省为 null）。
 */
export function parseColumns(text: string): GridNode[] {
  const grids: GridNode[] = [];
  const lines = text.split("\n");
  const offsets: number[] = [];
  let acc = 0;
  for (const line of lines) {
    offsets.push(acc);
    acc += line.length + 1;
  }

  let i = 0;
  while (i < lines.length) {
    const open = OPEN_RE.exec(lines[i]!);
    if (open === null) {
      i += 1;
      continue;
    }
    const closeIdx = findFenceClose(lines, i);
    if (closeIdx === null) {
      // 未闭合围栏不构成网格（与既有 parseColumns 行为一致）。
      i += 1;
      continue;
    }
    const colMatch = COL_RE.exec(open[1]!);
    if (colMatch === null) {
      // 非分栏围栏整段跳过：其中的 col 网格是嵌套网格，不单独返回。
      i = closeIdx + 1;
      continue;
    }
    const count = Number(colMatch[1]);
    const contentFrom = offsets[i]! + lines[i]!.length + 1;
    const inner = lines.slice(i + 1, closeIdx).join("\n");
    const blocks = splitTopLevelBlocks(inner, contentFrom);
    const columns: ColumnNode[] = Array.from({ length: count }, () => ({
      blocks: [],
    }));
    for (let b = 0; b < blocks.length; b += 1) {
      columns[Math.min(b, count - 1)]!.blocks.push(blocks[b]!);
    }
    const colsMatch = COLS_ATTR_RE.exec(open[1]!);
    const ratios = colsMatch
      ? normalizeRatios(colsMatch[1]!.split(",").map(Number))
      : null;
    grids.push({
      from: offsets[i]!,
      to: offsets[closeIdx]! + lines[closeIdx]!.length,
      openFrom: offsets[i]!,
      openTo: offsets[i]! + lines[i]!.length,
      openText: lines[i]!,
      count,
      ratios,
      columns,
    });
    i = closeIdx + 1;
  }
  return grids;
}

// --- orderedNumber --------------------------------------------------------------------

/**
 * 有序编号（E-45：run 起点 + 显式 seq）——兄弟项上的纯函数。
 *
 * 从 `index` 向前走：非有序兄弟打断 run；遇到显式 `seq` 就以 `seq + 已数项数`
 * 返回；自动项累加。返回 0 表示「无编号可显示」（项本身非有序，或下标越界），
 * 显示层自行兜底为 1。
 */
export function orderedNumber(
  siblings: readonly OrderedLike[],
  index: number,
): number {
  if (!Array.isArray(siblings) || index < 0 || index >= siblings.length) {
    return 0;
  }
  let n = 0;
  for (let j = index; j >= 0; j -= 1) {
    const sib = siblings[j]!;
    if (!sib || sib.ordered !== true) break;
    const seq = sib.seq;
    if (typeof seq === "number" && Number.isFinite(seq)) return seq + n;
    n += 1;
  }
  return n;
}

// --- normalizeRatios -------------------------------------------------------------------

/** 把正值列表归一到累加 ≈ 1 的比例；空表、非有限值或非正值返回 null。 */
export function normalizeRatios(ratios: number[]): number[] | null {
  if (!Array.isArray(ratios) || ratios.length === 0) return null;
  let sum = 0;
  for (const value of ratios) {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      return null;
    }
    sum += value;
  }
  if (sum <= 0) return null;
  return ratios.map((value) => value / sum);
}

// --- normalizeColumns --------------------------------------------------------------------

/** 有内容的栏 = 至少一个非空白单元。 */
function columnHasContent(column: ColumnNode): boolean {
  return (
    Array.isArray(column.blocks) &&
    column.blocks.some(
      (block) => typeof block?.text === "string" && block.text.trim() !== "",
    )
  );
}

/** 比例 → 整数百分比：最大余数法，总和恰为 100；出现 0（病态取整）返回 null。 */
function ratiosToPercent(fractions: number[]): number[] | null {
  const raw = fractions.map((f) => f * 100);
  const floors = raw.map((v) => Math.floor(v));
  let rest = 100 - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((_, idx) => idx)
    .sort(
      (a, b) =>
        raw[b]! - Math.floor(raw[b]!) - (raw[a]! - Math.floor(raw[a]!)) ||
        a - b,
    );
  while (rest > 0 && order.length > 0) {
    floors[order.shift()!]! += 1;
    rest -= 1;
  }
  if (floors.some((v) => v <= 0)) return null;
  return floors;
}

/** 改写围栏首行上的 `cols:` 属性（分隔符保留，与 columns.ts 同规则）。 */
function withColsAttr(openLine: string, values: number[]): string {
  const attr = `cols:${values.join(",")}`;
  if (COLS_ATTR_RE.test(openLine)) {
    return openLine.replace(COLS_ATTR_RE, (match) => {
      const sep = /\s/.test(match[0]) ? match[0] : "";
      return `${sep}${attr}`;
    });
  }
  return openLine.replace(/\}\s*$/, ` ${attr}}`);
}

/** 去掉围栏首行上的 `cols:` 属性（等分不需要声明）。 */
function stripColsAttr(openLine: string): string {
  if (!COLS_ATTR_RE.test(openLine)) return openLine;
  return openLine.replace(COLS_ATTR_RE, (match) =>
    /\s/.test(match[0]) ? match[0] : "",
  );
}

/**
 * 网格规范化（设计 D1：空容器 dissolve、Grid ≤1 栏溶解、比例归一）。
 *
 * 落掉「无内容」的空栏（本语法里空栏只能是 `count` 声明带来的末尾补位）：
 * 剩 ≥2 栏则收缩围栏为 `.col-k`，并把 `cols:` 按幸存栏比例改写（累加 ≈ 1；
 * 等分网格不新增 `cols:` 声明）；剩 ≤1 栏则整个围栏溶解，栏内块按原顺序平铺
 * 回 `grid.from` 位置（替换文本覆盖 `[from, to)`）。空栏能继续存在的前提
 * 始终是「栅格仍有 ≥2 栏且由 count 补位声明」——不足时整体溶解。
 *
 * 返回 `[from, to)` 的替换文本；无空栏可删（且未到 ≤1 栏）返回 null。
 */
export function normalizeColumns(text: string, grid: GridNode): string | null {
  if (
    typeof text !== "string" ||
    !grid ||
    !Array.isArray(grid.columns) ||
    grid.columns.length === 0
  ) {
    return null;
  }
  const from = grid.from;
  const to = grid.to;
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    from >= to ||
    to > text.length
  ) {
    return null;
  }

  const survivors: ColumnNode[] = grid.columns.filter(columnHasContent);
  const kept = survivors.length;

  if (kept <= 1) {
    // 溶解：剩 0 栏 → 空串；剩 1 栏 → 该栏块平铺。
    return survivors
      .flatMap((column) => column.blocks)
      .map((block) => block.text)
      .join("\n\n");
  }
  if (kept === grid.columns.length) {
    // 没有空栏可删，栅格原样保留。
    return null;
  }

  // 收缩围栏：闭合行逐字保留，从原文回收（容忍 `:::` 前的空格）。
  const closeStart = text.lastIndexOf("\n", to - 1) + 1;
  const closeLineRaw = text.slice(closeStart, to);
  const closeLine = CLOSE_RE.test(closeLineRaw) ? closeLineRaw : ":::";

  let open = grid.openText.replace(COL_RE, `.col-${kept}`);
  const hasRatios =
    Array.isArray(grid.ratios) && grid.ratios.length === grid.columns.length;
  if (hasRatios) {
    // 幸存栏权重 = 各栏原比例（截断于栏下标；这里 length 必与栏数一致）。
    const keptIdx: number[] = [];
    grid.columns.forEach((column, idx) => {
      if (columnHasContent(column)) keptIdx.push(idx);
    });
    const fractions = normalizeRatios(keptIdx.map((idx) => grid.ratios![idx]!));
    const percent = fractions === null ? null : ratiosToPercent(fractions);
    open = percent === null ? stripColsAttr(open) : withColsAttr(open, percent);
  } else {
    open = stripColsAttr(open);
  }

  const content = survivors
    .map((column) => column.blocks.map((block) => block.text).join("\n\n"))
    .join("\n\n");
  return [open, "", content, "", closeLine].join("\n");
}
