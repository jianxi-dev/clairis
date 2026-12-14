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

async function focusEditor(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.querySelector(".cm-content")?.focus();
  });
  await page.waitForTimeout(100);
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

test("选区复制：剪贴板为单元格 TSV，选区保留", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openTableDoc(page, DOC);
  await expect(page.locator("table.cm-table").first()).toBeVisible();

  const a = cell(page, 0, 0);
  const b = cell(page, 1, 1);
  await a.click();
  await page.keyboard.down("Shift");
  await b.click();
  await page.keyboard.up("Shift");
  await page.waitForTimeout(300);

  await focusEditor(page);
  await page.keyboard.press("Control+C");
  await page.waitForTimeout(200);

  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toBe("1\t2\n4\t5");
  // 复制后选区仍在。
  expect(await selectedCells(page)).toHaveLength(4);
});

test("单值粘贴：填满多格选区", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openTableDoc(page, DOC);
  await expect(page.locator("table.cm-table").first()).toBeVisible();

  const a = cell(page, 0, 0);
  const b = cell(page, 1, 1);
  await a.click();
  await page.keyboard.down("Shift");
  await b.click();
  await page.keyboard.up("Shift");
  await page.waitForTimeout(300);

  // 直接把文本放进剪贴板（绕过单元格复制路径），模拟从外部粘贴单值。
  await page.evaluate(() => navigator.clipboard.writeText("Z"));
  await page.waitForTimeout(100);
  await focusEditor(page);
  await page.keyboard.press("Control+V");
  await page.waitForTimeout(300);

  const after = await readSource(page);
  expect(after).toContain("| Z | Z | 3 |");
  expect(after).toContain("| Z | Z | 6 |");
  expect(after).toContain("| A | B | C |");
  expect(after).toContain("| 7 | 8 | 9 |");
});

test("网格粘贴：从选区左上角写入，表格按需扩列", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openTableDoc(page, DOC);
  await expect(page.locator("table.cm-table").first()).toBeVisible();

  const a = cell(page, 1, 1);
  const b = cell(page, 2, 2);
  await a.click();
  await page.keyboard.down("Shift");
  await b.click();
  await page.keyboard.up("Shift");
  await page.waitForTimeout(300);

  await page.evaluate(() => navigator.clipboard.writeText("a\tb\nc\td"));
  await page.waitForTimeout(100);
  await focusEditor(page);
  await page.keyboard.press("Control+V");
  await page.waitForTimeout(300);

  const after = await readSource(page);
  expect(after).toContain("| 4 | a | b |");
  expect(after).toContain("| 7 | c | d |");
  expect(after).toContain("| 1 | 2 | 3 |");
  expect(after).toContain("| A | B | C |");
});

test("剪切：复制并清空选区单元格", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openTableDoc(page, DOC);
  await expect(page.locator("table.cm-table").first()).toBeVisible();

  const a = cell(page, 0, 0);
  const b = cell(page, 1, 1);
  await a.click();
  await page.keyboard.down("Shift");
  await b.click();
  await page.keyboard.up("Shift");
  await page.waitForTimeout(300);

  await focusEditor(page);
  await page.keyboard.press("Control+X");
  await page.waitForTimeout(300);

  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toBe("1\t2\n4\t5");
  const after = await readSource(page);
  expect(after).toContain("|  |  | 3 |");
  expect(after).toContain("|  |  | 6 |");
  expect(after).toContain("| 7 | 8 | 9 |");
});

test("删除键：清空选区单元格，其余字节不变", async ({ page }) => {
  await openTableDoc(page, DOC);
  await expect(page.locator("table.cm-table").first()).toBeVisible();

  const before = await readSource(page);
  const a = cell(page, 0, 0);
  const b = cell(page, 1, 1);
  await a.click();
  await page.keyboard.down("Shift");
  await b.click();
  await page.keyboard.up("Shift");
  await page.waitForTimeout(300);

  await focusEditor(page);
  await page.keyboard.press("Delete");
  await page.waitForTimeout(300);

  const after = await readSource(page);
  expect(after).toContain("|  |  | 3 |");
  expect(after).toContain("|  |  | 6 |");
  expect(after).toContain("| 7 | 8 | 9 |");
  expect(after).toContain("前段。");
  expect(after).toContain("后段。");
  expect(before).not.toBe(after);
});

