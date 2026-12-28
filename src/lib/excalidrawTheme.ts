/**
 * 白板主题 / 画布背景解析（excalidraw-editor-3 1.1 / D1）。
 *
 * 编辑态（`ExcalidrawEditor`）与只读预览（`ExcalidrawReadonlyView` / 内嵌）
 * 共用同一份解析，避免两条链路各自漂移：
 * - 应用主题三态（亮 / 暗 / 暖）由 html class（`.dark` / `.warm`）与
 *   `--app-bg` 计算值共同判定，而不是只看 dark 布尔（暖色会被误判为亮色）；
 * - 画布背景：亮 / 暖直接用 `--app-bg` 原始值；暗色传**预补偿**色，使其经
 *   官方 `theme="dark"` 的 `filter: invert(93%) hue-rotate(180deg)` 后落在
 *   `--app-bg`（官方暗色会对 canvas 再反转一次，直接传 `--app-bg` 会双重
 *   反转发灰）；
 * - 官方 `theme` prop 仍只取 "light" / "dark"（暖色映射 light，UI 由
 *   `html.warm .excalidraw` 的 CSS 变量覆盖接管）。
 */

/** 应用主题三态（html class 语义：`.dark` 暗、`.warm` 暖、其余亮）。 */
export type ExcalidrawAppTheme = "light" | "dark" | "warm";

/** 官方引擎 `theme` prop 只认亮 / 暗（暖色映射亮，UI 由 CSS 覆盖）。 */
export type ExcalidrawEngineTheme = "light" | "dark";

/** 应用主题背景 token（亮 / 暗 / 暖各有一组值，跟随当前生效主题）。 */
const CANVAS_BG_TOKEN = "--app-bg";

/** `--app-bg` 缺失时的回落（亮 / 暗各一档；暖色回落亮面）。 */
const FALLBACK_BG_TOKEN: Record<ExcalidrawAppTheme, string> = {
  light: "--app-surface",
  dark: "--app-sunken",
  warm: "--app-surface",
};

/** 官方暗色 canvas 滤镜：`invert(93%) hue-rotate(180deg)`。 */
const DARK_INVERT_AMOUNT = 0.93;

/**
 * CSS `hue-rotate(180deg)` 的 sRGB 矩阵（SVG feColorMatrix 近似，180° 时
 * cos=-1 / sin=0）。官方暗色 filter 是 `invert(0.93)` 后接该矩阵，预补偿需
 * 同时求两者的逆。
 */
const HUE_ROTATE_180_MATRIX: readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
] = [
  [-0.574, 1.43, 0.144],
  [0.426, 0.43, 0.144],
  [0.426, 1.43, -0.856],
];

function solve3(
  m: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ],
  t: readonly [number, number, number],
): [number, number, number] {
  const a = m.map((row, i) => [row[0], row[1], row[2], t[i]]);
  for (let i = 0; i < 3; i++) {
    let piv = i;
    for (let j = i + 1; j < 3; j++) {
      if (Math.abs(a[j][i]) > Math.abs(a[piv][i])) piv = j;
    }
    [a[i], a[piv]] = [a[piv], a[i]];
    for (let j = i + 1; j < 3; j++) {
      const f = a[j][i] / a[i][i];
      for (let k = i; k < 4; k++) a[j][k] -= f * a[i][k];
    }
  }
  const x = [0, 0, 0];
  for (let i = 2; i >= 0; i--) {
    let s = a[i][3];
    for (let j = i + 1; j < 3; j++) s -= a[i][j] * x[j];
    x[i] = s / a[i][i];
  }
  return [x[0], x[1], x[2]];
}

