import { test, expect } from "@playwright/test";
import { expectNoModeToggleInMenu } from "../helpers/pane-mode";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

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

/**
 * 延迟只读查看器的读取命令（#2947）：包住 tauri-mock 注入的 invoke，
 * 仅对 pptx / docx 的读取命令等待 delayMs 再回落原实现，并统计调用次数。
 * 其余命令行为不变。
 */
async function delayViewerReads(
  page: import("@playwright/test").Page,
  delayMs: number,
) {
  await page.addInitScript({
    content: `
      (function () {
        var internals = window.__TAURI_INTERNALS__;
        if (!internals) return;
        var original = internals.invoke;
        var delayed = {
          read_pptx_document: 1,
          read_file_base64: 1,
          read_docx_structure_document: 1,
        };
        window.__viewerReadCounts__ = {};
        internals.invoke = function (cmd, args) {
          if (delayed[cmd]) {
            window.__viewerReadCounts__[cmd] =
              (window.__viewerReadCounts__[cmd] || 0) + 1;
            return new Promise(function (resolve) {
              setTimeout(function () {
                resolve(original.call(internals, cmd, args));
              }, ${delayMs});
            });
          }
          return original.call(internals, cmd, args);
        };
      })();
    `,
  });
}

test("打开 .xlsx 路由到只读表格 viewer（sheet 名 / 行 / 格值可见，不进 CM6）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/report.xlsx", "");

  const viewer = page.getByTestId("xlsx-viewer");
  await expect(viewer).toHaveCount(1);
  await expect(page.getByTestId("xlsx-sheet-tab")).toHaveText("Sheet1");
  const cells = page.getByTestId("xlsx-cell");
  await expect(cells).toHaveCount(4);
  await expect(cells.nth(0)).toHaveText("姓名");
  await expect(cells.nth(3)).toHaveText("95");

  // 网格外层不再显示通用 .table-wrap 圆角容器框（只保留单元格网格）。
  const wrapBorder = await page.locator(".xlsx-grid-wrap").evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      top: s.borderTopWidth,
      left: s.borderLeftWidth,
      radius: s.borderTopLeftRadius,
    };
  });
  expect(wrapBorder.top).toBe("0px");
  expect(wrapBorder.left).toBe("0px");
  expect(wrapBorder.radius).toBe("0px");

  // 只读：CM6 容器隐藏且未装载内容、无 contenteditable / 文本输入控件
  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
  await expect(cm.locator(".cm-content")).toHaveText("");
  await expect(page.locator("textarea")).toHaveCount(0);

  // 页签无编辑 / 源码切换入口（模式按钮隐藏，与媒体类同构）
  await expectNoModeToggleInMenu(page);
});

test("打开 .pptx 路由到只读幻灯片 viewer（每页标题 / 文本块可见，不进 CM6）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/slides.pptx", "");

  const viewer = page.getByTestId("pptx-viewer");
  await expect(viewer).toHaveCount(1);
  await expect(page.getByTestId("pptx-slide")).toHaveCount(2);
  await expect(page.getByTestId("pptx-title").nth(0)).toHaveText("第一页标题");
  await expect(page.getByTestId("pptx-block")).toHaveCount(3);

  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
  await expect(cm.locator(".cm-content")).toHaveText("");
  await expect(page.locator("textarea")).toHaveCount(0);
  await expectNoModeToggleInMenu(page);
});

test("损坏 .xlsx 显示可读错误态（不崩、不显示二进制）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_xlsx_fail__ = ["/Users/test/broken.xlsx"];`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/broken.xlsx", "");

  const viewer = page.getByTestId("xlsx-viewer");
  await expect(viewer).toHaveCount(1);
  await expect(viewer).toContainText("不是有效的 Excel 表格");
  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
});

test("损坏 .pptx 显示可读错误态（不崩、不显示二进制）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_pptx_fail__ = ["/Users/test/broken.pptx"];`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/broken.pptx", "");

  const viewer = page.getByTestId("pptx-viewer");
  await expect(viewer).toHaveCount(1);
  await expect(viewer).toContainText("不是有效的 PPT 演示");
  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
});

test("xlsx / pptx 页签不可保存（Cmd+S 不写盘、字节不变）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  for (const path of ["/Users/test/report.xlsx", "/Users/test/slides.pptx"]) {
    await openFile(page, path, "");
    const viewer = path.endsWith(".xlsx")
      ? page.getByTestId("xlsx-viewer")
      : page.getByTestId("pptx-viewer");
    await expect(viewer).toHaveCount(1);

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
});

test("结构化 pptx 幻灯片：形状文本 / 表格 / 图片、翻页与缩放", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        {
          title: "封面", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [
            { kind: "shape", x: 0, y: 0, w: 6096000, h: 6858000, geom: "rect", fill: { type: "solid", color: "#40BAD2" },
              paragraphs: [{ align: "center", runs: [{ text: "封面标题", size: 40, color: "#FFFFFF", bold: true }] }] },
            { kind: "table", x: 0, y: 0, w: 12192000, h: 2000000,
              table: { colWidths: [2000000, 2000000], headerFill: "#40BAD2", rows: [
                { height: 500000, cells: [
                  { paragraphs: [{ runs: [{ text: "表头一", size: 18 }] }], gridSpan: 1, rowSpan: 1 },
                  { paragraphs: [{ runs: [{ text: "表头二", size: 18 }] }], gridSpan: 1, rowSpan: 1 }
                ] },
                { height: 500000, cells: [
                  { paragraphs: [{ runs: [{ text: "值一", size: 12 }] }], gridSpan: 1, rowSpan: 1 },
                  { paragraphs: [{ runs: [{ text: "值二", size: 12 }] }], gridSpan: 1, rowSpan: 1, hidden: true }
                ] }
              ] } }
          ]
        },
        {
          title: "第二页", blocks: [], width: 12192000, height: 6858000,
          shapes: [{ kind: "image", x: 0, y: 0, w: 1000000, h: 1000000, imageEntry: "ppt/media/image1.png" }]
        }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/structured.pptx", "");
  await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(2);
  // #3012：结构化页仍渲染未被形状覆盖的标题（封面 / 第二页 ≠ 各自形状文本）。
  await expect(page.getByTestId("pptx-title")).toHaveCount(2);
  await expect(page.getByTestId("pptx-title").nth(0)).toHaveText("封面");
  await expect(page.getByTestId("pptx-title").nth(1)).toHaveText("第二页");
  await expect(page.locator(".pptx-shape-text")).toContainText("封面标题");
  const shape = page.locator(".pptx-shape").first();
  const geom = await shape.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      width: el.getBoundingClientRect().width,
      height: el.getBoundingClientRect().height,
      bg: s.backgroundColor,
    };
  });
  expect(geom.bg).toBe("rgb(64, 186, 210)");
  expect(geom.width / geom.height).toBeCloseTo(6096000 / 6858000, 2);
  await expect(page.getByTestId("pptx-table")).toContainText("表头一");
  await expect(page.getByTestId("pptx-table")).toContainText("值一");
  await expect(page.getByTestId("pptx-table")).not.toContainText("值二");
  await expect(page.locator('[data-testid="pptx-image"]')).toHaveCount(1);
  // 图片按需加载：src 为 resolve_pptx_image 解析出的本地路径经 convertFileSrc
  // 转换后的 asset:// URL（真机破图修复：WebView 不能直接加载本地路径）。
  await expect(page.locator('[data-testid="pptx-image"]')).toHaveAttribute(
    "src",
    "asset://localhost/%2FUsers%2Ftest%2Fpptx-media%2Fimage1.png",
  );

  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 1 / 2 页");
  await expect(page.getByTestId("pptx-prev")).toBeDisabled();
  await page.getByTestId("pptx-next").click();
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 2 页");
  await expect(page.getByTestId("pptx-next")).toBeDisabled();

  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
  });
  await expect(page.getByTestId("viewer-zoom-value")).toHaveText("110%");
  // 缩放走布局宽度：inner 宽度 = min(960px,100%) × 1.1，滚动容器不再挂 CSS zoom。
  const canvasWidth = () =>
    page
      .locator('[data-slide-index="0"] .pptx-slide-canvas')
      .evaluate((el) => el.getBoundingClientRect().width);
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent("preview-scale", { detail: 0 }));
  });
  await expect(page.getByTestId("viewer-zoom-value")).toHaveText("100%");
  await page.waitForTimeout(200);
  const resetWidth = await canvasWidth();
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
  });
  await expect(page.getByTestId("viewer-zoom-value")).toHaveText("110%");
  await page.waitForTimeout(200);
  const zoomedWidth = await canvasWidth();
  expect(zoomedWidth / resetWidth).toBeCloseTo(1.1, 2);
  expect(
    await page
      .locator(".pptx-slides")
      .evaluate((el) => getComputedStyle(el).zoom),
  ).toBe("1");
});

