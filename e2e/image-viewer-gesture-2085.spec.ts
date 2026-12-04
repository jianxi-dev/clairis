import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { makePngDataUrl } from "./helpers/png";
import { openMarkdownInEdit } from "./helpers/ui-probe";

/**
 * #2085 图片查看器捏合体验（#2073 之后真机反馈）。
 *
 * ① 捏合放大到最大倍率后继续捏合，宽度会不均匀拉长。
 *    根因 A：WKWebView 的 gesture* 未被拦截，原生页面缩放与浮层 scale 叠加。
 *    根因 B：maximizeApplyTransform 两次独立取整（宽、高各自 Math.round）在
 *            极端比例下累积 1px 级误差。
 * ② 捏合缩小不灵敏（100% 附近死步）。
 *    根因：#1603 守卫把「用户缩回 1.0x」的写帧当成延迟复位覆盖跳过。
 * ③ 双击还原后再捏合放大，起始阶段不灵敏。同 ②。
 *
 * headless 不产生真实 WebKit 手势，这里用合成 Event 验证「监听器在、会
 * preventDefault、会驱动缩放」；真机确认项见交付说明。
 */

const ART = path.resolve(process.cwd(), ".artifacts/2085");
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

/** 在浮层内派发一个可取消的 gesture 事件，返回是否被 preventDefault。 */
async function dispatchGesture(
  page: Page,
  type: string,
  scale?: number,
): Promise<boolean> {
  return page.evaluate(
    ({ type, scale }) => {
      const overlay = document.querySelector(
        '[data-testid="img-maximize"]',
      ) as HTMLElement | null;
      if (!overlay) return false;
      const ev = new Event(type, { cancelable: true, bubbles: true });
      if (scale !== undefined) {
        (ev as unknown as Record<string, number>).scale = scale;
      }
      overlay.dispatchEvent(ev);
      return ev.defaultPrevented;
    },
    { type, scale },
  );
}

test.beforeEach(async ({ page }) => {
  await openMarkdownInEdit(page, DOC, "image-viewer-gesture-2085");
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

test("① gesture 事件被拦截并驱动缩放（绝对倍率 = 起始 × gesture.scale）", async ({
  page,
}) => {
  const before = (await page.evaluate(readTransform))!;
  expect(before.scale).toBeCloseTo(1, 5);

  // 先放大到 2×，再在该基础上捏合 1.5× → 期望 3×。
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, -240);
  }
  await expect
    .poll(async () => (await page.evaluate(readTransform))?.scale)
    .toBeGreaterThan(1.9);

  const startScale = (await page.evaluate(readTransform))!.scale;

  expect(await dispatchGesture(page, "gesturestart")).toBe(true);
    await dispatchGesture(page, "gesturechange", 1.5);
  expect(await dispatchGesture(page, "gestureend")).toBe(true);

  await expect
    .poll(async () => (await page.evaluate(readTransform))?.scale)
    .toBeGreaterThan(startScale * 1.4);
  await page.screenshot({ path: path.join(ART, "01-gesture-zoom.png") });
});

test("② 缩放宽高比恒定（极端比例下不累积取整误差）", async ({ page }) => {
  const g = (await page.evaluate(readTransform))!;
  // 1× 适配基准的宽高比应等于 natural 比例 2:1。
  const ratio = g.imgW / g.imgH;
  expect(Math.abs(ratio - 2)).toBeLessThan(0.02);

  // 放大到 ≥2× 后再读，比例仍须守住（两次独立取整会在放大后暴露误差）。
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, -240);
  }
  await expect
    .poll(async () => (await page.evaluate(readTransform))?.scale)
    .toBeGreaterThan(1.9);

  const z = (await page.evaluate(readTransform))!;
  expect(Math.abs(z.imgW / z.imgH - 2)).toBeLessThan(0.02);
  await page.screenshot({ path: path.join(ART, "02-aspect-ratio.png") });
});

test("③ ctrl+wheel 连续缩放跨过 100% 每步都生效（无死步）", async ({
  page,
}) => {
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  // 先放大到 1.2× 左右。
  for (let i = 0; i < 3; i++) {
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -240);
    await page.keyboard.up("Control");
  }
  const up = (await page.evaluate(readTransform))!;
  expect(up.scale).toBeGreaterThan(1.05);

  // 再缩小：每一步百分比都必须变化（100% 附近第一步是历史死步）。
  let prev = up.scale;
  for (let i = 0; i < 6; i++) {
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 240);
    await page.keyboard.up("Control");
    const cur = (await page.evaluate(readTransform))!.scale;
    expect(cur).toBeLessThan(prev);
    prev = cur;
  }
  // 最终应回到 1× 附近（守卫放行后缩小一路生效）。
  expect(prev).toBeLessThanOrEqual(1.02);
  await page.screenshot({ path: path.join(ART, "03-cross-100.png") });
});

test("⑤ 同一帧派发多个 wheel：缩放合并累加、不丢更新（异步 rAF 路径）", async ({
  page,
}) => {
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);

  const before = (await page.evaluate(readTransform))!.scale;
  // 同一帧内连续派发 5 次放大 wheel：rAF 去重后只 apply 一次，但 scale 必须
  // 是 5 步累加的目标值（旧同步实现每事件一次，帧合并后若丢更新会偏小）。
  await page.evaluate(
    ({ cx, cy }) => {
      const overlay = document.querySelector(
        '[data-testid="img-maximize"]',
      ) as HTMLElement;
      for (let i = 0; i < 5; i++) {
        overlay.dispatchEvent(
          new WheelEvent("wheel", {
            cancelable: true,
            bubbles: true,
            clientX: cx,
            clientY: cy,
            deltaY: -240,
            ctrlKey: true,
          }),
        );
      }
    },
    { cx, cy },
  );
  await expect
    .poll(async () => (await page.evaluate(readTransform))?.scale)
    .toBeGreaterThan(before * 1.2);
  const after = (await page.evaluate(readTransform))!.scale;
  // 5 × 1.08 = 1.4693…；读数取整到百分比，容差 1 个百分点。
  expect(Math.abs(after - before * Math.pow(1.08, 5))).toBeLessThan(0.011);
  await page.screenshot({ path: path.join(ART, "05-coalesce.png") });
});

test("④ 双击还原后再捏合放大：起始阶段即生效", async ({ page }) => {
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;

  // 放大 → 双击背景还原。
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, -240);
  }
  await expect
    .poll(async () => (await page.evaluate(readTransform))?.scale)
    .toBeGreaterThan(1.2);
  // 双击背景（overlay 顶缘内侧）复位，而非双击图片（图片上双击同样复位，
  // 但背景路径是既有验收依赖的语义）。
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
  await page.screenshot({ path: path.join(ART, "04-after-reset.png") });
});
