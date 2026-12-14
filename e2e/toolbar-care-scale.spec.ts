import { test, expect, type Page } from "@playwright/test";

/**
 * #2363 编辑工具条图标随关爱缩放（editor-surface-batch22 / 4.1）真实浏览器用例。
 *
 * 关爱小 / 中 / 大档切换后：
 * - 选区胶囊工具条（.app-capsule-toolbar，含 .capsule-panel 二级面板）计算尺寸随档位倍率变化；
 * - 块菜单（.cm-block-menu）与其二级面板（.cm-block-menu-flyout）计算尺寸随档位倍率变化；
 * - 切回小档（1.0）后尺寸回到基准，无残留放大；无选区时工具条不出现。
 *
 * 倍率注入方式与 e2e/doc-property-care-scale.spec.ts #2407 一致：写
 * --pane-scale-factor 与 data-pane-scale-active，模拟 applyPaneScale。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DOC = ["# 标题", "", "第一段正文", "", "第二段正文", ""].join("\n");

/** 标注块：块菜单出现「类型」行，可展开二级面板。 */
const CALLOUT_DOC = ["> [!note] 标题", "> 正文一行", "", "第二段正文", ""].join(
  "\n",
);

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page, content = DOC): Promise<void> {
  await page.evaluate((c) => {
    (
      window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
      }
    ).__biaoyue_openFile__("/Users/test/toolbar-care.md", c, "toolbar-care.md");
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (m: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode("edit");
  }, content);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

/** 运行中切档：写 CSS 变量与 data 属性，模拟 applyPaneScale。 */
async function applyScale(page: Page, factor: number): Promise<void> {
  await page.evaluate((f) => {
    const root = document.documentElement as HTMLElement;
    root.style.setProperty("--pane-scale-factor", String(f));
    if (f === 1) delete root.dataset.paneScaleActive;
    else root.dataset.paneScaleActive = "true";
  }, factor);
  await expect
    .poll(
      () =>
        page.evaluate(
          (want) =>
            ((document.documentElement as HTMLElement).dataset
              .paneScaleActive === "true") === want,
          factor !== 1,
        ),
      { timeout: 5000 },
    )
    .toBe(true);
}

async function box(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`找不到元素：${sel}`);
    const b = el.getBoundingClientRect();
    return { width: b.width, height: b.height };
  }, selector);
}

/** 悬停行唤出手柄与块菜单（与 e2e/editors/menu-shortcut-radius.spec.ts 一致）。 */
async function openBlockMenu(page: Page, lineIndex: number): Promise<void> {
  const line = page.locator(".cm-line").nth(lineIndex);
  const lineBox = (await line.boundingBox())!;
  const content = await page.evaluate(() => {
    const rect = (
      document.querySelector(".cm-content") as HTMLElement
    ).getBoundingClientRect();
    return { left: rect.left, width: rect.width };
  });
  await page.mouse.move(
    Math.max(lineBox.x, content.left + content.width * 0.1),
    lineBox.y + lineBox.height / 2,
  );
  const handle = page.locator(
    '[data-testid="block-handle"].cm-block-handle-visible',
  );
  await expect(handle).toHaveCount(1, { timeout: 3000 });
  await handle.hover();
  await expect(page.locator('[data-testid="block-menu"]')).toBeVisible({
    timeout: 3000,
  });
}

