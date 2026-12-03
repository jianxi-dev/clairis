import { test, expect, type Page } from "@playwright/test";

/**
 * #1989（editor-surface-batch26 / 1.1）：大纲面板可拖拽宽高 + 随窗格自适应 + 内容完整滚动。
 *
 * 几何契约：
 * - 右缘 / 下缘 / 右下角把手拖拽 → 面板计算宽 / 高随之变化；
 * - 窗格调矮后 max-height ≤ 窗格可用高，列表 scrollHeight > clientHeight（可完整滚动）；
 * - 重开回默认尺寸（会话内，无残留）。
 */

const APP_URL = "/";

const DOC = [
  "# 第一章",
  "",
  ...Array.from({ length: 30 }, (_, i) => `段落 ${i + 1}。`).flatMap((line) => [
    line,
    "",
  ]),
  "## 第二节",
  "",
  ...Array.from({ length: 30 }, (_, i) => `尾段 ${i + 1}。`).flatMap((line) => [
    line,
    "",
  ]),
  "### 小节 A",
  "",
  "结尾。",
  "",
  // 追加足够多的标题，保证窗格变矮时列表内容溢出、可完整滚动。
  ...Array.from({ length: 20 }, (_, i) => [`## 附${i + 1}节`, "", `附文${i + 1}。`, ""]).flat(),
].join("\n");

async function boot(page: Page, doc: string = DOC): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((body) => {
    (window as unknown as Record<string, any>).__biaoyue_openFile__(
      "/tmp/outline-resize.md",
      body,
      "outline-resize.md",
    );
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("edit");
  }, doc);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(400);
}

/** 内容较少的文档：默认高度未达上限，便于验证拖高生效。 */
const SMALL_DOC = [
  "# 第一章",
  "",
  "正文。",
  "",
  "## 第二节",
  "",
  "更多。",
  "",
  "### 小节 A",
  "",
  "结尾。",
  "",
].join("\n");

/** 打开面板（点击图钉，稳定展开）。 */
async function openPanel(page: Page) {
  const btn = page.locator('[data-testid="outline-btn"]');
  await btn.click();
  const menu = page.locator('[data-testid="outline-menu"]');
  await expect(menu).toBeVisible();
  return menu;
}

/** 读面板计算尺寸。 */
function panelSize(menu: ReturnType<Page["locator"]>) {
  return menu.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { w: r.width, h: r.height };
  });
}

/** 读面板所在窗格（.biaoyue-outline 的父级，即 ContentArea 根）的可用高度。 */
function paneHeight(menu: ReturnType<Page["locator"]>) {
  return menu.evaluate((el) => {
    const pane = (el.closest(".biaoyue-outline") as HTMLElement | null)
      ?.parentElement as HTMLElement | null;
    return pane ? pane.getBoundingClientRect().height : 0;
  });
}

test.describe("大纲面板拖拽缩放（#1989）", () => {
  test("拖右缘改宽", async ({ page }) => {
    await boot(page);
    const menu = await openPanel(page);
    const before = await panelSize(menu);

    const handle = page.locator('[data-testid="outline-resize-e"]');
    await expect(handle).toBeVisible();
    const hb = await handle.boundingBox();
    if (!hb) throw new Error("右缘把手无边界");

    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2 + 80, hb.y + hb.height / 2, {
      steps: 5,
    });
    await page.mouse.up();

    await expect
      .poll(async () => (await panelSize(menu)).w, { timeout: 3000 })
      .toBeGreaterThan(before.w + 40);
  });

  test("拖下缘改高", async ({ page }) => {
    await boot(page, SMALL_DOC);
    const menu = await openPanel(page);
    const before = await panelSize(menu);

    const handle = page.locator('[data-testid="outline-resize-s"]');
    await expect(handle).toBeVisible();
    const hb = await handle.boundingBox();
    if (!hb) throw new Error("下缘把手无边界");

    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 + 80, {
      steps: 5,
    });
    await page.mouse.up();

    await expect
      .poll(async () => (await panelSize(menu)).h, { timeout: 3000 })
      .toBeGreaterThan(before.h + 40);
  });

  test("拖右下角同时改宽高", async ({ page }) => {
    await boot(page, SMALL_DOC);
    const menu = await openPanel(page);
    const before = await panelSize(menu);

    const handle = page.locator('[data-testid="outline-resize-se"]');
    await expect(handle).toBeVisible();
    const hb = await handle.boundingBox();
    if (!hb) throw new Error("右下角把手无边界");

    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      hb.x + hb.width / 2 + 60,
      hb.y + hb.height / 2 + 60,
      { steps: 5 },
    );
    await page.mouse.up();

    const after = await panelSize(menu);
    expect(after.w).toBeGreaterThan(before.w + 30);
    expect(after.h).toBeGreaterThan(before.h + 30);
  });

  test("窗格调矮：max-height ≤ 窗格可用高且列表可完整滚动", async ({
    page,
  }) => {
    await boot(page);
    const menu = await openPanel(page);

    // 把浏览器视口调矮，窗格随之变矮。
    await page.setViewportSize({ width: 1200, height: 360 });
    await expect
      .poll(async () => paneHeight(menu), { timeout: 3000 })
      .toBeLessThan(340);

    const pane = await paneHeight(menu);
    const maxH = await menu.evaluate(
      (el) => parseFloat(getComputedStyle(el).maxHeight),
    );
    // 面板最大显示高度不得超过窗格可用高度（留边距）。
    expect(maxH).toBeLessThanOrEqual(pane);
    expect(maxH).toBeGreaterThan(0);

    // 列表可滚动：内容高度 > 可视高度，且能滚到底部条目。
    const list = menu.locator(".biaoyue-outline-list");
    await expect(list).toBeVisible();
    const metrics = await list.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);

    await list.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    const scrolled = await list.evaluate((el) => el.scrollTop);
    expect(scrolled).toBeGreaterThan(0);
  });

  test("重开回默认尺寸（会话内无残留）", async ({ page }) => {
    await boot(page);
    const menu = await openPanel(page);
    const initial = await panelSize(menu);

    // 拖右缘放大。
    const handle = page.locator('[data-testid="outline-resize-e"]');
    const hb = await handle.boundingBox();
    if (!hb) throw new Error("右缘把手无边界");
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2 + 70, hb.y + hb.height / 2, {
      steps: 5,
    });
    await page.mouse.up();
    await expect
      .poll(async () => (await panelSize(menu)).w, { timeout: 3000 })
      .toBeGreaterThan(initial.w + 30);

    // 关闭（Esc）后重开：回到默认宽度。
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    const reopened = await openPanel(page);
    const fresh = await panelSize(reopened);
    expect(Math.abs(fresh.w - initial.w)).toBeLessThanOrEqual(1);
  });
});
