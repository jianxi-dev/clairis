import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";

/** 技能目录条目（`list_extensions` 的 `skills[]` 元素，camelCase）。 */
export interface AgentSkill {
  name: string;
  description?: string;
  triggers: string[];
  pluginId: string;
  pluginName: string;
  permissions: string[];
  skillText: string;
}

interface AgentSkillsState {
  skills: AgentSkill[];
  loaded: boolean;
  load: () => Promise<void>;
}

function parseSkills(result: unknown): AgentSkill[] {
  if (!result || typeof result !== "object") return [];
  const raw = (result as Record<string, unknown>).skills;
  if (!Array.isArray(raw)) return [];
  const out: AgentSkill[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    if (typeof item.name !== "string" || item.name === "") continue;
    const triggers = Array.isArray(item.triggers)
      ? item.triggers.filter((t): t is string => typeof t === "string")
      : [];
    const permissions = Array.isArray(item.permissions)
      ? item.permissions.filter((p): p is string => typeof p === "string")
      : [];
    out.push({
      name: item.name,
      description:
        typeof item.description === "string" && item.description.trim()
          ? item.description
          : undefined,
      triggers,
      pluginId: typeof item.pluginId === "string" ? item.pluginId : "",
      pluginName: typeof item.pluginName === "string" ? item.pluginName : "",
      permissions,
      skillText: typeof item.skillText === "string" ? item.skillText : "",
    });
  }
  return out;
}

export const useAgentSkillsStore = create<AgentSkillsState>((set) => ({
  skills: [],
  loaded: false,
  load: async () => {
    try {
      const result = await invoke<unknown>("list_extensions");
      set({ skills: parseSkills(result), loaded: true });
    } catch {
      set({ skills: [], loaded: true });
    }
  },
}));

if (typeof window !== "undefined") {
  window.addEventListener("extensions-changed", () => {
    void useAgentSkillsStore.getState().load();
  });
}

/** 按名称 / 描述 / 触发词 / 插件名过滤（大小写不敏感子串）。 */
export function filterAgentSkills(
  skills: AgentSkill[],
  query: string,
): AgentSkill[] {
  const q = query.trim().toLowerCase();
  if (!q) return skills;
  return skills.filter((skill) =>
    [
      skill.name,
      skill.description ?? "",
      skill.pluginName,
      ...skill.triggers,
    ].some((field) => field.toLowerCase().includes(q)),
  );
}
