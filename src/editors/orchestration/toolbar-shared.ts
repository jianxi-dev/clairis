/* 浮动工具条共享能力（shell-editor-batch5 / design D16）。
 *
 * 文字工具条与块工具条共用：包裹/拆绑、选区着色、块级动作（对齐/删除/颜色）、
 * 弹层定位与开关。纯逻辑集中在这里，两个 ViewPlugin 只负责各自的触发时机。
 */

import type { EditorView } from "@codemirror/view";

import { getBlocks, getBlockAt, type Block } from "../block-model";
import { frontmatterEndOf } from "../../lib/frontmatter";
import {
  expandToOuterAlignment,
  toggleBlockAlignmentText,
  type BlockAlignment,
} from "./block-alignment";
import { applyBlockColor, type ColorFamily } from "./block-color";
import { computeBlockDelete } from "./block-actions";

/** 受 `<u>` 整元素包裹保护的标记对（#2288）。 */
const WRAPPED_MARK_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["**", "**"],
  ["*", "*"],
  ["~~", "~~"],
];

/** 行内标记解析结果：格式刷取格式与胶囊按钮激活态共用（#2728）。 */
export interface ResolvedMarks {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  /** 下划线线型（`text-decoration-style` 值，如 wavy / dashed）；无则空串。 */
  underlineStyle: string;
  /** 下划线线色（`#rrggbb`）；无则空串。 */
  underlineColor: string;
  strike: boolean;
  code: boolean;
  color: string;
  bg: string;
}

/**
 * 从文档解析选区覆盖到的行内格式（#2728 真机根因）。
 *
 * 用户拖选 `**加粗**` 的**内部文字**时，选区文本是 `加粗`，不含 `**` 分隔符；
 * 只正则选区文本会把 `bold` 判成 false，格式刷取不到源格式（「选中加粗文字
 * 点格式刷没反应」）。这里回到整篇扫描：标记与选区相交即算命中，与
 * `spanColorClass` 同法。
 *
 * 多标记嵌套（如 `**<u>x</u>**`）时各标记独立判定；下划线线型/线色取**最内层**
 * `<u>`（嵌套时内层优先，与色类一致）。
 */
