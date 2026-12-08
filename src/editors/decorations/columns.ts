/* 分栏布局 widget（移植自 md-bundle packages/editor/src/decorations/columns.ts）。
 *
 * 把 Pandoc 围栏 div `::: {.col-N}` 渲染成编辑态真实的多栏布局，对齐预览的
 * `.layout-col-N`。
 *
 * 模型参照参考产品：分栏是显式容器，每栏持有自己的内容块，栏宽是加总为 100 的
 * 百分比。整个围栏 div（含 `:::` 标记）被一个 widget 替换，所以原始标记在布局
 * 渲染时不显示。
 *
 * 相邻栏之间有一个可拖拽的 gutter：悬停显示 `col-resize` 光标并高亮该线；拖拽把
 * 宽度写回源码，作为首行围栏上的 `cols:` 百分比属性。
 */
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { StateEffect, type Range } from "@codemirror/state";
import {
  getSlashCommands,
  isSlashMenuOpen,
  openContextMenu,
  registerPickMediaFile,
  releaseInsertMenu,
  slashMenuClose,
  type SlashCommand,
} from "../slash";
import { renderIcon } from "../icons";
import { renderBlockDom } from "./block-dom";
import { parseColumns as parseBlockTreeColumns } from "../block-tree/index";
import type { GridNode } from "../block-tree/index";
import {
  buildContainerEditorExtensions,
  openContainerEditor,
  type ContainerEditorHandle,
} from "../container-editor";
import type { EditorDecorationsOptions } from "./index";

const OPEN_RE = /^ {0,3}:::\s*\{([^}]*)\}\s*$/;
const CLOSE_RE = /^ {0,3}:::\s*$/;
const COLS_ATTR_RE = /(?:^|\s)cols:([0-9]+(?:,[0-9]+)*)(?=[\s}]|$)/;

const MIN_COLUMN_PERCENT = 10;

export interface ColumnBlock {
  /** 整个围栏 div 的范围，含标记。 */
  from: number;
  to: number;
  /** 首行围栏的范围，用于改写 `cols:`。 */
  openFrom: number;
  openTo: number;
  /** 首行围栏原文（`::: {.col-N cols:…}`）——内容匹配的锚点。 */
  openText: string;
  count: number;
  /** 百分比宽度；源码没声明时为 null（等分）。 */
  widths: number[] | null;
  /** 围栏内每个顶层块，按源码顺序。 */
  cells: { from: number; to: number; text: string }[];
}

/**
 * 从补齐后的单元格列表重建分栏块。
 *
 * GFM/Pandoc 围栏 div 没有放空栏的槽位：`splitCells` 只返回含非空白的内容块，
 * 所以空栏在源码里根本不存在。因此编辑空栏必须用补齐后的列表重写围栏 div（空
 * 单元格变成 `:::` 标记之间的空段）。
 *
 * 重写保持首/尾围栏行逐字节不变，只动内部段。
 */
function rebuildColumns(
  docText: string,
  block: ColumnBlock,
  cells: string[],
): string | null {
  const text = docText.slice(block.from, block.to);
  const lines = text.split("\n");
  if (lines.length < 2) return null;
  const openLine = lines[0];
  const closeLine = lines[lines.length - 1];
  // 嵌套围栏：拒绝而不是篡改我们没建模的结构。
  if (
    lines.slice(1, -1).some((line) => OPEN_RE.test(line) || CLOSE_RE.test(line))
  )
    return null;
  const padded = Array.from({ length: block.count }, (_, i) =>
    (cells[i] ?? "").replace(/\n{3,}/g, "\n\n"),
  );
  return [openLine, "", padded.join("\n\n"), "", closeLine].join("\n");
}

/**
 * 已打开的就地编辑器 → 以「+」手柄的非查询模式打开菜单的回调。
 *
 * 手柄点击时若该栏编辑器已开着，直接复用它的菜单入口，避免开第二个 textarea。
 */
const columnMenuOpeners = new WeakMap<HTMLElement, () => void>();

/** 源码里缺失的单元格（围栏内没有对应段落）。 */
function missingCell(block: ColumnBlock): {
  from: number;
  to: number;
  text: string;
} {
  return { from: block.openTo, to: block.openTo, text: "" };
}

/**
 * 打开分栏就地编辑器的「+」手柄菜单（非查询模式）。
 *
 * 嵌套视图自带 `slashKeymap()`，键入 `/` 由它自己处理；这里只服务手柄：在嵌套
 * 视图光标处零宽插入，取消无副作用。
 */
