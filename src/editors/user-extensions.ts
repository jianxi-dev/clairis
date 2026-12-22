/* 用户片段（snippets）接入斜杠菜单。
 *
 * Rust 侧 `list_extensions` 返回的 `ExtensionsSnapshot` 里，`snippets` 是
 * `{ id, label, keywords, icon?, body, path }`（serde 默认 snake_case）。
 * 本模块把它映射成 `SlashCommand`，让同一套过滤/渲染/单事务插入逻辑复用。
 *
 * 模板与主题 token 的前端接入见 `src/lib/extensions/`（bundle / templates /
 * theme-tokens），本模块只管 snippets。
 *
 * 任何调用异常或返回形状不对都返回空列表——菜单退回纯内置命令，
 * 不抛错、不打 error 级日志（`list_extensions` 在纯浏览器/老版本里不存在）。
 */

import type { SlashCommand } from "./slash";

/** 用户片段的原始形状（`list_extensions` 的 `snippets[]` 元素）。 */
export interface UserSnippet {
  id: string;
  label: string;
  keywords: string[];
  icon?: string;
  body: string;
}

/** 用户片段在菜单里的分组标题。 */
const SNIPPET_GROUP = "我的片段";

/**
 * 片段 → 斜杠命令：
 * - `code` 用 `snippet.id`（斜杠过滤按 code/alias 精确匹配）。
 * - `keywords` 作为 `aliases`，与现有拼音过滤叠加。
 * - `insert` 返回正文；`applyCommand` 用单次 `dispatch` 替换 `/query`，
 *   所以插入是单事务、可撤销。
 * - `inline` 按正文单行性自动标注：GFM 单元格只有一行，单行片段可安全落进
 *   单元格菜单（#744）；多行片段只出现在文档级/容器级菜单。
 */
export function snippetToCommand(snippet: UserSnippet): SlashCommand {
  return {
    id: snippet.id,
    code: snippet.id,
    label: snippet.label,
    icon: snippet.icon,
    aliases: snippet.keywords,
    group: SNIPPET_GROUP,
    inline: !snippet.body.includes("\n"),
    insert(state) {
      const head = state.selection.main.head;
      return { from: head - 1, to: head, text: snippet.body };
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 字符串数组校验；非数组或含非字符串元素返回 null（形状不对）。 */
function asStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") return null;
    out.push(entry);
  }
  return out;
}

/** 宽松解析单个 snippet；缺 `id`/`body` 或类型不对返回 null。 */
function toSnippet(raw: unknown): UserSnippet | null {
  if (!isRecord(raw)) return null;
  const { id, label, keywords, icon, body } = raw;
  if (typeof id !== "string" || id === "") return null;
  if (typeof body !== "string") return null;
  const kw = keywords === undefined ? [] : asStringArray(keywords);
  if (kw === null) return null;
  const iconValue = icon === undefined || icon === null ? undefined : icon;
  if (iconValue !== undefined && typeof iconValue !== "string") return null;
  return {
    id,
    label: typeof label === "string" && label !== "" ? label : id,
    keywords: kw,
    icon: iconValue,
    body,
  };
}

/** 从 `list_extensions` 返回值里取 snippets；形状不对返回空列表。 */
export function extractSnippets(result: unknown): UserSnippet[] {
  if (!isRecord(result)) return [];
  const snippets = result.snippets;
  if (!Array.isArray(snippets)) return [];
  const out: UserSnippet[] = [];
  for (const entry of snippets) {
    const snippet = toSnippet(entry);
    if (snippet !== null) out.push(snippet);
  }
  return out;
}

/** 插件斜杠条目的原始形状（`list_extensions` 的 `slash[]` 元素，camelCase）。 */
export interface PluginSlashEntry {
  id: string;
  label: string;
  icon: string;
  keywords: string[];
  pluginId: string;
  execution: "host" | "skill";
  hostCommand?: string;
  skillName?: string;
  permissions?: string[];
}

/**
 * 插件斜杠条目 → 斜杠命令（票 2.1 / A-3.1）：渲染进「插件」分组，带插件名
 * 徽标；执行模型与宿主命令 id 原样透传，由 `applyCommand` 走统一注册表。
 */
export function pluginSlashToCommand(entry: PluginSlashEntry): SlashCommand {
  return {
    id: entry.id,
    label: entry.label,
    icon: entry.icon || undefined,
    aliases: entry.keywords,
    group: "插件",
    pluginName: entry.pluginId,
    execution: entry.execution,
    hostCommand: entry.hostCommand,
    skillName: entry.skillName ?? entry.label,
    permissions: entry.permissions,
  };
}

/** 宽松解析单个插件斜杠条目；缺 `id`/`label` 或 execution 非法返回 null。 */
function toPluginSlash(raw: unknown): PluginSlashEntry | null {
  if (!isRecord(raw)) return null;
  const {
    id,
    label,
    icon,
    keywords,
    pluginId,
    execution,
    hostCommand,
    skillName,
    permissions,
  } = raw;
  if (typeof id !== "string" || id === "") return null;
  if (typeof label !== "string" || label === "") return null;
  if (pluginId !== undefined && typeof pluginId !== "string") return null;
  if (execution !== "host" && execution !== "skill") return null;
  const kw = keywords === undefined ? [] : asStringArray(keywords);
  if (kw === null) return null;
  const iconValue = icon === undefined || icon === null ? "" : icon;
  if (typeof iconValue !== "string") return null;
  const hostValue =
    hostCommand === undefined || hostCommand === null ? undefined : hostCommand;
  if (hostValue !== undefined && typeof hostValue !== "string") return null;
  const skillValue =
    skillName === undefined || skillName === null ? undefined : skillName;
  if (skillValue !== undefined && typeof skillValue !== "string") return null;
  const permValue =
    permissions === undefined ? undefined : asStringArray(permissions);
  if (permValue === null) return null;
  return {
    id,
    label,
    icon: iconValue,
    keywords: kw,
    pluginId: typeof pluginId === "string" ? pluginId : "",
    execution,
    hostCommand: hostValue,
    skillName: skillValue,
    permissions: permValue,
  };
}

/** 从 `list_extensions` 返回值里取插件斜杠条目；形状不对返回空列表。 */
export function extractPluginSlash(result: unknown): PluginSlashEntry[] {
  if (!isRecord(result)) return [];
  const slash = result.slash;
  if (!Array.isArray(slash)) return [];
  const out: PluginSlashEntry[] = [];
  for (const entry of slash) {
    const parsed = toPluginSlash(entry);
    if (parsed !== null) out.push(parsed);
  }
  return out;
}

/**
 * 调 `list_extensions` 并把 `snippets` 映射成斜杠命令。
 *
 * 异常（命令不存在/后端报错）与返回形状不对都静默返回 `[]`。
 */
export async function loadUserExtensions(
  invokeFn: (cmd: string) => Promise<unknown>,
): Promise<SlashCommand[]> {
  try {
    const result = await invokeFn("list_extensions");
    return extractSnippets(result).map(snippetToCommand);
  } catch {
    return [];
  }
}

/**
 * 调 `list_extensions` 并把插件斜杠条目映射成斜杠命令（票 2.1）。异常与形状
 * 不对都静默返回 `[]`——菜单退回无插件分组，不抛错。
 */
export async function loadPluginSlashCommands(
  invokeFn: (cmd: string) => Promise<unknown>,
): Promise<SlashCommand[]> {
  try {
    const result = await invokeFn("list_extensions");
    return extractPluginSlash(result).map(pluginSlashToCommand);
  } catch {
    return [];
  }
}
