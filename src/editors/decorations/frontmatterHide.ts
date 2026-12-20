/* frontmatter 源码块隐藏（doc-property-panel / #1019）。
 *
 * 面板可见且处于编辑态时，文档开头的 `--- ... ---` 块由属性面板演示，正文
 * 不再重复显示源码：整块用 `Decoration.replace` 隐藏，并在 `embedPanel` 时
 * 替换为属性面板宿主块 widget——展开态与折叠态共用该宿主，折叠呈现（折叠条）
 * 由 `DocPropertyBar` 决定。面板隐藏（⌘⇧Y）或源码态时不装配本装饰，完整
 * YAML 恢复可见。
 *
 * 光标安全：选区/光标与块区间相交时不隐藏（防编辑盲区），移出后由 StateField
 * 重建恢复。隐藏是纯视图装饰——不改文档内容、不进 undo 栈。
 *
 * 区间口径复用 `src/lib/frontmatter.ts` 的 `FRONTMATTER_RE`，与预览剥离、面板
 * 解析同一判定，避免「面板隐藏了但预览没剥掉」这类不一致。
 */
import type { EditorState, Range } from "@codemirror/state";
import { Decoration } from "@codemirror/view";
import { FRONTMATTER_RE } from "../../lib/frontmatter";
import { docPropertyEmbedWidget } from "./docPropertyEmbed";

/** 面板显隐档；`null` / 缺省表示不隐藏。 */
export interface FrontmatterHideOptions {
  /** 面板可见且编辑态：隐藏整块。 */
  hide: boolean;
  /**
   * 把隐藏的整块替换为属性面板宿主（replace 型块 widget）。
   * 展开态与折叠态同一宿主；无 frontmatter 的文档不注入。
   */
  embedPanel?: boolean;
}

/** 文档开头 frontmatter 块的三个关键偏移。 */
export interface FrontmatterBlock {
  /** 块起点（含 BOM）。 */
  readonly start: number;
  /** 闭合 `---` 行末（不含该行换行）。 */
  readonly blockEnd: number;
  /** 正文起点（跳过块后连续空行）。 */
  readonly bodyStart: number;
}

/**
 * 定位文档开头的 frontmatter 块。
 *
 * 闭合围栏按行扫描取「去掉尾随空白后等于 `---`」的第一行，不依赖正则尾部的
 * `\s*` 贪婪消费了哪些换行——那会随正文缩进漂移。`bodyStart` 只跳过块后的
 * 换行，保留正文自身的缩进。
 */
export function findFrontmatterBlock(text: string): FrontmatterBlock | null {
  // 正则锚定在文首且含 `[\s\S]*?`：先做两次原生预检，避免无闭合围栏的
  // 大文档在每次输入时整篇扫描。
  const bom = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const lead = /^[ \t]*/.exec(text.slice(bom))?.[0].length ?? 0;
  const fenceAt = bom + lead;
  if (
    !text.startsWith("---", fenceAt) ||
    text.indexOf("\n---", fenceAt) === -1
  ) {
    return null;
  }
  const match = FRONTMATTER_RE.exec(text);
  if (!match) return null;
  const start = match.index;

  const openNl = text.indexOf("\n", start);
  if (openNl === -1) return null;

  let lineStart = openNl + 1;
  for (;;) {
    const nl = text.indexOf("\n", lineStart);
    const lineEnd = nl === -1 ? text.length : nl;
    if (text.slice(lineStart, lineEnd).trimEnd() === "---") {
      // 只前进到闭合围栏行的换行之后；块后空行属于正文，不能被块 widget 吞掉
      // （否则首行回车不重排，且 resolveBlock 可能返回 null，#1276）。
      let bodyStart = lineEnd;
      if (bodyStart < text.length && text[bodyStart] === "\n") bodyStart += 1;
      return { start, blockEnd: lineEnd, bodyStart };
    }
    if (nl === -1) return null;
    lineStart = nl + 1;
  }
}

/**
 * 正文光标落点：从 `bodyStart` 起跳过连续空行，返回第一个非空行行首。
 *
 * `bodyStart` 是块边界（widget 右缘），新建文档块后是空行，光标贴边视觉上像
 * 「面板右侧」（#2719）。这里只影响**程序化光标落点**，不改装饰区间——块后
 * 空行仍归正文，widget 不吞（#1276）。全文为空时返回 `text.length`。
 */
