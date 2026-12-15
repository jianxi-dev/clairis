/* 引用块容器 widget（#2275 / change quote-nested-blocks 1.1）。
 *
 * 引用块（`> `）从纯行装饰升级为容器：整块 `Decoration.replace({ block: true })`
 * 成一张卡片，显示态复用 `renderBlockDom`（与标注 / 分栏内容区同一条渲染语言），
 * 于是引用内的围栏代码块渲染成代码卡片、管道表格渲染成真正的 `<table>`、列表
 * 保持树深缩进、媒体走 `renderContainerMediaSlot`。
 *
 * 与标注（`callout.ts`）的分工：标注卡片自带头部（emoji / 标题），引用卡片只有
 * 左竖线 + 底色这一层外观，所以本文件不复制标注的头部 / 取色器 / 标题编辑，
 * 只复用其「容器 + 就地编辑」骨架（`openContainerEditor` + `buildContainerEditorExtensions`）。
 */
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import type { Extension, Range } from "@codemirror/state";
import {
  buildContainerEditorExtensions,
  openContainerEditor,
  type ContainerEditorHandle,
} from "../container-editor";
import { renderBlockDom } from "./block-dom";
import {
  buildTableMarkdown,
  findTables,
  QuoteTableWidget,
} from "./table";
import { TABLE_REWRITE } from "./table-widths-comment";
import { findCalloutBlocks } from "./callout";
import {
  FENCED_CODE_CLASS,
  FENCED_CODE_FENCE_START_CLASS,
  FENCED_CODE_LANGUAGE_CLASS,
  fencedCodeRanges,
} from "./code";
import { registerPickMediaFile } from "../slash";
import type { EditorDecorationsOptions } from "./index";

const QUOTE_HEAD_RE = /^ {0,3}>\s?/;
const QUOTE_LINE_RE = /^ {0,3}>/;

export const QUOTE_CONTAINER_CLASS = "cm-quote-container";
export const QUOTE_BODY_CLASS = "cm-quote-body";
export const QUOTE_EDITOR_CLASS = "cm-quote-editor";

export interface QuoteBlock {
  from: number;
  to: number;
  content: string;
  indent: number;
  indents: number[];
}

export function findQuoteBlocks(docText: string): QuoteBlock[] {
  const lines = docText.split("\n");
  const starts: number[] = [];
  let acc = 0;
  for (const line of lines) {
    starts.push(acc);
    acc += line.length + 1;
  }

  const skipRanges = [
    ...findCalloutBlocks(docText).map((b) => ({ from: b.from, to: b.to })),
    ...fencedCodeRanges(docText),
  ];
  const skipped = (pos: number): boolean =>
    skipRanges.some((r) => pos >= r.from && pos < r.to);

  const blocks: QuoteBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!QUOTE_LINE_RE.test(lines[i]!) || skipped(starts[i]!)) {
      i += 1;
      continue;
    }
    const head = lines[i]!;
    const indent = QUOTE_HEAD_RE.exec(head)![0].indexOf(">");
    // 与 `getBlocks` 的 Blockquote 节点对齐：from 是 `>` 的位置（含前导空格），
    // 不是行首——否则块手柄的 data-block-from 与卡片的 data-quote-from 不一致。
    const from = starts[i]! + indent;

    const contentLines: string[] = [];
    const indents: number[] = [];
    let j = i;
    while (
      j < lines.length &&
      QUOTE_LINE_RE.test(lines[j]!) &&
      !skipped(starts[j]!)
    ) {
      const head = lines[j]!;
      const match = QUOTE_HEAD_RE.exec(head)!;
      indents.push(match[0].indexOf(">"));
      contentLines.push(head.slice(match[0].length));
      j += 1;
    }
    const last = j - 1;
    const to = starts[last]! + lines[last]!.length;

    blocks.push({ from, to, content: contentLines.join("\n"), indent, indents });
    i = j;
  }
  return blocks;
}

