// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

const invokeMock = vi.fn();
const progressHandlerRef: {
  handler: ((event: { payload: Record<string, unknown> }) => void) | null;
} = { handler: null };

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async (
    _event: string,
    handler: (event: { payload: Record<string, unknown> }) => void,
  ) => {
    progressHandlerRef.handler = handler;
    return () => {};
  },
}));

vi.mock("../utils/tauri", () => ({ isTauriEnv: () => true }));

vi.mock("../hooks/useConfig", () => ({
  reloadAppConfig: () => {},
  saveAppConfig: () => Promise.resolve(),
  WRITE_TOOLS: new Set(["patch_config", "patch_data_surface"]),
}));

import {
  selectActiveSessionMessages,
  useAiEntryStore,
  __resetAiSession,
} from "../hooks/useAiEntry";
import { humanizeAgentError } from "../lib/aiErrors";
import { useEditorStore } from "../stores/editorStore";

function resetState(): void {
  __resetAiSession();
  useAiEntryStore.setState({
    overlayOpen: false,
    input: "",
    submitting: false,
    runningSessionId: null,
    turnId: null,
    turnProgress: null,
    pendingConfirm: null,
    undoVisible: false,
    undoTarget: null,
    undoPreConfig: null,
    undoPreSpec: null,
    panelOpen: false,
    snapshots: [],
    snapshotsLoading: false,
    agentSidebarOpen: false,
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
  useEditorStore.getState().setConfig({ aiConfirmDensity: "never" });
}

function fireProgress(payload: Record<string, unknown>): void {
  if (!progressHandlerRef.handler) throw new Error("进度监听未注册");
  progressHandlerRef.handler({ payload });
}

describe("useAiEntry —— 回合治理（turnId / 进度 / 取消）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
    resetState();
  });

  it("submitCore 生成 turnId 并传给 run_agent_turn，初始进度为 prepare", async () => {
    let holder: { resolve: (v: unknown) => void } = { resolve: () => {} };
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "list_config_snapshots") return Promise.resolve([]);
      if (cmd === "load_config") return Promise.resolve(null);
      if (cmd === "run_agent_turn")
        return new Promise((resolve) => {
          holder.resolve = resolve;
        });
      return Promise.resolve(null);
    });

    useAiEntryStore.getState().requestSubmit("你好");

    await vi.waitFor(() => {
      expect(
        invokeMock.mock.calls.some((c) => c[0] === "run_agent_turn"),
      ).toBe(true);
    });
    const call = invokeMock.mock.calls.find((c) => c[0] === "run_agent_turn");
    const args = call?.[1] as { turnId?: string; messages?: unknown[] };
    expect(typeof args.turnId).toBe("string");
    expect(args.turnId?.length).toBeGreaterThan(0);
    expect(args.messages).toEqual([{ role: "user", content: "你好" }]);

    const state = useAiEntryStore.getState();
    expect(state.submitting).toBe(true);
    expect(state.runningSessionId).toBe("default");
    expect(state.turnId).toBe(args.turnId);
    expect(state.turnProgress).toEqual({ phase: "prepare" });

    holder.resolve({ text: "收到。", turns: 1, toolCalls: [], citations: [], warnings: [], turnId: "turn-test" });
    await vi.waitFor(() => {
      expect(useAiEntryStore.getState().submitting).toBe(false);
    });
  });

  it("进度事件按 turnId 投影到 store", async () => {
    let holder: { resolve: (v: unknown) => void } = { resolve: () => {} };
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "list_config_snapshots") return Promise.resolve([]);
      if (cmd === "load_config") return Promise.resolve(null);
      if (cmd === "run_agent_turn")
        return new Promise((resolve) => {
          holder.resolve = resolve;
        });
      return Promise.resolve(null);
    });

    useAiEntryStore.getState().requestSubmit("你好");
    await vi.waitFor(() => {
      expect(useAiEntryStore.getState().turnId).toBeTruthy();
    });
    await vi.waitFor(() => {
      expect(progressHandlerRef.handler).not.toBeNull();
    });
    const turnId = useAiEntryStore.getState().turnId as string;

    fireProgress({ turnId, phase: "model" });
    expect(useAiEntryStore.getState().turnProgress).toEqual({ phase: "model" });

    fireProgress({ turnId, phase: "tool", toolName: "read_config", callIndex: 0 });
    expect(useAiEntryStore.getState().turnProgress).toMatchObject({
      phase: "tool",
      toolName: "read_config",
      callIndex: 0,
    });

    fireProgress({ turnId: "别的回合", phase: "done" });
    expect(useAiEntryStore.getState().turnProgress?.phase).toBe("tool");

    holder.resolve({ text: "收到。", turns: 1, toolCalls: [], citations: [], warnings: [], turnId: "turn-test" });
    await vi.waitFor(() => {
      expect(useAiEntryStore.getState().submitting).toBe(false);
    });
    expect(useAiEntryStore.getState().turnProgress).toBeNull();
    expect(useAiEntryStore.getState().turnId).toBeNull();
    expect(useAiEntryStore.getState().runningSessionId).toBeNull();
  });

  it("cancelTurn 用当前 turnId 调 agent_cancel", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "list_config_snapshots") return Promise.resolve([]);
      if (cmd === "load_config") return Promise.resolve(null);
      if (cmd === "run_agent_turn") return new Promise(() => {});
      if (cmd === "agent_cancel") return Promise.resolve({ cancelled: true });
      return Promise.resolve(null);
    });

    useAiEntryStore.getState().requestSubmit("取消我");
    await vi.waitFor(() => {
      expect(useAiEntryStore.getState().turnId).toBeTruthy();
    });
    const turnId = useAiEntryStore.getState().turnId as string;

    useAiEntryStore.getState().cancelTurn();
    const cancelCall = invokeMock.mock.calls.find((c) => c[0] === "agent_cancel");
    expect(cancelCall).toBeTruthy();
    expect(cancelCall?.[1]).toEqual({ turnId });
  });

  it("取消拒绝后清状态并追加「已取消」错误消息", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "list_config_snapshots") return Promise.resolve([]);
      if (cmd === "load_config") return Promise.resolve(null);
      if (cmd === "run_agent_turn")
        return Promise.reject({ kind: "cancelled", turnId: "turn-x" });
      return Promise.resolve(null);
    });

    useAiEntryStore.getState().requestSubmit("你好");

    await vi.waitFor(() => {
      expect(useAiEntryStore.getState().submitting).toBe(false);
    });
    const state = useAiEntryStore.getState();
    expect(state.turnId).toBeNull();
    expect(state.runningSessionId).toBeNull();
    expect(state.turnProgress).toBeNull();
    const last = selectActiveSessionMessages(state).at(-1);
    expect(last?.role).toBe("assistant");
    expect(last?.isError).toBe(true);
    expect(last?.content).toBe("已取消");
  });

  it("运行中切会话：runningSessionId 仍钉在原会话", async () => {
    let holder: { resolve: ((v: unknown) => void) | null } = { resolve: null };
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "list_config_snapshots") return Promise.resolve([]);
      if (cmd === "load_config") return Promise.resolve(null);
      if (cmd === "run_agent_turn")
        return new Promise((resolve) => {
          holder.resolve = resolve;
        });
      return Promise.resolve(null);
    });

    useAiEntryStore.getState().requestSubmit("你好");
    await vi.waitFor(() => {
      expect(holder.resolve).not.toBeNull();
    });

    useAiEntryStore.getState().createSession();
    expect(useAiEntryStore.getState().runningSessionId).toBe("default");
    expect(useAiEntryStore.getState().submitting).toBe(true);

    holder.resolve?.({ text: "收到。", turns: 1, toolCalls: [], citations: [], warnings: [], turnId: "turn-test" });
    await vi.waitFor(() => {
      expect(useAiEntryStore.getState().runningSessionId).toBeNull();
    });
    const state = useAiEntryStore.getState();
    expect(state.submitting).toBe(false);
    expect(state.sessions.default.messages.length).toBeGreaterThanOrEqual(2);
    expect(selectActiveSessionMessages(state)).toHaveLength(0);
  });

  it("humanizeAgentError 的 cancelled → 已取消", () => {
    expect(humanizeAgentError({ kind: "cancelled", turnId: "t" })).toBe("已取消");
  });
});
