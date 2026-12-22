// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render,
  fireEvent,
  screen,
  cleanup,
  act,
} from "@testing-library/react";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async () => () => {},
}));

vi.mock("../utils/tauri", () => ({ isTauriEnv: () => false }));

import AiConversation from "../components/ai/AiConversation";
import {
  useAiEntryStore,
  __resetAiSession,
  type AgentSkillRef,
} from "../hooks/useAiEntry";
import { useAgentSkillsStore, type AgentSkill } from "../stores/agentSkills";

function skill(overrides: Partial<AgentSkill> = {}): AgentSkill {
  return {
    name: "演示技能",
    description: "技能描述",
    triggers: ["演示"],
    pluginId: "demo-pack",
    pluginName: "演示包",
    permissions: ["doc:write"],
    skillText: "# 演示技能\n",
    ...overrides,
  };
}

function resetState(): void {
  __resetAiSession();
  useAiEntryStore.setState({
    overlayOpen: false,
    input: "",
    pendingSkill: null,
    submitting: false,
    pendingConfirm: null,
    undoVisible: false,
    undoTarget: null,
    undoPreConfig: null,
    undoPreSpec: null,
    panelOpen: false,
    snapshots: [],
    snapshotsLoading: false,
    agentSidebarOpen: true,
    activeSessionId: "default",
    sessions: {
      default: {
        id: "default",
        title: "新对话",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        messages: [],
      },
    },
  });
}

