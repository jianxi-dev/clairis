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

import { useAiEntryStore, __resetAiSession } from "../hooks/useAiEntry";

const TASK = {
  id: "turn-1",
  title: "总结当前页",
  goal: "读取当前浏览器页签正文并总结",
  status: "running",
  steps: [
    {
      index: 1,
      tool: "browser_read",
      tabId: "tab-1",
      mode: "page",
      status: "ok",
      elapsedMs: 3,
    },
  ],
  tabs: ["tab-1"],
  evidenceRefs: ["ev-1"],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function reset(): void {
  __resetAiSession();
  useAiEntryStore.setState({ browserTasks: [], browserTasksLoading: false });
}

describe("浏览器任务 store", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    reset();
  });

  it("loadBrowserTasks 读取列表并落到状态", async () => {
    invokeMock.mockResolvedValueOnce([TASK]);
    await useAiEntryStore.getState().loadBrowserTasks();
    expect(invokeMock).toHaveBeenCalledWith("browser_task_list");
    const state = useAiEntryStore.getState();
    expect(state.browserTasks).toHaveLength(1);
    expect(state.browserTasks[0].id).toBe("turn-1");
    expect(state.browserTasksLoading).toBe(false);
  });

  it("loadBrowserTasks 失败时清空且 loading 复位", async () => {
    invokeMock.mockRejectedValueOnce(new Error("boom"));
    await useAiEntryStore.getState().loadBrowserTasks();
    const state = useAiEntryStore.getState();
    expect(state.browserTasks).toEqual([]);
    expect(state.browserTasksLoading).toBe(false);
  });

  it("cancelBrowserTask 调用取消并重新加载", async () => {
    invokeMock.mockResolvedValueOnce({ id: "turn-1", status: "cancelled" });
    invokeMock.mockResolvedValueOnce([{ ...TASK, status: "cancelled" }]);
    await useAiEntryStore.getState().cancelBrowserTask("turn-1");
    expect(invokeMock).toHaveBeenNthCalledWith(1, "browser_task_cancel", {
      id: "turn-1",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "browser_task_list");
    expect(useAiEntryStore.getState().browserTasks[0].status).toBe("cancelled");
  });
});
