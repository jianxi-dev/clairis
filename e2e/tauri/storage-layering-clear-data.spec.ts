import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * 存储分层与清数据三作用域（viewer-document-foundations 票 2.2 / #2765）。
 *
 * 走 e2e/mocks/tauri-mock.js 模拟 Tauri IPC；mock 记录 clear_data 调用到
 * window.__biaoyue_clear_data_calls__ 供断言。同时为 ui-surface 证据 manifest
 * 采集 ≥4 态截图到 .artifacts/2765/。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2765");

mkdirSync(ART, { recursive: true });

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDataSection(page: Page): Promise<void> {
  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await page.locator('[data-settings-nav="data"]').click();
}

function clearCalls(page: Page) {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_clear_data_calls__?: { scope: string }[];
        }
      ).__biaoyue_clear_data_calls__ ?? [],
  );
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${name}.png`) });
}

test("三作用域分别列出，各自两步确认", async ({ page }) => {
  await boot(page);
  await openDataSection(page);

  await expect(page.getByTestId("clear-scope-derivedIndex")).toBeVisible();
  await expect(page.getByTestId("clear-scope-userState")).toBeVisible();
  await expect(page.getByTestId("clear-scope-sourceConfig")).toBeVisible();
  await shot(page, "01-three-scopes");

  // 点「清理」只进确认态，不执行。
  await page.getByTestId("clear-scope-derivedIndex-action").click();
  await expect(
    page.getByTestId("clear-scope-derivedIndex-confirm"),
  ).toBeVisible();
  expect((await clearCalls(page)).some((c) => c.scope === "derivedIndex")).toBe(
    false,
  );
  await shot(page, "02-derived-confirm");

  // 确认后执行并提示。
  await page.getByTestId("clear-scope-derivedIndex-confirm-ok").click();
  await expect
    .poll(async () =>
      (await clearCalls(page)).some((c) => c.scope === "derivedIndex"),
    )
    .toBe(true);
  await expect(page.getByTestId("clear-data-notice")).toContainText(
    "已清空派生索引",
  );
  await shot(page, "03-derived-done");
});

test("取消确认零动作", async ({ page }) => {
  await boot(page);
  await openDataSection(page);

  await page.getByTestId("clear-scope-userState-action").click();
  await expect(page.getByTestId("clear-scope-userState-confirm")).toBeVisible();
  await shot(page, "04-userstate-confirm");
  await page.getByTestId("clear-scope-userState-cancel").click();
  await expect(page.getByTestId("clear-scope-userState-confirm")).toHaveCount(0);
  expect((await clearCalls(page)).some((c) => c.scope === "userState")).toBe(
    false,
  );
});

test("数据源配置作用域独立确认", async ({ page }) => {
  await boot(page);
  await openDataSection(page);

  await page.getByTestId("clear-scope-sourceConfig-action").click();
  await page.getByTestId("clear-scope-sourceConfig-confirm-ok").click();
  await expect
    .poll(async () =>
      (await clearCalls(page)).some((c) => c.scope === "sourceConfig"),
    )
    .toBe(true);
  await expect(page.getByTestId("clear-data-notice")).toContainText(
    "已清空数据源配置",
  );
  await shot(page, "05-sourceconfig-done");
});
