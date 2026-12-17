/* 编辑态双击图片的放大查看层（E-24 / E-30）。
 *
 * 从 `imageToolbar.ts` 抽出自包含模块（#2070 起）：工具条仍留在 imageToolbar，
 * 放大层只负责「看」——滚轮/捏合缩放、放大后拖动平移、90° 步进旋转、下载原图、
 * 多图前后翻看、复位。绝不改文档：关闭只移除 DOM 与监听。
 *
 * 缩放/平移走 **GPU transform-only** 模型（十一轮真机「捏两次后缩放变慢」）：
 * 图片布局宽高固定为 1× 适配基准，缩放只写 `style.transform`
 * （translate/scale/rotate），热路径零布局读写、零强制重排。旧实现每帧把缩放
 * 写进布局宽高 + 边距并读 scrollWidth/Height、强制 `void offsetHeight`，图片
 * 布局越大 WebKit 重排/重栅格越贵，两轮捏合后累积成可感卡顿。
 *
 * 纯几何函数在 `lib/imageMaximize.ts`（可单测）；本模块只碰 DOM。
 */
import { renderIcon } from "../icons";
import { closeImageCrop } from "./imageCrop";
import {
  MAXIMIZE_KEY_PAN_STEP,
  MAXIMIZE_MIN_SCALE,
  clampPan,
  effectiveMaxScale,
  panByKeyboard,
} from "../../lib/imageMaximize";

const MAXIMIZE_WHEEL_STEP = 1.08;

interface MaximizeTransform {
  scale: number;
  tx: number;
  ty: number;
  rotation: number;
}

let maximizeEl: HTMLElement | null = null;
let maximizeImg: HTMLImageElement | null = null;
/** 舞台（90vw×90vh 居中浮层）：transform 平移钳制按它的缓存尺寸算。 */
let maximizeStageEl: HTMLElement | null = null;
/** 1× 适配基准（未缩放）：布局宽高固定为此值，缩放只走 transform。 */
let maximizeBaseWidth = 0;
let maximizeBaseHeight = 0;
/** 舞台可视尺寸缓存（clientWidth/clientHeight）：只在 open/load/resize 读。 */
let maximizeStageWidth = 0;
let maximizeStageHeight = 0;
let maximizeTransform: MaximizeTransform = {
  scale: 1,
  tx: 0,
  ty: 0,
  rotation: 0,
};
/**
 * 上一次真正写进 DOM 的 transform（#2094）：无变化写入短路用。
 * 与 maximizeTransform 相同则直接 return，不写 style。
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
let maximizeKeyHandler: ((event: KeyboardEvent) => void) | null = null;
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
 * 触控板 pinch / wheel 每帧可派发多个事件。transform-only 模型下帧内只做
 * 一次 `style.transform` 写入（零布局读、零强制重排），合并同帧多事件。
 */
