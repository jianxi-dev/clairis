import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { makePngDataUrl } from "./helpers/png";

/**
 * round-10 / round-11：编辑态双击图片的放大查看层（E-24 / E-30）。
 *
 * 覆盖真机反馈：
 * - 十一轮「捏两次后缩放变慢」→ 缩放改 transform-only（布局宽高固定，只写
 *   style.transform），两轮捏合后缩放比仍线性、图片布局宽高不变；
 * - 十一轮「工具条与独立图片查看器统一」→ 顶部居中 image-viewer-bar，控件
 *   缩小/百分比（点击+双击复位）/放大/左旋/右旋/下载/关闭，无「恢复原始尺寸」。
 */

const ART = path.resolve(process.cwd(), ".artifacts/round10-maximize");
mkdirSync(ART, { recursive: true });

const IMG = makePngDataUrl(2400, 1600, [90, 140, 200]);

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

async function openEditor(
  page: Page,
  doc: string,
  name: string,
  imageSrc: string = IMG,
): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((src: string) => {
    const win = window as unknown as Record<string, any>;
    win.__TAURI_INTERNALS__.convertFileSrc = () => src;
  }, imageSrc);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(
    ({ doc, name }) => {
      const win = window as unknown as BridgeWindow;
      win.__biaoyue_openFile__(`/tmp/${name}/${name}.md`, doc, `${name}.md`);
      win.__biaoyue_store__.getState().setEditorMode("edit");
    },
    { doc, name },
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

async function openMaximize(page: Page): Promise<void> {
  await page.locator(".cm-image-widget img").first().dblclick();
  await expect(page.getByTestId("img-maximize")).toHaveCount(1);
}

async function readScale(page: Page): Promise<number> {
  return page.evaluate(() => {
    const label = document.querySelector(
      '[data-testid="img-max-scale"]',
    ) as HTMLElement | null;
    return label ? parseFloat(label.textContent ?? "100") / 100 : 1;
  });
}

async function readTransform(page: Page): Promise<string> {
  return page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="img-maximize"] img',
    ) as HTMLImageElement | null;
    return img?.style.transform ?? "";
  });
}

async function readImgLayoutWidth(page: Page): Promise<string> {
  return page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="img-maximize"] img',
    ) as HTMLImageElement | null;
    return img?.style.width ?? "";
  });
}

async function zoomIn(page: Page): Promise<void> {
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -240);
  await expect.poll(async () => readScale(page)).toBeGreaterThan(1);
}

test("双击打开放大层：工具条与独立查看器统一、悬停显示中文气泡", async ({
  page,
}) => {
  await openEditor(page, "![pic](assets/pic.png)\n", "max-open");
  await openMaximize(page);

  // 顶部居中结构：controls > hotzone > bar（与独立查看器同类）。
  await expect(
    page.getByTestId("img-max-controls").locator(".image-viewer-bar"),
  ).toHaveCount(1);
  for (const testid of [
    "img-max-zoom-out",
    "img-max-zoom-in",
    "img-max-scale",
    "img-max-rotate-left",
    "img-max-rotate-right",
    "img-max-download",
    "img-max-close",
  ]) {
    await expect(page.getByTestId(testid)).toHaveCount(1);
  }
  // 「恢复原始尺寸」按钮已移除（十一轮用户要求）。
  await expect(page.getByTestId("img-max-reset")).toHaveCount(0);
  await expect(page.getByTestId("img-max-scale")).toHaveText("100%");
  // 单图模式不出现多图导航。
  await expect(page.getByTestId("img-max-prev")).toHaveCount(0);
  await expect(page.getByTestId("img-max-next")).toHaveCount(0);
  await page.screenshot({ path: path.join(ART, "01-overlay.png") });

  // WKWebView 不渲染原生 title：悬停 250ms 后出现自绘中文气泡。
  await page.getByTestId("img-max-zoom-in").hover();
  await expect(page.getByTestId("img-max-tooltip")).toHaveCount(1);
  await expect(page.getByTestId("img-max-tooltip")).toHaveText("放大");
  await page.mouse.move(0, 0);
  await expect(page.getByTestId("img-max-tooltip")).toHaveCount(0);
});

test("滚轮放大：百分比 > 100% 且布局宽高不变（transform-only）", async ({
  page,
}) => {
  await openEditor(page, "![pic](assets/pic.png)\n", "max-wheel");
  await openMaximize(page);
  const widthBefore = await readImgLayoutWidth(page);
  await zoomIn(page);
  const scale = await readScale(page);
  expect(scale).toBeGreaterThan(1);
  // transform-only：缩放只写 transform，布局宽高固定。
  expect(await readImgLayoutWidth(page)).toBe(widthBefore);
  const transform = await readTransform(page);
  expect(transform).toContain("scale(");
  expect(transform).toContain("translate(-50%, -50%)");
  await page.screenshot({ path: path.join(ART, "02-zoomed.png") });
});

test("放大后拖动平移", async ({ page }) => {
  await openEditor(page, "![pic](assets/pic.png)\n", "max-pan");
  await openMaximize(page);
  await zoomIn(page);
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 80, cy + 60, { steps: 5 });
  await page.mouse.up();
  const transform = await readTransform(page);
  const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(transform);
  expect(m).not.toBeNull();
  const tx = Math.abs(parseFloat(m![1]));
  const ty = Math.abs(parseFloat(m![2]));
  expect(tx + ty).toBeGreaterThan(0);
  await page.screenshot({ path: path.join(ART, "03-panned.png") });
});

