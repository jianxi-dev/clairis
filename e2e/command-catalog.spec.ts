import { test, expect, type Page } from "@playwright/test";

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_openFile__(
      "/tmp/command-catalog.html",
      "第一行内容\n第二行内容",
      "command-catalog.html",
    );
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    window.__biaoyue_store__.getState().setEditorMode("source");
  });
}

async function openBar(page: Page) {
  await page.locator(".cm-line").nth(1).click({ clickCount: 3 });
  const bar = page.locator('[data-testid="selection-toolbar"]');
  await expect(bar).toBeVisible({ timeout: 3000 });
  return bar;
}

test("插入片段命令改写选区且不残留旧文本", async ({ page }) => {
  await boot(page);
  const bar = await openBar(page);
  await bar.locator('[data-action="insert-snippet"]').click();
  const content = page.locator(".cm-content");
  await expect(content).toContainText("<blockquote>");
  await expect(content).toContainText("片段：第二行内容");
  await expect(content).not.toContainText("第一行内容\n第二行内容");
});
