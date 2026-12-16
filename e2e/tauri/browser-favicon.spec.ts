// favicon 全链路（BR-18，票 1.1）：mock 桩对 example.com 返回 data URL、
// 其余返回 null——页签条/地址栏建议行图标切换与回落（历史对话框同构消费）。
// 真实站点拉取与缓存落盘由真机验收。
import { test, expect, type Page } from "@playwright/test";

async function boot(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setScene: (s: string) => void } };
      }
    ).__biaoyue_store__.getState().setScene("workspace");
  });
}

async function newBrowserTab(page: Page, url?: string) {
  await page.evaluate(([u]) => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { newBrowserTab: (url?: string) => void };
        };
      }
    ).__biaoyue_store__.getState().newBrowserTab(u);
  }, [url]);
  await page.waitForSelector('[data-testid="browser-toolbar"]');
}

test("有 favicon 的站点：页签条显示站点图标 img", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page, "https://example.com/docs");
  // 页签条出现 favicon img（mock 桩对 example.com 返回 data URL）
  await expect
    .poll(async () =>
      page
        .locator('.tab-strip img[src^="data:image/"]')
        .count(),
    )
    .toBeGreaterThan(0);
});

test("favicon 不可用的站点：页签条回落 globe（无 img）", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page, "https://other.example.org/x");
  await page.waitForTimeout(400);
  // 无 data URL：页签条不含任何 favicon img
  expect(
    await page.locator('.tab-strip img[src^="data:image/"]').count(),
  ).toBe(0);
});
