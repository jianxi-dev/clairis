import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

/**
 * 悬停预览开关默认关 + 左半触发（#1852 / D7 / S-4）。
 *
 * 走 e2e/mocks/tauri-mock.js：save_config 把整份配置写进 localStorage.__mock_config，
 * load_config 原样返回，因此「设置开启 → 重启 → 仍生效」可真实往返。
 * 断言一律落到预览卡节点数与计算样式，不停留在「元素存在」。
 *
 * 验收（票面）：
 * - 默认（未开启）时，指针在结果行任意位置都不弹预览卡。
 * - 开启后，指针在结果行左半（x < 行宽 50%）弹预览卡；右半不弹。
 * - 关闭开关后，左半也不再弹卡（取消后无残留预览卡）。
 */

const ART = path.resolve(process.cwd(), ".artifacts/1852");
const EVIDENCE = path.resolve(process.cwd(), "scripts/cw-evidence.sh");

const DOC = [
  "# 属性面板",
  "",
  "属性面板的正文。",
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
  await page.goto("http://localhost:1424", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page): Promise<void> {
  await page.evaluate((body) => {
    (
      window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
      }
    ).__biaoyue_openFile__("/tmp/hover1852.md", body, "hover1852.md");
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
  await page.locator('[data-testid="search-float-input"]').fill(query);
  await expect(
    page.locator('[data-testid="search-float-hit"]').first(),
  ).toBeVisible();
}

async function openSettings(page: Page): Promise<void> {
  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await page.locator('[data-settings-nav="editor"]').click();
  await expect(
    page.locator('[data-testid="settings-search-float"]'),
  ).toBeVisible();
}

async function closeSettings(page: Page): Promise<void> {
  await page.locator('[aria-label="关闭设置"]').click();
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);
}

/** 开启/关闭「悬停预览」开关（设置面板）。 */
async function setHoverPreview(page: Page, on: boolean): Promise<void> {
  const toggle = page.locator('[data-testid="search-hover-preview"]');
  if (on) {
    await toggle.check();
    await expect(toggle).toBeChecked();
  } else {
    await toggle.uncheck();
    await expect(toggle).not.toBeChecked();
  }
}

/** 结果行几何：返回行 box 与左半/右半代表点（真实指针移动用）。 */
async function rowPoints(page: Page): Promise<{
  left: { x: number; y: number };
  right: { x: number; y: number };
  mid: number;
}> {
  const row = page.locator('[data-testid="search-float-hit"]').first();
  const box = await row.boundingBox();
  if (!box) throw new Error("结果行未布局");
  const mid = box.x + box.width / 2;
  return {
    left: { x: box.x + box.width * 0.25, y: box.y + box.height / 2 },
    right: { x: box.x + box.width * 0.75, y: box.y + box.height / 2 },
    mid,
  };
}

async function storedHoverPreview(
  page: Page,
): Promise<boolean | null | undefined> {
  return page.evaluate(() => {
    const raw = localStorage.getItem("__mock_config");
    if (!raw) return undefined;
    const cfg = JSON.parse(raw) as Record<string, unknown>;
    const v = cfg.searchHoverPreview;
    return typeof v === "boolean" ? v : null;
  });
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await setMode(page, "edit");
});

test("默认关：指针在结果行左半与右半都不弹预览卡", async ({ page }) => {
  await openFloat(page);
  const card = page.locator('[data-testid="search-float-hover-card"]');
  const pts = await rowPoints(page);

  await page.mouse.move(pts.left.x, pts.left.y);
  await expect(card).toHaveCount(0);
  await shot(page, "01-default-off-left", "default-off-left");

  await page.mouse.move(pts.right.x, pts.right.y);
  await expect(card).toHaveCount(0);
  await shot(page, "01-default-off-right", "default-off-right");

  // 写盘口径：默认未配置 → null（不是 false）
  expect(await storedHoverPreview(page)).toBeFalsy();
});