/** 选中文字唤出选区胶囊工具条。 */
async function openCapsule(page: Page): Promise<void> {
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_editor_store__: {
          getState: () => { setConfig: (c: Record<string, unknown>) => void };
        };
      }
    ).__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  });
  await page.locator(".cm-line").nth(2).click({ clickCount: 3 });
  await expect(page.locator('[data-testid="selection-capsule"]')).toBeVisible({
    timeout: 3000,
  });
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("#2363 选区胶囊工具条（含二级面板）随关爱档缩放", async ({ page }) => {
  await openDoc(page);
  await openCapsule(page);

  // 先展开颜色二级面板，让 .capsule-panel 进入 DOM。
  await page.locator('[data-action="capsule-font"]').hover();
  const panel = page.locator('[data-testid="capsule-color-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });

  const read = async () => ({
    capsule: await box(page, '[data-testid="selection-capsule"]'),
    panel: await box(page, '[data-testid="capsule-color-panel"]'),
  });

  const at1 = await read();
  await applyScale(page, 1.2);
  const at12 = await read();

  // 胶囊根与二级面板：1.2 档计算尺寸大于 1.0 档（白名单 scale 生效）。
  expect(at12.capsule.width).toBeGreaterThan(at1.capsule.width);
  expect(at12.capsule.height).toBeGreaterThan(at1.capsule.height);
  expect(at12.panel.width).toBeGreaterThan(at1.panel.width);
  expect(at12.panel.height).toBeGreaterThan(at1.panel.height);

  // 小档（0.9）反向复核：小于基准。
  await applyScale(page, 0.9);
  const at09 = await read();
  expect(at09.capsule.width).toBeLessThan(at1.capsule.width);
  expect(at09.capsule.height).toBeLessThan(at1.capsule.height);
  expect(at09.panel.width).toBeLessThan(at1.panel.width);
  expect(at09.panel.height).toBeLessThan(at1.panel.height);

  // 切回中档（1.0）：尺寸回到基准，无残留放大。
  await applyScale(page, 1);
  const back = await read();
  expect(back.capsule.width).toBe(at1.capsule.width);
  expect(back.capsule.height).toBe(at1.capsule.height);
  expect(back.panel.width).toBe(at1.panel.width);
  expect(back.panel.height).toBe(at1.panel.height);
});

test("#2363 块菜单与其二级面板随关爱档缩放", async ({ page }) => {
  await openDoc(page, CALLOUT_DOC);
  await openBlockMenu(page, 0);

  // 展开「类型」二级面板（.cm-block-menu-flyout，与根同级挂 view.dom）。
  // 每次切档后菜单视觉几何变化会让指针「离开」行而触发 150ms 自动收起，
  // 故每档重新唤出二级面板再量。
  const openFlyout = async () => {
    await page.locator('[data-testid="block-menu-type"]').hover();
    await expect(
      page.locator('[data-testid="block-menu-type-panel"]'),
    ).toBeVisible({ timeout: 3000 });
  };
  await openFlyout();

  const read = async () => ({
    menu: await box(page, '[data-testid="block-menu"]'),
    flyout: await box(page, '[data-testid="block-menu-type-panel"]'),
  });

  const at1 = await read();
  await applyScale(page, 1.2);
  await openFlyout();
  const at12 = await read();

  expect(at12.menu.width).toBeGreaterThan(at1.menu.width);
  expect(at12.menu.height).toBeGreaterThan(at1.menu.height);
  expect(at12.flyout.width).toBeGreaterThan(at1.flyout.width);
  expect(at12.flyout.height).toBeGreaterThan(at1.flyout.height);

  await applyScale(page, 0.9);
  await openFlyout();
  const at09 = await read();
  expect(at09.menu.width).toBeLessThan(at1.menu.width);
  expect(at09.menu.height).toBeLessThan(at1.menu.height);
  expect(at09.flyout.width).toBeLessThan(at1.flyout.width);
  expect(at09.flyout.height).toBeLessThan(at1.flyout.height);

  await applyScale(page, 1);
  await openFlyout();
  const back = await read();
  expect(back.menu.width).toBe(at1.menu.width);
  expect(back.menu.height).toBe(at1.menu.height);
  expect(back.flyout.width).toBe(at1.flyout.width);
  expect(back.flyout.height).toBe(at1.flyout.height);
});

test("#2363 无选区时工具条不出现、无空态残留", async ({ page }) => {
  await openDoc(page);
  await openCapsule(page);
  await expect(page.locator('[data-testid="selection-capsule"]')).toBeVisible();

  // 点击空白处关闭胶囊。
  await page.mouse.click(8, 300);
  await expect(page.locator('[data-testid="selection-capsule"]')).toHaveCount(
    0,
  );

  // 切到大档再回中档：仍无空态胶囊残留。
  await applyScale(page, 1.2);
  await applyScale(page, 1);
  await expect(page.locator('[data-testid="selection-capsule"]')).toHaveCount(
    0,
  );
  await expect(page.locator('[data-testid="block-menu"]')).toHaveCount(0);
});
