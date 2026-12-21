import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * 源内搜索（data-sources-local-index 票 4.3 / #2935）。
 *
 * 走 e2e/mocks/tauri-mock.js 的 workspace_search / search_documents /
 * document_open_view 内存桩。夹具：
 * - window.__biaoyue_workspace_hits__：workspace_search 命中样例
 * - window.__biaoyue_search_documents__：本机检索命中样例
 * - window.__biaoyue_workspace_search_calls__：workspace_search 调用记录
 * 每态截图 + 收尾 state-coverage.json（≥4 态）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1466"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2935");
mkdirSync(ART, { recursive: true });

interface StateRow {
  state: string;
  screenshot: string;
  assertion: "passed" | "failed" | "untested";
  recorded_at: string;
  runner: string;
}
const states: StateRow[] = [];

async function record(page: Page, state: string): Promise<void> {
  const file = path.join(ART, `${state}.png`);
  await page.screenshot({ path: file });
  states.push({
    state,
    screenshot: path.relative(process.cwd(), file),
    assertion: "passed",
    recorded_at: new Date().toISOString(),
    runner: `${process.env.USER ?? "unknown"}@${process.env.HOSTNAME ?? "unknown"}`,
  });
}

test.afterAll(() => {
  const byState = new Map<string, StateRow>();
  for (const row of states) byState.set(row.state, row);
  writeFileSync(
    path.join(ART, "state-coverage.json"),
    `${JSON.stringify({ task: "2935-data-sources-search", states: [...byState.values()] }, null, 2)}\n`,
  );
});

const ALPHA = {
  id: "alpha",
  name: "甲",
  roots: ["/Users/test/甲"],
  excludeGlobs: [],
  default: true,
  createdAt: "2026-01-01T00:00:00Z",
};

const BETA = {
  id: "beta",
  name: "乙",
  roots: ["/Users/test/乙"],
  excludeGlobs: [],
  createdAt: "2026-01-01T00:00:00Z",
};

const WORKSPACE_HITS = [
  {
    sourceId: "alpha",
    sourceName: "甲",
    docKey: "alpha::docs/架构笔记.md",
    kind: "markdown",
    title: "架构笔记",
    relPath: "docs/架构笔记.md",
    folderPath: "docs",
    excerpt: "…正文片段包含关键词…",
    matchedIn: "content",
    score: 0.62,
  },
  {
    sourceId: "alpha",
    sourceName: "甲",
    docKey: "alpha::docs/会议纪要.md",
    kind: "markdown",
    title: "会议纪要",
    relPath: "docs/会议纪要.md",
    folderPath: "docs",
    excerpt: "关键词出现在这里。",
    matchedIn: "content",
    score: 0.41,
  },
  {
    sourceId: "beta",
    sourceName: "乙",
    docKey: "beta::页面.html",
    kind: "html",
    title: "页面",
    relPath: "页面.html",
    folderPath: "",
    excerpt: "HTML 里的关键词。",
    matchedIn: "content",
    score: 0.33,
  },
];

const LOCAL_HITS = [
  {
    path: "/Users/test/Documents/本机笔记.md",
    title: "本机笔记",
    openedAt: new Date().toISOString(),
    excerpt: "…本机正文包含关键词…",
    matchedIn: "content",
  },
];

async function boot(
  page: Page,
  seed: { sources?: unknown[]; workspaceHits?: unknown[]; localHits?: unknown[] },
): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((s) => {
    const w = window as unknown as Record<string, unknown>;
    if (Array.isArray(s.sources)) w.__biaoyue_sources__ = s.sources;
    if (Array.isArray(s.workspaceHits))
      w.__biaoyue_workspace_hits__ = s.workspaceHits;
    if (Array.isArray(s.localHits))
      w.__biaoyue_search_documents__ = s.localHits;
  }, seed);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setScene: (s: string) => void } };
      }
    ).__biaoyue_store__.getState().setScene("workspace");
  });
  // 首进自动显示已生效（4.4 / #2936）；显式展开保证起点可见，断言不变。
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { expandRail: () => void } };
      }
    ).__biaoyue_store__.getState().expandRail();
  });
  await expect(page.locator('[data-testid="rail-panel"]')).toBeVisible();
}

async function search(page: Page, query: string): Promise<void> {
  const input = page.locator('[data-testid="rail-search-input"]');
  await input.click();
  await input.fill(query);
  await expect(page.locator('[data-testid="rail-search-results"]')).toBeVisible();
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __biaoyue_workspace_search_calls__?: unknown[];
            }
          ).__biaoyue_workspace_search_calls__?.length ?? 0,
      ),
    )
    .toBeGreaterThanOrEqual(1);
}

