import YAML from "yaml";
import { todayStamp } from "./extensions/templates";
import { PROP_FIELD_TYPE_IDS } from "./propFieldTypes";

/**
 * 文档 frontmatter 解析 / 序列化（doc-property-panel 功能一）。
 *
 * 识别规则与 `src/renderers/markdown.ts` 的 `FRONTMATTER_RE` 保持同一语义
 * （含 BOM 兼容），预览剥离与面板解析共用一种判定，避免「面板显示了但预览
 * 没剥掉」这类不一致。序列化输出必须能被同一正则再次识别。
 *
 * 实现用 `yaml` 的 Document（AST）而非 parse/stringify：Document 在未改动的
 * 键上保留原始文本（缩进、引号、注释、锚点），因此「自由键原文保留」与
 * 「往返一致」是结构保证，而不是重新拼字符串。
 */

export const FRONTMATTER_RE =
  /^\uFEFF?[ \t]*---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

/**
 * 字段类型（P-3 十三类 + 列表 + 未识别）。
 *
 * YAML 不存类型：`text/number/date/datetime/boolean/array` 由值推断，
 * `select/multiselect/tags/checkbox/url/file/phone/email` 只能由用户判定
 * （typeOverrides / 别称映射 / 模板 / 路径级覆盖，不落盘 YAML），
 * `unknown` = 未命中别称且值无法推断（P-8「?」）。
 *
 * 类型清单唯一来源是 `src/lib/propFieldTypes.ts` 的 `PROP_FIELD_TYPES`；
 * 本类型联合与之同步（编译期由注册表消费方保证）。
 */
export type FrontmatterType =
  | "text"
  | "number"
  | "date"
  | "datetime"
  | "tags"
  | "select"
  | "multiselect"
  | "checkbox"
  | "boolean"
  | "url"
  | "file"
  | "phone"
  | "email"
  | "array"
  | "unknown";

export interface FrontmatterField {
  /** YAML 键名，原样保留（不改写、不翻译）。 */
  key: string;
  type: FrontmatterType;
  /** 解析后的原始值（写回用；显示请用 display）。 */
  value: unknown;
  /** 显示层格式化后的文本（千分位 / 顿号 / 日期时间空格等）。 */
  display: string;
}

export interface ParsedFrontmatter {
  present: boolean;
  /** 整块原文（含首尾 `---` 行），未命中时为空串。 */
  block: string;
  /** 块在文档中的起始下标。 */
  start: number;
  /** 块在文档中的结束下标（不含后续正文）。 */
  end: number;
  /** 首行（含 BOM 与 `---`），用于写回时原样重建。 */
  openLine: string;
  /** 末行（`---`，可带尾随空格）。 */
  closeLine: string;
  /** 块尾随的换行（`""` 或 `"\n"`）。 */
  trailing: string;
  /** 首尾 `---` 之间的 YAML 正文（保留尾部换行）。 */
  inner: string;
  /** 整块是否能被 YAML 完整解析；false 时字段来自逐条兜底扫描。 */
  yamlValid: boolean;
  /** 键序数组即唯一顺序真相（面板行序、写回顺序都以此为准）。 */
  fields: FrontmatterField[];
}