test("pptx 全屏演示首尾循环翻页（末页→回第 1 页 / 第 1 页←跳末页 / 点击舞台 / Home·End 直达）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        {
          title: "第一页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [{ kind: "shape", x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "第一页正文", size: 28 }] }] }]
        },
        {
          title: "第二页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [{ kind: "shape", x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "第二页正文", size: 28 }] }] }]
        },
        {
          title: "第三页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [{ kind: "shape", x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "第三页正文", size: 28 }] }] }]
        }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/loop-deck.pptx", "");

  await page.getByTestId("pptx-present").click();
  const overlay = page.getByTestId("pptx-presentation");
  await expect(overlay).toBeVisible();
  const canvas = page.locator(".pptx-presentation-canvas");
  await expect(canvas).toContainText("第一页正文");

  // End 直达末页，→ 循环回第 1 页。
  await page.keyboard.press("End");
  await expect(canvas).toContainText("第三页正文");
  await page.keyboard.press("ArrowRight");
  await expect(canvas).toContainText("第一页正文");

  // 第 1 页 ← 跳到末页。
  await page.keyboard.press("ArrowLeft");
  await expect(canvas).toContainText("第三页正文");

  // 末页点击舞台回到第 1 页。
  await page.locator(".pptx-presentation-stage").click();
  await expect(canvas).toContainText("第一页正文");

  // Home 直达第 1 页（从中间页出发）。
  await page.keyboard.press("ArrowRight");
  await expect(canvas).toContainText("第二页正文");
  await page.keyboard.press("Home");
  await expect(canvas).toContainText("第一页正文");

  await page.keyboard.press("Escape");
  await expect(overlay).toHaveCount(0);
});

// #2945 演示入场动画夹具：第 1 页 3 个形状（shapeId 1/2/3），shape 2/3 各挂
// 一个 onClick 淡入步骤；第 2 页无动画（「→」应直接翻页）。
const PPTX_ANIM_SLIDES = `
  window.__biaoyue_pptx_slides__ = [
    {
      title: "动画页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
      shapes: [
        { shapeId: 1, kind: "shape", x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "始终可见", size: 28 }] }] },
        { shapeId: 2, kind: "shape", x: 0, y: 1000000, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "动画一", size: 28 }] }] },
        { shapeId: 3, kind: "shape", x: 0, y: 2000000, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "动画二", size: 28 }] }] }
      ],
      animations: [
        { shapeId: 2, effect: "fade", trigger: "onClick" },
        { shapeId: 3, effect: "fade", trigger: "onClick" }
      ]
    },
    {
      title: "第二页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
      shapes: [{ shapeId: 1, kind: "shape", x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "第二页正文", size: 28 }] }] }]
    }
  ];
`;

test("pptx 演示入场动画：初始隐藏 → 步进出现 → 播完翻页（#2945）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: PPTX_ANIM_SLIDES });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/anim-deck.pptx", "");

  await page.getByTestId("pptx-present").click();
  const overlay = page.getByTestId("pptx-presentation");
  await expect(overlay).toBeVisible();
  const canvas = page.locator(".pptx-presentation-canvas");
  await expect(canvas).toContainText("始终可见");
  await page.screenshot({ path: ".artifacts/2945/anim-initial-hidden.png" });

  const shape1 = canvas.locator('[data-pptx-shape-id="1"]');
  const shape2 = canvas.locator('[data-pptx-shape-id="2"]');
  const shape3 = canvas.locator('[data-pptx-shape-id="3"]');
  await expect(shape1).toHaveCount(1);
  await expect(shape2).toHaveCount(1);
  await expect(shape3).toHaveCount(1);
  const visibilityOf = (loc: ReturnType<typeof canvas.locator>) =>
    loc.evaluate((el) => getComputedStyle(el).visibility);
  // 前置态是 visibility:hidden 而 opacity 恒为 1，单看 opacity 无法区分
  // 「还没出现」与「淡入完成」；用组合态做出现判定。
  const stateOf = (loc: ReturnType<typeof canvas.locator>) =>
    loc.evaluate((el) => {
      const s = getComputedStyle(el);
      return `${s.visibility}/${s.opacity}`;
    });

  // 初始：无动画的形状可见，两个动画对象先隐藏。
  expect(await visibilityOf(shape1)).toBe("visible");
  expect(await visibilityOf(shape2)).toBe("hidden");
  expect(await visibilityOf(shape3)).toBe("hidden");

  // 第 1 次 →：出现第 1 组（淡入到 opacity 1）。
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => stateOf(shape2), { timeout: 2000 }).toBe("visible/1");
  expect(await visibilityOf(shape3)).toBe("hidden");
  await page.screenshot({ path: ".artifacts/2945/anim-step1.png" });

  // 第 2 次 →：出现第 2 组。
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => stateOf(shape3), { timeout: 2000 }).toBe("visible/1");
  expect(await visibilityOf(shape2)).toBe("visible");
  await page.screenshot({ path: ".artifacts/2945/anim-step2.png" });

  // 第 3 次 →：动画播完，翻到第 2 页。
  await page.keyboard.press("ArrowRight");
  await expect(canvas).toContainText("第二页正文");

  // 无动画页按 → 直接翻页（循环回第 1 页）。
  await page.keyboard.press("ArrowRight");
  await expect(canvas).toContainText("始终可见");

  await page.keyboard.press("Escape");
  await expect(overlay).toHaveCount(0);
});

test("pptx 演示自动播放动画：afterPrevious 延时步骤无需点击自动出现（#2945）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        {
          title: "自动页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [
            { shapeId: 1, kind: "shape", x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "静态对象", size: 28 }] }] },
            { shapeId: 2, kind: "shape", x: 0, y: 1000000, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "自动出现", size: 28 }] }] }
          ],
          animations: [{ shapeId: 2, effect: "fade", trigger: "afterPrevious", delayMs: 300 }]
        },
        {
          title: "第二页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [{ shapeId: 1, kind: "shape", x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "第二页正文", size: 28 }] }] }]
        }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/auto-deck.pptx", "");

  await page.getByTestId("pptx-present").click();
  const overlay = page.getByTestId("pptx-presentation");
  await expect(overlay).toBeVisible();
  const canvas = page.locator(".pptx-presentation-canvas");
  const shape2 = canvas.locator('[data-pptx-shape-id="2"]');
  await expect(shape2).toHaveCount(1);

  // 前置态：visibility:hidden（opacity 恒 1，不作出现判据）。
  const stateOf = () =>
    shape2.evaluate((el) => {
      const s = getComputedStyle(el);
      return `${s.visibility}/${s.opacity}`;
    });
  expect(await stateOf()).toBe("hidden/1");

  // 进入页面后无任何点击：300ms 延时 + 淡入，≤2s 内自动出现。
  await expect.poll(stateOf, { timeout: 2500 }).toBe("visible/1");
  await page.screenshot({ path: ".artifacts/2945/anim-autoplay.png" });

  // 自动组播完后按 → 直接翻页。
  await page.keyboard.press("ArrowRight");
  await expect(canvas).toContainText("第二页正文");

  await page.keyboard.press("Escape");
  await expect(overlay).toHaveCount(0);
});

