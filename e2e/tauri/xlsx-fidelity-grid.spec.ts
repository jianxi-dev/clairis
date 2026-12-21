import { test, expect } from "@playwright/test";
import { expectNoModeToggleInMenu } from "../helpers/pane-mode";

/**
 * XLSX 虚拟网格保真（format-fidelity-a §3.2 / #2795）。
 *
 * 四态：打开 → 渲染 → 损坏 → 不可保存。断言计算样式 / 几何 / 文本
 * （QG-4：禁止「元素存在」型断言）。夹具模型来自真实 Rust read_xlsx_model
 * 对 sample-fidelity.xlsx 的输出（e2e/mocks/tauri-mock.js 的 FIDELITY_XLSX_MODEL）。
 *
 * 锚点：A-7.1 视口有界、A-7.2 列宽像素、A-7.3 超限 fail-closed、A-7.4 冻结常驻。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function openFile(page: import("@playwright/test").Page, path: string) {
  await page.evaluate((p) => {
    const w = window as unknown as Record<string, unknown>;
    (
      w as {
        __biaoyue_openFile__?: (
          path: string,
          content: string,
          title: string,
        ) => void;
      }
    ).__biaoyue_openFile__?.(p, "", p.split("/").pop() ?? p);
  }, path);
}

async function boot(page: import("@playwright/test").Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
}

async function useFidelityModel(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__biaoyue_xlsx_model__ = window.FIDELITY_XLSX_MODEL;
  });
}

/** 构造一个超过契约上限（100k 单元格）的假模型：rows × cols 超 100000。 */
function overLimitModel() {
  const cols = 500;
  const rows = 300; // 500 × 300 = 150000 > 100000
  const cells = Array.from({ length: cols }, (_, c) => ({
    reference: `${String.fromCharCode(65 + (c % 26))}${Math.floor(c / 26) + 1}`,
    value: "x",
    kind: "text",
  }));
  return [
    {
      name: "Big",
      rows: Array.from({ length: rows }, (_, r) => ({
        cells,
        rowIndex: r + 1,
        hidden: false,
      })),
      cols: Array.from({ length: cols }, (_, c) => ({
        min: c + 1,
        max: c + 1,
        width: 10,
        hidden: false,
      })),
    },
  ];
}

