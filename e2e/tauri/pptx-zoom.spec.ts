import { test, expect, type Page } from "@playwright/test";

/**
 * PPTX 查看器缩放回归（布局宽度缩放，替代 CSS zoom）。
 *
 * 缩放只改 .pptx-slides-inner 的 width（基准 min(960px, 100%) × zoom）；画布内形状 % 定位 +
 * cqw 字号随宽度等比缩放，JS 预折行（EMU）不变。因此放大后：
 * - 画布宽度 ≈ zoom×，字号 ≈ zoom×（font/canvas 比恒定）；
 * - 段落行数不变（无浏览器二次折行）；
 * - 每段右/下缘不越出形状内容区与画布。
 *
 * 夹具走 window.__biaoyue_pptx_slides__ + __biaoyue_openFile__（同
 * pptx-round3/4.spec.ts），不依赖真实文件系统。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const SLIDE_W = 12_192_000;
const SLIDE_H = 6_858_000;
// 见 docs/design/system/decisions.md「pptx 页面基准宽与全幅（pptx-pages-view）」。
const BASE_SLIDE_WIDTH = 960;

const LONG_TEXT =
  "在信创环境建设过程中，需要统筹考虑基础设施、应用系统与数据资源的整体迁移方案，" +
  "并充分评估既有业务流程与新平台之间的兼容性风险，确保切换过程平稳可控。";

/** 长文本形状页：一个宽文本框（多行）+ 下方一个独立文本形状（检查不重叠）。 */
const ZOOM_SLIDES = [
  {
    title: "缩放回归",
    blocks: [],
    width: SLIDE_W,
    height: SLIDE_H,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "shape",
        shapeId: 1,
        geom: "rect",
        x: 500_000,
        y: 500_000,
        w: 9_000_000,
        h: 1_800_000,
        padding: [45_720, 91_440, 45_720, 91_440],
        paragraphs: [{ runs: [{ text: LONG_TEXT, size: 16 }] }],
      },
      {
        kind: "shape",
        shapeId: 2,
        geom: "rect",
        x: 500_000,
        y: 2_600_000,
        w: 9_000_000,
        h: 600_000,
        paragraphs: [{ runs: [{ text: "下方独立形状", size: 16 }] }],
      },
    ],
  },
];

async function openFile(page: Page, path: string, content: string) {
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

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_pptx_slides__ = ${JSON.stringify(ZOOM_SLIDES)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/zoom.pptx", "");
  await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(1);
}

/** 量测一档缩放下的画布 / 段落几何与行数。 */
async function measure(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector(
      '[data-slide-index="0"] .pptx-slide-canvas',
    ) as HTMLElement;
    const shape = canvas.querySelector(
      '[data-pptx-shape-id="1"]',
    ) as HTMLElement;
    const shapeText = shape.querySelector(".pptx-shape-text") as HTMLElement;
    const paras = Array.from(
      shapeText.querySelectorAll<HTMLElement>(".pptx-paragraph"),
    );
    const canvasRect = canvas.getBoundingClientRect();
    const shapeRect = shape.getBoundingClientRect();
    const fontSize = parseFloat(getComputedStyle(paras[0]).fontSize);
    const lineHeight = parseFloat(getComputedStyle(paras[0]).lineHeight);
    const paraRects = paras.map((p) => {
      const r = p.getBoundingClientRect();
      return {
        text: (p.textContent ?? "").slice(0, 12),
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        lineCount: lineHeight > 0 ? Math.round(r.height / lineHeight) : 1,
      };
    });
    const below = canvas.querySelector(
      '[data-pptx-shape-id="2"]',
    ) as HTMLElement;
    const belowRect = below?.getBoundingClientRect();
    const inner = document.querySelector(
      '[data-testid="pptx-slides-inner"]',
    ) as HTMLElement;
    const slides = document.querySelector(".pptx-slides") as HTMLElement;
    const slidesStyle = getComputedStyle(slides);
    return {
      innerWidth: inner.style.width,
      innerComputedWidth: inner.getBoundingClientRect().width,
      slidesAvailableWidth:
        slides.clientWidth -
        parseFloat(slidesStyle.paddingLeft) -
        parseFloat(slidesStyle.paddingRight),
      slidesScrollWidth: slides.scrollWidth,
      slidesClientWidth: slides.clientWidth,
      slidesZoom: getComputedStyle(slides).zoom,
      canvasWidth: canvasRect.width,
      canvasHeight: canvasRect.height,
      fontSize,
      fontToCanvas: fontSize / canvasRect.width,
      shapeRect: {
        left: shapeRect.left,
        right: shapeRect.right,
        top: shapeRect.top,
        bottom: shapeRect.bottom,
      },
      paras: paraRects,
      belowTop: belowRect?.top ?? null,
    };
  });
}

async function setZoom(page: Page, target: number) {
  // 先复位，再用工具条按钮按 1.1 步进逼近目标（与用户操作同路径）。
  await page.getByTestId("viewer-zoom-value").click();
  const btnIn = page.getByTestId("viewer-zoom-in");
  const btnOut = page.getByTestId("viewer-zoom-out");
  // 步数收敛到目标：每步后比较当前百分比与目标，避免浮点累乘偏差。
  for (let i = 0; i < 40; i += 1) {
    const text = await page.getByTestId("viewer-zoom-value").textContent();
    const current = parseFloat(text ?? "100");
    if (Math.abs(current - target * 100) < 0.5) break;
    if (current < target * 100) await btnIn.click();
    else await btnOut.click();
  }
  await page.waitForTimeout(200);
}

