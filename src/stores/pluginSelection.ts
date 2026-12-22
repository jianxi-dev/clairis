import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import type { CommandContextKind } from "../lib/commands/registry";

/** 选区胶囊插件动作条目（`list_extensions` 的 `selection[]` 元素，camelCase）。 */
export interface PluginSelectionItem {
  id: string;
  label: string;
  icon: string;
  keywords: string[];
  contexts: CommandContextKind[];
  pluginId: string;
  pluginName: string;
  permissions: string[];
  execution: "host" | "skill";
  hostCommand?: string;
  skillName?: string;
}

interface PluginSelectionState {
  items: PluginSelectionItem[];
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

function parseSelection(result: unknown): PluginSelectionItem[] {
  if (!result || typeof result !== "object") return [];
  const raw = (result as Record<string, unknown>).selection;
  if (!Array.isArray(raw)) return [];
  const out: PluginSelectionItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    if (typeof item.id !== "string" || item.id === "") continue;
    if (typeof item.label !== "string" || item.label === "") continue;
    if (item.execution !== "host" && item.execution !== "skill") continue;
    const contexts = Array.isArray(item.contexts)
      ? item.contexts.filter(
          (c): c is CommandContextKind =>
            typeof c === "string" && CONTEXT_KINDS.has(c),
        )
      : [];
    out.push({
      id: item.id,
      label: item.label,
      icon: typeof item.icon === "string" && item.icon ? item.icon : "sparkle",
      keywords: Array.isArray(item.keywords)
        ? item.keywords.filter((k): k is string => typeof k === "string")
        : [],
      contexts,
      pluginId: typeof item.pluginId === "string" ? item.pluginId : "",
      pluginName: typeof item.pluginName === "string" ? item.pluginName : "",
      permissions: Array.isArray(item.permissions)
        ? item.permissions.filter((p): p is string => typeof p === "string")
        : [],
      execution: item.execution,
      hostCommand:
        typeof item.hostCommand === "string" && item.hostCommand.trim()
          ? item.hostCommand
          : undefined,
      skillName:
        typeof item.skillName === "string" && item.skillName.trim()
          ? item.skillName
          : undefined,
    });
  }
  return out;
}

export const usePluginSelectionStore = create<PluginSelectionState>(
  (set, get) => ({
    items: [],
    loaded: false,
    load: async () => {
      try {
        const result = await invoke<unknown>("list_extensions");
        set({ items: parseSelection(result), loaded: true });
      } catch {
        set({ items: [], loaded: true });
      }
    },
  }),
);

if (typeof window !== "undefined") {
  window.addEventListener("extensions-changed", () => {
    void usePluginSelectionStore.getState().load();
  });
}
