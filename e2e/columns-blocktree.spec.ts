import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

/**
 * 分栏块树接线（#2059）：
 * - 编辑态：`::: {.col-2}` 第 1 栏是含空行的围栏代码块，第 2 栏是表格 + 标题 + 列表；
 *   代码块渲染成代码块（不是源码围栏文本），表格渲染成表格，内容不重复。
 * - 预览态：同一内容、同一栏序，无重复文本。
 */

const DOC = [
  "::: {.col-2}",
  "```js",
  "const a = 1;",
  "",
  "const b = 2;",
  "```",
  "",
  "| 列A | 列B |",
  "| --- | --- |",
  "| 1 | 2 |",
  "",
  "## 右栏标题",
  "",
  "- 列表项",
  ":::",
].join("\n");

async function openDoc(
  page: Page,
  path: string,
  content: string,
  title: string,
): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(
    ([p, c, t]) => {
      (window as unknown as Record<string, any>).__biaoyue_openFile__(p, c, t);
    },
    [path, content, title],
  );
  await expect
    .poll(() => page.locator('[role="tab"]').count(), { timeout: 10000 })
    .toBeGreaterThan(0);
}

async function switchMode(page: Page, mode: "edit" | "preview"): Promise<void> {
  const btn = page.locator('[data-testid="pane-mode"]').first();
  if ((await btn.getAttribute("data-mode")) !== mode) await btn.click();
}

test("编辑态：栏内代码块 / 表格渲染为块级元素，内容不重复", async ({
  page,
}) => {
  await openDoc(page, "/tmp/col-blocktree.md", DOC, "col-blocktree.md");
  await switchMode(page, "edit");

  const columns = page.locator('[data-testid="cm-columns"]');
  await expect(columns).toBeVisible({ timeout: 10000 });

  const firstCol = page.locator('.cm-column[data-col="0"] .cm-column-body');
  const secondCol = page.locator('.cm-column[data-col="1"] .cm-column-body');

  // 第 1 栏：围栏代码块 → pre 代码块，源码围栏标记不残留。
  await expect(firstCol.locator("pre")).toHaveCount(1);
  await expect(firstCol.locator("code")).toHaveCount(1);
  const codeText = await firstCol.locator("pre").innerText();
  expect(codeText).toContain("const a = 1;");
  expect(codeText).toContain("const b = 2;");
  expect(codeText).not.toContain("```");

  // 第 2 栏：表格 → table 元素，管道分隔行不残留。
  await expect(secondCol.locator("table")).toHaveCount(1);
  const tableText = await secondCol.locator("table").innerText();
  expect(tableText).toContain("列A");
  expect(tableText).not.toContain("| --- |");

  // 标题与列表同样渲染。
  await expect(secondCol.locator(".cm-heading")).toHaveCount(1);
  await expect(secondCol.locator(".cm-list")).toHaveCount(1);

  // 内容不重复：整列文本里代码内容只出现一次。
  const firstText = await firstCol.innerText();
  expect(firstText.match(/const a = 1;/g)).toHaveLength(1);
  const secondText = await secondCol.innerText();
  expect(secondText.match(/列A/g)).toHaveLength(1);
});

test("预览态：同一内容、同一栏序，无重复文本", async ({ page }) => {
  await openDoc(page, "/tmp/col-blocktree-preview.md", DOC, "col-blocktree.md");
  await switchMode(page, "preview");

  const container = page.locator(".preview-content .layout-col-2");
  await expect(container).toHaveCount(1);

  const text = await page.locator(".preview-content").innerText();
  expect(text).not.toContain(":::");
  expect(text).not.toContain("```");
  expect(text).toContain("const a = 1;");
  expect(text).toContain("const b = 2;");
  expect(text).toContain("列A");
  expect(text).toContain("右栏标题");
  expect(text).toContain("列表项");

  // 不重复：关键内容各出现一次。
  expect(text.match(/const a = 1;/g)).toHaveLength(1);
  expect(text.match(/列A/g)).toHaveLength(1);

  // 栏序：左栏（代码）在右栏（表格）之前。
  const order = await container.evaluate((el) =>
    Array.from(el.children).map((k) => k.textContent ?? ""),
  );
  expect(order.length).toBeGreaterThanOrEqual(2);
  expect(order[0]).toContain("const a = 1;");
  expect(order[1]).toContain("列A");
});
