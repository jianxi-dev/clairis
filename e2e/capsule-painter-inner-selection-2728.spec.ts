import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const CAPSULE = '[data-testid="selection-capsule"]';

async function boot(page: Page, body: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate((text) => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__("/tmp/painter-inner-2728.md", text, "painter.md");
    win.__biaoyue_store__.getState().setEditorMode("edit");
    win.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  }, body);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

function content(page: Page): Promise<string> {
  return page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const state = store.getState();
    return state.tabs[state.activeTabId]?.content ?? "";
  });
}

/** 真实鼠标拖拽选中一行（模拟用户手势，而非三击）。 */
async function selectLineByDrag(page: Page, index: number) {
  const box = (await page.locator(".cm-line").nth(index).boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, y, { steps: 5 });
  await page.mouse.up();
}

test("拖选 **…** 内部文字取格式：单击格式刷刷到目标（#2728）", async ({
  page,
}) => {
  await boot(page, "**加粗源**\n\n普通目标\n");
  const capsule = page.locator(CAPSULE);
  const painter = capsule.locator('[data-action="painter"]');

  await selectLineByDrag(page, 0);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await expect(painter).not.toHaveClass(/is-active/);

  await painter.click();
  await expect(painter).toHaveClass(/is-active/);

  await selectLineByDrag(page, 2);
  await expect.poll(() => content(page)).toBe("**加粗源**\n\n**普通目标**\n");
  await expect(painter).not.toHaveClass(/is-active/);
});

test("拖选 <u>…</u> 内部文字取格式：下划线刷到目标（#2728）", async ({
  page,
}) => {
  await boot(page, "<u>下划线源</u>\n\n普通目标\n");
  const capsule = page.locator(CAPSULE);
  const painter = capsule.locator('[data-action="painter"]');

  await selectLineByDrag(page, 0);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await painter.click();
  await expect(painter).toHaveClass(/is-active/);

  await selectLineByDrag(page, 2);
  await expect.poll(() => content(page)).toBe(
    "<u>下划线源</u>\n\n<u>普通目标</u>\n",
  );
});

test("拖选内部文字：加粗按钮同步呈激活态（#2728）", async ({ page }) => {
  await boot(page, "**加粗源**\n\n普通目标\n");
  await selectLineByDrag(page, 0);
  const capsule = page.locator(CAPSULE);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await expect(
    capsule.locator('[data-action="format-bold"]'),
  ).toHaveClass(/is-active/);
  await expect(
    capsule.locator('[data-action="format-italic"]'),
  ).not.toHaveClass(/is-active/);
});

test("双击锁定：拖选内部文字取格式后连续刷（#2728）", async ({ page }) => {
  await boot(page, "**加粗源**\n\n目标一\n\n目标二\n");
  const capsule = page.locator(CAPSULE);
  const painter = capsule.locator('[data-action="painter"]');

  await selectLineByDrag(page, 0);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await painter.dblclick();
  await expect(painter).toHaveClass(/is-active/);

  await selectLineByDrag(page, 2);
  await expect.poll(() => content(page)).toContain("**目标一**");
  await expect(painter).toHaveClass(/is-active/);

  await selectLineByDrag(page, 4);
  await expect.poll(() => content(page)).toContain("**目标二**");
  await expect(painter).toHaveClass(/is-active/);

  // Esc 先被胶囊自身消费（收起工具条），格式刷状态随之失效。
  await page.keyboard.press("Escape");
  await expect(capsule).toHaveCount(0);
  await selectLineByDrag(page, 2);
  await expect.poll(() => content(page)).not.toContain("****");
});