test("xlsx 渲染：列宽按原文件像素、数字格式显示、日期换算、合并与冻结（计算样式 / 几何 / 文本）", async ({
  page,
}) => {
  await boot(page);
  await useFidelityModel(page);
  await openFile(page, "/Users/test/sample-fidelity.xlsx");

  const viewer = page.getByTestId("xlsx-viewer");
  await expect(viewer).toBeVisible();

  // ── 数字格式显示值（文本断言）──
  // 千分位 #,##0.00：1234.567 → 1,234.57
  await expect(
    page.locator('[data-testid="xlsx-cell"][title="B20"]'),
  ).toHaveText("1,234.57");
  // 百分比 0.00%：0.8567 → 85.67%
  await expect(
    page.locator('[data-testid="xlsx-cell"][title="B21"]'),
  ).toHaveText("85.67%");
  // 货币 "¥"#,##0.00：1234.567 → ¥1,234.57
  await expect(
    page.locator('[data-testid="xlsx-cell"][title="B22"]'),
  ).toHaveText("¥1,234.57");
  // 日期 yyyy-mm-dd：序列号 46336 → 2026-11-10
  await expect(
    page.locator('[data-testid="xlsx-cell"][title="B23"]'),
  ).toHaveText("2026-11-10");
  // 日期时间 yyyy-mm-dd hh:mm:ss
  await expect(
    page.locator('[data-testid="xlsx-cell"][title="B24"]'),
  ).toHaveText("2026-11-10 14:30:00");
  // 公式缓存值（不重算）
  await expect(
    page.locator('[data-testid="xlsx-cell"][title="B27"]'),
  ).toHaveText("2468.567");

  // ── 列宽保真（几何：A=30 字符、B=12.5 字符，宽度差与字符差成比例）──
  const widths = await page.evaluate(() => {
    const a = document.querySelector(
      '[data-testid="xlsx-cell"][title="A1"]',
    ) as HTMLElement;
    const b = document.querySelector(
      '[data-testid="xlsx-cell"][title="B1"]',
    ) as HTMLElement;
    return {
      a: a.getBoundingClientRect().width,
      b: b.getBoundingClientRect().width,
    };
  });
  // A 列 30 字符 vs B 列 12.5 字符：差 17.5 字符 ≈ 122.5px（CHAR_WIDTH_PX=7）。
  // 像素偏差 ≤ 1px（同一 padding，差值即列宽差）。
  expect(Math.abs(widths.a - widths.b - 17.5 * 7)).toBeLessThanOrEqual(1);
  // A 列宽度 ≈ 30 × 7 = 210px（含 padding，≥ 列宽）。
  expect(widths.a).toBeGreaterThanOrEqual(30 * 7);

  // ── 隐藏列 D 不渲染 ──
  await expect(
    page.locator('[data-testid="xlsx-cell"][title="D1"]'),
  ).toHaveCount(0);
  // 隐藏行 26 不渲染
  await expect(
    page.locator('[data-testid="xlsx-cell"][title="A26"]'),
  ).toHaveCount(0);

  // ── 合并单元格 A25:B25：主格跨 2 列，B25 不渲染 ──
  const mergeGeom = await page.evaluate(() => {
    const a25 = document.querySelector(
      '[data-testid="xlsx-cell"][title="A25"]',
    ) as HTMLElement;
    const b24 = document.querySelector(
      '[data-testid="xlsx-cell"][title="B24"]',
    ) as HTMLElement;
    return {
      a25Width: a25.getBoundingClientRect().width,
      b24Width: b24.getBoundingClientRect().width,
    };
  });
  // A25 跨 A+B 两列，宽度约为单列 2 倍。
  expect(mergeGeom.a25Width).toBeGreaterThan(mergeGeom.b24Width * 1.8);
  await expect(
    page.locator('[data-testid="xlsx-cell"][title="B25"]'),
  ).toHaveCount(0);

  // ── 冻结首行：滚动后 A1 仍在视口内（几何 y 不随滚动偏移）──
  // 用大表（2000 行）验证冻结常驻：小夹具行数不足，滚不动。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    const rows = Array.from({ length: 2000 }, (_, r) => ({
      cells: [
        { reference: `A${r + 1}`, value: `行${r + 1}`, kind: "text" },
        { reference: `B${r + 1}`, value: String(r), kind: "number" },
      ],
      rowIndex: r + 1,
      hidden: false,
    }));
    w.__biaoyue_xlsx_model__ = [
      { name: "大表", rows, freeze: { ySplit: 1, topLeftCell: "A2" } },
    ];
  });
  await openFile(page, "/Users/test/freeze.xlsx");
  await expect(page.getByTestId("xlsx-table")).toBeVisible();

  const grid = page.getByTestId("xlsx-grid-scroll");
  const readFrozen = () =>
    page.evaluate(() => {
      const el = document.querySelector(
        '[data-testid="xlsx-cell"][title="A1"]',
      ) as HTMLElement | null;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const wrap = document.querySelector(
        '[data-testid="xlsx-grid-scroll"]',
      ) as HTMLElement;
      const wr = wrap.getBoundingClientRect();
      return {
        y: Math.round(r.y),
        inViewport: r.top >= wr.top - 1 && r.bottom <= wr.bottom + 1,
      };
    });
  const before = await readFrozen();
  expect(before).not.toBeNull();

  // 滚到区间中部（不越界），等滚动落定。
  const targetTop = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="xlsx-grid-scroll"]',
    ) as HTMLElement;
    const target = Math.round(el.scrollHeight * 0.5);
    el.scrollTop = target;
    return target;
  });
  await expect
    .poll(async () => {
      return page.evaluate(() => {
        const el = document.querySelector(
          '[data-testid="xlsx-grid-scroll"]',
        ) as HTMLElement;
        return el.scrollTop;
      });
    })
    .toBe(targetTop);

  const after = await readFrozen();
  expect(after).not.toBeNull();
  // 冻结行滚动往返可见性翻转 = 0：y 不变且始终在滚动容器视口内。
  expect(after!.inViewport).toBe(true);
  expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(1);

  // 回到小夹具继续只读断言。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    delete w.__biaoyue_xlsx_model__;
  });
  await openFile(page, "/Users/test/sample-fidelity.xlsx");
  await expect(page.getByTestId("xlsx-table")).toBeVisible();

  // ── 只读：viewer 内无编辑 / 源码 / 保存入口 ──
  const readonly = await page.evaluate(() => {
    const root = document.querySelector(
      '[data-testid="xlsx-viewer-content"]',
    ) as HTMLElement;
    return {
      contenteditable: root.querySelectorAll("[contenteditable]").length,
      textarea: root.querySelectorAll("textarea").length,
      cm: root.querySelectorAll(".cm-editor").length,
    };
  });
  expect(readonly.contenteditable).toBe(0);
  expect(readonly.textarea).toBe(0);
  expect(readonly.cm).toBe(0);
  await expectNoModeToggleInMenu(page);
});