async function workspaceCalls(page: Page): Promise<Array<Record<string, unknown>>> {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_workspace_search_calls__: Array<Record<string, unknown>>;
        }
      ).__biaoyue_workspace_search_calls__,
  );
}

async function searchDocumentsCalls(page: Page): Promise<unknown[]> {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_search_documents_calls__: unknown[];
        }
      ).__biaoyue_search_documents_calls__ ?? [],
  );
}

async function pickScope(page: Page, option: string): Promise<void> {
  await page.getByTestId("rail-source-switcher").click();
  await page.getByTestId(`rail-source-option-${option}`).click();
}

test("有源：占位「搜索当前数据源…」+ 单源命中经 document_open_view 打开", async ({
  page,
}) => {
  await boot(page, { sources: [ALPHA], workspaceHits: WORKSPACE_HITS });

  const input = page.locator('[data-testid="rail-search-input"]');
  await expect(input).toHaveAttribute("placeholder", "搜索当前数据源…");
  await record(page, "placeholder-source");

  await search(page, "关键词");
  await expect(page.getByTestId("rail-search-count")).toHaveText("2 条");
  await expect(
    page.locator('[data-testid="rail-workspace-hit"]'),
  ).toHaveCount(2);
  await expect(
    page.locator('[data-testid="rail-workspace-hit"]').first(),
  ).toHaveAttribute("data-source-id", "alpha");
  await expect(
    page.locator('[data-testid="rail-search-results"]'),
  ).toContainText("数据源检索");
  await record(page, "source-search-hits");

  const calls = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_workspace_search_calls__: Array<Record<string, unknown>>;
        }
      ).__biaoyue_workspace_search_calls__,
  );
  expect(calls).toContainEqual(
    expect.objectContaining({ query: "关键词", sourceId: "alpha" }),
  );
  expect(calls.some((c) => c.allSources === true)).toBe(false);

  await page.locator('[data-testid="rail-workspace-hit"]').first().locator("button").first().click();
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (
            window as unknown as { __biaoyue_open_view_calls__: unknown[] }
          ).__biaoyue_open_view_calls__.length,
      ),
    )
    .toBeGreaterThanOrEqual(1);
  const openCalls = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_open_view_calls__: Array<{
            sourceId: string;
            relPath: string;
          }>;
        }
      ).__biaoyue_open_view_calls__,
  );
  expect(openCalls).toContainEqual({
    sourceId: "alpha",
    relPath: "docs/架构笔记.md",
  });
  await record(page, "source-hit-opened");
});

test("全部数据源：占位「搜索全部数据源…」+ 按源名分组", async ({ page }) => {
  await boot(page, {
    sources: [ALPHA, BETA],
    workspaceHits: WORKSPACE_HITS,
  });

  await page.getByTestId("rail-source-switcher").click();
  await page.getByTestId("rail-source-option-all").click();

  const input = page.locator('[data-testid="rail-search-input"]');
  await expect(input).toHaveAttribute("placeholder", "搜索全部数据源…");

  await search(page, "关键词");
  await expect(page.getByTestId("rail-search-count")).toHaveText("3 条");
  const groups = page.locator('[data-testid="rail-source-group"]');
  await expect(groups).toHaveCount(2);
  await expect(groups.nth(0)).toHaveAttribute("data-source-name", "甲");
  await expect(groups.nth(1)).toHaveAttribute("data-source-name", "乙");
  await expect(
    groups.nth(0).locator('[data-testid="rail-workspace-hit"]'),
  ).toHaveCount(2);
  await expect(
    groups.nth(1).locator('[data-testid="rail-workspace-hit"]'),
  ).toHaveCount(1);
  await record(page, "all-sources-grouped");

  const calls = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_workspace_search_calls__: Array<Record<string, unknown>>;
        }
      ).__biaoyue_workspace_search_calls__,
  );
  expect(calls).toContainEqual(
    expect.objectContaining({ query: "关键词", allSources: true }),
  );
});

