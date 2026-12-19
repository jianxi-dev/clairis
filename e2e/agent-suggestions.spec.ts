import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * Pending Suggestion 产出与建议卡（agent-citations-suggestions 2.6 / design §D6）。
 * 走 e2e/mocks/tauri-mock.js：建议落 localStorage（biaoyue.mock.suggestions），
 * 模拟 user-state/suggestions/<turnId>.json。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2863");
mkdirSync(ART, { recursive: true });

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openFile(
  page: Page,
  file: string,
  content: string,
  title: string,
): Promise<string> {
  const tabId = await page.evaluate(
    ([p, c, t]) => {
      const w = window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t: string) => void;
        __biaoyue_store__: { getState: () => { activeTabId: string } };
      };
      w.__biaoyue_openFile__(p, c, t);
      return w.__biaoyue_store__.getState().activeTabId;
    },
    [file, content, title],
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __biaoyue_store__: { getState: () => { scene: string } };
            }
          ).__biaoyue_store__.getState().scene,
      ),
    )
    .toBe("workspace");
  return tabId;
}

async function attachHandle(
  page: Page,
  tabId: string,
  filePath: string,
): Promise<{ id: string }> {
  return page.evaluate(
    async ([id, p]) => {
      const w = window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (
            cmd: string,
            args: Record<string, unknown>,
          ) => Promise<{ id: string }>;
        };
        __biaoyue_store__: {
          getState: () => {
            setTabDocumentHandle: (
              tabId: string,
              handle: Record<string, unknown>,
            ) => void;
          };
        };
      };
      const handle = await w.__TAURI_INTERNALS__.invoke(
        "document_open_handle",
        { path: p },
      );
      w.__biaoyue_store__.getState().setTabDocumentHandle(id, handle);
      return { id: handle.id };
    },
    [tabId, filePath],
  );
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

async function storedSuggestions(page: Page) {
  return page.evaluate(() => {
    const raw = window.localStorage.getItem("biaoyue.mock.suggestions");
    return JSON.parse(raw ?? "{}") as Record<
      string,
      {
        turnId: string;
        status: string;
        beforeText: string;
        afterText: string;
        decidedAt?: string | null;
        hunks?: Array<{ id: string; status: string }>;
      }
    >;
  });
}

const MD_PATH = "/tmp/sug/a.md";
const MD_CONTENT = "# 标题\n\n这是正文段落，用于选区与证据卡验证。";
const BEFORE = "这是正文段落，用于选区与证据卡验证。";
const AFTER = "修改后的这是正文段落，用于选区与证据卡验证。";

test("建议卡出现：before/after 等值、落用户状态模拟", async ({ page }) => {
  await boot(page);
  const tabId = await openFile(page, MD_PATH, MD_CONTENT, "建议文档");
  await attachHandle(page, tabId, MD_PATH);
  await openSidebar(page);
  await ask(page, "帮我生成改写建议");

  const card = page.locator("[data-suggestion-card]");
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute("data-suggestion-status", "pending");
  await expect(page.locator("[data-suggestion-before]")).toHaveText(BEFORE);
  await expect(page.locator("[data-suggestion-after]")).toHaveText(AFTER);

  const store = await storedSuggestions(page);
  const rec = Object.values(store)[0];
  expect(rec).toBeTruthy();
  expect(rec.beforeText).toBe(BEFORE);
  expect(rec.afterText).toBe(AFTER);
  expect(rec.status).toBe("pending");
  await page.screenshot({ path: path.join(ART, "01-suggestion-card.png") });
});

test("拒绝只改状态：无接受按钮、文档内容不变", async ({ page }) => {
  await boot(page);
  const tabId = await openFile(page, MD_PATH, MD_CONTENT, "建议文档");
  await attachHandle(page, tabId, MD_PATH);
  await openSidebar(page);
  await ask(page, "帮我生成改写建议");
  const card = page.locator("[data-suggestion-card]");
  await expect(card).toHaveCount(1);
  const contentBefore = await page.evaluate(
    ([id]) =>
      (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => { tabs: Record<string, { content: string }> };
          };
        }
      ).__biaoyue_store__.getState().tabs[id ?? ""].content,
    [tabId],
  );
  const acceptBefore = await page.locator("[data-suggestion-accept]").count();
  expect(acceptBefore).toBe(1);

  await page.locator("[data-suggestion-reject]").first().click();
  await expect(card).toHaveAttribute("data-suggestion-status", "rejected");
  await expect(page.locator("[data-suggestion-accept]")).toHaveCount(0);
  await expect(page.locator("[data-suggestion-reject]")).toHaveCount(0);

  const store = await storedSuggestions(page);
  const rec = Object.values(store)[0];
  expect(rec.status).toBe("rejected");
  expect(rec.decidedAt).toBeTruthy();
  expect(rec.hunks?.[0]?.status).toBe("rejected");

  const contentAfter = await page.evaluate(
    ([id]) =>
      (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => { tabs: Record<string, { content: string }> };
          };
        }
      ).__biaoyue_store__.getState().tabs[id ?? ""].content,
    [tabId],
  );
  expect(contentAfter).toBe(contentBefore);
  expect(contentAfter.length).toBe(contentBefore.length);
  await page.screenshot({ path: path.join(ART, "02-suggestion-rejected.png") });
});

test("刷新后建议卡从用户状态恢复", async ({ page }) => {
  await boot(page);
  const tabId = await openFile(page, MD_PATH, MD_CONTENT, "建议文档");
  await attachHandle(page, tabId, MD_PATH);
  await openSidebar(page);
  await ask(page, "帮我生成改写建议");
  await expect(page.locator("[data-suggestion-card]")).toHaveCount(1);

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: { getState: () => { setScene: (s: string) => void } };
    };
    w.__biaoyue_store__.getState().setScene("workspace");
  });
  await openSidebar(page);
  await expect(page.locator("[data-suggestion-card]")).toHaveCount(1);
  await expect(page.locator("[data-suggestion-before]")).toHaveText(BEFORE);
  await page.screenshot({ path: path.join(ART, "03-suggestion-restored.png") });
});

test("非 Markdown 文档拒绝生成建议：suggestion_markdown_only 零落盘", async ({
  page,
}) => {
  await boot(page);
  const tabId = await openFile(
    page,
    "/tmp/sug/doc.docx",
    "mock-docx",
    "Word 文档",
  );
  await attachHandle(page, tabId, "/tmp/sug/doc.docx");
  await openSidebar(page);
  await ask(page, "帮我生成修改建议");

  const last = page.locator("[data-ai-message][data-role='assistant']").last();
  await expect(last).toContainText("suggestion_markdown_only");
  await expect(page.locator("[data-suggestion-card]")).toHaveCount(0);
  expect(Object.keys(await storedSuggestions(page))).toHaveLength(0);
  await page.screenshot({ path: path.join(ART, "04-suggestion-docx-only.png") });
});