export interface FrontmatterWriteResult {
  /** 替换后的完整文档。 */
  text: string;
  /** CM6 `changes` 的替换起点。 */
  from: number;
  /** CM6 `changes` 的替换终点。 */
  to: number;
  /** 新的整块文本（`from === to` 时即插入内容）。 */
  block: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;

const URL_RE = /^https?:\/\/\S+$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[0-9+\-() ]{3,32}$/;

/**
 * 标签色板（design-system §6「标签色板」唯一数值来源，10 色）。
 *
 * `light` / `dark` 各为 [底, 字, 描边]；暖主题沿用 light。数组下标即色板索引，
 * `tagColor` 的返回值直接索引本表——顺序不可调整。
 */
export interface TagPaletteEntry {
  name: string;
  light: [string, string, string];
  dark: [string, string, string];
}

export const TAG_PALETTE: readonly TagPaletteEntry[] = [
  {
    name: "靛蓝",
    light: ["#eef0ff", "#4338ca", "#c7cbff"],
    dark: ["#262a52", "#aeb4ff", "#3c4278"],
  },
  {
    name: "青碧",
    light: ["#e6f7f4", "#0f766e", "#b8e6de"],
    dark: ["#173b37", "#7ee0d0", "#256055"],
  },
  {
    name: "琥珀",
    light: ["#fdf2e2", "#b45309", "#f2d9a8"],
    dark: ["#3d2e18", "#f0c074", "#5c4526"],
  },
  {
    name: "玫红",
    light: ["#fdeaf2", "#be185d", "#f5c6dc"],
    dark: ["#3d1d2c", "#f2a4c8", "#5c2c44"],
  },
  {
    name: "竹绿",
    light: ["#e9f7ed", "#15803d", "#bfe6c9"],
    dark: ["#183625", "#86d99c", "#26543a"],
  },
  {
    name: "天青",
    light: ["#e6f4fc", "#0369a1", "#b9dff2"],
    dark: ["#142f40", "#7fcbed", "#204c66"],
  },
  {
    name: "紫罗兰",
    light: ["#f2ecfd", "#6d28d9", "#dcccf7"],
    dark: ["#2e2050", "#c3a6fa", "#463473"],
  },
  {
    name: "赭石",
    light: ["#fceee6", "#9a3412", "#f3cdb6"],
    dark: ["#3a2118", "#f0a884", "#5a3324"],
  },
  {
    name: "石板",
    light: ["#eef1f5", "#334155", "#ccd4de"],
    dark: ["#232a35", "#b3bfcf", "#38434f"],
  },
  {
    name: "藤黄",
    light: ["#fbf5df", "#854d0e", "#ecdfa8"],
    dark: ["#383114", "#e0c96a", "#564b20"],
  },
];

/**
 * 标签名 → 色板索引（0..9）。FNV-1a（与定稿原型 `fnv1a` 同实现），
 * 按名哈希、不按位置：同名同色，增删其他标签不改变既有标签的色值。
 */
export function tagColor(name: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % TAG_PALETTE.length;
}

/** 自动托管的创建 / 修改日期键：只读、键名锁定（P-6）。 */
export function isManagedDateKey(key: string): boolean {
  return key === "created" || key === "updated";
}

/**
 * 托管日期展示值：只取 `YYYY-MM-DD` 部分（`updated` 含时间也截断）；
 * 空值 / 非日期字面量返回 null，供 UI 缺失时不渲染空壳。
 */
export function managedDateDisplay(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
  return m ? m[1] : null;
}

/**
 * 结构写回前把托管日期并回可编辑列表（#1245）。
 *
 * `editable` 的顺序即用户排好的行序，必须原样保留；本函数只补回其中缺失的
 * 托管日期字段，位置取其在原文中后续仍存在的第一个键之前（没有则追加），
 * 因此既不会把拖拽 / 中位插入后的顺序还原，也不会丢键或重复。
 */
export function mergeManagedDates(
  editable: readonly FrontmatterField[],
  parsedFields: readonly FrontmatterField[],
  allFields: readonly FrontmatterField[],
): FrontmatterField[] {
  const out = [...editable];
  const present = new Set(out.map((f) => f.key));
  const byKey = new Map(allFields.map((f) => [f.key, f]));
  for (let i = 0; i < parsedFields.length; i++) {
    const orig = parsedFields[i];
    if (!isManagedDateKey(orig.key) || present.has(orig.key)) continue;
    const field = byKey.get(orig.key) ?? orig;
    let at = -1;
    for (let j = i + 1; j < parsedFields.length; j++) {
      const idx = out.findIndex((f) => f.key === parsedFields[j].key);
      if (idx >= 0) {
        at = idx;
        break;
      }
    }
    if (at < 0) out.push(field);
    else out.splice(at, 0, field);
    present.add(orig.key);
  }
  return out;
}

/**
 * 新建文档默认 frontmatter（P-7）：创建 / 修改日期；不自动写 title。
 *
 * 块后留一个空行：属性块（frontmatter 的 replace 型块 widget）与正文首行
 * 必须是两个独立块，正文从下一行开始，不紧贴属性块（用户反馈 2026-12-13）。
 */
export function newDocFrontmatter(now: Date = new Date()): string {
  const stamp = todayStamp(now);
  return `---\ncreated: ${stamp}\nupdated: ${stamp}\n---\n\n`;
}

/**
 * 别称表（P-6，应用级预设）：规范键 → 中文 / 英文别称。
 * 仅用于类型识别，不改写显示名、不重命名 YAML 键。
 */
export const ALIAS: Readonly<Record<string, readonly string[]>> = {
  title: ["标题"],
  tags: ["标签"],
  category: ["分类"],
  author: ["作者"],
  status: ["状态"],
  date: ["日期"],
  createdate: ["创建日期"],
  updatedate: ["更新日期"],
  type: ["类型"],
  sourcekind: ["source_kind", "来源类型"],
  capturedvia: ["captured_via", "捕获方式"],
  ingestedvia: ["ingested_via", "入库方式"],
  capturedat: ["captured_at", "捕获时间"],
  ingestedat: ["ingested_at", "入库时间"],
  readdate: ["read_date", "阅读日期"],
  rating: ["评分"],
  booktitle: ["book_title", "书名"],
};

/** 别称规范键 → 类型（与 ALIAS 的键一一对应）。 */
export const CANON_TYPE: Readonly<Record<string, FrontmatterType>> = {
  title: "text",
  tags: "array",
  category: "select",
  author: "text",
  status: "select",
  date: "date",
  createdate: "date",
  updatedate: "date",
  type: "select",
  sourcekind: "select",
  capturedvia: "text",
  ingestedvia: "text",
  capturedat: "datetime",
  ingestedat: "datetime",
  readdate: "date",
  rating: "number",
  booktitle: "text",
};

/**
 * 别称映射可赋的类型（注册表 14 项，不含 unknown 收编态）。
 * 从 `PROP_FIELD_TYPES` 派生，不留第二份清单。
 */
export const PROP_ALIAS_TYPES: readonly FrontmatterType[] = PROP_FIELD_TYPE_IDS;

/**
 * 内置别称映射（P-6，由 ALIAS/CANON_TYPE 派生）：规范键 + 各别称 → 类型。
 * 键统一小写，供大小写不敏感查找；应用配置未命中时回落此表。
 */
export const BUILTIN_ALIAS_MAP: Readonly<Record<string, FrontmatterType>> =
  (() => {
    const map: Record<string, FrontmatterType> = {};
    for (const canon of Object.keys(ALIAS)) {
      const type = CANON_TYPE[canon];
      if (!type) continue;
      map[canon.toLowerCase()] = type;
      for (const alias of ALIAS[canon]) map[alias.toLowerCase()] = type;
    }
    return map;
  })();

/** 归一化应用配置别称映射：键 trim、丢弃非法键名与未知类型并告警。 */
export function normalizePropAliasMap(
  raw: Record<string, string> | null | undefined,
): { config: Record<string, FrontmatterType>; warnings: string[] } {
  const warnings: string[] = [];
  const out: Record<string, FrontmatterType> = {};
  if (!raw || typeof raw !== "object") return { config: out, warnings };
  for (const [rawKey, rawType] of Object.entries(raw)) {
    const key = rawKey.trim();
    if (!key) {
      warnings.push("忽略空键名的别称映射");
      continue;
    }
    if (/[:#\r\n]/.test(key)) {
      warnings.push(`忽略非法键名「${key}」的别称映射`);
      continue;
    }
    if (!PROP_ALIAS_TYPES.includes(rawType as FrontmatterType)) {
      warnings.push(`别称映射「${key}」未知类型 ${rawType}，已忽略`);
      continue;
    }
    out[key] = rawType as FrontmatterType;
  }
  return { config: out, warnings };
}

/**
 * 命中别称表则返回对应类型，未命中返回 null（P-6：只赋类型，不改名）。
 * 先查应用配置 `aliasMap`（大小写不敏感、trim 后比对），未命中回落内置表。
 */
export function resolveAlias(
  key: string,
  aliasMap?: Record<string, FrontmatterType> | null,
): FrontmatterType | null {
  const k = key.trim().toLowerCase();
  if (aliasMap) {
    for (const [name, type] of Object.entries(aliasMap)) {
      if (name.trim().toLowerCase() !== k) continue;
      return type === "checkbox" ? "boolean" : type;
    }
  }
  const builtin = BUILTIN_ALIAS_MAP[k] ?? null;
  return builtin === "checkbox" ? "boolean" : builtin;
}

/**
 * 定位标题字段（P-8 收编 / #1232）：规范键 `title` 优先，其次内置别称
 * （`ALIAS.title`，如「标题」）或用户在 `propAliasMap` 里登记为标题类型的别称。
 *
 * 不用 `resolveAlias(key) === CANON_TYPE.title` 直接判定：该函数返回「类型」，
 * `title` 与 `author` 同为 `text`，会把普通文本字段误认为标题。
 */
export function findTitleField(
  fields: readonly FrontmatterField[],
  aliasMap?: Record<string, FrontmatterType> | null,
): FrontmatterField | undefined {
  const bare = fields.find((f) => f.key === "title");
  if (bare) return bare;
  const aliases = new Set<string>(ALIAS.title);
  if (aliasMap) {
    for (const [key, type] of Object.entries(aliasMap)) {
      if (type === CANON_TYPE.title) aliases.add(key.trim());
    }
  }
  return fields.find((f) => aliases.has(f.key));
}

/**
 * 值 → 类型推断。字符串依次判日期 / 日期时间 / 网址 / 邮箱 / 电话，
 * 都不命中才回退 `text`（纯字符串即文本）；`unknown` 仅保留给非字符串且
 * 不可推断的值（如对象）。
 *
 * 联系类推断只认「形状明确」的值，避免把普通文本误判：
 * - url：`http(s)://` 开头（与 `validateFieldValue` 的 url 校验同一正则）；
 * - email：`local@domain.tld` 形状；
 * - phone：仅数字 / `+` `-` `(` `)` 空格，且必须含 `+` 或分隔符——纯数字串
 *   是普通文本（如编号 / 年份），不推断为电话。
 */
export function inferFrontmatterType(value: unknown): FrontmatterType {
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  if (Array.isArray(value)) return "array";
  if (typeof value === "string") {
    if (DATE_RE.test(value)) return "date";
    if (DATETIME_RE.test(value)) return "datetime";
    if (URL_RE.test(value)) return "url";
    if (EMAIL_RE.test(value)) return "email";
    if (PHONE_RE.test(value) && /[+()\-]/.test(value)) return "phone";
    return "text";
  }
  return "unknown";
}

/**
 * 列表值归一：数组逐项转字符串；空值返回空数组；标量按单元素列表。
 * 用于「键声明为列表、实际值是字符串」的容错（#1256：tags: "#"）。
 */
export function toListValue(value: unknown): string[] {
  if (value === null || value === undefined || value === "") return [];
  if (Array.isArray(value)) return value.map((v) => String(v));
  return [String(value)];
}

const LINK_TEXT_RE = /^\[\[([^\[\]]+)\]\]$/;

/**
 * 列表链接显示文本（#2336）：整项恰为 `[[文档名]]` 时去掉方括号返回文档名，
 * 其余文本原样返回。只影响显示（预览 / 胶囊），不参与存储与写回。
 */
export function formatLinkText(item: string): string {
  const m = LINK_TEXT_RE.exec(item);
  return m ? m[1] : item;
}

/** 显示层格式化；空值返回空串（由 UI 决定占位符）。 */
export function formatFrontmatterValue(
  value: unknown,
  type: FrontmatterType,
): string {
  if (value === null || value === undefined || value === "") return "";
  switch (type) {
    case "number": {
      const n = Number(value);
      return Number.isFinite(n) ? n.toLocaleString("en-US") : String(value);
    }
    case "boolean":
      return value ? "开" : "关";
    case "checkbox":
      return value ? "☑" : "☐";
    case "array":
      // 列表项若整体是 `[[文档名]]`，显示层去掉方括号（#2336）；值本身不变。
      return toListValue(value).map(formatLinkText).join("、");
    case "tags":
    case "file":
      return toListValue(value).join("、");
    case "datetime": {
      const raw = String(value).trim();
      const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(
        raw,
      );
      if (!m) return raw;
      const sec = m[4] && m[4] !== "00" ? `:${m[4]}` : "";
      return `${m[1]} ${m[2]}:${m[3]}${sec}`;
    }
    default:
      return String(value);
  }
}

const DATETIME_RE_INPUT =
  /^(\d{4})[-/](\d{2})[-/](\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/;

/** 公历日期合法性（拒绝 2026-02-30 这类溢出）。 */
function isValidDateParts(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export type FieldValidation =
  { ok: true; value: unknown } | { ok: false; reason: string };

/**
 * 值编辑器的类型校验（P-3）。
 *
 * - number：数值字面量（有限数；空串 / `abc` / `Infinity` 拒绝）；
 * - boolean / checkbox：仅 `true` / `false`（大小写不敏感）；
 * - date：`YYYY-MM-DD`（`YYYY/MM/DD` 容错归一化）且为真实公历日期；空串合法；
 * - datetime：`YYYY-MM-DDTHH:mm`（`/` 与空格、可选秒容错，归一化为 `T`）；空串合法；
 * - tags / file：逗号 / 顿号 / 全角逗号 / 换行分割，去空去重，回写字符串数组；
 * - url：空串合法，否则须为 `http(s)://` 开头的 URL；
 * - email：空串合法，否则须匹配 email 正则；
 * - phone：空串合法，否则仅数字 / 空格 / `+` `-` `(` `)` 且 3–32 字符；
 * - array：逗号 / 顿号 / 全角逗号分割，去空项，回写字符串数组；
 * - text：任意原文（下拉白名单在 1.5 有选项配置前按 text 处理）。
 *
 * 返回 `ok:false` 时 `reason` 为中文提示，供值编辑器还原原值并短暂展示。
 */
export function validateFieldValue(
  type: FrontmatterType,
  raw: string,
): FieldValidation {
  const text = raw.trim();
  switch (type) {
    case "number": {
      if (text === "") return { ok: false, reason: "数字格式不正确" };
      const n = Number(text);
      if (!Number.isFinite(n)) return { ok: false, reason: "数字格式不正确" };
      return { ok: true, value: n };
    }
    case "boolean":
    case "checkbox": {
      const lower = text.toLowerCase();
      if (lower === "true") return { ok: true, value: true };
      if (lower === "false") return { ok: true, value: false };
      return { ok: false, reason: "布尔值只能是 true 或 false" };
    }
    case "date": {
      // 空输入是合法空值：写回 `""`，不补今天、不渲染占位横线（D5）。
      if (text === "") return { ok: true, value: "" };
      // 接受 `YYYY-MM-DD` 与粘贴容错的 `YYYY/MM/DD`，统一归一化为 `-`。
      const m = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(text);
      if (!m || !isValidDateParts(+m[1], +m[2], +m[3])) {
        return { ok: false, reason: "日期格式应为 YYYY-MM-DD" };
      }
      return { ok: true, value: `${m[1]}-${m[2]}-${m[3]}` };
    }
    case "datetime": {
      if (text === "") return { ok: true, value: "" };
      // 日期部分接受 `-` / `/`；分隔符接受 `T` 或空格；秒可选。
      const m = DATETIME_RE_INPUT.exec(text);
      if (
        !m ||
        !isValidDateParts(+m[1], +m[2], +m[3]) ||
        (m[4] !== undefined && (+m[4] > 23 || +m[5] > 59)) ||
        (m[6] !== undefined && +m[6] > 59)
      ) {
        return { ok: false, reason: "日期时间格式不正确" };
      }
      const hour = m[4] ?? "00";
      const minute = m[5] ?? "00";
      const second = m[6] && m[6] !== "00" ? `:${m[6]}` : "";
      return {
        ok: true,
        value: `${m[1]}-${m[2]}-${m[3]}T${hour}:${minute}${second}`,
      };
    }
    case "array": {
      const items = text
        .split(/[,、，]/)
        .map((s) => s.trim())
        .filter((s) => s !== "");
      return { ok: true, value: items };
    }
    case "tags":
    case "file": {
      const items = dedupeValues(text.split(/[\n、,，]/));
      return { ok: true, value: items };
    }
    case "url": {
      if (text === "") return { ok: true, value: "" };
      if (!URL_RE.test(text)) return { ok: false, reason: "网址须以 http:// 或 https:// 开头" };
      return { ok: true, value: text };
    }
    case "email": {
      if (text === "") return { ok: true, value: "" };
      if (!EMAIL_RE.test(text)) return { ok: false, reason: "电子邮件格式不正确" };
      return { ok: true, value: text };
    }
    case "phone": {
      if (text === "") return { ok: true, value: "" };
      if (!PHONE_RE.test(text)) {
        return { ok: false, reason: "电话格式不正确（3–32 位数字或 + - ( ) 空格）" };
      }
      return { ok: true, value: text };
    }
    case "text":
    default:
      return { ok: true, value: raw };
  }
}

/** 保序去重（trim、去空项）：列表值与标签的粘贴去重共用。 */
export function dedupeValues(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const value = raw.trim();
    if (value === "" || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/** 列表链接去重（`[[文档名]]` 按整体字符串比较）。 */
export const dedupeLinks = dedupeValues;

/** 标签去重。 */
export const dedupeTags = dedupeValues;

const LINK_RE = /\[\[([^\[\]]+)\]\]/g;

/**
 * 粘贴文本 → 列表项：先抽出 `[[文档名]]` 链接，再把剩余文本按顿号 / 逗号 /
 * 换行分割。链接保持 `[[..]]` 原样，供列表值直接追加。
 */
export function parseLinkListText(text: string): string[] {
  const links = text.match(LINK_RE) ?? [];
  const rest = text.replace(LINK_RE, " ");
  const parts = rest
    .split(/[,、，\r\n]+/)
    .map((s) => s.trim())
    .filter((s) => s !== "");
  return [...links, ...parts];
}

/** 粘贴文本 → 标签：按顿号 / 逗号 / 换行分割。 */
export function parseTagListText(text: string): string[] {
  return text
    .split(/[,、，\r\n]+/)
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

/**
 * 类型切换时的值转换（P-3 / P-8）：把已解析的 JS 值转成目标类型。
 * 数组先还原为顿号文本再按目标类型校验；转换失败返回 `ok:false`，
 * 调用方保留原文并提示，不写回。
 */
export function coerceFrontmatterValue(
  type: FrontmatterType,
  value: unknown,
): FieldValidation {
  let raw: string;
  if (value === null || value === undefined) raw = "";
  else if (Array.isArray(value)) raw = value.map((v) => String(v)).join("、");
  else raw = String(value);
  if (type === "array" && Array.isArray(value)) return { ok: true, value };
  if (type === "multiselect" && Array.isArray(value)) return { ok: true, value };
  if (type === "tags" && Array.isArray(value)) return { ok: true, value };
  if (type === "file" && Array.isArray(value)) return { ok: true, value };
  return validateFieldValue(type, raw);
}

/**
 * 单字段写回（P-9）：只改目标键的值，键序与其余字段原样传入，
 * 自由键与注释由 `writeFrontmatter` 的 Document AST 保证不丢。
 */
export function setFrontmatterField(
  doc: string,
  key: string,
  value: unknown,
): FrontmatterWriteResult {
  const parsed = parseFrontmatter(doc);
  const fields = parsed.fields.map((f) =>
    f.key === key ? { ...f, value } : f,
  );
  return writeFrontmatter(doc, fields);
}

function toFields(
  data: unknown,
  aliasMap?: Record<string, FrontmatterType> | null,
): FrontmatterField[] {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return [];
  }
  const fields: FrontmatterField[] = [];
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    const alias = resolveAlias(key, aliasMap);
    const empty = value === null || value === undefined || value === "";
    const type = alias ?? (empty ? "text" : inferFrontmatterType(value));
    fields.push({
      key,
      type,
      value,
      display: formatFrontmatterValue(value, type),
    });
  }
  return fields;
}

interface LooseEntry {
  key: string;
  start: number;
  lines: string[];
}

/** 逐行扫描顶层键（行首非空白、非 `#`、含冒号），保持源文件顺序。 */
function scanTopLevelEntries(inner: string): LooseEntry[] {
  const lines = inner.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const out: LooseEntry[] = [];
  let cur: LooseEntry | null = null;
  for (let i = 0; i < lines.length; i++) {
    const bare = lines[i].replace(/\r?\n$/, "");
    const m = /^([^\s#-][^:]*):(.*)$/.exec(bare);
    if (m) {
      cur = { key: m[1].trim(), start: i, lines: [lines[i]] };
      out.push(cur);
    } else if (cur) {
      cur.lines.push(lines[i]);
    }
  }
  return out;
}

/** 单条顶层键求值：整组 YAML 解析优先，失败则把冒号后原文按文本保留。 */
function parseLooseEntry(entry: LooseEntry): {
  value: unknown;
  parsed: boolean;
} {
  const text = entry.lines.join("");
  const raw0 = text.slice(text.indexOf(":") + 1).trim();
  // Templater / 占位语法（`{{...}}`）不当 YAML 解，避免被当成映射键。
  if (raw0.includes("{{")) {
    return {
      value: raw0.replace(/^(['"])([\s\S]*)\1$/, "$2"),
      parsed: false,
    };
  }
  try {
    const parsed = YAML.parse(text);
    if (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      entry.key in (parsed as Record<string, unknown>)
    ) {
      return {
        value: (parsed as Record<string, unknown>)[entry.key],
        parsed: true,
      };
    }
  } catch {
    // 落到原文保留
  }
  const raw = raw0;
  return {
    value: raw === "" ? null : raw.replace(/^(['"])([\s\S]*)\1$/, "$2"),
    parsed: false,
  };
}

function parseLooseEntryValue(entry: LooseEntry): unknown {
  return parseLooseEntry(entry).value;
}

/**
 * 整块 YAML 失败时的兜底字段解析：单条失败不影响其他键（#1258）。
 */
export function parseLooseFields(
  inner: string,
  aliasMap?: Record<string, FrontmatterType> | null,
): FrontmatterField[] {
  const fields: FrontmatterField[] = [];
  for (const entry of scanTopLevelEntries(inner)) {
    const { value, parsed } = parseLooseEntry(entry);
    const alias = resolveAlias(entry.key, aliasMap);
    const empty = value === null || value === undefined || value === "";
    const type = parsed
      ? (alias ?? (empty ? "text" : inferFrontmatterType(value)))
      : "text";
    fields.push({
      key: entry.key,
      type,
      value,
      display: formatFrontmatterValue(value, type),
    });
  }
  return fields;
}

/** 行级写回：只替换目标键的连续行块，其余字节原样保留（#1258）。 */
/** 取条目文本末尾连续的空行 / 注释行（值续行之外的人工痕迹）。 */
function trailingTrivia(text: string): string {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  let i = lines.length;
  while (i > 1 && /^[ \t]*(#.*)?\r?\n?$/.test(lines[i - 1])) i--;
  return lines.slice(i).join("");
}

function writeLooseFrontmatter(
  doc: string,
  parsed: ParsedFrontmatter,
  fields: FrontmatterField[],
): FrontmatterWriteResult {
  const lines = parsed.inner.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const entries = scanTopLevelEntries(parsed.inner);
  const firstStart = entries.length > 0 ? entries[0].start : lines.length;
  const preamble = lines.slice(0, firstStart).join("");
  const byKey = new Map<string, { text: string; value: unknown }>();
  for (const entry of entries) {
    if (byKey.has(entry.key)) continue;
    byKey.set(entry.key, {
      text: entry.lines.join(""),
      value: parseLooseEntryValue(entry),
    });
  }
  let inner = preamble;
  for (const field of fields) {
    const original = byKey.get(field.key);
    if (original && sameValue(original.value, field.value)) {
      inner += original.text;
    } else {
      // 替换值行，但保留该键后方挂着的空行 / 注释行（不被静默删除）。
      inner += YAML.stringify({ [field.key]: field.value });
      if (original) inner += trailingTrivia(original.text);
    }
  }
  // 原块尾部的空行（闭合 --- 之前）随最后一个键一起保留。
  if (/\n[ \t]*\n$/.test(parsed.inner) && !/\n[ \t]*\n$/.test(inner)) {
    inner += "\n";
  }
  const block =
    normalizeOpenLine(parsed.openLine) +
    "\n" +
    inner +
    parsed.closeLine +
    parsed.trailing;
  return {
    text: doc.slice(0, parsed.start) + block + doc.slice(parsed.end),
    from: parsed.start,
    to: parsed.end,
    block,
  };
}

export function parseFrontmatter(
  doc: string,
  aliasMap?: Record<string, FrontmatterType> | null,
): ParsedFrontmatter {
  const empty: ParsedFrontmatter = {
    present: false,
    block: "",
    start: 0,
    end: 0,
    openLine: "",
    closeLine: "",
    trailing: "",
    inner: "",
    yamlValid: false,
    fields: [],
  };
  const match = FRONTMATTER_RE.exec(doc);
  if (!match) return empty;

  const block = match[0];
  const start = match.index;
  const end = start + block.length;
  const nl = block.indexOf("\n");
  if (nl === -1) return empty;

  const openLine = block.slice(0, nl);
  const closeIdx = block.lastIndexOf("\n---");
  if (closeIdx === -1) return empty;

  const inner = block.slice(nl + 1, closeIdx + 1);
  const tail = block.slice(closeIdx + 1);
  const trailing = tail.endsWith("\n") ? "\n" : "";
  const closeLine = trailing ? tail.slice(0, -1) : tail;

  let data: unknown = null;
  let yamlValid = true;
  if (inner.trim()) {
    try {
      data = YAML.parse(inner);
    } catch {
      data = null;
    }
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      yamlValid = false;
    }
  }

  return {
    present: true,
    block,
    start,
    end,
    openLine,
    closeLine,
    trailing,
    inner,
    yamlValid,
    fields: yamlValid
      ? toFields(data, aliasMap)
      : parseLooseFields(inner, aliasMap),
  };
}

/**
 * frontmatter 结束偏移（闭合 `---` 行及其尾随换行之后）；无 frontmatter 返回 0。
 *
 * 行内格式动作（粗体/斜体/下划线/颜色）派发前用它把作用区间夹到正文，
 * 避免 `<u>`/`<span>` 写进 frontmatter 与选区之外（#2358）。
 */
export function frontmatterEndOf(text: string): number {
  return parseFrontmatter(text).end;
}

/**
 * 写回时把 opening fence 归位到第 0 列：容忍历史文件前导空格/Tab，
 * 首次编辑即修复（#1277）。BOM 保留。
 */
function normalizeOpenLine(openLine: string): string {
  return openLine.replace(/^(\uFEFF?)[ \t]+/, "$1");
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * 整块序列化写回。传入完整字段列表（含未改动字段）：
 * - 无改动时原样返回（`from`/`to` 为原块范围，`block` 为原块）；
 * - 有改动时用 Document 只改目标键，未预置自由键与注释保持原文；
 * - 无 frontmatter 时在文档首部新建 `--- ... ---` 块。
 */
export function writeFrontmatter(
  doc: string,
  fields: FrontmatterField[],
): FrontmatterWriteResult {
  const parsed = parseFrontmatter(doc);

  if (!parsed.present) {
    const body =
      fields.length > 0
        ? YAML.stringify(
            Object.fromEntries(fields.map((f) => [f.key, f.value])),
          )
        : "";
    const block = `---\n${body}---\n`;
    const bom = doc.startsWith("\uFEFF") ? "\uFEFF" : "";
    const text = bom + block + doc.slice(bom.length);
    return { text, from: bom.length, to: bom.length, block };
  }

  const unchanged =
    parsed.fields.length === fields.length &&
    parsed.fields.every(
      (f, i) => f.key === fields[i].key && sameValue(f.value, fields[i].value),
    );
  if (unchanged) {
    return {
      text: doc,
      from: parsed.start,
      to: parsed.end,
      block: parsed.block,
    };
  }

  if (!parsed.yamlValid) return writeLooseFrontmatter(doc, parsed, fields);

  // 畸形 YAML 不阻断写回：解析失败时退化为整块重建。
  let nextInner: string;
  try {
    const ast = YAML.parseDocument(parsed.inner);
    const keep = new Set(fields.map((f) => f.key));
    for (const key of Object.keys(ast.toJS() ?? {})) {
      if (!keep.has(key)) ast.delete(key);
    }
    for (const f of fields) ast.set(f.key, f.value);
    nextInner = ast.toString();
  } catch {
    nextInner = YAML.stringify(
      Object.fromEntries(fields.map((f) => [f.key, f.value])),
    );
  }

  const block =
    normalizeOpenLine(parsed.openLine) +
    "\n" +
    nextInner +
    parsed.closeLine +
    parsed.trailing;
  const text = doc.slice(0, parsed.start) + block + doc.slice(parsed.end);
  return { text, from: parsed.start, to: parsed.end, block };
}

/**
 * 按给定字段顺序写回（结构变更专用：排序 / 删除 / 粘贴 / 上下移）。
 *
 * 与 `writeFrontmatter` 的差异只在 AST 改写方式：本函数复用原有 Pair 节点
 * 重排 `map.items`，因此自由键原文、注释与锚点随节点一起移动、不丢；新键
 * 用 `new Pair` 插到指定位置。无 frontmatter 时退化为新建块（同 writeFrontmatter）。
 */
export function writeFrontmatterOrdered(
  doc: string,
  fields: FrontmatterField[],
): FrontmatterWriteResult {
  const parsed = parseFrontmatter(doc);

  if (!parsed.present) {
    const body =
      fields.length > 0
        ? YAML.stringify(
            Object.fromEntries(fields.map((f) => [f.key, f.value])),
          )
        : "";
    const block = `---\n${body}---\n`;
    const bom = doc.startsWith("\uFEFF") ? "\uFEFF" : "";
    const text = bom + block + doc.slice(bom.length);
    return { text, from: bom.length, to: bom.length, block };
  }

  const unchanged =
    parsed.fields.length === fields.length &&
    parsed.fields.every(
      (f, i) => f.key === fields[i].key && sameValue(f.value, fields[i].value),
    );
  if (unchanged) {
    return {
      text: doc,
      from: parsed.start,
      to: parsed.end,
      block: parsed.block,
    };
  }

  if (!parsed.yamlValid) return writeLooseFrontmatter(doc, parsed, fields);

  let nextInner: string;
  try {
    const ast = YAML.parseDocument(parsed.inner);
    const map = ast.contents as YAML.YAMLMap | null;
    if (!map || !Array.isArray(map.items)) throw new Error("not a map");
    const byKey = new Map<string, YAML.Pair>();
    for (const pair of map.items) {
      if (!pair || typeof pair !== "object" || !("key" in pair)) continue;
      const k = (pair as YAML.Pair).key as unknown;
      const kv =
        k && typeof k === "object" && "value" in k
          ? String((k as { value: unknown }).value)
          : String(k);
      if (!byKey.has(kv)) byKey.set(kv, pair as YAML.Pair);
    }
    const items: YAML.Pair[] = [];
    for (const f of fields) {
      const pair = byKey.get(f.key);
      if (pair) {
        pair.value = f.value;
        items.push(pair);
      } else {
        items.push(new YAML.Pair(f.key, f.value));
      }
    }
    map.items = items;
    nextInner = ast.toString();
  } catch {
    nextInner = YAML.stringify(
      Object.fromEntries(fields.map((f) => [f.key, f.value])),
    );
  }

  const block =
    normalizeOpenLine(parsed.openLine) +
    "\n" +
    nextInner +
    parsed.closeLine +
    parsed.trailing;
  const text = doc.slice(0, parsed.start) + block + doc.slice(parsed.end);
  return { text, from: parsed.start, to: parsed.end, block };
}

/** 行标识：字段在 `fields` 中的下标，或伪字段 `"tags"`（标签行）。 */
export type FrontmatterRowId = number | "tags";

/**
 * 整块移动：把 `indices`（升序去重）指定的字段作为整块移动到 `targetIndex`。
 * `targetIndex` 以**移除前**的间隙下标解释（0..fields.length）；落在被移除
 * 块之后时自动前移块长。返回新数组，块内相对顺序保持不变。
 */
export function moveFieldBlock(
  fields: readonly FrontmatterField[],
  indices: readonly number[],
  targetIndex: number,
): FrontmatterField[] {
  const idx = [
    ...new Set(
      indices.filter((i) => Number.isInteger(i) && i >= 0 && i < fields.length),
    ),
  ].sort((a, b) => a - b);
  if (idx.length === 0) return [...fields];

  const selected = new Set(idx);
  const block = idx.map((i) => fields[i]);
  const rest = fields.filter((_, i) => !selected.has(i));
  const removedBefore = idx.filter((i) => i < targetIndex).length;
  const to = Math.max(0, Math.min(rest.length, targetIndex - removedBefore));
  return [...rest.slice(0, to), ...block, ...rest.slice(to)];
}

/**
 * 键名去重：返回 `base`；若与 `existingKeys` 冲突则依次尝试 `base-2`、
 * `base-3`…（P-4 粘贴键名自动追加序号）。
 */
export function uniqueKey(
  base: string,
  existingKeys: Iterable<string>,
): string {
  const taken = new Set(existingKeys);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

/**
 * 列表内部键名去重：保留首个原键名，后续同名按 `base`、`base-2`… 顺延。
 */
export function dedupeKeys<T extends { key: string }>(
  fields: readonly T[],
): T[] {
  const taken = new Set<string>();
  return fields.map((f) => {
    const key = uniqueKey(f.key, taken);
    taken.add(key);
    return key === f.key ? f : { ...f, key };
  });
}

export type RenameFrontmatterResult =
  ({ ok: true } & FrontmatterWriteResult) | { ok: false; reason: string };

const RENAME_ILLEGAL_RE = /[:#\r\n]/;

/**
 * 字段改名（P-6）：改 YAML 键、保持键序位置与值，自由键 / 注释不丢。
 * 重名或非法键名返回 `ok:false` + 中文原因；同名提交视为无改动。
 */
export function renameFrontmatterField(
  doc: string,
  fromKey: string,
  toKey: string,
): RenameFrontmatterResult {
  const next = toKey.trim();
  if (next === "") return { ok: false, reason: "字段名不能为空" };
  if (RENAME_ILLEGAL_RE.test(next)) {
    return { ok: false, reason: "字段名不能包含 : 或 # 等字符" };
  }

  const parsed = parseFrontmatter(doc);
  if (!parsed.present) return { ok: false, reason: "文档没有 frontmatter" };

  const idx = parsed.fields.findIndex((f) => f.key === fromKey);
  if (idx === -1) return { ok: false, reason: "字段不存在" };
  if (next === fromKey) {
    return {
      ok: true,
      text: doc,
      from: parsed.start,
      to: parsed.end,
      block: parsed.block,
    };
  }
  if (parsed.fields.some((f, i) => i !== idx && f.key === next)) {
    return { ok: false, reason: `字段名「${next}」与已有键重名` };
  }

  let nextInner: string;
  try {
    const ast = YAML.parseDocument(parsed.inner);
    const map = ast.contents as YAML.YAMLMap | null;
    let renamed = false;
    if (map && Array.isArray(map.items)) {
      for (const pair of map.items) {
        const k = pair.key as unknown;
        const kv =
          k && typeof k === "object" && "value" in k
            ? String((k as { value: unknown }).value)
            : String(k);
        if (kv !== fromKey) continue;
        if (k && typeof k === "object" && "value" in k) {
          (k as { value: unknown }).value = next;
        } else {
          pair.key = next;
        }
        renamed = true;
        break;
      }
    }
    if (!renamed) throw new Error("key not found in AST");
    nextInner = ast.toString();
  } catch {
    const fields = parsed.fields.map((f) =>
      f.key === fromKey ? { ...f, key: next } : f,
    );
    return { ok: true, ...writeFrontmatter(doc, fields) };
  }

  const block =
    normalizeOpenLine(parsed.openLine) +
    "\n" +
    nextInner +
    parsed.closeLine +
    parsed.trailing;
  const text = doc.slice(0, parsed.start) + block + doc.slice(parsed.end);
  return { ok: true, text, from: parsed.start, to: parsed.end, block };
}
