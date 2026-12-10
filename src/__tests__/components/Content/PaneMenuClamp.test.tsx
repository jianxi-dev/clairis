// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, cleanup, fireEvent, waitFor, act } from "@testing-library/react";
import PaneTreeView from "../../../components/Content/PaneTreeView";
import { useStore } from "../../../stores/index";
import type { Tab } from "../../../types";

function tab(id: string, title: string): Tab {
  return {
    id,
    title,
    path: `/lib/${title}`,
    fileKind: "markdown",
    content: "",
    dirty: false,
    editorMode: "preview",
    scrollPos: 0,
    contentHeight: 0,
  };
}

function rect(over: Partial<DOMRect>): DOMRect {
  return {
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    x: 0,
    y: 0,
    toJSON: () => ({}),
    ...over,
  } as DOMRect;
}

/**
 * 视口 1000×800；格容器右缘 900（模拟窗口右缘还有 100px 余量，但格本身
 * 只到 900）。按钮宽 24，贴容器右缘：left = 900 - 24 = 876。
 * 菜单面板宽 200、高 120。
 */
const VIEW_W = 1000;
const VIEW_H = 800;
const PANE_RIGHT = 900;
const BTN_W = 24;
const MENU_W = 200;
const MENU_H = 120;
const MARGIN = 8;

function installGeometry(): void {
  Object.defineProperty(window, "innerWidth", {
    value: VIEW_W,
    configurable: true,
  });
  Object.defineProperty(window, "innerHeight", {
    value: VIEW_H,
    configurable: true,
  });

  const pane = document.querySelector<HTMLElement>('[data-pane-id="main"]');
  const btn = document.querySelector<HTMLElement>(
    '[data-testid="pane-menu-button"]',
  );
  const menu = document.querySelector<HTMLElement>('[data-testid="pane-menu"]');
  if (!pane || !btn || !menu) throw new Error("几何探针缺少元素");

  pane.getBoundingClientRect = () =>
    rect({ left: 0, top: 0, right: PANE_RIGHT, bottom: VIEW_H, width: PANE_RIGHT, height: VIEW_H });
  // 按钮贴格右缘
  btn.getBoundingClientRect = () =>
    rect({
      left: PANE_RIGHT - BTN_W,
      top: 0,
      right: PANE_RIGHT,
      bottom: 24,
      width: BTN_W,
      height: 24,
    });
  // 菜单面板（未定位前的占位 rect，measureMenu 只读 box.left/top/width/height）
  menu.getBoundingClientRect = () =>
    rect({ left: 0, top: 0, right: MENU_W, bottom: MENU_H, width: MENU_W, height: MENU_H });
  Object.defineProperty(menu, "offsetWidth", { value: MENU_W, configurable: true });
  Object.defineProperty(menu, "offsetHeight", { value: MENU_H, configurable: true });
}

function menuLeft(): number {
  const menu = document.querySelector<HTMLElement>('[data-testid="pane-menu"]');
  if (!menu) throw new Error("菜单未渲染");
  const raw = menu.style.left;
  return Number.parseFloat(raw);
}

