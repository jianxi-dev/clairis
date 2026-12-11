import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * 票 #2367（change editor-surface-batch22/8.1）：表格多行多列选区。
 *
 * 三条验收：shift 区间高亮格数 = 矩形面积；拖拽跨行跨列高亮；整行 / 整列
 * 选区删除可用且除目标外字节不变。走真实浏览器指针事件（mousedown /
 * mouseenter / mouseup），不直接调 store。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DOC = [
  "前段。",
  "",
  "| A | B | C |",
  "| --- | --- | --- |",
  "| 1 | 2 | 3 |",
  "| 4 | 5 | 6 |",
  "| 7 | 8 | 9 |",
  "",
  "后段。",
].join("\n");

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
});

async function openTableDoc(page: Page, content: string): Promise<Locator> {
  await page.evaluate(
    (c) => {
      (window as unknown as Record<string, any>).__biaoyue_openFile__(
        "/tmp/table-cell-range.md",
        c,
        "table-cell-range.md",
      );
    },
    content,
  );
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  if ((await modeBtn.getAttribute("data-mode")) !== "edit")
    await modeBtn.click();
  const editor = page.locator(".cm-content");
  await editor.waitFor({ state: "visible", timeout: 10000 });
  await page.waitForTimeout(300);
  return editor;
}

async function readSource(page: Page): Promise<string> {
  return page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
}

function cell(page: Page, row: number, col: number): Locator {
  return page.locator(
    `.cm-table th[data-row="${row}"][data-col="${col}"], .cm-table td[data-row="${row}"][data-col="${col}"]`,
  );
}

async function selectedCells(page: Page): Promise<Locator[]> {
  return page.locator(".cm-table .cm-table-cell-selected").all();
}

test("shift 区间：两格为对角，高亮格数 = 矩形面积", async ({ page }) => {
  await openTableDoc(page, DOC);
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();

  const a = cell(page, 0, 0);
  const b = cell(page, 2, 2);
  await a.click();
  await page.keyboard.down("Shift");
  await b.click();
  await page.keyboard.up("Shift");
  await page.waitForTimeout(300);

  // 3 行 × 3 列 = 9 格全部高亮。
  const selected = await selectedCells(page);
  expect(selected).toHaveLength(9);
  for (let r = 0; r <= 2; r += 1) {
    for (let c = 0; c <= 2; c += 1) {
      await expect(cell(page, r, c)).toHaveClass(/cm-table-cell-selected/);
    }
  }
});

test("拖拽跨行跨列：跨越区域全部高亮", async ({ page }) => {
  await openTableDoc(page, DOC);
  await expect(page.locator("table.cm-table").first()).toBeVisible();

  const a = cell(page, 0, 0);
  const b = cell(page, 2, 2);
  const boxA = (await a.boundingBox())!;
  const boxB = (await b.boundingBox())!;
  await page.mouse.move(boxA.x + boxA.width / 2, boxA.y + boxA.height / 2);
  await page.mouse.down();
  await page.mouse.move(boxB.x + boxB.width / 2, boxB.y + boxB.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await page.waitForTimeout(300);

  const selected = await selectedCells(page);
  expect(selected).toHaveLength(9);
  await expect(cell(page, 2, 2)).toHaveClass(/cm-table-cell-selected/);
  // 拖拽不开单元格编辑器。
  await expect(page.locator(".cm-table-cell-input")).toHaveCount(0);
});

test("整行选区删除：目标行消失，其余字节不变", async ({ page }) => {
  await openTableDoc(page, DOC);
  await expect(page.locator("table.cm-table").first()).toBeVisible();

  const before = await readSource(page);
  const a = cell(page, 1, 0);
  const b = cell(page, 1, 2);
  await a.click();
  await page.keyboard.down("Shift");
  await b.click();
  await page.keyboard.up("Shift");
  await page.waitForTimeout(300);

  const del = page.locator('.capsule-btn[data-action="history-delete"]');
  await expect(del).toHaveCount(1);
  await del.click();
  await page.waitForTimeout(300);

  const after = await readSource(page);
  expect(after).not.toContain("| 4 | 5 | 6 |");
  expect(after).toContain("| 1 | 2 | 3 |");
  expect(after).toContain("| 7 | 8 | 9 |");
  expect(after).toContain("前段。");
  expect(after).toContain("后段。");
  expect(before).not.toBe(after);
});

test("整列选区删除：目标列消失，其余字节不变", async ({ page }) => {
  await openTableDoc(page, DOC);
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();

  const before = await readSource(page);
  const a = cell(page, -1, 1);
  const b = cell(page, 2, 1);
  await a.click();
  await page.keyboard.down("Shift");
  await b.click();
  await page.keyboard.up("Shift");
  await page.waitForTimeout(300);

  const del = page.locator('.capsule-btn[data-action="history-delete"]');
  await expect(del).toHaveCount(1);
  await del.click();
  await page.waitForTimeout(300);

  const after = await readSource(page);
  expect(after).toContain("| A | C |");
  expect(after).not.toContain("| A | B | C |");
  expect(after).toContain("| 1 | 3 |");
  expect(after).toContain("| 7 | 9 |");
  expect(after).toContain("前段。");
  expect(after).toContain("后段。");
  expect(before).not.toBe(after);
  await expect(table.locator("thead th")).toHaveCount(2);
});
