/* 块菜单（md-orchestration 1.3b / design D2 + D6）。
 *
 * 块手柄 hover 召唤：`openBlockMenu` 建面板并 `menuStack.push`（owner = 块范围，
 * scope = 视图），关闭由栈统一驱动（离栈 / 滚动 / Esc / 外部点击）。
 * 十项「转为」按块型裁剪，另有「在下方添加」走 `openInsertMenu`。
 */

import type { EditorView } from "@codemirror/view";

import {
  addHandleCommands,
  cancelAnchorClose,
  openInsertMenu,
  releaseInsertMenu,
} from "../slash";
import { renderIcon } from "../icons";
import { menuShortcut } from "../../lib/menu-shortcuts";
import { menuStack } from "./menu-stack";
import { MENU_WIDTH, MENU_ROW_HEIGHT } from "./menu-metrics";
import { rectFromCoords, intersectRects, type AnchorRect } from "./anchor";
import { placeMenu } from "./placement";
import { getBlocks } from "../block-model";
import type { BlockType } from "../block-model";
import { blockAt } from "./toolbar-shared";
import { moveBlock } from "./block-handle";
import {
  blockMenuItems,
  currentConvertTarget,
  dispatchBlockConvert,
  dispatchLineConvert,
  type BlockConvertTarget,
  type BlockLike,
  type BlockMenuItem,
  type LineRange,
} from "./block-convert";
import {
  calloutKeyOf,
  changeCalloutType,
  computeBlockDelete,
  computeBlockDuplicate,
  indentBlock,
  outdentBlock,
} from "./block-actions";
import { CALLOUT_ANNOTATION_TYPES } from "../callout-types";
import {
  applyBlockColor,
  blockColorOf,
  keepColorPanelOpen,
  type ColorFamily,
} from "./block-color";
import {
  expandToOuterAlignment,
  toggleBlockAlignmentText,
  type BlockAlignment,
} from "./block-alignment";
import {
  BACKGROUND_COLORS,
  FONT_COLORS,
  createColorRow,
  mapHueToType,
} from "./color-palette";
import { getCalloutAttrs, setCalloutAttrs } from "../callout-attrs";
import {
  CALLOUT_COLOR_PANEL_CLASS,
  applyCalloutColorToBlock,
  buildCalloutColorPanel,
  buildHighlightColorPanel,
  randomCalloutColors,
  randomHighlightColors,
  resetCalloutColors,
} from "./callout-color-panel";

/** 二级面板默认在触发行右侧；越界时翻到左侧（E-7 / E-11）。 */
function flipFlyoutIfNeeded(
  view: EditorView,
  panelEl: HTMLElement,
  rowRect: DOMRect,
): void {
  const own = view.dom.getBoundingClientRect();
  const panel = panelEl.getBoundingClientRect();
  if (panel.right <= own.right - 4) return;
  panelEl.style.left = `${Math.max(4, rowRect.left - own.left - panel.width - 4)}px`;
}

/** 二级面板垂直居中于触发行（#2364）：面板中心 = 行中心。 */
function centerFlyoutVertically(
  panelEl: HTMLElement,
  rowRect: DOMRect,
  own: DOMRect,
): void {
  panelEl.style.top = `${
    rowRect.top + rowRect.height / 2 - panelEl.offsetHeight / 2 - own.top
  }px`;
}

export { MENU_ROW_HEIGHT, MENU_WIDTH };

/** 菜单 id 前缀：Esc / 外部点击用它识别块菜单层。 */
export const BLOCK_MENU_ID_PREFIX = "block:";

/** 颜色二级面板类名（挂在通用 flyout 类之外，供 CSS 收窄宽度）。 */
const COLOR_PANEL_CLASS = "cm-block-menu-color-panel";

/**
 * 每个编辑视图正在打开的二级面板关闭器。
 *
 * 面板各自持有 keep-open 与 DOM 引用，只删 DOM 会留下未释放的钉住状态；统一
 * 从这里调用各自的关闭函数，保证「关得掉」与「状态放得干净」是同一件事。
 */
const flyoutClosers = new WeakMap<EditorView, Set<() => void>>();

function addFlyoutCloser(view: EditorView, close: () => void): void {
  let set = flyoutClosers.get(view);
  if (!set) {
    set = new Set();
    flyoutClosers.set(view, set);
  }
  set.add(close);
}

function removeFlyoutCloser(view: EditorView, close: () => void): void {
  flyoutClosers.get(view)?.delete(close);
}

/** 关闭该视图上的全部二级面板（滚动 / 父菜单关闭 / 互斥切换共用）。 */
export function dismissBlockFlyouts(view: EditorView): void {
  const set = flyoutClosers.get(view);
  if (!set) return;
  for (const close of [...set]) close();
}

const HIDE_DELAY_MS = 150;

/** 二级面板（flyout 与「在下方添加」斜杠菜单）选择器。 */
const SECONDARY_PANEL_SEL = "[data-block-flyout], .mdb-slash-menu";

/**
 * 节点是否落在「父菜单 ∪ 二级面板」并集里。
 *
 * 父面板登记在菜单栈（`containsElement`）；二级面板是 view.dom 下的浮动节点，
 * 按 DOM 包含关系判定。pointerleave 用它判断「是否真的离开了并集」，比
 * keepOpen 标记更直接——后者依赖进入 / 离开事件的成对时序。
 */