export function resolveSelectionMarks(
  doc: string,
  from: number,
  to: number,
): ResolvedMarks {
  const overlaps = (mFrom: number, mTo: number): boolean =>
    mFrom < to && mTo > from;

  let bold = false;
  let italic = false;
  let strike = false;
  let code = false;
  let underline = false;
  let underlineStyle = "";
  let underlineColor = "";

  let m: RegExpExecArray | null;

  // 粗斜体组合 `***…***` 同时命中加粗与斜体。
  const combined = /\*{3}[\s\S]+?\*{3}/g;
  while ((m = combined.exec(doc)) !== null) {
    if (overlaps(m.index, m.index + m[0].length)) {
      bold = true;
      italic = true;
    }
  }

  const boldRe = /\*\*[\s\S]+?\*\*/g;
  while ((m = boldRe.exec(doc)) !== null) {
    if (overlaps(m.index, m.index + m[0].length)) bold = true;
  }

  const italicRe =
    /(?<!\*)\*(?!\*)[\s\S]+?(?<!\*)\*(?!\*)|(?<![\w])_[\s\S]+?_(?![\w])/g;
  while ((m = italicRe.exec(doc)) !== null) {
    if (overlaps(m.index, m.index + m[0].length)) italic = true;
  }

  const strikeRe = /~~[\s\S]+?~~/g;
  while ((m = strikeRe.exec(doc)) !== null) {
    if (overlaps(m.index, m.index + m[0].length)) strike = true;
  }

  // 局部交叉格式化回退的语义 HTML 标签也计入激活态。
  const htmlMarkChecks: Array<{
    re: RegExp;
    apply: () => void;
  }> = [
    {
      re: /<(strong|b)\b[^>]*>[\s\S]*?<\/(strong|b)>/gi,
      apply: () => (bold = true),
    },
    { re: /<(em|i)\b[^>]*>[\s\S]*?<\/(em|i)>/gi, apply: () => (italic = true) },
    {
      re: /<(del|s)\b[^>]*>[\s\S]*?<\/(del|s)>/gi,
      apply: () => (strike = true),
    },
  ];
  for (const check of htmlMarkChecks) {
    while ((m = check.re.exec(doc)) !== null) {
      if (overlaps(m.index, m.index + m[0].length)) check.apply();
    }
  }

  const codeRe = /`[\s\S]+?`/g;
  while ((m = codeRe.exec(doc)) !== null) {
    if (overlaps(m.index, m.index + m[0].length)) code = true;
  }

  // 下划线：单遍括号配对（与 spanPairs 同法），取最内层（嵌套时内层优先）。
  const uToken = /<u([^>]*)>|<\/u>/g;
  const uStack: Array<{ from: number; attrs: string }> = [];
  let best: { size: number; attrs: string } | null = null;
  while ((m = uToken.exec(doc)) !== null) {
    if (m[0] === "</u>") {
      const open = uStack.pop();
      if (!open) continue;
      const uFrom = open.from;
      const uTo = m.index + m[0].length;
      if (!overlaps(uFrom, uTo)) continue;
      underline = true;
      const size = uTo - uFrom;
      if (!best || size < best.size) best = { size, attrs: open.attrs };
      continue;
    }
    uStack.push({ from: m.index, attrs: m[1] ?? "" });
  }
  if (best) {
    underlineStyle =
      /text-decoration-style:\s*([\w-]+)/.exec(best.attrs)?.[1] ?? "";
    underlineColor =
      /text-decoration-color:\s*(#[0-9a-fA-F]{3,8})/.exec(best.attrs)?.[1] ??
      "";
  }

  return {
    bold,
    italic,
    underline,
    underlineStyle,
    underlineColor,
    strike,
    code,
    color: spanColorClass(doc, from, to, "mdb-color"),
    bg: spanColorClass(doc, from, to, "mdb-bg"),
  };
}

/** 文档中的 `<u>…</u>` 区间与内容边界（用于局部下划线内格式拆段）。 */
interface UnderlineSpan {
  from: number;
  to: number;
  attrs: string;
  contentFrom: number;
  contentTo: number;
}

function underlineSpans(doc: string): UnderlineSpan[] {
  const spans: UnderlineSpan[] = [];
  const scan = /<u([^>]*)>([\s\S]+?)<\/u>/g;
  let match: RegExpExecArray | null;
  while ((match = scan.exec(doc)) !== null) {
    const from = match.index;
    const to = from + match[0].length;
    const openLen = match[0].indexOf(">") + 1;
    spans.push({
      from,
      to,
      attrs: match[1] ?? "",
      contentFrom: from + openLen,
      contentTo: to - "</u>".length,
    });
  }
  return spans;
}

/** 行内包裹：`<u>` / mdb `<span>` / 字重语义标签 / Markdown 粗斜删标记。 */
interface InlineWrapper {
  kind: "u" | "span" | "strong" | "em" | "del" | "both";
  syntax: "tag" | "mark";
  depth: number;
  from: number;
  to: number;
  contentFrom: number;
  contentTo: number;
  openTag: string;
  closeTag: string;
  htmlOpen: string;
  htmlClose: string;
}

const MARK_HTML: Record<string, { open: string; close: string }> = {
  "**": { open: "<strong>", close: "</strong>" },
  "***": { open: "<strong><em>", close: "</em></strong>" },
  "~~": { open: "<del>", close: "</del>" },
  "*": { open: "<em>", close: "</em>" },
  _: { open: "<em>", close: "</em>" },
};

const TAG_KIND: Record<string, InlineWrapper["kind"]> = {
  u: "u",
  span: "span",
  strong: "strong",
  b: "strong",
  em: "em",
  i: "em",
  del: "del",
  s: "del",
};

function markKind(token: string): InlineWrapper["kind"] {
  if (token === "**") return "strong";
  if (token === "***") return "both";
  if (token === "~~") return "del";
  return "em";
}

function inlineWrappers(doc: string): InlineWrapper[] {
  const wrappers: InlineWrapper[] = [];
  const stack: Array<{
    kind: InlineWrapper["kind"];
    syntax: "tag" | "mark";
    marker?: string;
    depth: number;
    from: number;
    contentFrom: number;
    openTag: string;
    htmlOpen: string;
    htmlClose: string;
  }> = [];
  const tokenRe =
    /<\/?([a-z][\w-]*)\b[^>]*>|<span class="mdb-(?:font|color|bg|border)-[a-z]+">|<\/span>|\*{3}|\*\*|~~|\*|_/gi;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(doc)) !== null) {
    const token = match[0];
    const isHtml = token.startsWith("<");
    if (isHtml) {
      const tagMatch = /^<\/?([a-z][\w-]*)/i.exec(token);
      const tagName = (tagMatch?.[1] ?? "").toLowerCase();
      if (
        tagName === "span" &&
        !token.startsWith("</") &&
        !/^<span class="mdb-/.test(token)
      ) {
        continue;
      }
      const kind = TAG_KIND[tagName];
      if (!kind) continue;
      const isClose = token.startsWith("</");
      if (!isClose) {
        stack.push({
          kind,
          syntax: "tag",
          depth: stack.length,
          from: match.index,
          contentFrom: match.index + token.length,
          openTag: token,
          htmlOpen: token,
          htmlClose: "",
        });
        continue;
      }
      let index = stack.length - 1;
      while (index >= 0 && stack[index].kind !== kind) index -= 1;
      if (index < 0) continue;
      const [open] = stack.splice(index, 1);
      wrappers.push({
        kind: open.kind,
        syntax: "tag",
        depth: open.depth,
        from: open.from,
        to: match.index + token.length,
        contentFrom: open.contentFrom,
        contentTo: match.index,
        openTag: open.openTag,
        closeTag: token,
        htmlOpen: open.openTag,
        htmlClose: token,
      });
      continue;
    }

    // Markdown 强调/删除线标记：同字符同形态成对；内部可嵌套 HTML 标签。
    if (token === "_") {
      const prev = doc[match.index - 1] ?? "";
      const next = doc[match.index + token.length] ?? "";
      if (/[A-Za-z0-9]/.test(prev) && /[A-Za-z0-9]/.test(next)) continue;
    }
    const kind = markKind(token);
    const top = stack[stack.length - 1];
    if (top && top.syntax === "mark" && top.marker === token) {
      const open = stack.pop()!;
      wrappers.push({
        kind: open.kind,
        syntax: "mark",
        depth: open.depth,
        from: open.from,
        to: match.index + token.length,
        contentFrom: open.contentFrom,
        contentTo: match.index,
        openTag: open.openTag,
        closeTag: token,
        htmlOpen: open.htmlOpen,
        htmlClose: open.htmlClose,
      });
      continue;
    }
    const html = MARK_HTML[token] ?? { open: "<em>", close: "</em>" };
    stack.push({
      kind,
      syntax: "mark",
      marker: token,
      depth: stack.length,
      from: match.index,
      contentFrom: match.index + token.length,
      openTag: token,
      htmlOpen: html.open,
      htmlClose: html.close,
    });
  }
  return wrappers;
}

