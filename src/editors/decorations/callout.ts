/* 高亮块卡片装饰（移植自 md-bundle packages/editor/src/decorations/callout.ts）。
 *
 * 解析 Markdown 引用块式高亮块语法（`> [!TYPE][+-] 标题` + 后续 `> ` 行），
 * 渲染成带样式的卡片。颜色/标签来自 `resolveCalloutType`（先去重后的编辑集，
 * 回落到渲染端别名表，让解析别名仍能渲染）。非法类型（`[!FOO]`）回落到普通
 * 引用块显示。
 *
 * 编辑方式（D5/D7：高亮块绝不塌缩成 `> [!TYPE]` 源码）
 * ------------------------------------------------------------------------------
 * 卡片即使在其块活跃时也保持渲染。点正文在卡片内开一个真实 `<textarea>`，
 * 点标题在原位开一个真实 `<input>`（表单控件永不进 CM6 的可编辑内容，不触发
 * 它的 DOM 变更观察，且自带原生焦点、光标、IME 与撤销）。CM6 在 mousedown
 * 捕获期重建 widget DOM，所以编辑器在下一帧对着实时卡片打开。
 *
 * 输入的文本暂存在 per-view 表里（widget 重建也不丢），编辑落定时用一个事务
 * 写回。标题与正文编辑合并到同一张卡片的草稿，落定一个不会覆盖另一个。flush
 * 绝不在 CM6 update 内派发——会的话延到下一 tick。
 */
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import type { Range } from "@codemirror/state";
import { resolveCalloutType } from "../callout-types";
import {
  buildContainerEditorExtensions,
  openContainerEditor,
  type ContainerEditorHandle,
} from "../container-editor";
import type { EditorDecorationsOptions } from "./index";
import {
  calloutCssVars,
  highlightCssVars,
  parseCalloutAttrs,
  type CalloutAttrs,
} from "../callout-attrs";
import {
  getCalloutEmojiOverride,
  openCalloutEmojiPicker,
} from "./callout-emoji";
import { getCalloutSlashCommands } from "./callout-insert";
import { pinViewScrollers } from "./image";
import { renderBlockDom } from "./block-dom";
import { renderIcon } from "../icons";
import {
  getSlashCommands,
  isSlashMenuOpen,
  openContextMenu,
  registerPickMediaFile,
  releaseInsertMenu,
  slashMenuClose,
  type SlashCommand,
} from "../slash";

export {
  parseCalloutAttrs,
  serializeCalloutAttrs,
  setCalloutAttrs,
} from "../callout-attrs";

// --- 暂存 + flush -------------------------------------------------------------

/**
 * 暂存的高亮块编辑，按 view 再按序号存。只有用户改过的字段才存在，所以未编辑
 * 的标题/正文在 flush 时保持解析值。
 */
interface CalloutDraft {
  content?: string;
  title?: string;
}

const dirtyCallouts = new WeakMap<EditorView, Map<number, CalloutDraft>>();

const flushScheduled = new WeakSet<EditorView>();
const flushingViews = new WeakSet<EditorView>();
const externalFlushWired = new WeakSet<EditorView>();

/**
 * 嵌套编辑器浮层选择器：焦点落在这些元素里视为「仍在同一次编辑会话内」，
 * 失焦守卫不提交（否则图片工具条 / 裁剪 / 描述 / 表格单元格输入层会被误判为离开）。
 */
const EDITOR_OVERLAY_SELECTOR =
  ".cm-image-toolbar, .cm-image-caption-input, .cm-image-widget, .cm-image-crop-frame, .cm-image-crop-shade, .mdb-slash-menu, .cm-table-cell-input";

/** 最近一次 pointerdown 的目标（捕获阶段记录，用于区分真实外点与重建瞬态）。 */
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

/**
 * 最近一次 pointerdown 是否落在「容器 ∪ 编辑器浮层」之外——即用户真的点到了
 * 编辑会话之外。落在浮层里（图片工具条 / 裁剪框 / 描述输入层等）不算离开。
 */
function pointerDownOutside(container: HTMLElement): boolean {
  const target = lastPointerDownTarget;
  if (!(target instanceof Element)) return false;
  if (container.contains(target)) return false;
  return target.closest(EDITOR_OVERLAY_SELECTOR) === null;
}

/**
 * 暂存写回派发会重建 widget DOM，持有焦点的嵌套视图被动态 blur。标记这次 blur
 * 为「非用户离开」，下一帧复位——与分栏的 `blurSuppressed` 同构。
 */
