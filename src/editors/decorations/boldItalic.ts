/* 加粗 / 斜体 / 删除线 / 下划线装饰（移植自 md-bundle
 * packages/editor/src/decorations/boldItalic.ts）。
 *
 * 行内标记（`**` `*` `~~` `<u>`）在两种状态下都隐藏：行内语法没有块结构可言，
 * 揭示它只会让正文在光标进出时跳动。`**text` 这类未闭合的标记按「边打边渲染」
 * 处理——隐藏开头标记、内容照常加粗，闭合后再补齐。
 *
 * 原始 HTML 透传 span（`mdb-font-*` / `mdb-color-*` / `mdb-bg-*`）同样隐藏标签、
 * 只留样式类，三种族共用一条实现，避免各自漂移。
 */
import type { Range } from "@codemirror/state";
import { Decoration } from "@codemirror/view";
import { fencedCodeRanges } from "./code";

// 粗斜体组合 `***…***` 必须先于 bold/italic 匹配：`boldRegex` 会非贪婪吃掉
// `***先把**`（前两个 `*` + 后两个 `*`），留下首尾各一个 `*` 字面残留，而
// `italicRegex` 的双星号守卫又无法在 `***` 上匹配（#2469）。
export const boldItalicRegex = /\*{3}(.+?)\*{3}/g;
export const boldRegex = /\*\*(.+?)\*\*/g;
export const italicRegex = /(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)|_(.+?)_/g;
export const strikeRegex = /~~(.+?)~~/g;
export const underlineRegex = /<u([^>]*)>([^<]+?)<\/u>/g;
const malformedUnderlineRegex =
  /<u\s+style="([^"]*)"><u\s+(?:style=|sty)<\/u>[^<]*?>([^<]+?)<\/u>/g;

// span 内容里可能再嵌一层 `<u>…</u>`；旧的 `[^<]+?` 会直接拒绝，导致整段
// span 匹配失败、标签原样漏出（#467）。
const spanBody = "(?:[^<]|<u>[^<]+?<\\/u>)+?";
export const fontRegex = new RegExp(
  `<span class="mdb-font-(serif|mono|sans)">(${spanBody})<\\/span>`,
  "g",
);
export const colorRegex = new RegExp(
  `<span class="mdb-color-(red|orange|yellow|green|cyan|blue|purple|gray)">(${spanBody})<\\/span>`,
  "g",
);
export const bgRegex = new RegExp(
  `<span class="mdb-bg-(darkred|darkgreen|red|orange|yellow|green|cyan|blue|purple|gray|brown|olive|navy|indigo|slate)">(${spanBody})<\\/span>`,
  "g",
);
export const borderRegex = new RegExp(
  `<span class="mdb-border-(darkred|darkgreen|red|orange|yellow|green|cyan|blue|purple|gray|brown|olive|navy|indigo|slate)">(${spanBody})<\\/span>`,
  "g",
);

export const BOLD_CLASS = "cm-strong";
export const ITALIC_CLASS = "cm-em";
export const STRIKE_CLASS = "cm-strikethrough";
export const UNDERLINE_CLASS = "cm-underline";

// 与 capsule-toolbar.ts 的 UNDERLINE_CUSTOM_STYLES 同域：这些值无原生
// text-decoration-style 实现，改由 CSS 自绘（圆点型 radial-gradient；手绘型
// ::after 伪元素 mask，均不遮文字，#2464 回归）。
export const UNDERLINE_CUSTOM_STYLES = new Set([
  "hollow-dot",
  "filled-dot",
  "sketch-pencil",
  "sketch-marker",
]);

/** 带原始 HTML 透传 span 的类族（字体 / 文字色 / 背景色 / 边框色）。 */
type SpanFamily = "font" | "color" | "bg" | "border";

/**
 * 装饰 `mdb-{family}-{variant}` 透传 span：隐藏两侧标签，内容打上对应
 * `cm-*` 类。单遍括号配对，允许任意层嵌套（字色里套背景色等），四族共用。
 */