/**
 * 选区全包住某个包裹的内容、却又只在标记外侧伸到一半时，把选区补到完整
 * 包裹（含开闭标签/标记），避免写出 `**` 只包一半、另一半落在选区外。
 * 精确只覆盖内容（两侧都在内容边界）时不扩，保留「在元素内嵌套格式」语义。
 */
function expandRangeAcrossCoveredWrappers(
  doc: string,
  from: number,
  to: number,
): { from: number; to: number } {
  let lo = from;
  let hi = to;
  let changed = true;
  while (changed) {
    changed = false;
    for (const w of inlineWrappers(doc)) {
      if (!(lo <= w.contentFrom && hi >= w.contentTo)) continue;
      if (lo === w.contentFrom && hi === w.contentTo) continue;
      if (lo > w.from) {
        lo = w.from;
        changed = true;
      }
      if (hi < w.to) {
        hi = w.to;
        changed = true;
      }
    }
  }
  return { from: lo, to: hi };
}

/**
 * 把选区扩到包住它的整个 `<u>…</u>` 元素（#2288）。
 *
 * 仅当选区覆盖了某个 `<u>` 的完整内容时，才把范围扩到它的开闭标签外，
 * 让标记插在元素外（`**&lt;u&gt;x&lt;/u&gt;**`）。局部选区不扩，留给
 * `buildWrapperSplitWrap` 按边界拆包裹标签，只格式化选中段。
 * 无完整覆盖的 `<u>` 时原样返回。
 */
export function wrappedMarkRange(
  doc: string,
  from: number,
  to: number,
  open: string,
  close: string,
): { from: number; to: number; open: string; close: string } {
  const pair = WRAPPED_MARK_PAIRS.some(([b, a]) => b === open && a === close);
  if (!pair) return { from, to, open, close };

  let lo = from;
  let hi = to;
  for (const span of underlineSpans(doc)) {
    if (!(span.contentFrom < to && span.contentTo > from)) continue;
    // 只包住完整内容；局部选区不扩成整段下划线。
    if (from <= span.contentFrom && to >= span.contentTo) {
      lo = Math.min(lo, span.from);
      hi = Math.max(hi, span.to);
    }
  }

  // 斜体在加粗 `**…**` 内、或已有 `_…_` 斜体时统一改用 `_…_`，避免把
  // 加粗的一颗 `*` 误当成斜体分隔符拆掉（#2288）。整段扩到 `<u>…</u>`
  // 之后同样适用，例如 `**<u>x</u>**` 点斜体 -> `**_<u>x</u>_**`。
  if (open === "*" && close === "*") {
    const prefix = doc.slice(0, lo);
    const suffix = doc.slice(hi);
    const inBold = /\*\*$/.test(prefix) && /^\*\*/.test(suffix);
    const inItalic = /_$/.test(prefix) && /^_/.test(suffix);
    if (inBold || inItalic) return { from: lo, to: hi, open: "_", close: "_" };
  }

  // 已组合成 `**_…_**` 时再点加粗：把选区连带两侧 `_` 一起扩出，交给下方
  // “标记贴在选区外 -> 拆”分支去掉外层 `**`，保留斜体 `_…_`。
  if (open === "**" && close === "**") {
    const prefix = doc.slice(0, lo);
    const suffix = doc.slice(hi);
    if (/\*\*_$/.test(prefix) && /^_\*\*/.test(suffix)) {
      return { from: lo - 1, to: hi + 1, open, close };
    }
  }

  return { from: lo, to: hi, open, close };
}