export function openColumnContextMenu(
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

/**
 * 栏内就地编辑器（#450）。
 *
 * widget 替换了整个围栏 div，所以把 CM6 光标「放进某一栏」是不可能的：widget
 * 内的任何坐标都映射回块首行。栏正文里嵌一个真实的 CM6 `EditorView`（复用正文
 * 同款扩展）是在用户点击处输入的唯一办法；落定时通过重建围栏 div 写回。
 *
 * 提交语义与 textarea 版一致：**只在关闭时**（blur / Esc 取消不入库）用内容指纹
 * 定位并重建围栏，其余字节不变；打字期间不实时写回主文档（避免高频位移）。
 */
function openColumnEditor(
  view: EditorView,
  blockFrom: number,
  index: number,
  host: HTMLElement,
  initial: string,
  key: ColumnContentKey,
  options: EditorDecorationsOptions | undefined,
  openHandleMenu = false,
): void {
  // 稳定外层包裹：CM6 在 focus / 主题更新时会重写 view.dom 的 className
  // （`updateAttrs` 用 `setAttribute("class", "cm-editor cm-focused …")`），
  // 直接往 view.dom 追加 `cm-column-editor` 会被冲掉，`.cm-column-editor`
  // 选择器随之全失效。参照 callout.ts 的 wrapper 范式：包裹层带类名与
  // data-testid，嵌套视图挂在包裹内，类名永不丢失。
  const wrap = host.querySelector<HTMLElement>(".cm-column-editor");
  if (wrap) {
    const nested = EditorView.findFromDOM(
      wrap.querySelector<HTMLElement>(".cm-editor") ?? wrap,
    );
    if (nested) {
      activeColumnView = nested;
      nested.focus();
      if (openHandleMenu) columnMenuOpeners.get(host)?.();
    }
    return;
  }
  // 就地编辑器与栏正文同占一格：不摘掉静态文本会重复显示同一段文字（A-4.1）。
  // 快照子节点而不是 textContent——栏正文现在是块级渲染结果，文本还原会让
  // Esc 取消后标题 / 列表退回源码格式。
  const restoreNodes = Array.from(host.childNodes);
  host.replaceChildren();

  const editorWrap = document.createElement("div");
  editorWrap.className = "cm-column-editor";
  editorWrap.setAttribute("data-testid", "cm-column-editor");
  host.appendChild(editorWrap);

  const handle: ContainerEditorHandle = openContainerEditor({
    host: editorWrap,
    doc: initial,
    extensions: buildContainerEditorExtensions(options),
  });
  const nested = handle.getView();
  if (options?.pickMediaFile) registerPickMediaFile(nested, options.pickMediaFile);
  activeColumnView = nested;
  nested.focus();
  // 光标放到文末：点击栏正文的直觉是「接着写」。
  const end = nested.state.doc.length;
  nested.dispatch({ selection: { anchor: end } });

  const slotKey = slotKeyOf(key, index);
  openColumnEditors.set(slotKey, { view, handle, index, wrap: editorWrap });
  const currentHost = (): HTMLElement => nested.dom.parentElement ?? host;

  let closed = false;

  const closeEditor = (refresh: boolean): void => {
    if (closed) return;
    closed = true;
    const live = currentHost();
    handle.destroy();
    editorWrap.remove();
    live.replaceChildren(...restoreNodes);
    live.removeAttribute("data-editing");
    columnMenuOpeners.delete(live);
    columnMenuOpeners.delete(host);
    if (openColumnEditors.get(slotKey)?.handle === handle) {
      openColumnEditors.delete(slotKey);
    }
    if (activeColumnView === nested) activeColumnView = null;
    if (refresh && !columnsRebuildFrozen()) refreshColumns(view);
  };
  // 匹配失败兜底：把嵌套文档按块级渲染回填宿主（不丢字、不退纯文本），
  // 不强制刷新——刷新会用文档内容盖掉刚回填的文本。
  const restoreFallback = (): void => {
    if (closed) return;
    closed = true;
    const text = handle.commit();
    const live = currentHost();
    handle.destroy();
    editorWrap.remove();
    live.replaceChildren(
      renderBlockDom(text, { ...options, mediaFromBase: blockFrom }),
    );
    live.removeAttribute("data-editing");
    columnMenuOpeners.delete(live);
    columnMenuOpeners.delete(host);
    if (openColumnEditors.get(slotKey)?.handle === handle) {
      openColumnEditors.delete(slotKey);
    }
    if (activeColumnView === nested) activeColumnView = null;
    showColumnToast("未能定位分栏，已把文本保留在该栏");
    view.focus();
  };
  const commit = (): void => {
    if (closed || !nested.dom.isConnected) return;
    const value = handle.commit().trim();
    const docText = view.state.doc.toString();
    const block = findColumnBlockByContent(docText, key, blockFrom);
    if (!block) {
      restoreFallback();
      return;
    }
    closeEditor(false);
    const cells = Array.from({ length: block.count }, (_, i) =>
      (block.cells[i]?.text ?? "").trim(),
    );
    cells[index] = value;
    const next = rebuildColumns(docText, block, cells);
    if (next === null) return;
    view.dispatch({
      changes: { from: block.from, to: block.to, insert: next },
    });
    if (block.from !== blockFrom) {
      showColumnToast("分栏位置已变化，内容已保留");
    }
    view.focus();
  };
  columnMenuOpeners.set(host, () => {
    openColumnContextMenu(view, nested, currentHost(), getSlashCommands());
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
    closeEditor(true);
  });
  // 失焦提交：嵌套视图失去焦点即落定（与 textarea 版 blur 语义一致）。
  // blur 不冒泡，但会在 view.dom 上捕获到（contentDOM 是其后代）。
  //
  // 位移重建（noteColumnDocChanged）会置 blurSuppressed 并安排 rAF 复位；真实
  // 失焦与动态 blur 无法从事件本身区分，所以统一延迟到下一帧提交：动态 blur
  // 的 rAF 复位先跑，若视图已重新聚焦则放弃提交；真实失焦则视图仍失焦，提交。
  nested.dom.addEventListener(
    "blur",
    (event) => {
      // relatedTarget 是浏览器给出的「新焦点」：优先用它判定，比 rAF 时读
      // activeElement 更准（jsdom 里 CM6 会把 activeElement 抢回嵌套 contentDOM）。
      const related = (event as FocusEvent).relatedTarget as Node | null;
      window.requestAnimationFrame(() => {
        if (blurSuppressed) return;
        if (!nested.dom.isConnected) return;
        const ae = document.activeElement as Element | null;
        // 1) 焦点仍在容器内（related 优先，其次 rAF 时的 activeElement）——点表格
        //    单元格时焦点只是移到栏内的单元格输入层，容器会把刚点开的输入层当成
        //    离开而拆掉编辑器。
        if (related ? editorWrap.contains(related) : editorWrap.contains(ae)) return;
        // 2) 焦点落在编辑器浮层里（图片工具条 / 裁剪 / 描述 / 斜杠菜单 / 表格单元格
        //    输入层）——仍在同一次编辑会话内，提交会拆掉用户正操作的浮层。
        if (ae instanceof Element && ae.closest(EDITOR_OVERLAY_SELECTOR)) return;
        // 3) 焦点落到 body / null：重渲染瞬态失焦与「点到容器外的非可聚焦元素」
        //    （标题栏、空白）在事件层面无法区分——两者 blur 的 relatedTarget 都是
        //    null、rAF 时 activeElement 都是 body。用容器外的 pointerdown 区分：
        //    有真实按下说明用户确实离开了，提交；否则是重建瞬态，不提交。
        if ((ae === null || ae === document.body) && !pointerDownOutside(editorWrap))
          return;
        commit();
      });
    },
    true,
  );
  // 阻止嵌套视图的 mousedown 冒泡到主视图（否则主视图会把光标移进块首行）。
  nested.dom.addEventListener("mousedown", (event) => event.stopPropagation());
  if (openHandleMenu) {
    openColumnContextMenu(view, nested, currentHost(), getSlashCommands());
  }
}

/** 分栏容器的只读视图：`ColumnsWidget` 与容器内容区（`renderBlockDom`）共用。 */
export interface ColumnShellBlock {
  count: number;
  widths: number[] | null;
  cells: { text: string }[];
}

/** 块树网格 → 只读骨架：栏切分 / 宽度 / 栏正文的唯一映射（顶层与容器内容区共用）。 */
export function columnShellFromGrid(grid: GridNode): ColumnShellBlock {
  const widths = grid.ratios
    ? grid.ratios.map((r) => Math.round(r * 100))
    : null;
  return {
    count: grid.count,
    widths,
    cells: grid.columns.map((column) => ({
      text: column.blocks.map((block) => block.text).join("\n\n"),
    })),
  };
}

/**
 * 建分栏容器的静态骨架（栏 + gutter），不含「+」手柄与就地编辑。
 *
 * `ColumnsWidget.toDOM` 在此之上补交互；容器显示态（引用 / 标注内容区）只要
 * 骨架——点击整个容器进嵌套 CM6，编辑由嵌套视图的 `createColumnsDecorations`
 * 接管。栏正文统一走 `renderBlockDom`，与顶层分栏同一条渲染语言。
 */
export function buildColumnShell(
  block: ColumnShellBlock,
  options?: EditorDecorationsOptions,
): HTMLElement {
  const widths = resolveWidths(block);
  const container = document.createElement("div");
  container.className = "cm-columns";
  container.classList.add(`cm-columns-${block.count}`);
  container.setAttribute("data-testid", "cm-columns");
  container.style.display = "flex";
  container.style.alignItems = "stretch";

  // 即使块为空也渲染 `count` 栏：刚插入的 `::: {.col-N}` 还没有单元格，
  // 零子元素容器不可见。缺失的单元格变成空占位。
  for (let index = 0; index < block.count; index++) {
    if (index > 0) container.appendChild(buildColumnGutter(index));
    const cell = block.cells[index] ?? { text: "" };
    container.appendChild(
      buildShellColumn(cell, index, widths[index] ?? 100 / block.count, options),
    );
  }
  return container;
}

function buildShellColumn(
  cell: { text: string },
  index: number,
  percent: number,
  options?: EditorDecorationsOptions,
): HTMLElement {
  const col = document.createElement("div");
  col.className = "cm-column";
  col.dataset.col = String(index);
  col.style.flex = `0 0 calc(${percent}% - 8px)`;
  col.style.minWidth = "0";

  const body = document.createElement("div");
  body.className = "cm-column-body cm-rendered-md";
  body.replaceChildren(renderBlockDom(cell.text, options));
  if (!cell.text) body.dataset.placeholder = "输入内容…";
  col.appendChild(body);
  return col;
}

/**
 * 只读骨架的栏间分隔（无拖拽）：不带 `col-resize` 光标，避免「看着能拖其实不能」
 * 的交互误导。顶层分栏的拖拽 gutter 是 `ColumnsWidget.buildGutter`，两者不同。
 */
function buildColumnGutter(index: number): HTMLElement {
  const gutter = document.createElement("div");
  gutter.className = "cm-column-gutter cm-column-gutter-static";
  gutter.dataset.index = String(index);
  const line = document.createElement("div");
  line.className = "cm-column-gutter-line";
  gutter.appendChild(line);
  return gutter;
}

/** `count` 栏的等分百分比（余数均匀摊）。 */
function equalWidths(count: number): number[] {
  const base = Math.floor(100 / count);
  const remainder = 100 - base * count;
  return Array.from(
    { length: count },
    (_, i) => base + (i < remainder ? 1 : 0),
  );
}

/** 要渲染的宽度：声明了合法 `cols:` 就用它，否则等分。 */
function resolveWidths(block: ColumnShellBlock): number[] {
  if (block.widths && block.widths.length === block.count) return block.widths;
  return equalWidths(block.count);
}

/**
 * 解析文档里的分栏围栏（`::: {.col-N}`）→ 编辑态 `ColumnBlock`。
 *
 * 单元格派生走块树 `parseColumns`（`../block-tree/index`）：围栏内层按顶层块
 * 切分，代码块 / 表格内部的空行不再把一个块切成两个单元格（旧 `splitCells`
 * 空行正则会跨栏串位）。块 i → 栏 i，溢出并入末栏；缺块补空栏。
 */
function parseColumns(docText: string): ColumnBlock[] {
  return parseBlockTreeColumns(docText).map((grid) => {
    // 块树 ratios 是归一分数（0-1）；ColumnBlock.widths 沿用旧的百分比语义
    // （40/60），乘 100 还原，保持 widget 与写回路径不变。
    const widths = grid.ratios
      ? grid.ratios.map((r) => Math.round(r * 100))
      : null;
    const cells = grid.columns.map((column) => {
      // 一栏可能含多个溢出块：按源码顺序拼回一段，保持既有 widget/写回模型。
      const text = column.blocks.map((block) => block.text).join("\n\n");
      const first = column.blocks[0];
      const last = column.blocks[column.blocks.length - 1];
      return {
        from: first ? first.from : grid.openTo,
        to: last ? last.to : grid.openTo,
        text,
      };
    });
    return {
      from: grid.from,
      to: grid.to,
      openFrom: grid.openFrom,
      openTo: grid.openTo,
      openText: grid.openText,
      count: grid.count,
      widths,
      cells,
    };
  });
}

/**
 * 分栏块的内容键：文档位移后定位目标栏的稳定指纹。
 *
 * 不用 `from` 偏移（会随编辑漂移），用首行围栏原文 + 列数 + 各栏内容。首行
 * 已含 `cols:` 属性串，因此属性串歧义时内容仍能区分同属性的两个分栏块。
 */
export interface ColumnContentKey {
  readonly openLine: string;
  readonly count: number;
  readonly cells: readonly string[];
}

/** 取一个分栏块的内容键。 */
export function columnContentKey(block: ColumnBlock): ColumnContentKey {
  return {
    openLine: block.openText,
    count: block.count,
    cells: block.cells.map((cell) => cell.text.trim()),
  };
}

function contentKeyEquals(a: ColumnContentKey, b: ColumnContentKey): boolean {
  return (
    a.openLine === b.openLine &&
    a.count === b.count &&
    a.cells.length === b.cells.length &&
    a.cells.every((cell, i) => cell === b.cells[i])
  );
}

/**
 * 按内容键在文档里定位分栏块。
 *
 * 命中多个（同文重复块）时取 `from` 离 `nearFrom` 最近者；零命中返回 null，
 * 由调用方走兜底（回填宿主 + toast），绝不静默丢字。
 */
export function findColumnBlockByContent(
  docText: string,
  key: ColumnContentKey,
  nearFrom: number,
): ColumnBlock | null {
  const matches = parseColumns(docText).filter((block) =>
    contentKeyEquals(columnContentKey(block), key),
  );
  if (matches.length === 0) return null;
  return matches.reduce((best, block) =>
    Math.abs(block.from - nearFrom) < Math.abs(best.from - nearFrom)
      ? block
      : best,
  );
}

// --- 就地编辑器打开期间的 widget 冻结 ----------------------------------------

/** 关闭编辑器后强制重建分栏 widget，清掉冻结期的旧 DOM。 */
export const columnsRefresh = StateEffect.define<void>();

interface OpenColumnEditor {
  view: EditorView;
  handle: ContainerEditorHandle;
  index: number;
  /** 稳定包裹层（含 view.dom）；位移重建时整体挪回新 host。 */
  wrap: HTMLElement;
}

/**
 * 打开中的就地编辑器，按「首行围栏 + 列数 + 栏序号」登记。
 *
 * 位移引发的 widget 重建会造出新 host，按这个槽位键把原嵌套视图挪回去，
 * 输入因此不丢、窗口始终唯一。条目按视图归属，避免串扰其他编辑器实例。
 */
const openColumnEditors = new Map<string, OpenColumnEditor>();

function slotKeyOf(key: ColumnContentKey, index: number): string {
  return `${key.openLine}\u0000${key.count}\u0000${index}`;
}

function pruneOpenEditors(): void {
  for (const [slotKey, entry] of openColumnEditors) {
    if (!entry.handle.isOpen()) openColumnEditors.delete(slotKey);
  }
}

export function columnsRebuildFrozen(): boolean {
  pruneOpenEditors();
  return openColumnEditors.size > 0;
}

/**
 * 文档在编辑器打开期间位移时，CM6 会重建 / 移动 widget DOM，持有焦点的
 * 嵌套视图被动态 blur。标记这次 blur 为「非用户离开」，下一帧把焦点还回
 * 重挂后的嵌套视图。
 */
let blurSuppressed = false;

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
 * 当前持有焦点的分栏嵌套视图。
 *
 * 不用 `document.querySelector` 全局查找：多面板并存时会抢走别的视图的输入。
 */
let activeColumnView: EditorView | null = null;

export function noteColumnDocChanged(): void {
  if (!columnsRebuildFrozen()) return;
  blurSuppressed = true;
  requestAnimationFrame(() => {
    blurSuppressed = false;
    if (activeColumnView?.dom.isConnected) activeColumnView.focus();
  });
}

/** 强制重建分栏 widget（编辑器关闭后调用）。 */
export function refreshColumns(view: EditorView): void {
  view.dispatch({ effects: columnsRefresh.of(undefined) });
}

const COLUMN_TOAST_CLASS = "column-commit-toast";

/**
 * 可见提示：同一时刻只保留一条，避免成功/兜底连续触发时堆叠。
 */
function showColumnToast(message: string): void {
  document
    .querySelectorAll(`.${COLUMN_TOAST_CLASS}`)
    .forEach((el) => el.remove());
  const el = document.createElement("div");
  el.className = COLUMN_TOAST_CLASS;
  el.setAttribute("role", "status");
  el.textContent = message;
  // 视觉值全部在 editor.css 的 .column-commit-toast 规则里（设计系统 token）。
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), 2600);
}

