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

// ── pptx-pages-view 1.2 幻灯片浏览视图（R-2 / A-2.1..A-2.3）──────────
//
// 工具条「幻灯片浏览」开关进入 WPS 式页网格：每项缩略图 + 上方页码；有分区
// （p14:sectionLst）按分区标题分组，无分区平铺。多选四态（单击 / Ctrl 跳选 /
// Shift 连选 / 空白拖拽圈选）+ --app-accent 选中边框；双击页回阅读视图定位。

const SORTER_SLIDES = Array.from({ length: 6 }, (_, i) => ({
  title: `第${i + 1}页`,
  blocks: [`第${i + 1}页正文`],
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
      paragraphs: [{ runs: [{ text: `第${i + 1}页`, size: 28 }] }],
    },
  ],
}));

const SORTER_SECTIONS = [
  { name: "第一部分", slideIndices: [0, 1, 2] },
  { name: "第二部分", slideIndices: [3, 4, 5] },
];

async function bootSorter(
  page: Page,
  sections?: { name: string; slideIndices: number[] }[],
): Promise<void> {
  fs.mkdirSync(".artifacts/3305", { recursive: true });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_pptx_slides__ = ${JSON.stringify(SORTER_SLIDES)};`,
  });
  await page.addInitScript({
    content: `window.__biaoyue_pptx_sections__ = ${JSON.stringify(sections ?? [])};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/pptx-sorter.pptx");
  await expect(page.getByTestId("pptx-viewer-content")).toHaveCount(1);
  await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(6);
}

