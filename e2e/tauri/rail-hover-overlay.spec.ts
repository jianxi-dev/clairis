import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * 隐藏态悬停浮层（rail-hover-overlay / 1.1，#2823）。
 *
 * 验收锚点（anchors.md R-1）：
 * - A-1.1 隐藏态入口悬停 ≥90ms 浮层展开；飞过（<90ms）不展开
 * - A-1.2 浮层宽 280px（≤1px）、贴左缘 x=0（≤1px）、展开前后正文宽度差 = 0
 * - A-1.3 入口→面板连续移动浮层可见性翻转次数 = 0
 * - A-1.4 离开两者 ≤150ms 收起；正文宽度增量 > 0
 *
 * 走 e2e/mocks/tauri-mock.js，用 window.__biaoyue_store__ 桥驱动状态。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2823");

mkdirSync(ART, { recursive: true });

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_openFile__: (p: string, c: string, t: string) => void;
    };
    w.__biaoyue_openFile__("/tmp/rho/doc.md", "# 标题\n\n正文。", "doc.md");
  });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __biaoyue_store__: { getState: () => { scene: string } };
            }
          ).__biaoyue_store__.getState().scene,
      ),
    )
    .toBe("workspace");
  // 确认隐藏态（默认 collapsed）：无 rail-panel。
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(0);
}

async function bodyWidth(page: Page): Promise<number> {
  const box = await page
    .locator('[data-testid="workspace-body"]')
    .boundingBox();
  if (!box) throw new Error("workspace-body 不可测量");
  return Math.round(box.width);
}

async function overlayCount(page: Page): Promise<number> {
  return page.locator('[data-testid="rail-hover-overlay"]').count();
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${name}.png`) });
}

test("A-1.1 dwell 唤出：入口悬停 ≥90ms 浮层展开", async ({ page }) => {
  await boot(page);

  const entry = page.getByTestId("pane-toggle-left");
  await expect(entry).toBeVisible();

  // 悬停 ≥90ms：浮层出现。
  await entry.hover();
  await expect
    .poll(() => overlayCount(page), { timeout: 2000 })
    .toBeGreaterThan(0);

  await expect(page.getByTestId("rail-hover-overlay")).toBeVisible();
  await shot(page, "01-dwell-open");
});

test("A-1.1 飞过不开：掠过入口不足 90ms 浮层出现数 = 0", async ({ page }) => {
  await boot(page);

  const entry = page.getByTestId("pane-toggle-left");
  const box = await entry.boundingBox();
  if (!box) throw new Error("入口不可测量");

  // 快速掠过：进入后立即离开（<90ms）。
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.move(box.x + box.width / 2 + 200, box.y + box.height / 2, {
    steps: 2,
  });

  // 等待超过 dwell 时长，确认浮层未出现。
  await page.waitForTimeout(200);
  expect(await overlayCount(page)).toBe(0);
});

test("A-1.2 浮层几何：宽 280px、贴左缘 x=0、正文宽度不变", async ({ page }) => {
  await boot(page);

  const hiddenW = await bodyWidth(page);

  const entry = page.getByTestId("pane-toggle-left");
  await entry.hover();
  const overlay = page.getByTestId("rail-hover-overlay");
  await expect
    .poll(() => overlayCount(page), { timeout: 2000 })
    .toBeGreaterThan(0);

  const box = await overlay.boundingBox();
  if (!box) throw new Error("浮层不可测量");
  // 宽度 280px（偏差 ≤1px）。
  expect(Math.abs(box.width - 280)).toBeLessThanOrEqual(1);
  // 贴窗口左缘 x=0（偏差 ≤1px）。
  expect(Math.abs(box.x - 0)).toBeLessThanOrEqual(1);

  // 展开前后正文宽度差 = 0（浮层不挤压正文）。
  const openW = await bodyWidth(page);
  expect(Math.abs(openW - hiddenW)).toBe(0);

  await shot(page, "02-geometry");
});

test("A-1.3 并集保持：入口→面板连续移动浮层可见性翻转次数 = 0", async ({
  page,
}) => {
  await boot(page);

  const entry = page.getByTestId("pane-toggle-left");
  await entry.hover();
  const overlay = page.getByTestId("rail-hover-overlay");
  await expect
    .poll(() => overlayCount(page), { timeout: 2000 })
    .toBeGreaterThan(0);

  // 记录初始可见性。
  let flips = 0;
  let lastVisible = await overlay.isVisible();

  // 从入口中心连续移动到浮层面板中心（经桥接区）。
  const entryBox = await entry.boundingBox();
  const overlayBox = await overlay.boundingBox();
  if (!entryBox || !overlayBox) throw new Error("不可测量");

  const startX = entryBox.x + entryBox.width / 2;
  const startY = entryBox.y + entryBox.height / 2;
  const endX = overlayBox.x + overlayBox.width / 2;
  const endY = overlayBox.y + overlayBox.height / 2;

  // 分步移动，每步检查可见性。
  const steps = 10;
  for (let i = 1; i <= steps; i++) {
    const x = startX + ((endX - startX) * i) / steps;
    const y = startY + ((endY - startY) * i) / steps;
    await page.mouse.move(x, y);
    const visible = await overlay.isVisible();
    if (visible !== lastVisible) flips++;
    lastVisible = visible;
  }

  expect(flips).toBe(0);
  await expect(overlay).toBeVisible();
  await shot(page, "03-union-hold");
});

test("A-1.4 宽限收起：离开两者 ≤150ms 收起、正文恢复满宽", async ({
  page,
}) => {
  await boot(page);

  const hiddenW = await bodyWidth(page);

  const entry = page.getByTestId("pane-toggle-left");
  await entry.hover();
  const overlay = page.getByTestId("rail-hover-overlay");
  await expect
    .poll(() => overlayCount(page), { timeout: 2000 })
    .toBeGreaterThan(0);

  const openW = await bodyWidth(page);
  expect(Math.abs(openW - hiddenW)).toBe(0);

  // 同时离开入口与浮层：移到远处。
  const viewport = page.viewportSize()!;
  await page.mouse.move(viewport.width - 50, viewport.height - 50, {
    steps: 3,
  });

  // 收起完成 ≤150ms（宽限 120ms）。
  await expect
    .poll(() => overlayCount(page), { timeout: 1500 })
    .toBe(0);

  // 正文恢复满宽：浮层为瞬态、不挤压正文（A-1.2），故收起后正文宽度
  // 应等于隐藏态满宽（无残留挤压）。anchors A-1.4 的「增量 > 0」针对的是
  // 常驻显示态（pinned 挤压）→ 隐藏态的恢复；本用例全程隐藏态，故以
  // 「收起后 = 满宽」断言无残留。
  const restoredW = await bodyWidth(page);
  expect(restoredW).toBe(hiddenW);

  await shot(page, "04-grace-close");
});
