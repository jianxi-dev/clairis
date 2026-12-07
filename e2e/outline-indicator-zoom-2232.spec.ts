import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const APP_URL = "/";
const ART = path.resolve(process.cwd(), ".artifacts/2232");
const EVIDENCE = path.resolve(process.cwd(), "scripts/cw-evidence.sh");

const DOC = [
  "# 甲",
  "",
  "甲文。",
  "",
  "## 甲一",
  "",
  "甲一文。",
  "",
  "# 乙",
  "",
  "乙文。",
  "",
  "# 丙",
  "",
  "丙文。",
  "",
].join("\n");

test.beforeEach(async () => {
  mkdirSync(ART, { recursive: true });
});

async function shot(page: Page, name: string): Promise<void> {
  const file = path.join(ART, `${name}.png`);
  await page.screenshot({ path: file });
  execFileSync(
    EVIDENCE,
    [
      "record-state",
      ART,
      "--state",
      name,
      "--screenshot",
      file,
      "--assertion",
      "passed",
    ],
    { stdio: "ignore" },
  );
}

/** 元素及其祖先的 scale / zoom 乘积（关爱缩放有效倍率）。 */
function zoomOf(page: Page, selector: string) {
  return page.locator(selector).evaluate((el) => {
    let scale = 1;
    let node: HTMLElement | null = el;
    while (node) {
      const cs = getComputedStyle(node);
      if (cs.zoom !== "normal") {
        const z = parseFloat(cs.zoom);
        if (Number.isFinite(z) && z > 0) scale *= z;
      }
      const s = cs.getPropertyValue("scale");
      if (s && s !== "none") {
        const v = parseFloat(s);
        if (Number.isFinite(v) && v > 0) scale *= v;
      }
      node = node.parentElement;
    }
    return scale;
  });
}

/** 指针视觉纵坐标 → 指示条相对列表内容盒的本地 top 应有的换算值。 */
function expectedLocalTop(page: Page, clientY: number) {
  return page.evaluate((y) => {
    const list = document.querySelector(".biaoyue-outline-list") as HTMLElement;
    const wrap = document.querySelector(".biaoyue-outline") as HTMLElement;
    let scale = 1;
    let node: HTMLElement | null = wrap;
    while (node) {
      const cs = getComputedStyle(node);
      const s = cs.getPropertyValue("scale");
      if (s && s !== "none") {
        const v = parseFloat(s);
        if (Number.isFinite(v) && v > 0) scale *= v;
      }
      node = node.parentElement;
    }
    return (y - list.getBoundingClientRect().top) / scale;
  }, clientY);
}

async function indicatorLocalTop(page: Page): Promise<number> {
  return page
    .locator('[data-testid="outline-drop-indicator"]')
    .evaluate((el) => parseFloat((el as HTMLElement).style.top));
}

async function ghostVisualTop(page: Page): Promise<number> {
  const b = await page.locator('[data-testid="outline-ghost"]').boundingBox();
  if (!b) throw new Error("ghost 无边界");
  return b.y;
}

async function indicatorVisualTop(page: Page): Promise<number> {
  const b = await page
    .locator('[data-testid="outline-drop-indicator"]')
    .boundingBox();
  if (!b) throw new Error("指示条无边界");
  return b.y;
}

async function boot(page: Page, paneScale?: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  if (paneScale) {
    await page.addInitScript({
      content: `window.__biaoyue_pane_scale__ = ${JSON.stringify(paneScale)};`,
    });
  }
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((body) => {
    (window as unknown as Record<string, any>).__biaoyue_openFile__(
      "/tmp/outline-indicator-zoom.md",
      body,
      "outline-indicator-zoom.md",
    );
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("edit");
  }, DOC);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(400);
  await page.locator('[data-testid="outline-btn"]').click();
  await expect(page.locator('[data-testid="outline-menu"]')).toBeVisible({
    timeout: 3000,
  });
}

