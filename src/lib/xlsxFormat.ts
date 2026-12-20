/**
 * xlsx 数字格式显示值换算（format-fidelity-a §3.2 / design D4）。
 *
 * 纯函数模块：输入 Rust `read_xlsx_model` 的单元格（格值原文 + 数字格式），
 * 输出用户可见的显示文本。零 DOM、零副作用，可单测。
 *
 * 契约：
 * - 日期 / 日期时间优先用 Rust 已换算好的 `dateValue`（与 Rust 的 1900 日期系统
 *   换算逐位对齐）；缺失时按序列号自行换算（同一算法，含 1900 闰年 bug 修正）。
 * - 千分位 / 百分比 / 货币 / 小数位按 `formatCode` 解析；无法解析的格式串不猜，
 *   回落为格值原文（不静默丢格式，也不编造显示值）。
 */

/** 数字格式分类（与 Rust `XlsxNumberFormatKind` 的 camelCase 序列化对齐）。 */
export type XlsxNumberFormatKind =
  | "general"
  | "integer"
  | "decimal"
  | "thousands"
  | "percent"
  | "currency"
  | "date"
  | "dateTime"
  | "time"
  | "scientific"
  | "fraction"
  | "text"
  | "custom";

/** 数字格式（与 Rust `XlsxNumberFormat` camelCase 对齐）。 */
export interface XlsxNumberFormat {
  formatId: number;
  formatCode: string;
  kind: XlsxNumberFormatKind;
}

/** 格式化上下文：格值原文 + 可选数字格式 + Rust 预换算的日期串。 */
export interface XlsxFormatInput {
  /** 格值原文（数值串 / 共享串文本）。 */
  value: string;
  /** 单元格数字格式；缺省按常规（General）处理。 */
  format?: XlsxNumberFormat | null;
  /** Rust 已换算的日期 / 日期时间串（`dateValue`）。 */
  dateValue?: string | null;
}

/** 单次格式化的契约上限：小数位不超过 10 位（超出回落原文）。 */
const MAX_FRACTION_DIGITS = 10;

/**
 * Excel 1900 日期系统：序列号 1 = 1900-01-01；序列号 60 是不存在的 1900-02-29，
 * >= 60 减 1 天修正。与 Rust `excel_serial_to_ymd` 逐位对齐。
 */
export function excelSerialToYmd(
  serial: number,
): [number, number, number] | null {
  if (!Number.isFinite(serial) || serial < 1) return null;
  const days = Math.floor(serial);
  const adjusted = days >= 60 ? days - 2 : days - 1;
  return civilFromDays1900(adjusted);
}

/** 从 1900-01-01 起的天数（0 = 1900-01-01）转公历日期（Hinnant 算法）。 */
function civilFromDays1900(days: number): [number, number, number] | null {
  const z = days - 25567 + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe -
      Math.floor(doe / 1460) +
      Math.floor(doe / 36524) -
      Math.floor(doe / 146096)) /
      365,
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  const year = m <= 2 ? y + 1 : y;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return [year, m, d];
}

/** 序列号 → `YYYY-MM-DD`（日期部分）。 */
export function excelSerialToDateString(serial: number): string | null {
  const ymd = excelSerialToYmd(serial);
  if (!ymd) return null;
  const [y, m, d] = ymd;
  return `${pad4(y)}-${pad2(m)}-${pad2(d)}`;
}

/** 序列号 → `YYYY-MM-DD HH:MM:SS`（含小数时间部分）。 */
export function excelSerialToDateTimeString(serial: number): string | null {
  const ymd = excelSerialToYmd(serial);
  if (!ymd) return null;
  const [y, m, d] = ymd;
  const frac = serial - Math.floor(serial);
  const totalSeconds = Math.round(frac * 86400);
  const hh = Math.floor(totalSeconds / 3600);
  const mm = Math.floor((totalSeconds % 3600) / 60);
  const ss = totalSeconds % 60;
  return `${pad4(y)}-${pad2(m)}-${pad2(d)} ${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function pad4(n: number): string {
  return String(n).padStart(4, "0");
}

/** 解析格式串里 `#`/`0` 构成的小数部分，返回小数位数（无小数位返回 0）。 */
function fractionDigits(code: string): number {
  const dot = code.indexOf(".");
  if (dot < 0) return 0;
  let n = 0;
  for (let i = dot + 1; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === "0" || ch === "#") n += 1;
    else break;
  }
  return n;
}

