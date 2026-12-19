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