test("左旋/右旋各转 90°，点击百分比复位", async ({ page }) => {
  await openEditor(page, "![pic](assets/pic.png)\n", "max-rotate");
  await openMaximize(page);
  await zoomIn(page);

  await page.getByTestId("img-max-rotate-right").click();
  await expect.poll(async () => readTransform(page)).toContain("rotate(90deg)");
  await page.screenshot({ path: path.join(ART, "04-rotated.png") });

  await page.getByTestId("img-max-rotate-left").click();
  await expect.poll(async () => readTransform(page)).toContain("rotate(0deg)");

  // 点击百分比复位：缩放与旋转都回到初始。
  await page.getByTestId("img-max-scale").click();
  await expect.poll(async () => readScale(page)).toBe(1);
  const transform = await readTransform(page);
  expect(transform).toContain("rotate(0deg)");
  expect(transform).toContain("scale(1)");
  await page.screenshot({ path: path.join(ART, "05-reset.png") });
});

test("双击百分比复位缩放与旋转", async ({ page }) => {
  await openEditor(page, "![pic](assets/pic.png)\n", "max-dblreset");
  await openMaximize(page);
  await zoomIn(page);
  await page.getByTestId("img-max-rotate-right").click();
  await expect.poll(async () => readTransform(page)).toContain("rotate(90deg)");
  await page.getByTestId("img-max-scale").dblclick();
  await expect.poll(async () => readScale(page)).toBe(1);
  const transform = await readTransform(page);
  expect(transform).toContain("rotate(0deg)");
  expect(transform).toContain("scale(1)");
});

test("两轮捏合：缩放比线性且布局宽高不变（transform-only 性能）", async ({
  page,
}) => {
  await openEditor(page, "![pic](assets/pic.png)\n", "max-pinch");
  await openMaximize(page);
  const widthBefore = await readImgLayoutWidth(page);

  // 第一轮捏合：gesturestart(scale=1) → gesturechange(scale=1.5) → end。
  await page.evaluate(() => {
    const overlay = document.querySelector(
      '[data-testid="img-maximize"]',
    ) as HTMLElement;
    const fire = (type: string, scale?: number) => {
      const ev = new Event(type, { bubbles: true, cancelable: true }) as Event & {
        scale?: number;
      };
      if (scale !== undefined) ev.scale = scale;
      overlay.dispatchEvent(ev);
    };
    fire("gesturestart");
    fire("gesturechange", 1.5);
    fire("gestureend");
  });
  await expect.poll(async () => readScale(page)).toBeCloseTo(1.5, 1);
  const scaleAfterFirst = await readScale(page);

  // 第二轮捏合：同样的 1.5× 手势，绝对倍率 = 当前 scale × 1.5。
  await page.evaluate(() => {
    const overlay = document.querySelector(
      '[data-testid="img-maximize"]',
    ) as HTMLElement;
    const fire = (type: string, scale?: number) => {
      const ev = new Event(type, { bubbles: true, cancelable: true }) as Event & {
        scale?: number;
      };
      if (scale !== undefined) ev.scale = scale;
      overlay.dispatchEvent(ev);
    };
    fire("gesturestart");
    fire("gesturechange", 1.5);
    fire("gestureend");
  });
  await expect
    .poll(async () => readScale(page))
    .toBeCloseTo(scaleAfterFirst * 1.5, 1);

  // transform-only：两轮捏合后布局宽高仍不变。
  expect(await readImgLayoutWidth(page)).toBe(widthBefore);
  await page.screenshot({ path: path.join(ART, "06-pinched.png") });
});

test("下载按钮触发一次下载且不关闭浮层", async ({ page }) => {
  await openEditor(page, "![pic](assets/pic.png)\n", "max-download");
  await openMaximize(page);
  let downloads = 0;
  page.on("download", () => {
    downloads++;
  });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("img-max-download").click(),
  ]);
  expect(download.suggestedFilename()).toBeTruthy();
  await expect(page.getByTestId("img-maximize")).toBeVisible();
  expect(downloads).toBe(1);
});

test("多图：上一张/索引/下一张切换", async ({ page }) => {
  await openEditor(
    page,
    "![甲](assets/a.png)\n\n![乙](assets/b.png)\n",
    "max-multi",
  );
  await openMaximize(page);
  await expect(page.getByTestId("img-max-prev")).toHaveCount(1);
  await expect(page.getByTestId("img-max-index")).toHaveText("1/2");
  await expect(page.getByTestId("img-max-next")).toHaveCount(1);
  await page.getByTestId("img-max-next").click();
  await expect(page.getByTestId("img-max-index")).toHaveText("2/2");
  await expect(page.getByTestId("img-max-next")).toBeDisabled();
  await page.getByTestId("img-max-prev").click();
  await expect(page.getByTestId("img-max-index")).toHaveText("1/2");
  await expect(page.getByTestId("img-max-prev")).toBeDisabled();
});

test("Esc 与关闭按钮：关闭后无残留节点", async ({ page }) => {
  await openEditor(page, "![pic](assets/pic.png)\n", "max-close");
  await openMaximize(page);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);

  await openMaximize(page);
  await page.getByTestId("img-max-close").click();
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);
  expect(
    await page.locator(".cm-image-maximize, .cm-image-max-tooltip").count(),
  ).toBe(0);
});