let calloutBlurSuppressed = false;

/**
 * 把 flush 排到下一个宏任务。
 *
 * CM6 正在 update 时派发是非法的——而 widget/plugin 的拆除钩子正好在那里运行，
 * 所以延后 flush 是从那些路径保住暂存文本的唯一办法，而不是被吞掉的错误丢掉。
 */
export function scheduleCalloutFlush(view: EditorView): void {
  if (flushScheduled.has(view)) return;
  flushScheduled.add(view);
  setTimeout(() => {
    flushScheduled.delete(view);
    flushCalloutEdits(view);
  }, 0);
}

function markCalloutDirty(
  view: EditorView,
  index: number,
  patch: CalloutDraft,
): void {
  let pending = dirtyCallouts.get(view);
  if (!pending) {
    pending = new Map<number, CalloutDraft>();
    dirtyCallouts.set(view, pending);
  }
  // 合并：同一张卡片的标题与正文可能在同一次 flush 前都暂存了，不能互相覆盖。
  pending.set(index, { ...pending.get(index), ...patch });
}

function clearCalloutDirty(view: EditorView, index: number): void {
  dirtyCallouts.get(view)?.delete(index);
}

/** 用源码块 + 暂存编辑重建高亮块的 Markdown。 */
function buildCalloutMarkdown(
  block: CalloutBlock,
  draft: CalloutDraft,
): string {
  // 草稿里没有的字段保持解析值；有的字段——即使是空——优先，所以清空标题会
  // 回到只有徽标的头部。
  const title = (draft.title ?? block.title).trim();
  const content = draft.content ?? block.content;
  const head = `> [!${block.typeRaw}]${block.fold}${block.attrsRaw}${title ? ` ${title}` : ""}`;
  const lines =
    content === ""
      ? []
      : content.split("\n").map((line) => (line ? `> ${line}` : ">"));
  return [head, ...lines].join("\n");
}

/** 用一个事务把每个暂存高亮块写回文档。 */
export function flushCalloutEdits(view: EditorView): boolean {
  const pending = dirtyCallouts.get(view);
  if (!pending || pending.size === 0 || flushingViews.has(view)) return false;

  const docText = view.state.doc.toString();
  const blocks = findCalloutBlocks(docText);
  const changes: { from: number; to: number; insert: string }[] = [];
  for (const [index, draft] of pending) {
    const block = blocks[index];
    if (!block) continue;
    const insert = buildCalloutMarkdown(block, draft);
    if (insert === docText.slice(block.from, block.to)) continue;
    changes.push({ from: block.from, to: block.to, insert });
  }

  if (changes.length === 0) {
    pending.clear();
    return false;
  }

  changes.sort((a, b) => a.from - b.from);
  flushingViews.add(view);
  calloutBlurSuppressed = true;
  try {
    // 写回重建 widget DOM、段落重排，CM6 的滚动锚定/光标揭示会把视口带偏
    // （#2385：点标注后画面上跳）。与图片写回（#1603/#1678）同一策略：夹住
    // view 及其所有祖先 scroller——标注内是嵌套 scroller，只 pin 嵌套层主
    // scroller 仍会跳。scrollIntoView:false 杜绝派发本身请求揭示。
    pinViewScrollers(view, () => {
      view.dispatch({ changes, scrollIntoView: false });
    });
  } catch {
    // 只在更新周期内可达：保留暂存文本，等 CM6 空闲后由延后的 flush 重试。
    scheduleCalloutFlush(view);
    return false;
  } finally {
    flushingViews.delete(view);
    requestAnimationFrame(() => {
      calloutBlurSuppressed = false;
    });
  }
  pending.clear();
  return true;
}

// --- 正文斜杠菜单（#743） -----------------------------------------------------

/**
 * 高亮块正文菜单命令集：全局命令 + 高亮片段（A-4.4）。
 *
 * #743 评审：片段表与全局命令有 7 组同名标签（标题/任务/引用/分割线/表格/
 * 分栏/标注）。全局命令更丰富（grid/子菜单）且同样走 context 写回，优先保留；
 * 片段只在没有同名全局命令时补入，避免菜单出现双份。
 */
function getCalloutCommands(): SlashCommand[] {
  const global = getSlashCommands();
  const labels = new Set(global.map((cmd) => cmd.label));
  const snippets = getCalloutSlashCommands().filter(
    (cmd) => !labels.has(cmd.label),
  );
  return [...global, ...snippets];
}

