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

vi.mock("../hooks/useConfig", () => ({
  reloadAppConfig: () => {},
  saveAppConfig: () => Promise.resolve(),
  WRITE_TOOLS: new Set(["patch_config", "patch_data_surface"]),
}));

import {
  useAiEntryStore,
  __resetAiSession,
  type AgentSession,
} from "../hooks/useAiEntry";
import { useStore } from "../stores/index";
import { useEditorStore } from "../stores/editorStore";
import { createRootLeaf } from "../lib/paneTree";
import { setEditorView } from "../editors/editorRef";
import {
  makeEvidenceUnit,
  makeSourceRef,
  type EvidenceUnit,
} from "../lib/agent/evidence";

function resetStores(): void {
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
    evidenceCards: [],
    evidenceLoading: false,
  });
  useStore.setState({
    tabs: {},
    activeTabId: null,
    paneRoot: createRootLeaf(),
    focusedPaneId: "main",
    lastTabsPaneId: "main",
    fullscreenPaneId: null,
  });
  setEditorView("main", null);
  useEditorStore.getState().setConfig({ aiConfirmDensity: "never" });
}

function openDocWithHandle(): { tabId: string } {
  useStore.getState().openFile("/tmp/evidence.md", "# 标题\n\n正文段落。");
  const tabId = useStore.getState().activeTabId;
  if (!tabId) throw new Error("openFile 未激活页签");
  useStore.setState((state) => ({
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...state.tabs[tabId],
        documentHandle: {
          id: "h-1",
          canonicalPath: "/tmp/evidence.md",
          identity: "dev:1",
          revision: "rev-1",
          readonly: true,
        },
      },
    },
  }));
  return { tabId };
}

function mockAgentInvoke(savedSessions: AgentSession[]): void {
  invokeMock.mockImplementation(
    (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "list_config_snapshots") return Promise.resolve([]);
      if (cmd === "load_config") return Promise.resolve({});
      if (cmd === "run_agent_turn") {
        return Promise.resolve({ text: "好的。", turns: 1, toolCalls: [], citations: [], warnings: [], turnId: "turn-test" });
      }
      if (cmd === "sessions_save") {
        if (args?.session) savedSessions.push(args.session as AgentSession);
        return Promise.resolve(null);
      }
      return Promise.resolve(null);
    },
  );
}

describe("useAiEntry — 快照冻结与证据包发送", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    resetStores();
  });

  it("提交瞬间冻结快照并随用户消息与会话持久化，编辑后 baseRevision 不变", async () => {
    const savedSessions: AgentSession[] = [];
    mockAgentInvoke(savedSessions);
    const { tabId } = openDocWithHandle();

    useAiEntryStore.getState().requestSubmit("这段说明了什么？");

    const state = useAiEntryStore.getState();
    const session = state.sessions[state.activeSessionId];
    const user = session.messages.find((m) => m.role === "user");
    expect(user).toBeTruthy();
    expect(user?.snapshot).toBeTruthy();
    expect(user?.snapshot).toMatchObject({
      panelId: "main",
      tabId,
      activeTabId: tabId,
      path: "/tmp/evidence.md",
      baseRevision: "rev-1",
    });
    expect(Object.isFrozen(user?.snapshot)).toBe(true);
    expect(session.context?.baseRevision).toBe("rev-1");
    expect(
      savedSessions.some((s) => s.context?.baseRevision === "rev-1"),
    ).toBe(true);

    const replyCall = await vi.waitFor(() => {
      const call = invokeMock.mock.calls.find(
        (c) => c[0] === "run_agent_turn",
      );
      expect(call).toBeTruthy();
      return call;
    });
    const args = replyCall?.[1] as {
      messages: Array<{ role: string; content: string }>;
      evidence: Array<Record<string, unknown>>;
      turnId: string;
    };
    expect(args.messages).toHaveLength(1);
    expect(args.messages[0]).toEqual({
      role: "user",
      content: "这段说明了什么？",
    });
    expect(Array.isArray(args.evidence)).toBe(true);
    expect(args.evidence.length).toBeGreaterThan(0);
    for (const unit of args.evidence) {
      expect(Object.keys(unit).sort()).toEqual([
        "evidenceId",
        "gaps",
        "score",
        "sourceRef",
        "text",
        "unitKind",
      ]);
      expect(unit.evidenceId as string).toMatch(/^ev-/);
      expect(
        new TextEncoder().encode(unit.text as string).length,
      ).toBeLessThanOrEqual(8192);
    }
    expect(
      new TextEncoder().encode(JSON.stringify(args.evidence)).length,
    ).toBeLessThanOrEqual(40960);
    expect(args.evidence.some((u) => u.unitKind === "heading")).toBe(true);
    expect(args.evidence.some((u) => u.unitKind === "paragraph")).toBe(true);

    // 发送后再编辑文档：已存快照的 baseRevision 不变。
    useStore.getState().updateTabContent(tabId, "# 改写\n\n新内容。");
    const after = useAiEntryStore.getState();
    const afterSession = after.sessions[after.activeSessionId];
    const afterUser = afterSession.messages.find((m) => m.role === "user");
    expect(afterUser?.snapshot?.baseRevision).toBe("rev-1");
    expect(afterSession.context?.baseRevision).toBe("rev-1");
    expect(useStore.getState().tabs[tabId].content).toContain("新内容");
  });

  it("DOM 选区进入快照与证据包（selection 单元）", async () => {
    const savedSessions: AgentSession[] = [];
    mockAgentInvoke(savedSessions);
    openDocWithHandle();
    const spy = vi.spyOn(window, "getSelection").mockImplementation(
      () =>
        ({
          toString: () => "正文段落",
        }) as unknown as Selection,
    );
    try {
      useAiEntryStore.getState().requestSubmit("解释这段");
      const state = useAiEntryStore.getState();
      const user = state.sessions[state.activeSessionId].messages.find(
        (m) => m.role === "user",
      );
      expect(user?.snapshot?.beforeText).toBe("正文段落");
      const from = "# 标题\n\n正文段落。".indexOf("正文段落");
      expect(user?.snapshot?.selection).toEqual({
        from,
        to: from + "正文段落".length,
      });
      const call = await vi.waitFor(() => {
        const found = invokeMock.mock.calls.find(
          (c) => c[0] === "run_agent_turn",
        );
        expect(found).toBeTruthy();
        return found;
      });
      const args = call?.[1] as {
        evidence: EvidenceUnit[];
      };
      expect(args.evidence[0].unitKind).toBe("selection");
      expect(args.evidence[0].text).toBe("正文段落");
    } finally {
      spy.mockRestore();
    }
  });
});

