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

/** 多列宽表 xlsx：30 列（默认列宽超出视口），验证列并排 + 横向滚动。 */
const WIDE_XLSX = [
  {
    name: "宽表",
    rows: [
      {
        cells: Array.from({ length: 30 }, (_, i) => ({
          reference: `${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26) + 1}`,
          value: `列${i + 1}`,
          kind: "text" as const,
        })),
        rowIndex: 1,
        hidden: false,
      },
      {
        cells: Array.from({ length: 30 }, (_, i) => ({
          reference: `${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26) + 2}`,
          value: `值${i + 1}`,
          kind: "number" as const,
        })),
        rowIndex: 2,
        hidden: false,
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
  await expect(cells).toHaveCount(60);

  // 列并排：同一行的 30 个单元格 y 坐标一致（同一行盒），x 坐标递增。
  const geometry = await page.evaluate(() => {
    const tds = Array.from(
      document.querySelectorAll('[data-testid="xlsx-cell"]'),
    ) as HTMLElement[];
    return tds.map((td) => {
      const r = td.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) };
    });
  });
  const firstRow = geometry.slice(0, 30);
  const secondRow = geometry.slice(30, 60);
  const rowYs = new Set(firstRow.map((g) => g.y));
  expect(rowYs.size).toBe(1);
  expect(new Set(secondRow.map((g) => g.y)).size).toBe(1);
  // 同一行内 x 严格递增（并排，非竖排）
  for (let i = 1; i < firstRow.length; i += 1) {
    expect(firstRow[i].x).toBeGreaterThan(firstRow[i - 1].x);
  }

  // 横向滚动：网格自然宽度 > 容器宽度，容器可横向滚动。
  const scroll = await page.evaluate(() => {
    const wrap = document.querySelector(
      '[data-testid="xlsx-viewer-content"] .table-wrap',
    ) as HTMLElement;
    const grid = document.querySelector(
      '[data-testid="xlsx-viewer-content"] .xlsx-grid',
    ) as HTMLElement;
    return {
      wrapClient: wrap.clientWidth,
      wrapScroll: wrap.scrollWidth,
      gridWidth: Math.round(grid.getBoundingClientRect().width),
      canScrollX: wrap.scrollWidth > wrap.clientWidth,
    };
  });
  expect(scroll.canScrollX).toBe(true);
  expect(scroll.gridWidth).toBeGreaterThan(scroll.wrapClient);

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
  await expect(content).toContainText("Sample Fidelity Document");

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

  // 排版仍生效：docx-preview 标题 run（span）字号大于正文段落 run。
  const typography = await page.evaluate(() => {
    const headingRun = document.querySelector(
      '[data-testid="docx-viewer-content"] p.docx_heading1 span',
    ) as HTMLElement;
    const p = document.querySelector(
      '[data-testid="docx-viewer-content"] p',
    ) as HTMLElement;
    return {
      headingSize: headingRun ? getComputedStyle(headingRun).fontSize : null,
      pSize: p ? getComputedStyle(p).fontSize : null,
      color: p ? getComputedStyle(p).color : null,
    };
  });
  expect(typography.headingSize).not.toBeNull();
  expect(typography.pSize).not.toBeNull();
  // 标题字号大于正文（标题层级生效）
  expect(parseFloat(typography.headingSize!)).toBeGreaterThan(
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

  // 夹具正文里含 URL 文本（http/https 字样）：docx-preview 把它们当纯文本渲染，
  // 不解析成 img / link / iframe，因此不会产生任何外链请求。
  await openFile(page, "/Users/test/remote.docx", "");

  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Sample Fidelity Document");

  // 无 link / script / iframe / object / embed（夹具的嵌入图是 data: URL，非外链）。
  const dom = await page.evaluate(() => {
    const root = document.querySelector(
      '[data-testid="docx-viewer-content"]',
    ) as HTMLElement;
    return {
      remoteImgs: Array.from(root.querySelectorAll("img")).filter((img) => {
        const src = img.getAttribute("src") ?? "";
        return !src.startsWith("data:") && !src.startsWith("blob:");
      }).length,
      links: root.querySelectorAll("link").length,
      scripts: root.querySelectorAll("script").length,
      iframes: root.querySelectorAll("iframe").length,
      objects: root.querySelectorAll("object, embed").length,
    };
  });
  expect(dom.remoteImgs).toBe(0);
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
    {
      path: "/Users/test/board.excalidraw",
      testid: "excalidraw-viewer-content",
    },
  ];

  for (const c of cases) {
    await openFile(page, c.path, "");
    const el = page.getByTestId(c.testid);
    await expect(el).toHaveCount(1);
    const scope = await page.evaluate((testid) => {
      const node = document.querySelector(
        `[data-testid="${testid}"]`,
      ) as HTMLElement;
      return {
        isViewerScope: node.classList.contains("viewer-scope"),
        isPreviewContent: node.classList.contains("preview-content"),
      };
    }, c.testid);
    expect(scope.isViewerScope, `${c.testid} 应为 viewer-scope`).toBe(true);
    expect(scope.isPreviewContent, `${c.testid} 不应为 preview-content`).toBe(
      false,
    );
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

  const md = page
    .locator(
      '[data-keep-alive-tab][data-keep-alive-active="true"] .preview-content',
    )
    .first();
  await expect(md).toHaveCount(1);
  await expect(md).toContainText("标题");
  // #3115 keep-alive：只读 view 隐藏保留（display:none）而非卸载，但仍不得
  // 出现在活动查看器树里、不得影响 markdown 预览样式。
  const isolation = await page.evaluate(() => {
    const active = document.querySelector(
      '[data-keep-alive-tab][data-keep-alive-active="true"]',
    );
    const scopes = Array.from(
      document.querySelectorAll(".viewer-scope"),
    ) as HTMLElement[];
    return {
      inActive: !!active?.querySelector(".viewer-scope"),
      hiddenOnly:
        scopes.length > 0 &&
        scopes.every((el) => {
          if (el.closest('[data-keep-alive-active="true"]')) return false;
          const wrap = el.closest(
            "[data-keep-alive-tab]",
          ) as HTMLElement | null;
          const cs = getComputedStyle(wrap ?? el);
          // 普通查看器隐藏为 display:none；docx 专用常驻层（#3175）由不透明
          // .content-scroll 以 z-index 盖住（层自身不改 opacity/display）。
          return (
            cs.display === "none" ||
            cs.opacity === "0" ||
            (wrap?.hasAttribute("data-docx-layer") === true &&
              wrap.getAttribute("data-keep-alive-active") === "false")
          );
        }),
      activePreviewContent: !!active?.querySelector(".preview-content"),
    };
  });
  expect(isolation.inActive).toBe(false);
  expect(isolation.hiddenOnly).toBe(true);
  expect(isolation.activePreviewContent).toBe(true);

  await page.screenshot({ path: `${ART}/07-markdown-unaffected.png` });
});
