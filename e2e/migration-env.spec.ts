import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * 设置·环境迁移（MIG-5）真实浏览器用例：导出 → 导入 → 恢复三步冒烟。
 *
 * 走 e2e/mocks/tauri-mock.js 的内存迁移状态（window.__biaoyue_migration_env__ /
 * __biaoyue_migration_exports__ / __biaoyue_migration_snapshots__），不碰真实文件系统。
 * 每个 state 截图落 `.artifacts/2584/`，收尾写 state-coverage.json（≥4 states）。
 * 无固定 sleep：等待 locator 出现/消失。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(
  process.cwd(),
  ".artifacts",
  process.env.E2E_ARTIFACT_DIR || "2584",
);

mkdirSync(ART, { recursive: true });

type Assertion = "passed" | "failed" | "untested";
interface StateRow {
  state: string;
  screenshot: string;
  assertion: Assertion;
  recorded_at: string;
  runner: string;
}
const states: StateRow[] = [];

async function record(
  page: Page,
  state: string,
  assertion: Assertion = "passed",
): Promise<void> {
  const file = path.join(ART, `${state}.png`);
  await page.screenshot({ path: file });
  states.push({
    state,
    screenshot: path.relative(process.cwd(), file),
    assertion,
    recorded_at: new Date().toISOString(),
    runner: `${process.env.USER ?? "unknown"}@${process.env.HOSTNAME ?? "unknown"}`,
  });
}

test.afterAll(() => {
  const byState = new Map<string, StateRow>();
  for (const row of states) byState.set(row.state, row);
  const payload = {
    task: `${process.env.E2E_ARTIFACT_DIR || "2584"}-migration-env`,
    states: [...byState.values()],
  };
  writeFileSync(
    path.join(ART, "state-coverage.json"),
    `${JSON.stringify(payload, null, 2)}\n`,
  );
});

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openSettings(page: Page): Promise<void> {
  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
}

async function openDataSection(page: Page): Promise<void> {
  await page.locator('[data-settings-nav="data"]').click();
  await expect(page.locator('[data-testid="migration-export"]')).toBeVisible();
}

function migrationEnv(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_migration_env__: Record<string, unknown>;
        }
      ).__biaoyue_migration_env__,
  );
}

function migrationExports(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_migration_exports__: string[] })
        .__biaoyue_migration_exports__,
  );
}

function migrationSnapshots(
  page: Page,
): Promise<Array<{ name: string; reason: string | null }>> {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_migration_snapshots__: Array<{
            name: string;
            reason: string | null;
          }>;
        }
      ).__biaoyue_migration_snapshots__,
  );
}

test("环境迁移：导出→导入→恢复三步，环境一致且快照可逆", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await boot(page);

  // 起步环境：主题深色，作为导出基准。
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_migration_env__: Record<string, unknown>;
    };
    w.__biaoyue_migration_env__ = { theme: "dark", readerWidth: 960 };
  });

  await openSettings(page);
  await openDataSection(page);
  await record(page, "01-advanced-section");

  // 导出：出现可读的 zip 路径提示。
  await page.locator('[data-testid="migration-export"]').click();
  await expect(
    page.locator('[data-testid="migration-import-notice"]'),
  ).toContainText("已导出环境");
  await expect(
    page.locator('[data-testid="migration-import-notice"]'),
  ).toContainText("/Users/test/exports/migration-");
  await record(page, "02-exported");

  const exports = await migrationExports(page);
  expect(exports.length).toBe(1);
  const exportedEnv = await migrationEnv(page);
  expect(exportedEnv).toMatchObject({ theme: "dark", readerWidth: 960 });

  // 改动当前环境，制造与导出包的差异。
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_migration_env__: Record<string, unknown>;
    };
    w.__biaoyue_migration_env__ = { theme: "light", readerWidth: 720 };
  });

  // 导入：先预览 diff，确认后才落盘。
  await page.locator('[data-testid="migration-import-pick"]').click();
  const diff = page.locator('[data-testid="migration-diff"]');
  await expect(diff).toBeVisible();
  await record(page, "03-import-diff");

  await page.locator('[data-testid="migration-import-confirm"]').click();
  await expect(
    page.locator('[data-testid="migration-import-notice"]'),
  ).toContainText("已导入环境");
  await record(page, "04-imported");

  // 导入后环境回到导出值。
  await expect
    .poll(() => migrationEnv(page))
    .toMatchObject({
      theme: "dark",
      readerWidth: 960,
    });
  // 导入前拍了一份迁移快照。
  let snaps = await migrationSnapshots(page);
  expect(snaps.length).toBeGreaterThanOrEqual(1);
  expect(snaps.some((s) => s.reason === "before-import")).toBe(true);
  await record(page, "05-import-snapshot");

  // 迁移快照与配置快照分列：迁移列表独立存在。
  const migRows = page.locator('[data-testid="migration-snapshot-item"]');
  await expect(migRows).toHaveCount(snaps.length);
  await record(page, "06-migration-snapshot-list");

  // 一键恢复：确认卡 → 恢复 → 环境回到快照值（即导入前状态）。
  await migRows
    .first()
    .locator('[data-testid="migration-snapshot-restore"]')
    .click();
  await expect(
    page.locator('[data-testid="migration-snapshot-confirm"]'),
  ).toBeVisible();
  await page.locator('[data-testid="migration-snapshot-confirm-ok"]').click();
  await expect(
    page.locator('[data-testid="migration-snapshot-notice"]'),
  ).toContainText("已恢复到所选迁移快照");
  await record(page, "07-restored");

  // 恢复目标 = 导入前快照（light/720）。
  await expect
    .poll(() => migrationEnv(page))
    .toMatchObject({
      theme: "light",
      readerWidth: 720,
    });
  // 恢复前又拍了一份 pre-restore 快照。
  snaps = await migrationSnapshots(page);
  expect(snaps.some((s) => s.reason === "pre-restore")).toBe(true);
  await record(page, "08-pre-restore-snapshot");
});

test("环境迁移：取消导入确认卡不落盘、不产生快照", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await boot(page);

  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_migration_env__: Record<string, unknown>;
    };
    w.__biaoyue_migration_env__ = { theme: "warm", readerWidth: 600 };
  });

  await openSettings(page);
  await openDataSection(page);

  await page.locator('[data-testid="migration-export"]').click();
  await expect(
    page.locator('[data-testid="migration-import-notice"]'),
  ).toContainText("已导出环境");

  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_migration_env__: Record<string, unknown>;
    };
    w.__biaoyue_migration_env__ = { theme: "light", readerWidth: 720 };
  });

  await page.locator('[data-testid="migration-import-pick"]').click();
  await expect(page.locator('[data-testid="migration-diff"]')).toBeVisible();
  await page.locator('[data-testid="migration-import-cancel"]').click();
  await expect(page.locator('[data-testid="migration-diff"]')).toHaveCount(0);

  // 取消后环境保持原状，且没有任何迁移快照。
  await expect
    .poll(() => migrationEnv(page))
    .toMatchObject({
      theme: "light",
      readerWidth: 720,
    });
  expect(await migrationSnapshots(page)).toHaveLength(0);
  await record(page, "09-cancel-keeps-env");
});
