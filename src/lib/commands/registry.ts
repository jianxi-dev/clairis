import type { EditorView } from "@codemirror/view";

export type CommandScope = "global" | "editor" | "pane";

/** 执行上下文：命令不得捕获具体 EditorView，避免 #849 的全局表覆盖。 */
export interface CommandContext {
  view?: EditorView;
  notify?: (message: string) => void;
}

export interface CommandDef {
  id: string;
  label: string;
  icon: string;
  scope: CommandScope;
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

/** 未登记 id 返回 false 且不产生任何副作用。 */
export function executeCommand(id: string, ctx: CommandContext): boolean {
  const def = definitions.get(id);
  if (!def) return false;
  def.run(ctx);
  return true;
}