function scheduleMaximizeApply(): void {
  if (maximizeApplyScheduled) return;
  maximizeApplyScheduled = true;
  // 一律走 rAF（#2094）：帧内应用最新目标状态，合并同帧多事件。e2e 需要
  // 同步语义时由测试注入同步回调的桩，不再靠字符串嗅探猜测环境。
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

/**
 * 写 transform（transform-only 热路径）。
 *
 * 布局宽高固定为 1× 适配基准，缩放/平移/旋转全部走 `style.transform`：
 * `translate(-50%,-50%) translate(tx,ty) scale(s) rotate(r)`。图片中心恒钉
 * stage 中心（#1982），无布局读写、无强制重排——图片再大也只是合成层变换。
 */
function maximizeApplyTransform(): void {
  if (!maximizeImg) return;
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
  // 无变化写入短路（#2094）：transform 与上次写入相同则不碰 style。连续重复
  // 事件（如已到上限的缩放）因此零成本。
  if (
    Math.abs(scale - maximizeLastApplied.scale) < 1e-9 &&
    Math.abs(tx - maximizeLastApplied.tx) < 1e-9 &&
    Math.abs(ty - maximizeLastApplied.ty) < 1e-9 &&
    Math.abs(rotation - maximizeLastApplied.rotation) < 1e-9
  ) {
    return;
  }
  maximizeImg.style.transform =
    `translate(-50%, -50%) translate(${tx}px, ${ty}px) ` +
    `scale(${scale}) rotate(${rotation}deg)`;
  maximizeLastApplied = { scale, tx, ty, rotation };
  maximizeRefreshUi?.();
}

/**
 * 1× 适配尺寸（#1998）：按 naturalWidth/Height 与 stage 可视区等比缩放，
 * 取「不超 90vw/90vh」的最大尺寸。布局宽高固定为此值，缩放只走 transform。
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
 * 测 1× 适配基准并写死布局宽高（#1998）。natural 尺寸未就绪时（异步链失手）
 * 保留旧基准，等 onload/resize 再测。
 *
 * 布局宽高只在 open/load/resize/crop 重绘后写一次；缩放不再改它。
 */
function maximizeMeasureFit(img: HTMLImageElement): void {
  if (img.naturalWidth <= 0 || img.naturalHeight <= 0) return;
  const fit = maximizeFitBase(img.naturalWidth, img.naturalHeight);
  maximizeBaseWidth = fit.width;
  maximizeBaseHeight = fit.height;
  // 布局宽高固定为基准（transform-only）：缩放不再写布局。
  img.style.width = `${fit.width}px`;
  img.style.height = `${fit.height}px`;
  // 基准变了，1× 态必须重写 transform（短路会因 NaN 失效）。
  maximizeLastApplied.scale = Number.NaN;
  scheduleMaximizeApply();
}

/** 缓存舞台可视尺寸（clientWidth/clientHeight）：只在 open/load/resize 读。 */
function maximizeCacheStageSize(): void {
  const stage = maximizeStageEl;
  if (!stage) return;
  maximizeStageWidth = stage.clientWidth;
  maximizeStageHeight = stage.clientHeight;
}

/**
 * 平移钳制（#2045）：图片**缩放后**有效尺寸大于 stage 时，tx/ty 钳到
 * ±(差/2)——图片边缘恰好贴住 stage 边缘；图片小于 stage 时 tx/ty 恒 0
 * （居中态没有可拖的余量，拖了只会露空白）。
 *
 * 有效尺寸 = 基准 × scale（旋转 90/270 时宽高互换），全部来自缓存，零布局读。
 */
function maximizeClampTranslation(): void {
  if (maximizeBaseWidth <= 0 || maximizeBaseHeight <= 0) return;
  const { scale, rotation } = maximizeTransform;
  const swapped = rotation % 180 !== 0;
  const effW = (swapped ? maximizeBaseHeight : maximizeBaseWidth) * scale;
  const effH = (swapped ? maximizeBaseWidth : maximizeBaseHeight) * scale;
  const clamped = clampPan(
    maximizeTransform.tx,
    maximizeTransform.ty,
    effW,
    effH,
    maximizeStageWidth,
    maximizeStageHeight,
  );
  maximizeTransform.tx = clamped.tx;
  maximizeTransform.ty = clamped.ty;
}

/**
 * 居中锚定缩放（#1982）：只改 scale，不动 tx/ty。
 *
 * 旧实现按指针相对图片中心的偏移累加平移，角落指针会把图片推出视口。用户
 * 2026-12-03 明确：缩放始终以图片中心为锚点，不产生位置偏移。transform-only
 * 模型下图片中心天然保持不动；平移只由拖动改。
 * cx/cy 仅为兼容既有调用签名保留，不再参与位移计算。
 */
function maximizeZoom(
  nextScale: number,
  cx: number,
  cy: number,
  _source = "zoom",
): void {
  const img = maximizeImg;
  if (!img) return;
  const prev = maximizeTransform.scale;
  // 上限按当前图基准尺寸动态封顶（#2091）：大图压到安全布局倍率，小图仍 20×。
  // 基准口径与 maximizeMeasureFit 一致（base → natural）。
  const baseW = maximizeBaseWidth || img.naturalWidth;
  const baseH = maximizeBaseHeight || img.naturalHeight;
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
  // 百分比与按钮态同步刷新（#2094）：transform 写入走 rAF 合并，但 scale 文本
  // 是纯 UI、零布局成本，必须立刻反映目标值——否则连续缩放的下一步读到旧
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

/**
 * 工具条图标按钮（与独立图片查看器 `ViewerButton` 同形同尺寸）。
 *
 * 28px 宽、高度撑满条、`--radius-4` 圆角、透明底、14px 图标；禁用态
 * opacity 0.4 + not-allowed。图标用与 `ViewerIcon` 相同的方式渲染
 * （外层 14px svg 内嵌 `renderIcon`），保证与独立查看器视觉一致。
 */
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
    "width:28px;height:100%;display:flex;align-items:center;justify-content:center;" +
    "border:none;border-radius:var(--radius-4);background:transparent;color:inherit;" +
    "cursor:pointer;padding:0;";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-hidden", "true");
  svg.style.cssText = "display:block;flex-shrink:0;";
  svg.appendChild(renderIcon(icon));
  btn.appendChild(svg);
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

  // 舞台：90vw×90vh 居中浮层，`position:relative; overflow:hidden`——图片
  // 绝对定位居中，缩放走 transform，溢出由 transform 自然裁剪（无滚动条）。
  const stage = document.createElement("div");
  stage.className = "img-max-stage";
  stage.style.cssText =
    "position:relative;width:90vw;height:90vh;overflow:hidden;";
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
  // 百分比按钮：与独立查看器 `image-view-scale` 同形（minWidth 52、12px
  // tabular-nums、--app-text-2）；点击与双击都复位（十一轮用户要求）。
  const scaleLabel = document.createElement("button");
  scaleLabel.type = "button";
  scaleLabel.dataset.testid = "img-max-scale";
  scaleLabel.title = "复位";
  scaleLabel.setAttribute("aria-label", "复位");
  scaleLabel.style.cssText =
    "min-width:52px;height:100%;border:none;background:transparent;" +
    "color:var(--app-text-2);font-size:12px;font-variant-numeric:tabular-nums;" +
    "cursor:pointer;padding:0 6px;";

  /** 缩放变化后同步百分比与 ± 按钮的边界禁用态。 */
  function refreshZoomUi(): void {
    scaleLabel.textContent = `${Math.round(maximizeTransform.scale * 100)}%`;
    zoomOutBtn.disabled = maximizeTransform.scale <= MAXIMIZE_MIN_SCALE;
    // 上限按当前图基准尺寸动态封顶（#2091）：与 maximizeZoom 同一口径。
    const img = maximizeImg;
    const baseW = maximizeBaseWidth || img?.naturalWidth || 0;
    const baseH = maximizeBaseHeight || img?.naturalHeight || 0;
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
    "PrevOutlined",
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
    "min-width:36px;text-align:center;font-size:12px;font-variant-numeric:tabular-nums;color:var(--app-text-2);";
  const nextBtn = maximizeControlButton(
    "img-max-next",
    "下一张",
    "NextOutlined",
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
      // transform-only：绝对定位居中，布局宽高固定为 1× 适配基准，缩放只走
      // transform。will-change 提示合成层，避免缩放时重栅格。
      img.style.position = "absolute";
      img.style.left = "50%";
      img.style.top = "50%";
      img.style.transformOrigin = "center";
      img.style.willChange = "transform";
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
            // 画布重绘已是裁好的图：清掉兜底用的 1:1 偏移，再按新图测基准。
            target.style.objectFit = "";
            target.style.objectPosition = "";
            // 画布重绘后按新 natural 重算 1× 适配基准（transform-only：只重写
            // 布局宽高与 transform，不重排舞台）。
            void target
              .decode()
              .catch(() => undefined)
              .then(() => {
                if (maximizeImg !== target) return;
                maximizeMeasureFit(target);
                target.style.visibility = "";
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
    // 换图后基准未测出：强制下一次 apply 写 transform（短路会因 NaN 失效）。
    maximizeLastApplied = { scale: Number.NaN, tx: 0, ty: 0, rotation: 0 };
    // 多图切换是显式意图：不受用户缩放守卫拦截。
    maximizeResetIntent = true;
    maximizeApplyTransform();
    maximizeResetIntent = false;
    // 基准测量放在 maximizeImg 已设之后（#1998）：data URL 可能同步触发
    // img.onload，那时 maximizeImg 还是旧值，onload 里的守卫会直接 return，
    // 基准永远测不到。这里无条件测一次，保证 1× 适配一定落地。
    if (nextImg) maximizeMeasureFit(nextImg);
    refreshZoomUi();
    refreshNavUi();
  };

  // 工具条：与独立图片查看器 `image-viewer-controls` / `image-viewer-hotzone`
  // / `image-viewer-bar` 同结构同样式（十一轮用户要求「位置和工具条及图标
  // 形状及操作统一」）。顶部居中，默认淡出、热区/条 hover 或 focus-within
  // 时显示；淡出态仍可点（不关 pointer-events，见 editor.css）。
  const controls = document.createElement("div");
  controls.className = "image-viewer-controls";
  controls.dataset.testid = "img-max-controls";
  controls.style.cssText =
    "position:absolute;top:0;left:0;right:0;height:0;display:flex;" +
    "justify-content:center;pointer-events:none;z-index:5;";
  const hotzone = document.createElement("div");
  hotzone.className = "image-viewer-hotzone";
  hotzone.style.cssText =
    "pointer-events:auto;position:relative;display:flex;align-items:center;" +
    "align-self:flex-start;padding:8px 0;";
  const bar = document.createElement("div");
  bar.className = "image-viewer-bar";
  bar.style.cssText =
    "pointer-events:auto;display:flex;align-items:center;gap:4px;padding:4px;" +
    "border:1px solid var(--app-border);border-radius:var(--radius-12);" +
    "background:var(--app-surface);box-shadow:var(--shadow-panel);" +
    "height:var(--sf-ctrl-height);";
  // 悬停显隐：与独立查看器同一套（热区/条 hover → 0.9/1，见 editor.css）。
  hotzone.addEventListener("pointerenter", () => bar.classList.add("is-hover"));
  hotzone.addEventListener("pointerleave", () =>
    bar.classList.remove("is-hover"),
  );
  bar.addEventListener("pointerenter", () => bar.classList.add("is-hover"));
  bar.addEventListener("pointerleave", () => bar.classList.remove("is-hover"));

  // 多图切换（#1564）：仅当列表多于 1 张时出现。索引居中，两侧箭头。
  if (multi) {
    bar.appendChild(prevBtn);
    bar.appendChild(indexLabel);
    bar.appendChild(nextBtn);
  }
  bar.appendChild(zoomOutBtn);
  bar.appendChild(scaleLabel);
  bar.appendChild(zoomInBtn);
  bar.appendChild(
    maximizeControlButton(
      "img-max-rotate-left",
      "左旋",
      "RotateLeftOutlined",
      () => {
        maximizeTransform.rotation =
          (maximizeTransform.rotation - 90 + 360) % 360;
        maximizeClampTranslation();
        // 旋转是显式用户动作：置用户缩放意图，避免 #1603 守卫把「scale=1 的
        // 旋转」当成延迟复位覆盖跳过（守卫只该拦 scale 回 1 的误判）。
        maximizeUserZoomIntent = true;
        maximizePendingUserZoomIntent = true;
        scheduleMaximizeApply();
        maximizeUserZoomIntent = false;
      },
      tooltip,
    ),
  );
  bar.appendChild(
    maximizeControlButton(
      "img-max-rotate-right",
      "右旋",
      "RotateOutlined",
      () => {
        maximizeTransform.rotation = (maximizeTransform.rotation + 90) % 360;
        maximizeClampTranslation();
        maximizeUserZoomIntent = true;
        maximizePendingUserZoomIntent = true;
        scheduleMaximizeApply();
        maximizeUserZoomIntent = false;
      },
      tooltip,
    ),
  );
  bar.appendChild(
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
  bar.appendChild(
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
  hotzone.appendChild(bar);
  controls.appendChild(hotzone);
  overlay.appendChild(controls);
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
  // 双击恢复原始尺寸（design D16），不当关闭用。排除工具条上的双击：
  // 连击 ± 的 dblclick 冒泡到这里会把刚放大的缩放打回 100%（#1603 真机
  // 「连击 2 次按钮回到 100%」）。双击图片/背景仍复位——图片铺满浮层，
  // 按 target===overlay 判会把图片上的双击一并排除（既有验收依赖它）。
  overlay.addEventListener("dblclick", (event) => {
    if (
      event.target instanceof Element &&
      event.target.closest('[data-testid="img-max-controls"]')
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
    maximizeApplyTransform();
    maximizeResetIntent = false;
    maximizePendingResetIntent = false;
    refreshZoomUi();
  });
  // 百分比按钮：点击与双击都复位（十一轮用户要求「双击百分比就可以恢复」，
  // 与独立查看器一致也让单击复位）。stopPropagation 防止冒泡到 overlay 的
  // 背景关闭/复位判定。
  const resetTransform = (): void => {
    maximizeTransform = { scale: 1, tx: 0, ty: 0, rotation: 0 };
    maximizeMarkResetIntent();
    maximizeApplyTransform();
    maximizeResetIntent = false;
    maximizePendingResetIntent = false;
    refreshZoomUi();
  };
  scaleLabel.addEventListener("click", (event) => {
    event.stopPropagation();
    resetTransform();
  });
  scaleLabel.addEventListener("dblclick", (event) => {
    event.stopPropagation();
    resetTransform();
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
  // 窗口尺寸变化时重算 1× 适配基准与舞台缓存（#1998）：钳制已移除，适配由
  // JS 承担，窗口变了基准就得跟着变，否则 1× 不再贴合视口。
  const onWindowResize = (): void => {
    maximizeCacheStageSize();
    if (maximizeImg) {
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
    if (maximizeTransform.scale > 1) {
      const swapped = maximizeTransform.rotation % 180 !== 0;
      const effW =
        (swapped ? maximizeBaseHeight : maximizeBaseWidth) *
        maximizeTransform.scale;
      const effH =
        (swapped ? maximizeBaseWidth : maximizeBaseHeight) *
        maximizeTransform.scale;
      const panned = panByKeyboard(
        key,
        maximizeTransform.tx,
        maximizeTransform.ty,
        effW,
        effH,
        maximizeStageWidth,
        maximizeStageHeight,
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
  // 挂载后强制重算 1× 适配与舞台缓存（#2073）：renderCurrent 在 appendChild
  // 之前执行，缓存图（img.complete）会同步走到 maximizeMeasureFit，此时 stage
  // 尚未入树、clientWidth 为 0。入树后 stage 有了真实尺寸，重测一次即可。
  maximizeCacheStageSize();
  if (maximizeImg) {
    maximizeResetIntent = true;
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
  // 而 maximizeZoom / refreshZoomUi 都优先读它（base → natural）。
  // 旧浮层的 base 残留时，重开后首次测量落地前（缓存图同步路径 / onload
  // 异步路径之间的窗口）所有缩放都拿旧图的基准算上限与布局——真机表现为
  // 「关闭再打开首次放大跳动、紧接着缩小很慢」。close 清零 + open 入口兜底
  // 清零（见 openImageMaximize）双保险。
  maximizeBaseWidth = 0;
  maximizeBaseHeight = 0;
  maximizeStageWidth = 0;
  maximizeStageHeight = 0;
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