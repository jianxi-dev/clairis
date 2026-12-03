import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * #2034：拖动搜索浮窗边缘把手缩放时，面板内结果行与面板外正文被原生拖选误选。
 *
 * 与 #2016（大纲 resize）/ #2032（图片查看 pan）同缺陷类：resize 拖拽只做
 * setPointerCapture，没有文档级选择抑制。把手自身 user-select:none 只盖把手，
 * 拖拽指针扫过结果行（.search-float-hit 内文本）与浮窗外的 CM6 正文时，原生
 * 拖选接管。
 *
 * 断言（复刻用户路径，非「拖结果行」——那是 #2016 时的假阴性探针）：
 *   1. 前置对照：结果行文本与正文文本默认可被程序化选中；
 *   2. 按住右缘把手拖过结果行与面板外正文，全程 document.getSelection() 无选区；
 *   3. 松手后同一文本节点恢复可选（抑制是拖拽期临时态）。
 *
 * headless Chromium 不产生原生拖选（#2032 已踩），故补 defaultPrevented
 * 判别式：修复后 pointerdown 被 preventDefault，修复前不会。
 */

const ART = path.resolve(process.cwd(), ".artifacts/2034");
mkdirSync(ART, { recursive: true });

const DOC = [
  "# 业务面板",
  "",
  "业务属性一",
  "",
  "业务属性二",
  "",
  "业务属性三",
  "",
  "业务属性四",
  "",
  "业务属性五",
  "",
  ...Array.from({ length: 12 }, (_, i) => `业务命中 ${i + 1}`),
].join("\n");

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((body) => {
    (
      window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
      }
    ).__biaoyue_openFile__("/tmp/drag-select-2034.md", body, "drag-select-2034.md");
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (m: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode("edit");
  }, DOC);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

async function openSearch(page: Page): Promise<void> {
  await page.keyboard.press("Meta+f");
  const input = page.locator('[data-testid="search-float-input"]');
  await expect(input).toBeFocused();
  await input.fill("业务");
  await expect(page.locator('[data-testid="search-float-hit"]')).toHaveCount(18);
}

/** 选区状态：是否折叠 + 锚点是否落在浮窗内 / 浮窗外。 */
function readSelection(): {
  collapsed: boolean;
  insideFloat: boolean;
  outsideFloat: boolean;
  text: string;
} {
  const sel = window.getSelection();
  const float = document.querySelector(
    '[data-testid="search-float"]',
  ) as HTMLElement | null;
  const anchor = sel?.anchorNode ?? null;
  return {
    collapsed: sel?.isCollapsed ?? true,
    insideFloat: Boolean(anchor && float && float.contains(anchor)),
    outsideFloat: Boolean(anchor && float && !float.contains(anchor)),
    text: sel?.toString() ?? "",
  };
}

/** 在浮窗内结果行制造确定性选区（前置对照：证明文本默认可选）。 */
function selectFloatText(): boolean {
  const float = document.querySelector(
    '[data-testid="search-float"]',
  ) as HTMLElement | null;
  if (!float) return false;
  const walker = document.createTreeWalker(float, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text | null;
  while (node && (node.textContent?.length ?? 0) < 4) {
    node = walker.nextNode() as Text | null;
  }
  if (!node) return false;
  const range = document.createRange();
  range.setStart(node, 0);
  range.setEnd(node, Math.min(4, node.textContent?.length ?? 0));
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  return !!sel && !sel.isCollapsed;
}

/** 在浮窗外正文制造确定性选区（前置对照：证明正文默认可选）。 */
function selectBodyText(): boolean {
  const content = document.querySelector(".cm-content") as HTMLElement | null;
  if (!content) return false;
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text | null;
  while (node && (node.textContent?.length ?? 0) < 4) {
    node = walker.nextNode() as Text | null;
  }
  if (!node) return false;
  const range = document.createRange();
  range.setStart(node, 0);
  range.setEnd(node, Math.min(4, node.textContent?.length ?? 0));
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  return !!sel && !sel.isCollapsed;
}

/** 把手 pointerdown 是否被 preventDefault（#2034 修复判别式）。 */
function installDownRecorder(): void {
  document.addEventListener(
    "pointerdown",
    (e) => {
      (window as unknown as Record<string, unknown>).__downDefaultPrevented =
        e.defaultPrevented;
    },
    false,
  );
}

function downDefaultPrevented(): boolean {
  return Boolean(
    (window as unknown as Record<string, unknown>).__downDefaultPrevented,
  );
}

/** 拖拽期间 document.body 的计算 user-select（#2034 修复判别式：拖拽期必须 none）。 */
function bodyUserSelect(): string {
  return getComputedStyle(document.body).userSelect;
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openSearch(page);
});