test("xlsx 大表虚拟滚动：视口有界（渲染行数 ≤ 可视 + 缓冲）", async ({
  page,
}) => {
  await boot(page);
  // 注入 2000 行大表（默认夹具仅 27 行，不足以验证有界视口）。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    const rows = Array.from({ length: 2000 }, (_, r) => ({
      cells: [
        { reference: `A${r + 1}`, value: `行${r + 1}`, kind: "text" },
        { reference: `B${r + 1}`, value: String(r), kind: "number" },
      ],
      rowIndex: r + 1,
      hidden: false,
    }));
    w.__biaoyue_xlsx_model__ = [{ name: "Big", rows }];
  });
  await openFile(page, "/Users/test/big.xlsx");

  await expect(page.getByTestId("xlsx-table")).toBeVisible();
  const rendered = await page.getByTestId("xlsx-row").count();
  // 视口 800px / 行高 20px ≈ 40 行 + 缓冲 8×2 ≈ 56；2000 行全渲染 = 2000。
  expect(rendered).toBeGreaterThan(0);
  expect(rendered).toBeLessThan(400);

  // 滚动后渲染行数仍有界（旧区间释放，不累积 DOM）。
  await page.getByTestId("xlsx-grid-scroll").hover();
  await page.mouse.wheel(0, 20000);
  await expect
    .poll(async () => {
      return page.evaluate(() => {
        const el = document.querySelector(
          '[data-testid="xlsx-grid-scroll"]',
        ) as HTMLElement;
        return el.scrollTop;
      });
    })
    .toBeGreaterThan(1000);
  await expect
    .poll(async () => page.getByTestId("xlsx-row").count())
    .toBeLessThan(400);
});

test("xlsx 超限 fail-closed：整体失败 + 告警，不静默降级成纯文本", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_xlsx_model__ = ${JSON.stringify(overLimitModel())};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/over.xlsx");

  const viewer = page.getByTestId("xlsx-viewer");
  await expect(viewer).toBeVisible();
  await expect(page.getByTestId("xlsx-viewer-error")).toContainText(
    "超出渲染上限",
  );
  // 失败态不含表格渲染（无半开页签残留）。
  await expect(page.getByTestId("xlsx-table")).toHaveCount(0);
  await expect(page.getByTestId("xlsx-sheet-tabs")).toHaveCount(0);
});

