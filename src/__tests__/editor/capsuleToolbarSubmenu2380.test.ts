/**
 * #2380 回归：胶囊工具条二级面板互斥。
 *
 * 现象：展开一个二级面板后，滑到同一工具条的另一个带面板按钮时，旧面板不收起
 * （或多个面板同时挂着）。期望：任意时刻同一 root 内只挂一个面板。
 *
 * click-to-open 契约（第五轮）：面板只由点击打开 / 切换，hover 仅高亮。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createCapsuleToolbar,
  type CapsuleItem,
} from "../../editors/orchestration/capsule-toolbar";
import { FONT_COLORS } from "../../editors/orchestration/color-palette";

function item(id: string, overrides: Partial<CapsuleItem> = {}): CapsuleItem {
  return { id, label: id, icon: "bold", run: () => {}, ...overrides };
}

function click(btn: Element): void {
  btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

function hover(btn: Element): void {
  btn.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
}

function panelOf(root: HTMLElement, testid: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
}

describe("#2380 胶囊二级面板互斥（click-to-open）", () => {
  let parent: HTMLElement;

  beforeEach(() => {
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    vi.useRealTimers();
    parent.remove();
  });

  function mount() {
    const handle = createCapsuleToolbar(
      [item("align"), item("format-underline"), item("ai-polish")],
      [],
      () => {},
      {
        font: FONT_COLORS,
        background: FONT_COLORS,
        apply: () => {},
        current: () => ({ font: "", background: "" }),
      },
      { x: 100, y: 100 },
      { current: "left", run: () => {} },
      { run: () => {}, current: () => ({}) },
      { run: () => {} },
    );
    document.body.appendChild(handle.element);
    return handle;
  }

  it("悬停不再打开面板：pointerenter 后任意时长面板都不出现", () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const alignBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;

    hover(alignBtn);
    vi.advanceTimersByTime(500);
    expect(panelOf(element, "capsule-align-panel")).toBeNull();
    destroy();
  });

  it("点击 A 展开后，点击 B 的瞬间 A 面板立即收起", () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const alignBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;
    const aiBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="ai-polish"]',
    )!;

    click(alignBtn);
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();

    click(aiBtn);
    expect(panelOf(element, "capsule-align-panel")).toBeNull();
    expect(panelOf(element, "capsule-ai-panel")).not.toBeNull();
    destroy();
  });

  it("同一按钮重复点击作回退：面板关掉", () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const alignBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;

    click(alignBtn);
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();

    click(alignBtn);
    expect(panelOf(element, "capsule-align-panel")).toBeNull();
    destroy();
  });

  it("A 面板开着时悬停 B：A 面板保持（hover 仅高亮，不切换）", () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const alignBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;
    const aiBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="ai-polish"]',
    )!;

    click(alignBtn);
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();

    hover(aiBtn);
    vi.advanceTimersByTime(500);
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();
    expect(panelOf(element, "capsule-ai-panel")).toBeNull();
    destroy();
  });

  it("A 面板开着时悬停 A 再离开：面板保持（离开不自动关）", () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const alignBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;

    click(alignBtn);
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();

    hover(alignBtn);
    alignBtn.dispatchEvent(
      new PointerEvent("pointerleave", { bubbles: true }),
    );
    element.dispatchEvent(
      new PointerEvent("pointerleave", { bubbles: true }),
    );
    vi.advanceTimersByTime(500);
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();
    destroy();
  });

  it("两条独立工具条实例：点击 B 展开时 A 的面板立即收起（跨实例同挂互斥）", () => {
    vi.useFakeTimers();
    const a = mount();
    const b = mount();
    const aAlign = a.element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;
    const bAi = b.element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="ai-polish"]',
    )!;

    click(aAlign);
    expect(panelOf(a.element, "capsule-align-panel")).not.toBeNull();

    click(bAi);
    expect(panelOf(a.element, "capsule-align-panel")).toBeNull();
    expect(panelOf(b.element, "capsule-ai-panel")).not.toBeNull();
    a.destroy();
    b.destroy();
  });

  it("Esc / 外部 pointerdown 仍能关闭工具条", () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const alignBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;
    click(alignBtn);
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(element.isConnected).toBe(false);
    destroy();
  });
});
