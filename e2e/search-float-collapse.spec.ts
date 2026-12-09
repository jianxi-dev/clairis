import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import path from "node:path";

/**
 * #1853 空查询隐藏 + 标题栏收起 + 点分布条展开（D4 / S-3）。
 *
 * 验收（票面）：
 * - 空查询时结果区节点数严格为 0（空态）。
 * - 有查询时双击标题栏收起为「输入 + 分布条」，结果区节点数 0；
 *   点分布条刻度或重新输入后结果区恢复（≥1）。
 * - 拖动标题栏移动浮窗（位移 >4px）不触发收起；双击（位移 ≤4px）才收起。
 *
 * 断言一律走真实双击（dblclick）/真实拖动（mouse.down/move/up）与节点计数。
 */

const ART = path.resolve(process.cwd(), ".artifacts/1853");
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

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(`http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page): Promise<void> {
  await page.evaluate((body) => {
    (
      window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
      }
    ).__biaoyue_openFile__("/tmp/collapse1853.md", body, "collapse1853.md");
  }, DOC);
  await page
    .locator(".cm-content")
    .waitFor({ state: "attached", timeout: 10000 });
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

/** 结果区节点数（收起 / 空查询时必须为 0）。 */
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

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await setMode(page, "edit");
});

test("空查询：结果区节点数严格为 0（不渲染空态）", async ({ page }) => {
  await page.keyboard.press("Meta+f");
  await expect(page.locator('[data-testid="search-float"]')).toBeVisible();

  // 空查询：结果区节点不存在。
  expect(await resultCount(page)).toBe(0);
  await shot(page, "01-empty-query-no-results", "empty-query-no-results");

  // 无匹配（查询非空但无命中）：现有空态文案保留，结果区仍在。
  await page
    .locator('[data-testid="search-float-input"]')
    .fill("不存在的词xyz");
  await expect(
    page.locator('[data-testid="search-float-results"]'),
  ).toBeVisible();
  await expect(page.locator(".search-float-empty")).toHaveText("无命中");
  await shot(
    page,
    "02-no-match-keeps-empty-state",
    "no-match-keeps-empty-state",
  );
});

test("有查询双击标题栏收起为「输入 + 分布条」，结果区节点数 0", async ({
  page,
}) => {
  await openFloat(page);

  const handle = page.locator('[data-testid="search-float-handle"]');
  const box = await handleBox(page);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  await page.mouse.move(cx, cy);
  await page.mouse.dblclick(cx, cy);

  // 收起：结果区节点 0，输入行与分布条仍在。
  await expect.poll(async () => resultCount(page)).toBe(0);
  await expect(
    page.locator('[data-testid="search-float-input"]'),
  ).toBeVisible();
  await expect(page.locator('[data-testid="search-float-dist"]')).toBeVisible();
  await shot(page, "03-collapsed-input-dist", "collapsed-input-dist");
});

test("收起态点分布条刻度恢复结果区（≥1）", async ({ page }) => {
  await openFloat(page);

  const handle = page.locator('[data-testid="search-float-handle"]');
  const box = await handleBox(page);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(async () => resultCount(page)).toBe(0);

  // 点分布条刻度 → 展开。
  const tick = page.locator('[data-testid="search-float-dist-tick"]').first();
  await tick.click();
  await expect
    .poll(async () => page.locator('[data-testid="search-float-hit"]').count())
    .toBeGreaterThanOrEqual(1);
  await shot(page, "04-tick-expands", "tick-expands");
});

test("收起态重新输入恢复结果区（≥1）", async ({ page }) => {
  await openFloat(page);

  const box = await handleBox(page);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(async () => resultCount(page)).toBe(0);

  // 重新输入（query 变化）→ 展开。
  await page.locator('[data-testid="search-float-input"]').fill("面板");
  await expect
    .poll(async () => page.locator('[data-testid="search-float-hit"]').count())
    .toBeGreaterThanOrEqual(1);
  await shot(page, "05-refill-expands", "refill-expands");
});

test("拖动标题栏 >4px 不收起，且浮窗确实移动", async ({ page }) => {
  await openFloat(page);

  const before = await page
    .locator('[data-testid="search-float"]')
    .boundingBox();
  if (!before) throw new Error("浮窗未布局");

  const box = await handleBox(page);
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 80, startY + 40, { steps: 8 });
  await page.mouse.up();

  // 拖动确实移动了浮窗。
  const after = await page
    .locator('[data-testid="search-float"]')
    .boundingBox();
  if (!after) throw new Error("浮窗未布局");
  expect(Math.abs(after.x - before.x)).toBeGreaterThan(20);
  expect(Math.abs(after.y - before.y)).toBeGreaterThan(20);

  // 位移 >4px：不收起，结果区仍在（drilling 态）。
  await expect(
    page.locator('[data-testid="search-float-results"]'),
  ).toBeVisible();
  expect(
    await page.locator('[data-testid="search-float-hit"]').count(),
  ).toBeGreaterThanOrEqual(1);
  await shot(page, "06-drag-not-collapse", "drag-not-collapse");
});
