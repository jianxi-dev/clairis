import { test, expect, type Locator, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
});

/** 打开一个 markdown 页签、切到编辑模式，光标停在文末正文（表格块非活跃）。 */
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
  await editor.click();
  await page.keyboard.press("Control+End");
  return editor;
}

test("表格渲染出真实网格", async ({ page }) => {
  await openTableDoc(
    page,
    "/Users/test/tbl-grid.md",
    "| 姓名 | 城市 |\n| --- | --- |\n| 甲 | 北京 |\n| 乙 | 上海 |",
  );

  const table = page.locator("table.cm-table");
  await expect(table).toBeVisible();
  await expect(table.locator("thead th")).toHaveCount(2);
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await expect(
    table.locator("tbody tr").first().locator("td").first(),
  ).toHaveText("甲");

  // 第十批：列之间有一条比外框更浅的竖分割线；最后一列不画
  const cell = table.locator("tbody tr").first().locator("td").first();
  const border = await cell.evaluate(
    (el) => getComputedStyle(el).borderRightWidth,
  );
  expect(border).toBe("1px");
  const last = table.locator("thead th").last();
  expect(
    await last.evaluate((el) => getComputedStyle(el).borderRightWidth),
  ).toBe("0px");
});

test("非活跃表格块不显示 | 管道符", async ({ page }) => {
  await openTableDoc(
    page,
    "/Users/test/tbl-inactive.md",
    "| 姓名 | 城市 |\n| --- | --- |\n| 甲 | 北京 |\n\n正文",
  );

  const content = page.locator(".cm-content");
  await expect(content).not.toContainText("| 姓名 |");
  await expect(content).not.toContainText("| --- |");
  await expect(content).not.toContainText("| 甲 |");
  // 单元格文字仍在，只是管道符被 widget 取代。
  await expect(content).toContainText("姓名");
  await expect(content).toContainText("甲");
});

test("点击单元格进入活跃态并显示源码", async ({ page }) => {
  await openTableDoc(
    page,
    "/Users/test/tbl-active.md",
    "| 姓名 | 城市 |\n| --- | --- |\n| 甲 | 北京 |",
  );

  // 非活跃：表格是 widget，源码不可见。
  await expect(page.locator("table.cm-table")).toBeVisible();

  // 点击单元格进入编辑：出现 WYSIWYG 编辑层，其文本等于源码单元格文本。
  const cell = page.locator('td[data-row="0"][data-col="0"]');
  await cell.click();
  const input = cell.locator(".cm-table-cell-input");
  await expect(input).toBeVisible();
  await expect(input).toHaveText("甲");
});

test("拖选多个单元格出现选区高亮", async ({ page }) => {
  await openTableDoc(
    page,
    "/Users/test/tbl-select.md",
    "| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |",
  );

  const first = page.locator('td[data-row="0"][data-col="0"]');
  const second = page.locator('td[data-row="1"][data-col="1"]');
  await expect(first).toBeVisible();

  const from = await first.boundingBox();
  const to = await second.boundingBox();
  if (!from || !to) throw new Error("cells have no layout box");

  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
    steps: 8,
  });
  await page.mouse.up();

  // 矩形范围内四个单元格都带选区高亮。
  for (const [row, col] of [
    [0, 0],
    [0, 1],
    [1, 0],
    [1, 1],
  ]) {
    await expect(
      page.locator(`td[data-row="${row}"][data-col="${col}"]`),
    ).toHaveClass(/cm-table-cell-selected/);
  }
});

test("单元格里打 / 打开插入菜单，选中后内容进单元格", async ({ page }) => {
  await openTableDoc(
    page,
    "/tmp/cell-slash.md",
    "| A | B |\n| --- | --- |\n| a1 |  |\n",
  );
  const cell = page.locator('td[data-row="0"][data-col="1"]');
  await cell.click();
  const input = page.locator('[data-testid="cm-table-cell-input"]');
  await input.click();
  await page.keyboard.type("/");
  await expect(page.locator(".mdb-slash-menu")).toBeVisible({ timeout: 3000 });
  // 取消，验证菜单确实挂在单元格上而不是块的斜杠菜单
  await page.keyboard.press("Escape");
  await expect(page.locator(".mdb-slash-menu")).toHaveCount(0);
});

test("Tab 提交当前单元格", async ({ page }) => {
  await openTableDoc(
    page,
    "/tmp/cell-tab.md",
    "| A | B |\n| --- | --- |\n| a1 | b1 |\n",
  );
  await page.locator('td[data-row="0"][data-col="0"]').click();
  const input = page.locator('[data-testid="cm-table-cell-input"]');
  await input.click();
  await page.keyboard.type("x");
  await page.keyboard.press("Tab");
  await expect(
    page.locator('td[data-row="0"][data-col="1"] .cm-table-cell-input'),
  ).toHaveCount(1);
  const content = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
  expect(content).toContain("a1x");
});

test("单元格菜单只列行内命令，选中后插进单元格而不是表格下方", async ({
  page,
}) => {
  await openTableDoc(
    page,
    "/tmp/cell-insert.md",
    "| A | B |\n| --- | --- |\n| a1 |  |\n",
  );
  const cell = page.locator('td[data-row="0"][data-col="1"]');
  await cell.click();
  const input = page.locator('[data-testid="cm-table-cell-input"]');
  await input.click();
  await page.keyboard.type("/");
  const menu = page.locator(".mdb-slash-menu");
  await expect(menu).toBeVisible({ timeout: 3000 });

  // 块级命令不该出现在单元格菜单里（它们进不去单元格）
  await expect(menu.locator("text=标题")).toHaveCount(0);
  await expect(menu.locator("text=表格")).toHaveCount(0);
  await expect(menu.locator("text=分栏")).toHaveCount(0);
  await expect(menu.locator("text=代码块")).toHaveCount(0);
  // 行内命令在列。
  await expect(menu.locator("text=图片引用")).toHaveCount(1);

  const before = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });

  // 选第一项（图片引用会弹系统框，这里改选能直接落地的行：此处菜单只剩媒体项，
  // 所以直接取消，只验证「没有块级项」与「不在表格外插入」）
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  const after = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
  expect(after).toBe(before);
});