test("结构化 pptx：左侧缩略图 / 全屏演示 / 视频点击交给视频页签引擎", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        {
          title: "媒体页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [
            { kind: "image", x: 0, y: 0, w: 1000000, h: 1000000, image: "data:image/png;base64,iVBORw0KGgo=", href: "开箱即用场景.wmv", linkAction: "ppaction://hlinkfile" },
            { kind: "shape", x: 0, y: 1200000, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "媒体页标题", size: 28 }] }] }
          ]
        },
        {
          title: "第二页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [{ kind: "shape", x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "第二页内容", size: 28 }] }] }]
        }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/media-deck.pptx", "");

  // 缩略图在左、点击切页。
  await expect(page.getByTestId("pptx-thumbnails")).toBeVisible();
  await expect(page.getByTestId("pptx-thumbnail")).toHaveCount(2);
  await page.getByTestId("pptx-thumbnail").nth(1).click();
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 2 页");
  await page.waitForTimeout(600);
  // 滚动只发生在幻灯片列表内部，外层查看器背景/工具条不动。
  const scrollState = await page.evaluate(() => {
    const outer = document.querySelector(".content-scroll") as HTMLElement;
    const slides = document.querySelector(".pptx-slides") as HTMLElement;
    return {
      outerTop: outer.scrollTop,
      outerOverflow: outer.scrollHeight - outer.clientHeight,
      slidesTop: slides.scrollTop,
      slidesOverflow: slides.scrollHeight - slides.clientHeight,
      slidesOverflowY: getComputedStyle(slides).overflowY,
    };
  });
  expect(scrollState.outerTop).toBe(0);
  expect(scrollState.outerOverflow).toBeLessThanOrEqual(1);
  expect(scrollState.slidesOverflowY).toBe("auto");
  expect(scrollState.slidesOverflow).toBeGreaterThan(0);
  expect(scrollState.slidesTop).toBeGreaterThan(0);

  // 演示：铺满视口覆盖层 + 无底部工具条 + 键盘/点击翻页 / Esc 退出。
  await page.getByTestId("pptx-present").click();
  const overlay = page.getByTestId("pptx-presentation");
  await expect(overlay).toBeVisible();
  const box = await overlay.boundingBox();
  const viewport = page.viewportSize();
  expect(
    box &&
      viewport &&
      box.width >= viewport.width - 1 &&
      box.height >= viewport.height - 1,
  ).toBe(true);
  // 底部工具条（上一页/页码/下一页/退出）不再渲染。
  await expect(page.locator(".pptx-presentation-controls")).toHaveCount(0);
  await expect(page.getByTestId("pptx-present-prev")).toHaveCount(0);
  await expect(page.getByTestId("pptx-present-next")).toHaveCount(0);
  await expect(page.getByTestId("pptx-present-index")).toHaveCount(0);
  await expect(page.getByTestId("pptx-present-exit")).toHaveCount(0);
  // 当前页内容可见（第 2 页）。
  const canvas = page.locator(".pptx-presentation-canvas");
  await expect(canvas).toContainText("第二页内容");
  // 键盘 ← 翻回第 1 页。
  await page.keyboard.press("ArrowLeft");
  await expect(canvas).toContainText("媒体页标题");
  // 点击舞台翻回第 2 页。
  await page.locator(".pptx-presentation-stage").click();
  await expect(canvas).toContainText("第二页内容");
  // 键盘 → 已到末页，循环回第 1 页（#2944 首尾循环）。
  await page.keyboard.press("ArrowRight");
  await expect(canvas).toContainText("媒体页标题");
  await page.keyboard.press("Escape");
  await expect(overlay).toHaveCount(0);

  // 格头「更多 → 演示」同样可进入 pptx 全屏放映（不再仅限 markdown）。
  await page.getByTestId("pane-menu-button").click();
  await expect(
    page.locator('[data-testid="pane-menu"] [data-menu-item="presentation"]'),
  ).toBeVisible();
  await page
    .locator('[data-testid="pane-menu"] [data-menu-item="presentation"]')
    .click();
  await expect(page.getByTestId("pptx-presentation")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("pptx-presentation")).toHaveCount(0);

  // 视频点击：resolve_pptx_media → open-document-path → 视频页签（本仓视频引擎）。
  await page.locator("[data-pptx-media]").first().click();
  await page.waitForFunction(() => {
    const w = window;
    const st =
      w.__biaoyue_store__ && w.__biaoyue_store__.getState
        ? w.__biaoyue_store__.getState()
        : null;
    const tab = st && st.activeTabId ? st.tabs[st.activeTabId] : null;
    return !!tab && /开箱即用场景\.wmv$/.test(tab.path || "");
  });
  const active = await page.evaluate(() => {
    const st = window.__biaoyue_store__.getState();
    return st.tabs[st.activeTabId];
  });
  expect(active.fileKind).toBe("video");
});

// 真实幻灯片几何（slide 尺寸 9144000×5143500 EMU = 10in×5.625in）：
// 第 14 页圆角矩形文本框（两段 12pt 项目符号）与第 15 页三列表格
// （行高合计 2667635 EMU = 幻灯片高 51.9%）。三个缺陷票共用这两页。
const PPTX_FIDELITY_SLIDES = `
  window.__biaoyue_pptx_slides__ = [
    {
      title: "p14", blocks: [], width: 9144000, height: 5143500, background: "#FFFFFF",
      shapes: [
        {
          kind: "shape", geom: "roundRect", x: 3741420, y: 1457325, w: 4696460, h: 1080135,
          fill: { type: "solid", color: "#dbe7ff" }, stroke: "#4a86e8", strokeWidth: 12700, anchor: "middle",
          padding: [34290, 68580, 34290, 68580],
          paragraphs: [
            { align: "left", bullet: "●", lineSpacing: 1.5, marginLeft: 171450, indent: -171450,
              runs: [{ text: "致远尽可能的研究可实现方案", size: 12 }] },
            { align: "left", bullet: "●", lineSpacing: 1.5, marginLeft: 171450, indent: -171450,
              runs: [{ text: "双方共同研讨变通方案", size: 12 }] }
          ]
        }
      ]
    },
    {
      title: "p15", blocks: [], width: 9144000, height: 5143500, background: "#FFFFFF",
      shapes: [
        {
          kind: "table", x: 612140, y: 1203960, w: 7985125, h: 3947160,
          table: {
            colWidths: [786765, 2370455, 4827905],
            firstRow: true, headerFill: "#7E0A18", headerTextColor: "#ffffff",
            rows: [
              { height: 601980, cells: [
                { paragraphs: [{ runs: [{ text: "序号", size: 12 }] }], anchor: "middle", padding: [80962, 133350, 80962, 133350] },
                { paragraphs: [{ runs: [{ text: "日期", size: 12 }] }], anchor: "middle", padding: [80962, 133350, 80962, 133350] },
                { paragraphs: [{ runs: [{ text: "内容", size: 12 }] }], anchor: "middle", padding: [80962, 133350, 80962, 133350] }
              ] },
              { height: 733425, cells: [
                { paragraphs: [{ runs: [{ text: "1", size: 12 }] }], anchor: "middle", padding: [80962, 133350, 80962, 133350] },
                { paragraphs: [{ runs: [{ text: "2024-01-01", size: 12 }] }], anchor: "middle", padding: [80962, 133350, 80962, 133350] },
                { paragraphs: [{ runs: [{ text: "第一项工作内容描述", size: 12 }] }], anchor: "middle", padding: [80962, 133350, 80962, 133350] }
              ] },
              { height: 666115, cells: [
                { paragraphs: [{ runs: [{ text: "2", size: 12 }] }], anchor: "middle", padding: [80962, 133350, 80962, 133350] },
                { paragraphs: [{ runs: [{ text: "2024-02-01", size: 12 }] }], anchor: "middle", padding: [80962, 133350, 80962, 133350] },
                { paragraphs: [{ runs: [{ text: "第二项工作内容描述", size: 12 }] }], anchor: "middle", padding: [80962, 133350, 80962, 133350] }
              ] },
              { height: 666115, cells: [
                { paragraphs: [{ runs: [{ text: "3", size: 12 }] }], anchor: "middle", padding: [80962, 133350, 80962, 133350] },
                { paragraphs: [{ runs: [{ text: "2024-03-01", size: 12 }] }], anchor: "middle", padding: [80962, 133350, 80962, 133350] },
                { paragraphs: [{ runs: [{ text: "第三项工作内容描述", size: 12 }] }], anchor: "middle", padding: [80962, 133350, 80962, 133350] }
              ] }
            ]
          }
        }
      ]
    }
  ];
`;