interface WrapperSplitOptions {
  /** 最内层包裹是 `<u>` 且只局部选中时，把标记拆到 `<u>` 外（避免 u 内 `**_` 解析歧义）。 */
  forceU?: boolean;
  /** 选区落在 Markdown 强调包裹内时，把该包裹改写为 HTML 标签，避免嵌套标记解析歧义。 */
  convertContainingMarks?: boolean;
}

/**
 * 在既有 `<u>` / `mdb-* <span>` / Markdown 强调包裹上安全插入一对标记。
 *
 * 仅处理选区与既有包裹发生交叉或需要拆 `<u>` 的情形；无拆段需求返回 null。
 * 交叉处按嵌套顺序闭合内→外、插入标记、重开外→内；Markdown 强调包裹若被
 * 拆开则改写为等价 HTML 标签，避免相邻 `*`/`_` 粘连成 `***` / `****`。
 */
function buildWrapperSplitWrap(
  doc: string,
  from: number,
  to: number,
  wrapFrom: number,
  wrapTo: number,
  open: string,
  close: string,
  options: WrapperSplitOptions = {},
): {
  changes: Array<{ from: number; to?: number; insert: string }>;
  anchor: number;
  head: number;
} | null {
  const wrappers = inlineWrappers(doc).sort(
    (a, b) => a.depth - b.depth || a.contentFrom - b.contentFrom,
  );
  const innermostContaining = wrappers
    .filter((w) => w.contentFrom <= from && to <= w.contentTo)
    .sort(
      (a, b) =>
        b.depth - a.depth ||
        a.contentTo - a.contentFrom - (b.contentTo - b.contentFrom),
    )[0];
  const groups = new Map<
    number,
    { wrappers: InlineWrapper[]; marker?: string }
  >();
  const addGroup = (pos: number, wrapper: InlineWrapper, marker?: string) => {
    const g = groups.get(pos) ?? { wrappers: [] };
    if (!g.wrappers.includes(wrapper)) g.wrappers.push(wrapper);
    if (marker) g.marker = marker;
    groups.set(pos, g);
  };
  const insertions: Array<{ from: number; insert: string }> = [];
  const replacements: Array<{ from: number; to: number; insert: string }> = [];
  const converted = new Set<InlineWrapper>();
  const convertMark = (w: InlineWrapper) => {
    if (w.syntax !== "mark" || converted.has(w)) return;
    converted.add(w);
    replacements.push({ from: w.from, to: w.contentFrom, insert: w.htmlOpen });
    replacements.push({ from: w.contentTo, to: w.to, insert: w.htmlClose });
  };
  const splitClose = (w: InlineWrapper) =>
    w.syntax === "mark" ? w.htmlClose : w.closeTag;
  const splitOpen = (w: InlineWrapper) =>
    w.syntax === "mark" ? w.htmlOpen : w.openTag;
  let openHandled = false;
  let closeHandled = false;
  let hasEvents = false;

  for (const w of wrappers) {
    if (!(w.contentFrom < to && w.contentTo > from)) continue;
    const covers = from <= w.contentFrom && to >= w.contentTo;
    if (covers) continue;
    const contains = w.contentFrom <= from && to <= w.contentTo;
    const crossingRight =
      !contains &&
      w.contentFrom < from &&
      from < w.contentTo &&
      to > w.contentTo;
    const crossingLeft =
      !contains &&
      from < w.contentFrom &&
      w.contentFrom < to &&
      to < w.contentTo;
    const forceU =
      options.forceU === true &&
      contains &&
      w === innermostContaining &&
      w.kind === "u" &&
      w.syntax === "tag" &&
      !covers;

    if (
      options.convertContainingMarks !== false &&
      contains &&
      w.syntax === "mark"
    ) {
      convertMark(w);
      hasEvents = true;
    }

    if (crossingRight) {
      convertMark(w);
      addGroup(from, w, open);
      openHandled = true;
      hasEvents = true;
    }
    if (crossingLeft) {
      convertMark(w);
      addGroup(to, w, close);
      closeHandled = true;
      hasEvents = true;
    }
    if (forceU) {
      hasEvents = true;
      if (from === w.contentFrom && to < w.contentTo) {
        insertions.push({ from: w.from, insert: open });
        openHandled = true;
        addGroup(to, w, close);
        closeHandled = true;
      } else if (to === w.contentTo && from > w.contentFrom) {
        addGroup(from, w, open);
        openHandled = true;
        insertions.push({ from: w.to, insert: close });
        closeHandled = true;
      } else if (from > w.contentFrom && to < w.contentTo) {
        addGroup(from, w, open);
        addGroup(to, w, close);
        openHandled = true;
        closeHandled = true;
      }
    }
  }

  if (!hasEvents) return null;

  for (const [pos, g] of groups) {
    const closes = g.wrappers
      .slice()
      .sort((a, b) => b.depth - a.depth)
      .map(splitClose)
      .join("");
    const reopens = g.wrappers
      .slice()
      .sort((a, b) => a.depth - b.depth)
      .map(splitOpen)
      .join("");
    insertions.push({
      from: pos,
      insert: `${closes}${g.marker ?? ""}${reopens}`,
    });
  }
  if (!openHandled) insertions.push({ from: wrapFrom, insert: open });
  if (!closeHandled) insertions.push({ from: wrapTo, insert: close });

  insertions.sort((a, b) => a.from - b.from);
  const mergedInserts: Array<{ from: number; insert: string }> = [];
  for (const edit of insertions) {
    const last = mergedInserts[mergedInserts.length - 1];
    if (last && last.from === edit.from) last.insert += edit.insert;
    else mergedInserts.push({ ...edit });
  }
  const allChanges = [...replacements, ...mergedInserts].sort(
    (a, b) => a.from - b.from,
  );
  const mapPos = (pos: number, includeAt: boolean): number => {
    let delta = 0;
    for (const change of allChanges) {
      const end = "to" in change ? (change.to as number) : change.from;
      if (end === change.from) {
        if (change.from < pos || (includeAt && change.from === pos)) {
          delta += change.insert.length;
        }
      } else if (end <= pos) {
        delta += change.insert.length - (end - change.from);
      } else if (change.from < pos) {
        // 位置落在被替换标记内部（选区通常不会进入标记）：按插入前缀长度估算。
        delta += Math.min(change.insert.length, pos - change.from);
      }
    }
    return pos + delta;
  };
  return {
    changes: allChanges,
    anchor: mapPos(from, true),
    head: mapPos(to, false),
  };
}

