import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import TooltipLayer from "../../components/TooltipLayer";
import { useEditorStore } from "../../stores/editorStore";
import { popOverlay, pushOverlay } from "../../lib/overlayGate";

const DELAY_MS = 400;

function makeButton(attrs: Record<string, string>): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.textContent = "btn";
  for (const [key, value] of Object.entries(attrs))
    btn.setAttribute(key, value);
  document.body.appendChild(btn);
  return btn;
}

function hover(el: Element): void {
  fireEvent.pointerOver(el, { clientX: 120, clientY: 140, bubbles: true });
}

function tipText(): string | null {
  return document.querySelector(".app-tip")?.textContent ?? null;
}

describe("TooltipLayer 悬停提示规则", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useEditorStore.getState().setConfig({ noticeDuration: null });
  });

  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  it("普通 title 未配置时满 400ms 才出现，399ms 仍不出现", () => {
    render(<TooltipLayer />);
    const btn = makeButton({ title: "普通提示" });
    hover(btn);

    act(() => {
      vi.advanceTimersByTime(DELAY_MS - 1);
    });
    expect(tipText()).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(tipText()).toBe("普通提示");
  });

  it("配置 1.0 秒时满 1000ms 才出现", () => {
    useEditorStore.getState().setConfig({ noticeDuration: 1.0 });
    render(<TooltipLayer />);
    const btn = makeButton({ title: "普通提示" });
    hover(btn);

    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(tipText()).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(tipText()).toBe("普通提示");
  });

  it("配置低于 100ms 被钳制到 100ms", () => {
    useEditorStore.getState().setConfig({ noticeDuration: 0.05 });
    render(<TooltipLayer />);
    const btn = makeButton({ title: "普通提示" });
    hover(btn);

    act(() => {
      vi.advanceTimersByTime(99);
    });
    expect(tipText()).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(tipText()).toBe("普通提示");
  });

  it("菜单触发按钮接管 title：出现自绘胶囊且原生 title 被摘除", () => {
    render(<TooltipLayer />);
    const btn = makeButton({ title: "更多操作", "aria-haspopup": "menu" });
    hover(btn);

    act(() => {
      vi.advanceTimersByTime(DELAY_MS);
    });
    expect(tipText()).toBe("更多操作");
    expect(btn.getAttribute("title")).toBeNull();
  });

  it("aria-expanded 与显式 data-no-tip 同样被接管（不绕过自绘）", () => {
    render(<TooltipLayer />);
    const expanded = makeButton({
      title: "大纲",
      "aria-expanded": "false",
    });
    const optedOut = makeButton({ title: "页面宽度", "data-no-tip": "" });

    hover(expanded);
    act(() => {
      vi.advanceTimersByTime(DELAY_MS);
    });
    expect(tipText()).toBe("大纲");
    expect(expanded.getAttribute("title")).toBeNull();

    hover(optedOut);
    act(() => {
      vi.advanceTimersByTime(DELAY_MS);
    });
    expect(tipText()).toBe("页面宽度");
    expect(optedOut.getAttribute("title")).toBeNull();
  });

  it("嵌入式文档（iframe）的 title 是可访问名：不接管、不弹提示", () => {
    render(<TooltipLayer />);
    const frame = document.createElement("iframe");
    frame.setAttribute("title", "HTML 可视化编辑");
    frame.setAttribute("data-no-tip", "");
    document.body.appendChild(frame);

    hover(frame);
    act(() => {
      vi.advanceTimersByTime(DELAY_MS);
    });

    expect(tipText()).toBeNull();
    expect(frame.getAttribute("title")).toBe("HTML 可视化编辑");
  });

  it("动态出现的元素：pointermove 兜底接管 title（不闪原生旧样式）", () => {
    render(<TooltipLayer />);
    // 元素在指针已停留后才挂到指针下——不触发 pointerover，只触发 pointermove。
    const btn = makeButton({ title: "动态提示" });
    fireEvent.pointerMove(btn, { clientX: 120, clientY: 140, bubbles: true });

    expect(btn.getAttribute("title")).toBeNull();
    expect(btn.getAttribute("data-tip")).toBe("动态提示");

    act(() => {
      vi.advanceTimersByTime(DELAY_MS);
    });
    expect(tipText()).toBe("动态提示");
  });

  it("指针move 节流：80ms 内的重复移动不重复接管", () => {
    render(<TooltipLayer />);
    const btn = makeButton({ title: "动态提示" });
    fireEvent.pointerMove(btn, { clientX: 120, clientY: 140, bubbles: true });
    fireEvent.pointerMove(btn, { clientX: 121, clientY: 141, bubbles: true });
    expect(btn.getAttribute("title")).toBeNull();
  });

  it("指针离开会在延迟到达前取消提示", () => {
    render(<TooltipLayer />);
    const btn = makeButton({ title: "普通提示" });
    hover(btn);
    fireEvent.pointerOut(btn, { relatedTarget: document.body, bubbles: true });

    act(() => {
      vi.advanceTimersByTime(DELAY_MS);
    });
    expect(tipText()).toBeNull();
  });

  it("弹层打开时 pointerdown 不还原 title，关闭后恢复（#945）", () => {
    render(<TooltipLayer />);
    pushOverlay();
    const btn = makeButton({ title: "切换主题" });
    hover(btn);
    expect(btn.getAttribute("title")).toBeNull();

    fireEvent.pointerDown(btn, { bubbles: true });
    expect(btn.getAttribute("title")).toBeNull();

    popOverlay();
    expect(btn.getAttribute("title")).toBe("切换主题");
  });
});
