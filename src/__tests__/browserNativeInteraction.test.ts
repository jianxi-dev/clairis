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
  applyBrowserZoomDelta,
  browserZoomStep,
  getBrowserZoom,
  onBrowserZoomChange,
  scaleSelectionRect,
} from "../lib/browserHost";
import { focusBrowserTabFromBridge } from "../lib/browserTabFocus";
import { useStore } from "../stores/index";
import { useEditorStore } from "../stores/editorStore";
import { createRootLeaf, leafOfTab } from "../lib/paneTree";

function resetStore(): void {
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

describe("浏览器页签缩放（#3401）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
    resetStore();
  });

  it("applyBrowserZoomDelta：步长 0.1、0 复位、钳制 0.5..=3.0 并收敛浮点", () => {
    expect(applyBrowserZoomDelta(1, 1)).toBe(1.1);
    expect(applyBrowserZoomDelta(1, -1)).toBe(0.9);
    expect(applyBrowserZoomDelta(1, 0)).toBe(1);
    expect(applyBrowserZoomDelta(3, 1)).toBe(3);
    expect(applyBrowserZoomDelta(0.5, -1)).toBe(0.5);
    expect(applyBrowserZoomDelta(1.1, 1)).toBe(1.2);
    expect(applyBrowserZoomDelta(1.7, 0)).toBe(1);
  });

  it("browserZoomStep 记倍率、通知订阅者并调用 browser_set_zoom", async () => {
    const tabId = "zoom-tab-3401";
    const events: Array<[string, number]> = [];
    const off = onBrowserZoomChange((id, z) => events.push([id, z]));
    expect(getBrowserZoom(tabId)).toBe(1);

    await browserZoomStep(tabId, 1);
    expect(getBrowserZoom(tabId)).toBe(1.1);
    expect(events).toEqual([[tabId, 1.1]]);
    expect(invokeMock).toHaveBeenCalledWith("browser_set_zoom", {
      tabId,
      zoom: 1.1,
    });

    await browserZoomStep(tabId, 0);
    expect(getBrowserZoom(tabId)).toBe(1);
    expect(invokeMock).toHaveBeenLastCalledWith("browser_set_zoom", {
      tabId,
      zoom: 1,
    });
    off();
    await browserZoomStep(tabId, 1);
    expect(events).toEqual([[tabId, 1.1], [tabId, 1]]);
  });

  it("scaleSelectionRect 按缩放倍率换算 guest 选区 rect", () => {
    const rect = { x: 10, y: 20, w: 100, h: 30 };
    expect(scaleSelectionRect(rect, 1.5)).toEqual({
      x: 15,
      y: 30,
      w: 150,
      h: 45,
    });
    expect(scaleSelectionRect(rect, 1)).toEqual(rect);
    expect(scaleSelectionRect(rect, 0)).toEqual(rect);
    expect(scaleSelectionRect(rect, Number.NaN)).toEqual(rect);
    expect(scaleSelectionRect(null, 1.5)).toBeNull();
  });
});

describe("双浏览器页签当前页签判定（#3405）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
    resetStore();
  });

  it("focus 桥消息来自本视图 tabId 时把聚焦窗格切到该页签", () => {
    const a = useStore.getState().newBrowserTab("https://a.example/");
    useStore.getState().splitPane("row");
    const b = useStore.getState().newBrowserTab("https://b.example/");
    expect(useStore.getState().activeTabId).toBe(b);
    const leafB = leafOfTab(useStore.getState().paneRoot, b);
    expect(useStore.getState().focusedPaneId).toBe(leafB?.id);

    // 非本视图 tabId 的消息忽略
    expect(focusBrowserTabFromBridge(b, a)).toBe(false);
    expect(useStore.getState().activeTabId).toBe(b);

    expect(focusBrowserTabFromBridge(a, a)).toBe(true);
    expect(useStore.getState().activeTabId).toBe(a);
    const leafA = leafOfTab(useStore.getState().paneRoot, a);
    expect(useStore.getState().focusedPaneId).toBe(leafA?.id);
  });
});
