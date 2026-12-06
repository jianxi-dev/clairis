import { test, expect, type Page } from "@playwright/test";

/**
 * table-toolbar-complete（#2132）四动作契约。
 *
 * U 下划线 / ƒx 行内公式 / ≡ 列对齐 / T 文字色：工具条按钮写回源码、编辑态
 * 渲染、预览同貌。A-C.1：操作后目标单元格 / 分隔行之外的字节不变。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
});

async function openTableDoc(page: Page, path: string, content: string) {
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
  return editor;
}

async function readSource(page: Page): Promise<string> {
  return page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
}

async function switchToPreview(page: Page): Promise<void> {
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  if ((await modeBtn.getAttribute("data-mode")) !== "preview")
    await modeBtn.click();
  await page.waitForTimeout(300);
}

const DOC = "| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |";

test("U 下划线：源码写回 <u>、编辑态渲染、预览同貌、再点取消", async ({
  page,
}) => {
  await openTableDoc(page, "/tmp/tbc-u.md", DOC);
  const cell = page.locator('td[data-row="0"][data-col="0"]');
  await cell.click();
  await expect(page.locator(".cm-table-toolbar")).toBeVisible();

  await page.locator('.cm-table-toolbar-btn[aria-label="下划线"]').click();
  await expect.poll(() => readSource(page)).toContain("| <u>1</u> | 2 |");
  await expect(cell.locator("u")).toHaveCount(1);
  // 编辑态确实画出下划线（不是只塞了标签）。
  await expect
    .poll(async () =>
      cell.locator("u").evaluate((el) => getComputedStyle(el).textDecorationLine),
    )
    .toContain("underline");

  // 预览同貌
  await switchToPreview(page);
  const preview = page.locator(".preview-content table");
  await expect(preview.locator("u")).toHaveCount(1);
  await expect(preview.locator("tbody td").first()).toContainText("1");

  // 再点取消
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  await modeBtn.click();
  await page.waitForTimeout(200);
  await cell.click();
  await page.locator('.cm-table-toolbar-btn[aria-label="下划线"]').click();
  await expect.poll(() => readSource(page)).toContain("| 1 | 2 |");
  await expect(cell.locator("u")).toHaveCount(0);
});

test("ƒx 行内公式：源码 $…$、编辑态 .katex、预览 .katex", async ({ page }) => {
  await openTableDoc(page, "/tmp/tbc-fx.md", DOC);
  const cell = page.locator('td[data-row="0"][data-col="0"]');
  await cell.click();
  await page.locator('.cm-table-toolbar-btn[aria-label="行内公式"]').click();
  await expect.poll(() => readSource(page)).toContain("| $1$ | 2 |");
  await expect(cell.locator(".katex")).toHaveCount(1);

  await switchToPreview(page);
  await expect(page.locator(".preview-content .katex")).toHaveCount(1);
});

test("≡ 列对齐：连点循环 :-- → :-: → --: → ---，编辑态与预览同步", async ({
  page,
}) => {
  await openTableDoc(
    page,
    "/tmp/tbc-align.md",
    "| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |",
  );
  const wrap = page.locator(".cm-table-wrap").first();
  await wrap.hover();
  await page.locator('.cm-table-col-bar[data-col="1"]').click();
  await expect(page.locator(".cm-table-toolbar")).toBeVisible();

  const alignBtn = page.locator('.cm-table-toolbar-btn[aria-label="列对齐"]');
  const seq: string[] = [];
  for (let i = 0; i < 3; i += 1) {
    await alignBtn.click();
    await page.waitForTimeout(200);
    seq.push((await readSource(page)).split("\n")[2] ?? "");
    const th = page.locator('th[data-col="1"]');
    await expect
      .poll(async () => th.evaluate((el) => getComputedStyle(el).textAlign))
      .toBe(["left", "center", "right"][i]);
  }
  expect(seq).toEqual([
    "| --- | :--- | --- |",
    "| --- | :---: | --- |",
    "| --- | ---: | --- |",
  ]);

  // 预览同貌：第二列右对齐
  await switchToPreview(page);
  const previewTh = page.locator(".preview-content thead th").nth(1);
  await expect(previewTh).toHaveAttribute("align", "right");
  await expect
    .poll(async () =>
      previewTh.evaluate((el) => getComputedStyle(el).textAlign),
    )
    .toBe("right");

  // 第四次点击回到缺省
  await page.locator('[data-testid="pane-mode"]').first().click();
  await page.waitForTimeout(200);
  await wrap.hover();
  await page.locator('.cm-table-col-bar[data-col="1"]').click();
  await page.waitForTimeout(200);
  await alignBtn.click();
  await expect.poll(() => readSource(page)).toContain("| --- | --- | --- |");
});

test("T 文字色：色板选色写回 span、编辑态渲染、默认清除、外部点击关闭", async ({
  page,
}) => {
  await openTableDoc(page, "/tmp/tbc-color.md", DOC);
  const cell = page.locator('td[data-row="0"][data-col="0"]');
  await cell.click();
  await page.locator('.cm-table-toolbar-btn[aria-label="文字色"]').click();
  const palette = page.locator(".cm-table-color-palette");
  await expect(palette).toBeVisible();
  await expect(palette.locator(".cm-table-color-swatch")).toHaveCount(9);

  await palette.locator('.cm-table-color-swatch[data-color="red"]').click();
  await expect(palette).toHaveCount(0);
  await expect
    .poll(() => readSource(page))
    .toContain('<span class="mdb-color-red">1</span>');
  await expect(
    cell.locator(".cm-table-cell-text span.mdb-color-red"),
  ).toHaveCount(1);
  // 编辑态确实着色（reader.css 的 mdb-color 只在预览作用域，编辑态需单独规则）。
  await expect
    .poll(async () =>
      cell
        .locator(".cm-table-cell-text span.mdb-color-red")
        .evaluate((el) => getComputedStyle(el).color),
    )
    .toBe("rgb(207, 34, 46)");

  // 预览同貌
  await switchToPreview(page);
  await expect(page.locator(".preview-content span.mdb-color-red")).toHaveCount(
    1,
  );

  // 默认清除
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  await modeBtn.click();
  await page.waitForTimeout(200);
  await cell.click();
  await page.locator('.cm-table-toolbar-btn[aria-label="文字色"]').click();
  await page.locator('.cm-table-color-swatch[data-color=""]').click();
  await expect.poll(() => readSource(page)).toContain("| 1 | 2 |");
  await expect(cell.locator(".cm-table-cell-text span")).toHaveCount(0);

  // 外部点击关闭色板
  await cell.click();
  await page.locator('.cm-table-toolbar-btn[aria-label="文字色"]').click();
  await expect(page.locator(".cm-table-color-palette")).toBeVisible();
  await page.locator(".cm-content").click({ position: { x: 400, y: 60 } });
  await expect(page.locator(".cm-table-color-palette")).toHaveCount(0);
});

test("背景：色板选色写回 mdb-bg span、编辑态 td 背景、预览同貌、无清除、外部点击关闭", async ({
  page,
}) => {
  await openTableDoc(page, "/tmp/tbc-bg.md", DOC);
  const cell = page.locator('td[data-row="0"][data-col="0"]');
  await cell.click();
  await page.locator('.cm-table-toolbar-btn[aria-label="背景色"]').click();
  const palette = page.locator(".cm-table-color-palette");
  await expect(palette).toBeVisible();
  await expect(palette.locator(".cm-table-color-swatch")).toHaveCount(16);

  await palette.locator('.cm-table-color-swatch[data-color="blue"]').click();
  await expect(palette).toHaveCount(0);
  await expect
    .poll(() => readSource(page))
    .toContain('<span class="mdb-bg-blue">1</span>');
  // 编辑态：单元格本身上色（span 标记不进 DOM）。
  await expect(cell).toHaveClass(/cm-table-cell-bg-blue/);
  await expect
    .poll(async () => cell.evaluate((el) => getComputedStyle(el).backgroundColor))
    .toBe("rgba(123, 134, 234, 0.25)");

  // 预览同貌
  await switchToPreview(page);
  await expect(page.locator(".preview-content span.mdb-bg-blue")).toHaveCount(1);

  // 无清除
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  await modeBtn.click();
  await page.waitForTimeout(200);
  await cell.click();
  await page.locator('.cm-table-toolbar-btn[aria-label="背景色"]').click();
  await page.locator('.cm-table-color-swatch[data-color=""]').click();
  await expect.poll(() => readSource(page)).toContain("| 1 | 2 |");
  await expect(cell).not.toHaveClass(/cm-table-cell-bg-/);

  // 外部点击关闭色板
  await cell.click();
  await page.locator('.cm-table-toolbar-btn[aria-label="背景色"]').click();
  await expect(page.locator(".cm-table-color-palette")).toBeVisible();
  await page.locator(".cm-content").click({ position: { x: 400, y: 60 } });
  await expect(page.locator(".cm-table-color-palette")).toHaveCount(0);

  // 15 色同貌：曾缺编辑态样式的非蓝颜色（黄）也应给 <td> 上色。
  await cell.click();
  await page.locator('.cm-table-toolbar-btn[aria-label="背景色"]').click();
  await palette.locator('.cm-table-color-swatch[data-color="yellow"]').click();
  await expect(cell).toHaveClass(/cm-table-cell-bg-yellow/);
  await expect
    .poll(async () => cell.evaluate((el) => getComputedStyle(el).backgroundColor))
    .not.toBe("rgba(0, 0, 0, 0)");
});

test("A-C.1 工具条操作后表格其余字节不变", async ({ page }) => {
  const source = "| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |";
  await openTableDoc(page, "/tmp/tbc-bytes.md", source);
  const cell = page.locator('td[data-row="0"][data-col="0"]');
  await cell.click();
  await page.locator('.cm-table-toolbar-btn[aria-label="下划线"]').click();
  const after = await readSource(page);
  // 只有目标单元格变了；表头 / 分隔行 / 其余行逐字节保留。
  expect(after).toContain("| A | B |");
  expect(after).toContain("| --- | --- |");
  expect(after).toContain("| 3 | 4 |");
  expect(after).toContain("| <u>1</u> | 2 |");
});

test("#2181 编辑态点工具条即时生效：编辑层立刻变、表格不跳、提交后源码一致", async ({
  page,
}) => {
  await openTableDoc(page, "/tmp/tbc-instant.md", DOC);
  const cell = page.locator('td[data-row="0"][data-col="0"]');
  await cell.click();
  const editor = cell.locator(".cm-table-cell-input");
  await expect(editor).toBeVisible();
  await editor.click();
  await page.waitForTimeout(300);

  const topBefore = await page
    .locator("table.cm-table")
    .evaluate((el) => el.getBoundingClientRect().top);

  // 加粗：编辑层立刻出现 <strong>，不必再点一次；表格顶边不动。
  await page.locator('.cm-table-toolbar-btn[aria-label="加粗"]').click();
  await expect(cell.locator("strong")).toHaveCount(1);
  const topAfterBold = await page
    .locator("table.cm-table")
    .evaluate((el) => el.getBoundingClientRect().top);
  expect(Math.abs(topAfterBold - topBefore)).toBeLessThanOrEqual(1);

  // 失焦提交后源码 = **1**（编辑层与块源码一致，未被旧文本覆盖）。
  await page.locator(".cm-content").click({ position: { x: 400, y: 40 } });
  await expect.poll(() => readSource(page)).toContain("| **1** | 2 |");

  // 文字色：编辑层立刻出现着色 span，计算色生效。
  await cell.click();
  const editor2 = cell.locator(".cm-table-cell-input");
  await expect(editor2).toBeVisible();
  await editor2.click();
  await page.locator('.cm-table-toolbar-btn[aria-label="文字色"]').click();
  await page.locator('.cm-table-color-swatch[data-color="red"]').click();
  const span = cell.locator("span.mdb-color-red");
  await expect(span).toHaveCount(1);
  await expect
    .poll(async () => span.evaluate((el) => getComputedStyle(el).color))
    .toBe("rgb(207, 34, 46)");
  await page.locator(".cm-content").click({ position: { x: 400, y: 40 } });
  await expect
    .poll(() => readSource(page))
    .toContain('<span class="mdb-color-red">**1**</span>');

  // 背景：编辑中的 td 立刻上色（不必等提交）。
  await cell.click();
  const editor3 = cell.locator(".cm-table-cell-input");
  await expect(editor3).toBeVisible();
  await editor3.click();
  await page.locator('.cm-table-toolbar-btn[aria-label="背景色"]').click();
  await page.locator('.cm-table-color-swatch[data-color="blue"]').click();
  await expect(cell).toHaveClass(/cm-table-cell-bg-blue/);
  await expect
    .poll(async () => cell.evaluate((el) => getComputedStyle(el).backgroundColor))
    .toBe("rgba(123, 134, 234, 0.25)");
  await page.locator(".cm-content").click({ position: { x: 400, y: 40 } });
  await expect
    .poll(() => readSource(page))
    .toContain('<span class="mdb-bg-blue"><span class="mdb-color-red">**1**</span></span>');
});

test("A-C.2 最后一列删除入口仍受保护", async ({ page }) => {
  await openTableDoc(page, "/tmp/tbc-last.md", "| A |\n| --- |\n| 1 |");
  const wrap = page.locator(".cm-table-wrap").first();
  await wrap.hover();
  await page.locator('.cm-table-col-bar[data-col="0"]').click();
  await expect(page.locator(".cm-table-toolbar")).toBeVisible();
  await expect(page.locator(".cm-table-toolbar-delete")).toHaveCount(0);
});
