// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import TabBar from "../components/TabBar";
import { useStore } from "../stores";
import type { Tab } from "../types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
}));

function makeTab(id: string, path: string): Tab {
  return {
    id,
    title: path.split("/").pop() ?? id,
    path,
    fileKind: "markdown",
    content: "",
    dirty: false,
    editorMode: "preview",
    scrollPos: 0,
    contentHeight: 0,
  };
}

const TABS = {
  t1: makeTab("t1", "/a.md"),
  t2: makeTab("t2", "/b.md"),
};

function renderTabBar(onReorderTabs = vi.fn()) {
  return render(
    <TabBar
      tabs={TABS}
      activeTabId="t1"
      onSwitchTab={vi.fn()}
      onCloseTab={vi.fn()}
      onReorderTabs={onReorderTabs}
    />,
  );
}

function tabEl(container: HTMLElement): HTMLElement {
  const el = container.querySelector<HTMLElement>("[data-tab-id='t1']");
  if (!el) throw new Error("tab t1 not found");
  return el;
}

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.tabDrag;
  useStore.setState({ tabDragActive: false });
});

describe("页签拖拽阈值（#2382）", () => {
  beforeEach(() => {
    useStore.setState({ tabDragActive: false });
  });

  it("单击后竖直移动 < 4px（手抖）不进入拖拽", () => {
    const { container } = renderTabBar();
    const el = tabEl(container);

    fireEvent.pointerDown(el, { button: 0, clientX: 100, clientY: 50 });
    fireEvent.pointerMove(window, { clientX: 100, clientY: 53 });

    expect(document.documentElement.dataset.tabDrag).toBeUndefined();
    expect(document.querySelector("[data-testid='tab-drag-ghost']")).toBeNull();
    expect(
      container.querySelector("[data-testid='tab-drag-placeholder']"),
    ).toBeNull();
  });

  it("水平移动 > 4px 仍进入拖拽", () => {
    const { container } = renderTabBar();
    const el = tabEl(container);

    fireEvent.pointerDown(el, { button: 0, clientX: 100, clientY: 50 });
    fireEvent.pointerMove(window, { clientX: 120, clientY: 50 });

    expect(document.documentElement.dataset.tabDrag).toBe("true");
    expect(document.querySelector("[data-testid='tab-drag-ghost']")).not.toBeNull();
  });
});
