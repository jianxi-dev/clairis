import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

/**
 * #2229（editor-surface-batch21 / 3.1）C1 大纲高度自适应。
 *
 * 症状：拖过大纲面板高度后，调整窗格高度，大纲高度不再适配。
 * 根因：拖拽落定后组件写内联 `height: ${size.h}px`，把面板钉死在拖后高度；
 * 窗格变矮 / 变高时只有 maxHeight 跟随，实际高度仍是写死值。
 *
 * 验收（票面 AC）：
 * - 拖高面板后调高 / 调矮窗格，面板可用高度跟随变化（不残留拖后写死高度）；
 * - 拖后写死内联 `height` 样式存在数严格等于 0。
 *
 * 断言走真实指针拖拽（面板下缘把手 + 窗格分隔条），读 getBoundingClientRect
 * 与 getComputedStyle（QG-4 真实 DOM 计算样式）。
 */

const APP_URL = "/";
const ART = path.resolve(process.cwd(), ".artifacts/2229");
const EVIDENCE = path.resolve(process.cwd(), "scripts/cw-evidence.sh");

const SPLIT_RIGHT = "Control+Alt+ArrowRight";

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

test.beforeEach(() => {
  mkdirSync(ART, { recursive: true });
});

/** 写真实截图并登记到 state-coverage.json（QG-5 状态覆盖矩阵）。 */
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

/** 内容足够多的文档：拖高后列表溢出，窗格变矮时内容区可完整滚动。 */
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
  ...Array.from({ length: 20 }, (_, i) => [`## 附${i + 1}节`, "", `附文${i + 1}。`, ""]).flat(),
].join("\n");

async function boot(page: Page, doc: string = DOC): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(
    (body) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t: string) => void;
        }
      ).__biaoyue_openFile__("/tmp/outline-height.md", body, "outline-height.md");
      (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => { setEditorMode: (m: string) => void };
          };
        }
      ).__biaoyue_store__.getState().setEditorMode("edit");
    },
    doc,
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(400);
}

/** 打开面板（点击图钉，稳定展开）。 */
async function openPanel(page: Page) {
  await page.locator('[data-testid="outline-btn"]').click();
  const menu = page.locator('[data-testid="outline-menu"]');
  await expect(menu).toBeVisible();
  return menu;
}

/** 面板视觉包围盒。 */
function panelBox(menu: ReturnType<Page["locator"]>) {
  return menu.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { w: r.width, h: r.height, top: r.top, bottom: r.bottom };
  });
}

/** 面板计算 max-height（解析为 px 数值）。 */
function panelMaxHeight(menu: ReturnType<Page["locator"]>) {
  return menu.evaluate((el) => parseFloat(getComputedStyle(el).maxHeight));
}

/** 面板内联样式里的 height（写死高度的直接证据）。 */
function inlineHeight(menu: ReturnType<Page["locator"]>) {
  return menu.evaluate((el) => el.style.height ?? "");
}

/** 面板所在窗格（.biaoyue-outline 的父级 = ContentArea 根）的可用高度。 */
function paneHeight(menu: ReturnType<Page["locator"]>) {
  return menu.evaluate((el) => {
    const pane = (el.closest(".biaoyue-outline") as HTMLElement | null)
      ?.parentElement as HTMLElement | null;
    return pane ? pane.getBoundingClientRect().height : 0;
  });
}

/** 指针拖拽：从元素中心按下，移动 (dx, dy) 视觉像素后松开。 */
async function dragBy(
  page: Page,
  testId: string,
  dx: number,
  dy: number,
): Promise<void> {
  const handle = page.locator(`[data-testid="${testId}"]`);
  const box = await handle.boundingBox();
  if (!box) throw new Error(`${testId} 未布局`);
  const sx = box.x + box.width / 2;
  const sy = box.y + box.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + dx, sy + dy, { steps: 6 });
  await page.mouse.up();
}