/** 已打开的正文嵌套编辑器（卡片元素 → 菜单入口），供「+」手柄复用同一菜单。 */
const calloutMenuOpeners = new WeakMap<HTMLElement, () => void>();

/**
 * 打开高亮块正文的统一斜杠菜单（#743）。
 *
 * 与分栏（#742）同构：嵌套视图自带 `slashKeymap()`，键入 `/` 由它自己处理
 * （查询模式，替换 `/query`）；本函数只服务「+」手柄的非查询模式——在嵌套视图
 * 光标处零宽插入，取消无副作用（无 `/` 可回滚）。
 */
export function openCalloutContextMenu(
  view: EditorView,
  nested: EditorView,
  host: HTMLElement,
  commands: SlashCommand[],
): void {
  const rect = host.getBoundingClientRect();
  openContextMenu(view, commands, {
    anchorRect: () => {
      const r = host.isConnected ? host.getBoundingClientRect() : rect;
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    },
    applyText: (text: string): void => {
      const head = nested.state.selection.main.head;
      nested.dispatch({ changes: { from: head, to: head, insert: text } });
    },
    cancel: (): void => {
      releaseInsertMenu(view, "context");
    },
  });
}

/** 内容区（正文或就地编辑器）的屏幕矩形，供「+」手柄定位。 */
function calloutContentArea(container: HTMLElement): {
  left: number;
  top: number;
  height: number;
} {
  const editorEl = container.querySelector<HTMLElement>(".cm-callout-editor");
  const contentEl = container.querySelector<HTMLElement>(".cm-callout-content");
  const anchor = editorEl ?? contentEl;
  if (anchor) {
    const r = anchor.getBoundingClientRect();
    if (r.width > 0 || r.height > 0) {
      return { left: r.left, top: r.top, height: r.height };
    }
  }
  // 空正文且未在编辑：锚在头部下方、卡片内容 box 的左缘。
  const containerRect = container.getBoundingClientRect();
  const headerEl = container.querySelector<HTMLElement>(".cm-callout-header");
  const style = window.getComputedStyle(container);
  const padLeft = Number.parseFloat(style.paddingLeft) || 0;
  const padBottom = Number.parseFloat(style.paddingBottom) || 0;
  const borderLeft = Number.parseFloat(style.borderLeftWidth) || 0;
  const borderBottom = Number.parseFloat(style.borderBottomWidth) || 0;
  const headerBottom = headerEl
    ? headerEl.getBoundingClientRect().bottom
    : containerRect.top;
  return {
    left: containerRect.left + borderLeft + padLeft,
    top: headerBottom,
    height: Math.max(
      0,
      containerRect.bottom - borderBottom - padBottom - headerBottom,
    ),
  };
}

/**
 * 解析某个序号对应的实时卡片。`index` 是源码序号，而 `view.dom` 里只有当前
 * 视口渲染出的卡片——长文档滚到文末时直接 `[index]` 会越界拿到 undefined，
 * 于是编辑静默失效（#1691）。改为按文档位置匹配。
 */
