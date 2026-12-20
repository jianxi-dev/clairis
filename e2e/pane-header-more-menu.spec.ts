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
  await expect(toggle).toHaveText("预览/编辑");
  await expect(menu.locator('[data-menu-item="share"]')).toHaveCount(0);
  await expect(menu.locator('[data-menu-item="locate"]')).toHaveCount(0);
  // 模式切换移到源码模式之前；图标按当前态显示（预览=眼睛、编辑=铅笔）。
  const order = await menu
    .locator("[data-menu-item]")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-menu-item")));
  expect(order.indexOf("toggleMode")).toBeGreaterThanOrEqual(0);
  expect(order.indexOf("toggleMode")).toBeLessThan(order.indexOf("source"));
  await expect(toggle.locator("[data-icon]")).toHaveAttribute(
    "data-icon",
    "eye",
  );
  await expect(menu.locator('[data-menu-item="closePane"]')).toHaveCount(0);
  await toggle.click();
  // 点完立刻把指针移出格头，避免 hover dwell 又把菜单打开。
  await page.mouse.move(4, 4);
  await expect(menu).toHaveCount(0);
  await expect(menuBtn).toHaveAttribute("data-mode", "edit");

  // 再次打开：当前为编辑态，图标切换为铅笔。
  await menuBtn.click();
  await expect(menu).toBeVisible();
  await expect(
    menu.locator('[data-menu-item="toggleMode"] [data-icon]'),
  ).toHaveAttribute("data-icon", "pencil");
  await page.keyboard.press("Escape");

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
