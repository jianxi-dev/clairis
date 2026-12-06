/* 图片选中工具条（#652）。
 *
 * 工具条挂在 document.body（fixed），居中于选中图片的上方；九个按钮的动作由
 * 宿主注入，缺省回调的按钮禁用（缺省 = 禁用，绝不是「能点但没反应」）。
 * 选中态按文档偏移存放在模块级：装饰每次重建都会换新 widget DOM，新 widget
 * 的 toDOM 会按偏移重新套用选中态，工具条再按新 DOM 重新定位。
 */
import type { EditorView } from "@codemirror/view";
import { renderIcon } from "../icons";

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

/** 选中图片所属的编辑器视图（可能是标注/分栏内的嵌套视图）。 */
export function getImageView(): EditorView | null {
  return imageView;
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
  // 对齐/剪切/复制/删除/重置不自己接管焦点：动作后把焦点还给所属视图，让用户点
  // 外部时嵌套编辑器（标注/分栏）的 blur→commit 正常落定；裁剪/描述/AI 自行管理
  // 输入框或浮层焦点，不在此列（抢焦点会打断它们）。
  if (
    action === "align-left" ||
    action === "align-center" ||
    action === "align-right" ||
    action === "cut" ||
    action === "copy" ||
    action === "delete" ||
    action === "reset"
  ) {
    // preventScroll：只把焦点还给视图，不把光标滚进视口——否则动作后整篇跳一下。
    imageView?.contentDOM.focus({ preventScroll: true });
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