function liveCard(view: EditorView, index: number): HTMLElement | null {
  const block = findCalloutBlocks(view.state.doc.toString())[index];
  if (!block) return null;
  const cards = view.dom.querySelectorAll<HTMLElement>(".cm-callout");
  for (const card of cards) {
    if (card.dataset.calloutFrom === String(block.from)) return card;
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
 * 打开高亮块卡片的正文嵌套编辑器。
 *
 * 与分栏（#742）同构：卡片正文里嵌一个复用正文同款能力的 CM6 `EditorView`
 * （任务续行 / 图片 / 块级格式 / 斜杠菜单 / 撤销），静态正文在编辑期隐藏，
 * 提交（失焦 / 离开卡片 / 切走）才按 `> ` 前缀写回源码，Esc 取消不入库。
 * CM6 可能在上次点击后重建了 widget，所以按序号从实时 DOM 解析。
 */
function openCalloutEditor(
  view: EditorView,
  index: number,
  options?: EditorDecorationsOptions,
): void {
  // 先落定任何打开的高亮块，且要在解析 DOM 之前：flush 派发可能重建本 widget，
  // 那样会摘掉更早解析出的卡片。
  flushCalloutEdits(view);

  const card = liveCard(view, index);
  if (!card) return;
  const existing = card.querySelector<HTMLElement>(".cm-callout-editor");
  if (existing) {
    const nested = EditorView.findFromDOM(existing);
    if (nested) {
      nested.focus();
      calloutMenuOpeners.get(card)?.();
    }
    return;
  }

  const block = findCalloutBlocks(view.state.doc.toString())[index];
  if (!block) return;

  const contentEl = card.querySelector<HTMLElement>(".cm-callout-content");
  const host = document.createElement("div");
  host.className = "cm-callout-editor";
  host.setAttribute("data-testid", "cm-callout-editor");
  contentEl?.setAttribute("hidden", "");
  card.appendChild(host);

  const handle: ContainerEditorHandle = openContainerEditor({
    host,
    doc: block.content,
    extensions: buildContainerEditorExtensions(options),
  });
  const nested = handle.getView();
  if (options?.pickMediaFile) registerPickMediaFile(nested, options.pickMediaFile);
  nested.focus();
  const end = nested.state.doc.length;
  nested.dispatch({ selection: { anchor: end } });

  const currentHost = (): HTMLElement => nested.dom.parentElement ?? host;
  let closed = false;

  const close = (): void => {
    if (closed) return;
    closed = true;
    handle.destroy();
    calloutMenuOpeners.delete(card);
    host.remove();
    contentEl?.removeAttribute("hidden");
    // WKWebView 在裁剪（filter 重栅格化）后可能把标注正文的旧文字色瓦片留在屏幕上，
    // 直到下一次重绘才刷新（用户看到「颜色未及时恢复」）。移除 hidden 后对正文强制
    // 重栅格化一次，冲掉陈旧色瓦片：本帧以 blur(0px) 栅格化，下一帧清回。
    if (contentEl) {
      contentEl.style.filter = "blur(0px)";
      requestAnimationFrame(() => {
        if (contentEl.isConnected) contentEl.style.filter = "";
      });
    }
  };
  const commit = (): void => {
    if (closed || !nested.dom.isConnected) return;
    markCalloutDirty(view, index, { content: handle.commit() });
    flushCalloutEdits(view);
    close();
  };

  calloutMenuOpeners.set(card, () => {
    openCalloutContextMenu(view, nested, currentHost(), getCalloutCommands());
  });

  // Esc 取消：嵌套视图的 keymap 不拦 Esc（菜单关闭由 slashKeymap 处理），
  // 这里在视图层拦截，取消不入库。菜单开着时让 slashKeymap 先收菜单。
  nested.contentDOM.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (isSlashMenuOpen(view)) {
      slashMenuClose(view);
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    clearCalloutDirty(view, index);
    close();
  });
  // 失焦提交：嵌套视图失去焦点即落定（与 textarea 版 blur 语义一致）。
  // blur 不冒泡，但会在 view.dom 上捕获到（contentDOM 是其后代）。
  // 失焦提交：嵌套视图失去焦点即落定（与 textarea 版 blur 语义一致）。
  // blur 不冒泡，但会在 view.dom 上捕获到（contentDOM 是其后代）。
  //
  // 延迟到下一帧再判定：点表格单元格时焦点只是移到容器内部的单元格输入层
  // （`.cm-table-cell-input`），blur 落地瞬间 activeElement 仍是 body，事件本身
  // 区分不出「离开容器」与「移到容器内控件」。rAF 时新焦点已就位，仍在卡片内
  // 就不提交——否则容器会把刚点开的单元格输入层当成离开而拆掉编辑器。
  nested.dom.addEventListener(
    "blur",
    (event) => {
      // relatedTarget 是浏览器给出的「新焦点」：优先用它判定，比 rAF 时读
      // activeElement 更准（jsdom 里 CM6 会把 activeElement 抢回嵌套 contentDOM）。
      const related = (event as FocusEvent).relatedTarget as Node | null;
      window.requestAnimationFrame(() => {
        if (calloutBlurSuppressed) return;
        if (!nested.dom.isConnected) return;
        const ae = document.activeElement as Element | null;
        // 1) 焦点仍在卡片内（related 优先，其次 rAF 时的 activeElement）。
        if (related ? card.contains(related) : card.contains(ae)) return;
        // 2) 焦点落在编辑器浮层里（图片工具条 / 裁剪 / 描述 / 斜杠菜单 / 表格单元格
        //    输入层）——仍在同一次编辑会话内，提交会拆掉用户正操作的浮层。
        if (ae instanceof Element && ae.closest(EDITOR_OVERLAY_SELECTOR)) return;
        // 3) 焦点落到 body / null：重建瞬态失焦与「点到容器外的非可聚焦元素」
        //    （标题栏、空白）在事件层面无法区分。用卡片外的 pointerdown 区分：
        //    有真实按下说明用户确实离开了，提交；否则是重建瞬态，不提交。
        if ((ae === null || ae === document.body) && !pointerDownOutside(card))
          return;
        commit();
      });
    },
    true,
  );
  // 阻止嵌套视图的 mousedown 冒泡到主视图（否则主视图会把光标移进块首行）。
  nested.dom.addEventListener("mousedown", (event) => event.stopPropagation());
  // #468：空正文不能残留成一行游离的 `>`。离开卡片即落定，空提交会整段删掉正文
  // （buildCalloutMarkdown 对空内容不产出行）。
  card.addEventListener("mouseleave", () => {
    if (closed || !nested.dom.isConnected) return;
    if (nested.state.doc.toString().trim() === "") commit();
  });
}
/**
 * 打开高亮块卡片的标题行内编辑器。与正文编辑器同构：真实 `<input>` 替换标题
 * span，暂存走同一张 per-view 表，标题与正文在同一个事务里落定。CM6 可能在上次
 * 点击后重建了 widget，所以按序号从实时 DOM 解析。
 */
function openCalloutTitleEditor(view: EditorView, index: number): void {
  // 先落定任何打开的高亮块，且要在解析 DOM 之前：flush 派发可能重建本 widget，
  // 那样会摘掉更早解析出的卡片。
  flushCalloutEdits(view);

  const card = liveCard(view, index);
  if (!card) return;
  const existing = card.querySelector(
    ".cm-callout-title-editor",
  ) as HTMLInputElement | null;
  if (existing) {
    existing.focus();
    existing.select();
    return;
  }

  const block = findCalloutBlocks(view.state.doc.toString())[index];
  if (!block) return;
  const titleEl = card.querySelector<HTMLElement>(".cm-callout-title");
  if (!titleEl) return;

  const input = document.createElement("input");
  input.type = "text";
  input.className = "cm-callout-title-editor";
  input.setAttribute("data-testid", "cm-callout-title-editor");
  input.value = block.title;
  titleEl.setAttribute("hidden", "");
  // 兄弟节点而非子节点：卡片的 mousedown 路由用 `closest('.cm-callout-title')`
  // 命中标题，嵌套 input 会让它继续命中。
  titleEl.after(input);
  input.focus();
  input.select();

  let composing = false;
  const teardown = (): void => {
    input.remove();
    titleEl.removeAttribute("hidden");
  };
  const commit = (): void => {
    if (!input.isConnected) return;
    markCalloutDirty(view, index, { title: input.value });
    flushCalloutEdits(view);
    teardown();
  };

  input.addEventListener("input", () =>
    markCalloutDirty(view, index, { title: input.value }),
  );
  input.addEventListener("compositionstart", () => {
    composing = true;
  });
  input.addEventListener("compositionend", () => {
    composing = false;
    markCalloutDirty(view, index, { title: input.value });
  });
  input.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      commit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      clearCalloutDirty(view, index);
      teardown();
    }
  });
  input.addEventListener("blur", () => {
    if (!composing) commit();
  });
  input.addEventListener("mousedown", (event) => event.stopPropagation());
}

