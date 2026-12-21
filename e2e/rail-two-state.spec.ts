import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * 阅读空间左栏两态（viewer-document-foundations / #2762 task 1.1）。
 *
 * 两态：显示（280px flex 常驻）/ 隐藏（不占宽度）。无 12px 边缘条、无 hover 唤出。
 * 走 e2e/mocks/tauri-mock.js，用 window.__biaoyue_store__ 桥驱动状态。
 * ⌘ 用 Control 代替（App 判定 metaKey || ctrlKey）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2762");

mkdirSync(ART, { recursive: true });

async function boot(page: Page): Promise<void> {
  // 本 spec 的语义是「隐藏态起点」：窗口内宽 <960 时自动规则折叠（4.4 / #2936），
  // 用窄视口保留隐藏前提，断言本身不变。
  await page.setViewportSize({ width: 800, height: 800 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_openFile__: (p: string, c: string, t: string) => void;
    };
    w.__biaoyue_openFile__("/tmp/rr/design.md", "# 设计", "设计笔记");
    w.__biaoyue_openFile__("/tmp/rr/spec.html", "<p>设计</p>", "设计规范");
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

async function bodyWidth(page: Page): Promise<number> {
  const box = await page
    .locator('[data-testid="workspace-body"]')
    .boundingBox();
  if (!box) throw new Error("workspace-body 不可测量");
  return Math.round(box.width);
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${name}.png`) });
}

test("隐藏态无边缘条；左缘 hover 不唤出；⌘\\ 显示为 280px flex 常驻", async ({
  page,
}) => {
  await boot(page);

  // 隐藏态：既不渲染 rail-edge，也不渲染 rail-panel
  await expect(page.locator('[data-testid="rail-edge"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(0);
  await shot(page, "01-hidden");

  const hiddenW = await bodyWidth(page);

  // 指针移到窗口左缘：不自动展开（hover 唤出已废弃）
  const viewport = page.viewportSize()!;
  await page.mouse.move(2, viewport.height / 2, { steps: 4 });
  await page.waitForTimeout(500);
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="rail-edge"]')).toHaveCount(0);

  // ⌘\ 显示：280px flex 常驻，正文让出 280px
  await page.keyboard.press("Control+\\");
  const panel = page.locator('[data-testid="rail-panel"]');
  await expect(panel).toHaveAttribute("data-rail-state", "pinned");
  await expect
    .poll(async () => {
      const b = await panel.boundingBox();
      return b ? Math.round(b.width) : -1;
    })
    .toBe(280);
  const pinnedW = await bodyWidth(page);
  expect(Math.abs(hiddenW - pinnedW - 280)).toBeLessThanOrEqual(2);
  await shot(page, "02-visible");
});

test("⌘\\ 显示 → 隐藏 → 显示往返；隐藏态正文恢复满宽", async ({ page }) => {
  await boot(page);

  const hiddenW = await bodyWidth(page);

  // 显示
  await page.keyboard.press("Control+\\");
  let panel = page.locator('[data-testid="rail-panel"]');
  await expect(panel).toHaveAttribute("data-rail-state", "pinned");
  const pinnedW = await bodyWidth(page);
  expect(pinnedW).toBeLessThan(hiddenW - 200);

  // 隐藏：面板不残留，正文恢复满宽
  await page.keyboard.press("Control+\\");
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="rail-edge"]')).toHaveCount(0);
  await expect.poll(() => bodyWidth(page)).toBe(hiddenW);

  // 再显示：宽度仍是 280（记忆值）
  await page.keyboard.press("Control+\\");
  panel = page.locator('[data-testid="rail-panel"]');
  await expect(panel).toHaveAttribute("data-rail-state", "pinned");
  await expect
    .poll(async () => {
      const b = await panel.boundingBox();
      return b ? Math.round(b.width) : -1;
    })
    .toBe(280);
  await shot(page, "03-roundtrip");
});

test("默认宽度严格 280；隐藏态正文宽度大于显示态", async ({ page }) => {
  await boot(page);

  const hiddenW = await bodyWidth(page);
  await page.keyboard.press("Control+\\");
  const panel = page.locator('[data-testid="rail-panel"]');
  const box = await panel.boundingBox();
  if (!box) throw new Error("rail-panel 不可测量");
  expect(Math.round(box.width)).toBe(280);
  const visibleW = await bodyWidth(page);
  expect(hiddenW).toBeGreaterThan(visibleW);
  expect(hiddenW - visibleW).toBeGreaterThanOrEqual(279);
});

test("显示态拖宽持久化：隐藏→显示后宽度仍是拖过的值", async ({ page }) => {
  await boot(page);

  await page.keyboard.press("Control+\\");
  const panel = page.locator('[data-testid="rail-panel"]');
  await expect(panel).toHaveAttribute("data-rail-state", "pinned");

  const handle = page.locator('[data-testid="rail-resize-handle"]');
  await expect(handle).toHaveCount(1);
  const hb = await handle.boundingBox();
  if (!hb) throw new Error("rail-resize-handle 不可测量");
  const x = hb.x + hb.width / 2;
  const y = hb.y + hb.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 8 });
  await page.mouse.up();

  await expect
    .poll(async () => (await panel.boundingBox())?.width ?? 0)
    .toBeGreaterThan(280);
  const resized = Math.round((await panel.boundingBox())?.width ?? 0);
  await shot(page, "04-width-persisted");

  // 隐藏 → 显示：宽度回到拖过的值（记忆值），不是默认 280
  await page.keyboard.press("Control+\\");
  await expect(page.locator('[data-testid="rail-panel"]')).toHaveCount(0);
  await page.keyboard.press("Control+\\");
  await expect(panel).toHaveAttribute("data-rail-state", "pinned");
  await expect
    .poll(async () => Math.round((await panel.boundingBox())?.width ?? 0))
    .toBe(resized);
});
