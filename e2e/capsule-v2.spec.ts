import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const CAPSULE = '[data-testid="selection-capsule"]';

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_openFile__(
      "/tmp/capsule.md",
      "# 标题\n\n正文。",
      "capsule.md",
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

async function openCapsule(page: Page) {
  await page.locator(".cm-line").nth(1).click({ clickCount: 3 });
  const capsule = page.locator(CAPSULE);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  return capsule;
}

test("胶囊为上下两行圆角矩形", async ({ page }) => {
  await boot(page);
  const capsule = await openCapsule(page);
  await expect(capsule.locator(".capsule-row")).toHaveCount(2);
  const radius = await capsule.locator(".capsule-rows").evaluate((el) => {
    const cs = getComputedStyle(el);
    return parseFloat(cs.borderRadius);
  });
  expect(radius).toBeGreaterThan(12);
});

test("[selection-toolbar-v2] 胶囊两层项集：上层 9 项、下层 7 项", async ({
  page,
}) => {
  await boot(page);
  const capsule = await openCapsule(page);
  const actions = capsule.locator(".capsule-btn[data-action]");
  await expect(actions).toHaveCount(16);
  const topIds = await capsule
    .locator(
      ".capsule-row:not(.capsule-row-secondary) .capsule-btn[data-action]",
    )
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-action") ?? ""));
  const bottomIds = await capsule
    .locator(".capsule-row-secondary .capsule-btn[data-action]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-action") ?? ""));
  expect(topIds).toEqual([
    "history-copy",
    "paste",
    "ai-rewrite",
    "ai-translate",
    "ai-polish",
    "convert",
    "format-code",
    "format-link",
    "align",
  ]);
  expect(bottomIds).toEqual([
    "history-cut",
    "painter",
    "format-bold",
    "format-italic",
    "format-underline",
    "format-strike",
    "capsule-font",
  ]);
});

test("[selection-toolbar-v2] 未配置时默认出胶囊而非轮盘", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_openFile__(
      "/tmp/capsule-default.md",
      "# 标题\n\n正文。",
      "capsule-default.md",
    );
    window.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.waitForTimeout(300);
  await page.locator(".cm-line").nth(1).click({ clickCount: 3 });
  await expect(page.locator(CAPSULE)).toBeVisible({ timeout: 3000 });
  await expect(page.locator('[data-testid="selection-roulette"]')).toHaveCount(
    0,
  );
});

test("[selection-toolbar-v2] 选中粗体文本时加粗按钮呈激活态", async ({
  page,
}) => {
  await boot(page);
  await page.evaluate(() => {
    window.__biaoyue_openFile__(
      "/tmp/capsule-bold.md",
      "# 标题\n\n**加粗文字**。",
      "capsule-bold.md",
    );
    window.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.waitForTimeout(400);
  const lines = await page.locator(".cm-line").all();
  await lines[2].click({ clickCount: 3 });
  const capsule = page.locator(CAPSULE);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await expect(
    capsule.locator('.capsule-btn[data-action="format-bold"]'),
  ).toHaveClass(/is-active/);
  await expect(
    capsule.locator('.capsule-btn[data-action="format-italic"]'),
  ).not.toHaveClass(/is-active/);
});

test("胶囊格式动作可执行", async ({ page }) => {
  await boot(page);
  const capsule = await openCapsule(page);
  await capsule.locator('.capsule-btn[data-action="format-bold"]').click();
  const content = await page.evaluate(() => {
    const s = window.__biaoyue_store__.getState();
    const tab = s.tabs[s.activeTabId];
    return tab ? tab.content : "";
  });
  expect(content).toContain("**");
});

test("证据：胶囊四态截图", async ({ page }) => {
  const dir = process.env.EVIDENCE_DIR;
  test.skip(!dir, "EVIDENCE_DIR 未设置");
  await boot(page);
  const first = await openCapsule(page);
  await page.screenshot({ path: `${dir}/capsule-open.png` });
  await first.locator('.capsule-btn[data-action="format-bold"]').click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${dir}/capsule-executed.png` });
  const second = await openCapsule(page);
  await page.screenshot({ path: `${dir}/capsule-reopened.png` });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${dir}/capsule-closed.png` });
  void second;
});
