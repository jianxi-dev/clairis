import { test, expect, type Page } from "@playwright/test";
import path from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const CAPSULE = '[data-testid="selection-capsule"]';
const ART = path.resolve(process.cwd(), ".artifacts/2469");

async function boot(page: Page, body: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((text) => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__("/tmp/inline-marks-2469.md", text, "inline-marks-2469.md");
    win.__biaoyue_store__.getState().setEditorMode("edit");
    win.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  }, body);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

test("证据：字面 ***先把*** 粗斜体态", async ({ page }) => {
  await boot(page, "***先把***");
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(ART, "01-literal-bold-italic.png") });
  const text = await page.evaluate(() => {
    const line = document.querySelector<HTMLElement>(".cm-editor .cm-line");
    return line?.textContent ?? "";
  });
  expect(text).toBe("先把");
});

test("证据：工具条先斜体后加粗态", async ({ page }) => {
  await boot(page, "先把");
  await page.locator(".cm-line").nth(0).click({ clickCount: 3 });
  const capsule = page.locator(CAPSULE);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await capsule.locator('[data-action="format-italic"]').click();
  await capsule.locator('[data-action="format-bold"]').click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(ART, "02-italic-then-bold.png") });
});

test("证据：工具条先加粗后斜体态", async ({ page }) => {
  await boot(page, "先把");
  await page.locator(".cm-line").nth(0).click({ clickCount: 3 });
  const capsule = page.locator(CAPSULE);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await capsule.locator('[data-action="format-bold"]').click();
  await capsule.locator('[data-action="format-italic"]').click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(ART, "03-bold-then-italic.png") });
});

test("证据：独立标记不回归态", async ({ page }) => {
  await boot(page, "**粗**\n\n*斜*\n\n~~删~~");
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(ART, "04-no-regression.png") });
});