export function buildQuoteMarkdown(
  content: string,
  indent: number,
  indents?: number[],
): string {
  if (content === "") return "";
  const src = content.split("\n");
  return src
    .map((line, i) => {
      const pad = " ".repeat(indents?.[i] ?? indent);
      return `${pad}>${line ? ` ${line}` : ""}`;
    })
    .join("\n");
}

interface QuoteDraft {
  content?: string;
  indents?: number[];
}

const dirtyQuotes = new WeakMap<EditorView, Map<number, QuoteDraft>>();
const flushScheduled = new WeakSet<EditorView>();
const flushingViews = new WeakSet<EditorView>();
const externalFlushWired = new WeakSet<EditorView>();

const EDITOR_OVERLAY_SELECTOR =
  ".cm-image-toolbar, .cm-image-caption-input, .cm-image-widget, .cm-image-crop-frame, .cm-image-crop-shade, .mdb-slash-menu, .cm-table-cell-input";

let lastPointerDownTarget: EventTarget | null = null;
if (typeof document !== "undefined") {
  document.addEventListener(
    "pointerdown",
    (event) => {
      lastPointerDownTarget = event.target;
    },
    true,
  );
}

function pointerDownOutside(container: HTMLElement): boolean {
  const target = lastPointerDownTarget;
  if (!(target instanceof Element)) return false;
  if (container.contains(target)) return false;
  return target.closest(EDITOR_OVERLAY_SELECTOR) === null;
}

let quoteBlurSuppressed = false;

export function scheduleQuoteFlush(view: EditorView): void {
  if (flushScheduled.has(view)) return;
  flushScheduled.add(view);
  setTimeout(() => {
    flushScheduled.delete(view);
    flushQuoteEdits(view);
  }, 0);
}

function markQuoteDirty(
  view: EditorView,
  index: number,
  patch: QuoteDraft,
): void {
  let pending = dirtyQuotes.get(view);
  if (!pending) {
    pending = new Map<number, QuoteDraft>();
    dirtyQuotes.set(view, pending);
  }
  pending.set(index, { ...pending.get(index), ...patch });
}

function clearQuoteDirty(view: EditorView, index: number): void {
  dirtyQuotes.get(view)?.delete(index);
}

export function flushQuoteEdits(view: EditorView): boolean {
  const pending = dirtyQuotes.get(view);
  if (!pending || pending.size === 0 || flushingViews.has(view)) return false;

  const docText = view.state.doc.toString();
  const blocks = findQuoteBlocks(docText);
  const changes: { from: number; to: number; insert: string }[] = [];
  for (const [index, draft] of pending) {
    const block = blocks[index];
    if (!block) continue;
    const rebuilt = buildQuoteMarkdown(
      draft.content ?? block.content,
      block.indent,
      draft.indents ?? block.indents,
    );
    if (rebuilt === docText.slice(block.from, block.to)) continue;
    changes.push({ from: block.from, to: block.to, insert: rebuilt });
  }

  if (changes.length === 0) {
    pending.clear();
    return false;
  }

  changes.sort((a, b) => a.from - b.from);
  flushingViews.add(view);
  quoteBlurSuppressed = true;
  try {
    view.dispatch({ changes });
  } catch {
    scheduleQuoteFlush(view);
    return false;
  } finally {
    flushingViews.delete(view);
    requestAnimationFrame(() => {
      quoteBlurSuppressed = false;
    });
  }
  pending.clear();
  return true;
}

export function createQuoteContainerDecorations(
  docText: string,
  options?: EditorDecorationsOptions,
): Range<Decoration>[] {
  return findQuoteBlocks(docText).map((block, index) =>
    Decoration.replace({
      widget: new QuoteWidget(index, block, options),
      block: true,
      inclusive: true,
    }).range(block.from, block.to),
  );
}

const quoteMenuOpeners = new WeakMap<HTMLElement, () => void>();

