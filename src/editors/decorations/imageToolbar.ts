/* 图片选中工具条与放大浮层（#652）。
 *
 * 工具条挂在 document.body（fixed），居中于选中图片的上方；九个按钮的动作由
 * 宿主注入，缺省回调的按钮禁用（缺省 = 禁用，绝不是「能点但没反应」）。
 * 选中态按文档偏移存放在模块级：装饰每次重建都会换新 widget DOM，新 widget
 * 的 toDOM 会按偏移重新套用选中态，工具条再按新 DOM 重新定位。
 */
import type { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { renderIcon } from "../icons";
import { closeImageCrop } from "./imageCrop";
import {
  MAXIMIZE_KEY_PAN_STEP,
  MAXIMIZE_MIN_SCALE,
  clampPan,
  effectiveMaxScale,
  isUsableLayoutPlan,
  layoutSizeFromScale,
  panByKeyboard,
  restoreViewportCenter,
  stageMarginFromPlan,
  viewportCenterRatio,
  type MaximizeLayoutPlan,
} from "../../lib/imageMaximize";
import { useStore } from "../../stores/index";
import { isTauriEnv } from "../../utils/tauri";

export type ImageAlignChoice = "left" | "center" | "right";

export interface ImageToolbarActions {
  onImageAi?: (path: string, alt: string) => void;
  onImageCrop?: (from: number) => void;
  onImageReset?: (from: number) => void;
  onImageComment?: (from: number) => void;
  onImageSetTitle?: (from: number, title: string) => void;
  onImageAlign?: (from: number, align: ImageAlignChoice) => void;
  onImageCut?: (from: number) => void;
  onImageCopy?: (from: number) => void;
  onImageDelete?: (from: number) => void;
}

interface ButtonSpec {
  readonly testid: string;
  readonly icon: string;
  readonly label: string;
  readonly action: string;
  readonly disabledTitle?: string;
}

const BUTTON_SPECS: readonly ButtonSpec[] = [
  {
    testid: "img-toolbar-ai",
    icon: "AiEditOutlined",
    label: "AI 编辑",
    action: "ai",
  },
  {
    testid: "img-toolbar-crop",
    icon: "CropOutlined",
    label: "裁剪",
    action: "crop",
  },
  {
    testid: "img-toolbar-reset",
    icon: "UndoOutlined",
    label: "重置图片",
    action: "reset",
  },
  {
    testid: "img-toolbar-comment",
    icon: "ImageCaptionOutlined",
    label: "添加描述",
    action: "comment",
  },
  {
    testid: "img-toolbar-align-left",
    icon: "AlignLeftOutlined",
    label: "左对齐",
    action: "align-left",
  },
  {
    testid: "img-toolbar-align-center",
    icon: "AlignCenterOutlined",
    label: "居中",
    action: "align-center",
  },
  {
    testid: "img-toolbar-align-right",
    icon: "AlignRightOutlined",
    label: "右对齐",
    action: "align-right",
  },
  {
    testid: "img-toolbar-cut",
    icon: "ScissorsOutlined",
    label: "剪切",
    action: "cut",
  },
  {
    testid: "img-toolbar-copy",
    icon: "CopyOutlined",
    label: "复制",
    action: "copy",
  },
  {
    testid: "img-toolbar-delete",
    icon: "DeleteTrashOutlined",
    label: "删除",
    action: "delete",
  },
];

const CORNER_POSITIONS: readonly { corner: "tl" | "tr" | "bl" | "br" }[] = [
  { corner: "tl" },
  { corner: "tr" },
  { corner: "bl" },
  { corner: "br" },
];

/** 缩放把手方位：e/w/n/s 四边中点 + 四角。 */
export type ImageHandleKind = "e" | "w" | "n" | "s" | "ne" | "nw" | "se" | "sw";

export interface ImageHandleSpec {
  readonly handle: ImageHandleKind;
  readonly cursor: string;
  readonly width: boolean;
  readonly height: boolean;
  /** 宽度位移符号：w/nw/sw 向左拖增长 */
  readonly signX: 1 | -1;
  /** 高度位移符号：n/ne/nw 向上拖增长 */
  readonly signY: 1 | -1;
  /** 预览时用 container margin-left 钉住对边（左边缘移动） */
  readonly offsetX: boolean;
  /** 预览时用 container margin-top 钉住对边（上边缘移动） */
  readonly offsetY: boolean;
}

/**
 * 8 个缩放把手，顺序即 DOM 顺序，e 必须第一个：旧 2.1 拖拽测试通过
   `[data-testid="cm-image-resize"]` 找它，新测试则断言 e 在最前。
 */
export const IMAGE_RESIZE_HANDLES: readonly ImageHandleSpec[] = [
  {
    handle: "e",
    cursor: "ew-resize",
    width: true,
    height: false,
    signX: 1,
    signY: 1,
    offsetX: false,
    offsetY: false,
  },
  {
    handle: "w",
    cursor: "ew-resize",
    width: true,
    height: false,
    signX: -1,
    signY: 1,
    offsetX: true,
    offsetY: false,
  },
  {
    handle: "n",
    cursor: "ns-resize",
    width: false,
    height: true,
    signX: 1,
    signY: -1,
    offsetX: false,
    offsetY: true,
  },
  {
    handle: "s",
    cursor: "ns-resize",
    width: false,
    height: true,
    signX: 1,
    signY: 1,
    offsetX: false,
    offsetY: false,
  },
  {
    handle: "ne",
    cursor: "nesw-resize",
    width: true,
    height: true,
    signX: 1,
    signY: -1,
    offsetX: false,
    offsetY: true,
  },
  {
    handle: "nw",
    cursor: "nwse-resize",
    width: true,
    height: true,
    signX: -1,
    signY: -1,
    offsetX: true,
    offsetY: true,
  },
  {
    handle: "se",
    cursor: "nwse-resize",
    width: true,
    height: true,
    signX: 1,
    signY: 1,
    offsetX: false,
    offsetY: false,
  },
  {
    handle: "sw",
    cursor: "nesw-resize",
    width: true,
    height: true,
    signX: -1,
    signY: 1,
    offsetX: true,
    offsetY: false,
  },
];

interface Selection {
  readonly from: number;
  readonly path: string;
  readonly alt: string;
}

let selection: Selection | null = null;
let actions: ImageToolbarActions = {};
let toolbarEl: HTMLElement | null = null;
let maximizeEl: HTMLElement | null = null;
let maximizeKeyHandler: ((event: KeyboardEvent) => void) | null = null;
let repositionFrame: number | null = null;
/** 滚动容器（选中图片的祖先 `.cm-scroller`）：滚动判定只挂它，不挂 document。 */
let scrollTarget: HTMLElement | null = null;
let onScrollTarget: (() => void) | null = null;
/** 滚动期隐藏态：进入即隐藏工具条且不重算位置，停滚防抖到期后一次定位复位。 */
let scrolling = false;
let scrollDebounce: number | null = null;
/** 视口判定：IntersectionObserver 观察选中图片，替代逐帧读布局的视口夹取。 */
let viewportObserver: IntersectionObserver | null = null;

/** 停滚防抖窗口：滚动事件间隔实测 8-19ms，80ms 有余量且不拖慢停滚复位。 */
const SCROLL_DEBOUNCE_MS = 80;

const MAXIMIZE_WHEEL_STEP = 1.08;

interface MaximizeTransform {
  scale: number;
  tx: number;
  ty: number;
  rotation: number;
}

let maximizeImg: HTMLImageElement | null = null;
/** 滚动容器（#2045）：居中边距与平移钳制都按它的 client 尺寸算。 */
let maximizeStageEl: HTMLElement | null = null;
/** 基准尺寸（未缩放）：缩放写进布局尺寸，stage 因此可横向滚动。 */
let maximizeBaseWidth = 0;
let maximizeBaseHeight = 0;
let maximizeTransform: MaximizeTransform = {
  scale: 1,
  tx: 0,
  ty: 0,
  rotation: 0,
};
/**
 * 上一次真正写进 DOM 的 transform（#2094）：无变化写入短路用。
 * 与 maximizeTransform 相同且无待补偿滚动时直接 return，不写 style。
 */
let maximizeLastApplied: MaximizeTransform = {
  scale: 1,
  tx: 0,
  ty: 0,
  rotation: 0,
};
/** 在途的 rAF 帧（#2094）：无则调度，有则只更新状态，帧内应用最新目标。 */
let maximizeApplyFrame: number | null = null;
/**
 * 是否有在途帧（#2094）：**不依赖 rAF 返回值判定**——e2e 的同步桩会在回调
 * 执行完之后才返回 id，用返回值判在途会把回调里清掉的 null 覆盖成 0，
 * 后续所有调度被当成「已有在途帧」吞掉（测试里只有第一次真正写布局）。
 */
let maximizeApplyScheduled = false;
let maximizeCleanup: (() => void) | null = null;
/**
 * 点背景关闭的延迟计时器（#1983）：提升为模块级，让 closeImageMaximize 能
 * 清掉它——否则「点背景 → 250ms 内重开」时旧计时器仍会关掉新浮层。
 */
let maximizeBackgroundCloseTimer: number | null = null;
const maximizePointers = new Map<number, { x: number; y: number }>();
let maximizePanStart: {
  px: number;
  py: number;
  tx: number;
  ty: number;
} | null = null;
let maximizePinchStart: { dist: number; scale: number } | null = null;
let maximizeDownPos: { x: number; y: number } | null = null;
/** 描述行是否折叠：点击描述行切换，重新选中图片时复位。 */
let captionCollapsed = false;
/** 描述区是否由工具条按钮显式打开；裁剪态强制隐藏，退出后恢复。 */
/**
 * 描述文字显隐开关（#1603 十二轮用户裁定）：**按图片**持久记录，跨选中态。
 * 按钮控制的是「这张图的描述文字在文档里显不显示」——图片取消选中、工具条
 * 消失后描述仍显示；再选中时按钮反映该图当前开关。
 *
 * key 用文档偏移；偏移漂移由 moveImageSelection 迁移。
 */
const captionOpenBy = new Set<number>();
let captionVisible = false;
/** 裁剪框是否挂着：由 imageCrop 通知，工具条据此标注裁剪按钮按下态。 */
let cropActive = false;
/** 当前编辑器视图：仅用于判断选中的图片是否仍在文档里（区分滚出视口与删除）。 */
let imageView: EditorView | null = null;
/** 工具条按下期间不把描述框的 blur 当成提交（否则点击「添加描述」会先关再开）。 */
let toolbarInteraction = false;
/**
 * 描述刚提交（blur/Enter）后的短窗口：同一次点击的 document 捕获监听与 IO
 * deselect 在此期间豁免，避免「点外部保存」把刚写回的标题连同选中态一起清掉。
 */
/**
 * 描述刚保存的标志（blur/Enter 提交时置位）。固定时长窗口在 WKWebView 的
 * blur→click 间隔下不可靠（#1603 三轮真机），改为**一次性 click 消费**：
 * 保存后的第一次 click 被它吸收（不触发 deselect），消费即清除——无时序
 * 依赖，无论 blur→click 间隔多久都成立。
 */
let captionJustSaved = false;
/** 当前打开的描述输入框：全局 click 在此同步提交（不依赖 blur 时序）。 */
let captionActiveInput: HTMLInputElement | null = null;
/** 当前输入的提交收尾（finish 完整路径：写回 + 移除输入框 + 刷新显隐）。 */
let captionCommitActive: (() => void) | null = null;
/** 输入框自带提交收尾（createCaptionInput 的 finish 闭包）。 */
type CaptionInputEl = HTMLInputElement & { __commit?: () => void };

const CAPTION_PLACEHOLDER = "输入图片描述";

const TOOLBAR_VIEWPORT_MARGIN = 8;

export function getSelectedImageFrom(): number | null {
  return selection?.from ?? null;
}

export function setImageView(view: EditorView | null): void {
  imageView = view;
}

export function setImageToolbarActions(next: ImageToolbarActions): void {
  actions = next;
  updateDisabledStates();
}

/**
 * 提交当前正在显示的描述输入框（如果有）。
 *
 * 点图片会触发 selectImage → applySelection 重建描述行，重建会移除输入框；
 * 若不先提交，用户刚录入的文字会随节点移除丢失（#1603 十三轮真机：
 * 「录入后点图片文字被清空」）。与「点外面提交」共用同一收尾路径。
 */
function commitActiveCaption(): void {
  const pending = captionActiveInput;
  if (!pending || !pending.isConnected) return;
  if (pending.style.display === "none") return;
  captionCommitActive?.();
}

export function selectImage(from: number, path: string, alt: string): void {
  // 先提交未收尾的描述，再重建选中态（点图片应保存而不是清空输入）。
  commitActiveCaption();
  selection = { from, path, alt };
  captionCollapsed = false;
  // 按钮反映这张图自己的开关状态（不是每次选中都重置）
  captionVisible = captionOpenBy.has(from);
  applySelection();
  ensureToolbar();
  setEditActive(false);
  // 按钮反映这张图自己的描述开关（十二轮：开关跨选中态持久）
  setCaptionActive(captionVisible);
  updateAlignStates();
  updateResetVisibility();
  positionToolbar();
  bindScrollWatcher();
  bindViewportObserver();
  scheduleReposition();
}

export function deselectImage(): void {
  commitActiveCaption();
  if (!selection) return;
  selection = null;
  // 不改 captionOpenBy：描述文字的显隐是图片自己的开关，取消选中后仍生效。
  captionVisible = false;
  clearScrollWatcher();
  if (viewportObserver) {
    viewportObserver.disconnect();
    viewportObserver = null;
  }
  applySelection();
  setEditActive(false);
  removeToolbar();
}

export function scheduleImageToolbarReposition(): void {
  scheduleReposition();
}

/**
 * 选中图片的文档偏移漂移了（上方键入 / 撤销）：把选中态迁到新偏移。
 *
 * 只在偏移真的变化时调用——纯文本输入每键都触发一次全量重定位会让工具条
 * 与图片在 WKWebView 上抖动（#1320）。
 */
export function moveImageSelection(
  nextFrom: number,
  nextDoc: { sliceString: (from: number, to: number) => string },
): void {
  if (!selection) return;
  // 判据是「映射后的偏移还落在图片引用上吗」，不是「偏移动了吗」——
  // 删除整块时 mapPos(0) 仍是 0，但图片已经不在文档里了。用事务的新文档
  // 判定，模块级 imageView 此刻还是旧 state。
  const stillInDoc = nextDoc.sliceString(nextFrom, nextFrom + 2) === "![";
  if (!stillInDoc) {
    deselectImage();
    return;
  }
  if (nextFrom === selection.from) return;
  // 描述开关跟着图片走：偏移漂移时迁移 key，否则开关会「丢」。
  if (captionOpenBy.has(selection.from)) {
    captionOpenBy.delete(selection.from);
    captionOpenBy.add(nextFrom);
  }
  selection = { ...selection, from: nextFrom };
  applySelection();
  // 滚动期偏移漂移：清隐藏态再定位，避免防抖定时器把新偏移的定位覆盖掉。
  setScrolling(false);
  updateResetVisibility();
  positionToolbar();
  bindScrollWatcher();
  bindViewportObserver();
  scheduleReposition();
}

/**
 * 把选中态套到某个 widget DOM 上：data-selected + 4 个角点 + 8 个缩放把手
 * + 描述行。描述行随选中态增删，内容按 data-image-title 渲染。
 */
export function markImageWidgetSelected(
  el: HTMLElement,
  isSelected: boolean,
): void {
  el.dataset.selected = isSelected ? "true" : "false";
  el.querySelectorAll(".cm-image-corner").forEach((dot) => dot.remove());
  el.querySelectorAll(".cm-image-handle").forEach((handle) => handle.remove());
  const from = fromOf(el);
  const keepCaption = isSelected || (from !== null && captionOpenBy.has(from));
  // 描述行：选中时必有；未选中时只要该图开关开着也保留（#1603 十二轮：
  // 描述显隐是图片自己的开关，点外面取消选中不影响文字显示）。
  el.querySelectorAll(".cm-image-caption").forEach((caption) =>
    caption.remove(),
  );
  if (keepCaption) applyCaptionVisibility(appendCaptionLine(el), from);
  if (!isSelected) return;
  for (const { corner } of CORNER_POSITIONS) {
    const dot = document.createElement("span");
    dot.className = "cm-image-corner";
    dot.dataset.corner = corner;
    el.appendChild(dot);
  }
  // 文字回退（解析不出 URL）没有 <img>，不出缩放把手。
  if (!el.querySelector("img")) return;
  for (const { handle, cursor } of IMAGE_RESIZE_HANDLES) {
    const span = document.createElement("span");
    span.className = "cm-image-handle";
    span.dataset.handle = handle;
    span.style.cursor = cursor;
    span.title = "拖动调整图片大小";
    if (handle === "e") {
      // 旧单把手类名 / testid 保留在 e 上，2.1 拖拽测试靠它锚定。
      span.classList.add("cm-image-resize");
      span.setAttribute("data-testid", "cm-image-resize");
    }
    el.appendChild(span);
  }
}

// --- 描述行（#657） -----------------------------------------------------------

const CAPTION_TEXT_SELECTOR =
  ".cm-image-caption-text, .cm-image-caption-placeholder, .cm-image-caption-collapsed";

const CAPTION_COLLAPSED_TEXT = "显示描述";

/** 描述行文本态：折叠态显示「显示描述」，否则有标题显示标题、没有显示占位。 */
function setCaptionText(caption: HTMLElement, title: string): void {
  let span = caption.querySelector<HTMLElement>(CAPTION_TEXT_SELECTOR);
  if (!span) {
    span = document.createElement("span");
    caption.insertBefore(span, caption.firstChild);
  }
  if (captionCollapsed) {
    span.className = "cm-image-caption-collapsed";
    span.textContent = CAPTION_COLLAPSED_TEXT;
  } else {
    span.className =
      title === "" ? "cm-image-caption-placeholder" : "cm-image-caption-text";
    span.textContent = title === "" ? CAPTION_PLACEHOLDER : title;
  }
  caption.setAttribute("aria-expanded", captionCollapsed ? "false" : "true");
}

function captionInputOf(caption: HTMLElement): HTMLInputElement | null {
  return caption.querySelector<HTMLInputElement>(
    '[data-testid="img-caption-input"]',
  );
}

function showCaptionText(caption: HTMLElement): void {
  const span = caption.querySelector<HTMLElement>(CAPTION_TEXT_SELECTOR);
  if (span) span.style.display = "";
}

/**
 * 描述输入框：默认 `display:none` 挂在描述行里，点「添加描述」或占位行时
 * 才显示。Enter 提交、blur 提交、Esc 取消；收尾后移除输入框回到文本态。
 */
function createCaptionInput(
  caption: HTMLElement,
  widgetEl: HTMLElement,
): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "text";
  input.className = "cm-image-caption-input";
  input.dataset.testid = "img-caption-input";
  input.style.display = "none";
  input.placeholder = CAPTION_PLACEHOLDER;
  input.setAttribute("aria-label", "图片描述");
  input.addEventListener("mousedown", (event) => event.stopPropagation());
  // 提交回调挂在输入框自身上；**登记为活跃**只在真正显示时做（showCaptionInput），
  // 否则 widget 重建产生的 display:none 空框会顶替正在编辑的框，点外面时
  // 判定不到可见框 → 不吸收点击 → 图片被 deselect（#1603 十一轮真机）。
  (input as CaptionInputEl).__commit = () => finish(input.value.trim());

  const finish = (value: string): void => {
    input.dataset.finishing = "1";
    const from = Number(widgetEl.dataset.imageFrom);
    const current = widgetEl.dataset.imageTitle ?? "";
    const saved = value !== current;
    if (saved) {
      captionJustSaved = true;
      actions.onImageSetTitle?.(from, value);
    }
    if (captionActiveInput === input) captionActiveInput = null;
    if (captionCommitActive === (input as CaptionInputEl).__commit) {
      captionCommitActive = null;
    }
    input.remove();
    // 文本态同步为新值：不刷新会保留打开输入框前的旧文本/占位符，
    // 用户看到「保存了但描述行没变」（#1603 九轮反馈）。
    setCaptionText(caption, value);
    captionCollapsed = false;
    showCaptionText(caption);
    // 保存（blur/Enter）后描述行保持展开、按钮选中——用户「输入文字保存后
    // 看到描述」的预期（#1603 四轮真机）。「描述区默认隐藏」指选中初态；
    // 展开态下的保存不收起（规格澄清 2026-11-27：按钮是显隐切换，不反改状态）。
    if (saved) {
      captionVisible = true;
      const fromKey = fromOf(widgetEl);
      if (fromKey !== null) captionOpenBy.add(fromKey);
    }
    setCaptionActive(captionVisible);
    applyCaptionVisibility(caption, fromOf(widgetEl));
  };

  input.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      finish(input.value.trim());
    } else if (event.key === "Escape") {
      event.preventDefault();
      input.dataset.finishing = "1";
      if (captionActiveInput === input) captionActiveInput = null;
      if (captionCommitActive === (input as CaptionInputEl).__commit) {
        captionCommitActive = null;
      }
      setCaptionText(caption, widgetEl.dataset.imageTitle ?? "");
      input.remove();
      showCaptionText(caption);
      setCaptionActive(captionVisible);
      applyCaptionVisibility(caption, fromOf(widgetEl));
    }
  });
  // 不监听 blur（#1603 八轮定案）：真机/headless 上 input.focus() 后立即失焦
  // （点工具条按钮、CM6 抢焦点）会当场触发提交把输入框收掉——「输入框一闪
  // 就没了 / 内容清空」的全部来源。提交只走两条确定路径：
  //   1. Enter（keydown）
  //   2. 点输入框外的任意处（document 级 click 同步提交，见底部 handler）
  // 两者都不依赖焦点时序，WKWebView/Chromium 行为一致。
  caption.appendChild(input);
  return input;
}

