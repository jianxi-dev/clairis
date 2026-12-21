import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, act, cleanup, fireEvent } from "@testing-library/react";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) =>
    `asset://localhost/${encodeURIComponent(path)}`,
}));

import ReadingRail from "../../../components/Rail/ReadingRail";
import { useStore } from "../../../stores";
import type { SearchHit } from "../../../types";
import type { WorkspaceHit } from "../../../lib/dataSources";

const ALPHA_SOURCE = {
  id: "alpha",
  name: "甲",
  roots: ["/Users/test/甲"],
  excludeGlobs: [],
  default: true,
  createdAt: "2026-01-01T00:00:00Z",
};

const BETA_SOURCE = {
  ...ALPHA_SOURCE,
  id: "beta",
  name: "乙",
  roots: ["/Users/test/乙"],
  default: false,
};

// useDataSourceScope 挂载即拉 source_list / index_status 覆盖 store 里的源，
// 不 stub 会让手动 seed 的 currentSourceId 被清成 null（搜索作用域失效）。
function mockScope(sources: Array<typeof ALPHA_SOURCE>) {
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === "source_list") return Promise.resolve(sources);
    if (cmd === "index_status") return Promise.resolve({ sources: [] });
    return Promise.resolve(null);
  });
}

const WORKSPACE_HIT: WorkspaceHit = {
  sourceId: "alpha",
  sourceName: "甲",
  docKey: "alpha::docs/a.md",
  kind: "markdown",
  title: "甲文档",
  relPath: "docs/a.md",
  folderPath: "docs",
  excerpt: "正文里出现关键词。",
  matchedIn: "content",
  score: 0.42,
};

function mockRect(el: HTMLElement, rect: Partial<DOMRect>): void {
  el.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      width: 0,
      height: 0,
      right: 0,
      bottom: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
      ...rect,
    }) as DOMRect;
}

function seed(count: number) {
  act(() => {
    useStore.getState().setRailState("pinned");
    for (let i = 0; i < count; i += 1) {
      useStore.getState().addRecentFile(`/tmp/rr${i}.md`, `文件${i}`);
    }
  });
}

function fireMove(el: HTMLElement, x: number, y: number) {
  act(() => {
    el.dispatchEvent(
      new MouseEvent("mousemove", { clientX: x, clientY: y, bubbles: true }),
    );
  });
}

