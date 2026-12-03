import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { makePngDataUrl } from "./helpers/png";
import { openMarkdownInEdit } from "./helpers/ui-probe";

/**
 * #1982：图片放大层角落缩放偏移，应居中锚定不偏移。
 *
 * 用户期望：缩放始终以图片中心为锚点，只放大/缩小，不产生位置偏移。
 * 旧实现（maximizeZoom）用缩放后 rect 的指针偏移累加 tx/ty，角落指针会把
 * 图片推出视口。本用例把指针放在四角与中心做真实 wheel 缩放，断言：
 *   1. 图片中心相对视口中心偏移 ≤ 容差（居中锚定）；
 *   2. 图片不出视口（不整图退出）。
 */

const ART = path.resolve(process.cwd(), ".artifacts/1982");
mkdirSync(ART, { recursive: true });

// 1200×800：1× 适配视口（90vw/90vh），放大后宽度可超容器。
const IMG = makePngDataUrl(1200, 800, [90, 140, 200]);
const DOC = `![甲](${IMG}){width=600}\n`;

/** 中心偏移容差：缩放写整布局宽高 + 平移钳制，留 1.5px 吸收取整/亚像素。 */
const CENTER_TOLERANCE = 1.5;

interface Geometry {
  /** 图片中心相对视口中心的偏移。 */
  dx: number;
  dy: number;
  /** 图片是否仍有可见部分落在视口内。 */
  visible: boolean;
  scale: number;
  /** 图片布局尺寸（offset，不含 transform）。 */
  imgW: number;
  imgH: number;
  /** stage 可视尺寸。 */
  stageW: number;
  stageH: number;
}

async function readGeometry(page: Page): Promise<Geometry> {
  return page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="img-maximize"] img',
    ) as HTMLImageElement | null;
    const stage = document.querySelector(
      '[data-testid="img-maximize"] .img-max-stage',
    ) as HTMLElement | null;
    if (!img || !stage) {
      return {
        dx: 0,
        dy: 0,
        visible: false,
        scale: 0,
        imgW: 0,
        imgH: 0,
        stageW: 0,
        stageH: 0,
      };
    }
    const r = img.getBoundingClientRect();
    const label = document.querySelector(
      '[data-testid="img-max-scale"]',
    ) as HTMLElement | null;
    const scale = label ? parseFloat(label.textContent ?? "100") / 100 : 1;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    return {
      dx: cx - vw / 2,
      dy: cy - vh / 2,
      visible: r.right > 0 && r.left < vw && r.bottom > 0 && r.top < vh,
      scale,
      imgW: img.offsetWidth,
      imgH: img.offsetHeight,
      stageW: stage.clientWidth,
      stageH: stage.clientHeight,
    };
  });
}

async function openMaximize(page: Page): Promise<void> {
  await page.locator(".cm-image-widget img").dblclick();
  await expect(page.getByTestId("img-maximize")).toHaveCount(1);
}

/** 把指针移到放大层图片的某个角（内缩 2px，保证落在 img 上），滚轮放大 n 次。 */
async function wheelZoomAtCorner(
  page: Page,
  corner: "tl" | "tr" | "bl" | "br" | "center",
  steps: number,
): Promise<void> {
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  const inset = 2;
  const px =
    corner === "tl" || corner === "bl"
      ? box.x + inset
      : corner === "tr" || corner === "br"
        ? box.x + box.width - inset
        : box.x + box.width / 2;
  const py =
    corner === "tl" || corner === "tr"
      ? box.y + inset
      : corner === "bl" || corner === "br"
        ? box.y + box.height - inset
        : box.y + box.height / 2;
  await page.mouse.move(px, py);
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, -240);
  }
  await expect
    .poll(async () => (await readGeometry(page)).scale)
    .toBeGreaterThan(1);
}

