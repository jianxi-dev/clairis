import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import path from "node:path";

/**
 * #1985 双击标题栏收起的意图判定与几何：抖动/拖拽不得收缩，干净双击收缩且标题栏不位移。
 *
 * headless 无法合成「物理抖动双击」：手动 down/move/up 序列被 pointer capture 吞掉，
 * 不触发原生 click/dblclick；page.mouse.dblclick() 无位移。因此抖动否决逻辑由
 * 纯函数单测覆盖（src/__tests__/searchTitleCollapseDecision.test.ts），本文件覆盖
 * 可达路径：干净 dblclick 收起/展开、拖拽不收缩、拖后干净 dblclick 正常收缩。
 *
 * 断言一律走真实几何（boundingBox）与节点计数。
 */

const ART = path.resolve(process.cwd(), ".artifacts/1985");
const EVIDENCE = path.resolve(process.cwd(), "scripts/cw-evidence.sh");

const DOC = [
  "# 属性面板",
  "",
  "这是属性面板的正文。",
  "",
  "## 第二段",
  "",
  "属性面板可以配置。",
].join("\n");

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("http://localhost:1427", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page): Promise<void> {
  await page.evaluate((body) => {
    (
      window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
      }
    ).__biaoyue_openFile__("/tmp/jitter1985.md", body, "jitter1985.md");
  }, DOC);
  await page.locator(".cm-content").waitFor({ state: "attached", timeout: 10000 });
}

async function setMode(page: Page, mode: "edit" | "preview"): Promise<void> {
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (m: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode(m as "edit" | "preview");
  }, mode);
}

async function openFloat(page: Page, query = "属性"): Promise<void> {
  await page.keyboard.press("Meta+f");
  const float = page.locator('[data-testid="search-float"]');
  await expect(float).toBeVisible();
  if (query) {
    await page.locator('[data-testid="search-float-input"]').fill(query);
    await expect(
      page.locator('[data-testid="search-float-hit"]').first(),
    ).toBeVisible();
  }
}

function resultCount(page: Page) {
  return page.locator('[data-testid="search-float-results"]').count();
}

async function handleBox(page: Page) {
  const box = await page
    .locator('[data-testid="search-float-handle"]')
    .boundingBox();
  if (!box) throw new Error("标题栏未布局");
  return box;
}

async function floatBox(page: Page) {
  const box = await page.locator('[data-testid="search-float"]').boundingBox();
  if (!box) throw new Error("浮窗未布局");
  return box;
}

function shot(page: Page, name: string, state: string): Promise<string> {
  const file = path.join(ART, `${name}.png`);
  return page.screenshot({ path: file }).then(() => {
    execFileSync(
      EVIDENCE,
      [
        "record-state",
        ART,
        "--state",
        state,
        "--screenshot",
        file,
        "--assertion",
        "passed",
      ],
      { stdio: "ignore" },
    );
    return file;
  });
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await setMode(page, "edit");
});

test("干净双击收起：结果区隐藏且标题栏位置不动（|Δ| ≤1px）", async ({
  page,
}) => {
  await openFloat(page);

  const handleBefore = await handleBox(page);
  const box = handleBefore;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);

  await expect.poll(async () => resultCount(page), { timeout: 3000 }).toBe(0);

  const handleAfter = await handleBox(page);
  expect(Math.abs(handleAfter.x - handleBefore.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(handleAfter.y - handleBefore.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(handleAfter.width - handleBefore.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(handleAfter.height - handleBefore.height)).toBeLessThanOrEqual(1);
  await shot(page, "01-clean-dblclick-collapse-no-move", "clean-dblclick-collapse-no-move");
});

test("拖拽 10px：浮窗位移且不收起", async ({ page }) => {
  await openFloat(page);

  const before = await floatBox(page);
  const box = await handleBox(page);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 10, cy, { steps: 5 });
  await page.mouse.up();

  const after = await floatBox(page);
  expect(Math.abs(after.x - before.x)).toBeGreaterThanOrEqual(5);
  await expect(
    page.locator('[data-testid="search-float-results"]'),
  ).toBeVisible();
  expect(
    await page.locator('[data-testid="search-float-hit"]').count(),
  ).toBeGreaterThanOrEqual(1);
  await shot(page, "02-drag-not-collapse", "drag-not-collapse");
});

test("拖后再来一次干净双击：正常收起（否决已自净）", async ({ page }) => {
  await openFloat(page);

  const box = await handleBox(page);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 10, cy, { steps: 5 });
  await page.mouse.up();
  await expect(
    page.locator('[data-testid="search-float-results"]'),
  ).toBeVisible();

  const moved = await handleBox(page);
  await page.mouse.move(moved.x + moved.width / 2, moved.y + moved.height / 2);
  await page.mouse.dblclick(moved.x + moved.width / 2, moved.y + moved.height / 2);

  await expect.poll(async () => resultCount(page), { timeout: 3000 }).toBe(0);
  await shot(page, "03-drag-then-clean-dblclick-collapse", "drag-then-clean-dblclick-collapse");
});

test("收起态干净双击展开：结果区恢复且不位移", async ({ page }) => {
  await openFloat(page);

  const handleBefore = await handleBox(page);
  await page.mouse.move(
    handleBefore.x + handleBefore.width / 2,
    handleBefore.y + handleBefore.height / 2,
  );
  await page.mouse.dblclick(
    handleBefore.x + handleBefore.width / 2,
    handleBefore.y + handleBefore.height / 2,
  );
  await expect.poll(async () => resultCount(page), { timeout: 3000 }).toBe(0);

  const collapsed = await handleBox(page);
  await page.mouse.move(
    collapsed.x + collapsed.width / 2,
    collapsed.y + collapsed.height / 2,
  );
  await page.mouse.dblclick(
    collapsed.x + collapsed.width / 2,
    collapsed.y + collapsed.height / 2,
  );
  await expect
    .poll(async () => resultCount(page), { timeout: 3000 })
    .toBe(1);

  const handleAfter = await handleBox(page);
  expect(Math.abs(handleAfter.x - handleBefore.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(handleAfter.y - handleBefore.y)).toBeLessThanOrEqual(1);
  await shot(page, "04-collapsed-expand-no-move", "collapsed-expand-no-move");
});
