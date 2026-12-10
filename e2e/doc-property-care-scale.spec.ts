import { test, expect, type Page } from "@playwright/test";

/**
 * #2407 标题样式与关爱缩放范围（doc-property-batch23 / 4.1）真实浏览器用例。
 *
 * 关爱小 / 中 / 大档切换后：
 * - 操作控件（添加字段 / 更多菜单 / 属性浮层菜单 / 全选）计算尺寸随档位倍率变化；
 * - 「文档属性」标题字号恒为改造前现状（B = 12px）、font-weight 非粗体、色值与「添加字段」一致；
 * - footer 托管日期渲染尺寸不变（严格等于缩放前）。
 *
 * 倍率注入方式与 e2e/doc-property-panel.spec.ts #2334、e2e/editors/popover-anchor-scale.spec.ts
 * 一致：写 --pane-scale-factor 与 data-pane-scale-active，模拟 applyPaneScale。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DOC = `---
title: 关爱缩放
created: 2026-11-14
updated: 2026-11-15T10:30:00
note: 备注
---

# 正文
`;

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
    ).__biaoyue_openFile__("/Users/test/care-scale.md", c, "care-scale.md");
  }, content);
}

/** 运行中切档：写 CSS 变量与 data 属性，模拟 applyPaneScale。 */
async function applyScale(page: Page, factor: number): Promise<void> {
  await page.evaluate((f) => {
    const root = document.documentElement as HTMLElement;
    root.style.setProperty("--pane-scale-factor", String(f));
    if (f === 1) delete root.dataset.paneScaleActive;
    else root.dataset.paneScaleActive = "true";
  }, factor);
}

async function box(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`找不到元素：${sel}`);
    const b = el.getBoundingClientRect();
    return { width: b.width, height: b.height };
  }, selector);
}

async function font(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`找不到元素：${sel}`);
    const cs = getComputedStyle(el);
    return {
      size: parseFloat(cs.fontSize),
      weight: cs.fontWeight,
      color: cs.color,
    };
  }, selector);
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (m: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode("edit");
  });
  await expect(page.locator('[data-testid="dpb-b"]')).toBeVisible();
});

test("#2407 操作控件随关爱档缩放，标题与托管日期不缩放", async ({ page }) => {
  const panel = page.locator('[data-testid="dpb-b"]');
  const addField = panel.locator('[data-testid="dpb-add-field"]');
  const more = panel.locator('[data-testid="dpb-more"]');
  const title = panel.locator(".dpb-b-title");
  const footDate = panel.locator('[data-testid="dpb-managed-date"]').first();

  // 先打开「更多」菜单，让菜单与「全选」项进入 DOM（portal 到 body）。
  await more.hover();
  const menu = page.locator('[data-testid="dpb-more-menu"]');
  await expect(menu).toBeVisible();
  const selectAll = menu.locator('[data-testid="dpb-menu-select-all"]');

  const readAll = async () => ({
    add: await box(page, '[data-testid="dpb-add-field"]'),
    more: await box(page, '[data-testid="dpb-more"]'),
    menu: await box(page, '[data-testid="dpb-more-menu"]'),
    selectAll: await box(page, '[data-testid="dpb-menu-select-all"]'),
    title: await font(page, ".dpb-b-title"),
    date: await box(page, '[data-testid="dpb-managed-date"]'),
  });

  const at1 = await readAll();
  await applyScale(page, 1.2);
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (document.documentElement as HTMLElement).dataset
              .paneScaleActive === "true",
        ),
      { timeout: 5000 },
    )
    .toBe(true);
  const at12 = await readAll();

  // 操作控件：1.2 档计算尺寸大于 1.0 档（白名单 scale 生效）。
  expect(at12.add.height).toBeGreaterThan(at1.add.height);
  expect(at12.add.width).toBeGreaterThan(at1.add.width);
  expect(at12.more.height).toBeGreaterThan(at1.more.height);
  expect(at12.menu.height).toBeGreaterThan(at1.menu.height);
  expect(at12.menu.width).toBeGreaterThan(at1.menu.width);
  expect(at12.selectAll.height).toBeGreaterThan(at1.selectAll.height);

  // 标题：字号恒为改造前现状（B = 12px）、非粗体、色值与「添加字段」一致。
  expect(at12.title.size).toBe(12);
  expect(at1.title.size).toBe(12);
  expect(Number(at12.title.weight)).toBeLessThan(700);
  const addColor = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="dpb-add-field"]',
    ) as HTMLElement;
    return getComputedStyle(el).color;
  });
  expect(at12.title.color).toBe(addColor);

  // 托管日期：尺寸严格不变（footer 不挂缩放类）。
  expect(at12.date.width).toBe(at1.date.width);
  expect(at12.date.height).toBe(at1.date.height);

  // 小档（0.9）反向复核：控件小于 1.0 档，标题 / 日期仍不变。
  await applyScale(page, 0.9);
  const at09 = await readAll();
  expect(at09.add.height).toBeLessThan(at1.add.height);
  expect(at09.more.height).toBeLessThan(at1.more.height);
  expect(at09.title.size).toBe(12);
  expect(at09.date.width).toBe(at1.date.width);
  expect(at09.date.height).toBe(at1.date.height);
});
