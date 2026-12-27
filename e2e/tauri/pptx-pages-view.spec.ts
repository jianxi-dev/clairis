import fs from "node:fs";
import { test, expect, type Page } from "@playwright/test";

/**
 * pptx-pages-view 1.1 页面宽度自适应（R-1 / A-1.1、A-1.2）。
 *
 * 仅 pptx 作用域去 .viewer-scope 的 1200px 居中列宽上限（对齐 drawio 全幅）；
 * .pptx-slides-inner 宽 = calc(min(960px, 100%) × zoom)：
 * - 宽窗格（≥960px 可用宽）：画布 100% 基准 960px 且水平居中；
 * - 窄窗格（<960px）：画布缩到可用宽，无横向滚动；恢复宽窗格回到 960px；
 * - 缩放保留：⌘+ 放大后画布 = 960×zoom 且出现横向滚动，⌘0 回到 960px；
 * - .pptx-slides 计算 zoom 恒为 1（缩放走布局宽度，不走 CSS zoom）。
 *
 * 夹具走 window.__biaoyue_pptx_slides__ + __biaoyue_openFile__（同
 * format-readonly-xlsx-pptx.spec.ts），不依赖真实文件系统。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const SLIDE_W = 12_192_000;
const SLIDE_H = 6_858_000;
// 见 docs/design/system/decisions.md「pptx 页面基准宽与全幅（pptx-pages-view）」。
const BASE_SLIDE_WIDTH = 960;

const WIDTH_SLIDES = [
  {
    title: "第一页",
    blocks: [],
    width: SLIDE_W,
    height: SLIDE_H,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "shape",
        x: 0,
        y: 0,
        w: 6_096_000,
        h: 6_858_000,
        geom: "rect",
        fill: { type: "solid", color: "#40BAD2" },
        paragraphs: [
          {
            align: "center",
            runs: [
              { text: "封面标题", size: 40, color: "#FFFFFF", bold: true },
            ],
          },
        ],
      },
    ],
  },
  {
    title: "第二页",
    blocks: [],
    width: SLIDE_W,
    height: SLIDE_H,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "shape",
        x: 0,
        y: 0,
        w: 6_000_000,
        h: 800_000,
        paragraphs: [{ runs: [{ text: "第二页正文", size: 28 }] }],
      },
    ],
  },
];

async function openFile(page: Page, path: string) {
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
  await page.waitForTimeout(300);
}

/**
 * 包一层 window 的 preview-scale 监听计数（#3304 C）：记录净增（添加 − 移除），
 * 供「切页 / 卸载无残留监听」断言。必须在 tauri-mock 之前注入，保证包装的是
 * 最终生效的 addEventListener。
 */
async function installZoomListenerProbe(page: Page): Promise<void> {
  await page.addInitScript({
    content: `
      (() => {
        const w = window;
        w.__zoomListenerDelta__ = 0;
        const add = w.addEventListener.bind(w);
        const remove = w.removeEventListener.bind(w);
        w.addEventListener = (type, ...rest) => {
          if (type === "preview-scale") w.__zoomListenerDelta__ += 1;
          return add(type, ...rest);
        };
        w.removeEventListener = (type, ...rest) => {
          if (type === "preview-scale") w.__zoomListenerDelta__ -= 1;
          return remove(type, ...rest);
        };
      })();
    `,
  });
}

