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
// ART_DIR 可覆盖产物目录：同一套用例可为修复票（如 #3027）另出一份 state-coverage 清单，无需复制用例。
const ART = path.resolve(
  process.cwd(),
  process.env.ART_DIR ?? ".artifacts/2933",
);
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

// #3027：dwell 语义是「停稳 90ms 才开」，不是「容器内累计驻留 90ms」。
// 切换条全宽（w-full），沿条扫过整条天然 >90ms；旧实现只在 enter 布防、
// 移动不重置，真机快速掠过也会到点开面板。headless 的 hover() 是瞬时事件
// 复现不了，故用多步 mouse.move 横穿整条做防退化守卫（时间本身是本用例
// 的测试对象，此处 waitForTimeout 为规则允许的例外）。
test("切换条：沿条快速掠过不打开（dwell 随移动重置）", async ({ page }) => {
  await boot(page, { sources: [ALPHA, BETA] });

  const bar = page.getByTestId("rail-source-switcher");
  const box = await bar.boundingBox();
  if (!box) throw new Error("rail-source-switcher 不可测量");
  const y = box.y + box.height / 2;
  // 起点在条左侧外，终点停在条内：模拟「沿条方向掠过」但不停在条外，
  // 以免 leave 宽限关闭把打开的面板关掉、让断言错过打开窗口。
  await page.mouse.move(box.x - 40, y);
  const steps = 24;
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(
      box.x - 40 + ((box.width + 40) * i) / steps,
      y,
    );
    await page.waitForTimeout(8);
  }
  // 横穿耗时 >90ms（24 步实测 ≈ 400ms）。旧实现此时已开面板。
  // 必须同步读 DOM：Playwright 的 toHaveCount 会轮询重试，而 leave 宽限
  // 关闭（150ms）会在轮询期间把面板关掉，导致旧实现也「通过」——用例
  // 静默失效。sweep 终点停在条内，正是为了让宽限不被触发。
  const menuCount = await page.evaluate(
    () =>
      document.querySelectorAll('[data-testid="rail-source-menu"]').length,
  );
  expect(menuCount).toBe(0);
  await record(page, "switcher-sweep-no-open");
});

test("切换条：停稳 90ms 才打开，移出后宽限关闭", async ({ page }) => {
  await boot(page, { sources: [ALPHA, BETA] });

  const bar = page.getByTestId("rail-source-switcher");
  const box = await bar.boundingBox();
  if (!box) throw new Error("rail-source-switcher 不可测量");
  const y = box.y + box.height / 2;

  // 停稳：进入后保持不动，dwell 90ms 到点即开（留余量取 120ms）。
  await page.mouse.move(box.x + box.width / 2, y);
  await page.waitForTimeout(120);
  await expect(page.getByTestId("rail-source-menu")).toBeVisible();
  await record(page, "switcher-dwell-open");

  // 既有语义不回归：移出触发器后按宽限关闭。纵向下移足够远，避开打开的
  // 面板自身（面板从条底缘向下展开，落在其内部不算「离开触发器」）。
  await page.mouse.move(box.x + box.width / 2, y + 400);
  await expect(page.getByTestId("rail-source-menu")).toHaveCount(0);
  await record(page, "switcher-leave-close");
});