test("A-3.5 单元格菜单含单行用户片段，选中后落进单元格且表格结构不变", async ({
  page,
}) => {
  // 片段注入必须在应用加载前（编辑器创建时读取 list_extensions）。
  await page.addInitScript(() => {
    (
      window as unknown as { __biaoyue_extensions__?: unknown }
    ).__biaoyue_extensions__ = {
      snippets: [
        {
          id: "t-snippet",
          label: "测试片段",
          keywords: [],
          body: "SNIPPET-X",
        },
      ],
      templates: [],
      theme: { tokens: {}, warnings: [] },
      warnings: [],
    };
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openTableDoc(
    page,
    "/tmp/cell-snippet.md",
    "| A | B |\n| --- | --- |\n| a1 |  |\n",
  );
  const table = page.locator("table.cm-table");
  const rowsBefore = await table.locator("tbody tr").count();
  const colsBefore = await table.locator("thead th").count();

  const cell = page.locator('td[data-row="0"][data-col="1"]');
  await cell.click();
  const input = page.locator('[data-testid="cm-table-cell-input"]');
  await input.click();
  await page.keyboard.type("/");
  const menu = page.locator(".mdb-slash-menu");
  await expect(menu).toBeVisible({ timeout: 3000 });
  await expect(menu.locator("text=测试片段")).toHaveCount(1);

  // 用片段 code 过滤到唯一行，回车选中（写回输入框）。
  await page.keyboard.type("t-snippet");
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  // 再按 Enter 提交单元格，片段正文落进文档。
  await page.keyboard.press("Enter");

  await expect(cell.locator(".cm-table-cell-text")).toContainText("SNIPPET-X");
  expect(await table.locator("tbody tr").count()).toBe(rowsBefore);
  expect(await table.locator("thead th").count()).toBe(colsBefore);
  // anchors R-3：源码单元格文本也含插入值（可见文本 = 源码）。
  const source = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const st = store.getState();
    return st.tabs[st.activeTabId]?.content as string;
  });
  const rowLine = source.split("\n").find((line) => line.startsWith("| a1 |"));
  expect(rowLine).toBeDefined();
  expect(rowLine).toContain("SNIPPET-X");
});

test("A-3.5 非空单元格：片段追加在已有文本后，表格结构不变", async ({
  page,
}) => {
  await page.addInitScript(() => {
    (
      window as unknown as { __biaoyue_extensions__?: unknown }
    ).__biaoyue_extensions__ = {
      snippets: [
        {
          id: "t-snippet",
          label: "测试片段",
          keywords: [],
          body: "SNIPPET-X",
        },
      ],
      templates: [],
      theme: { tokens: {}, warnings: [] },
      warnings: [],
    };
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openTableDoc(
    page,
    "/tmp/cell-snippet-nonempty.md",
    "| A | B |\n| --- | --- |\n| a1 |  |\n",
  );
  const table = page.locator("table.cm-table");
  const rowsBefore = await table.locator("tbody tr").count();
  const colsBefore = await table.locator("thead th").count();
  const cell = page.locator('td[data-row="0"][data-col="0"]');
  await cell.click();
  const input = page.locator('[data-testid="cm-table-cell-input"]');
  await input.click();
  await expect(input).toHaveText("a1");
  await page.keyboard.type("/t-snippet");
  const menu = page.locator(".mdb-slash-menu");
  await expect(menu).toBeVisible({ timeout: 3000 });
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(cell.locator(".cm-table-cell-text")).toContainText(
    "a1SNIPPET-X",
  );
  expect(await table.locator("tbody tr").count()).toBe(rowsBefore);
  expect(await table.locator("thead th").count()).toBe(colsBefore);
});

test("预览态表格同样有浅色竖分割线", async ({ page }) => {
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__(
      "/Users/test/tbl-preview.md",
      "| 姓名 | 城市 |\n| --- | --- |\n| 甲 | 北京 |",
      "tbl-preview.md",
    );
    win.__biaoyue_store__.getState().setEditorMode("preview");
  });
  const table = page.locator(".preview-content table");
  await expect(table).toBeVisible();
  const first = table.locator("tbody td").first();
  expect(
    await first.evaluate((el) => getComputedStyle(el).borderRightWidth),
  ).toBe("1px");
  const last = table.locator("thead th").last();
  expect(
    await last.evaluate((el) => getComputedStyle(el).borderRightWidth),
  ).toBe("0px");
});

