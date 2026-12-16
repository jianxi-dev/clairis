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

  const italicRe = /(?<!\*)\*(?!\*)[\s\S]+?(?<!\*)\*(?!\*)|(?<![\w])_[\s\S]+?_(?![\w])/g;
  while ((m = italicRe.exec(doc)) !== null) {
    if (overlaps(m.index, m.index + m[0].length)) italic = true;
  }

  const strikeRe = /~~[\s\S]+?~~/g;
  while ((m = strikeRe.exec(doc)) !== null) {
    if (overlaps(m.index, m.index + m[0].length)) strike = true;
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
      /text-decoration-color:\s*(#[0-9a-fA-F]{3,8})/.exec(best.attrs)?.[1] ?? "";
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

/**
 * 把选区扩到包住它的整个 `<u>…</u>` 元素（#2288）。
 *
 * 对 `**`/`*`/`~~` 标记对：选区与任一 `<u>` 相交或落在其内时，范围扩到
 * `<u>` 开标签之前、`</u>` 之后，让新分隔符插在元素外（`**&lt;u&gt;x&lt;/u&gt;**`），
 * 避免在 `<u>` 内部塞 `*` 产生 `***` 畸形 run。多个相交 `<u>` 合并成一个范围。
 * 无相交 `<u>` 时原样返回。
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

  const scan = /<u([^>]*)>([\s\S]+?)<\/u>/g;
  let lo = from;
  let hi = to;
  let m: RegExpExecArray | null;
  while ((m = scan.exec(doc)) !== null) {
    const uFrom = m.index;
    const uTo = uFrom + m[0].length;
    if (uFrom < hi && uTo > lo) {
      lo = Math.min(lo, uFrom);
      hi = Math.max(hi, uTo);
    }
  }

  // 无 `<u>` 命中时：斜体在 `**…**` 内改用 `_…_`，否则渲染成 `***`（#2288）。
  if (lo === from && hi === to && open === "*" && close === "*") {
    const prefix = doc.slice(0, from);
    const suffix = doc.slice(to);
    const before = /\*\*$/.test(prefix);
    const after = /^\*\*/.test(suffix);
    if (before && after) return { from, to, open: "_", close: "_" };
  }



  return { from: lo, to: hi, open, close };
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
  const wrapFrom = range.from;
  const wrapTo = range.to;
  const open = range.open;
  const close = range.close;
  const selected = docText.slice(wrapFrom, wrapTo);

  // 粗斜体组合（#2469）：选区已带单星号斜体（`*…*` 紧贴选区）时加粗，合并写成
  // `**_…_**`，与「先加粗后斜体」等价，避免 `***…***` 三连星号。要求星号之间
  // 是纯文本（不含 `<u>` / `<span>` 等标签），否则交给通用路径包到标签外。
  if (open === "**" && close === "**") {
    const inner = docText.slice(wrapFrom, wrapTo);
    const italicWrapped =
      wrapFrom >= 1 &&
      wrapTo + 1 <= docText.length &&
      docText[wrapFrom - 1] === "*" &&
      docText[wrapTo] === "*" &&
      !inner.includes("<") &&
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

  view.dispatch({
    changes: [
      { from: wrapFrom, insert: open },
      { from: wrapTo, insert: close },
    ],
    selection: {
      anchor: wrapFrom + open.length,
      head: wrapFrom + open.length + selected.length,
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

  view.dispatch({
    changes: [
      { from, insert: openTag },
      { from: to, insert: closeTag },
    ],
    selection: {
      anchor: from + openTag.length,
      head: to + openTag.length,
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
