// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async () => () => {},
}));

vi.mock("../utils/tauri", () => ({ isTauriEnv: () => true }));

import {
  SESSION_ID_RE,
  selectActiveSessionMessages,
  useAiEntryStore,
  __resetAiSession,
} from "../hooks/useAiEntry";
import { useEditorStore } from "../stores/editorStore";

function resetState(): void {
  __resetAiSession();
  useAiEntryStore.setState({
    overlayOpen: false,
    input: "",
    submitting: false,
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

describe("useAiEntry —— 多会话模型", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
    resetState();
  });

  it("createSession 生成安全 id、切活动、清 pendingConfirm", () => {
    useAiEntryStore.getState().createSession();
    const s = useAiEntryStore.getState();
    expect(Object.keys(s.sessions)).toHaveLength(2);
    expect(s.activeSessionId).not.toBe("default");
    expect(SESSION_ID_RE.test(s.activeSessionId)).toBe(true);
    expect(s.pendingConfirm).toBeNull();
    expect(selectActiveSessionMessages(s)).toHaveLength(0);
  });

  it("会话间消息互相隔离", () => {
    const store = useAiEntryStore.getState();
    store.executeViewChange({ gridMode: "list" }, "view", "改为列表");
    const firstCount = selectActiveSessionMessages(
      useAiEntryStore.getState(),
    ).length;
    expect(firstCount).toBeGreaterThan(0);

    useAiEntryStore.getState().createSession();
    expect(selectActiveSessionMessages(useAiEntryStore.getState())).toHaveLength(
      0,
    );

    useAiEntryStore.getState().switchSession("default");
    expect(selectActiveSessionMessages(useAiEntryStore.getState())).toHaveLength(
      firstCount,
    );
  });

  it("renameSession 去空白且忽略空标题", () => {
    useAiEntryStore.getState().renameSession("default", "  我的会话  ");
    expect(useAiEntryStore.getState().sessions.default.title).toBe("我的会话");
    useAiEntryStore.getState().renameSession("default", "   ");
    expect(useAiEntryStore.getState().sessions.default.title).toBe("我的会话");
  });

  it("deleteSession 删活动会话时切到最近更新的其他会话", () => {
    const store = useAiEntryStore.getState();
    store.createSession();
    const second = useAiEntryStore.getState().activeSessionId;
    store.createSession();
    const third = useAiEntryStore.getState().activeSessionId;
    expect(Object.keys(useAiEntryStore.getState().sessions)).toHaveLength(3);

    useAiEntryStore.getState().deleteSession(third);
    expect(useAiEntryStore.getState().activeSessionId).toBe(second);
    expect(useAiEntryStore.getState().sessions[third]).toBeUndefined();
  });

  it("删除最后一个会话时新建空会话，至少保留 1 个", () => {
    useAiEntryStore.getState().deleteSession("default");
    const s = useAiEntryStore.getState();
    expect(Object.keys(s.sessions)).toHaveLength(1);
    expect(s.activeSessionId).not.toBe("default");
    expect(selectActiveSessionMessages(s)).toHaveLength(0);
  });

  it("continueInSidebar 关浮层开边栏", () => {
    useAiEntryStore.getState().openOverlay();
    useAiEntryStore.getState().continueInSidebar();
    const s = useAiEntryStore.getState();
    expect(s.overlayOpen).toBe(false);
    expect(s.agentSidebarOpen).toBe(true);
  });

  it("会话变更 best-effort 调 sessions_save", () => {
    useAiEntryStore.getState().createSession();
    const saveCall = invokeMock.mock.calls.find((c) => c[0] === "sessions_save");
    expect(saveCall).toBeTruthy();
    const payload = saveCall?.[1] as { session?: { id?: string } };
    expect(payload.session?.id).toBe(useAiEntryStore.getState().activeSessionId);

    invokeMock.mockClear();
    useAiEntryStore.getState().executeViewChange(
      { gridMode: "list" },
      "view",
      "改为列表",
    );
    const messageSave = invokeMock.mock.calls.find(
      (c) => c[0] === "sessions_save",
    );
    expect(messageSave).toBeTruthy();
    const messagePayload = messageSave?.[1] as {
      session?: { messages?: unknown[] };
    };
    expect(messagePayload.session?.messages?.length).toBeGreaterThan(0);

    invokeMock.mockClear();
    useAiEntryStore.getState().renameSession("default", "重命名后");
    const renameSave = invokeMock.mock.calls.find(
      (c) => c[0] === "sessions_save",
    );
    expect(renameSave).toBeTruthy();
    const renamePayload = renameSave?.[1] as {
      session?: { title?: string; id?: string };
    };
    expect(renamePayload.session?.id).toBe("default");
    expect(renamePayload.session?.title).toBe("重命名后");
  });

  it("createSession 多次生成的 id 唯一且合法", () => {
    useAiEntryStore.getState().createSession();
    useAiEntryStore.getState().createSession();
    const ids = Object.keys(useAiEntryStore.getState().sessions);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(SESSION_ID_RE.test(id)).toBe(true);
    }
  });

  it("loadSessions 并发调用只读一次 sessions_list", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "sessions_list")
        return Promise.resolve([
          {
            id: "one",
            title: "会话",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            messages: [],
          },
        ]);
      return Promise.resolve(null);
    });
    await Promise.all([
      useAiEntryStore.getState().loadSessions(),
      useAiEntryStore.getState().loadSessions(),
    ]);
    const listCalls = invokeMock.mock.calls.filter(
      (c) => c[0] === "sessions_list",
    );
    expect(listCalls).toHaveLength(1);
    expect(useAiEntryStore.getState().activeSessionId).toBe("one");
  });

  it("切换会话清 pendingConfirm，回复不串到新会话", async () => {
    useAiEntryStore.setState({
      pendingConfirm: { text: "x", kind: "view", summary: "" },
    });
    useAiEntryStore.getState().switchSession("default");
    expect(useAiEntryStore.getState().pendingConfirm).toBeNull();

    const replyHolder: { resolve: (value: unknown) => void } = {
      resolve: () => {},
    };
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "list_config_snapshots") return Promise.resolve([]);
      if (cmd === "load_config") return Promise.resolve(null);
      if (cmd === "run_agent_turn")
        return new Promise((resolve) => {
          replyHolder.resolve = resolve;
        });
      return Promise.resolve(null);
    });
    useAiEntryStore.getState().requestSubmit("你好");
    await vi.waitFor(() =>
      expect(
        invokeMock.mock.calls.some((c) => c[0] === "run_agent_turn"),
      ).toBe(true),
    );
    useAiEntryStore.getState().createSession();
    const newId = useAiEntryStore.getState().activeSessionId;
    replyHolder.resolve({
      text: "收到。",
      turns: 1,
      toolCalls: [], citations: [], warnings: [], turnId: "turn-test",
    });
    await vi.waitFor(() => {
      expect(
        useAiEntryStore.getState().sessions.default.messages.length,
      ).toBe(2);
    });
    expect(selectActiveSessionMessages(useAiEntryStore.getState())).toHaveLength(
      0,
    );
    expect(useAiEntryStore.getState().sessions[newId].messages).toHaveLength(0);
  });

  it("loadSessions 水合已有会话并切到最近更新的", async () => {
    const older = {
      id: "older",
      title: "旧会话",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      messages: [],
    };
    const newer = {
      id: "newer",
      title: "新会话",
      createdAt: "2026-01-02T00:00:00.000Z",
      updatedAt: "2026-01-03T00:00:00.000Z",
      messages: [{ id: "m1", role: "user", content: "hi" }],
    };
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "sessions_list") return Promise.resolve([older, newer]);
      return Promise.resolve(null);
    });

    await useAiEntryStore.getState().loadSessions();
    const s = useAiEntryStore.getState();
    expect(Object.keys(s.sessions).sort()).toEqual(["newer", "older"]);
    expect(s.activeSessionId).toBe("newer");
    expect(selectActiveSessionMessages(s)).toHaveLength(1);
  });

  it("loadSessions 有 default 也优先恢复最近更新的会话", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "sessions_list")
        return Promise.resolve([
          {
            id: "default",
            title: "新对话",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            messages: [],
          },
          {
            id: "recent",
            title: "最近会话",
            createdAt: "2026-01-02T00:00:00.000Z",
            updatedAt: "2026-01-02T00:00:00.000Z",
            messages: [],
          },
        ]);
      return Promise.resolve(null);
    });
    await useAiEntryStore.getState().loadSessions();
    expect(useAiEntryStore.getState().activeSessionId).toBe("recent");
  });

  it("loadSessions 空列表保留默认会话", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "sessions_list") return Promise.resolve([]);
      return Promise.resolve(null);
    });
    await useAiEntryStore.getState().loadSessions();
    const s = useAiEntryStore.getState();
    expect(Object.keys(s.sessions)).toEqual(["default"]);
    expect(s.activeSessionId).toBe("default");
  });

  it("loadSessions 跳过非法 id 的条目", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "sessions_list")
        return Promise.resolve([
          {
            id: "../evil",
            title: "坏会话",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            messages: [],
          },
        ]);
      return Promise.resolve(null);
    });
    await useAiEntryStore.getState().loadSessions();
    expect(Object.keys(useAiEntryStore.getState().sessions)).toEqual(["default"]);
  });
});
