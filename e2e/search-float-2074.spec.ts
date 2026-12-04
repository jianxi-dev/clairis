import { test, expect, type Page } from "@playwright/test";

/**
 * #2074 搜索浮窗三个真机缺陷（#2062 后续）：
 *   1. 默认弹出右侧越界（关爱档 zoom≠1 时右缘超出宿主）；
 *   2. 向右拖不到边（拖左后再往右，右侧一段拖不过去）；
 *   3. 空关键字首次拖尺寸把空结果区展开（收缩后再拖不再展开，不对称）。
 *
 * 根因：拖拽链单位混用——指针位移与 rect 是视觉 px，placement 写内联
 * left/top 是本地 px。zoom=1 巧合等价，关爱档（scale≠1）时起点被放大、
 * 右侧拖不到。修复后全链统一到本地 px。
 *
 * 断言走真实渲染的 boundingBox / 计算样式，覆盖 zoom=1 与关爱档 large(1.2)。
 */

const DOC = [
  "# 搜索浮窗定位",
  "",
  "甲属性一",
  "",
  "乙属性二",
  "",
  "丙属性三",
  "",
  ...Array.from({ length: 12 }, (_, i) => `命中 ${i + 1}`),
].join("\n");

async function boot(page: Page, paneScale?: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  if (paneScale) {
    await page.addInitScript({
      content: `window.__biaoyue_pane_scale__ = ${JSON.stringify(paneScale)};`,
    });
  }
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((body) => {
    (
      window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
      }
    ).__biaoyue_openFile__("/tmp/search-2074.md", body, "search-2074.md");
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setEditorMode: (m: string) => void } };
      }
    ).__biaoyue_store__.getState().setEditorMode("edit");
  }, DOC);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

/** 设置默认位置（走设置界面，与真机同链路）。 */
async function setDefaultPos(page: Page, pos: "left" | "center" | "right"): Promise<void> {
  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await page.locator('[data-settings-nav="editor"]').click();
  await page.locator(`[data-testid="search-panel-pos-${pos}"]`).click();
  await page.locator('[aria-label="关闭设置"]').click();
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);
}

async function floatBox(page: Page) {
  const box = await page.locator('[data-testid="search-float"]').boundingBox();
  if (!box) throw new Error("浮窗未布局");
  return box;
}

/** 宿主（浮窗 offsetParent = .content-scroll）与浮窗的本地几何。 */
async function hostGeom(page: Page) {
  return page
    .locator('[data-testid="search-float"]')
    .evaluate((el) => {
      const host = el.offsetParent as HTMLElement;
      const hb = host.getBoundingClientRect();
      const rb = el.getBoundingClientRect();
      const zoom =
        getComputedStyle(el).getPropertyValue("scale") || "none";
      return {
        hostLeft: hb.left,
        hostRight: hb.right,
        hostWidth: hb.width,
        floatLeft: rb.left,
        floatRight: rb.right,
        floatWidth: rb.width,
        floatHeight: rb.height,
        scale: zoom,
      };
    });
}

async function dragBy(
  page: Page,
  testId: string,
  dx: number,
  dy: number,
): Promise<void> {
  const handle = page.locator(`[data-testid="${testId}"]`);
  const box = await handle.boundingBox();
  if (!box) throw new Error(`${testId} 未布局`);
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + dx, startY + dy, { steps: 8 });
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await setDefaultPos(page, "right");
});

test("#2074-1 默认右侧弹出：右缘不越宿主（zoom=1 与关爱档 large）", async ({
  page,
}) => {
  await page.keyboard.press("Meta+f");
  await expect(page.locator('[data-testid="search-float"]')).toBeVisible();

  const geom = await hostGeom(page);
  // 右缘 = 宿主右缘 - 24（EDGE_MARGIN），不得越过宿主右缘。
  expect(geom.floatRight).toBeLessThanOrEqual(geom.hostRight + 0.5);
  expect(geom.floatRight).toBeGreaterThan(geom.hostRight - 40);
  // 左缘必须在宿主内。
  expect(geom.floatLeft).toBeGreaterThanOrEqual(geom.hostLeft - 0.5);
});

test("#2074-2 拖左再拖右可达 x_max = hostW - width（zoom=1 与关爱档 large）", async ({
  page,
}) => {
  await page.keyboard.press("Meta+f");
  await expect(page.locator('[data-testid="search-float"]')).toBeVisible();

  const before = await hostGeom(page);
  // 先拖到最左。
  await dragBy(page, "search-float-handle", -2000, 0);
  const leftMost = await hostGeom(page);
  expect(leftMost.floatLeft).toBeLessThanOrEqual(before.hostLeft + 1);

  // 再往右拖一大段：右缘必须贴住宿主右缘（x_max = hostW - width）。
  await dragBy(page, "search-float-handle", 2000, 0);
  const rightMost = await hostGeom(page);
  expect(rightMost.floatRight).toBeGreaterThanOrEqual(
    rightMost.hostRight - 1,
  );
  // 宽度在拖拽中不变（move 不改宽度）。
  expect(Math.abs(rightMost.floatWidth - before.floatWidth)).toBeLessThanOrEqual(1);
});