beforeEach(() => {
  invokeMock.mockReset();
  useStore.getState().reset();
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("ReadingRail 触发区", () => {
  it("左半区不打开；右半区 250ms 打开", () => {
    seed(3);
    render(<ReadingRail onOpenPath={async () => {}} />);
    const row = document.querySelector<HTMLElement>(
      '[data-testid="rail-item"]',
    );
    expect(row).not.toBeNull();
    mockRect(row!, { left: 0, top: 0, width: 240, height: 32 });

    fireMove(row!, 50, 16);
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(useStore.getState().preview).toBeNull();

    fireMove(row!, 200, 16);
    act(() => {
      vi.advanceTimersByTime(249);
    });
    expect(useStore.getState().preview).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(useStore.getState().preview).not.toBeNull();
  });

  it("右半区打开后，移到左半区关闭（未钉住）", () => {
    seed(3);
    render(<ReadingRail onOpenPath={async () => {}} />);
    const row = document.querySelector<HTMLElement>(
      '[data-testid="rail-item"]',
    );
    mockRect(row!, { left: 0, top: 0, width: 240, height: 32 });

    fireMove(row!, 200, 16);
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(useStore.getState().preview).not.toBeNull();

    fireMove(row!, 50, 16);
    expect(useStore.getState().preview).toBeNull();
  });

  it("钉住后移到左半区不关闭", () => {
    seed(3);
    render(<ReadingRail onOpenPath={async () => {}} />);
    const row = document.querySelector<HTMLElement>(
      '[data-testid="rail-item"]',
    );
    mockRect(row!, { left: 0, top: 0, width: 240, height: 32 });

    fireMove(row!, 200, 16);
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(useStore.getState().preview).not.toBeNull();

    act(() => {
      useStore.getState().togglePreviewPin();
    });
    fireMove(row!, 50, 16);
    expect(useStore.getState().preview).not.toBeNull();
  });
});

describe("ReadingRail 列表回顶", () => {
  it("切换密度后滚动位置回到顶部", () => {
    seed(10);
    render(<ReadingRail onOpenPath={async () => {}} />);
    const scroll = document.querySelector<HTMLElement>(
      '[data-testid="rail-scroll"]',
    );
    expect(scroll).not.toBeNull();
    act(() => {
      scroll!.scrollTop = 200;
    });
    expect(scroll!.scrollTop).toBe(200);

    act(() => {
      useStore.getState().setRailDensity("compact");
    });
    expect(scroll!.scrollTop).toBe(0);
  });

  it("切换布局后滚动位置回到顶部", () => {
    seed(10);
    render(<ReadingRail onOpenPath={async () => {}} />);
    const scroll = document.querySelector<HTMLElement>(
      '[data-testid="rail-scroll"]',
    );
    act(() => {
      scroll!.scrollTop = 150;
    });
    act(() => {
      useStore.getState().setRailLayout("tabs");
    });
    expect(scroll!.scrollTop).toBe(0);
  });

  it("切换筛选 chip 后滚动位置回到顶部", () => {
    seed(10);
    render(<ReadingRail onOpenPath={async () => {}} />);
    act(() => {
      useStore.getState().setRailSection("category");
    });
    const scroll = document.querySelector<HTMLElement>(
      '[data-testid="rail-scroll"]',
    );
    act(() => {
      scroll!.scrollTop = 120;
    });
    act(() => {
      useStore.getState().setRailChip("markdown");
    });
    expect(scroll!.scrollTop).toBe(0);
  });
});

const SEARCH_HITS: SearchHit[] = [
  {
    path: "/tmp/Documents/架构笔记.md",
    title: "架构笔记",
    openedAt: new Date().toISOString(),
    excerpt: "…正文片段包含关键词…",
    matchedIn: "content",
  },
  {
    path: "/tmp/Documents/会议纪要.md",
    title: "会议纪要",
    openedAt: new Date(Date.now() - 10 * 86_400_000).toISOString(),
    excerpt: "关键词出现在这里。",
    matchedIn: "content",
  },
  {
    path: "/tmp/Desktop/页面.html",
    title: "页面",
    openedAt: new Date().toISOString(),
    excerpt: "HTML 里的关键词。",
    matchedIn: "content",
  },
];

function mockSearch(hits: SearchHit[] = SEARCH_HITS) {
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === "source_list") return Promise.resolve([]);
    if (cmd === "index_status") return Promise.resolve({ sources: [] });
    return cmd === "search_documents"
      ? Promise.resolve(hits)
      : Promise.resolve(null);
  });
}

function runSearch(query: string) {
  act(() => {
    useStore.getState().setRailQuery(query);
  });
  act(() => {
    vi.advanceTimersByTime(300);
  });
}

async function flushSearch() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function searchRows(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      '[data-testid="rail-search-results"] [data-testid="rail-item"]',
    ),
  );
}

