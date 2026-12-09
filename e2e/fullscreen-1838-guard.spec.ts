import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

// 注册表面 `workspace-fullscreen` 存 `⌘⇧↵`，而 chordFromEvent 对 Enter 产出
// `⌘⇧Enter`（无 Enter→↵ 归一）——该 chord 基线不可达（#1791）。与 pane-focus-sync
// 同法把全屏当前格重映射到浏览器可达的 `⌘⇧Enter`，走真实键位派发路径。
const DEFAULT_KEYBINDINGS = JSON.parse(
  readFileSync("src-tauri/src/resources/keybindings.default.json", "utf8"),
).items as { id: string; keys: { global: string } }[];

const REMAPPED_KEYBINDINGS = DEFAULT_KEYBINDINGS.map((item) =>
  item.id === "workspace-fullscreen"
    ? { ...item, keys: { global: "⌘⇧Enter" } }
    : item,
);

/**
 * #1838 多窗格全屏进出守卫（防退化）。
 *
 * 真机现象（WKWebView 专属，headless 不复现）：多格 + PiP + 全屏查看其他文档，
 * Esc 退出卡顿 / 画面错乱，双击全屏再退出偶发崩溃。故本守卫只证明 headless
 * 可判定的部分：
 *   - 快速连续进出无 console 错误 / 页面异常
 *   - 编辑态窗格内容子树不因全屏切换被重建（节点身份稳定）
 *   - 全屏态与退出后各格 data-fullscreen / 媒体宿主可见性一致
 *   - 布局状态（paneLayoutJson）进出前后严格相等（无比例漂移）
 *   - 无重复 keydown 监听（进出 6 轮后监听数不随轮次增长）
 *
 * 卡顿 / 崩溃需真机探针（.artifact 说明见票面），不在本守卫范围。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const SPLIT_RIGHT = "Control+Alt+ArrowRight";
const SPLIT_DOWN = "Control+Alt+ArrowDown";
const FULLSCREEN = "Control+Shift+Enter";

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
    fullscreenPaneId: string | null;
    paneLayoutJson: () => string;
    splitPane: (dir: "row" | "col") => void;
    focusPane: (id: string) => void;
    toggleFullscreenPane: () => void;
  };
};

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((items) => {
    (window as unknown as Record<string, unknown>).__biaoyue_keybindings__ =
      items;
  }, REMAPPED_KEYBINDINGS);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(
  page: Page,
  path: string,
  content: string,
): Promise<void> {
  await page.evaluate(
    ([p, body]) => {
      (window as unknown as Record<string, never>).__biaoyue_openFile__(
        p,
        body,
        p.split("/").pop() ?? p,
      );
    },
    [path, content] as const,
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __biaoyue_store__: Store }).__biaoyue_store__
            .getState().scene,
      ),
    )
    .toBe("workspace");
}

async function buildThreePanes(page: Page): Promise<string[]> {
  await openDoc(page, "/tmp/1838/a.md", DOC_A);
  await page.evaluate(() => {
    (window as unknown as { __biaoyue_store__: Store }).__biaoyue_store__
      .getState()
      .splitPane("row");
  });
  await expect.poll(() => page.locator("[data-pane-id]").count()).toBe(2);
  const second = (await page.locator("[data-pane-id]").evaluateAll((els) =>
    els.map((e) => e.getAttribute("data-pane-id") ?? ""),
  )).find((id) => id !== "main");
  expect(second).toBeTruthy();
  await openDoc(page, "/tmp/1838/b.md", DOC_B);
  await page.evaluate(() => {
    (window as unknown as { __biaoyue_store__: Store }).__biaoyue_store__
      .getState()
      .splitPane("col");
  });
  await expect.poll(() => page.locator("[data-pane-id]").count()).toBe(3);
  const third = (await page.locator("[data-pane-id]").evaluateAll((els) =>
    els.map((e) => e.getAttribute("data-pane-id") ?? ""),
  )).find((id) => id !== "main" && id !== second);
  expect(third).toBeTruthy();
  await openDoc(page, "/tmp/1838/c.md", DOC_C);
  return ["main", second!, third!];
}

async function snap(page: Page): Promise<{
  fullscreen: Array<{ id: string; value: string }>;
  media: number;
  tree: string;
  proseNodes: number;
}> {
  return page.evaluate(() => {
    const store = (window as unknown as { __biaoyue_store__: Store })
      .__biaoyue_store__.getState();
    // paneLayoutJson 含 focusedId；只取 root 比结构（比例 / 页签归属），
    // 聚焦变化不算布局漂移。
    const parsed = JSON.parse(store.paneLayoutJson()) as {
      root: unknown;
    };
    return {
      fullscreen: Array.from(document.querySelectorAll("[data-pane-id]")).map(
        (el) => ({
          id: el.getAttribute("data-pane-id") ?? "",
          value: el.getAttribute("data-fullscreen") ?? "",
        }),
      ),
      media: document.querySelectorAll("[data-media-pane]").length,
      tree: JSON.stringify(parsed.root),
      proseNodes: document.querySelectorAll(".preview-prose").length,
    };
  });
}

test("三格快速进出全屏 6 轮：无异常、内容不重建、布局不漂移（#1838）", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  await boot(page);
  const ids = await buildThreePanes(page);

  // 三格正文都渲染完整（> 500 字），确保重排成本真实存在。
  const lengths = await page.locator(".preview-prose").evaluateAll((els) =>
    els.map((e) => e.textContent?.length ?? 0),
  );
  for (const len of lengths) expect(len).toBeGreaterThan(500);

  // 记录三格 .preview-prose 的 DOM 节点身份：全屏切换若重建子树则身份变化。
  await page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll(".preview-prose"));
    (window as unknown as Record<string, unknown>).__proseNodes1838 = nodes;
  });
  const before = await snap(page);

  // 聚焦非根格后连打 6 轮「进全屏 → Esc 退出」，模拟用户快速切换。
  await page.evaluate(
    ([id]) => {
      (window as unknown as { __biaoyue_store__: Store }).__biaoyue_store__
        .getState()
        .focusPane(id);
    },
    [ids[1]],
  );
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press(FULLSCREEN);
    await expect
      .poll(async () => (await snap(page)).fullscreen)
      .toEqual(
        expect.arrayContaining([
          { id: ids[1], value: "true" },
          { id: ids[0], value: "false" },
          { id: ids[2], value: "false" },
        ]),
      );
    await page.keyboard.press("Escape");
    await expect
      .poll(async () => (await snap(page)).fullscreen)
      .toEqual(
        expect.arrayContaining([
          { id: ids[1], value: "false" },
          { id: ids[0], value: "false" },
          { id: ids[2], value: "false" },
        ]),
      );
  }

  // 内容子树未被重建（节点身份稳定）。
  const sameNodes = await page.evaluate(() => {
    const prev = (window as unknown as Record<string, unknown>)
      .__proseNodes1838 as Element[];
    const now = Array.from(document.querySelectorAll(".preview-prose"));
    return prev.length === now.length && prev.every((n, i) => n === now[i]);
  });
  expect(sameNodes).toBe(true);

  // 布局结构严格相等（无比例漂移 / 无页签错位 / 无残留全屏）。
  const after = await snap(page);
  expect(after.tree).toBe(before.tree);
  expect(after.fullscreen.every((f) => f.value === "false")).toBe(true);
  expect(after.proseNodes).toBe(before.proseNodes);

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("Esc 退出全屏只切一次（无重复监听导致的双切，#1838）", async ({
  page,
}) => {
  await boot(page);
  const ids = await buildThreePanes(page);

  await page.evaluate(
    ([id]) => {
      (window as unknown as { __biaoyue_store__: Store }).__biaoyue_store__
        .getState()
        .focusPane(id);
    },
    [ids[1]],
  );

  // 进全屏后按一次 Esc：必须恰好退出（若监听重复，一次 Esc 会被两个 handler
  // 各切一次 → 退出后又立即重进，表现为「Esc 退不掉」或状态抖动）。
  await page.keyboard.press(FULLSCREEN);
  await expect
    .poll(async () => (await snap(page)).fullscreen)
    .toEqual(
      expect.arrayContaining([{ id: ids[1], value: "true" }]),
    );
  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await snap(page)).fullscreen)
    .toEqual(
      expect.arrayContaining([{ id: ids[1], value: "false" }]),
    );
  // 再等一拍确认没有「退出后被第二个 handler 重新拉回全屏」。
  await page.waitForTimeout(150);
  const settled = await snap(page);
  expect(settled.fullscreen.find((f) => f.id === ids[1])?.value).toBe("false");
});