/**
 * 指针按在所有卡片之外时落定暂存高亮块。捕获阶段，这样即使某个卡片的监听
 * 阻止了冒泡也照样触发。
 */
function wireExternalFlush(view: EditorView): void {
  if (externalFlushWired.has(view)) return;
  externalFlushWired.add(view);
  view.dom.addEventListener(
    "mousedown",
    (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.(".cm-callout")) return;
      flushCalloutEdits(view);
    },
    true,
  );
}

// --- Callout widget -----------------------------------------------------------

class CalloutWidget extends WidgetType {
  private view: EditorView | null = null;

  constructor(
    readonly index: number,
    /** 源码块起点；参与 eq，位置移动时强制重建 DOM 以刷新 data-callout-from。 */
    readonly sourceFrom: number,
    readonly type: string,
    readonly label: string,
    readonly tone: string,
    readonly icon: string,
    readonly title: string,
    readonly content: string,
    readonly fold: "+" | "-" | "",
    readonly attrs: CalloutAttrs = {},
    private readonly options?: EditorDecorationsOptions,
  ) {
    super();
  }

  /**
   * 纯高亮（`[!highlight]`）：与 13 类语义标注分家，走无标题栏的荧光笔分支。
   * 仍解析为 callout、仍写 `> [!highlight]`，只是渲染不套卡片头。
   */
  private get isMark(): boolean {
    return this.type === "highlight";
  }