test("pptx 渲染保真：段落字号基准 / 表格行高 / 演示态表格样式 / 项目符号不溢出（#2953 #2954 #2955）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: PPTX_FIDELITY_SLIDES });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/fidelity.pptx", "");

  // ── #2955 项目符号：圆点左缘必须在文本框内（≥ 形状左缘），不能溢出到框外。
  const bullet = await page.evaluate(() => {
    const shape = document.querySelector(
      '[data-testid="pptx-slide"][data-slide-index="0"] .pptx-shape',
    ) as HTMLElement;
    const dot = shape?.querySelector(".pptx-bullet") as HTMLElement;
    const run = dot?.nextElementSibling as HTMLElement | null;
    if (!shape || !dot) return null;
    const sr = shape.getBoundingClientRect();
    const br = dot.getBoundingClientRect();
    const rr = run?.getBoundingClientRect();
    return {
      dotLeftRel: br.left - sr.left,
      runLeftRel: rr ? rr.left - sr.left : null,
      dotFontSize: getComputedStyle(dot).fontSize,
      runFontSize: rr ? getComputedStyle(run).fontSize : null,
      paraFontSize: getComputedStyle(shape.querySelector(".pptx-paragraph"))
        .fontSize,
      canvasWidth: sr.width,
    };
  });
  expect(bullet).not.toBeNull();
  expect(bullet!.dotLeftRel).toBeGreaterThanOrEqual(1);
  // 圆点 em 基准必须是段落字号本身（修复前继承 .viewer-scope 的 17px）。
  expect(parseFloat(bullet!.dotFontSize)).toBeCloseTo(
    parseFloat(bullet!.paraFontSize) * 0.58,
    1,
  );

  // ── #2953 缩略图：表格高度必须完整落在缩略图画布内，且与主画布几何比例一致。
  await page.getByTestId("pptx-thumbnail").nth(1).click();
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 2 页");
  await page.waitForTimeout(400);
  const thumbGeo = await page.evaluate(() => {
    const canvas = document.querySelector(
      '[data-testid="pptx-thumbnail"][aria-current="true"] .pptx-thumb-slide',
    ) as HTMLElement;
    const table = canvas?.querySelector(".pptx-thumb-table") as HTMLElement;
    if (!canvas || !table) return null;
    const cr = canvas.getBoundingClientRect();
    const tr = table.getBoundingClientRect();
    return {
      canvasH: cr.height,
      tableH: tr.height,
      tableW: tr.width,
      canvasW: cr.width,
    };
  });
  expect(thumbGeo).not.toBeNull();
  expect(thumbGeo!.tableH).toBeLessThanOrEqual(thumbGeo!.canvasH + 1);

  // 主画布表格高度占比（编辑态）≈ 行高合计 / 幻灯片高 = 51.9%。
  const editorGeo = await page.evaluate(() => {
    const canvas = document.querySelector(
      '[data-testid="pptx-slide"][data-slide-index="1"] .pptx-slide-canvas',
    ) as HTMLElement;
    const frame = canvas?.querySelector(".pptx-table-frame") as HTMLElement;
    const table = canvas?.querySelector(".pptx-table") as HTMLElement;
    if (!canvas || !frame || !table) return null;
    const cr = canvas.getBoundingClientRect();
    const fr = frame.getBoundingClientRect();
    const tr = table.getBoundingClientRect();
    return {
      canvasW: cr.width,
      canvasH: cr.height,
      frameW: fr.width,
      frameH: fr.height,
      tableH: tr.height,
      frameTopRel: fr.top - cr.top,
      frameBottomRel: fr.bottom - cr.top,
    };
  });
  expect(editorGeo).not.toBeNull();
  const editorTableFrac = editorGeo!.tableH / editorGeo!.canvasH;
  expect(editorTableFrac).toBeGreaterThan(0.519 - 0.03);
  expect(editorTableFrac).toBeLessThan(0.519 + 0.03);
  // 表格总高 = 行高合计，不再撑满框（框高 76.7% → 表格 51.9%）。
  expect(editorGeo!.frameH / editorGeo!.canvasH).toBeLessThan(0.55);
  // 表格顶边按 shape.y 定位（23.4%），顶边 + 行高合计 ≤ 画布高。
  expect(editorGeo!.frameTopRel / editorGeo!.canvasH).toBeCloseTo(0.234, 1);
  expect(editorGeo!.frameBottomRel).toBeLessThanOrEqual(editorGeo!.canvasH + 1);

  // ── #2954 演示态：portal 到 body 后表格仍须拿到宽度/边框/内边距样式。
  await page.getByTestId("pptx-present").click();
  await expect(page.getByTestId("pptx-presentation")).toBeVisible();
  await page.waitForTimeout(300);
  const presentGeo = await page.evaluate(() => {
    const canvas = document.querySelector(
      ".pptx-presentation-canvas .pptx-slide-canvas",
    ) as HTMLElement;
    const frame = document.querySelector(
      ".pptx-presentation-canvas .pptx-table-frame",
    ) as HTMLElement;
    const table = document.querySelector(
      ".pptx-presentation-canvas .pptx-table",
    ) as HTMLElement;
    const td = document.querySelector(
      ".pptx-presentation-canvas .pptx-table td",
    ) as HTMLElement;
    if (!canvas || !frame || !table || !td) return null;
    const cr = canvas.getBoundingClientRect();
    const fr = frame.getBoundingClientRect();
    const tr = table.getBoundingClientRect();
    const cs = getComputedStyle(td);
    return {
      canvasW: cr.width,
      canvasH: cr.height,
      frameW: fr.width,
      tableW: tr.width,
      tableH: tr.height,
      tdBorderTop: cs.borderTopWidth,
      tdPaddingLeft: cs.paddingLeft,
      tdPaddingTop: cs.paddingTop,
    };
  });
  expect(presentGeo).not.toBeNull();
  expect(presentGeo!.tableW / presentGeo!.canvasW).toBeGreaterThan(
    0.873 - 0.03,
  );
  expect(presentGeo!.tableW / presentGeo!.canvasW).toBeLessThan(0.873 + 0.03);
  expect(presentGeo!.tableH / presentGeo!.canvasH).toBeGreaterThan(
    0.519 - 0.03,
  );
  expect(presentGeo!.tableH / presentGeo!.canvasH).toBeLessThan(0.519 + 0.03);
  expect(parseFloat(presentGeo!.tdBorderTop)).toBeGreaterThan(0);
  expect(parseFloat(presentGeo!.tdPaddingLeft)).toBeGreaterThan(0);
  expect(parseFloat(presentGeo!.tdPaddingTop)).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("pptx-presentation")).toHaveCount(0);
});

test("pptx 渐变填充：两 stop 线性渐变渲染为 CSS linear-gradient 两色（#2987）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        {
          title: "渐变页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [
            { kind: "shape", x: 0, y: 0, w: 6096000, h: 800000, geom: "roundRect",
              fill: { type: "linearGradient", stops: [ { pos: 0, color: "#ED7D31" }, { pos: 1, color: "#FFC000" } ], angle: 90 },
              paragraphs: [{ runs: [{ text: "圆角渐变", size: 18 }] }] },
            { kind: "shape", x: 0, y: 1000000, w: 6096000, h: 800000, geom: "rect",
              fill: { type: "solid", color: "#40BAD2" },
              paragraphs: [{ runs: [{ text: "纯色", size: 18 }] }] }
          ]
        },
        {
          title: "纯色页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [
            { kind: "shape", x: 0, y: 0, w: 6096000, h: 800000, geom: "rect",
              fill: { type: "solid", color: "#40BAD2" },
              paragraphs: [{ runs: [{ text: "第二页", size: 18 }] }] }
          ]
        }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/gradient.pptx", "");
  await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(2);

  const grad = await page.evaluate(() => {
    const shape = document.querySelector(
      '[data-testid="pptx-slide-canvas"] .pptx-shape',
    ) as HTMLElement;
    const solid = document.querySelectorAll(
      '[data-testid="pptx-slide-canvas"] .pptx-shape',
    )[1] as HTMLElement;
    return {
      gradBg: getComputedStyle(shape).backgroundImage,
      solidBg: getComputedStyle(solid).backgroundImage,
      solidColor: getComputedStyle(solid).backgroundColor,
    };
  });
  expect(grad.gradBg).toContain("linear-gradient");
  expect(grad.gradBg).toContain("rgb(237, 125, 49)");
  expect(grad.gradBg).toContain("rgb(255, 192, 0)");
  expect(grad.solidBg).not.toContain("linear-gradient");
  expect(grad.solidColor).toBe("rgb(64, 186, 210)");

  // 切页无残留：第 2 页只剩 solid 形状，无渐变背景图。
  await page.getByTestId("pptx-next").click();
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 2 页");
  const page2 = await page.evaluate(() => {
    const canvas = document.querySelector(
      '[data-slide-index="1"] .pptx-slide-canvas',
    ) as HTMLElement;
    const shapes = Array.from(
      document.querySelectorAll('[data-slide-index="1"] .pptx-shape'),
    ) as HTMLElement[];
    return {
      canvasBgImage: getComputedStyle(canvas).backgroundImage,
      shapeBgs: shapes.map((s) => getComputedStyle(s).backgroundImage),
    };
  });
  expect(page2.shapeBgs.some((b) => b.includes("linear-gradient"))).toBe(false);
  expect(page2.canvasBgImage).not.toContain("linear-gradient");
});