test.describe("pptx 缩放（布局宽度）", () => {
  test("100% 基准：画布宽度 = 列宽，段落不越界、行数稳定", async ({
    page,
  }) => {
    await boot(page);
    const m = await measure(page);
    // 100% 基准 = min(960px, 窗格可用宽)，误差 ≤1px；画布宽随列宽。
    const baseline = Math.min(BASE_SLIDE_WIDTH, m.slidesAvailableWidth);
    expect(Math.abs(m.innerComputedWidth - baseline)).toBeLessThanOrEqual(1);
    expect(Math.abs(m.canvasWidth - m.innerComputedWidth)).toBeLessThanOrEqual(1);
    // 100% 不出现横向滚动。
    expect(m.slidesScrollWidth).toBeLessThanOrEqual(m.slidesClientWidth + 1);
    expect(m.slidesZoom).toBe("1");
    expect(m.paras.length).toBeGreaterThanOrEqual(1);
    for (const p of m.paras) {
      expect(p.lineCount).toBeGreaterThanOrEqual(1);
      expect(p.right).toBeLessThanOrEqual(m.shapeRect.right + 1);
      expect(p.bottom).toBeLessThanOrEqual(m.shapeRect.bottom + 1);
      expect(p.left).toBeGreaterThanOrEqual(m.shapeRect.left - 1);
    }
  });

  test("放大到 ≥200%：宽度/字号等比、行数不变、段落仍在形状内", async ({
    page,
  }) => {
    await boot(page);
    const base = await measure(page);
    const baseLines = base.paras.map((p) => p.lineCount);
    const baseRatio = base.fontToCanvas;

    await setZoom(page, 2.14);
    await expect(page.getByTestId("viewer-zoom-value")).toHaveText("214%");
    const zoomed = await measure(page);

    // 内联宽度进入 calc 乘数形态（214% 档 zoom ≈ 2.1436）。
    expect(zoomed.innerWidth).toMatch(
      new RegExp(
        `calc\\(\\s*(?:min\\(${BASE_SLIDE_WIDTH}px,\\s*100%\\)\\s*\\*\\s*2\\.143|2\\.143\\d*\\s*\\*\\s*min\\(${BASE_SLIDE_WIDTH}px,\\s*100%\\))`,
      ),
    );
    // 布局宽度：inner 计算宽 ≈ 基准 × zoom。
    expect(zoomed.innerComputedWidth / base.innerComputedWidth).toBeCloseTo(
      2.1436,
      1,
    );
    // 滚动容器出现横向滚动。
    expect(zoomed.slidesScrollWidth).toBeGreaterThan(zoomed.slidesClientWidth);
    // 画布与字号等比放大，font/canvas 比恒定（±2%）。
    expect(zoomed.canvasWidth / base.canvasWidth).toBeCloseTo(2.14, 1);
    expect(zoomed.fontToCanvas / baseRatio).toBeGreaterThan(0.98);
    expect(zoomed.fontToCanvas / baseRatio).toBeLessThan(1.02);
    // 行数不变（预折行不被浏览器改写）。
    expect(zoomed.paras.map((p) => p.lineCount)).toEqual(baseLines);
    // 段落仍在形状内容区内（+1px 容差）。
    for (const p of zoomed.paras) {
      expect(p.right).toBeLessThanOrEqual(zoomed.shapeRect.right + 1);
      expect(p.bottom).toBeLessThanOrEqual(zoomed.shapeRect.bottom + 1);
      expect(p.left).toBeGreaterThanOrEqual(zoomed.shapeRect.left - 1);
      expect(p.top).toBeGreaterThanOrEqual(zoomed.shapeRect.top - 1);
    }
    // 与下方形状不重叠。
    const lastPara = zoomed.paras[zoomed.paras.length - 1];
    expect(zoomed.belowTop).not.toBeNull();
    expect(lastPara.bottom).toBeLessThanOrEqual(zoomed.belowTop! + 1);
  });

  test("缩小到 50%：宽度 <100%、行数不变、段落仍在形状内", async ({
    page,
  }) => {
    await boot(page);
    const base = await measure(page);
    const baseLines = base.paras.map((p) => p.lineCount);

    await setZoom(page, 0.5);
    await expect(page.getByTestId("viewer-zoom-value")).toHaveText("50%");
    const small = await measure(page);

    expect(small.innerComputedWidth).toBeLessThan(base.innerComputedWidth);
    expect(small.canvasWidth / base.canvasWidth).toBeCloseTo(0.5, 1);
    expect(small.fontToCanvas / base.fontToCanvas).toBeGreaterThan(0.98);
    expect(small.fontToCanvas / base.fontToCanvas).toBeLessThan(1.02);
    expect(small.paras.map((p) => p.lineCount)).toEqual(baseLines);
    for (const p of small.paras) {
      expect(p.right).toBeLessThanOrEqual(small.shapeRect.right + 1);
      expect(p.bottom).toBeLessThanOrEqual(small.shapeRect.bottom + 1);
    }
  });

  test("复位 100%：inner 宽度回到 min(960px, 100%)", async ({ page }) => {
    await boot(page);
    const base = await measure(page);
    await setZoom(page, 1.46);
    await expect(page.getByTestId("viewer-zoom-value")).not.toHaveText("100%");
    await page.getByTestId("viewer-zoom-value").click();
    await expect(page.getByTestId("viewer-zoom-value")).toHaveText("100%");
    await page.waitForTimeout(200);
    await expect(page.getByTestId("pptx-slides-inner")).toHaveAttribute(
      "style",
      new RegExp(`width:\\s*min\\(${BASE_SLIDE_WIDTH}px,\\s*100%\\)`),
    );
    const reset = await measure(page);
    expect(Math.abs(reset.canvasWidth - base.canvasWidth)).toBeLessThanOrEqual(1);
  });
});