  toDOM(view?: EditorView): HTMLElement {
    this.view = view ?? null;
    const container = document.createElement("div");
    container.className = "cm-callout";
    container.classList.add(`cm-callout-tone-${this.tone}`);
    if (this.isMark) container.classList.add("cm-callout-mark");
    if (this.fold) container.setAttribute("data-fold", this.fold);
    const vars = this.isMark
      ? highlightCssVars(this.attrs)
      : calloutCssVars(this.attrs);
    if (vars.bg) container.style.setProperty("--callout-bg", vars.bg);
    if (vars.border)
      container.style.setProperty("--callout-border", vars.border);
    if (vars.text) container.style.setProperty("--callout-text", vars.text);
    // emoji 优先取首行属性（重启后仍在）；会话覆盖表只用于兼容旧路径。
    const emoji =
      this.attrs.emoji ??
      (view
        ? getCalloutEmojiOverride(view, this.index, this.type)
        : undefined) ??
      this.icon;
    container.setAttribute("data-callout-emoji", emoji);
    // #468：徽标已移除，卡片改为用 data 携带类型。
    container.setAttribute("data-callout-type", this.type);
    // 源码块起点：`posAtDOM` 在部分布局下不可靠，交互时用它把 DOM 卡片映射回
    // 文档位置（#1719 随机改错块）。必须来自构造参数而非运行时再查——eq 不比较
    // 位置时 CM 会复用旧 DOM，位置随前文编辑漂移后属性就成了过期值。
    container.dataset.calloutFrom = String(this.sourceFrom);
    container.setAttribute("aria-label", this.label);

    if (view) {
      wireExternalFlush(view);
      const index = this.index;
      const defaultEmoji = this.icon;
      // 卡片替换了整个块，所以它自己接管指针事件。下一帧打开行内编辑器：CM6
      // 在 mousedown 捕获期重建本 widget，会摘掉事件目标。按在头部 emoji 上
      // 打开取色器，而不是文本编辑器。
      container.addEventListener("mousedown", (event) => {
        // 正文编辑器打开后，按在它内部必须保留浏览器原生光标落点——取消并重
        // 聚焦会把光标重置到值开头（#496）。
        if (
          event.target instanceof Element &&
          event.target.closest(".cm-callout-editor") !== null
        ) {
          return;
        }
        // 显示态媒体：放行原生控件（播放/进度/音量），不被拦成「进编辑」。
        if (
          event.target instanceof Element &&
          event.target.closest("video, audio") !== null
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const onEmoji =
          event.target instanceof Element &&
          event.target.closest(".cm-callout-icon") !== null;
        const onHeader =
          event.target instanceof Element &&
          event.target.closest(".cm-callout-header") !== null;
        const onTitle =
          (event.target instanceof Element &&
            event.target.closest(".cm-callout-title") !== null) ||
          (onHeader && !this.title);
        const open = (): void => {
          if (onEmoji) {
            flushCalloutEdits(view);
            openCalloutEmojiPicker(view, index, defaultEmoji, this.type);
          } else if (onTitle) {
            openCalloutTitleEditor(view, index);
          } else {
            openCalloutEditor(view, index, this.options);
          }
        };
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(open);
        } else {
          open();
        }
      });
    }

    // 纯高亮没有标题栏（类型名/折叠都不建），但保留 emoji 按钮（豆包同款：
    // 块内左上角一个可点 emoji，可开取色器换图）；无标题槽。
    if (this.isMark) {
      const markHeader = document.createElement("div");
      markHeader.className = "cm-callout-header cm-callout-header-mark";

      const markIcon = document.createElement("span");
      markIcon.className = "cm-callout-icon";
      markIcon.setAttribute("data-testid", "cm-callout-emoji-btn");
      markIcon.setAttribute("data-callout-emoji", emoji);
      markIcon.setAttribute("role", "button");
      markIcon.setAttribute("tabindex", "0");
      markIcon.setAttribute("aria-label", "更改 emoji");
      markIcon.title = "更改 emoji";
      markIcon.textContent = emoji;
      if (view) {
        const idx = this.index;
        const defaultEmoji = this.icon;
        markIcon.addEventListener("keydown", (event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          event.stopPropagation();
          flushCalloutEdits(view);
          openCalloutEmojiPicker(view, idx, defaultEmoji, this.type);
        });
      }
      markHeader.appendChild(markIcon);
      container.appendChild(markHeader);
    }

    if (!this.isMark) {
      const header = document.createElement("div");
      header.className = "cm-callout-header";

      const iconEl = document.createElement("span");
      iconEl.className = "cm-callout-icon";
      iconEl.setAttribute("data-testid", "cm-callout-emoji-btn");
      iconEl.setAttribute("data-callout-emoji", emoji);
      iconEl.setAttribute("role", "button");
      iconEl.setAttribute("tabindex", "0");
      iconEl.setAttribute("aria-label", "更改 emoji");
      iconEl.title = "更改 emoji";
      iconEl.textContent = emoji;
      if (view) {
        const index = this.index;
        const defaultEmoji = this.icon;
        // 与鼠标路径的键盘等价；焦点留在（重建后的）卡片上。
        iconEl.addEventListener("keydown", (event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          event.stopPropagation();
          flushCalloutEdits(view);
          openCalloutEmojiPicker(view, index, defaultEmoji, this.type);
        });
      }
      header.appendChild(iconEl);

      // #468：头部只显示前置 emoji。类型徽标与「添加标题」占位是用户要求移除的
      // 重复装饰；标题槽仍是空的（可点）元素，让标题保持可达（#451）且不印任何文字。
      const titleEl = document.createElement("span");
      titleEl.className = "cm-callout-title";
      if (this.title) titleEl.textContent = this.title;
      if (!this.title) titleEl.setAttribute("data-callout-empty-title", "true");
      header.appendChild(titleEl);

      container.appendChild(header);
    }

    if (this.content) {
      const contentEl = document.createElement("div");
      contentEl.className = "cm-callout-content cm-rendered-md";
      // widget 拿不到 CM6 装饰，所以正文走容器内容的 DOM 孪生渲染（标题 / 列表 /
      // 引用 / 表格 / 行内同一套语言）；逐行贴源码会让 `>` 与 `| |` 在退出编辑后
      // 露出来。
      contentEl.replaceChildren(
        renderBlockDom(this.content, {
          ...this.options,
          mediaFromBase: this.sourceFrom,
        }),
      );
      container.appendChild(contentEl);
    }

    container.appendChild(this.buildAddHandle(view, container));
    return container;
  }