function htmlMarkerPair(
  open: string,
  close: string,
): { open: string; close: string } | null {
  if (open === "**" && close === "**") {
    return { open: "<strong>", close: "</strong>" };
  }
  if ((open === "*" || open === "_") && close === open) {
    return { open: "<em>", close: "</em>" };
  }
  if (open === "~~" && close === "~~") {
    return { open: "<del>", close: "</del>" };
  }
  return null;
}

/**
 * 若新插入的 Markdown 分隔符会紧贴已有同字符分隔符（`**` + `*` 等），
 * 回退用等价 HTML 标签，避免产生 `***`/`****` 粘连。
 */
function hasMarkerCollision(
  doc: string,
  changes: Array<{ from: number; to?: number; insert: string }>,
): boolean {
  let result = "";
  let cursor = 0;
  const insertedRanges: Array<[number, number]> = [];
  for (const change of changes) {
    const from = Math.max(cursor, Math.min(change.from, doc.length));
    result += doc.slice(cursor, from);
    const start = result.length;
    result += change.insert;
    insertedRanges.push([start, result.length]);
    cursor = Math.max(from, change.to ?? change.from);
  }
  result += doc.slice(cursor);
  const insertedDelims = new Set<number>();
  for (const [start, end] of insertedRanges) {
    for (let i = start; i < end; i += 1) {
      if (result[i] === "*" || result[i] === "_" || result[i] === "~") {
        insertedDelims.add(i);
      }
    }
  }
  const visited = new Set<number>();
  for (const pos of insertedDelims) {
    if (visited.has(pos)) continue;
    const ch = result[pos];
    let left = pos;
    while (left > 0 && result[left - 1] === ch) left -= 1;
    let right = pos;
    while (right + 1 < result.length && result[right + 1] === ch) right += 1;
    let runLen = 0;
    let insertedCount = 0;
    for (let i = left; i <= right; i += 1) {
      runLen += 1;
      if (insertedDelims.has(i)) insertedCount += 1;
      visited.add(i);
    }
    if (runLen > insertedCount) return true;
  }
  return false;
}

/**
 * 切换包裹：选区已带同对标记 → 拆；标记贴在选区外 → 拆；否则包上。
 * 空选区插入标记对并把光标放进中间。
 */
