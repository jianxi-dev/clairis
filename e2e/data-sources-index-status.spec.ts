import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * 索引状态 / 健康与重建 UI（data-sources-local-index 票 3.2 / #2931）。
 *
 * 走 e2e/mocks/tauri-mock.js 的 index_* 内存桩：默认从 source 列表派生
 * （归档 → archived，其余 → unindexed），可用 __biaoyue_index_status__ 预置。
 * 每态截图 + 收尾 state-coverage.json（≥4 态）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1462"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2931");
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
    `${JSON.stringify({ task: "2931-data-sources-index-status", states: [...byState.values()] }, null, 2)}\n`,
  );
});

async function boot(
  page: Page,
  seed: { sources?: unknown[]; status?: unknown[] },
): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((s) => {
    const w = window as unknown as Record<string, unknown>;
    if (Array.isArray(s.sources)) w.__biaoyue_sources__ = s.sources;
    if (Array.isArray(s.status)) w.__biaoyue_index_status__ = s.status;
  }, seed);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  // rail 只在工作区渲染，初始 scene 是 portal；切到工作区再钉住 rail。
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setScene: (s: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setScene("workspace");
  });
  // 首进自动显示已生效（4.4 / #2936）；显式展开保证起点可见，断言不变。
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { expandRail: () => void } };
      }
    ).__biaoyue_store__
      .getState()
      .expandRail();
  });
  await expect(page.locator('[data-testid="rail-panel"]')).toBeVisible();
}

async function openSettingsData(page: Page): Promise<void> {
  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await page.getByTestId("settings-nav-item").nth(10).click();
  await expect(page.getByTestId("source-management")).toBeVisible();
}

test("索引状态：设置行显示五态 / 计数 / 失败原因摘要", async ({ page }) => {
  await boot(page, {
    sources: [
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
      {
        id: "gamma",
        name: "丙",
        roots: ["/Users/test/丙"],
        excludeGlobs: [],
        createdAt: "2026-01-01T00:00:00Z",
      },
    ],
    status: [
      {
        sourceId: "alpha",
        name: "甲",
        status: "partial_failed",
        indexedCount: 2,
        failedCount: 1,
        pendingCount: 0,
        lastSyncedAt: "2026-12-20T00:00:00Z",
        errors: [
          {
            relPath: "docs/a.md",
            reason: "too_large",
            message: "文件超过大小上限",
          },
        ],
      },
      {
        sourceId: "beta",
        name: "乙",
        status: "unindexed",
        indexedCount: 0,
        failedCount: 0,
        pendingCount: 0,
        errors: [],
      },
      {
        // 仅 unsupported 跳过：状态就绪，不逐文件列错，只给一行聚合说明。
        sourceId: "gamma",
        name: "丙",
        status: "ready",
        indexedCount: 1269,
        failedCount: 0,
        pendingCount: 0,
        lastSyncedAt: "2026-12-20T00:00:00Z",
        errors: [],
        unsupportedCount: 14,
        unsupportedByExt: [
          { ext: ".doc", count: 8 },
          { ext: ".sfp", count: 6 },
        ],
      },
    ],
  });
  await openSettingsData(page);

  await expect(page.getByTestId("source-status-alpha")).toHaveText("部分失败");
  await expect(page.getByTestId("source-counts-alpha")).toContainText(
    "已索引 2",
  );
  await expect(page.getByTestId("source-counts-alpha")).toContainText("失败 1");
  await expect(page.getByTestId("source-errors-alpha")).toContainText(
    "docs/a.md · too_large · 文件超过大小上限",
  );
  await expect(page.getByTestId("source-status-beta")).toHaveText("未索引");
  await expect(page.getByTestId("source-counts-beta")).toContainText(
    "已索引 0",
  );
  await expect(page.getByTestId("source-errors-beta")).toHaveCount(0);

  // 仅 unsupported 跳过 → 就绪；计数行带跳过数；聚合说明含扩展名计数；
  // 不出现逐文件错误行。
  await expect(page.getByTestId("source-status-gamma")).toHaveText("就绪");
  await expect(page.getByTestId("source-counts-gamma")).toContainText("失败 0");
  await expect(page.getByTestId("source-counts-gamma")).toContainText(
    "跳过（不支持格式） 14",
  );
  await expect(page.getByTestId("source-unsupported-gamma")).toContainText(
    "已跳过 14 个不支持的文件",
  );
  await expect(page.getByTestId("source-unsupported-gamma")).toContainText(
    ".doc ×8",
  );
  await expect(page.getByTestId("source-unsupported-gamma")).toContainText(
    ".sfp ×6",
  );
  // 默认收起：摘要行是按钮，明细在 DOM 里但视觉隐藏。
  await expect(
    page.getByTestId("source-unsupported-gamma").getByRole("button"),
  ).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("source-errors-gamma")).toHaveCount(0);
  await record(page, "status-partial-failed");
  await record(page, "status-unsupported-aggregate");
});

