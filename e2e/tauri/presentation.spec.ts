import { test, expect } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const SLIDES_DOC = [
  "# 第一页",
  "",
  "首页正文。",
  "",
  "---",
  "",
  "# 第二页",
  "",
  "次页正文。",
  "",
  "---",
  "",
  "# 第三页",
  "",
  "末页正文。",
  "",
].join("\n");

async function openDoc(page: import("@playwright/test").Page, content: string) {
  await page.evaluate(
    ([p, c]) => {
      const w = window as unknown as Record<string, unknown>;
      (
        w as {
          __biaoyue_openFile__?: (
            path: string,
            content: string,
            title: string,
          ) => void;
        }
      ).__biaoyue_openFile__?.(p, c, p.split("/").pop() ?? p);
    },
    ["/virtual/demo.md", content],
  );
  await page.waitForTimeout(300);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
});

test("F5 进入演示：翻页、退出回阅读、文档不被修改", async ({ page }) => {
  await openDoc(page, SLIDES_DOC);

  const before = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const tab = store.getState().tabs[store.getState().activeTabId];
    return { content: tab.content, dirty: tab.dirty };
  });

  await page.keyboard.press("F5");
  await expect(page.locator('[data-testid="presentation-view"]')).toBeVisible();
  await expect(
    page.locator('[data-testid="presentation-page-indicator"]'),
  ).toHaveText("1 / 3");

  await page.keyboard.press("ArrowRight");
  await expect(
    page.locator('[data-testid="presentation-page-indicator"]'),
  ).toHaveText("2 / 3");

  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="presentation-view"]')).toHaveCount(
    0,
  );

  const after = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const tab = store.getState().tabs[store.getState().activeTabId];
    return { content: tab.content, dirty: tab.dirty };
  });
  expect(after.content).toBe(before.content);
  expect(after.dirty).toBe(before.dirty);
});

test("格头 ⋯ 菜单「演示」项进入演示；非 Markdown 页签不出现该项", async ({
  page,
}) => {
  await openDoc(page, SLIDES_DOC);
  await page.locator('[data-testid="pane-menu-button"]').first().click();
  const item = page.locator('[data-menu-item="presentation"]').first();
  await expect(item).toBeVisible();
  await item.click();
  await expect(page.locator('[data-testid="presentation-view"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="presentation-view"]')).toHaveCount(
    0,
  );

  await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    store.getState().openFile("/virtual/pic.png", "not markdown");
  });
  await page.waitForTimeout(300);
  await page.locator('[data-testid="pane-menu-button"]').first().click();
  await expect(page.locator('[data-menu-item="presentation"]')).toHaveCount(0);
});

test("空文档不可进入演示", async ({ page }) => {
  await openDoc(page, "   \n\n  ");
  await page.keyboard.press("F5");
  await expect(page.locator('[data-testid="presentation-view"]')).toHaveCount(
    0,
  );
});
