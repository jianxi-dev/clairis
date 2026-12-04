import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { makePngDataUrl } from "./helpers/png";
import { openMarkdownInEdit } from "./helpers/ui-probe";

/**
 * #2073 图片查看浮层两个真机缺陷（#2071 后续）。
 *
 * ① 点击图片区域即关闭：查看态点击图片 / stage 空白处，浮层关闭退回源文件。
 *    期望：图片与 stage 上的单击一律不关闭；仅背景点击、Esc、X 关闭。
 * ② 捏合后重开居左：捏合放大 → 关闭 → 再双击打开，图片居左不居中。
 *    根因：renderCurrent() 在 overlay 挂到 body 之前执行，缓存图同步测量时
 *    stage.clientWidth 仍为 0，边距写成 (0-imgW)/2 = -imgW/2，图片钉左。
 *
 * headless 可复现 ②（缓存命中 + 挂载前测量）；① 为 WKWebView 事件链差异，
 * e2e 作防退化守卫，真机确认项见交付说明。
 */

const ART = path.resolve(process.cwd(), ".artifacts/2073");
mkdirSync(ART, { recursive: true });

const IMG = makePngDataUrl(600, 400, [90, 140, 200]);
const DOC = [
  `![甲](${IMG}){width=600}`,
  "",
  "正文段落一：查看态点击图片不应关闭浮层。",
  "",
  "正文段落二：同上，用于确认点击语义。",
  "",
].join("\n");

interface StageGeometry {
  stageClientW: number;
  stageClientH: number;
  stageScrollW: number;
  stageScrollH: number;
  imgW: number;
  imgH: number;
  marginLeft: number;
  marginTop: number;
  imgLeft: number;
  imgTop: number;
  stageLeft: number;
  stageTop: number;
}

function readStageGeometry(): StageGeometry | null {
  const stage = document.querySelector(
    '[data-testid="img-maximize"] .img-max-stage',
  ) as HTMLElement | null;
  const img = document.querySelector(
    '[data-testid="img-maximize"] img',
  ) as HTMLImageElement | null;
  if (!stage || !img) return null;
  const sr = stage.getBoundingClientRect();
  const ir = img.getBoundingClientRect();
  return {
    stageClientW: stage.clientWidth,
    stageClientH: stage.clientHeight,
    stageScrollW: stage.scrollWidth,
    stageScrollH: stage.scrollHeight,
    imgW: img.offsetWidth,
    imgH: img.offsetHeight,
    marginLeft: parseFloat(img.style.marginLeft || "0"),
    marginTop: parseFloat(img.style.marginTop || "0"),
    imgLeft: ir.left,
    imgTop: ir.top,
    stageLeft: sr.left,
    stageTop: sr.top,
  };
}

interface Transform {
  tx: number;
  ty: number;
  scale: number;
}

function readTransform(): Transform | null {
  const img = document.querySelector(
    '[data-testid="img-maximize"] img',
  ) as HTMLImageElement | null;
  if (!img) return null;
  const m =
    /translate\((-?[\d.eE+-]+)px,\s*(-?[\d.eE+-]+)px\)\s*rotate\((-?[\d.eE+-]+)deg\)/.exec(
      img.style.transform,
    );
  if (!m) return null;
  const label = document.querySelector(
    '[data-testid="img-max-scale"]',
  ) as HTMLElement | null;
  return {
    tx: parseFloat(m[1]),
    ty: parseFloat(m[2]),
    scale: label ? parseFloat(label.textContent ?? "100") / 100 : 1,
  };
}

async function openMaximize(page: Page, index = 0): Promise<void> {
  await page.locator(".cm-image-widget img").nth(index).dblclick();
  await expect(page.getByTestId("img-maximize")).toHaveCount(1);
}

async function zoomIn(page: Page, steps: number): Promise<void> {
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, -240);
  }
  await expect
    .poll(async () => (await page.evaluate(readTransform))?.scale)
    .toBeGreaterThan(1);
}

test.beforeEach(async ({ page }) => {
  await openMarkdownInEdit(page, DOC, "image-viewer-2073");
  await page.waitForFunction(() => {
    const img = document.querySelector(
      ".cm-image-widget img",
    ) as HTMLImageElement | null;
    return !!img && img.complete && img.naturalWidth > 0;
  });
});

test("① 单击图片不关闭浮层", async ({ page }) => {
  await openMaximize(page);
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(400);
  await expect(page.getByTestId("img-maximize")).toHaveCount(1);
  await page.screenshot({ path: path.join(ART, "01-click-img-stays.png") });
});

test("① 单击 stage 空白区（图片之外、控件条之外）不关闭", async ({ page }) => {
  await openMaximize(page);
  // 放大让图片不铺满 stage，stage 出现可点的空白带。
  await zoomIn(page, 3);
  const g = await page.evaluate(readStageGeometry);
  expect(g).not.toBeNull();
  // 取 stage 右上角内侧：图片之外（放大后图片居中，四角为空白）。
  const stage = page.getByTestId("img-maximize").locator(".img-max-stage");
  const sb = (await stage.boundingBox())!;
  await page.mouse.click(sb.x + sb.width - 6, sb.y + 6);
  await page.waitForTimeout(400);
  await expect(page.getByTestId("img-maximize")).toHaveCount(1);
});

test("① 单击背景（overlay 空白带）仍关闭；Esc / X 仍关闭", async ({
  page,
}) => {
  await openMaximize(page);
  const overlay = page.getByTestId("img-maximize");
  const ob = (await overlay.boundingBox())!;
  // overlay 顶缘内侧必然是背景（stage 90vh 居中，上下各留 5vh）。
  await page.mouse.click(ob.x + ob.width / 2, ob.y + 4);
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);

  await openMaximize(page);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);

  await openMaximize(page);
  await page.getByTestId("img-max-close").click();
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);
});

test("② 捏合放大 → 关闭 → 再打开：图片仍居中（不居左）", async ({
  page,
}) => {
  await openMaximize(page);
  await zoomIn(page, 8);
  expect((await page.evaluate(readTransform))!.scale).toBeGreaterThan(1);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);

  // 二次打开：图片已缓存，renderCurrent 的同步测量路径被走到。
  await openMaximize(page);
  const g = await page.evaluate(readStageGeometry);
  expect(g).not.toBeNull();
  // 1× 态图片小于等于 stage：边距应为非负，且图片中心与 stage 中心对齐。
  const stageCenterX = g!.stageLeft + g!.stageClientW / 2;
  const imgCenterX = g!.imgLeft + g!.imgW / 2;
  expect(Math.abs(imgCenterX - stageCenterX)).toBeLessThanOrEqual(2);
  expect(g!.marginLeft).toBeGreaterThanOrEqual(-1);
  // 判别式：居中边距必须真的写进内联样式（#2073）。修复前 renderCurrent 在
  // 挂载前测量（stage.clientWidth=0、img.offsetWidth=0）→ 边距写入被跳过，
  // 图片只是被 overlay 的 flex 居中，内联 marginLeft 为空。
  expect(g!.marginLeft).toBeGreaterThan(0);
  expect(Math.abs(g!.marginLeft - (g!.stageClientW - g!.imgW) / 2)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: path.join(ART, "02-reopen-centered.png") });
});
