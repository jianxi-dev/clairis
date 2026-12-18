import { test, expect, type Page } from "@playwright/test";

/**
 * editor-feedback-1219 / 2.1（对账 #6d）：
 * B 精排文档属性标题栏高度减半（约 18px），折叠三角与更多菜单仍可操作。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DOC = `---
title: 标题栏测高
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

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("B 精排标题栏高度约 18px 且折叠与更多菜单可操作", async ({ page }) => {
  await openDoc(page, DOC, "/Users/test/head-height.md");
  await setMode(page, "edit");
  const head = page.locator(".dpb-b-head").first();
  await expect(head).toBeVisible();
  const metrics = await head.evaluate((el) => {
    const title = el.querySelector<HTMLElement>(".dpb-b-title");
    return {
      height: el.getBoundingClientRect().height,
      titleScroll: title?.scrollHeight ?? 0,
      titleClient: title?.clientHeight ?? 0,
    };
  });
  expect(Math.abs(metrics.height - 18)).toBeLessThanOrEqual(2);
  expect(metrics.titleScroll).toBeLessThanOrEqual(metrics.titleClient);

  // 折叠三角仍可点击（进入折叠态：字段区不渲染）
  await head.locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(page.locator(".dpb-b-body")).toHaveCount(0);
  await head.locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(page.locator(".dpb-b-body")).toHaveCount(1);

  // 更多按钮仍可点击并弹出菜单
  await head.locator('[data-testid="dpb-more"]').hover();
  await expect(page.locator('[data-testid="dpb-more-menu"]')).toBeVisible();
});
