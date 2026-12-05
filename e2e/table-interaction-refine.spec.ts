import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * table-interaction-refine 交互契约 e2e。
 *
 * R-1 零滚动条：表格容器与文档都不出滚动条，长内容在单元格内换行。
 * R-2 列宽拖拽：只重分配相邻两列、总宽不变、松手一个事务可撤销。
 * R-3 列宽持久化：写回 `<!-- table-widths: ... -->`，重开文档保持。
 * R-4 边界 pin：悬停放大到 22×24，点击在边界直插。
 * R-5 整列删除：列条选中 → 删除入口 → 列数 −1；唯一一列无删除入口。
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

function colWidths(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const table = document.querySelector("table.cm-table") as HTMLTableElement;
    return Array.from(table.querySelectorAll("colgroup col")).map((col) =>
      parseFloat((col as HTMLTableColElement).style.width),
    );
  });
}

test("R-1 表格与文档都不出滚动条，长 URL 在单元格内换行", async ({ page }) => {
  const longUrl =
    "https://example.com/" + "very-long-path-segment-".repeat(12) + "end";
  await openTableDoc(
    page,
    "/tmp/table-refine-scroll.md",
    [
      "| 列一 | 列二 | 列三 |",
      "| --- | --- | --- |",
      `| ${longUrl} | 普通文本 | 第三列 |`,
      "| 短 | 内容 | 行 |",
    ].join("\n"),
  );

  const wrap = page.locator(".cm-table-wrap").first();
  await expect(wrap).toBeVisible();
  const wrapOverflow = await wrap.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
  }));
  expect(wrapOverflow.scrollWidth).toBe(wrapOverflow.clientWidth);
  expect(wrapOverflow.scrollHeight).toBe(wrapOverflow.clientHeight);

  const docOverflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(docOverflow.scrollWidth).toBeLessThanOrEqual(docOverflow.clientWidth);

  const cell = page.locator("tbody tr").first().locator("td").first();
  const cellOverflow = await cell.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(cellOverflow.scrollWidth).toBeLessThanOrEqual(
    cellOverflow.clientWidth,
  );
});

