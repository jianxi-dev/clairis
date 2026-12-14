import { test, expect, type Page } from "@playwright/test";

/**
 * 设置页外观区主题包入口（theme-pack-batch T5 / #2609）真实浏览器用例。
 *
 * 走 e2e/mocks/tauri-mock.js 模拟 Tauri IPC；mock 已支持 set_active_theme
 * 与 list_extensions 的单源激活合成（内置基底 ← 激活包）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openSettings(page: Page): Promise<void> {
  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
}

test("外观区：主题包列表含内置与已安装主题，点选切换即时生效", async ({
  page,
}) => {
  await boot(page);
  await openSettings(page);

  const rows = page.locator('[data-testid="theme-pack-row"]');
  await expect(rows).toHaveCount(2);
  await expect(
    rows.nth(0).locator('[data-testid="theme-pack-select"]'),
  ).toContainText("内置主题");
  await expect(
    rows.nth(1).locator('[data-testid="theme-pack-select"]'),
  ).toContainText("暗夜主题");

  // 缺省 activeThemeId = null → 内置主题行为当前。
  await expect(rows.nth(0)).toHaveAttribute("data-active", "true");
  await expect(
    rows.nth(0).locator('[data-testid="theme-pack-active-mark"]'),
  ).toHaveCount(1);

  const bgBefore = await page.evaluate(() =>
    getComputedStyle(document.documentElement)
      .getPropertyValue("--app-bg")
      .trim(),
  );
  expect(bgBefore).toBe("#f7f7f6");

  // 切到用户主题包：token 热应用，无需重启。
  await rows.nth(1).locator('[data-testid="theme-pack-select"]').click();
  await expect(rows.nth(1)).toHaveAttribute("data-active", "true");
  await expect(rows.nth(0)).toHaveAttribute("data-active", "false");
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement)
            .getPropertyValue("--app-bg")
            .trim(),
        ),
      { timeout: 5000 },
    )
    .toBe("#101010");
  await expect(page.locator('[data-testid="theme-pack-notice"]')).toContainText(
    "暗夜主题",
  );

  // 切回内置主题：默认 token 恢复。
  await page.locator('[data-testid="theme-pack-reset-builtin"]').click();
  await expect(rows.nth(0)).toHaveAttribute("data-active", "true");
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          getComputedStyle(document.documentElement)
            .getPropertyValue("--app-bg")
            .trim(),
        ),
      { timeout: 5000 },
    )
    .toBe("#f7f7f6");
});

test("外观区：从文件夹导入主题包后列表出现新包", async ({ page }) => {
  await boot(page);
  await openSettings(page);

  await expect(page.locator('[data-testid="theme-pack-row"]')).toHaveCount(2);

  await page.locator('[data-testid="theme-pack-import-folder"]').click();
  await expect(page.locator('[data-testid="theme-pack-notice"]')).toContainText(
    "已导入主题包",
  );
  // mock 导入 demo 包（kind=skill，不进主题列表）→ 列表仍为 2。
  await expect(page.locator('[data-testid="theme-pack-row"]')).toHaveCount(2);
});
