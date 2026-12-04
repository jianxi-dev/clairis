import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

/**
 * #2069 三栏拖动分隔条卡顿 + 多格预览渲染停滞：结构性防退化守卫。
 *
 * 根因（旧代码）：App 用 `useStore((s) => s.paneRoot)` 订阅驱动持久化 effect，
 * 拖动每帧 setPaneRatio 造新 paneRoot → App 每帧重渲染整棵子树（含全部窗格
 * 内容）。修复：App 改 imperative 订阅（paneRoot/focusedPaneId 不进 JSX），
 * ContentArea 加 memo（拖动期三 props 引用稳定）。
 *
 * 本守卫只证明「拖动期内容子树不重建、不丢内容、不产生长任务」，不证明真机
 * 流畅——headless 不复现 WKWebView 的卡顿，真机需 `npm run tauri dev` 确认。
 */

const DOC_A = readFileSync(
  "docs/research/competitors/quiet-md/home-theme-menu.md",
  "utf8",
);
const DOC_B = readFileSync(
  "docs/research/competitors/quiet-md/editor-core.md",
  "utf8",
);
const DOC_C = readFileSync(
  "docs/research/competitors/quiet-md/00-overview.md",
  "utf8",
);

type Store = {
  getState: () => {
    scene: string;
    focusedPaneId: string;
    paneRoot: unknown;
    tabs: Record<string, { id: string; path: string | null }>;
    splitPane: (dir: "row" | "col") => void;
    moveTabToPane: (tabId: string, targetLeafId: string) => void;
    focusPane: (id: string) => void;
    setPaneRatio: (branchId: string, ratio: number) => void;
    paneLayoutJson: () => string;
  };
};

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__longTasks2069 = [];
    new PerformanceObserver((list) => {
      const tasks = (window as unknown as Record<string, unknown>)
        .__longTasks2069 as number[];
      for (const entry of list.getEntries()) tasks.push(entry.duration);
    }).observe({ entryTypes: ["longtask"] });
  });
  await page.goto("/");
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openFile(page: Page, p: string, content: string): Promise<void> {
  await page.evaluate(
    ([file, body]) => {
      const w = window as unknown as {
        __biaoyue_openFile__: (
          path: string,
          content: string,
          title: string,
        ) => boolean;
      };
      w.__biaoyue_openFile__(file, body, file.split("/").pop() ?? file);
    },
    [p, content] as const,
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as { __biaoyue_store__: Store }
          ).__biaoyue_store__.getState().scene,
      ),
    )
    .toBe("workspace");
}

function paneIds(page: Page): Promise<string[]> {
  return page
    .locator("[data-pane-id]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-pane-id") ?? ""));
}

/** 建三格：main 竖分一次、再横分一次，并把三篇真实文档分别落进三格。 */
async function buildThreePanes(page: Page): Promise<void> {
  await openFile(page, "/tmp/2069/a.md", DOC_A);
  await page.evaluate(() => {
    (window as unknown as { __biaoyue_store__: Store }).__biaoyue_store__
      .getState()
      .splitPane("row");
  });
  await expect.poll(() => paneIds(page)).toHaveLength(2);
  const second = (await paneIds(page)).find((id) => id !== "main") ?? "";
  await openFile(page, "/tmp/2069/b.md", DOC_B);
  await page.evaluate(
    ([id]) => {
      (window as unknown as { __biaoyue_store__: Store }).__biaoyue_store__
        .getState()
        .focusPane(id);
    },
    [second],
  );
  await page.evaluate(() => {
    (window as unknown as { __biaoyue_store__: Store }).__biaoyue_store__
      .getState()
      .splitPane("col");
  });
  await expect.poll(() => paneIds(page)).toHaveLength(3);
  const third = (await paneIds(page)).find(
    (id) => id !== "main" && id !== second,
  );
  expect(third).toBeTruthy();
  await openFile(page, "/tmp/2069/c.md", DOC_C);
}