export function bodyStartAfterBlankLines(
  text: string,
  bodyStart: number,
): number {
  let i = bodyStart;
  while (i < text.length) {
    const nl = text.indexOf("\n", i);
    const lineEnd = nl === -1 ? text.length : nl;
    if (text.slice(i, lineEnd).trim() !== "") return i;
    if (nl === -1) return text.length;
    i = nl + 1;
  }
  return text.length;
}

/**
 * 选区或光标是否严格落入块区间 `(start, bodyStart)`。
 *
 * 端点语义：块起点与正文首字符都是边界，不算块内——新建编辑器默认光标停在
 * 块起点，若把它算作命中，整块永远不会隐藏。非空选区跨边界仍算命中；唯
 * 起点贴块起点（`from === start`）的例外见下。
 *
 * 例外：选区**起点贴在块起点**（`from === start`）时不算命中。全选（⌘A，
 * 选区 0..doc.length）与双击落点 0 经 `groupAt` 取到的首行（0..3）都从块
 * 起点开始，是程序化/边界落点而非用户显式把光标送进块内，不应触发揭示
 * （#2391 / #2392）。显式拖选进块内（起点在块内）仍算命中。
 */
export function frontmatterTouchesSelection(
  state: EditorState,
  block: FrontmatterBlock,
): boolean {
  for (const range of state.selection.ranges) {
    const from = Math.min(range.from, range.to);
    const to = Math.max(range.from, range.to);
    if (from === to) {
      // 块起点是边界（正文即将开始处），不算块内；块尾/正文首字符同理。
      if (from > block.start && from < block.bodyStart) return true;
    } else if (from === block.start) {
      continue;
    } else if (from < block.bodyStart && to > block.start) {
      return true;
    }
  }
  return false;
}

export interface FrontmatterHideResult {
  /** 被隐藏/占位的起点。 */
  readonly from: number;
  /** 被隐藏/占位的终点（用于过滤区间内的既有装饰）。 */
  readonly to: number;
  readonly decorations: Range<Decoration>[];
}

/** 激活隐藏时把落入块内的光标/选区迁到正文起点；无需迁移返回 null。 */
export function frontmatterSelectionFix(
  state: EditorState,
  options?: FrontmatterHideOptions | null,
): { anchor: number } | null {
  if (!options || !options.hide) return null;
  const block = findFrontmatterBlock(state.doc.toString());
  if (!block) return null;
  if (!frontmatterTouchesSelection(state, block)) return null;
  // 空文档（仅 frontmatter + 空行）时 bodyStart 落在隐藏 widget 的块边界上，
  // CM6 的 DOM 选区会把它推到下一行再插字，表现为「首行不能编辑、字母跳行」；
  // 与新建文档初始落点一致，迁到块后第一个可编辑行（空正文即文档末尾）。
  return {
    anchor: bodyStartAfterBlankLines(state.doc.toString(), block.bodyStart),
  };
}

/**
 * 按当前状态生成 frontmatter 隐藏装饰；不适用时返回 null（零开销早退）。
 *
 * - 面板隐藏 / 非编辑态（`options` 为 null 或 `hide:false`）→ null。
 * - 无 frontmatter / 空块（正则不命中）→ null。
 * - 选区落入块内 → null（临时显示完整块，防编辑盲区）。
 * - `embedPanel`：从块首隐藏到正文起点（含块后空行），替换为属性面板宿主块
 *   widget（高度进高度图，坐标不偏移）；否则仅隐藏整块。
 */
export function createFrontmatterHideDecorations(
  state: EditorState,
  options?: FrontmatterHideOptions | null,
): FrontmatterHideResult | null {
  if (!options || !options.hide) return null;

  const text = state.doc.toString();
  const block = findFrontmatterBlock(text);
  if (!block) return null;
  if (frontmatterTouchesSelection(state, block)) return null;

  if (options.embedPanel) {
    return {
      from: block.start,
      to: block.bodyStart,
      decorations: [
        Decoration.replace({
          widget: docPropertyEmbedWidget(),
          block: true,
        }).range(block.start, block.bodyStart),
      ],
    };
  }

  return {
    from: block.start,
    to: block.bodyStart,
    decorations: [Decoration.replace({}).range(block.start, block.bodyStart)],
  };
}