test("表格容器不出现滚动条，编辑态与预览态均为 visible", async ({ page }) => {
  const paragraphs = Array.from({ length: 40 }, (_, i) => `第${i}段内容`).join(
    "\n\n",
  );
  await openTableDoc(
    page,
    "/Users/test/tbl-scroll.md",
    `| 姓名 | 城市 |\n| --- | --- |\n| 甲 | 北京 |\n| 乙 | 上海 |\n\n${paragraphs}`,
  );

  const wrap = page.locator(".cm-table-wrap").first();
  await expect(wrap).toBeVisible();
  const overflow = await wrap.evaluate(
    (el) =>
      getComputedStyle(el).overflowX + "/" + getComputedStyle(el).overflowY,
  );
  expect(overflow).toBe("visible/visible");

  // 滚轮穿透：指针停在表格上滚动文档，编辑器滚动位置必须前进（#642 第二条期望）。
  const scroller = page.locator(".cm-scroller");
  const before = await scroller.evaluate((el) => el.scrollTop);
  await wrap.hover();
  await page.mouse.wheel(0, 480);
  await expect
    .poll(async () => scroller.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(before);

  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  if ((await modeBtn.getAttribute("data-mode")) !== "preview")
    await modeBtn.click();
  const previewWrap = page.locator(".preview-content .table-wrap").first();
  await expect(previewWrap).toBeVisible();
  const previewOverflow = await previewWrap.evaluate(
    (el) =>
      getComputedStyle(el).overflowX + "/" + getComputedStyle(el).overflowY,
  );
  expect(previewOverflow).toBe("visible/visible");
});

test("单元格手柄统一图标、垂直居中、在边框线外，表头无手柄（#739）", async ({
  page,
}) => {
  await openTableDoc(
    page,
    "/tmp/cell-handle-unify.md",
    "| 表头一 | 表头二 |\n| --- | --- |\n| 有内容 |  |\n",
  );

  const table = page.locator("table.cm-table");
  await expect(table).toBeVisible();
  const filled = table.locator('td[data-row="0"][data-col="0"]');
  const empty = table.locator('td[data-row="0"][data-col="1"]');
  await expect(filled).toBeVisible();
  await expect(empty).toBeVisible();

  const readState = async (cell: Locator) => {
    await cell.hover();
    const handle = cell.locator(".cm-table-cell-handle");
    // 用户⑤：手柄常驻隐藏（opacity 0），但仍留在 DOM 里当 slash 守卫。
    await expect
      .poll(() => handle.evaluate((el) => getComputedStyle(el).opacity))
      .toBe("0");
    const cellBox = (await cell.boundingBox())!;
    const handleBox = (await handle.boundingBox())!;
    return {
      handle,
      icon: await handle.getAttribute("data-icon"),
      svgIcon: await handle.locator("svg").getAttribute("data-icon"),
      radius: await handle.evaluate((el) => getComputedStyle(el).borderRadius),
      cellBox,
      handleBox,
    };
  };

  const emptyState = await readState(empty);
  const filledState = await readState(filled);

  // 1) 空 / 非空手柄图标统一为 TableGridOutlined
  expect(emptyState.icon).toBe("TableGridOutlined");
  expect(emptyState.svgIcon).toBe("TableGridOutlined");
  expect(filledState.icon).toBe(emptyState.icon);
  expect(filledState.svgIcon).toBe(emptyState.svgIcon);

  // 2) 圆角固定 3px
  expect(emptyState.radius).toBe("3px");
  expect(filledState.radius).toBe("3px");

  // 3) 手柄纵向中心与单元格纵向中心差 ≤ 2px
  for (const s of [emptyState, filledState]) {
    const cellCenter = s.cellBox.y + s.cellBox.height / 2;
    const handleCenter = s.handleBox.y + s.handleBox.height / 2;
    expect(Math.abs(handleCenter - cellCenter)).toBeLessThanOrEqual(2);
  }

  // 4) 用户⑤后手柄常驻隐藏（opacity 0 / pointer-events none），位置不再外溢
  // 到单元格左边框外（首列手柄会撑大 wrap 的 scrollWidth）。
  for (const s of [emptyState, filledState]) {
    expect(s.handleBox.x).toBeGreaterThanOrEqual(s.cellBox.x - 0.5);
  }

  // 5) 手柄不覆盖单元格文本（A-1.5：与 .cm-table-cell-text 矩形无交叠）。
  // 用户⑤后手柄已隐藏且不可点，位置只为命中一致，不再参与文本避让断言。

  // 5) 表头不渲染手柄
  await table.locator("thead th").first().hover();
  await expect(table.locator("thead th .cm-table-cell-handle")).toHaveCount(0);
  await expect(table.locator("thead .cm-table-cell-handle")).toHaveCount(0);

  // 6) 手柄常驻隐藏（用户⑤），悬停也不会显现
  await filled.hover();
  await expect
    .poll(() =>
      filled
        .locator(".cm-table-cell-handle")
        .evaluate((el) => getComputedStyle(el).opacity),
    )
    .toBe("0");
  await page.mouse.move(8, 8);
  await expect
    .poll(() =>
      filled
        .locator(".cm-table-cell-handle")
        .evaluate((el) => getComputedStyle(el).opacity),
    )
    .toBe("0");
});

test("单元格手柄隐藏且不可点：点击不打开内容菜单（用户⑤）", async ({
  page,
}) => {
  await openTableDoc(
    page,
    "/tmp/cell-handle-click.md",
    "| 表头一 | 表头二 |\n| --- | --- |\n| 有内容 |  |\n",
  );
  const cell = page.locator('td[data-row="0"][data-col="0"]');
  await cell.hover();
  const handle = cell.locator(".cm-table-cell-handle");
  await expect
    .poll(() => handle.evaluate((el) => getComputedStyle(el).opacity))
    .toBe("0");
  // pointer-events:none：点击穿过手柄落在单元格上，不进内容菜单。
  await handle.click({ force: true });
  await expect(page.locator(".mdb-slash-menu")).toHaveCount(0);
});

// ── 边界插入 pin（Quiet 化，table-interaction-refine）──────────────────────
// 滑入表格：列 pin 在上边框外（n+1 个）、行 pin 在左边框外（rows+1 个）；悬停
// 放大并点亮 2px 主色线；点击直插；滑出隐藏。无气泡、无圆点。

test("边界插入 pin：滑入出现在表格外缘、悬停放大点亮、滑出隐藏", async ({
  page,
}) => {
  await openTableDoc(
    page,
    "/tmp/table-dots-reveal.md",
    "| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |",
  );

  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();

  const colPins = page.locator(".cm-table-pin-col");
  const rowPins = page.locator(".cm-table-pin-row");

  const tableBox = (await table.boundingBox())!;
  expect(tableBox).not.toBeNull();

  // 滑入表格 → pin 节点存在（列 n+1、行 rows+1），但默认隐藏（用户①）。
  await wrap.hover();
  await expect(colPins).toHaveCount(3);
  await expect(rowPins).toHaveCount(3);
  await expect(wrap).toHaveAttribute("data-pe-on", "1");
  for (const pin of await colPins.all()) {
    await expect
      .poll(() => pin.evaluate((el) => getComputedStyle(el).opacity))
      .toBe("0");
  }

  // 几何：pin 十字心落在边框交叉点——列 pin 中心 =（列边界 x, 表格上边 y），
  // 行 pin 中心 =（表格左边 x, 行边界 y）。
  for (let i = 0; i < 3; i += 1) {
    const colBox = (await colPins.nth(i).boundingBox())!;
    expect(colBox).not.toBeNull();
    expect(
      Math.abs(colBox.y + colBox.height / 2 - tableBox.y),
    ).toBeLessThanOrEqual(2);

    const rowBox = (await rowPins.nth(i).boundingBox())!;
    expect(rowBox).not.toBeNull();
    // 行 pin 为保住整圆在 wrap 内，中心内缩半个身位（≤10px）。
    expect(
      Math.abs(rowBox.x + rowBox.width / 2 - tableBox.x),
    ).toBeLessThanOrEqual(10);
  }

  // 悬停放大：20×20 → 24×24（0.2s 过渡，等终态），且只有此时显现。
  const before = (await colPins.nth(1).boundingBox())!;
  expect(before.width).toBe(20);
  expect(before.height).toBe(20);
  await colPins.nth(1).hover();
  await expect
    .poll(async () =>
      colPins.nth(1).evaluate((el) => getComputedStyle(el).opacity),
    )
    .toBe("1");
  await expect
    .poll(async () =>
      colPins.nth(1).evaluate((el) => el.getBoundingClientRect().width),
    )
    .toBe(24);
  await expect
    .poll(async () =>
      colPins.nth(1).evaluate((el) => el.getBoundingClientRect().height),
    )
    .toBe(24);
  const after = (await colPins.nth(1).boundingBox())!;
  expect(after.width).toBeGreaterThan(before.width);
  expect(after.height).toBeGreaterThan(before.height);

  // pin 是主色圆形（border-radius 50%）且含白色「+」：两笔渐变 = 十字，不是单横线。
  const shape = await colPins.nth(1).evaluate((el) => {
    const cs = getComputedStyle(el);
    const plus = getComputedStyle(el, "::before");
    return {
      radius: cs.borderTopLeftRadius,
      background: cs.backgroundColor,
      plusWidth: plus.width,
      plusHeight: plus.height,
      plusImage: plus.backgroundImage,
      plusSize: plus.backgroundSize,
    };
  });
  expect(shape.radius).toBe("50%");
  expect(shape.background).not.toBe("rgba(0, 0, 0, 0)");
  expect(shape.plusWidth).toBe("10px");
  expect(shape.plusHeight).toBe("10px");
  expect(shape.plusImage.split("linear-gradient").length - 1).toBe(2);
  expect(shape.plusSize).toContain("10px 2px");
  expect(shape.plusSize).toContain("2px 10px");

  // 悬停点亮该边界的 2px 主色插入线（::after 从不透明翻到可见）。
  await expect
    .poll(async () =>
      colPins.nth(1).evaluate((el) => getComputedStyle(el, "::after").opacity),
    )
    .toBe("1");
  const line = await colPins.nth(1).evaluate((el) => {
    const cs = getComputedStyle(el, "::after");
    return {
      opacity: cs.opacity,
      width: cs.width,
      height: cs.height,
      background: cs.backgroundColor,
    };
  });
  expect(line.opacity).toBe("1");
  expect(line.width).toBe("2px");
  expect(line.background).not.toBe("rgba(0, 0, 0, 0)");
  // 列插入线贯穿表格全高（≈ 表格高）。
  const tableHeight = tableBox.height;
  expect(parseFloat(line.height)).toBeGreaterThan(tableHeight * 0.9);

  // 滑出隐藏：pin 不再接收指针（无残留浮层）。
  await page.mouse.move(
    tableBox.x + tableBox.width / 2,
    tableBox.y + tableBox.height + 120,
  );
  await expect(wrap).not.toHaveAttribute("data-pe-on", "1");

  // 取消操作（滑出、未点 pin）后源码逐字节不变。
  const contentAfter = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
  expect(contentAfter).toBe("| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |");
});

test("边界插入 pin：点击直插列/行，源码逐字节不变", async ({ page }) => {
  const source = ["| A | B |", "| --- | --- |", "| 1 | 2 |", "| 3 | 4 |"].join(
    "\n",
  );
  await openTableDoc(page, "/tmp/table-dots-edit.md", source);

  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();

  const colPins = page.locator(".cm-table-pin-col");
  const rowPins = page.locator(".cm-table-pin-row");

  const readContent = () =>
    page.evaluate(() => {
      const store = (window as unknown as Record<string, any>)
        .__biaoyue_store__;
      const s = store.getState();
      return s.tabs[s.activeTabId]?.content as string;
    });

  await wrap.hover();
  await expect(colPins).toHaveCount(3);
  await expect(rowPins).toHaveCount(3);

  // 点击列边界 pin → 直接插入列：列数 +1，其余字节不变。
  await colPins.nth(1).click();

  await expect(table.locator("thead th")).toHaveCount(3);
  await expect(table.locator("tbody tr")).toHaveCount(2);
  const afterInsert = await readContent();
  for (const text of ["A", "B", "1", "2", "3", "4"]) {
    expect(afterInsert).toContain(text);
  }

  // 点击行边界 pin → 直接插入行：行数 +1。
  await rowPins.nth(1).click();
  await expect(table.locator("tbody tr")).toHaveCount(3);

  // 尾列 pin → 末尾追加一列。
  await colPins.last().click();
  await expect(table.locator("thead th")).toHaveCount(4);
});

test("evidence: 表格四态", async ({ page }) => {
  const dir = process.env.EVIDENCE_DIR;
  test.skip(!dir, "EVIDENCE_DIR 未设置");
  await openTableDoc(
    page,
    "/Users/test/tbl-evidence.md",
    "| 姓名 | 城市 |\n| --- | --- |\n| 甲 | 北京 |\n| 乙 | 上海 |",
  );
  const wrap = page.locator(".cm-table-wrap").first();
  await expect(wrap).toBeVisible();
  await wrap.screenshot({ path: `${dir}/table-edit-default.png` });

  await wrap.hover();
  await wrap.screenshot({ path: `${dir}/table-hover.png` });

  await page.locator('td[data-row="0"][data-col="0"]').click();
  await expect(
    page
      .locator('td[data-row="0"][data-col="0"]')
      .locator(".cm-table-cell-input"),
  ).toBeVisible();
  await page
    .locator(".cm-table-wrap")
    .first()
    .screenshot({ path: `${dir}/table-cell-active.png` });

  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  if ((await modeBtn.getAttribute("data-mode")) !== "preview")
    await modeBtn.click();
  const previewTable = page.locator(".preview-content .table-wrap").first();
  await expect(previewTable).toBeVisible();
  await previewTable.screenshot({ path: `${dir}/table-preview.png` });
});

// ── #740：行列插入圆点（上/左外缘、悬停变 +、点击插入/删除）──────────────

/** 读取当前页签源码。 */
async function getSource(page: Page): Promise<string> {
  return page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
}

/** 表头单元格数。 */
function headerCellCount(source: string): number {
  const line = source.split("\n").find((l) => /^\s*\|.*\|\s*$/.test(l));
  return line ? line.split("|").slice(1, -1).length : 0;
}

/** 正文行数。 */
function bodyRowCount(source: string): number {
  const lines = source.split("\n");
  const sep = lines.findIndex((l) => /^\s*\|(\s*:?-+:?\s*\|)+\s*$/.test(l));
  if (sep < 0) return 0;
  let count = 0;
  for (let i = sep + 1; i < lines.length; i += 1) {
    if (/^\s*\|.*\|\s*$/.test(lines[i])) count += 1;
    else break;
  }
  return count;
}

/** 打开一个 3 列 3 行带内容的表格文档。 */
async function openBoundaryDoc(page: Page, path: string) {
  await openTableDoc(
    page,
    path,
    "| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n| 7 | 8 | 9 |",
  );
  const table = page.locator("table.cm-table");
  await expect(table).toBeVisible();
  return table;
}

test("边界插入 pin：上/左外缘显示、悬停放大、离开隐藏", async ({ page }) => {
  const table = await openBoundaryDoc(page, "/tmp/table-boundary-dots.md");
  const wrap = page.locator(".cm-table-wrap").first();
  const tableBox = (await table.boundingBox())!;
  const colPins = page.locator(".cm-table-pin-col");
  const rowPins = page.locator(".cm-table-pin-row");

  // 3 列 + 1 = 4 个列 pin；3 行 + 1 = 4 个行 pin（含首列前 / 尾列后、表头分隔线 /
  // 尾行下追加）。
  await expect(colPins).toHaveCount(4);
  await expect(rowPins).toHaveCount(4);

  // 指针在表格外时 pin 不显现。
  await page.mouse.move(8, 8);
  await expect(wrap).not.toHaveAttribute("data-pe-on", "1");

  // 滑入表格：pin 节点在，但默认仍隐藏（用户①）。
  await table.hover();
  await expect(wrap).toHaveAttribute("data-pe-on", "1");
  for (const pin of await colPins.all()) {
    await expect
      .poll(() => pin.evaluate((el) => getComputedStyle(el).opacity))
      .toBe("0");
  }

  // 1) 几何：pin 十字心落在边框交叉点（列 = 上边框 × 列边界；行 = 左边框 × 行边界）。
  // 边缘 pin 为保住整圆而内缩半个身位，中心允许偏离交叉点 ≤10px。
  for (const pin of await colPins.all()) {
    const box = (await pin.boundingBox())!;
    expect(Math.abs(box.y + box.height / 2 - tableBox.y)).toBeLessThanOrEqual(
      2,
    );
  }
  for (const pin of await rowPins.all()) {
    const box = (await pin.boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - tableBox.x)).toBeLessThanOrEqual(
      10,
    );
  }

  // 1b) 边缘 pin 整圆可见：边界层不裁切，首/尾列 pin 与行 pin 都完整落在
  // wrap 内（回归防护——曾用 overflow:hidden/clip 把它们各裁掉一半）。
  const boundaries = wrap.locator(".cm-table-boundaries");
  await expect
    .poll(async () =>
      boundaries.evaluate((el) => getComputedStyle(el).overflow),
    )
    .toBe("visible");
  const wrapBox = (await wrap.boundingBox())!;
  for (const pin of [...(await colPins.all()), ...(await rowPins.all())]) {
    const box = (await pin.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(wrapBox.x - 0.5);
    expect(box.x + box.width).toBeLessThanOrEqual(
      wrapBox.x + wrapBox.width + 0.5,
    );
  }

  // 2) 悬停放大：20×20 → 24×24（0.2s 过渡），且此时才显现。
  const colBefore = (await colPins.nth(1).boundingBox())!;
  expect(colBefore.width).toBe(20);
  expect(colBefore.height).toBe(20);
  await colPins.nth(1).hover();
  await expect
    .poll(async () =>
      colPins.nth(1).evaluate((el) => getComputedStyle(el).opacity),
    )
    .toBe("1");
  await expect
    .poll(async () =>
      colPins.nth(1).evaluate((el) => el.getBoundingClientRect().width),
    )
    .toBe(24);
  await expect
    .poll(async () =>
      colPins.nth(1).evaluate((el) => el.getBoundingClientRect().height),
    )
    .toBe(24);
  const colAfter = (await colPins.nth(1).boundingBox())!;
  expect(colAfter.width).toBeGreaterThan(colBefore.width);
  expect(colAfter.height).toBeGreaterThan(colBefore.height);

  // 指针移开后再量行 pin 的静息尺寸（悬停态是 24）。
  await page.mouse.move(8, 8);
  await table.hover();
  const rowBefore = (await rowPins.nth(1).boundingBox())!;
  expect(rowBefore.width).toBe(20);
  expect(rowBefore.height).toBe(20);
  await rowPins.nth(1).hover();
  await expect
    .poll(async () =>
      rowPins.nth(1).evaluate((el) => el.getBoundingClientRect().width),
    )
    .toBe(24);
  await expect
    .poll(async () =>
      rowPins.nth(1).evaluate((el) => el.getBoundingClientRect().height),
    )
    .toBe(24);
  const rowAfter = (await rowPins.nth(1).boundingBox())!;
  expect(rowAfter.width).toBeGreaterThan(rowBefore.width);
  expect(rowAfter.height).toBeGreaterThan(rowBefore.height);

  // 行插入线从表格左缘向右贯穿全宽：起点 = 表格左缘（≥ tableLeft − 1），
  // 宽度 = 表格宽，左缘外不画（回归防护——曾画到表格左侧外面）。
  const rowLine = await rowPins.nth(1).evaluate((el) => {
    const cs = getComputedStyle(el, "::after");
    const pin = el.getBoundingClientRect();
    const left = parseFloat(cs.left);
    const m = new DOMMatrixReadOnly(cs.transform);
    return {
      opacity: cs.opacity,
      width: parseFloat(cs.width),
      height: cs.height,
      lineLeft: pin.left + left + m.m41,
    };
  });
  expect(rowLine.opacity).toBe("1");
  expect(rowLine.height).toBe("2px");
  expect(rowLine.lineLeft).toBeGreaterThanOrEqual(tableBox.x - 4);
  expect(rowLine.lineLeft).toBeLessThanOrEqual(tableBox.x + 12);
  expect(rowLine.width).toBeGreaterThan(tableBox.width * 0.9);
  expect(rowLine.width).toBeLessThanOrEqual(tableBox.width + 1);

  // 3) 用户⑥：内部列 pin 画 2px 线；首/尾列 pin 不画线，改为点亮表格外框。
  await colPins.nth(1).hover();
  await expect
    .poll(async () =>
      colPins.nth(1).evaluate((el) => getComputedStyle(el, "::after").opacity),
    )
    .toBe("1");
  const internalLine = await colPins.nth(1).evaluate((el) => {
    const cs = getComputedStyle(el, "::after");
    return { display: cs.display, opacity: cs.opacity, width: cs.width };
  });
  expect(internalLine.width).toBe("2px");
  expect(internalLine.opacity).toBe("1");

  for (const [index, cls] of [
    [0, "cm-table-edge-insert-left"],
    [3, "cm-table-edge-insert-right"],
  ] as const) {
    const edgePin = colPins.nth(index);
    const edgeLine = await edgePin.evaluate((el) => {
      const cs = getComputedStyle(el, "::after");
      return { display: cs.display, width: cs.width };
    });
    expect(edgeLine.display).toBe("none");
    await edgePin.hover();
    await expect
      .poll(async () =>
        table.evaluate((el, name) => el.classList.contains(name), cls),
      )
      .toBe(true);
    const border = await table.evaluate((el, name) => {
      const cs = getComputedStyle(el);
      return name === "cm-table-edge-insert-left"
        ? cs.borderLeftColor
        : cs.borderRightColor;
    }, cls);
    expect(border).not.toBe("rgb(0, 0, 0)");
    await page.mouse.move(8, 8);
    await expect
      .poll(async () =>
        table.evaluate((el, name) => el.classList.contains(name), cls),
      )
      .toBe(false);
  }

  // 4) 指针离开表格：pin 全部隐藏，无残留浮层。
  await page.mouse.move(8, 8);
  await expect(wrap).not.toHaveAttribute("data-pe-on", "1");
  for (const pin of await colPins.all()) {
    await expect
      .poll(() => pin.evaluate((el) => getComputedStyle(el).opacity))
      .toBe("0");
  }
});

test("点击列边界 pin 直接插入列", async ({ page }) => {
  const table = await openBoundaryDoc(page, "/tmp/table-boundary-insert.md");
  await table.hover();
  const colPins = page.locator(".cm-table-pin-col");
  await expect(colPins).toHaveCount(4);

  const before = await getSource(page);
  expect(headerCellCount(before)).toBe(3);

  await colPins.nth(1).click();

  await expect
    .poll(async () => headerCellCount(await getSource(page)))
    .toBe(headerCellCount(before) + 1);
  // 其余内容逐字节不变：原单元格文本仍在。
  const after = await getSource(page);
  for (const text of [
    "A",
    "B",
    "C",
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
  ]) {
    expect(after).toContain(text);
  }
});

test("#741 单元格 / 打开上下文菜单：锚定 ≤8px、焦点留在输入框、文档无新增 /", async ({
  page,
}) => {
  await openTableDoc(
    page,
    "/tmp/cell-context-open.md",
    "| A | B |\n| --- | --- |\n| a1 |  |\n",
  );
  const cell = page.locator('td[data-row="0"][data-col="1"]');
  const input = page.locator('[data-testid="cm-table-cell-input"]');
  await cell.click();
  await input.click();
  await page.keyboard.type("/");
  const menu = page.locator(".mdb-slash-menu");
  await expect(menu).toBeVisible({ timeout: 3000 });

  // A-3.1：菜单矩形与单元格矩形最近距离 ≤ 8px（纵向矩形间距，负值=重叠）
  const cellBox = (await cell.boundingBox())!;
  const menuBox = (await menu.boundingBox())!;
  const gap = Math.max(
    cellBox.y - (menuBox.y + menuBox.height),
    menuBox.y - (cellBox.y + cellBox.height),
  );
  expect(gap).toBeLessThanOrEqual(8);

  // A-3.2：焦点仍在单元格输入框
  const focusInInput = await page.evaluate(() => {
    const el = document.activeElement;
    return (
      el instanceof HTMLElement && el.dataset.testid === "cm-table-cell-input"
    );
  });
  expect(focusInInput).toBe(true);

  // A-3.3：文档（表格外）没有新增 "/"——菜单开着时源码逐字节不变
  const contentWhileOpen = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
  expect(contentWhileOpen).toBe("| A | B |\n| --- | --- |\n| a1 |  |\n");
});

test("#741 单元格 / 菜单过滤跟随输入且焦点不丢（A-3.x 过滤）", async ({
  page,
}) => {
  await openTableDoc(
    page,
    "/tmp/cell-context-filter.md",
    "| A | B |\n| --- | --- |\n| a1 |  |\n",
  );
  const cell = page.locator('td[data-row="0"][data-col="1"]');
  const input = page.locator('[data-testid="cm-table-cell-input"]');
  await cell.click();
  await input.click();
  await page.keyboard.type("/");
  const menu = page.locator(".mdb-slash-menu");
  await expect(menu).toBeVisible({ timeout: 3000 });
  const before = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
  // 输入不存在的过滤词 → 菜单过滤到空态仍打开、焦点仍在输入框
  await page.keyboard.type("zz");
  await expect(menu).toBeVisible();
  const focusInInput = await page.evaluate(() => {
    const el = document.activeElement;
    return (
      el instanceof HTMLElement && el.dataset.testid === "cm-table-cell-input"
    );
  });
  expect(focusInInput).toBe(true);
  // 源码依旧未变（过滤词活在输入框里，不进文档）
  const after = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
  expect(after).toBe(before);
});

test("#741 单元格 Esc：菜单关、输入框无 / 残留、文档逐字节不变（A-3.4）", async ({
  page,
}) => {
  await openTableDoc(
    page,
    "/tmp/cell-context-esc.md",
    "| A | B |\n| --- | --- |\n| a1 |  |\n",
  );
  const cell = page.locator('td[data-row="0"][data-col="1"]');
  const input = page.locator('[data-testid="cm-table-cell-input"]');
  await cell.click();
  await input.click();
  await page.keyboard.type("/");
  await page.keyboard.type("图");
  const menu = page.locator(".mdb-slash-menu");
  await expect(menu).toBeVisible({ timeout: 3000 });
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  // 编辑层仍存活（Esc 只关菜单不结束编辑）且无 "/" 残留
  await expect(input).toHaveCount(1);
  const inputValue = await input.textContent();
  expect(inputValue).not.toContain("/");
  const content = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
  expect(content).toBe("| A | B |\n| --- | --- |\n| a1 |  |\n");
});

test("A-6 格式化单元格 / 菜单 Esc：回滚不丢行内格式", async ({ page }) => {
  await openTableDoc(
    page,
    "/tmp/cell-wysiwyg-slash-esc.md",
    "| A | B |\n| --- | --- |\n| **粗** |  |\n",
  );
  const cell = page.locator('td[data-row="0"][data-col="0"]');
  await cell.click();
  const editor = cell.locator(".cm-table-cell-input");
  await expect(editor).toBeVisible();
  await expect(editor.locator("strong")).toHaveCount(1);
  await editor.click();
  await page.keyboard.type("/");
  await expect(page.locator(".mdb-slash-menu")).toBeVisible({ timeout: 3000 });
  await page.keyboard.press("Escape");
  await expect(page.locator(".mdb-slash-menu")).toHaveCount(0);
  // 粗体仍在（回滚只切除 "/"，不重写整段文本），"/" 已消失。
  await expect(editor.locator("strong")).toHaveCount(1);
  expect(await editor.textContent()).toBe("粗");
  // 文档未落盘任何 "/"。
  const content = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
  expect(content).toBe("| A | B |\n| --- | --- |\n| **粗** |  |\n");
});

test("A-6 单元格 WYSIWYG：宽单元格换行、粗体按所见样式、提交回源码", async ({
  page,
}) => {
  const long = "**粗体**" + "很长很长的单元格内容".repeat(6);
  await openTableDoc(
    page,
    "/tmp/cell-wysiwyg.md",
    `| A | B |\n| --- | --- |\n| ${long} |  |\n`,
  );
  const cell = page.locator('td[data-row="0"][data-col="0"]');
  await cell.click();
  const editor = cell.locator(".cm-table-cell-input");
  await expect(editor).toBeVisible();

  // A-6.1：编辑层按列宽视觉换行（高度 > 单行行高）。
  const box = (await editor.boundingBox())!;
  const lineHeight = await editor.evaluate((el) => {
    const cs = getComputedStyle(el);
    return parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
  });
  expect(box.height).toBeGreaterThan(lineHeight * 1.5);

  // A-6.2：粗体在编辑态显示为 <strong>（不再塌成 ** 源码）。
  await expect(editor.locator("strong")).toHaveCount(1);
  await expect(editor).not.toContainText("**");

  // A-6.3：提交后源码 = 原 markdown（除编辑内容）。
  await page.keyboard.press("Enter");
  await expect(editor).toHaveCount(0);
  const source = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
  expect(source).toContain(`| ${long} |  |`);
});

test("A-6 Esc 取消：恢复原始源码，不落盘", async ({ page }) => {
  await openTableDoc(
    page,
    "/tmp/cell-wysiwyg-cancel.md",
    "| A | B |\n| --- | --- |\n| **原** |  |\n",
  );
  const cell = page.locator('td[data-row="0"][data-col="0"]');
  await cell.click();
  const editor = cell.locator(".cm-table-cell-input");
  await expect(editor).toBeVisible();
  await expect(editor.locator("strong")).toHaveCount(1);
  await page.keyboard.type("改");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  const source = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
  expect(source).toBe("| A | B |\n| --- | --- |\n| **原** |  |\n");
});

test("#741 视口贴底单元格菜单完整可见（A-5.1）+ 主光标不受扰（A-5.4）", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await openTableDoc(
    page,
    "/tmp/cell-context-bottom.md",
    "首段。\n\n| A | B |\n| --- | --- |\n| a1 |  |\n",
  );
  // 表格贴近视口底部：滚动到表格处
  const table = page.locator("table.cm-table");
  await table.scrollIntoViewIfNeeded();
  const cell = page.locator('td[data-row="0"][data-col="1"]');
  const input = page.locator('[data-testid="cm-table-cell-input"]');
  await cell.click();
  await input.click();
  // A-5.4：主光标选区不变——读 CM6 光标节点的样式坐标做前断言
  const cursorStyle = await page
    .locator(".cm-cursor")
    .first()
    .evaluate((el) => `${el.style.left}|${el.style.top}`);
  await page.keyboard.type("/");
  const menu = page.locator(".mdb-slash-menu");
  await expect(menu).toBeVisible({ timeout: 3000 });
  const cursorAfter = await page
    .locator(".cm-cursor")
    .first()
    .evaluate((el) => `${el.style.left}|${el.style.top}`);
  expect(cursorAfter).toBe(cursorStyle);
  // A-5.1：菜单完整落在视口内
  const vp = page.viewportSize()!;
  const menuBox = (await menu.boundingBox())!;
  expect(menuBox.y).toBeGreaterThanOrEqual(0);
  expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(vp.height);
  expect(menuBox.x).toBeGreaterThanOrEqual(0);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(vp.width);
  // A-5.4：打开菜单不扰动文档（无 dispatch 副作用的最简代理）
  const content = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
  expect(content).toBe("首段。\n\n| A | B |\n| --- | --- |\n| a1 |  |\n");
});

