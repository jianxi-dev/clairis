import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const BLOCK_DOC = ["# 标题", "", "第一段正文", "", "第二段正文", ""].join("\n");

async function boot(page: Page, doc: string, toolbar?: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(
    ([body, tb]) => {
      const store = (window as unknown as Record<string, any>)
        .__biaoyue_store__;
      (window as unknown as Record<string, any>).__biaoyue_openFile__(
        "/tmp/submenu-centering.md",
        body,
        "submenu-centering.md",
      );
      store.getState().setEditorMode("edit");
      if (tb) {
        (
          window as unknown as Record<string, any>
        ).__biaoyue_editor_store__
          .getState()
          .setConfig({ selectionToolbar: tb });
      }
    },
    [doc, toolbar ?? ""],
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

async function hoverHandle(page: Page, lineIndex: number) {
  const line = page.locator(".cm-line").nth(lineIndex);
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

test("块菜单二级面板与触发行垂直居中；chevron 与图标水平居中", async ({
  page,
}) => {
  await boot(page, BLOCK_DOC);
  await hoverHandle(page, 2);
  const row = page.locator('[data-testid="block-menu-align"]');
  await row.hover();
  const panel = page.locator('[data-testid="block-menu-align-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });
  const m = await page.evaluate(() => {
    const r = (
      document.querySelector(
        '[data-testid="block-menu-align"]',
      ) as HTMLElement
    ).getBoundingClientRect();
    const p = (
      document.querySelector(
        '[data-testid="block-menu-align-panel"]',
      ) as HTMLElement
    ).getBoundingClientRect();
    const chev = (
      document.querySelector(
        '[data-testid="block-menu-align"] .cm-block-menu-chevron',
      ) as HTMLElement
    ).getBoundingClientRect();
    const ico = (
      document.querySelector(
        '[data-testid="block-menu-align"] .cm-block-menu-icon',
      ) as HTMLElement
    ).getBoundingClientRect();
    return {
      rowC: r.top + r.height / 2,
      panelC: p.top + p.height / 2,
      chevC: chev.left + chev.width / 2,
      icoC: ico.left + ico.width / 2,
    };
  });
  expect(Math.abs(m.panelC - m.rowC)).toBeLessThanOrEqual(2);
  expect(Math.abs(m.chevC - m.icoC)).toBeLessThanOrEqual(2);
});

test("胶囊二级面板与按钮垂直居中", async ({ page }) => {
  await boot(page, "# 标题\n\n正文。", "capsule");
  await page.locator(".cm-line").nth(1).click({ clickCount: 3 });
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toBeVisible({ timeout: 3000 });
  const btn = capsule.locator('.capsule-btn[data-action="align"]');
  await btn.hover();
  const panel = page.locator('[data-testid="capsule-align-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });
  const m = await page.evaluate(() => {
    const b = (
      document.querySelector(
        '.capsule-btn[data-action="align"]',
      ) as HTMLElement
    ).getBoundingClientRect();
    const p = (
      document.querySelector(
        '[data-testid="capsule-align-panel"]',
      ) as HTMLElement
    ).getBoundingClientRect();
    return { bC: b.top + b.height / 2, pC: p.top + p.height / 2 };
  });
  expect(Math.abs(m.pC - m.bC)).toBeLessThanOrEqual(2);
});