describe("ReadingRail 本机检索", () => {
  it("去抖 300ms 后才调用，命中片段渲染高亮", async () => {
    mockSearch();
    seed(0);
    render(<ReadingRail onOpenPath={async () => {}} />);

    act(() => {
      useStore.getState().setRailQuery("关键词");
    });
    expect(invokeMock).not.toHaveBeenCalledWith(
      "search_documents",
      expect.anything(),
    );
    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(invokeMock).not.toHaveBeenCalledWith(
      "search_documents",
      expect.anything(),
    );
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(invokeMock).toHaveBeenCalledWith("search_documents", {
      query: "关键词",
      limit: 30,
    });
    await flushSearch();

    const marks = document.querySelectorAll(
      '[data-testid="rail-search-results"] [data-testid="rail-hit"]',
    );
    expect(marks.length).toBeGreaterThan(0);
    expect(marks[0].textContent).toBe("关键词");
  });

  it("类型筛选只保留该类型条目", async () => {
    mockSearch();
    seed(0);
    render(<ReadingRail onOpenPath={async () => {}} />);
    runSearch("关键词");
    await flushSearch();
    expect(searchRows()).toHaveLength(3);

    const chip = document.querySelector<HTMLElement>(
      '[data-testid="rail-search-results"] [data-testid="rail-chip"][data-chip="markdown"]',
    );
    expect(chip).not.toBeNull();
    act(() => {
      fireEvent.click(chip!);
    });

    const rows = searchRows();
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.getAttribute("data-kind")).toBe("markdown");
    }
  });

  it("时间筛选：今天只保留今日条目", async () => {
    mockSearch();
    seed(0);
    render(<ReadingRail onOpenPath={async () => {}} />);
    runSearch("关键词");
    await flushSearch();

    const today = document.querySelector<HTMLElement>(
      '[data-testid="rail-search-results"] [data-testid="rail-search-time"][data-time="today"]',
    );
    expect(today).not.toBeNull();
    act(() => {
      fireEvent.click(today!);
    });

    const paths = searchRows().map((r) => r.getAttribute("data-rail-path"));
    expect(paths).toContain("/tmp/Documents/架构笔记.md");
    expect(paths).toContain("/tmp/Desktop/页面.html");
    expect(paths).not.toContain("/tmp/Documents/会议纪要.md");
  });

  it("无命中时显示空态", async () => {
    mockSearch([]);
    seed(0);
    render(<ReadingRail onOpenPath={async () => {}} />);
    runSearch("关键词");
    await flushSearch();

    expect(
      document.querySelector('[data-testid="rail-search-empty"]'),
    ).not.toBeNull();
    expect(searchRows()).toHaveLength(0);
  });
});

