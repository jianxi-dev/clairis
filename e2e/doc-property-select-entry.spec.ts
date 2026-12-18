import { test, expect, type Page } from "@playwright/test";

/**
 * editor-feedback-1219 / 1.1（对账 #6c）：
 * 文档属性「添加字段」选择区与类型修改菜单恢复「单选」项，且排在「开关」之前。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DOC = `---
title: 单选入口
score: 3
---

# 正文
`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(
  page: Page,
  content: string,
  path: string,
): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(
        args.path,
        args.content,
        args.path.split("/").pop(),
      );
    },
    { path, content },
  );
}

async function setMode(page: Page, mode: "edit"): Promise<void> {
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (mode: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode(m);
  }, mode);
}

async function openPalette(page: Page): Promise<void> {
  const b = page.locator('[data-testid="dpb-b"]').first();
  await b.locator('[data-testid="dpb-more"]').hover();
  await page.locator('[data-testid="dpb-menu-add-field"]').click();
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("添加字段选择区含单选且排在开关前（13 项）", async ({ page }) => {
  await openDoc(page, DOC, "/Users/test/select-entry.md");
  await setMode(page, "edit");
  await openPalette(page);

  const palette = page.locator('[data-testid="dpb-field-palette"]');
  await expect(palette).toBeVisible();
  const items = palette.locator('[data-testid="dpb-palette-item"]');
  await expect(items).toHaveCount(13);
  await expect(palette.locator('[data-type="select"]')).toHaveCount(1);
  const order = await items.evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-type")),
  );
  expect(order.indexOf("select")).toBeGreaterThanOrEqual(0);
  expect(order.indexOf("select")).toBeLessThan(order.indexOf("boolean"));

  await palette.locator('[data-type="select"]').click();
  const row = page
    .locator('[data-testid="dpb-b"] [data-key="new-field"]')
    .first();
  await expect(row).toHaveCount(1);
  await expect(row.locator('[data-testid="dpb-type"]')).toHaveAttribute(
    "title",
    /单选/,
  );
});

test("类型修改菜单含单选且排在开关前（13 项）", async ({ page }) => {
  await openDoc(page, DOC, "/Users/test/select-entry-menu.md");
  await setMode(page, "edit");
  const row = page.locator('[data-testid="dpb-b"] [data-key="score"]').first();
  await row.locator('[data-testid="dpb-type"]').click();

  const menu = page.locator('[data-testid="dpb-type-menu"]');
  await expect(menu).toBeVisible();
  const options = menu.locator('[data-testid="dpb-type-option"]');
  await expect(options).toHaveCount(13);
  await expect(menu.locator('[data-type="select"]')).toHaveCount(1);
  const order = await options.evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-type")),
  );
  expect(order.indexOf("select")).toBeGreaterThanOrEqual(0);
  expect(order.indexOf("select")).toBeLessThan(order.indexOf("boolean"));
});
