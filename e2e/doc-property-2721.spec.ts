import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * #2721 footer 创建 / 修改日期对调：修改（M）在前、创建（c）在后。
 * c / M 下标标记随各自日期移动，样式与对齐不变。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DATES_DOC = `---
created: 2026-11-14
updated: 2026-11-15T10:30:00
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

test("#2721 footer 修改日期（M）在前、创建日期（c）在后", async ({
  page,
}) => {
  await openDoc(page, DATES_DOC, "/Users/test/2721-dates.md");
  await setMode(page, "edit");

  // 滑入显现（仅托管日期默认自动隐藏）。
  await page.locator('[data-testid="dpb-reveal-zone"]').hover();
  const p = panel(page);
  await expect(p).toHaveCount(1);
  await p.locator('[data-testid="dpb-fold-triangle"]').click();

  const dates = p.locator('[data-testid="dpb-managed-date"]');
  await expect(dates).toHaveCount(2);

  // 顺序：第一个 = updated（M），第二个 = created（c）。
  await expect(dates.nth(0).getAttribute("data-key") ?? "").resolves.toBe(
    "updated",
  );
  await expect(dates.nth(1).getAttribute("data-key") ?? "").resolves.toBe(
    "created",
  );

  // 标记随各自日期：M 在前、C 在后。
  await expect(dates.nth(0).locator(".dpb-date-sub")).toHaveText("M");
  await expect(dates.nth(1).locator(".dpb-date-sub")).toHaveText("C");

  // 几何：第一个日期整体在第二个左侧。
  const box0 = (await dates.nth(0).boundingBox())!;
  const box1 = (await dates.nth(1).boundingBox())!;
  expect(box0.x).toBeLessThan(box1.x);
});
