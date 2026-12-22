/* 选区轮盘工具条（selection-roulette，批准设计见
 * docs/design/approved/selection-roulette/README.md）。
 *
 * 以鼠标落点为圆心，根环 8 扇区；二层/三层只在父扇区方向就近展开；
 * 颜色为文字色 / 背景色双圈。旧的横向工具条在 MD 编辑态不再渲染。
 */

import type { Text } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { undo, redo } from "@codemirror/commands";
import {
  alignBlock,
  blockAt,
  expandRangeToSpans,
  resolveSelectionMarks,
  spanColorClass,
  spanPairs,
  stripInlineMarks,
  toggleRangeSpan,
  toggleWrap,
  wrappedMarkRange,
} from "./toolbar-shared";
import { findCalloutBlocks } from "../decorations/callout";
import {
  currentConvertTarget,
  dispatchLineConvert,
  type BlockConvertTarget,
} from "./block-convert";
import { blockAlignmentOf } from "./block-alignment";
import { calloutKeyOf } from "./block-actions";
import { useAiEntryStore } from "../../hooks/useAiEntry";
import { saveAppConfig } from "../../hooks/useConfig";
import { isMacPlatform } from "../key-chord";
import { useEditorStore } from "../../stores/editorStore";
import { useStore } from "../../stores/index";
import type { EditorMode, FileKind } from "../../types";
import { CALLOUT_ANNOTATION_TYPES } from "../callout-types";
import { getCalloutAttrs } from "../callout-attrs";
import {
  applyCalloutColorToBlock,
  buildCalloutColorPanel,
  buildHighlightColorPanel,
  randomCalloutColors,
  randomHighlightColors,
  resetCalloutColors,
  type CalloutColorKey,
} from "./callout-color-panel";
import { renderIcon } from "../icons";
import { menuShortcut } from "../../lib/menu-shortcuts";
import { frontmatterEndOf } from "../../lib/frontmatter";
import {
  createRoulette,
  type RouletteActions,
  type RouletteForm,
  type RouletteHandle,
  type RouletteItem,
} from "./roulette-view";
import {
  createCapsuleToolbar,
  type CapsuleItem,
  type CapsuleConvert,
} from "./capsule-toolbar";
import type { IconName } from "../../ui/icons";
import { getCapsuleItems } from "../../lib/dataSurfaces/store";
import { DPB_EMBED_CLASS } from "../decorations/docPropertyEmbed";
import { getCellSelection } from "../decorations/cell-selection";
import { PANEL_CONTROL_SELECTOR } from "../../components/Content/docPropertyControls";
import { BACKGROUND_COLORS, FONT_COLORS, mapHueToType } from "./color-palette";
import {
  ROULETTE_BOX,
  ROULETTE_HOTKEY_DEFAULT,
  ROOT_SECTORS,
  type SectorId,
} from "./roulette";
import { executeCommand, registerCommand } from "./commands";
import { executeCommand as executeRegistryCommand } from "../../lib/commands/registry";
import {
  evaluateContexts,
  type QuickContextSnapshot,
} from "../../lib/quickOpen";
import { openAgentSkillTurn } from "../../lib/agent/skillTurn";
import { usePluginSelectionStore } from "../../stores/pluginSelection";

const SHOW_DELAY_MS = 90;

/** 撤销 / 重做事务（含仅恢复选区的 select.undo / select.redo）不复用选区工具条。 */
function isHistoryUpdate(u: ViewUpdate): boolean {
  return u.transactions.some(
    (tr) =>
      tr.isUserEvent("undo") ||
      tr.isUserEvent("redo") ||
      tr.isUserEvent("select.undo") ||
      tr.isUserEvent("select.redo"),
  );
}

/** 转换按钮动态图标（#3）：当前块型 → 图标名，与块手柄「转为」同源。 */
const CONVERT_ICON_BY_TARGET: Record<BlockConvertTarget, IconName> = {
  paragraph: "text",
  h1: "h1",
  h2: "h2",
  h3: "h3",
  h4: "h4",
  h5: "h5",
  h6: "h6",
  ordered: "ordered",
  bullet: "bullet",
  todo: "todo",
  code: "blockcode",
  quote: "quote",
  callout: "callout",
  table: "table",
  divider: "divider",
};

interface ParsedHotkey {
  mod: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

function parseHotkey(chord: string): ParsedHotkey | null {
  const tokens = chord
    .split("+")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) return null;
  let mod = false;
  let ctrl = false;
  let alt = false;
  let shift = false;
  let key = "";
  for (const token of tokens) {
    if (token === "mod" || token === "meta" || token === "cmd") mod = true;
    else if (token === "ctrl" || token === "control") ctrl = true;
    else if (token === "alt" || token === "option") alt = true;
    else if (token === "shift") shift = true;
    else if (token === "space") key = " ";
    else if (token.length === 1) key = token;
    else return null;
  }
  return key ? { mod, ctrl, alt, shift, key } : null;
}

function matchesHotkey(e: KeyboardEvent, chord: string): boolean {
  const parsed = parseHotkey(chord);
  if (!parsed) return false;
  const mod = isMacPlatform() ? e.metaKey : e.ctrlKey;
  // 某些平台 / 输入法下 `key` 可能为空或与 chord 字面不符，用 `code` 兜底，
  // 否则默认轮盘快捷键（Mod+Shift+Space）在真机不触发（#2728）。
  const keyMatch =
    e.key.toLowerCase() === parsed.key ||
    (parsed.key === " " && (e.code === "Space" || e.keyCode === 32)) ||
    (parsed.key.length === 1 && e.code === `Key${parsed.key.toUpperCase()}`);
  return (
    mod === parsed.mod &&
    e.ctrlKey === parsed.ctrl &&
    e.altKey === parsed.alt &&
    e.shiftKey === parsed.shift &&
    keyMatch
  );
}

type CalloutKind = string;

const CALLOUT_ICONS: Record<string, RouletteItem["icon"]> = {
  note: "callout",
  info: "info",
  abstract: "abstract",
  todo: "todo",
  tip: "bulb",
  success: "success",
  question: "question",
  warning: "warning",
  failure: "failure",
  danger: "danger",
  bug: "bug",
  example: "example",
  quote: "quote",
};

const CALLOUTS: ReadonlyArray<{
  kind: CalloutKind;
  label: string;
  icon: RouletteItem["icon"];
}> = CALLOUT_ANNOTATION_TYPES.map((type) => ({
  kind: type.key,
  label: type.label,
  icon: CALLOUT_ICONS[type.key] ?? "callout",
}));

function selectionText(view: EditorView): string {
  const { from, to } = view.state.selection.main;
  return view.state.doc.sliceString(from, to);
}

function blockTextOf(
  view: EditorView,
): { from: number; to: number; text: string } | null {
  const block = blockAt(view, view.state.selection.main.from);
  if (!block) return null;
  return {
    from: block.from,
    to: block.to,
    text: view.state.doc.sliceString(block.from, block.to),
  };
}

function replaceBlock(view: EditorView, text: string): void {
  const block = blockTextOf(view);
  if (!block || block.text === text) return;
  view.dispatch({ changes: { from: block.from, to: block.to, insert: text } });
}

function convertItem(
  view: EditorView,
  id: string,
  label: string,
  icon: RouletteItem["icon"],
  target: BlockConvertTarget,
  calloutKind?: CalloutKind,
): RouletteItem {
  return {
    id,
    label,
    icon,
    run: () => {
      const pos = view.state.selection.main.from;
      const line = view.state.doc.lineAt(pos);
      const block = blockTextOf(view);
      const attrs = block ? getCalloutAttrs(block.text) : {};
      const bgName = attrs.bg ?? attrs.border ?? "";
      const bgHex = bgName
        ? BACKGROUND_COLORS.find(
            (color) => color.className === `mdb-bg-${bgName}`,
          )?.swatch
        : undefined;
      const tone =
        calloutKind === "highlight"
          ? "yellow"
          : (CALLOUT_ANNOTATION_TYPES.find((type) => type.key === calloutKind)
              ?.tone ?? "");
      const mapped = bgHex ? mapHueToType(bgHex, tone) : "";
      dispatchLineConvert(
        view,
        { from: line.from, to: line.to },
        target as BlockConvertTarget,
        {
          calloutKind,
          scrollIntoView: false,
          keepFill: mapped,
        },
      );
    },
  };
}

/** 把转换轮盘子树摊平成胶囊二级菜单项：叶子（带 run）全收，分组只取其 children，按 id 去重。 */
function flattenConvertItems(items: RouletteItem[]): CapsuleConvert["items"] {
  const out: CapsuleConvert["items"] = [];
  const seen = new Set<string>();
  const walk = (list: RouletteItem[]) => {
    for (const entry of list) {
      if (entry.children && entry.children.length > 0) {
        walk(entry.children);
        continue;
      }
      if (!entry.run) continue;
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      out.push({
        id: entry.id,
        label: entry.label,
        icon: entry.icon,
        run: () => entry.run!(),
      });
    }
  };
  walk(items);
  return out;
}

function setColumns(view: EditorView, n: number): void {
  const block = blockTextOf(view);
  if (!block) return;
  const unwrapped = block.text
    .replace(/^::: \{\.col-\d\}\n?/, "")
    .replace(/\n?:::$/, "");
  replaceBlock(view, `::: {.col-${n}}\n${unwrapped}\n:::`);
}

function adjustIndent(view: EditorView, delta: number): void {
  const block = blockTextOf(view);
  if (!block) return;
  const match = /^::: \{\.indent-(\d)\}\n([\s\S]*?)\n:::$/.exec(block.text);
  const current = match ? Number(match[1]) : 0;
  const body = match ? match[2] : block.text;
  const next = Math.min(4, Math.max(0, current + delta));
  replaceBlock(view, next === 0 ? body : `::: {.indent-${next}}\n${body}\n:::`);
}

