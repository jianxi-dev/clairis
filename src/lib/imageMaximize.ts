/**
 * 图片查看放大层的纯函数（#2070）。
 *
 * 从 `src/editors/decorations/imageToolbar.ts` 抽出，便于单测覆盖几何分支。
 * 只做算术，不触碰 DOM。
 */

/** 键盘平移步长（px）：与滚轮步长同量级，一次按键可感知但不跳屏。 */
export const MAXIMIZE_KEY_PAN_STEP = 48;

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
