import { test, expect, type Page } from "@playwright/test";

/**
 * editor-feedback-1219 / 5.1（对账 #9）：
 * 格头关闭按钮与预览/编辑切换收进「更多」菜单（数据面 pane-header 组）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openFile(page: Page, p: string): Promise<void> {
  await page.evaluate((file) => {
    const w = window as unknown as {
      __biaoyue_openFile__: (
        path: string,
        content: string,
        title: string,
      ) => void;
    };
    w.__biaoyue_openFile__(file, `# ${file}\n\n内容。`, file.split("/").pop());
  }, p);
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("格头不再单列模式与关闭按钮；更多菜单含切换与关闭项并可操作", async ({
  page,
}) => {
  await openFile(page, "/tmp/pane-menu/a.md");
  const header = page.locator('[data-testid="pane-header"]').first();
  await expect(header).toBeVisible();

  // 格头：模式按钮与关闭按钮节点数 = 0；全屏与 ⋯ 各 1。
  await expect(page.locator('[data-testid="pane-mode"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="pane-close"]')).toHaveCount(0);
  await expect(header.locator('[data-testid="pane-fullscreen"]')).toHaveCount(
    1,
  );
  await expect(page.locator('[data-testid="pane-menu-button"]')).toHaveCount(1);

  const menuBtn = page.locator('[data-testid="pane-menu-button"]').first();
  await expect(menuBtn).toHaveAttribute("data-mode", "preview");
  await expect(menuBtn).toHaveAttribute("data-mode", "preview");

  // 单格：菜单含 toggleMode，不含 closePane（不可关闭）。
  await menuBtn.click();
  const menu = page.locator('[data-testid="pane-menu"]').first();
  await expect(menu).toBeVisible();
  const toggle = menu.locator('[data-menu-item="toggleMode"]');
  await expect(toggle).toHaveCount(1);
  await expect(toggle).toContainText(/预览.*编辑|编辑.*预览/);
  await expect(menu.locator('[data-menu-item="closePane"]')).toHaveCount(0);
  await toggle.click();
  await expect(menu).toHaveCount(0);
  await expect(menuBtn).toHaveAttribute("data-mode", "edit");

  // 分裂出第二格：聚焦格的菜单含 closePane；点击后该格关闭回单格。
  await page.keyboard.press("Control+Alt+ArrowRight");
  await expect(page.locator("[data-pane-id]")).toHaveCount(2);
  const focusedHeader = page
    .locator(
      "[data-pane-id][data-focused='true'] [data-testid='pane-menu-button']",
    )
    .first();
  await focusedHeader.click();
  const closeItem = page
    .locator('[data-testid="pane-menu"] [data-menu-item="closePane"]')
    .first();
  await expect(closeItem).toHaveCount(1);
  await closeItem.click();
  await expect(page.locator("[data-pane-id]")).toHaveCount(1);
});