async function boot(page: Page): Promise<void> {
  fs.mkdirSync(".artifacts/3304", { recursive: true });
  await installZoomListenerProbe(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_pptx_slides__ = ${JSON.stringify(WIDTH_SLIDES)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/pptx-width.pptx");
  await expect(page.getByTestId("pptx-viewer-content")).toHaveCount(1);
  await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(2);
}

/** 量测画布 / 滚动容器 / 只读作用域几何。 */
function measure(page: Page) {
  return page.evaluate(() => {
    const scope = document.querySelector(
      ".viewer-scope.pptx-readonly",
    ) as HTMLElement;
    const inner = document.querySelector(
      '[data-testid="pptx-slides-inner"]',
    ) as HTMLElement;
    const slides = document.querySelector(".pptx-slides") as HTMLElement;
    const canvas = document.querySelector(
      '[data-slide-index="0"] .pptx-slide-canvas',
    ) as HTMLElement;
    const innerRect = inner.getBoundingClientRect();
    const canvasRect = canvas.getBoundingClientRect();
    const slidesStyle = getComputedStyle(slides);
    const slidesRect = slides.getBoundingClientRect();
    const contentLeft =
      slidesRect.left + slides.clientLeft + parseFloat(slidesStyle.paddingLeft);
    const contentRight =
      slidesRect.left +
      slides.clientLeft +
      slides.clientWidth -
      parseFloat(slidesStyle.paddingRight);
    const shell = document.querySelector(
      '[data-testid="pptx-viewer"]',
    ) as HTMLElement;
    return {
      shellWidth: shell.getBoundingClientRect().width,
      scopeMaxWidth: getComputedStyle(scope).maxWidth,
      scopeWidth: scope.getBoundingClientRect().width,
      innerWidth: innerRect.width,
      innerLeftGap: innerRect.left - contentLeft,
      innerRightGap: contentRight - innerRect.right,
      canvasWidth: canvasRect.width,
      canvasLeftGap: canvasRect.left - innerRect.left,
      canvasRightGap: innerRect.right - canvasRect.right,
      slidesClientWidth: slides.clientWidth,
      slidesScrollWidth: slides.scrollWidth,
      slidesPaddingLeft: parseFloat(slidesStyle.paddingLeft),
      slidesPaddingRight: parseFloat(slidesStyle.paddingRight),
      slidesZoom: slidesStyle.zoom,
    };
  });
}

async function setZoom(page: Page, delta: number) {
  await page.evaluate((d) => {
    const paneEl = document.querySelector("[data-pane-id]");
    const paneId = paneEl?.getAttribute("data-pane-id") ?? "main";
    window.dispatchEvent(
      new CustomEvent("preview-scale", { detail: { delta: d, paneId } }),
    );
  }, delta);
}

test.describe("pptx 页面宽度自适应（pptx-pages-view 1.1）", () => {
  test("宽窗格：只读作用域全幅 + 画布 960px 基准且水平居中", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await boot(page);

    const m = await measure(page);
    await page.screenshot({ path: ".artifacts/3304/wide-960.png" });
    console.log("PROBE_3304 wide-960 " + JSON.stringify(m));
    // 去 1200px 居中上限：max-width 为 none，内容盒铺满窗格（>1200）。
    // 旧 .viewer-scope 1200px 上限已移除，见 docs/design/system/decisions.md
    // 「pptx 页面基准宽与全幅（pptx-pages-view）」。
    expect(m.scopeMaxWidth).toBe("none");
    expect(m.scopeWidth).toBeGreaterThan(1200);
    // A-1.1：内容盒宽严格等于窗格可用宽（全幅，≤1px）。
    expect(Math.abs(m.scopeWidth - m.shellWidth)).toBeLessThanOrEqual(1);
    // 100% 基准 960px（≤1px 误差）。
    expect(m.canvasWidth).toBeCloseTo(BASE_SLIDE_WIDTH, 0);
    // 水平居中：画布在列容器内、960px 列在窗格可用宽内左右留白相等（≤1px）。
    expect(Math.abs(m.canvasLeftGap - m.canvasRightGap)).toBeLessThanOrEqual(1);
    expect(Math.abs(m.innerLeftGap - m.innerRightGap)).toBeLessThanOrEqual(1);
    // 基准宽小于可用宽时居中，不出现横向滚动。
    expect(m.slidesScrollWidth).toBeLessThanOrEqual(m.slidesClientWidth + 1);
    expect(m.slidesZoom).toBe("1");
  });

  test("窄窗格：画布缩到可用宽无横向滚动，恢复宽窗格回到 960px", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await boot(page);

    await page.setViewportSize({ width: 1000, height: 800 });
    await expect
      .poll(async () => (await measure(page)).canvasWidth, { timeout: 3000 })
      .toBeLessThan(BASE_SLIDE_WIDTH);

    const narrow = await measure(page);
    await page.screenshot({ path: ".artifacts/3304/narrow-fit.png" });
    console.log("PROBE_3304 narrow-fit " + JSON.stringify(narrow));
    const available =
      narrow.slidesClientWidth -
      narrow.slidesPaddingLeft -
      narrow.slidesPaddingRight;
    // 画布宽 = 可用宽（≤1px），无横向滚动。
    expect(narrow.canvasWidth).toBeCloseTo(available, 0);
    expect(narrow.slidesScrollWidth).toBeLessThanOrEqual(
      narrow.slidesClientWidth + 1,
    );

    await page.setViewportSize({ width: 1600, height: 900 });
    await expect
      .poll(async () => (await measure(page)).canvasWidth, { timeout: 3000 })
      .toBeCloseTo(BASE_SLIDE_WIDTH, 0);
  });

  test("缩放保留：⌘+ 放大到 121% 画布 960×1.21 且横向滚动，⌘0 回到 960px", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await boot(page);

    await setZoom(page, 1);
    await expect(page.getByTestId("viewer-zoom-value")).toHaveText("110%");
    await setZoom(page, 1);
    await expect(page.getByTestId("viewer-zoom-value")).toHaveText("121%");
    await page.waitForTimeout(200);

    const zoomed = await measure(page);
    await page.screenshot({ path: ".artifacts/3304/zoom-121.png" });
    console.log("PROBE_3304 zoom-121 " + JSON.stringify(zoomed));
    expect(zoomed.canvasWidth).toBeCloseTo(BASE_SLIDE_WIDTH * 1.21, 1);
    // 放大超出窗格 → 出现横向滚动。
    expect(zoomed.slidesScrollWidth).toBeGreaterThan(zoomed.slidesClientWidth);
    expect(zoomed.slidesZoom).toBe("1");

    await setZoom(page, 0);
    await expect(page.getByTestId("viewer-zoom-value")).toHaveText("100%");
    await page.waitForTimeout(200);
    const reset = await measure(page);
    await page.screenshot({ path: ".artifacts/3304/reset-100.png" });
    console.log("PROBE_3304 reset-100 " + JSON.stringify(reset));
    expect(reset.canvasWidth).toBeCloseTo(BASE_SLIDE_WIDTH, 0);
    expect(reset.slidesScrollWidth).toBeLessThanOrEqual(
      reset.slidesClientWidth + 1,
    );
  });

  test("其他 viewer 与 Markdown 列宽不变（xlsx 仍 1200px 上限）", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await boot(page);

    await openFile(page, "/Users/test/report.xlsx");
    await expect(page.getByTestId("xlsx-viewer")).toHaveCount(1);

    // 切页后 pptx 查看器 keep-alive 隐藏保留，仍在 DOM 里。
    const widths = await page.evaluate(() => {
      const pick = (sel: string) => {
        const el = document.querySelector(sel) as HTMLElement | null;
        if (!el) return null;
        return {
          maxWidth: getComputedStyle(el).maxWidth,
          width: el.getBoundingClientRect().width,
        };
      };
      return {
        xlsx: pick(".viewer-scope.xlsx-readonly"),
        pptx: pick(".viewer-scope.pptx-readonly"),
      };
    });
    console.log("PROBE_3304 other-viewer-widths " + JSON.stringify(widths));

    // AC「其他 viewer 与 Markdown 列宽不变」：xlsx 仍受 .viewer-scope 的
    // 1200px 居中列宽约束（max-width 非 none，盒宽 ≤1200 + 1px 容差）。
    expect(widths.xlsx).not.toBeNull();
    expect(widths.xlsx?.maxWidth).not.toBe("none");
    expect(widths.xlsx?.width).toBeLessThanOrEqual(1201);
    // pptx 作用域仍是全幅（max-width: none），不被 xlsx 的列宽影响。
    if (widths.pptx) expect(widths.pptx.maxWidth).toBe("none");
  });

  test("切页 / 卸载无残留监听：preview-scale 监听随卸载移除", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    await page.setViewportSize({ width: 1600, height: 900 });
    await boot(page);

    // 挂载后至少有一个 preview-scale 监听（ViewerZoom）。
    await expect
      .poll(async () => page.evaluate(() => window.__zoomListenerDelta__), {
        timeout: 3000,
      })
      .toBeGreaterThanOrEqual(1);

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

    await expect(page.getByTestId("pptx-viewer")).toHaveCount(0);
    // 监听器随卸载移除（净增归零）。
    await expect
      .poll(async () => page.evaluate(() => window.__zoomListenerDelta__), {
        timeout: 3000,
      })
      .toBe(0);

    // 残留监听若还在，事件会打到已卸载组件引发 pageerror。
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
    });
    await page.waitForTimeout(200);
    expect(pageErrors).toEqual([]);
  });
});
