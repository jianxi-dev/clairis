/**
 * #2380 回归：胶囊工具条二级面板互斥。
 *
 * 现象：展开一个二级面板后，悬停滑到同一工具条的另一个带面板按钮时，
 * 旧面板不收起（或多个面板同时挂着）。期望：切换瞬间旧面板立即收起，
 * 任意时刻同一 root 内只挂一个面板。
 *
 * 用注入的定时器推进 90ms 悬停延迟，断言「切换瞬间」（未推进定时器）的状态。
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

function hover(btn: Element): void {
  btn.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
}

function panelOf(root: HTMLElement, testid: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
}

describe("#2380 胶囊二级面板互斥", () => {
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

  it("悬停 A 展开后，悬停 B 的瞬间 A 面板立即收起（不留到 B 的 90ms 之后）", () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const alignBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;
    const aiBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="ai-polish"]',
    )!;

    hover(alignBtn);
    vi.advanceTimersByTime(90);
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();

    // 关键断言：pointerenter B 之后、推进定时器之前，A 面板必须已经不在 DOM。
    hover(aiBtn);
    expect(panelOf(element, "capsule-align-panel")).toBeNull();

    // B 的面板仍走 90ms 延迟展开。
    vi.advanceTimersByTime(90);
    expect(panelOf(element, "capsule-ai-panel")).not.toBeNull();
    destroy();
  });

  it("同一按钮重复悬停不闪：面板保持，不关也不重开", () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const alignBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;

    hover(alignBtn);
    vi.advanceTimersByTime(90);
    const first = panelOf(element, "capsule-align-panel");
    expect(first).not.toBeNull();

    hover(alignBtn);
    vi.advanceTimersByTime(90);
    const second = panelOf(element, "capsule-align-panel");
    expect(second).not.toBeNull();
    expect(second).toBe(first);
    destroy();
  });

  it("点开 A 面板后悬停 B：A 面板在悬停瞬间收起", () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const alignBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;
    const aiBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="ai-polish"]',
    )!;

    // 点击路径打开 A（openPanelOf 同步开）。
    alignBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();

    hover(aiBtn);
    expect(panelOf(element, "capsule-align-panel")).toBeNull();
    vi.advanceTimersByTime(90);
    expect(panelOf(element, "capsule-ai-panel")).not.toBeNull();
    destroy();
  });

  it("A 面板开着时悬停 A 再离开：面板保持（离开不自动关）", () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const alignBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;

    hover(alignBtn);
    vi.advanceTimersByTime(90);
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

  it("两条独立工具条实例：B 悬停展开时 A 的面板立即收起（跨实例同挂互斥）", () => {
    vi.useFakeTimers();
    const a = mount();
    const b = mount();
    const aAlign = a.element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;
    const bAi = b.element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="ai-polish"]',
    )!;

    hover(aAlign);
    vi.advanceTimersByTime(90);
    expect(panelOf(a.element, "capsule-align-panel")).not.toBeNull();

    hover(bAi);
    vi.advanceTimersByTime(90);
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
    hover(alignBtn);
    vi.advanceTimersByTime(90);
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(element.isConnected).toBe(false);
    destroy();
  });
});
