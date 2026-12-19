import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * AgentReply 结构化引用 + 引用 chip 定位/未知锚点降级 + 非法引用剥离
 * （agent-citations-suggestions 2.8 / design §D1）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2865");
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

async function sidebarText(page: Page): Promise<string> {
  return page.locator("[data-agent-sidebar]").innerText();
}

test("DOCX 合法引用 chip：展示无 [[ev: 残留，点击定位锚点节点可见", async ({
  page,
}) => {
  await boot(page);
  const tabId = await openFile(
    page,
    "/tmp/cit/a.docx",
    "mock-docx",
    "引用文档",
  );
  await attachHandle(page, tabId, "/tmp/cit/a.docx");
  await openSidebar(page);
  await ask(page, "当前文档讲了什么？");

  const chip = page.locator('[data-citation-chip="ev-1"]');
  await expect(chip).toHaveCount(1);
  await expect(chip).toBeVisible();
  expect(await sidebarText(page)).not.toContain("[[ev:");

  const blockKey = await page.evaluate(
    () =>
      (
        window as unknown as {
          FIDELITY_DOCX_STRUCTURE: Array<{ blockKey: string }>;
        }
      ).FIDELITY_DOCX_STRUCTURE[0].blockKey,
  );
  const anchor = page.locator(`[data-biaoyue-anchor="${blockKey}"]`);
  await expect(anchor).toHaveCount(1);

  await chip.click();
  await expect
    .poll(async () => {
      const rect = await anchor.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, h: window.innerHeight };
      });
      return rect.bottom > 0 && rect.top < rect.h && rect.top >= -2;
    })
    .toBe(true);
  await page.screenshot({
    path: path.join(ART, "01-citation-chip-located.png"),
  });
});

test("未知锚点 chip：回到文档顶部 + 可见提示，关闭后无残留", async ({
  page,
}) => {
  await boot(page);
  const tabId = await openFile(
    page,
    "/tmp/cit/b.md",
    "# 标题\n\n正文内容。",
    "未知锚点文档",
  );
  await attachHandle(page, tabId, "/tmp/cit/b.md");
  await openSidebar(page);
  await ask(page, "未知锚点引用");

  const chip = page.locator('[data-citation-chip="ev-1"]');
  await expect(chip).toHaveCount(1);
  await expect(chip).toBeVisible();
  await chip.click();

  const notice = page.locator("[data-citation-notice]");
  await expect(notice).toHaveCount(1);
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("未找到引用锚点");
  await expect(notice).toContainText("文档顶部");
  const scrollTops = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        ".preview-scroll, .cm-scroller, [data-testid='xlsx-grid-scroll']",
      ),
    ).map((el) => el.scrollTop),
  );
  expect(scrollTops.every((v) => v === 0)).toBe(true);
  await page.screenshot({
    path: path.join(ART, "02-unknown-anchor-notice.png"),
  });

  await page.locator("[data-citation-notice-close]").click();
  await expect(notice).toHaveCount(0);
  expect(await sidebarText(page)).not.toContain("未找到引用锚点");
  await page.screenshot({
    path: path.join(ART, "03-citation-notice-dismissed.png"),
  });
});

test("非法引用 ID：[[ev:...]] 全部剥离并展示 warning", async ({ page }) => {
  await boot(page);
  const tabId = await openFile(
    page,
    "/tmp/cit/c.md",
    "# 标题\n\n正文。",
    "非法引用文档",
  );
  await attachHandle(page, tabId, "/tmp/cit/c.md");
  await openSidebar(page);
  await ask(page, "非法引用测试");

  const assistant = page
    .locator("[data-ai-message][data-role='assistant']")
    .last();
  await expect(assistant).toContainText("结论");
  expect(await sidebarText(page)).not.toContain("[[ev:");
  await expect(page.locator("[data-citation-chip]")).toHaveCount(0);
  const warning = page.locator("[data-ai-warning]").last();
  await expect(warning).toContainText("invalid-citation");
  await expect(warning).toContainText("ev-9");
  await page.screenshot({
    path: path.join(ART, "04-illegal-citation-stripped.png"),
  });
});
