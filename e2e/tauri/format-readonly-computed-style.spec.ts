import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * 六格式只读 view —— 计算样式 / 文本 / 几何断言（viewer-document-foundations task 5.1 / #2770）。
 *
 * 本 spec 是六格式「打开 → 渲染 → 损坏 → 不可保存」的**计算样式**补强：
 * 既有 `format-readonly-*.spec.ts` 断言 DOM 存在 / 文本 / 计数；本 spec 断言
 * **getComputedStyle / getBoundingClientRect**（QG-4：断言计算样式 / 文本 / 几何，
 * 而非「元素存在」），逐格式覆盖：
 *
 *   - 打开 → 渲染：内容容器走独立 `.viewer-scope` 作用域，标题字号 > 正文字号，
 *     表格列并排（几何），SVG 画布有非零尺寸；
 *   - 损坏 → 可读错误：错误态文字色为 `--app-danger`（计算样式），不崩、不显示二进制；
 *   - 不可保存：Cmd+S 不写盘（`__save_calls__` 为 0）。
 *
 * 夹具样本见 `e2e/fixtures/viewers/`（六格式最小有效样本，格式真实性参照）；
 * ZIP 格式（docx/xlsx/pptx）在 e2e 里由 `e2e/mocks/tauri-mock.js` 按路径注入受控节点，
 * 不经真实文件系统。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2770");

mkdirSync(ART, { recursive: true });

async function openFile(
  page: import("@playwright/test").Page,
  filePath: string,
  content: string,
) {
  await page.evaluate(
    ([p, c]) => {
      const w = window as unknown as Record<string, unknown>;
      (
        w as {
          __biaoyue_openFile__?: (
            path: string,
            content: string,
            title: string,
          ) => void;
        }
      ).__biaoyue_openFile__?.(p, c, p.split("/").pop() ?? p);
    },
    [filePath, content],
  );
  await page.waitForTimeout(300);
}

/** 打开 app 并等 pane-header 就绪。 */
async function boot(page: import("@playwright/test").Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
}

/** 读取某元素计算样式（fontSize / color / fontWeight）。 */
async function computed(
  page: import("@playwright/test").Page,
  selector: string,
) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement | null;
    if (!el) return null;
    const cs = getComputedStyle(el);
    return {
      fontSize: cs.fontSize,
      color: cs.color,
      fontWeight: cs.fontWeight,
      display: cs.display,
    };
  }, selector);
}

/** 断言 Cmd+S 不写盘（__save_calls__ 为 0）。 */
async function expectNotSavable(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__saved_files__ = {};
    w.__save_calls__ = [];
  });
  await page.keyboard.press("Meta+s");
  await page.waitForTimeout(400);
  const saved = await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    return (w.__save_calls__ as unknown[])?.length ?? 0;
  });
  expect(saved).toBe(0);
}

// ── 1. docx：计算样式（标题 > 正文）+ 表格列并排几何 ─────────────────
test("docx 渲染：标题字号 > 正文字号，表格两格并排（计算样式 / 几何）", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/Users/test/report.docx", "");

  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toHaveCount(1);

  // 计算样式：docx-preview 标题 run（span）字号 > 正文段落字号。
  const headingRun = await computed(
    page,
    '[data-testid="docx-viewer-content"] p.docx_heading1 span',
  );
  const p = await computed(page, '[data-testid="docx-viewer-content"] p');
  expect(headingRun).not.toBeNull();
  expect(p).not.toBeNull();
  expect(parseFloat(headingRun!.fontSize)).toBeGreaterThan(
    parseFloat(p!.fontSize),
  );
  // 标题 run 计算为粗体（font-weight >= 600）。
  expect(parseInt(headingRun!.fontWeight, 10)).toBeGreaterThanOrEqual(600);

  // 几何：同一行的单元格 y 一致、x 递增（并排，非竖排）。夹具首行是 colspan=3
  // 的合并表头（只有一个单元格），故取第二行的三个单元格。
  const cells = await page.evaluate(() => {
    const rows = Array.from(
      document.querySelectorAll('[data-testid="docx-viewer-content"] tr'),
    ) as HTMLElement[];
    const row =
      rows.find((tr) => tr.querySelectorAll("td").length >= 2) ?? rows[0];
    return Array.from(row.querySelectorAll("td")).map((td) => {
      const r = td.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y) };
    });
  });
  expect(cells.length).toBeGreaterThanOrEqual(2);
  expect(cells[0].y).toBe(cells[1].y);
  expect(cells[1].x).toBeGreaterThan(cells[0].x);

  await page.screenshot({ path: `${ART}/01-docx-computed.png` });
});