function showCaptionInput(caption: HTMLElement, widgetEl: HTMLElement): void {
  const input =
    captionInputOf(caption) ?? createCaptionInput(caption, widgetEl);
  const span = caption.querySelector<HTMLElement>(CAPTION_TEXT_SELECTOR);
  if (span) span.style.display = "none";
  delete input.dataset.closing;
  delete input.dataset.finishing;
  input.style.display = "";
  // 显示即登记（与上面对称）：这是唯一能被「点外面」提交的输入框。
  captionActiveInput = input;
  captionCommitActive = (input as CaptionInputEl).__commit ?? null;
  input.value = widgetEl.dataset.imageTitle ?? "";
  input.focus();
  input.select();
  setCaptionActive(true);
  applyCaptionVisibility(caption, fromOf(widgetEl));
}

function hideCaptionInput(caption: HTMLElement, widgetEl: HTMLElement): void {
  const input = captionInputOf(caption);
  if (!input) return;
  // 只处理**正在显示**的输入框（#1603 九轮）：重建后的 widget 都带一个
  // display:none 的空框，拿它的空值写回会把刚保存的描述清掉。
  if (input.style.display === "none") {
    input.dataset.closing = "1";
    showCaptionText(caption);
    setCaptionActive(false);
    applyCaptionVisibility(caption, fromOf(widgetEl));
    return;
  }
  const value = input.value.trim();
  const current = widgetEl.dataset.imageTitle ?? "";
  input.dataset.closing = "1";
  if (captionActiveInput === captionInputOf(caption)) captionActiveInput = null;
  input.style.display = "none";
  showCaptionText(caption);
  setCaptionActive(false);
  applyCaptionVisibility(caption, fromOf(widgetEl));
  if (value !== current) {
    captionJustSaved = true;
    actions.onImageSetTitle?.(Number(widgetEl.dataset.imageFrom), value);
  }
  setCaptionText(caption, value);
}

/**
 * 工具条「描述」：切换描述区显隐。默认隐藏；打开时回填已有标题并进入编辑，
 * 再点收起。
 */