/** 清除格式：剥掉行内标记与颜色 span，保留链接。 */
function clearFormatting(view: EditorView): void {
  const sel = view.state.selection.main;
  if (sel.from === sel.to) return;
  const { from, to } = expandRangeToSpans(
    view.state.doc.toString(),
    sel.from,
    sel.to,
  );
  const text = view.state.sliceDoc(from, to);
  const stripped = stripInlineMarks(text);
  if (stripped === text) return;
  view.dispatch({ changes: { from, to, insert: stripped } });
}

function colorAction(
  view: EditorView,
  kind: "font" | "background",
  className: string,
): void {
  const prefix = kind === "font" ? "mdb-color" : "mdb-bg";
  if (!className) {
    const sel = view.state.selection.main;
    if (sel.from === sel.to) return;
    const doc = view.state.doc.toString();
    const { from, to } = expandRangeToSpans(doc, sel.from, sel.to);
    const targets = spanPairs(doc).filter(
      (pair) =>
        pair.family === prefix && pair.openFrom >= from && pair.closeTo <= to,
    );
    if (targets.length === 0) return;
    view.dispatch({
      changes: targets.flatMap((pair) => [
        { from: pair.openFrom, to: pair.contentFrom },
        { from: pair.closeFrom, to: pair.closeTo },
      ]),
    });
    return;
  }
  toggleRangeSpan(view, className, prefix);
}

interface Marks {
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

/** 格式刷状态（#2728）。 */
export interface PainterState {
  active: boolean;
  /** 锁定态：双击进入，连续刷不退出。 */
  locked: boolean;
  count: number;
  marks: Marks | null;
}

const painterState: PainterState = {
  active: false,
  locked: false,
  count: 0,
  marks: null,
};

/**
 * 格式刷状态迁移（#2728）。纯函数，供 UI 入口与单测共用。
 *
 * - `arm`（单击）：未激活 → 取格式待刷；已激活 → 退出（Word 语义：再点一次退出）。
 * - `lock`（双击）：未激活或非锁定 → 取格式并锁定；已锁定 → 退出。
 * - `release`（Esc）：无条件退出。
 *
 * `takeMarks` 由调用方在「进入待刷 / 锁定」时执行，本函数只管状态位。
 */
export function painterTransition(
  state: PainterState,
  action: "arm" | "lock" | "release",
): PainterState {
  if (action === "release") {
    return { active: false, locked: false, count: 0, marks: null };
  }
  if (action === "arm") {
    if (state.active)
      return { active: false, locked: false, count: 0, marks: null };
    return { ...state, active: true, locked: false, count: 0 };
  }
  if (state.active && state.locked) {
    return { active: false, locked: false, count: 0, marks: null };
  }
  return { ...state, active: true, locked: true, count: 0 };
}

interface CalloutBarHandle {
  element: HTMLDivElement;
  anchor: HTMLElement;
  destroy: () => void;
}

/** 卡片内已自有行为的控件（emoji / 标题栏 / 编辑区 / 添加手柄）不触发浮条。 */
function isCalloutControl(target: HTMLElement | null): boolean {
  return (
    !!target &&
    !!target.closest(
      ".cm-callout-icon, .cm-callout-header, .cm-callout-editor, .cm-callout-add-handle, input, textarea",
    )
  );
}

function createCalloutBar(
  view: EditorView,
  block: { from: number; to: number },
  anchor: HTMLElement,
  mark = false,
): CalloutBarHandle {
  const element = document.createElement("div");
  element.className = "cm-callout-bar";
  element.dataset.testid = "callout-color-bar";
  element.setAttribute("role", "toolbar");
  element.setAttribute("aria-label", mark ? "纯高亮工具条" : "高亮块工具条");

  let popup: HTMLElement | null = null;
  let openedAt = 0;
  let hoverOpenTimer = 0;
  let closeTimer = 0;
  const clearHoverOpen = (): void => {
    window.clearTimeout(hoverOpenTimer);
    hoverOpenTimer = 0;
  };
  const clearClose = (): void => {
    window.clearTimeout(closeTimer);
    closeTimer = 0;
  };
  const scheduleClose = (): void => {
    clearClose();
    closeTimer = window.setTimeout(() => {
      closeTimer = 0;
      closePopup();
    }, 120);
  };
  const onPopupOutsideDown = (e: PointerEvent): void => {
    if (!popup) return;
    const t = e.target;
    if (t instanceof Node && (popup.contains(t) || colorButton.contains(t)))
      return;
    closePopup();
  };
  const onPopupKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape") closePopup();
  };
  const closePopup = (): void => {
    clearHoverOpen();
    clearClose();
    popup?.remove();
    popup = null;
    colorButton.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", onPopupOutsideDown, true);
    document.removeEventListener("keydown", onPopupKey, true);
    window.removeEventListener("resize", onPopupResize);
  };
  const onPopupResize = (): void => closePopup();

  const colorButton = document.createElement("button");
  colorButton.type = "button";
  colorButton.className = "cm-callout-bar-btn";
  colorButton.dataset.testid = "callout-color-entry";
  colorButton.title = "颜色";
  colorButton.setAttribute("aria-label", "颜色");
  colorButton.appendChild(renderIcon("PaletteOutlined"));
  const colorKbd = document.createElement("span");
  colorKbd.className = "cm-menu-kbd";
  colorKbd.textContent = menuShortcut("callout-color");
  colorButton.appendChild(colorKbd);
  element.append(colorButton);

  const openColorPopup = (): void => {
    closePopup();
    const wrap = document.createElement("div");
    wrap.className = mark
      ? "cm-callout-color-pop cm-callout-color-pop-mark"
      : "cm-callout-color-pop";
    wrap.dataset.testid = "callout-color-panel";
    const active = getCalloutAttrs(
      view.state.doc.sliceString(block.from, block.to),
    );
    const onPick = (key: CalloutColorKey, className: string): void => {
      applyCalloutColorToBlock(view, block.from, block.to, key, className);
    };
    const onReset = (): void => {
      resetCalloutColors(view, block.from);
    };
    wrap.appendChild(
      mark
        ? buildHighlightColorPanel({
            active,
            onPick,
            onReset,
            getActive: () =>
              getCalloutAttrs(view.state.doc.sliceString(block.from, block.to)),
            onRandom: () => {
              randomHighlightColors(view, block.from, block.to);
            },
          })
        : buildCalloutColorPanel({
            active,
            onPick,
            onReset,
            onRandom: () => randomCalloutColors(view, block.from, block.to),
          }),
    );
    wrap.classList.add("cm-callout-color-pop-floating");
    document.body.appendChild(wrap);
    const btnRect = colorButton.getBoundingClientRect();
    const width = wrap.offsetWidth || 232;
    // 以按钮水平中心为面板中心（#2384），再按视口夹取（与 callout 工具条同惯例）。
    const preferredLeft = btnRect.left + btnRect.width / 2 - width / 2;
    wrap.style.left = `${Math.max(
      8,
      Math.min(preferredLeft, window.innerWidth - width - 8),
    )}px`;
    wrap.style.top = `${btnRect.bottom + 6}px`;
    wrap.setAttribute("role", "menu");
    wrap.setAttribute("aria-label", "颜色");
    wrap.addEventListener("pointerenter", clearClose);
    wrap.addEventListener("pointerleave", (e) => {
      const to = e.relatedTarget;
      if (to instanceof Node && wrap.contains(to)) return;
      if (to instanceof Node && colorButton.contains(to)) return;
      scheduleClose();
    });
    popup = wrap;
    openedAt = Date.now();
    colorButton.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", onPopupOutsideDown, true);
    document.addEventListener("keydown", onPopupKey, true);
    window.addEventListener("resize", onPopupResize);
  };

  colorButton.setAttribute("aria-haspopup", "menu");
  colorButton.setAttribute("aria-expanded", "false");
  colorButton.addEventListener("mousedown", (event) => {
    // 保持正文焦点：点击工具条不应让卡片内编辑器 blur 触发 flush 重建，
    // 否则这次 click 会落在被销毁的按钮上（#1437）。
    event.preventDefault();
    event.stopPropagation();
  });
  colorButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    clearHoverOpen();
    if (!popup) {
      openColorPopup();
      return;
    }
    if (Date.now() - openedAt < 300) return;
    closePopup();
  });
  colorButton.addEventListener("pointerenter", () => {
    if (popup) {
      clearClose();
      return;
    }
    clearHoverOpen();
    hoverOpenTimer = window.setTimeout(() => {
      hoverOpenTimer = 0;
      if (!popup) openColorPopup();
    }, 90);
  });
  colorButton.addEventListener("pointerleave", (e) => {
    const to = e.relatedTarget;
    if (to instanceof Node && colorButton.contains(to)) return;
    clearHoverOpen();
    if (!popup) return;
    if (to instanceof Node && popup.contains(to)) return;
    scheduleClose();
  });

  const destroy = (): void => {
    closePopup();
    document.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("scroll", onScroll, true);
    element.remove();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    destroy();
  };
  const onScroll = (event: Event): void => {
    // 面板自身滚动（类型列表较长）不算离开；只有编辑器自身滚动才收浮条。
    // 点击按钮时浏览器可能把 fixed 浮条滚进视口，document 滚动不能误杀浮条。
    if (event.target instanceof Node && element.contains(event.target)) return;
    if (event.target !== view.scrollDOM) return;
    destroy();
  };
  document.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("scroll", onScroll, true);

  return { element, anchor, destroy };
}

/** 选区下划线当前态（面板选中态用）。 */
export interface UnderlineCurrentState {
  style?: string;
  color?: string;
}