test("xlsx 损坏样本：可读错误态，不崩、不显示二进制", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_xlsx_fail__ = ["/Users/test/sample-fidelity-corrupt.xlsx"];`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/sample-fidelity-corrupt.xlsx");

  const viewer = page.getByTestId("xlsx-viewer");
  await expect(viewer).toBeVisible();
  await expect(page.getByTestId("xlsx-viewer-error")).toContainText(
    "不是有效的 Excel 表格",
  );
  await expect(page.getByTestId("xlsx-table")).toHaveCount(0);
  const cm = page.locator(".cm-editor");
  await expect(cm).toBeHidden();
});

test("xlsx 页签不可保存：Cmd+S 不写盘（__save_calls__ 为 0）", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/Users/test/sample-fidelity.xlsx");
  await expect(page.getByTestId("xlsx-table")).toBeVisible();

  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__saved_files__ = {};
    w.__save_calls__ = [];
  });
  await page.keyboard.press("Meta+s");
  await expect
    .poll(async () => {
      return page.evaluate(() => {
        const w = window as unknown as Record<string, unknown>;
        return (w.__save_calls__ as unknown[])?.length ?? 0;
      });
    })
    .toBe(0);
});

test("xlsx 业务表形状回归：行高 pt→px、稀疏格按 reference 落列、纵向合并铺高不拉伸同行、横向合并铺满列宽", async ({
  page,
}) => {
  await boot(page);
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__biaoyue_xlsx_model__ = [
      {
        name: "Q2",
        rows: [
          {
            cells: [
              { reference: "A1", value: "华北大区", kind: "text" },
              { reference: "B1", value: "合并表头", kind: "text" },
            ],
            rowIndex: 1,
            height: 14.6,
            hidden: false,
          },
          {
            cells: [{ reference: "C2", value: "稀疏格", kind: "text" }],
            rowIndex: 2,
            height: 36,
            hidden: false,
          },
          {
            cells: [
              { reference: "B3", value: "第三行", kind: "text" },
              { reference: "C3", value: "值", kind: "text" },
            ],
            rowIndex: 3,
            height: 36,
            hidden: false,
          },
        ],
        cols: [
          { min: 1, max: 1, width: 10, hidden: false },
          { min: 2, max: 2, width: 10, hidden: false },
          { min: 3, max: 3, width: 20, hidden: false },
        ],
        merges: [{ range: "A1:A3" }, { range: "B1:C1" }],
      },
    ];
  });
  await openFile(page, "/Users/test/q2-real-shape.xlsx");
  await expect(page.getByTestId("xlsx-table")).toBeVisible();

  const geom = await page.evaluate(() => {
    const rect = (title: string) => {
      const el = document.querySelector(
        `[data-testid="xlsx-cell"][title="${title}"]`,
      ) as HTMLElement | null;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, w: r.width, h: r.height, right: r.right };
    };
    const rows = Array.from(
      document.querySelectorAll('[data-testid="xlsx-row"]'),
    ).map((el) => el.getBoundingClientRect().height);
    return {
      a1: rect("A1"),
      b1: rect("B1"),
      c2: rect("C2"),
      c3: rect("C3"),
      b3: rect("B3"),
      rows,
    };
  });
  expect(geom.a1).not.toBeNull();
  expect(geom.b1).not.toBeNull();
  expect(geom.c2).not.toBeNull();
  expect(geom.c3).not.toBeNull();
  expect(geom.b3).not.toBeNull();

  // 行高 pt→px：36pt = 48px（不是原值 px）；纵向合并总高 = 三行行高之和。
  expect(geom.c3!.h).toBeCloseTo(48, 1);
  expect(geom.c2!.h).toBeCloseTo(48, 1);
  expect(geom.a1!.h).toBeCloseTo(geom.rows[0] + geom.rows[1] + geom.rows[2], 1);
  // 稀疏行 C2 按 reference 落在第 3 列（不是左移到 A 列），与 C3 右缘对齐。
  expect(geom.c2!.x).toBeGreaterThan(geom.b3!.x);
  expect(Math.abs(geom.c2!.right - geom.c3!.right)).toBeLessThanOrEqual(1);
  // 横向合并 B1:C1 铺满 B+C 两列宽（非只占首列宽）。
  expect(geom.b1!.w).toBeCloseTo(geom.b3!.w + geom.c3!.w, 1);
  expect(Math.abs(geom.b1!.right - geom.c3!.right)).toBeLessThanOrEqual(1);
});

test("xlsx 冻结列横向滚动时不被滚动列覆盖，列边界可拖拽调宽", async ({
  page,
}) => {
  await boot(page);
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__biaoyue_xlsx_model__ = [
      {
        name: "Freeze",
        rows: [
          {
            cells: [
              { reference: "A1", value: "冻结表头A", kind: "text" },
              { reference: "B1", value: "冻结表头B", kind: "text" },
              { reference: "C1", value: "滚动表头C", kind: "text" },
              { reference: "D1", value: "滚动表头D", kind: "text" },
            ],
            rowIndex: 1,
            hidden: false,
          },
          {
            cells: [
              { reference: "A2", value: "数据A", kind: "text" },
              { reference: "B2", value: "数据B", kind: "text" },
              { reference: "C2", value: "数据C", kind: "text" },
              { reference: "D2", value: "数据D", kind: "text" },
            ],
            rowIndex: 2,
            hidden: false,
          },
        ],
        cols: [1, 2, 3, 4].map((c) => ({
          min: c,
          max: c,
          width: 10,
          hidden: false,
        })),
        freeze: { xSplit: 2, ySplit: 1, topLeftCell: "C2" },
      },
    ];
  });
  await openFile(page, "/Users/test/freeze.xlsx");
  await expect(page.getByTestId("xlsx-table")).toBeVisible();

  // 拖拽 A 列右侧手柄 +50px，列宽随之变化。
  const widthOfA2 = () =>
    page.evaluate(
      () =>
        document.querySelector('[title="A2"]')!.getBoundingClientRect().width,
    );
  const before = await widthOfA2();
  const handleBox = await page
    .getByTestId("xlsx-col-resizer")
    .first()
    .boundingBox();
  expect(handleBox).not.toBeNull();
  await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + 8);
  await page.mouse.down();
  await page.mouse.move(
    handleBox!.x + handleBox!.width / 2 + 50,
    handleBox!.y + 8,
    { steps: 4 },
  );
  await page.mouse.up();
  await expect
    .poll(async () => Math.round((await widthOfA2()) - before))
    .toBe(50);

  // 冻结 A/B 两列后横向滚动：滚动列表头不得覆盖冻结列 B 的表头 / 数据。
  await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="xlsx-grid-scroll"]',
    ) as HTMLElement;
    el.scrollLeft = 120;
  });
  await page.waitForTimeout(120);
  const hit = await page.evaluate(() => {
    const probe = (title: string) => {
      const target = document.querySelector(
        `[title="${title}"]`,
      ) as HTMLElement;
      const rect = target.getBoundingClientRect();
      const hitEl = document
        .elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
        ?.closest('[data-testid="xlsx-cell"]') as HTMLElement | null;
      return hitEl?.title ?? null;
    };
    return { header: probe("B1"), data: probe("B2") };
  });
  expect(hit.header).toBe("B1");
  expect(hit.data).toBe("B2");
});

test("xlsx 列宽手柄覆盖整表（首行合并也可拖）+ 缩放不改变页签字号", async ({
  page,
}) => {
  await boot(page);
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__biaoyue_xlsx_model__ = [
      {
        name: "MergedHead",
        rows: [
          {
            cells: [
              { reference: "A1", value: "合并标题", kind: "text" },
              { reference: "B1", value: "", kind: "empty" },
              { reference: "C1", value: "", kind: "empty" },
              { reference: "D1", value: "", kind: "empty" },
            ],
            rowIndex: 1,
            height: 30,
            hidden: false,
          },
          {
            cells: [
              { reference: "A2", value: "行2A", kind: "text" },
              { reference: "B2", value: "行2B", kind: "text" },
              { reference: "C2", value: "行2C", kind: "text" },
              { reference: "D2", value: "行2D", kind: "text" },
            ],
            rowIndex: 2,
            hidden: false,
          },
          {
            cells: [
              { reference: "A3", value: "行3A", kind: "text" },
              { reference: "B3", value: "行3B", kind: "text" },
              { reference: "C3", value: "行3C", kind: "text" },
              { reference: "D3", value: "行3D", kind: "text" },
            ],
            rowIndex: 3,
            hidden: false,
          },
          {
            cells: [
              { reference: "A4", value: "行4A", kind: "text" },
              { reference: "B4", value: "行4B", kind: "text" },
              { reference: "C4", value: "行4C", kind: "text" },
              { reference: "D4", value: "行4D", kind: "text" },
            ],
            rowIndex: 4,
            hidden: false,
          },
        ],
        cols: [1, 2, 3, 4].map((c) => ({
          min: c,
          max: c,
          width: 10,
          hidden: false,
        })),
        merges: [{ range: "A1:D1" }],
      },
    ];
  });
  await openFile(page, "/Users/test/merged-head.xlsx");
  const grid = page.getByTestId("xlsx-table");
  await expect(grid).toBeVisible();

  // 每列右边界一个手柄（4 列 = 4 个），且覆盖整张网格高度（含合并首行）。
  const handles = page.getByTestId("xlsx-col-resizer");
  await expect(handles).toHaveCount(4);
  const box = (await grid.boundingBox())!;
  await expect
    .poll(async () => {
      const hb = await handles.first().boundingBox();
      return hb ? Math.round(hb.height) : 0;
    })
    .toBe(Math.round(box.height));

  // 在最底部一行（行 4）的列边界拖拽：列宽变化 50px。
  const before = await page.evaluate(() => {
    const row = document.querySelector('[title="A2"]') as HTMLElement;
    return row.getBoundingClientRect().width;
  });
  const hb = (await handles.first().boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, box.y + box.height - 8);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 + 50, box.y + box.height - 8, {
    steps: 4,
  });
  await page.mouse.up();
  await expect
    .poll(async () =>
      Math.round(
        (await page.evaluate(() => {
          const row = document.querySelector('[title="A2"]') as HTMLElement;
          return row.getBoundingClientRect().width;
        })) - before,
      ),
    )
    .toBe(50);

  // 缩放：网格整体 zoom=1.1；sheet 页签字号保持固定（不被 Cmd+/- 误放大）。
  const tabFontBefore = await page
    .getByTestId("xlsx-sheet-tab")
    .first()
    .evaluate((el) => getComputedStyle(el).fontSize);
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
  });
  await expect(page.getByTestId("viewer-zoom-value")).toHaveText("110%");
  expect(await grid.evaluate((el) => getComputedStyle(el).zoom)).toBe("1.1");
  expect(
    await page
      .getByTestId("xlsx-sheet-tab")
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize),
  ).toBe(tabFontBefore);
});

test("xlsx 样式表模型（styles + styleId）：渲染与内联样式等价", async ({
  page,
}) => {
  await boot(page);
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__biaoyue_xlsx_model__ = {
      styles: [
        {
          font: {
            name: "Calibri",
            size: 11,
            bold: true,
            italic: false,
            color: null,
          },
          fill: {
            pattern: "solid",
            fgColor: { type: "rgb", rgb: "FF4472C4" },
            bgColor: null,
          },
          border: null,
          alignment: {
            horizontal: "center",
            vertical: "center",
            wrapText: false,
          },
          numberFormat: {
            formatId: 0,
            formatCode: "General",
            kind: "general",
          },
        },
      ],
      sheets: [
        {
          name: "S",
          rows: [
            {
              cells: [
                { reference: "A1", value: "表头", kind: "text", styleId: 0 },
                { reference: "B1", value: "值", kind: "text", styleId: 0 },
              ],
              rowIndex: 1,
              hidden: false,
            },
          ],
          cols: [
            { min: 1, max: 1, width: 20, hidden: false },
            { min: 2, max: 2, width: 20, hidden: false },
          ],
        },
      ],
    };
  });
  await openFile(page, "/Users/test/style-model.xlsx");
  await expect(page.getByTestId("xlsx-table")).toBeVisible();

  // 表头样式经查表生效：粗体 + 蓝底 + 居中。
  const style = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="xlsx-cell"][title="A1"]',
    ) as HTMLElement;
    const s = getComputedStyle(el);
    return { weight: s.fontWeight, bg: s.backgroundColor, align: s.textAlign };
  });
  expect(Number(style.weight)).toBeGreaterThanOrEqual(700);
  expect(style.bg).toBe("rgb(68, 114, 196)");
  expect(style.align).toBe("center");
  await expect(
    page.locator('[data-testid="xlsx-cell"][title="A1"]'),
  ).toHaveText("表头");
});
