// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

import {
  filterAgentSkills,
  useAgentSkillsStore,
  type AgentSkill,
} from "../stores/agentSkills";

function skill(overrides: Partial<AgentSkill> = {}): AgentSkill {
  return {
    name: "演示技能",
    description: "技能描述",
    triggers: ["演示", "demo"],
    pluginId: "demo-pack",
    pluginName: "演示包",
    permissions: ["doc:write"],
    skillText: "# 演示技能\n",
    ...overrides,
  };
}

describe("agentSkills store", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useAgentSkillsStore.setState({ skills: [], loaded: false });
  });

  it("从 list_extensions.skills 投影条目", async () => {
    invokeMock.mockResolvedValue({
      skills: [
        {
          name: "演示技能",
          description: "技能描述",
          triggers: ["演示"],
          pluginId: "demo-pack",
          pluginName: "演示包",
          permissions: ["doc:write"],
          skillText: "# 演示技能\n",
        },
      ],
    });
    await useAgentSkillsStore.getState().load();
    const { skills, loaded } = useAgentSkillsStore.getState();
    expect(loaded).toBe(true);
    expect(skills).toHaveLength(1);
    expect(skills[0].name).toBe("演示技能");
    expect(skills[0].pluginId).toBe("demo-pack");
    expect(skills[0].permissions).toEqual(["doc:write"]);
  });

  it("无 skills 字段或形状不对时返回空列表", async () => {
    invokeMock.mockResolvedValue({ commands: [] });
    await useAgentSkillsStore.getState().load();
    expect(useAgentSkillsStore.getState().skills).toEqual([]);

    invokeMock.mockResolvedValue({
      skills: [{ name: "" }, { pluginId: "x" }, "junk", null],
    });
    await useAgentSkillsStore.getState().load();
    expect(useAgentSkillsStore.getState().skills).toEqual([]);
  });

  it("invoke 失败时静默置空（不抛错）", async () => {
    invokeMock.mockRejectedValue(new Error("list_extensions unavailable"));
    await useAgentSkillsStore.getState().load();
    expect(useAgentSkillsStore.getState().skills).toEqual([]);
    expect(useAgentSkillsStore.getState().loaded).toBe(true);
  });
});

describe("filterAgentSkills", () => {
  const skills = [
    skill(),
    skill({
      name: "润色",
      description: "让文字更顺",
      triggers: ["polish"],
      pluginId: "writing-pack",
      pluginName: "写作包",
    }),
  ];

  it("空查询返回全部", () => {
    expect(filterAgentSkills(skills, "")).toHaveLength(2);
    expect(filterAgentSkills(skills, "   ")).toHaveLength(2);
  });

  it("按名称 / 描述 / 触发词 / 插件名命中", () => {
    expect(filterAgentSkills(skills, "润色").map((s) => s.name)).toEqual([
      "润色",
    ]);
    expect(filterAgentSkills(skills, "顺").map((s) => s.name)).toEqual([
      "润色",
    ]);
    expect(filterAgentSkills(skills, "polish").map((s) => s.name)).toEqual([
      "润色",
    ]);
    expect(filterAgentSkills(skills, "写作包").map((s) => s.name)).toEqual([
      "润色",
    ]);
    expect(filterAgentSkills(skills, "演示包").map((s) => s.name)).toEqual([
      "演示技能",
    ]);
  });

  it("过滤不含 pluginId（仅名称/描述/触发词/插件名）", () => {
    expect(filterAgentSkills(skills, "demo-pack")).toEqual([]);
    expect(filterAgentSkills(skills, "writing-pack")).toEqual([]);
  });

  it("大小写不敏感且无命中返回空", () => {
    expect(filterAgentSkills(skills, "DEMO")).toHaveLength(1);
    expect(filterAgentSkills(skills, "不存在")).toEqual([]);
  });
});
