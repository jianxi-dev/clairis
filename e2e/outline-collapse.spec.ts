import { test, expect, type Page } from "@playwright/test";

/**
 * editor-surface-batch28 / A.1：大纲层级折叠。
 *
 * 规格（tasks.md A.1 + design.md D1）：
 * - hover 有子级的标题层级徽标 → 折叠箭头（chevron），无子级不显示箭头；
 * - 点击折叠/展开该标题的子级子树（level 更深且其后连续）；
 * - 折叠态会话内有效、不持久（重开全展开），仅过滤 shownHeadings，不改文档；
 * - 折叠隐藏的子级不参与 currentIndex 跟随（定位到最近可见祖先）。
 */

const APP_URL = "/";

const DOC = [
  "# 第一章",
  "",
  "开场。",
  "",
  "## 第一节",
  "",
  "第一节正文。",
  "",
  "### 小节 A",
  "",
  "小节 A 正文。",
  "",
  "### 小节 B",
  "",
  "小节 B 正文。",
  "",
  "## 第二节",
  "",
  ...Array.from({ length: 120 }, (_, i) => `第二节段落 ${i + 1}。`).flatMap(
    (line) => [line, ""],
  ),
  "# 第二章",
  "",
  ...Array.from({ length: 40 }, (_, i) => `第二章段落 ${i + 1}。`).flatMap(
    (line) => [line, ""],
  ),
].join("\n");

async function boot(page: Page, doc: string = DOC): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((body) => {
    (window as unknown as Record<string, any>).__biaoyue_openFile__(
      "/tmp/outline-collapse.md",
      body,
      "outline-collapse.md",
    );
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("edit");
  }, doc);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(400);
}

async function openPanel(page: Page) {
  await page.locator('[data-testid="outline-btn"]').click();
  const menu = page.locator('[data-testid="outline-menu"]');
  await expect(menu).toBeVisible();
  return menu;
}

/** 点击某项的层级徽标（折叠触发点；按钮 pointer capture 会把点击重定向到条目）。 */
async function clickBadge(
  page: Page,
  menu: import("@playwright/test").Locator,
  index: number,
) {
  const item = menu.locator(`[data-testid="outline-item-${index}"]`);
  await item.hover();
  const badge = menu.locator(
    `[data-testid="outline-item-${index}"] .biaoyue-outline-level`,
  );
  const box = await badge.boundingBox();
  if (!box) throw new Error("层级徽标无边界");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

function readContent(page: Page): Promise<string> {
  return page.evaluate(() => {
    const s = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { content: string }>;
            activeTabId: string;
          };
        };
      }
    ).__biaoyue_store__.getState();
    return s.tabs[s.activeTabId]?.content ?? "";
  });
}

test.describe("大纲层级折叠（A.1）", () => {
  test("hover 有子级的徽标变箭头，无子级不显示箭头", async ({ page }) => {
    await boot(page);
    const menu = await openPanel(page);
    const items = menu.locator('[data-testid^="outline-item-"]');
    await expect(items).toHaveCount(6);

    const level = (i: number) =>
      menu.locator(`[data-testid="outline-item-${i}"] .biaoyue-outline-level`);

    // 无 hover：不显示任何箭头。
    await expect(menu.locator(".biaoyue-outline-chevron")).toHaveCount(0);

    // 有子级（第一章，下标 0）：hover 后出现箭头。
    await items.nth(0).hover();
    await expect(level(0)).toHaveAttribute("data-collapsible", "true");
    await expect(menu.locator(".biaoyue-outline-chevron")).toHaveCount(1);

    // 无子级（小节 A，下标 2）：hover 后仍无箭头。
    await items.nth(2).hover();
    await expect(level(2)).toHaveAttribute("data-collapsible", "false");
    await expect(menu.locator(".biaoyue-outline-chevron")).toHaveCount(0);
  });

  test("点击折叠隐藏子级，再点恢复；正文不变", async ({ page }) => {
    await boot(page);
    const menu = await openPanel(page);
    const items = menu.locator('[data-testid^="outline-item-"]');
    await expect(items).toHaveCount(6);

    const before = await readContent(page);

    // 点击第一章的徽标 → 折叠其子级（第一节、小节 A、小节 B、第二节）。
    await clickBadge(page, menu, 0);
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toHaveText(/第一章/);
    await expect(items.nth(1)).toHaveText(/第二章/);
    await expect(
      menu.locator('[data-testid="outline-item-0"]'),
    ).toHaveAttribute("data-collapsed", "true");

    // 再点恢复。
    await clickBadge(page, menu, 0);
    await expect(items).toHaveCount(6);

    // 折叠/展开全程不改文档。
    expect(await readContent(page)).toBe(before);
  });

  test("折叠态重开面板全展开（不持久）", async ({ page }) => {
    await boot(page);
    const menu = await openPanel(page);
    const items = menu.locator('[data-testid^="outline-item-"]');

    await clickBadge(page, menu, 0);
    await expect(items).toHaveCount(2);

    // 关闭面板（Esc）再打开：折叠态清空，全展开。
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await page.locator('[data-testid="outline-btn"]').click();
    await expect(menu).toBeVisible();
    await expect(items).toHaveCount(6);
  });

  test("折叠隐藏子级时跟随定位到最近可见祖先", async ({ page }) => {
    await boot(page);
    const menu = await openPanel(page);
    const items = menu.locator('[data-testid^="outline-item-"]');

    // 折叠第一章（隐藏 1-4），滚正文到「第二章」（可见下标 1）。
    await clickBadge(page, menu, 0);
    await expect(items).toHaveCount(2);

    await page.evaluate(() => {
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
      const ln = view.state.doc.line(259);
      view.scrollDOM.scrollTop = view.lineBlockAt(ln.from).top;
    });

    // 高亮落在可见的「第二章」（可见下标 1），而非被隐藏的项。
    await expect(items.nth(1)).toHaveAttribute("data-current", "true");
    await expect(items.nth(0)).toHaveAttribute("data-current", "false");
  });
});