function liveCard(view: EditorView, index: number): HTMLElement | null {
  const block = findQuoteBlocks(view.state.doc.toString())[index];
  if (!block) return null;
  const cards = view.dom.querySelectorAll<HTMLElement>(
    `.${QUOTE_CONTAINER_CLASS}`,
  );
  for (const card of cards) {
    if (card.dataset.quoteFrom === String(block.from)) return card;
  }
  for (const card of cards) {
    try {
      if (view.posAtDOM(card, 0) === block.from) return card;
    } catch {
      // 卡片不在当前视图内时 posAtDOM 可能抛错，跳过
    }
  }
  return null;
}

/**
 * 引用内容的嵌套编辑器扩展集：正文同款能力 + 引用内容里的表格 widget。
 *
 * 表格 widget 复用顶层 `TableWidget`（单元格编辑 / 工具条 / 列宽拖拽全同款），
 * 只把「写回文档」换成「写回引用内容」：提交时按 `> ` 前缀重建整块，与
 * `flushQuoteEdits` 走同一条路径。
 */
function buildQuoteEditorExtensions(
  hostView: EditorView,
  index: number,
  options?: EditorDecorationsOptions,
): Extension[] {
  const base = buildContainerEditorExtensions(options);
  return [
    ...base,
    EditorView.decorations.of(() => {
      const content =
        findQuoteBlocks(hostView.state.doc.toString())[index]?.content ?? "";
      const ranges: Range<Decoration>[] = [];
      for (const block of findTables(content)) {
        const widget = new QuoteTableWidget(
          block,
          options,
          (header, rows, widths, aligns) => {
            const docText = hostView.state.doc.toString();
            const quote = findQuoteBlocks(docText)[index];
            if (!quote) return;
            const next =
              quote.content.slice(0, block.from) +
              buildTableMarkdown(header, rows, widths, aligns) +
              quote.content.slice(block.to);
            const rebuilt = buildQuoteMarkdown(
              next,
              quote.indent,
              quote.indents,
            );
            if (rebuilt === docText.slice(quote.from, quote.to)) return;
            hostView.dispatch({
              changes: { from: quote.from, to: quote.to, insert: rebuilt },
              annotations: TABLE_REWRITE.of(true),
            });
          },
        );
        ranges.push(Decoration.replace({ widget }).range(block.from, block.to));
      }
      return Decoration.set(ranges, true);
    }),
  ];
}

function openQuoteEditor(
  view: EditorView,
  index: number,
  options?: EditorDecorationsOptions,
): void {
  flushQuoteEdits(view);

  const card = liveCard(view, index);
  if (!card) return;
  const existing = card.querySelector<HTMLElement>(`.${QUOTE_EDITOR_CLASS}`);
  if (existing) {
    const nested = EditorView.findFromDOM(existing);
    if (nested) {
      nested.focus();
      quoteMenuOpeners.get(card)?.();
    }
    return;
  }

  const block = findQuoteBlocks(view.state.doc.toString())[index];
  if (!block) return;

  const body = card.querySelector<HTMLElement>(`.${QUOTE_BODY_CLASS}`);
  const host = document.createElement("div");
  host.className = QUOTE_EDITOR_CLASS;
  host.setAttribute("data-testid", "cm-quote-editor");
  body?.setAttribute("hidden", "");
  card.appendChild(host);

  const handle: ContainerEditorHandle = openContainerEditor({
    host,
    doc: block.content,
    extensions: buildQuoteEditorExtensions(view, index, options),
  });
  const nested = handle.getView();
  if (options?.pickMediaFile) registerPickMediaFile(nested, options.pickMediaFile);
  nested.focus();
  const end = nested.state.doc.length;
  nested.dispatch({ selection: { anchor: end } });

  let closed = false;

  const close = (): void => {
    if (closed) return;
    closed = true;
    handle.destroy();
    quoteMenuOpeners.delete(card);
    host.remove();
    body?.removeAttribute("hidden");
  };
  const commit = (): void => {
    if (closed || !nested.dom.isConnected) return;
    const text = handle.commit();
    const lines = text.split("\n");
    const current = findQuoteBlocks(view.state.doc.toString())[index];
    const base = current?.indents ?? [];
    const indents = lines.map((line, i) => {
      const m = /^[ \t]*/.exec(line)![0];
      const indent = m.replace(/\t/g, "  ").length;
      // 保留原有的逐行缩进（Tab 只改首行时其余行不变）。
      return base[i] !== undefined && indent === 0 ? base[i] : indent;
    });
    markQuoteDirty(view, index, { content: text, indents });
    flushQuoteEdits(view);
    close();
  };

  nested.contentDOM.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    event.preventDefault();
    clearQuoteDirty(view, index);
    close();
  });
  nested.dom.addEventListener(
    "blur",
    (event) => {
      const related = (event as FocusEvent).relatedTarget as Node | null;
      window.requestAnimationFrame(() => {
        if (quoteBlurSuppressed) return;
        if (!nested.dom.isConnected) return;
        const ae = document.activeElement as Element | null;
        if (related ? card.contains(related) : card.contains(ae)) return;
        if (ae instanceof Element && ae.closest(EDITOR_OVERLAY_SELECTOR)) return;
        if ((ae === null || ae === document.body) && !pointerDownOutside(card))
          return;
        commit();
      });
    },
    true,
  );
  nested.dom.addEventListener("mousedown", (event) => event.stopPropagation());
  card.addEventListener("mouseleave", () => {
    if (closed || !nested.dom.isConnected) return;
    if (nested.state.doc.toString().trim() === "") commit();
  });
}