  eq(other: CalloutWidget): boolean {
    return (
      this.index === other.index &&
      this.sourceFrom === other.sourceFrom &&
      this.type === other.type &&
      this.label === other.label &&
      this.tone === other.tone &&
      this.icon === other.icon &&
      this.title === other.title &&
      this.content === other.content &&
      this.fold === other.fold &&
      this.attrs.bg === other.attrs.bg &&
      this.attrs.border === other.attrs.border &&
      this.attrs.text === other.attrs.text
    );
  }

  get estimatedHeight(): number {
    return 60;
  }

  /**
   * 内容区「+」新增手柄（#743 / A-4.5）：贴内容区左缘外侧、纵向居中，与分栏手柄
   * 同款形态（16×16、圆角 3px）。悬停卡片才显示；点击打开正文编辑器并以非查询
   * 模式打开菜单。
   */
  private buildAddHandle(
    view: EditorView | undefined,
    container: HTMLElement,
  ): HTMLElement {
    const handle = document.createElement("div");
    handle.className = "cm-callout-add-handle";
    handle.setAttribute("data-testid", "cm-callout-add-handle");
    handle.title = "新增内容";
    handle.replaceChildren(renderIcon("AddOutlined"));
    if (!view) return handle;

    const position = (): void => {
      const area = calloutContentArea(container);
      const containerRect = container.getBoundingClientRect();
      const style = window.getComputedStyle(container);
      const borderLeft = Number.parseFloat(style.borderLeftWidth) || 0;
      const borderTop = Number.parseFloat(style.borderTopWidth) || 0;
      handle.style.left = `${
        area.left - containerRect.left - borderLeft - 16
      }px`;
      handle.style.top = `${
        area.top - containerRect.top - borderTop + area.height / 2
      }px`;
    };
    container.addEventListener("mouseenter", position, { passive: true });
    container.addEventListener("mousemove", position, { passive: true });
    handle.addEventListener("mousedown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const opener = calloutMenuOpeners.get(container);
      if (opener) {
        opener();
        return;
      }
      openCalloutEditor(view, this.index, this.options);
    });
    return handle;
  }

  /**
   * widget 消失（高亮块被删、模式切换拆除视图）时丢掉它拥有的上下文菜单，避免
   * 孤儿面板浮在别的视图上。
   */
  destroy(): void {
    if (!this.view) return;
    releaseInsertMenu(this.view, "context");
  }
}

