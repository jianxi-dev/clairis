import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * 标题栏左右栏切换图标（viewer-document-foundations / #2763 task 1.2）。
 *
 * panelLeft：红绿灯右侧避让区内，点击 / ⌘\ 切阅读空间栏（#2762 两态）。
 * panelRight：窗格最右侧全局唯一，点击 / ⌘⇧A 切右侧 Agent 入口。
 * 走 e2e/mocks/tauri-mock.js，用 window.__biaoyue_store__ 桥驱动状态。
 * ⌘ 用 Control 代替（App 判定 metaKey || ctrlKey）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2763");

mkdirSync(ART, { recursive: true });

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_openFile__: (p: string, c: string, t: string) => void;
    };
    w.__biaoyue_openFile__("/tmp/pt/a.md", "# 甲", "甲笔记");
    w.__biaoyue_openFile__("/tmp/pt/b.md", "# 乙", "乙笔记");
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
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${name}.png`) });
}

test("左图标在避让区内可见，点击切换左栏显示/隐藏", async ({ page }) => {
  await boot(page);

  const toggle = page.locator('[data-testid="pane-toggle-left"]');
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(0);
  await shot(page, "01-left-icon-rail-hidden");

  // 点击 → 左栏显示，图标高亮
  await toggle.click();
  const panel = page.locator('[data-testid="rail-panel"]');
  await expect(panel).toHaveAttribute("data-rail-state", "pinned");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await shot(page, "02-left-icon-toggles-rail-on");

  // 再点击 → 左栏隐藏，图标恢复常规色
  await toggle.click();
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");

  // ⌘\ 与图标同效
  await page.keyboard.press("Control+\\");
  await expect(panel).toHaveAttribute("data-rail-state", "pinned");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
});

test("右图标全局唯一（单 pane 与多 pane 均为 1），点击切 AI 入口", async ({
  page,
}) => {
  await boot(page);

  const right = page.locator('[data-testid="pane-toggle-right"]');
  await expect(right).toHaveCount(1);
  await expect(right).toBeVisible();
  await expect(right).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("[data-agent-sidebar]")).toHaveCount(0);
  await shot(page, "03-right-icon-single-pane");

  // 点击 → 打开右侧 Agent 边栏（⌘⇧A 同一命令），图标高亮
  await right.click();
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
  await expect(right).toHaveAttribute("aria-pressed", "true");

  // 多 pane：右图标仍唯一，不复制到每个 pane header
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: { getState: () => { splitPane: (d: string) => void } };
    };
    w.__biaoyue_store__.getState().splitPane("row");
  });
  await expect(page.locator('[data-testid="pane-header"]')).toHaveCount(2);
  await expect(page.locator('[data-testid="pane-toggle-right"]')).toHaveCount(1);
  await shot(page, "04-right-icon-multi-pane");
});

test("左图标不压红绿灯避让区、不压页签", async ({ page }) => {
  await boot(page);

  const toggle = page.locator('[data-testid="pane-toggle-left"]');
  const reserve = page.locator('[data-testid="window-controls-reserve"]');
  await expect(toggle).toBeVisible();
  await expect(reserve).toBeVisible();

  const tb = await toggle.boundingBox();
  const rb = await reserve.boundingBox();
  if (!tb || !rb) throw new Error("左图标 / 避让区不可测量");
  // 图标落在避让区框内（允许 1px 取整误差）
  expect(tb.x).toBeGreaterThanOrEqual(rb.x - 1);
  expect(tb.x + tb.width).toBeLessThanOrEqual(rb.x + rb.width + 1);

  // 与页签不重叠：图标右缘在首个页签左缘之前
  const tab = page.locator('[role="tab"]').first();
  const tabBox = await tab.boundingBox();
  if (!tabBox) throw new Error("页签不可测量");
  expect(tb.x + tb.width).toBeLessThanOrEqual(tabBox.x + 1);
});
