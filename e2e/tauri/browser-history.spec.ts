// 全局历史（BR-8，browser-batch3-resources）。
//
// ⌘Y 唤起已升级为原生小窗（?window=history 独立窗口，规避浏览器子 webview
// 原生层遮挡）——本 spec 两层守护：
//  1. 主窗口链路：⌘Y → 键位面 → open-browser-history → browser_show_history_window；
//  2. 历史窗口页面（直接加载 ?window=history）：对话框交互（列表/过滤/
//     删除/点击条目跨窗口广播）。真实窗口弹出由真机验收。
import { test, expect, type Page } from "@playwright/test";

async function boot(page: Page, url = "/") {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(url, { waitUntil: "networkidle" });
}

test("主窗口 ⌘Y 触发 browser_show_history_window", async ({ page }) => {
  await boot(page);
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "y",
        metaKey: true,
        bubbles: true,
      }),
    );
  });
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (window as unknown as { __biaoyue_history_window_calls__?: number })
            .__biaoyue_history_window_calls__ ?? 0,
      ),
    )
    .toBeGreaterThan(0);
});

test.describe("历史窗口页面", () => {
  test.beforeEach(async ({ page }) => {
    await boot(page, "/?window=history");
    await page.waitForSelector('[data-testid="browser-history"]', {
      timeout: 15000,
    });
  });

  test("列出 mock 历史记录（最新在前）并支持搜索过滤", async ({ page }) => {
    const rows = page.getByTestId("browser-history-row");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText("example.com/b");
    await page.getByTestId("browser-history-input").fill("A 页");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("A 页");
  });

  test("点击条目广播 browser-history-open-url", async ({ page }) => {
    await page.getByTestId("browser-history-row").first().click();
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const w = window as unknown as {
            __biaoyue_emits__?: Array<{ event: string; payload: unknown }>;
          };
          return (
            w.__biaoyue_emits__?.filter(
              (e) => e.event === "browser-history-open-url",
            ).length ?? 0
          );
        }),
      )
      .toBeGreaterThan(0);
  });

  test("删除单条调用 browser_history_remove 并从列表移除", async ({ page }) => {
    const rows = page.getByTestId("browser-history-row");
    await expect(rows).toHaveCount(2);
    await rows.first().hover();
    await rows.first().getByTestId("browser-history-remove").click();
    await expect(rows).toHaveCount(1);
  });
});
