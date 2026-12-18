import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) =>
    `asset://localhost/${encodeURIComponent(path)}`,
}));

import LampPet from "../../components/LampPet";
import { deriveLampState } from "../../lib/lampPet";
import { useAiEntryStore } from "../../hooks/useAiEntry";
import type { LampPetAsset, LampPetContent } from "../../lib/extensions/bundle";

const ASSETS: LampPetAsset[] = [
  {
    id: "lamp-reading",
    path: "/tmp/lamp/reading.png",
    kind: "image",
    state: "reading",
  },
  {
    id: "lamp-ai",
    path: "/tmp/lamp/ai.png",
    kind: "image",
    state: "ai",
  },
];

const CONTENT: LampPetContent[] = [
  {
    id: "ln-read",
    type: "line",
    payload: { text: "青灯伴卷，静阅时光" },
    state: "reading",
  },
  {
    id: "ln-ai",
    type: "line",
    payload: { text: "一灯启思，为你寻光" },
    state: "ai",
  },
];

function renderPet(overrides: Record<string, unknown> = {}) {
  return render(
    <LampPet
      state="reading"
      assets={ASSETS}
      content={CONTENT}
      enabled
      motionEnabled
      skinId={null}
      {...overrides}
    />,
  );
}

describe("LampPet 渲染", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("开关开启时出现浮层并渲染当前状态素材", () => {
    renderPet();
    expect(document.querySelector("[data-lamp-pet]")).not.toBeNull();
    const img = document.querySelector(
      "[data-lamp-asset]",
    ) as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.src).toContain("reading.png");
    expect(img?.getAttribute("src")).toMatch(/^asset:\/\//);
  });

  it("开关关闭时不渲染浮层", () => {
    renderPet({ enabled: false });
    expect(document.querySelector("[data-lamp-pet]")).toBeNull();
  });

  it("素材缺失时回落内置占位（不空白、不崩溃）", () => {
    renderPet({ assets: [] });
    expect(document.querySelector("[data-lamp-fallback]")).not.toBeNull();
    expect(document.querySelector("[data-lamp-asset]")).toBeNull();
  });

  it("皮肤 id 优先于状态映射", () => {
    renderPet({
      skinId: "lamp-ai",
      state: "reading",
    });
    const img = document.querySelector(
      "[data-lamp-asset]",
    ) as HTMLImageElement | null;
    expect(img?.src).toContain("ai.png");
  });

  it("动画开启时标记 on，关闭时标记 off 且素材仍可见", () => {
    const { rerender } = renderPet({ motionEnabled: true });
    expect(document.querySelector("[data-motion='on']")).not.toBeNull();
    rerender(
      <LampPet
        state="reading"
        assets={ASSETS}
        content={CONTENT}
        enabled
        motionEnabled={false}
        skinId={null}
      />,
    );
    expect(document.querySelector("[data-motion='off']")).not.toBeNull();
    expect(document.querySelector("[data-lamp-asset]")).not.toBeNull();
  });

  it("浮层不抢焦点：触发钮无 autoFocus，容器 pointer-events 受控", () => {
    renderPet();
    const trigger = document.querySelector(
      "[data-lamp-trigger]",
    ) as HTMLButtonElement;
    expect(trigger.autofocus).toBe(false);
    expect(trigger.hasAttribute("autofocus")).toBe(false);
    const layer = document.querySelector(
      "[data-lamp-pet]",
    ) as HTMLElement | null;
    expect(layer).not.toBeNull();
    expect(layer!.dataset.pointerEvents).toBe("none");
    expect(trigger.dataset.pointerEvents).toBe("auto");
  });
});

