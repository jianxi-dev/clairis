import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * 设置 → 数据与备份：数据源管理 UI（data-sources-local-index 票 2.2 / #2929）。
 *
 * 走 e2e/mocks/tauri-mock.js 的 source_* 内存桩；目录对话框走
 * window.__tauri_dialog_stub__（plugin:dialog|open 已支持）。每态截图 +
 * 收尾 state-coverage.json（≥4 态）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2929");
mkdirSync(ART, { recursive: true });

interface StateRow {
  state: string;
  screenshot: string;
  assertion: "passed" | "failed" | "untested";
  recorded_at: string;
  runner: string;
}
const states: StateRow[] = [];

async function record(page: Page, state: string): Promise<void> {
  const file = path.join(ART, `${state}.png`);
  await page.screenshot({ path: file });
  states.push({
    state,
    screenshot: path.relative(process.cwd(), file),
    assertion: "passed",
    recorded_at: new Date().toISOString(),
    runner: `${process.env.USER ?? "unknown"}@${process.env.HOSTNAME ?? "unknown"}`,
  });
}

test.afterAll(() => {
  const byState = new Map<string, StateRow>();
  for (const row of states) byState.set(row.state, row);
  writeFileSync(
    path.join(ART, "state-coverage.json"),
    `${JSON.stringify({ task: "2929-data-sources-settings", states: [...byState.values()] }, null, 2)}\n`,
  );
});

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await page.getByTestId("settings-nav-item").nth(10).click();
  await expect(page.getByTestId("source-management")).toBeVisible();
}

async function bootWithSources(page: Page, sources: unknown[]): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((seed) => {
    (window as unknown as Record<string, unknown>).__biaoyue_sources__ = seed;
  }, sources);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await page.getByTestId("settings-nav-item").nth(10).click();
  await expect(page.getByTestId("source-management")).toBeVisible();
}

test("数据源管理：空态可见且可添加目录", async ({ page }) => {
  await boot(page);
  await expect(page.getByTestId("source-management")).toContainText(
    "尚未添加数据源",
  );
  await expect(page.getByTestId("source-add")).toBeEnabled();
  await record(page, "empty");

  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__tauri_dialog_stub__ =
      "/Users/test/文档";
  });
  await page.getByTestId("source-add").click();

  const row = page.locator('[data-testid^="source-row-"]').first();
  await expect(row).toBeVisible();
  await expect(row).toContainText("文档");
  await expect(row).toContainText("/Users/test/文档");
  await expect(row).toContainText("未索引");
  await expect(page.getByTestId("source-notice")).toContainText("已添加数据源");
  await record(page, "list");
});

test("数据源管理：设默认后其他源默认标记清除", async ({ page }) => {
  await bootWithSources(page, [
    {
      id: "alpha",
      name: "甲",
      roots: ["/Users/test/甲"],
      excludeGlobs: [],
      default: true,
      createdAt: "2026-01-01T00:00:00Z",
    },
    {
      id: "beta",
      name: "乙",
      roots: ["/Users/test/乙"],
      excludeGlobs: [],
      createdAt: "2026-01-01T00:00:00Z",
    },
  ]);
  await expect(page.getByTestId("source-row-alpha")).toBeVisible();

  await expect(page.getByTestId("source-default-alpha")).toBeVisible();
  await expect(page.getByTestId("source-default-beta")).toHaveCount(0);

  await page.getByTestId("source-set-default-beta").click();
  await expect(page.getByTestId("source-default-beta")).toBeVisible();
  await expect(page.getByTestId("source-default-alpha")).toHaveCount(0);
  await expect(page.getByTestId("source-notice")).toContainText("已设为默认");
  await record(page, "default");
});

test("数据源管理：归档显示已归档，移除经确认卡且取消不删", async ({
  page,
}) => {
  await bootWithSources(page, [
    {
      id: "alpha",
      name: "甲",
      roots: ["/Users/test/甲"],
      excludeGlobs: [],
      default: true,
      createdAt: "2026-01-01T00:00:00Z",
    },
  ]);
  await expect(page.getByTestId("source-row-alpha")).toBeVisible();

  await page.getByTestId("source-archive-alpha").click();
  await expect(page.getByTestId("source-status-alpha")).toHaveText("已归档");
  await expect(page.getByTestId("source-notice")).toContainText("已归档");
  await record(page, "archived");

  await page.getByTestId("source-remove-alpha").click();
  await expect(page.getByTestId("source-remove-confirm-alpha")).toBeVisible();
  await page.getByTestId("source-remove-cancel-alpha").click();
  await expect(page.getByTestId("source-row-alpha")).toBeVisible();

  await page.getByTestId("source-remove-alpha").click();
  await page.getByTestId("source-remove-confirm-ok-alpha").click();
  await expect(page.getByTestId("source-row-alpha")).toHaveCount(0);
  await expect(page.getByTestId("source-notice")).toContainText("已移除数据源");
  await record(page, "remove-confirm");
});

test("数据源管理：重叠错误显示可读信息且列表不变", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__biaoyue_sources__ = [
      {
        id: "alpha",
        name: "甲",
        roots: ["/Users/test/甲"],
        excludeGlobs: [],
        default: true,
        createdAt: "2026-01-01T00:00:00Z",
      },
    ];
    (window as unknown as Record<string, unknown>).__biaoyue_source_error__ = {
      kind: "source_overlap",
      message: "根目录与数据源 alpha 重叠",
    };
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.keyboard.press("Meta+,");
  await page.getByTestId("settings-nav-item").nth(10).click();
  await expect(page.getByTestId("source-row-alpha")).toBeVisible();

  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__tauri_dialog_stub__ =
      "/Users/test/重叠";
    (window as unknown as Record<string, unknown>).__biaoyue_source_error__ = {
      kind: "source_overlap",
      message: "根目录与数据源 alpha 重叠",
    };
  });
  await page.getByTestId("source-add").click();
  await expect(page.getByTestId("source-error")).toContainText(
    "根目录与数据源 alpha 重叠",
  );
  await expect(page.getByTestId("source-row-alpha")).toBeVisible();
  await expect(page.getByTestId("source-notice")).toHaveCount(0);
  await expect(
    page.locator('[data-testid^="source-row-"]'),
  ).toHaveCount(1);
  await record(page, "error");
});