function isCssColorValue(value: string): boolean {
  return (
    /^#[0-9a-f]{3,8}$/i.test(value) ||
    /^(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\(/i.test(value)
  );
}

/** 解析 `#rgb` / `#rrggbb`（含可选 `#rrggbbaa`）为 0..1 通道；其余返回 null。 */
function parseHexChannels(value: string): [number, number, number] | null {
  const hex = value.replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    return [0, 1, 2].map(
      (i) => parseInt(hex[i] + hex[i], 16) / 255,
    ) as [number, number, number];
  }
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    return [0, 2, 4].map(
      (i) => parseInt(hex.slice(i, i + 2), 16) / 255,
    ) as [number, number, number];
  }
  if (/^[0-9a-f]{8}$/i.test(hex)) {
    return [0, 2, 4].map(
      (i) => parseInt(hex.slice(i, i + 2), 16) / 255,
    ) as [number, number, number];
  }
  return null;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function toHexChannel(value: number): string {
  return Math.round(clamp01(value) * 255)
    .toString(16)
    .padStart(2, "0");
}

/**
 * 官方暗色 canvas 滤镜的逆运算（预补偿）。
 *
 * CSS `invert(a)` 的通道映射为 `out = a + v * (1 - 2a)`，其逆为
 * `v = (a - out) / (1 - 2a)`；`a = 0.93` 时 `v = (0.93 - out) / 0.86`。
 * `hue-rotate(180deg)` 在 sRGB 近似下是自身的逆（对灰度 / 低饱和色无影响，
 * 且 `#131316` 近中性），因此预补偿只需逐通道做 invert 逆。
 * 结果 clamp 到 0..1；无法解析的格式原样返回（不猜测）。
 */
export function precompensateForDarkCanvas(target: string): string {
  const channels = parseHexChannels(target);
  if (!channels) return target;
  const amount = DARK_INVERT_AMOUNT;
  // 精确逆：先解 hue-rotate 矩阵得 invert 后的中间值，再逐通道求 invert 逆。
  const mid = solve3(HUE_ROTATE_180_MATRIX, [
    clamp01(channels[0]),
    clamp01(channels[1]),
    clamp01(channels[2]),
  ]);
  const exact = mid.map((v) =>
    clamp01((amount - clamp01(v)) / (2 * amount - 1)),
  );
  // 8bit 量化：在精确逆附近搜整数三元组，取「经官方 filter 反算后总误差
  // 最小」的一组（矩阵近似 + 8bit 舍入下精确命中未必存在）。
  const lo = exact.map((v) => Math.max(0, Math.floor(v * 255) - 6));
  const hi = exact.map((v) => Math.min(255, Math.ceil(v * 255) + 6));
  let best = exact.map((v) => clamp01(v));
  let bestErr = Number.POSITIVE_INFINITY;
  for (let r = lo[0]; r <= hi[0]; r++) {
    for (let g = lo[1]; g <= hi[1]; g++) {
      for (let b = lo[2]; b <= hi[2]; b++) {
        const inv = [r, g, b].map(
          (q) => amount + (q / 255) * (1 - 2 * amount),
        );
        const out = [0, 1, 2].map(
          (i) =>
            HUE_ROTATE_180_MATRIX[i][0] * inv[0] +
            HUE_ROTATE_180_MATRIX[i][1] * inv[1] +
            HUE_ROTATE_180_MATRIX[i][2] * inv[2],
        );
        const err = out.reduce(
          (sum, v, i) => sum + Math.abs(v - channels[i]),
          0,
        );
        if (err < bestErr) {
          bestErr = err;
          best = [r / 255, g / 255, b / 255];
        }
      }
    }
  }
  return `#${toHexChannel(best[0])}${toHexChannel(best[1])}${toHexChannel(best[2])}`;
}

/** 从 html class 与 `--app-bg` 计算值判定当前应用主题三态。 */
export function resolveAppTheme(root: HTMLElement): ExcalidrawAppTheme {
  const classes = root.classList;
  if (classes.contains("dark")) return "dark";
  if (classes.contains("warm")) return "warm";
  return "light";
}

/** 读取当前生效的 `--app-bg` 计算值（缺失时按主题回落）。 */
export function readAppBackgroundColor(root: HTMLElement): string {
  const theme = resolveAppTheme(root);
  const value = getComputedStyle(root)
    .getPropertyValue(CANVAS_BG_TOKEN)
    .trim();
  if (value && isCssColorValue(value)) return value;
  return getComputedStyle(root)
    .getPropertyValue(FALLBACK_BG_TOKEN[theme])
    .trim();
}

/**
 * 解析当前应用主题下官方引擎应使用的画布背景色。
 *
 * 亮 / 暖：`--app-bg` 原始值（官方不做滤镜，直接落在该色）。
 * 暗色：预补偿色，经官方 `invert(93%) hue-rotate(180deg)` 后 ≈ `--app-bg`。
 */
export function resolveCanvasBackgroundColor(
  root: HTMLElement = document.documentElement,
): string {
  const theme = resolveAppTheme(root);
  const appBg = readAppBackgroundColor(root);
  return theme === "dark" ? precompensateForDarkCanvas(appBg) : appBg;
}

/** 应用主题 → 官方引擎 `theme` prop（暖色映射 light，UI 由 CSS 覆盖接管）。 */
export function resolveEngineTheme(
  appTheme: ExcalidrawAppTheme,
): ExcalidrawEngineTheme {
  return appTheme === "dark" ? "dark" : "light";
}

/**
 * 订阅应用主题变化（html class `.dark` / `.warm` 的增删，1.4 / D3）。
 *
 * 内嵌白板（编辑态 widget / 预览态 DOM）不在 React 树里，主题切换后需要主动
 * 重解析并刷新；页签预览（`ExcalidrawViewer`）已有自己的 observer，这里只服务
 * 内嵌链路。返回退订函数，宿主卸载时必须调用（零残留）。
 */
export function subscribeAppTheme(
  onChange: (theme: ExcalidrawAppTheme) => void,
  root: HTMLElement = document.documentElement,
): () => void {
  if (typeof MutationObserver === "undefined") return () => {};
  const observer = new MutationObserver(() => onChange(resolveAppTheme(root)));
  observer.observe(root, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

/**
 * 把解析出的画布背景写进官方 `initialData.appState.viewBackgroundColor`。
 *
 * 只覆盖 `viewBackgroundColor`，其余结构（elements / files / 顶层字段 /
 * appState 其他键）原样保留，避免破坏保存 merge（`excalidrawMerge`）。
 * 输入非对象时原样返回。
 */
export function applyViewBackgroundColor(
  initialData: unknown,
  viewBackgroundColor: string,
): unknown {
  if (typeof initialData !== "object" || initialData === null) return initialData;
  const source = initialData as Record<string, unknown>;
  const rawAppState = source.appState;
  const appState =
    typeof rawAppState === "object" && rawAppState !== null
      ? { ...(rawAppState as Record<string, unknown>) }
      : {};
  appState.viewBackgroundColor = viewBackgroundColor;
  return { ...source, appState };
}