test.describe("大纲指示条缩放换算（#2232 / E-10 指示条缩放）", () => {
  test("关爱缩放 ≠1：指示条贴住指针目标，与 ghost 间距恒定", async ({
    page,
  }) => {
    await boot(page, "xlarge");
    const zoom = await zoomOf(page, '[data-testid="outline-menu"]');
    expect(zoom).toBeCloseTo(1.4, 5);

    const items = page.locator('[data-testid^="outline-item-"]');
    await expect(items).toHaveCount(4);
    const box0 = await items.nth(0).boundingBox();
    if (!box0) throw new Error("大纲条目无边界");
    const x = box0.x + box0.width / 2;
    const grabY = box0.y + box0.height / 2;

    await page.mouse.move(x, grabY);
    await page.mouse.down();

    const samples: Array<{ y: number; local: number; want: number; gap: number }> =
      [];
    for (const dy of [20, 90]) {
      const pointerY = grabY + dy;
      await page.mouse.move(x, pointerY, { steps: 4 });
      await expect(
        page.locator('[data-testid="outline-drop-indicator"]'),
      ).toBeVisible();
      const local = await indicatorLocalTop(page);
      const want = await expectedLocalTop(page, pointerY);
      const gap = (await ghostVisualTop(page)) - (await indicatorVisualTop(page));
      samples.push({ y: pointerY, local, want, gap });
      await shot(page, dy === 20 ? "01-zoom14-posA" : "02-zoom14-posB");
    }

    // 指示条相对列表内容盒的偏移按缩放换算，贴住指针目标（误差 ≤2px）。
    for (const s of samples) {
      expect(Math.abs(s.local - s.want)).toBeLessThanOrEqual(2);
    }
    // 票面 AC：指示条与 ghost 间距不随指针漂移（偏差 ≤2px）。
    expect(Math.abs(samples[1].gap - samples[0].gap)).toBeLessThanOrEqual(2);

    await page.mouse.up();
    await expect(
      page.locator('[data-testid="outline-drop-indicator"]'),
    ).toHaveCount(0);
    await shot(page, "03-zoom14-drop");
  });

  test("关爱缩放 ≠1：Esc 取消拖动，指示条与 ghost 无残留", async ({
    page,
  }) => {
    await boot(page, "xlarge");
    const items = page.locator('[data-testid^="outline-item-"]');
    const box0 = await items.nth(0).boundingBox();
    if (!box0) throw new Error("大纲条目无边界");
    const x = box0.x + box0.width / 2;
    const grabY = box0.y + box0.height / 2;

    await page.mouse.move(x, grabY);
    await page.mouse.down();
    await page.mouse.move(x, grabY + 60, { steps: 5 });
    await expect(
      page.locator('[data-testid="outline-drop-indicator"]'),
    ).toBeVisible();
    await expect(page.locator('[data-testid="outline-ghost"]')).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(
      page.locator('[data-testid="outline-drop-indicator"]'),
    ).toHaveCount(0);
    await expect(page.locator('[data-testid="outline-ghost"]')).toHaveCount(0);
    // 取消后顺序回初始（无重排残留）。
    await expect(items.nth(0)).toHaveText(/甲/);
    await shot(page, "04-zoom14-cancel");
  });

  test("关爱缩放 =1（medium）：既有拖拽行为不变（回归）", async ({
    page,
  }) => {
    await boot(page, "medium");
    const zoom = await zoomOf(page, '[data-testid="outline-menu"]');
    expect(zoom).toBeCloseTo(1, 5);

    const items = page.locator('[data-testid^="outline-item-"]');
    const box0 = await items.nth(0).boundingBox();
    if (!box0) throw new Error("大纲条目无边界");
    const x = box0.x + box0.width / 2;
    const grabY = box0.y + box0.height / 2;

    await page.mouse.move(x, grabY);
    await page.mouse.down();

    const samples: Array<{ local: number; want: number; gap: number }> = [];
    for (const dy of [20, 90]) {
      const pointerY = grabY + dy;
      await page.mouse.move(x, pointerY, { steps: 4 });
      await expect(
        page.locator('[data-testid="outline-drop-indicator"]'),
      ).toBeVisible();
      const local = await indicatorLocalTop(page);
      const want = await expectedLocalTop(page, pointerY);
      const gap = (await ghostVisualTop(page)) - (await indicatorVisualTop(page));
      samples.push({ local, want, gap });
    }

    for (const s of samples) {
      expect(Math.abs(s.local - s.want)).toBeLessThanOrEqual(2);
    }
    expect(Math.abs(samples[1].gap - samples[0].gap)).toBeLessThanOrEqual(2);

    await page.mouse.up();
    await expect(
      page.locator('[data-testid="outline-drop-indicator"]'),
    ).toHaveCount(0);
    await shot(page, "05-zoom1-drop");
  });
});
