import { expect, type Page } from "@playwright/test";

/** 当前格编辑模式（来自格头 ⋯ 按钮的 data-mode 属性）。 */
export async function currentPaneMode(page: Page): Promise<string | null> {
  return page
    .locator('[data-testid="pane-menu-button"]')
    .first()
    .getAttribute("data-mode");
}

/** 打开格头 ⋯ 菜单并点击「预览/编辑切换」菜单项（#2880 起模式切换收进更多菜单）。 */
export async function togglePaneModeViaMenu(page: Page): Promise<void> {
  const menuBtn = page.locator('[data-testid="pane-menu-button"]').first();
  await menuBtn.click();
  const item = page
    .locator('[data-testid="pane-menu"] [data-menu-item="toggleMode"]')
    .first();
  await expect(item).toBeVisible({ timeout: 5000 });
  await item.click();
  // 指针立刻移出去，等 hoverOpen/hoverClose 定时器都落定；若 hoverOpen 又把菜单
  // 重新打开，用 Esc 关闭（避免残留菜单遮挡后续点击）。
  await page.mouse.move(4, 4);
  await page.waitForTimeout(350);
  if (await page.locator('[data-testid="pane-menu"]').count()) {
    await page.keyboard.press("Escape");
  }
  await expect(page.locator('[data-testid="pane-menu"]')).toHaveCount(0, {
    timeout: 3000,
  });
}

/** 把当前格切到指定模式（已是目标态则不动；最多点两次，覆盖 source 态）。 */
export async function switchPaneToMode(
  page: Page,
  mode: "edit" | "preview",
): Promise<void> {
  for (let i = 0; i < 2; i += 1) {
    if ((await currentPaneMode(page)) === mode) return;
    await togglePaneModeViaMenu(page);
  }
}

/** 把当前格切到 edit 模式（已是 edit 则不动）。 */
export async function switchPaneToEdit(page: Page): Promise<void> {
  await switchPaneToMode(page, "edit");
}

/** 只读格式：格头更多菜单不含「预览/编辑切换」项。 */
export async function expectNoModeToggleInMenu(page: Page): Promise<void> {
  await page.locator('[data-testid="pane-menu-button"]').first().click();
  const menu = page.locator('[data-testid="pane-menu"]').first();
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-menu-item="toggleMode"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
}
