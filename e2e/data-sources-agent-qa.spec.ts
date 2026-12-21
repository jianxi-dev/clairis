import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * 工作区问答端到端（data-sources-local-index 5.2 / #2938）：
 * 单源作用域提问 → 引用 chip 单源隔离 → 点击经 document_open_view 打开并定位；
 * 未知锚点降级顶部 + 单条提示；显式全源 / 无源回退。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1467"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2938");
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
    `${JSON.stringify({ task: "2938-data-sources-agent-qa", states: [...byState.values()] }, null, 2)}\n`,
  );
});

const ALPHA = {
  id: "alpha",
  name: "甲",
  roots: ["/Users/test/alpha"],
  excludeGlobs: [],
  default: true,
  createdAt: "2026-01-01T00:00:00Z",
};

const BETA = {
  id: "beta",
  name: "乙",
  roots: ["/Users/test/beta"],
  excludeGlobs: [],
  createdAt: "2026-01-01T00:00:00Z",
};

const CONTENTS = {
  "/Users/test/alpha/说明.md": "# 说明\n\n资料树根层文件。",
  "/Users/test/beta/乙说明.md": "# 乙说明\n\n第二个源的文件。",
};

interface QaFixture {
  citations: Array<{
    sourceId: string;
    relPath: string;
    kind: string;
    locator: Record<string, unknown>;
    quote: string;
  }>;
  unknownAnchor?: boolean;
}

async function boot(
  page: Page,
  seed: {
    sources?: unknown[];
    qa?: QaFixture;
    contents?: Record<string, string>;
  },
): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((s) => {
    const w = window as unknown as Record<string, unknown>;
    if (Array.isArray(s.sources)) w.__biaoyue_sources__ = s.sources;
    if (s.qa) w.__biaoyue_source_qa__ = s.qa;
    w.__biaoyue_source_contents__ = s.contents ?? {
      "/Users/test/alpha/说明.md": "# 说明\n\n资料树根层文件。",
      "/Users/test/beta/乙说明.md": "# 乙说明\n\n第二个源的文件。",
    };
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
  await page.evaluate(() => {
    (
      window as unknown as { __biaoyue_store__: { getState: () => void } }
    ).__biaoyue_store__.getState();
  });
}

async function openSidebar(page: Page): Promise<void> {
  await page.locator('[data-testid="pane-toggle-right"]').click();
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
}

async function ask(page: Page, question: string): Promise<void> {
  const before = await page
    .locator("[data-ai-message][data-role='assistant']")
    .count();
  await page.locator("[data-ai-input]").fill(question);
  await page.locator("[data-ai-send]").click();
  const confirm = page.locator("[data-ai-confirm-ok]");
  await expect
    .poll(async () => {
      if (await confirm.isVisible().catch(() => false)) return "confirm";
      const n = await page
        .locator("[data-ai-message][data-role='assistant']")
        .count();
      return n > before ? "done" : "pending";
    })
    .not.toBe("pending");
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
  await expect
    .poll(() =>
      page.locator("[data-ai-message][data-role='assistant']").count(),
    )
    .toBeGreaterThan(before);
}

async function lastCall(page: Page) {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_agent_calls__: Array<{
            sourceId?: string;
            allSources?: boolean;
            messages: Array<{ role: string; content: string }>;
          }>;
        }
      ).__biaoyue_agent_calls__.at(-1),
  );
}

async function openViewCalls(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_open_view_calls__: unknown[] })
        .__biaoyue_open_view_calls__,
  );
}

test("单源作用域：invoke 带 sourceId，引用 chip sourceId 去重数 = 1", async ({
  page,
}) => {
  await boot(page, {
    sources: [ALPHA, BETA],
    qa: {
      citations: [
        {
          sourceId: "alpha",
          relPath: "说明.md",
          kind: "markdown",
          locator: { headingPath: ["说明"] },
          quote: "资料树根层文件。",
        },
        {
          sourceId: "alpha",
          relPath: "说明.md",
          kind: "markdown",
          locator: { headingPath: ["说明"] },
          quote: "资料树根层文件。",
        },
      ],
    },
  });
  await openSidebar(page);
  const chip = page.locator('[data-testid="agent-source-chip"]');
  await expect(chip).toBeVisible();
  await expect(chip).toHaveText("甲");

  await ask(page, "当前源讲了什么？");
  const call = await lastCall(page);
  expect(call?.sourceId).toBe("alpha");
  expect(call?.allSources).toBeUndefined();

  const ids = await page
    .locator("[data-citation-chip]")
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-citation-source-id") ?? ""),
    );
  expect(ids.length).toBeGreaterThanOrEqual(2);
  expect(new Set(ids).size).toBe(1);
  expect(ids[0]).toBe("alpha");
  await record(page, "source-scope-qa");
});

