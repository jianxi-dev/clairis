import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const DOC = ["# 标题", "", "第一段正文", "", "第二段正文", ""].join("\n");
const WHEEL = '[data-testid="selection-roulette"]';
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const HOTKEY = `${MOD}+Shift+Space`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate((body) => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__("/tmp/roulette-third.md", body, "roulette.md");
    win.__biaoyue_store__.getState().setEditorMode("edit");
    win.__biaoyue_editor_store__.getState().setConfig({ selectionToolbar: "roulette" });
  }, DOC);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
});

async function openWheel(page: Page) {
  await page.locator(".cm-line").nth(2).click({ clickCount: 3 });
  await page.keyboard.press(HOTKEY);
  const wheel = page.locator(WHEEL);
  await expect(wheel).toBeVisible({ timeout: 3000 });
  if ((await wheel.getAttribute("data-form")) === "hub") {
    await wheel.locator('[data-testid="roulette-center"]').dblclick();
  }
}

async function openConvertGroup(page: Page) {
  await page.locator('[data-sector="convert"]').click({ force: true });
  await page
    .locator('path[data-band="2"][data-action="convert-heading-group"]')
    .click({
      force: true,
    });
}

test("颜色扇区使用水滴图标", async ({ page }) => {
  await openWheel(page);
  const icon = page.locator('[data-sector-label="color"] .sr-root-icon');
  await expect(icon).toHaveAttribute("data-icon", "droplet");
});

test("三层展开后轮盘降到 90%，默认高亮一格并随指针同向移动", async ({
  page,
}) => {
  await openWheel(page);
  await openConvertGroup(page);

  const rootSector = page.locator('[data-sector="convert"]');
  await expect(rootSector).toHaveCSS("opacity", "0.9");
  const third = page.locator('.sr-sec[data-band="3"]');
  expect(await third.count()).toBeGreaterThan(1);
  await expect(page.locator('.sr-sec[data-band="3"].hot')).toHaveCount(1);

  const box = await page.locator(WHEEL).boundingBox();
  if (!box) throw new Error("轮盘不可测量");
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const radius = 105;
  const indexes: number[] = [];
  for (const deg of [-35, -20, -5, 10, 25]) {
    const rad = ((deg - 90) * Math.PI) / 180;
    await page.mouse.move(
      cx + Math.cos(rad) * radius,
      cy + Math.sin(rad) * radius,
    );
    await page.waitForTimeout(60);
    const hot = page.locator('.sr-sec[data-band="3"].hot').first();
    indexes.push(Number(await hot.getAttribute("data-idx")));
  }
  for (let i = 1; i < indexes.length; i += 1) {
    expect(indexes[i]).toBeGreaterThanOrEqual(indexes[i - 1]);
  }
});

test("扇区提示为胶囊且浮在轮盘上层，圆心保留操作说明", async ({ page }) => {
  await openWheel(page);
  await page.locator('[data-sector="smart"]').hover();
  const tip = page.locator(".app-tip");
  await expect(tip).toBeVisible({ timeout: 3000 });
  await expect(tip).toContainText("智能");
  const shape = await tip.evaluate((el) => ({
    radius: parseFloat(getComputedStyle(el).borderRadius),
    height: el.getBoundingClientRect().height,
  }));
  expect(shape.radius).toBeGreaterThanOrEqual(shape.height / 2);

  await page.clock.install();
  await page.locator('[data-testid="roulette-center"]').hover();
  await page.clock.fastForward(60_000);
  await expect(tip).toContainText("格式刷");

  // 提示胶囊必须浮在轮盘上层，否则被盘面（z-index 3000）盖住看不见（#637）。
  const tipZ = await tip.evaluate((el) => Number(getComputedStyle(el).zIndex));
  const wheelZ = await page
    .locator('[data-testid="selection-roulette"]')
    .evaluate((el) => Number(getComputedStyle(el).zIndex));
  expect(tipZ).toBeGreaterThan(wheelZ);
});

// QG-5 证据探针（#637）：EVIDENCE_DIR 设置时采集四态截图，平时跳过。
test("evidence: 轮盘提示四态", async ({ page }) => {
  const dir = process.env.EVIDENCE_DIR;
  test.skip(!dir, "EVIDENCE_DIR 未设置");
  await openWheel(page);
  await page
    .locator('[data-testid="selection-roulette"]')
    .screenshot({ path: `${dir}/wheel-open.png` });

  await page.locator('[data-sector="smart"]').hover();
  await expect(page.locator(".app-tip")).toContainText("智能", {
    timeout: 3000,
  });
  await page
    .locator('[data-testid="selection-roulette"]')
    .screenshot({ path: `${dir}/wheel-sector-tip.png` });

  await page.clock.install();
  await page.locator('[data-testid="roulette-center"]').hover();
  await page.clock.fastForward(60_000);
  await expect(page.locator(".app-tip")).toContainText("格式刷");
  await page.screenshot({ path: `${dir}/tip-visible-above-wheel.png` });

  await page.mouse.move(640, 400, { steps: 5 });
  await page.clock.runFor(200);
  await expect(page.locator(".app-tip")).toHaveCount(0);
  await page.screenshot({ path: `${dir}/wheel-closed-or-tip-cleared.png` });
});
