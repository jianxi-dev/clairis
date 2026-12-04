import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { makePngDataUrl } from "./helpers/png";
import { openMarkdownInEdit } from "./helpers/ui-probe";

/**
 * #2087 图片查看器捏合残迹（#2085 后续真机反馈）。
 *
 * ① 到最大倍率（20×）后继续捏合，图片轻微「拉高」（纵向拉伸）。
 *    根因 A：maximizeApplyTransform 用 baseW/baseH 反推高度，而 baseW/baseH 是
 *            maximizeFitBase 对 natural 各自取整后的整数，20:1 比例下已带
 *            0.5% 级误差，乘 20× 放大成数十像素纵向拉伸。
 * ② 捏合缩小不灵敏；③ 双击还原后再捏合放大起始不灵敏。
 *    根因 B：手势监听先 isInsideOverlay(event.target) 才 preventDefault，
 *            WKWebView 有的路径 target 是 document/documentElement → 不拦截、
 *            原生页面缩放泄漏。
 *
 * headless 不产生真实 WebKit 手势，这里用合成 Event 验证「监听器在、会
 * preventDefault、会驱动缩放」；真机确认项见交付说明。
 */

const ART = path.resolve(process.cwd(), ".artifacts/2087");
mkdirSync(ART, { recursive: true });

// 2000×1000：2:1 比例，放大后宽高均可超 stage。
const IMG = makePngDataUrl(2000, 1000, [90, 140, 200]);
const DOC = [
  `![甲](${IMG}){width=600}`,
  "",
  "正文段落一：查看态捏合缩放不应让这段文字被原生页面缩放干扰。",
  "",
  "正文段落二：同上，用于确认手势被浮层接管。",
  "",
].join("\n");

interface Transform {
  scale: number;
  imgW: number;
  imgH: number;
}

function readTransform(): Transform | null {
  const img = document.querySelector(
    '[data-testid="img-maximize"] img',
  ) as HTMLImageElement | null;
  const label = document.querySelector(
    '[data-testid="img-max-scale"]',
  ) as HTMLElement | null;
  if (!img) return null;
  return {
    scale: label ? parseFloat(label.textContent ?? "100") / 100 : 1,
    imgW: img.offsetWidth,
    imgH: img.offsetHeight,
  };
}

async function openMaximize(page: Page): Promise<void> {
  await page.locator(".cm-image-widget img").first().dblclick();
  await expect(page.getByTestId("img-maximize")).toHaveCount(1);
}

/** 滚轮连续放大到上限（百分比读数稳定即视为到顶，#2091）。 */
async function zoomToCap(page: Page): Promise<Transform> {
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  let prev = -1;
  for (let i = 0; i < 80; i++) {
    const t = (await page.evaluate(readTransform))!;
    if (t.scale === prev) return t;
    prev = t.scale;
    await page.mouse.wheel(0, -240);
  }
  return (await page.evaluate(readTransform))!;
}

/** 在浮层内派发一个可取消的 gesture 事件，返回是否被 preventDefault。 */
async function dispatchGesture(
  page: Page,
  type: string,
  scale?: number,
  target: "overlay" | "document" = "overlay",
): Promise<boolean> {
  return page.evaluate(
    ({ type, scale, target }) => {
      const overlay = document.querySelector(
        '[data-testid="img-maximize"]',
      ) as HTMLElement | null;
      if (!overlay) return false;
      const host = target === "overlay" ? overlay : document.documentElement;
      const ev = new Event(type, { cancelable: true, bubbles: true });
      if (scale !== undefined) {
        (ev as unknown as Record<string, number>).scale = scale;
      }
      host.dispatchEvent(ev);
      return ev.defaultPrevented;
    },
    { type, scale, target },
  );
}

test.beforeEach(async ({ page }) => {
  await openMarkdownInEdit(page, DOC, "image-viewer-gesture-2087");
  await page.waitForFunction(() => {
    const img = document.querySelector(
      ".cm-image-widget img",
    ) as HTMLImageElement | null;
    return !!img && img.complete && img.naturalWidth > 0;
  });
  await openMaximize(page);
  await page.waitForFunction(() => {
    const img = document.querySelector(
      '[data-testid="img-maximize"] img',
    ) as HTMLImageElement | null;
    return !!img && img.complete && img.naturalWidth > 0;
  });
});