/**
 * 扫选区覆盖到的第一个 `<u>`，读其线型 / 线色（面板选中态用，#2727）。
 * 裸 `<u>` 与无 `<u>` 的选区都回落 `solid`（打开面板默认选中「实线」）。
 */
export function scanUnderlineCurrent(
  text: string,
  selFrom: number,
  selTo: number,
): UnderlineCurrentState {
  const scan = /<u([^>]*)>([\s\S]*?)<\/u>/g;
  let m: RegExpExecArray | null;
  while ((m = scan.exec(text)) !== null) {
    const from = m.index;
    const to = from + m[0].length;
    if (from < selTo && to > selFrom) {
      const attrs = m[1];
      return {
        style: /text-decoration-style:\s*([\w-]+)/.exec(attrs)?.[1] ?? "solid",
        color: /text-decoration-color:\s*(#[0-9a-fA-F]{3,8})/.exec(attrs)?.[1],
      };
    }
  }
  return { style: "solid" };
}

interface UnderlineTagPair {
  from: number;
  to: number;
  openEnd: number;
  closeFrom: number;
  attrs: string;
}

/** 恢复默认命中的 `<u>` 标签对（#2835）：折叠光标扩到所在标签对；frontmatter 跳过（#2358）。 */
function scanUnderlinePairs(
  text: string,
  selFrom: number,
  selTo: number,
  folded: boolean,
): UnderlineTagPair[] {
  const fmEnd = frontmatterEndOf(text);
  if (selTo <= fmEnd) return [];
  const from = Math.max(selFrom, fmEnd);
  if (!folded && from >= selTo) return [];
  const scan = /<u([^>]*)>([\s\S]*?)<\/u>/g;
  const pairs: UnderlineTagPair[] = [];
  let m: RegExpExecArray | null;
  while ((m = scan.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (start < fmEnd) continue;
    const openEnd = start + m[1].length + 3;
    const closeFrom = end - 4;
    const hit = folded
      ? openEnd <= from && from <= closeFrom
      : start < selTo && end > from;
    if (hit) {
      pairs.push({ from: start, to: end, openEnd, closeFrom, attrs: m[1] });
    }
  }
  return pairs;
}

interface DocRange {
  from: number;
  to: number;
}

/** 位置所在段落（空行分隔）的边界（#2836）。 */
function paragraphBoundsAt(doc: Text, pos: number): DocRange {
  const line = doc.lineAt(Math.max(0, Math.min(pos, doc.length)));
  let start = line;
  while (start.number > 1) {
    const prev = doc.line(start.number - 1);
    if (prev.text.trim() === "") break;
    start = prev;
  }
  let end = line;
  while (end.number < doc.lines) {
    const next = doc.line(end.number + 1);
    if (next.text.trim() === "") break;
    end = next;
  }
  return { from: start.from, to: end.to };
}

const INLINE_SPAN_TOKEN_RE = /<span\b[^<>]*>|<\/span>/gi;

/**
 * 用 `open`/`close` 包住语义区间 `[from, to)`，同时把跨越区间边界的 `<span>`
 * 在边界处闭合 / 重开，避免生成 `…<span><u>…</span>…</u>` 这类交叉标签。
 *
 * 返回包装后的文本，以及原选区内容在包装文本里的起点（用于映射编辑器选区）。
 */
function wrapInlineSegment(
  text: string,
  from: number,
  to: number,
  open: string,
  close: string,
): { text: string; contentFrom: number; contentLength: number } | null {
  if (from >= to) return null;
  const segment = text.slice(from, to);
  const openBefore: string[] = [];
  const scan = (source: string, visit: (token: string) => void) => {
    INLINE_SPAN_TOKEN_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = INLINE_SPAN_TOKEN_RE.exec(source)) !== null) visit(m[0]);
  };
  scan(text.slice(0, from), (token) => {
    if (token.startsWith("</")) openBefore.pop();
    else openBefore.push(token);
  });
  type Entry = { tag: string; beforeIndex: number | null };
  const stack: Entry[] = openBefore.map((tag, beforeIndex) => ({
    tag,
    beforeIndex,
  }));
  const closedBefore = new Set<number>();
  scan(segment, (token) => {
    if (token.startsWith("</")) {
      const top = stack.pop();
      if (top && top.beforeIndex !== null) closedBefore.add(top.beforeIndex);
    } else {
      stack.push({ tag: token, beforeIndex: null });
    }
  });
  const closedBeforeList = [...closedBefore].sort((a, b) => b - a);
  const closedClosers = closedBeforeList.map(() => "</span>").join("");
  const reopenedOpeners = [...closedBeforeList]
    .sort((a, b) => a - b)
    .map((index) => openBefore[index])
    .join("");
  const leftoverOpeners = stack.filter((entry) => entry.beforeIndex === null);
  const leftoverClosers = leftoverOpeners
    .slice()
    .reverse()
    .map(() => "</span>")
    .join("");
  const leftoverTags = leftoverOpeners.map((entry) => entry.tag).join("");
  return {
    text: `${closedClosers}${open}${reopenedOpeners}${segment}${leftoverClosers}${close}${leftoverTags}`,
    contentFrom: closedClosers.length + open.length + reopenedOpeners.length,
    contentLength: segment.length,
  };
}

