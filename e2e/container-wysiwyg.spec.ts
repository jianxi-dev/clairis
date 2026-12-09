import { test, expect, type Page } from "@playwright/test";

/**
 * 分栏内嵌套 CM6 编辑（container-wysiwyg-editing）真实浏览器探针。
 *
 * 背景：分栏（`::: {.col-N}`）是 block widget，点击栏正文会在栏内挂一个嵌套
 * CodeMirror 6 编辑器（根元素带 `cm-column-editor` 且含 `.cm-editor`），取代旧
 * 的 `<textarea>`。本文件只验证用户可见/可测的结果：焦点、任务续行、提交写回。
 *
 * 只断言 DOM 元素、焦点、源码文本，不写实现细节。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
});

/** 打开一个 markdown 页签、切到编辑模式，光标停在文末正文（分栏块非活跃）。 */
async function openColumnsDoc(page: Page, path: string, content: string) {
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

test("点击栏正文打开嵌套编辑器：出现 CM6、不再有 textarea、焦点在栏内", async ({
  page,
}) => {
  const source = "::: {.col-2}\n\n左\n\n右\n\n:::";
  await openColumnsDoc(page, "/tmp/container-wysiwyg-open.md", source);

  const body = page.locator('.cm-column[data-col="0"] .cm-column-body');
  await expect(body).toBeVisible();
  await body.click();

  // 嵌套 CM6 出现（根元素带 cm-column-editor 且含 .cm-editor）
  const nested = page.locator(
    '.cm-column[data-col="0"] .cm-column-editor',
  );
  await expect(nested).toBeVisible();
  await expect(nested.locator(".cm-editor")).toHaveCount(1);

  // 旧 textarea 语义不再存在
  await expect(
    page.locator('.cm-column[data-col="0"] textarea.cm-column-editor'),
  ).toHaveCount(0);

  // 焦点在栏内 contenteditable
  expect(
    await focusInside(
      page,
      '.cm-column[data-col="0"] .cm-column-editor .cm-content',
    ),
  ).toBe(true);
});

test("任务续行：- [ ] 甲 回车后续出 - [ ] 乙，失焦提交写回源码", async ({
  page,
}) => {
  const source = "::: {.col-2}\n\n左\n\n右\n\n:::";
  await openColumnsDoc(page, "/tmp/container-wysiwyg-task.md", source);

  const body = page.locator('.cm-column[data-col="0"] .cm-column-body');
  await body.click();
  const nested = page.locator(
    '.cm-column[data-col="0"] .cm-column-editor .cm-content',
  );
  await expect(nested).toBeVisible();
  await nested.click();

  // 清掉初值「左」，从零输入任务行。macOS 上 CM6 的 Mod 是 Meta，全选用 Cmd+A。
  await page.keyboard.press("Meta+A");
  await page.keyboard.type("- [ ] 甲");
  await page.keyboard.press("Enter");
  await page.keyboard.type("乙");

  // 点第 1 栏让它失焦提交
  const body1 = page.locator('.cm-column[data-col="1"] .cm-column-body');
  await body1.click();

  // 失焦提交发生在下一帧（rAF），等源码落定再读。
  await expect
    .poll(async () => (await getSource(page)).includes("- [ ] 甲"))
    .toBe(true);
  const committed = await getSource(page);
  expect(committed).toContain("- [ ] 甲");
  expect(committed).toContain("- [ ] 乙");
});

test("普通文字提交写回：新增内容进源码，其余字节不变", async ({ page }) => {
  const source = "::: {.col-2}\n\n左\n\n右\n\n:::";
  await openColumnsDoc(page, "/tmp/container-wysiwyg-commit.md", source);

  const body = page.locator('.cm-column[data-col="0"] .cm-column-body');
  await body.click();
  const nested = page.locator(
    '.cm-column[data-col="0"] .cm-column-editor .cm-content',
  );
  await expect(nested).toBeVisible();
  await nested.click();

  // 光标在文末（打开时放在文末），追加文字
  await page.keyboard.type("新增内容");

  // 点第 1 栏失焦提交
  const body1 = page.locator('.cm-column[data-col="1"] .cm-column-body');
  await body1.click();

  // 失焦提交发生在下一帧（rAF），等源码落定再读。
  await expect
    .poll(async () => (await getSource(page)).includes("新增内容"))
    .toBe(true);
  const committed = await getSource(page);
  expect(committed).toContain("新增内容");
  // 其余字节不变：围栏标记与「右」仍在
  expect(committed).toContain("::: {.col-2}");
  expect(committed).toContain("右");
});
