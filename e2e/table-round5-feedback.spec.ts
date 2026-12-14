import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * 第五轮表格反馈回归（四题）：
 * 1. 单元格嵌套 `<u>` 显示态折叠成单条线（用户文档第 79–80 行的真实片段）。
 * 2. 行列条拖拽矩阵：多种序列 × 多次，零无反应、零静默重排、字节不变。
 * 3. 孤立 `<!-- table-widths: … -->` 注释在编辑态不可见，列宽仍生效。
 * 4. 点击单元格不让视口跳位（30 次连续点击 scrollTop 稳定）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
});

async function openDoc(
  page: Page,
  path: string,
  markdown: string,
): Promise<void> {
  await page.evaluate(
    ({ p, md }) => {
      (window as unknown as Record<string, any>).__biaoyue_openFile__(
        p,
        md,
        p.split("/").pop(),
      );
    },
    { p: path, md: markdown },
  );
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  if ((await modeBtn.getAttribute("data-mode")) !== "edit") await modeBtn.click();
  await page.locator(".cm-content").waitFor({ state: "visible", timeout: 10000 });
  await page.waitForTimeout(400);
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

async function scrollTop(page: Page): Promise<number> {
  return page.evaluate(() => {
    const sc = document.querySelector(".cm-scroller");
    return sc ? sc.scrollTop : 0;
  });
}

// ── 1. 嵌套 <u> 折叠 ──────────────────────────────────────────────────────

const NESTED_U_DOC = [
  "| 线型 | 内容 |",
  "| --- | --- |",
  '| 波浪 | 按<u style="text-decoration-style:wavy"><u style="text-decoration-color:#20b2aa;--u-color:#20b2aa">事故/会议/</u></u>制度落实三类统计 |',
  '| 实圆 | 自动弹签署<u style="text-decoration-style:filled-dot"><u style="text-decoration-color:#419e34;--u-color:#419e34">表→正文从</u></u>人员档案 |',
  '| 手绘 | 带<u style="text-decoration-style:sketch-marker"><u style="text-decoration-color:#20b2aa;--u-color:#20b2aa">出→员工手写签</u></u>→部门负责人签 |',
].join("\n");

test("嵌套 <u> 显示态折叠成单条线（显示层 + 编辑层）", async ({ page }) => {
  await openDoc(page, "/tmp/r5-nested-u.md", NESTED_U_DOC);
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();

  for (const row of [0, 1, 2]) {
    const body = cell(page, row, 1).locator(".cm-table-cell-text");
    const display = await body.evaluate((node) => ({
      uCount: node.querySelectorAll("u").length,
      nested: node.querySelectorAll("u u").length,
    }));
    expect(display.uCount).toBe(1);
    expect(display.nested).toBe(0);
  }

  // 编辑层同样折叠。
  await cell(page, 0, 1).click();
  await page.waitForTimeout(500);
  const editing = await page.evaluate(() => {
    const editor = document.querySelector(".cm-table-cell-input");
    return {
      uCount: editor?.querySelectorAll("u").length ?? 0,
      nested: editor?.querySelectorAll("u u").length ?? 0,
    };
  });
  expect(editing.uCount).toBe(1);
  expect(editing.nested).toBe(0);
  await page.keyboard.press("Escape");
});

// ── 2. 拖拽矩阵 ───────────────────────────────────────────────────────────

const DRAG_DOC = [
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

test("行列条拖拽矩阵：多种序列零无反应、零静默重排、字节不变", async ({
  page,
}) => {
  await openDoc(page, "/tmp/r5-drag.md", DRAG_DOC);
  const wrap = page.locator(".cm-table-wrap").first();
  await wrap.hover();
  const before = await readSource(page);

  const barBox = async (kind: "col" | "row", index: number) => {
    const bar = page.locator(
      `.cm-table-${kind}-bar[data-${kind}="${index}"]`,
    );
    return (await bar.boundingBox())!;
  };

  let noResponse = 0;
  let reorder = 0;
  const attempts = 0;

  const attempt = async (
    kind: "col" | "row",
    from: number,
    to: number,
    opts: { hoverFirst?: boolean; steps?: number } = {},
  ) => {
    const bFrom = await barBox(kind, from);
    const bTo = await barBox(kind, to);
    if (opts.hoverFirst !== false) {
      await page.mouse.move(
        bFrom.x + bFrom.width / 2,
        bFrom.y + bFrom.height / 2,
      );
      await page.waitForTimeout(30);
    }
    await page.mouse.down();
    await page.mouse.move(
      bTo.x + bTo.width / 2,
      bTo.y + bTo.height / 2,
      { steps: opts.steps ?? 6 },
    );
    await page.mouse.up();
    await page.waitForTimeout(60);
    const got = await selectedCoords(page);
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    const expected: string[] = [];
    if (kind === "col") {
      for (let c = lo; c <= hi; c += 1) {
        expected.push(`-1,${c}`, `0,${c}`, `1,${c}`, `2,${c}`);
      }
    } else {
      for (let r = lo; r <= hi; r += 1) {
        expected.push(`${r},0`, `${r},1`, `${r},2`);
      }
    }
    if (got.length === 0) noResponse += 1;
    if (got.join("|") !== [...expected].sort().join("|")) reorder += 1;
  };

  // 序列 A：hover→press-drag，列 0→2，10 次。
  for (let i = 0; i < 10; i += 1) await attempt("col", 0, 2);
  // 序列 B：紧接前一次落点起手（不移动鼠标），交替 2→0 / 0→2，各 10 次。
  // 每次拖拽的落点就是下一次起手点，指针不额外移动。
  for (let i = 0; i < 10; i += 1) {
    await attempt("col", 2, 0, { hoverFirst: false });
    await attempt("col", 0, 2, { hoverFirst: false });
  }
  // 序列 C：连续两次（第二次紧接第一次），10 轮。
  for (let i = 0; i < 10; i += 1) {
    await attempt("col", 0, 1);
    await attempt("col", 1, 2, { hoverFirst: false });
  }
  // 序列 D：行条 0→2，10 次。
  for (let i = 0; i < 10; i += 1) await attempt("row", 0, 2);
  // 序列 E：快速（1 步）与慢速（20 步）各 5 次。
  for (let i = 0; i < 5; i += 1) await attempt("col", 0, 2, { steps: 1 });
  for (let i = 0; i < 5; i += 1) await attempt("col", 0, 2, { steps: 20 });

  expect(noResponse).toBe(0);
  expect(reorder).toBe(0);
  expect(attempts).toBe(0);
  expect(await readSource(page)).toBe(before);
});

test("多表格文档：点非末表的条带（胶囊浮层盖住）仍选中该表", async ({
  page,
}) => {
  const doc = [
    "| A | B | C |",
    "| --- | --- | --- |",
    "| 1 | 2 | 3 |",
    "| 4 | 5 | 6 |",
    "",
    "中段。",
    "",
    "| D | E | F |",
    "| --- | --- | --- |",
    "| 7 | 8 | 9 |",
    "| 10 | 11 | 12 |",
    "",
    "后段。",
  ].join("\n");
  await openDoc(page, "/tmp/r5-multi.md", doc);
  const t0bar0 = page.locator(
    '.cm-table-wrap[data-table-index="0"] .cm-table-col-bar[data-col="0"]',
  );
  const t0bar2 = page.locator(
    '.cm-table-wrap[data-table-index="0"] .cm-table-col-bar[data-col="2"]',
  );
  await t0bar0.click();
  await page.waitForTimeout(200);

  // 把胶囊移到 col2 条上，模拟浮层盖住条带（document 捕获兜底路径）。
  const b2 = (await t0bar2.boundingBox())!;
  await page.evaluate(
    ({ x, y }) => {
      const cap = document.querySelector(
        '[data-testid="selection-capsule"]',
      ) as HTMLElement | null;
      if (cap) {
        cap.style.left = `${x - 20}px`;
        cap.style.top = `${y - 10}px`;
      }
    },
    { x: b2.x + b2.width / 2, y: b2.y + b2.height / 2 },
  );
  await page.waitForTimeout(100);
  await page.mouse.click(b2.x + b2.width / 2, b2.y + b2.height / 2);
  await page.waitForTimeout(200);

  const got = await page.evaluate(() => {
    const out: string[] = [];
    document
      .querySelectorAll(".cm-table th[data-row], .cm-table td[data-row]")
      .forEach((cell) => {
        const c = cell as HTMLElement;
        if (
          c.closest("table")?.dataset.tableIndex === "0" &&
          c.classList.contains("cm-table-cell-selected")
        ) {
          out.push(`${c.dataset.row},${c.dataset.col}`);
        }
      });
    return out.sort();
  });
  expect(got).toContain("-1,2");
  expect(got).toContain("0,2");
  expect(got).toContain("1,2");
});

// ── 3. 注释隐藏 ───────────────────────────────────────────────────────────

test("孤立 table-widths 注释编辑态不可见，列宽仍生效", async ({ page }) => {
  const doc = [
    "前言。",
    "",
    "<!-- table-widths: 12,54,18,16 -->",
    "",
    "<!-- table-widths: 14,12,61,13 -->",
    "| 状态 | 模块 | 已实现内容 | 依据 |",
    "| --- | --- | --- | --- |",
    "| 已搭 | 安全组织 | 单位法人 | [1] |",
  ].join("\n");
  await openDoc(page, "/tmp/r5-comment.md", doc);

  const visible = await page.evaluate(() => {
    const content = document.querySelector(".cm-content");
    const text = content?.textContent ?? "";
    return {
      hasComment: text.includes("table-widths"),
      has12_54: text.includes("12,54,18,16"),
    };
  });
  expect(visible.hasComment).toBe(false);
  expect(visible.has12_54).toBe(false);

  // 列宽仍生效：第二张表（紧邻注释）用注释宽度。
  const widths = await page.evaluate(() => {
    const table = document.querySelector("table.cm-table") as HTMLTableElement;
    return Array.from(table.querySelectorAll("colgroup col")).map((col) =>
      parseFloat((col as HTMLTableColElement).style.width),
    );
  });
  expect(widths).toEqual([14, 12, 61, 13]);
});

// ── 4. 点击不跳位 ─────────────────────────────────────────────────────────

test("连续点击单元格 30 次视口不跳位", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 400 });
  const doc = [
    "标题一",
    "",
    "内容一。",
    "",
    "内容二。",
    "",
    "内容三。",
    "",
    "内容四。",
    "",
    "| A | B | C |",
    "| --- | --- | --- |",
    "| 1 | 2 | 3 |",
    "| 4 | 5 | 6 |",
    "| 7 | 8 | 9 |",
    "",
    "中段。",
    "",
    "| D | E | F |",
    "| --- | --- | --- |",
    "| 7 | 8 | 9 |",
    "| 10 | 11 | 12 |",
    "",
    "后段。",
  ].join("\n");
  await openDoc(page, "/tmp/r5-click.md", doc);
  await page.evaluate(() => {
    const sc = document.querySelector(".cm-scroller") as HTMLElement;
    const th = document.querySelector(".cm-table th[data-row='-1']") as HTMLElement;
    sc.scrollTop = th.getBoundingClientRect().top + sc.scrollTop - 20;
  });
  await page.waitForTimeout(200);

  const start = await scrollTop(page);
  const cells = [
    [0, 0],
    [0, 1],
    [0, 2],
    [1, 0],
    [1, 1],
    [1, 2],
    [2, 0],
    [2, 1],
    [2, 2],
  ];
  for (let i = 0; i < 30; i += 1) {
    const [r, c] = cells[i % cells.length]!;
    const target = page.locator(
      `.cm-table-wrap[data-table-index="0"] td[data-row="${r}"][data-col="${c}"]`,
    );
    const box = (await target.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(60);
    const now = await scrollTop(page);
    expect(Math.abs(now - start)).toBeLessThanOrEqual(4);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(30);
  }
});
