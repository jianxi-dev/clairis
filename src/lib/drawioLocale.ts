/**
 * drawio 编辑态界面语言（drawio-editing-feedback 1.1 / 对账 #1）。
 *
 * 官方语言包按 `mxLanguage` 选择：`resources/dia_zh.js`（中文）/ `resources/dia.js`
 * （英文）；两者均为 `<script>` 内联，避免 sandbox opaque origin 的 XHR 被 CORS 拦。
 *
 * 读取口径与 excalidraw 一致：应用配置里可选的 `language` / `locale` 字段；
 * 缺省 / 空串 / 非法值 → `zh`（默认中文）。
 */

export type DrawioLang = "zh" | "en";

/** 缺省界面语言（中文）。 */
export const DEFAULT_DRAWIO_LANG: DrawioLang = "zh";

export interface DrawioLanguageConfig {
  language?: string | null;
  locale?: string | null;
}

/**
 * 读取应用语言设置，返回 drawio 语言码（`zh` / `en`）。
 *
 * - 无字段 / 空串 / 非法值 → `zh`。
 * - `language` 优先于 `locale`。
 * - `zh*` → `zh`；`en` / `en-*` → `en`；其它值回落 `zh`。
 */
export function preferredDrawioLang(
  config?: DrawioLanguageConfig | Record<string, unknown> | null,
): DrawioLang {
  const pick = (value: unknown): string =>
    typeof value === "string" ? value.trim().toLowerCase() : "";
  const raw =
    pick(config?.language) || pick((config as Record<string, unknown>)?.locale);
  if (raw === "") return DEFAULT_DRAWIO_LANG;
  if (raw === "en" || raw.startsWith("en-") || raw.startsWith("en_")) {
    return "en";
  }
  if (raw === "zh" || raw.startsWith("zh-") || raw.startsWith("zh_")) {
    return "zh";
  }
  return DEFAULT_DRAWIO_LANG;
}
