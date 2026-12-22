import type { RecentFile, Tab } from "../types";
import type { IconName } from "../ui/icons";
import type { CommandContextKind } from "./commands/registry";

/**
 * 快速打开的条目模型与纯过滤逻辑（reading-surface-refine 6.1；plugin-invocation 1.1）。
 *
 * 三类条目联合排序：当前页签 → 最近文件（已在页签里的去重）→ 命令。
 * 过滤为 title + path 的大小写不敏感子串匹配；命令项匹配 label / description /
 * keywords。查询以 `>` 开头时只搜命令（设计 D6：`>` 前缀只搜命令）。
 * 逻辑放在这里是为了能脱离组件单测（与 railCards.ts 同一约定）。
 */

export type QuickItem =
  | {
      kind: "tab";
      key: string;
      title: string;
      path: string | null;
      tabId: string;
    }
  | {
      kind: "recent";
      key: string;
      title: string;
      path: string;
    }
  | {
      kind: "command";
      key: string;
      label: string;
      /** 副标题：description 缺省回落 label；上下文不满足时改为原因文案（设计 D6）。 */
      subtitle: string;
      hint: string;
      icon: IconName;
      run: () => void;
      /** 来源徽标文案：内置 → "内置"；插件 → pluginId。 */
      sourceLabel: string;
      /** 上下文不满足时禁用（副标题即原因）。 */
      disabled: boolean;
      /** 执行模型（票 1.3）：host 型带 confirmation 时执行前弹确认卡。 */
      execution?: "host" | "skill";
      /** 确认卡文本（票 1.3 / A-2.8）。 */
      confirmation?: string;
      /** host 型引用的宿主命令 id（X-5 / D3）。 */
      hostCommand?: string;
    };

export interface QuickCommandSpec {
  key: string;
  label: string;
  description?: string;
  keywords?: string[];
  hint: string;
  icon: IconName;
  run: () => void;
  /** 来源徽标：内置 → "内置"；插件 → pluginId（设计 D6）。 */
  source?: "builtin" | "plugin";
  pluginId?: string;
  /** 上下文可用性声明（受控枚举）；缺省恒可用。 */
  contexts?: CommandContextKind[];
  /** 执行模型（票 1.3）：host 型带 confirmation 时执行前弹确认卡。 */
  execution?: "host" | "skill";
  /** 确认卡文本（票 1.3 / A-2.8）；出现则执行前必须确认。 */
  confirmation?: string;
  /** host 型引用的宿主命令 id（X-5 / D3）；执行时派发到该命令。 */
  hostCommand?: string;
}

/** when 求值的场景快照（QuickOpen 从 store 取，纯函数可单测）。 */
export interface QuickContextSnapshot {
  scene: string;
  hasSelection: boolean;
  /** 活动页签类型；null = 无活动页签。 */
  activeTabKind: string | null;
  editorMode: string;
}

export interface ContextEvaluation {
  enabled: boolean;
  /** 不满足时的原因文案（满足时为空串）。 */
  reason: string;
}

const CONTEXT_REASONS: Record<CommandContextKind, string> = {
  document: "需打开文档",
  selection: "先选中文本",
  editor: "需在编辑器页签",
  workspace: "需在工作中",
  browser: "需在浏览器页签",
  always: "",
};

/**
 * 统一 when 求值（设计 D6）：contexts 为受控枚举，全部满足才可用；
 * 任一不满足返回先声明者的原因。未知 context 字符串视为不满足。
 */
export function evaluateContexts(
  contexts: readonly CommandContextKind[] | undefined,
  snapshot: QuickContextSnapshot,
): ContextEvaluation {
  if (!contexts || contexts.length === 0) return { enabled: true, reason: "" };
  for (const context of contexts) {
    const reason = CONTEXT_REASONS[context];
    if (reason === undefined) return { enabled: false, reason: "上下文不可用" };
    if (reason === "") continue;
    if (!contextSatisfied(context, snapshot)) {
      return { enabled: false, reason };
    }
  }
  return { enabled: true, reason: "" };
}

function contextSatisfied(
  context: CommandContextKind,
  snapshot: QuickContextSnapshot,
): boolean {
  switch (context) {
    case "always":
      return true;
    case "document":
      return snapshot.activeTabKind !== null && snapshot.activeTabKind !== "browser";
    case "selection":
      return snapshot.hasSelection;
    case "editor":
      return snapshot.activeTabKind !== null && snapshot.activeTabKind !== "browser";
    case "workspace":
      return snapshot.scene === "workspace";
    case "browser":
      return snapshot.activeTabKind === "browser";
  }
}

/** `>` 前缀：只搜命令（设计 D6）。 */
export function isCommandOnlyQuery(query: string): boolean {
  return query.trimStart().startsWith(">");
}

/**
 * 构建快速打开条目：页签 + 最近文件（去掉已打开的）+ 命令，按 query 过滤。
 * query 为空时返回全部；recent 与 tab 同路径时只保留 tab。
 */
export function buildQuickItems(
  tabs: Record<string, Tab>,
  recentFiles: RecentFile[],
  commands: QuickCommandSpec[],
  query: string,
  context?: QuickContextSnapshot,
): QuickItem[] {
  const commandOnly = isCommandOnlyQuery(query);
  const needle = query.trimStart().replace(/^>/, "").trim().toLowerCase();
  const match = (text: string) => text.toLowerCase().includes(needle);
  const out: QuickItem[] = [];

  if (!commandOnly) {
    for (const tab of Object.values(tabs)) {
      if (needle && !match(tab.title) && !(tab.path && match(tab.path)))
        continue;
      out.push({
        kind: "tab",
        key: `tab:${tab.id}`,
        title: tab.title,
        path: tab.path,
        tabId: tab.id,
      });
    }

    const openPaths = new Set(
      Object.values(tabs)
        .map((t) => t.path)
        .filter((p): p is string => !!p),
    );
    for (const file of recentFiles) {
      if (openPaths.has(file.path)) continue;
      if (needle && !match(file.title) && !match(file.path)) continue;
      out.push({
        kind: "recent",
        key: `recent:${file.path}`,
        title: file.title,
        path: file.path,
      });
    }
  }

  for (const command of commands) {
    if (needle) {
      const hit =
        match(command.label) ||
        (command.description ? match(command.description) : false) ||
        (command.keywords ?? []).some(match) ||
        (command.pluginId ? match(command.pluginId) : false);
      if (!hit) continue;
    }
    const evaluation = evaluateContexts(command.contexts, context ?? {
      scene: "workspace",
      hasSelection: false,
      activeTabKind: null,
      editorMode: "preview",
    });
    const sourceLabel =
      command.source === "plugin" && command.pluginId
        ? command.pluginId
        : "内置";
    out.push({
      kind: "command",
      key: command.key,
      label: command.label,
      subtitle: evaluation.enabled
        ? command.description || command.label
        : evaluation.reason,
      hint: command.hint,
      icon: command.icon,
      run: command.run,
      sourceLabel,
      disabled: !evaluation.enabled,
      execution: command.execution,
      confirmation: command.confirmation,
      hostCommand: command.hostCommand,
    });
  }

  return out;
}

/** host 型且带 confirmation 的命令执行前需确认（票 1.3 / A-2.8）。 */
export function needsConfirm(item: QuickItem): boolean {
  return (
    item.kind === "command" &&
    item.execution === "host" &&
    !!item.confirmation &&
    item.confirmation.trim().length > 0
  );
}
