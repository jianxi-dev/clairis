import { test, expect, type Locator, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  });
}

async function openDoc(page: Page, markdown: string, name: string): Promise<void> {
  await page.evaluate(
    ([md, n]) => {
      window.__biaoyue_openFile__(`/tmp/${n}`, md, n);
      window.__biaoyue_store__.getState().setEditorMode("edit");
    },
    [markdown, name],
  );
  await page.waitForTimeout(350);
}

/** 三击选中正文行（第 3 行），展开下划线二级面板。 */
async function openUnderlinePanel(page: Page): Promise<Locator> {
  await page.keyboard.press("Escape");
  await page.locator(".cm-line").nth(2).click({ clickCount: 3 });
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await capsule.locator('.capsule-btn[data-action="format-underline"]').hover();
  const panel = page.locator('[data-testid="capsule-underline-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });
  return panel;
}

test("裸 <u> 选区：线型面板「实线」显示选中态（#2727）", async ({ page }) => {
  await boot(page);
  await openDoc(page, "# 标题\n\n<u>正文内容</u>", "u2727-solid.md");
  const panel = await openUnderlinePanel(page);

  const active = panel.locator(".capsule-panel-sample.is-active");
  await expect(active).toHaveCount(1);
  await expect(active).toHaveAttribute("aria-label", "下划线实线");
  await expect(active).toHaveAttribute("aria-checked", "true");
});

test("无 <u> 选区：线型面板默认选中「实线」（#2727）", async ({ page }) => {
  await boot(page);
  await openDoc(page, "# 标题\n\n普通正文", "u2727-none.md");
  const panel = await openUnderlinePanel(page);

  const active = panel.locator(".capsule-panel-sample.is-active");
  await expect(active).toHaveCount(1);
  await expect(active).toHaveAttribute("aria-label", "下划线实线");
});

test("带 style 的 <u> 选区：仍读出该线型，不回归", async ({ page }) => {
  await boot(page);
  await openDoc(
    page,
    '# 标题\n\n<u style="text-decoration-style:dashed">正文内容</u>',
    "u2727-dashed.md",
  );
  const panel = await openUnderlinePanel(page);

  const active = panel.locator(".capsule-panel-sample.is-active");
  await expect(active).toHaveCount(1);
  await expect(active).toHaveAttribute("aria-label", "下划线虚线");
});
