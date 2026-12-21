import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * 跨票全链汇验（data-sources-local-index 票 6.1 / #2939）。
 *
 * 一条链路串起七个节点，缺失节点数 = 0：
 *   ① 添加源   → ② 索引     → ③ 资料树   → ④ 源内搜索
 *   → ⑤ 工作区问答 → ⑥ 引用定位 → ⑦ 归档 / 移除
 *
 * 走 e2e/mocks/tauri-mock.js 的 source_* / index_* / source_list_dir /
 * document_open_view / workspace_search / run_agent_turn 内存桩；真实交互驱动
 * （设置页按钮 / rail 点击 / 键盘输入 / Agent 侧栏提问），断言用户可感知结果。
 * 每态截图 + 收尾 state-coverage.json（七节点各一态）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1469"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2939");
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
    `${JSON.stringify({ task: "2939-data-sources-full-chain", states: [...byState.values()] }, null, 2)}\n`,
  );
});

const ALPHA = {
  id: "alpha",
  name: "甲",
  roots: ["/Users/test/alpha"],
  excludeGlobs: [],
  default: true,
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

const WORKSPACE_HITS = [
  {
    sourceId: "alpha",
    sourceName: "甲",
    docKey: "alpha::docs/架构笔记.md",
    kind: "markdown",
    title: "架构笔记",
    relPath: "docs/架构笔记.md",
    folderPath: "docs",
    excerpt: "…正文片段包含关键词…",
    matchedIn: "content",
    score: 0.62,
  },
];

const LOCAL_HITS = [
  {
    path: "/Users/test/Documents/本机笔记.md",
    title: "本机笔记",
    openedAt: "2026-01-01T00:00:00Z",
    excerpt: "…本机正文包含关键词…",
    matchedIn: "content",
  },
];

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(
    (seed) => {
      const w = window as unknown as Record<string, unknown>;
      w.__biaoyue_sources__ = seed.sources;
      w.__biaoyue_source_tree__ = seed.tree;
      w.__biaoyue_source_contents__ = seed.contents;
      w.__biaoyue_workspace_hits__ = seed.workspaceHits;
      w.__biaoyue_search_documents__ = seed.localHits;
      w.__biaoyue_source_qa__ = seed.qa;
    },
    {
      sources: [] as unknown[],
      tree: TREE,
      contents: CONTENTS,
      workspaceHits: WORKSPACE_HITS,
      localHits: LOCAL_HITS,
      qa: {
        citations: [
          {
            sourceId: "alpha",
            relPath: "说明.md",
            kind: "markdown",
            locator: { headingPath: ["说明"] },
            quote: "资料树根层文件。",
          },
          {
            sourceId: "alpha",
            relPath: "说明.md",
            kind: "markdown",
            locator: { headingPath: ["说明"] },
            quote: "资料树根层文件。",
          },
        ],
      },
    },
  );
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setScene: (s: string) => void } };
      }
    ).__biaoyue_store__.getState().setScene("workspace");
  });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { expandRail: () => void } };
      }
    ).__biaoyue_store__.getState().expandRail();
  });
  await expect(page.locator('[data-testid="rail-panel"]')).toBeVisible();
}

async function openSettingsData(page: Page): Promise<void> {
  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await page.getByTestId("settings-nav-item").filter({ hasText: "数据与备份" }).click();
  await expect(page.getByTestId("source-management")).toBeVisible();
}

async function closeSettings(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { expandRail: () => void } };
      }
    ).__biaoyue_store__.getState().expandRail();
  });
  await expect(page.locator('[data-testid="rail-panel"]')).toBeVisible();
}

async function openSidebar(page: Page): Promise<void> {
  await page.locator('[data-testid="pane-toggle-right"]').click();
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
}