test.describe("pptx 幻灯片浏览视图（pptx-pages-view 1.2）", () => {
  test("幻灯片浏览页网格与分区", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootSorter(page, SORTER_SECTIONS);

    await page.getByTestId("pptx-sorter-toggle").click();
    await expect(page.getByTestId("pptx-sorter")).toHaveCount(1);
    await expect(page.getByTestId("pptx-sorter-item")).toHaveCount(6);
    await expect(
      page.getByTestId("pptx-sorter-item").locator(".pptx-sorter-index"),
    ).toHaveText(["1", "2", "3", "4", "5", "6"]);
    await expect(page.getByTestId("pptx-sorter-section-title")).toHaveText([
      "第一部分",
      "第二部分",
    ]);
    await page.screenshot({ path: ".artifacts/3305/sorter-sections.png" });
    console.log(
      "PROBE_3305 sorter-sections " +
        JSON.stringify(
          await page.evaluate(() => ({
            items: document.querySelectorAll('[data-testid="pptx-sorter-item"]')
              .length,
            sectionTitles: Array.from(
              document.querySelectorAll(
                '[data-testid="pptx-sorter-section-title"]',
              ),
            ).map((el) => el.textContent),
            indices: Array.from(
              document.querySelectorAll(".pptx-sorter-index"),
            ).map((el) => el.textContent),
          })),
        ),
    );

    await page.getByTestId("pptx-sorter-toggle").click();
    await expect(page.getByTestId("pptx-sorter")).toHaveCount(0);
  });

  test("无分区平铺：无分区标题、6 页平铺", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootSorter(page);

    await page.getByTestId("pptx-sorter-toggle").click();
    await expect(page.getByTestId("pptx-sorter-item")).toHaveCount(6);
    await expect(page.getByTestId("pptx-sorter-section-title")).toHaveCount(0);
    await page.screenshot({ path: ".artifacts/3305/sorter-flat.png" });
    console.log(
      "PROBE_3305 sorter-flat " +
        JSON.stringify(
          await page.evaluate(() => ({
            items: document.querySelectorAll('[data-testid="pptx-sorter-item"]')
              .length,
            sectionTitles: document.querySelectorAll(
              '[data-testid="pptx-sorter-section-title"]',
            ).length,
          })),
        ),
    );
  });

  test("点击分组标题选中整组", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootSorter(page, SORTER_SECTIONS);

    await page.getByTestId("pptx-sorter-toggle").click();
    const items = page.getByTestId("pptx-sorter-item");
    await expect(items).toHaveCount(6);
    const titles = page.getByTestId("pptx-sorter-section-title");
    await expect(titles).toHaveText(["第一部分", "第二部分"]);

    // 字号小一档：0.6875rem = 11px（ledger:pptx 幻灯片浏览分组标题字号与整组选择）。
    const fontSize = await titles.first().evaluate(
      (el) => getComputedStyle(el).fontSize,
    );
    expect(fontSize).toBe("11px");
    // 标题为 button，带动作 aria-label。
    expect(await titles.first().evaluate((el) => el.tagName)).toBe("BUTTON");
    expect(await titles.first().getAttribute("aria-label")).toBe(
      "选中分组 第一部分 全部页",
    );

    // 先单选第 5 页（属第二部分），再点「第一部分」→ 并入 0,1,2，不清空第 5 页。
    await items.nth(4).click();
    await expect(
      page.locator('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveCount(1);
    await titles.first().click();
    await expect(
      page.locator('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveCount(4);
    for (const i of [0, 1, 2, 4]) {
      await expect(
        page.locator(
          `[data-testid="pptx-sorter-item"][data-slide-index="${i}"].is-selected`,
        ),
      ).toHaveCount(1);
    }
    await expect(page.getByTestId("pptx-selected-count")).toHaveText("已选 4 页");

    // 重复点击不取消（并集幂等）。
    await titles.first().click();
    await expect(
      page.locator('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveCount(4);
    await expect(page.getByTestId("pptx-selected-count")).toHaveText("已选 4 页");

    // 单边框口径（#3343 / #3365）：选中页画布 outline = accent，item 与页码无 accent 描边。
    const style = await page
      .locator(
        '[data-testid="pptx-sorter-item"][data-slide-index="0"].is-selected .pptx-sorter-canvas',
      )
      .evaluate((el) => {
        const cs = getComputedStyle(el);
        const probe = document.createElement("span");
        probe.style.color = "var(--app-accent)";
        document.body.appendChild(probe);
        const accent = getComputedStyle(probe).color;
        probe.remove();
        return { outlineColor: cs.outlineColor, borderColor: cs.borderColor, accent };
      });
    expect(style.outlineColor).toBe(style.accent);
    expect(style.borderColor).not.toBe(style.accent);

    await page.screenshot({ path: ".artifacts/3344/group-select-union.png" });
    console.log(
      "PROBE_3344 group-select-union " +
        JSON.stringify({
          fontSize,
          selected: await page
            .locator('[data-testid="pptx-sorter-item"].is-selected')
            .evaluateAll((els) =>
              els.map((el) => Number((el as HTMLElement).dataset.slideIndex)),
            ),
          count: await page.getByTestId("pptx-selected-count").textContent(),
          style,
        }),
    );
  });

  test("多选四态与选中边框", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootSorter(page);

    await page.getByTestId("pptx-sorter-toggle").click();
    const items = page.getByTestId("pptx-sorter-item");
    await expect(items).toHaveCount(6);

    await items.nth(1).click();
    await expect(
      page.locator('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveCount(1);

    await items.nth(3).click({ modifiers: ["ControlOrMeta"] });
    await expect(
      page.locator('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveCount(2);

    await items.nth(5).click({ modifiers: ["Shift"] });
    await expect(
      page.locator('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveCount(5);
    await expect(
      page.locator(
        '[data-testid="pptx-sorter-item"][data-slide-index="0"].is-selected',
      ),
    ).toHaveCount(0);
    for (const i of [1, 2, 3, 4, 5]) {
      await expect(
        page.locator(
          `[data-testid="pptx-sorter-item"][data-slide-index="${i}"].is-selected`,
        ),
      ).toHaveCount(1);
    }

    // 选中边框：outline 0.125rem 实线 + --app-accent 色；且只有一条边框
    // （D4 单边框：当前页不再画 accent border-color，只留 outline）。
    // #3365：描边只画在画布上，item 与页码本身无 accent 描边。
    const style = await page
      .locator(
        '[data-testid="pptx-sorter-item"][data-slide-index="2"].is-selected .pptx-sorter-canvas',
      )
      .evaluate((el) => {
        const cs = getComputedStyle(el);
        const probe = document.createElement("span");
        probe.style.color = "var(--app-accent)";
        document.body.appendChild(probe);
        const accent = getComputedStyle(probe).color;
        probe.remove();
        return {
          outlineStyle: cs.outlineStyle,
          outlineWidth: cs.outlineWidth,
          outlineColor: cs.outlineColor,
          borderColor: cs.borderColor,
          accent,
        };
      });
    expect(style.outlineStyle).toBe("solid");
    expect(style.outlineWidth).toBe("2px");
    expect(style.outlineColor).toBe(style.accent);
    // 单边框：选中+当前页的 border-color 不得是强调色（无第二条边框）。
    expect(style.borderColor).not.toBe(style.accent);
    await page.screenshot({ path: ".artifacts/3305/sorter-multiselect.png" });
    console.log(
      "PROBE_3305 sorter-multiselect " +
        JSON.stringify({
          selected: await page
            .locator('[data-testid="pptx-sorter-item"].is-selected')
            .evaluateAll((els) =>
              els.map((el) => Number((el as HTMLElement).dataset.slideIndex)),
            ),
          style,
        }),
    );

    // 空白拖拽圈选：从第 2、3 项之间拖到第 5、6 项之间 → 命中第 3、4、5 项。
    const rects = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll('[data-testid="pptx-sorter-item"]'),
      ).map((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      }),
    );
    const y = (rects[0].top + rects[0].bottom) / 2;
    const x1 = (rects[1].right + rects[2].left) / 2;
    const x2 = (rects[4].right + rects[5].left) / 2;
    await page.mouse.move(x1, y);
    await page.mouse.down();
    await page.mouse.move(x1 + (x2 - x1) / 2, y, { steps: 4 });
    await page.mouse.move(x2, y, { steps: 4 });
    await expect(page.getByTestId("pptx-marquee")).toHaveCount(1);
    await page.mouse.up();
    await expect(page.getByTestId("pptx-marquee")).toHaveCount(0);
    await expect(
      page.locator('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveCount(3);
    for (const i of [2, 3, 4]) {
      await expect(
        page.locator(
          `[data-testid="pptx-sorter-item"][data-slide-index="${i}"].is-selected`,
        ),
      ).toHaveCount(1);
    }

    // 点空白清除选中。
    const blank = await page.evaluate(() => {
      const sorter = document.querySelector(
        '[data-testid="pptx-sorter"]',
      ) as HTMLElement;
      const r = sorter.getBoundingClientRect();
      return { x: r.left + 8, y: r.bottom - 8 };
    });
    await page.mouse.click(blank.x, blank.y);
    await expect(
      page.locator('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveCount(0);
  });
});

// ── pptx-pages-view 1.3 缩略图多选（R-3 / A-3.1）────────────────────
//
// 缩略图 rail 与幻灯片浏览共用同一 selected / selAnchor 模型：单击=单选+切页
// （保留既有 goToSlide 语义）；Ctrl/⌘ 跳选、Shift 连选只改选中集，不切页不滚动；
// 空白拖拽圈选、点空白清除；选中描边与 sorter 项一致（--app-accent）。

test.describe("pptx 缩略图多选（pptx-pages-view 1.3）", () => {
  test("缩略图多选与共享选中集", async ({ page }) => {
    fs.mkdirSync(".artifacts/3306", { recursive: true });
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootSorter(page);

    const thumbs = page.getByTestId("pptx-thumbnail");
    await expect(thumbs).toHaveCount(6);
    const activeIndex = () =>
      page
        .locator('[data-slide-active="true"]')
        .getAttribute("data-slide-index");
    const selectedIdx = () =>
      page
        .locator('[data-testid="pptx-thumbnail"].is-selected')
        .evaluateAll((els) =>
          els.map((el) => Number((el as HTMLElement).dataset.slideIndex)),
        );
    const scrollTop = () =>
      page.evaluate(
        () => (document.querySelector(".pptx-slides") as HTMLElement).scrollTop,
      );

    // 单击第 2 页 → 单选 + 切页。
    await thumbs.nth(1).click();
    await expect(
      page.locator('[data-testid="pptx-thumbnail"].is-selected'),
    ).toHaveCount(1);
    expect(await activeIndex()).toBe("1");
    await expect(page.getByTestId("pptx-slide-index")).toHaveText(
      "第 2 / 6 页",
    );
    // 单击走既有 goToSlide 平滑滚动，等它稳定后再取基线。
    await page.waitForTimeout(600);
    await page.screenshot({ path: ".artifacts/3306/thumbs-single.png" });
    console.log(
      "PROBE_3306 thumbs-single " +
        JSON.stringify({
          selected: await selectedIdx(),
          activeIndex: await activeIndex(),
          slideIndexText: await page
            .getByTestId("pptx-slide-index")
            .innerText(),
        }),
    );
    const before = await scrollTop();

    // Ctrl 第 4 页 → 两项；当前页与滚动位置不变。
    await thumbs.nth(3).click({ modifiers: ["ControlOrMeta"] });
    await expect(
      page.locator('[data-testid="pptx-thumbnail"].is-selected'),
    ).toHaveCount(2);
    expect(await activeIndex()).toBe("1");
    await expect(page.getByTestId("pptx-slide-index")).toHaveText(
      "第 2 / 6 页",
    );
    expect(Math.abs((await scrollTop()) - before)).toBeLessThanOrEqual(1);

    // Shift 第 6 页 → 2..6 共 5 项；当前页与滚动位置仍不变。
    await thumbs.nth(5).click({ modifiers: ["Shift"] });
    await expect(
      page.locator('[data-testid="pptx-thumbnail"].is-selected'),
    ).toHaveCount(5);
    expect(await selectedIdx()).toEqual([1, 2, 3, 4, 5]);
    expect(await activeIndex()).toBe("1");
    await expect(page.getByTestId("pptx-slide-index")).toHaveText(
      "第 2 / 6 页",
    );
    expect(Math.abs((await scrollTop()) - before)).toBeLessThanOrEqual(1);

    // 选中描边：0.125rem 实线 + --app-accent 色；单边框（D4：当前页不画 border）。
    // #3365：描边只画在画布上，item 与页码本身无 accent 描边。
    const style = await page
      .locator(
        '[data-testid="pptx-thumbnail"][data-slide-index="2"].is-selected .pptx-thumbnail-canvas',
      )
      .evaluate((el) => {
        const cs = getComputedStyle(el);
        const probe = document.createElement("span");
        probe.style.color = "var(--app-accent)";
        document.body.appendChild(probe);
        const accent = getComputedStyle(probe).color;
        probe.remove();
        return {
          outlineStyle: cs.outlineStyle,
          outlineWidth: cs.outlineWidth,
          outlineColor: cs.outlineColor,
          borderColor: cs.borderColor,
          accent,
        };
      });
    expect(style.outlineStyle).toBe("solid");
    expect(style.outlineWidth).toBe("2px");
    expect(style.outlineColor).toBe(style.accent);
    expect(style.borderColor).not.toBe(style.accent);

    // 切到幻灯片浏览：同一选中集（5 项，序号 1..5）。
    await page.getByTestId("pptx-sorter-toggle").click();
    await expect(
      page.locator('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveCount(5);
    expect(
      await page
        .locator('[data-testid="pptx-sorter-item"].is-selected')
        .evaluateAll((els) =>
          els.map((el) => Number((el as HTMLElement).dataset.slideIndex)),
        ),
    ).toEqual([1, 2, 3, 4, 5]);
    await page.screenshot({ path: ".artifacts/3306/thumbs-shared-sorter.png" });
    console.log(
      "PROBE_3306 thumbs-shared-sorter " +
        JSON.stringify({
          selected: await page
            .locator('[data-testid="pptx-sorter-item"].is-selected')
            .evaluateAll((els) =>
              els.map((el) => Number((el as HTMLElement).dataset.slideIndex)),
            ),
        }),
    );
    // 切回缩略图：选中集仍在。
    await page.getByTestId("pptx-sorter-toggle").click();
    await expect(
      page.locator('[data-testid="pptx-thumbnail"].is-selected'),
    ).toHaveCount(5);

    await page.screenshot({ path: ".artifacts/3306/thumbs-multiselect.png" });
    console.log(
      "PROBE_3306 thumbs-multiselect " +
        JSON.stringify({ selected: await selectedIdx(), style }),
    );
  });

  test("缩略图栏拖拽圈选 + 空白点击清除", async ({ page }) => {
    fs.mkdirSync(".artifacts/3306", { recursive: true });
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootSorter(page);

    const thumbs = page.getByTestId("pptx-thumbnail");
    await expect(thumbs).toHaveCount(6);
    const activeIndex = () =>
      page
        .locator('[data-slide-active="true"]')
        .getAttribute("data-slide-index");
    const selectedIdx = () =>
      page
        .locator('[data-testid="pptx-thumbnail"].is-selected')
        .evaluateAll((els) =>
          els.map((el) => Number((el as HTMLElement).dataset.slideIndex)),
        );
    const scrollTop = () =>
      page.evaluate(
        () => (document.querySelector(".pptx-slides") as HTMLElement).scrollTop,
      );
    const before = await scrollTop();

    // 从第 1、2 项之间的空白拖到第 4、5 项之间的空白 → 命中第 2、3、4 项。
    const rects = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll('[data-testid="pptx-thumbnail"]'),
      ).map((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      }),
    );
    const x = rects[0].left + 12;
    const y1 = (rects[0].bottom + rects[1].top) / 2;
    const y2 = (rects[3].bottom + rects[4].top) / 2;
    await page.mouse.move(x, y1);
    await page.mouse.down();
    await page.mouse.move(x, (y1 + y2) / 2, { steps: 4 });
    await expect(page.getByTestId("pptx-marquee")).toHaveCount(1);
    await page.mouse.move(x, y2, { steps: 4 });
    await page.mouse.up();
    await expect(page.getByTestId("pptx-marquee")).toHaveCount(0);

    expect(await selectedIdx()).toEqual([1, 2, 3]);
    expect(await activeIndex()).toBe("0");
    expect(Math.abs((await scrollTop()) - before)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: ".artifacts/3306/thumbs-marquee.png" });
    console.log(
      "PROBE_3306 thumbs-marquee " +
        JSON.stringify({
          selected: await selectedIdx(),
          activeIndex: await activeIndex(),
        }),
    );

    // 点缩略图之间的空白 → 清除选中。
    const gap = await page.evaluate(() => {
      const els = Array.from(
        document.querySelectorAll('[data-testid="pptx-thumbnail"]'),
      ) as HTMLElement[];
      const a = els[4].getBoundingClientRect();
      const b = els[5].getBoundingClientRect();
      return { x: a.left + a.width / 2, y: (a.bottom + b.top) / 2 };
    });
    await page.mouse.click(gap.x, gap.y);
    await expect(
      page.locator('[data-testid="pptx-thumbnail"].is-selected'),
    ).toHaveCount(0);
  });
});

// ── pptx-sorter-refine 1.4 单边框 + 无修饰键单击替换（R-4 / A-4.1、A-4.2）──
//
// 单击某页 = 替换选中集（单选 + 切当前页）；前一页的 outline 必须消失。
// 点空白清除后全部页 outline ≠ accent（无边框残留）。

test.describe("pptx 选中态单边框与单击替换（pptx-sorter-refine 1.4）", () => {
  // #3365：选中描边只画在画布上；这里读画布 outline，item outline 仅用于断言无残留。
  const canvasClass = (testid: string) =>
    testid === "pptx-sorter-item"
      ? ".pptx-sorter-canvas"
      : ".pptx-thumbnail-canvas";
  const outlineOf = (page: Page, testid: string, index: number) =>
    page
      .locator(
        `[data-testid="${testid}"][data-slide-index="${index}"] ${canvasClass(testid)}`,
      )
      .evaluate((el) => {
        const cs = getComputedStyle(el);
        const probe = document.createElement("span");
        probe.style.color = "var(--app-accent)";
        document.body.appendChild(probe);
        const accent = getComputedStyle(probe).color;
        probe.remove();
        return {
          outlineStyle: cs.outlineStyle,
          outlineColor: cs.outlineColor,
          borderColor: cs.borderColor,
          accent,
        };
      });
  const itemOutlineOf = (page: Page, testid: string, index: number) =>
    page
      .locator(`[data-testid="${testid}"][data-slide-index="${index}"]`)
      .evaluate((el) => getComputedStyle(el).outlineStyle);

  test("单击替换选中集（无修饰键）：旧页无残留、新页单边框", async ({
    page,
  }) => {
    fs.mkdirSync(".artifacts/3343", { recursive: true });
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootSorter(page);

    // ── 幻灯片浏览：单击第 2 页 → 选中；再单击第 4 页 → 替换。
    await page.getByTestId("pptx-sorter-toggle").click();
    const items = page.getByTestId("pptx-sorter-item");
    await expect(items).toHaveCount(6);

    await items.nth(1).click();
    await expect(
      page.locator('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveCount(1);
    await expect(
      page.locator(
        '[data-testid="pptx-sorter-item"][data-slide-index="1"].is-selected',
      ),
    ).toHaveCount(1);

    // 无修饰键单击第 4 页 → 第 2 页不再选中，计数仍为 1，当前页为第 4 页。
    await items.nth(3).click();
    await expect(
      page.locator('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveCount(1);
    await expect(
      page.locator(
        '[data-testid="pptx-sorter-item"][data-slide-index="1"].is-selected',
      ),
    ).toHaveCount(0);
    await expect(
      page.locator(
        '[data-testid="pptx-sorter-item"][data-slide-index="3"].is-selected',
      ),
    ).toHaveCount(1);
    await expect(page.getByTestId("pptx-selected-count")).toHaveText("已选 1 页");
    // 当前页 = 第 4 页（页码文本；浏览态无正文页 data-slide-active）。
    await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 4 / 6 页");
    await expect(
      page.locator(
        '[data-testid="pptx-sorter-item"][data-slide-index="3"].is-active',
      ),
    ).toHaveCount(1);

    // 单边框：第 4 页画布 outline = accent 且 border-color ≠ accent；item 本身无 accent 描边。
    const sorterStyle = await outlineOf(page, "pptx-sorter-item", 3);
    expect(sorterStyle.outlineColor).toBe(sorterStyle.accent);
    expect(sorterStyle.borderColor).not.toBe(sorterStyle.accent);
    const sorterItem = await itemOutlineOf(page, "pptx-sorter-item", 3);
    expect(sorterItem).toBe("none");
    // 旧页第 2 页：画布无 outline、无 accent border（无残留）。
    const oldStyle = await outlineOf(page, "pptx-sorter-item", 1);
    expect(oldStyle.outlineStyle).toBe("none");
    expect(oldStyle.borderColor).not.toBe(oldStyle.accent);
    await page.screenshot({ path: ".artifacts/3343/single-border-sorter.png" });
    console.log(
      "PROBE_3343 single-border-sorter " +
        JSON.stringify({ sorterStyle, oldStyle }),
    );

    // 点空白清除：全部页 outline ≠ accent（无残留）。
    const blank = await page.evaluate(() => {
      const sorter = document.querySelector(
        '[data-testid="pptx-sorter"]',
      ) as HTMLElement;
      const r = sorter.getBoundingClientRect();
      return { x: r.left + 8, y: r.bottom - 8 };
    });
    await page.mouse.click(blank.x, blank.y);
    await expect(
      page.locator('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveCount(0);
    for (const i of [0, 1, 2, 3, 4, 5]) {
      const s = await outlineOf(page, "pptx-sorter-item", i);
      expect(s.outlineStyle).toBe("none");
      expect(s.borderColor).not.toBe(s.accent);
    }
    await page.screenshot({ path: ".artifacts/3343/blank-clear-no-residue.png" });
    console.log("PROBE_3343 blank-clear-no-residue " + JSON.stringify({}));

    // ── 缩略图栏：同一模型。
    await page.getByTestId("pptx-sorter-toggle").click();
    await expect(page.getByTestId("pptx-thumbnail")).toHaveCount(6);
    const thumbs = page.getByTestId("pptx-thumbnail");

    await thumbs.nth(0).click();
    await expect(
      page.locator('[data-testid="pptx-thumbnail"].is-selected'),
    ).toHaveCount(1);
    await thumbs.nth(2).click();
    await expect(
      page.locator('[data-testid="pptx-thumbnail"].is-selected'),
    ).toHaveCount(1);
    await expect(
      page.locator(
        '[data-testid="pptx-thumbnail"][data-slide-index="0"].is-selected',
      ),
    ).toHaveCount(0);
    await expect(
      page.locator(
        '[data-testid="pptx-thumbnail"][data-slide-index="2"].is-selected',
      ),
    ).toHaveCount(1);
    await expect(page.getByTestId("pptx-selected-count")).toHaveText("已选 1 页");
    await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 3 / 6 页");
    await expect(
      page.locator(
        '[data-testid="pptx-thumbnail"][data-slide-index="2"].is-active',
      ),
    ).toHaveCount(1);

    const thumbStyle = await outlineOf(page, "pptx-thumbnail", 2);
    expect(thumbStyle.outlineColor).toBe(thumbStyle.accent);
    expect(thumbStyle.borderColor).not.toBe(thumbStyle.accent);
    const thumbItem = await itemOutlineOf(page, "pptx-thumbnail", 2);
    expect(thumbItem).toBe("none");
    const thumbOld = await outlineOf(page, "pptx-thumbnail", 0);
    expect(thumbOld.outlineStyle).toBe("none");
    expect(thumbOld.borderColor).not.toBe(thumbOld.accent);
    await page.screenshot({ path: ".artifacts/3343/single-border-thumbnail.png" });
    await page.screenshot({ path: ".artifacts/3365/selection-replaces-single-outline.png" });
    console.log(
      "PROBE_3343 single-border-thumbnail " +
        JSON.stringify({ thumbStyle, thumbOld }),
    );
  });
});

// ── #3365 框选不产生原生文本选择 + 选中边框只框画布 ────────────────────
//
// 缺陷 A：缩略图 rail 空白处拖拽圈选时，浏览器原生文本选择会把缩略图内的页
// 面文字与页码一起高亮（.pptx-thumbnails 缺 user-select: none）。
// 缺陷 B：选中态描边画在整个 item 按钮上，把页码也框进去；应只画在页面画布
// 上（.pptx-thumbnail-canvas / .pptx-sorter-canvas），页码留在框外。

test.describe("#3365 框选不选字 + 边框只框画布", () => {
  const accentOf = (page: Page) =>
    page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.color = "var(--app-accent)";
      document.body.appendChild(probe);
      const accent = getComputedStyle(probe).color;
      probe.remove();
      return accent;
    });

  const outlineOf = (page: Page, selector: string) =>
    page.locator(selector).evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        outlineStyle: cs.outlineStyle,
        outlineWidth: cs.outlineWidth,
        outlineColor: cs.outlineColor,
      };
    });

  test("缩略图栏：框选不产生原生文本选择 + 选中边框只在画布", async ({
    page,
  }) => {
    fs.mkdirSync(".artifacts/3365", { recursive: true });
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootSorter(page);

    const thumbs = page.getByTestId("pptx-thumbnail");
    await expect(thumbs).toHaveCount(6);

    // 从第 1、2 项之间的空白拖到第 4、5 项之间的空白 → 命中第 2、3、4 项。
    const rects = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll('[data-testid="pptx-thumbnail"]'),
      ).map((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      }),
    );
    const x = rects[0].left + 12;
    const y1 = (rects[0].bottom + rects[1].top) / 2;
    const y2 = (rects[3].bottom + rects[4].top) / 2;
    await page.mouse.move(x, y1);
    await page.mouse.down();
    await page.mouse.move(x, (y1 + y2) / 2, { steps: 4 });
    await expect(page.getByTestId("pptx-marquee")).toHaveCount(1);
    await page.mouse.move(x, y2, { steps: 4 });
    await page.mouse.up();
    await expect(page.getByTestId("pptx-marquee")).toHaveCount(0);

    // 行为 A：框选后无原生文本选择（页码 / 页面文字都不被选中）。
    const selectionText = await page.evaluate(
      () => window.getSelection()?.toString() ?? "",
    );
    expect(selectionText).toBe("");
    await page.screenshot({ path: ".artifacts/3365/thumb-marquee-no-text-select.png" });

    // 命中 3 项。
    await expect(
      page.locator('[data-testid="pptx-thumbnail"].is-selected'),
    ).toHaveCount(3);

    // 行为 B：选中描边只在画布上，item 与页码本身无 accent 描边。
    const accent = await accentOf(page);
    const canvasStyle = await outlineOf(
      page,
      '[data-testid="pptx-thumbnail"][data-slide-index="2"].is-selected .pptx-thumbnail-canvas',
    );
    expect(canvasStyle.outlineStyle).toBe("solid");
    expect(canvasStyle.outlineWidth).toBe("2px");
    expect(canvasStyle.outlineColor).toBe(accent);

    const itemStyle = await outlineOf(
      page,
      '[data-testid="pptx-thumbnail"][data-slide-index="2"].is-selected',
    );
    expect(itemStyle.outlineStyle).toBe("none");

    // 页码不被画框（outline-style 为 none；其 outline-color 随文字色，不代表描边）。
    const indexStyle = await outlineOf(
      page,
      '[data-testid="pptx-thumbnail"][data-slide-index="2"].is-selected .pptx-thumbnail-index',
    );
    expect(indexStyle.outlineStyle).toBe("none");

    await page.screenshot({ path: ".artifacts/3365/thumb-outline-canvas-only.png" });
    console.log(
      "PROBE_3365 thumbs " +
        JSON.stringify({ selectionText, accent, canvasStyle, itemStyle, indexStyle }),
    );
  });

  test("浏览视图：框选不产生原生文本选择 + 选中边框只在画布", async ({
    page,
  }) => {
    fs.mkdirSync(".artifacts/3365", { recursive: true });
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootSorter(page);

    await page.getByTestId("pptx-sorter-toggle").click();
    const items = page.getByTestId("pptx-sorter-item");
    await expect(items).toHaveCount(6);

    // 从第 2、3 项之间拖到第 5、6 项之间 → 命中第 3、4、5 项。
    const rects = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll('[data-testid="pptx-sorter-item"]'),
      ).map((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      }),
    );
    const y = (rects[0].top + rects[0].bottom) / 2;
    const x1 = (rects[1].right + rects[2].left) / 2;
    const x2 = (rects[4].right + rects[5].left) / 2;
    await page.mouse.move(x1, y);
    await page.mouse.down();
    await page.mouse.move(x1 + (x2 - x1) / 2, y, { steps: 4 });
    await expect(page.getByTestId("pptx-marquee")).toHaveCount(1);
    await page.mouse.move(x2, y, { steps: 4 });
    await page.mouse.up();
    await expect(page.getByTestId("pptx-marquee")).toHaveCount(0);

    // 行为 A：浏览态本就 user-select:none，框选后同样无原生文本选择。
    const selectionText = await page.evaluate(
      () => window.getSelection()?.toString() ?? "",
    );
    expect(selectionText).toBe("");

    await expect(
      page.locator('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveCount(3);

    // 行为 B：选中描边只在画布上，item 与顶部页码本身无 accent 描边。
    const accent = await accentOf(page);
    const canvasStyle = await outlineOf(
      page,
      '[data-testid="pptx-sorter-item"][data-slide-index="3"].is-selected .pptx-sorter-canvas',
    );
    expect(canvasStyle.outlineStyle).toBe("solid");
    expect(canvasStyle.outlineWidth).toBe("2px");
    expect(canvasStyle.outlineColor).toBe(accent);

    const itemStyle = await outlineOf(
      page,
      '[data-testid="pptx-sorter-item"][data-slide-index="3"].is-selected',
    );
    expect(itemStyle.outlineStyle).toBe("none");

    const indexStyle = await outlineOf(
      page,
      '[data-testid="pptx-sorter-item"][data-slide-index="3"].is-selected .pptx-sorter-index',
    );
    expect(indexStyle.outlineStyle).toBe("none");

    await page.screenshot({ path: ".artifacts/3365/sorter-outline-canvas-only.png" });
    console.log(
      "PROBE_3365 sorter " +
        JSON.stringify({ selectionText, accent, canvasStyle, itemStyle, indexStyle }),
    );
  });
});

test.describe("pptx 幻灯片浏览视图（pptx-pages-view 1.2）", () => {
  test("双击页回到阅读视图定位", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootSorter(page);

    await page.getByTestId("pptx-sorter-toggle").click();
    await expect(page.getByTestId("pptx-sorter-item")).toHaveCount(6);
    await page.getByTestId("pptx-sorter-item").nth(2).dblclick();

    await expect(page.getByTestId("pptx-sorter")).toHaveCount(0);
    await expect(page.locator('[data-slide-active="true"]')).toHaveCount(1);
    await expect(page.locator('[data-slide-active="true"]')).toHaveAttribute(
      "data-slide-index",
      "2",
    );
    await expect(page.getByTestId("pptx-slide-index")).toHaveText(
      "第 3 / 6 页",
    );
    await expect(
      page.locator('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveCount(0);
    await page.screenshot({
      path: ".artifacts/3305/sorter-return-reading.png",
    });
    console.log(
      "PROBE_3305 sorter-return-reading " +
        JSON.stringify({
          sorterNodes: await page.getByTestId("pptx-sorter").count(),
          activeIndex: await page
            .locator('[data-slide-active="true"]')
            .getAttribute("data-slide-index"),
          slideIndexText: await page
            .getByTestId("pptx-slide-index")
            .innerText(),
        }),
    );
  });
});

// ── pptx-sorter-refine 1.2 Esc 退出与开关文案互换（R-2 / A-2.1）──────────
//
// 浏览态按 Esc 退回阅读视图：页网格卸载、选中集保留、按钮文案回到「幻灯片浏览」；
// 普通态按钮文案「幻灯片浏览」、浏览态「阅读视图」，点击互切；演示全屏打开时
// Esc 仍优先退出演示（浏览态 Esc 不抢）。

test.describe("pptx 浏览态 Esc 退出与开关文案（pptx-sorter-refine 1.2）", () => {
  test("Esc 退回阅读视图：页网格卸载、选中保留、文案互换", async ({
    page,
  }) => {
    fs.mkdirSync(".artifacts/3342", { recursive: true });
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootSorter(page);

    const toggle = page.getByTestId("pptx-sorter-toggle");
    // 普通态：文案与 aria-label 均为「幻灯片浏览」，aria-pressed=false。
    await expect(toggle).toHaveText("幻灯片浏览");
    await expect(toggle).toHaveAttribute("aria-label", "幻灯片浏览");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    await toggle.click();
    await expect(page.getByTestId("pptx-sorter")).toHaveCount(1);
    await expect(page.getByTestId("pptx-sorter-item")).toHaveCount(6);
    // 浏览态：文案与 aria-label 均为「阅读视图」，aria-pressed=true。
    await expect(toggle).toHaveText("阅读视图");
    await expect(toggle).toHaveAttribute("aria-label", "阅读视图");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: ".artifacts/3342/label-reading-view.png" });
    console.log(
      "PROBE_3342 label-reading-view " +
        JSON.stringify({
          label: await toggle.innerText(),
          ariaLabel: await toggle.getAttribute("aria-label"),
          ariaPressed: await toggle.getAttribute("aria-pressed"),
        }),
    );

    // 选中第 2、4 页（单击 + Ctrl 跳选）。
    const items = page.getByTestId("pptx-sorter-item");
    await items.nth(1).click();
    await items.nth(3).click({ modifiers: ["ControlOrMeta"] });
    await expect(page.getByTestId("pptx-selected-count")).toHaveText(
      "已选 2 页",
    );

    // Esc → 页网格卸载，选中计数保留，文案回到「幻灯片浏览」。
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("pptx-sorter")).toHaveCount(0);
    await expect(page.getByTestId("pptx-sorter-item")).toHaveCount(0);
    await expect(page.getByTestId("pptx-selected-count")).toHaveText(
      "已选 2 页",
    );
    await expect(toggle).toHaveText("幻灯片浏览");
    await expect(toggle).toHaveAttribute("aria-label", "幻灯片浏览");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await page.screenshot({ path: ".artifacts/3342/esc-exit-keeps-selection.png" });
    console.log(
      "PROBE_3342 esc-exit-keeps-selection " +
        JSON.stringify({
          sorterNodes: await page.getByTestId("pptx-sorter").count(),
          itemNodes: await page.getByTestId("pptx-sorter-item").count(),
          selectedCount: await page.getByTestId("pptx-selected-count").innerText(),
          label: await toggle.innerText(),
        }),
    );

    // 再点击按钮重新进入浏览态：同一选中集仍在（2 页）。
    await toggle.click();
    await expect(page.getByTestId("pptx-sorter")).toHaveCount(1);
    await expect(
      page.locator('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveCount(2);
  });

  test("演示全屏打开时 Esc 优先退出演示，浏览态 Esc 不抢", async ({
    page,
  }) => {
    fs.mkdirSync(".artifacts/3342", { recursive: true });
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootSorter(page);

    await page.getByTestId("pptx-sorter-toggle").click();
    await expect(page.getByTestId("pptx-sorter")).toHaveCount(1);

    await page.getByTestId("pptx-present").click();
    await expect(page.getByTestId("pptx-presentation")).toHaveCount(1);

    // Esc 关闭演示层；浏览态 Esc 未注册（presenting 优先），页网格不受影响。
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("pptx-presentation")).toHaveCount(0);
    await expect(page.getByTestId("pptx-sorter")).toHaveCount(1);
    await page.screenshot({ path: ".artifacts/3342/presentation-esc-priority.png" });
    console.log(
      "PROBE_3342 presentation-esc-priority " +
        JSON.stringify({
          presentationNodes: await page.getByTestId("pptx-presentation").count(),
          sorterNodes: await page.getByTestId("pptx-sorter").count(),
        }),
    );

    // 演示关闭后浏览态 Esc 恢复生效：再按一次退回阅读视图。
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("pptx-sorter")).toHaveCount(0);
  });
});

// ── pptx-pages-view 1.4 复制选中页内容（R-4 / A-4.1、A-4.2）──────────
//
// 选中多页后 ⌘C / 工具条「复制」把各页全部可读文本（标题 / 正文 / 形状 /
// 表格 / 图表 / 导图 / OLE）按页序写入剪贴板；未选中不劫持 ⌘C；所选页无
// 文本时提示且不写剪贴板。

const COPY_SLIDES: Record<string, unknown>[] = [
  {
    title: "第一页标题",
    blocks: ["第一页正文"],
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
        paragraphs: [{ runs: [{ text: "第一页形状" }] }],
      },
    ],
  },
  {
    title: "第二页标题",
    blocks: ["第二页正文"],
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
        paragraphs: [{ runs: [{ text: "第二页形状" }] }],
      },
      {
        kind: "table",
        x: 0,
        y: 1_000_000,
        w: 6_000_000,
        h: 800_000,
        table: {
          colWidths: [6_000_000],
          rows: [
            {
              cells: [{ paragraphs: [{ runs: [{ text: "第二页表格" }] }] }],
            },
          ],
        },
      },
      {
        kind: "chart",
        x: 0,
        y: 2_000_000,
        w: 6_000_000,
        h: 2_000_000,
        chart: {
          kind: "bar",
          title: "第二页图表",
          categories: ["分类甲", "分类乙"],
          series: [{ name: "系列一", values: [1, 2] }],
        },
      },
      {
        kind: "diagram",
        x: 0,
        y: 4_200_000,
        w: 6_000_000,
        h: 800_000,
        diagram: { nodes: [{ text: "第二页导图" }] },
      },
      {
        kind: "ole",
        x: 0,
        y: 5_200_000,
        w: 6_000_000,
        h: 800_000,
        ole: { name: "第二页对象" },
      },
    ],
  },
  {
    title: "第三页标题",
    blocks: ["第三页正文"],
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
        paragraphs: [{ runs: [{ text: "第三页形状" }] }],
      },
    ],
  },
  {
    title: "第四页标题",
    blocks: ["第四页正文"],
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
        paragraphs: [{ runs: [{ text: "第四页形状" }] }],
      },
    ],
  },
  {
    title: "第五页标题",
    blocks: ["第五页正文"],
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
        paragraphs: [{ runs: [{ text: "第五页形状" }] }],
      },
    ],
  },
  {
    title: null,
    blocks: [],
    width: SLIDE_W,
    height: SLIDE_H,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "image",
        x: 0,
        y: 0,
        w: 1_000_000,
        h: 1_000_000,
        imageEntry: "ppt/media/p6.png",
      },
    ],
  },
];

