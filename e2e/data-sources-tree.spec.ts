import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * 资料段 + 目录树 + source_list_dir / document_open_view（4.2 / #2934）。
 *
 * 走 e2e/mocks/tauri-mock.js 的 source_list_dir / document_open_view /
 * document_read_handle 内存桩。树夹具：window.__biaoyue_source_tree__ =
 * { sourceId: { relPath: [entries] } }。每态截图 + 收尾 state-coverage.json。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1465"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2934");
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
    `${JSON.stringify({ task: "2934-data-sources-tree", states: [...byState.values()] }, null, 2)}\n`,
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

const TREE = {
  alpha: {
    "": [
      { name: "docs", relPath: "docs", isDir: true, size: 0 },
      { name: "说明.md", relPath: "说明.md", isDir: false, size: 24 },
    ],
    docs: [
      { name: "子目录", relPath: "docs/子目录", isDir: true, size: 0 },
      { name: "笔记.md", relPath: "docs/笔记.md", isDir: false, size: 40 },
    ],
    "docs/子目录": [
      { name: "深层.md", relPath: "docs/子目录/深层.md", isDir: false, size: 8 },
    ],
  },
};

const CONTENTS = {
  "/Users/test/alpha/说明.md": "# 说明\n\n资料树根层文件。",
  "/Users/test/alpha/docs/笔记.md": "# 笔记\n\n第二层文件。",
  "/Users/test/alpha/docs/子目录/深层.md": "# 深层\n\n第三层文件。",
};

async function boot(
  page: Page,
  seed: {
    sources?: unknown[];
    tree?: unknown;
    contents?: unknown;
    treeError?: { sourceId: string; message: string };
  },
): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((s) => {
    const w = window as unknown as Record<string, unknown>;
    if (Array.isArray(s.sources)) w.__biaoyue_sources__ = s.sources;
    if (s.tree && typeof s.tree === "object") w.__biaoyue_source_tree__ = s.tree;
    if (s.contents && typeof s.contents === "object")
      w.__biaoyue_source_contents__ = s.contents;
    if (s.treeError) w.__biaoyue_source_tree_error__ = s.treeError;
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

test("有源：段 = 资料/最近/收藏/分类，默认资料，无「现在」", async ({
  page,
}) => {
  await boot(page, { sources: [ALPHA], tree: TREE, contents: CONTENTS });

  const labels = await page
    .locator('[data-testid="rail-section"] h3')
    .evaluateAll((els) => els.map((el) => el.textContent ?? ""));
  expect(labels).toEqual(["资料", "最近", "收藏", "分类"]);
  const railText = await page.locator('[data-testid="rail-panel"]').innerText();
  expect(railText).not.toContain("现在");
  const section = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => { railSection: string };
          };
        }
      ).__biaoyue_store__.getState().railSection,
  );
  expect(section).toBe("data");
  await record(page, "source-segments-default-data");
});

test("有源：根层自动展开 + 深层懒加载 + 展开态按源持久化", async ({
  page,
}) => {
  await boot(page, { sources: [ALPHA], tree: TREE, contents: CONTENTS });

  await expect(
    page.getByTestId("rail-tree-dir-docs"),
  ).toBeVisible();
  await expect(
    page.getByTestId("rail-tree-file-说明.md"),
  ).toBeVisible();
  await expect(
    page.getByTestId("rail-tree-file-docs/笔记.md"),
  ).toHaveCount(0);
  await record(page, "tree-root-auto-expanded");

  await page.getByTestId("rail-tree-dir-docs").locator("button").first().click();
  await expect(
    page.getByTestId("rail-tree-file-docs/笔记.md"),
  ).toBeVisible();
  await expect(
    page.getByTestId("rail-tree-dir-docs/子目录"),
  ).toBeVisible();
  const listCalls = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_source_list_dir_calls__: unknown[] })
        .__biaoyue_source_list_dir_calls__,
  );
  expect(listCalls.length).toBeGreaterThanOrEqual(2);
  await record(page, "tree-expanded-docs");

  await page
    .getByTestId("rail-tree-dir-docs/子目录")
    .locator("button")
    .first()
    .click();
  await expect(
    page.getByTestId("rail-tree-file-docs/子目录/深层.md"),
  ).toBeVisible();
  const stored = await page.evaluate(() =>
    localStorage.getItem("biaoyue.railTree.alpha"),
  );
  expect(stored).toBeTruthy();
  expect(JSON.parse(stored as string)).toEqual(
    expect.arrayContaining(["docs", "docs/子目录"]),
  );
  await record(page, "tree-deep-expanded");

  await page.reload({ waitUntil: "networkidle" });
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
  await expect(
    page.getByTestId("rail-tree-file-docs/子目录/深层.md"),
  ).toBeVisible();
  await record(page, "tree-restored-after-reload");
});

