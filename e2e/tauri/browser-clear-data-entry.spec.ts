// 发布版清站点数据入口（BR-19，票 2.1）：QuickOpen 命令两步确认——
// 第一次 Enter 只进确认态，再按 Enter 执行；Esc 取消零动作。
import { test, expect, type Page } from "@playwright/test";

const MOD = process.platform === "darwin" ? "Meta" : "Control";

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

function calls(page: Page) {
  return page.evaluate(() =>
    (window as unknown as {
      __biaoyue_browser_calls__?: { cmd: string; args: Record<string, unknown> }[];
    }).__biaoyue_browser_calls__ ?? [],
  );
}

async function openQuickOpenAndPick(page: Page) {
  await page.keyboard.press(`${MOD}+P`);
  await expect(page.getByTestId("quick-open")).toBeVisible();
  await page.keyboard.type("清空");
  await expect(page.getByText("清空浏览器站点数据…")).toBeVisible();
}

test("两步确认：确认态不执行，再按 Enter 执行并关闭", async ({ page }) => {
  await boot(page);
  await openQuickOpenAndPick(page);
  // 第一次 Enter：只进确认态
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("quick-open-confirm-clear")).toBeVisible();
  expect(
    (await calls(page)).some((c) => c.cmd === "browser_clear_site_data"),
  ).toBe(false);
  // 第二次 Enter：执行 + 关闭 + 提示
  await page.keyboard.press("Enter");
  await expect
    .poll(async () =>
      (await calls(page)).some((c) => c.cmd === "browser_clear_site_data"),
    )
    .toBe(true);
  await expect(page.getByTestId("quick-open")).toHaveCount(0);
  await expect(page.getByTestId("app-notice")).toContainText("已清空");
});

test("确认态 Esc 取消：零动作且可再次选择", async ({ page }) => {
  await boot(page);
  await openQuickOpenAndPick(page);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("quick-open-confirm-clear")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("quick-open-confirm-clear")).toHaveCount(0);
  // QuickOpen 仍开着，可重新确认或直接关闭
  await expect(page.getByTestId("quick-open")).toBeVisible();
  expect(
    (await calls(page)).some((c) => c.cmd === "browser_clear_site_data"),
  ).toBe(false);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("quick-open")).toHaveCount(0);
});
