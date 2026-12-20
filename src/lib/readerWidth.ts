/** 阅读区行宽唯一真源：设置页滑块与状态栏弹层共用。 */
export const READER_WIDTH_MIN = 480;
/** 预设 / 历史配置的基准上限；滑块上限会随窗口宽度放大到满屏（见 resolveReaderWidthMax）。 */
export const READER_WIDTH_MAX = 1400;
export const READER_WIDTH_STEP = 20;
/** 配置校验硬上限（与 Rust config.rs 的 480–4096 对齐）。 */
export const READER_WIDTH_HARD_MAX = 4096;

/**
 * 页面宽度滑块的实际最大值：至少 1400px，宽屏时放大到当前窗口宽度
 * （上限 4096px，避免超宽屏写出配置校验不接受的值）。
 */
export function resolveReaderWidthMax(viewportWidth?: number): number {
  const width =
    viewportWidth ??
    (typeof window !== "undefined" ? window.innerWidth : READER_WIDTH_MAX);
  if (!Number.isFinite(width) || width <= READER_WIDTH_MAX) {
    return READER_WIDTH_MAX;
  }
  return Math.min(READER_WIDTH_HARD_MAX, Math.round(width));
}

export const READER_WIDTH_PRESETS = [
  { value: 720, label: "紧凑", bar: 14 },
  { value: 960, label: "适中", bar: 17 },
  { value: 1080, label: "标准", bar: 20 },
  { value: 1200, label: "宽松", bar: 23 },
] as const;
