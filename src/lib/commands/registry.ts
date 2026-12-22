import type { EditorView } from "@codemirror/view";
import {
  executeCommand as executeOrchestrationCommand,
  hasCommand as hasOrchestrationCommand,
} from "../../editors/orchestration/commands";

export type CommandScope = "global" | "editor" | "pane";

/** 命令来源：内置目录 / 插件贡献（设计 D4）。 */
export type CommandSource = "builtin" | "plugin";

/** 上下文受控枚举（设计 D2/D6）：与 manifest `contexts` 同口径。 */
export type CommandContextKind =
  | "document"
  | "selection"
  | "editor"
  | "workspace"
  | "browser"
  | "always";

/** 命令可用面（设计 D2）：palette / menu / toolbar / slash / selection / agent。 */
export type CommandSurface =
  | "palette"
  | "menu"
  | "toolbar"
  | "slash"
  | "selection"
  | "agent";

/** 执行上下文：命令不得捕获具体 EditorView，避免 #849 的全局表覆盖。 */
export interface CommandContext {
  view?: EditorView;
  /** 当前编辑器语言（html/css/python/json/javascript/yaml），用于命令可用性判定。 */
  language?: string;
  notify?: (message: string) => void;
}

export interface CommandDef {
  id: string;
  label: string;
  icon: string;
  scope: CommandScope;
  /** 来源：内置 / 插件。缺省 builtin（既有注册方零改动）。 */
  source?: CommandSource;
  /** 插件包 id（source=plugin 时必填，用于徽标与冲突归因）。 */
  pluginId?: string;
  description?: string;
  keywords?: string[];
  /** 上下文可用性声明（受控枚举）；缺省视为恒可用。 */
  contexts?: CommandContextKind[];
  /** 可用面；缺省视为 palette（⌘P 面板）。 */
  surfaces?: CommandSurface[];
  /** 包优先级：同 id 冲突时高者生效（缺省 0）。 */
  priority?: number;
  /** 可选可用性判定：返回 false 时入口隐藏、执行拒绝。 */
  when?: (ctx: CommandContext) => boolean;
  run: (ctx: CommandContext) => boolean | void;
}

/** listCommands 过滤条件（全部可选，逻辑与）。 */
export interface CommandFilter {
  source?: CommandSource;
  surface?: CommandSurface;
  pluginId?: string;
}

const definitions = new Map<string, CommandDef>();
/** 同 id 冲突的落选者告警（聚合，UI 不重复出现）。 */
const warnings = new Set<string>();

function priorityOf(def: CommandDef): number {
  return def.priority ?? 0;
}

export function registerCommand(def: CommandDef): void {
  const existing = definitions.get(def.id);
  if (!existing) {
    definitions.set(def.id, def);
    return;
  }
  // 同 id 冲突：高 priority 生效；同优先级拒后到者（既有者保留）。
  const existingPriority = priorityOf(existing);
  const nextPriority = priorityOf(def);
  const winner = nextPriority > existingPriority ? def : existing;
  const loser = winner === def ? existing : def;
  definitions.set(def.id, winner);
  const message = `命令 id 冲突：${def.id} 由 ${loserLabel(loser)} 落选（priority ${priorityOf(loser)} 不高于 ${priorityOf(winner)}）`;
  warnings.add(message);
}

function loserLabel(def: CommandDef): string {
  return def.pluginId ? `插件 ${def.pluginId}` : "内置";
}

export function hasCommand(id: string): boolean {
  return definitions.has(id);
}

/** 注销命令（QuickOpen 等消费端 unmount 时调用，避免全局泄漏）。 */
export function unregisterCommand(id: string): void {
  definitions.delete(id);
}

/** 全量枚举已注册命令（内置 + 插件），按 filter 过滤。 */
export function listCommands(filter?: CommandFilter): CommandDef[] {
  const all = Array.from(definitions.values());
  if (!filter) return all;
  return all.filter((def) => {
    if (filter.source !== undefined && (def.source ?? "builtin") !== filter.source)
      return false;
    if (filter.pluginId !== undefined && def.pluginId !== filter.pluginId)
      return false;
    if (
      filter.surface !== undefined &&
      !(def.surfaces ?? ["palette"]).includes(filter.surface)
    )
      return false;
    return true;
  });
}

/** 同 id 冲突的落选者告警（票 1.2 A-2.3）。 */
export function conflictWarnings(): string[] {
  return Array.from(warnings);
}

export function clearConflictWarnings(): void {
  warnings.clear();
}

/** 仅测试用：清空注册表，避免用例间互相污染。 */
export function clearCommands(): void {
  definitions.clear();
  warnings.clear();
}

/**
 * 执行命令。未登记返回 false 且不产生副作用。
 *
 * editor 域命令路由到 `orchestration/commands.ts` 兼容后端（设计 D4）：
 * 该文件保持不动，注册表只做转发，调用方零迁移。
 */
export function executeCommand(id: string, ctx: CommandContext): boolean {
  const def = definitions.get(id);
  if (!def) return false;
  if (def.when && !def.when(ctx)) return false;
  if (def.scope === "editor" && routeEditorCommand(id, ctx)) return true;
  def.run(ctx);
  return true;
}

/** editor 域兼容路由：orchestration 后端已登记则执行并返回 true。 */
function routeEditorCommand(id: string, ctx: CommandContext): boolean {
  if (!hasOrchestrationCommand(id)) return false;
  if (!ctx.view) return false;
  return executeOrchestrationCommand(id, { view: ctx.view });
}

/** 入口是否展示：未登记 / when 为 false 均视为不可用。 */
export function isCommandEnabled(id: string, ctx: CommandContext): boolean {
  const def = definitions.get(id);
  if (!def) return false;
  return def.when ? def.when(ctx) : true;
}