export function editSelectedImageCaption(): void {
  if (!selection) return;
  const el = document.querySelector<HTMLElement>(
    `.cm-image-widget[data-image-from="${selection.from}"]`,
  );
  const caption = el?.querySelector<HTMLElement>(".cm-image-caption");
  if (!el || !caption) return;
  const from = fromOf(el);
  const next = !captionVisible;
  // 开关按图片持久（#1603 十二轮）：关闭即从集合移除，打开即加入。
  if (from !== null) {
    if (next) captionOpenBy.add(from);
    else captionOpenBy.delete(from);
  }
  captionVisible = next;
  setCaptionActive(captionVisible);
  if (!captionVisible) {
    // 只隐藏、不移除：移除后再次打开时找不到 caption 容器，输入框永远不会
    // 出现（十二轮真机回归）。取消选中时由 markImageWidgetSelected 按开关清理。
    hideCaptionInput(caption, el);
    applyCaptionVisibility(caption, from);
    return;
  }
  captionCollapsed = false;
  showCaptionInput(caption, el);
}

function appendCaptionLine(el: HTMLElement): HTMLElement {
  const title = el.dataset.imageTitle ?? "";
  const caption = document.createElement("div");
  caption.className = "cm-image-caption";
  caption.dataset.testid = "img-caption";
  setCaptionText(caption, title);
  createCaptionInput(caption, el);
  // mousedown 不冒泡：CM6 会抢焦点，输入框还没聚焦就被打掉。
  caption.addEventListener("mousedown", (event) => event.stopPropagation());
  caption.addEventListener("click", (event) => {
    event.stopPropagation();
    const input = captionInputOf(caption);
    if (input && input.style.display !== "none") return;
    if (title === "") {
      if (typeof actions.onImageSetTitle !== "function") return;
      showCaptionInput(caption, el);
      return;
    }
    captionCollapsed = !captionCollapsed;
    setCaptionText(caption, title);
  });
  el.appendChild(caption);
  return caption;
}

function applySelection(): void {
  const selectedFrom = selection?.from ?? null;
  document.querySelectorAll<HTMLElement>(".cm-image-widget").forEach((el) => {
    const from = el.dataset.imageFrom ? Number(el.dataset.imageFrom) : null;
    markImageWidgetSelected(el, from !== null && from === selectedFrom);
  });
}

function ensureToolbar(): void {
  if (toolbarEl) return;
  toolbarEl = document.createElement("div");
  toolbarEl.className = "cm-image-toolbar";
  toolbarEl.dataset.testid = "img-toolbar";
  for (const spec of BUTTON_SPECS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.testid = spec.testid;
    btn.title = spec.label;
    btn.setAttribute("aria-label", spec.label);
    btn.appendChild(renderIcon(spec.icon));
    btn.addEventListener("click", () => runAction(spec.action));
    toolbarEl.appendChild(btn);
  }
  document.body.appendChild(toolbarEl);
  toolbarEl.addEventListener("pointerdown", () => {
    toolbarInteraction = true;
    window.setTimeout(() => {
      toolbarInteraction = false;
    }, 0);
  });
  toolbarEl.addEventListener("click", () => {
    toolbarInteraction = false;
  });
  updateDisabledStates();
  updateCropState();
}

function removeToolbar(): void {
  toolbarEl?.remove();
  toolbarEl = null;
}

const ALIGN_BUTTON_TESTIDS: Readonly<Record<string, string>> = {
  left: "img-toolbar-align-left",
  center: "img-toolbar-align-center",
  right: "img-toolbar-align-right",
};

/**
 * 按选中图片的 data-align 标注工具条对齐按钮的 active 态。容器缺省按 center
 * 渲染，属性块被清掉后（用户选居中）仍要保持居中按钮为 true。
 */
function updateAlignStates(): void {
  if (!toolbarEl || !selection) return;
  const el = document.querySelector<HTMLElement>(
    `.cm-image-widget[data-image-from="${selection.from}"]`,
  );
  const align = el?.dataset.align ?? "center";
  for (const [key, testid] of Object.entries(ALIGN_BUTTON_TESTIDS)) {
    const btn = toolbarEl.querySelector<HTMLButtonElement>(
      `[data-testid="${testid}"]`,
    );
    btn?.setAttribute("aria-pressed", key === align ? "true" : "false");
  }
}

function updateCropState(): void {
  if (!toolbarEl) return;
  const btn = toolbarEl.querySelector<HTMLButtonElement>(
    '[data-testid="img-toolbar-crop"]',
  );
  if (!btn) return;
  btn.classList.toggle("is-active", cropActive);
  btn.setAttribute("aria-pressed", cropActive ? "true" : "false");
}

/**
 * 「重置图片」按钮可见性（E-39）：仅当当前选中图片已有 crop 属性时出现。
 * 判据用 widget DOM 上的 `.image-crop-window`（有 crop 时 toDOM 才渲染它），
 * 不重新解析文档。DOM 常驻，只切 display，不重建工具条。
 */
function updateResetVisibility(): void {
  if (!toolbarEl || !selection) return;
  const btn = toolbarEl.querySelector<HTMLButtonElement>(
    '[data-testid="img-toolbar-reset"]',
  );
  if (!btn) return;
  const el = document.querySelector<HTMLElement>(
    `.cm-image-widget[data-image-from="${selection.from}"]`,
  );
  const hasCrop = !!el?.querySelector(".image-crop-window");
  btn.style.display = hasCrop ? "" : "none";
}

/** 「添加描述」按钮选中态：与描述输入区显隐同步（默认未选中）。 */
function setCaptionActive(active: boolean): void {
  const btn = toolbarEl?.querySelector<HTMLButtonElement>(
    '[data-testid="img-toolbar-comment"]',
  );
  if (!btn) return;
  btn.classList.toggle("is-active", active);
  btn.setAttribute("aria-pressed", active ? "true" : "false");
}

/** 「AI 编辑」按钮选中态：默认不选中，仅由显式调用决定。 */
function setEditActive(active: boolean): void {
  const btn = toolbarEl?.querySelector<HTMLButtonElement>(
    '[data-testid="img-toolbar-ai"]',
  );
  if (!btn) return;
  btn.classList.toggle("is-active", active);
  btn.setAttribute("aria-pressed", active ? "true" : "false");
}

/** 描述区实际显隐：该图片开关打开且不在裁剪态。 */
function captionDisplayed(from: number | null): boolean {
  if (cropActive) return false;
  if (from !== null && Number.isFinite(from)) return captionOpenBy.has(from);
  return captionVisible;
}

function applyCaptionVisibility(
  caption: HTMLElement,
  from: number | null,
): void {
  caption.style.display = captionDisplayed(from) ? "" : "none";
}

/** 从 widget DOM 取当前文档偏移。 */
function fromOf(el: HTMLElement): number | null {
  const n = Number(el.dataset.imageFrom);
  return Number.isFinite(n) ? n : null;
}

/** 裁剪框开关：imageCrop 在挂载 / 收尾时调用，工具条同步按下态并强制隐藏描述区。 */
export function notifyImageCropState(active: boolean): void {
  cropActive = active;
  updateCropState();
  updateResetVisibility();
  const el = selection
    ? document.querySelector<HTMLElement>(
        `.cm-image-widget[data-image-from="${selection.from}"]`,
      )
    : null;
  const caption = el?.querySelector<HTMLElement>(".cm-image-caption");
  if (caption && el) applyCaptionVisibility(caption, fromOf(el));
  // 裁剪态切换要同步所有非选中但开着描述的图片
  document.querySelectorAll<HTMLElement>(".cm-image-widget").forEach((w) => {
    const c = w.querySelector<HTMLElement>(".cm-image-caption");
    if (c) applyCaptionVisibility(c, fromOf(w));
  });
}

function updateDisabledStates(): void {
  if (!toolbarEl) return;
  for (const spec of BUTTON_SPECS) {
    const btn = toolbarEl.querySelector<HTMLButtonElement>(
      `[data-testid="${spec.testid}"]`,
    );
    if (!btn) continue;
    const available = isActionAvailable(spec.action);
    btn.disabled = !available;
    if (!available && spec.disabledTitle) btn.title = spec.disabledTitle;
  }
}

function isActionAvailable(action: string): boolean {
  switch (action) {
    case "ai":
      return typeof actions.onImageAi === "function";
    case "crop":
      return typeof actions.onImageCrop === "function";
    case "reset":
      return typeof actions.onImageReset === "function";
    case "comment":
      return typeof actions.onImageComment === "function";
    case "align-left":
    case "align-center":
    case "align-right":
      return typeof actions.onImageAlign === "function";
    case "cut":
      return typeof actions.onImageCut === "function";
    case "copy":
      return typeof actions.onImageCopy === "function";
    case "delete":
      return typeof actions.onImageDelete === "function";
    default:
      return false;
  }
}

function runAction(action: string): void {
  if (!selection) return;
  const { from, path, alt } = selection;
  switch (action) {
    case "ai":
      actions.onImageAi?.(path, alt);
      break;
    case "crop":
      actions.onImageCrop?.(from);
      break;
    case "reset":
      actions.onImageReset?.(from);
      break;
    case "comment":
      actions.onImageComment?.(from);
      break;
    case "align-left":
      actions.onImageAlign?.(from, "left");
      break;
    case "align-center":
      actions.onImageAlign?.(from, "center");
      break;
    case "align-right":
      actions.onImageAlign?.(from, "right");
      break;
    case "cut":
      actions.onImageCut?.(from);
      break;
    case "copy":
      actions.onImageCopy?.(from);
      break;
    case "delete":
      actions.onImageDelete?.(from);
      break;
  }
}

function selectedImageStillInDoc(): boolean {
  if (!imageView || !selection) return false;
  const doc = imageView.state.doc.toString();
  return (
    doc.charAt(selection.from) === "!" && doc.charAt(selection.from + 1) === "["
  );
}

function positionToolbar(): void {
  if (!toolbarEl || !selection) return;
  // 滚动期一律不读布局：读到的滚动位置滞后于当前帧，写回就是逐帧追图。
  if (scrolling) return;
  updateResetVisibility();
  const el = document.querySelector<HTMLElement>(
    `.cm-image-widget[data-image-from="${selection.from}"]`,
  );
  if (!el) {
    // 图片仍在文档里：只是滚出视口被 CM6 卸载了 widget——收起工具条但保留
    // 选中，滚回时由 widget 的 toDOM 重新套选中态。只有文档里也不再有
    // 该图片（删除 / 剪切）才收掉选中态。
    if (selectedImageStillInDoc()) {
      toolbarEl.style.display = "none";
      return;
    }
    deselectImage();
    return;
  }

  // 先显示再测量：隐藏态的 getBoundingClientRect 全为 0，无法夹取。
  toolbarEl.style.display = "";
  const rect = el.getBoundingClientRect();
  const toolbarRect = toolbarEl.getBoundingClientRect();
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const margin = TOOLBAR_VIEWPORT_MARGIN;

  // 目标：工具条底边中点贴在图片上方 margin 处；transform 为
  // translate(-50%, -100%)，所以 left/top 是渲染左上角偏移后的锚点。
  const centerX = rect.left + rect.width / 2;
  const anchorY = rect.top - margin;
  const halfW = toolbarRect.width / 2;
  const left = Math.min(
    Math.max(margin + halfW, centerX),
    viewportW - margin - halfW,
  );
  const top = Math.min(
    Math.max(margin + toolbarRect.height, anchorY),
    viewportH - margin,
  );
  toolbarEl.style.left = `${left}px`;
  toolbarEl.style.top = `${top}px`;
}

function scheduleReposition(): void {
  if (repositionFrame !== null) return;
  if (typeof requestAnimationFrame !== "function") {
    positionToolbar();
    updateAlignStates();
    return;
  }
  repositionFrame = requestAnimationFrame(() => {
    repositionFrame = null;
    positionToolbar();
    updateAlignStates();
  });
}

/** 工具条进入 / 退出滚动隐藏态。class 是唯一判据，CSS 负责 display。 */
function setScrolling(next: boolean): void {
  if (!toolbarEl || scrolling === next) return;
  scrolling = next;
  toolbarEl.classList.toggle("is-scrolling", next);
}

/**
 * 滚动期隐藏（方案A）：滚动事件只置标志 + 起防抖，不做任何位置重算；
 * 停滚防抖到期后清标志并一次定位，工具条在图片当前位置重现。
 */