function decorateSpans(text: string, decorations: Range<Decoration>[]): void {
  const token = /<span class="mdb-(font|color|bg|border)-([a-z]+)">|<\/span>/g;
  const stack: Array<{
    from: number;
    contentFrom: number;
    family: SpanFamily;
    variant: string;
  }> = [];
  let match: RegExpExecArray | null;
  while ((match = token.exec(text)) !== null) {
    if (match[0] === "</span>") {
      const open = stack.pop();
      if (!open) continue;
      const closeFrom = match.index;
      const closeTo = closeFrom + match[0].length;
      decorations.push(
        Decoration.replace({}).range(open.from, open.contentFrom),
      );
      decorations.push(
        Decoration.mark({
          class: `cm-${open.family}-${open.variant}`,
        }).range(open.contentFrom, closeFrom),
      );
      decorations.push(Decoration.replace({}).range(closeFrom, closeTo));
      continue;
    }
    stack.push({
      from: match.index,
      contentFrom: match.index + match[0].length,
      family: match[1] as SpanFamily,
      variant: match[2],
    });
  }
}

// --- 未闭合标记检测（边打边渲染） --------------------------------------------

/**
 * 检测未闭合的加粗标记（有 `**` 开头、没有闭合）。返回开头 `**` 的位置
 * 与内容范围。
 */
export function findIncompleteBold(
  text: string,
): { openPos: number; contentFrom: number; contentTo: number } | null {
  const incompleteBoldRegex = /\*\*([^\n*]+?)(?:\*\*|$)/g;
  incompleteBoldRegex.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = incompleteBoldRegex.exec(text)) !== null) {
    const from = match.index;
    const to = from + match[0].length;
    const isComplete = match[0].endsWith("**") && match[0].length > 4;
    if (!isComplete) {
      return { openPos: from, contentFrom: from + 2, contentTo: to };
    }
  }
  return null;
}

/**
 * 检测未闭合的斜体标记（有 `*` 开头、没有闭合，且不是 `**` 的一部分）。
 */
export function findIncompleteItalic(
  text: string,
): { openPos: number; contentFrom: number; contentTo: number } | null {
  const incompleteItalicRegex = /(?<!\*)\*(?!\*)([^\n*]+?)(?:\*(?!\*)|$)/g;
  incompleteItalicRegex.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = incompleteItalicRegex.exec(text)) !== null) {
    const from = match.index;
    const to = from + match[0].length;
    const isComplete =
      match[0].endsWith("*") && !match[0].endsWith("**") && match[0].length > 2;
    if (!isComplete) {
      return { openPos: from, contentFrom: from + 1, contentTo: to };
    }
  }
  return null;
}

