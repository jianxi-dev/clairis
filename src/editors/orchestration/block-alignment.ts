/* 块对齐（shell-editor-batch5 / design D16，迁移自 md-bundle commands.ts
 * `toggleBlockAlignment` / `clearBlockAlignment`）。
 *
 * 作者语法沿用 Pandoc 围栏 div：`::: {.align-left|center|right}` … `:::`。
 * 纯函数：只改目标块及其包裹标记，其余字节逐字保留（与「源码无损」红线一致）。
 * 切换语义：同对齐再应用 → 拆掉包裹；异对齐 → 换类名；无包裹 → 新包一层。
 */
import { findFencedRanges, isInsideRange } from "../decorations/image";

export type BlockAlignment =
  | "left"
  | "center"
  | "right"
  | "justify"
  | "distribute";

/** 块首行的对齐围栏标记；没有匹配返回 null。 */
const ALIGN_OPEN_RE =
  /^:::\s*\{\.align-(left|center|right|justify|distribute)\}\s*\n/;

/** 闭合标记：块尾单独一行的 `:::`。 */
const ALIGN_CLOSE_RE = /\n:::\s*$/;

/** 读出块上已有的对齐；没有（或只有半截包裹）返回 null。 */
export function blockAlignmentOf(blockText: string): BlockAlignment | null {
  const match = ALIGN_OPEN_RE.exec(blockText);
  if (!match) return null;
  if (!ALIGN_CLOSE_RE.test(blockText)) return null;
  return match[1] as BlockAlignment;
}

/** 拆掉对齐包裹，取出内部内容。 */
function stripAlignmentWrapper(blockText: string): string {
  const openLineEnd = blockText.indexOf("\n");
  const innerStart = openLineEnd + 1;
  const innerEnd = blockText.lastIndexOf("\n:::");
  return blockText.slice(innerStart, innerEnd);
}

/**
 * 切换块对齐（块文本级）：同对齐拆除，异对齐换类名，无包裹新包。
 * 返回新块文本；块为空或没有意义时原样返回。
 */
export function toggleBlockAlignmentText(
  blockText: string,
  alignment: BlockAlignment,
): string {
  if (blockText.trim() === "") return blockText;
  const existing = blockAlignmentOf(blockText);
  const inner = existing ? stripAlignmentWrapper(blockText) : blockText;
  if (existing === alignment) return inner;
  return `::: {.align-${alignment}}\n${inner}\n:::`;
}

/** 清除块对齐（块文本级）；没有对齐包裹时原样返回。 */
export function clearBlockAlignmentText(blockText: string): string {
  if (!blockAlignmentOf(blockText)) return blockText;
  return stripAlignmentWrapper(blockText);
}

/**
 * 切换块对齐：同对齐拆除，异对齐换类名，无包裹新包。
 * 返回新文档；块为空或范围非法时原样返回。
 */
export function toggleBlockAlignment(
  docText: string,
  blockFrom: number,
  blockTo: number,
  alignment: BlockAlignment,
): string {
  if (blockTo <= blockFrom) return docText;
  const blockText = docText.slice(blockFrom, blockTo);
  const nextBlock = toggleBlockAlignmentText(blockText, alignment);
  if (nextBlock === blockText) return docText;
  return docText.slice(0, blockFrom) + nextBlock + docText.slice(blockTo);
}

/** 清除块对齐；没有对齐包裹时原样返回。 */
export function clearBlockAlignment(
  docText: string,
  blockFrom: number,
  blockTo: number,
): string {
  if (blockTo <= blockFrom) return docText;
  const blockText = docText.slice(blockFrom, blockTo);
  const nextBlock = clearBlockAlignmentText(blockText);
  if (nextBlock === blockText) return docText;
  return docText.slice(0, blockFrom) + nextBlock + docText.slice(blockTo);
}

/** 对齐 → 预览 CSS 类名。 */
export function alignmentClass(alignment: BlockAlignment): string {
  return `layout-align-${alignment}`;
}

/** 整行都是 `:::` 的闭合行（容忍行尾空白）。 */
const FENCE_CLOSE_LINE_RE = /^:::\s*$/;
/**
 * 整行 `::: {.align-*}` 的开栏行：只有对齐围栏参与外层候选与配对。
 * 非对齐围栏（如 `::: {.indent-1}`）不推栈、不弹栈、不吞，按内容行跳过。
 */