async function bootCopy(page: Page): Promise<void> {
  fs.mkdirSync(".artifacts/3307", { recursive: true });
  await page.addInitScript({
    content: `
      window.__copiedTexts__ = [];
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: (t) => {
            window.__copiedTexts__.push(String(t));
            return Promise.resolve();
          },
        },
      });
    `,
  });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_pptx_slides__ = ${JSON.stringify(COPY_SLIDES)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/pptx-copy.pptx");
  await expect(page.getByTestId("pptx-viewer-content")).toHaveCount(1);
  await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(6);
}

test.describe("pptx 复制选中页内容（pptx-pages-view 1.4）", () => {
  test("选中第 2、4 页复制（⌘C 与按钮），多页按页序含全部内容", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootCopy(page);

    const thumbs = page.getByTestId("pptx-thumbnail");
    await expect(thumbs).toHaveCount(6);
    await thumbs.nth(1).click();
    await thumbs.nth(3).click({ modifiers: ["ControlOrMeta"] });

    await expect(page.getByTestId("pptx-selected-count")).toHaveText(
      "已选 2 页",
    );
    const copyBtn = page.getByTestId("pptx-copy-selected");
    await expect(copyBtn).toBeEnabled();

    await page.screenshot({ path: ".artifacts/3307/copy-selected.png" });
    console.log(
      "PROBE_3307 copy-selected " +
        JSON.stringify({
          selected: await page
            .locator('[data-testid="pptx-thumbnail"].is-selected')
            .evaluateAll((els) =>
              els.map((el) => Number((el as HTMLElement).dataset.slideIndex)),
            ),
          countText: await page.getByTestId("pptx-selected-count").innerText(),
          disabled: await copyBtn.isDisabled(),
        }),
    );

    // 真实键盘 ⌘C / Ctrl+C。
    await page.keyboard.press(
      process.platform === "darwin" ? "Meta+c" : "Control+c",
    );
    await expect
      .poll(async () => page.evaluate(() => window.__copiedTexts__.length))
      .toBe(1);
    const text = await page.evaluate(() => window.__copiedTexts__[0]);
    expect(text).toContain("第 2 页");
    expect(text).toContain("第 4 页");
    expect(text.indexOf("第 2 页")).toBeLessThan(text.indexOf("第 4 页"));
    for (const frag of [
      "第二页标题",
      "第二页正文",
      "第二页形状",
      "第二页表格",
      "第二页图表",
      "分类甲",
      "系列一",
      "第二页导图",
      "第二页对象",
      "第四页标题",
      "第四页正文",
      "第四页形状",
    ]) {
      expect(text).toContain(frag);
    }
    for (const frag of ["第一页标题", "第三页标题", "第五页标题"]) {
      expect(text).not.toContain(frag);
    }
    for (const header of ["第 1 页", "第 3 页", "第 5 页"]) {
      expect(text).not.toContain(header);
    }

    await expect(copyBtn).toHaveText("已复制");
    await page.screenshot({ path: ".artifacts/3307/copy-copied.png" });
    console.log(
      "PROBE_3307 copy-copied " +
        JSON.stringify({
          buttonText: await copyBtn.innerText(),
          length: text.length,
        }),
    );

    // 清空剪贴板记录，切到幻灯片浏览（选中保留），用按钮再复制一次。
    await page.evaluate(() => {
      window.__copiedTexts__ = [];
    });
    await page.getByTestId("pptx-sorter-toggle").click();
    await expect(page.getByTestId("pptx-sorter-item")).toHaveCount(6);
    await expect(
      page.locator('[data-testid="pptx-sorter-item"].is-selected'),
    ).toHaveCount(2);
    await page.getByTestId("pptx-copy-selected").click();
    await expect
      .poll(async () => page.evaluate(() => window.__copiedTexts__.length))
      .toBe(1);
    const viaButton = await page.evaluate(() => window.__copiedTexts__[0]);
    expect(viaButton).toContain("第 2 页");
    expect(viaButton).toContain("第 4 页");
    await page.screenshot({ path: ".artifacts/3307/copy-sorter-button.png" });
    console.log(
      "PROBE_3307 copy-sorter-button " +
        JSON.stringify({
          copiedCount: await page.evaluate(() => window.__copiedTexts__.length),
          buttonText: await copyBtn.innerText(),
        }),
    );
  });

  test("浏览态缩放：工具条 + 放大列宽与缩略图，页码字号不变", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootSorter(page);

    await page.getByTestId("pptx-sorter-toggle").click();
    await expect(page.getByTestId("pptx-sorter-item")).toHaveCount(6);

    const gridMetrics = () =>
      page.evaluate(() => {
        const grid = document.querySelector(".pptx-sorter-grid") as HTMLElement;
        const item = document.querySelector(
          '[data-testid="pptx-sorter-item"]',
        ) as HTMLElement;
        const canvas = document.querySelector(
          '[data-testid="pptx-sorter-item"] .pptx-sorter-canvas',
        ) as HTMLElement;
        const index = document.querySelector(
          '[data-testid="pptx-sorter-item"] .pptx-sorter-index',
        ) as HTMLElement;
        const cols = getComputedStyle(grid).gridTemplateColumns.split(" ");
        return {
          columnWidth: parseFloat(cols[0]),
          itemWidth: item.getBoundingClientRect().width,
          canvasWidth: canvas.getBoundingClientRect().width,
          indexFontSize: getComputedStyle(index).fontSize,
          zoomVar: Number(
            (
              document.querySelector(
                '[data-testid="pptx-sorter"]',
              ) as HTMLElement
            ).style.getPropertyValue("--pptx-sorter-zoom"),
          ),
        };
      });

    const base = await gridMetrics();
    await page.screenshot({ path: ".artifacts/3341/zoom-base.png" });
    console.log("PROBE_3341 zoom-base " + JSON.stringify(base));
    // 基准列宽 = 11.25rem × 16 = 180px。
    expect(base.columnWidth).toBeCloseTo(180, 1);
    expect(base.zoomVar).toBe(1);

    // 连点 + 到 121%（1.1²），列宽与缩略图等比放大。
    await page.getByTestId("viewer-zoom-in").click();
    await page.getByTestId("viewer-zoom-in").click();
    await expect(page.getByTestId("viewer-zoom-value")).toHaveText("121%");
    await page.waitForTimeout(150);
    const zoomed = await gridMetrics();
    await page.screenshot({ path: ".artifacts/3341/zoom-125.png" });
    console.log("PROBE_3341 zoom-121 " + JSON.stringify(zoomed));
    expect(zoomed.zoomVar).toBeCloseTo(1.21, 6);
    expect(zoomed.columnWidth).toBeCloseTo(base.columnWidth * 1.21, 1);
    expect(zoomed.itemWidth).toBeCloseTo(base.itemWidth * 1.21, 1);
    // 缩略图随列宽等比放大（含固定 0.25rem 内边距与 0.0625rem 边框）。
    expect(zoomed.canvasWidth).toBeGreaterThan(base.canvasWidth * 1.2);
    expect(zoomed.canvasWidth).toBeLessThan(base.canvasWidth * 1.25);
    // 页码字号不缩放。
    expect(zoomed.indexFontSize).toBe(base.indexFontSize);
  });

  test("浏览态页网格不横向溢出窗格：100% / 83% / 121% 均按容器宽向下取整", async ({
    page,
  }) => {
    // #3363：1280×900 下旧实现（width: max-content）让 auto-fill 取 ceil 列数，
    // 网格比窗格宽，最右列被裁。回归断言三档缩放下都不溢出。
    await page.setViewportSize({ width: 1280, height: 900 });
    await bootSorter(page);

    await page.getByTestId("pptx-sorter-toggle").click();
    await expect(page.getByTestId("pptx-sorter-item")).toHaveCount(6);

    fs.mkdirSync(".artifacts/3363", { recursive: true });
    const measure = () =>
      page.evaluate(() => {
        const sorter = document.querySelector(
          '[data-testid="pptx-sorter"]',
        ) as HTMLElement;
        const grid = document.querySelector(".pptx-sorter-grid") as HTMLElement;
        const items = Array.from(
          document.querySelectorAll(
            '[data-testid="pptx-sorter-item"]',
          ) as NodeListOf<HTMLElement>,
        );
        const sorterRect = sorter.getBoundingClientRect();
        const gridRect = grid.getBoundingClientRect();
        const cols = getComputedStyle(grid).gridTemplateColumns.split(" ");
        return {
          clientWidth: sorter.clientWidth,
          scrollWidth: sorter.scrollWidth,
          sorterRight: sorterRect.right,
          gridRight: gridRect.right,
          gridWidth: gridRect.width,
          columnWidth: parseFloat(cols[0]),
          columnCount: cols.length,
          maxItemRight: Math.max(
            ...items.map((el) => el.getBoundingClientRect().right),
          ),
          zoomVar: Number(
            (
              document.querySelector(
                '[data-testid="pptx-sorter"]',
              ) as HTMLElement
            ).style.getPropertyValue("--pptx-sorter-zoom"),
          ),
        };
      });

    const assertFits = (
      label: string,
      m: Awaited<ReturnType<typeof measure>>,
    ) => {
      // 网格不宽于窗格内容盒（无横向溢出）。
      expect(
        m.scrollWidth,
        `${label}: scrollWidth ${m.scrollWidth} > clientWidth ${m.clientWidth}`,
      ).toBeLessThanOrEqual(m.clientWidth);
      // 最右一列的右缘不越过窗格右缘（容差 1px 抗亚像素舍入）。
      expect(
        m.maxItemRight,
        `${label}: 最右列右缘 ${m.maxItemRight} 越过窗格右缘 ${m.sorterRight}`,
      ).toBeLessThanOrEqual(m.sorterRight + 1);
      expect(
        m.gridRight,
        `${label}: 网格右缘 ${m.gridRight} 越过窗格右缘 ${m.sorterRight}`,
      ).toBeLessThanOrEqual(m.sorterRight + 1);
    };

    // 100%：列宽 = 11.25rem × 16 = 180px。
    const at100 = await measure();
    await page.screenshot({ path: ".artifacts/3363/fit-100.png" });
    console.log("PROBE_3363 fit-100 " + JSON.stringify(at100));
    expect(at100.columnWidth).toBeCloseTo(180, 1);
    assertFits("100%", at100);

    // 连点 − 两次到 83%（1 / 1.1²）：列数应按容器宽向下取整，不溢出。
    await page.getByTestId("viewer-zoom-out").click();
    await page.getByTestId("viewer-zoom-out").click();
    await expect(page.getByTestId("viewer-zoom-value")).toHaveText("83%");
    await page.waitForTimeout(150);
    const at83 = await measure();
    await page.screenshot({ path: ".artifacts/3363/fit-83.png" });
    console.log("PROBE_3363 fit-83 " + JSON.stringify(at83));
    expect(at83.zoomVar).toBeCloseTo(1 / 1.21, 6);
    expect(at83.columnWidth).toBeCloseTo(at100.columnWidth / 1.21, 1);
    assertFits("83%", at83);

    // 连点 + 两次回到 121%：列宽等比放大，仍不溢出。
    await page.getByTestId("viewer-zoom-in").click();
    await page.getByTestId("viewer-zoom-in").click();
    await page.getByTestId("viewer-zoom-in").click();
    await page.getByTestId("viewer-zoom-in").click();
    await expect(page.getByTestId("viewer-zoom-value")).toHaveText("121%");
    await page.waitForTimeout(150);
    const at121 = await measure();
    await page.screenshot({ path: ".artifacts/3363/fit-121.png" });
    console.log("PROBE_3363 fit-121 " + JSON.stringify(at121));
    expect(at121.zoomVar).toBeCloseTo(1.21, 6);
    expect(at121.columnWidth).toBeCloseTo(at100.columnWidth * 1.21, 1);
    assertFits("121%", at121);
  });

  test("浏览态 ⌘0 复位列宽到基准 11.25rem", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootSorter(page);

    await page.getByTestId("pptx-sorter-toggle").click();
    await page.getByTestId("viewer-zoom-in").click();
    await page.getByTestId("viewer-zoom-in").click();
    await expect(page.getByTestId("viewer-zoom-value")).toHaveText("121%");
    await page.waitForTimeout(150);

    await page.evaluate(() => {
      const paneEl = document.querySelector("[data-pane-id]");
      const paneId = paneEl?.getAttribute("data-pane-id") ?? "main";
      window.dispatchEvent(
        new CustomEvent("preview-scale", { detail: { delta: 0, paneId } }),
      );
    });
    await expect(page.getByTestId("viewer-zoom-value")).toHaveText("100%");
    await page.waitForTimeout(150);

    const reset = await page.evaluate(() => {
      const grid = document.querySelector(".pptx-sorter-grid") as HTMLElement;
      const cols = getComputedStyle(grid).gridTemplateColumns.split(" ");
      return {
        columnWidth: parseFloat(cols[0]),
        zoomVar: Number(
          (
            document.querySelector(
              '[data-testid="pptx-sorter"]',
            ) as HTMLElement
          ).style.getPropertyValue("--pptx-sorter-zoom"),
        ),
      };
    });
    await page.screenshot({ path: ".artifacts/3341/zoom-reset.png" });
    console.log("PROBE_3341 zoom-reset " + JSON.stringify(reset));
    expect(reset.zoomVar).toBe(1);
    expect(reset.columnWidth).toBeCloseTo(180, 1);
  });

  test("浏览态与阅读态各自记忆缩放：互不覆写，退出再进入保留", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootSorter(page);

    const canvasWidth = () =>
      page.evaluate(() => {
        const canvas = document.querySelector(
          '[data-slide-index="0"] .pptx-slide-canvas',
        ) as HTMLElement;
        return canvas.getBoundingClientRect().width;
      });
    const sorterVar = async () =>
      Number(
        await page.evaluate(
          () =>
            (
              document.querySelector(
                '[data-testid="pptx-sorter"]',
              ) as HTMLElement
            ).style.getPropertyValue("--pptx-sorter-zoom"),
        ),
      );

    // 阅读态基准 960px。
    await expect
      .poll(async () => canvasWidth(), { timeout: 3000 })
      .toBeCloseTo(BASE_SLIDE_WIDTH, 0);

    // 浏览态放大到 121%（两次 +）。
    await page.getByTestId("pptx-sorter-toggle").click();
    await page.getByTestId("viewer-zoom-in").click();
    await page.getByTestId("viewer-zoom-in").click();
    await expect(page.getByTestId("viewer-zoom-value")).toHaveText("121%");
    await page.waitForTimeout(150);
    expect(await sorterVar()).toBeCloseTo(1.21, 6);

    // 切回阅读态：画布仍 960px（未被浏览态操作覆写）。
    await page.getByTestId("pptx-sorter-toggle").click();
    await expect(page.getByTestId("pptx-sorter")).toHaveCount(0);
    await expect
      .poll(async () => canvasWidth(), { timeout: 3000 })
      .toBeCloseTo(BASE_SLIDE_WIDTH, 0);
    await page.screenshot({ path: ".artifacts/3341/reading-isolated.png" });
    console.log(
      "PROBE_3341 reading-isolated " +
        JSON.stringify({ canvasWidth: await canvasWidth() }),
    );

    // 再进浏览：缩放保留 121%。
    await page.getByTestId("pptx-sorter-toggle").click();
    await expect(page.getByTestId("pptx-sorter")).toHaveCount(1);
    await page.waitForTimeout(150);
    expect(await sorterVar()).toBeCloseTo(1.21, 6);
    await page.screenshot({ path: ".artifacts/3341/zoom-memory.png" });
    console.log(
      "PROBE_3341 zoom-memory " +
        JSON.stringify({ zoomVar: await sorterVar() }),
    );

    // 退出浏览后页网格无残留。
    await page.getByTestId("pptx-sorter-toggle").click();
    await expect(page.getByTestId("pptx-sorter")).toHaveCount(0);
  });

  test("未选中不劫持 ⌘C + 无文本提示", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await bootCopy(page);

    const copyBtn = page.getByTestId("pptx-copy-selected");
    await expect(copyBtn).toBeDisabled();

    // 未选中：dispatch ⌘C 不应被拦截（defaultPrevented 为 false），也不写剪贴板。
    const noSelection = await page.evaluate(() => {
      const ev = new KeyboardEvent("keydown", {
        key: "c",
        metaKey: true,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      window.dispatchEvent(ev);
      return {
        prevented: ev.defaultPrevented,
        copied: window.__copiedTexts__.length,
      };
    });
    expect(noSelection.prevented).toBe(false);
    expect(noSelection.copied).toBe(0);

    // 选中纯图片页（第 6 页）：⌘C 被拦截但无文本 → 提示，不写剪贴板。
    await page.getByTestId("pptx-thumbnail").nth(5).click();
    await expect(page.getByTestId("pptx-selected-count")).toHaveText(
      "已选 1 页",
    );
    const emptyCase = await page.evaluate(() => {
      const ev = new KeyboardEvent("keydown", {
        key: "c",
        metaKey: true,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      window.dispatchEvent(ev);
      return {
        prevented: ev.defaultPrevented,
        copied: window.__copiedTexts__.length,
        alertText: document.querySelector(".pptx-media-notice")?.textContent,
      };
    });
    expect(emptyCase.prevented).toBe(true);
    expect(emptyCase.copied).toBe(0);
    await expect(page.locator(".pptx-media-notice")).toContainText(
      "所选页没有可复制的文本",
    );
    await page.screenshot({ path: ".artifacts/3307/copy-empty-alert.png" });
    console.log(
      "PROBE_3307 copy-empty " +
        JSON.stringify({
          alertText: emptyCase.alertText,
          copiedCount: emptyCase.copied,
          prevented: emptyCase.prevented,
        }),
    );

    // 切到第 2 页再复制：剪贴板恢复可用。
    await page.getByTestId("pptx-thumbnail").nth(1).click();
    await expect(page.getByTestId("pptx-selected-count")).toHaveText(
      "已选 1 页",
    );
    await page.keyboard.press(
      process.platform === "darwin" ? "Meta+c" : "Control+c",
    );
    await expect
      .poll(async () => page.evaluate(() => window.__copiedTexts__.length))
      .toBe(1);
    const recovered = await page.evaluate(() => window.__copiedTexts__[0]);
    expect(recovered).toContain("第二页标题");
    expect(recovered).not.toContain("第 2 页");
  });
});
