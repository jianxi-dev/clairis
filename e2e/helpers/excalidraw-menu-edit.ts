import { expect, type Locator, type Page } from "@playwright/test";

/**
 * 预览态官方主菜单「编辑」入口（excalidraw-editor-6 1.1 / A-1.1、#3322）。
 *
 * 预览态顶部独立「编辑」按钮已移除，编辑入口移入画布左上角官方主菜单第一项
 * （带铅笔图标）。各 spec 用这里的 helper 点开菜单 → 点第一项「编辑」进入编辑，
 * 断言口径与原独立按钮一致（进入编辑态后编辑宿主 / 工具条出现）。
 */

/**
 * 展开画布左上角官方主菜单（☰），返回下拉内容定位器。
 * scope 用于同页多个白板实例（如 Markdown 内嵌 + 页签预览）时限定触发按钮。
 */
export async function openExcalidrawMainMenu(
  page: Page,
  scope?: Locator,
): Promise<Locator> {
  const trigger = scope
    ? scope.getByTestId("main-menu-trigger")
    : page.getByTestId("main-menu-trigger");
  await trigger.click();
  const menu = page.getByTestId("dropdown-menu");
  await expect(menu).toHaveCount(1);
  return menu;
}

/** 官方菜单项（Excalidraw DropdownMenuItem 渲染为 button.dropdown-menu-item）。 */
export function menuItems(menu: Locator): Locator {
  return menu.locator(".dropdown-menu-item");
}

/** 菜单内文案含「编辑」的项（预览态第一项）。 */
export function menuEditItem(menu: Locator): Locator {
  return menu.locator(".dropdown-menu-item", { hasText: "编辑" });
}

/** 菜单内文案去空白后等于 label 的项（编辑态「取消」/「保存」/「退出编辑」）。 */
export function menuActionItem(menu: Locator, label: string): Locator {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return menu
    .locator(".dropdown-menu-item")
    .filter({ hasText: new RegExp(`^\\s*${escaped}\\s*$`) });
}

/** 展开官方菜单并点击文案为 label 的项（编辑态菜单动作通用入口）。 */
export async function clickEditorMenuItem(
  page: Page,
  label: string,
  scope?: Locator,
): Promise<void> {
  const menu = await openExcalidrawMainMenu(page, scope);
  const item = menuActionItem(menu, label);
  await expect(item).toHaveCount(1);
  await item.click();
}

/** 展开官方菜单并点击第一项「编辑」（不等待编辑态）。 */
export async function clickMenuEdit(page: Page, scope?: Locator): Promise<void> {
  const menu = await openExcalidrawMainMenu(page, scope);
  await expect(menuEditItem(menu)).toHaveCount(1);
  await menuEditItem(menu).click();
}

/** 点击菜单「编辑」并等待进入编辑态（编辑宿主出现）。 */
export async function enterEditViaMenu(page: Page, scope?: Locator): Promise<void> {
  await clickMenuEdit(page, scope);
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1, {
    timeout: 20000,
  });
}

/** 断言预览态菜单第一项「编辑」存在且带 svg 图标，随后关闭菜单。 */
export async function expectMenuEditPresent(
  page: Page,
  scope?: Locator,
): Promise<void> {
  const menu = await openExcalidrawMainMenu(page, scope);
  await expect(menuEditItem(menu)).toHaveCount(1);
  await expect(menuEditItem(menu).locator("svg")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
}

/** 断言只读不可编辑态：展开菜单无「编辑」项。 */
export async function expectMenuEditAbsent(
  page: Page,
  scope?: Locator,
): Promise<void> {
  const menu = await openExcalidrawMainMenu(page, scope);
  await expect(menuEditItem(menu)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
}