function isInsideMenuUnion(
  view: EditorView,
  node: EventTarget | null,
): boolean {
  if (!(node instanceof Node)) return false;
  if (menuStack.containsElement(node)) return true;
  return Array.from(
    view.dom.querySelectorAll<HTMLElement>(SECONDARY_PANEL_SEL),
  ).some((el) => el === node || el.contains(node));
}

/** 结构动作组：直接在源码上执行的块级操作。 */
const ACTION_ROWS: ReadonlyArray<readonly [string, string, string]> = [
  ["复制块", "CopyOutlined", "duplicate"],
  ["剪切块", "ScissorsOutlined", "cut"],
  ["上移", "ArrowUpwardOutlined", "move-up"],
  ["下移", "ArrowDownwardOutlined", "move-down"],
  ["删除块", "DeleteTrashOutlined", "delete"],
];

/**
 * 图片块动作组（D18 / A-9.2）：对齐与缩进由上方 alignRow 承担，这里只列
 * 剪切 / 复制 / 删除。上移 / 下移去掉——拖拽手柄已承担移动。
 */
const IMAGE_ACTION_ROWS: ReadonlyArray<readonly [string, string, string]> = [
  ["剪切", "ScissorsOutlined", "cut"],
  ["复制", "CopyOutlined", "duplicate"],
  ["删除", "DeleteTrashOutlined", "delete"],
];

/**
 * 「对齐与缩进」二级：五项对齐（带图标）+ 两项缩进。
 * 与 `capsule-toolbar.ts` 的 `ALIGN_OPTIONS` 同值同序（左 / 中 / 右 / 两端 /
 * 分散 / 增加缩进 / 减少缩进），两处对齐面板读同一套用户心智顺序。
 */
const ALIGN_INDENT_ITEMS: ReadonlyArray<{
  key: string;
  label: string;
  icon: string;
  align?: BlockAlignment;
  indent?: "indent" | "outdent";
}> = [
  { key: "left", label: "左对齐", icon: "AlignLeftOutlined", align: "left" },
  {
    key: "center",
    label: "居中",
    icon: "AlignCenterOutlined",
    align: "center",
  },
  { key: "right", label: "右对齐", icon: "AlignRightOutlined", align: "right" },
  {
    key: "justify",
    label: "两端对齐",
    icon: "AlignJustifyOutlined",
    align: "justify",
  },
  {
    key: "distribute",
    label: "分散对齐",
    icon: "AlignDistributeOutlined",
    align: "distribute",
  },
  {
    key: "indent",
    label: "增加缩进",
    icon: "IndentIncreaseOutlined",
    indent: "indent",
  },
  {
    key: "outdent",
    label: "减少缩进",
    icon: "IndentDecreaseOutlined",
    indent: "outdent",
  },
];

const closeTimers = new WeakMap<EditorView, number>();

export function cancelPendingClose(view: EditorView): void {
  const timer = closeTimers.get(view);
  if (timer !== undefined) {
    window.clearTimeout(timer);
    closeTimers.delete(view);
  }
}

/** 关闭该视图的块菜单层（不动文档）。 */
export function closeBlockMenu(view: EditorView): void {
  cancelPendingClose(view);
  menuStack.setKeepOpen(view, false);
  menuStack.closeAll(
    "block-close",
    (entry) =>
      entry.scope === view && entry.id.startsWith(BLOCK_MENU_ID_PREFIX),
  );
  // 父菜单收起时二级面板不能变成孤儿。
  document
    .querySelectorAll<HTMLElement>("[data-block-flyout]")
    .forEach((el) => el.remove());
  releaseInsertMenu(view, "below");
}

export function scheduleBlockMenuClose(view: EditorView): void {
  scheduleClose(view);
}

function scheduleClose(view: EditorView): void {
  cancelPendingClose(view);
  closeTimers.set(
    view,
    window.setTimeout(() => {
      closeTimers.delete(view);
      // 二级色板还开着：指针在父面板与色板之间移动不算离开，等选色 / Esc /
      // 点外部再收（#374）。
      if (menuStack.isKeepOpen(view)) return;
      closeBlockMenu(view);
    }, HIDE_DELAY_MS),
  );
}

function applyConvert(
  view: EditorView,
  block: BlockLike,
  target: BlockConvertTarget,
  line?: LineRange,
  calloutKind?: string,
): void {
  closeBlockMenu(view);
  // 行手柄触发走层级联动语义（上级联同子树、末级只转当前行）；块级手柄维持整块转换。
  if (line) dispatchLineConvert(view, line, target, { calloutKind });
  else dispatchBlockConvert(view, block, target, { calloutKind });
}

/** 「标注」子层选中一类语义 callout：按 key 转换（默认 NOTE 由转换层兜底）。 */
function dispatchCalloutConvert(
  view: EditorView,
  block: BlockLike,
  calloutKind: string,
  line?: LineRange,
): void {
  applyConvert(view, block, "callout", line, calloutKind);
}

/**
 * 「标注」格的二级浮层：13 类语义 callout，形态与「类型」行面板一致。
 * 挂在 view.dom（不被父菜单 overflow 裁掉），选中即转换并关菜单。
 */