describe("ReadingRail 源内检索", () => {
  const BETA_HIT: WorkspaceHit = {
    ...WORKSPACE_HIT,
    sourceId: "beta",
    sourceName: "乙",
    relPath: "b.md",
    docKey: "beta::b.md",
  };

  function mockWorkspace(hits: WorkspaceHit[]) {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "source_list") return Promise.resolve([ALPHA_SOURCE, BETA_SOURCE]);
      if (cmd === "index_status") return Promise.resolve({ sources: [] });
      return cmd === "workspace_search"
        ? Promise.resolve(hits)
        : Promise.resolve(null);
    });
  }

  function seedSource() {
    act(() => {
      useStore.getState().setSourceList([ALPHA_SOURCE, BETA_SOURCE]);
    });
  }

  it("有源：占位为「搜索当前数据源…」并调 workspace_search", async () => {
    mockWorkspace([WORKSPACE_HIT]);
    seed(0);
    seedSource();
    render(<ReadingRail onOpenPath={async () => {}} />);

    const input = document.querySelector<HTMLInputElement>(
      '[data-testid="rail-search-input"]',
    );
    expect(input?.placeholder).toBe("搜索当前数据源…");

    act(() => {
      useStore.getState().setRailQuery("关键词");
    });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(invokeMock).toHaveBeenCalledWith("workspace_search", {
      query: "关键词",
      sourceId: "alpha",
      sourceIds: undefined,
      allSources: undefined,
      kinds: undefined,
      time: undefined,
      limit: 30,
    });
    expect(invokeMock).not.toHaveBeenCalledWith(
      "search_documents",
      expect.anything(),
    );
    await flushSearch();

    const hit = document.querySelector(
      '[data-testid="rail-workspace-hit"]',
    );
    expect(hit).not.toBeNull();
    expect(hit!.getAttribute("data-source-id")).toBe("alpha");
    expect(hit!.getAttribute("data-rel-path")).toBe("docs/a.md");
    expect(
      document.querySelector('[data-testid="rail-search-results"]')!.textContent,
    ).toContain("数据源检索");
  });

  it("全部数据源：占位为「搜索全部数据源…」且按源名分组", async () => {
    mockWorkspace([WORKSPACE_HIT, BETA_HIT]);
    seed(0);
    seedSource();
    act(() => {
      useStore.getState().setCurrentSourceId("all");
    });
    render(<ReadingRail onOpenPath={async () => {}} />);

    const input = document.querySelector<HTMLInputElement>(
      '[data-testid="rail-search-input"]',
    );
    expect(input?.placeholder).toBe("搜索全部数据源…");

    act(() => {
      useStore.getState().setRailQuery("关键词");
    });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(invokeMock).toHaveBeenCalledWith(
      "workspace_search",
      expect.objectContaining({ allSources: true }),
    );
    await flushSearch();

    const groups = document.querySelectorAll('[data-testid="rail-source-group"]');
    expect(groups).toHaveLength(2);
    expect(groups[0].getAttribute("data-source-name")).toBe("甲");
    expect(groups[1].getAttribute("data-source-name")).toBe("乙");
  });

  it("切源不改用 query：重发新作用域请求并替换旧结果（不卡检索中）", async () => {
    let call = 0;
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "source_list") return Promise.resolve([ALPHA_SOURCE, BETA_SOURCE]);
      if (cmd === "index_status") return Promise.resolve({ sources: [] });
      if (cmd !== "workspace_search") return Promise.resolve(null);
      call += 1;
      return Promise.resolve(call === 1 ? [WORKSPACE_HIT] : [BETA_HIT]);
    });
    seed(0);
    seedSource();
    render(<ReadingRail onOpenPath={async () => {}} />);

    act(() => {
      useStore.getState().setRailQuery("关键词");
    });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    await flushSearch();
    expect(invokeMock).toHaveBeenCalledWith(
      "workspace_search",
      expect.objectContaining({ sourceId: "alpha" }),
    );
    expect(
      document.querySelectorAll('[data-testid="rail-workspace-hit"]'),
    ).toHaveLength(1);

    // 切到「全部数据源」，query 不变：必须重发 allSources 请求。
    act(() => {
      useStore.getState().setCurrentSourceId("all");
    });
    expect(
      document.querySelector('[data-testid="rail-search-count"]')!.textContent,
    ).toBe("检索中…");
    act(() => {
      vi.advanceTimersByTime(300);
    });
    await flushSearch();
    expect(invokeMock).toHaveBeenCalledWith(
      "workspace_search",
      expect.objectContaining({ allSources: true }),
    );
    expect(
      document.querySelectorAll('[data-testid="rail-workspace-hit"]'),
    ).toHaveLength(1);
    expect(
      document.querySelector('[data-testid="rail-workspace-hit"]')!.getAttribute(
        "data-source-id",
      ),
    ).toBe("beta");
    expect(
      document.querySelector('[data-testid="rail-search-count"]')!.textContent,
    ).toBe("1 条");
  });

  it("无源：占位严格等于「搜索本机文件」并回退 search_documents", async () => {
    mockSearch(SEARCH_HITS);
    seed(0);
    render(<ReadingRail onOpenPath={async () => {}} />);

    const input = document.querySelector<HTMLInputElement>(
      '[data-testid="rail-search-input"]',
    );
    expect(input?.placeholder).toBe("搜索本机文件");

    act(() => {
      useStore.getState().setRailQuery("关键词");
    });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(invokeMock).toHaveBeenCalledWith("search_documents", {
      query: "关键词",
      limit: 30,
    });
    expect(invokeMock).not.toHaveBeenCalledWith(
      "workspace_search",
      expect.anything(),
    );
    await flushSearch();

    expect(
      document.querySelector('[data-testid="rail-search-results"]')!.textContent,
    ).toContain("本机检索");
    expect(
      document.querySelectorAll('[data-testid="rail-workspace-hit"]'),
    ).toHaveLength(0);
    expect(
      document.querySelectorAll('[data-testid="rail-source-group"]'),
    ).toHaveLength(0);
  });
});