describe("LampPet 交互", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    act(() => {
      useAiEntryStore.getState().closeAgentSidebar();
      useAiEntryStore.getState().closeOverlay();
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("点击展示当前状态的随机台词", () => {
    renderPet({ state: "ai" });
    fireEvent.click(document.querySelector("[data-lamp-trigger]")!);
    const line = document.querySelector("[data-lamp-line]");
    expect(line?.textContent).toBe("一灯启思，为你寻光");
  });

  it("台词池缺失时回落内置默认台词", () => {
    renderPet({ state: "writing", content: [] });
    fireEvent.click(document.querySelector("[data-lamp-trigger]")!);
    expect(document.querySelector("[data-lamp-line]")?.textContent).toBe(
      "灯前落笔，静待灵感",
    );
  });

  it("长按唤起既有 AI 入口", () => {
    vi.useFakeTimers();
    try {
      renderPet({ longPressMs: 50 });
      const trigger = document.querySelector("[data-lamp-trigger]")!;
      fireEvent.pointerDown(trigger, { button: 0, clientX: 10, clientY: 10 });
      act(() => {
        vi.advanceTimersByTime(60);
      });
      expect(useAiEntryStore.getState().agentSidebarOpen).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("短按不唤起 AI（只出台词）", () => {
    vi.useFakeTimers();
    try {
      renderPet({ longPressMs: 500 });
      const trigger = document.querySelector("[data-lamp-trigger]")!;
      fireEvent.pointerDown(trigger, { button: 0, clientX: 10, clientY: 10 });
      act(() => {
        vi.advanceTimersByTime(100);
      });
      fireEvent.click(trigger);
      expect(useAiEntryStore.getState().agentSidebarOpen).toBe(false);
      expect(document.querySelector("[data-lamp-line]")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("长按后松开不重复出台词", () => {
    vi.useFakeTimers();
    try {
      renderPet({ longPressMs: 50 });
      const trigger = document.querySelector("[data-lamp-trigger]")!;
      fireEvent.pointerDown(trigger, { button: 0, clientX: 10, clientY: 10 });
      act(() => {
        vi.advanceTimersByTime(60);
      });
      fireEvent.click(trigger);
      expect(document.querySelector("[data-lamp-line]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("灯谜入口出题并可判分", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "festival_riddle_next") {
        return Promise.resolve({
          id: "r1",
          question: "一轮圆圆挂天边",
          hint: null,
        });
      }
      if (cmd === "festival_riddle_judge") {
        return Promise.resolve({
          id: "r1",
          correct: true,
          score: 1,
          answeredCorrectly: true,
        });
      }
      return Promise.resolve(null);
    });
    renderPet();
    fireEvent.click(document.querySelector("[data-lamp-riddle-entry]")!);
    const question = await screen.findByText("一轮圆圆挂天边");
    expect(question).not.toBeNull();
    const input = document.querySelector(
      "[data-lamp-riddle-input]",
    ) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "月亮" } });
    fireEvent.click(document.querySelector("[data-lamp-riddle-submit]")!);
    const result = await screen.findByText(/答对了/);
    expect(result.textContent).toContain("已答对 1 题");
  });

  it("灯谜出题失败时给出提示且不崩溃", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "festival_riddle_next") {
        return Promise.reject(new Error("no riddle"));
      }
      return Promise.resolve(null);
    });
    renderPet();
    fireEvent.click(document.querySelector("[data-lamp-riddle-entry]")!);
    const result = await screen.findByText(/暂无灯谜题目/);
    expect(result).not.toBeNull();
  });
});

describe("deriveLampState 活动推导", () => {
  it("AI 打开时推导为 ai", () => {
    expect(
      deriveLampState({
        aiOpen: true,
        mediaVisible: false,
        fileKind: "markdown",
        editorMode: "preview",
      }),
    ).toBe("ai");
  });

  it("媒体可见时推导为 media", () => {
    expect(
      deriveLampState({
        aiOpen: false,
        mediaVisible: true,
        fileKind: "markdown",
        editorMode: "preview",
      }),
    ).toBe("media");
  });

  it("Markdown 编辑态推导为 writing，预览态为 reading", () => {
    expect(
      deriveLampState({
        aiOpen: false,
        mediaVisible: false,
        fileKind: "markdown",
        editorMode: "edit",
      }),
    ).toBe("writing");
    expect(
      deriveLampState({
        aiOpen: false,
        mediaVisible: false,
        fileKind: "markdown",
        editorMode: "preview",
      }),
    ).toBe("reading");
  });

  it("无活动时回落 idle", () => {
    expect(
      deriveLampState({
        aiOpen: false,
        mediaVisible: false,
        fileKind: null,
        editorMode: null,
      }),
    ).toBe("idle");
  });
});