test("撤销：批量粘贴一次撤销还原", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openTableDoc(page, DOC);
  await expect(page.locator("table.cm-table").first()).toBeVisible();

  const before = await readSource(page);
  const a = cell(page, 0, 0);
  const b = cell(page, 1, 1);
  await a.click();
  await page.keyboard.down("Shift");
  await b.click();
  await page.keyboard.up("Shift");
  await page.waitForTimeout(300);

  await page.evaluate(() => navigator.clipboard.writeText("Q"));
  await page.waitForTimeout(100);
  await focusEditor(page);
  await page.keyboard.press("Control+V");
  await page.waitForTimeout(300);
  expect(await readSource(page)).toContain("| Q | Q | 3 |");

  await focusEditor(page);
  await page.keyboard.press("Control+Z");
  await page.waitForTimeout(300);
  expect(await readSource(page)).toBe(before);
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

// ── #2367 quiet 式整行 / 整列多选（行条 / 列条按住拖扩选、Shift 扩选）────────

test("行条单击选中整行；Shift 点另一行选连续多行", async ({ page }) => {
  await openTableDoc(page, DOC);
  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();
  await wrap.hover();

  const rowBars = page.locator(".cm-table-row-bar");
  await expect(rowBars).toHaveCount(3);

  // 单击行条 0 → 整行 0（3 格）。
  await rowBars.nth(0).click();
  await expect(
    page.locator("tr[data-row='0'] .cm-table-cell-selected, td[data-row='0'].cm-table-cell-selected"),
  ).toHaveCount(3);

  // Shift 点行条 2 → 行 0..2 全部（9 格）。
  await page.keyboard.down("Shift");
  await rowBars.nth(2).click();
  await page.keyboard.up("Shift");
  await page.waitForTimeout(200);
  expect(await selectedCells(page)).toHaveLength(9);
  // 整行选区带 row-selected 类（区别于单元格矩形）。
  await expect(
    page.locator("td[data-row='1'][data-col='0']"),
  ).toHaveClass(/cm-table-row-selected/);
});

test("行条按住拖扩选：从行 0 拖到行 2 选中三整行", async ({ page }) => {
  await openTableDoc(page, DOC);
  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();
  await wrap.hover();

  const bar0 = page.locator('.cm-table-row-bar[data-row="0"]');
  const bar2 = page.locator('.cm-table-row-bar[data-row="2"]');
  const box0 = (await bar0.boundingBox())!;
  const box2 = (await bar2.boundingBox())!;

  await page.mouse.move(box0.x + box0.width / 2, box0.y + box0.height / 2);
  await page.mouse.down();
  await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await page.waitForTimeout(200);

  expect(await selectedCells(page)).toHaveLength(9);
  await expect(
    page.locator("td[data-row='2'][data-col='2']"),
  ).toHaveClass(/cm-table-row-selected/);
});

test("列条单击选中整列；Shift 点另一列选连续多列", async ({ page }) => {
  await openTableDoc(page, DOC);
  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();
  await wrap.hover();

  const colBars = page.locator(".cm-table-col-bar");
  await expect(colBars).toHaveCount(3);

  await colBars.nth(0).click();
  // 整列 0 = 表头 + 3 行 = 4 格。
  await expect(
    page.locator("th[data-col='0'].cm-table-cell-selected, td[data-col='0'].cm-table-cell-selected"),
  ).toHaveCount(4);

  await page.keyboard.down("Shift");
  await colBars.nth(1).click();
  await page.keyboard.up("Shift");
  await page.waitForTimeout(200);
  // 列 0..1 = 2 列 × 4 行 = 8 格。
  expect(await selectedCells(page)).toHaveLength(8);
  await expect(
    page.locator("th[data-col='1']"),
  ).toHaveClass(/cm-table-col-selected/);
});

test("列条按住拖扩选：从列 0 拖到列 2 选中三整列", async ({ page }) => {
  await openTableDoc(page, DOC);
  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();
  await wrap.hover();

  const bar0 = page.locator('.cm-table-col-bar[data-col="0"]');
  const bar2 = page.locator('.cm-table-col-bar[data-col="2"]');
  const box0 = (await bar0.boundingBox())!;
  const box2 = (await bar2.boundingBox())!;

  await page.mouse.move(box0.x + box0.width / 2, box0.y + box0.height / 2);
  await page.mouse.down();
  await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await page.waitForTimeout(200);

  // 三整列 = 3 列 × 4 行 = 12 格。
  expect(await selectedCells(page)).toHaveLength(12);
  await expect(
    page.locator("th[data-col='2']"),
  ).toHaveClass(/cm-table-col-selected/);
});

test("多行选区删除：选中的三整行消失，其余字节不变", async ({ page }) => {
  await openTableDoc(page, DOC);
  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();
  await wrap.hover();

  const before = await readSource(page);
  const bar0 = page.locator('.cm-table-row-bar[data-row="0"]');
  const bar1 = page.locator('.cm-table-row-bar[data-row="1"]');
  await bar0.click();
  await page.keyboard.down("Shift");
  await bar1.click();
  await page.keyboard.up("Shift");
  await page.waitForTimeout(200);

  const del = page.locator('.capsule-btn[data-action="history-delete"]');
  await expect(del).toHaveCount(1);
  await del.click();
  await page.waitForTimeout(300);

  const after = await readSource(page);
  expect(after).not.toContain("| 1 | 2 | 3 |");
  expect(after).not.toContain("| 4 | 5 | 6 |");
  expect(after).toContain("| 7 | 8 | 9 |");
  expect(after).toContain("前段。");
  expect(after).toContain("后段。");
  expect(before).not.toBe(after);
  await expect(table.locator("tbody tr")).toHaveCount(1);
});

test("多列选区删除：选中的两整列消失，其余字节不变", async ({ page }) => {
  await openTableDoc(page, DOC);
  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();
  await wrap.hover();

  const before = await readSource(page);
  const col0 = page.locator('.cm-table-col-bar[data-col="0"]');
  const col1 = page.locator('.cm-table-col-bar[data-col="1"]');
  await col0.click();
  await page.keyboard.down("Shift");
  await col1.click();
  await page.keyboard.up("Shift");
  await page.waitForTimeout(200);

  const del = page.locator('.capsule-btn[data-action="history-delete"]');
  await expect(del).toHaveCount(1);
  await del.click();
  await page.waitForTimeout(300);

  const after = await readSource(page);
  expect(after).toContain("| C |");
  expect(after).not.toContain("| A |");
  expect(after).not.toContain("| B |");
  expect(after).toContain("| 3 |");
  expect(after).toContain("前段。");
  expect(after).toContain("后段。");
  expect(before).not.toBe(after);
  await expect(table.locator("thead th")).toHaveCount(1);
});

test("复制整行选区为 TSV，粘贴单值填满整列选区", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openTableDoc(page, DOC);
  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();
  await wrap.hover();

  // 选中整行 0（3 格），复制 → 剪贴板应为 "1\t2\t3"。
  await page.locator('.cm-table-row-bar[data-row="0"]').click();
  await page.waitForTimeout(200);
  const copyBtn = page.locator('.capsule-btn[data-action="history-copy"]');
  await expect(copyBtn).toHaveCount(1);
  await copyBtn.click();
  await page.waitForTimeout(200);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toBe("1\t2\t3");

  // 选中整列 1，粘贴单值 → 该列每格（含表头）都变 "1"。
  await page.locator('.cm-table-col-bar[data-col="1"]').click();
  await page.waitForTimeout(200);
  const pasteBtn = page.locator('.capsule-btn[data-action="history-paste"]');
  await expect(pasteBtn).toHaveCount(1);
  // 先把剪贴板换成单值 "X"。
  await page.evaluate(() => navigator.clipboard.writeText("X"));
  await pasteBtn.click();
  await page.waitForTimeout(300);

  const after = await readSource(page);
  // 整列 1 全为 X（表头 + 3 行）。
  expect(after).toContain("| X |");
  expect(after).not.toContain("| B |");
  expect(after).not.toContain("| 2 |");
  expect(after).toContain("前段。");
  expect(after).toContain("后段。");
});