/** 去掉格式串中的引号字面量 / `[颜色]` / `[$¥]` 等方括号段 / 反斜杠转义。 */
function stripFormatLiterals(code: string): string {
  let out = "";
  let inQuote = false;
  let inBracket = false;
  let escaped = false;
  for (const ch of code) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && !inQuote) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inQuote = !inQuote;
      continue;
    }
    if (ch === "[" && !inQuote) {
      inBracket = true;
      continue;
    }
    if (ch === "]" && !inQuote && inBracket) {
      inBracket = false;
      continue;
    }
    if (!inQuote && !inBracket) out += ch;
  }
  return out;
}

/** 提取货币符号：引号内的字面量（如 `"¥"`）或 `[$¥-804]` 方括号内的货币码。 */
function currencySymbol(code: string): string | null {
  const quoted = code.match(/"([^"]*)"/);
  if (quoted && /[¥$€£]/.test(quoted[1])) return quoted[1];
  const bracket = code.match(/\[([^\]]*)\]/);
  if (bracket && /[¥$€£]/.test(bracket[1])) {
    const sym = bracket[1].match(/[¥$€£]/);
    return sym ? sym[0] : null;
  }
  const bare = code.match(/[¥$€£]/);
  return bare ? bare[0] : null;
}

/** 给整数部分加千分位分隔符。 */
function groupThousands(intPart: string): string {
  const negative = intPart.startsWith("-");
  const digits = negative ? intPart.slice(1) : intPart;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return negative ? `-${grouped}` : grouped;
}