function underlineDecorationStyle(attrs: string): {
  attributes: Record<string, string>;
  styleParts: string[];
} {
  const attributes: Record<string, string> = {};
  const styleParts: string[] = [];
  const styleMatch = /text-decoration-style:\s*([\w-]+)/.exec(attrs);
  const colorMatch = /text-decoration-color:\s*(#[0-9a-fA-F]{3,8})/.exec(attrs);
  if (styleMatch) {
    const value = styleMatch[1];
    if (UNDERLINE_CUSTOM_STYLES.has(value)) {
      attributes.class = `${UNDERLINE_CLASS} cm-underline-${value}`;
    }
    styleParts.push(`text-decoration-style: ${value}`);
  }
  if (colorMatch) {
    styleParts.push(`text-decoration-color: ${colorMatch[1]}`);
    styleParts.push(`--u-color: ${colorMatch[1]}`);
  }
  if (styleParts.length > 0) attributes.style = styleParts.join("; ");
  return { attributes, styleParts };
}

/**
 * 为整篇文档生成行内装饰。
 *
 * 行内标记与活跃块无关，所以 `activeFrom` / `activeTo` 只保留签名一致：
 * 上游同样忽略它们。
 *
 * @param text 全文。
 * @param activeFrom 活跃块起点（无活跃块时为 -1）。
 * @param activeTo 活跃块终点（无活跃块时为 -1）。
 */
export function createBoldItalicDecorations(
  text: string,
  _activeFrom: number = -1,
  _activeTo: number = -1,
): Range<Decoration>[] {
  const decorations: Range<Decoration>[] = [];
  // 围栏代码块里的 `**` / `~~` / `<u>` 是代码内容，不能当行内语法渲染。
  const fences = fencedCodeRanges(text);
  const inFence = (pos: number): boolean =>
    fences.some((range) => pos >= range.from && pos <= range.to);

  // 粗斜体组合：***text*** → 隐藏三对星号，正文同时加粗 + 斜体（#2469）。
  // 先收集组合区间，bold/italic 循环跳过落在其中的匹配，避免部分匹配残留星号。
  const combined: Array<{ from: number; to: number }> = [];
  boldItalicRegex.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = boldItalicRegex.exec(text)) !== null) {
    if (inFence(match.index)) continue;
    const from = match.index;
    const to = from + match[0].length;
    const delimLen = 3;
    combined.push({ from, to });
    decorations.push(Decoration.replace({}).range(from, from + delimLen));
    decorations.push(
      Decoration.mark({ class: `${BOLD_CLASS} ${ITALIC_CLASS}` }).range(
        from + delimLen,
        to - delimLen,
      ),
    );
    decorations.push(Decoration.replace({}).range(to - delimLen, to));
  }
  const inCombined = (from: number, to: number): boolean =>
    combined.some((range) => from < range.to && to > range.from);

  // 加粗：**text** → 隐藏 **，正文加粗
  boldRegex.lastIndex = 0;
  while ((match = boldRegex.exec(text)) !== null) {
    if (inFence(match.index)) continue;
    const from = match.index;
    const to = from + match[0].length;
    if (inCombined(from, to)) continue;
    const delimLen = 2;

    decorations.push(Decoration.replace({}).range(from, from + delimLen));
    decorations.push(
      Decoration.mark({ class: BOLD_CLASS }).range(
        from + delimLen,
        to - delimLen,
      ),
    );
    decorations.push(Decoration.replace({}).range(to - delimLen, to));
  }

  // 斜体：*text* 或 _text_ → 隐藏分隔符，正文斜体
  italicRegex.lastIndex = 0;
  while ((match = italicRegex.exec(text)) !== null) {
    if (inFence(match.index)) continue;
    const from = match.index;
    const to = from + match[0].length;
    if (inCombined(from, to)) continue;
    const delimLen = 1;

    decorations.push(Decoration.replace({}).range(from, from + delimLen));
    decorations.push(
      Decoration.mark({ class: ITALIC_CLASS }).range(
        from + delimLen,
        to - delimLen,
      ),
    );
    decorations.push(Decoration.replace({}).range(to - delimLen, to));
  }

  // 删除线：~~text~~ → 隐藏 ~~，正文加删除线（#260）
  strikeRegex.lastIndex = 0;
  while ((match = strikeRegex.exec(text)) !== null) {
    if (inFence(match.index)) continue;
    const from = match.index;
    const to = from + match[0].length;
    const delimLen = 2;
    decorations.push(Decoration.replace({}).range(from, from + delimLen));
    decorations.push(
      Decoration.mark({ class: STRIKE_CLASS }).range(
        from + delimLen,
        to - delimLen,
      ),
    );
    decorations.push(Decoration.replace({}).range(to - delimLen, to));
  }

  // 下划线：<u>text</u> / <u style="…">text</u> → 隐藏原始标签，正文加下划线（#260）。
  // 开标签属性里的 text-decoration-style/color 透传为 mark 内联样式（3.1 线型/线色）。
  const malformedUnderlineRanges: Array<{ from: number; to: number }> = [];
  malformedUnderlineRegex.lastIndex = 0;
  while ((match = malformedUnderlineRegex.exec(text)) !== null) {
    if (inFence(match.index)) continue;
    const from = match.index;
    const to = from + match[0].length;
    const content = match[2] ?? "";
    const contentFrom = match[0].lastIndexOf(content);
    const contentEnd = contentFrom + content.length;
    const attrs = match[1] ?? "";
    const { attributes } = underlineDecorationStyle(attrs);
    malformedUnderlineRanges.push({ from, to });
    decorations.push(Decoration.replace({}).range(from, from + contentFrom));
    decorations.push(
      Decoration.mark({ class: UNDERLINE_CLASS, attributes }).range(
        from + contentFrom,
        from + contentEnd,
      ),
    );
    decorations.push(Decoration.replace({}).range(from + contentEnd, to));
  }
  const overlapsMalformed = (from: number, to: number): boolean =>
    malformedUnderlineRanges.some(
      (range) => from < range.to && to > range.from,
    );
  // 任意配对扫描 `<u>…</u>`：内容允许嵌套 `<span>` / 换行等行内标记
  // （格式刷把颜色 span 与下划线混刷时会生成 `<u>…<span>…</span>…</u>`，
  // 旧的非贪婪 `[^<]+?` 正则匹配失败，整对标签会裸露成源码）。
  const uTokenRe = /<u\b[^<>]*>|<\/u>/gi;
  const uStack: Array<{ from: number; end: number; attrs: string }> = [];
  let uToken: RegExpExecArray | null;
  while ((uToken = uTokenRe.exec(text)) !== null) {
    const from = uToken.index;
    const to = from + uToken[0].length;
    if (overlapsMalformed(from, to)) continue;
    if (uToken[0].startsWith("</")) {
      const open = uStack.pop();
      if (!open) continue;
      if (inFence(open.from) || open.end > from) continue;
      const { attributes } = underlineDecorationStyle(open.attrs);
      decorations.push(Decoration.replace({}).range(open.from, open.end));
      if (open.end < from) {
        decorations.push(
          Decoration.mark({ class: UNDERLINE_CLASS, attributes }).range(
            open.end,
            from,
          ),
        );
      }
      decorations.push(Decoration.replace({}).range(from, to));
    } else {
      uStack.push({
        from,
        end: to,
        attrs: uToken[0].slice(2, -1),
      });
    }
  }

  // 原始语义 HTML 标签（局部格式交叉时由工具栏回退写出，避免 Markdown
  // `***`/`****` 星号粘连）：隐藏标签并按标签名打对应 mark 类。
  const semanticTagRe = /<(\/?)(strong|b|em|i|del|s)\b[^>]*>/gi;
  const semanticStack: Array<{
    kind: "strong" | "em" | "del";
    from: number;
    contentFrom: number;
  }> = [];
  let semanticTag: RegExpExecArray | null;
  while ((semanticTag = semanticTagRe.exec(text)) !== null) {
    const kind: "strong" | "em" | "del" =
      semanticTag[2] === "strong" || semanticTag[2] === "b"
        ? "strong"
        : semanticTag[2] === "em" || semanticTag[2] === "i"
          ? "em"
          : "del";
    const from = semanticTag.index;
    const to = from + semanticTag[0].length;
    if (inFence(from)) continue;
    if (!semanticTag[1]) {
      semanticStack.push({
        kind,
        from,
        contentFrom: to,
      });
      continue;
    }
    let stackIndex = semanticStack.length - 1;
    while (stackIndex >= 0 && semanticStack[stackIndex].kind !== kind) {
      stackIndex -= 1;
    }
    if (stackIndex < 0) continue;
    const [open] = semanticStack.splice(stackIndex, 1);
    decorations.push(Decoration.replace({}).range(open.from, open.contentFrom));
    const cls =
      open.kind === "strong"
        ? BOLD_CLASS
        : open.kind === "em"
          ? ITALIC_CLASS
          : STRIKE_CLASS;
    if (open.contentFrom < from) {
      decorations.push(
        Decoration.mark({ class: cls }).range(open.contentFrom, from),
      );
    }
    decorations.push(Decoration.replace({}).range(from, to));
  }

  // 原始 HTML 透传 span：字体 / 文字色 / 背景色 / 边框色（支持嵌套）
  decorateSpans(text, decorations);

  // 边打边渲染：未闭合标记
  const incompleteBold = findIncompleteBold(text);
  if (incompleteBold) {
    decorations.push(
      Decoration.replace({}).range(
        incompleteBold.openPos,
        incompleteBold.openPos + 2,
      ),
    );
    decorations.push(
      Decoration.mark({ class: BOLD_CLASS }).range(
        incompleteBold.contentFrom,
        incompleteBold.contentTo,
      ),
    );
  }

  const incompleteItalic = findIncompleteItalic(text);
  if (incompleteItalic) {
    decorations.push(
      Decoration.replace({}).range(
        incompleteItalic.openPos,
        incompleteItalic.openPos + 1,
      ),
    );
    decorations.push(
      Decoration.mark({ class: ITALIC_CLASS }).range(
        incompleteItalic.contentFrom,
        incompleteItalic.contentTo,
      ),
    );
  }

  return decorations;
}