test("Delete 删除整行选区（结构删除，与 #2537 口径一致）", async ({
  page,
}) => {
  await openTableDoc(page, DOC);
  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();
  await wrap.hover();

  await page.locator('.cm-table-row-bar[data-row="0"]').click();
  await page.waitForTimeout(200);
  await focusEditor(page);
  await page.keyboard.press("Delete");
  await page.waitForTimeout(300);

  const after = await readSource(page);
  // 整行选区 Delete = 删行（#2537 clearSelectionFor 对整行 / 整列走结构删除）。
  expect(after).not.toContain("| 1 | 2 | 3 |");
  expect(after).toContain("| 4 | 5 | 6 |");
  expect(after).toContain("| 7 | 8 | 9 |");
  await expect(table.locator("tbody tr")).toHaveCount(2);
});

test("Delete 清空单元格矩形选区（不删行）", async ({ page }) => {
  await openTableDoc(page, DOC);
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();

  // 拖选 0,0 → 1,1 的 2×2 矩形。
  const a = cell(page, 0, 0);
  const b = cell(page, 1, 1);
  const boxA = (await a.boundingBox())!;
  const boxB = (await b.boundingBox())!;
  await page.mouse.move(boxA.x + boxA.width / 2, boxA.y + boxA.height / 2);
  await page.mouse.down();
  await page.mouse.move(boxB.x + boxB.width / 2, boxB.y + boxB.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await page.waitForTimeout(200);
  await focusEditor(page);
  await page.keyboard.press("Delete");
  await page.waitForTimeout(300);

  const after = await readSource(page);
  // 行还在，目标单元格清空。
  expect(after).toContain("|  |  | 3 |");
  expect(after).toContain("|  |  | 6 |");
  expect(after).toContain("| 7 | 8 | 9 |");
  await expect(table.locator("tbody tr")).toHaveCount(3);
});

// ── 第四轮反馈：行 / 列条按住拖扩选偶发无反应（静默重排）回归探针 ──────────
//
// 重复 press-drag-release 循环（含 hover 前置态，每次从起手条中心按下、拖到
// 目标条中心）：每次都必须落定为「起手条..目标条」的整行 / 整列选区，且文档
// 字节不变。零「无反应」与零「静默重排」是判据。

async function selectedCoords(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    document
      .querySelectorAll<HTMLTableCellElement>(
        ".cm-table th[data-row], .cm-table td[data-row]",
      )
      .forEach((cell) => {
        if (cell.classList.contains("cm-table-cell-selected")) {
          out.push(`${cell.dataset.row},${cell.dataset.col}`);
        }
      });
    return out.sort();
  });
}

