import { test, expect, type Page } from "@playwright/test";
import { makePngDataUrl } from "./helpers/png";

const PNG = makePngDataUrl(64, 64, [90, 140, 200]);

/** 打开带图片的 callout 文档，等待图片 widget 就绪。 */
async function openCalloutImageDoc(page: Page, path: string) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((src: string) => {
    const win = window as unknown as Record<string, any>;
    win.__convertedMediaPaths__ = [];
    win.__TAURI_INTERNALS__.convertFileSrc = (p: string) => {
      win.__convertedMediaPaths__.push(p);
      return src;
    };
  }, PNG);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(
    ({ p, doc }: { p: string; doc: string }) => {
      (window as unknown as Record<string, any>).__biaoyue_openFile__(
        p,
        doc,
        p.split("/").pop(),
      );
    },
    { p: path, doc: `> [!NOTE] t\n> ![示例](${PNG})\n` },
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

/**
 * 嵌套编辑器失焦守卫回归：只有焦点落到容器外的真实元素才提交。
 *
 * 覆盖用户实测的两条坍塌路径：
 * - callout 表格第二行 body 单元格（row 1）：提交重渲染嵌套文档 → 焦点瞬掉到
 *   body → 旧守卫误判「离开」拆掉编辑器。
 * - 图片工具条 / 裁剪 / 描述浮层在容器外：旧守卫同样误判。
 *
 * 同时守住反面：点主编辑器正文（容器外真实元素）仍要提交并写回源码。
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

test("callout 表格第二行 body 单元格：编辑器不坍塌、输入层出现", async ({
  page,
}) => {
  const source = [
    "> [!NOTE] t",
    "> 前言",
    ">",
    "> | a | b |",
    "> | --- | --- |",
    "> | 1 | 2 |",
    "> | 3 | 4 |",
  ].join("\n");
  await openDoc(page, "/tmp/blur-guard-callout-row1.md", source);

  const content = page.locator(".cm-callout-content").first();
  await expect(content).toBeVisible();
  await content.click();
  const nestedEditor = page.locator('[data-testid="cm-callout-editor"]');
  await expect(nestedEditor).toBeVisible();

  // 表头单元格（th[data-row="-1"]）先点：输入层出现。
  const headCell = nestedEditor.locator('th[data-row="-1"][data-col="0"]');
  await expect(headCell).toBeVisible();
  await headCell.click();
  await expect(nestedEditor.locator(".cm-table-cell-input")).toBeVisible({
    timeout: 3000,
  });

  // 第一行 body 单元格（td[data-row="0"]）：输入层切过去。
  const firstRow = nestedEditor.locator('td[data-row="0"][data-col="0"]');
  await expect(firstRow).toBeVisible();
  await firstRow.click();
  await expect(nestedEditor.locator(".cm-table-cell-input")).toBeVisible({
    timeout: 3000,
  });

  // 第二行 body 单元格（td[data-row="1"]）：旧守卫在这里坍塌。
  const bodyCell = nestedEditor.locator('td[data-row="1"][data-col="0"]');
  await expect(bodyCell).toBeVisible();
  await bodyCell.click();

  // 编辑器仍在，输入层切到第二行并带其文本。
  await expect(nestedEditor).toBeVisible();
  const input = nestedEditor.locator(".cm-table-cell-input");
  await expect(input).toBeVisible({ timeout: 3000 });
  await expect(input).toHaveText("3");
});

test("callout 图片工具条（对齐按钮）：编辑器不坍塌", async ({ page }) => {
  await openCalloutImageDoc(page, "/tmp/blur-guard-callout-img.md");

  const content = page.locator(".cm-callout-content").first();
  await expect(content).toBeVisible();
  await content.click();
  const nestedEditor = page.locator('[data-testid="cm-callout-editor"]');
  await expect(nestedEditor).toBeVisible();

  // 选中图片 → 工具条出现；点「居中」按钮（容器外浮层）。
  const widget = nestedEditor.locator(".cm-image-widget").first();
  await expect(widget).toBeVisible({ timeout: 10000 });
  await widget.click();
  const align = page.getByTestId("img-toolbar-align-center");
  await expect(align).toBeVisible({ timeout: 3000 });
  await align.click();

  // 工具条按钮在卡片外，但仍在编辑会话内：编辑器不坍塌。
  await expect(nestedEditor).toBeVisible();
  await expect(widget).toBeVisible();
});

test("callout 图片「添加描述」：描述输入层出现时编辑器不坍塌", async ({
  page,
}) => {
  await openCalloutImageDoc(page, "/tmp/blur-guard-callout-caption.md");

  const content = page.locator(".cm-callout-content").first();
  await content.click();
  const nestedEditor = page.locator('[data-testid="cm-callout-editor"]');
  await expect(nestedEditor).toBeVisible();

  const widget = nestedEditor.locator(".cm-image-widget").first();
  await expect(widget).toBeVisible({ timeout: 10000 });
  await widget.click();
  await page.getByTestId("img-toolbar-comment").click();

  // 描述输入层在卡片外（body 级浮层），焦点落进去：编辑器仍不坍塌。
  const input = page.locator(".cm-image-caption-input:visible");
  await expect(input).toBeVisible({ timeout: 3000 });
  await expect(nestedEditor).toBeVisible();
});

test("callout 点主编辑器正文（容器外真实元素）：仍提交并写回源码", async ({
  page,
}) => {
  const source = [
    "> [!NOTE] t",
    "> 前言",
    ">",
    "> | a | b |",
    "> | --- | --- |",
    "> | 1 | 2 |",
    "",
    "正文段落",
  ].join("\n");
  await openDoc(page, "/tmp/blur-guard-callout-outside.md", source);

  const content = page.locator(".cm-callout-content").first();
  await content.click();
  const nestedEditor = page.locator('[data-testid="cm-callout-editor"]');
  await expect(nestedEditor).toBeVisible();

  // 在嵌套编辑器里改一个字，制造未提交内容。
  const nested = nestedEditor.locator(".cm-content");
  await nested.click();
  await page.keyboard.press("Meta+A");
  await page.keyboard.type("改过的正文");

  // 点主编辑器正文（容器外、非 body、非浮层）→ 应提交并写回源码。
  const mainContent = page.locator(".cm-content").first();
  await mainContent.click();
  await expect(nestedEditor).toHaveCount(0);
  await expect
    .poll(async () => (await getSource(page)).includes("改过的正文"), {
      timeout: 5000,
    })
    .toBe(true);
});