test("索引状态：错误原因去重（旧数据 reason 前缀不重复显示）", async ({
  page,
}) => {
  await boot(page, {
    sources: [
      {
        id: "alpha",
        name: "甲",
        roots: ["/Users/test/甲"],
        excludeGlobs: [],
        default: true,
        createdAt: "2026-01-01T00:00:00Z",
      },
    ],
    status: [
      {
        sourceId: "alpha",
        name: "甲",
        status: "partial_failed",
        indexedCount: 1,
        failedCount: 2,
        pendingCount: 0,
        lastSyncedAt: "2026-12-20T00:00:00Z",
        errors: [
          {
            relPath: "shots/screenshot-1.png",
            reason: "corrupt",
            message: "corrupt:corrupt: Vision 识别失败: 图片过小",
          },
          {
            relPath: "big/captured.html",
            reason: "too_large",
            message: "too_large:too_large",
          },
        ],
      },
    ],
  });
  await openSettingsData(page);
  const errors = page.getByTestId("source-errors-alpha");
  await expect(errors).toContainText("corrupt · Vision 识别失败: 图片过小");
  await expect(errors).not.toContainText("corrupt:corrupt");
  await expect(errors).toContainText("big/captured.html · too_large");
  await expect(errors).not.toContainText("too_large:too_large");
  // 完整路径保留在 title（长路径显示可截断）。
  await expect(errors.locator("li").first()).toHaveAttribute(
    "title",
    "shots/screenshot-1.png · corrupt · Vision 识别失败: 图片过小",
  );
  await record(page, "status-error-dedup");
});

test("索引状态：重建后未索引 → 就绪且失败原因清空", async ({ page }) => {
  await boot(page, {
    sources: [
      {
        id: "alpha",
        name: "甲",
        roots: ["/Users/test/甲"],
        excludeGlobs: [],
        default: true,
        createdAt: "2026-01-01T00:00:00Z",
      },
    ],
    status: [
      {
        sourceId: "alpha",
        name: "甲",
        status: "unindexed",
        indexedCount: 0,
        failedCount: 0,
        pendingCount: 0,
        errors: [],
      },
    ],
  });
  await openSettingsData(page);
  await expect(page.getByTestId("source-status-alpha")).toHaveText("未索引");

  await page.getByTestId("source-rebuild-alpha").click();
  await expect(page.getByTestId("source-status-alpha")).toHaveText("就绪");
  await expect(page.getByTestId("source-counts-alpha")).toContainText(
    "已索引 3",
  );
  await expect(page.getByTestId("source-notice")).toContainText("已重建");
  await expect(page.getByTestId("source-errors-alpha")).toHaveCount(0);
  await record(page, "rebuild-ready");
});

test("索引状态：rail 状态点读 index_status 且与设置行一致", async ({
  page,
}) => {
  await boot(page, {
    sources: [
      {
        id: "alpha",
        name: "甲",
        roots: ["/Users/test/甲"],
        excludeGlobs: [],
        default: true,
        createdAt: "2026-01-01T00:00:00Z",
      },
    ],
    status: [
      {
        sourceId: "alpha",
        name: "甲",
        status: "unindexed",
        indexedCount: 0,
        failedCount: 0,
        pendingCount: 0,
        errors: [],
      },
    ],
  });

  const dot = page.getByTestId("rail-source-status-dot");
  await expect(dot).toBeVisible();
  await expect(dot).toHaveAttribute("data-status", "unindexed");
  await record(page, "rail-unindexed");

  await openSettingsData(page);
  await page.getByTestId("source-rebuild-alpha").click();
  await expect(page.getByTestId("source-status-alpha")).toHaveText("就绪");

  // 关掉设置回到工作区；窗口重新获得焦点时 rail 重读索引状态。
  await page.keyboard.press("Meta+,");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(dot).toHaveAttribute("data-status", "ready");
  await record(page, "rail-ready");
});

test("索引状态：无源时无状态点，空态可见且无残留旧状态", async ({ page }) => {
  await boot(page, { sources: [] });
  await expect(page.getByTestId("rail-source-status-dot")).toHaveCount(0);
  await openSettingsData(page);
  await expect(page.getByTestId("source-management")).toContainText(
    "尚未添加数据源",
  );
  await expect(page.locator('[data-testid^="source-row-"]')).toHaveCount(0);
  await record(page, "empty-no-dot");
});

test("索引状态：归档源显示已归档且重建 / 重新扫描禁用", async ({ page }) => {
  await boot(page, {
    sources: [
      {
        id: "alpha",
        name: "甲",
        roots: ["/Users/test/甲"],
        excludeGlobs: [],
        default: true,
        archivedAt: "2026-01-02T00:00:00Z",
        createdAt: "2026-01-01T00:00:00Z",
      },
    ],
  });
  await openSettingsData(page);
  await expect(page.getByTestId("source-status-alpha")).toHaveText("已归档");
  await expect(page.getByTestId("source-rebuild-alpha")).toBeDisabled();
  await expect(page.getByTestId("source-rescan-alpha")).toBeDisabled();
  await record(page, "archived-disabled");
});