test("设置开启后：指针在左半弹预览卡，右半不弹", async ({ page }) => {
  await openSettings(page);
  await setHoverPreview(page, true);
  await expect.poll(() => storedHoverPreview(page)).toBe(true);
  await closeSettings(page);

  await openFloat(page);
  const card = page.locator('[data-testid="search-float-hover-card"]');
  const pts = await rowPoints(page);

  await page.mouse.move(pts.left.x, pts.left.y);
  await expect(card).toBeVisible();
  await expect(card).toContainText("L1 · 标题");
  await shot(page, "02-on-left-card", "on-left-card");

  await page.mouse.move(pts.right.x, pts.right.y);
  await expect(card).toHaveCount(0);
  await shot(page, "02-on-right-no-card", "on-right-no-card");
});

test("开启后右半不弹、移回左半重新弹（同一行内左右切换）", async ({ page }) => {
  await openSettings(page);
  await setHoverPreview(page, true);
  await closeSettings(page);

  await openFloat(page);
  const card = page.locator('[data-testid="search-float-hover-card"]');
  const pts = await rowPoints(page);

  await page.mouse.move(pts.left.x, pts.left.y);
  await expect(card).toBeVisible();
  await page.mouse.move(pts.right.x, pts.right.y);
  await expect(card).toHaveCount(0);
  await page.mouse.move(pts.left.x, pts.left.y);
  await expect(card).toBeVisible();
  await shot(page, "03-left-right-left", "left-right-left");
});

test("开启后：左半到右半连续移动跨过 50% 瞬间关卡（真机残留守卫）", async ({
  page,
}) => {
  await openSettings(page);
  await setHoverPreview(page, true);
  await closeSettings(page);

  await openFloat(page);
  const card = page.locator('[data-testid="search-float-hover-card"]');
  const row = page.locator('[data-testid="search-float-hit"]').first();
  const box = await row.boundingBox();
  if (!box) throw new Error("结果行未布局");
  const y = box.y + box.height / 2;
  const mid = box.x + box.width / 2;

  await page.mouse.move(box.x + box.width * 0.25, y);
  await expect(card).toBeVisible();
  // 连续两步跨过 50%：第一步仍在左半，第二步到右半。
  await page.mouse.move(mid - 2, y);
  await expect(card).toBeVisible();
  await page.mouse.move(mid + 2, y);
  await expect(card).toHaveCount(0);
  await shot(page, "05-cross-mid-closes", "cross-mid-closes");
});

test("开启后：指针从行外直接进入右半不挂卡，再入左半正常弹卡", async ({
  page,
}) => {
  await openSettings(page);
  await setHoverPreview(page, true);
  await closeSettings(page);

  await openFloat(page);
  const card = page.locator('[data-testid="search-float-hover-card"]');
  const row = page.locator('[data-testid="search-float-hit"]').first();
  const box = await row.boundingBox();
  if (!box) throw new Error("结果行未布局");
  const y = box.y + box.height / 2;

  // 先移到行外（指针不在任何结果行上），再一步跨进右半——mouseenter 落在右半。
  await page.mouse.move(box.x - 200, y);
  await expect(card).toHaveCount(0);
  await page.mouse.move(box.x + box.width * 0.75, y);
  await expect(card).toHaveCount(0);
  await shot(page, "06-enter-right-no-card", "enter-right-no-card");

  // 同一行内移到左半：enter/move 判定正确，卡照常唤出。
  await page.mouse.move(box.x + box.width * 0.25, y);
  await expect(card).toBeVisible();
  await shot(page, "06-enter-left-card", "enter-left-card");
});

test("关闭开关后：左半不再弹、无残留预览卡", async ({ page }) => {
  await openSettings(page);
  await setHoverPreview(page, true);
  await closeSettings(page);

  await openFloat(page);
  const card = page.locator('[data-testid="search-float-hover-card"]');
  const pts = await rowPoints(page);

  await page.mouse.move(pts.left.x, pts.left.y);
  await expect(card).toBeVisible();

  // 关开关（浮窗仍在后台打开）
  await openSettings(page);
  await setHoverPreview(page, false);
  await expect.poll(() => storedHoverPreview(page)).toBe(false);
  await closeSettings(page);

  // 残留卡必须消失
  await expect(card).toHaveCount(0);
  await shot(page, "04-off-no-residual", "off-no-residual");

  // 左半重新悬停也不弹
  await page.mouse.move(pts.right.x, pts.right.y);
  await page.mouse.move(pts.left.x, pts.left.y);
  await expect(card).toHaveCount(0);
  await shot(page, "04-off-left-no-card", "off-left-no-card");
});