test("拖动分隔条：三格内容不重建、不丢末节、无长任务（#2069）", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  await boot(page);
  await buildThreePanes(page);

  // 三格各自渲染完整正文（未截断）：文本长度 > 500 且含各自末节标题。
  const prose = page.locator(".preview-prose");
  await expect(prose).toHaveCount(3);
  const lengths = await prose.evaluateAll((els) =>
    els.map((e) => e.textContent?.length ?? 0),
  );
  for (const len of lengths) expect(len).toBeGreaterThan(500);
  await expect(prose.nth(0)).toContainText("6.9 借鉴优先级总表");
  await expect(prose.nth(1)).toContainText("9. 一页纸对照表");
  await expect(prose.nth(2)).toContainText("7. 对 Clairis 的元级启示（跨域）");

  const beforeHtml = await prose.evaluateAll((els) =>
    els.map((e) => e.innerHTML),
  );
  // 结构性探针：记录三格 .preview-prose 的 DOM 节点身份。memo 生效时拖动期
  // 内容子树不重渲染，节点不被替换。
  await page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll(".preview-prose"));
    (window as unknown as Record<string, unknown>).__proseNodes2069 = nodes;
    (window as unknown as Record<string, unknown>).__longTasks2069 = [];
  });

  // 真实 pointer 事件拖动根分隔条。
  const divider = page.locator('[data-testid="pane-divider"]').first();
  const box = await divider.boundingBox();
  if (!box) throw new Error("分隔条不可测量");
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 24, cy);

  // 降级机制生效中（#2069）：拖动期根元素带 data-pane-resizing，
  // 预览块计算样式切到 content-visibility: auto。
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.dataset.paneResizing ?? ""),
    )
    .toBe("true");
  const duringDrag = await page.evaluate(() => {
    const block = document.querySelector<HTMLElement>(".preview-prose > *");
    const para = document.querySelector<HTMLElement>(".preview-prose p");
    return {
      contentVisibility: block
        ? getComputedStyle(block).contentVisibility
        : "none",
      // p 在基础样式里有 text-wrap: pretty 直接声明，逐元素降级必须真的压过它。
      paraTextWrap: para ? getComputedStyle(para).textWrap : "none",
      // WKWebView 旧版只认 -webkit-user-select；拖动期两写法都必须为 none，
      // 否则拖动分隔线时正文被 drag-select 选中（真机反馈轮 1）。
      bodyUserSelect: getComputedStyle(document.body).userSelect,
      bodyWebkitUserSelect: getComputedStyle(document.body).webkitUserSelect,
    };
  });
  expect(duringDrag.contentVisibility).toBe("auto");
  expect(duringDrag.paraTextWrap).toBe("wrap");
  expect(duringDrag.bodyUserSelect).toBe("none");
  expect(duringDrag.bodyWebkitUserSelect).toBe("none");

  for (let i = 1; i <= 12; i += 1) {
    await page.mouse.move(cx + 24 + i * 8, cy);
  }
  await page.mouse.up();

  // 松手恢复：标记清除，正文回到完整排版。
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.dataset.paneResizing ?? ""),
    )
    .toBe("");
  const afterDrag = await page.evaluate(() => {
    const block = document.querySelector<HTMLElement>(".preview-prose > *");
    const para = document.querySelector<HTMLElement>(".preview-prose p");
    return {
      contentVisibility: block
        ? getComputedStyle(block).contentVisibility
        : "none",
      paraTextWrap: para ? getComputedStyle(para).textWrap : "none",
    };
  });
  expect(afterDrag.contentVisibility).toBe("visible");
  expect(afterDrag.paraTextWrap).toBe("pretty");

  // 内容子树不因拖动被重建/丢失。
  const afterHtml = await prose.evaluateAll((els) =>
    els.map((e) => e.innerHTML),
  );
  expect(afterHtml).toEqual(beforeHtml);
  const sameNodes = await page.evaluate(() => {
    const prev = (window as unknown as Record<string, unknown>)
      .__proseNodes2069 as Element[];
    const now = Array.from(document.querySelectorAll(".preview-prose"));
    return prev.length === now.length && prev.every((n, i) => n === now[i]);
  });
  expect(sameNodes).toBe(true);

  // 窄格常驻降级（真机反馈轮 1「拖没后卡住一会」）：把右列拖到阈值以下
  // 并松手——html 标记已清，但窄格叶格保留 data-narrow，降级持续生效
  // （松手瞬间没有一次性全量重排）；拖宽过阈值后恢复完整排版。
  const narrowDivider = page.locator('[data-testid="pane-divider"]').first();
  const narrowBox = await narrowDivider.boundingBox();
  if (!narrowBox) throw new Error("分隔条不可测量（窄格段）");
  const nx = narrowBox.x + narrowBox.width / 2;
  const ny = narrowBox.y + narrowBox.height / 2;
  await page.mouse.move(nx, ny);
  await page.mouse.down();
  for (let i = 1; i <= 12; i += 1) {
    await page.mouse.move(nx + i * 36, ny);
  }
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.dataset.paneResizing ?? ""),
    )
    .toBe("");
  await expect
    .poll(() =>
      page.evaluate(
        () => document.querySelectorAll(".pane-leaf[data-narrow]").length,
      ),
    )
    .toBeGreaterThan(0);
  const narrowState = await page.evaluate(() => {
    const leaf = document.querySelector<HTMLElement>(".pane-leaf[data-narrow]");
    const block = leaf?.querySelector<HTMLElement>(".preview-prose > *");
    return {
      leafWidth: leaf ? Math.round(leaf.getBoundingClientRect().width) : -1,
      contentVisibility: block
        ? getComputedStyle(block).contentVisibility
        : "none",
    };
  });
  expect(narrowState.leafWidth).toBeLessThan(200);
  expect(narrowState.contentVisibility).toBe("auto");

  // 拖宽过阈值：data-narrow 清除，正文恢复完整排版。
  const wideBox = await narrowDivider.boundingBox();
  if (!wideBox) throw new Error("分隔条不可测量（恢复段）");
  const wx = wideBox.x + wideBox.width / 2;
  const wy = wideBox.y + wideBox.height / 2;
  await page.mouse.move(wx, wy);
  await page.mouse.down();
  for (let i = 1; i <= 10; i += 1) {
    await page.mouse.move(wx - i * 60, wy);
  }
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate(
        () => document.querySelectorAll(".pane-leaf[data-narrow]").length,
      ),
    )
    .toBe(0);
  const restoredState = await page.evaluate(() => {
    const block = document.querySelector<HTMLElement>(".preview-prose > *");
    return block ? getComputedStyle(block).contentVisibility : "none";
  });
  expect(restoredState).toBe("visible");

  // 仅统计拖动窗口内的长任务（页面加载期长任务与本修复无关）。
  const longTasks = await page.evaluate(
    () =>
      (window as unknown as Record<string, unknown>)
        .__longTasks2069 as number[],
  );
  console.log(
    `[#2069] drag-window longTasks n=${longTasks.length} max=${Math.max(...longTasks, 0).toFixed(1)}`,
  );
  const max = longTasks.reduce((m, d) => Math.max(m, d), 0);
  // 阈值 300ms 的口径：守卫抓的是降级失效导致的「病态停顿」（原缺陷在
  // WKWebView 是秒级卡死），不是任何布局超过 100ms——守卫窗口含三段拖动
  // 与段间松手的正常宽度全量重排（三篇 25-30K 字文档），负载下单次布局
  // 100-200ms 属正常成本（曾实测 175ms 造成 flaky），300ms 以下判健康。
  expect(max).toBeLessThan(300);

  expect(pageErrors).toEqual([]);
});
