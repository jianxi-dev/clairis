import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DOC = ["# 第一章", "", "正文。", "", "## 第一节", "", "更多。", ""].join(
  "\n",
);

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((body) => {
    window.__biaoyue_openFile__("/tmp/outline-pin.md", body, "outline-pin.md");
    window.__biaoyue_store__.getState().setEditorMode("edit");
  }, DOC);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(400);
}

/** 点击面板与按钮之外的稳定外部区域（编辑区左上角）。 */
async function clickOutside(page: Page): Promise<void> {
  const box = await page.locator(".cm-content").boundingBox();
  if (!box) throw new Error("编辑区无边界");
  await page.mouse.click(box.x + 8, box.y + 8);
}

test.describe("大纲钉住后点击外部不关闭（#1984）", () => {
  test("钉住后点击外部保持展开；再点图钉收起", async ({ page }) => {
    await boot(page);
    const button = page.locator('[data-testid="outline-btn"]');
    const menu = page.locator('[data-testid="outline-menu"]');

    // 悬停展开（未钉住）。
    await button.hover();
    await expect(menu).toBeVisible();

    // 钉住。
    await button.click();
    await expect(button).toHaveAttribute("data-pinned", "true");

    // 点击外部：钉住态必须保持展开（#1984 的核心断言）。
    await clickOutside(page);
    await expect(menu).toBeVisible();
    await expect(button).toHaveAttribute("data-pinned", "true");
    await expect(button).toHaveAttribute("aria-expanded", "true");

    // 指针移出浮层并等待 hover 收起延迟，使 hovering=false（pinned 仍为 true）。
    await page.mouse.move(8, 8);
    await page.waitForTimeout(300);
    await expect(menu).toBeVisible();

    // 再点图钉：收起。
    await button.click();
    await expect(button).toHaveAttribute("data-pinned", "false");
    await expect(menu).toHaveCount(0);
  });

  test("钉住后 Esc 仍关闭", async ({ page }) => {
    await boot(page);
    const button = page.locator('[data-testid="outline-btn"]');
    const menu = page.locator('[data-testid="outline-menu"]');

    await button.hover();
    await expect(menu).toBeVisible();
    await button.click();
    await expect(button).toHaveAttribute("data-pinned", "true");

    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(button).toHaveAttribute("data-pinned", "false");
  });

  test("未钉住时点击外部仍收起（原行为不变）", async ({ page }) => {
    await boot(page);
    const button = page.locator('[data-testid="outline-btn"]');
    const menu = page.locator('[data-testid="outline-menu"]');

    await button.hover();
    await expect(menu).toBeVisible();
    await expect(button).toHaveAttribute("data-pinned", "false");

    await clickOutside(page);
    await expect(menu).toHaveCount(0);
  });
});
