import { test, expect, type Page } from "@playwright/test";

/**
 * table-toolbar-complete（#2132）四动作契约 + #2146 胶囊化。
 *
 * 选区工具条已统一为正文同款胶囊（createCapsuleToolbar）：U 下划线 / ≡ 列对齐 /
 * 颜色面板 / 清除格式 / 链接。按钮集为单元格可适用子集，行内公式不在其中。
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

const capsule = '[data-testid="selection-capsule"]';
const btn = (action: string) => `.capsule-btn[data-action="${action}"]`;

const DOC = "| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |";

test("U 下划线：源码写回 <u>、编辑态渲染、预览同貌、再点取消", async ({
  page,
}) => {
  await openTableDoc(page, "/tmp/tbc-u.md", DOC);
  const cell = page.locator('td[data-row="0"][data-col="0"]');
  await cell.click();
  await expect(page.locator(capsule)).toBeVisible();

  await page.locator(btn("format-underline")).click();
  await expect.poll(() => readSource(page)).toContain("| <u>1</u> | 2 |");
  await expect(cell.locator("u")).toHaveCount(1);
  await expect
    .poll(async () =>
      cell
        .locator("u")
        .evaluate((el) => getComputedStyle(el).textDecorationLine),
    )
    .toContain("underline");

  await switchToPreview(page);
  const preview = page.locator(".preview-content table");
  await expect(preview.locator("u")).toHaveCount(1);
  await expect(preview.locator("tbody td").first()).toContainText("1");

  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  await modeBtn.click();
  await page.waitForTimeout(200);
  await cell.click();
  await page.locator(btn("format-underline")).click();
  await expect.poll(() => readSource(page)).toContain("| 1 | 2 |");
  await expect(cell.locator("u")).toHaveCount(0);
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
  await expect(page.locator(capsule)).toBeVisible();

  const alignBtn = page.locator(btn("align"));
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

  await switchToPreview(page);
  const previewTh = page.locator(".preview-content thead th").nth(1);
  await expect(previewTh).toHaveAttribute("align", "right");
  await expect
    .poll(async () =>
      previewTh.evaluate((el) => getComputedStyle(el).textAlign),
    )
    .toBe("right");

  await page.locator('[data-testid="pane-mode"]').first().click();
  await page.waitForTimeout(200);
  await wrap.hover();
  await page.locator('.cm-table-col-bar[data-col="1"]').click();
  await page.waitForTimeout(200);
  await alignBtn.click();
  await expect.poll(() => readSource(page)).toContain("| --- | --- | --- |");
});

test("颜色面板：字体色 / 背景色写回 span、编辑态渲染、预览同貌、恢复默认", async ({
  page,
}) => {
  await openTableDoc(page, "/tmp/tbc-color.md", DOC);
  const cell = page.locator('td[data-row="0"][data-col="0"]');
  await cell.click();
  await page.locator(btn("capsule-font")).click();
  const panel = page.locator('[data-testid="capsule-color-panel"]');
  await expect(panel).toBeVisible();

  await panel
    .locator('.cm-color-swatch[data-class-name="mdb-color-red"]')
    .click();
  await expect
    .poll(() => readSource(page))
    .toContain('<span class="mdb-color-red">1</span>');
  await expect(
    cell.locator(".cm-table-cell-text span.mdb-color-red"),
  ).toHaveCount(1);
  await expect
    .poll(async () =>
      cell
        .locator(".cm-table-cell-text span.mdb-color-red")
        .evaluate((el) => getComputedStyle(el).color),
    )
    .toBe("rgb(207, 34, 46)");

  await switchToPreview(page);
  await expect(page.locator(".preview-content span.mdb-color-red")).toHaveCount(
    1,
  );

  // 恢复默认
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  await modeBtn.click();
  await page.waitForTimeout(200);
  await cell.click();
  await page.locator(btn("capsule-font")).click();
  await page.locator('[data-testid="capsule-color-restore"]').click();
  await expect.poll(() => readSource(page)).toContain("| 1 | 2 |");
  await expect(cell.locator(".cm-table-cell-text span")).toHaveCount(0);
});

test("背景：色板选色写回 mdb-bg span、编辑态 td 背景、预览同貌", async ({
  page,
}) => {
  await openTableDoc(page, "/tmp/tbc-bg.md", DOC);
  const cell = page.locator('td[data-row="0"][data-col="0"]');
  await cell.click();
  await page.locator(btn("capsule-font")).click();
  const panel = page.locator('[data-testid="capsule-color-panel"]');
  await expect(panel).toBeVisible();

  await panel
    .locator('.cm-color-swatch[data-class-name="mdb-bg-blue"]')
    .click();
  await expect
    .poll(() => readSource(page))
    .toContain('<span class="mdb-bg-blue">1</span>');
  await expect(cell).toHaveClass(/cm-table-cell-bg-blue/);
  await expect
    .poll(async () =>
      cell.evaluate((el) => getComputedStyle(el).backgroundColor),
    )
    .toBe("rgba(123, 134, 234, 0.25)");

  await switchToPreview(page);
  await expect(page.locator(".preview-content span.mdb-bg-blue")).toHaveCount(
    1,
  );

  // 15 色同貌：非蓝颜色（黄）也应给 <td> 上色。
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  await modeBtn.click();
  await page.waitForTimeout(200);
  await cell.click();
  await page.locator(btn("capsule-font")).click();
  await panel
    .locator('.cm-color-swatch[data-class-name="mdb-bg-yellow"]')
    .click();
  await expect(cell).toHaveClass(/cm-table-cell-bg-yellow/);
  await expect
    .poll(async () =>
      cell.evaluate((el) => getComputedStyle(el).backgroundColor),
    )
    .not.toBe("rgba(0, 0, 0, 0)");
});

test("A-C.1 工具条操作后表格其余字节不变", async ({ page }) => {
  const source = "| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |";
  await openTableDoc(page, "/tmp/tbc-bytes.md", source);
  const cell = page.locator('td[data-row="0"][data-col="0"]');
  await cell.click();
  await page.locator(btn("format-underline")).click();
  const after = await readSource(page);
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

  // 单元格编辑态的行内格式由正文同款选区胶囊承担（openCellCapsule）。
  await page.locator(btn("format-bold")).click();
  await expect(cell.locator("strong")).toHaveCount(1);
  const topAfterBold = await page
    .locator("table.cm-table")
    .evaluate((el) => el.getBoundingClientRect().top);
  expect(Math.abs(topAfterBold - topBefore)).toBeLessThanOrEqual(1);

  await page.locator(".cm-content").click({ position: { x: 400, y: 40 } });
  await expect.poll(() => readSource(page)).toContain("| **1** | 2 |");

  // 文字色：编辑层立刻出现着色 span，计算色生效。
  await cell.click();
  const editor2 = cell.locator(".cm-table-cell-input");
  await expect(editor2).toBeVisible();
  await editor2.click();
  await page.locator(btn("capsule-font")).click();
  await page
    .locator('.cm-color-swatch[data-class-name="mdb-color-red"]')
    .click();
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
  await page.locator(btn("capsule-font")).click();
  await page.locator('.cm-color-swatch[data-class-name="mdb-bg-blue"]').click();
  await expect(cell).toHaveClass(/cm-table-cell-bg-blue/);
  await expect
    .poll(async () =>
      cell.evaluate((el) => getComputedStyle(el).backgroundColor),
    )
    .toBe("rgba(127, 134, 234, 0.25)");
  await page.locator(".cm-content").click({ position: { x: 400, y: 40 } });
  await expect
    .poll(() => readSource(page))
    .toContain(
      '<span class="mdb-bg-blue"><span class="mdb-color-red">**1**</span></span>',
    );
});

test("A-C.2 最后一列删除入口仍受保护", async ({ page }) => {
  await openTableDoc(page, "/tmp/tbc-last.md", "| A |\n| --- |\n| 1 |");
  const wrap = page.locator(".cm-table-wrap").first();
  await wrap.hover();
  await page.locator('.cm-table-col-bar[data-col="0"]').click();
  await expect(page.locator(capsule)).toBeVisible();
  await expect(
    page.locator('.capsule-btn[data-action="history-delete"]'),
  ).toHaveCount(0);
});
