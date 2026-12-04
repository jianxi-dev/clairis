import { test, expect, type Page } from "@playwright/test";
import { makePngDataUrl } from "./helpers/png";

/**
 * #1983 图片放大层关闭后残留遮罩。
 *
 * 复现路径：图片进入裁剪会话（框 + 四块压暗蒙层 + window capture 的
 * suppressCaret）→ 双击进入放大层 → 关闭（Esc / 关闭按钮 / 点遮罩）。
 * 期望：关闭后页面无任何残留遮罩或次级节点——
 * `.cm-image-crop-shade` / `.cm-image-crop-frame` / `.cm-image-max-tooltip` /
 * `.cm-image-maximize` 计数全为 0。
 *
 * 既有 `preview-image-dblclick.spec.ts` 只查放大层自身节点；本用例把残留
 * 检查扩展到裁剪会话的框 / 蒙层与放大层的气泡。
 */

const IMG = makePngDataUrl(1200, 800, [90, 140, 200]);
const IMG_B = makePngDataUrl(400, 900, [200, 90, 90]);
const DOC = `![甲](${IMG}){width=600}\n\n![乙](${IMG_B}){width=300}\n`;

interface BridgeState {
  setEditorMode: (mode: string) => void;
  tabs: Record<string, { content: string }>;
  activeTabId: string;
}

interface BridgeWindow extends Window {
  __biaoyue_openFile__: (
    path: string,
    content: string,
    title: string,
  ) => boolean;
  __biaoyue_store__: { getState: () => BridgeState };
}

/** 残留遮罩 / 次级节点计数（#1983 验收读数）。 */
function residue(page: Page): Promise<{
  shades: number;
  frames: number;
  tooltips: number;
  maximize: number;
}> {
  return page.evaluate(() => ({
    shades: document.querySelectorAll(".cm-image-crop-shade").length,
    frames: document.querySelectorAll(".cm-image-crop-frame").length,
    tooltips: document.querySelectorAll(".cm-image-max-tooltip").length,
    maximize: document.querySelectorAll(".cm-image-maximize").length,
  }));
}

async function openEditor(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate((doc) => {
    const win = window as unknown as BridgeWindow;
    win.__biaoyue_openFile__("/tmp/max-residue/doc.md", doc, "doc.md");
    win.__biaoyue_store__.getState().setEditorMode("edit");
  }, DOC);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForFunction(() => {
    const imgs = document.querySelectorAll(".cm-image-widget img");
    return (
      imgs.length >= 2 &&
      Array.from(imgs).every(
        (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0,
      )
    );
  });
}

/** 进入裁剪会话：选中图片 → 点工具条「裁剪」，等框与四块蒙层挂上。 */
async function enterCrop(page: Page): Promise<void> {
  await page.locator(".cm-image-widget").first().click();
  await page.getByTestId("img-toolbar-crop").click();
  await expect(page.getByTestId("img-crop-frame")).toHaveCount(1);
  await expect(page.locator(".cm-image-crop-shade")).toHaveCount(4);
}

/**
 * 双击图片进入放大层。
 *
 * 裁剪会话中 `.cm-image-crop-frame` 覆盖在 img 上（`pointer-events` 拦截），
 * Playwright 的 actionability 检查过不了；而放大层的 dblclick 监听挂在 widget
 * 容器上（image.ts），事件冒泡即触发，故直接在 img 上派发 dblclick。
 */
async function enterMaximize(page: Page, index = 0): Promise<void> {
  await page.locator(".cm-image-widget img").nth(index).dispatchEvent("dblclick");
  await expect(page.getByTestId("img-maximize")).toHaveCount(1);
}

interface MaxGeometry {
  imgW: number;
  imgH: number;
  naturalW: number;
  naturalH: number;
  marginLeft: number;
}

function readMaxGeometry(): MaxGeometry | null {
  const img = document.querySelector(
    '[data-testid="img-maximize"] img',
  ) as HTMLImageElement | null;
  if (!img) return null;
  return {
    imgW: img.offsetWidth,
    imgH: img.offsetHeight,
    naturalW: img.naturalWidth,
    naturalH: img.naturalHeight,
    marginLeft: parseFloat(img.style.marginLeft || "0"),
  };
}

test("裁剪会话中双击进入放大层再 Esc 关闭：无遮罩 / 气泡残留", async ({
  page,
}) => {
  await openEditor(page);
  await enterCrop(page);
  await enterMaximize(page);

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);

  // 关键断言：裁剪会话的框 / 蒙层与放大层气泡都不许留下。
  await expect
    .poll(async () => residue(page), { timeout: 2000 })
    .toEqual({ shades: 0, frames: 0, tooltips: 0, maximize: 0 });
});

