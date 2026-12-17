/**
 * 图片查看放大层的纯函数（#2070）。
 *
 * 从 `src/editors/decorations/imageToolbar.ts` 抽出，便于单测覆盖几何分支。
 * 只做算术，不触碰 DOM。
 */

/** 键盘平移步长（px）：与滚轮步长同量级，一次按键可感知但不跳屏。 */
export const MAXIMIZE_KEY_PAN_STEP = 48;

/** 缩放下限（#1998 无级缩放区间下端）。 */
export const MAXIMIZE_MIN_SCALE = 0.2;
/** 缩放上限（#1998 无级缩放区间上端；大图按尺寸动态封顶，见 effectiveMaxScale）。 */
export const MAXIMIZE_MAX_SCALE = 20;
/**
 * 布局安全上限（px）：单图布局最长边不超过此值（#2091）。
 *
 * 20× 时典型竖图布局可达 2.7 万 × 4 万 px，远超 WebKit 单图层/纹理上限
 * （约 16384px）→ 浏览器分块重栅格化，继续捏合时块拼接顺序变化，视觉
 * 「先变宽再变高」（代码层 scale 已封顶，属渲染器大图层伪影）。留 16384
 * 余量取 12000：大图最大倍率因此降到约 800–900%，小图仍可达 20×。
 */
export const MAXIMIZE_SAFE_LAYOUT_PX = 12000;

/**
 * 按图片基准尺寸计算实际上限倍率（#2091）。
 *
 * `baseW/baseH` 为 1× 适配基准（`maximizeFitBase` 对 natural 取整后的尺寸）。
 * 基准 ≤0（异步链失手、natural 未就绪）时退回 `naturalWidth/Height`；两者都
 * 不可用时返回 `MAXIMIZE_MAX_SCALE`（不因缺基准而锁死小倍率）。
 *
 * 返回 `min(MAXIMIZE_MAX_SCALE, max(MAXIMIZE_MIN_SCALE, SAFE / maxDim))`：
 * - 大图（maxDim 大）被压到安全布局对应倍率；
 * - 小图（maxDim 小）仍可达 20×；
 * - 极小图（SAFE/maxDim > 20）取 20×；
 * - 极大图（SAFE/maxDim < 0.2）触底 0.2×（不低于既有下限）。
 */
export function effectiveMaxScale(
  baseW: number,
  baseH: number,
  naturalWidth = 0,
  naturalHeight = 0,
): number {
  let maxDim = Math.max(baseW, baseH);
  if (!(maxDim > 0)) {
    maxDim = Math.max(naturalWidth, naturalHeight);
  }
  if (!(maxDim > 0)) return MAXIMIZE_MAX_SCALE;
  const cap = MAXIMIZE_SAFE_LAYOUT_PX / maxDim;
  return Math.min(MAXIMIZE_MAX_SCALE, Math.max(MAXIMIZE_MIN_SCALE, cap));
}

/**
 * 布局写入计划（#2094）：把「读布局」与「写布局」彻底分开。
 *
 * 旧实现每个 wheel / gesture / 键盘事件都同步走一遍
 * 读 client → 写宽高 → 读 offset/client → 写边距 → 强制 layout → 读 scroll，
 * 图片越大强制重排越贵，触控板每帧多个事件叠加成可感卡顿。计划对象让调用方
 * **一次读入**所有几何（stage client + 图片布局尺寸），写阶段只写不读。
 */
export interface MaximizeLayoutPlan {
  /** 1× 适配基准宽（未缩放）。 */
  readonly baseW: number;
  /** 1× 适配基准高（未缩放）。 */
  readonly baseH: number;
  /** natural 宽高比（natural 为 0 时退回 baseW/baseH）。 */
  readonly ratio: number;
  /** 图片布局尺寸（offsetWidth/Height，不含 transform）。 */
  readonly imgW: number;
  readonly imgH: number;
  /** stage 可视尺寸（clientWidth/clientHeight）。 */
  readonly stageW: number;
  readonly stageH: number;
}

/** 计划是否足以写布局（基准与 stage 都必须为正，否则写了也是错尺寸）。 */
export function isUsableLayoutPlan(plan: MaximizeLayoutPlan): boolean {
  return (
    plan.baseW > 0 &&
    plan.baseH > 0 &&
    plan.stageW > 0 &&
    plan.stageH > 0 &&
    Number.isFinite(plan.ratio) &&
    plan.ratio > 0
  );
}

/**
 * 按 scale 把基准尺寸写成布局宽高（#2094）。
 *
 * 宽高比恒定（#2085）：先算宽度，高度由宽度反推，避免两次独立取整在极端
 * 比例下累积出 1px 级不均匀拉伸；反推用 **natural** 宽高比（#2087）。
 */
export function layoutSizeFromScale(
  plan: MaximizeLayoutPlan,
  scale: number,
): { readonly width: number; readonly height: number } {
  const width = Math.round(plan.baseW * scale);
  return { width, height: Math.round(width / plan.ratio) };
}

/**
 * 居中边距（#2045 + #1982）：图片中心恒钉 stage 中心。
 *
 * 边距 = (stageClient - 图片布局尺寸)/2，允许为负：图片小于 stage 时是正
 * 边距（居中），大于时是负边距（四向溢出都进 scrollHeight，滚动可达）。
 */