export function toggleWrap(
  view: EditorView,
  before: string,
  after: string,
): void {
  const { from: rawFrom, to: rawTo, empty } = view.state.selection.main;
  const doc = view.state.doc;
  const docText = doc.toString();
  const fmEnd = frontmatterEndOf(docText);

  if (empty) {
    if (rawFrom < fmEnd) return;
    view.dispatch({
      changes: { from: rawFrom, to: rawTo, insert: `${before}${after}` },
      selection: { anchor: rawFrom + before.length },
    });
    return;
  }

  const from = Math.max(rawFrom, fmEnd);
  if (rawTo <= fmEnd || from >= rawTo) return;

  const range = wrappedMarkRange(docText, from, rawTo, before, after);
  const expanded = expandRangeAcrossCoveredWrappers(
    docText,
    range.from,
    range.to,
  );
  const wrapFrom = expanded.from;
  const wrapTo = expanded.to;
  const open = range.open;
  const close = range.close;
  const selected = docText.slice(wrapFrom, wrapTo);

  // 粗斜体组合（#2469）：选区已带单星号斜体（`*…*` 紧贴选区）时加粗，合并写成
  // `**_…_**`，与「先加粗后斜体」等价，避免 `***…***` 三连星号。内层可以是
  // `<u>…</u>`（选区已扩到整个下划线元素），仍需合并为 `**_…_**`。
  if (open === "**" && close === "**") {
    const inner = docText.slice(wrapFrom, wrapTo);
    const italicWrapped =
      wrapFrom >= 1 &&
      wrapTo + 1 <= docText.length &&
      docText[wrapFrom - 1] === "*" &&
      docText[wrapTo] === "*" &&
      docText[wrapFrom - 2] !== "*" &&
      docText[wrapTo + 1] !== "*" &&
      !inner.includes("**");
    if (italicWrapped) {
      view.dispatch({
        changes: {
          from: wrapFrom - 1,
          to: wrapTo + 1,
          insert: `**_${inner}_**`,
        },
        selection: {
          anchor: wrapFrom + 2,
          head: wrapFrom + 2 + inner.length,
        },
      });
      return;
    }
  }

  if (
    selected.length >= open.length + close.length &&
    selected.startsWith(open) &&
    selected.endsWith(close)
  ) {
    const inner = selected.slice(open.length, -close.length);
    view.dispatch({
      changes: { from: wrapFrom, to: wrapTo, insert: inner },
      selection: { anchor: wrapFrom, head: wrapFrom + inner.length },
    });
    return;
  }

  const prefix =
    wrapFrom >= open.length
      ? docText.slice(wrapFrom - open.length, wrapFrom)
      : "";
  const suffix = docText.slice(wrapTo, wrapTo + close.length);
  if (prefix === open && suffix === close) {
    view.dispatch({
      changes: [
        { from: wrapFrom - open.length, to: wrapFrom, insert: "" },
        { from: wrapTo, to: wrapTo + close.length, insert: "" },
      ],
      selection: {
        anchor: wrapFrom - open.length,
        head: wrapTo - open.length,
      },
    });
    return;
  }

  const wrappers = inlineWrappers(docText);
  const preserveMarkdown = open === "_" && close === "_";
  const overlapsMarkWrapper = wrappers.some(
    (w) =>
      w.syntax === "mark" && w.contentFrom < wrapTo && w.contentTo > wrapFrom,
  );
  const overlapsSpanWrapper = wrappers.some(
    (w) =>
      w.kind === "span" && w.contentFrom < wrapTo && w.contentTo > wrapFrom,
  );
  const chosenHtml =
    (overlapsMarkWrapper || overlapsSpanWrapper) && !preserveMarkdown
      ? htmlMarkerPair(open, close)
      : null;
  const actualOpen = chosenHtml?.open ?? open;
  const actualClose = chosenHtml?.close ?? close;
  const partialWrap = buildWrapperSplitWrap(
    docText,
    wrapFrom,
    wrapTo,
    wrapFrom,
    wrapTo,
    actualOpen,
    actualClose,
    { forceU: true, convertContainingMarks: !preserveMarkdown },
  );
  const baseChanges = partialWrap
    ? partialWrap.changes
    : [
        { from: wrapFrom, insert: actualOpen },
        { from: wrapTo, insert: actualClose },
      ];
  const htmlPair = htmlMarkerPair(open, close);
  const needsCollisionFallback =
    !chosenHtml &&
    htmlPair !== null &&
    hasMarkerCollision(docText, baseChanges);
  if (htmlPair && needsCollisionFallback) {
    const htmlWrap = buildWrapperSplitWrap(
      docText,
      wrapFrom,
      wrapTo,
      wrapFrom,
      wrapTo,
      htmlPair.open,
      htmlPair.close,
      { forceU: true },
    );
    if (htmlWrap) {
      view.dispatch({
        changes: htmlWrap.changes,
        selection: { anchor: htmlWrap.anchor, head: htmlWrap.head },
      });
      return;
    }
    view.dispatch({
      changes: [
        { from: wrapFrom, insert: htmlPair.open },
        { from: wrapTo, insert: htmlPair.close },
      ],
      selection: {
        anchor: wrapFrom + htmlPair.open.length,
        head: wrapFrom + htmlPair.open.length + selected.length,
      },
    });
    return;
  }
  if (partialWrap) {
    view.dispatch({
      changes: partialWrap.changes,
      selection: {
        anchor: partialWrap.anchor,
        head: partialWrap.head,
      },
    });
    return;
  }

  view.dispatch({
    changes: [
      { from: wrapFrom, insert: actualOpen },
      { from: wrapTo, insert: actualClose },
    ],
    selection: {
      anchor: wrapFrom + actualOpen.length,
      head: wrapFrom + actualOpen.length + selected.length,
    },
  });
}

/**
 * 切换选区上的 `mdb-{prefix}-*` 包裹。
 *
 * 与 `toggleWrap` 类似，但按族替换：同族异色换类名，同色拆绑，无包裹新包。
 */