test("pptx 加载期无整页文字占位：容器常驻，就绪后幻灯片可见（#2947）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await delayViewerReads(page, 1500);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    (
      w as {
        __biaoyue_openFile__?: (
          path: string,
          content: string,
          title: string,
        ) => void;
      }
    ).__biaoyue_openFile__?.("/Users/test/slides.pptx", "", "slides.pptx");
  });
  await expect(page.getByTestId("pptx-viewer-content")).toHaveCount(1, {
    timeout: 200,
  });
  const loadingText = await page.evaluate(
    () =>
      document.querySelector('[data-testid="pptx-viewer"]')?.textContent ?? "",
  );
  expect(loadingText).not.toContain("正在读取 PPT 演示");
  expect(loadingText).not.toContain("空演示");
  await page.screenshot({ path: ".artifacts/2947/pptx-loading-no-text.png" });

  // 就绪后幻灯片直接可见。
  await expect(page.getByTestId("pptx-slide")).toHaveCount(2);
  await expect(page.getByTestId("pptx-title").nth(0)).toHaveText("第一页标题");
});

test("pptx 二次打开命中会话级缓存：不再等待读取（#2947）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await delayViewerReads(page, 1500);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/cached.pptx", "");
  await expect(page.getByTestId("pptx-slide")).toHaveCount(2);
  const firstCounts = await page.evaluate(
    () => (window as unknown as Record<string, unknown>).__viewerReadCounts__,
  );
  expect(firstCounts["read_pptx_document"]).toBeGreaterThanOrEqual(1);
  const firstReads = firstCounts["read_pptx_document"];

  // 关掉页签再打开同一路径：命中缓存，读取命令不再被调用。
  const closed = await page.evaluate(() => {
    const st = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            activeTabId: string | null;
            closeTab: (id: string) => void;
          };
        };
      }
    ).__biaoyue_store__.getState();
    const id = st.activeTabId;
    if (!id) return false;
    st.closeTab(id);
    return true;
  });
  expect(closed).toBe(true);
  await page.waitForTimeout(200);

  await openFile(page, "/Users/test/cached.pptx", "");
  await expect(page.getByTestId("pptx-slide")).toHaveCount(2);
  const secondCounts = await page.evaluate(
    () => (window as unknown as Record<string, unknown>).__viewerReadCounts__,
  );
  expect(secondCounts["read_pptx_document"]).toBe(firstReads);
  await page.screenshot({ path: ".artifacts/2947/pptx-cached-reopen.png" });
});

test("pptx 标题占位：正文在前的页标题严格取占位文本（#2984）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        { title: "真实标题", blocks: ["正文首句", "正文次句"] },
        { title: "次页标题", blocks: ["次页正文"] }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/ph-title.pptx", "");

  await expect(page.getByTestId("pptx-slide")).toHaveCount(2);
  await expect(page.getByTestId("pptx-title").nth(0)).toHaveText("真实标题");
  await expect(page.getByTestId("pptx-title").nth(1)).toHaveText("次页标题");
  // 正文首句不得出现在标题位。
  await expect(page.getByTestId("pptx-title").nth(0)).not.toContainText(
    "正文首句",
  );
  const blocks = page.getByTestId("pptx-block");
  await expect(blocks).toHaveCount(3);
  await expect(blocks.nth(0)).toHaveText("正文首句");
  await expect(blocks.nth(1)).toHaveText("正文次句");
  await expect(blocks.nth(2)).toHaveText("次页正文");
  // 标题文本不得同时作为正文块重复出现。
  const blockTexts = await blocks.allTextContents();
  expect(blockTexts).not.toContain("真实标题");
});

test("pptx 不支持元素原位占位 + 聚合诊断徽标（#2986）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        {
          title: "图表页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [
            { kind: "shape", shapeId: 1, x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "标题", size: 28 }] }] }
          ],
          diagnostics: [
            { kind: "chart", shapeId: "9", detail: "图表 / SmartArt / OLE（销售图表）暂不支持" },
            { kind: "unsupported-geometry", shapeId: "11", detail: "不支持的预设几何：weirdCustomPrst" }
          ]
        },
        {
          title: "干净页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [
            { kind: "shape", shapeId: 2, x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "干净正文", size: 28 }] }] }
          ]
        }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/diag-deck.pptx", "");

  // 第 1 页：占位卡 ≥1 且含「图表」/「不支持的形状」文字。
  const slide1 = page.locator(
    '[data-testid="pptx-slide"][data-slide-index="0"]',
  );
  await expect(
    slide1.locator('[data-testid="pptx-placeholder-card"]'),
  ).toHaveCount(2);
  await expect(slide1.locator(".pptx-placeholder-text").first()).toContainText(
    "图表",
  );
  await expect(slide1.locator(".pptx-placeholder-text").nth(1)).toContainText(
    "不支持的形状",
  );

  // 诊断徽标计数 ≥1，点击展开逐行列表。
  const badge = page.getByTestId("pptx-diagnostics");
  await expect(badge).toHaveCount(1);
  await expect(badge).toHaveText("2 项不支持元素");
  await badge.click();
  await expect(page.getByTestId("pptx-diagnostics-list")).toBeVisible();
  await expect(page.locator(".pptx-diagnostics-list li")).toHaveCount(2);

  // 缩略图不渲染占位卡（#3036）：保持缩略图干净，占位只在主画布。
  await expect(
    page.locator('[data-testid="pptx-thumbnail"]').first().locator(".pptx-thumb-placeholder-card"),
  ).toHaveCount(0);
  await expect(
    page.locator('[data-testid="pptx-thumbnail"]').first().locator(".pptx-placeholder-card"),
  ).toHaveCount(0);

  // 第 2 页（无诊断）：占位卡数=0、徽标不渲染。
  await page.getByTestId("pptx-next").click();
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 2 页");
  const slide2 = page.locator(
    '[data-testid="pptx-slide"][data-slide-index="1"]',
  );
  await expect(
    slide2.locator('[data-testid="pptx-placeholder-card"]'),
  ).toHaveCount(0);
  await expect(page.getByTestId("pptx-diagnostics")).toHaveCount(0);

  // 切回第 1 页：占位卡与徽标回归，无残留错乱。
  await page.getByTestId("pptx-prev").click();
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 1 / 2 页");
  await expect(
    slide1.locator('[data-testid="pptx-placeholder-card"]'),
  ).toHaveCount(2);
  await expect(page.getByTestId("pptx-diagnostics")).toHaveText(
    "2 项不支持元素",
  );

  await page.screenshot({ path: ".artifacts/2986/open-placeholder.png" });
});

test("pptx 诊断状态覆盖：切页无残留 / 无诊断页零残留（#2986）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        {
          title: "图表页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [{ kind: "shape", shapeId: 1, x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "标题", size: 28 }] }] }],
          diagnostics: [{ kind: "chart", shapeId: "9", detail: "图表 / SmartArt / OLE（销售图表）暂不支持" }]
        },
        {
          title: "干净页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [{ kind: "shape", shapeId: 2, x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "干净正文", size: 28 }] }] }]
        }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/clean2986.pptx", "");
  await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(2);
  await page.getByTestId("pptx-next").click();
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 2 页");
  await expect(
    page.locator(
      '[data-testid="pptx-slide"][data-slide-index="1"] [data-testid="pptx-placeholder-card"]',
    ),
  ).toHaveCount(0);
  await expect(page.getByTestId("pptx-diagnostics")).toHaveCount(0);
  await page.screenshot({ path: ".artifacts/2986/empty-diagnostics.png" });

  await page.getByTestId("pptx-prev").click();
  await expect(page.getByTestId("pptx-diagnostics")).toHaveText(
    "1 项不支持元素",
  );
  await page.getByTestId("pptx-next").click();
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 2 页");
  await expect(page.getByTestId("pptx-diagnostics")).toHaveCount(0);
  await expect(
    page.locator(
      '[data-testid="pptx-slide"][data-slide-index="1"] [data-testid="pptx-placeholder-card"]',
    ),
  ).toHaveCount(0);
  await page.screenshot({ path: ".artifacts/2986/switch-no-residue.png" });
});

test("pptx 损坏样本 fail-closed：整体失败无可读错误态（#2986）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_pptx_fail__ = ["/Users/test/broken2986.pptx"];`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/broken2986.pptx", "");
  const viewer = page.getByTestId("pptx-viewer");
  await expect(viewer).toContainText("不是有效的 PPT 演示");
  await expect(page.getByTestId("pptx-placeholder-card")).toHaveCount(0);
  await expect(page.getByTestId("pptx-diagnostics")).toHaveCount(0);
  await page.screenshot({ path: ".artifacts/2986/corrupt-fail-closed.png" });
});