async function ask(page: Page, question: string): Promise<void> {
  const before = await page
    .locator("[data-ai-message][data-role='assistant']")
    .count();
  await page.locator("[data-ai-input]").fill(question);
  await page.locator("[data-ai-send]").click();
  const confirm = page.locator("[data-ai-confirm-ok]");
  await expect
    .poll(async () => {
      if (await confirm.isVisible().catch(() => false)) return "confirm";
      const n = await page
        .locator("[data-ai-message][data-role='assistant']")
        .count();
      return n > before ? "done" : "pending";
    })
    .not.toBe("pending");
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
  await expect
    .poll(() =>
      page.locator("[data-ai-message][data-role='assistant']").count(),
    )
    .toBeGreaterThan(before);
}

function sourceWriteCalls(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as {
        __biaoyue_source_write_calls__: Array<{ cmd: string; args: unknown }>;
      }).__biaoyue_source_write_calls__ ?? [],
  );
}

function indexWriteCalls(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as {
        __biaoyue_index_write_calls__: Array<{ cmd: string; args: unknown }>;
      }).__biaoyue_index_write_calls__ ?? [],
  );
}

test("全链：添加源 → 索引 → 资料树 → 源内搜索 → 问答 → 引用定位 → 归档 / 移除", async ({
  page,
}) => {
  const missing: string[] = [];
  const node = (name: string, ok: boolean) => {
    if (!ok) missing.push(name);
  };

  await boot(page);

  // ── ① 添加源：设置页添加目录 → 源出现在设置列表 + rail 切换条 ──
  await openSettingsData(page);
  await expect(page.getByTestId("source-management")).toContainText(
    "尚未添加数据源",
  );
  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__tauri_dialog_stub__ =
      "/Users/test/alpha";
  });
  await page.getByTestId("source-add").click();
  const row = page.getByTestId("source-row-alpha");
  await expect(row).toBeVisible();
  node("添加源-设置行", await row.isVisible());
  await expect(row).toContainText("alpha");
  await expect(page.getByTestId("source-notice")).toContainText("已添加数据源");
  const addCalls = await sourceWriteCalls(page);
  node(
    "添加源-source_add 调用",
    addCalls.some((c) => c.cmd === "source_add"),
  );
  await record(page, "node1-add-source");

  // ── ② 索引：重建 → 就绪态（设置行 + rail 状态点）──
  await expect(page.getByTestId("source-status-alpha")).toHaveText("未索引");
  await page.getByTestId("source-rebuild-alpha").click();
  await expect(page.getByTestId("source-status-alpha")).toHaveText("就绪");
  node("索引-设置行就绪", (await page.getByTestId("source-status-alpha").textContent()) === "就绪");
  await expect(page.getByTestId("source-counts-alpha")).toContainText("已索引 3");
  const indexCalls = await indexWriteCalls(page);
  node(
    "索引-index_rebuild 调用",
    indexCalls.some((c) => c.cmd === "index_rebuild"),
  );
  await record(page, "node2-index-ready");

  await closeSettings(page);
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setRailSection: (s: string) => void };
        };
      }
    ).__biaoyue_store__.getState().setRailSection("data");
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByTestId("rail-source-status-dot")).toHaveAttribute(
    "data-status",
    "ready",
  );
  node(
    "索引-rail 状态点就绪",
    (await page.getByTestId("rail-source-status-dot").getAttribute("data-status")) === "ready",
  );
  await expect(page.getByTestId("rail-source-switcher")).toContainText("alpha");
  node(
    "添加源-rail 切换条",
    (await page.getByTestId("rail-source-switcher").textContent())?.includes("alpha") ?? false,
  );

  // ── ③ 资料树：根层自动展开 + 深层懒加载 ──
  await page.waitForTimeout(500);
  await expect(page.getByTestId("rail-tree-file-说明.md")).toBeVisible();
  node("资料树-根层自动展开", await page.getByTestId("rail-tree-file-说明.md").isVisible());
  await page.getByTestId("rail-tree-dir-docs").locator("button").first().click();
  await expect(page.getByTestId("rail-tree-file-docs/笔记.md")).toBeVisible();
  node(
    "资料树-深层懒加载",
    await page.getByTestId("rail-tree-file-docs/笔记.md").isVisible(),
  );
  const listCalls = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_source_list_dir_calls__: unknown[] })
        .__biaoyue_source_list_dir_calls__,
  );
  node("资料树-source_list_dir 调用", listCalls.length >= 2);
  await record(page, "node3-tree");

  // ── ④ 源内搜索：占位「搜索当前数据源…」→ workspace_search 命中 ──
  const input = page.getByTestId("rail-search-input");
  await expect(input).toHaveAttribute("placeholder", "搜索当前数据源…");
  node(
    "源内搜索-占位",
    (await input.getAttribute("placeholder")) === "搜索当前数据源…",
  );
  await input.click();
  await input.fill("关键词");
  await expect(page.getByTestId("rail-search-count")).toHaveText("1 条");
  await expect(page.getByTestId("rail-workspace-hit")).toHaveCount(1);
  node(
    "源内搜索-命中渲染",
    (await page.getByTestId("rail-workspace-hit").count()) === 1,
  );
  const wsCalls = await page.evaluate(
    () =>
      (window as unknown as {
        __biaoyue_workspace_search_calls__: Array<Record<string, unknown>>;
      }).__biaoyue_workspace_search_calls__,
  );
  node(
    "源内搜索-workspace_search 调用",
    wsCalls.some((c) => c.query === "关键词" && c.sourceId === "alpha"),
  );
  await record(page, "node4-search");

  // ── ⑤ 工作区问答：Agent 侧栏提问 → invoke 带 sourceId → 引用 chip 去重 = 1 ──
  await openSidebar(page);
  await expect(page.getByTestId("agent-source-chip")).toHaveText("alpha");
  node(
    "问答-源 chip",
    (await page.getByTestId("agent-source-chip").textContent()) === "alpha",
  );
  await ask(page, "当前源讲了什么？");
  const agentCall = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_agent_calls__: Array<{ sourceId?: string }>;
        }
      ).__biaoyue_agent_calls__.at(-1),
  );
  node("问答-invoke 带 sourceId", agentCall?.sourceId === "alpha");
  const chipIds = await page
    .locator("[data-citation-chip]")
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-citation-source-id") ?? ""),
    );
  node("问答-引用 chip 渲染", chipIds.length >= 2);
  node("问答-sourceId 去重 = 1", new Set(chipIds).size === 1 && chipIds[0] === "alpha");
  await record(page, "node5-qa");

  // ── ⑥ 引用定位：点击 chip → document_open_view → 文档打开定位；未知锚点回顶 + 提示 ──
  await page.locator("[data-citation-chip]").first().click();
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (window as unknown as { __biaoyue_open_view_calls__: unknown[] })
            .__biaoyue_open_view_calls__.length,
      ),
    )
    .toBeGreaterThanOrEqual(1);
  const openCalls = await page.evaluate(
    () =>
      (window as unknown as {
        __biaoyue_open_view_calls__: Array<{
          sourceId: string;
          relPath: string;
        }>;
      }).__biaoyue_open_view_calls__,
  );
  node(
    "引用定位-document_open_view 调用",
    openCalls.some((c) => c.sourceId === "alpha" && c.relPath === "说明.md"),
  );
  await expect(page.locator("[data-citation-notice]")).toHaveCount(0);
  node(
    "引用定位-定位成功无提示",
    (await page.locator("[data-citation-notice]").count()) === 0,
  );
  await expect(page.locator(".preview-content h1")).toHaveText("说明");
  node(
    "引用定位-文档打开",
    (await page.locator(".preview-content h1").textContent()) === "说明",
  );
  await record(page, "node6-citation-locate");

  // 未知锚点：回顶 + 提示数 = 1。把夹具换成单条未知锚点引用，避免与上一次
  // 问答的已知锚点 chip 混在一起（mock 按数组索引生成 evidenceId）。
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_source_qa__: {
          unknownAnchor: boolean;
          citations: Array<{ sourceId: string; relPath: string }>;
        };
      }
    ).__biaoyue_source_qa__ = {
      unknownAnchor: true,
      citations: [
        {
          sourceId: "alpha",
          relPath: "说明.md",
          kind: "markdown",
          locator: { unitId: "missing-anchor" },
          quote: "资料树根层文件。",
        },
      ],
    };
  });
  await ask(page, "未知锚点引用");
  // chip 全局选择会命中上一次问答的已知锚点；限定在最后一条 assistant 消息内。
  const lastReply = page.locator("[data-ai-message][data-role='assistant']").last();
  await lastReply.locator("[data-citation-chip]").first().click();
  await expect(page.locator("[data-citation-notice]")).toHaveCount(1);
  node(
    "引用定位-未知锚点提示 = 1",
    (await page.locator("[data-citation-notice]").count()) === 1,
  );
  const scroller = page.locator(".content-scroll").first();
  await expect
    .poll(async () => scroller.evaluate((el) => el.scrollTop))
    .toBe(0);
  node(
    "引用定位-未知锚点回顶",
    (await scroller.evaluate((el) => el.scrollTop)) === 0,
  );
  await record(page, "node6b-unknown-anchor");

  // ── ⑦ 归档 / 移除：归档后 rail 回无源态、资料树不残留、搜索回退本机 ──
  await openSettingsData(page);
  await page.getByTestId("source-archive-alpha").click();
  await expect(page.getByTestId("source-status-alpha")).toHaveText("已归档");
  node(
    "归档-设置行已归档",
    (await page.getByTestId("source-status-alpha").textContent()) === "已归档",
  );
  const archiveCalls = await sourceWriteCalls(page);
  node(
    "归档-source_archive 调用",
    archiveCalls.some((c) => c.cmd === "source_archive"),
  );
  await record(page, "node7-archive");

  await closeSettings(page);
  await expect(page.getByTestId("rail-source-switcher")).toHaveCount(0);
  node(
    "归档-rail 回无源态",
    (await page.getByTestId("rail-source-switcher").count()) === 0,
  );
  await expect(page.getByTestId("rail-tree")).toHaveCount(0);
  node("归档-资料树不残留", (await page.getByTestId("rail-tree").count()) === 0);
  await expect(page.getByTestId("rail-search-input")).toHaveAttribute(
    "placeholder",
    "搜索本机文件",
  );
  node(
    "归档-搜索回退本机占位",
    (await page.getByTestId("rail-search-input").getAttribute("placeholder")) ===
      "搜索本机文件",
  );
  await page.getByTestId("rail-search-input").click();
  await page.getByTestId("rail-search-input").fill("关键词");
  await expect(page.getByTestId("rail-search-count")).toHaveText("1 条");
  const sdCalls = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_search_documents_calls__: unknown[] })
        .__biaoyue_search_documents_calls__ ?? [],
  );
  node("归档-search_documents 回退调用", sdCalls.length >= 1);
  await record(page, "node7b-archive-fallback");

  // 移除：清配置
  await openSettingsData(page);
  await page.getByTestId("source-remove-alpha").click();
  await page.getByTestId("source-remove-confirm-ok-alpha").click();
  await expect(page.getByTestId("source-row-alpha")).toHaveCount(0);
  node(
    "移除-设置行删除",
    (await page.getByTestId("source-row-alpha").count()) === 0,
  );
  const removeCalls = await sourceWriteCalls(page);
  node(
    "移除-source_remove 调用",
    removeCalls.some((c) => c.cmd === "source_remove"),
  );
  await record(page, "node7c-remove");

  // 缺失节点数 = 0（验收硬指标）
  expect(missing, `缺失节点：${missing.join("、")}`).toEqual([]);
});