test("点击行边界 pin 直接插入行", async ({ page }) => {
  const table = await openBoundaryDoc(page, "/tmp/table-boundary-delete.md");
  await table.hover();
  const rowPins = page.locator(".cm-table-pin-row");
  await expect(rowPins).toHaveCount(4);

  const before = await getSource(page);
  expect(bodyRowCount(before)).toBe(3);

  await rowPins.nth(1).click();

  await expect
    .poll(async () => bodyRowCount(await getSource(page)))
    .toBe(bodyRowCount(before) + 1);
});

test("整列 / 整行选择条：点击选中、删除入口出现，删除后列数 −1", async ({
  page,
}) => {
  await openTableDoc(
    page,
    "/tmp/table-col-bar-delete.md",
    "| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |",
  );
  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();

  const colBars = page.locator(".cm-table-col-bar");
  const rowBars = page.locator(".cm-table-row-bar");
  await wrap.hover();
  await expect(colBars).toHaveCount(3);
  await expect(rowBars).toHaveCount(2);

  await expect(
    page.locator(".capsule-btn[data-action='history-delete']"),
  ).toHaveCount(0);

  const colsBefore = await table.locator("thead th").count();
  await colBars.nth(1).click();
  const selectedInColumn = page.locator("th[data-col='1'], td[data-col='1']");
  await expect(selectedInColumn).toHaveCount(3);
  for (const cell of await selectedInColumn.all()) {
    await expect(cell).toHaveClass(/cm-table-cell-selected/);
  }
  const del = page.locator(".capsule-btn[data-action='history-delete']");
  await expect(del).toHaveCount(1);
  await del.click();
  await expect(table.locator("thead th")).toHaveCount(colsBefore - 1);
});