function onToolbarScroll(): void {
  setScrolling(true);
  if (scrollDebounce !== null) window.clearTimeout(scrollDebounce);
  scrollDebounce = window.setTimeout(() => {
    scrollDebounce = null;
    setScrolling(false);
    positionToolbar();
    updateAlignStates();
  }, SCROLL_DEBOUNCE_MS);
}

function clearScrollWatcher(): void {
  if (scrollDebounce !== null) {
    window.clearTimeout(scrollDebounce);
    scrollDebounce = null;
  }
  setScrolling(false);
  if (scrollTarget && onScrollTarget) {
    scrollTarget.removeEventListener("scroll", onScrollTarget);
  }
  scrollTarget = null;
  onScrollTarget = null;
}

/**
 * 滚动判定挂当前选中图片所在的编辑器滚动容器（`.cm-scroller`），passive。
 * 多 panel / 多编辑器实例各挂自己的 scroller，切图时先解绑旧的。
 */
function bindScrollWatcher(): void {
  clearScrollWatcher();
  if (!selection) return;
  const el = document.querySelector<HTMLElement>(
    `.cm-image-widget[data-image-from="${selection.from}"]`,
  );
  const scroller = el?.closest(".cm-scroller") as HTMLElement | null;
  if (!scroller) return;
  scrollTarget = scroller;
  onScrollTarget = onToolbarScroll;
  scroller.addEventListener("scroll", onToolbarScroll, { passive: true });
}

/**
 * 视口判定改 IntersectionObserver：图片完全离开视口时隐藏工具条并清选中态，
 * 不再由 positionToolbar 逐帧读 rect 判断。观察对象随选中图片切换。
 */
function bindViewportObserver(): void {
  if (viewportObserver) {
    viewportObserver.disconnect();
    viewportObserver = null;
  }
  if (!selection) return;
  const el = document.querySelector<HTMLElement>(
    `.cm-image-widget[data-image-from="${selection.from}"]`,
  );
  if (!el || typeof IntersectionObserver !== "function") return;
  viewportObserver = new IntersectionObserver(
    (entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      // 已脱离文档的旧 widget（属性编辑触发重建后旧元素被替换）ratio 同样是 0，
      // 但那是「观察目标失效」而非「图片离开视口」——据此 deselect 会误清活选中态。
      if (!entry.target.isConnected) return;
      if (captionJustSaved) {
        captionJustSaved = false;
        return;
      }
      if (entry.intersectionRatio === 0) {
        deselectImage();
      }
    },
    { threshold: [0, 1] },
  );
  viewportObserver.observe(el);
}

/**
 * 缩放诊断探针（#2096，仅 DEV 构建 + 显式开关）。
 *
 * 真机现象：同会话前两轮缩放顺滑、之后变慢；关闭重开后首次放大跳动、紧接着
 * 缩小很慢。headless 不复现，需真机取证区分 JS 侧（apply 耗时）与渲染侧
 * （帧间隔）。每次 apply 记一行 JSON 到 `<docPath>.zoom-debug.log`。
 *
 * 开启：dev 控制台 `localStorage.setItem("biaoyue:zoom-probe", "1")` 后重启。
 * 默认关闭；浏览器 / mock 环境只入 ring buffer 不写文件；纯观察者不改行为。
 */
const ZOOM_PROBE_KEY = "biaoyue:zoom-probe";

function zoomProbeEnabled(): boolean {
  if (!import.meta.env.DEV || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(ZOOM_PROBE_KEY) === "1";
  } catch {
    return false;
  }
}

interface ZoomProbeRecord {
  ts: number;
  source: string;
  scale: number;
  imgW: number;
  imgH: number;
  stageClientW: number;
  stageClientH: number;
  scrollLeft: number;
  scrollTop: number;
  preserve: boolean;
  applyMs: number;
  frameGapMs: number;
}

const zoomProbeLines: string[] = [];
let zoomProbeFlushTimer: number | null = null;
let zoomProbeSessionText = "";
let zoomProbeLastFrameAt = 0;
let zoomProbeSource = "open";

function zoomProbeLogPath(): string | null {
  const state = useStore.getState();
  const tabId = state.activeTabId;
  const path = tabId ? state.tabs[tabId]?.path : null;
  return path ? `${path}.zoom-debug.log` : null;
}

function zoomProbeScheduleFlush(): void {
  if (zoomProbeFlushTimer !== null) return;
  zoomProbeFlushTimer = window.setTimeout(() => {
    zoomProbeFlushTimer = null;
    void zoomProbeFlush();
  }, 400);
}

async function zoomProbeFlush(): Promise<void> {
  if (!isTauriEnv() || zoomProbeLines.length === 0) return;
  const path = zoomProbeLogPath();
  if (!path) return;
  const payload = `${zoomProbeLines.join("\n")}\n`;
  zoomProbeLines.length = 0;
  zoomProbeSessionText += payload;
  try {
    await invoke("save_file", { path, content: zoomProbeSessionText });
  } catch {
    /* 落盘失败静默：探针绝不影响主流程 */
  }
}

/**
 * 记一次 apply。`source` 由调用点透传（wheel/gesture/pointer/key/button/reset/
 * open/resize）；未透传时沿用上一次标记（模块级，跨 apply 存活）。
 */
function zoomProbeRecord(source: string, applyMs: number): void {
  if (!zoomProbeEnabled()) return;
  zoomProbeSource = source;
  const now = performance.now();
  const frameGapMs =
    zoomProbeLastFrameAt > 0 ? now - zoomProbeLastFrameAt : 0;
  zoomProbeLastFrameAt = now;
  const img = maximizeImg;
  const stage = maximizeStageEl;
  const record: ZoomProbeRecord = {
    ts: Math.round(now),
    source,
    scale: maximizeTransform.scale,
    imgW: img?.offsetWidth ?? 0,
    imgH: img?.offsetHeight ?? 0,
    stageClientW: stage?.clientWidth ?? 0,
    stageClientH: stage?.clientHeight ?? 0,
    scrollLeft: Math.round(stage?.scrollLeft ?? 0),
    scrollTop: Math.round(stage?.scrollTop ?? 0),
    preserve: stage !== null && maximizeShouldPreserveViewport(),
    applyMs: Math.round(applyMs * 100) / 100,
    frameGapMs: Math.round(frameGapMs * 100) / 100,
  };
  zoomProbeLines.push(`APPLY ${JSON.stringify(record)}`);
  zoomProbeScheduleFlush();
}

/** 缩放 UI 同步钩子：由 openImageMaximize 注入，滚轮/捏合/按钮/复位共用。 */
let maximizeRefreshUi: (() => void) | null = null;
/**
 * 最近一次「用户主动缩放」的时间戳（滚轮 / 捏合 / ± 按钮）。
 *
 * 真机（#1603）：调整大小之后缩放自动还原 100%——WKWebView 上调整结束的
 * pointerup 可能被 overlay 的 dblclick 判定吞掉并复位。headless 复现不出，
 * 故做防御：用户调整后 3 秒内，任何「把 scale 写回 1」的重绘若并非显式
 * 复位意图（reset 按钮 / 双击背景 / 多图切换），一律跳过。
 */
let lastUserZoomAt = 0;
/** 显式复位意图：reset 按钮 / 双击背景——它们必须立刻生效，不受守卫拦截。 */
let maximizeResetIntent = false;
/**
 * 已调度但尚未执行的复位意图（#2094）：复位走 rAF 后，同步代码会把
 * maximizeResetIntent 清回 false，帧回调里守卫就看不到它、把复位当成
 * 「延迟回 1 覆盖」拦掉。这里把意图保持到帧内 apply 消费。
 */
let maximizePendingResetIntent = false;
/**
 * 已调度但尚未执行的用户缩放意图（#2094）：缩放走 rAF 后，同步代码会把
 * maximizeUserZoomIntent 清回 false，帧回调里守卫就看不到它、把「缩小正好
 * 跨到 100%」的那一帧当成延迟复位覆盖跳过 —— 死步复发。这里把意图保持到
 * 帧内 apply 消费，与 maximizePendingResetIntent 同一范式。
 */
let maximizePendingUserZoomIntent = false;
/**
 * 显式用户缩放意图（#2085）：滚轮 / 捏合 / ± 按钮写帧时置真，让 #1603 守卫
 * 放行。没有它，用户把 scale 从 1.0x 缩回 1.0x（100% 附近的缩小第一步、
 * 双击还原后的第一次放大）会被守卫当成「延迟回 1 覆盖」跳过 —— 真机表现为
 * 100% 处死步、还原后起始捏合不灵敏。
 */
let maximizeUserZoomIntent = false;
const USER_ZOOM_GUARD_MS = 3000;
/**
 * 手势活跃窗口（#2085）：WebKit 捏合会同时派发 gesture* 与 ctrlKey wheel，
 * 两者都缩放会叠加成双倍步进。gesturestart 到 gestureend 后 200ms 内，
 * ctrlKey wheel 只 preventDefault 不重复缩放；普通滚轮不受影响。
 */
const GESTURE_DEDUP_MS = 200;
let maximizeGestureActiveUntil = 0;

/**
 * 调度一次 apply（#2094）：rAF 去重，帧内应用**最新**目标状态。
 *
 * 触控板 pinch / wheel 每帧可派发多个事件，旧实现每个事件同步走一遍
 * 读 client → 写宽高 → 读 offset/client → 写边距 → 强制 layout → 读 scroll，
 * 图片越大越慢，两轮后累积成可感卡顿。这里只更新状态 + 保证有一帧在途。
 */
function scheduleMaximizeApply(): void {
  if (maximizeApplyScheduled) return;
  maximizeApplyScheduled = true;
  // 一律走 rAF（#2094）：帧内应用最新目标状态，合并同帧多事件。e2e 需要
  // 同步语义时由测试注入同步回调的桩（见 image-zoom-cap.spec.ts 的 dropRaf），
  // 不再靠 `toString().includes("[native code]")` 字符串嗅探猜测环境。
  maximizeApplyFrame = requestAnimationFrame(() => {
    maximizeApplyScheduled = false;
    maximizeApplyFrame = null;
    maximizeApplyTransform();
  });
}

/** 标记一次显式复位：意图保持到帧内 apply 消费（见 maximizePendingResetIntent）。 */
function maximizeMarkResetIntent(): void {
  maximizeResetIntent = true;
  maximizePendingResetIntent = true;
}

/** 读入一次布局几何（#2094）：整个 apply 只在此处读 DOM，写阶段只写不读。 */
function maximizeReadLayoutPlan(): MaximizeLayoutPlan | null {
  const img = maximizeImg;
  const stage = maximizeStageEl;
  if (!img || !stage) return null;
  const baseW = maximizeBaseWidth || img.clientWidth || img.naturalWidth;
  const baseH = maximizeBaseHeight || img.clientHeight || img.naturalHeight;
  if (!(baseW > 0) || !(baseH > 0)) return null;
  const ratio =
    img.naturalWidth > 0 && img.naturalHeight > 0
      ? img.naturalWidth / img.naturalHeight
      : baseW / baseH;
  return {
    baseW,
    baseH,
    ratio,
    imgW: img.offsetWidth,
    imgH: img.offsetHeight,
    stageW: stage.clientWidth,
    stageH: stage.clientHeight,
  };
}