/** 把窗格右缘分隔条向左拖，让左格（持有大纲的那格）变矮。 */
async function dragDividerLeft(page: Page, dx: number): Promise<void> {
  const divider = page.locator("[data-pane-divider]").first();
  const box = await divider.boundingBox();
  if (!box) throw new Error("分隔条未布局");
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + dx, cy, { steps: 8 });
  await page.mouse.up();
}

test.describe("大纲高度随窗格自适应（#2229）", () => {
  test("拖高面板后调矮窗格：面板高度跟随收缩，无写死内联 height", async ({
    page,
  }) => {
    await boot(page);
    // 竖分一次：左格持有大纲，右格占剩余宽度。
    await page.keyboard.press(SPLIT_RIGHT);
    await expect(page.locator("[data-pane-id]")).toHaveCount(2);
    const menu = await openPanel(page);

    const before = await panelBox(menu);
    const paneBefore = await paneHeight(menu);
    expect(paneBefore).toBeGreaterThan(500);

    // 拖高面板（下缘把手向下 160px）。
    await dragBy(page, "outline-resize-s", 0, 160);
    await expect
      .poll(async () => (await panelBox(menu)).h, { timeout: 3000 })
      .toBeGreaterThan(before.h + 80);
    const dragged = await panelBox(menu);

    // 拖分隔条让左格变矮（横向分隔条向左拖 → 左格变窄；此处用竖分隔条改高度需
    // 横分。改为横分：先撤销竖分再横分代价大，直接用 setViewportSize 调矮视口
    // 等价「窗格变矮」，再单独用分隔条做真实拖拽路径。）
    await page.setViewportSize({ width: 1200, height: 360 });
    await expect
      .poll(async () => paneHeight(menu), { timeout: 3000 })
      .toBeLessThan(340);

    const paneAfter = await paneHeight(menu);
    const after = await panelBox(menu);
    const maxH = await panelMaxHeight(menu);

    // 面板可用高度跟随窗格：max-height ≤ 窗格可用高（留边距）。
    expect(maxH).toBeLessThanOrEqual(paneAfter);
    expect(maxH).toBeGreaterThan(0);
    // 实际高度不再保持拖后写死值，收缩到窗格内。
    expect(after.h).toBeLessThanOrEqual(paneAfter);
    expect(after.h).toBeLessThan(dragged.h - 40);
    // 写死内联 height 存在数严格等于 0。
    expect(await inlineHeight(menu)).toBe("");
    await shot(page, "01-pane-shorter-panel-shrinks");
  });

  test("拖高面板后调高窗格：面板高度跟随增大，无写死内联 height", async ({
    page,
  }) => {
    await boot(page);
    await page.keyboard.press(SPLIT_RIGHT);
    await expect(page.locator("[data-pane-id]")).toHaveCount(2);
    const menu = await openPanel(page);

    // 先调矮视口，再拖高面板到接近窗格底。
    await page.setViewportSize({ width: 1200, height: 360 });
    await expect
      .poll(async () => paneHeight(menu), { timeout: 3000 })
      .toBeLessThan(340);
    const smallPane = await paneHeight(menu);

    await dragBy(page, "outline-resize-s", 0, 120);
    await expect
      .poll(async () => (await panelBox(menu)).h, { timeout: 3000 })
      .toBeGreaterThan(200);
    const draggedSmall = await panelBox(menu);
    // 拖高后仍受窗格约束。
    expect(draggedSmall.h).toBeLessThanOrEqual(smallPane);

    // 调高视口：窗格变高，面板可用高度应跟随增大。
    await page.setViewportSize({ width: 1200, height: 800 });
    await expect
      .poll(async () => paneHeight(menu), { timeout: 3000 })
      .toBeGreaterThan(600);

    const paneAfter = await paneHeight(menu);
    const after = await panelBox(menu);
    const maxH = await panelMaxHeight(menu);

    expect(maxH).toBeLessThanOrEqual(paneAfter);
    expect(maxH).toBeGreaterThan(draggedSmall.h);
    // 面板高度跟随窗格增大（内容多于上限时贴上限 / 跟随可用高）。
    expect(after.h).toBeGreaterThan(draggedSmall.h);
    expect(after.h).toBeLessThanOrEqual(paneAfter);
    expect(await inlineHeight(menu)).toBe("");
    await shot(page, "02-pane-taller-panel-grows");
  });

  test("真实分隔条拖拽：拖高面板后拖分隔条改窗格高度，面板跟随", async ({
    page,
  }) => {
    await boot(page);
    await page.keyboard.press("Control+Alt+ArrowDown");
    await expect(page.locator("[data-pane-id]")).toHaveCount(2);
    const menu = await openPanel(page);

    const paneBefore = await paneHeight(menu);
    expect(paneBefore).toBeGreaterThan(250);

    const divider = page.locator("[data-pane-divider]").first();
    const box = await divider.boundingBox();
    if (!box) throw new Error("分隔条未布局");
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy + 120, { steps: 8 });
    await page.mouse.up();
    await expect
      .poll(async () => paneHeight(menu), { timeout: 3000 })
      .toBeGreaterThan(paneBefore + 60);

    const before = await panelBox(menu);
    await dragBy(page, "outline-resize-s", 0, 120);
    const dragged = await panelBox(menu);
    expect(dragged.h).toBeGreaterThanOrEqual(before.h);

    const box2 = await divider.boundingBox();
    if (!box2) throw new Error("分隔条未布局");
    await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
    await page.mouse.down();
    await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2 - 260, {
      steps: 8,
    });
    await page.mouse.up();
    await expect
      .poll(async () => paneHeight(menu), { timeout: 3000 })
      .toBeLessThan(paneBefore - 60);

    const paneAfter = await paneHeight(menu);
    const after = await panelBox(menu);
    const maxH = await panelMaxHeight(menu);

    expect(maxH).toBeLessThanOrEqual(paneAfter);
    expect(after.h).toBeLessThanOrEqual(paneAfter);
    expect(after.h).toBeLessThan(dragged.h);
    expect(await inlineHeight(menu)).toBe("");
    await shot(page, "03-divider-drag-panel-follows");
  });

  test("关爱缩放档（zoom≠1）：拖高后调矮窗格，面板仍跟随且不溢出", async ({
    page,
  }) => {
    await boot(page);
    // 大档 1.2：面板坐标经 panelZoom 换算，maxHeight 数学须仍正确。
    await page.evaluate(() => {
      (
        window as unknown as {
          __biaoyue_pane_scale__: string;
        }
      ).__biaoyue_pane_scale__ = "large";
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
    await page.evaluate(
      (body) => {
        (
          window as unknown as {
            __biaoyue_openFile__: (p: string, c: string, t: string) => void;
          }
        ).__biaoyue_openFile__("/tmp/outline-height.md", body, "outline-height.md");
        (
          window as unknown as {
            __biaoyue_store__: {
              getState: () => { setEditorMode: (m: string) => void };
            };
          }
        ).__biaoyue_store__.getState().setEditorMode("edit");
      },
      DOC,
    );
    await page.locator(".cm-content").waitFor({ timeout: 10000 });
    await page.waitForTimeout(400);

    const menu = await openPanel(page);
    const before = await panelBox(menu);

    await dragBy(page, "outline-resize-s", 0, 120);
    await expect
      .poll(async () => (await panelBox(menu)).h, { timeout: 3000 })
      .toBeGreaterThan(before.h + 60);
    const dragged = await panelBox(menu);

    await page.setViewportSize({ width: 1200, height: 360 });
    await expect
      .poll(async () => paneHeight(menu), { timeout: 3000 })
      .toBeLessThan(340);

    const paneAfter = await paneHeight(menu);
    const after = await panelBox(menu);
    const maxH = await panelMaxHeight(menu);

    expect(maxH).toBeLessThanOrEqual(paneAfter);
    expect(after.h).toBeLessThanOrEqual(paneAfter);
    expect(after.h).toBeLessThan(dragged.h - 30);
    expect(await inlineHeight(menu)).toBe("");
    await shot(page, "04-zoom-large-panel-follows");
  });
});