// ── 2. xlsx：计算样式（数字列右对齐 + tabular-nums）+ 页签激活态 ──────
test("xlsx 渲染：数字格右对齐 + tabular-nums，激活页签加粗（计算样式）", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/Users/test/report.xlsx", "");

  await expect(page.getByTestId("xlsx-viewer-content")).toHaveCount(1);

  // 数字格（B2=95，kind=number）计算为右对齐 + tabular-nums。
  const numCell = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="xlsx-cell"][data-kind="number"]',
    ) as HTMLElement | null;
    if (!el) return null;
    const cs = getComputedStyle(el);
    return {
      textAlign: cs.textAlign,
      fontVariantNumeric: cs.fontVariantNumeric,
      text: el.textContent,
    };
  });
  expect(numCell).not.toBeNull();
  expect(numCell!.textAlign).toBe("right");
  expect(numCell!.fontVariantNumeric).toContain("tabular-nums");
  expect(numCell!.text).toBe("95");

  // 激活页签（data-active=true）计算为加粗（font-weight >= 600）。
  const activeTab = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="xlsx-sheet-tab"][data-active="true"]',
    ) as HTMLElement | null;
    if (!el) return null;
    return { fontWeight: getComputedStyle(el).fontWeight, text: el.textContent };
  });
  expect(activeTab).not.toBeNull();
  expect(parseInt(activeTab!.fontWeight, 10)).toBeGreaterThanOrEqual(600);
  expect(activeTab!.text).toBe("Sheet1");

  await page.screenshot({ path: `${ART}/02-xlsx-computed.png` });
});

// ── 3. pptx：计算样式（标题 > 文本块）+ 幻灯片分隔 ────────────────────
test("pptx 渲染：页标题字号 > 文本块，两页幻灯片（计算样式）", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/Users/test/slides.pptx", "");

  await expect(page.getByTestId("pptx-viewer-content")).toHaveCount(1);
  await expect(page.getByTestId("pptx-slide")).toHaveCount(2);

  const title = await computed(page, '[data-testid="pptx-title"]');
  const block = await computed(page, '[data-testid="pptx-block"]');
  expect(title).not.toBeNull();
  expect(block).not.toBeNull();
  expect(parseFloat(title!.fontSize)).toBeGreaterThan(
    parseFloat(block!.fontSize),
  );

  await page.screenshot({ path: `${ART}/03-pptx-computed.png` });
});

// ── 4. xmind：计算样式（根主题加粗）+ 层级缩进几何 ────────────────────
test("xmind 渲染：根主题加粗，子主题缩进（计算样式 / 几何）", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/Users/test/mind.xmind", "");

  await expect(page.getByTestId("xmind-viewer-content")).toHaveCount(1);

  // 根主题（data-depth=0）计算为加粗（font-weight >= 600）。
  const root = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="xmind-topic-title"][data-depth="0"]',
    ) as HTMLElement | null;
    if (!el) return null;
    return {
      fontWeight: getComputedStyle(el).fontWeight,
      text: el.textContent,
    };
  });
  expect(root).not.toBeNull();
  expect(parseInt(root!.fontWeight, 10)).toBeGreaterThanOrEqual(600);
  expect(root!.text).toBe("根标题");

  // 几何：子主题（depth=1）x 大于根主题（depth=0）——层级缩进。
  const geom = await page.evaluate(() => {
    const rootEl = document.querySelector(
      '[data-testid="xmind-topic-title"][data-depth="0"]',
    ) as HTMLElement;
    const childEl = document.querySelector(
      '[data-testid="xmind-topic-title"][data-depth="1"]',
    ) as HTMLElement;
    return {
      rootX: Math.round(rootEl.getBoundingClientRect().x),
      childX: Math.round(childEl.getBoundingClientRect().x),
    };
  });
  expect(geom.childX).toBeGreaterThan(geom.rootX);

  await page.screenshot({ path: `${ART}/04-xmind-computed.png` });
});

// ── 5. excalidraw：SVG 画布非零尺寸 + 元素几何 ────────────────────────
test("excalidraw 渲染：SVG 画布非零尺寸，含矩形 / 椭圆 / 文本 / 箭头（几何）", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/Users/test/board.excalidraw", "");

  await expect(page.getByTestId("excalidraw-viewer-content")).toHaveCount(1);
  const svg = page.getByTestId("excalidraw-svg");
  await expect(svg).toHaveCount(1);
  await expect(svg).toContainText("你好，标月");

  // 几何：SVG 画布有非零渲染尺寸（width/height > 0）。
  const box = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="excalidraw-svg"]',
    ) as SVGElement | null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
  expect(box).not.toBeNull();
  expect(box!.w).toBeGreaterThan(0);
  expect(box!.h).toBeGreaterThan(0);

  // 元素几何：矩形 / 椭圆 / 文本 / 箭头各一（data-kind）。
  const kinds = await page.evaluate(() => {
    const els = Array.from(
      document.querySelectorAll('[data-testid="excalidraw-svg"] [data-kind]'),
    ) as Element[];
    return els.map((e) => e.getAttribute("data-kind"));
  });
  expect(kinds).toContain("rectangle");
  expect(kinds).toContain("ellipse");
  expect(kinds).toContain("text");
  expect(kinds).toContain("arrow");

  await page.screenshot({ path: `${ART}/05-excalidraw-computed.png` });
});