function maximizeApplyTransform(): void {
  if (!maximizeImg) return;
  const zoomProbeStart = performance.now();
  const { scale, tx, ty, rotation } = maximizeTransform;
  // 帧内消费的复位意图（#2094）：调度时记下，帧回调里据此放行守卫。
  const resetIntent = maximizeResetIntent || maximizePendingResetIntent;
  maximizePendingResetIntent = false;
  // 帧内消费的用户缩放意图（#2094）：同步布尔在帧回调前已被清回 false，
  // 跨 100% 的那一帧会漏判成延迟复位覆盖 —— 死步复发。
  const userZoomIntent = maximizeUserZoomIntent || maximizePendingUserZoomIntent;
  maximizePendingUserZoomIntent = false;
  // 守卫：用户刚调整过（3 秒内）且本次写入是把 scale 拉回 1（±0.001 容差，
  // 兜住浮点累乘），而调用方并非显式复位 —— 判定为延迟/误判覆盖，跳过。
  if (
    !resetIntent &&
    !userZoomIntent &&
    Math.abs(scale - 1) < 1e-3 &&
    Math.abs(tx) < 1e-3 &&
    Math.abs(ty) < 1e-3 &&
    performance.now() - lastUserZoomAt < USER_ZOOM_GUARD_MS
  ) {
    return;
  }
  const stage = maximizeStageEl;
  const preserve = stage !== null && maximizeShouldPreserveViewport();
  // 无变化写入短路（#2094）：transform 与上次写入相同且无待补偿滚动时，
  // 不碰 style。连续重复事件（如已到上限的缩放）因此零成本。
  //
  // 短路只跳过**写入**；stage client 由 resize / open 维护，不在热路径重读
  // （#2094 headless 实测：每事件重读 client 时 overlay 滚动条出现会让边距
  // 钉在过期尺寸上，中心偏移 60px）。
  if (
    !preserve &&
    Math.abs(scale - maximizeLastApplied.scale) < 1e-9 &&
    Math.abs(tx - maximizeLastApplied.tx) < 1e-9 &&
    Math.abs(ty - maximizeLastApplied.ty) < 1e-9 &&
    Math.abs(rotation - maximizeLastApplied.rotation) < 1e-9
  ) {
    return;
  }
  const plan = maximizeReadLayoutPlan();
  // 捏合跳变补偿（#2070）：写入布局尺寸/边距会改变 scrollWidth/Height，
  // WKWebView 随之重置或钳制 scrollLeft/scrollTop（scroll anchoring 不保证），
  // 旧偏移在新尺寸下不再对应视口中心 → 图片突然居左/居上。
  //
  // 必须在写 width/margin **之前**记录旧 scrollWidth/Height：style 写入后
  // 浏览器会立即更新 scrollWidth，若读到新值再算比例，margin 写入后
  // scrollWidth 二次变化会让补偿基准漂移（实测比例每步衰减）。
  const prevScroll = preserve
    ? {
        left: stage!.scrollLeft,
        top: stage!.scrollTop,
        width: stage!.scrollWidth,
        height: stage!.scrollHeight,
      }
    : null;
  const ratio =
    preserve && prevScroll !== null
      ? viewportCenterRatio({
          scrollLeft: prevScroll.left,
          scrollTop: prevScroll.top,
          clientWidth: stage!.clientWidth,
          clientHeight: stage!.clientHeight,
          scrollWidth: prevScroll.width,
          scrollHeight: prevScroll.height,
        })
      : null;
  // 缩放写进布局尺寸：图片宽度可超容器宽，stage 因此可横向滚动（A1）。
  // 基准未测出时（异步链失手）用当前布局尺寸兜底，保证布局宽高始终被写，
  // scale 状态与渲染尺寸不再脱节（#1998）。
  if (plan && isUsableLayoutPlan(plan)) {
    const { width, height } = layoutSizeFromScale(plan, scale);
    maximizeImg.style.width = `${width}px`;
    maximizeImg.style.height = `${height}px`;
    // 居中改由 JS 边距承担（#2045）：stage 弃用 flex 居中 + overflow——居中
    // 溢出时上/左是负溢出，scrollTop 不能为负，图片上/左边界永远够不到，
    // scrollHeight 也不含负溢出（滚动条比例失真）。边距写 (stageClient-图片)/2
    // （可负）：图片中心恒钉 stage 中心（#1982），四向溢出都进 scrollHeight。
    const margin = stageMarginFromPlan(plan, width, height);
    maximizeImg.style.marginLeft = `${margin.marginLeft}px`;
    maximizeImg.style.marginTop = `${margin.marginTop}px`;
  }
  maximizeImg.style.transform = `translate(${tx}px, ${ty}px) rotate(${rotation}deg)`;
  if (stage && ratio) {
    // 强制布局：边距/宽高已写，scrollWidth/Height 必须读到新值再还原。
    void stage.offsetHeight;
    const restored = restoreViewportCenter(ratio, {
      clientWidth: stage.clientWidth,
      clientHeight: stage.clientHeight,
      scrollWidth: stage.scrollWidth,
      scrollHeight: stage.scrollHeight,
    });
    stage.scrollLeft = restored.scrollLeft;
    stage.scrollTop = restored.scrollTop;
  }
  maximizeLastApplied = { scale, tx, ty, rotation };
  maximizeRefreshUi?.();
  zoomProbeRecord(zoomProbeSource, performance.now() - zoomProbeStart);
}

/**
 * 是否需要在写入布局时保留视口中心（#2070）。
 *
 * 仅「内容真的超出可视区」时需要补偿：内容小于 stage 时无滚动余量，偏移恒 0，
 * 补偿无意义；1× 适配（renderCurrent / measureFit）会重置 scale，此时若沿用
 * 旧比例反而会把刚复位的居中态拖偏——故显式复位意图与 1× 适配路径不补偿。
 */
function maximizeShouldPreserveViewport(): boolean {
  const stage = maximizeStageEl;
  if (!stage) return false;
  if (maximizeResetIntent || maximizePendingResetIntent) return false;
  // 居中态（未滚动）不补偿：#1982 要求缩放以图片中心为锚，负边距已把图片
  // 中心钉在 stage 中心，此时 scrollLeft/Top 必须保持 0；补偿反而把它拖偏。
  if (stage.scrollLeft <= 0 && stage.scrollTop <= 0) return false;
  return (
    stage.scrollWidth > stage.clientWidth ||
    stage.scrollHeight > stage.clientHeight
  );
}

/**
 * 按当前布局尺寸把图片中心钉在 stage 中心（#2045 + #1982）。
 *
 * 边距写 (stageClient - 图片布局尺寸)/2，允许为负：图片小于 stage 时是正
 * 边距（居中），大于 stage 时是负边距（图片中心仍居中，四向溢出都计入
 * scrollHeight，滚动条比例正确、上/左边界可达）。用布局尺寸
 * （offsetWidth/Height）而非 getBoundingClientRect——后者含 transform 平移，
 * 会把「已拖走」误算成尺寸。
 */
/**
 * 1× 适配尺寸（#1998）：按 naturalWidth/Height 与 stage 可视区等比缩放，
 * 取「不超 90vw/90vh」的最大尺寸。CSS 钳制已移除，适配改由本函数在 JS 里
 * 算出并写成显式布局宽高 —— 不再依赖异步测量链，也不再受 max-height 钳制
 * 造成 letterbox（渲染尺寸永远等于 base × scale）。
 */
function maximizeFitBase(
  naturalWidth: number,
  naturalHeight: number,
): { width: number; height: number } {
  const maxW = Math.round(window.innerWidth * 0.9);
  const maxH = Math.round(window.innerHeight * 0.9);
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    return { width: maxW, height: maxH };
  }
  const k = Math.min(1, maxW / naturalWidth, maxH / naturalHeight);
  return {
    width: Math.max(1, Math.round(naturalWidth * k)),
    height: Math.max(1, Math.round(naturalHeight * k)),
  };
}

/**
 * 测 1× 适配基准并写布局（#1998）。natural 尺寸未就绪时（异步链失手）
 * 保留旧基准，等 onload/resize 再测。
 */
function maximizeMeasureFit(img: HTMLImageElement): void {
  if (img.naturalWidth <= 0 || img.naturalHeight <= 0) return;
  const fit = maximizeFitBase(img.naturalWidth, img.naturalHeight);
  maximizeBaseWidth = fit.width;
  maximizeBaseHeight = fit.height;
  // 基准变了，1× 态必须重写布局（#1998）：schedule 让同帧多次测量合并。
  maximizeLastApplied.scale = Number.NaN;
  scheduleMaximizeApply();
}

/**
 * 平移钳制（#2045）：图片布局尺寸大于 stage 时，tx/ty 钳到 ±(差/2)——
 * 图片边缘恰好贴住 stage 边缘，超出的部分交给滚动；图片小于 stage 时
 * tx/ty 恒 0（居中态没有可拖的余量，拖了只会露空白）。
 *
 * 旧实现按旋转后包围盒半宽钳制，图片小于 stage 时半宽仍为正，于是能拖出
 * 空白区域（用户截图的暗色分层）。
 */
function maximizeClampTranslation(): void {
  const img = maximizeImg;
  const stage = maximizeStageEl;
  if (!img || !stage) return;
  const imgW = img.offsetWidth;
  const imgH = img.offsetHeight;
  if (imgW <= 0 || imgH <= 0) return;
  const clamped = clampPan(
    maximizeTransform.tx,
    maximizeTransform.ty,
    imgW,
    imgH,
    stage.clientWidth,
    stage.clientHeight,
  );
  maximizeTransform.tx = clamped.tx;
  maximizeTransform.ty = clamped.ty;
}

/**
 * 居中锚定缩放（#1982）：只改 scale，不动 tx/ty。
 *
 * 旧实现按指针相对图片中心的偏移累加平移，角落指针会把图片推出视口。用户
 * 2026-12-03 明确：缩放始终以图片中心为锚点，不产生位置偏移。缩放写进布局
 * 宽高（maximizeApplyTransform），图片中心天然保持不动；平移只由拖动改。
 * cx/cy 仅为兼容既有调用签名保留，不再参与位移计算。
 */
function maximizeZoom(
  nextScale: number,
  cx: number,
  cy: number,
  source = "zoom",
): void {
  const img = maximizeImg;
  if (!img) return;
  zoomProbeSource = source;
  const prev = maximizeTransform.scale;
  // 上限按当前图基准尺寸动态封顶（#2091）：大图压到安全布局倍率，小图仍 20×。
  // 基准口径与 maximizeApplyTransform 一致（base → client → natural）。
  const baseW = maximizeBaseWidth || img.clientWidth || img.naturalWidth;
  const baseH = maximizeBaseHeight || img.clientHeight || img.naturalHeight;
  const maxScale = effectiveMaxScale(
    baseW,
    baseH,
    img.naturalWidth,
    img.naturalHeight,
  );
  const next = Math.min(maxScale, Math.max(MAXIMIZE_MIN_SCALE, nextScale));
  if (next === prev) return;
  maximizeTransform.scale = next;
  if (next === MAXIMIZE_MIN_SCALE) {
    maximizeTransform.tx = 0;
    maximizeTransform.ty = 0;
  }
  maximizeClampTranslation();
  lastUserZoomAt = performance.now();
  maximizeUserZoomIntent = true;
  maximizePendingUserZoomIntent = true;
  scheduleMaximizeApply();
  maximizeUserZoomIntent = false;
  // 百分比与按钮态同步刷新（#2094）：布局写入走 rAF 合并，但 scale 文本是
  // 纯 UI、零布局成本，必须立刻反映目标值——否则连续缩放的下一步读到旧
  // label，且用户看到的百分比滞后一帧。
  maximizeRefreshUi?.();
}

function maximizeOnWheel(event: WheelEvent): void {
  event.preventDefault();
  // 手势去重（#2085）：WebKit 捏合同时派发 gesture* 与 ctrlKey wheel，
  // 窗口内只吞掉 wheel，避免双倍步进。
  if (event.ctrlKey && performance.now() < maximizeGestureActiveUntil) {
    return;
  }
  const factor =
    event.deltaY < 0 ? MAXIMIZE_WHEEL_STEP : 1 / MAXIMIZE_WHEEL_STEP;
  maximizeZoom(
    maximizeTransform.scale * factor,
    event.clientX,
    event.clientY,
    "wheel",
  );
}

function maximizeOnPointerDown(event: PointerEvent): void {
  maximizeDownPos = { x: event.clientX, y: event.clientY };
  if (!maximizeImg || event.target !== maximizeImg) return;
  // 拖拽期间抑制文本选择（#2032）：与 #2016 大纲拖拽同款生命周期。
  // preventDefault 兜底原生拖选；overlay userSelect:none 覆盖拖拽路径扫过的
  // 区域。pointermove/up 挂在 document 上，指针拖出浮层后事件落点离开
  // overlay，原生拖选会在底层文档上继续进行——必须整条链抑制。
  event.preventDefault();
  // 捕获到**图片**而非 overlay（#2073）：捕获到 overlay 会让 pointerup/click
  // 的 target 变成 overlay，被「单击背景关闭」判定为背景点击——点图片即关层。
  maximizeImg.setPointerCapture(event.pointerId);
  if (maximizeEl) maximizeEl.style.userSelect = "none";
  // 按住图片即进入拖动：指针变 grabbing（用户十轮：按住时要有拖动指示）。
  maximizeImg.style.cursor = "grabbing";
  maximizePointers.set(event.pointerId, {
    x: event.clientX,
    y: event.clientY,
  });
  if (maximizePointers.size === 1) {
    if (maximizeTransform.scale > MAXIMIZE_MIN_SCALE) {
      maximizePanStart = {
        px: event.clientX,
        py: event.clientY,
        tx: maximizeTransform.tx,
        ty: maximizeTransform.ty,
      };
    }
  } else if (maximizePointers.size === 2) {
    const [a, b] = [...maximizePointers.values()];
    maximizePinchStart = {
      dist: Math.hypot(a.x - b.x, a.y - b.y),
      scale: maximizeTransform.scale,
    };
    maximizePanStart = null;
  }
}

