import { test, expect } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = ".artifacts/2767";

async function openFile(
  page: import("@playwright/test").Page,
  path: string,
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
    [path, content],
  );
  await page.waitForTimeout(300);
}

/** 多列宽表 xlsx：12 列且每列内容较长，自然宽度超出视口，验证列并排 + 横向滚动。 */
const WIDE_XLSX = [
  {
    name: "宽表",
    rows: [
      {
        cells: [
          "序号",
          "姓名",
          "部门",
          "职位",
          "入职日期",
          "基本工资",
          "绩效奖金",
          "社保扣款",
          "公积金",
          "应发合计",
          "实发合计",
          "备注说明",
        ].map((value, i) => ({
          reference: `${String.fromCharCode(65 + i)}1`,
          value,
          kind: "text" as const,
        })),
      },
      {
        cells: [
          "1001",
          "张三丰",
          "技术研发中心",
          "高级软件工程师",
          "2021-03-15",
          "28500.00",
          "8200.50",
          "2380.00",
          "3420.00",
          "36700.50",
          "30900.50",
          "年度绩效 A，含项目奖金",
        ].map((value, i) => ({
          reference: `${String.fromCharCode(65 + i)}2`,
          value,
          kind: i === 0 || i >= 5 ? ("number" as const) : ("text" as const),
        })),
      },
    ],
  },
];

test("xlsx 多列表格横向排布（列并排 + 可横向滚动，不压成单列）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_xlsx_sheets__ = ${JSON.stringify(WIDE_XLSX)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/wide.xlsx", "");

  const viewer = page.getByTestId("xlsx-viewer");
  await expect(viewer).toHaveCount(1);
  const cells = page.getByTestId("xlsx-cell");
  await expect(cells).toHaveCount(24);

  // 列并排：同一行的 12 个单元格 y 坐标一致（同一行盒），x 坐标递增。
  const geometry = await page.evaluate(() => {
    const tds = Array.from(
      document.querySelectorAll('[data-testid="xlsx-cell"]'),
    ) as HTMLElement[];
    return tds.map((td) => {
      const r = td.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) };
    });
  });
  const firstRow = geometry.slice(0, 12);
  const secondRow = geometry.slice(12, 24);
  const rowYs = new Set(firstRow.map((g) => g.y));
  expect(rowYs.size).toBe(1);
  expect(new Set(secondRow.map((g) => g.y)).size).toBe(1);
  // 同一行内 x 严格递增（并排，非竖排）
  for (let i = 1; i < firstRow.length; i += 1) {
    expect(firstRow[i].x).toBeGreaterThan(firstRow[i - 1].x);
  }

  // 横向滚动：表格自然宽度 > 容器宽度，容器可横向滚动。
  const scroll = await page.evaluate(() => {
    const wrap = document.querySelector(
      '[data-testid="xlsx-viewer-content"] .table-wrap',
    ) as HTMLElement;
    const table = document.querySelector(
      '[data-testid="xlsx-viewer-content"] table',
    ) as HTMLElement;
    return {
      wrapClient: wrap.clientWidth,
      wrapScroll: wrap.scrollWidth,
      tableWidth: Math.round(table.getBoundingClientRect().width),
      canScrollX: wrap.scrollWidth > wrap.clientWidth,
    };
  });
  expect(scroll.canScrollX).toBe(true);
  expect(scroll.tableWidth).toBeGreaterThan(scroll.wrapClient);

  await page.screenshot({ path: `${ART}/01-xlsx-multi-column.png` });
});

test("docx 视图使用独立作用域，不继承 Markdown .preview-content 排版", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/notes.docx", "");

  const viewer = page.getByTestId("docx-viewer");
  await expect(viewer).toHaveCount(1);
  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Docx 标题");

  // 作用域独立：docx 内容容器是 .viewer-scope，不是 .preview-content。
  const scope = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="docx-viewer-content"]',
    ) as HTMLElement;
    return {
      isViewerScope: el.classList.contains("viewer-scope"),
      isPreviewContent: el.classList.contains("preview-content"),
      // .preview-content 只应出现在 Markdown 预览（此处不存在）
      previewContentCount: document.querySelectorAll(".preview-content").length,
    };
  });
  expect(scope.isViewerScope).toBe(true);
  expect(scope.isPreviewContent).toBe(false);
  expect(scope.previewContentCount).toBe(0);

  // 排版仍生效：标题是 h1（有独立字号），正文段落存在。
  const typography = await page.evaluate(() => {
    const h1 = document.querySelector(
      '[data-testid="docx-viewer-content"] h1',
    ) as HTMLElement;
    const p = document.querySelector(
      '[data-testid="docx-viewer-content"] p',
    ) as HTMLElement;
    return {
      h1Size: h1 ? getComputedStyle(h1).fontSize : null,
      pSize: p ? getComputedStyle(p).fontSize : null,
      color: p ? getComputedStyle(p).color : null,
    };
  });
  expect(typography.h1Size).not.toBeNull();
  expect(typography.pSize).not.toBeNull();
  // h1 字号大于正文（标题层级生效）
  expect(parseFloat(typography.h1Size!)).toBeGreaterThan(
    parseFloat(typography.pSize!),
  );

  await page.screenshot({ path: `${ART}/02-docx-view.png` });
});