/** 触发 resize 并等 measureMenu 的 rAF 落定（measureMenu 用 rAF 节流）。 */
async function remeasure(): Promise<void> {
  fireEvent(window, new Event("resize"));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

beforeEach(() => {
  useStore.setState({
    scene: "workspace",
    activeTabId: "t1",
    tabs: { t1: tab("t1", "甲文档.md") },
    paneRoot: {
      type: "leaf",
      id: "main",
      tabs: ["t1"],
      activeTabId: "t1",
      editorMode: "preview",
    },
    focusedPaneId: "main",
    fullscreenPaneId: null,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("格头 ⋯ 菜单落位（#2381 右缘溢出）", () => {
  it("按钮贴格右缘时，菜单左缘 ≤ 格右缘 - 面板宽（不被容器裁切）", async () => {
    const { container } = render(<PaneTreeView />);
    await waitFor(() =>
      expect(container.querySelector('[data-testid="pane-menu-button"]')).toBeTruthy(),
    );

    // 打开菜单前先装几何：measureMenu 在 useLayoutEffect 里跑，需要元素已在 DOM。
    fireEvent.click(container.querySelector('[data-testid="pane-menu-button"]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-testid="pane-menu"]')).toBeTruthy(),
    );

    installGeometry();
    await remeasure();
    await waitFor(() => {
      const left = menuLeft();
      expect(Number.isFinite(left)).toBe(true);
    });

    const left = menuLeft();
    // 期望：菜单右缘 = left + MENU_W ≤ PANE_RIGHT - MARGIN
    expect(left + MENU_W).toBeLessThanOrEqual(PANE_RIGHT - MARGIN);
    // 且左缘不为负
    expect(left).toBeGreaterThanOrEqual(MARGIN);
  });

  it("正常位（按钮居中）菜单中心对齐按钮，不无故左移", async () => {
    const { container } = render(<PaneTreeView />);
    await waitFor(() =>
      expect(container.querySelector('[data-testid="pane-menu-button"]')).toBeTruthy(),
    );
    fireEvent.click(container.querySelector('[data-testid="pane-menu-button"]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-testid="pane-menu"]')).toBeTruthy(),
    );

    // 按钮在 x=400，宽 24；菜单宽 200 → 中心对齐 left = 400 + 12 - 100 = 312
    const BTN_LEFT = 400;
    const pane = document.querySelector<HTMLElement>('[data-pane-id="main"]');
    const btn = document.querySelector<HTMLElement>('[data-testid="pane-menu-button"]');
    const menu = document.querySelector<HTMLElement>('[data-testid="pane-menu"]');
    if (!pane || !btn || !menu) throw new Error("几何探针缺少元素");
    pane.getBoundingClientRect = () =>
      rect({ left: 0, top: 0, right: VIEW_W, bottom: VIEW_H, width: VIEW_W, height: VIEW_H });
    btn.getBoundingClientRect = () =>
      rect({ left: BTN_LEFT, top: 0, right: BTN_LEFT + BTN_W, bottom: 24, width: BTN_W, height: 24 });
    menu.getBoundingClientRect = () =>
      rect({ left: 0, top: 0, right: MENU_W, bottom: MENU_H, width: MENU_W, height: MENU_H });
    Object.defineProperty(menu, "offsetWidth", { value: MENU_W, configurable: true });
    Object.defineProperty(menu, "offsetHeight", { value: MENU_H, configurable: true });

    await remeasure();
    await waitFor(() => expect(Number.isFinite(menuLeft())).toBe(true));

    // 中心对齐：left = btn.left + btn.width/2 - menuW/2 - box.left
    expect(menuLeft()).toBeCloseTo(BTN_LEFT + BTN_W / 2 - MENU_W / 2, 5);
  });

  it("按钮贴格左缘时，菜单左缘 ≥ 格左缘 + margin（不为负）", async () => {
    const { container } = render(<PaneTreeView />);
    await waitFor(() =>
      expect(container.querySelector('[data-testid="pane-menu-button"]')).toBeTruthy(),
    );
    fireEvent.click(container.querySelector('[data-testid="pane-menu-button"]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-testid="pane-menu"]')).toBeTruthy(),
    );

    const BTN_LEFT = 4;
    const pane = document.querySelector<HTMLElement>('[data-pane-id="main"]');
    const btn = document.querySelector<HTMLElement>('[data-testid="pane-menu-button"]');
    const menu = document.querySelector<HTMLElement>('[data-testid="pane-menu"]');
    if (!pane || !btn || !menu) throw new Error("几何探针缺少元素");
    pane.getBoundingClientRect = () =>
      rect({ left: 0, top: 0, right: PANE_RIGHT, bottom: VIEW_H, width: PANE_RIGHT, height: VIEW_H });
    btn.getBoundingClientRect = () =>
      rect({ left: BTN_LEFT, top: 0, right: BTN_LEFT + BTN_W, bottom: 24, width: BTN_W, height: 24 });
    menu.getBoundingClientRect = () =>
      rect({ left: 0, top: 0, right: MENU_W, bottom: MENU_H, width: MENU_W, height: MENU_H });
    Object.defineProperty(menu, "offsetWidth", { value: MENU_W, configurable: true });
    Object.defineProperty(menu, "offsetHeight", { value: MENU_H, configurable: true });

    await remeasure();
    await waitFor(() => expect(Number.isFinite(menuLeft())).toBe(true));

    expect(menuLeft()).toBeGreaterThanOrEqual(MARGIN);
  });
});
