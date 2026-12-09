import { test, expect, type Page } from "@playwright/test";

/**
 * 高亮/标注 callout 内嵌套 CM6 编辑（container-wysiwyg-editing）真实浏览器探针。
 *
 * 背景：callout 正文现在是嵌套 CM6：card 内追加 `div.cm-callout-editor`
 * （wrapper，data-testid=cm-callout-editor）> `.cm-editor` > `.cm-scroller` >
 * `.cm-content`（不再是 `<textarea>`）。标题仍是 `<input>`。
 *
 * 本文件只验证用户可见/可测的结果：嵌套编辑器出现、旧 textarea 消失、焦点落点、
 * 任务续行、失焦提交写回源码。不写实现细节。
 *
 * 骨架沿用已绿的 `e2e/container-wysiwyg.spec.ts`（分栏版）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
});

/** 打开一个 markdown 页签、切到编辑模式，光标停在文末正文（callout 块非活跃）。 */
async function openCalloutDoc(page: Page, path: string, content: string) {
  await page.evaluate(
    ({ p, c }) => {
      (window as unknown as Record<string, any>).__biaoyue_openFile__(
        p,
        c,
        p.split("/").pop(),
      );
    },
    { p: path, c: content },
  );
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  if ((await modeBtn.getAttribute("data-mode")) !== "edit")
    await modeBtn.click();
  const editor = page.locator(".cm-content");
  await editor.waitFor({ state: "visible", timeout: 10000 });
  await editor.click();
  await page.keyboard.press("Control+End");
  return editor;
}

/** 读当前页签源码（逐字节断言用）。 */
async function getSource(page: Page): Promise<string> {
  return page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
}

/** 焦点是否落在指定选择器内的 contenteditable（CM6 的 `.cm-content`）。 */
async function focusInside(page: Page, selector: string): Promise<boolean> {
  return page.evaluate((sel) => {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement)) return false;
    const root = el.closest(sel);
    return root !== null && el.isContentEditable;
  }, selector);
}

const SOURCE = "> [!NOTE] 标题\n> 正文\n\n普通段落";

test("点击 callout 正文打开嵌套编辑器：出现 CM6、不再有 textarea、焦点在正文内", async ({
  page,
}) => {
  await openCalloutDoc(page, "/tmp/callout-wysiwyg-open.md", SOURCE);

  const content = page.locator(".cm-callout-content").first();
  await expect(content).toBeVisible();
  await content.click();

  // 嵌套 CM6 出现：wrapper 带 cm-callout-editor 且内含 .cm-editor
  const nested = page.locator('[data-testid="cm-callout-editor"]').first();
  await expect(nested).toBeVisible();
  await expect(nested.locator(".cm-editor")).toHaveCount(1);
  await expect(nested.locator(".cm-content")).toHaveCount(1);

  // 旧 textarea 语义不再存在
  await expect(
    page.locator("textarea.cm-callout-editor"),
  ).toHaveCount(0);

  // 焦点落在嵌套视图的 contenteditable 内
  expect(
    await focusInside(
      page,
      '[data-testid="cm-callout-editor"] .cm-content',
    ),
  ).toBe(true);
});

test("任务续行：- [ ] 甲 回车后续出 - [ ] 乙，失焦提交写回源码", async ({
  page,
}) => {
  await openCalloutDoc(page, "/tmp/callout-wysiwyg-task.md", SOURCE);

  const content = page.locator(".cm-callout-content").first();
  await content.click();
  const nested = page.locator(
    '[data-testid="cm-callout-editor"] .cm-content',
  );
  await expect(nested).toBeVisible();
  await nested.click();

  // 清掉初值「正文」，从零输入任务行。macOS 上 CM6 的 Mod 是 Meta，全选用 Cmd+A。
  await page.keyboard.press("Meta+A");
  await page.keyboard.type("- [ ] 甲");
  await page.keyboard.press("Enter");
  await page.keyboard.type("乙");

  // 点页头（卡片外、非 contenteditable 的稳定区域），让嵌套编辑器失焦提交
  await page.locator('[data-testid="pane-header"]').click();

  // 失焦提交写回源码：callout 正文按 `> ` 前缀，源码应含 `- [ ] 甲` / `- [ ] 乙`
  await expect
    .poll(async () => (await getSource(page)).includes("- [ ] 甲"))
    .toBe(true);
  const committed = await getSource(page);
  expect(committed).toContain("- [ ] 甲");
  expect(committed).toContain("- [ ] 乙");
});

test("普通文字提交写回：新增内容进源码，标题与其它字节不变", async ({
  page,
}) => {
  await openCalloutDoc(page, "/tmp/callout-wysiwyg-commit.md", SOURCE);

  const content = page.locator(".cm-callout-content").first();
  await content.click();
  const nested = page.locator(
    '[data-testid="cm-callout-editor"] .cm-content',
  );
  await expect(nested).toBeVisible();
  await nested.click();

  // 打开时嵌套视图光标在文末，直接追加文字
  await page.keyboard.type("新增内容");

  await page.locator('[data-testid="pane-header"]').click();

  await expect
    .poll(async () => (await getSource(page)).includes("新增内容"))
    .toBe(true);
  const committed = await getSource(page);
  expect(committed).toContain("新增内容");
  // 标题与其它字节不变
  expect(committed).toContain("> [!NOTE] 标题");
  expect(committed).toContain("普通段落");
});
