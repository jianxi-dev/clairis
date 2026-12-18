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
  selectActiveSessionMessages,
  useAiEntryStore,
  __resetAiSession,
} from "../hooks/useAiEntry";
import { useEditorStore } from "../stores/editorStore";
import { useStore } from "../stores/index";
import { DEFAULT_VIEW_SPEC } from "../lib/aiViewSpec";

function setDensity(density: "always" | "session-silent" | "never"): void {
  useEditorStore.getState().setConfig({ aiConfirmDensity: density });
}

function resetAll(): void {
  __resetAiSession();
  useStore.getState().reset();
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
  setDensity("session-silent");
}

describe("右侧 Agent 边栏 —— 宿主与对话历史", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
    resetAll();
  });

  it("默认单会话；开合边栏共享同一对话历史，store 是唯一真相", () => {
    const store = useAiEntryStore.getState();
    expect(store.agentSidebarOpen).toBe(false);
    expect(Object.keys(store.sessions)).toEqual(["default"]);
    expect(store.activeSessionId).toBe("default");

    useAiEntryStore
      .getState()
      .executeViewChange({ gridMode: "list" }, "view", "网格视图改为列表");
    const count = selectActiveSessionMessages(useAiEntryStore.getState()).length;
    expect(count).toBeGreaterThan(0);

    useAiEntryStore.getState().openAgentSidebar();
    expect(useAiEntryStore.getState().agentSidebarOpen).toBe(true);
    expect(selectActiveSessionMessages(useAiEntryStore.getState()).length).toBe(count);

    useAiEntryStore.getState().closeAgentSidebar();
    expect(useAiEntryStore.getState().agentSidebarOpen).toBe(false);
    expect(selectActiveSessionMessages(useAiEntryStore.getState()).length).toBe(count);
  });

  it("toggleAgentSidebar 在开/关之间切换且保留消息", () => {
    useAiEntryStore.getState().executeViewChange(
      { gridMode: "list" },
      "view",
      "网格视图改为列表",
    );
    const count = selectActiveSessionMessages(useAiEntryStore.getState()).length;

    useAiEntryStore.getState().toggleAgentSidebar();
    expect(useAiEntryStore.getState().agentSidebarOpen).toBe(true);
    useAiEntryStore.getState().toggleAgentSidebar();
    expect(useAiEntryStore.getState().agentSidebarOpen).toBe(false);
    expect(selectActiveSessionMessages(useAiEntryStore.getState()).length).toBe(count);
  });
});

describe("右侧 Agent 边栏 —— 确认卡三档", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
    resetAll();
  });

  it("session-silent：首次同类弹卡，确认后本会话同类静默", () => {
    setDensity("session-silent");

    useAiEntryStore.getState().requestApplyPreset("grid-list");
    const pending = useAiEntryStore.getState().pendingConfirm;
    expect(pending).not.toBeNull();
    expect(pending?.summary).toContain("网格视图改为列表");
    // 未确认 → 规格不动
    expect(useStore.getState().viewSpec.gridMode).toBe("grid");

    useAiEntryStore.getState().confirmPendingSubmit();
    expect(useAiEntryStore.getState().pendingConfirm).toBeNull();
    expect(useStore.getState().viewSpec.gridMode).toBe("list");

    // 同类第二次：静默执行，无确认卡
    useAiEntryStore.getState().requestApplyPreset("unread-filter");
    expect(useAiEntryStore.getState().pendingConfirm).toBeNull();
    expect(useStore.getState().viewSpec.unreadOnly).toBe(true);
  });

  it("always：每次都弹卡", () => {
    setDensity("always");
    useAiEntryStore.getState().requestApplyPreset("grid-list");
    expect(useAiEntryStore.getState().pendingConfirm).not.toBeNull();
    useAiEntryStore.getState().confirmPendingSubmit();
    useAiEntryStore.getState().requestApplyPreset("grid-group-type");
    expect(useAiEntryStore.getState().pendingConfirm).not.toBeNull();
  });

  it("never：从不弹卡，立即执行", () => {
    setDensity("never");
    useAiEntryStore.getState().requestApplyPreset("grid-list");
    expect(useAiEntryStore.getState().pendingConfirm).toBeNull();
    expect(useStore.getState().viewSpec.gridMode).toBe("list");
  });

  it("取消确认：规格保持 deep-equal（无半写状态）", () => {
    setDensity("always");
    const before = { ...useStore.getState().viewSpec };
    useAiEntryStore.getState().requestApplyPreset("grid-list");
    expect(useAiEntryStore.getState().pendingConfirm).not.toBeNull();
    useAiEntryStore.getState().cancelPendingSubmit();
    expect(useAiEntryStore.getState().pendingConfirm).toBeNull();
    expect(useStore.getState().viewSpec).toEqual(before);
    expect(useStore.getState().viewSpec).toEqual(DEFAULT_VIEW_SPEC);
  });

  it("手动改视图后再跑预设：现场值不被旧规格回滚", () => {
    setDensity("never");
    useStore.getState().setRailDensity("compact");
    useStore.getState().setPreviewSettings({ enabled: false });

    // 现场值经 captureViewSpec 合并（viewSpec 存储字段仍是旧的 card/true）
    const live = useStore.getState().captureViewSpec();
    expect(live.railDensity).toBe("compact");
    expect(live.previewEnabled).toBe(false);

    useAiEntryStore.getState().requestApplyPreset("grid-list");

    expect(useStore.getState().viewSpec.gridMode).toBe("list");
    expect(useStore.getState().viewSpec.railDensity).toBe("compact");
    expect(useStore.getState().viewSpec.previewEnabled).toBe(false);
    // 手动选择未被回滚
    expect(useStore.getState().railDensity).toBe("compact");
    expect(useStore.getState().previewSettings.enabled).toBe(false);
    expect(useStore.getState().captureViewSpec()).toEqual(
      useStore.getState().viewSpec,
    );
  });
});

describe("右侧 Agent 边栏 —— 撤销与快照", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
    resetAll();
  });

  it("撤销后视图规格与改写前严格相等", async () => {
    setDensity("never");
    const before = { ...useStore.getState().viewSpec };
    useAiEntryStore.getState().requestApplyPreset("grid-list");
    expect(useStore.getState().viewSpec.gridMode).toBe("list");
    expect(useAiEntryStore.getState().undoVisible).toBe(true);

    await useAiEntryStore.getState().runUndo();
    expect(useStore.getState().viewSpec).toEqual(before);
    expect(useAiEntryStore.getState().undoPreSpec).toBeNull();
  });

  it("快照列表最多 10 份", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "list_config_snapshots") {
        return Promise.resolve(
          Array.from({ length: 15 }, (_, i) => `settings-snap-${i}.json`),
        );
      }
      return Promise.resolve(null);
    });
    await useAiEntryStore.getState().loadSnapshots();
    expect(useAiEntryStore.getState().snapshots.length).toBe(10);
  });
});
