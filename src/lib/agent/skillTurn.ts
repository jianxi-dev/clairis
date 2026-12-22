import { useAiEntryStore } from "../../hooks/useAiEntry";
import { useAgentSkillsStore } from "../../stores/agentSkills";

/** Agent 技能回合请求（票 2.2 / A-4.2）：各入口（`/` 浮层 / 斜杠 / 选区）统一入参。 */
export interface AgentSkillTurnRequest {
  pluginId: string;
  pluginName: string;
  name: string;
  permissions: string[];
}

/**
 * 打开右侧 Agent 边栏并进入带该技能上下文的回合（票 2.2 / A-4.2）。
 * 各入口共用此函数，保证标注与 `run_agent_turn` 的 `explicitSkill` 参数一致。
 *
 * 斜杠入口（`SlashContribution` 不投影插件显示名与权限）会传
 * `pluginName === pluginId` 且 `permissions` 为空：此时按 `{pluginId, name}`
 * 从技能目录 store 反查补全，保证标注含真实插件名与权限（查不到保留原值）。
 */
export function openAgentSkillTurn(request: AgentSkillTurnRequest): void {
  const store = useAiEntryStore.getState();
  store.openAgentSidebar();
  let pluginName = request.pluginName;
  let permissions = request.permissions;
  if (
    pluginName === "" ||
    pluginName === request.pluginId ||
    permissions.length === 0
  ) {
    const match = useAgentSkillsStore
      .getState()
      .skills.find(
        (s) => s.pluginId === request.pluginId && s.name === request.name,
      );
    if (match) {
      if (pluginName === "" || pluginName === request.pluginId) {
        pluginName = match.pluginName || pluginName;
      }
      if (permissions.length === 0) {
        permissions = match.permissions;
      }
    }
  }
  store.setPendingSkill({
    pluginId: request.pluginId,
    pluginName,
    name: request.name,
    permissions,
  });
}