test("拖右缘把手扫过结果行与正文：无选区，松手恢复可选（#2034）", async ({
  page,
}) => {
  // 前置对照：浮窗内与浮窗外文本默认可选（否则「无选区」证明不了抑制生效）。
  expect(await page.evaluate(selectFloatText)).toBe(true);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  expect(await page.evaluate(selectBodyText)).toBe(true);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());

  const handle = page.locator('[data-testid="search-float-resize-e"]');
  await expect(handle).toBeVisible();
  const hb = await handle.boundingBox();
  if (!hb) throw new Error("右缘把手未布局");
  const startX = hb.x + hb.width / 2;
  const startY = hb.y + hb.height / 2;

  // 浮窗根与视口尺寸：拖拽路径要扫过结果行并越出浮窗右缘落到正文。
  const float = page.locator('[data-testid="search-float"]');
  const fb = await float.boundingBox();
  if (!fb) throw new Error("浮窗未布局");
  const vw = page.viewportSize()?.width ?? 1200;

  await page.mouse.move(startX, startY);
  await page.evaluate(installDownRecorder);
  await page.mouse.down();
  // 分多步向右拖：起点在浮窗右缘，路径扫过结果行文本并越出浮窗落到正文。
  await page.mouse.move(startX + 40, startY, { steps: 4 });
  await page.mouse.move(Math.min(fb.x + fb.width + 120, vw - 8), startY, {
    steps: 6,
  });

  expect(await page.evaluate(downDefaultPrevented)).toBe(true);
  const sel = await page.evaluate(readSelection);
  expect(sel.collapsed, `出现选区: ${sel.text}`).toBe(true);
  expect(await page.evaluate(bodyUserSelect)).toBe("none");

  await page.mouse.up();
  await page.evaluate(() => window.getSelection()?.removeAllRanges());

  // 松手后恢复可选：浮窗内与正文文本节点都能再被选中。
  expect(await page.evaluate(selectFloatText)).toBe(true);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  expect(await page.evaluate(selectBodyText)).toBe(true);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await page.screenshot({ path: path.join(ART, "resize-e-drag.png") });
});

test("拖下缘把手扫过结果行与正文：无选区，松手恢复可选（#2034）", async ({
  page,
}) => {
  expect(await page.evaluate(selectFloatText)).toBe(true);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  expect(await page.evaluate(selectBodyText)).toBe(true);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());

  const handle = page.locator('[data-testid="search-float-resize-s"]');
  await expect(handle).toBeVisible();
  const hb = await handle.boundingBox();
  if (!hb) throw new Error("下缘把手未布局");
  const startX = hb.x + hb.width / 2;
  const startY = hb.y + hb.height / 2;

  const float = page.locator('[data-testid="search-float"]');
  const fb = await float.boundingBox();
  if (!fb) throw new Error("浮窗未布局");
  const vh = page.viewportSize()?.height ?? 800;

  await page.mouse.move(startX, startY);
  await page.evaluate(installDownRecorder);
  await page.mouse.down();
  // 向下拖：扫过结果行并越出浮窗下缘落到正文。
  await page.mouse.move(startX, startY + 40, { steps: 4 });
  await page.mouse.move(startX, Math.min(fb.y + fb.height + 120, vh - 8), {
    steps: 6,
  });

  expect(await page.evaluate(downDefaultPrevented)).toBe(true);
  const sel = await page.evaluate(readSelection);
  expect(sel.collapsed, `出现选区: ${sel.text}`).toBe(true);
  expect(await page.evaluate(bodyUserSelect)).toBe("none");

  await page.mouse.up();
  await page.evaluate(() => window.getSelection()?.removeAllRanges());

  expect(await page.evaluate(selectFloatText)).toBe(true);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  expect(await page.evaluate(selectBodyText)).toBe(true);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await page.screenshot({ path: path.join(ART, "resize-s-drag.png") });
});

test("拖标题栏移动扫过正文：无选区，松手恢复可选（#2034 move 同审计）", async ({
  page,
}) => {
  expect(await page.evaluate(selectBodyText)).toBe(true);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());

  const handle = page.locator('[data-testid="search-float-handle"]');
  await expect(handle).toBeVisible();
  const hb = await handle.boundingBox();
  if (!hb) throw new Error("标题栏未布局");
  // 起点取标题栏中部（避开两端 resize 把手命中区）。
  const startX = hb.x + hb.width / 2;
  const startY = hb.y + hb.height / 2;

  await page.mouse.move(startX, startY);
  await page.evaluate(installDownRecorder);
  await page.mouse.down();
  // 斜向拖过浮窗外的正文区域。
  await page.mouse.move(startX - 120, startY + 120, { steps: 8 });

  expect(await page.evaluate(downDefaultPrevented)).toBe(true);
  const sel = await page.evaluate(readSelection);
  expect(sel.collapsed, `出现选区: ${sel.text}`).toBe(true);
  expect(await page.evaluate(bodyUserSelect)).toBe("none");

  await page.mouse.up();
  await page.evaluate(() => window.getSelection()?.removeAllRanges());

  expect(await page.evaluate(selectBodyText)).toBe(true);
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await page.screenshot({ path: path.join(ART, "move-drag.png") });
});
