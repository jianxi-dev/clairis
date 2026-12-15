import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * #2720 双击标题行切换折叠 / 展开。
 *
 * 双击「文档属性」标题行（整行含空白区）切换折叠 / 展开；单击三角 / 「…」
 * 行为不变；单击标题行空白区不误触发折叠。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const USER_DOC = `---
title: 有字段
note: 备注
---

# 正文
`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page, content: string, path: string): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(args.path, args.content, args.path.split("/").pop());
    },
    { path, content },
  );
}

async function setMode(page: Page, mode: "preview" | "edit" | "source") {
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (m: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode(m as "preview" | "edit" | "source");
  }, mode);
}

function panel(page: Page): Locator {
  return page.locator(".dpb-panel").first();
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("#2720 双击标题行折叠 → 再双击展开", async ({ page }) => {
  await openDoc(page, USER_DOC, "/Users/test/2720-user.md");
  await setMode(page, "edit");

  const p = panel(page);
  await expect(p.locator(".dpb-b-body")).toHaveCount(1);
  await expect(
    p.locator('[data-testid="dpb-fold-triangle"]'),
  ).toHaveAttribute("aria-expanded", "true");

  // 双击标题行文字：折叠。
  await p.locator(".dpb-b-title").dblclick();
  await expect(p.locator(".dpb-b-body")).toHaveCount(0);
  await expect(
    p.locator('[data-testid="dpb-fold-triangle"]'),
  ).toHaveAttribute("aria-expanded", "false");

  // 再双击标题行空白区：展开。
  await p.locator(".dpb-b-head").dblclick({ position: { x: 200, y: 6 } });
  await expect(p.locator(".dpb-b-body")).toHaveCount(1);
  await expect(
    p.locator('[data-testid="dpb-fold-triangle"]'),
  ).toHaveAttribute("aria-expanded", "true");
});

test("#2720 单击标题行空白区不误触发折叠", async ({ page }) => {
  await openDoc(page, USER_DOC, "/Users/test/2720-single.md");
  await setMode(page, "edit");

  const p = panel(page);
  await expect(p.locator(".dpb-b-body")).toHaveCount(1);

  // 单击标题行空白区：不折叠。
  await p.locator(".dpb-b-head").click({ position: { x: 200, y: 6 } });
  await expect(p.locator(".dpb-b-body")).toHaveCount(1);
  await expect(
    p.locator('[data-testid="dpb-fold-triangle"]'),
  ).toHaveAttribute("aria-expanded", "true");
});

test("#2720 双击倒三角 / 更多菜单不额外触发标题行切换", async ({ page }) => {
  await openDoc(page, USER_DOC, "/Users/test/2720-controls.md");
  await setMode(page, "edit");

  const p = panel(page);
  await expect(p.locator(".dpb-b-body")).toHaveCount(1);

  // 双击「更多」按钮：打开菜单，折叠态不变（标题行 capture 因控件排除）。
  await p.locator('[data-testid="dpb-more"]').dblclick();
  await expect(page.locator('[data-testid="dpb-more-menu"]')).toHaveCount(1);
  await expect(p.locator(".dpb-b-body")).toHaveCount(1);
  await expect(
    p.locator('[data-testid="dpb-fold-triangle"]'),
  ).toHaveAttribute("aria-expanded", "true");
});