test("点击引用 chip：经 document_open_view 打开源文档并定位", async ({
  page,
}) => {
  await boot(page, {
    sources: [ALPHA],
    qa: {
      citations: [
        {
          sourceId: "alpha",
          relPath: "说明.md",
          kind: "markdown",
          locator: { headingPath: ["说明"] },
          quote: "资料树根层文件。",
        },
      ],
    },
  });
  await openSidebar(page);
  await ask(page, "源文档讲了什么？");

  await page.locator("[data-citation-chip]").first().click();
  await expect
    .poll(async () => (await openViewCalls(page)).length)
    .toBeGreaterThanOrEqual(1);
  const calls = await openViewCalls(page);
  expect(calls[0]).toMatchObject({
    sourceId: "alpha",
    relPath: "说明.md",
  });
  await expect(page.locator("[data-citation-notice]")).toHaveCount(0);
  const heading = page.locator(".preview-content h1");
  await expect(heading).toHaveCount(1);
  await expect(heading).toHaveText("说明");
  await record(page, "citation-open-located");
});

test("未知锚点：回到文档顶部 + 提示数严格 = 1（重复点击不累积）", async ({
  page,
}) => {
  await boot(page, {
    sources: [ALPHA],
    contents: {
      "/Users/test/alpha/说明.md":
        "# 说明\n\n" + "资料树根层文件。\n\n".repeat(80),
    },
    qa: {
      unknownAnchor: true,
      citations: [
        {
          sourceId: "alpha",
          relPath: "说明.md",
          kind: "markdown",
          locator: { headingPath: ["说明"] },
          quote: "资料树根层文件。",
        },
      ],
    },
  });
  await openSidebar(page);
  await ask(page, "未知锚点引用");

  const chip = page.locator("[data-citation-chip]").first();
  const scroller = page.locator(".content-scroll").first();

  // 先点开源文档（未知锚点首次点击必然降级），再滚到底部验证回顶。
  await chip.click();
  await expect(page.locator("[data-citation-notice]")).toHaveCount(1);
  await expect(page.locator("[data-citation-notice]")).toContainText(
    "未找到引用锚点",
  );
  await expect
    .poll(async () => scroller.evaluate((el) => el.scrollTop))
    .toBe(0);

  await scroller.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect
    .poll(async () => scroller.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(0);

  await chip.click();
  await expect(page.locator("[data-citation-notice]")).toHaveCount(1);
  await expect
    .poll(async () => scroller.evaluate((el) => el.scrollTop))
    .toBe(0);

  await chip.click();
  await expect(page.locator("[data-citation-notice]")).toHaveCount(1);
  await record(page, "unknown-anchor-fallback");

  await page.locator("[data-citation-notice-close]").click();
  await expect(page.locator("[data-citation-notice]")).toHaveCount(0);
});

test("显式全源：invoke 带 allSources，跨源引用 chip 可辨", async ({
  page,
}) => {
  await boot(page, {
    sources: [ALPHA, BETA],
    qa: {
      citations: [
        {
          sourceId: "alpha",
          relPath: "说明.md",
          kind: "markdown",
          locator: { headingPath: ["说明"] },
          quote: "资料树根层文件。",
        },
        {
          sourceId: "beta",
          relPath: "乙说明.md",
          kind: "markdown",
          locator: { headingPath: ["乙说明"] },
          quote: "第二个源的文件。",
        },
      ],
    },
  });
  await openSidebar(page);
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setCurrentSourceId: (id: string) => void };
        };
      }
    ).__biaoyue_store__.getState().setCurrentSourceId("all");
  });
  const chip = page.locator('[data-testid="agent-source-chip"]');
  await expect(chip).toHaveText("全部数据源");

  await ask(page, "全部源里找什么？");
  const call = await lastCall(page);
  expect(call?.allSources).toBe(true);
  expect(call?.sourceId).toBeUndefined();

  const ids = await page
    .locator("[data-citation-chip]")
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-citation-source-id") ?? ""),
    );
  expect(ids.length).toBeGreaterThanOrEqual(2);
  expect(new Set(ids)).toEqual(new Set(["alpha", "beta"]));
  await record(page, "all-sources");
});

test("无源回退：invoke 省略 sourceId / allSources，源 chip 隐藏", async ({
  page,
}) => {
  await boot(page, { sources: [] });
  await openSidebar(page);
  await expect(
    page.locator('[data-testid="agent-source-chip"]'),
  ).toHaveCount(0);

  await ask(page, "随便问问");
  const call = await lastCall(page);
  expect(call).toBeTruthy();
  expect(call).not.toHaveProperty("sourceId");
  expect(call).not.toHaveProperty("allSources");
  await record(page, "no-source-fallback");
});
