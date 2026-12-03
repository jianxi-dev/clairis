import { test, expect, type Page } from "@playwright/test";

/**
 * #1990（editor-surface-batch26 / 1.2）：大纲列表跟随当前标题。
 *
 * 规格：`列表跟随当前标题` —— 正文滚动、当前标题变化时，大纲列表 SHALL 自动
 * 滚动到高亮项（`scrollIntoView`，`block: "nearest"`），SHALL NOT 只高亮而不滚动列表。
 *
 * 红态（改动前）：列表不做 scrollIntoView，滚正文后高亮项虽 data-current=true
 * 但仍在 `.biaoyue-outline-list` 可视区之外。
 *
 * 断言走真实滚动事件与 getBoundingClientRect（QG-4），滚动根为 `.biaoyue-outline-list`。
 */

const APP_URL = "/";

/** 20 个标题：列表内容溢出（scrollHeight > clientHeight），高亮项可落在可视区外。 */
const DOC = Array.from({ length: 20 }, (_, i) => [
  `## 第${i + 1}章`,
  "",
  ...Array.from({ length: 12 }, (_, k) => `第${i + 1}章段落 ${k + 1}。`).flatMap(
    (line) => [line, ""],
  ),
]).flat().join("\n");

async function boot(page: Page, doc: string = DOC): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(
    (body) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t: string) => void;
        }
      ).__biaoyue_openFile__("/tmp/outline-follow.md", body, "outline-follow.md");
      (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => { setEditorMode: (m: string) => void };
          };
        }
      ).__biaoyue_store__.getState().setEditorMode("edit");
    },
    doc,
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(400);
}

/** 打开面板（点击图钉，稳定展开）。 */
async function openPanel(page: Page) {
  await page.locator('[data-testid="outline-btn"]').click();
  const menu = page.locator('[data-testid="outline-menu"]');
  await expect(menu).toBeVisible();
  return menu;
}

/** 条目矩形是否完全落在列表可视区内（1px 容差）。 */
function fullyVisible(
  item: { top: number; bottom: number },
  list: { top: number; bottom: number },
): boolean {
  const eps = 1;
  return item.top >= list.top - eps && item.bottom <= list.bottom + eps;
}

/** 读条目与列表的可见矩形。 */
function readRects(
  page: Page,
  index: number,
): Promise<{
  item: { top: number; bottom: number };
  list: { top: number; bottom: number };
}> {
  return page.evaluate((i) => {
    const list = document.querySelector(
      ".biaoyue-outline-list",
    ) as HTMLElement | null;
    const item = document.querySelector(
      `[data-testid="outline-item-${i}"]`,
    ) as HTMLElement | null;
    if (!list || !item) throw new Error("大纲列表或条目不存在");
    const lr = list.getBoundingClientRect();
    const ir = item.getBoundingClientRect();
    return {
      item: { top: ir.top, bottom: ir.bottom },
      list: { top: lr.top, bottom: lr.bottom },
    };
  }, index);
}

/** 读高亮项索引。 */
function readCurrent(page: Page): Promise<number> {
  return page.evaluate(() => {
    const items = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid^="outline-item-"]'),
    );
    return items.findIndex((el) => el.getAttribute("data-current") === "true");
  });
}

/** 滚正文到指定文档行（把该行置于视口顶部）。 */
async function scrollBodyToLine(page: Page, line: number): Promise<void> {
  await page.evaluate((n) => {
    const view = (
      window as unknown as {
        __biaoyue_editor_ref__?: {
          getActiveEditorView?: () => {
            state: { doc: { line: (n: number) => { from: number } } };
            scrollDOM: HTMLElement;
            lineBlockAt: (pos: number) => { top: number };
          };
        };
      }
    ).__biaoyue_editor_ref__?.getActiveEditorView();
    if (!view) throw new Error("取不到 CM6 视图");
    const ln = view.state.doc.line(n);
    view.scrollDOM.scrollTop = view.lineBlockAt(ln.from).top;
  }, line);
}

/** 断言高亮项落在列表可视区内。 */
async function expectCurrentInside(page: Page, index: number) {
  await expect
    .poll(
      async () => {
        const r = await readRects(page, index);
        return fullyVisible(r.item, r.list);
      },
      { timeout: 3000 },
    )
    .toBe(true);
}

test.describe("大纲列表跟随当前标题（#1990）", () => {
  test("滚正文使当前项从第 1 项变第 5 项：第 5 项高亮且进入列表可视区", async ({
    page,
  }) => {
    await boot(page);
    const menu = await openPanel(page);

    const items = menu.locator('[data-testid^="outline-item-"]');
    await expect(items).toHaveCount(20);
    await expect(items.nth(0)).toHaveAttribute("data-current", "true");

    // 列表内容溢出（可滚动），第 16 项初始在可视区外（红态前提）。
    const list = menu.locator(".biaoyue-outline-list");
    const metrics = await list.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);
    const before = await readRects(page, 15);
    expect(fullyVisible(before.item, before.list)).toBe(false);

    // 滚正文到「第 16 章」（第 16 个标题，索引 15）：行号 = 1 + (15 × 26) = 391。
    await scrollBodyToLine(page, 391);
    await expect(items.nth(15)).toHaveAttribute("data-current", "true");
    await expect(items.nth(0)).toHaveAttribute("data-current", "false");

    // 列表自动跟随：第 16 项进入列表可视区。
    await expectCurrentInside(page, 15);
  });

  test("滚回顶部：高亮回第 1 项且列表回到顶部，无残留错位", async ({
    page,
  }) => {
    await boot(page);
    const menu = await openPanel(page);

    const items = menu.locator('[data-testid^="outline-item-"]');
    await scrollBodyToLine(page, 391);
    await expect(items.nth(15)).toHaveAttribute("data-current", "true");
    await expectCurrentInside(page, 15);

    // 滚回顶部。
    await page.evaluate(() => {
      (document.querySelector(".cm-scroller") as HTMLElement).scrollTop = 0;
    });
    await expect(items.nth(0)).toHaveAttribute("data-current", "true");
    await expectCurrentInside(page, 0);
  });

  test("高亮项已完全可见时不额外滚动（不抢用户滚表）", async ({ page }) => {
    await boot(page);
    const menu = await openPanel(page);

    const items = menu.locator('[data-testid^="outline-item-"]');
    await expect(items).toHaveCount(20);

    const list = menu.locator(".biaoyue-outline-list");
    // 用户手动把列表滚到中部。
    await list.evaluate((el) => {
      el.scrollTop = el.scrollHeight / 2;
    });
    const before = await list.evaluate((el) => el.scrollTop);
    expect(before).toBeGreaterThan(0);

    // 高亮仍在第 1 项（正文未动），列表位置不应被改写。
    expect(await readCurrent(page)).toBe(0);
    await page.waitForTimeout(300);
    const after = await list.evaluate((el) => el.scrollTop);
    expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
  });

  test("点击大纲项跳转正文后列表跟随（高亮项可见）", async ({ page }) => {
    await boot(page);
    const menu = await openPanel(page);

    const items = menu.locator('[data-testid^="outline-item-"]');
    await expect(items).toHaveCount(20);

    // 点第 7 项：activeIndex 置 6，高亮切到第 7 项，列表应跟随到它可见。
    await items.nth(6).click();
    await expect(items.nth(6)).toHaveAttribute("data-current", "true");
    await expectCurrentInside(page, 6);
  });
});