test("xlsx 网格外层不显示圆角容器边框（保留横向滚动）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/report.xlsx", "");
  await expect(page.getByTestId("xlsx-table")).toBeVisible();
  const style = await page.locator(".xlsx-grid-wrap").evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      borderTop: s.borderTopWidth,
      borderRight: s.borderRightWidth,
      radius: s.borderTopLeftRadius,
      overflowX: s.overflowX,
    };
  });
  expect(style.borderTop).toBe("0px");
  expect(style.borderRight).toBe("0px");
  expect(style.radius).toBe("0px");
  expect(style.overflowX).toBe("auto");
  // 网格滚动区吃满查看器剩余高度（不再锁在 70vh 小容器里），外层页面不滚动。
  const fullHeight = await page.evaluate(() => {
    const wrap = document.querySelector(".xlsx-grid-wrap") as HTMLElement;
    const outer = document.querySelector(".content-scroll") as HTMLElement;
    return {
      gridH: wrap.getBoundingClientRect().height,
      viewportH: window.innerHeight,
      wrapOverflowY: getComputedStyle(wrap).overflowY,
      maxHeight: getComputedStyle(wrap).maxHeight,
      outerOverflow: outer.scrollHeight - outer.clientHeight,
    };
  });
  expect(fullHeight.gridH).toBeGreaterThan(fullHeight.viewportH * 0.65);
  expect(fullHeight.wrapOverflowY).toBe("auto");
  expect(fullHeight.maxHeight).toBe("none");
  expect(fullHeight.outerOverflow).toBeLessThanOrEqual(1);
});

test("pptx normAutofit：文本不溢出形状框 + 显式 fontScale 严格值 + 普通回归（#2988）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        {
          title: "autofit", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [
            { kind: "shape", x: 0, y: 0, w: 1000000, h: 2000000, geom: "rect", fill: "#40BAD2",
              autofit: "norm",
              paragraphs: [{ runs: [{ text: "很长的中文文本".repeat(30), size: 24 }] }] },
            { kind: "shape", x: 1100000, y: 0, w: 1000000, h: 1000000, geom: "rect", fill: "#ED7D31",
              autofit: "norm", fontScale: 62.5, lnSpcReduction: 10,
              paragraphs: [{ runs: [{ text: "显式缩放", size: 24 }] }] },
            { kind: "shape", x: 2200000, y: 0, w: 1000000, h: 1000000, geom: "rect", fill: "#A5A5A5",
              paragraphs: [{ runs: [{ text: "普通形状不收缩", size: 24 }] }] }
          ]
        },
        { title: "第二页", blocks: [], width: 12192000, height: 6858000,
          shapes: [{ kind: "shape", x: 0, y: 0, w: 1000000, h: 1000000, geom: "rect", fill: "#70AD47",
            paragraphs: [{ runs: [{ text: "次页", size: 24 }] }] }] }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/autofit.pptx", "");
  await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(2);

  // ① normAutofit：文本 boundingRect ≤ 形状 boundingRect（不溢出）。
  const overflowCheck = await page.evaluate(() => {
    const shape = document.querySelector(".pptx-shape") as HTMLElement;
    const text = shape.querySelector(".pptx-shape-text") as HTMLElement;
    const sr = shape.getBoundingClientRect();
    const tr = text.getBoundingClientRect();
    return {
      scale: text.getAttribute("data-autofit-scale"),
      textBottom: tr.bottom,
      shapeBottom: sr.bottom,
      textRight: tr.right,
      shapeRight: sr.right,
    };
  });
  expect(overflowCheck.scale).not.toBeNull();
  expect(Number(overflowCheck.scale)).toBeLessThan(100);
  expect(overflowCheck.textBottom).toBeLessThanOrEqual(
    overflowCheck.shapeBottom + 1,
  );
  expect(overflowCheck.textRight).toBeLessThanOrEqual(
    overflowCheck.shapeRight + 1,
  );
  await page.screenshot({ path: ".artifacts/2988/01-autofit-shrink.png" });

  // ② 显式 fontScale：计算字号严格等于 pt × scale/100（24 × 0.625 = 15pt）。
  const explicit = await page.evaluate(() => {
    const shapes = Array.from(document.querySelectorAll(".pptx-shape"));
    const shape = shapes[1] as HTMLElement;
    const text = shape.querySelector(".pptx-shape-text") as HTMLElement;
    const p = text.querySelector(".pptx-paragraph") as HTMLElement;
    const span = p.querySelector("span") as HTMLElement;
    const canvas = document.querySelector(".pptx-slide-canvas") as HTMLElement;
    const widthPt = 12192000 / 12700;
    const canvasPx = canvas.getBoundingClientRect().width;
    const fontSizePx = parseFloat(getComputedStyle(span).fontSize);
    return {
      scale: text.getAttribute("data-autofit-scale"),
      fontSizePt: (fontSizePx * widthPt) / canvasPx,
    };
  });
  expect(explicit.scale).toBe("62.5");
  expect(explicit.fontSizePt).toBeCloseTo(15, 1);
  await page.screenshot({ path: ".artifacts/2988/02-explicit-fontscale.png" });

  // ③ 普通形状：无 data-autofit-scale（不收缩）。
  const normal = await page.evaluate(() => {
    const shapes = Array.from(document.querySelectorAll(".pptx-shape"));
    const text = (shapes[2] as HTMLElement).querySelector(
      ".pptx-shape-text",
    ) as HTMLElement;
    return text.getAttribute("data-autofit-scale");
  });
  expect(normal).toBeNull();
  await page.screenshot({ path: ".artifacts/2988/03-normal-overflow.png" });

  // 切页无残留：翻到次页再翻回，autofit 标注仍正确、无重复节点。
  await page.getByTestId("pptx-next").click();
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 2 页");
  await page.getByTestId("pptx-prev").click();
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 1 / 2 页");
  const activeSlide = page.locator(
    '[data-testid="pptx-slide"][data-slide-index="0"]',
  );
  await expect(activeSlide.locator(".pptx-shape")).toHaveCount(3);
  await expect(
    activeSlide.locator(".pptx-shape-text[data-autofit-scale]"),
  ).toHaveCount(2);
  await page.screenshot({ path: ".artifacts/2988/04-switch-no-residue.png" });
});

