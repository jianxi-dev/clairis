/* 智能输入（移植自 md-bundle packages/editor/src/smart-input.ts）。
 *
 * 1. Markdown 快捷转换：`# ` → H1、`- ` → 列表、`1. ` → 有序列表等。
 * 2. 智能回车：列表续写/空项退出、引用续写、代码块保留缩进。
 * 3. 智能退格：行首取消列表/引用标记、标题降级。
 * 4. 自动配对：选中文本后键入 `*`/`` ` ``/`$`/`[`/`![` 包裹；空选区仅
 *    `` ` ``/`$`/`[`/`![` 成对插入，`*` 保持原文（#1012）。
 * 5. 中文标点配对：`「` → `「」`、`（` → `（）`。
 *
 * 快捷转换、回车/退格、标题 Tab 走 CM6 keymap；自动配对走
 * EditorView.inputHandler——keymap 无法表达 `**` 这类多字符触发，
 * 也无法表达 `[` 依赖前一个字符（`!`）的上下文。
 */

import { EditorView, keymap, ViewPlugin } from "@codemirror/view";
import { EditorState, type Extension, Prec } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { isSlashMenuOpen, openSlashMenuAtSlash } from "./slash";
import { structureTransaction } from "./structure-history";
import { syncDomSelection } from "./domSelection";
import { emptyItemEnterAction } from "./list-indent";
import {
  classifyListLine,
  listOutdentWidth,
  orderedNumberSync,
} from "./list-number";

// --- IME 组合守卫 ------------------------------------------------------------

/**
 * 正在组合的视图集合。由 compositionGuardPlugin 的 DOM 事件写入，
 * 由自动配对与逗号归一 inputHandler 读取。
 *
 * 必须按视图存放且只认发往本视图 contentDOM 的组合：组合事件会冒泡，
 * 表格单元格 / 标注标题等原生控件（以及其它面板）的 compositionstart 也会
 * 到达这里。模块级布尔会被一次没有 compositionend 的「外来组合」永久置真，
 * 之后所有编辑器的逗号归一与自动配对都静默失效（#915）。
 */
const composingViews = new WeakSet<EditorView>();

/** 组合守卫读取口径：WeakSet 与 CM6 自身状态取交集（同 slash.ts，#915）。 */
function isComposing(view: EditorView): boolean {
  if (!composingViews.has(view)) return false;
  if (!view.composing) {
    composingViews.delete(view);
    return false;
  }
  return true;
}

// --- Markdown 快捷转换 -------------------------------------------------------