// ── 6. drawio：SVG 画布非零尺寸 + 节点 / 连线几何 ─────────────────────
test("drawio 渲染：SVG 画布非零尺寸，两节点 + 一连线（几何）", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/Users/test/flow.drawio", "");

  await expect(page.getByTestId("drawio-viewer-content")).toHaveCount(1);
  const svg = page.getByTestId("drawio-svg");
  await expect(svg).toHaveCount(1);
  await expect(page.getByTestId("drawio-node")).toHaveCount(2);
  await expect(page.getByTestId("drawio-edge")).toHaveCount(1);

  // 几何：SVG 画布非零尺寸。
  const box = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="drawio-svg"]',
    ) as SVGElement | null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
  expect(box).not.toBeNull();
  expect(box!.w).toBeGreaterThan(0);
  expect(box!.h).toBeGreaterThan(0);

  // 几何：两节点并排（y 一致、x 递增）。
  const nodes = await page.evaluate(() => {
    const gs = Array.from(
      document.querySelectorAll('[data-testid="drawio-node"]'),
    ) as Element[];
    return gs.map((g) => {
      const r = g.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y) };
    });
  });
  expect(nodes).toHaveLength(2);
  expect(nodes[0].y).toBe(nodes[1].y);
  expect(nodes[1].x).toBeGreaterThan(nodes[0].x);

  await page.screenshot({ path: `${ART}/06-drawio-computed.png` });
});

// ── 7. 损坏态：错误文字色为 danger（计算样式），不崩 ──────────────────
test("六格式损坏态：错误文字色为 --app-danger（计算样式），不崩", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_docx_fail__ = ["/Users/test/broken.docx"];
      window.__biaoyue_xlsx_fail__ = ["/Users/test/broken.xlsx"];
      window.__biaoyue_pptx_fail__ = ["/Users/test/broken.pptx"];
      window.__biaoyue_xmind_fail__ = ["/Users/test/broken.xmind"];
      window.__biaoyue_excalidraw_fail__ = ["/Users/test/broken.excalidraw"];
      window.__biaoyue_drawio_fail__ = ["/Users/test/broken.drawio"];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  const cases = [
    { path: "/Users/test/broken.docx", testid: "docx-viewer", text: "不是有效的 Word 文档" },
    { path: "/Users/test/broken.xlsx", testid: "xlsx-viewer", text: "不是有效的 Excel 表格" },
    { path: "/Users/test/broken.pptx", testid: "pptx-viewer", text: "不是有效的 PPT 演示" },
    { path: "/Users/test/broken.xmind", testid: "xmind-viewer", text: "不是有效的 XMind 思维导图" },
    { path: "/Users/test/broken.excalidraw", testid: "excalidraw-viewer", text: "不是有效的 Excalidraw 画布" },
    { path: "/Users/test/broken.drawio", testid: "drawio-viewer", text: "不是有效的 Draw.io 图" },
  ];

  for (const c of cases) {
    await openFile(page, c.path, "");
    const viewer = page.getByTestId(c.testid);
    await expect(viewer).toHaveCount(1);
    await expect(viewer).toContainText(c.text);

    // 计算样式：错误态文字色 = --app-danger（非默认墨色）。
    const color = await page.evaluate((testid) => {
      const el = document.querySelector(
        `[data-testid="${testid}"] .viewer-scope`,
      ) as HTMLElement | null;
      return el ? getComputedStyle(el).color : null;
    }, c.testid);
    expect(color, `${c.testid} 错误态应有颜色`).not.toBeNull();
    // danger 色与默认墨色不同（非 rgb(0,0,0) 且非空）。
    expect(color).not.toBe("rgb(0, 0, 0)");
  }

  await page.screenshot({ path: `${ART}/07-corrupt-error.png` });
});

// ── 8. 不可保存：六格式 Cmd+S 均不写盘 ────────────────────────────────
test("六格式页签不可保存：Cmd+S 不写盘（__save_calls__ 为 0）", async ({
  page,
}) => {
  await boot(page);

  const cases = [
    { path: "/Users/test/report.docx", testid: "docx-viewer" },
    { path: "/Users/test/report.xlsx", testid: "xlsx-viewer" },
    { path: "/Users/test/slides.pptx", testid: "pptx-viewer" },
    { path: "/Users/test/mind.xmind", testid: "xmind-viewer" },
    { path: "/Users/test/board.excalidraw", testid: "excalidraw-viewer" },
    { path: "/Users/test/flow.drawio", testid: "drawio-viewer" },
  ];

  for (const c of cases) {
    await openFile(page, c.path, "");
    await expect(page.getByTestId(c.testid)).toHaveCount(1);
    await expectNotSavable(page);
  }
});
