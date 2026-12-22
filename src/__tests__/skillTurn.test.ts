// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async () => () => {},
}));

import { openAgentSkillTurn } from "../lib/agent/skillTurn";
import { useAiEntryStore, __resetAiSession } from "../hooks/useAiEntry";
import { useAgentSkillsStore, type AgentSkill } from "../stores/agentSkills";

function skill(overrides: Partial<AgentSkill> = {}): AgentSkill {
  return {
    name: "运行演示技能",
    description: "运行演示技能",
    triggers: ["演示"],
    pluginId: "demo-pack",
    pluginName: "演示包",
    permissions: ["slash:add"],
    skillText: "# 演示\n",
    ...overrides,
  };
}

describe("openAgentSkillTurn（票 2.2 / A-4.2）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue([]);
    __resetAiSession();
    useAiEntryStore.setState({ pendingSkill: null });
    useAgentSkillsStore.setState({ skills: [], loaded: false });
  });

  it("斜杠入口（pluginName===pluginId、permissions 缺省）按 {pluginId,name} 反查补全", () => {
    useAgentSkillsStore.setState({ skills: [skill()], loaded: true });
    openAgentSkillTurn({
      pluginId: "demo-pack",
      pluginName: "demo-pack",
      name: "运行演示技能",
      permissions: [],
    });
    const pending = useAiEntryStore.getState().pendingSkill;
    expect(pending?.pluginName).toBe("演示包");
    expect(pending?.permissions).toEqual(["slash:add"]);
  });

  it("已带真实插件名与权限时原样保留", () => {
    useAgentSkillsStore.setState({
      skills: [skill({ pluginName: "别的名字", permissions: ["x:y"] })],
      loaded: true,
    });
    openAgentSkillTurn({
      pluginId: "demo-pack",
      pluginName: "演示包",
      name: "运行演示技能",
      permissions: ["slash:add"],
    });
    const pending = useAiEntryStore.getState().pendingSkill;
    expect(pending?.pluginName).toBe("演示包");
    expect(pending?.permissions).toEqual(["slash:add"]);
  });

  it("目录里查不到同 {pluginId,name} 时保留原值", () => {
    useAgentSkillsStore.setState({
      skills: [skill({ name: "另一个技能" })],
      loaded: true,
    });
    openAgentSkillTurn({
      pluginId: "demo-pack",
      pluginName: "demo-pack",
      name: "运行演示技能",
      permissions: [],
    });
    const pending = useAiEntryStore.getState().pendingSkill;
    expect(pending?.pluginName).toBe("demo-pack");
    expect(pending?.permissions).toEqual([]);
  });
});