test("#2074-3 空关键字首次拖尺寸不展开空结果区；收缩后再拖大仍不展开", async ({
  page,
}) => {
  await page.keyboard.press("Meta+f");
  const float = page.locator('[data-testid="search-float"]');
  await expect(float).toBeVisible();

  // 空查询：结果区节点不存在。
  await expect(
    page.locator('[data-testid="search-float-results"]'),
  ).toHaveCount(0);
  const empty = await floatBox(page);

  // 首次拖大（南边向下）：空结果区不得出现，面板不得被 sessionHeight 撑高。
  await dragBy(page, "search-float-resize-s", 0, 120);
  await expect(
    page.locator('[data-testid="search-float-results"]'),
  ).toHaveCount(0);
  const afterGrow = await floatBox(page);
  expect(afterGrow.height).toBeLessThanOrEqual(empty.height + 1);

  // 收缩后再拖大：同样不得展开。
  await dragBy(page, "search-float-resize-s", 0, -200);
  await dragBy(page, "search-float-resize-s", 0, 120);
  await expect(
    page.locator('[data-testid="search-float-results"]'),
  ).toHaveCount(0);
  const afterSecond = await floatBox(page);
  expect(afterSecond.height).toBeLessThanOrEqual(empty.height + 1);
});

test.describe("关爱档 large(1.2)", () => {
  test.beforeEach(async ({ page }) => {
    await boot(page, "large");
    await setDefaultPos(page, "right");
  });

  test("#2074-1L 默认右侧弹出：右缘不越宿主", async ({ page }) => {
    await page.keyboard.press("Meta+f");
    await expect(page.locator('[data-testid="search-float"]')).toBeVisible();
    const geom = await hostGeom(page);
    expect(geom.scale).not.toBe("none");
    expect(geom.floatRight).toBeLessThanOrEqual(geom.hostRight + 0.5);
    expect(geom.floatLeft).toBeGreaterThanOrEqual(geom.hostLeft - 0.5);
  });

  test("#2074-2L 拖左再拖右可达 x_max = hostW - width", async ({ page }) => {
    await page.keyboard.press("Meta+f");
    await expect(page.locator('[data-testid="search-float"]')).toBeVisible();
    const before = await hostGeom(page);
    await dragBy(page, "search-float-handle", -2000, 0);
    await dragBy(page, "search-float-handle", 2000, 0);
    const rightMost = await hostGeom(page);
    expect(rightMost.floatRight).toBeGreaterThanOrEqual(
      rightMost.hostRight - 1,
    );
    expect(Math.abs(rightMost.floatWidth - before.floatWidth)).toBeLessThanOrEqual(
      1.5,
    );
  });

  test("#2074-3L 空关键字首次拖尺寸不展开空结果区", async ({ page }) => {
    await page.keyboard.press("Meta+f");
    await expect(page.locator('[data-testid="search-float"]')).toBeVisible();
    await expect(
      page.locator('[data-testid="search-float-results"]'),
    ).toHaveCount(0);
    const empty = await floatBox(page);
    await dragBy(page, "search-float-resize-s", 0, 120);
    await expect(
      page.locator('[data-testid="search-float-results"]'),
    ).toHaveCount(0);
    const afterGrow = await floatBox(page);
    expect(afterGrow.height).toBeLessThanOrEqual(empty.height + 1);
  });

  test("#2074-4L 拖 e 边：边框视觉位移 ≈ 指针位移（不超调）", async ({
    page,
  }) => {
    await page.keyboard.press("Meta+f");
    await expect(page.locator('[data-testid="search-float"]')).toBeVisible();
    // 先拖到左侧，避免默认右角拖 e 边撞右缘被钳制。
    await dragBy(page, "search-float-handle", -2000, 0);
    const before = await hostGeom(page);
    const handle = page.locator('[data-testid="search-float-resize-e"]');
    const hb = await handle.boundingBox();
    if (!hb) throw new Error("e 把手未布局");
    const startX = hb.x + hb.width / 2;
    const startY = hb.y + hb.height / 2;
    const dragPx = 60;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + dragPx, startY, { steps: 8 });
    await page.mouse.up();
    const after = await hostGeom(page);
    const borderShift = after.floatRight - before.floatRight;
    // relativeScale=1.2 时若尺寸增量误用宿主 zoom，边框位移会是 72px（超调）。
    expect(Math.abs(borderShift - dragPx)).toBeLessThanOrEqual(2);
    expect(after.floatWidth).toBeGreaterThan(before.floatWidth);
  });

  test("#2074-5L 默认居中：浮窗中心 ≈ 宿主中心", async ({ page }) => {
    await setDefaultPos(page, "center");
    await page.keyboard.press("Meta+f");
    await expect(page.locator('[data-testid="search-float"]')).toBeVisible();
    const geom = await hostGeom(page);
    const floatCenter = geom.floatLeft + geom.floatWidth / 2;
    const hostCenter = geom.hostLeft + geom.hostWidth / 2;
    expect(Math.abs(floatCenter - hostCenter)).toBeLessThanOrEqual(1);
  });

  test("#2074-6L 默认靠左：浮窗左缘 ≈ 宿主左缘 + 24", async ({ page }) => {
    await setDefaultPos(page, "left");
    await page.keyboard.press("Meta+f");
    await expect(page.locator('[data-testid="search-float"]')).toBeVisible();
    const geom = await hostGeom(page);
    expect(Math.abs(geom.floatLeft - (geom.hostLeft + 24))).toBeLessThanOrEqual(1);
  });
});
