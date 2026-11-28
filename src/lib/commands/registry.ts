import type { EditorView } from "@codemirror/view";

export type CommandScope = "global" | "editor" | "pane";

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
  /** 可选可用性判定：返回 false 时入口隐藏、执行拒绝。 */
  when?: (ctx: CommandContext) => boolean;
  run: (ctx: CommandContext) => boolean | void;
}

const definitions = new Map<string, CommandDef>();

export function registerCommand(def: CommandDef): void {
  definitions.set(def.id, def);
}

export function hasCommand(id: string): boolean {
  return definitions.has(id);
}

export function listCommands(): CommandDef[] {
  return Array.from(definitions.values());
}

/** 仅测试用：清空注册表，避免用例间互相污染。 */
export function clearCommands(): void {
  definitions.clear();
}

/** 未登记或 when 判定为 false 时返回 false，且不产生任何副作用。 */
export function executeCommand(id: string, ctx: CommandContext): boolean {
  const def = definitions.get(id);
  if (!def || (def.when && !def.when(ctx))) return false;
  def.run(ctx);
  return true;
}

/** 入口是否展示：未登记 / when 为 false 均视为不可用。 */
export function isCommandEnabled(id: string, ctx: CommandContext): boolean {
  const def = definitions.get(id);
  if (!def) return false;
  return def.when ? def.when(ctx) : true;
}
