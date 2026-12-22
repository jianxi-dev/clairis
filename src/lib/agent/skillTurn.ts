import { useAiEntryStore } from "../../hooks/useAiEntry";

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
 */
export function openAgentSkillTurn(request: AgentSkillTurnRequest): void {
  const store = useAiEntryStore.getState();
  store.openAgentSidebar();
  store.setPendingSkill({
    pluginId: request.pluginId,
    pluginName: request.pluginName,
    name: request.name,
    permissions: request.permissions,
  });
}