// --- Callout 解析 -------------------------------------------------------------

/**
 * 匹配高亮块首行的正则：`> [!TYPE][+-]?{属性块}? 可选标题`。
 * 捕获：(1) 类型（大小写不敏感）、(2) 折叠指示（+/-/空）、(3) 属性块（含 `{}`）、
 * (4) 可选标题。
 */
const CALLOUT_OPEN_RE = /^>\s*\[!([A-Za-z]+)\]([+-]?)(\{[^}]*\})?\s*(.*)$/;

/** 匹配续行：`> 可选内容`。 */
const CALLOUT_LINE_RE = /^>\s?(.*)$/;

interface CalloutBlock {
  from: number;
  to: number;
  type: string;
  /** 源码里的原始大小写 token，写回时原样保留（避免打开卡片就改写文档）。 */
  typeRaw: string;
  title: string;
  content: string;
  fold: "+" | "-" | "";
  attrs: CalloutAttrs;
  attrsRaw: string;
}

export function findCalloutBlocks(docText: string): CalloutBlock[] {
  const blocks: CalloutBlock[] = [];
  const lines = docText.split("\n");
  const lineStarts = new Array<number>(lines.length);
  let offset = 0;
  for (let index = 0; index < lines.length; index += 1) {
    lineStarts[index] = offset;
    offset += lines[index].length + 1;
  }

  let i = 0;
  while (i < lines.length) {
    const openMatch = CALLOUT_OPEN_RE.exec(lines[i]);
    if (openMatch) {
      const typeRaw = openMatch[1];
      const type = typeRaw.toLowerCase();
      const fold = (openMatch[2] as "+" | "-") || "";
      const attrsRaw = openMatch[3] ?? "";
      const attrs = parseCalloutAttrs(attrsRaw);
      const title = openMatch[4].trim();

      const typeInfo = resolveCalloutType(type);
      if (!typeInfo) {
        i++;
        continue;
      }

      const from = lineStarts[i];

      const contentLines: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const lineMatch = CALLOUT_LINE_RE.exec(lines[j]);
        if (lineMatch) {
          if (lines[j].startsWith(">")) {
            // 检查这行是不是新的高亮块首行——是就停止收集当前块。防止相邻
            // 高亮块被合并。
            if (CALLOUT_OPEN_RE.test(lines[j])) {
              break;
            }
            contentLines.push(lineMatch[1]);
            j++;
          } else {
            break;
          }
        } else {
          break;
        }
      }

      const to = lineStarts[j - 1] + lines[j - 1].length;

      blocks.push({
        from,
        to,
        type,
        typeRaw,
        title,
        content: contentLines.join("\n"),
        fold,
        attrs,
        attrsRaw,
      });

      i = j;
    } else {
      i++;
    }
  }

  return blocks;
}

// --- 公共 API -----------------------------------------------------------------

/**
 * 为给定文档文本生成高亮块装饰。即使块活跃，卡片也保持渲染——高亮块绝不塌缩成
 * `> [!TYPE]` 源码（D5/D7）；编辑发生在卡片内联。
 */
export function createCalloutDecorations(
  docText: string,
  _activeFrom: number = -1,
  _activeTo: number = -1,
  options?: EditorDecorationsOptions,
): Range<Decoration>[] {
  const decorations: Range<Decoration>[] = [];

  findCalloutBlocks(docText).forEach((block, index) => {
    const typeInfo = resolveCalloutType(block.type);
    if (!typeInfo) return;

    decorations.push(
      Decoration.replace({
        widget: new CalloutWidget(
          index,
          block.from,
          block.type,
          typeInfo.label,
          typeInfo.tone,
          typeInfo.icon,
          block.title,
          block.content,
          block.fold,
          block.attrs,
          options,
        ),
        inclusive: true,
      }).range(block.from, block.to),
    );
  });

  return decorations;
}
