import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

function hasTab(page: Page, path: string): Promise<boolean> {
  return page.evaluate((p) => {
    const s = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { tabs: Record<string, { path: string | null }> };
        };
      }
    ).__biaoyue_store__.getState();
    return Object.values(s.tabs).some((t) => t.path === p);
  }, path);
}

test("右侧 Agent 边栏打开时，Ctrl+O 打开文件落到内容格", async ({ page }) => {
  await boot(page);
  await page.evaluate(() =>
    window.__biaoyue_openFile__("/tmp/ado/start.md", "# start", "start"),
  );
  await page.locator('[data-testid="pane-toggle-right"]').click();
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
  await expect(page.locator('[data-pane-kind="ai"]')).toHaveCount(0);

  await page.keyboard.press("Control+o");

  await expect
    .poll(() => hasTab(page, "/Users/test/测试文档.md"))
    .toBe(true);
  await expect(page.locator('[role="tab"]').first()).toBeVisible();
  await expect(page.locator('[data-pane-kind="ai"]')).toHaveCount(0);
  await expect(page.locator(".preview-content")).toContainText("测试内容");
});

test("右侧 Agent 边栏打开时，卡片路径打开文件落到内容格", async ({ page }) => {
  await boot(page);
  await page.evaluate(() =>
    window.__biaoyue_openFile__("/tmp/ado/start.md", "# start", "start"),
  );
  await page.locator('[data-testid="pane-toggle-right"]').click();
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();

  await page.evaluate(() =>
    window.__biaoyue_openFile__(
      "/tmp/ado/card.md",
      "# 卡片文档\n\n双击卡片应打开这段内容。",
      "card",
    ),
  );

  await expect.poll(() => hasTab(page, "/tmp/ado/card.md")).toBe(true);
  await expect(page.locator(".preview-content")).toContainText(
    "双击卡片应打开这段内容",
  );
  await expect(page.locator('[data-pane-kind="ai"]')).toHaveCount(0);
});