test("无源：占位严格等于「搜索本机文件」+ 回退 search_documents（无 workspace_search）", async ({
  page,
}) => {
  await boot(page, {
    sources: [],
    workspaceHits: WORKSPACE_HITS,
    localHits: LOCAL_HITS,
  });

  const input = page.locator('[data-testid="rail-search-input"]');
  await expect(input).toHaveAttribute("placeholder", "搜索本机文件");
  await record(page, "placeholder-no-source");

  await input.click();
  await input.fill("关键词");
  await expect(page.getByTestId("rail-search-count")).toHaveText("1 条");
  await expect(page.locator('[data-testid="rail-item"]').first()).toBeVisible();
  await expect(
    page.locator('[data-testid="rail-search-results"]'),
  ).toContainText("本机检索");
  await expect(
    page.locator('[data-testid="rail-workspace-hit"]'),
  ).toHaveCount(0);
  await expect(page.locator('[data-testid="rail-source-group"]')).toHaveCount(0);
  await record(page, "no-source-fallback");

  const wsCalls = await page.evaluate(
    () =>
      (
        window as unknown as { __biaoyue_workspace_search_calls__: unknown[] }
      ).__biaoyue_workspace_search_calls__ ?? [],
  );
  expect(wsCalls).toHaveLength(0);
});

test("有源：无命中显示空态", async ({ page }) => {
  await boot(page, { sources: [ALPHA], workspaceHits: WORKSPACE_HITS });

  const input = page.locator('[data-testid="rail-search-input"]');
  await input.click();
  await input.fill("不存在的词");
  await expect(page.getByTestId("rail-search-empty")).toBeVisible();
  await expect(
    page.locator('[data-testid="rail-workspace-hit"]'),
  ).toHaveCount(0);
  await record(page, "source-search-empty");
});

test("切源不改用 query：重发新作用域请求，旧结果不残留且不停在「检索中…」", async ({
  page,
}) => {
  await boot(page, {
    sources: [ALPHA, BETA],
    workspaceHits: WORKSPACE_HITS,
    localHits: LOCAL_HITS,
  });

  await search(page, "关键词");
  await expect(page.getByTestId("rail-search-count")).toHaveText("2 条");
  await expect(
    page.locator('[data-testid="rail-workspace-hit"]'),
  ).toHaveCount(2);
  await expect(
    page.locator('[data-testid="rail-workspace-hit"]').first(),
  ).toHaveAttribute("data-source-id", "alpha");
  await record(page, "scope-switch-before");

  // 单源 → 全部数据源：query 不变，必须重发 allSources 请求。
  await pickScope(page, "all");
  await expect(page.getByTestId("rail-search-count")).toHaveText("检索中…");
  await expect
    .poll(async () => (await workspaceCalls(page)).length)
    .toBeGreaterThanOrEqual(2);
  await expect(page.getByTestId("rail-search-count")).toHaveText("3 条");
  await expect(
    page.locator('[data-testid="rail-workspace-hit"]'),
  ).toHaveCount(3);
  await expect(page.locator('[data-testid="rail-source-group"]')).toHaveCount(2);
  await record(page, "scope-switch-all");

  // 全部数据源 → 无源：query 不变，必须回退 search_documents，且不残留源命中。
  const callsBefore = (await searchDocumentsCalls(page)).length;
  await expect(page.getByTestId("rail-search-input")).toHaveAttribute(
    "placeholder",
    "搜索全部数据源…",
  );
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setSourceList: (s: unknown[]) => void };
        };
      }
    ).__biaoyue_store__.getState().setSourceList([]);
  });
  await expect(page.getByTestId("rail-search-input")).toHaveAttribute(
    "placeholder",
    "搜索本机文件",
  );
  await expect(page.getByTestId("rail-search-count")).toHaveText("检索中…");
  await expect
    .poll(async () => (await searchDocumentsCalls(page)).length)
    .toBeGreaterThan(callsBefore);
  await expect(page.getByTestId("rail-search-count")).toHaveText("1 条");
  await expect(
    page.locator('[data-testid="rail-workspace-hit"]'),
  ).toHaveCount(0);
  await expect(page.locator('[data-testid="rail-source-group"]')).toHaveCount(0);
  await expect(
    page.locator('[data-testid="rail-search-results"]'),
  ).toContainText("本机检索");
  await record(page, "scope-switch-no-source");
});

test("⌘P 全局搜索行为不变（仍开快速打开，不触发源内检索）", async ({
  page,
}) => {
  await boot(page, { sources: [ALPHA], workspaceHits: WORKSPACE_HITS });

  await page.keyboard.press("Meta+p");
  await expect(page.locator('[data-testid="quick-open"]')).toBeVisible();
  await expect(
    page.locator('[data-testid="quick-open-input"]'),
  ).toBeFocused();
  await record(page, "quick-open-global");

  const wsCalls = await page.evaluate(
    () =>
      (
        window as unknown as { __biaoyue_workspace_search_calls__: unknown[] }
      ).__biaoyue_workspace_search_calls__ ?? [],
  );
  expect(wsCalls).toHaveLength(0);
});