export function toggleRangeSpan(
  view: EditorView,
  className: string,
  prefix: string,
): void {
  const { from: rawFrom, to: rawTo } = view.state.selection.main;
  if (rawFrom === rawTo) return;

  const doc = view.state.doc;
  // 夹到 frontmatter 之后：区间完全落在 frontmatter 内直接 no-op（#2358）。
  const fmEnd = frontmatterEndOf(doc.toString());
  const from = Math.max(rawFrom, fmEnd);
  const to = rawTo;
  if (to <= fmEnd || from >= to) return;

  const selected = doc.sliceString(from, to);
  const openTag = `<span class="${className}">`;
  const closeTag = "</span>";

  const sameFamily = new RegExp(`^<span class="(${prefix}-[\\w-]+)">`);
  const inside = sameFamily.exec(selected);

  if (inside && selected.endsWith(closeTag)) {
    const inner = selected.slice(inside[0].length, -closeTag.length);
    const next =
      inside[1] === className ? inner : `${openTag}${inner}${closeTag}`;
    view.dispatch({
      changes: { from, to, insert: next },
      selection: {
        anchor: from + (next === inner ? 0 : openTag.length),
        head:
          from +
          (next === inner ? inner.length : openTag.length + inner.length),
      },
    });
    return;
  }

  const expanded = expandRangeAcrossCoveredWrappers(doc.toString(), from, to);
  const split = buildWrapperSplitWrap(
    doc.toString(),
    expanded.from,
    expanded.to,
    expanded.from,
    expanded.to,
    openTag,
    closeTag,
  );
  if (split) {
    view.dispatch({
      changes: split.changes,
      selection: { anchor: split.anchor, head: split.head },
    });
    return;
  }
  view.dispatch({
    changes: [
      { from: expanded.from, insert: openTag },
      { from: expanded.to, insert: closeTag },
    ],
    selection: {
      anchor: expanded.from + openTag.length,
      head: expanded.to + openTag.length,
    },
  });
}

/** 光标/选区所在的块；找不到返回 null。 */
export function blockAt(view: EditorView, pos: number): Block | null {
  const blocks = getBlocks(view.state);
  return (
    getBlockAt(pos, blocks) ??
    blocks.find((b) => pos >= b.from && pos <= b.to) ??
    null
  );
}

/** 对块应用对齐（Pandoc 围栏 div 语义）；范围先扩到最外层对齐围栏（#2379）。 */
export function alignBlock(
  view: EditorView,
  block: Block,
  alignment: BlockAlignment,
): void {
  const docText = view.state.doc.toString();
  const range = expandToOuterAlignment(docText, block.from, block.to);
  const from = range?.from ?? block.from;
  const to = range?.to ?? block.to;
  const blockText = docText.slice(from, to);
  const next = toggleBlockAlignmentText(blockText, alignment);
  if (next === blockText) return;
  view.dispatch({
    changes: { from, to, insert: next },
    selection: { anchor: from, head: from + next.length },
  });
}

/** 删除整块（含接缝空行规整）。 */
export function deleteBlock(view: EditorView, block: Block): void {
  const docText = view.state.doc.toString();
  const next = computeBlockDelete(docText, block.from, block.to);
  if (next === docText) return;
  view.dispatch({ changes: { from: 0, to: docText.length, insert: next } });
}

/** 给整块上背景 / 边框 / 文字颜色。 */
export function applyBlockColorToBlock(
  view: EditorView,
  block: Block,
  family: ColorFamily,
  className: string,
): void {
  const blockText = view.state.doc.sliceString(block.from, block.to);
  const next = applyBlockColor(blockText, block.type, family, className);
  if (next === null || next === blockText) return;
  view.dispatch({
    changes: { from: block.from, to: block.to, insert: next },
  });
}

/** 弹层开关：hover 滑入 + 点击切换，Esc / 外部 mousedown 关闭。 */
export function wirePopup(
  container: HTMLElement,
  btn: HTMLButtonElement,
  menu: HTMLElement,
): { closeMenu: () => void } {
  let isOpen = false;
  let openedByHover = false;

  function openMenu(): void {
    menu.style.display = "flex";
    isOpen = true;
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
  }

  function closeMenu(): void {
    menu.style.display = "none";
    isOpen = false;
    openedByHover = false;
    document.removeEventListener("mousedown", closeOnOutsideClick);
    document.removeEventListener("keydown", closeOnEscape);
  }

  function closeOnOutsideClick(e: MouseEvent): void {
    if (!container.contains(e.target as Node)) closeMenu();
  }

  function closeOnEscape(e: KeyboardEvent): void {
    if (e.key === "Escape") closeMenu();
  }

  container.addEventListener("mouseenter", () => {
    if (isOpen) return;
    openMenu();
    openedByHover = true;
  });
  container.addEventListener("mouseleave", () => {
    if (isOpen) closeMenu();
  });
  btn.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (isOpen && openedByHover) {
      openedByHover = false;
      return;
    }
    if (isOpen) closeMenu();
    else openMenu();
  });

  return { closeMenu };
}

