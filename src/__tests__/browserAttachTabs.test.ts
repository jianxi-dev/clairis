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
  MAX_ATTACHED_BROWSER_TABS,
  collectBrowserTurnContext,
  useAiEntryStore,
  __resetAiSession,
} from "../hooks/useAiEntry";
import { useStore } from "../stores/index";
import { useEditorStore } from "../stores/editorStore";
import { createRootLeaf } from "../lib/paneTree";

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
    suggestions: [],
    attachedBrowserTabIds: [],
  });
  useStore.setState({
    tabs: {},
    activeTabId: null,
    paneRoot: createRootLeaf(),
    focusedPaneId: "main",
    lastTabsPaneId: "main",
    fullscreenPaneId: null,
  });
  useEditorStore.getState().setConfig({ aiConfirmDensity: "never" });
}

function openBrowserTabs(count: number): string[] {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    ids.push(
      useStore.getState().newBrowserTab(`https://example.com/page-${i}`),
    );
  }
  return ids;
}

describe("浏览器页签显式附加（design D3）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
    resetStores();
  });

  it("上限常量为 5", () => {
    expect(MAX_ATTACHED_BROWSER_TABS).toBe(5);
  });

  it("附加幂等去重、取消附加移除 id", () => {
    const ids = openBrowserTabs(2);
    const store = useAiEntryStore.getState();
    expect(store.attachBrowserTab(ids[0])).toEqual({ ok: true });
    expect(store.attachBrowserTab(ids[0])).toEqual({ ok: true });
    expect(useAiEntryStore.getState().attachedBrowserTabIds).toEqual([ids[0]]);
    useAiEntryStore.getState().detachBrowserTab(ids[0]);
    expect(useAiEntryStore.getState().attachedBrowserTabIds).toEqual([]);
  });

  it("当前页签不能附加", () => {
    const ids = openBrowserTabs(2);
    const activeId = ids[ids.length - 1];
    const result = useAiEntryStore.getState().attachBrowserTab(activeId);
    expect(result.ok).toBe(false);
    expect(useAiEntryStore.getState().attachedBrowserTabIds).toEqual([]);
  });

  it("最多附加 5 个，第 6 个被拒且已附加数保持 5", () => {
    const ids = openBrowserTabs(7);
    const activeId = ids[ids.length - 1];
    const candidates = ids.filter((id) => id !== activeId);
    for (let i = 0; i < MAX_ATTACHED_BROWSER_TABS; i += 1) {
      expect(useAiEntryStore.getState().attachBrowserTab(candidates[i])).toEqual({
        ok: true,
      });
    }
    const result = useAiEntryStore
      .getState()
      .attachBrowserTab(candidates[MAX_ATTACHED_BROWSER_TABS]);
    expect(result).toEqual({
      ok: false,
      reason: "最多附加 5 个浏览器页签",
    });
    expect(useAiEntryStore.getState().attachedBrowserTabIds).toHaveLength(5);
  });

  it("prune 移除已关闭页签，clear 清空全部", () => {
    const ids = openBrowserTabs(3);
    const store = useAiEntryStore.getState();
    store.attachBrowserTab(ids[0]);
    store.attachBrowserTab(ids[1]);
    useAiEntryStore.getState().pruneAttachedBrowserTabs([ids[0], ids[2]]);
    expect(useAiEntryStore.getState().attachedBrowserTabIds).toEqual([ids[0]]);
    useAiEntryStore.getState().clearAttachedBrowserTabs();
    expect(useAiEntryStore.getState().attachedBrowserTabIds).toEqual([]);
  });

  it("collectBrowserTurnContext 只保留存活浏览器页签，排除当前并去重", () => {
    const ids = openBrowserTabs(2);
    useStore.getState().openFile("/tmp/doc.md", "# 文档");
    const docId = useStore.getState().activeTabId as string;
    const activeBrowserId = ids[1];
    const context = collectBrowserTurnContext(
      useStore.getState().tabs,
      activeBrowserId,
      [ids[0], activeBrowserId, docId, ids[0], "missing-tab"],
    );
    expect(context.browserTabs.map((t) => t.tabId)).toEqual(ids);
    expect(context.browserTabs[0]).toMatchObject({
      tabId: ids[0],
      url: "https://example.com/page-0",
    });
    expect(context.activeBrowserTabId).toBe(activeBrowserId);
    expect(context.attachedBrowserTabIds).toEqual([ids[0]]);
  });

  it("collectBrowserTurnContext 聚焦文档时当前页签为 null，已附加页签保留", () => {
    const ids = openBrowserTabs(2);
    useStore.getState().openFile("/tmp/doc.md", "# 文档");
    const docId = useStore.getState().activeTabId as string;
    const context = collectBrowserTurnContext(
      useStore.getState().tabs,
      docId,
      [ids[0], ids[1]],
    );
    expect(context.browserTabs.map((t) => t.tabId)).toEqual(ids);
    expect(context.activeBrowserTabId).toBeNull();
    expect(context.attachedBrowserTabIds).toEqual(ids);
  });

  it("collectBrowserTurnContext 附加数超过 5 时截断到 5", () => {
    const ids = openBrowserTabs(7);
    const activeId = ids[ids.length - 1];
    const context = collectBrowserTurnContext(
      useStore.getState().tabs,
      activeId,
      ids.filter((id) => id !== activeId),
    );
    expect(context.activeBrowserTabId).toBe(activeId);
    expect(context.attachedBrowserTabIds).toHaveLength(5);
    expect(context.attachedBrowserTabIds).toEqual(ids.slice(0, 5));
  });

  it("submitCore 把 browserTabs / activeBrowserTabId / attachedBrowserTabIds 传给 run_agent_turn", async () => {
    const ids = openBrowserTabs(2);
    const activeId = ids[1];
    useAiEntryStore.getState().attachBrowserTab(ids[0]);
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "list_config_snapshots") return Promise.resolve([]);
      if (cmd === "load_config") return Promise.resolve({});
      if (cmd === "run_agent_turn") {
        return Promise.resolve({
          text: "好的。",
          turns: 1,
          toolCalls: [],
          citations: [],
          warnings: [],
          turnId: "turn-test",
        });
      }
      return Promise.resolve(null);
    });

    useAiEntryStore.getState().requestSubmit("列出浏览器页签");
    await vi.waitFor(() => {
      expect(
        invokeMock.mock.calls.some((c) => c[0] === "run_agent_turn"),
      ).toBe(true);
    });
    const call = invokeMock.mock.calls.find((c) => c[0] === "run_agent_turn");
    const args = call?.[1] as {
      browserTabs: Array<{ tabId: string; title: string; url: string }>;
      activeBrowserTabId: string | null;
      attachedBrowserTabIds: string[];
    };
    expect(args.browserTabs).toHaveLength(2);
    expect(args.browserTabs.map((t) => t.tabId)).toEqual(ids);
    expect(typeof args.browserTabs[0].title).toBe("string");
    expect(args.browserTabs[0].url).toBe("https://example.com/page-0");
    expect(args.activeBrowserTabId).toBe(activeId);
    expect(args.attachedBrowserTabIds).toEqual([ids[0]]);
  });

  it("无浏览器页签时提交仍带空集合且 activeBrowserTabId 为 null", async () => {
    useStore.getState().openFile("/tmp/doc.md", "# 文档");
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "list_config_snapshots") return Promise.resolve([]);
      if (cmd === "load_config") return Promise.resolve({});
      if (cmd === "run_agent_turn") {
        return Promise.resolve({
          text: "好的。",
          turns: 1,
          toolCalls: [],
          citations: [],
          warnings: [],
          turnId: "turn-test",
        });
      }
      return Promise.resolve(null);
    });

    useAiEntryStore.getState().requestSubmit("你好");
    await vi.waitFor(() => {
      expect(
        invokeMock.mock.calls.some((c) => c[0] === "run_agent_turn"),
      ).toBe(true);
    });
    const call = invokeMock.mock.calls.find((c) => c[0] === "run_agent_turn");
    const args = call?.[1] as {
      browserTabs: unknown[];
      activeBrowserTabId: string | null;
      attachedBrowserTabIds: string[];
    };
    expect(args.browserTabs).toEqual([]);
    expect(args.activeBrowserTabId).toBeNull();
    expect(args.attachedBrowserTabIds).toEqual([]);
  });
});