export function stageMarginFromPlan(
  plan: MaximizeLayoutPlan,
  imgW: number,
  imgH: number,
): { readonly marginLeft: number; readonly marginTop: number } {
  return {
    marginLeft: (plan.stageW - imgW) / 2,
    marginTop: (plan.stageH - imgH) / 2,
  };
}

export interface ViewportScrollState {
  /** 写入前的滚动偏移。 */
  readonly scrollLeft: number;
  readonly scrollTop: number;
  /** 可视区尺寸（clientWidth/clientHeight）。 */
  readonly clientWidth: number;
  readonly clientHeight: number;
  /** 内容总尺寸（scrollWidth/scrollHeight）。 */
  readonly scrollWidth: number;
  readonly scrollHeight: number;
}

export interface RestoredViewportScroll {
  readonly scrollLeft: number;
  readonly scrollTop: number;
}

/**
 * 视口中心对应的内容点比例（#2070 捏合跳变补偿）。
 *
 * 返回 `[ratioX, ratioY]`，取值通常落在 [0,1]；内容小于可视区时 scrollWidth
 * 可能等于 clientWidth，此时比例退化为 0.5（中心）。
 *
 * 为什么用比例而非绝对偏移：WKWebView 在布局尺寸/边距改写前后会重置或钳制
 * stage 的 scrollLeft/scrollTop（scroll anchoring 不保证）。若直接沿用旧偏移，
 * 内容尺寸变化后图片中心就不在视口中心了 —— 表现为「捏合中途突然居左/居上」。
 * 记录比例再按新尺寸还原，视口中心对应的图片内容点才稳定。
 */
export function viewportCenterRatio(
  state: ViewportScrollState,
): readonly [number, number] {
  const ratioX =
    state.scrollWidth > state.clientWidth
      ? (state.scrollLeft + state.clientWidth / 2) / state.scrollWidth
      : 0.5;
  const ratioY =
    state.scrollHeight > state.clientHeight
      ? (state.scrollTop + state.clientHeight / 2) / state.scrollHeight
      : 0.5;
  return [ratioX, ratioY];
}

/**
 * 按内容点比例还原滚动偏移（#2070）。
 *
 * `next` 是写入新布局尺寸/边距后的内容尺寸与可视区尺寸；返回应写入的
 * scrollLeft/scrollTop。结果钳在 `[0, scrollWidth - clientWidth]`，避免
 * 内容小于可视区时写出负偏移（浏览器会忽略，但显式钳制更稳）。
 */
export function restoreViewportCenter(
  ratio: readonly [number, number],
  next: {
    readonly clientWidth: number;
    readonly clientHeight: number;
    readonly scrollWidth: number;
    readonly scrollHeight: number;
  },
): RestoredViewportScroll {
  const [ratioX, ratioY] = ratio;
  const maxLeft = Math.max(0, next.scrollWidth - next.clientWidth);
  const maxTop = Math.max(0, next.scrollHeight - next.clientHeight);
  const scrollLeft = ratioX * next.scrollWidth - next.clientWidth / 2;
  const scrollTop = ratioY * next.scrollHeight - next.clientHeight / 2;
  return {
    scrollLeft: Math.min(maxLeft, Math.max(0, scrollLeft)),
    scrollTop: Math.min(maxTop, Math.max(0, scrollTop)),
  };
}

/**
 * 平移钳制（#2045）：图片布局尺寸大于 stage 时钳到 ±(差/2)，小于时恒 0。
 *
 * 抽成纯函数便于单测；调用方传入图片布局尺寸与 stage 可视尺寸。
 */
export function clampPan(
  tx: number,
  ty: number,
  imgWidth: number,
  imgHeight: number,
  stageWidth: number,
  stageHeight: number,
): { readonly tx: number; readonly ty: number } {
  const maxTx = Math.max(0, (imgWidth - stageWidth) / 2);
  const maxTy = Math.max(0, (imgHeight - stageHeight) / 2);
  return {
    tx: Math.min(maxTx, Math.max(-maxTx, tx)),
    ty: Math.min(maxTy, Math.max(-maxTy, ty)),
  };
}

/**
 * 键盘平移后的候选 transform（#2070）：按方向键增量平移，再钳制。
 *
 * `key` 为 ArrowLeft/Right/Up/Down；返回钳制后的 tx/ty（调用方写入
 * maximizeTransform 并走 maximizeApplyTransform）。
 */
export function panByKeyboard(
  key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown",
  tx: number,
  ty: number,
  imgWidth: number,
  imgHeight: number,
  stageWidth: number,
  stageHeight: number,
  step = MAXIMIZE_KEY_PAN_STEP,
): { readonly tx: number; readonly ty: number; readonly changed: boolean } {
  let nextTx = tx;
  let nextTy = ty;
  if (key === "ArrowLeft") nextTx -= step;
  else if (key === "ArrowRight") nextTx += step;
  else if (key === "ArrowUp") nextTy -= step;
  else nextTy += step;
  const clamped = clampPan(
    nextTx,
    nextTy,
    imgWidth,
    imgHeight,
    stageWidth,
    stageHeight,
  );
  return {
    tx: clamped.tx,
    ty: clamped.ty,
    changed: clamped.tx !== tx || clamped.ty !== ty,
  };
}