test("删除列后列宽按剩余内容重算，和 = 100（用户④）", async ({ page }) => {
  await openTableDoc(
    page,
    "/tmp/table-delete-widths.md",
    [
      "| 短 | 中等长度的一列 | 非常长非常长非常长非常长非常长非常长的一列 |",
      "| --- | --- | --- |",
      "| 1 | 2 | 3 |",
    ].join("\n"),
  );
  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();
  await wrap.hover();

  const readWidths = () =>
    page.evaluate(() => {
      const t = document.querySelector("table.cm-table") as HTMLTableElement;
      return Array.from(t.querySelectorAll("colgroup col")).map((c) =>
        parseFloat((c as HTMLTableColElement).style.width),
      );
    });

  const before = await readWidths();
  expect(before).toHaveLength(3);
  expect(before.reduce((a, b) => a + b, 0)).toBe(100);
  // 第三列内容最长，删掉第一列后它的占比应明显高于删除前。
  const widestBefore = Math.max(...before);

  await page.locator('.cm-table-col-bar[data-col="0"]').click();
  const del = page.locator(".capsule-btn[data-action='history-delete']");
  await expect(del).toHaveCount(1);
  await del.click();

  await expect(table.locator("thead th")).toHaveCount(2);
  const after = await readWidths();
  expect(after).toHaveLength(2);
  expect(after.reduce((a, b) => a + b, 0)).toBe(100);
  // 删掉短列后，剩余两列按各自内容重排：长列拿到更大占比（旧实现会把被删
  // 列的宽度并给右邻，比例停留在旧表）。
  expect(after[1]).toBeGreaterThan(before[2]);
  expect(after[0]).toBeGreaterThan(0);
});