function openConvertFlyout(
  view: EditorView,
  cell: HTMLButtonElement,
  children: readonly BlockMenuItem[],
): void {
  dismissBlockFlyouts(view);
  const block = blockAt(view, view.state.selection.main.from);
  if (!block) return;
  const panelEl = document.createElement("div");
  panelEl.className = "cm-block-menu-flyout";
  panelEl.classList.add("mdb-block-handle-menu");
  panelEl.dataset.testid = "block-menu-convert-flyout";
  panelEl.dataset.blockFlyout = "1";
  const own = view.dom.getBoundingClientRect();
  const cellRect = cell.getBoundingClientRect();
  panelEl.style.left = `${cellRect.right - own.left + 4}px`;
  for (const child of children) {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "cm-block-menu-flyout-item";
    option.dataset.testid = "block-menu-convert-option";
    option.dataset.typeKey = child.calloutKind ?? "";
    const icon = document.createElement("span");
    icon.className = "cm-block-menu-flyout-icon";
    icon.setAttribute("aria-hidden", "true");
    if (child.emoji) icon.textContent = child.emoji;
    else icon.appendChild(renderIcon(child.icon));
    option.appendChild(icon);
    const text = document.createElement("span");
    text.textContent = child.label;
    option.appendChild(text);
    option.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      closeBlockMenu(view);
      dispatchCalloutConvert(
        view,
        block,
        child.calloutKind ?? "NOTE",
        undefined,
      );
    });
    panelEl.appendChild(option);
  }
  view.dom.appendChild(panelEl);
  centerFlyoutVertically(panelEl, cellRect, own);
  const close = (): void => {
    panelEl.remove();
    removeFlyoutCloser(view, close);
  };
  addFlyoutCloser(view, close);
  panelEl.addEventListener("pointerenter", () => cancelPendingClose(view));
  panelEl.addEventListener("pointerleave", (event) => {
    if (isInsideMenuUnion(view, event.relatedTarget)) return;
    scheduleClose(view);
  });
}

function viewportRect(): AnchorRect {
  const width = window.innerWidth;
  const height = window.innerHeight;
  return { left: 0, top: 0, right: width, bottom: height, width, height };
}

function boxRect(rect: DOMRect): AnchorRect {
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  };
}

/**
 * 锚点矩形：纵向取指针所在的可视行（`coordsAtPos`），横向取手柄自身的左右边界。
 *
 * 纵向必须走 `coordsAtPos`（滚动后 DOM 坐标会漂移）；横向必须用手柄，因为菜单
 * 要贴着手柄弹出而不是压住正文（md-bundle #453）。
 *
 * 图片 / 表格是整块 widget，`coordsAtPos` 返回块盒而非指针行（D2）：纵向改用手柄
 * 上下沿，让菜单贴着指针行；标题 / 段落维持原行为。
 */
function anchorRectAt(
  view: EditorView,
  pos: number,
  handle: HTMLElement | null,
  blockType: BlockType | "",
  mermaid = false,
): AnchorRect {
  const clamped = Math.max(0, Math.min(pos, view.state.doc.length));
  let row: ReturnType<EditorView["coordsAtPos"]> | null = null;
  try {
    row = view.coordsAtPos(clamped);
  } catch {
    row = null;
  }
  const rect = rectFromCoords(row, view.documentTop);
  if (!handle) return rect;
  const handleRect = handle.getBoundingClientRect();
  // mermaid 块装饰是整块 widget，纵向没有「指针行」；贴手柄才能让菜单中心
  // 与手柄中心对齐（≤2px），否则菜单会甩到整块中部（design D1 / A3）。
  const stickToHandle =
    blockType === "image" || blockType === "table" || mermaid;
  const top = stickToHandle ? handleRect.top : rect.top;
  const bottom = stickToHandle ? handleRect.bottom : rect.bottom;
  return {
    left: handleRect.left,
    right: handleRect.right,
    top,
    bottom,
    width: Math.max(0, handleRect.right - handleRect.left),
    height: Math.max(0, bottom - top),
  };
}

/** 压缩后的菜单行高下限（px）。 */
const MENU_ROW_MIN_HEIGHT = 28;

/** 网格单元默认行高（px），与 editor.css 的 .cm-block-menu-cell 一致。 */
const MENU_CELL_HEIGHT = 40;

/** 把菜单压进可用高度（D11）：放得下就完整显示；放不下压缩行高（下限 28px），仍放不下才滚动。 */
function fitPanelToHeight(panel: HTMLElement, available: number): void {
  panel.style.maxHeight = "";
  const natural = panel.offsetHeight;
  if (natural <= available) return;
  const scale = available / natural;
  const rowHeight = Math.max(
    MENU_ROW_MIN_HEIGHT,
    Math.round(MENU_ROW_HEIGHT * scale),
  );
  const cellHeight = Math.max(
    MENU_ROW_MIN_HEIGHT,
    Math.round(MENU_CELL_HEIGHT * scale),
  );
  panel.querySelectorAll<HTMLElement>(".cm-block-menu-item").forEach((row) => {
    row.style.height = `${rowHeight}px`;
  });
  panel.querySelectorAll<HTMLElement>(".cm-block-menu-cell").forEach((cell) => {
    cell.style.height = `${cellHeight}px`;
  });
  if (panel.offsetHeight > available) {
    panel.style.maxHeight = `${available}px`;
  }
}

