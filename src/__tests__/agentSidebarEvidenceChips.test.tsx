// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, waitFor, cleanup } from "@testing-library/react";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async () => () => {},
}));

vi.mock("../utils/tauri", () => ({ isTauriEnv: () => false }));

vi.mock("../hooks/useDataSourceScope", () => ({
  useDataSourceScope: () => {},
}));

import { ContextChips, EvidenceCardList } from "../components/ai/AgentSidebar";
import {
  __resetAiSession,
  useAiEntryStore,
} from "../hooks/useAiEntry";
import { makeWebPageEvidence } from "../lib/agent/evidence";
import { useStore } from "../stores/index";
import { useEditorStore } from "../stores/editorStore";
import { createRootLeaf } from "../lib/paneTree";

function resetStores(): void {
  __resetAiSession();
  useAiEntryStore.setState({
    evidenceCards: [],
    evidenceLoading: false,
    attachedBrowserTabIds: [],
  });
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

function makeCard(id: string) {
  return makeWebPageEvidence({
    evidenceId: id,
    text: "示例选区文本",
    title: "示例文章",
    url: "https://example.com/article",
    sourceId: "web",
  });
}

describe("上下文 chips 去重（#3404）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
    resetStores();
    cleanup();
  });

  it("活动页签是浏览器页签时只显示 1 个 browser-tab chip，不重复 doc chip", () => {
    const tabId = useStore
      .getState()
      .newBrowserTab("https://example.com/page-1");
    const { container } = render(<ContextChips />);
    const browserChips = container.querySelectorAll(
      '[data-agent-chip="browser-tab"]',
    );
    expect(browserChips).toHaveLength(1);
    expect(
      container.querySelector('[data-browser-tab-current="true"]'),
    ).not.toBeNull();
    expect(container.querySelectorAll('[data-agent-chip="doc"]')).toHaveLength(
      0,
    );
    expect(browserChips[0].textContent).toBe(
      useStore.getState().tabs[tabId].title,
    );
  });

  it("活动页签是普通文档时仍显示 doc chip，且无 browser-tab chip", () => {
    useStore.getState().openFile("/tmp/doc-3404.md", "# 文档");
    const { container } = render(<ContextChips />);
    expect(container.querySelectorAll('[data-agent-chip="doc"]')).toHaveLength(
      1,
    );
    expect(
      container.querySelectorAll('[data-agent-chip="browser-tab"]'),
    ).toHaveLength(0);
  });
});

describe("证据卡复制引用块反馈（#3402）", () => {
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
    resetStores();
    cleanup();
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("点击复制后写入剪贴板并显示「已复制」反馈（图标/aria 同步），随后复位", async () => {
    useAiEntryStore.setState({ evidenceCards: [makeCard("ev-3402")] });
    const { container } = render(<EvidenceCardList />);
    const button = container.querySelector<HTMLButtonElement>(
      "[data-evidence-copy-quote]",
    );
    expect(button).not.toBeNull();
    expect(button!.getAttribute("aria-label")).toBe("复制引用块");
    expect(container.querySelector("[data-evidence-copy-feedback]")).toBeNull();

    fireEvent.click(button!);

    await waitFor(() => {
      expect(container.querySelector("[data-evidence-copy-feedback]")).not.toBeNull();
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(String(writeText.mock.calls[0][0])).toContain("> 示例选区文本");
    expect(
      container
        .querySelector("[data-evidence-copy-quote]")
        ?.getAttribute("data-copied"),
    ).toBe("true");
    expect(
      container
        .querySelector("[data-evidence-copy-quote]")
        ?.getAttribute("aria-label"),
    ).toBe("已复制");
    expect(container.querySelector("[data-evidence-copy-feedback]")?.textContent).toBe(
      "已复制",
    );
    const feedback = container.querySelector<HTMLElement>("[data-evidence-copy-feedback]");
    expect(feedback?.style.position).toBe("absolute");
    expect(getComputedStyle(feedback as Element).position).toBe("absolute");

    await waitFor(
      () => {
        expect(
          container.querySelector("[data-evidence-copy-feedback]"),
        ).toBeNull();
      },
      { timeout: 2500 },
    );
  });

  it("剪贴板失败时不显示成功反馈", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    useAiEntryStore.setState({ evidenceCards: [makeCard("ev-3402-fail")] });
    const { container } = render(<EvidenceCardList />);
    const button = container.querySelector<HTMLButtonElement>(
      "[data-evidence-copy-quote]",
    );
    fireEvent.click(button!);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    expect(container.querySelector("[data-evidence-copy-feedback]")).toBeNull();
    expect(
      container
        .querySelector("[data-evidence-copy-quote]")
        ?.getAttribute("data-copied"),
    ).toBeNull();
  });
});