test("① documentElement 上派发的手势也被拦截（不依赖 target 在浮层内）", async ({
  page,
}) => {
  // WKWebView 有的路径 gesture 事件 target 是 document/documentElement。
  // 浮层打开期间必须无条件 preventDefault，否则原生页面缩放泄漏。
  expect(
    await dispatchGesture(page, "gesturestart", undefined, "document"),
  ).toBe(true);
  expect(await dispatchGesture(page, "gesturechange", 1.2, "document")).toBe(
    true,
  );
  expect(await dispatchGesture(page, "gestureend", undefined, "document")).toBe(
    true,
  );
  await page.screenshot({ path: path.join(ART, "01-document-gesture.png") });
});

test("② 上限倍率下宽高比与 natural 一致（±0.5%）", async ({ page }) => {
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  // 连续放大到顶（#2091：上限按图片尺寸动态封顶，2000×1000 适配后约 11×）。
  const z = await zoomToCap(page);
  // natural 2000×1000 = 2:1。旧实现用 baseW/baseH 反推，高倍率下偏差可达
  // 0.5% 以上（真机「拉高」）；修复后高度由 natural 比例反推，偏差应 ≤0.5%。
  const ratio = z.imgW / z.imgH;
  expect(Math.abs(ratio - 2) / 2).toBeLessThan(0.005);
  await page.screenshot({ path: path.join(ART, "02-max-aspect.png") });
});

test("③ 到上限后继续捏合：比例不变且 scale 不降（无原生拉伸）", async ({
  page,
}) => {
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const before = await zoomToCap(page);

  // 在 documentElement 上捏合（target 不在浮层内的路径）。
  await dispatchGesture(page, "gesturestart", undefined, "document");
  await dispatchGesture(page, "gesturechange", 1.5, "document");
  await dispatchGesture(page, "gestureend", undefined, "document");

  const after = (await page.evaluate(readTransform))!;
  // 已到上限，scale 不应变化；比例必须守住（不因原生缩放而拉伸）。
  expect(after.scale).toBeCloseTo(before.scale, 5);
  expect(Math.abs(after.imgW / after.imgH - 2) / 2).toBeLessThan(0.005);
  await page.screenshot({ path: path.join(ART, "03-max-continue.png") });
});

test("④ ctrl+wheel 连续跨过 100% 每步生效（回归 #2085 死步）", async ({
  page,
}) => {
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  for (let i = 0; i < 3; i++) {
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -240);
    await page.keyboard.up("Control");
  }
  const up = (await page.evaluate(readTransform))!;
  expect(up.scale).toBeGreaterThan(1.05);

  let prev = up.scale;
  for (let i = 0; i < 6; i++) {
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 240);
    await page.keyboard.up("Control");
    const cur = (await page.evaluate(readTransform))!.scale;
    expect(cur).toBeLessThan(prev);
    prev = cur;
  }
  expect(prev).toBeLessThanOrEqual(1.02);
  await page.screenshot({ path: path.join(ART, "04-cross-100.png") });
});

test("⑤ 双击还原后再捏合放大：起始即生效", async ({ page }) => {
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, -240);
  }
  await expect
    .poll(async () => (await page.evaluate(readTransform))?.scale)
    .toBeGreaterThan(1.2);

  const overlay = page.getByTestId("img-maximize");
  const ob = (await overlay.boundingBox())!;
  await page.mouse.dblclick(ob.x + ob.width / 2, ob.y + 4);
  await expect
    .poll(async () => (await page.evaluate(readTransform))?.scale)
    .toBeCloseTo(1, 5);

  // 还原后第一次捏合放大：历史死步，修复后应立即 > 1。
  expect(await dispatchGesture(page, "gesturestart")).toBe(true);
  await dispatchGesture(page, "gesturechange", 1.3);
  await dispatchGesture(page, "gestureend");
  await expect
    .poll(async () => (await page.evaluate(readTransform))?.scale)
    .toBeGreaterThan(1.1);
  await page.screenshot({ path: path.join(ART, "05-after-reset.png") });
});
