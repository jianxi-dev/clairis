import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * #2365：块菜单「对齐与缩进」二级面板七项（5 对齐 + 2 缩进），
 * 与选区胶囊工具条对齐面板同值同序；两端 / 分散写回源码围栏标记。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const DOC = ["# 标题", "", "第一段正文", "", "第二段正文", ""].join("\n");

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate((body) => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    (window as unknown as Record<string, any>).__biaoyue_openFile__(
      "/tmp/block-menu-align.md",
      body,
      "block-menu-align.md",
    );
    store.getState().setEditorMode("edit");
    (window as unknown as Record<string, any>).__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "roulette" });
  }, DOC);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
});

function storeContent(page: Page): Promise<string> {
  return page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const state = store.getState();
    return state.tabs[state.activeTabId]?.content ?? "";
  });
}

async function hoverLine(page: Page, line: Locator): Promise<void> {
  const box = (await line.boundingBox())!;
  const content = await page.evaluate(() => {
    const rect = (
      document.querySelector(".cm-content") as HTMLElement
    ).getBoundingClientRect();
    return { left: rect.left, width: rect.width };
  });
  await page.mouse.move(
    Math.max(box.x, content.left + content.width * 0.1),
    box.y + box.height / 2,
  );
  const handle = page.locator(
    '[data-testid="block-handle"].cm-block-handle-visible',
  );
  await expect(handle).toHaveCount(1, { timeout: 3000 });
  await handle.hover();
  await expect(page.locator('[data-testid="block-menu"]')).toBeVisible({
    timeout: 3000,
  });
}

async function openAlignPanel(page: Page): Promise<Locator> {
  const paragraph = page
    .locator(".cm-line")
    .filter({ hasText: "第一段正文" })
    .first();
  await hoverLine(page, paragraph);
  await page.locator('[data-testid="block-menu-align"]').hover();
  const panel = page.locator('[data-testid="block-menu-align-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });
  return panel;
}

async function applyAlign(page: Page, alignment: string): Promise<void> {
  const panel = await openAlignPanel(page);
  await panel.locator(`[data-alignment="${alignment}"]`).click();
}

test("「对齐与缩进」二级恰好七项：5 对齐带图标 + 2 缩进", async ({ page }) => {
  const panel = await openAlignPanel(page);
  await expect(
    panel.locator('[data-testid="block-menu-align-option"]'),
  ).toHaveCount(7);

  const keys = await panel
    .locator('[data-testid="block-menu-align-option"]')
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-alignment")),
    );
  expect(keys).toEqual([
    "left",
    "center",
    "right",
    "justify",
    "distribute",
    "indent",
    "outdent",
  ]);

  for (const key of [
    "left",
    "center",
    "right",
    "justify",
    "distribute",
    "indent",
    "outdent",
  ]) {
    await expect(panel.locator(`[data-alignment="${key}"] svg`)).toHaveCount(1);
  }
  await expect(
    panel.locator('[data-alignment="justify"] svg'),
  ).toHaveAttribute("data-icon", "AlignJustifyOutlined");
  await expect(
    panel.locator('[data-alignment="distribute"] svg'),
  ).toHaveAttribute("data-icon", "AlignDistributeOutlined");
});

test("应用两端对齐写回 align-justify 围栏", async ({ page }) => {
  await applyAlign(page, "justify");
  await expect.poll(() => storeContent(page)).toBe(
    "# 标题\n\n::: {.align-justify}\n第一段正文\n:::\n\n第二段正文\n",
  );
});

test("应用分散对齐写回 align-distribute 围栏", async ({ page }) => {
  await applyAlign(page, "distribute");
  await expect.poll(() => storeContent(page)).toBe(
    "# 标题\n\n::: {.align-distribute}\n第一段正文\n:::\n\n第二段正文\n",
  );
});

test("同对齐再点一次取消，源码无残留对齐标记", async ({ page }) => {
  await applyAlign(page, "justify");
  await expect.poll(() => storeContent(page)).toContain("align-justify");

  await applyAlign(page, "justify");
  await expect.poll(() => storeContent(page)).toBe(DOC);
  expect(await storeContent(page)).not.toContain("align-");
});