/**
 * 菜单摆放走 `placeMenu`（`align: "right"`）：贴手柄右侧、纵向以指针行为中心，
 * 越界按「右 → 右顶 → 左 → 左顶」取最近可用位，统一 8px 视口边距（#371）。
 */
function positionPanel(
  view: EditorView,
  panel: HTMLElement,
  anchorPos: number,
  handle: HTMLElement | null,
  blockType: BlockType | "",
  mermaid = false,
): void {
  const own = view.dom.getBoundingClientRect();
  const anchor = anchorRectAt(view, anchorPos, handle, blockType, mermaid);
  const bounds = intersectRects(viewportRect(), boxRect(own));
  fitPanelToHeight(panel, Math.max(0, bounds.height - 16));
  const box = panel.getBoundingClientRect();
  const placement = placeMenu(
    anchor,
    {
      width: box.width || panel.offsetWidth || MENU_WIDTH,
      height: box.height || panel.offsetHeight,
    },
    bounds,
    8,
    "right",
  );
  panel.style.left = `${placement.left - own.left}px`;
  panel.style.top = `${placement.top - own.top}px`;
}

/** 打开（或替换）该块的菜单。 */
export function openBlockMenu(
  view: EditorView,
  block: BlockLike,
  anchorPos: number | null = null,
  handle: HTMLElement | null = null,
  line?: LineRange,
): void {
  closeBlockMenu(view);

  // 图片块菜单是扁平四行（D18）：无「转为」组、无颜色、无「在下方添加」。
  const isImageBlock = block.type === "image";

  const panel = document.createElement("div");
  panel.className = "cm-block-menu";
  panel.classList.add("mdb-block-handle-menu");
  panel.dataset.testid = "block-menu";
  panel.style.width = `${MENU_WIDTH}px`;
  // 指针回移到父面板时，slash 侧的锚点关闭计时器也要一并清掉（D1）：否则从
  // 「在下方添加」子菜单折回父菜单后 150ms，父菜单仍会被拆掉。
  panel.addEventListener("pointerenter", () => {
    cancelPendingClose(view);
    cancelAnchorClose(view);
  });
  panel.addEventListener("pointermove", () => {
    cancelPendingClose(view);
    cancelAnchorClose(view);
  });
  panel.addEventListener("pointerleave", (event) => {
    if (!isInsideMenuUnion(view, event.relatedTarget)) scheduleClose(view);
  });

  const items = blockMenuItems(block);
  if (items.length > 0) {
    const group = document.createElement("div");
    group.className = "cm-block-menu-group";
    group.textContent = "转为";
    panel.appendChild(group);

    // 豆包把「转为」做成图标网格（5 列 × 2 行）：图标即语义，扫一眼就认出来。
    // 十条等长文字排成一列正是「菜单显小气」的来源（#111）。
    const active = currentConvertTarget(
      view.state.doc.sliceString(block.from, block.to),
      block.type,
    );
    const grid = document.createElement("div");
    grid.className = "cm-block-menu-grid";
    grid.dataset.testid = "block-menu-grid";
    for (const item of items) {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "cm-block-menu-cell";
      cell.dataset.testid = "block-menu-cell";
      cell.dataset.target = item.target;
      cell.dataset.active = String(item.target === active);
      cell.title = item.label;
      cell.appendChild(renderIcon(item.icon));
      if (item.children?.length) {
        // 「标注」格：展开 13 类语义 callout 子层，不直接转换。
        cell.dataset.hasChildren = "true";
        cell.addEventListener("pointerenter", () => {
          cancelPendingClose(view);
          openConvertFlyout(view, cell, item.children ?? []);
        });
        cell.addEventListener("pointerdown", (event) => {
          event.preventDefault();
          event.stopPropagation();
          openConvertFlyout(view, cell, item.children ?? []);
        });
      } else {
        cell.addEventListener("pointerdown", (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (item.calloutKind) {
            dispatchCalloutConvert(view, block, item.calloutKind, line);
          } else {
            applyConvert(view, block, item.target, line);
          }
        });
      }
      grid.appendChild(cell);
    }
    panel.appendChild(grid);
  }

  if (!isImageBlock) {
    const separator = document.createElement("div");
    separator.className = "cm-block-menu-separator";
    panel.appendChild(separator);
  }

  // 结构动作组：复制 / 剪切 / 上下移 / 缩进 / 删除。都直接改源码，
  // 不做「看起来生效」的假动作（#114）。
  const runAction = (action: string): void => {
    const docText = view.state.doc.toString();
    const next = (() => {
      switch (action) {
        case "duplicate":
          return computeBlockDuplicate(docText, block.from, block.to);
        case "delete":
          return computeBlockDelete(docText, block.from, block.to);
        case "cut": {
          void navigator.clipboard?.writeText(
            docText.slice(block.from, block.to),
          );
          return computeBlockDelete(docText, block.from, block.to);
        }
        case "indent":
        case "outdent": {
          const text = docText.slice(block.from, block.to);
          const changed =
            action === "indent" ? indentBlock(text) : outdentBlock(text);
          if (changed === text) return docText;
          return (
            docText.slice(0, block.from) + changed + docText.slice(block.to)
          );
        }
        case "move-up":
        case "move-down": {
          const blocks = getBlocks(view.state);
          const index = blocks.findIndex((b) => b.from === block.from);
          const target =
            action === "move-up" ? blocks[index - 1] : blocks[index + 1];
          if (index < 0 || !target) return docText;
          return moveBlock(docText, block, { from: target.from });
        }
        default:
          return docText;
      }
    })();
    closeBlockMenu(view);
    if (next === docText) return;
    view.dispatch({ changes: { from: 0, to: docText.length, insert: next } });
  };

  // 类型（仅标注块）：直接把 `[!note]` 换成 `[!tip]`，块内正文不动。
  // 纯高亮（`[!highlight]`）不显示类型行（#1413 / D2）。
  const blockText = view.state.doc.sliceString(block.from, block.to);
  const blockCalloutKey = calloutKeyOf(blockText);
  const blockAttrs = getCalloutAttrs(blockText);
  const blockFillHex =
    (blockAttrs.bg ?? blockAttrs.border)
      ? BACKGROUND_COLORS.find(
          (color) =>
            color.className ===
            `mdb-bg-${blockAttrs.bg ?? blockAttrs.border ?? ""}`,
        )?.swatch
      : undefined;
  if (
    blockCalloutKey !== null &&
    CALLOUT_ANNOTATION_TYPES.some((type) => type.key === blockCalloutKey)
  ) {
    const typeRow = document.createElement("button");
    typeRow.type = "button";
    typeRow.className = "cm-block-menu-item";
    typeRow.dataset.testid = "block-menu-type";
    typeRow.style.height = `${MENU_ROW_HEIGHT}px`;
    typeRow.appendChild(renderIcon("CalloutOutlined"));
    const typeLabel = document.createElement("span");
    typeLabel.textContent = "类型";
    typeRow.appendChild(typeLabel);
    const typeChevron = document.createElement("span");
    typeChevron.className = "cm-block-menu-chevron";
    typeChevron.textContent = "›";
    typeChevron.setAttribute("aria-hidden", "true");
    typeRow.appendChild(typeChevron);

    let typePanel: HTMLElement | null = null;
    let releaseTypeKeepOpen: (() => void) | null = null;
    const closeTypePanel = (): void => {
      releaseTypeKeepOpen?.();
      releaseTypeKeepOpen = null;
      typePanel?.remove();
      typePanel = null;
      removeFlyoutCloser(view, closeTypePanel);
    };
    const openTypePanel = (): void => {
      closeTypePanel();
      dismissBlockFlyouts(view);
      addFlyoutCloser(view, closeTypePanel);
      const current = calloutKeyOf(
        view.state.doc.sliceString(block.from, block.to),
      );
      const panelEl = document.createElement("div");
      panelEl.className = "cm-block-menu-flyout";
      panelEl.classList.add("mdb-block-handle-menu");
      panelEl.dataset.testid = "block-menu-type-panel";
      panelEl.dataset.blockFlyout = "1";
      // E-14：贴在「类型」行右侧，缝隙 ≤ 8px，同一行每次打开位置一致。
      // 挂到编辑器根节点，避免被父菜单的 overflow 裁掉。
      const rowRect = typeRow.getBoundingClientRect();
      const own = view.dom.getBoundingClientRect();
      panelEl.style.left = `${rowRect.right - own.left + 4}px`;
      for (const type of CALLOUT_ANNOTATION_TYPES) {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "cm-block-menu-flyout-item";
        option.dataset.testid = "block-menu-type-option";
        option.dataset.typeKey = type.key;
        option.dataset.active = String(type.key === current);
        const emoji = document.createElement("span");
        emoji.textContent = type.emoji;
        emoji.setAttribute("aria-hidden", "true");
        option.appendChild(emoji);
        const text = document.createElement("span");
        text.textContent = type.label;
        option.appendChild(text);
        option.addEventListener("pointerdown", (event) => {
          event.preventDefault();
          event.stopPropagation();
          const rest = view.state.doc.sliceString(block.from, block.to);
          const next = changeCalloutType(rest, type.key);
          closeBlockMenu(view);
          if (next === rest) return;
          const fill = blockFillHex
            ? mapHueToType(blockFillHex, type.tone)
            : "";
          const withFill = fill
            ? setCalloutAttrs(next, { ...getCalloutAttrs(next), bg: fill })
            : next;
          view.dispatch({
            changes: { from: block.from, to: block.to, insert: withFill },
          });
        });
        panelEl.appendChild(option);
      }
      view.dom.appendChild(panelEl);
      centerFlyoutVertically(panelEl, rowRect, own);
      panelEl.addEventListener("pointerenter", () => {
        cancelPendingClose(view);
        if (!releaseTypeKeepOpen) {
          releaseTypeKeepOpen = keepColorPanelOpen(menuStack, view);
        }
      });
      panelEl.addEventListener("pointerleave", (event) => {
        releaseTypeKeepOpen?.();
        releaseTypeKeepOpen = null;
        if (isInsideMenuUnion(view, event.relatedTarget)) return;
        scheduleClose(view);
      });
      typePanel = panelEl;
    };

    typeRow.addEventListener("pointerenter", () => {
      cancelPendingClose(view);
      openTypePanel();
    });
    typeRow.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openTypePanel();
    });
    panel.appendChild(typeRow);
  }

  if (!isImageBlock) {
    const colorRow = document.createElement("button");
    colorRow.type = "button";
    colorRow.className = "cm-block-menu-item";
    colorRow.dataset.testid = "block-menu-color";
    colorRow.style.height = `${MENU_ROW_HEIGHT}px`;
    colorRow.appendChild(renderIcon("FormatColorTextOutlined"));
    const colorLabel = document.createElement("span");
    colorLabel.textContent = "颜色";
    colorRow.appendChild(colorLabel);
    const colorChevron = document.createElement("span");
    colorChevron.className = "cm-block-menu-chevron";
    colorChevron.textContent = "›";
    colorChevron.setAttribute("aria-hidden", "true");
    colorRow.appendChild(colorChevron);

    let colorPanel: HTMLElement | null = null;
    let releaseColorKeepOpen: (() => void) | null = null;
    const closeColorPanel = (): void => {
      releaseColorKeepOpen?.();
      releaseColorKeepOpen = null;
      colorPanel?.remove();
      colorPanel = null;
      removeFlyoutCloser(view, closeColorPanel);
    };
    const openColorPanel = (): void => {
      closeColorPanel();
      dismissBlockFlyouts(view);
      addFlyoutCloser(view, closeColorPanel);
      const panelEl = document.createElement("div");
      panelEl.className = "cm-block-menu-flyout";
      panelEl.classList.add("mdb-block-handle-menu");
      panelEl.classList.add(COLOR_PANEL_CLASS);
      panelEl.dataset.testid = "block-menu-color-panel";
      panelEl.dataset.blockFlyout = "1";
      panelEl.style.width = `${
        blockCalloutKey === "highlight" ? 216 : 246
      }px`;
      const own = view.dom.getBoundingClientRect();
      const rowRect = colorRow.getBoundingClientRect();
      panelEl.style.left = `${rowRect.right - own.left + 4}px`;

      const blockText = view.state.doc.sliceString(block.from, block.to);

      if (block.type === "callout") {
        // 高亮块三色面板：与「点击高亮块」浮条共用同一份构建 / 换算 / 写回，
        // 见 callout-color-panel.ts（D4）。
        panelEl.classList.add(CALLOUT_COLOR_PANEL_CLASS);
        const active = getCalloutAttrs(blockText);
        if (blockCalloutKey === "highlight") {
          panelEl.appendChild(
            buildHighlightColorPanel({
              active,
              onPick: (key, className) => {
                closeBlockMenu(view);
                applyCalloutColorToBlock(
                  view,
                  block.from,
                  block.to,
                  key,
                  className,
                );
              },
              onRandom: () => {
                closeBlockMenu(view);
                randomHighlightColors(view, block.from, block.to);
              },
              onReset: () => {
                closeBlockMenu(view);
                resetCalloutColors(view, block.from);
              },
            }),
          );
        } else {
          panelEl.appendChild(
            buildCalloutColorPanel({
              active,
              onPick: (key, className) => {
                closeBlockMenu(view);
                applyCalloutColorToBlock(
                  view,
                  block.from,
                  block.to,
                  key,
                  className,
                );
              },
              onRandom: () => {
                closeBlockMenu(view);
                return randomCalloutColors(view, block.from, block.to);
              },
              onReset: () => {
                closeBlockMenu(view);
                resetCalloutColors(view, block.from);
              },
            }),
          );
        }
      } else {
        const applyColor = (family: ColorFamily, className: string): void => {
          const next = applyBlockColor(
            blockText,
            block.type,
            family,
            className,
          );
          closeBlockMenu(view);
          if (next === null) return;
          view.dispatch({
            changes: { from: block.from, to: block.to, insert: next },
          });
        };

        const fontRow = createColorRow("font", FONT_COLORS, (_kind, cls) =>
          applyColor("mdb-color", cls),
        );
        const activeFont = blockColorOf(blockText, "mdb-color");
        fontRow
          .querySelectorAll<HTMLButtonElement>(".cm-color-swatch")
          .forEach((swatch) => {
            swatch.dataset.active = String(
              swatch.dataset.className === activeFont,
            );
          });
        panelEl.appendChild(fontRow);

        const bgRow = createColorRow(
          "background",
          BACKGROUND_COLORS,
          (_kind, cls) => applyColor("mdb-bg", cls),
        );
        const activeBg = blockColorOf(blockText, "mdb-bg");
        bgRow
          .querySelectorAll<HTMLButtonElement>(".cm-color-swatch")
          .forEach((swatch) => {
            swatch.dataset.active = String(
              swatch.dataset.className === activeBg,
            );
          });
        panelEl.appendChild(bgRow);

        // 「恢复默认」（D16 / C5）：复用 `applyBlockColor` 的清除分支清掉字色与
        // 背景色。两族 span 可能互相嵌套，单轮单族只剥内层，故逐轮剥到稳定。
        const resetColors = (): void => {
          let next = blockText;
          for (let i = 0; i < 4; i += 1) {
            const withoutFont = applyBlockColor(
              next,
              block.type,
              "mdb-color",
              "",
            );
            const withoutBg = applyBlockColor(
              withoutFont ?? next,
              block.type,
              "mdb-bg",
              "",
            );
            const candidate = withoutBg ?? withoutFont ?? next;
            if (candidate === next) break;
            next = candidate;
          }
          closeBlockMenu(view);
          if (next === blockText) return;
          view.dispatch({
            changes: { from: block.from, to: block.to, insert: next },
          });
        };

        const resetButton = document.createElement("button");
        resetButton.type = "button";
        resetButton.className = "cm-color-reset";
        resetButton.dataset.testid = "color-reset";
        resetButton.textContent = "恢复默认";
        resetButton.addEventListener("mousedown", (event) => {
          event.preventDefault();
          event.stopPropagation();
          resetColors();
        });
        panelEl.appendChild(resetButton);
      }

      view.dom.appendChild(panelEl);
      centerFlyoutVertically(panelEl, rowRect, own);
      flipFlyoutIfNeeded(view, panelEl, rowRect);
      panelEl.addEventListener("pointerenter", () => {
        cancelPendingClose(view);
        if (!releaseColorKeepOpen) {
          releaseColorKeepOpen = keepColorPanelOpen(menuStack, view);
        }
      });
      panelEl.addEventListener("pointerleave", (event) => {
        releaseColorKeepOpen?.();
        releaseColorKeepOpen = null;
        if (isInsideMenuUnion(view, event.relatedTarget)) return;
        scheduleClose(view);
      });
      colorPanel = panelEl;
    };

    colorRow.addEventListener("pointerenter", () => {
      cancelPendingClose(view);
      openColorPanel();
    });
    colorRow.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openColorPanel();
    });
    panel.appendChild(colorRow);
  }

  // 对齐与缩进（#373）：两项合并成一行，二级菜单 5 对齐 + 2 缩进。
  const alignRow = document.createElement("button");
  alignRow.type = "button";
  alignRow.className = "cm-block-menu-item";
  alignRow.dataset.testid = "block-menu-align";
  alignRow.style.height = `${MENU_ROW_HEIGHT}px`;
  const alignIcon = document.createElement("span");
  alignIcon.className = "cm-block-menu-icon";
  alignIcon.appendChild(renderIcon("AlignLeftOutlined"));
  alignRow.appendChild(alignIcon);
  const alignLabel = document.createElement("span");
  alignLabel.textContent = "对齐与缩进";
  alignRow.appendChild(alignLabel);
  const alignChevron = document.createElement("span");
  alignChevron.className = "cm-block-menu-chevron";
  alignChevron.textContent = "›";
  alignChevron.setAttribute("aria-hidden", "true");
  alignRow.appendChild(alignChevron);

  let alignPanel: HTMLElement | null = null;
  let releaseAlignKeepOpen: (() => void) | null = null;
  const closeAlignPanel = (): void => {
    releaseAlignKeepOpen?.();
    releaseAlignKeepOpen = null;
    alignPanel?.remove();
    alignPanel = null;
    removeFlyoutCloser(view, closeAlignPanel);
  };
  const openAlignPanel = (): void => {
    closeAlignPanel();
    dismissBlockFlyouts(view);
    addFlyoutCloser(view, closeAlignPanel);
    const panelEl = document.createElement("div");
    panelEl.className = "cm-block-menu-flyout";
    panelEl.classList.add("mdb-block-handle-menu");
    panelEl.dataset.testid = "block-menu-align-panel";
    panelEl.dataset.blockFlyout = "1";
    panelEl.style.width = `${MENU_WIDTH}px`;
    const own = view.dom.getBoundingClientRect();
    const rowRect = alignRow.getBoundingClientRect();
    panelEl.style.left = `${rowRect.right - own.left + 4}px`;

    // 缩进的空白在块范围之外（block.from 落在内容首字），单独取到行首，
    // 否则「减少缩进」永远看不到要剥的空格。
    const lineStart = view.state.doc.lineAt(block.from).from;
    for (const item of ALIGN_INDENT_ITEMS) {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "cm-block-menu-flyout-item";
      option.dataset.testid = "block-menu-align-option";
      option.dataset.alignment = item.key;
      option.appendChild(renderIcon(item.icon));
      const text = document.createElement("span");
      text.textContent = item.label;
      option.appendChild(text);
      option.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (item.align) {
          const docText = view.state.doc.toString();
          const range = expandToOuterAlignment(docText, block.from, block.to);
          const alignFrom = range?.from ?? block.from;
          const alignTo = range?.to ?? block.to;
          const next = toggleBlockAlignmentText(
            docText.slice(alignFrom, alignTo),
            item.align,
          );
          closeBlockMenu(view);
          if (next === docText.slice(alignFrom, alignTo)) return;
          view.dispatch({
            changes: { from: alignFrom, to: alignTo, insert: next },
          });
          return;
        }
        const indented = view.state.doc.sliceString(lineStart, block.to);
        const next =
          item.indent === "indent"
            ? indentBlock(indented)
            : outdentBlock(indented);
        closeBlockMenu(view);
        if (next === indented) return;
        view.dispatch({
          changes: { from: lineStart, to: block.to, insert: next },
        });
      });
      panelEl.appendChild(option);
    }

    view.dom.appendChild(panelEl);
    centerFlyoutVertically(panelEl, rowRect, own);
    flipFlyoutIfNeeded(view, panelEl, rowRect);
    panelEl.addEventListener("pointerenter", () => {
      cancelPendingClose(view);
      if (!releaseAlignKeepOpen) {
        releaseAlignKeepOpen = keepColorPanelOpen(menuStack, view);
      }
    });
    panelEl.addEventListener("pointerleave", (event) => {
      releaseAlignKeepOpen?.();
      releaseAlignKeepOpen = null;
      if (isInsideMenuUnion(view, event.relatedTarget)) return;
      scheduleClose(view);
    });
    alignPanel = panelEl;
  };

  alignRow.addEventListener("pointerenter", () => {
    cancelPendingClose(view);
    openAlignPanel();
  });
  alignRow.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    openAlignPanel();
  });
  panel.appendChild(alignRow);

  for (const [label, icon, action] of isImageBlock
    ? IMAGE_ACTION_ROWS
    : ACTION_ROWS) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "cm-block-menu-item";
    row.dataset.testid = "block-menu-action";
    row.dataset.action = action;
    // 只给注册表里有快捷键的动作补 title（如图标+文字的「复制」）；其余行不补，
    // 避免提示把按钮名称再念一遍。
    if (action === "duplicate") row.title = label;
    row.style.height = `${MENU_ROW_HEIGHT}px`;
    row.appendChild(renderIcon(icon));
    const text = document.createElement("span");
    text.textContent = label;
    row.appendChild(text);
    const kbd = document.createElement("span");
    kbd.className = "cm-menu-kbd";
    kbd.textContent = menuShortcut(action, label);
    row.appendChild(kbd);
    row.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      runAction(action);
    });
    panel.appendChild(row);
  }

  if (!isImageBlock) {
    const addBelow = document.createElement("button");
    addBelow.type = "button";
    addBelow.className = "cm-block-menu-item";
    addBelow.dataset.testid = "block-menu-add-below";
    addBelow.style.height = `${MENU_ROW_HEIGHT}px`;
    addBelow.appendChild(renderIcon("AddOutlined"));
    const addLabel = document.createElement("span");
    addLabel.textContent = "在下方添加";
    addBelow.appendChild(addLabel);
    // 右侧 chevron：这一行会向右展开二级面板，没有指示用户不知道可以横着走。
    const chevron = document.createElement("span");
    chevron.className = "cm-block-menu-chevron";
    chevron.textContent = "›";
    chevron.setAttribute("aria-hidden", "true");
    addBelow.appendChild(chevron);
    const openBelow = (): void => {
      cancelPendingClose(view);
      const rowRect = addBelow.getBoundingClientRect();
      openInsertMenu(
        view,
        block.to,
        addHandleCommands,
        { from: block.from, to: block.to },
        "below",
        {
          left: rowRect.left,
          right: rowRect.right,
          top: rowRect.top,
          bottom: rowRect.bottom,
        },
      );
      // 父菜单保留、二级面板向右展开（#456）；指针跨到面板时不要收起父菜单（#480）。
      const slashMenu = view.dom.querySelector<HTMLElement>(".mdb-slash-menu");
      if (slashMenu) {
        slashMenu.addEventListener("pointerenter", () =>
          cancelPendingClose(view),
        );
        // 斜杠菜单自身只关自己：从它直接移出并集时父菜单会变成孤儿、栈也不释放
        // （#834）。这里按并集判定，真离开就收整栈。走 scheduleClose 而非同步关闭：
        // pointerleave 先于本次 pointermove 触发，同步关栈会让紧随的 pointermove
        // 立刻解除禁召唤、在同一趟移动里又召唤出手柄。
        slashMenu.addEventListener("pointerleave", (event) => {
          if (!isInsideMenuUnion(view, event.relatedTarget)) {
            scheduleClose(view);
          }
        });
      }
    };

    let belowTimer: number | null = null;
    addBelow.addEventListener("pointerenter", () => {
      cancelPendingClose(view);
      if (belowTimer !== null) window.clearTimeout(belowTimer);
      belowTimer = window.setTimeout(() => {
        belowTimer = null;
        openBelow();
      }, 150);
    });
    addBelow.addEventListener("pointerleave", () => {
      if (belowTimer !== null) {
        window.clearTimeout(belowTimer);
        belowTimer = null;
      }
      scheduleClose(view);
    });
    addBelow.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openBelow();
    });
    panel.appendChild(addBelow);
  }

  view.dom.appendChild(panel);
  positionPanel(
    view,
    panel,
    anchorPos ?? block.from,
    handle,
    block.type,
    block.mermaid === true,
  );

  // CM6 keymap 只在编辑器聚焦时触发；块菜单是 hover 召唤，焦点可能还在别处，
  // 所以自己接一个捕获阶段的 Esc（只负责本视图的块菜单层）。
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    closeBlockMenu(view);
  };
  document.addEventListener("keydown", onKeyDown, true);

  menuStack.push({
    id: `${BLOCK_MENU_ID_PREFIX}${block.from}`,
    owner: { blockFrom: block.from, blockTo: block.to },
    element: panel,
    scope: view,
    onClose: () => {
      cancelPendingClose(view);
      menuStack.setKeepOpen(view, false);
      document.removeEventListener("keydown", onKeyDown, true);
      // 外部点击 / Esc 走栈关闭时不会经过 closeBlockMenu：二级面板挂在与
      // 父面板平级的编辑器根节点上，必须在这里一并摘掉，否则色板残留。
      dismissBlockFlyouts(view);
      if (panel.parentNode) panel.parentNode.removeChild(panel);
    },
  });
}

/** 块菜单是否已打开（供调用方避免重复构建）。 */
export function isBlockMenuOpen(view: EditorView): boolean {
  const top = menuStack.top(view);
  return top !== null && top.id.startsWith(BLOCK_MENU_ID_PREFIX);
}