/**
 * 剥掉选区内的行内格式标记，保留纯文本。
 *
 * 只处理行内层：带属性的 `<u style=...>` / `<span class=...>` 开标签、
 * 对应闭标签、`**` / `~~` / 反引号与单星号强调。链接 `[x](url)` 不动，
 * Pandoc 块围栏 `::: {.align-*}` 等 `:::` 行也不动（块结构归块工具条）。
 */
export function stripInlineMarks(text: string): string {
  return text
    .replace(/<\/?(?:span|u|b|strong|em|i|del|s|code|mark)\b[^>]*>/gi, "")
    .replace(/\*\*|~~|`/g, "")
    .replace(/(^|[^*])\*(?!\*)/g, "$1");
}

/** 文档中一对 `mdb-*` span 的位置（单遍括号配对，支持嵌套）。 */
export interface SpanPair {
  family: string;
  variant: string;
  openFrom: number;
  contentFrom: number;
  closeFrom: number;
  closeTo: number;
}

/** 扫描全文，返回所有 `mdb-{family}-{variant}` span 的配对区间。 */
export function spanPairs(doc: string): SpanPair[] {
  const token = /<span class="mdb-(font|color|bg|border)-([a-z]+)">|<\/span>/g;
  const stack: Array<{
    family: string;
    variant: string;
    openFrom: number;
    contentFrom: number;
  }> = [];
  const pairs: SpanPair[] = [];
  let match: RegExpExecArray | null;
  while ((match = token.exec(doc)) !== null) {
    if (match[0] === "</span>") {
      const open = stack.pop();
      if (!open) continue;
      pairs.push({
        ...open,
        closeFrom: match.index,
        closeTo: match.index + match[0].length,
      });
      continue;
    }
    stack.push({
      family: `mdb-${match[1]}`,
      variant: match[2],
      openFrom: match.index,
      contentFrom: match.index + match[0].length,
    });
  }
  return pairs;
}

/**
 * 把选区扩到包住它的 `mdb-*` span 整对。
 *
 * 应用颜色后 `toggleRangeSpan` 会把选区留在标签内部，此时标签在选区之外；
 * 清除格式/取消颜色必须先把范围扩到整对，否则正则匹配不到任何标签。
 */
export function expandRangeToSpans(
  doc: string,
  from: number,
  to: number,
): { from: number; to: number } {
  const pairs = spanPairs(doc);
  let lo = from;
  let hi = to;
  let changed = true;
  while (changed) {
    changed = false;
    for (const pair of pairs) {
      const overlaps = pair.openFrom <= hi && pair.closeTo >= lo;
      if (!overlaps) continue;
      if (pair.openFrom < lo || pair.closeTo > hi) {
        lo = Math.min(lo, pair.openFrom);
        hi = Math.max(hi, pair.closeTo);
        changed = true;
      }
    }
  }
  return { from: lo, to: hi };
}

/**
 * 选区覆盖到的 `mdb-{family}-*` 色类（`mdb-color-red` / `mdb-bg-blue` …）。
 *
 * `selectionText` 只取标签之间的纯文本，不含包裹的 `<span class="mdb-color-*">`，
 * 因此按钮激活态与色板选中态必须回到整篇扫描：取与选区相交的**最内层** span
 * （嵌套时内层优先，字色通常套在背景色里）。无命中返回空串。
 */
export function spanColorClass(
  doc: string,
  from: number,
  to: number,
  family: "mdb-color" | "mdb-bg",
): string {
  let best: { span: SpanPair; size: number } | null = null;
  for (const span of spanPairs(doc)) {
    if (span.family !== family) continue;
    const overlaps = span.openFrom < to && span.closeTo > from;
    if (!overlaps) continue;
    const size = span.closeTo - span.openFrom;
    if (!best || size < best.size) best = { span, size };
  }
  return best ? `${best.span.family}-${best.span.variant}` : "";
}

/**
 * 单击 / 双击门禁：WKWebView 的合成 click 事件 `detail` 恒为 0（#2728 真机），
 * 单靠 `detail >= 2` 永远判不出双击。这里以 `detail` 优先、时间戳兜底：两次
 * 点击间隔小于阈值即视为双击。返回 `onSingle` / `onDouble` 分派函数。
 */
export function createClickGate(
  onSingle: () => void,
  onDouble: () => void,
  doubleClickMs = 400,
): (e: MouseEvent) => void {
  let lastAt = 0;
  return (e: MouseEvent) => {
    const now = Date.now();
    const isDouble = e.detail >= 2 || now - lastAt < doubleClickMs;
    lastAt = now;
    if (isDouble) {
      lastAt = 0;
      onDouble();
      return;
    }
    onSingle();
  };
}