describe("useAiEntry — 证据卡动作", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    resetStores();
  });

  it("加载 / 保存 / 删除走 evidence_* 命令并刷新列表，不触索引命令", async () => {
    const cards: EvidenceUnit[] = [];
    invokeMock.mockImplementation(
      (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === "evidence_list") return Promise.resolve([...cards]);
        if (cmd === "evidence_save") {
          const unit = args?.unit as EvidenceUnit;
          cards.push(unit);
          return Promise.resolve(unit);
        }
        if (cmd === "evidence_delete") {
          const id = args?.id as string;
          const idx = cards.findIndex((c) => c.evidenceId === id);
          if (idx >= 0) cards.splice(idx, 1);
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      },
    );

    useAiEntryStore.getState().toggleAgentSidebar();
    await vi.waitFor(() => {
      expect(
        invokeMock.mock.calls.filter((c) => c[0] === "evidence_list").length,
      ).toBeGreaterThanOrEqual(1);
    });
    expect(useAiEntryStore.getState().evidenceCards).toEqual([]);

    const sourceRef = makeSourceRef({
      path: "/tmp/evidence.md",
      title: "证据笔记",
      kind: "markdown",
      revision: "rev-2",
      quote: "选中的文字",
      capturedAt: "2026-02-03T04:05:06.000Z",
    });
    const unit = makeEvidenceUnit({
      evidenceId: "ev-card-1",
      sourceRef,
      unitKind: "selection",
      text: "选中的文字",
      score: 1,
    });
    await useAiEntryStore.getState().saveEvidenceCard(unit);

    const saveCall = invokeMock.mock.calls.find(
      (c) => c[0] === "evidence_save",
    );
    expect(saveCall).toBeTruthy();
    const savedArg = (saveCall?.[1] as { unit: Record<string, unknown> }).unit;
    expect(savedArg.evidenceId).toBe("ev-card-1");
    expect(savedArg.text).toBe("选中的文字");
    expect(savedArg.revision).toBe("rev-2");
    expect(savedArg.capturedAt).toBe("2026-02-03T04:05:06.000Z");
    expect(useAiEntryStore.getState().evidenceCards).toHaveLength(1);
    expect(
      invokeMock.mock.calls.filter((c) => c[0] === "evidence_list").length,
    ).toBeGreaterThanOrEqual(2);

    await useAiEntryStore.getState().deleteEvidenceCard("ev-card-1");
    const delCall = invokeMock.mock.calls.find(
      (c) => c[0] === "evidence_delete",
    );
    expect((delCall?.[1] as { id: string }).id).toBe("ev-card-1");
    expect(useAiEntryStore.getState().evidenceCards).toEqual([]);
    expect(
      invokeMock.mock.calls.some((c) => {
        const name = String(c[0]);
        return name.includes("index") || name === "save_config";
      }),
    ).toBe(false);
  });
});