/** 改写围栏 div 首行上的 `cols:` 属性。 */
function withColsAttr(openLine: string, widths: number[]): string {
  const attr = `cols:${widths.join(",")}`;
  if (COLS_ATTR_RE.test(openLine)) {
    // COLS_ATTR_RE 的匹配含前导分隔符；丢掉它会把属性粘到前一个 token 上
    // （`{.col-2cols:40,60}`）。
    return openLine.replace(COLS_ATTR_RE, (match) => {
      const sep = /\s/.test(match[0]) ? match[0] : "";
      return `${sep}${attr}`;
    });
  }
  return openLine.replace(/\}\s*$/, ` ${attr}}`);
}

class ColumnsWidget extends WidgetType {
  private view: EditorView | null = null;

  constructor(
    /** 分栏块序号——文档位移时保持稳定的键。 */
    readonly index: number,
    readonly block: ColumnBlock,
    /** 嵌套编辑器装配用的装饰选项（图片 / 内嵌 / mermaid 解析器）。 */
    private readonly options?: EditorDecorationsOptions,
  ) {
    super();
  }

  eq(other: ColumnsWidget): boolean {
    // 编辑器打开期间冻结本 widget 的销毁/重建：保留持有 textarea 的旧 DOM，
    // 否则位移引发的重建会摘掉输入框（双活 / 丢字）。
    if (columnsRebuildFrozen()) return true;
    return (
      this.block.count === other.block.count &&
      this.block.openText === other.block.openText &&
      JSON.stringify(resolveWidths(this.block)) ===
        JSON.stringify(resolveWidths(other.block)) &&
      JSON.stringify(this.block.cells.map((c) => c.text)) ===
        JSON.stringify(other.block.cells.map((c) => c.text))
    );
  }