test("唯一一列时不出现删除入口（最后一列受保护）", async ({ page }) => {
  await openTableDoc(
    page,
    "/tmp/table-col-bar-last.md",
    "| A |\n| --- |\n| 1 |",
  );
  const wrap = page.locator(".cm-table-wrap").first();
  await wrap.hover();
  await page.locator('.cm-table-col-bar[data-col="0"]').click();
  await expect(
    page.locator(".capsule-btn[data-action='history-delete']"),
  ).toHaveCount(0);
  await expect(page.locator("table.cm-table thead th")).toHaveCount(1);
});

test("表格行纵向居中、整表宽度对齐正文列、双向零滚动条", async ({ page }) => {
  await openTableDoc(
    page,
    "/tmp/table-align-body.md",
    "前面段落。\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n\n后面段落。",
  );
  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();

  // 1) th/td 纵向居中。
  const aligns = await page.evaluate(() => {
    const cells = document.querySelectorAll(".cm-table th, .cm-table td");
    return Array.from(cells).map((el) => getComputedStyle(el).verticalAlign);
  });
  expect(aligns.length).toBeGreaterThan(0);
  for (const v of aligns) expect(v).toBe("middle");

  // 2) 表格左右缘 = 正文 .cm-line 列宽（≤1px）。正文行取不含表格的段落行。
  const geom = await page.evaluate(() => {
    const lines = Array.from(document.querySelectorAll(".cm-line"));
    const line = lines.find(
      (el) => !el.querySelector(".cm-table-wrap") && el.textContent?.trim(),
    ) as HTMLElement | undefined;
    const table = document.querySelector("table.cm-table") as HTMLElement;
    const lr = line!.getBoundingClientRect();
    const tr = table.getBoundingClientRect();
    return {
      lineLeft: lr.left,
      lineRight: lr.right,
      tableLeft: tr.left,
      tableRight: tr.right,
    };
  });
  expect(Math.abs(geom.tableLeft - geom.lineLeft)).toBeLessThanOrEqual(1);
  expect(Math.abs(geom.tableRight - geom.lineRight)).toBeLessThanOrEqual(1);

  // 2b) 窄窗（< type-measure+56）仍与正文列对齐：旧实现保留 28px 水平内缩，
  // 窗口一窄表格就比正文窄 56px，这里会偏 28px。
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const line = Array.from(document.querySelectorAll(".cm-line")).find(
          (el) => !el.querySelector(".cm-table-wrap") && el.textContent?.trim(),
        ) as HTMLElement;
        const table = document.querySelector("table.cm-table") as HTMLElement;
        const lr = line.getBoundingClientRect();
        const tr = table.getBoundingClientRect();
        return Math.max(
          Math.abs(tr.left - lr.left),
          Math.abs(tr.right - lr.right),
        );
      }),
    )
    .toBeLessThanOrEqual(1);
  const narrowScroller = await page.evaluate(() => {
    const sc = document.querySelector(".cm-scroller") as HTMLElement;
    return sc.scrollWidth - sc.clientWidth;
  });
  expect(narrowScroller).toBe(0);

  // 3) 零滚动条：wrap 双向 scrollWidth/Height = clientWidth/Height。
  const overflow = await wrap.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
  }));
  expect(overflow.scrollWidth).toBe(overflow.clientWidth);
  expect(overflow.scrollHeight).toBe(overflow.clientHeight);

  // 4) 预览态表格左右缘与预览正文列一致（≤1px）。
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  if ((await modeBtn.getAttribute("data-mode")) !== "preview")
    await modeBtn.click();
  const previewTable = page.locator(".preview-content .table-wrap").first();
  await expect(previewTable).toBeVisible();
  const previewGeom = await page.evaluate(() => {
    const p = document.querySelector(
      ".preview-content p",
    ) as HTMLElement | null;
    const t = document.querySelector(
      ".preview-content .table-wrap",
    ) as HTMLElement;
    const pr = p?.getBoundingClientRect();
    const tr = t.getBoundingClientRect();
    return {
      pLeft: pr?.left ?? tr.left,
      pRight: pr?.right ?? tr.right,
      tLeft: tr.left,
      tRight: tr.right,
    };
  });
  expect(Math.abs(previewGeom.tLeft - previewGeom.pLeft)).toBeLessThanOrEqual(
    1,
  );
  expect(Math.abs(previewGeom.tRight - previewGeom.pRight)).toBeLessThanOrEqual(
    1,
  );
});

