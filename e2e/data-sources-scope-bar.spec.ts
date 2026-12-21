import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * 左栏数据源切换条 + 当前 source scope store + Agent source chip
 * （data-sources-local-index 票 4.1 / #2933）。
 *
 * 走 e2e/mocks/tauri-mock.js 的 source_* / index_* 内存桩；目录对话框走
 * window.__tauri_dialog_stub__。每态截图 + 收尾 state-coverage.json（≥4 态）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1463"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2933");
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
    `${JSON.stringify({ task: "2933-data-sources-scope-bar", states: [...byState.values()] }, null, 2)}\n`,
  );
});

const ALPHA = {
  id: "alpha",
  name: "甲",
  roots: ["/Users/test/甲"],
  excludeGlobs: [],
  default: true,
  createdAt: "2026-01-01T00:00:00Z",
};
const BETA = {
  id: "beta",
  name: "乙",
  roots: ["/Users/test/乙"],
  excludeGlobs: [],
  createdAt: "2026-01-01T00:00:00Z",
};

async function boot(page: Page, seed: { sources?: unknown[] }): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((s) => {
    const w = window as unknown as Record<string, unknown>;
    if (Array.isArray(s.sources)) w.__biaoyue_sources__ = s.sources;
  }, seed);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setScene: (s: string) => void } };
      }
    ).__biaoyue_store__.getState().setScene("workspace");
  });
  // 首进自动显示已生效（4.4 / #2936）；显式展开保证起点可见，断言不变。
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { expandRail: () => void } };
      }
    ).__biaoyue_store__.getState().expandRail();
  });
  await expect(page.locator('[data-testid="rail-panel"]')).toBeVisible();
}

async function openSwitcher(page: Page): Promise<void> {
  await page.getByTestId("rail-source-switcher").click();
  await expect(page.getByTestId("rail-source-menu")).toBeVisible();
}

async function openAgent(page: Page): Promise<void> {
  await page.locator('[data-testid="pane-toggle-right"]').click();
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
}

test("切换条：有源时显示当前源名 + 状态点 + 下拉项", async ({ page }) => {
  await boot(page, { sources: [ALPHA, BETA] });

  await expect(page.getByTestId("rail-source-switcher")).toHaveCount(1);
  await expect(page.getByTestId("rail-source-switcher")).toContainText("甲");
  const dot = page.getByTestId("rail-source-status-dot");
  await expect(dot).toBeVisible();
  await expect(dot).toHaveAttribute("data-status", "unindexed");
  await record(page, "switcher-default-source");

  await openSwitcher(page);
  await expect(page.getByTestId("rail-source-option-alpha")).toBeVisible();
  await expect(page.getByTestId("rail-source-option-beta")).toBeVisible();
  await expect(page.getByTestId("rail-source-option-all")).toBeVisible();
  await expect(page.getByTestId("rail-source-add")).toBeVisible();
  await expect(page.getByTestId("rail-source-manage")).toBeVisible();
  await expect(page.getByTestId("rail-source-reveal")).toBeVisible();
  await expect(page.getByTestId("rail-source-rescan")).toBeVisible();
  await expect(page.getByTestId("rail-source-rebuild")).toBeVisible();
  await record(page, "switcher-menu-open");
});

test("切换条：切源后栏与 Agent chip 同步更新", async ({ page }) => {
  await boot(page, { sources: [ALPHA, BETA] });
  await openAgent(page);
  await expect(page.getByTestId("agent-source-chip")).toHaveCount(1);
  await expect(page.getByTestId("agent-source-chip")).toHaveText("甲");

  await openSwitcher(page);
  await page.getByTestId("rail-source-option-beta").click();
  await expect(page.getByTestId("rail-source-switcher")).toContainText("乙");
  await expect(page.getByTestId("agent-source-chip")).toHaveText("乙");
  await record(page, "switch-to-beta");
});

test("切换条：全部数据源聚合态同步到栏与 chip", async ({ page }) => {
  await boot(page, { sources: [ALPHA, BETA] });
  await openAgent(page);

  await openSwitcher(page);
  await page.getByTestId("rail-source-option-all").click();
  await expect(page.getByTestId("rail-source-switcher")).toContainText(
    "全部数据源",
  );
  await expect(page.getByTestId("agent-source-chip")).toHaveText("全部数据源");
  await expect(page.getByTestId("rail-source-status-dot")).toHaveAttribute(
    "data-status",
    "unindexed",
  );
  await record(page, "all-sources");
});

test("切换条：无源时切换条与 Agent chip 节点数严格为 0", async ({
  page,
}) => {
  await boot(page, { sources: [] });
  await expect(page.getByTestId("rail-source-switcher")).toHaveCount(0);
  await expect(page.getByTestId("rail-source-status-dot")).toHaveCount(0);
  await openAgent(page);
  await expect(page.getByTestId("agent-source-chip")).toHaveCount(0);
  await record(page, "no-sources-hidden");
});

test("切换条：添加数据源后成为当前源", async ({ page }) => {
  await boot(page, { sources: [ALPHA] });
  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__tauri_dialog_stub__ =
      "/Users/test/新增";
  });

  await openSwitcher(page);
  await page.getByTestId("rail-source-add").click();
  await expect(page.getByTestId("rail-source-switcher")).toContainText("新增");
  await openSwitcher(page);
  await expect(
    page.locator('[data-testid^="rail-source-option-"]').filter({ hasText: "新增" }),
  ).toBeVisible();
  await record(page, "add-source");
});

test("切换条：重新扫描 / 重建走当前源并刷新状态", async ({ page }) => {
  await boot(page, { sources: [ALPHA] });
  await expect(page.getByTestId("rail-source-status-dot")).toHaveAttribute(
    "data-status",
    "unindexed",
  );

  await openSwitcher(page);
  await page.getByTestId("rail-source-rebuild").click();
  await expect(page.getByTestId("rail-source-status-dot")).toHaveAttribute(
    "data-status",
    "ready",
  );
  await record(page, "rebuild-ready");

  await openSwitcher(page);
  await page.getByTestId("rail-source-rescan").click();
  await expect(page.getByTestId("rail-source-status-dot")).toHaveAttribute(
    "data-status",
    "ready",
  );
  await record(page, "rescan-ready");
});

test("切换条：管理数据源打开设置数据与备份", async ({ page }) => {
  await boot(page, { sources: [ALPHA] });
  await openSwitcher(page);
  await page.getByTestId("rail-source-manage").click();
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await expect(page.getByTestId("source-management")).toBeVisible();
  await record(page, "manage-opens-settings");
});
