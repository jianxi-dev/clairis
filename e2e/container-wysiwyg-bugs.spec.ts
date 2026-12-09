import { test, expect, type Page } from "@playwright/test";

/**
 * 用户实测 4 bug 中 3 项的真实浏览器回归（bug1 / bug3 / bug4）。
 *
 * bug1：高亮块显示态正文里的引用 / 表格退化成源码（`>` / `| |`）。
 * bug3：嵌套编辑器里经斜杠菜单插入图片不弹窗（选择器没注册到嵌套视图）。
 * bug4：嵌套编辑器里表格点单元格不开输入层，反而显示源码。
 *
 * bug2（英文任务回车清行）在此文件外单独排查，无稳定复现则不写断言。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
});

async function openDoc(page: Page, path: string, content: string) {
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

async function getSource(page: Page): Promise<string> {
  return page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
}

test("bug1：高亮块显示态的引用是引用块、表格是 table，不露源码标记", async ({
  page,
}) => {
  const source = [
    "> [!NOTE] 标题",
    "> 正文一行",
    "> > 引用一行",
    "> ",
    "> | 列一 | 列二 |",
    "> | --- | --- |",
    "> | 甲 | 乙 |",
    "",
    "普通段落",
  ].join("\n");
  await openDoc(page, "/tmp/bug1-callout-blocks.md", source);

  const content = page.locator(".cm-callout-content").first();
  await expect(content).toBeVisible();

  // 引用：渲染成引用块元素，`>` 前缀不进文本。
  const quote = content.locator(".cm-quote").first();
  await expect(quote).toBeVisible();
  await expect(quote).toHaveText("引用一行");

  // 表格：渲染成真正的 table，管道符不进文本。
  const table = content.locator("table").first();
  await expect(table).toBeVisible();
  await expect(content).not.toContainText("| --- |");
  await expect(content).not.toContainText("| 列一 |");
});

test("bug3：嵌套编辑器里斜杠菜单的图片命令走媒体选择（有选择器注册）", async ({
  page,
}) => {
  const source = "::: {.col-2}\n\n左\n\n右\n\n:::";
  await openDoc(page, "/tmp/bug3-nested-media.md", source);
  // 原生对话框桩：Playwright 驱动不了系统对话框，注入期望返回的路径。
  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__tauri_dialog_stub__ =
      "/Users/test/pic-1.png";
  });

  const body = page.locator('.cm-column[data-col="0"] .cm-column-body');
  await body.click();
  const nestedEditor = page.locator('[data-testid="cm-column-editor"]');
  const nested = nestedEditor.locator(".cm-content");
  await expect(nested).toBeVisible();
  await nested.click();

  await page.keyboard.press("Meta+A");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/图片");
  const menu = page.locator(".mdb-slash-menu");
  await expect(menu).toBeVisible({ timeout: 3000 });
  await page.keyboard.press("Enter");

  // 选择器已注册到嵌套视图：命令真的执行并插入 `![]()` 引用（不是静默无操作）。
  // 失焦提交把它写回主文档，再读源码——嵌套视图自己的 DOM 会把 `![]()` 渲染成
  // 图片 widget，文本断言读不到。
  await page.locator('[data-testid="pane-header"]').click();
  await expect
    .poll(async () => (await getSource(page)).includes("!["), {
      timeout: 5000,
    })
    .toBe(true);
});

test("bug4：嵌套编辑器里表格点单元格出现单元格输入层，不显示源码", async ({
  page,
}) => {
  const source = [
    "::: {.col-2}",
    "",
    "| 表头一 | 表头二 |",
    "| --- | --- |",
    "| 甲 | 乙 |",
    "",
    "右栏",
    "",
    ":::",
  ].join("\n");
  await openDoc(page, "/tmp/bug4-nested-table.md", source);

  const body = page.locator('.cm-column[data-col="0"] .cm-column-body');
  await body.click();
  const nestedEditor = page.locator('[data-testid="cm-column-editor"]');
  await expect(nestedEditor).toBeVisible();

  // 表格在嵌套视图里渲染成真实网格。
  const cell = nestedEditor.locator('td[data-row="0"][data-col="0"]');
  await expect(cell).toBeVisible();
  await cell.click();

  // 点单元格开输入层（而不是把光标落进源码）。
  const input = nestedEditor.locator(".cm-table-cell-input");
  await expect(input).toBeVisible({ timeout: 3000 });
  await expect(input).toHaveText("甲");
});

test("bug4-callout：高亮块嵌套编辑器里点表格单元格，编辑器保持打开且能输入", async ({
  page,
}) => {
  const source = [
    "> [!NOTE] t",
    "> 前言",
    ">",
    "> | a | b |",
    "> | --- | --- |",
    "> | 1 | 2 |",
  ].join("\n");
  await openDoc(page, "/tmp/bug4-callout-table.md", source);

  const content = page.locator(".cm-callout-content").first();
  await expect(content).toBeVisible();
  await content.click();
  const nestedEditor = page.locator('[data-testid="cm-callout-editor"]');
  await expect(nestedEditor).toBeVisible();

  // 点单元格：输入层出现，且容器失焦提交没有把嵌套编辑器拆掉。
  const cell = nestedEditor.locator('td[data-row="0"][data-col="0"]');
  await expect(cell).toBeVisible();
  await cell.click();

  const input = nestedEditor.locator(".cm-table-cell-input");
  await expect(input).toBeVisible({ timeout: 3000 });
  await expect(input).toHaveText("1");
  await expect(nestedEditor).toBeVisible();

  // 输入层可编辑：输入真的落到输入层（焦点已在输入层，直接追加）。
  await page.keyboard.type("甲");
  await expect(input).toHaveText("1甲");

  // 编辑器仍在（容器没被误提交拆掉）。
  await expect(nestedEditor).toBeVisible();
});