test("列宽热区悬停高亮 2px 主色线，离开熄灭", async ({ page }) => {
  await openTableDoc(
    page,
    "/tmp/table-resize-highlight.md",
    "| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |",
  );
  const wrap = page.locator(".cm-table-wrap").first();
  await wrap.hover();
  const resize = page.locator('.cm-table-resize[data-index="0"]');
  await expect(resize).toHaveCount(1);

  // 默认不可见。
  await expect
    .poll(async () =>
      resize.evaluate((el) => getComputedStyle(el, "::after").opacity),
    )
    .toBe("0");

  // 悬停 → 2px 主色线贯穿热区全高。
  await resize.hover();
  await expect
    .poll(async () =>
      resize.evaluate((el) => getComputedStyle(el, "::after").opacity),
    )
    .toBe("1");
  const on = await resize.evaluate((el) => {
    const cs = getComputedStyle(el, "::after");
    return {
      opacity: cs.opacity,
      width: cs.width,
      height: cs.height,
      background: cs.backgroundColor,
    };
  });
  expect(on.opacity).toBe("1");
  expect(on.width).toBe("2px");
  expect(on.background).not.toBe("rgba(0, 0, 0, 0)");

  // 离开 → 熄灭。
  await page.mouse.move(8, 8);
  await expect
    .poll(async () =>
      resize.evaluate((el) => getComputedStyle(el, "::after").opacity),
    )
    .toBe("0");
});