const FENCE_OPEN_LINE_RE = /^:::\s*\{\.align-/;
/** yaml 分隔行（frontmatter 边界）。 */
const YAML_BREAK_LINE_RE = /^---\s*$/;

function lineStartOf(docText: string, pos: number): number {
  const nl = docText.lastIndexOf("\n", Math.max(0, pos - 1));
  return nl + 1;
}

function lineEndOf(docText: string, pos: number): number {
  const nl = docText.indexOf("\n", pos);
  return nl === -1 ? docText.length : nl;
}

/** 从 from（含）向上逐行扫描到 0，把行文本交给 visit；返回是否被 break 提前终止。 */
function scanLinesUp(
  docText: string,
  from: number,
  visit: (text: string, lineStart: number, lineEnd: number) => boolean | void,
): boolean {
  let lineStart = lineStartOf(docText, from);
  for (;;) {
    const lineEnd = lineEndOf(docText, lineStart);
    if (visit(docText.slice(lineStart, lineEnd), lineStart, lineEnd) === false) {
      return false;
    }
    if (lineStart === 0) return true;
    lineStart = lineStartOf(docText, lineStart - 1);
  }
}

/**
 * 把块范围扩到「包住它的最外层对齐围栏」（#2379）。
 *
 * 光标落在被空行切开的内层段落时，`blockAt` 只拿到内层围栏，对齐只改内层，
 * 外层 `::: {.align-justify}` 仍支配渲染。此函数从块首向上做栈配对扫描，取
 * 覆盖该块的最外层 `::: {.align-*}` 开栏行首作为新下界；上界用同一套栈配对
 * 向下找对应闭合行尾，未闭合时只扩到 `blockTo` 所在行尾，不吞块后正文。
 * 向上遇到 `---`（frontmatter 边界）即停。无外层围栏返回 null。
 *
 * 已知限制（malformed）：外层对齐围栏未闭合而内层对齐围栏已闭合时，本函数
 * 会把内层的闭合行当作外层的配对闭合（栈里只剩外层开栏），扩展后再 toggle
 * 可能产出预览渲染不出的堆叠围栏。当前按「内容不丢」优先，不做结构修复；
 * 加固留待后续票（见 #2379 评论）。
 */
export function expandToOuterAlignment(
  docText: string,
  blockFrom: number,
  blockTo: number,
): { from: number; to: number } | null {
  const blockStart = lineStartOf(docText, blockFrom);
  const blockEndLine = lineEndOf(docText, blockTo);
  const fencedRanges = findFencedRanges(docText);

  const openStack: number[] = [];
  let outerOpenStart = -1;
  scanLinesUp(docText, blockStart, (text, lineStart) => {
    if (isInsideRange(lineStart, fencedRanges)) return;
    if (FENCE_CLOSE_LINE_RE.test(text)) {
      openStack.push(lineStart);
      return;
    }
    if (!FENCE_OPEN_LINE_RE.test(text)) {
      if (YAML_BREAK_LINE_RE.test(text)) return false;
      return;
    }
    if (openStack.length > 0) {
      openStack.pop();
      return;
    }
    outerOpenStart = lineStart;
  });
  if (outerOpenStart < 0) return null;

  const openLineEnd = lineEndOf(docText, outerOpenStart);
  const depthStack: number[] = [outerOpenStart];
  let closeLineEnd: number | null = null;
  let scan = openLineEnd + 1;
  while (scan <= docText.length) {
    const lineEnd = lineEndOf(docText, scan);
    const text = docText.slice(scan, lineEnd);
    if (!isInsideRange(scan, fencedRanges)) {
      if (FENCE_CLOSE_LINE_RE.test(text)) {
        const open = depthStack.pop();
        if (open === outerOpenStart) {
          closeLineEnd = lineEnd;
          break;
        }
      } else if (FENCE_OPEN_LINE_RE.test(text)) {
        depthStack.push(scan);
      }
    }
    if (lineEnd >= docText.length) break;
    scan = lineEnd + 1;
  }

  return { from: outerOpenStart, to: closeLineEnd ?? blockEndLine };
}