describe("Agent 技能目录浮层（票 2.2 / A-4.1）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    resetState();
    useAgentSkillsStore.setState({ skills: [], loaded: false });
    cleanup();
  });

  it("无已启用技能时输入 `/` 不出现浮层（节点数 = 0）", () => {
    useAgentSkillsStore.setState({ skills: [], loaded: true });
    render(<AiConversation />);
    fireEvent.change(screen.getByLabelText("告诉 AI 要做什么"), {
      target: { value: "/" },
    });
    expect(screen.queryByRole("menu", { name: "技能目录" })).toBeNull();
    expect(document.querySelectorAll("[data-agent-skill-item]")).toHaveLength(
      0,
    );
  });

  it("有技能时输入 `/` 列出条目（名称/描述/插件名徽标）", () => {
    useAgentSkillsStore.setState({
      skills: [
        skill(),
        skill({ name: "润色", pluginId: "writing", pluginName: "写作包" }),
      ],
      loaded: true,
    });
    render(<AiConversation />);
    fireEvent.change(screen.getByLabelText("告诉 AI 要做什么"), {
      target: { value: "/" },
    });
    const items = document.querySelectorAll("[data-agent-skill-item]");
    expect(items.length).toBeGreaterThanOrEqual(2);
    expect(
      document.querySelector("[data-agent-skill-item-plugin]")?.textContent,
    ).toContain("演示包");
    expect(
      document.querySelector("[data-agent-skill-item-triggers]")?.textContent,
    ).toContain("演示");
  });

  it("Esc 关闭浮层且输入严格等于键入值、无残留节点", () => {
    useAgentSkillsStore.setState({ skills: [skill()], loaded: true });
    render(<AiConversation />);
    const input = screen.getByLabelText("告诉 AI 要做什么");
    fireEvent.change(input, { target: { value: "/" } });
    expect(screen.getByRole("menu", { name: "技能目录" })).not.toBeNull();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "技能目录" })).toBeNull();
    expect(document.querySelectorAll("[data-agent-skill-item]")).toHaveLength(
      0,
    );
    expect((input as HTMLTextAreaElement).value).toBe("/");
  });

  it("选择技能后进入技能回合：写入 pendingSkill 并清掉 `/`", () => {
    useAgentSkillsStore.setState({ skills: [skill()], loaded: true });
    render(<AiConversation />);
    fireEvent.change(screen.getByLabelText("告诉 AI 要做什么"), {
      target: { value: "/" },
    });
    fireEvent.click(
      document.querySelector("[data-agent-skill-item]") as Element,
    );
    const pending = useAiEntryStore.getState().pendingSkill as AgentSkillRef;
    expect(pending).not.toBeNull();
    expect(pending.name).toBe("演示技能");
    expect(pending.pluginId).toBe("demo-pack");
    expect(pending.permissions).toEqual(["doc:write"]);
    expect(useAiEntryStore.getState().input).toBe("");
  });

  it("按名称/描述/触发词/插件名过滤", () => {
    useAgentSkillsStore.setState({
      skills: [
        skill(),
        skill({
          name: "润色",
          description: "让文字更顺",
          triggers: ["polish"],
          pluginName: "写作包",
        }),
      ],
      loaded: true,
    });
    render(<AiConversation />);
    fireEvent.change(screen.getByLabelText("告诉 AI 要做什么"), {
      target: { value: "/" },
    });
    const filter = screen.getByPlaceholderText(
      "按名称 / 描述 / 触发词 / 插件名过滤",
    );
    fireEvent.change(filter, { target: { value: "polish" } });
    const items = document.querySelectorAll("[data-agent-skill-item]");
    expect(items).toHaveLength(1);
    expect(items[0].getAttribute("data-agent-skill-item-name")).toBe("润色");
  });

  it("主输入框 `/` 后继续输入按名称/描述/触发词/插件名过滤", () => {
    useAgentSkillsStore.setState({
      skills: [
        skill(),
        skill({
          name: "润色",
          description: "让文字更顺",
          triggers: ["polish"],
          pluginName: "写作包",
        }),
      ],
      loaded: true,
    });
    render(<AiConversation />);
    const input = screen.getByLabelText("告诉 AI 要做什么");
    fireEvent.change(input, { target: { value: "/写作包" } });
    let items = document.querySelectorAll("[data-agent-skill-item]");
    expect(items).toHaveLength(1);
    expect(items[0].getAttribute("data-agent-skill-item-name")).toBe("润色");

    fireEvent.change(input, { target: { value: "/演示" } });
    items = document.querySelectorAll("[data-agent-skill-item]");
    expect(items).toHaveLength(1);
    expect(items[0].getAttribute("data-agent-skill-item-name")).toBe(
      "演示技能",
    );

    fireEvent.change(input, { target: { value: "/更顺" } });
    items = document.querySelectorAll("[data-agent-skill-item]");
    expect(items).toHaveLength(1);
    expect(items[0].getAttribute("data-agent-skill-item-name")).toBe("润色");
  });

  it("外部 pointerdown 关闭浮层，点击浮层内与输入区不关闭（R3）", () => {
    useAgentSkillsStore.setState({ skills: [skill()], loaded: true });
    render(<AiConversation />);
    const input = screen.getByLabelText("告诉 AI 要做什么");
    fireEvent.change(input, { target: { value: "/" } });
    const palette = document.querySelector(
      "[data-agent-skill-palette]",
    ) as Element;
    expect(palette).not.toBeNull();

    // 点击浮层内：不关闭。
    fireEvent.pointerDown(
      document.querySelector("[data-agent-skill-item]") as Element,
    );
    expect(screen.getByRole("menu", { name: "技能目录" })).not.toBeNull();

    // 点击 composer（输入区）：不关闭。
    fireEvent.pointerDown(input);
    expect(screen.getByRole("menu", { name: "技能目录" })).not.toBeNull();

    // 点击浮层外：关闭，且输入严格保留。
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu", { name: "技能目录" })).toBeNull();
    expect((input as HTMLTextAreaElement).value).toBe("/");
  });

  it("页面滚动 / 窗口 resize 关闭浮层（R3）", () => {
    useAgentSkillsStore.setState({ skills: [skill()], loaded: true });
    render(<AiConversation />);
    fireEvent.change(screen.getByLabelText("告诉 AI 要做什么"), {
      target: { value: "/" },
    });
    expect(screen.getByRole("menu", { name: "技能目录" })).not.toBeNull();
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    expect(screen.queryByRole("menu", { name: "技能目录" })).toBeNull();

    fireEvent.change(screen.getByLabelText("告诉 AI 要做什么"), {
      target: { value: "/演" },
    });
    expect(screen.getByRole("menu", { name: "技能目录" })).not.toBeNull();
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(screen.queryByRole("menu", { name: "技能目录" })).toBeNull();
  });

  it("浮层内 ArrowDown/Up 移动高亮、Enter 选中高亮项（R6，焦点在 filter 上）", () => {
    useAgentSkillsStore.setState({
      skills: [
        skill(),
        skill({ name: "润色", pluginId: "writing", pluginName: "写作包" }),
      ],
      loaded: true,
    });
    render(<AiConversation />);
    fireEvent.change(screen.getByLabelText("告诉 AI 要做什么"), {
      target: { value: "/" },
    });
    const filter = screen.getByPlaceholderText(
      "按名称 / 描述 / 触发词 / 插件名过滤",
    );
    const items = () =>
      Array.from(
        document.querySelectorAll("[data-agent-skill-item]"),
      ) as Element[];
    const active = () =>
      items().findIndex(
        (el) => el.getAttribute("data-agent-skill-item-active") === "true",
      );
    expect(active()).toBe(0);

    fireEvent.keyDown(filter, { key: "ArrowDown" });
    expect(active()).toBe(1);
    fireEvent.keyDown(filter, { key: "ArrowUp" });
    expect(active()).toBe(0);
    fireEvent.keyDown(filter, { key: "ArrowUp" });
    expect(active()).toBe(1);

    // Enter 选中高亮项，且 preventDefault（浮层在 <form> 内，阻止隐式提交）。
    const notCancelled = fireEvent.keyDown(filter, { key: "Enter" });
    expect(notCancelled).toBe(false);
    expect(useAiEntryStore.getState().pendingSkill?.name).toBe("润色");
  });
});
