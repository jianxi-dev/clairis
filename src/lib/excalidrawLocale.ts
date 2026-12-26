/**
 * Excalidraw 引擎界面语言（excalidraw-editor-2 1.9 / D10）。
 *
 * 官方 `<Excalidraw langCode>` 决定工具条 / 菜单 / Library 等界面文案；
 * 语言 chunk 由官方在运行时按 `langCode` 动态 import（`dist/prod/locales/<code>-*.js`），
 * 本地打包、零远程。后续多语言只需应用语言设置返回值变化，不改引擎调用。
 *
 * 读取口径：应用配置里的可选 `language` / `locale` 字段（当前 Rust config schema
 * 无此字段，故皆为可选读取，不新增持久化字段）。缺省 / 空串 / 非法值 → `zh-CN`。
 */

/** 缺省界面语言（中文）。 */
export const DEFAULT_EXCALIDRAW_LANG = "zh-CN";

/**
 * 官方 0.18.1 `languages` 支持的语言码（`dist/prod/index.js` 的 `xi` 列表）。
 * 与 `dist/prod/locales/` 产物一一对应；白名单外的值回落缺省，避免动态 import
 * 打到不存在的 chunk。
 */
export const SUPPORTED_EXCALIDRAW_LANGS: readonly string[] = [
  "en",
  "ar-SA",
  "bg-BG",
  "ca-ES",
  "cs-CZ",
  "de-DE",
  "el-GR",
  "es-ES",
  "eu-ES",
  "fa-IR",
  "fi-FI",
  "fr-FR",
  "gl-ES",
  "he-IL",
  "hi-IN",
  "hu-HU",
  "id-ID",
  "it-IT",
  "ja-JP",
  "kab-KAB",
  "kk-KZ",
  "ko-KR",
  "ku-TR",
  "lt-LT",
  "lv-LV",
  "mr-IN",
  "my-MM",
  "nb-NO",
  "nl-NL",
  "nn-NO",
  "oc-FR",
  "pa-IN",
  "pl-PL",
  "pt-BR",
  "pt-PT",
  "ro-RO",
  "ru-RU",
  "sk-SK",
  "sl-SI",
  "sv-SE",
  "ta-IN",
  "th-TH",
  "tr-TR",
  "uk-UA",
  "vi-VN",
  "zh-CN",
  "zh-TW",
];

const SUPPORTED = new Set(SUPPORTED_EXCALIDRAW_LANGS);

/** 应用配置里可选的语言字段（无 schema 约束，读取即用的预留入口）。 */
export interface ExcalidrawLanguageConfig {
  language?: string | null;
  locale?: string | null;
}

/** 归一化为官方语言码：去空白、首字母大写其余小写（`zh-cn` → `zh-CN` 不在此列，见下）。 */
function normalizeLangCode(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  // 官方码形如 `zh-CN` / `en` / `pt-BR`：语言段全小写，地区段全大写。
  const [lang, ...rest] = trimmed.split("-");
  if (rest.length === 0) return lang.toLowerCase();
  return `${lang.toLowerCase()}-${rest.join("-").toUpperCase()}`;
}

/**
 * 读取应用语言设置，返回官方 Excalidraw 语言码。
 *
 * - 无字段 / 空串 / 非法（不在官方白名单）→ `zh-CN`；
 * - `language` 优先于 `locale`；
 * - 大小写 / 多余空白归一化后匹配白名单。
 */
export function preferredExcalidrawLang(
  config?: Record<string, unknown> | null,
): string {
  const pick = (value: unknown): string =>
    typeof value === "string" && value.trim() !== "" ? value : "";
  const raw = pick(config?.language) || pick(config?.locale);
  if (raw === "") return DEFAULT_EXCALIDRAW_LANG;
  const code = normalizeLangCode(raw);
  if (code === "" || !SUPPORTED.has(code)) return DEFAULT_EXCALIDRAW_LANG;
  return code;
}
