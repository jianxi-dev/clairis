import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * 助手回答 Markdown 渲染 + 短横线引用标记（#3135）。
 *
 * 真机反馈两条：① 模型写 `[[ev-1]]`（短横线、无冒号）时回答原样漏出文本、
 * 不可点击；② 助手回答的 `## 标题` / 列表 / 表格 / 加粗按纯文本源码显示。
 *
 * 四态：
 *   1. Markdown 结构被渲染（h2 / strong / table / li），非源码文本；
 *   2. 短横线 `[[ev-1]]` 变成可点击 chip，点击经 document_open_view 打开源文档；
 *   3. 未知 `[[ev-99]]` 不残留、不出 chip；
 *   4. 冒号形 `[[ev:1]]` / 规范形 `[[ev:ev-1]]` 继续可用（回归）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1473"}`;
const ART = path.resolve(process.cwd(), ".artifacts/3135");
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
    `${JSON.stringify({ task: "3135-agent-markdown-render", states: [...byState.values()] }, null, 2)}\n`,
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

const MARKDOWN_REPLY = [
  "## 结论摘要",
  "",
  "基于源文档的 **加粗要点** ：",
  "",
  "- 第一条要点",
  "- 第二条要点",
  "",
    "| 项目 | 说明 |",
  "| --- | --- |",
  "| 引用 | 见下 |",
  "",
  "详见 [[ev-1]] 与未知 [[ev-99]]。",
].join("\n");

async function boot(
  page: Page,
  seed: { replyText: string; citations?: unknown[] },
): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((s) => {
    const w = window as unknown as Record<string, unknown>;
    w.__biaoyue_sources__ = [
      {
        id: "alpha",
        name: "甲",
        roots: ["/Users/test/alpha"],
        excludeGlobs: [],
        default: true,
        createdAt: "2026-01-01T00:00:00Z",
      },
    ];
    w.__biaoyue_source_contents__ = {
      "/Users/test/alpha/说明.md": "# 说明\n\n资料树根层文件。",
    };
    w.__biaoyue_source_qa__ = {
      replyText: s.replyText,
      citations: s.citations ?? [
        {
          sourceId: "alpha",
          relPath: "说明.md",
          kind: "markdown",
          locator: { headingPath: ["说明"] },
          quote: "资料树根层文件。",
        },
      ],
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
  // 侧栏挂载即拉 source_list，等它把源写进 scope 后再钉到 alpha；否则
  // run_agent_turn 不带 sourceId，mock 走不到源引用分支（回落成「收到。」）。
  await openSidebar(page);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __biaoyue_store__: {
                getState: () => { sources: { length: number } };
              };
            }
          ).__biaoyue_store__.getState().sources.length,
      ),
    )
    .toBeGreaterThan(0);
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setCurrentSourceId: (id: string) => void };
        };
      }
    ).__biaoyue_store__.getState().setCurrentSourceId("alpha");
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
  // 确认卡（session-silent 首次）可能先于回答出现，先处理再等回答。
  await expect
    .poll(async () => {
      if (await page.locator("[data-ai-confirm-ok]").isVisible().catch(() => false))
        return "confirm";
      const n = await page
        .locator("[data-ai-message][data-role='assistant']")
        .count();
      return n > before ? "done" : "pending";
    })
    .not.toBe("pending");
  if (await page.locator("[data-ai-confirm-ok]").isVisible().catch(() => false))
    await page.locator("[data-ai-confirm-ok]").click();
  await expect
    .poll(() =>
      page.locator("[data-ai-message][data-role='assistant']").count(),
    )
    .toBeGreaterThan(before);
  // 等回答正文渲染出 Markdown 块（首帧可能只有空容器）。
  await expect
    .poll(async () =>
      page
        .locator("[data-ai-message][data-role='assistant']")
        .last()
        .locator(".ai-markdown > *")
        .count(),
    )
    .toBeGreaterThan(0);
}

async function openViewCalls(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_open_view_calls__: unknown[] })
        .__biaoyue_open_view_calls__,
  );
}

test("态1：助手回答的 Markdown 结构被渲染，不出源码标记", async ({ page }) => {
  await boot(page, { replyText: MARKDOWN_REPLY });

  await ask(page, "源文档讲了什么？");

  const answer = page
    .locator("[data-ai-message][data-role='assistant']")
    .last();
  await expect(answer.locator("h2")).toHaveCount(1);
  await expect(answer.locator("h2")).toHaveText("结论摘要");
  await expect(answer.locator("strong")).toHaveCount(1);
  await expect(answer.locator("table")).toHaveCount(1);
  await expect(answer.locator("li")).toHaveCount(2);
  const text = await answer.innerText();
  expect(text).not.toContain("## 结论摘要");
  expect(text).not.toContain("**加粗要点**");
  expect(text).not.toContain("| --- |");
  await record(page, "01-markdown-rendered");
});

test("态2：短横线 [[ev-1]] 渲染为 chip，点击经 document_open_view 打开源文档", async ({
  page,
}) => {
  await boot(page, { replyText: MARKDOWN_REPLY });

  await ask(page, "源文档讲了什么？");

  const answer = page
    .locator("[data-ai-message][data-role='assistant']")
    .last();
  const chip = answer.locator('[data-citation-chip="ev-1"]');
  await expect(chip).toHaveCount(1);
  await expect(chip).toBeVisible();
  await expect(chip).toHaveAttribute("data-citation-source-id", "alpha");
  await expect(chip).toHaveText("1");

  await chip.click();
  await expect
    .poll(async () => (await openViewCalls(page)).length)
    .toBeGreaterThanOrEqual(1);
  const calls = await openViewCalls(page);
  expect(calls[0]).toMatchObject({ sourceId: "alpha", relPath: "说明.md" });
  await expect(page.locator("[data-citation-notice]")).toHaveCount(0);
  await record(page, "02-chip-open-source");
});

test("态3：未知 [[ev-99]] 不残留、不出 chip", async ({ page }) => {
  await boot(page, { replyText: MARKDOWN_REPLY });

  await ask(page, "源文档讲了什么？");

  const answer = page
    .locator("[data-ai-message][data-role='assistant']")
    .last();
  const text = await answer.innerText();
  expect(text).not.toContain("[[ev-99]]");
  expect(text).not.toContain("[[ev-1]]");
  await expect(answer.locator("[data-citation-chip]")).toHaveCount(1);
  await expect(answer.locator('[data-citation-chip="ev-99"]')).toHaveCount(0);
  await record(page, "03-unknown-marker-dropped");
});

test("态4：冒号简写与规范形继续可用（回归）", async ({ page }) => {
  await boot(page, {
    replyText: "简写 [[ev:1]] 与规范 [[ev:ev-1]] 都指向同一证据。",
  });

  await ask(page, "源文档讲了什么？");

  const answer = page
    .locator("[data-ai-message][data-role='assistant']")
    .last();
  // 两个标记都归一到同一条 citation，各渲染一个 chip。
  await expect(answer.locator('[data-citation-chip="ev-1"]')).toHaveCount(2);
  const text = await answer.innerText();
  expect(text).not.toContain("[[ev:1]]");
  expect(text).not.toContain("[[ev:ev-1]]");
  await record(page, "04-colon-forms-still-work");
});