test.beforeEach(async ({ page }) => {
  await openMarkdownInEdit(page, DOC, "zoom-center");
  await page.waitForFunction(() => {
    const img = document.querySelector(
      ".cm-image-widget img",
    ) as HTMLImageElement | null;
    return !!img && img.complete && img.naturalWidth > 0;
  });
  await openMaximize(page);
});

/**
 * #2045 起放大态不再「视觉居中」：图片大于 stage 时边距归 0、图片边缘贴
 * stage 边缘，溢出交给滚动（否则上/左负溢出不可达）。#1982 的「缩放不产生
 * 平移偏移」本意保留——放大前后图片中心不变（缩放写布局尺寸、中心天然不动）。
 */
test("四角滚轮放大：缩放不产生平移偏移且不出视口", async ({ page }) => {
  const corners = ["tl", "tr", "bl", "br"] as const;
  for (const corner of corners) {
    const before = await readGeometry(page);
    await wheelZoomAtCorner(page, corner, 8);
    const g = await readGeometry(page);
    expect(g.scale, `${corner} 已放大`).toBeGreaterThan(1);
    expect(g.visible, `${corner} 图片仍在视口内`).toBe(true);
    // 缩放锚定：放大前后图片中心不变（#1982 本意）。
    expect(Math.abs(g.dx - before.dx), `${corner} 中心 x 偏移`).toBeLessThanOrEqual(
      CENTER_TOLERANCE,
    );
    expect(Math.abs(g.dy - before.dy), `${corner} 中心 y 偏移`).toBeLessThanOrEqual(
      CENTER_TOLERANCE,
    );
    await page.screenshot({ path: path.join(ART, `corner-${corner}.png`) });
    // 复位再测下一角。
    await page.getByTestId("img-max-reset").click();
    await expect.poll(async () => (await readGeometry(page)).scale).toBe(1);
  }
});

test("中心滚轮放大：同样不产生平移偏移（回归保护）", async ({ page }) => {
  const before = await readGeometry(page);
  await wheelZoomAtCorner(page, "center", 8);
  const g = await readGeometry(page);
  expect(g.scale).toBeGreaterThan(1);
  expect(g.visible).toBe(true);
  expect(Math.abs(g.dx - before.dx)).toBeLessThanOrEqual(CENTER_TOLERANCE);
  expect(Math.abs(g.dy - before.dy)).toBeLessThanOrEqual(CENTER_TOLERANCE);
  await page.screenshot({ path: path.join(ART, "center.png") });
});

test("角落放大后拖动平移仍生效（缩放与平移解耦）", async ({ page }) => {
  await wheelZoomAtCorner(page, "tr", 8);
  const before = await readGeometry(page);

  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 60, cy + 40, { steps: 4 });
  await page.mouse.up();

  const after = await readGeometry(page);
  expect(after.scale).toBe(before.scale);
  // 平移确实移动了图片（中心偏移改变），且仍居中锚定的缩放未被破坏。
  expect(Math.abs(after.dx - before.dx)).toBeGreaterThan(1);
  expect(Math.abs(after.dy - before.dy)).toBeGreaterThan(1);
  await page.screenshot({ path: path.join(ART, "pan-after-zoom.png") });
});

test("± 按钮缩放：同样不产生平移偏移", async ({ page }) => {
  const before = await readGeometry(page);
  for (let i = 0; i < 8; i++) {
    await page.getByTestId("img-max-zoom-in").click();
  }
  await expect
    .poll(async () => (await readGeometry(page)).scale)
    .toBeGreaterThan(1);
  const g = await readGeometry(page);
  expect(g.visible).toBe(true);
  expect(Math.abs(g.dx - before.dx)).toBeLessThanOrEqual(CENTER_TOLERANCE);
  expect(Math.abs(g.dy - before.dy)).toBeLessThanOrEqual(CENTER_TOLERANCE);
  await page.screenshot({ path: path.join(ART, "button-zoom.png") });
});