test("列条 20 次 press-drag-release：每次落定起手列..目标列区间，字节不变", async ({
  page,
}) => {
  await openTableDoc(page, DOC);
  const wrap = page.locator(".cm-table-wrap").first();
  await wrap.hover();
  const before = await readSource(page);

  const bars = page.locator(".cm-table-col-bar");
  await expect(bars).toHaveCount(3);

  let noResponse = 0;
  let reorder = 0;
  for (let i = 0; i < 20; i += 1) {
    const from = i % 3;
    const to = (from + 2) % 3;
    const barFrom = page.locator(`.cm-table-col-bar[data-col="${from}"]`);
    const barTo = page.locator(`.cm-table-col-bar[data-col="${to}"]`);
    const boxFrom = (await barFrom.boundingBox())!;
    const boxTo = (await barTo.boundingBox())!;
    await page.mouse.move(
      boxFrom.x + boxFrom.width / 2,
      boxFrom.y + boxFrom.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      boxTo.x + boxTo.width / 2,
      boxTo.y + boxTo.height / 2,
      { steps: 6 },
    );
    await page.mouse.up();
    await page.waitForTimeout(60);

    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    const expected: string[] = [];
    for (let c = lo; c <= hi; c += 1) {
      expected.push(`-1,${c}`, `0,${c}`, `1,${c}`, `2,${c}`);
    }
    const got = await selectedCoords(page);
    if (got.length === 0) noResponse += 1;
    if (got.join("|") !== [...expected].sort().join("|")) reorder += 1;
  }
  expect(noResponse).toBe(0);
  expect(reorder).toBe(0);
  expect(await readSource(page)).toBe(before);
});

test("行条 20 次 press-drag-release：每次落定起手行..目标行区间，字节不变", async ({
  page,
}) => {
  await openTableDoc(page, DOC);
  const wrap = page.locator(".cm-table-wrap").first();
  await wrap.hover();
  const before = await readSource(page);

  const bars = page.locator(".cm-table-row-bar");
  await expect(bars).toHaveCount(3);

  let noResponse = 0;
  let reorder = 0;
  for (let i = 0; i < 20; i += 1) {
    const from = i % 3;
    const to = (from + 2) % 3;
    const barFrom = page.locator(`.cm-table-row-bar[data-row="${from}"]`);
    const barTo = page.locator(`.cm-table-row-bar[data-row="${to}"]`);
    const boxFrom = (await barFrom.boundingBox())!;
    const boxTo = (await barTo.boundingBox())!;
    await page.mouse.move(
      boxFrom.x + boxFrom.width / 2,
      boxFrom.y + boxFrom.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      boxTo.x + boxTo.width / 2,
      boxTo.y + boxTo.height / 2,
      { steps: 6 },
    );
    await page.mouse.up();
    await page.waitForTimeout(60);

    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    const expected: string[] = [];
    for (let r = lo; r <= hi; r += 1) {
      expected.push(`${r},0`, `${r},1`, `${r},2`);
    }
    const got = await selectedCoords(page);
    if (got.length === 0) noResponse += 1;
    if (got.join("|") !== [...expected].sort().join("|")) reorder += 1;
  }
  expect(noResponse).toBe(0);
  expect(reorder).toBe(0);
  expect(await readSource(page)).toBe(before);
});
