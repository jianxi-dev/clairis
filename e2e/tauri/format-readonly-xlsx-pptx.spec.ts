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
            { kind: "shape", x: 0, y: 0, w: 6096000, h: 6858000, geom: "rect", fill: "#40BAD2",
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
          shapes: [{ kind: "image", x: 0, y: 0, w: 1000000, h: 1000000, image: "data:image/png;base64,iVBORw0KGgo=" }]
        }
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/structured.pptx", "");
  await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(2);
  // 结构化模式不再回退成纯文本列表。
  await expect(page.getByTestId("pptx-title")).toHaveCount(0);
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

  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 1 / 2 页");
  await expect(page.getByTestId("pptx-prev")).toBeDisabled();
  await page.getByTestId("pptx-next").click();
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 2 页");
  await expect(page.getByTestId("pptx-next")).toBeDisabled();

  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
  });
  await expect(page.getByTestId("viewer-zoom-value")).toHaveText("110%");
  expect(
    await page
      .locator(".pptx-slides")
      .evaluate((el) => getComputedStyle(el).zoom),
  ).toBe("1.1");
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

  // 演示：铺满视口覆盖层 + 键盘翻页 / Esc 退出。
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
  await expect(page.getByTestId("pptx-present-index")).toHaveText("2 / 2");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("pptx-present-index")).toHaveText("1 / 2");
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
