// @vitest-environment jsdom
// bug #2078：启动布局恢复改为「骨架先上屏、内容异步逐格回填」。
// 旧实现逐文件串行 await 读盘、全读完才还原分栏树 → 恢复期白屏。
// 本测试锁死四条契约：骨架同步上屏且结构与保存 JSON 一致、内容按优先级填充
// （聚焦格先）、读盘失败清骨架页签、重复恢复不重复建签。
import { describe, it, expect, vi, beforeEach } from "vitest";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (p: string) => `asset://localhost/${p}`,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

vi.mock("../../utils/tauri", () => ({ isTauriEnv: () => true }));

import {
  applyRustConfig,
  __resetPaneRestoreGuard,
} from "../../hooks/useConfig";
import { useStore } from "../../stores/index";
import { leafCount, listLeaves } from "../../lib/paneTree";

function rustConfig(paneLayout: string | null) {
  return {
    fontSize: 17,
    headingColors: null,
    readerFontSize: 17,
    readerWidth: 1080,
    readerSkin: "paper",
    paneMode: "standard",
    paneScale: "medium",
    ollamaEndpoint: "http://localhost:11434",
    openaiEndpoint: "https://api.openai.com",
    openaiModel: "gpt-4o-mini",
    translationProvider: "ollama",
    sourceLang: "en",
    targetLang: "zh-CN",
    theme: "light",
    sidebarLeftVisible: true,
    sidebarRightVisible: false,
    sidebarLeftWidth: 220,
    sidebarRightWidth: 320,
    horizontalSplitRatio: 0.5,
    verticalSplitRatio: 0.5,
    recentFiles: [],
    scrollPositions: {},
    paneLayout,
  };
}

/** 三格布局：main(左) | branch(row) → pane-a / pane-b；聚焦 pane-b。 */
const THREE_PANE_LAYOUT = JSON.stringify({
  version: 1,
  focusedId: "pane-b",
  root: {
    type: "node",
    id: "branch-root",
    dir: "row",
    ratio: 0.5,
    children: [
      {
        type: "leaf",
        id: "main",
        tabs: ["/docs/a.md"],
        activePath: "/docs/a.md",
        editorMode: "preview",
      },
      {
        type: "node",
        id: "branch-inner",
        dir: "col",
        ratio: 0.5,
        children: [
          {
            type: "leaf",
            id: "pane-a",
            tabs: ["/docs/b.md"],
            activePath: "/docs/b.md",
            editorMode: "preview",
          },
          {
            type: "leaf",
            id: "pane-b",
            tabs: ["/docs/c.md"],
            activePath: "/docs/c.md",
            editorMode: "preview",
          },
        ],
      },
    ],
  },
});

/** 读盘结果：路径 → 内容；未登记的路径 reject（模拟文件已不在）。 */
function mockDisk(contents: Record<string, string>): void {
  invokeMock.mockImplementation((cmd: string, args?: { path?: string }) => {
    if (cmd !== "open_file_direct") return Promise.resolve(null);
    const path = args?.path ?? "";
    const content = contents[path];
    if (content === undefined) return Promise.reject(new Error("ENOENT"));
    return Promise.resolve({ content, path, file_size: content.length });
  });
}

function tabByPath(path: string) {
  return Object.values(useStore.getState().tabs).find((t) => t.path === path);
}

async function flush(times = 6): Promise<void> {
  for (let i = 0; i < times; i += 1) await Promise.resolve();
}

describe("渐进恢复布局（#2078）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useStore.getState().reset();
    __resetPaneRestoreGuard();
  });

  it("骨架页签同步上屏：restore 调用返回时 tabs 已含全部路径、树结构就位", async () => {
    mockDisk({
      "/docs/a.md": "# A",
      "/docs/b.md": "# B",
      "/docs/c.md": "# C",
    });

    // applyRustConfig 内部 void restorePaneLayout；骨架段是同步的，所以它返回后
    // 页签与分栏树已经就位。
    applyRustConfig(rustConfig(THREE_PANE_LAYOUT) as never);

    const s = useStore.getState();
    expect(leafCount(s.paneRoot)).toBe(3);
    expect(listLeaves(s.paneRoot).map((l) => l.id)).toEqual([
      "main",
      "pane-a",
      "pane-b",
    ]);
    expect(s.focusedPaneId).toBe("pane-b");
    for (const path of ["/docs/a.md", "/docs/b.md", "/docs/c.md"]) {
      expect(tabByPath(path)).toBeTruthy();
    }

    await flush();
    for (const [path, body] of [
      ["/docs/a.md", "# A"],
      ["/docs/b.md", "# B"],
      ["/docs/c.md", "# C"],
    ] as const) {
      expect(tabByPath(path)?.content).toBe(body);
    }
  });

  it("内容按优先级填充：聚焦格 pane-b 的页签最先读盘", async () => {
    mockDisk({
      "/docs/a.md": "# A",
      "/docs/b.md": "# B",
      "/docs/c.md": "# C",
    });

    applyRustConfig(rustConfig(THREE_PANE_LAYOUT) as never);
    await flush();

    const reads = invokeMock.mock.calls
      .filter((c) => c[0] === "open_file_direct")
      .map((c) => (c[1] as { path: string }).path);
    expect(reads[0]).toBe("/docs/c.md");
    expect(new Set(reads)).toEqual(
      new Set(["/docs/a.md", "/docs/b.md", "/docs/c.md"]),
    );
    for (const [path, body] of [
      ["/docs/a.md", "# A"],
      ["/docs/b.md", "# B"],
      ["/docs/c.md", "# C"],
    ] as const) {
      expect(tabByPath(path)?.content).toBe(body);
    }
  });

  it("读盘失败：骨架页签被移除，其余页签照常填充", async () => {
    mockDisk({ "/docs/a.md": "# A", "/docs/c.md": "# C" });

    applyRustConfig(rustConfig(THREE_PANE_LAYOUT) as never);
    await flush();

    expect(tabByPath("/docs/b.md")).toBeUndefined();
    expect(tabByPath("/docs/a.md")?.content).toBe("# A");
    expect(tabByPath("/docs/c.md")?.content).toBe("# C");
  });

  it("幂等：重复恢复不重复建签（守卫拦截第二次）", async () => {
    mockDisk({
      "/docs/a.md": "# A",
      "/docs/b.md": "# B",
      "/docs/c.md": "# C",
    });

    applyRustConfig(rustConfig(THREE_PANE_LAYOUT) as never);
    await flush();
    const afterFirst = Object.keys(useStore.getState().tabs).length;

    __resetPaneRestoreGuard();
    applyRustConfig(rustConfig(THREE_PANE_LAYOUT) as never);
    await flush();

    expect(Object.keys(useStore.getState().tabs).length).toBe(afterFirst);
  });
});