/** 按小数位格式化数值（四舍五入），返回不带千分位的数值串。 */
function formatNumber(value: number, digits: number): string {
  if (!Number.isFinite(value)) return String(value);
  const fixed = value.toFixed(Math.min(digits, MAX_FRACTION_DIGITS));
  // 去掉小数末尾无意义的 0（整数格式不显示小数点）。
  if (digits === 0) return fixed;
  return fixed.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

/**
 * 格式化单元格显示值。
 *
 * 策略：
 * - 空值 → 空串（渲染层用占位）。
 * - 非数值格（文本 / 布尔）→ 原文。
 * - 日期 / 日期时间 → 优先 `dateValue`，缺失时按序列号换算。
 * - 百分比 → 数值 × 100 + `%`。
 * - 货币 → 货币符号 + 千分位 + 小数位。
 * - 千分位 / 小数 / 整数 → 按格式串小数位 + 千分位分组。
 * - 无法解析 → 原文。
 */
export function formatXlsxCell(input: XlsxFormatInput): string {
  const raw = input.value.trim();
  if (raw === "") return "";

  const fmt = input.format;
  const code = fmt?.formatCode ?? "";
  const kind = fmt?.kind ?? "general";

  // 日期 / 日期时间：优先 Rust 预换算串。
  if (kind === "date" || kind === "dateTime") {
    if (input.dateValue) return input.dateValue;
    const serial = Number(raw);
    if (Number.isFinite(serial)) {
      const converted =
        kind === "dateTime"
          ? excelSerialToDateTimeString(serial)
          : excelSerialToDateString(serial);
      if (converted) return converted;
    }
    return raw;
  }

  // 非数值格式（文本 / 常规）直接呈现原文。
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return raw;

  // 常规（General）：原样呈现，不重排小数位。
  if (
    kind === "general" ||
    code.trim() === "" ||
    code.trim().toLowerCase() === "general"
  ) {
    return raw;
  }

  const stripped = stripFormatLiterals(code);
  const hasPercent = stripped.includes("%");
  const hasThousands = stripped.includes(",");
  const digits = fractionDigits(stripped);

  if (hasPercent) {
    const pct = numeric * 100;
    return `${formatNumber(pct, digits)}%`;
  }

  if (kind === "currency" || currencySymbol(code)) {
    const sym = currencySymbol(code) ?? "";
    const body = formatNumber(Math.abs(numeric), digits);
    const grouped = hasThousands ? groupThousands(body) : body;
    const sign = numeric < 0 ? "-" : "";
    return `${sign}${sym}${grouped}`;
  }

  const body = formatNumber(Math.abs(numeric), digits);
  const grouped = hasThousands ? groupThousands(body) : body;
  const sign = numeric < 0 ? "-" : "";
  return `${sign}${grouped}`;
}

// ── 单元格颜色（数据色，非设计 token）→ CSS 颜色串 ─────────────────────

/** 颜色（与 Rust `XlsxColor` camelCase 对齐；rgb 为 AARRGGBB）。 */
export interface XlsxColorLike {
  type: "rgb" | "indexed" | "theme";
  rgb?: string;
  indexed?: number;
  theme?: number;
  tint?: number;
}

/** Office 默认主题调色板：0/1/2/3 = lt1/dk1/lt2/dk2，4-9 = accent1-6，10/11 = hlink/folHlink。 */
const THEME_PALETTE: readonly string[] = [
  "FFFFFF",
  "000000",
  "E7E6E6",
  "44546A",
  "5B9BD5",
  "ED7D31",
  "A5A5A5",
  "FFC000",
  "4472C4",
  "70AD47",
  "0563C1",
  "954F72",
];

/** 旧式索引色调色板（ECMA-376 indexedColors 0-63）；64/65 为系统自动色（不渲染）。 */
const INDEXED_PALETTE: readonly string[] = [
  "000000",
  "FFFFFF",
  "FF0000",
  "00FF00",
  "0000FF",
  "FFFF00",
  "FF00FF",
  "00FFFF",
  "000000",
  "FFFFFF",
  "FF0000",
  "00FF00",
  "0000FF",
  "FFFF00",
  "FF00FF",
  "00FFFF",
  "800000",
  "008000",
  "000080",
  "808000",
  "800080",
  "008080",
  "C0C0C0",
  "808080",
  "9999FF",
  "993366",
  "FFFFCC",
  "CCFFFF",
  "660066",
  "FF8080",
  "0066CC",
  "CCCCFF",
  "000080",
  "FF00FF",
  "FFFF00",
  "00FFFF",
  "800080",
  "800000",
  "008080",
  "0000FF",
  "00CCFF",
  "CCFFFF",
  "CCFFCC",
  "FFFF99",
  "99CCFF",
  "FF99CC",
  "CC99FF",
  "FFCC99",
  "3366FF",
  "33CCCC",
  "99CC00",
  "FFCC00",
  "FF9900",
  "FF6600",
  "666699",
  "969696",
  "003366",
  "339966",
  "003300",
  "333300",
  "993300",
  "993366",
  "333399",
  "333333",
];

function parseHexRgb(hex: string): [number, number, number] | null {
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return null;
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
  ];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l];
  const hue2rgb = (p: number, q: number, t: number): number => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue2rgb(p, q, h + 1 / 3), hue2rgb(p, q, h), hue2rgb(p, q, h - 1 / 3)];
}

/** 对色彩应用 OOXML tint（在 HLS 明度上提亮 / 压暗）。 */
function tintedCss(hex: string, tint: number | undefined): string | null {
  const rgb = parseHexRgb(hex);
  if (!rgb) return null;
  let [r, g, b] = rgb.map((v) => v / 255);
  if (tint != null && Number.isFinite(tint) && tint !== 0) {
    const [h, s, l] = rgbToHsl(r, g, b);
    const nextL = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
    [r, g, b] = hslToRgb(h, s, Math.min(1, Math.max(0, nextL)));
  }
  return `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
}

/**
 * 颜色 → CSS 颜色串：rgb / theme / indexed 都解析（主题用 Office 默认调色板 +
 * tint）。indexed 64/65 是系统自动色，返回 null 由调用方用 token 兜底。
 */
export function colorToCss(
  color: XlsxColorLike | null | undefined,
): string | null {
  if (!color) return null;
  if (color.type === "rgb" && color.rgb) {
    const hex = color.rgb.padStart(8, "0");
    if (hex.length === 8) return tintedCss(hex.slice(2), color.tint);
  }
  if (color.type === "theme" && color.theme != null) {
    const hex = THEME_PALETTE[color.theme];
    if (hex) return tintedCss(hex, color.tint);
  }
  if (color.type === "indexed" && color.indexed != null) {
    const hex = INDEXED_PALETTE[color.indexed];
    if (hex) return tintedCss(hex, color.tint);
  }
  return null;
}
