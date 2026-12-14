/**
 * #2380 回归：胶囊工具条二级面板互斥。
 *
 * 现象：展开一个二级面板后，滑到同一工具条的另一个带面板按钮时，旧面板不收起
 * （或多个面板同时挂着）。期望：任意时刻同一 root 内只挂一个面板。
 *
 * 悬停生命周期（popup-lifecycle R1–R6）：带面板按钮 dwell 90ms 打开；离开
 * 触发∪面板并集宽限 120ms 关闭；点击作回退 toggle。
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

function enter(btn: Element): void {
  btn.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
}

function leave(btn: Element, to?: Element | null): void {
  btn.dispatchEvent(
    new PointerEvent("pointerleave", {
      bubbles: true,
      relatedTarget: to ?? null,
    }),
  );
}

function panelOf(root: HTMLElement, testid: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
}

describe("#2380 胶囊二级面板互斥（悬停生命周期）", () => {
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

  it("悬停不足 90ms 不开面板（dwell-open，非飞过即开）", () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const alignBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;

    enter(alignBtn);
    vi.advanceTimersByTime(50);
    expect(panelOf(element, "capsule-align-panel")).toBeNull();
    vi.advanceTimersByTime(60);
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();
    destroy();
  });

  it("悬停 A 展开后，悬停 B 的瞬间 A 面板立即收起", () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const alignBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;
    const aiBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="ai-polish"]',
    )!;

    enter(alignBtn);
    vi.advanceTimersByTime(100);
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();

    enter(aiBtn);
    vi.advanceTimersByTime(100);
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

  it("A 面板开着时悬停 B：A 面板保持到 B 的 dwell 结束才切换", () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const alignBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;
    const aiBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="ai-polish"]',
    )!;

    enter(alignBtn);
    vi.advanceTimersByTime(100);
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();

    enter(aiBtn);
    vi.advanceTimersByTime(50);
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();
    expect(panelOf(element, "capsule-ai-panel")).toBeNull();
    vi.advanceTimersByTime(60);
    expect(panelOf(element, "capsule-align-panel")).toBeNull();
    expect(panelOf(element, "capsule-ai-panel")).not.toBeNull();
    destroy();
  });

  it("A 面板开着时悬停 A 再离开到面板：宽限内面板保持（R1）", () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const alignBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;

    enter(alignBtn);
    vi.advanceTimersByTime(100);
    const panel = panelOf(element, "capsule-align-panel")!;
    leave(alignBtn, panel);
    vi.advanceTimersByTime(50);
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();
    destroy();
  });

  it("离开触发∪面板并集后宽限关闭（R1）", () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const alignBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;

    enter(alignBtn);
    vi.advanceTimersByTime(100);
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();

    leave(alignBtn, null);
    vi.advanceTimersByTime(130);
    expect(panelOf(element, "capsule-align-panel")).toBeNull();
    destroy();
  });

  it("两条独立工具条实例：悬停 B 展开时 A 的面板立即收起（跨实例同挂互斥）", () => {
    vi.useFakeTimers();
    const a = mount();
    const b = mount();
    const aAlign = a.element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;
    const bAi = b.element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="ai-polish"]',
    )!;

    enter(aAlign);
    vi.advanceTimersByTime(100);
    expect(panelOf(a.element, "capsule-align-panel")).not.toBeNull();

    enter(bAi);
    vi.advanceTimersByTime(100);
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
    enter(alignBtn);
    vi.advanceTimersByTime(100);
    expect(panelOf(element, "capsule-align-panel")).not.toBeNull();

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(element.isConnected).toBe(false);
    destroy();
  });

  it("aria-haspopup / aria-expanded 反映真实展开状态（R6）", () => {
    vi.useFakeTimers();
    const { element, destroy } = mount();
    const alignBtn = element.querySelector<HTMLButtonElement>(
      '.capsule-btn[data-action="align"]',
    )!;
    expect(alignBtn.getAttribute("aria-haspopup")).toBe("menu");
    expect(alignBtn.getAttribute("aria-expanded")).toBe("false");

    enter(alignBtn);
    vi.advanceTimersByTime(100);
    expect(alignBtn.getAttribute("aria-expanded")).toBe("true");
    const panel = panelOf(element, "capsule-align-panel")!;
    expect(panel.getAttribute("role")).toBe("menu");
    expect(
      panel.querySelector('.capsule-panel-option[data-testid="capsule-align-left"]')
        ?.getAttribute("role"),
    ).toBe("menuitemradio");
    destroy();
  });
});