test("有源：点击文件行经 document_open_view 打开并写页签句柄", async ({
  page,
}) => {
  await boot(page, { sources: [ALPHA], tree: TREE, contents: CONTENTS });

  await page.getByTestId("rail-tree-file-说明.md").locator("button").first().click();

  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (window as unknown as { __biaoyue_open_view_calls__: unknown[] })
            .__biaoyue_open_view_calls__.length,
      ),
    )
    .toBeGreaterThanOrEqual(1);
  const calls = await page.evaluate(
    () =>
      (window as unknown as {
        __biaoyue_open_view_calls__: Array<{
          sourceId: string;
          relPath: string;
        }>;
      }).__biaoyue_open_view_calls__,
  );
  expect(calls).toContainEqual({ sourceId: "alpha", relPath: "说明.md" });

  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __biaoyue_store__: {
                getState: () => {
                  tabs: Record<string, { path: string; content: string }>;
                };
              };
            }
          ).__biaoyue_store__.getState().tabs &&
          (
            Object.values(
              (
                window as unknown as {
                  __biaoyue_store__: {
                    getState: () => {
                      tabs: Record<string, { path: string; content: string }>;
                    };
                  };
                }
              ).__biaoyue_store__.getState().tabs,
            ).find((t) => t.path === "/Users/test/alpha/说明.md")?.content ?? ""
          ),
      ),
    )
    .toContain("资料树根层文件");
  await record(page, "tree-file-opened");
});

test("有源：分屏动作经 document_open_view 在新格打开", async ({ page }) => {
  await boot(page, { sources: [ALPHA], tree: TREE, contents: CONTENTS });

  const before = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => { paneRoot: { type: string } | null };
          };
        }
      ).__biaoyue_store__.getState().paneRoot?.type ?? null,
  );

  await page.getByTestId("rail-tree-file-说明.md").getByTestId("rail-tree-split").click();

  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (window as unknown as { __biaoyue_open_view_calls__: unknown[] })
            .__biaoyue_open_view_calls__.length,
      ),
    )
    .toBeGreaterThanOrEqual(1);
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __biaoyue_store__: {
                getState: () => { paneRoot: { type: string } | null };
              };
            }
          ).__biaoyue_store__.getState().paneRoot?.type ?? null,
      ),
    )
    .not.toBe(before);
  await record(page, "tree-file-split");
});

test("全部数据源：资料段按 active 源逐源分组渲染", async ({ page }) => {
  await boot(page, {
    sources: [ALPHA, BETA],
    tree: TREE,
    contents: CONTENTS,
  });

  await page.getByTestId("rail-source-switcher").click();
  await page.getByTestId("rail-source-option-all").click();

  await expect(page.getByTestId("rail-source-tree")).toHaveCount(2);
  await expect(
    page.getByTestId("rail-source-tree").getByText("甲", { exact: true }),
  ).toBeVisible();
  await record(page, "all-sources-tree");
});

test("有源：点击 最近/收藏/分类 段后保留选择，不被打回资料", async ({
  page,
}) => {
  await boot(page, { sources: [ALPHA], tree: TREE, contents: CONTENTS });
  await expect(
    page.locator('[data-testid="rail-section"] h3'),
  ).toHaveCount(4);

  await page.getByTestId("rail-mode-tabs").click();
  await expect(page.locator('[data-testid="rail-layout-tabs"]')).toBeVisible();

  await page.getByTestId("rail-tab").filter({ hasText: "最近" }).click();
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __biaoyue_store__: { getState: () => { railSection: string } };
            }
          ).__biaoyue_store__.getState().railSection,
      ),
    )
    .toBe("recent");
  await page.waitForTimeout(400);
  expect(
    await page.evaluate(
      () =>
        (
          window as unknown as {
            __biaoyue_store__: { getState: () => { railSection: string } };
          }
        ).__biaoyue_store__.getState().railSection,
    ),
  ).toBe("recent");
  await record(page, "source-section-recent-kept");

  await page.getByTestId("rail-tab").filter({ hasText: "分类" }).click();
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __biaoyue_store__: { getState: () => { railSection: string } };
            }
          ).__biaoyue_store__.getState().railSection,
      ),
    )
    .toBe("category");
  await page.waitForTimeout(400);
  expect(
    await page.evaluate(
      () =>
        (
          window as unknown as {
            __biaoyue_store__: { getState: () => { railSection: string } };
          }
        ).__biaoyue_store__.getState().railSection,
    ),
  ).toBe("category");
  await record(page, "source-section-category-kept");
});

test("无源：段回退 现在/收藏/最近/分类，默认最近，资料不残留", async ({
  page,
}) => {
  await boot(page, { sources: [], tree: TREE, contents: CONTENTS });

  const labels = await page
    .locator('[data-testid="rail-section"] h3')
    .evaluateAll((els) => els.map((el) => el.textContent ?? ""));
  expect(labels).toEqual(["现在", "收藏", "最近", "分类"]);
  await expect(page.getByTestId("rail-source-tree")).toHaveCount(0);
  await expect(page.locator('[data-testid="rail-section"]')).toHaveCount(4);
  await record(page, "no-source-fallback");
});

test("有源：空目录与读取错误显示可读中文态", async ({ page }) => {
  await boot(page, {
    sources: [ALPHA],
    tree: { alpha: { "": [] } },
    contents: CONTENTS,
  });
  await expect(page.getByTestId("rail-tree-empty")).toBeVisible();
  await record(page, "tree-empty");
});

test("有源：读取错误显示可读中文错误态", async ({ page }) => {
  await boot(page, {
    sources: [ALPHA],
    tree: { alpha: { "": [] } },
    contents: CONTENTS,
    treeError: { sourceId: "alpha", message: "权限不足" },
  });
  await expect(page.getByTestId("rail-tree-error")).toContainText(
    "读取目录失败：权限不足",
  );
  await record(page, "tree-error");
});