test("裁剪会话中双击进入放大层再点关闭按钮：无遮罩 / 气泡残留", async ({
  page,
}) => {
  await openEditor(page);
  await enterCrop(page);
  await enterMaximize(page);

  await page.getByTestId("img-max-close").click();
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);

  await expect
    .poll(async () => residue(page), { timeout: 2000 })
    .toEqual({ shades: 0, frames: 0, tooltips: 0, maximize: 0 });
});

test("悬停出气泡后 Esc 关闭：气泡节点一并清除", async ({ page }) => {
  await openEditor(page);
  await enterCrop(page);
  await enterMaximize(page);

  // 悬停「旋转 90°」满 250ms → 自制气泡出现（挂 body，不被浮层裁剪）。
  await page.getByTestId("img-max-rotate").hover();
  await expect(page.getByTestId("img-max-tooltip")).toHaveCount(1, {
    timeout: 2000,
  });

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);
  await expect
    .poll(async () => residue(page), { timeout: 2000 })
    .toEqual({ shades: 0, frames: 0, tooltips: 0, maximize: 0 });
});

test("关闭后再次进入放大层：旧会话不串场（无残留叠加）", async ({
  page,
}) => {
  await openEditor(page);
  await enterCrop(page);
  await enterMaximize(page);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);

  // 重新进入再关闭：计数仍全 0，证明上一会话的框 / 蒙层没被带进新会话。
  await enterMaximize(page);
  await expect(page.getByTestId("img-maximize")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);

  await expect
    .poll(async () => residue(page), { timeout: 2000 })
    .toEqual({ shades: 0, frames: 0, tooltips: 0, maximize: 0 });
});

test("点背景关闭后 250ms 内重开：旧计时器不关新浮层", async ({ page }) => {
  await openEditor(page);
  await page.locator(".cm-image-widget img").first().dispatchEvent("dblclick");
  await expect(page.getByTestId("img-maximize")).toHaveCount(1);

  // 点浮层背景触发延迟关闭，随即在 250ms 窗口内重开。
  const box = (await page.getByTestId("img-maximize").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 8);
  await page.locator(".cm-image-widget img").first().dispatchEvent("dblclick");
  await expect(page.getByTestId("img-maximize")).toHaveCount(1);

  // 旧计时器到期后新浮层必须还在。
  await page.waitForTimeout(600);
  await expect(page.getByTestId("img-maximize")).toHaveCount(1);

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);
  await expect
    .poll(async () => residue(page), { timeout: 2000 })
    .toEqual({ shades: 0, frames: 0, tooltips: 0, maximize: 0 });
});

/**
 * #2096 跨开合基准残留：关闭再打开另一张图，1× 布局必须按新图的 natural
 * 比例算，不得复用上一张图的基准。
 *
 * 修复前 maximizeBaseWidth/Height 是模块级、closeImageMaximize 不清零；
 * 重开后首次测量落地前（缓存图同步路径 / onload 异步路径之间的窗口）所有
 * 缩放都拿旧图基准算上限与布局。headless 用「打开 A → 关闭 → 打开 B」直接
 * 断言 B 的 1× 适配尺寸只由 B 的 natural 决定。
 */
test("关闭 A 图后打开 B 图：1× 布局按 B 的 natural 比例（不复用 A 基准）", async ({
  page,
}) => {
  await openEditor(page);
  await enterMaximize(page, 0);
  const a = await page.evaluate(readMaxGeometry);
  expect(a).not.toBeNull();
  expect(Math.abs(a!.imgW / a!.imgH - 1200 / 800)).toBeLessThan(0.01);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);

  await enterMaximize(page, 1);
  const b = await page.evaluate(readMaxGeometry);
  expect(b).not.toBeNull();
  expect(Math.abs(b!.imgW / b!.imgH - 400 / 900)).toBeLessThan(0.01);
  const vp = page.viewportSize() ?? { width: 1200, height: 800 };
  const maxH = Math.round(vp.height * 0.9);
  expect(b!.imgH).toBeLessThanOrEqual(maxH + 1);
  expect(b!.imgH).toBeGreaterThan(maxH * 0.9);
  expect(
    Math.abs(b!.imgW - Math.round((b!.imgH * 400) / 900)),
  ).toBeLessThanOrEqual(2);
  expect(b!.marginLeft).toBeGreaterThanOrEqual(-1);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);
});
