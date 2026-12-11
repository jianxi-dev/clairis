import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_openFile__(
      "/tmp/underline8.md",
      "# 标题\n\n正文。",
      "underline8.md",
    );
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    window.__biaoyue_store__.getState().setEditorMode("edit");
    window.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  });
}

test("下划线面板 8 线型；圆点型写回并自绘", async ({ page }) => {
  await boot(page);
  await page.locator(".cm-line").nth(2).click({ clickCount: 3 });
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toBeVisible({ timeout: 3000 });
  const btn = capsule.locator('.capsule-btn[data-action="format-underline"]');
  await btn.hover();
  const panel = page.locator('[data-testid="capsule-underline-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });

  const samples = panel.locator(".capsule-panel-sample");
  await expect(samples).toHaveCount(8);
  await expect(panel.locator(".capsule-underline-hollow-dot")).toHaveCount(1);
  await expect(panel.locator(".capsule-underline-sketch-marker")).toHaveCount(1);

  await panel.locator(".capsule-underline-hollow-dot").click();
  await expect(page.locator(".cm-underline-hollow-dot")).toHaveCount(1, {
    timeout: 3000,
  });
  const content = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const state = store.getState();
    return state.tabs[state.activeTabId]?.content ?? "";
  });
  expect(content).toContain("text-decoration-style:hollow-dot");
  const m = await page.evaluate(() => {
    const el = document.querySelector(
      ".cm-underline-hollow-dot",
    ) as HTMLElement;
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundImage, offset: parseFloat(cs.textUnderlineOffset) };
  });
  expect(m.bg).toContain("radial-gradient");
  expect(m.offset).toBeGreaterThan(3);
});
