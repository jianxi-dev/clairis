import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";

/**
 * #2078 启动恢复测量：把「启动白屏」拆成可测的时间点，用同一份 mock 桥测不同规模。
 *
 *   t0  page.goto 起点（navigationStart）
 *   t1  首帧 app-root 上屏（React 挂载 + 首帧提交）
 *   t2  分栏树 + 页签骨架上屏（pane-header 数 == 格数 且 role=tab 数 == N）
 *   t3  全部内容回填完成（store 里每个 tab.content 非空）
 *
 * 注入读盘延迟（readDelayMs）暴露回填阶段的串行度：读盘调用时刻成等差数列
 * 即完全串行。每轮全新 context，避免 mock 的 __mock_config 持久化串味。
 * 结果写 .artifacts/2078/measure-raw.json（gitignore）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1454"}`;
const ART = ".artifacts/2078";

const DOCS = [
  "docs/research/competitors/quiet-md/home-theme-menu.md",
  "docs/research/competitors/quiet-md/editor-core.md",
  "docs/research/competitors/quiet-md/00-overview.md",
  "docs/research/competitors/quiet-md/layout-lists.md",
  "docs/research/competitors/quiet-md/media-board.md",
  "docs/research/competitors/quiet-md/tables.md",
  "docs/research/competitors/quiet-md/widgets-refs-math.md",
];

interface Scenario {
  name: string;
  panes: { id: string; tabs: string[] }[];
  readDelayMs: number;
}

function layoutOf(sc: Scenario, focusedId: string) {
  const leaf = (id: string, tabs: string[]) => ({
    type: "leaf",
    id,
    tabs,
    activePath: tabs[0],
    editorMode: "preview",
  });
  if (sc.panes.length === 1) {
    return {
      version: 1,
      focusedId,
      root: leaf(sc.panes[0].id, sc.panes[0].tabs),
    };
  }
  let node = leaf(
    sc.panes[sc.panes.length - 1].id,
    sc.panes[sc.panes.length - 1].tabs,
  );
  for (let i = sc.panes.length - 2; i >= 0; i -= 1) {
    node = {
      type: "node",
      id: `branch-${i}`,
      dir: "col",
      ratio: 0.5,
      children: [leaf(sc.panes[i].id, sc.panes[i].tabs), node],
    };
  }
  return { version: 1, focusedId, root: node };
}

async function boot(page: Page, sc: Scenario): Promise<void> {
  const focusedId = sc.panes[0].id;
  const layout = layoutOf(sc, focusedId);
  const paths = sc.panes.flatMap((p) => p.tabs);
  const docs: Record<string, string> = {};
  paths.forEach((p, i) => {
    docs[p] = readFileSync(DOCS[i % DOCS.length], "utf8");
  });

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(({ layout, docs, delay }) => {
    const w = window as unknown as {
      __TAURI_INTERNALS__?: {
        invoke?: (cmd: string, args?: unknown) => unknown;
      };
      __probe__?: Record<string, unknown>;
    };
    const internals = w.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== "function") return;
    const orig = internals.invoke;
    const t0 = performance.now();
    const log: { cmd: string; path: string; at: number }[] = [];
    const frames: number[] = [];
    w.__probe__ = { t0, log, frames };
    internals.invoke = (cmd: string, args?: unknown) => {
      if (cmd === "load_config") {
        const res = orig(cmd, args) as Record<string, unknown>;
        return { ...res, paneLayout: JSON.stringify(layout) };
      }
      if (cmd === "open_file_direct") {
        const path = (args as { path?: string } | undefined)?.path ?? "";
        log.push({ cmd, path, at: performance.now() - t0 });
        const produce = () => {
          const content = docs[path];
          if (content === undefined) {
            return Promise.reject(new Error("mock ENOENT: " + path));
          }
          return Promise.resolve({ content, path, file_size: content.length });
        };
        if (!delay) return produce();
        return new Promise((resolve, reject) => {
          setTimeout(() => produce().then(resolve, reject), delay);
        });
      }
      return orig(cmd, args);
    };
    // 主线程帧间距探针：全程记录，事后按 t2 切片。
    let last = performance.now();
    const tick = (): void => {
      const now = performance.now();
      frames.push(now - last);
      last = now;
      if (frames.length < 2000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, { layout, docs, delay: sc.readDelayMs });
}

async function measure(page: Page, sc: Scenario) {
  const t0 = Date.now();
  await page.waitForSelector(".app-root", { timeout: 20000 });
  const t1 = Date.now();
  const paneCount = sc.panes.length;
  const tabCount = sc.panes.reduce((a, p) => a + p.tabs.length, 0);
  await page.waitForFunction(
    (n: number) =>
      document.querySelectorAll('[data-testid="pane-header"]').length === n,
    paneCount,
    { timeout: 20000 },
  );
  const t2 = Date.now();
  await page.waitForFunction(
    (n: number) => document.querySelectorAll("[role='tab']").length === n,
    tabCount,
    { timeout: 20000 },
  );
  const t2b = Date.now();
  await page.waitForFunction(
    (n: number) => {
      // 内容回填完成 = store 里每个页签 content 非空。
      // 不用 .preview-prose 计数：预览只渲染当前活动页签，N 个页签只有 1 份 prose。
      const store = (window as any).__biaoyue_store__;
      if (!store) return false;
      const tabs = Object.values(store.getState().tabs) as {
        content: string;
      }[];
      return tabs.length >= n && tabs.every((t) => t.content.trim().length > 0);
    },
    tabCount,
    { timeout: 120000 },
  );
  const t3 = Date.now();

  const probe = (await page.evaluate(() => (window as any).__probe__ ?? null)) as {
    log?: { cmd: string; path: string; at: number }[];
    frames?: number[];
  } | null;
  const reads = (probe?.log ?? []).filter((e) => e.cmd === "open_file_direct");
  const frames = probe?.frames ?? [];
  const sorted = frames.slice().sort((a, b) => a - b);
  return {
    scenario: sc.name,
    readDelayMs: sc.readDelayMs,
    tabs: tabCount,
    ms: {
      navToFirstPaint: t1 - t0,
      firstPaintToTree: t2 - t1,
      treeToTabs: t2b - t2,
      tabsToBackfill: t3 - t2b,
      navToTree: t2 - t0,
      navToBackfill: t3 - t0,
    },
    reads: reads.map((r) => Math.round(r.at)),
    frameMaxMs: sorted.length ? Math.round(sorted[sorted.length - 1]) : null,
    frameP95Ms: sorted.length
      ? Math.round(sorted[Math.floor(sorted.length * 0.95)])
      : null,
  };
}

const SCENARIOS: Scenario[] = [
  {
    name: "S1 单格3页签-无延迟",
    panes: [
      {
        id: "main",
        tabs: ["/tmp/2078/s1/a.md", "/tmp/2078/s1/b.md", "/tmp/2078/s1/c.md"],
      },
    ],
    readDelayMs: 0,
  },
  {
    name: "S2 三格11页签-无延迟",
    panes: [
      {
        id: "main",
        tabs: [
          "/tmp/2078/s2/a.md",
          "/tmp/2078/s2/b.md",
          "/tmp/2078/s2/c.md",
          "/tmp/2078/s2/d.md",
        ],
      },
      {
        id: "pane-a",
        tabs: ["/tmp/2078/s2/e.md", "/tmp/2078/s2/f.md", "/tmp/2078/s2/g.md"],
      },
      {
        id: "pane-b",
        tabs: [
          "/tmp/2078/s2/h.md",
          "/tmp/2078/s2/i.md",
          "/tmp/2078/s2/j.md",
          "/tmp/2078/s2/k.md",
        ],
      },
    ],
    readDelayMs: 0,
  },
  {
    name: "S3 三格11页签-每读+50ms",
    panes: [
      {
        id: "main",
        tabs: [
          "/tmp/2078/s3/a.md",
          "/tmp/2078/s3/b.md",
          "/tmp/2078/s3/c.md",
          "/tmp/2078/s3/d.md",
        ],
      },
      {
        id: "pane-a",
        tabs: ["/tmp/2078/s3/e.md", "/tmp/2078/s3/f.md", "/tmp/2078/s3/g.md"],
      },
      {
        id: "pane-b",
        tabs: [
          "/tmp/2078/s3/h.md",
          "/tmp/2078/s3/i.md",
          "/tmp/2078/s3/j.md",
          "/tmp/2078/s3/k.md",
        ],
      },
    ],
    readDelayMs: 50,
  },
  {
    name: "S4 三格11页签-每读+200ms",
    panes: [
      {
        id: "main",
        tabs: [
          "/tmp/2078/s4/a.md",
          "/tmp/2078/s4/b.md",
          "/tmp/2078/s4/c.md",
          "/tmp/2078/s4/d.md",
        ],
      },
      {
        id: "pane-a",
        tabs: ["/tmp/2078/s4/e.md", "/tmp/2078/s4/f.md", "/tmp/2078/s4/g.md"],
      },
      {
        id: "pane-b",
        tabs: [
          "/tmp/2078/s4/h.md",
          "/tmp/2078/s4/i.md",
          "/tmp/2078/s4/j.md",
          "/tmp/2078/s4/k.md",
        ],
      },
    ],
    readDelayMs: 200,
  },
];

test("测量启动恢复各阶段耗时", async ({ browser }) => {
  test.setTimeout(600000);
  mkdirSync(ART, { recursive: true });
    const results = [];
    for (const sc of SCENARIOS) {
      for (let run = 0; run < 3; run += 1) {
        const ctx = await browser.newContext();
        const page = await ctx.newPage();
        await boot(page, sc);
        await page.goto(APP_URL, { waitUntil: "commit" });
        const m = await measure(page, sc);
        results.push({ ...m, run });
        await ctx.close();
      }
    }
    writeFileSync(`${ART}/measure-raw.json`, JSON.stringify(results, null, 2));
    expect(results.length).toBe(SCENARIOS.length * 3);
    for (const r of results) {
      expect(r.ms.navToTree).toBeGreaterThan(0);
      expect(r.reads.length).toBe(r.tabs);
    }
});