function wireExternalFlush(view: EditorView): void {
  if (externalFlushWired.has(view)) return;
  externalFlushWired.add(view);
  view.dom.addEventListener(
    "mousedown",
    (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.(`.${QUOTE_CONTAINER_CLASS}`)) return;
      flushQuoteEdits(view);
    },
    true,
  );
}

class QuoteWidget extends WidgetType {
  private view: EditorView | null = null;

  constructor(
    readonly index: number,
    readonly block: QuoteBlock,
    private readonly options?: EditorDecorationsOptions,
  ) {
    super();
  }

  toDOM(view?: EditorView): HTMLElement {
    this.view = view ?? null;
    const container = document.createElement("div");
    container.className = QUOTE_CONTAINER_CLASS;
    container.setAttribute("data-testid", "cm-quote-container");
    container.dataset.quoteFrom = String(this.block.from);
    container.dataset.quoteTo = String(this.block.to);
    container.dataset.quoteIndent = String(
      this.block.indents[0] ?? this.block.indent,
    );

    if (view) {
      wireExternalFlush(view);
      const index = this.index;
      container.addEventListener("mousedown", (event) => {
        if (
          event.target instanceof Element &&
          event.target.closest("video, audio") !== null
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const open = (): void => openQuoteEditor(view, index, this.options);
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(open);
        } else {
          open();
        }
      });
    }

    const body = document.createElement("div");
    body.className = `${QUOTE_BODY_CLASS} cm-rendered-md`;
    body.replaceChildren(
      renderBlockDom(this.block.content, {
        ...this.options,
        mediaFromBase: this.block.from,
      }),
    );
    // 容器内容区的代码卡片补 `cm-fenced-code` 词汇，让既有 CSS（语言标签 / 代码
    // 卡片外观）与 e2e 断言（`.cm-fenced-code` 节点存在）在引用内同样成立。
    for (const el of body.querySelectorAll<HTMLElement>(".code-block")) {
      el.classList.add(FENCED_CODE_CLASS, FENCED_CODE_FENCE_START_CLASS);
      const langEl = el.querySelector<HTMLElement>(".code-lang");
      if (langEl) {
        langEl.classList.add(FENCED_CODE_LANGUAGE_CLASS);
        langEl.classList.remove("code-lang");
      }
    }
    container.appendChild(body);
    return container;
  }

  eq(other: QuoteWidget): boolean {
    return (
      this.index === other.index &&
      this.block.from === other.block.from &&
      this.block.to === other.block.to &&
      this.block.content === other.block.content &&
      this.block.indent === other.block.indent &&
      JSON.stringify(this.block.indents) === JSON.stringify(other.block.indents)
    );
  }

  get estimatedHeight(): number {
    return 60;
  }
}