function maximizeOnPointerMove(event: PointerEvent): void {
  if (!maximizePointers.has(event.pointerId)) return;
  maximizePointers.set(event.pointerId, {
    x: event.clientX,
    y: event.clientY,
  });
  if (maximizePointers.size === 1 && maximizePanStart) {
    maximizeTransform.tx =
      maximizePanStart.tx + (event.clientX - maximizePanStart.px);
    maximizeTransform.ty =
      maximizePanStart.ty + (event.clientY - maximizePanStart.py);
    maximizeClampTranslation();
    scheduleMaximizeApply();
  } else if (maximizePointers.size === 2 && maximizePinchStart) {
    const [a, b] = [...maximizePointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    if (dist > 0 && maximizePinchStart.dist > 0) {
      maximizeZoom(
        maximizePinchStart.scale * (dist / maximizePinchStart.dist),
        (a.x + b.x) / 2,
        (a.y + b.y) / 2,
        "pointer",
      );
    }
  }
}

function maximizeOnPointerEnd(event: PointerEvent): void {
  if (!maximizePointers.has(event.pointerId)) return;
  maximizePointers.delete(event.pointerId);
  // 拖拽结束恢复文本选择（#2032）：与 pointerdown 的抑制严格配对。
  if (maximizeEl) maximizeEl.style.userSelect = "";
  // 与 pointerdown 的捕获目标一致（#2073）：捕获在图片上，释放也必须在图片上。
  if (maximizeImg && maximizeImg.hasPointerCapture(event.pointerId)) {
    maximizeImg.releasePointerCapture(event.pointerId);
  }
  // 松开恢复可抓取指针；最后一个指针抬起才复位，捏合中不闪回。
  if (maximizeImg && maximizePointers.size === 0) {
    maximizeImg.style.cursor = "grab";
  }
  if (maximizePointers.size === 1) {
    const [p] = [...maximizePointers.values()];
    maximizePanStart = {
      px: p.x,
      py: p.y,
      tx: maximizeTransform.tx,
      ty: maximizeTransform.ty,
    };
  } else {
    maximizePanStart = null;
  }
  maximizePinchStart = null;
}

function maximizeControlButton(
  testid: string,
  label: string,
  icon: string,
  onClick: () => void,
  tooltip?: MaximizeTooltip,
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.dataset.testid = testid;
  btn.title = label;
  btn.setAttribute("aria-label", label);
  btn.style.cssText =
    "width:36px;height:36px;display:flex;align-items:center;justify-content:center;border:1px solid var(--app-border);border-radius:var(--app-radius);background:var(--app-surface);color:inherit;cursor:pointer;";
  btn.appendChild(renderIcon(icon));
  btn.addEventListener("click", onClick);
  tooltip?.bind(btn, label);
  return btn;
}

/** 悬停延迟：与全局胶囊提示同档（200-300ms 内），不新引入配置项。 */
const MAXIMIZE_TOOLTIP_DELAY_MS = 250;

interface MaximizeTooltip {
  bind(button: HTMLButtonElement, label: string): void;
  destroy(): void;
}

/**
 * 放大层自制气泡提示（#1563）。
 *
 * macOS WKWebView 基本不渲染原生 `title`，按钮写了也看不见；这里挂 body
 * （`position:fixed`，不被浮层裁剪）自绘深灰气泡，悬停满 250ms 出现、移开
 * 即消失。全局 TooltipLayer 只接管带 `title` 的元素，气泡类名独立
 * （`cm-image-max-tooltip`），两者互不干扰。
 */
function createMaximizeTooltip(): MaximizeTooltip {
  let bubble: HTMLDivElement | null = null;
  let timer: number | null = null;
  let anchor: HTMLButtonElement | null = null;

  const clearTimer = (): void => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };

  const hide = (): void => {
    clearTimer();
    anchor = null;
    bubble?.remove();
    bubble = null;
  };

  const show = (btn: HTMLButtonElement, label: string): void => {
    clearTimer();
    anchor = btn;
    timer = window.setTimeout(() => {
      timer = null;
      if (anchor !== btn) return;
      const rect = btn.getBoundingClientRect();
      const el = document.createElement("div");
      el.className = "cm-image-max-tooltip";
      el.dataset.testid = "img-max-tooltip";
      el.setAttribute("role", "tooltip");
      el.textContent = label;
      el.style.left = `${rect.left + rect.width / 2}px`;
      el.style.top = `${rect.top - 8}px`;
      document.body.appendChild(el);
      bubble = el;
    }, MAXIMIZE_TOOLTIP_DELAY_MS);
  };

  return {
    bind(btn: HTMLButtonElement, label: string): void {
      btn.addEventListener("pointerenter", () => show(btn, label));
      btn.addEventListener("pointerleave", hide);
      btn.addEventListener("pointerdown", hide);
      btn.addEventListener("blur", hide);
    },
    destroy: hide,
  };
}