/** 处理 Markdown 快捷转换。命中并应用返回 true。 */
export function handleMarkdownShortcut(view: EditorView): boolean {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const textBeforeCursor = line.text.slice(
    0,
    view.state.selection.main.head - line.from,
  );

  // 任务列表必须先于普通 bullet `- ` 判断。
  const taskMatch = textBeforeCursor.match(/^(- \[[ xX]\] )/);
  if (taskMatch) {
    const from = line.from;
    const to = view.state.selection.main.head;
    view.dispatch({
      changes: { from, to, insert: "" },
      selection: { anchor: from },
      scrollIntoView: true,
    });
    return true;
  }

  // 标题 `# `..`###### `：剥掉标记，光标留在行首继续输入标题文字。
  const headingMatch = textBeforeCursor.match(/^(#{1,6} )/);
  if (headingMatch) {
    const marker = headingMatch[1];
    const from = line.from;
    const to = view.state.selection.main.head;
    view.dispatch({
      changes: { from, to, insert: "" },
      selection: { anchor: from },
      scrollIntoView: true,
    });
    const level = marker.trim().length;
    setHeadingLevel(view, level);
    return true;
  }

  // 列表（-, *, +, 1.）——CM6 markdown 原生处理。
  if (/^[-*+] $/.test(textBeforeCursor) || /^\d+\. $/.test(textBeforeCursor)) {
    return true;
  }

  // 引用：`>` 加空格本身已是合法 markdown。
  if (textBeforeCursor === "> ") {
    return true;
  }

  // Callout 折叠：`> [!tip]-` / `> [!tip]+` / `> [!NOTE]-` 等，属性块原样保留。
  // 带不带尾随空格都匹配（keydown 时空格尚未插入）。
  const calloutFoldMatch = textBeforeCursor.match(
    /^> \[!([a-zA-Z]+)\]([+-])(\{[^}]*\})? ?$/,
  );
  if (calloutFoldMatch) {
    const type = calloutFoldMatch[1];
    const foldState = calloutFoldMatch[2];
    const attrs = calloutFoldMatch[3] ?? "";
    const from = line.from;
    const to = view.state.selection.main.head;
    const replacement = `> [!${type}]${foldState}${attrs}\n> `;
    view.dispatch({
      changes: { from, to, insert: replacement },
      selection: { anchor: from + replacement.length },
      scrollIntoView: true,
    });
    return true;
  }

  // 代码围栏：``` 加空格展开为围栏块。
  if (textBeforeCursor === "``` ") {
    const from = line.from;
    const to = view.state.selection.main.head;
    view.dispatch({
      changes: { from, to, insert: "```\n\n```" },
      selection: { anchor: from + 3 },
      scrollIntoView: true,
    });
    return true;
  }

  return false;
}

// --- 标题级别追踪 ------------------------------------------------------------

const headingLevels = new WeakMap<EditorView, number>();

function setHeadingLevel(view: EditorView, level: number): void {
  headingLevels.set(view, level);
}

function getHeadingLevel(view: EditorView): number | null {
  return headingLevels.get(view) ?? null;
}

/**
 * 从行文本识别标题级别（1-6），非标题返回 null。
 * 标题行 = 可选空白 + 1-6 个 `#` + 一个空格。
 */
function getHeadingLevelFromLine(lineText: string): number | null {
  const match = lineText.match(/^(\s*)#{1,6}\s/);
  if (!match) return null;
  const headingPart = lineText.trimStart();
  const hashMatch = headingPart.match(/^(#{1,6})/);
  return hashMatch ? hashMatch[1].length : null;
}

// --- 标题升降（Tab / Shift+Tab） ---------------------------------------------

/**
 * Tab：标题降级（H1→H2 …），封顶 H6。
 * 先按行文本识别（对已加载/已存在的标题有效），
 * 再回退到 WeakMap（快捷转换剥掉标记后行文本已无 `#`）。
 */
export function demoteHeading(view: EditorView): boolean {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const lineText = line.text;

  let currentLevel = getHeadingLevelFromLine(lineText);
  if (currentLevel === null) {
    currentLevel = getHeadingLevel(view);
  }

  if (currentLevel === null || currentLevel === undefined) return false;
  if (currentLevel >= 6) return false;

  const newLevel = currentLevel + 1;
  const newMarker = "#".repeat(newLevel) + " ";

  const leadingWhitespaceMatch = lineText.match(/^(\s*)/);
  const leadingWhitespace = leadingWhitespaceMatch
    ? leadingWhitespaceMatch[1].length
    : 0;
  const from = line.from + leadingWhitespace;
  // 空行（标记已被快捷输入剥掉）时 from 与 line.to 相同，必须夹取，否则 RangeError。
  const to = Math.min(from + currentLevel + 1, line.to);

  view.dispatch(
    structureTransaction({
      changes: { from, to, insert: newMarker },
      scrollIntoView: true,
    }),
  );
  headingLevels.set(view, newLevel);
  return true;
}

/** Shift+Tab：标题升级（H2→H1 …），封顶 H1。 */
export function promoteHeading(view: EditorView): boolean {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  return promoteHeadingOnLine(view, line, line.text);
}

function promoteHeadingOnLine(
  view: EditorView,
  targetLine: { from: number; text: string },
  lineText: string,
): boolean {
  let currentLevel = getHeadingLevelFromLine(lineText);
  if (currentLevel === null) {
    currentLevel = getHeadingLevel(view);
  }

  if (currentLevel === null || currentLevel === undefined) return false;
  if (currentLevel <= 1) return false;

  const newLevel = currentLevel - 1;
  const newMarker = "#".repeat(newLevel) + " ";

  const leadingWhitespaceMatch = lineText.match(/^(\s*)/);
  const leadingWhitespace = leadingWhitespaceMatch
    ? leadingWhitespaceMatch[1].length
    : 0;
  const from = targetLine.from + leadingWhitespace;
  const to = Math.min(
    from + currentLevel + 1,
    targetLine.from + targetLine.text.length,
  );

  view.dispatch(
    structureTransaction({
      changes: { from, to, insert: newMarker },
      scrollIntoView: true,
    }),
  );
  headingLevels.set(view, newLevel);
  return true;
}

// --- 智能回车 ----------------------------------------------------------------

function followingLines(state: EditorState, lineNumber: number): string[] {
  const lines: string[] = [];
  for (let n = lineNumber + 1; n <= state.doc.lines; n += 1) {
    lines.push(state.doc.line(n).text);
  }
  return lines;
}

/** 空列表项回车：有子项且未到底 → 退一层；否则退出列表成为段落。 */
function handleEmptyListItem(
  view: EditorView,
  line: { from: number; to: number; text: string; number: number },
  indentLen: number,
): boolean {
  const action = emptyItemEnterAction(
    indentLen,
    followingLines(view.state, line.number),
  );
  if (action === "outdent") {
    // 退一层宽度 = 当前 marker 宽度（与 Shift-Tab 一致，不超过已有缩进）。
    const info = classifyListLine(line.text);
    const remove = Math.min(indentLen, info.markerLen || 2);
    view.dispatch(
      structureTransaction({
        changes: { from: line.from, to: line.from + remove, insert: "" },
        selection: { anchor: line.from + line.text.length - remove },
        scrollIntoView: true,
      }),
    );
    return true;
  }
  view.dispatch(
    structureTransaction({
      changes: [{ from: line.from, to: line.to, insert: "" }],
      selection: { anchor: line.from },
      scrollIntoView: true,
    }),
  );
  return true;
}

/**
 * 智能回车：
 * - 列表内：非空续写同级标记（有序自增）；空项按三态退出（退一层 / 退出列表）
 * - 引用内：续写引用标记
 * - 代码块内：保留缩进
 * - 其余：交回默认行为
 */
export function smartEnter(view: EditorView): boolean {
  if (isSlashMenuOpen(view)) return false;
  const { selection } = view.state;
  const { main } = selection;
  const line = view.state.doc.lineAt(main.head);
  const lineText = line.text;

  // 任务项必须先于普通列表匹配：`- [ ] 甲` 的 marker 会被普通列表正则
  // 读成 `-`，续写就退化成无序列表（#106）。
  const taskMatch = lineText.match(/^(\s*)([-*+])\s+\[([ xX])\]\s?(.*)/);
  if (taskMatch) {
    const [, indent, marker, , content] = taskMatch;

    if (content.trim() === "") {
      return handleEmptyListItem(view, line, indent.length);
    }

    // 新项一律未勾选：勾选态属于「这一件事做完了」，不该被续写继承。
    const insert = `\n${indent}${marker} [ ] `;
    // 行内回车（光标不在行尾）先把光标移到行尾再续写：否则交回默认行为时
    // markdown 的 insertNewlineContinueMarkup 会在光标处劈行，新行文字落在
    // 标记之后、原后半段之前，看起来就是「文字跑到 - 前面」（#2228）。
    const anchor = line.to;
    view.dispatch(
      structureTransaction({
        changes: { from: anchor, insert },
        selection: { anchor: anchor + insert.length },
        scrollIntoView: true,
      }),
    );
    return true;
  }

  const listMatch = lineText.match(/^(\s*)([-*+]|\d+\.)\s*(.*)/);
  if (listMatch) {
    const [, indent, marker, content] = listMatch;

    if (content.trim() === "") {
      return handleEmptyListItem(view, line, indent.length);
    }

    const newMarker = /^\d+\./.test(marker)
      ? `${parseInt(marker) + 1}. `
      : `${marker} `;
    const insert = `\n${indent}${newMarker}`;
    // 同任务项：行内回车先归位到行尾，避免默认续写劈行（#2228）。
    const anchor = line.to;
    view.dispatch(
      structureTransaction({
        changes: { from: anchor, insert },
        selection: { anchor: anchor + insert.length },
        scrollIntoView: true,
      }),
    );
    return true;
  }

  // 非列表行保持原口径：行内回车交回默认行为（在光标处断行）。
  if (main.head !== line.to && main.head - line.from < lineText.length) {
    return false;
  }

  const quoteMatch = lineText.match(/^(\s*)(>+)\s?(.*)/);
  if (quoteMatch) {
    const [, indent, markers, content] = quoteMatch;

    if (content.trim() === "") {
      view.dispatch(
        structureTransaction({
          changes: [{ from: line.from, to: line.to, insert: "" }],
          selection: { anchor: line.from + indent.length },
          scrollIntoView: true,
        }),
      );
      return true;
    }

    const insert = `\n${indent}${markers} `;
    view.dispatch(
      structureTransaction({
        changes: { from: main.head, insert },
        selection: { anchor: main.head + insert.length },
        scrollIntoView: true,
      }),
    );
    return true;
  }

  const codeMatch = lineText.match(/^(\s+)(.*)/);
  if (codeMatch && isInsideCodeBlock(view.state, main.head)) {
    const [, indent] = codeMatch;
    const insert = `\n${indent}`;
    view.dispatch(
      structureTransaction({
        changes: { from: main.head, insert },
        selection: { anchor: main.head + insert.length },
        scrollIntoView: true,
      }),
    );
    return true;
  }

  return false;
}

function isInsideCodeBlock(state: EditorState, pos: number): boolean {
  const line = state.doc.lineAt(pos);
  const lineNum = line.number;
  let fenceCount = 0;
  for (let i = 1; i < lineNum; i++) {
    const prevLine = state.doc.line(i);
    if (prevLine.text.trim().startsWith("```")) {
      fenceCount++;
    }
  }
  return fenceCount % 2 === 1;
}

// --- 智能退格 ----------------------------------------------------------------

/**
 * 智能退格：
 * - 列表项行首：去掉列表标记
 * - 引用行首：去掉引用标记
 * - 标题行首：降一级；H1 变普通段落
 * - 其余：交回默认行为
 */
export function smartBackspace(view: EditorView): boolean {
  const { selection } = view.state;
  const { main } = selection;

  if (!main.empty) return false;

  const line = view.state.doc.lineAt(main.head);
  const lineText = line.text;
  const cursorInLine = main.head - line.from;

  const headingLevel = getHeadingLevelFromLine(lineText);
  if (headingLevel !== null && cursorInLine === 0) {
    const newLevel = headingLevel - 1;
    const insert = newLevel > 0 ? `${"#".repeat(newLevel)} ` : "";
    view.dispatch(
      structureTransaction({
        changes: { from: line.from, to: line.from + headingLevel + 1, insert },
        selection: { anchor: line.from + insert.length },
        scrollIntoView: true,
      }),
    );
    return true;
  }

  // 列表行行首退格：先退层（outdent 一级），退无可退（indentLen=0）才合并
  // 到上一行（#2834 对账 #7c：原实现行首退格直接交回默认删除，把上一行
  // 合并进来；用户预期是先降级）。
  const listInfo = classifyListLine(lineText);
  if (listInfo.kind !== "plain" && listInfo.markerLen > 0) {
    const markerEnd =
      listInfo.prefixLen + listInfo.indentLen + listInfo.markerLen;
    if (cursorInLine <= markerEnd) {
      if (listInfo.indentLen > 0) {
        const remove = listOutdentWidth(view.state, line, listInfo);
        if (remove > 0) {
          // 退层只删除前缀后的缩进：光标在正文首（删完文字后再按 Delete /
          // Backspace）或正文中时应留在新正文首/随文本左移，不能落到列 0
          // （勾选框之前）。光标在旧缩进/标记内部时统一落到退层后的正文首。
          const nextIndent = Math.max(0, listInfo.indentLen - remove);
          const contentStart =
            line.from + listInfo.prefixLen + nextIndent + listInfo.markerLen;
          const shifted = main.head - remove;
          const anchor = shifted < contentStart ? contentStart : shifted;
          view.dispatch(
            structureTransaction({
              changes: {
                from: line.from + listInfo.prefixLen,
                to: line.from + listInfo.prefixLen + remove,
                insert: "",
              },
              selection: { anchor },
              scrollIntoView: true,
            }),
          );
          syncDomSelection(view);
          return true;
        }
      }
    }
  }

  const listMatch = lineText.match(/^(\s*)([-*+]|\d+\.)\s$/);
  if (listMatch && cursorInLine === lineText.length) {
    const [, indent] = listMatch;
    view.dispatch(
      structureTransaction({
        changes: { from: line.from, to: line.to, insert: indent },
        selection: { anchor: line.from + indent.length },
        scrollIntoView: true,
      }),
    );
    return true;
  }

  const quoteMatch = lineText.match(/^(\s*)>\s?$/);
  if (quoteMatch && cursorInLine === lineText.length) {
    const [, indent] = quoteMatch;
    view.dispatch(
      structureTransaction({
        changes: { from: line.from, to: line.to, insert: indent },
        selection: { anchor: line.from + indent.length },
        scrollIntoView: true,
      }),
    );
    return true;
  }

  return false;
}

// --- 自动配对（inputHandler） ------------------------------------------------

/**
 * 自动配对触发字符（保留的公开 API）。实际配对逻辑在 autoPairInputHandler。
 */
const PAIR_MAP: Record<string, string> = {
  "**": "**",
  "`": "`",
  $: "$",
  "[": "]",
  "![": "](",
};

/**
 * 按字符自动配对（保留的公开 API）。实际配对逻辑在 autoPairInputHandler。
 */
export function handleAutoPair(view: EditorView, char: string): boolean {
  const pair = PAIR_MAP[char];
  if (!pair) return false;

  const { selection } = view.state;
  const { main } = selection;

  if (!main.empty) {
    const selectedText = view.state.doc.sliceString(main.from, main.to);
    const isImage = char === "![";
    const open = isImage ? "![" : char;
    const close = isImage ? "](url)" : pair;

    view.dispatch({
      changes: [
        { from: main.from, insert: open },
        { from: main.to, insert: close },
      ],
      selection: {
        anchor: main.from + open.length + selectedText.length + close.length,
      },
      scrollIntoView: true,
    });
    return true;
  }

  const insert = char + pair;
  view.dispatch({
    changes: { from: main.head, insert },
    selection: { anchor: main.head + char.length },
    scrollIntoView: true,
  });
  return true;
}

/** 中文标点配对表（保留的公开 API）。 */
const CHINESE_PAIRS: Record<string, string> = {
  "「": "」",
  "『": "』",
  "（": "）",
  "【": "】",
  "《": "》",
  "〈": "〉",
  "“": "”",
  "‘": "’",
};

/**
 * 中文标点自动配对（保留的公开 API）。实际配对逻辑在 autoPairInputHandler。
 */
export function handleChinesePair(view: EditorView, char: string): boolean {
  const close = CHINESE_PAIRS[char];
  if (!close) return false;

  const { selection } = view.state;
  const { main } = selection;

  if (!main.empty) {
    view.dispatch({
      changes: [
        { from: main.from, insert: char },
        { from: main.to, insert: close },
      ],
      selection: { anchor: main.to + 1 },
      scrollIntoView: true,
    });
    return true;
  }

  const insert = char + close;
  view.dispatch({
    changes: { from: main.head, insert },
    selection: { anchor: main.head + 1 },
    scrollIntoView: true,
  });
  return true;
}

const PAIR_CHARS: Record<string, string> = {
  "`": "`",
  $: "$",
  "「": "」",
  "『": "』",
  "（": "）",
  "【": "】",
  "《": "》",
  "〈": "〉",
  "“": "”",
  "‘": "’",
};

/**
 * 可自动配对的收尾字符。用于 type-over：用户键入的收尾字符若与
 * 下一个字符相同（来自之前的自动配对），跳过插入、光标越过它。
 */
const CLOSING_CHARS = new Set<string>(Object.values(PAIR_CHARS));
CLOSING_CHARS.add("]"); // 来自 '[' 配对

/**
 * 自动配对的 inputHandler，在 CM6 插入前拦截输入。
 * 返回 true 表示已消费（配对已应用），false 交回默认行为。
 *
 * - `*` 只包裹选区；空选区不配对，连续键入 `**加粗**` 保持原文（#1012）。
 * - `[` 配对为 `]`；前一个字符是 `!` 时配对为 `](url)`（图片链接）。
 * - 其余 PAIR_CHARS 插入空对，光标居中。
 * - 有选区时用配对包裹选区。
 * - IME 组合期原样放行。
 * - type-over：键入的收尾字符与下一字符相同时，光标越过而非插入。
 */
const autoPairInputHandler = EditorView.inputHandler.of(
  (view, from, to, text) => {
    if (isComposing(view)) return false;
    if (text.length !== 1) return false;

    if (CLOSING_CHARS.has(text)) {
      const nextChar = view.state.sliceDoc(from, from + 1);
      if (nextChar === text) {
        view.dispatch({
          selection: { anchor: from + 1 },
          scrollIntoView: true,
        });
        return true;
      }
    }

    // `*`：只包裹选区；空选区连续键入保持原文（#1012）
    if (text === "*") {
      const selected = view.state.sliceDoc(from, to);
      if (!selected) return false;
      view.dispatch({
        changes: [
          { from, insert: "**" },
          { from: to, insert: "**" },
        ],
        selection: { anchor: from + 2 + selected.length },
        scrollIntoView: true,
      });
      return true;
    }

    // `[`：配对为 `]`；前一个字符是 `!` 时配对为 `](url)`
    if (text === "[") {
      const before = view.state.sliceDoc(Math.max(0, from - 1), from);
      const isImage = before === "!";
      const close = isImage ? "](url)" : "]";
      const selected = view.state.sliceDoc(from, to);
      if (selected) {
        const open = isImage ? "![" : "[";
        view.dispatch({
          changes: [
            { from, insert: open },
            { from: to, insert: close },
          ],
          selection: { anchor: from + open.length + selected.length },
          scrollIntoView: true,
        });
      } else {
        view.dispatch({
          changes: { from, to, insert: text + close },
          selection: { anchor: from + 1 },
          scrollIntoView: true,
        });
      }
      return true;
    }

    const close = PAIR_CHARS[text];
    if (!close) return false;

    const selected = view.state.sliceDoc(from, to);
    if (selected) {
      view.dispatch({
        changes: [
          { from, insert: text },
          { from: to, insert: close },
        ],
        selection: { anchor: from + 1 + selected.length },
        scrollIntoView: true,
      });
    } else {
      view.dispatch({
        changes: { from, to, insert: text + close },
        selection: { anchor: from + 1 },
        scrollIntoView: true,
      });
    }
    return true;
  },
);

/**
 * 把 [from, head) 的逗号替换成 `/` 并在斜杠原位打开菜单。
 * 直接输入与 IME 组合提交共用这一条写入路径，保证「一次输入 = 一次撤销步」。
 */
function replaceCommaWithSlash(
  view: EditorView,
  from: number,
  head: number,
): boolean {
  view.dispatch({
    changes: { from, to: head, insert: "/" },
    selection: { anchor: from + 1 },
    scrollIntoView: true,
  });
  openSlashMenuAtSlash(view, from);
  return true;
}

/**
 * 词首逗号归一为斜杠并打开菜单（#768）：菜单已开或 protected range 内不转换。
 *
 * 不委托 slash.ts 的 `insertSlashChar`：它的组合守卫是模块级状态（#915），
 * 一次外来组合就能让本功能永久失效；逗号归一自己的守卫按视图判断即可。
 */
const commaSlashInputHandler = EditorView.inputHandler.of(
  (view, from, to, text) => {
    if (isComposing(view)) return false;
    if (text !== "," && text !== "，") return false;
    if (isSlashMenuOpen(view)) return false;
    // 词首口径与斜杠插入一致：行内之前为空或以空白结尾。紧跟在非空白字符后
    // 输入的逗号是正文标点，不能吞掉用户的字符。
    const line = view.state.doc.lineAt(from);
    const textBefore = line.text.slice(0, from - line.from);
    if (textBefore.length > 0 && !/\s$/.test(textBefore)) return false;
    if (inProtectedRegion(view.state, from)) return false;
    return replaceCommaWithSlash(view, from, to);
  },
);

/**
 * IME 组合提交逗号后的归一（#825）。
 *
 * 输入法在组合态内把 `,`/`，` 落进文档，`commaSlashInputHandler` 的 composing
 * 守卫按设计放行；compositionend 时若提交位置是词首、不在受保护区且菜单未开，
 * 就把该字符替换成 `/` 并在斜杠原位打开菜单——与直接输入 `/` 等价。
 */
function commitCommaSlash(view: EditorView, data: string): boolean {
  if (data !== "," && data !== "，") return false;
  if (isSlashMenuOpen(view)) return false;
  const head = view.state.selection.main.head;
  if (head < data.length) return false;
  const from = head - data.length;
  // 组合提交可能被归一成半角，也可能落在只接受半角的位置；只替换确实是逗号的字符。
  const committed = view.state.sliceDoc(from, head);
  if (committed !== "," && committed !== "，") return false;
  const line = view.state.doc.lineAt(head);
  const textBefore = line.text.slice(0, from - line.from);
  if (textBefore.length > 0 && !/\s$/.test(textBefore)) return false;
  if (inProtectedRegion(view.state, from)) return false;
  return replaceCommaWithSlash(view, from, head);
}

// --- keymap 扩展 -------------------------------------------------------------

const markdownShortcutKeymap = keymap.of([
  {
    key: " ",
    run: (view) => handleMarkdownShortcut(view),
  },
]);

const smartEnterKeymap = keymap.of([
  {
    key: "Enter",
    run: (view) => smartEnter(view),
  },
]);

const smartBackspaceKeymap = keymap.of([
  {
    key: "Backspace",
    run: (view) => smartBackspace(view),
  },
]);

/**
 * Tab：列表项缩进一级。步长固定 2 空格（#2834 对账 #7：原实现按 markerLen
 * 插空格，任务行一次插 6 格与 CSS 每级 1.5em 量级失配；2 空格/级与
 * CommonMark 嵌套解析、预览态口径一致）。层级不限制；非列表行返回 false。
 */
const LIST_INDENT_STEP = 2;

/** 选区覆盖的所有行号（选区终点落在下一行行首时不算下一行）。 */
function selectedLineNumbers(state: EditorState): number[] {
  const nums = new Set<number>();
  for (const range of state.selection.ranges) {
    const fromLine = state.doc.lineAt(range.from).number;
    const endPos = range.to > range.from ? range.to - 1 : range.to;
    const toLine = state.doc.lineAt(endPos).number;
    for (let n = fromLine; n <= toLine; n += 1) nums.add(n);
  }
  return [...nums].sort((a, b) => a - b);
}

export function indentList(view: EditorView): boolean {
  const { state } = view;
  const lines = selectedLineNumbers(state);
  const changes: { from: number; insert: string }[] = [];
  for (const n of lines) {
    const line = state.doc.line(n);
    const info = classifyListLine(line.text);
    if (info.kind === "plain" || info.markerLen === 0) continue;
    changes.push({
      from: line.from + info.prefixLen + info.indentLen,
      insert: " ".repeat(LIST_INDENT_STEP),
    });
  }
  if (changes.length === 0) return false;

  const singleCollapsed =
    state.selection.ranges.length === 1 && state.selection.main.empty;
  const main = state.selection.main;
  const line = state.doc.lineAt(main.head);
  const info = classifyListLine(line.text);
  // 单光标保持 #2834b 口径：Tab 后光标落在勾选框之后的正文首（空任务行即
  // 正文启动位）；多行选区保留选区映射，不能把选区塌成单光标。
  const markerEnd =
    line.from +
    info.prefixLen +
    info.indentLen +
    LIST_INDENT_STEP +
    info.markerLen;

  view.dispatch(
    structureTransaction({
      changes,
      ...(singleCollapsed ? { selection: { anchor: markerEnd } } : {}),
      scrollIntoView: true,
    }),
  );
  syncDomSelection(view);
  return true;
}

/**
 * Shift+Tab：列表项减少一层，移除宽度 = 一个缩进步（不超过已有缩进，且按
 * 缩进步长向下取整避免残留奇数空格）。顶层列表项消费掉按键（不再下探默认
 * indentLess，避免误伤）；非列表行返回 false。
 *
 * 选区覆盖多行时逐行退层（每行按自己的原缩进算移除量），并保留选区映射；
 * 单光标在正文中则随删除左移，在缩进/标记内部落到退层后的正文首。
 */
export function outdentList(view: EditorView): boolean {
  const { state } = view;
  const lines = selectedLineNumbers(state);
  const changes: { from: number; to: number; insert: string }[] = [];
  let hasListLine = false;
  for (const n of lines) {
    const line = state.doc.line(n);
    const info = classifyListLine(line.text);
    if (info.kind === "plain" || info.markerLen === 0) continue;
    hasListLine = true;
    const remove = listOutdentWidth(state, line, info);
    if (remove <= 0) continue;
    changes.push({
      from: line.from + info.prefixLen,
      to: line.from + info.prefixLen + remove,
      insert: "",
    });
  }
  if (!hasListLine) return false;
  if (changes.length === 0) return true;

  const singleCollapsed =
    state.selection.ranges.length === 1 && state.selection.main.empty;
  let selection: { anchor: number } | undefined;
  if (singleCollapsed) {
    const main = state.selection.main;
    const line = state.doc.lineAt(main.head);
    const info = classifyListLine(line.text);
    const remove = listOutdentWidth(state, line, info);
    const from = line.from + info.prefixLen;
    const nextIndent = Math.max(0, info.indentLen - remove);
    const contentStart = from + nextIndent + info.markerLen;
    const shifted = main.head - remove;
    const anchor = Math.max(
      contentStart,
      shifted <= from ? contentStart : shifted,
    );
    selection = { anchor };
  }

  view.dispatch(
    structureTransaction({
      changes,
      ...(selection ? { selection } : {}),
      scrollIntoView: true,
    }),
  );
  syncDomSelection(view);
  return true;
}

const headingTabKeymap = keymap.of([
  {
    key: "Tab",
    run: (view) => demoteHeading(view) || indentList(view),
  },
  {
    key: "Shift-Tab",
    run: (view) => promoteHeading(view) || outdentList(view),
  },
]);

// --- 全角标点归一 ------------------------------------------------------------

/** 中文输入法下最常打错的全角逗号（斜杠/顿号实测不做归一）。 */
const FULLWIDTH_TO_ASCII: Readonly<Record<string, string>> = {
  "，": ",",
};

/** 代码、行内代码、链接地址里的全角标点是有意为之，不能改。 */
function inProtectedRegion(state: EditorState, pos: number): boolean {
  let node = syntaxTree(state).resolveInner(pos, -1);
  while (node) {
    switch (node.name) {
      case "InlineCode":
      case "CodeText":
      case "FencedCode":
      case "CodeBlock":
      case "URL":
      case "Link":
        return true;
      default:
        break;
    }
    if (!node.parent) break;
    node = node.parent;
  }
  return false;
}

export function fullwidthPunctuation(): Extension[] {
  return [
    EditorState.transactionFilter.of((tr) => {
      if (!tr.docChanged) return tr;
      // 只处理用户输入：打开文件、格式化等程序化变更不动。
      if (!tr.isUserEvent("input.type")) return tr;
      const replacements: { from: number; to: number; insert: string }[] = [];
      tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
        if (toA - fromA > 0) return; // 纯插入才处理
        const text = inserted.toString();
        if (!text.includes("，")) return;
        if (inProtectedRegion(tr.startState, fromA)) return;
        // 逐字符 1:1 替换，长度不变，选择区间与原 spec 仍然成立。
        const converted = Array.from(
          text,
          (ch) => FULLWIDTH_TO_ASCII[ch] ?? ch,
        ).join("");
        replacements.push({ from: fromA, to: toA, insert: converted });
      });
      if (replacements.length === 0) return tr;
      return tr.startState.update({
        changes: tr.startState.changes(replacements),
        selection: tr.selection,
        userEvent: "input.type",
        scrollIntoView: tr.scrollIntoView,
      });
    }),
  ];
}

/**
 * 通过 DOM 事件追踪 IME 组合状态的 ViewPlugin，写入按视图的 `composingViews`，
 * 供输入处理器在组合期跳过。
 *
 * 只认目标就是本视图 contentDOM 的组合：原生控件（表格单元格 / 标注标题）
 * 的 compositionstart 冒泡到 contentDOM 时不能污染正文编辑器的状态。
 */
const compositionGuardPlugin = ViewPlugin.define(() => ({}), {
  eventHandlers: {
    compositionstart(event: Event, view: EditorView) {
      if (event.target === view.contentDOM) composingViews.add(view);
    },
    compositionend(event: Event, view: EditorView) {
      composingViews.delete(view);
      // 外来控件的提交不是本编辑器的输入，不能拿它去归一正文里的逗号。
      if (event.target !== view.contentDOM) return;
      commitCommaSlash(view, (event as CompositionEvent).data ?? "");
    },
  },
});

/**
 * 列表项左侧缩进空白的点击落点：`.cm-line.cm-list` 用 padding 画层级缩进，
 * 而任务复选框 / 项目标记通过负外边距贴到内容左侧。点在复选框左边的空白
 * （第二级及更深任务尤其明显）时 CM6 `posAtCoords` 会把光标落到列 0——即
 * `- [ ]` 标记之前；此时输入文字会变成 `text    - [ ] 原正文`，任务格式立即
 * 损坏（用户反馈 2026-12-19）。
 *
 * 缩进空白只是视觉缩进，落点应是该列表项的正文起点（标记之后）。点击复选框
 * 本身由 TaskCheckboxWidget 自己的 mousedown 接管并 stopPropagation，不会
 * 进入这里；只接管落在 `.cm-line` 空白 padding 上的点击。
 */
const listIndentClickGuard = EditorView.domEventHandlers({
  mousedown(event, view) {
    if (event.button !== 0 || event.shiftKey || event.defaultPrevented)
      return false;
    const target = event.target as HTMLElement | null;
    const lineEl = target?.closest?.(".cm-line") as HTMLElement | null;
    if (!lineEl || lineEl !== target) return false;
    if (!lineEl.classList.contains("cm-list")) return false;
    const rect = lineEl.getBoundingClientRect();
    const style = getComputedStyle(lineEl);
    const padStart =
      parseFloat(style.paddingInlineStart || style.paddingLeft) || 0;
    if (padStart <= 0 || event.clientX >= rect.left + padStart) return false;
    const pos = view.posAtCoords({
      x: Math.max(rect.left + padStart, event.clientX),
      y: event.clientY,
    });
    if (pos === null) return false;
    const line = view.state.doc.lineAt(pos);
    const info = classifyListLine(line.text);
    if (info.kind === "plain" || info.markerLen === 0) return false;
    const contentPos =
      line.from + info.prefixLen + info.indentLen + info.markerLen;
    event.preventDefault();
    view.dispatch({
      selection: { anchor: contentPos },
      scrollIntoView: true,
      userEvent: "select.pointer",
    });
    view.focus();
    return true;
  },
});

/** 组合式智能输入扩展，启用全部智能输入行为。 */
export function smartInput(): Extension {
  // Prec.highest：markdown() 自带 `Prec.high(keymap.of(markdownKeymap))`，
  // 同优先级下它排在前面会先吃掉 Enter，智能输入的列表退出/续写永远不生效。
  // 斜杠菜单打开时两个 handler 都让位（见 isSlashMenuOpen 守卫）。
  return [
    Prec.highest(markdownShortcutKeymap),
    Prec.highest(smartEnterKeymap),
    Prec.highest(smartBackspaceKeymap),
    autoPairInputHandler,
    commaSlashInputHandler,
    ...fullwidthPunctuation(),
    Prec.high(headingTabKeymap),
    compositionGuardPlugin,
    orderedNumberSync(),
    listIndentClickGuard,
  ];
}