test("R-2 列宽拖拽此消彼长、总宽不变，松手一次撤销还原", async ({ page }) => {
  await openTableDoc(
    page,
    "/tmp/table-refine-resize.md",
    [
      "| A | B | C |",
      "| --- | --- | --- |",
      "| 1 | 2 | 3 |",
      "| 4 | 5 | 6 |",
    ].join("\n"),
  );

  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();
  await wrap.hover();

  const resize = page.locator('.cm-table-resize[data-index="0"]');
  await expect(resize).toHaveCount(1);
  const hotZone = await resize.evaluate(
    (el) => el.getBoundingClientRect().width,
  );
  expect(hotZone).toBe(10);

  const before = await colWidths(page);
  expect(before).toHaveLength(3);
  const totalBefore = before.reduce((a, b) => a + b, 0);

  const handle = (await resize.boundingBox())!;
  await page.mouse.move(
    handle.x + handle.width / 2,
    handle.y + handle.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(handle.x + 40, handle.y + handle.height / 2, {
    steps: 5,
  });
  const during = await colWidths(page);
  expect(during[0]).toBeGreaterThan(before[0]);
  expect(during[1]).toBeLessThan(before[1]);
  expect(during[2]).toBe(before[2]);
  await page.mouse.up();

  await expect
    .poll(async () => colWidths(page))
    .not.toEqual([before[0], before[1], before[2]]);
  const after = await colWidths(page);
  expect(after[2]).toBe(before[2]);
  expect(after.reduce((a, b) => a + b, 0)).toBe(totalBefore);

  await page.keyboard.press("Control+Z");
  await expect.poll(async () => colWidths(page)).toEqual(before);
});

test("R-3 列宽写回 table-widths 注释，重开文档保持", async ({ page }) => {
  const path = "/tmp/table-refine-widths.md";
  await openTableDoc(
    page,
    path,
    [
      "| A | B | C |",
      "| --- | --- | --- |",
      "| 1 | 2 | 3 |",
      "| 4 | 5 | 6 |",
    ].join("\n"),
  );

  const wrap = page.locator(".cm-table-wrap").first();
  await wrap.hover();
  const resize = page.locator('.cm-table-resize[data-index="0"]');
  const handle = (await resize.boundingBox())!;
  await page.mouse.move(
    handle.x + handle.width / 2,
    handle.y + handle.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(handle.x + 40, handle.y + handle.height / 2, {
    steps: 5,
  });
  await page.mouse.up();

  await expect.poll(async () => readSource(page)).toContain("table-widths:");
  const widthsBefore = await colWidths(page);
  const savedSource = await readSource(page);

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openTableDoc(page, path, savedSource);
  await expect(page.locator("table.cm-table")).toBeVisible();
  expect(await colWidths(page)).toEqual(widthsBefore);
});

test("R-4 悬停列 pin 放大到 24px，点击边界 1 直插列", async ({ page }) => {
  await openTableDoc(
    page,
    "/tmp/table-refine-pin.md",
    ["| A | B |", "| --- | --- |", "| 1 | 2 |", "| 3 | 4 |"].join("\n"),
  );

  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();
  await wrap.hover();

  const pin = page.locator('.cm-table-pin[data-type="col"][data-col="1"]');
  await expect(pin).toHaveCount(1);
  // 用户①：默认隐藏（opacity 0），但热区仍在（可悬停）。
  await expect
    .poll(async () => pin.evaluate((el) => getComputedStyle(el).opacity))
    .toBe("0");
  const rest = (await pin.boundingBox())!;
  expect(rest.width).toBe(20);
  expect(rest.height).toBe(20);
  await pin.hover();
  await expect
    .poll(async () => pin.evaluate((el) => getComputedStyle(el).opacity))
    .toBe("1");
  await expect
    .poll(async () => pin.evaluate((el) => el.getBoundingClientRect().width))
    .toBe(24);

  const colsBefore = await table.locator("thead th").count();
  await pin.click();
  await expect(table.locator("thead th")).toHaveCount(colsBefore + 1);

  const headerTexts = await table.locator("thead th").allTextContents();
  expect(headerTexts[0]).toBe("A");
  expect(headerTexts[1]).toBe("");
  expect(headerTexts[2]).toBe("B");
});

test("R-5 整列删除走列条 + 删除入口，唯一一列无入口", async ({ page }) => {
  await openTableDoc(
    page,
    "/tmp/table-refine-delete.md",
    ["| A | B | C |", "| --- | --- | --- |", "| 1 | 2 | 3 |"].join("\n"),
  );

  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();
  await wrap.hover();

  await expect(page.locator(".cm-table-toolbar-delete")).toHaveCount(0);
  const colsBefore = await table.locator("thead th").count();

  await page.locator('.cm-table-col-bar[data-col="1"]').click();
  const del = page.locator(".cm-table-toolbar-delete");
  await expect(del).toHaveCount(1);
  await del.click();
  await expect(table.locator("thead th")).toHaveCount(colsBefore - 1);

  await openTableDoc(
    page,
    "/tmp/table-refine-last-col.md",
    "| A |\n| --- |\n| 1 |",
  );
  await wrap.hover();
  await page.locator('.cm-table-col-bar[data-col="0"]').click();
  await expect(page.locator(".cm-table-toolbar-delete")).toHaveCount(0);
});

test("R-6 默认宽度按内容、外框圆角与左右居中", async ({ page }) => {
  await openTableDoc(
    page,
    "/tmp/table-refine-geometry.md",
    [
      "| 关注点 | Quiet.md | Clairis 现状 | 可抄 |",
      "| --- | --- | --- | --- |",
      "| 块真相 | 块树（单一真相） | Lezer 树视图（Markdown 明文为真相） | 交互参数/边界行为；模型级重构不建议 |",
      '| 手柄 | 块行内同帧布局；20 型图标；空段→"+"；尾空段常驻 | ViewPlugin 全量重建 DOM；图标缺级 | 同帧行盒定位、hit 区域、图标表 |',
    ].join("\n"),
  );

  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();

  const info = await page.evaluate(() => {
    const wrap = document.querySelector(".cm-table-wrap") as HTMLElement;
    const table = document.querySelector("table.cm-table") as HTMLTableElement;
    const wr = wrap.getBoundingClientRect();
    const tr = table.getBoundingClientRect();
    const cs = getComputedStyle(table);
    const ths = table.querySelectorAll("th");
    const first = getComputedStyle(ths[0]);
    const last = getComputedStyle(ths[ths.length - 1]);
    const lastTd = table.querySelector("tbody tr:last-child td") as HTMLElement;
    return {
      cols: Array.from(table.querySelectorAll("colgroup col")).map((c) =>
        parseFloat((c as HTMLTableColElement).style.width),
      ),
      border: cs.borderTopWidth,
      radius: cs.borderTopLeftRadius,
      firstThRadius: first.borderTopLeftRadius,
      lastThRadius: last.borderTopRightRadius,
      lastTdBorderBottom: getComputedStyle(lastTd).borderBottomWidth,
      leftGap: Math.round(tr.left - wr.left),
      rightGap: Math.round(wr.right - tr.right),
    };
  });

  expect(info.cols.reduce((a, b) => a + b, 0)).toBe(100);
  expect(new Set(info.cols).size).toBeGreaterThan(1);
  expect(info.border).toBe("1px");
  expect(info.radius).toBe("6px");
  expect(info.firstThRadius).toBe("6px");
  expect(info.lastThRadius).toBe("6px");
  expect(info.lastTdBorderBottom).toBe("0px");
  expect(Math.abs(info.leftGap - info.rightGap)).toBeLessThanOrEqual(1);
});

test("R-7 默认列宽按最少行数优化：长列更宽、总高下降、零滚动条（#2176）", async ({
  page,
}) => {
  const long =
    "很长的病因文本很长的病因文本很长的病因文本很长的病因文本很长的病因文本";
  await openTableDoc(
    page,
    "/tmp/table-min-rows-widths.md",
    [
      "| # | 病因 | Quiet 的对应做法 |",
      "| --- | --- | --- |",
      `| 1 | ${long} | 短 |`,
      "| 2 | 另一个很长的病因描述另一个很长的病因描述 | 做法 |",
    ].join("\n"),
  );

  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();

  const read = () =>
    page.evaluate(() => {
      const t = document.querySelector("table.cm-table") as HTMLTableElement;
      const cols = Array.from(t.querySelectorAll("colgroup col")).map((c) =>
        parseFloat((c as HTMLTableColElement).style.width),
      );
      const wrapEl = document.querySelector(".cm-table-wrap") as HTMLElement;
      const ths = Array.from(t.querySelectorAll("thead th"));
      const rows = Array.from(t.querySelectorAll("tbody tr"));
      const cellLines = (cell: Element) =>
        Math.round(cell.getBoundingClientRect().height);
      const bodyHeights = rows.map((tr) =>
        Math.max(
          ...Array.from(tr.querySelectorAll("td")).map((td) => cellLines(td)),
        ),
      );
      return {
        cols,
        tableHeight: t.getBoundingClientRect().height,
        bodyHeights,
        colWidthPx: ths.map((th) => th.getBoundingClientRect().width),
        wrapScrollWidth: wrapEl.scrollWidth,
        wrapClientWidth: wrapEl.clientWidth,
        docScrollWidth: document.documentElement.scrollWidth,
        docClientWidth: document.documentElement.clientWidth,
      };
    });

  const got = await read();
  expect(got.cols.reduce((a, b) => a + b, 0)).toBe(100);
  // 序号短列（第 1 列）从不撑高任何行 → 压到接近最小占比（竟被撑宽即回归）。
  expect(got.cols[0]).toBeLessThanOrEqual(15);
  // 长文本列（第 2 列）明显宽于其余列。
  expect(got.cols[1]).toBeGreaterThan(got.cols[0]);
  expect(got.cols[1]).toBeGreaterThan(got.cols[2]);
  expect(got.colWidthPx[1]).toBeGreaterThan(got.colWidthPx[2]);

  // 同一张表改用均分列宽（34/33/33）时总高更大：默认策略确实为「最少行数」服务。
  await page.evaluate(() => {
    const t = document.querySelector("table.cm-table") as HTMLTableElement;
    const colgroup = t.querySelector("colgroup") as HTMLTableColElement;
    const even = [34, 33, 33];
    Array.from(colgroup.children).forEach((col, i) => {
      (col as HTMLTableColElement).style.width = `${even[i]}%`;
    });
  });
  const even = await read();
  expect(even.tableHeight).toBeGreaterThan(got.tableHeight);

  // 恢复默认列宽后仍无横向滚动条（零滚动条不变式）。
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openTableDoc(
    page,
    "/tmp/table-min-rows-widths.md",
    [
      "| # | 病因 | Quiet 的对应做法 |",
      "| --- | --- | --- |",
      `| 1 | ${long} | 短 |`,
      "| 2 | 另一个很长的病因描述另一个很长的病因描述 | 做法 |",
    ].join("\n"),
  );
  const restored = await read();
  expect(restored.wrapScrollWidth).toBeLessThanOrEqual(
    restored.wrapClientWidth,
  );
  expect(restored.docScrollWidth).toBeLessThanOrEqual(restored.docClientWidth);
});