function maximizeDownloadName(src: string, alt: string): string {
  const match = /\.(png|jpe?g|gif|webp|svg|bmp|avif)(?:[?#]|$)/i.exec(src);
  const ext = match ? match[1].toLowerCase() : "png";
  const base =
    alt
      .trim()
      .replace(/[\\/:*?"<>|]+/g, "_")
      .slice(0, 60) || "image";
  return `${base}.${ext}`;
}

export interface MaximizeImageItem {
  readonly src: string | null;
  readonly alt: string;
  readonly crop?: [number, number, number, number] | null;
  /** 文档偏移；多图切换时「重置图片」只对当前图生效。 */
  readonly from?: number;
}

export interface OpenImageMaximizeOptions {
  /** 多图列表（#1564 消费）；缺省 = 单图模式，向后兼容既有调用。 */
  readonly images?: readonly MaximizeImageItem[];
  /** `images` 中的初始索引；缺省 0。 */
  readonly index?: number;
  /**
   * 右键回调（独立图片页签消费）：把放大层上的 contextmenu 交回 React，
   * 由页签渲染自己的 preview-context 菜单（浮层盖住内嵌 img，事件落点在浮层）。
   */
  readonly onContextMenu?: (x: number, y: number) => void;
}

export function openImageMaximize(
  src: string | null,
  alt: string,
  crop?: [number, number, number, number] | null,
  from?: number,
  options?: OpenImageMaximizeOptions,
): void {
  closeImageMaximize();
  // 兜底清零（#2096）：closeImageMaximize 已清，这里再清一次覆盖「未经 close
  // 直接 open」的调用路径（模块级 base 不得跨浮层复用）。
  maximizeBaseWidth = 0;
  maximizeBaseHeight = 0;
  // 进入放大层前先收掉裁剪会话（#1983）：裁剪框 / 四块压暗蒙层挂在图片
  // widget 上，放大层关闭后它们仍在原图继续压暗；会话的 window capture
  // suppressCaret 也仍在拦截点击。放大层是查看态，裁剪是编辑态，两者不该
  // 共存——单一入口关掉会话，editor / preview / standalone 三条进入路径全覆盖。
  closeImageCrop();
  const items = options?.images?.length
    ? options.images
    : [{ src, alt, crop, from }];
  const startIndex = Math.min(
    Math.max(options?.index ?? 0, 0),
    items.length - 1,
  );
  let currentIndex = startIndex;
  const overlay = document.createElement("div");
  overlay.className = "cm-image-maximize";
  overlay.dataset.testid = "img-maximize";
  overlay.style.touchAction = "none";
  overlay.style.userSelect = "none";

  const tooltip = createMaximizeTooltip();

  const stage = document.createElement("div");
  stage.className = "img-max-stage";
  // 居中交给 JS 边距（#2045）：flex 居中 + overflow 在溢出时上/左是负溢出，
  // scrollTop 不能为负 → 上/左边界不可达、滚动条比例失真。
  stage.style.cssText = "width:90vw;height:90vh;overflow:auto;";
  overlay.appendChild(stage);
  maximizeStageEl = stage;

  const multi = items.length > 1;
  const zoomOutBtn = maximizeControlButton(
    "img-max-zoom-out",
    "缩小",
    "ZoomOutOutlined",
    () => {
      maximizeZoom(
        maximizeTransform.scale / MAXIMIZE_WHEEL_STEP,
        window.innerWidth / 2,
        window.innerHeight / 2,
        "button",
      );
    },
    tooltip,
  );
  const zoomInBtn = maximizeControlButton(
    "img-max-zoom-in",
    "放大",
    "ZoomInOutlined",
    () => {
      maximizeZoom(
        maximizeTransform.scale * MAXIMIZE_WHEEL_STEP,
        window.innerWidth / 2,
        window.innerHeight / 2,
        "button",
      );
    },
    tooltip,
  );
  const scaleLabel = document.createElement("span");
  scaleLabel.dataset.testid = "img-max-scale";
  scaleLabel.style.cssText =
    "align-self:center;min-width:44px;text-align:center;font-size:12px;font-variant-numeric:tabular-nums;color:var(--app-text-2);";

  /** 缩放变化后同步百分比与 ± 按钮的边界禁用态。 */
  function refreshZoomUi(): void {
    scaleLabel.textContent = `${Math.round(maximizeTransform.scale * 100)}%`;
    zoomOutBtn.disabled = maximizeTransform.scale <= MAXIMIZE_MIN_SCALE;
    // 上限按当前图基准尺寸动态封顶（#2091）：与 maximizeZoom 同一口径。
    const img = maximizeImg;
    const baseW =
      maximizeBaseWidth || img?.clientWidth || img?.naturalWidth || 0;
    const baseH =
      maximizeBaseHeight || img?.clientHeight || img?.naturalHeight || 0;
    const maxScale = effectiveMaxScale(
      baseW,
      baseH,
      img?.naturalWidth ?? 0,
      img?.naturalHeight ?? 0,
    );
    zoomInBtn.disabled = maximizeTransform.scale >= maxScale;
  }
  const prevBtn = maximizeControlButton(
    "img-max-prev",
    "上一张",
    "ChevronLeftOutlined",
    () => {
      if (currentIndex > 0) {
        currentIndex -= 1;
        renderCurrent();
      }
    },
    tooltip,
  );
  const indexLabel = document.createElement("span");
  indexLabel.dataset.testid = "img-max-index";
  indexLabel.style.cssText =
    "align-self:center;min-width:36px;text-align:center;font-size:12px;font-variant-numeric:tabular-nums;color:var(--app-text-2);";
  const nextBtn = maximizeControlButton(
    "img-max-next",
    "下一张",
    "ChevronRightOutlined",
    () => {
      if (currentIndex < items.length - 1) {
        currentIndex += 1;
        renderCurrent();
      }
    },
    tooltip,
  );
  /**
   * 切换后同步索引文本与两侧按钮禁用态。
   *
   * 不放「重置图片」（#1603 九轮用户裁定）：它按当前图是否裁剪决定挂载/卸载，
   * 多图切换时按钮数量变化会让切换箭头左右跑位；查看场景也不需要重置裁剪，
   * 重置能力保留在编辑态工具条。
   */
  function refreshNavUi(): void {
    if (!multi) return;
    indexLabel.textContent = `${currentIndex + 1}/${items.length}`;
    prevBtn.disabled = currentIndex <= 0;
    nextBtn.disabled = currentIndex >= items.length - 1;
  }

  /**
   * 渲染当前项。裁剪走画布重绘（与编辑态同一区域）；无 src 出文字回退。
   * 切换时整体替换 stage 内容，缩放/平移/旋转重置为该图默认。
   */
  const renderCurrent = (): void => {
    const current = items[currentIndex];
    stage.replaceChildren();
    let nextImg: HTMLImageElement | null = null;
    if (current.src) {
      const img = document.createElement("img");
      img.src = current.src;
      img.alt = current.alt;
      img.draggable = false;
      // 放大层图片可拖动平移：常态 grab，按住时 grabbing（见 pointerdown）。
      img.style.cursor = "grab";
      // flex 容器默认收缩 item：放大后布局宽度须撑开 stage 才能横向滚动。
      img.style.flex = "none";
      // 钳制在创建时同步放开（#1998）：不再等 onload→decode→rAF 异步链，
      // 1× 适配由 maximizeFitBase 算出后显式写布局宽高承担。
      img.style.maxWidth = "none";
      img.style.maxHeight = "none";
      if (current.crop) {
        // 兜底渲染（加载期间）：object-fit:none 平移到 (l,t)，1:1 不缩放——
        // 区域与编辑态不一致，只作过渡。
        const [l, t, w, h] = current.crop;
        img.style.objectFit = "none";
        img.style.objectPosition = `${-l}px ${-t}px`;
        img.style.width = `${w}px`;
        img.style.height = `${h}px`;
        // 画布重绘完成前隐藏兜底画面（十一轮真机「切到裁剪图先闪一张不同
        // 尺寸的原图」）：保留布局尺寸避免跳版，但不展示错误内容。
        img.style.visibility = "hidden";
        // 随后用画布按裁剪矩形重绘（双击放大应看到「裁出来的那块」，与编辑态
        // 同一区域），替换 src；画布被污染或来源未解码时保留兜底渲染。
        const target = img;
        const source = new Image();
        source.crossOrigin = "anonymous";
        source.onload = () => {
          if (maximizeImg !== target) return;
          try {
            const cap = 2048;
            const k = Math.min(1, cap / Math.max(w, h));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(w * k));
            canvas.height = Math.max(1, Math.round(h * k));
            const ctx = canvas.getContext("2d");
            if (!ctx) return;
            ctx.drawImage(
              source,
              l,
              t,
              w,
              h,
              0,
              0,
              canvas.width,
              canvas.height,
            );
            target.src = canvas.toDataURL("image/png");
            target.style.objectFit = "";
            target.style.objectPosition = "";
            target.style.width = "";
            target.style.height = "";
            // 解码完成再显示：src 替换后仍需一帧解码，提前显示会闪一下空白。
            void target
              .decode()
              .catch(() => undefined)
              .then(() => {
                if (maximizeImg === target) target.style.visibility = "";
              });
          } catch {
            /* tainted canvas：保留 1:1 兜底渲染 */
            target.style.visibility = "";
          }
        };
        source.onerror = () => {
          if (maximizeImg === target) target.style.visibility = "";
        };
        source.src = current.src;
      }
      img.onload = () => {
        void img.decode().catch(() => undefined);
        maximizeMeasureFit(img);
      };
      // data URL / 缓存命中时 onload 可能已在赋值前派发，那时 natural 已为 0
      // 的兜底测量会漏掉；这里无条件再测一次，natural 未就绪则等 onload。
      if (img.complete && img.naturalWidth > 0) {
        maximizeMeasureFit(img);
      }
      stage.appendChild(img);
      nextImg = img;
    } else {
      const fallback = document.createElement("span");
      fallback.textContent = `[图片: ${current.alt}]`;
      stage.appendChild(fallback);
    }
    maximizeImg = nextImg;
    maximizeTransform = { scale: 1, tx: 0, ty: 0, rotation: 0 };
    // 换图后基准未测出：强制下一次 apply 写布局（短路会因 NaN 失效）。
    maximizeLastApplied = { scale: Number.NaN, tx: 0, ty: 0, rotation: 0 };
    // 多图切换是显式意图：不受用户缩放守卫拦截。
    maximizeResetIntent = true;
    zoomProbeSource = "open";
    maximizeApplyTransform();
    maximizeResetIntent = false;
    // 基准测量放在 maximizeImg 已设之后（#1998）：data URL 可能同步触发
    // img.onload，那时 maximizeImg 还是旧值，onload 里的守卫会直接 return，
    // 基准永远测不到。这里无条件测一次，保证 1× 适配一定落地。
    if (nextImg) maximizeMeasureFit(nextImg);
    refreshZoomUi();
    refreshNavUi();
  };

  // 按钮条 dock（#1603 用户方案终版 v2）：dock 是**按钮条的父容器**，鼠标
  // 滑入 dock 显示按钮条、滑出淡出。父子结构从根上避免「热区挡住按钮」——
  // 兄弟 + z-index 方案在真实点击测试里仍被热区拦截（八轮真机「所有按钮
  // 没反应」）。dock 常驻使「淡出后碰不到」的死锁也不存在。
  const dock = document.createElement("div");
  dock.className = "img-max-dock";
  dock.style.cssText =
    "position:absolute;bottom:10px;left:50%;transform:translateX(-50%);width:min(560px,92vw);height:80px;display:flex;align-items:center;justify-content:center;z-index:2;";
  const controls = document.createElement("div");
  controls.className = "img-max-controls";
  controls.dataset.testid = "img-max-controls";
  // 按钮条默认淡出（#1603 用户方案）：鼠标进入浮层即显、移出淡出——平时不
  // 遮挡大图，也避免误触背景复位。显隐走纯 CSS :hover（二轮的 JS
  // pointerenter/leave 在 WKWebView 上时序不可靠，真机「不生效」）。
  // opacity / pointer-events / transition 交由 editor.css 的 :hover 规则管理
  // （inline style 会压过 :hover，二轮「显隐不生效」的第二重原因）。
  controls.style.cssText =
    "position:absolute;bottom:24px;left:50%;transform:translateX(-50%);display:flex;gap:8px;z-index:2;padding:6px;border:1px solid var(--app-border);border-radius:var(--app-radius);background:var(--app-surface);box-shadow:var(--app-shadow);";

  // 「恢复原始尺寸」固定为工具条第一位（#1615）。
  controls.appendChild(
    maximizeControlButton(
      "img-max-reset",
      "恢复原始尺寸",
      "RestoreOutlined",
      () => {
        maximizeTransform = { scale: 1, tx: 0, ty: 0, rotation: 0 };
        maximizeMarkResetIntent();
        zoomProbeSource = "reset";
        maximizeApplyTransform();
        maximizeResetIntent = false;
        maximizePendingResetIntent = false;
        refreshZoomUi();
      },
      tooltip,
    ),
  );

  // 多图切换（#1564）：仅当列表多于 1 张时出现。索引居中，两侧箭头。
  const nav = document.createElement("div");
  nav.dataset.testid = "img-max-nav";
  nav.style.cssText =
    "display:flex;align-items:center;gap:4px;padding:0 4px;border-right:1px solid var(--app-border);margin-right:4px;";

  // 「恢复原始尺寸」按用户要求固定为工具条第一位（#1615）。
  controls.appendChild(zoomOutBtn);
  controls.appendChild(zoomInBtn);
  controls.appendChild(scaleLabel);
  if (multi) {
    nav.appendChild(prevBtn);
    nav.appendChild(indexLabel);
    nav.appendChild(nextBtn);
    controls.appendChild(nav);
  }
  controls.appendChild(
    maximizeControlButton(
      "img-max-rotate",
      "旋转 90°",
      "RotateOutlined",
      () => {
        maximizeTransform.rotation = (maximizeTransform.rotation + 90) % 360;
        maximizeClampTranslation();
        scheduleMaximizeApply();
      },
      tooltip,
    ),
  );
  controls.appendChild(
    maximizeControlButton(
      "img-max-download",
      "下载原图",
      "DownloadOutlined",
      () => {
        const item = items[currentIndex];
        if (!item.src) return;
        const a = document.createElement("a");
        a.href = item.src;
        a.download = maximizeDownloadName(item.src, item.alt);
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        a.remove();
      },
      tooltip,
    ),
  );
  controls.appendChild(
    maximizeControlButton(
      "img-max-close",
      "关闭预览",
      "CloseOutlined",
      () => {
        closeImageMaximize();
      },
      tooltip,
    ),
  );
  overlay.appendChild(dock);
  dock.appendChild(controls);
  dock.addEventListener("pointerenter", () => {
    controls.style.opacity = "1";
  });
  dock.addEventListener("pointerleave", () => {
    controls.style.opacity = "0";
  });
  maximizeRefreshUi = refreshZoomUi;
  renderCurrent();

  // 双击背景是复位而非关闭：click 延迟到 dblclick 窗口之后再关，dblclick 复位时取消。
  const scheduleBackgroundClose = (): void => {
    if (maximizeBackgroundCloseTimer !== null)
      window.clearTimeout(maximizeBackgroundCloseTimer);
    maximizeBackgroundCloseTimer = window.setTimeout(() => {
      maximizeBackgroundCloseTimer = null;
      closeImageMaximize();
    }, 250);
  };

  overlay.addEventListener("click", (event) => {
    const down = maximizeDownPos;
    maximizeDownPos = null;
    // stage 是内容区（#2073）：拖拽结束补发的 click 会落在 stage 空白处，
    // target 不是 overlay 而是 stage —— 必须先排除，否则与背景点击混淆。
    if (
      event.target instanceof Element &&
      event.target.closest(".img-max-stage")
    ) {
      return;
    }
    if (event.target !== overlay) return;
    // 关闭手势抑制后续原生选词（#2045）：单击背景关闭后，紧随的第二次 click
    // 会落到浮层已移除处的底层正文，与第一次构成原生双击选词 → 残留蒙层。
    event.preventDefault();
    // 拖动结束后 pointerup 落在浮层背景上会补一次 click；位移超过阈值不算点击。
    if (
      down &&
      Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4
    ) {
      return;
    }
    // 双击背景是「复位」而非「关闭」：延迟关闭，dblclick 复位时取消，
    // 否则第一次 click 就把浮层关掉，dblclick 无处触发。
    scheduleBackgroundClose();
  });
  // 双击恢复原始尺寸（design D16），不当关闭用。排除按钮条/导航上的双击：
  // 连击 ± 的 dblclick 冒泡到这里会把刚放大的缩放打回 100%（#1603 真机
  // 「连击 2 次按钮回到 100%」）。双击图片/背景仍复位——图片铺满浮层，
  // 按 target===overlay 判会把图片上的双击一并排除（既有验收依赖它）。
  overlay.addEventListener("dblclick", (event) => {
    if (
      event.target instanceof Element &&
      event.target.closest(
        '[data-testid="img-max-controls"], [data-testid="img-max-nav"]',
      )
    ) {
      return;
    }
    // 复位手势同样抑制原生选词（#2045）：双击背景复位后，底层正文若已因
    // 第一次 click 关层而被选词，这里清掉，避免残留蒙层。
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    if (maximizeBackgroundCloseTimer !== null) {
      window.clearTimeout(maximizeBackgroundCloseTimer);
      maximizeBackgroundCloseTimer = null;
    }
    maximizeTransform = { scale: 1, tx: 0, ty: 0, rotation: 0 };
    maximizeMarkResetIntent();
    zoomProbeSource = "reset";
    maximizeApplyTransform();
    maximizeResetIntent = false;
    maximizePendingResetIntent = false;
    refreshZoomUi();
  });
  overlay.addEventListener("wheel", maximizeOnWheel, { passive: false });
  overlay.addEventListener("pointerdown", maximizeOnPointerDown);
  // WebKit 捏合手势（#2085）：WKWebView 上双指捏合派发 gesturestart/
  // gesturechange/gestureend，不拦就交给原生页面缩放，与浮层 scale 叠加成
  // 非均匀拉伸。监听挂 document 捕获阶段（shadow DOM 内的手势也能被捕获），
  // 用容器包含判断过滤多实例。绝对倍率 = 手势开始时 scale × gesture.scale。
  let gestureStartScale = 1;
  const isInsideOverlay = (target: EventTarget | null): boolean => {
    const node = target instanceof Element ? target : null;
    return !!node && overlay.contains(node);
  };
  // #2087：浮层是模态，打开期间 document 捕获到的 gesture* 一律
  // preventDefault。WKWebView 有的路径 target 是 document/documentElement
  // （不在 overlay 内），旧实现此时不拦截 → 原生页面缩放泄漏，与浮层 scale
  // 叠加成非均匀拉伸。拦截与「是否应用缩放」解耦：拦截无条件，应用缩放仍
  // 按容器过滤（target 不在浮层内不改 scale），去重窗口也照常刷新。
  const onGestureStart = (event: Event): void => {
    event.preventDefault();
    if (!isInsideOverlay(event.target)) return;
    gestureStartScale = maximizeTransform.scale;
    maximizeGestureActiveUntil = performance.now() + GESTURE_DEDUP_MS;
  };
  const onGestureChange = (event: Event): void => {
    event.preventDefault();
    if (!isInsideOverlay(event.target)) return;
    const scale = (event as unknown as { scale?: number }).scale;
    if (!scale) return;
    maximizeGestureActiveUntil = performance.now() + GESTURE_DEDUP_MS;
    maximizeZoom(
      gestureStartScale * scale,
      window.innerWidth / 2,
      window.innerHeight / 2,
      "gesture",
    );
  };
  const onGestureEnd = (event: Event): void => {
    event.preventDefault();
    if (!isInsideOverlay(event.target)) return;
    maximizeGestureActiveUntil = performance.now() + GESTURE_DEDUP_MS;
  };
  document.addEventListener("gesturestart", onGestureStart, true);
  document.addEventListener("gesturechange", onGestureChange, true);
  document.addEventListener("gestureend", onGestureEnd, true);
  document.addEventListener("pointermove", maximizeOnPointerMove);
  document.addEventListener("pointerup", maximizeOnPointerEnd);
  document.addEventListener("pointercancel", maximizeOnPointerEnd);
  // 窗口尺寸变化时重算 1× 适配基准（#1998）：钳制已移除，适配由 JS 承担，
  // 窗口变了基准就得跟着变，否则 1× 不再贴合视口。
  const onWindowResize = (): void => {
    if (maximizeImg) {
      zoomProbeSource = "resize";
      maximizeMeasureFit(maximizeImg);
    }
  };
  window.addEventListener("resize", onWindowResize);
  const onContextMenu = (event: MouseEvent) => {
    if (!options?.onContextMenu) return;
    event.preventDefault();
    event.stopPropagation();
    options.onContextMenu(event.clientX, event.clientY);
  };
  overlay.addEventListener("contextmenu", onContextMenu);
  maximizeCleanup = () => {
    window.removeEventListener("resize", onWindowResize);
    overlay.removeEventListener("wheel", maximizeOnWheel);
    overlay.removeEventListener("pointerdown", maximizeOnPointerDown);
    overlay.removeEventListener("contextmenu", onContextMenu);
    document.removeEventListener("pointermove", maximizeOnPointerMove);
    document.removeEventListener("pointerup", maximizeOnPointerEnd);
    document.removeEventListener("pointercancel", maximizeOnPointerEnd);
    document.removeEventListener("gesturestart", onGestureStart, true);
    document.removeEventListener("gesturechange", onGestureChange, true);
    document.removeEventListener("gestureend", onGestureEnd, true);
    tooltip.destroy();
  };

  /**
   * 方向键语义（#2070）：
   * - 放大态（scale > 1）：四方向键平移图片（Left/Right 平移优先于多图切换）；
   * - 100% 态：Up/Down 吞掉无效果；Left/Right 保留 #1564 多图切换。
   *
   * 返回是否已消费（调用方据此 stopPropagation + preventDefault）。
   */
  const maximizeHandleArrowKey = (event: KeyboardEvent): boolean => {
    const key = event.key;
    if (
      key !== "ArrowLeft" &&
      key !== "ArrowRight" &&
      key !== "ArrowUp" &&
      key !== "ArrowDown"
    ) {
      return false;
    }
    const img = maximizeImg;
    const stage = maximizeStageEl;
    if (img && stage && maximizeTransform.scale > 1) {
      const panned = panByKeyboard(
        key,
        maximizeTransform.tx,
        maximizeTransform.ty,
        img.offsetWidth,
        img.offsetHeight,
        stage.clientWidth,
        stage.clientHeight,
        MAXIMIZE_KEY_PAN_STEP,
      );
      if (panned.changed) {
        maximizeTransform.tx = panned.tx;
        maximizeTransform.ty = panned.ty;
        // 键盘平移是离散动作（#2070）：同步落，避免 rAF 窗口内读到旧 transform。
        maximizeApplyTransform();
      }
      return true;
    }
    if (key === "ArrowUp" || key === "ArrowDown") return true;
    if (!multi) return true;
    if (key === "ArrowLeft" && currentIndex > 0) {
      currentIndex -= 1;
      renderCurrent();
    } else if (key === "ArrowRight" && currentIndex < items.length - 1) {
      currentIndex += 1;
      renderCurrent();
    }
    return true;
  };

  maximizeKeyHandler = (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      closeImageMaximize();
      return;
    }
    // 方向键一律先吞掉（#2070）：查看态不得让键事件穿透到底层 CM6 编辑器
    // （原实现只拦 Left/Right 且仅多图态，Up/Down 与单图态左右键全部穿透）。
    const handled = maximizeHandleArrowKey(event);
    if (handled) {
      event.stopPropagation();
      event.preventDefault();
    }
  };
  document.addEventListener("keydown", maximizeKeyHandler, true);
  document.body.appendChild(overlay);
  maximizeEl = overlay;
  // 挂载后强制重算 1× 适配（#2073）：renderCurrent 在 appendChild 之前执行，
  // 缓存图（img.complete）会同步走到 maximizeMeasureFit，此时 stage 尚未入树、
  // clientWidth 为 0，边距被写成 (0-imgW)/2 把图片钉左。入树后 stage 有了
  // 真实尺寸，重测一次即可让居中边距落地。
  if (maximizeImg) {
    maximizeResetIntent = true;
    zoomProbeSource = "open";
    maximizeMeasureFit(maximizeImg);
    // 初始化路径同步落一次（#2073）：appendChild 后 stage 才有真实 client
    // 尺寸，而 rAF 回调在同一帧渲染前执行、读到的仍是 0（会漏写 1× 布局）。
    // 这不是热路径，同步一次换取确定的初始态。
    maximizeApplyTransform();
    maximizeResetIntent = false;
  }
}

/**
 * 放大层缩放命令（供独立图片页签的 Cmd/Ctrl+±/0 复用，与 ± 按钮同一实现）。
 * delta > 0 放大，< 0 缩小，0 复位。
 */
export function maximizeScaleBy(delta: number): void {
  if (!maximizeEl) return;
  const cx = window.innerWidth / 2;
  const cy = window.innerHeight / 2;
  if (delta === 0) {
    maximizeTransform = { scale: 1, tx: 0, ty: 0, rotation: 0 };
    maximizeMarkResetIntent();
    maximizeApplyTransform();
    maximizeResetIntent = false;
    maximizePendingResetIntent = false;
    maximizeRefreshUi?.();
    return;
  }
  maximizeZoom(
    maximizeTransform.scale *
      (delta > 0 ? MAXIMIZE_WHEEL_STEP : 1 / MAXIMIZE_WHEEL_STEP),
    cx,
    cy,
    "key",
  );
}

export function closeImageMaximize(): void {
  maximizeEl?.remove();
  maximizeEl = null;
  // 关闭瞬间清掉可能已落到底层正文的选区（#2045）：单击背景关闭路径的
  // 第二次 click 会落到浮层原位置，原生双击选词会残留蒙层。
  window.getSelection()?.removeAllRanges();
  // 挂起的背景关闭计时器随浮层一起作废（#1983）：否则 250ms 内重开时旧计时器
  // 会把新浮层关掉。
  if (maximizeBackgroundCloseTimer !== null) {
    window.clearTimeout(maximizeBackgroundCloseTimer);
    maximizeBackgroundCloseTimer = null;
  }
  if (maximizeKeyHandler) {
    document.removeEventListener("keydown", maximizeKeyHandler, true);
    maximizeKeyHandler = null;
  }
  if (maximizeCleanup) {
    maximizeCleanup();
    maximizeCleanup = null;
  }
  maximizeImg = null;
  maximizeStageEl = null;
  // 基准尺寸必须随浮层一起清零（#2096）：base 是模块级、跨开合存活，
  // 而 maximizeZoom / refreshZoomUi 都优先读它（base → client → natural）。
  // 旧浮层的 base 残留时，重开后首次测量落地前（缓存图同步路径 / onload
  // 异步路径之间的窗口）所有缩放都拿旧图的基准算上限与布局——真机表现为
  // 「关闭再打开首次放大跳动、紧接着缩小很慢」。close 清零 + open 入口兜底
  // 清零（见 openImageMaximize）双保险。
  maximizeBaseWidth = 0;
  maximizeBaseHeight = 0;
  maximizeTransform = { scale: 1, tx: 0, ty: 0, rotation: 0 };
  maximizeLastApplied = { scale: 1, tx: 0, ty: 0, rotation: 0 };
  maximizePendingUserZoomIntent = false;
  maximizePendingResetIntent = false;
  if (maximizeApplyFrame !== null) {
    cancelAnimationFrame(maximizeApplyFrame);
    maximizeApplyFrame = null;
  }
  // 取消后必须清在途标记：否则重开浮层时 schedule 被当成「已有在途帧」永久吞掉。
  maximizeApplyScheduled = false;
  maximizePointers.clear();
  maximizePanStart = null;
  maximizePinchStart = null;
  maximizeDownPos = null;
  maximizeRefreshUi = null;
}

if (typeof document !== "undefined") {
  document.addEventListener("click", (event) => {
    // 描述输入开着时：**本 handler 内同步读值写回**（不依赖 blur——WKWebView
    // 上 blur 可能晚于 click 甚至丢失，#1603 五轮真机证实一切「blur 时保存
    // + 挡 click」的时序方案都失效）。写回后本次 click 吸收（不 deselect）：
    // 用户看到的是「保存成功、描述保持展开」，再点一次才取消选中。
    // 判定顺序至关重要（#1603 八轮根因）：点「添加描述」按钮本身也是 click，
    // 旧实现先执行 pending 提交、后查白名单，于是「打开描述」会被自己当场
    // 提交收掉（输入框一闪即没）。现在先分类点击落点：
    //  - 描述行内（正在编辑）：不提交
    //  - 工具条内（切换按钮等）：不提交，交给按钮自己的逻辑
    const earlyTarget = event.target as Element | null;
    const inCaption = earlyTarget?.closest?.('[data-testid="img-caption"]');
    const inToolbar = earlyTarget?.closest?.('[data-testid="img-toolbar"]');
    const pending = captionActiveInput;
    if (
      !inCaption &&
      !inToolbar &&
      pending &&
      pending.isConnected &&
      // 只提交**正在显示**的输入框：每个重建的 widget 都带一个 display:none
      // 的空框（常驻但不显示），把空框当活跃输入提交会写回空标题，清掉刚
      // 保存的描述（#1603 八轮根因）。
      pending.style.display !== "none" &&
      captionCommitActive
    ) {
      // 走 finish 的**完整收尾**（写回 + 移除输入框 + 刷新文本/显隐）——
      // 只写回不收尾会留下残留输入框，后续「添加描述」预填被旧状态污染。
      // 十二轮语义：提交后继续正常走「点外面 = 取消图片选中」——描述文字
      // 由该图的开关（captionOpenBy）决定是否继续显示，不靠保留选中态。
      captionCommitActive();
    }
    const target = event.target as Node | null;
    if (target instanceof Element) {
      if (target.closest(".cm-image-widget")) return;
      if (target.closest('[data-testid="img-toolbar"]')) return;
      if (target.closest('[data-testid="img-maximize"]')) return;
    }
    // 十二轮：不再用「刚保存」吸收点击——保存后照常取消选中，描述文字
    // 由图片自身的开关状态决定是否显示。
    captionJustSaved = false;
    // 十二轮语义：点外面**正常取消图片选中**，描述文字由 captionOpenBy
    // 决定是否继续显示（不随选中态消失）。
    deselectImage();
  });
  window.addEventListener("resize", () => {
    bindScrollWatcher();
    scheduleReposition();
  });
}
