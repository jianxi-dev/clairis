import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const DOC = "**加粗源**\n\n普通目标\n";

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate((body) => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__("/tmp/capsule-painter-2728.md", body, "painter.md");
    win.__biaoyue_store__.getState().setEditorMode("edit");
    win.__biaoyue_editor_store__.getState().setConfig({
      selectionToolbar: "capsule",
    });
  }, DOC);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
});

function content(page: Page): Promise<string> {
  return page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const state = store.getState();
    return state.tabs[state.activeTabId]?.content ?? "";
  });
}

/** 三击选中正文第 index 行（与 roulette-painter 同法）。 */
async function selectLine(page: Page, index: number) {
  const viewport = page.viewportSize()!;
  const farX = viewport.width - 40;
  const box = (await page.locator(".cm-line").nth(index).boundingBox())!;
  await page.mouse.click(farX, box.y + box.height / 2, { clickCount: 3 });
}

test("单击胶囊格式刷：源格式刷到目标段（#2728）", async ({ page }) => {
  const capsule = page.locator('[data-testid="selection-capsule"]');
  const painter = capsule.locator('[data-action="painter"]');

  await selectLine(page, 0);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await expect(painter).not.toHaveClass(/is-active/);

  await painter.click();
  await expect(painter).toHaveClass(/is-active/);

  await selectLine(page, 2);
  await expect.poll(() => content(page)).toBe("**加粗源**\n\n**普通目标**\n");
  await expect(painter).not.toHaveClass(/is-active/);
});

test("双击胶囊格式刷：锁定连续刷（#2728）", async ({ page }) => {
  const capsule = page.locator('[data-testid="selection-capsule"]');
  const painter = capsule.locator('[data-action="painter"]');

  await selectLine(page, 0);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await painter.dblclick();
  await expect(painter).toHaveClass(/is-active/);

  await selectLine(page, 2);
  await expect.poll(() => content(page)).toContain("**普通目标**");
  await expect(painter).toHaveClass(/is-active/);
});