test("docx 含远程图片 / 字体引用时不发起远程请求（节点渲染，零外链）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  const remoteRequests: string[] = [];
  page.on("request", (req) => {
    const url = req.url();
    if (/^https?:\/\//.test(url) && !url.includes("localhost")) {
      remoteRequests.push(url);
    }
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  // 注入一个「含远程图片 altChunk / 远程字体」的 docx 节点树：渲染层只按受控
  // 节点画文本 / 表格，不解析 w:drawing / w:altChunk，因此不会产生任何外链请求。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__biaoyue_docx_blocks__ = [
      {
        paragraph: {
          align: null,
          runs: [
            {
              text: "远程图片占位 https://evil.example.com/pic.png",
              bold: false,
              italic: false,
            },
          ],
        },
      },
      {
        heading: {
          level: 1,
          runs: [
            { text: "含远程字体 https://evil.example.com/font.woff2", bold: false, italic: false },
          ],
        },
      },
    ];
  });

  await openFile(page, "/Users/test/remote.docx", "");

  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("远程图片占位");
  await expect(content).toContainText("含远程字体");

  // 无 img / link / script / iframe，无远程请求。
  const dom = await page.evaluate(() => {
    const root = document.querySelector(
      '[data-testid="docx-viewer-content"]',
    ) as HTMLElement;
    return {
      imgs: root.querySelectorAll("img").length,
      links: root.querySelectorAll("link").length,
      scripts: root.querySelectorAll("script").length,
      iframes: root.querySelectorAll("iframe").length,
      objects: root.querySelectorAll("object, embed").length,
    };
  });
  expect(dom.imgs).toBe(0);
  expect(dom.links).toBe(0);
  expect(dom.scripts).toBe(0);
  expect(dom.iframes).toBe(0);
  expect(dom.objects).toBe(0);
  expect(remoteRequests).toEqual([]);
});

test("pptx / xmind / drawio 视图同样走独立作用域（非 .preview-content）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  const cases = [
    { path: "/Users/test/slides.pptx", testid: "pptx-viewer-content" },
    { path: "/Users/test/mind.xmind", testid: "xmind-viewer-content" },
    { path: "/Users/test/flow.drawio", testid: "drawio-viewer-content" },
    { path: "/Users/test/board.excalidraw", testid: "excalidraw-viewer-content" },
  ];

  for (const c of cases) {
    await openFile(page, c.path, "");
    const el = page.getByTestId(c.testid);
    await expect(el).toHaveCount(1);
    const scope = await page.evaluate((testid) => {
      const node = document.querySelector(`[data-testid="${testid}"]`) as HTMLElement;
      return {
        isViewerScope: node.classList.contains("viewer-scope"),
        isPreviewContent: node.classList.contains("preview-content"),
      };
    }, c.testid);
    expect(scope.isViewerScope, `${c.testid} 应为 viewer-scope`).toBe(true);
    expect(scope.isPreviewContent, `${c.testid} 不应为 preview-content`).toBe(false);
  }

  // 每个 view 各留一张截图（pptx / xmind / drawio / excalidraw）。
  const shots = [
    { path: "/Users/test/slides.pptx", name: "03-pptx-view.png" },
    { path: "/Users/test/mind.xmind", name: "04-xmind-view.png" },
    { path: "/Users/test/flow.drawio", name: "05-drawio-view.png" },
    { path: "/Users/test/board.excalidraw", name: "06-excalidraw-view.png" },
  ];
  for (const s of shots) {
    await openFile(page, s.path, "");
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${ART}/${s.name}` });
  }
});

test("Markdown 预览不受只读 view 样式影响（切回后 .preview-content 仍在）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  // 先开 docx（只读作用域），再开 Markdown。
  await openFile(page, "/Users/test/notes.docx", "");
  await expect(page.getByTestId("docx-viewer-content")).toHaveCount(1);

  await openFile(page, "/Users/test/doc.md", "# 标题\n\n正文");

  const md = page.locator(".preview-content").first();
  await expect(md).toHaveCount(1);
  await expect(md).toContainText("标题");
  // 只读 view 已卸载，无残留 viewer-scope。
  expect(await page.locator(".viewer-scope").count()).toBe(0);

  await page.screenshot({ path: `${ART}/07-markdown-unaffected.png` });
});
