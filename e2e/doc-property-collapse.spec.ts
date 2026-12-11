import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * #2360 文档属性默认折叠策略。
 *
 * 仅托管日期 / 无字段文档默认折叠（只见标题行）；有用户字段默认展开。
 * 手动展开 / 折叠写标记，切预览 ↔ 编辑模式不覆盖。
 *
 * 走 e2e/mocks/tauri-mock.js 注入文档；断言落到真实渲染的字段行有无。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DATES_DOC = `---
created: 2026-11-14
updated: 2026-11-15T10:30:00
---

# 正文
`;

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
  return page.locator('[data-testid="dpb-b"]');
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("仅托管日期文档默认折叠，有用户字段默认展开", async ({ page }) => {
  await openDoc(page, DATES_DOC, "/Users/test/2360-dates.md");
  await setMode(page, "edit");
  const dates = panel(page);
  await expect(dates.locator('[data-testid="dpb-fold-triangle"]')).toHaveCount(1);
  await expect(dates.locator(".dpb-b-body")).toHaveCount(0);
  await expect(dates.locator('[data-testid="dpb-row"]')).toHaveCount(0);

  await openDoc(page, USER_DOC, "/Users/test/2360-user.md");
  const user = panel(page);
  await expect(user.locator(".dpb-b-body")).toHaveCount(1);
  await expect(user.locator('[data-testid="dpb-row"]')).toHaveCount(2);
});

test("手动展开后切预览 / 编辑模式仍展开", async ({ page }) => {
  await openDoc(page, DATES_DOC, "/Users/test/2360-manual-expand.md");
  await setMode(page, "edit");
  const dates = panel(page);
  await expect(dates.locator(".dpb-b-body")).toHaveCount(0);

  await dates.locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(dates.locator(".dpb-b-body")).toHaveCount(1);

  await setMode(page, "preview");
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(1);

  await setMode(page, "edit");
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(1);
});

test("手动折叠后切模式仍折叠", async ({ page }) => {
  await openDoc(page, USER_DOC, "/Users/test/2360-manual-collapse.md");
  await setMode(page, "edit");
  const user = panel(page);
  await expect(user.locator(".dpb-b-body")).toHaveCount(1);

  await user.locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(user.locator(".dpb-b-body")).toHaveCount(0);

  await setMode(page, "preview");
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(0);

  await setMode(page, "edit");
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(0);
});

test("切换文档按新文档字段数重新判定", async ({ page }) => {
  await openDoc(page, DATES_DOC, "/Users/test/2360-switch-dates.md");
  await setMode(page, "edit");
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(0);

  await openDoc(page, USER_DOC, "/Users/test/2360-switch-user.md");
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(1);

  await openDoc(page, DATES_DOC, "/Users/test/2360-switch-dates-2.md");
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(0);
});