  toDOM(view?: EditorView): HTMLElement {
    this.view = view ?? null;
    const widths = resolveWidths(this.block);
    const container = document.createElement("div");
    container.className = "cm-columns";
    container.classList.add(`cm-columns-${this.block.count}`);
    container.setAttribute("data-testid", "cm-columns");
    container.style.display = "flex";
    container.style.alignItems = "stretch";

    // 即使块为空也渲染 `count` 栏：刚插入的 `::: {.col-N}` 还没有单元格，
    // 零子元素容器不可见。缺失的单元格变成空占位，锚在首行围栏，这样点某栏
    // 仍能选到合理的源码范围。
    for (let index = 0; index < this.block.count; index++) {
      if (index > 0) {
        container.appendChild(this.buildGutter(view, index, widths));
      }
      const cell = this.block.cells[index] ?? missingCell(this.block);
      container.appendChild(
        this.buildColumn(
          view,
          cell,
          index,
          widths[index] ?? 100 / this.block.count,
        ),
      );
    }

    container.appendChild(this.buildAddHandle(view, container));
    return container;
  }

  /**
   * 容器「+」新增手柄（A-4.5 / D7）：贴内容区左缘外侧、纵向居中，与单元格手柄
   * 同款形态。悬停容器才显示；滑入即保持可见并打开选择菜单，移出「手柄 ∪ 菜单」
   * 后菜单消失（A-4.3）；点击同样打开该栏就地编辑器与非查询模式菜单。
   * 就地编辑器随滑入 / 点击打开后保持到提交或 Esc（与点击路径一致），不在移出时拆。
   */
  private buildAddHandle(
    view: EditorView | undefined,
    container: HTMLElement,
  ): HTMLElement {
    const handle = document.createElement("div");
    handle.className = "cm-columns-add-handle";
    handle.setAttribute("data-testid", "cm-columns-add-handle");
    handle.title = "新增内容";
    handle.replaceChildren(renderIcon("AddOutlined"));
    if (!view) return handle;

    /** 指针离开手柄 / 菜单后的宽限：够指针跨过缝隙落进菜单，又不显得拖沓。 */
    const CLOSE_DELAY_MS = 120;
    let activeCol = 0;
    let closeTimer: number | null = null;
    /** 指针是否正压在本栏「+」上：此时容器若因开编辑器重建 hover 而补发
     *  mouseenter，不得把把手重置回第 0 栏（A-4.3 的把手定位稳定性）。 */
    let handleHover = false;

    const cancelClose = (): void => {
      if (closeTimer !== null) {
        window.clearTimeout(closeTimer);
        closeTimer = null;
      }
    };
    const scheduleClose = (): void => {
      cancelClose();
      closeTimer = window.setTimeout(() => {
        closeTimer = null;
        // 编辑器已拆（Esc / 提交）时它的菜单也已消失：残留定时器不得关掉之后
        // 在别处新开的菜单。
        if (!container.querySelector(".cm-column-editor")) return;
        slashMenuClose(view);
      }, CLOSE_DELAY_MS);
    };

    const openAt = (index: number): void => {
      const body = container.querySelector<HTMLElement>(
        `.cm-column[data-col="${index}"] .cm-column-body`,
      );
      if (!body) return;
      const cell = this.block.cells[index] ?? missingCell(this.block);
      body.dataset.editing = "true";
      openColumnEditor(
        view,
        this.block.from,
        index,
        body,
        cell.text,
        columnContentKey(this.block),
        this.options,
        true,
      );
      // 菜单挂在 view.dom 上、不是 .cm-columns 的后代：指针移进去不能算离开手柄（A-4.3）。
      const menu = view.dom.querySelector<HTMLElement>(".mdb-slash-menu");
      menu?.addEventListener("pointerenter", cancelClose);
      menu?.addEventListener("pointerleave", scheduleClose);
    };

    // 把手贴悬停栏正文左缘外侧：水平方向缩进容器内，避开块手柄（其右缘在容器
    // 左边框外 4px）；垂直方向对齐该栏正文中心。
    const position = (index: number): void => {
      activeCol = index;
      const body = container.querySelector<HTMLElement>(
        `.cm-column[data-col="${index}"] .cm-column-body`,
      );
      if (!body) return;
      const containerRect = container.getBoundingClientRect();
      const bodyRect = body.getBoundingClientRect();
      const style = window.getComputedStyle(container);
      const borderLeft = Number.parseFloat(style.borderLeftWidth) || 0;
      const borderTop = Number.parseFloat(style.borderTopWidth) || 0;
      handle.style.left = `${
        bodyRect.left - containerRect.left - borderLeft - 16
      }px`;
      handle.style.top = `${
        bodyRect.top - containerRect.top - borderTop + bodyRect.height / 2
      }px`;
    };
    container.addEventListener(
      "mousemove",
      (event) => {
        const target = event.target as HTMLElement | null;
        // 只有栏正文能改 activeCol：手柄与栏间 gutter 都不属于任何栏，命中它们时
        // 保持当前栏，否则把手会跳回第 0 栏、从指针下消失（A-4.3 根因）。
        const body = target?.closest(".cm-column-body") as HTMLElement | null;
        const col = body?.closest(".cm-column") as HTMLElement | null;
        if (!col) return;
        const index = Number(col.dataset.col);
        if (Number.isFinite(index)) position(index);
      },
      { passive: true },
    );
    container.addEventListener(
      "mouseenter",
      () => {
        if (!handleHover) position(0);
      },
      { passive: true },
    );
    container.addEventListener("pointerleave", scheduleClose);

    handle.addEventListener("pointerenter", () => {
      handleHover = true;
      cancelClose();
      if (isSlashMenuOpen(view)) return;
      openAt(activeCol);
    });
    handle.addEventListener("pointerleave", () => {
      handleHover = false;
      scheduleClose();
    });
    handle.addEventListener("mousedown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      cancelClose();
      if (isSlashMenuOpen(view)) return;
      openAt(activeCol);
    });
    return handle;
  }

  private buildColumn(
    view: EditorView | undefined,
    cell: { from: number; to: number; text: string },
    index: number,
    percent: number,
  ): HTMLElement {
    const col = document.createElement("div");
    col.className = "cm-column";
    col.dataset.col = String(index);
    col.style.flex = `0 0 calc(${percent}% - 8px)`;
    col.style.minWidth = "0";

    const body = document.createElement("div");
    body.className = "cm-column-body cm-rendered-md";
    body.replaceChildren(
      renderBlockDom(cell.text, {
        ...this.options,
        mediaFromBase: this.block.from,
      }),
    );
    if (!cell.text) body.dataset.placeholder = "输入内容…";
    // 位移重建出的新 host：把原嵌套视图挪回来，保证窗口唯一且不丢输入。
    const open =
      view &&
      openColumnEditors.get(slotKeyOf(columnContentKey(this.block), index));
    if (open && open.view === view) {
      // 挪回整条包裹（含 view.dom），只挪裸 view.dom 会让 `.cm-column-editor`
      // 类再次丢在旧 host 上。
      body.replaceChildren(open.wrap);
      body.dataset.editing = "true";
      if (view) {
        columnMenuOpeners.set(body, () => {
          openColumnContextMenu(
            view,
            open.handle.getView(),
            body,
            getSlashCommands(),
          );
        });
      }
    }
    // 按下就打开本栏的就地编辑器（#450）。改为选中源码范围会把光标放到块首行，
    // 输入就落到栏外。
    if (view) {
      const blockFrom = this.block.from;
      body.addEventListener("mousedown", (event) => {
        event.preventDefault();
        event.stopPropagation();
        body.dataset.editing = "true";
        openColumnEditor(
          view,
          blockFrom,
          index,
          body,
          cell.text,
          columnContentKey(this.block),
          this.options,
        );
      });
    }
    col.appendChild(body);

    return col;
  }

  /** 栏间 gutter：悬停高亮该线，拖拽调宽（#327）。 */
  private buildGutter(
    view: EditorView | undefined,
    index: number,
    widths: number[],
  ): HTMLElement {
    const gutter = document.createElement("div");
    gutter.className = "cm-column-gutter";
    gutter.setAttribute("data-testid", "column-gutter");
    gutter.dataset.index = String(index);

    const line = document.createElement("div");
    line.className = "cm-column-gutter-line";
    gutter.appendChild(line);

    if (!view) return gutter;

    const startDrag = (event: MouseEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      const rect = view.dom.getBoundingClientRect();
      const total = rect.width;
      const startX = event.clientX;
      const left = widths[index - 1];
      const right = widths[index];
      const sum = left + right;

      const onMove = (move: MouseEvent): void => {
        const delta = ((move.clientX - startX) / total) * 100;
        const nextLeft = Math.min(
          Math.max(left + delta, MIN_COLUMN_PERCENT),
          sum - MIN_COLUMN_PERCENT,
        );
        widths[index - 1] = Math.round(nextLeft);
        widths[index] = Math.round(sum - nextLeft);
        // 实时视觉：拖拽时调整相邻两栏。
        const cols = gutter.parentElement?.querySelectorAll(".cm-column");
        if (cols) {
          (cols[index - 1] as HTMLElement).style.flex =
            `0 0 calc(${widths[index - 1]}% - 8px)`;
          (cols[index] as HTMLElement).style.flex =
            `0 0 calc(${widths[index]}% - 8px)`;
        }
      };
      const onUp = (): void => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        this.writeWidths(view, widths);
      };
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    };

    gutter.addEventListener("mousedown", startDrag);
    return gutter;
  }

  private writeWidths(view: EditorView, widths: number[]): void {
    const current = parseColumns(view.state.doc.toString())[this.index];
    // 防止序号漂移（拖拽中途增/删分栏）：写错围栏比丢掉 resize 更糟。
    if (!current || current.count !== this.block.count) return;
    const openLine = view.state.doc.sliceString(
      current.openFrom,
      current.openTo,
    );
    const next = withColsAttr(openLine, widths);
    if (next === openLine) return;
    view.dispatch({
      changes: { from: current.openFrom, to: current.openTo, insert: next },
    });
  }

  /**
   * widget 消失（分栏被删、模式切换拆除视图）时丢掉它拥有的上下文菜单，避免
   * 孤儿面板浮在别的视图上。
   */
  destroy(): void {
    if (!this.view) return;
    releaseInsertMenu(this.view, "context");
  }
}

/**
 * 装饰工厂：把每个分栏围栏 div 替换成布局 widget。
 */
export function createColumnsDecorations(
  docText: string,
  options?: EditorDecorationsOptions,
): Range<Decoration>[] {
  return parseColumns(docText).map((block, index) =>
    Decoration.replace({
      widget: new ColumnsWidget(index, block, options),
      block: true,
    }).range(block.from, block.to),
  );
}