// 5.1 全链汇验（#2991 / A-8.1）：PPTX「打开 → 渲染 → 损坏 → 不可保存」四态。
// mock 桥只认 __biaoyue_pptx_slides__ 注入的与 sample-fidelity.pptx 同构数据，
// 不读真实字节；真实文件级验证已由 #2982 抽检与各渲染票完成。
test.describe("5.1 汇验：PPTX 四态全链", () => {
  const PPTX_51_SCENE = `
    window.__biaoyue_pptx_slides__ = [
      {
        title: "真实标题", index: 1, blocks: ["正文首句", "正文次句"],
        width: 12192000, height: 6858000, background: "#FFFFFF",
        shapes: [
          { kind: "shape", shapeId: "2", x: 0, y: 0, w: 6096000, h: 800000,
            geom: "roundRect",
            fill: { type: "linearGradient", stops: [ { pos: 0, color: "#ED7D31" }, { pos: 1, color: "#FFC000" } ], angle: 90 },
            paragraphs: [{ runs: [{ text: "渐变标题", size: 28 }] }] },
          { kind: "shape", shapeId: "3", x: 0, y: 1000000, w: 1000000, h: 2000000,
            geom: "rect", fill: { type: "solid", color: "#40BAD2" }, autofit: "norm",
            paragraphs: [{ runs: [{ text: "很长的中文文本".repeat(30), size: 24 }] }] }
        ],
        diagnostics: [
          { kind: "chart", shapeId: "9", detail: "图表 / SmartArt / OLE（销售图表）暂不支持" }
        ]
      },
      {
        title: "次页标题", index: 2, blocks: ["次页正文"],
        width: 12192000, height: 6858000, background: "#FFFFFF",
        shapes: [
          { kind: "shape", shapeId: "4", x: 0, y: 0, w: 6096000, h: 800000,
            geom: "rect", fill: { type: "solid", color: "#70AD47" },
            paragraphs: [{ runs: [{ text: "次页纯色", size: 28 }] }] }
        ]
      }
    ];
  `;

  test("PPTX 四态全链：打开 → 渲染 → 损坏 → 不可保存（#2991）", async ({
    page,
  }) => {
    const external: string[] = [];
    page.on("request", (r) => {
      if (!r.url().startsWith("http://localhost")) external.push(r.url());
    });
    await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
    await page.addInitScript({ content: PPTX_51_SCENE });
    await page.goto(APP_URL, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="pane-header"]', {
      timeout: 10000,
    });

    await openFile(page, "/Users/test/sample-fidelity.pptx", "");
    const viewer = page.getByTestId("pptx-viewer");
    await expect(viewer).toHaveCount(1);

    await expect(page.getByTestId("pptx-slide")).toHaveCount(2);
    await expect(page.getByTestId("pptx-slide-index")).toHaveText(
      "第 1 / 2 页",
    );
    const shapeTexts = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          '[data-testid="pptx-slide"][data-slide-index="0"] .pptx-shape-text',
        ),
      ).map((el) => el.textContent ?? ""),
    );
    expect(shapeTexts.some((t) => t.includes("渐变标题"))).toBe(true);
    expect(shapeTexts.some((t) => t.includes("正文首句"))).toBe(false);

    // 渐变（#2987）：计算样式为两 stop linear-gradient，两色标都在。
    const grad = await page.evaluate(() => {
      const shape = document.querySelector(
        '[data-testid="pptx-slide"][data-slide-index="0"] .pptx-shape',
      ) as HTMLElement;
      const s = getComputedStyle(shape);
      return {
        bg: s.backgroundImage,
        w: shape.getBoundingClientRect().width,
        h: shape.getBoundingClientRect().height,
      };
    });
    expect(grad.bg).toContain("linear-gradient");
    expect(grad.bg).toContain("rgb(237, 125, 49)");
    expect(grad.bg).toContain("rgb(255, 192, 0)");
    expect(grad.w / grad.h).toBeCloseTo(6096000 / 800000, 1);

    // 占位卡 + 聚合诊断（#2986）：图表占位卡含「图表」，徽标计数 = 1。
    const slide1 = page.locator(
      '[data-testid="pptx-slide"][data-slide-index="0"]',
    );
    await expect(
      slide1.locator('[data-testid="pptx-placeholder-card"]'),
    ).toHaveCount(1);
    await expect(
      slide1.locator(".pptx-placeholder-text").first(),
    ).toContainText("图表");
    await expect(page.getByTestId("pptx-diagnostics")).toHaveText(
      "1 项不支持元素",
    );

    // autofit（#2988）：长文本形状带收缩标注且文本不溢出形状框。
    const autofit = await page.evaluate(() => {
      const shape = document.querySelectorAll(
        '[data-testid="pptx-slide"][data-slide-index="0"] .pptx-shape',
      )[1] as HTMLElement;
      const text = shape.querySelector(".pptx-shape-text") as HTMLElement;
      const sr = shape.getBoundingClientRect();
      const tr = text.getBoundingClientRect();
      return {
        scale: text.getAttribute("data-autofit-scale"),
        textBottom: tr.bottom,
        shapeBottom: sr.bottom,
      };
    });
    expect(autofit.scale).not.toBeNull();
    expect(Number(autofit.scale)).toBeLessThan(100);
    expect(autofit.textBottom).toBeLessThanOrEqual(autofit.shapeBottom + 1);

    // SourceRef 锚点（#2985）：slide.index 从 1 起（页码显示「第 1 / 2 页」），
    // shapeId 为 p:cNvPr/@id 原值字符串透传到 DOM。
    await expect(page.getByTestId("pptx-slide-index")).toHaveText(
      "第 1 / 2 页",
    );
    const anchorIds = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          '[data-testid="pptx-slide"][data-slide-index="0"] [data-pptx-shape-id]',
        ),
      ).map((el) => el.getAttribute("data-pptx-shape-id")),
    );
    expect(anchorIds).toContain("2");
    expect(anchorIds).toContain("3");
    await page.screenshot({ path: ".artifacts/2991/pptx-open-render.png" });

    await page.getByTestId("pptx-next").click();
    await expect(page.getByTestId("pptx-slide-index")).toHaveText(
      "第 2 / 2 页",
    );
    const page2 = await page.evaluate(() => {
      const shapes = Array.from(
        document.querySelectorAll('[data-slide-index="1"] .pptx-shape'),
      ) as HTMLElement[];
      return {
        shapeBgs: shapes.map((s) => getComputedStyle(s).backgroundImage),
        cardCount: document.querySelectorAll(
          '[data-slide-index="1"] [data-testid="pptx-placeholder-card"]',
        ).length,
        badgeCount: document.querySelectorAll(
          '[data-testid="pptx-diagnostics"]',
        ).length,
      };
    });
    expect(page2.shapeBgs.some((b) => b.includes("linear-gradient"))).toBe(
      false,
    );
    expect(page2.cardCount).toBe(0);
    expect(page2.badgeCount).toBe(0);
    await page.screenshot({
      path: ".artifacts/2991/pptx-switch-no-residue.png",
    });

    await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      (
        w as {
          __biaoyue_pptx_fail__?: string[];
        }
      ).__biaoyue_pptx_fail__ = ["/Users/test/broken-51.pptx"];
    });
    await openFile(page, "/Users/test/broken-51.pptx", "");
    await expect(viewer).toContainText("不是有效的 PPT 演示");
    await expect(page.getByTestId("pptx-placeholder-card")).toHaveCount(0);
    await expect(page.getByTestId("pptx-diagnostics")).toHaveCount(0);
    await page.screenshot({ path: ".artifacts/2991/pptx-corrupt.png" });

    await openFile(page, "/Users/test/sample-fidelity.pptx", "");
    await expect(page.getByTestId("pptx-slide")).toHaveCount(2);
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
    await page.screenshot({ path: ".artifacts/2991/pptx-nosave.png" });

    expect(external).toEqual([]);
  });
});

test("pptx 非演示模式键盘翻页：ArrowRight / PageDown / ArrowLeft / PageUp / Home / End（夹紧不循环）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        { title: "第一页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [{ kind: "shape", x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "第一页正文", size: 28 }] }] }] },
        { title: "第二页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [{ kind: "shape", x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "第二页正文", size: 28 }] }] }] }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/keyboard-deck.pptx", "");

  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 1 / 2 页");
  await expect(page.getByTestId("pptx-prev")).toBeDisabled();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 2 页");
  await expect(page.getByTestId("pptx-next")).toBeDisabled();
  // 末页再 → 夹紧，不循环。
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 2 页");
  await page.keyboard.press("PageDown");
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 2 页");
  await page.keyboard.press("PageUp");
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 1 / 2 页");
  await page.keyboard.press("End");
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 2 页");
  await page.keyboard.press("Home");
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 1 / 2 页");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 1 / 2 页");
});

test("pptx 富元素：图表 / SmartArt / OLE 渲染与诊断富化（pptx-element-coverage）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        {
          title: "富元素页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [
            { kind: "chart", shapeId: 11, x: 0, y: 0, w: 6000000, h: 3000000,
              chart: { kind: "bar", title: "季度销售", categories: ["一季度", "二季度"],
                series: [ { name: "华东", values: [120, 150], color: "#4472C4" }, { name: "华北", values: [90, 110] } ],
                barDir: "col" } },
            { kind: "diagram", shapeId: 12, x: 0, y: 3200000, w: 6000000, h: 2000000,
              diagram: { nodes: [ { text: "需求" }, { text: "设计" }, { text: "交付" } ] } },
            { kind: "ole", shapeId: 13, x: 6200000, y: 0, w: 3000000, h: 1500000,
              ole: { name: "预算表.xlsx", progId: "Excel.Sheet.12", embedEntry: "ppt/embeddings/Workbook1.xlsx" } }
          ],
          diagnostics: [
            { kind: "unsupported-geometry", shapeId: "11", shapeName: "图表 1", tag: "a:prstGeom", detail: "不支持的预设几何" },
            { kind: "ole", shapeId: "13", shapeName: "OLE 1", tag: "p:oleObj", detail: "OLE 对象" }
          ]
        }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/rich-deck.pptx", "");

  await expect(page.getByTestId("pptx-chart")).toContainText("季度销售");
  await expect(page.getByTestId("pptx-chart")).toContainText("华东");
  await expect(page.getByTestId("pptx-chart").locator("svg")).toHaveCount(1);
  await expect(page.getByTestId("pptx-diagram")).toContainText("需求");
  await expect(page.getByTestId("pptx-diagram").locator(".pptx-diagram-node")).toHaveCount(3);
  await expect(page.getByTestId("pptx-ole")).toContainText("预算表.xlsx");
  // OLE 自渲染卡片，占位 chip 不重复（2 条诊断只对应 1 个占位卡）。
  await expect(
    page.locator('[data-testid="pptx-slide"][data-slide-index="0"] [data-testid="pptx-placeholder-card"]'),
  ).toHaveCount(1);
  await expect(page.getByTestId("pptx-diagnostics")).toHaveText("2 项不支持元素");
  await page.getByTestId("pptx-diagnostics").click();
  const list = page.getByTestId("pptx-diagnostics-list");
  await expect(list).toContainText("第 1 页");
  await expect(list).toContainText("形状 #11");
  await expect(list).toContainText("「图表 1」");
  await expect(list).toContainText("<a:prstGeom>");
  await list.locator(".pptx-diagnostic-locate").first().click();
  await expect(
    page.locator('[data-testid="pptx-slide"][data-slide-index="0"] [data-pptx-shape-id="11"]'),
  ).toHaveClass(/pptx-shape-locate/);
});