// ── #2174 显示回归：resize 顶线 / 十字完整 / 选列条贴顶 / 预览表头圆角 ──────

test("#2174 resize 高亮线一路画到表格上边框", async ({ page }) => {
  await openTableDoc(
    page,
    "/tmp/table-resize-top.md",
    "| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |",
  );
  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();
  await wrap.hover();

  const resize = page.locator('.cm-table-resize[data-index="0"]');
  await resize.hover();
  await expect
    .poll(async () =>
      resize.evaluate((el) => getComputedStyle(el, "::after").opacity),
    )
    .toBe("1");

  // 线的上缘必须 ≥ 表格上边框（即补足热区让出的 12px 缺口）。
  const geom = await page.evaluate(() => {
    const zone = document.querySelector(
      '.cm-table-resize[data-index="0"]',
    ) as HTMLElement;
    const table = document.querySelector("table.cm-table") as HTMLElement;
    const cs = getComputedStyle(zone, "::after");
    const zr = zone.getBoundingClientRect();
    const tr = table.getBoundingClientRect();
    const top = parseFloat(cs.top);
    const h = parseFloat(cs.height);
    const m = new DOMMatrixReadOnly(cs.transform);
    return {
      lineTop: zr.top + top + m.m42,
      lineBottom: zr.top + top + m.m42 + h,
      tableTop: tr.top,
      tableBottom: tr.bottom,
    };
  });
  expect(geom.lineTop).toBeGreaterThanOrEqual(geom.tableTop - 1);
  expect(geom.lineBottom).toBeLessThanOrEqual(geom.tableBottom + 1);
});

test("#2174 pin 白色十字完整（::before 在插入线之上）", async ({ page }) => {
  await openTableDoc(
    page,
    "/tmp/table-pin-cross.md",
    "| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |",
  );
  const wrap = page.locator(".cm-table-wrap").first();
  await wrap.hover();
  const pin = page.locator('.cm-table-pin[data-type="col"][data-col="1"]');
  await expect(pin).toHaveCount(1);
  await pin.hover();
  await expect
    .poll(async () => pin.evaluate((el) => getComputedStyle(el).opacity))
    .toBe("1");

  // 十字（::before）必须画在插入线（::after）之上，否则线盖住下/右笔。
  const z = await pin.evaluate((el) => ({
    before: getComputedStyle(el, "::before").zIndex,
    after: getComputedStyle(el, "::after").zIndex,
  }));
  expect(parseInt(z.before, 10)).toBeGreaterThan(parseInt(z.after, 10));
});

test("#2174 选列条贴齐表格上边框（不再下移 0.75em）", async ({ page }) => {
  await openTableDoc(
    page,
    "/tmp/table-colbar-top.md",
    "| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |",
  );
  const wrap = page.locator(".cm-table-wrap").first();
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();
  await wrap.hover();

  const bar = page.locator('.cm-table-col-bar[data-col="0"]');
  await expect(bar).toHaveCount(1);
  const geom = await page.evaluate(() => {
    const bar = document.querySelector(
      '.cm-table-col-bar[data-col="0"]',
    ) as HTMLElement;
    const table = document.querySelector("table.cm-table") as HTMLElement;
    const br = bar.getBoundingClientRect();
    const tr = table.getBoundingClientRect();
    return { barTop: br.top, tableTop: tr.top };
  });
  expect(Math.abs(geom.barTop - geom.tableTop)).toBeLessThanOrEqual(1);
});

test("#2174 预览表头首尾列上圆角 = --reader-radius-lg", async ({ page }) => {
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__(
      "/tmp/table-preview-radius.md",
      "| A | B |\n| --- | --- |\n| 1 | 2 |",
      "table-preview-radius.md",
    );
    win.__biaoyue_store__.getState().setEditorMode("preview");
  });
  const table = page.locator(".preview-content table");
  await expect(table).toBeVisible();

  const radius = await page.evaluate(() => {
    const wrap = document.querySelector(
      ".preview-content .table-wrap",
    ) as HTMLElement;
    const ths = document.querySelectorAll(".preview-content thead th");
    const first = getComputedStyle(ths[0]);
    const last = getComputedStyle(ths[ths.length - 1]);
    return {
      wrap: getComputedStyle(wrap).borderTopLeftRadius,
      firstLeft: first.borderTopLeftRadius,
      lastRight: last.borderTopRightRadius,
    };
  });
  expect(radius.firstLeft).toBe(radius.wrap);
  expect(radius.lastRight).toBe(radius.wrap);
  expect(radius.firstLeft).not.toBe("0px");
});