/** 两段文本的最小变更（局部 diff）；相同返回 null（#2836）。 */
function localizedChange(
  before: string,
  after: string,
): { from: number; to: number; insert: string } | null {
  if (before === after) return null;
  let prefix = 0;
  const maxPrefix = Math.min(before.length, after.length);
  while (prefix < maxPrefix && before[prefix] === after[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < maxPrefix - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  return {
    from: prefix,
    to: before.length - suffix,
    insert: after.slice(prefix, after.length - suffix),
  };
}

/**
 * 下划线线型/线色补丁（3.1 / #17 / #18）。
 *
 * - restore：一次按下即移除选区覆盖到的每个 `<u>`（整对删除），不再先回落黑线。
 *   折叠选区时先扩展到光标所在标签对再剥除（#2835）。
 * - style/color：选区内已有的 `<u>` 只改选区覆盖的文字，选区外的部分保留原
 *   下划线；选区跨过已有 `<u>` 边界时按边界拆成独立 `<u>`，避免整段被替换。
 *   未被 `<u>` 覆盖的选区段仍包上新的 `<u style=…>`。
 * - 未命中任何 `<u>` 且有样式 → 整段选区包一层。
 * 纯函数，返回新文档文本；无变化时原样返回。
 */
export function underlinePatchText(
  text: string,
  selFrom: number,
  selTo: number,
  patch: { style?: string; color?: string } | "restore",
): string {
  if (selFrom > selTo) return text;
  const folded = selFrom === selTo;
  // 折叠选区只有 restore 有意义（#2835）：扩展到所在标签对剥除；样式/线色仍需选区。
  if (folded && patch !== "restore") return text;
  const fmEnd = frontmatterEndOf(text);
  const from = Math.max(selFrom, fmEnd);
  if (selTo <= fmEnd || (!folded && from >= selTo)) return text;
  selFrom = from;
  const hits = scanUnderlinePairs(text, selFrom, selTo, folded);

  if (patch === "restore") {
    if (hits.length === 0) return text;
    // 按命中标签对直接拼接：只删除整对标签，保留标签内文字与标签外文本（#2835）。
    let out = "";
    let cursor = 0;
    for (const hit of hits) {
      out += text.slice(cursor, hit.from);
      out += text.slice(hit.openEnd, hit.closeFrom);
      cursor = hit.to;
    }
    return out + text.slice(cursor);
  }

  const styleParts: string[] = [];
  if (patch.style) styleParts.push(`text-decoration-style:${patch.style}`);
  if (patch.color) {
    styleParts.push(`text-decoration-color:${patch.color}`);
    // 自绘线型从 --u-color 取色（currentColor 不跟随 text-decoration-color，#2461）
    styleParts.push(`--u-color:${patch.color}`);
  }
  const open =
    styleParts.length > 0 ? `<u style="${styleParts.join(";")}">` : "<u>";

  if (hits.length === 0) {
    const wrapped = wrapInlineSegment(text, selFrom, selTo, open, "</u>");
    if (!wrapped) return text;
    return text.slice(0, selFrom) + wrapped.text + text.slice(selTo);
  }

  const buildOpen = (
    base: string,
    style: string | undefined,
    color: string | undefined,
  ) => {
    const existingStyle = /text-decoration-style:\s*([\w-]+)/.exec(base)?.[1];
    const existingColor = /text-decoration-color:\s*(#[0-9a-fA-F]{3,8})/.exec(
      base,
    )?.[1];
    const nextStyle = style !== undefined ? style : existingStyle;
    const nextColor = color !== undefined ? color || undefined : existingColor;
    const parts: string[] = [];
    if (nextStyle) parts.push(`text-decoration-style:${nextStyle}`);
    if (nextColor) {
      parts.push(`text-decoration-color:${nextColor}`);
      // 自绘线型从 --u-color 取色（currentColor 不跟随 text-decoration-color，#2461）
      parts.push(`--u-color:${nextColor}`);
    }
    return parts.length > 0 ? `<u style="${parts.join(";")}">` : "<u>";
  };

  const emitWrapped = (from: number, to: number, openTag: string): string => {
    if (from >= to) return "";
    const wrapped = wrapInlineSegment(text, from, to, openTag, "</u>");
    return wrapped ? wrapped.text : `${openTag}${text.slice(from, to)}</u>`;
  };

  // 选区未覆盖的空隙按选区边界决定是否包裹；选区外的文本逐字保留。
  const emitGap = (from: number, to: number): string => {
    if (from >= to) return "";
    let out = "";
    let cursor = from;
    if (cursor < selFrom) {
      const end = Math.min(to, selFrom);
      out += text.slice(cursor, end);
      cursor = end;
    }
    if (cursor < to && cursor < selTo) {
      const end = Math.min(to, selTo);
      if (end > cursor) {
        out += emitWrapped(cursor, end, open);
        cursor = end;
      }
    }
    if (cursor < to) out += text.slice(cursor, to);
    return out;
  };

  // 只重写真正的相交区域：选区前的 `<u>` 开头（若 selFrom 落在标签内部）
  // 保留下来，选区内再按原下划线 / 新样式拆分。
  const rebuildFrom = hits[0].from < selFrom ? hits[0].from : selFrom;
  const lastHit = hits[hits.length - 1]!;
  const rebuildTo = Math.max(selTo, lastHit.to);
  let out = text.slice(0, rebuildFrom);
  let cursor = rebuildFrom;

  for (const hit of hits) {
    if (hit.from > cursor) out += emitGap(cursor, hit.from);

    const innerFrom = hit.openEnd;
    const innerTo = hit.closeFrom;
    const ovFrom = Math.max(selFrom, innerFrom);
    const ovTo = Math.min(selTo, innerTo);
    const originalOpen = text.slice(hit.from, hit.openEnd);
    const mergedOpen = buildOpen(hit.attrs, patch.style, patch.color);
    const existingStyle = /text-decoration-style:\s*([\w-]+)/.exec(
      hit.attrs,
    )?.[1];
    const existingColor = /text-decoration-color:\s*(#[0-9a-fA-F]{3,8})/.exec(
      hit.attrs,
    )?.[1];
    const styleUnchanged =
      patch.style === undefined || patch.style === existingStyle;
    const colorUnchanged =
      patch.color === undefined || patch.color === existingColor;

    if (ovFrom >= ovTo || (styleUnchanged && colorUnchanged)) {
      // 选区只碰到标签字符，或重复刷同一线型/线色：原样保留整对标签，
      // 避免把已有下划线无意义地拆成多段（格式刷重复刷回归）。
      out += text.slice(hit.from, hit.to);
    } else if (ovFrom <= innerFrom && ovTo >= innerTo) {
      // 整段内容都在选区内：保持既有行为，整对改写为新样式。
      out += mergedOpen + text.slice(innerFrom, innerTo) + "</u>";
    } else {
      // 部分相交：前缀 / 后缀保留原下划线，中间选区按 patch 合并样式。
      if (ovFrom > innerFrom) {
        out += emitWrapped(innerFrom, ovFrom, originalOpen);
      }
      out += emitWrapped(ovFrom, ovTo, mergedOpen);
      if (ovTo < innerTo) {
        out += emitWrapped(ovTo, innerTo, originalOpen);
      }
    }
    cursor = hit.to;
  }
  if (cursor < rebuildTo) out += emitGap(cursor, rebuildTo);
  return out + text.slice(rebuildTo);
}

export function isLiveTextSurface(
  kind: FileKind | undefined | null,
  editorMode: EditorMode | undefined,
): boolean {
  if (!kind) return false;
  if (kind !== "markdown" && kind !== "html" && kind !== "text") return false;
  return editorMode === "edit" || editorMode === "source";
}

export function floatingToolbar(allowCapsule = false) {
  return ViewPlugin.define((view) => {
    let handle: RouletteHandle | null = null;
    let capsule: ReturnType<typeof createCapsuleToolbar> | null = null;
    let calloutBar: CalloutBarHandle | null = null;
    let showTimer = 0;
    let paintTimer = 0;
    let pointer: { x: number; y: number } | null = null;
    let pointerDown = false;
    let marks: Marks | null = null;
    let painterApplying = false;

    const activeTab = () => {
      const state = useStore.getState();
      const id = state.activeTabId;
      return id ? state.tabs[id] : null;
    };

    const viewIsFocused = (): boolean =>
      view.hasFocus || view.dom.contains(document.activeElement);

    /**
     * 指针 / 焦点在表格单元格语境：正文工具条不得出现——单元格 / 行 / 列选区
     * 自带表格胶囊（`createCapsuleToolbar`），两层同屏是回归。两种情形：
     *  1. 单元格编辑层（`.cm-table-cell-input`）存在且指针 / 焦点在其内；
     *  2. 视图级单元格选区存在（`getCellSelection`）——整行 / 整列经表头 / 行条 /
     *     列条选中时没有编辑层，旧守卫漏掉，正文胶囊会压在表格上方（#2459 同批）。
     * 单元格编辑层是 contenteditable，`view.dom.contains(activeElement)` 会为真，
     * 故必须显式排除。
     */
    const inCellEditor = (): boolean => {
      const editingCell =
        !!view.dom.querySelector(":scope .cm-table-cell-input") &&
        (view.dom.contains(document.activeElement) ||
          !!document.activeElement?.closest?.(".cm-table-cell-input"));
      return editingCell || getCellSelection(view) !== null;
    };

    const canShowCapsule = (): boolean => {
      const tab = activeTab();
      return isLiveTextSurface(tab?.fileKind, tab?.editorMode);
    };

    // 插件选区贡献（票 2.3）：装配时拉一次投影，停用/启用经 extensions-changed 刷新。
    const selectionLoad = usePluginSelectionStore.getState().load();
    // 胶囊 DOM 是装配时构建的静态节点：插件投影变化（停用/启用）后若胶囊正开着，
    // 按当前选区重建一次，避免旧动作残留。
    const unsubscribeSelection = usePluginSelectionStore.subscribe(() => {
      if (!capsule) return;
      const { from, to } = view.state.selection.main;
      if (from === to) return;
      const point = anchorPoint();
      if (!point) return;
      capsule.destroy();
      capsule = null;
      showCapsule(point);
    });

    const ensureFor = (v: EditorView, open: string, close: string) => {
      const text = selectionText(v);
      if (text.startsWith(open) && text.endsWith(close)) return;
      toggleWrap(v, open, close);
    };
    registerCommand("format-link", ({ view: v }) =>
      ensureFor(v, "[", "](url)"),
    );
    registerCommand("format-underline", ({ view: v }) =>
      toggleWrap(v, "<u>", "</u>"),
    );
    registerCommand("format-italic", ({ view: v }) => toggleWrap(v, "*", "*"));
    registerCommand("format-bold", ({ view: v }) => toggleWrap(v, "**", "**"));
    registerCommand("format-code", ({ view: v }) => toggleWrap(v, "`", "`"));
    registerCommand("format-strike", ({ view: v }) =>
      toggleWrap(v, "~~", "~~"),
    );

    const takeMarks = () => {
      const { from, to } = view.state.selection.main;
      marks = resolveSelectionMarks(view.state.doc.toString(), from, to);
      painterState.marks = marks;
    };

    const applyMarks = () => {
      if (painterApplying) return false;
      const m = marks ?? painterState.marks;
      if (!m) return false;
      painterApplying = true;
      try {
        const paintWrap = (open: string, close: string): boolean => {
          const sel = view.state.selection.main;
          if (sel.from === sel.to) return false;
          const doc = view.state.doc;
          const docText = doc.toString();
          const fmEnd = frontmatterEndOf(docText);
          const from = Math.max(sel.from, fmEnd);
          if (sel.to <= fmEnd || from >= sel.to) return false;
          const paraFrom = Math.max(fmEnd, paragraphBoundsAt(doc, from).from);
          const paraTo = Math.max(
            paraFrom,
            paragraphBoundsAt(doc, sel.to - 1).to,
          );
          let end = Math.min(sel.to, paraTo);
          while (end > from && docText.slice(end - 1, end) === "\n") {
            end -= 1;
          }
          if (from >= end) return false;
          const range = wrappedMarkRange(docText, from, end, open, close);
          const rangeFrom = Math.max(range.from, paraFrom);
          const rangeTo = Math.min(range.to, paraTo);
          if (rangeFrom >= rangeTo) return false;
          const text = docText.slice(rangeFrom, rangeTo);
          if (text.startsWith(range.open) && text.endsWith(range.close)) {
            return false;
          }
          view.dispatch({
            changes: [
              { from: rangeFrom, insert: range.open },
              { from: rangeTo, insert: range.close },
            ],
            selection: {
              anchor: rangeFrom + range.open.length,
              head: rangeTo + range.open.length,
            },
          });
          return true;
        };
        const paintColor = (prefix: string, className: string): boolean => {
          if (!className) return false;
          const sel = view.state.selection.main;
          if (sel.from === sel.to) return false;
          const doc = view.state.doc;
          const docText = doc.toString();
          const fmEnd = frontmatterEndOf(docText);
          const from = Math.max(sel.from, fmEnd);
          if (sel.to <= fmEnd || from >= sel.to) return false;
          const paraFrom = Math.max(fmEnd, paragraphBoundsAt(doc, from).from);
          const paraTo = Math.max(
            paraFrom,
            paragraphBoundsAt(doc, sel.to - 1).to,
          );
          const clampFrom = Math.max(from, paraFrom);
          const clampTo = Math.min(sel.to, paraTo);
          if (clampFrom >= clampTo) return false;
          const selected = docText.slice(clampFrom, clampTo);
          if (selected.includes(`class="${className}"`)) return false;
          const same = new RegExp(`^<span class="(${prefix}-[\\w-]+)">`).exec(
            selected,
          );
          if (same && selected.endsWith("</span>")) {
            if (same[1] === className) return false;
            const inner = selected.slice(same[0].length, -"</span>".length);
            const open = `<span class="${className}">`;
            view.dispatch({
              changes: {
                from: clampFrom,
                to: clampTo,
                insert: `${open}${inner}</span>`,
              },
              selection: {
                anchor: clampFrom + open.length,
                head: clampFrom + open.length + inner.length,
              },
            });
            return true;
          }
          const open = `<span class="${className}">`;
          const wrapped = wrapInlineSegment(
            docText,
            clampFrom,
            clampTo,
            open,
            "</span>",
          );
          if (!wrapped) return false;
          view.dispatch({
            changes: {
              from: clampFrom,
              to: clampTo,
              insert: wrapped.text,
            },
            selection: {
              anchor: clampFrom + wrapped.contentFrom,
              head: clampFrom + wrapped.contentFrom + wrapped.contentLength,
            },
          });
          return true;
        };
        const paintUnderline = (): boolean => {
          const sel = view.state.selection.main;
          if (sel.from === sel.to) return false;
          const doc = view.state.doc;
          const docText = doc.toString();
          const fmEnd = frontmatterEndOf(docText);
          const from = Math.max(sel.from, fmEnd);
          if (sel.to <= fmEnd || from >= sel.to) return false;
          const paraFrom = Math.max(fmEnd, paragraphBoundsAt(doc, from).from);
          const paraTo = Math.max(
            paraFrom,
            paragraphBoundsAt(doc, sel.to - 1).to,
          );
          let end = Math.min(sel.to, paraTo);
          while (end > from && docText.slice(end - 1, end) === "\n") {
            end -= 1;
          }
          if (from >= end) return false;
          const patch =
            m.underlineStyle || m.underlineColor
              ? {
                  style: m.underlineStyle || undefined,
                  color: m.underlineColor || undefined,
                }
              : {};
          const next = underlinePatchText(docText, from, end, patch);
          if (next === docText) return false;
          const change = localizedChange(docText, next);
          if (!change) return false;
          view.dispatch({
            changes: {
              from: change.from,
              to: change.to,
              insert: change.insert,
            },
          });
          return true;
        };
        let changed = false;
        if (m.bold) changed = paintWrap("**", "**") || changed;
        if (m.italic) changed = paintWrap("*", "*") || changed;
        if (m.underline) changed = paintUnderline() || changed;
        if (m.strike) changed = paintWrap("~~", "~~") || changed;
        if (m.code) changed = paintWrap("`", "`") || changed;
        if (m.color) changed = paintColor("mdb-color", m.color) || changed;
        if (m.bg) changed = paintColor("mdb-bg", m.bg) || changed;
        return changed;
      } finally {
        painterApplying = false;
      }
    };

    const actions: RouletteActions = {
      smart: [
        {
          id: "ai-rewrite",
          label: "改写",
          icon: "edit",
          run: () => {
            const ai = useAiEntryStore.getState();
            ai.setInput(`请改写以下内容：\n\n${selectionText(view)}`);
            ai.openOverlay();
          },
        },
        {
          id: "ai-translate",
          label: "翻译",
          icon: "globe",
          run: () => {
            const ai = useAiEntryStore.getState();
            ai.setInput(`请翻译以下内容：\n\n${selectionText(view)}`);
            ai.openOverlay();
          },
        },
        {
          id: "ai-polish",
          label: "润色",
          icon: "sparkle",
          run: () => {
            const ai = useAiEntryStore.getState();
            ai.setInput(`请润色以下内容：\n\n${selectionText(view)}`);
            ai.openOverlay();
          },
        },
      ],
      convert: () => {
        const block = blockTextOf(view);
        const isHeading = block ? /^#{1,6}\s/.test(block.text) : false;
        const items: RouletteItem[] = [];
        if (isHeading) {
          items.push(
            convertItem(view, "convert-paragraph", "正文", "text", "paragraph"),
          );
        }
        items.push(
          convertItem(view, "convert-code", "代码块", "blockcode", "code"),
        );
        items.push(
          convertItem(view, "convert-table", "表格", "table", "table"),
        );
        items.push({
          id: "convert-heading-group",
          label: "标题",
          icon: "h1",
          children: ([1, 2, 3, 4, 5, 6] as const).map((n) =>
            convertItem(
              view,
              `convert-h${n}`,
              [
                "一级标题",
                "二级标题",
                "三级标题",
                "四级标题",
                "五级标题",
                "六级标题",
              ][n - 1],
              `h${n}` as RouletteItem["icon"],
              `h${n}` as BlockConvertTarget,
            ),
          ),
        });
        items.push({
          id: "convert-list-group",
          label: "列表",
          icon: "bullet",
          children: [
            convertItem(view, "convert-bullet", "无序列表", "bullet", "bullet"),
            convertItem(
              view,
              "convert-ordered",
              "有序列表",
              "ordered",
              "ordered",
            ),
            convertItem(view, "convert-todo", "待办", "todo", "todo"),
          ],
        });
        items.push(
          convertItem(
            view,
            "convert-callout-mark",
            "高亮",
            "highlighter",
            "callout",
            "highlight",
          ),
        );
        items.push({
          id: "convert-callout-group",
          label: "标注",
          icon: "callout",
          children: [
            {
              id: "convert-callout-type",
              label: "标注类型",
              icon: "callout",
              children: CALLOUTS.map((c) =>
                convertItem(
                  view,
                  `convert-callout-${c.kind}`,
                  c.label,
                  c.icon,
                  "callout",
                  c.kind,
                ),
              ),
            },
          ],
        });
        items.push(
          convertItem(view, "convert-quote", "引用", "quote", "quote"),
        );
        items.push(
          convertItem(view, "convert-divider", "分割线", "divider", "divider"),
        );
        return items;
      },
      align: [
        {
          id: "align-left",
          label: "左对齐",
          icon: "alignLeft",
          run: () => {
            const block = blockAt(view, view.state.selection.main.from);
            if (block) alignBlock(view, block, "left");
          },
        },
        {
          id: "align-center",
          label: "居中",
          icon: "alignCenter",
          run: () => {
            const block = blockAt(view, view.state.selection.main.from);
            if (block) alignBlock(view, block, "center");
          },
        },
        {
          id: "align-right",
          label: "右对齐",
          icon: "alignRight",
          run: () => {
            const block = blockAt(view, view.state.selection.main.from);
            if (block) alignBlock(view, block, "right");
          },
        },
        {
          id: "align-justify",
          label: "两端对齐",
          icon: "alignJustify",
          run: () => {
            const block = blockAt(view, view.state.selection.main.from);
            if (block) alignBlock(view, block, "justify");
          },
        },
        {
          id: "align-distribute",
          label: "分散对齐",
          icon: "alignDistribute",
          run: () => {
            const block = blockAt(view, view.state.selection.main.from);
            if (block) alignBlock(view, block, "distribute");
          },
        },
        {
          id: "indent-in",
          label: "增加缩进",
          icon: "indent",
          run: () => adjustIndent(view, 1),
        },
        {
          id: "indent-out",
          label: "减少缩进",
          icon: "outdent",
          run: () => adjustIndent(view, -1),
        },
      ],
      columns: [1, 2, 3, 4, 5].map((n) => ({
        id: `columns-${n}`,
        label: `${n} 栏`,
        icon: `columns${n}` as RouletteItem["icon"],
        run: () => setColumns(view, n),
      })),
      history: [
        {
          id: "history-undo",
          label: "后退",
          icon: "undo",
          run: () => undo(view),
        },
        {
          id: "history-copy",
          label: "复制",
          icon: "copy",
          run: () => {
            void navigator.clipboard
              ?.writeText(selectionText(view))
              .catch(() => {});
          },
        },
        {
          id: "paste",
          label: "粘贴",
          icon: "paste",
          run: () => {
            // 纯文本粘贴进选区；换行压成空格（正文单行内联语义）。
            void navigator.clipboard
              ?.readText()
              .then((text) => {
                if (!text) return;
                const sel = view.state.selection.main;
                const insert = text.replace(/\r?\n/g, " ");
                view.dispatch({
                  changes: { from: sel.from, to: sel.to, insert },
                  selection: {
                    anchor: sel.from + insert.length,
                    head: sel.from + insert.length,
                  },
                });
              })
              .catch(() => {});
          },
        },
        {
          id: "history-cut",
          label: "剪切",
          icon: "scissors",
          run: () => {
            void navigator.clipboard
              ?.writeText(selectionText(view))
              .catch(() => {});
            const { from, to } = view.state.selection.main;
            view.dispatch({ changes: { from, to, insert: "" } });
          },
        },
        {
          id: "history-redo",
          label: "前进",
          icon: "redo",
          run: () => redo(view),
        },
        {
          id: "history-delete",
          label: "删除",
          icon: "trash",
          run: () => {
            const { from, to } = view.state.selection.main;
            view.dispatch({ changes: { from, to, insert: "" } });
          },
        },
      ],
      clear: [
        {
          id: "clear-format",
          label: "清除格式",
          icon: "brush",
          run: () => clearFormatting(view),
        },
      ],
      format: [
        {
          id: "format-link",
          label: "链接",
          icon: "link",
          keepOpen: true,
          commandId: "format-link",
        },
        {
          id: "format-underline",
          label: "下划线",
          icon: "underline",
          keepOpen: true,
          commandId: "format-underline",
        },
        {
          id: "format-italic",
          label: "斜体",
          icon: "italic",
          keepOpen: true,
          commandId: "format-italic",
        },
        {
          id: "format-bold",
          label: "加粗",
          icon: "bold",
          keepOpen: true,
          commandId: "format-bold",
        },
        {
          id: "format-code",
          label: "行内代码",
          icon: "code",
          keepOpen: true,
          commandId: "format-code",
        },
        {
          id: "format-strike",
          label: "删除线",
          icon: "strike",
          keepOpen: true,
          commandId: "format-strike",
        },
      ],
      color: (kind, className) => colorAction(view, kind, className),
      painter: {
        /** 单击：取格式并刷一次后自动退出（Word 语义）。 */
        arm: () => {
          const entering = !painterState.active;
          if (import.meta.env.DEV) {
            console.debug("[painter] arm", {
              entering,
              marks: marks ?? painterState.marks,
            });
          }
          if (!entering) {
            releasePainter();
            return;
          }
          Object.assign(painterState, painterTransition(painterState, "arm"));
          takeMarks();
          refreshCapsulePainter();
        },
        /** 双击：取格式并锁定，可连续刷；已激活再点退出（Word 语义）。 */
        lock: () => {
          const wasActive = painterState.active;
          if (import.meta.env.DEV) {
            console.debug("[painter] lock", {
              entering: !wasActive,
              marks: marks ?? painterState.marks,
            });
          }
          if (wasActive && painterState.locked) {
            releasePainter();
            return;
          }
          Object.assign(painterState, painterTransition(painterState, "lock"));
          if (!wasActive) takeMarks();
          refreshCapsulePainter();
        },
        count: () => painterState.count,
        active: () => painterState.active,
        locked: () => painterState.locked,
      },
    };

    const anchorPoint = (): { x: number; y: number } | null => {
      if (pointer) return pointer;
      try {
        const coords = view.coordsAtPos(view.state.selection.main.head);
        if (coords) return { x: coords.left, y: coords.bottom };
      } catch {
        // jsdom
      }
      return null;
    };

    const underlinePatch = (
      patch: { style?: string; color?: string } | "restore",
    ): void => {
      const sel = view.state.selection.main;
      const text = view.state.doc.toString();
      if (patch === "restore") {
        // 按命中标签对直接构造 changes（#2835）：只删开 / 闭标签区间，不再用
        // 最长公共前后缀反推；选区映射与标签外文本均不受波及。无命中不派发。
        const fmEnd = frontmatterEndOf(text);
        const folded = sel.from === sel.to;
        const from = Math.max(sel.from, fmEnd);
        if (sel.to <= fmEnd || (!folded && from >= sel.to)) return;
        const pairs = scanUnderlinePairs(text, from, sel.to, folded);
        if (pairs.length === 0) return;
        view.dispatch({
          changes: pairs.flatMap((pair) => [
            { from: pair.from, to: pair.openEnd },
            { from: pair.closeFrom, to: pair.to },
          ]),
        });
        return;
      }
      const next = underlinePatchText(text, sel.from, sel.to, patch);
      if (next === text) return;
      // 只改差异中段：最长公共前缀 + 最长公共后缀，CM6 据此映射选区。
      let prefix = 0;
      const maxPrefix = Math.min(text.length, next.length);
      while (prefix < maxPrefix && text[prefix] === next[prefix]) prefix += 1;
      let suffix = 0;
      while (
        suffix < maxPrefix - prefix &&
        text[text.length - 1 - suffix] === next[next.length - 1 - suffix]
      ) {
        suffix += 1;
      }
      view.dispatch({
        changes: {
          from: prefix,
          to: text.length - suffix,
          insert: next.slice(prefix, next.length - suffix),
        },
      });
    };

    /** 选区 marks 与块级状态 → 胶囊按钮激活态（D3）。 */
    const capsuleActive = (): Record<string, boolean> => {
      const text = selectionText(view);
      const doc = view.state.doc.toString();
      const { from, to } = view.state.selection.main;
      const m = resolveSelectionMarks(doc, from, to);
      const block = blockTextOf(view);
      const align = block ? blockAlignmentOf(block.text) : null;
      const convert = block
        ? currentConvertTarget(
            block.text,
            blockAt(view, view.state.selection.main.from)?.type ?? "",
          )
        : null;
      return {
        "format-bold": m.bold,
        "format-italic": m.italic,
        "format-underline": m.underline,
        "format-strike": m.strike,
        "format-code": m.code,
        "format-link": /\[[^\]]*\]\([^)]*\)/.test(text),
        "capsule-font": m.color !== "",
        align: align !== null,
        // 普通段落不算「已转换」，避免转换按钮在正文上常年高亮。
        convert: convert !== null && convert !== "paragraph",
        painter: painterState.active,
      };
    };

    const capsuleItems = (): {
      primary: CapsuleItem[];
      secondary: CapsuleItem[];
    } => {
      void selectionLoad;
      // 按钮集与顺序来自胶囊面（DS-7）；`run` 由代码侧按 id 分派。
      const byId = new Map<string, RouletteItem>(
        [
          ...actions.smart,
          ...actions.clear,
          ...actions.format,
          ...actions.align,
          ...actions.history,
        ].map((item) => [item.id, item]),
      );
      const active = capsuleActive();
      const runOf = (id: string): (() => void) => {
        if (id === "capsule-font" || id === "capsule-bg") return () => {};
        if (id === "painter") return () => actions.painter.arm();
        if (id === "convert") {
          return () => {
            const items = actions.convert();
            const first = items.find((entry) => entry.run);
            if (first?.run) first.run();
          };
        }
        if (id === "align") {
          return () => {
            const block = blockAt(view, view.state.selection.main.from);
            if (block) alignBlock(view, block, "left");
          };
        }
        if (id === "clear-format") return () => clearFormatting(view);
        const item = byId.get(id);
        if (item?.run) return () => item.run!();
        return () => executeCommand(id, { view });
      };
      const convertIcon = (): IconName => {
        const block = blockTextOf(view);
        const target = block
          ? currentConvertTarget(
              block.text,
              blockAt(view, view.state.selection.main.from)?.type ?? "",
            )
          : null;
        return target
          ? (CONVERT_ICON_BY_TARGET[target] ?? "convert")
          : "convert";
      };
      const primary: CapsuleItem[] = getCapsuleItems().map((item) => ({
        id: item.id,
        label: item.label,
        icon: item.id === "painter" ? "formatPainter" : (item.icon as IconName),
        run: runOf(item.id),
        doubleRun:
          item.id === "painter" ? () => actions.painter.lock() : undefined,
        row: item.row,
        active: active[item.id] === true,
        dynamicIcon: item.id === "convert" ? convertIcon : undefined,
      }));
      // 插件选区贡献（票 2.3 / A-3.2）：仅上下文满足的条目出现；host 型经统一
      // 注册表执行被引用的宿主命令，skill 型进入 Agent 技能回合（复用 2.2）。
      const { from, to } = view.state.selection.main;
      const snapshot: QuickContextSnapshot = {
        scene: useStore.getState().scene,
        hasSelection: from !== to,
        activeTabKind: activeTab()?.fileKind ?? null,
        editorMode: activeTab()?.editorMode ?? "preview",
      };
      for (const entry of usePluginSelectionStore.getState().items) {
        if (!evaluateContexts(entry.contexts, snapshot).enabled) continue;
        primary.push({
          id: entry.id,
          label: entry.label,
          icon: entry.icon as IconName,
          pluginName: entry.pluginName || entry.pluginId,
          run: () => {
            if (entry.execution === "host" && entry.hostCommand) {
              executeRegistryCommand(entry.hostCommand, {});
              return;
            }
            openAgentSkillTurn({
              pluginId: entry.pluginId,
              pluginName: entry.pluginName || entry.pluginId,
              name: entry.skillName ?? entry.label,
              permissions: entry.permissions,
            });
          },
        });
      }
      return { primary, secondary: [] };
    };

    /** 格式刷状态变化后，同步胶囊上格式刷按钮的选中态（#2728）。 */
    const refreshCapsulePainter = (): void => {
      if (!capsule) return;
      const btn = capsule.element.querySelector<HTMLButtonElement>(
        '.capsule-btn[data-action="painter"]',
      );
      if (!btn) return;
      btn.classList.toggle("is-active", painterState.active);
    };

    /** 退出格式刷并清掉待执行计时与 UI（Esc/再点/失焦/单击刷完，#2836）。 */
    const releasePainter = (): void => {
      window.clearTimeout(paintTimer);
      paintTimer = 0;
      if (
        !painterState.active &&
        painterState.count === 0 &&
        marks === null &&
        painterState.marks === null
      ) {
        return;
      }
      Object.assign(painterState, painterTransition(painterState, "release"));
      marks = null;
      handle?.setPainter(false, 0);
      refreshCapsulePainter();
    };

    const showCapsule = (point: { x: number; y: number }) => {
      const mode =
        useEditorStore.getState().config.selectionToolbar ?? "capsule";
      if (!allowCapsule || mode !== "capsule") return false;
      hide();
      const { primary, secondary } = capsuleItems();
      capsule = createCapsuleToolbar(
        primary,
        secondary,
        () => {
          capsule = null;
        },
        {
          font: FONT_COLORS,
          background: BACKGROUND_COLORS,
          apply: (kind, className) => {
            if (kind === "font") actions.color("font", className);
            else actions.color("background", className);
          },
          current: () => {
            const { from, to } = view.state.selection.main;
            const doc = view.state.doc.toString();
            return {
              font: spanColorClass(doc, from, to, "mdb-color"),
              background: spanColorClass(doc, from, to, "mdb-bg"),
            };
          },
        },
        point,
        {
          current: (() => {
            const block = blockTextOf(view);
            return block ? blockAlignmentOf(block.text) : null;
          })(),
          run: (value) => {
            if (value === "indent") {
              adjustIndent(view, 1);
              return;
            }
            if (value === "outdent") {
              adjustIndent(view, -1);
              return;
            }
            const block = blockAt(view, view.state.selection.main.from);
            if (block) alignBlock(view, block, value);
          },
        },
        {
          run: underlinePatch,
          current: () => {
            const { from, to } = view.state.selection.main;
            if (from === to) return {};
            return scanUnderlineCurrent(view.state.doc.toString(), from, to);
          },
        },
        {
          run: (id) => {
            const ai = useAiEntryStore.getState();
            const prompt =
              id === "ai-rewrite"
                ? `请改写以下内容：\n\n${selectionText(view)}`
                : id === "ai-translate"
                  ? `请翻译以下内容：\n\n${selectionText(view)}`
                  : `请润色以下内容：\n\n${selectionText(view)}`;
            ai.setInput(prompt);
            ai.openOverlay();
          },
        },
        {
          items: flattenConvertItems(actions.convert()),
        },
      );
      return true;
    };

    const configuredSectors = (): SectorId[] | undefined => {
      const configured = useEditorStore.getState().config.rouletteSectors;
      if (!configured) return undefined;
      const valid = configured.filter((id): id is SectorId =>
        ROOT_SECTORS.some((sector) => sector.id === id),
      );
      return valid.length > 0 ? valid : undefined;
    };

    const show = () => {
      const config = useEditorStore.getState().config;
      const half = ROULETTE_BOX / 2;
      const stored = config.roulettePosition;
      let point: { x: number; y: number } | null = null;
      if (stored && Number.isFinite(stored.x) && Number.isFinite(stored.y)) {
        point = {
          x: Math.min(Math.max(stored.x, half), window.innerWidth - half),
          y: Math.min(Math.max(stored.y, half), window.innerHeight - half),
        };
      }
      if (!point) point = anchorPoint();
      if (!point) return;
      if (showCapsule(point)) return;
      if (!handle) {
        handle = createRoulette(
          actions,
          () => {
            handle = null;
          },
          {
            commandContext: () => ({ view }),
            sectors: configuredSectors(),
            form: config.rouletteForm ?? "hub",
            onMove: (x, y) => {
              useEditorStore
                .getState()
                .setConfig({ roulettePosition: { x, y } });
              void saveAppConfig();
            },
            onFormChange: (next: RouletteForm) => {
              useEditorStore.getState().setConfig({ rouletteForm: next });
              void saveAppConfig();
            },
          },
        );
        document.body.appendChild(handle.element);
      }
      handle.setCenter(point.x, point.y);
      handle.setPainter(painterState.active, painterState.count);
    };

    /** 指针落在轮盘内部：这是操作轮盘，不是重选文字，不能改锚点。 */
    const insideWheel = (target: EventTarget | null): boolean =>
      (!!handle && target instanceof Node && handle.element.contains(target)) ||
      (!!capsule && target instanceof Node && capsule.element.contains(target));

    // 只有胶囊模式保留「选中文字即现」；轮盘只由显式快捷键召唤（ui-polish-batch15 2.1）。
    const scheduleShow = () => {
      window.clearTimeout(showTimer);
      showTimer = window.setTimeout(() => {
        if (pointerDown) return;
        if (handle?.element.matches(":hover")) return;
        if (
          (useEditorStore.getState().config.selectionToolbar ?? "capsule") !==
          "capsule"
        ) {
          return;
        }
        if (!canShowCapsule() || !viewIsFocused()) return;
        if (inCellEditor()) return;
        const { from, to } = view.state.selection.main;
        if (from === to) return;
        show();
      }, SHOW_DELAY_MS);
    };

    const hide = () => {
      window.clearTimeout(showTimer);
      if (capsule) {
        capsule.destroy();
        capsule = null;
      }
      if (!handle) return;
      handle.destroy();
      handle = null;
    };

    const hideCalloutBar = (): void => {
      calloutBar?.destroy();
      calloutBar = null;
    };

    const showCalloutBar = (card: HTMLElement): void => {
      // 卡片自带源码起点（#1719：posAtDOM 在多 widget 布局下可能落到首块）。
      // 直接按起点在 callout 列表里精确匹配，避免 blockAt 对 callout 归类不一致。
      const fromAttr = Number(card.dataset.calloutFrom);
      const pos =
        Number.isFinite(fromAttr) && fromAttr >= 0
          ? fromAttr
          : view.posAtDOM(card, 0);
      const calloutBlocks = findCalloutBlocks(view.state.doc.toString());
      const block =
        calloutBlocks.find((entry) => entry.from === pos) ??
        calloutBlocks.find((entry) => pos >= entry.from && pos <= entry.to) ??
        calloutBlocks.find((entry) => entry.from >= pos) ??
        blockAt(view, pos);
      if (!block) return;
      const key = calloutKeyOf(
        view.state.doc.sliceString(block.from, block.to),
      );
      if (key === null) return;
      hideCalloutBar();
      const rect = card.getBoundingClientRect();
      const mark = key === "highlight";
      const bar = createCalloutBar(
        view,
        { from: block.from, to: block.to },
        card,
        mark,
      );
      document.body.appendChild(bar.element);
      const barRect = bar.element.getBoundingClientRect();
      const gap = 6;
      const preferredLeft = rect.left + (rect.width - barRect.width) / 2;
      const left = Math.max(
        8,
        Math.min(preferredLeft, window.innerWidth - barRect.width - 8),
      );
      const above = rect.top - barRect.height - gap;
      const top = above < 8 ? rect.bottom + gap : above;
      bar.element.style.left = `${left}px`;
      bar.element.style.top = `${top}px`;
      calloutBar = bar;
    };

    /**
     * 空白纸面 / 块两侧留白判定（#2885）。
     *
     * CM6 的 `.cm-line` 是整行宽盒，块 widget（图片/标注/表格）两侧的留白仍
     * 命中 `.cm-line` 或 `.cm-content`；默认 mousedown/dblclick 会按最近坐标
     * 选中正文或整块（截图里跨标注选中文字并弹胶囊）。这里以几何命中区分
     * 「真实文字/交互控件」与空白：空白处拦截 mousedown、清旧选区并收工具条，
     * 文字与块内控件保持既有选择 / 点击行为。
     */
    const BLANK_BLOCK_ALLOW_SELECTOR = [
      "input",
      "textarea",
      "select",
      "button",
      "a",
      "[data-media-pane]",
      ".art-video-player",
      ".cm-gutters",
      ".cm-table-cell-input",
      ".cm-table-cell-text",
      ".cm-column-editor",
      ".cm-image-widget",
      ".cm-media-widget",
      ".cm-table-wrap",
      ".cm-columns",
      ".cm-embed-widget",
      ".cm-hr",
      ".cm-checkbox",
      ".cm-image",
      ".cm-callout",
      ".cm-callout-content",
      ".cm-callout-header",
      ".cm-callout-icon",
      ".cm-callout-title-editor",
      ".cm-callout-editor",
      ".cm-callout-add-handle",
      ".cm-dpb-embed",
      ".dpb-panel",
      ".dpb-menu",
      "[data-testid='doc-property-host']",
    ].join(", ");

    const pointInRect = (
      rect: DOMRect,
      x: number,
      y: number,
      pad: number,
    ): boolean =>
      x >= rect.left - pad &&
      x <= rect.right + pad &&
      y >= rect.top - pad &&
      y <= rect.bottom + pad;

    const lineHasTextAtPoint = (
      line: HTMLElement,
      x: number,
      y: number,
    ): boolean => {
      // jsdom（单测）无 Range.getClientRects：无法几何判定时按命中正文处理，
      // 不改变既有单测行为。
      if (typeof document.createRange().getClientRects !== "function") {
        return true;
      }
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      let node: Node | null;
      while ((node = walker.nextNode())) {
        if (!node.textContent || !node.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of Array.from(range.getClientRects())) {
          // 字形的 client rect 通常小于行高，纵向给 4px 容差。
          if (pointInRect(rect, x, y, 4)) return true;
        }
      }
      return false;
    };

    const isBlankEditorSurface = (
      target: Element,
      x: number,
      y: number,
    ): boolean => {
      if (!view.dom.contains(target)) return false;
      if (target.closest(BLANK_BLOCK_ALLOW_SELECTOR)) return false;
      const line = target.closest<HTMLElement>(".cm-line");
      if (!line) return true;
      if (!pointInRect(line.getBoundingClientRect(), x, y, 2)) return true;
      // 点中行内真实文字：保留 CM6 选词 / 三击选行。
      if (lineHasTextAtPoint(line, x, y)) return false;
      // 普通文本行（含空段落）整行仍是正文落点：点行右侧空白可放光标/
      // 三击选行（既有 e2e 与编辑习惯依赖）；只有块 widget 行（标注/图片/
      // 表格/分栏/视频/内嵌块/分隔线）的两侧留白才算纸面空白（#2885）。
      const hasBlockWidget = !!line.querySelector(
        ".cm-image-widget, .cm-media-widget, .cm-callout, .cm-table-wrap, .cm-columns, .cm-embed-widget, .cm-hr",
      );
      return hasBlockWidget;
    };

    const clearBlankClickState = (): void => {
      releasePainter();
      hide();
      hideCalloutBar();
      const { from, to } = view.state.selection.main;
      if (from !== to) {
        view.dispatch({ selection: { anchor: from } });
      }
      const domSel = window.getSelection();
      if (domSel && !domSel.isCollapsed) domSel.removeAllRanges();
    };

    const onBlankMouseDown = (e: MouseEvent): void => {
      if (e.button !== 0) return;
      // 单击留白保留编辑器聚焦 / 落光标能力（既有交互与 e2e：点纸面空白
      // 聚焦后键入）；只拦截双击/多击的选词与整块选择，避免弹出工具条。
      if (e.detail < 2) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (!isBlankEditorSurface(target, e.clientX, e.clientY)) return;
      e.preventDefault();
      e.stopPropagation();
      clearBlankClickState();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (
        calloutBar &&
        !(e.target instanceof Node && calloutBar.element.contains(e.target))
      ) {
        hideCalloutBar();
      }
      if (insideWheel(e.target)) return;
      pointerDown = true;
      window.clearTimeout(showTimer);
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (isBlankEditorSurface(target, e.clientX, e.clientY)) {
        clearBlankClickState();
        return;
      }
      const card = target.closest(".cm-callout");
      const control = isCalloutControl(target);
      if (import.meta.env.DEV) {
        console.debug(
          `[callout-bar] pointerdown target=${target.className || target.tagName} control=${control} card=${card instanceof HTMLElement}`,
        );
      }
      if (card instanceof HTMLElement && !control) {
        showCalloutBar(card);
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (insideWheel(e.target)) return;
      // 指针滑进属性面板区域：取消待重弹的正文工具条（#2459）。否则按下正文后
      // 拖到面板上释放，pointerup 的旧选区会触发 scheduleShow 重弹。
      if (inPropertyPanelSurface(e.target)) {
        window.clearTimeout(showTimer);
        if (!pointerDown) return;
      }
      if (!pointerDown) return;
      pointer = { x: e.clientX, y: e.clientY };
    };
    /**
     * 属性面板（含宿主留白 / 浮层菜单 / 面板空白）判定：指针落在这些区域时
     * 正文工具条不得重弹（#2459）。抽成一处供 pointerdown / pointerup /
     * pointermove 复用，避免三条路径各写一套漏掉某条（第五轮根因修复）。
     */
    const inPropertyPanelSurface = (target: EventTarget | null): boolean => {
      const t = target as HTMLElement | null;
      if (!t || typeof t.closest !== "function") return false;
      if (t.closest(".dpb-menu")) return true;
      if (t.closest(PANEL_CONTROL_SELECTOR)) return false;
      return !!t.closest(
        `.${DPB_EMBED_CLASS}, .dpb-panel, [data-testid="doc-property-host"]`,
      );
    };

    const onPointerUp = (e: PointerEvent) => {
      if (insideWheel(e.target)) {
        pointerDown = false;
        return;
      }
      if (!pointerDown) return;
      pointerDown = false;
      pointer = { x: e.clientX, y: e.clientY };
      if (
        !(e.target instanceof Node && view.dom.contains(e.target)) &&
        !viewIsFocused()
      ) {
        return;
      }
      // 属性块宿主留白：pointerup 时 CM 选区仍是按下前的旧值（mousedown 被
      // preventDefault，未落新光标），据此 scheduleShow 会把刚隐藏的工具条
      // 重新弹出（#2459）。宿主留白不重弹。
      const t = e.target as HTMLElement | null;
      if (t && typeof t.closest === "function") {
        if (inPropertyPanelSurface(t)) return;
        // 表格单元格（含编辑层）：正文工具条不得出现，单元格胶囊是唯一工具条。
        if (
          t.closest(
            ".cm-table-cell-input, .cm-table-cell-text, td[data-row], th[data-row]",
          )
        ) {
          return;
        }
        // 整行 / 整列选区（无编辑层、无单元格 DOM 命中）：同样只留表格胶囊。
        if (getCellSelection(view) !== null) return;
      }
      const { from, to } = view.state.selection.main;
      if (to > from) scheduleShow();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        pointer = null;
        if (!handle) releasePainter();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      pointer = null;
    };

    // 选中文字不再自动弹轮盘：改由显式快捷键召唤（ui-polish-batch15 2.1）。
    const isHotkeyScopeTarget = (target: HTMLElement | null): boolean => {
      if (!target) return false;
      if (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT"
      ) {
        return true;
      }
      if (target.isContentEditable && !target.closest?.(".cm-editor")) {
        return true;
      }
      return false;
    };
    const onHotkeyDown = (e: KeyboardEvent) => {
      const es = useEditorStore.getState();
      const activeTabId = useStore.getState().activeTabId;
      const activeTab = activeTabId
        ? useStore.getState().tabs[activeTabId]
        : null;
      if ((activeTab?.editorMode ?? "preview") !== "edit") return;
      if (isHotkeyScopeTarget(e.target as HTMLElement | null)) return;
      const chord = es.config.rouletteHotkey ?? ROULETTE_HOTKEY_DEFAULT;
      if (!matchesHotkey(e, chord)) return;
      e.preventDefault();
      e.stopPropagation();
      if (handle || capsule) {
        hide();
        return;
      }
      show();
    };

    // 宿主留白点击：preventDefault 只阻断新光标，旧聚焦/选区仍在，pointerup
    // 的 scheduleShow 会按旧选区重弹工具条（#2459/#2414）。显式失焦并折叠选区。
    const onEmbedHostPress = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || typeof t.closest !== "function") return;
      if (!inPropertyPanelSurface(t)) return;
      releasePainter();
      hide();
      const { from, to } = view.state.selection.main;
      if (from !== to) {
        view.dispatch({ selection: { anchor: from } });
      }
      if (view.hasFocus) {
        view.contentDOM.blur();
      }
    };

    // 固定宿主（无 frontmatter 时属性块在内容区上方）与嵌入宿主同语义：
    // 点击面板空白 / 宿主留白同样收起正文工具条、清旧选区并失焦（#2459）。
    const onFixedHostPress = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || typeof t.closest !== "function") return;
      if (!inPropertyPanelSurface(t)) return;
      releasePainter();
      hide();
      const { from, to } = view.state.selection.main;
      if (from !== to) {
        view.dispatch({ selection: { anchor: from } });
      }
      if (view.hasFocus) {
        view.contentDOM.blur();
      }
    };

    // 属性面板录入框（input / textarea / select）获得焦点：正文选区已失效，
    // 工具条必须立即消失，且不能因后续 selection/pointerup 重新弹出（#2459）。
    // 只匹配面板内输入类控件：编辑器自身与工具条自身控件不受影响。
    const onEmbedInputFocus = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t || typeof t.closest !== "function") return;
      if (
        !t.closest(
          `.${DPB_EMBED_CLASS}, .dpb-panel, [data-testid="doc-property-host"], .dpb-menu`,
        )
      )
        return;
      if (!t.closest("input, textarea, select")) return;
      releasePainter();
      hide();
      // 焦点离开正文后 CM6 仍保留旧选区（window 级 blur 不总会触发 view.dom
      // 的 blur，例如应用窗口失焦 / 面板 portal 抢焦）。清空选区并显式失焦，
      // 避免正文残留高亮与光标；正常回正文编辑时用户重新选区即可。
      const { from, to } = view.state.selection.main;
      if (from !== to) {
        view.dispatch({ selection: { anchor: from } });
      }
      if (view.hasFocus) {
        view.contentDOM.blur();
      }
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("mousedown", onBlankMouseDown, true);
    document.addEventListener("pointerdown", onEmbedHostPress, true);
    document.addEventListener("pointerdown", onFixedHostPress, true);
    document.addEventListener("focusin", onEmbedInputFocus, true);
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("keydown", onHotkeyDown, true);

    const onBlur = () => {
      releasePainter();
      hide();
    };
    let lastTabId = activeTab()?.id ?? null;
    const unsubscribeTab = useStore.subscribe((state) => {
      const id = state.activeTabId;
      if (id === lastTabId) return;
      lastTabId = id;
      releasePainter();
      hide();
    });
    view.dom.addEventListener("blur", onBlur, true);

    return {
      update(u: ViewUpdate): void {
        if (calloutBar && (!calloutBar.anchor.isConnected || u.docChanged)) {
          hideCalloutBar();
        }
        if (isHistoryUpdate(u)) {
          hide();
          return;
        }
        if (painterApplying || !u.selectionSet) return;
        const { from, to } = u.state.selection.main;
        if (import.meta.env.DEV) {
          console.debug("[painter] update", {
            from,
            to,
            active: painterState.active,
            locked: painterState.locked,
            hasMarks: !!(marks ?? painterState.marks),
            docChanged: u.docChanged,
          });
        }
        if (from !== to) {
          if (
            !painterApplying &&
            painterState.active &&
            (marks ?? painterState.marks) &&
            !u.docChanged
          ) {
            window.clearTimeout(paintTimer);
            paintTimer = window.setTimeout(() => {
              paintTimer = 0;
              console.debug("[painter] timer", { active: painterState.active });
              if (!painterState.active || painterApplying) return;
              const applied = applyMarks();
              console.debug("[painter] apply", { applied });
              if (applied) {
                painterState.count += 1;
                handle?.setPainter(true, painterState.count);
              }
              // 单击态（未锁定）刷完一次即退出；锁定态连续刷不退出（#2728）。
              if (!painterState.locked) {
                releasePainter();
              }
            }, 120);
          }
          if (!pointerDown && canShowCapsule() && viewIsFocused()) {
            if (!inCellEditor()) scheduleShow();
          }
        } else if (handle || capsule) {
          if (
            !painterState.active &&
            !handle?.element.matches(":hover") &&
            !capsule?.element.matches(":hover")
          ) {
            hide();
          }
        }
      },
      destroy(): void {
        document.removeEventListener("pointerdown", onPointerDown, true);
        document.removeEventListener("mousedown", onBlankMouseDown, true);
        document.removeEventListener("pointerdown", onEmbedHostPress, true);
        document.removeEventListener("pointerdown", onFixedHostPress, true);
        document.removeEventListener("focusin", onEmbedInputFocus, true);
        document.removeEventListener("pointermove", onPointerMove, true);
        document.removeEventListener("pointerup", onPointerUp, true);
        document.removeEventListener("keydown", onKeyDown, true);
        document.removeEventListener("keydown", onHotkeyDown, true);
        view.dom.removeEventListener("blur", onBlur, true);
        unsubscribeTab();
        unsubscribeSelection();
        window.clearTimeout(paintTimer);
        window.clearTimeout(showTimer);
        releasePainter();
        hideCalloutBar();
        hide();
      },
    };
  });
}