test("结构化 pptx：未被形状覆盖的标题 / 文本块渲染，形状覆盖的不重复（#3012）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        {
          title: "页标题", blocks: ["形状内文本", "独立块"],
          width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [
            { kind: "shape", x: 0, y: 0, w: 6000000, h: 800000,
              paragraphs: [{ runs: [{ text: "形状内文本", size: 28 }] }] }
          ]
        },
        {
          title: "同名标题", blocks: [],
          width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [
            { kind: "shape", x: 0, y: 0, w: 6000000, h: 800000,
              paragraphs: [{ runs: [{ text: "同名标题", size: 28 }] }] }
          ]
        }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/uncovered.pptx", "");

  const slide1 = page.locator(
    '[data-testid="pptx-slide"][data-slide-index="0"]',
  );
  await expect(slide1.locator('[data-testid="pptx-title"]')).toHaveText(
    "页标题",
  );
  await expect(slide1.locator('[data-testid="pptx-block"]')).toHaveText(
    "独立块",
  );
  // 形状已覆盖的文本块不重复出现。
  await expect(slide1.locator('[data-testid="pptx-block"]')).toHaveCount(1);

  // 标题与形状段落文本完全一致：整份文档只有第 1 页的标题条。
  await expect(page.getByTestId("pptx-title")).toHaveCount(1);
  const slide2 = page.locator(
    '[data-testid="pptx-slide"][data-slide-index="1"]',
  );
  await expect(slide2.locator('[data-testid="pptx-title"]')).toHaveCount(0);
});

test("pptx 表格页：单元格文字不重复倾倒为画布下方文本块（#3012 回归）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        {
          title: "议程", blocks: ["议题A", "议题B", "说明块"],
          width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [
            { kind: "table", x: 0, y: 0, w: 12192000, h: 1000000,
              table: { colWidths: [6000000, 6000000], rows: [
                { height: 500000, cells: [
                  { paragraphs: [{ runs: [{ text: "议题A", size: 18 }] }] },
                  { paragraphs: [{ runs: [{ text: "议题B", size: 18 }] }] }
                ] }
              ] } },
            { kind: "shape", x: 0, y: 1200000, w: 6000000, h: 800000,
              paragraphs: [{ runs: [{ text: "说明块", size: 28 }] }] }
          ]
        }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/table-text.pptx", "");

  await expect(page.getByTestId("pptx-table")).toContainText("议题A");
  await expect(page.getByTestId("pptx-table")).toContainText("议题B");
  // 表格单元格文字被形状覆盖：不得再作为 pptx-block 出现在画布下方。
  await expect(page.getByTestId("pptx-block")).toHaveCount(0);
});

test("pptx 多页签方向键护栏：ArrowRight 只翻页，不变成另一个文档", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        { title: "第一页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [{ kind: "shape", x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "第一页正文", size: 28 }] }] }] },
        { title: "第二页", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [{ kind: "shape", x: 0, y: 0, w: 6000000, h: 800000, paragraphs: [{ runs: [{ text: "第二页正文", size: 28 }] }] }] }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  // 先开 Markdown 文档，再开 pptx，确保 pptx 页签活动。
  await openFile(page, "/Users/test/other.md", "# 另一个文档\n\nMarkdown 正文");
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setEditorMode: (m: string) => void } };
      }
    ).__biaoyue_store__.getState().setEditorMode("edit");
  });
  await expect(page.locator(".cm-editor .cm-content")).toContainText(
    "另一个文档",
  );
  await openFile(page, "/Users/test/multitab.pptx", "");
  await expect(page.getByTestId("pptx-viewer")).toHaveCount(1);
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 1 / 2 页");

  // 非演示态：→ 翻到第 2 页，活动页签仍是 pptx（不得变成 Markdown 文档）。
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 2 页");
  const activePath = await page.evaluate(() => {
    const st = window.__biaoyue_store__.getState();
    return st.tabs[st.activeTabId]?.path ?? null;
  });
  expect(activePath).toBe("/Users/test/multitab.pptx");
  await expect(page.getByTestId("pptx-viewer")).toBeVisible();
  await expect(page.locator(".cm-editor .cm-content")).toBeHidden();

  // 演示态：→ 仍停在演示层（第 2 页），不切换到别的文档。
  await page.getByTestId("pptx-present").click();
  await expect(page.getByTestId("pptx-presentation")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".pptx-presentation-canvas")).toContainText(
    "第一页正文",
  );
  await expect(page.getByTestId("pptx-presentation")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("pptx-presentation")).toHaveCount(0);
});

test("pptx 高保真预览：LibreOffice 可选包（P3）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        { title: "封面", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [{ kind: "shape", x: 0, y: 0, w: 6000000, h: 800000,
            paragraphs: [{ runs: [{ text: "封面标题", size: 40 }] }] }] }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  // 未装 LibreOffice：按钮不出现。
  await openFile(page, "/Users/test/hifi-off.pptx", "");
  await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(1);
  await expect(page.getByTestId("pptx-hifi")).toHaveCount(0);

  // 已装：按钮出现；点击转换成功 → 派发 open-document-path（既有 PDF 查看链路）。
  await page.evaluate(() => {
    window.__biaoyue_pptx_hifi_soffice__ = true;
  });
  await openFile(page, "/Users/test/hifi-on.pptx", "");
  await expect(page.getByTestId("pptx-hifi")).toBeVisible();
  const opened: string[] = [];
  page.on("request", (r) => {
    if (/open_file_direct|read_file_base64/.test(r.url())) opened.push(r.url());
  });
  await page.evaluate(() => {
    window.__hifi_open_paths__ = [];
    window.addEventListener("open-document-path", (e) => {
      window.__hifi_open_paths__.push((e as CustomEvent<string>).detail);
    });
  });
  await page.getByTestId("pptx-hifi").click();
  await page.waitForFunction(() => {
    const w = window as unknown as { __hifi_open_paths__?: string[] };
    return (w.__hifi_open_paths__ ?? []).length > 0;
  });
  const paths = await page.evaluate(() => {
    const w = window as unknown as { __hifi_open_paths__?: string[] };
    return w.__hifi_open_paths__ ?? [];
  });
  expect(paths.some((p) => /sample\.pdf$/.test(p))).toBe(true);

  // 转换失败：可读错误提示。转换成功后 PDF 页签被激活、pptx 查看器隐藏，
  // 先切回 pptx 页签再点。
  await page.evaluate(() => {
    window.__biaoyue_pptx_hifi_fail__ = "转换超时，请重试";
  });
  await page.getByRole("tab", { name: "hifi-on.pptx" }).click();
  await expect(page.getByTestId("pptx-hifi")).toBeVisible();
  await page.getByTestId("pptx-hifi").click();
  await expect(page.locator(".pptx-media-notice")).toHaveText(
    "转换超时，请重试",
  );
});

test("pptx 用系统应用打开入口（常驻 + 点击）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_pptx_slides__ = [
        { title: "封面", blocks: [], width: 12192000, height: 6858000, background: "#FFFFFF",
          shapes: [{ kind: "shape", x: 0, y: 0, w: 6000000, h: 800000,
            paragraphs: [{ runs: [{ text: "封面标题", size: 40 }] }] }] }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/ext-open.pptx", "");

  // 常驻：未装 LibreOffice（detect 未置位、无 pptx-hifi）时按钮仍可见。
  await expect(page.getByTestId("pptx-hifi")).toHaveCount(0);
  const btn = page.getByTestId("pptx-open-external");
  await expect(btn).toBeVisible();
  await expect(btn).toHaveText("用系统应用打开");

  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__open_external_calls__ = [];
  });
  await btn.click();
  await page.waitForFunction(() => {
    const w = window as unknown as { __open_external_calls__?: string[] };
    return (w.__open_external_calls__ ?? []).length > 0;
  });
  const calls = await page.evaluate(() => {
    const w = window as unknown as { __open_external_calls__?: string[] };
    return w.__open_external_calls__ ?? [];
  });
  expect(calls).toEqual(["/Users/test/ext-open.pptx"]);
  // mock 成功路径：不出现错误横幅。
  await expect(page.locator(".pptx-media-notice")).toHaveCount(0);
});
