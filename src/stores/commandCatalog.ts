import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import type { CommandContextKind } from "../lib/commands/registry";
import { syncAppBindings } from "../lib/keybindings/appDispatch";
import { getSurfaceItems, getSurfacesVersion } from "../lib/dataSurfaces/store";
import type { KeybindingSpec } from "../lib/dataSurfaces/loader";

export interface CatalogCommand {
  id: string;
  label: string;
  icon: string;
  description: string;
  keywords: string[];
  pluginId?: string;
  source?: "builtin" | "plugin";
  contexts?: CommandContextKind[];
  priority?: number;
  execution?: "host" | "skill";
  confirmation?: string;
  hostCommand?: string;
}

interface CommandCatalogState {
  catalog: CatalogCommand[];
  loaded: boolean;
  load: () => Promise<void>;
}

const CONTEXT_KINDS = new Set([
  "document",
  "selection",
  "editor",
  "workspace",
  "browser",
  "always",
]);

function parseCatalog(result: unknown): CatalogCommand[] {
  if (!result || typeof result !== "object") return [];
  const commands = (result as Record<string, unknown>).commands;
  if (!Array.isArray(commands)) return [];
  const next: CatalogCommand[] = [];
  for (const raw of commands) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    if (typeof item.id !== "string" || typeof item.label !== "string") continue;
    const contexts = Array.isArray(item.contexts)
      ? item.contexts.filter(
          (c): c is CommandContextKind =>
            typeof c === "string" && CONTEXT_KINDS.has(c),
        )
      : undefined;
    next.push({
      id: item.id,
      label: item.label,
      icon: typeof item.icon === "string" ? item.icon : "",
      description: typeof item.description === "string" ? item.description : "",
      keywords: Array.isArray(item.keywords)
        ? item.keywords.filter((k): k is string => typeof k === "string")
        : [],
      pluginId: typeof item.pluginId === "string" ? item.pluginId : undefined,
      source:
        item.source === "plugin" ? ("plugin" as const) : ("builtin" as const),
      contexts,
      priority: typeof item.priority === "number" ? item.priority : undefined,
      execution:
        item.execution === "host" || item.execution === "skill"
          ? item.execution
          : undefined,
      confirmation:
        typeof item.confirmation === "string" && item.confirmation.trim()
          ? item.confirmation
          : undefined,
      hostCommand:
        typeof item.hostCommand === "string" && item.hostCommand.trim()
          ? item.hostCommand
          : undefined,
    });
  }
  return next;
}

export const useCommandCatalogStore = create<CommandCatalogState>((set) => ({
  catalog: [],
  loaded: false,
  load: async () => {
    try {
      const result = await invoke<unknown>("list_extensions");
      set({ catalog: parseCatalog(result), loaded: true });
    } catch {
      set({ catalog: [], loaded: true });
    }
    // 冷启动竞态（S4）：catalog 可能晚于首次 syncAppBindings 加载，插件键位会被
    // 丢进 warnings 后因版本不变而永不重建。这里强制重建一次绑定表。
    syncAppBindings(
      getSurfaceItems<KeybindingSpec>("keybindings"),
      getSurfacesVersion(),
      enabledPluginCommandIds(),
      true,
    );
  },
}));

// 插件启用态变化后命令目录即时刷新（票 1.4：停用后键位立即失效）。
if (typeof window !== "undefined") {
  window.addEventListener("extensions-changed", () => {
    void useCommandCatalogStore.getState().load();
  });
}

/** 已启用插件命令 id 集合（键位合成目录的 TS 侧来源）。 */
export function enabledPluginCommandIds(): Set<string> {
  return new Set(
    useCommandCatalogStore
      .getState()
      .catalog.filter((c) => c.source === "plugin")
      .map((c) => c.id),
  );
}
