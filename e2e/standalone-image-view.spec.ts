import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { makePngDataUrl } from "./helpers/png";

/**
 * #1846（change=editor-surface-batch24/1.1）独立图片查看态；#1924 起默认内嵌。
 *
 * A1：独立图片页签连续无级缩放（步进 <10%，区间 0.2–20×），图片宽度可超容器宽，
 *     容器横向滚动（overflow-x: auto），双击复位。
 * A2：独立图片页签默认内嵌（#1924），双击内嵌图进入与 md 相同的放大层
 *     （data-testid="img-maximize"）；图下「滚轮/双指捏合缩放 · 双击复位」
 *     提示文案节点不存在。
 *
 * 断言走真实 wheel / dblclick 事件与放大层公共 DOM，不断言内部函数。
 */

const ART = path.resolve(process.cwd(), ".artifacts/1846");
mkdirSync(ART, { recursive: true });

// 2400×1600：放大后宽度可超容器宽，触发横向滚动。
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

async function openStandaloneImage(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  // asset:// 在 mock 浏览器无处理器：把 convertFileSrc 重写成真实 data URL，
  // 图片才加载得出 intrinsic 尺寸（放大层要呈现该图）。
  await page.addInitScript((src: string) => {
    const win = window as unknown as Record<string, any>;
    win.__TAURI_INTERNALS__.convertFileSrc = () => src;
  }, IMG);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const win = window as unknown as BridgeWindow;
    win.__biaoyue_openFile__("/Users/test/photo.png", "", "photo.png");
    win.__biaoyue_store__.getState().setEditorMode("preview");
  });
}

/** 双击内嵌图进入放大层（#1924：默认内嵌，查看层由双击触发）。 */
async function openViewer(page: Page): Promise<void> {
  const img = page.getByTestId("image-preview-img");
  await expect(img).toHaveCount(1, { timeout: 5000 });
  await img.dblclick();
  await expect(page.getByTestId("img-maximize")).toHaveCount(1, {
    timeout: 5000,
  });
}

interface Transform {
  tx: number;
  ty: number;
  scale: number;
  rotation: number;
}

/** 读放大层 img 的缩放/平移/旋转（公共 DOM 读数，非内部函数）。 */
async function readTransform(page: Page): Promise<Transform | null> {
  return page.evaluate(() => {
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
    const scale = label ? parseFloat(label.textContent ?? "100") / 100 : 1;
    return {
      tx: parseFloat(m[1]),
      ty: parseFloat(m[2]),
      scale,
      rotation: parseFloat(m[3]),
    };
  });
}

/** 放大层舞台（图片容器）的滚动能力：overflow-x 与可滚动宽度。 */
async function readStageScroll(
  page: Page,
): Promise<{ overflowX: string; clientWidth: number; scrollWidth: number }> {
  return page.evaluate(() => {
    const stage = document.querySelector(
      '[data-testid="img-maximize"] .img-max-stage',
    ) as HTMLElement | null;
    if (!stage) return { overflowX: "", clientWidth: 0, scrollWidth: 0 };
    const cs = getComputedStyle(stage);
    return {
      overflowX: cs.overflowX,
      clientWidth: stage.clientWidth,
      scrollWidth: stage.scrollWidth,
    };
  });
}

test("独立图片页签默认内嵌，双击进入放大层且无缩放提示文案", async ({
  page,
}) => {
  await openStandaloneImage(page);

  // A2：默认内嵌，不自动进查看层。
  await expect(page.getByTestId("image-preview-img")).toHaveCount(1, {
    timeout: 5000,
  });
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);

  await openViewer(page);
  const shown = page.getByTestId("img-maximize").locator("img");
  await expect(shown).toHaveCount(1);
  await expect(shown).toHaveAttribute("alt", "photo.png");

  // A2：图下提示文案节点数严格为 0（放大层与页签内都不出现）。
  const hint = page.locator("text=滚轮/双指捏合缩放 · 双击复位");
  expect(await hint.count()).toBe(0);

  // 1× 适配：图片不超 90vw/90vh（横图按高约束适配，未溢出）。
  const vp = page.viewportSize() ?? { width: 1200, height: 800 };
  const fit = await page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="img-maximize"] img',
    ) as HTMLImageElement | null;
    const r = img?.getBoundingClientRect();
    return { w: Math.round(r?.width ?? 0), h: Math.round(r?.height ?? 0) };
  });
  expect(fit.w).toBeLessThanOrEqual(Math.round(vp.width * 0.9) + 1);
  expect(fit.h).toBeLessThanOrEqual(Math.round(vp.height * 0.9) + 1);

  await page.screenshot({ path: path.join(ART, "01-opened-viewer.png") });
});

test("右键浮层图片唤出 preview-context 菜单（可开一项）", async ({ page }) => {
  await openStandaloneImage(page);
  await openViewer(page);
  const img = page.getByTestId("img-maximize").locator("img");
  await expect(img).toHaveCount(1, { timeout: 5000 });

  const box = (await img.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {
    button: "right",
  });

  const menu = page.getByTestId("image-context-menu");
  await expect(menu).toBeVisible({ timeout: 2000 });
  await expect(menu.locator(".context-menu-item").first()).toBeVisible();
  await page.screenshot({ path: path.join(ART, "06-context-menu.png") });
});

test("滚轮连续无级缩放：步进 <10%，区间 0.2–20×", async ({ page }) => {
  await openStandaloneImage(page);
  await openViewer(page);

  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  // 单次滚轮 → 相邻两次读值差 <10%（连续无级，非跳档）。
  const before = (await readTransform(page))!.scale;
  await page.mouse.wheel(0, -240);
  await expect
    .poll(async () => (await readTransform(page))?.scale)
    .toBeGreaterThan(before);
  const after = (await readTransform(page))!.scale;
  expect(after / before).toBeLessThan(1.1);

  // 连续放大到超容器宽。
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, -240);
  }
  const zoomed = (await readTransform(page))!.scale;
  expect(zoomed).toBeGreaterThan(1);
  expect(zoomed).toBeLessThanOrEqual(20);
  await page.screenshot({ path: path.join(ART, "02-zoomed-in.png") });

  // 连续缩小到下限 0.2×。
  for (let i = 0; i < 40; i++) {
    await page.mouse.wheel(0, 240);
  }
  await expect
    .poll(async () => (await readTransform(page))?.scale)
    .toBeGreaterThanOrEqual(0.2 - 1e-6);
  const min = (await readTransform(page))!.scale;
  expect(min).toBeGreaterThanOrEqual(0.2 - 1e-6);
  expect(min).toBeLessThanOrEqual(20);
});

test("放大后图片宽度超容器宽，容器 overflow-x 为 auto 且可横向滚动", async ({
  page,
}) => {
  await openStandaloneImage(page);
  await openViewer(page);

  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, -240);
  }
  await expect
    .poll(async () => (await readTransform(page))?.scale)
    .toBeGreaterThan(2);

  const stage = await readStageScroll(page);
  expect(stage.overflowX).toBe("auto");
  expect(stage.scrollWidth).toBeGreaterThan(stage.clientWidth);

  // 真实横向滚动：scrollLeft 可推进。
  const scrolled = await page.evaluate(async () => {
    const stage = document.querySelector(
      '[data-testid="img-maximize"] .img-max-stage',
    ) as HTMLElement | null;
    if (!stage) return -1;
    stage.scrollLeft = 200;
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    return stage.scrollLeft;
  });
  expect(scrolled).toBeGreaterThan(0);
  await page.screenshot({ path: path.join(ART, "03-scrolled-x.png") });
});

test("双击复位：缩放倍率回到 1，图片宽度不残留放大态", async ({ page }) => {
  await openStandaloneImage(page);
  await openViewer(page);

  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 8; i++) {
    await page.mouse.wheel(0, -240);
  }
  await expect
    .poll(async () => (await readTransform(page))?.scale)
    .toBeGreaterThan(1);

  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(async () => (await readTransform(page))?.scale).toBe(1);

  const stage = await readStageScroll(page);
  expect(stage.scrollWidth).toBeLessThanOrEqual(stage.clientWidth + 1);
  await page.screenshot({ path: path.join(ART, "04-reset.png") });
});

test("Esc 关闭放大层后回到图片预览态（不留空白面板）", async ({ page }) => {
  await openStandaloneImage(page);
  await openViewer(page);

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);

  // 关闭后图片页签仍有内容（旧 ImagePreview 或等价占位），不是空白面板。
  await expect(page.getByTestId("image-preview")).toHaveCount(1);
  await expect(page.getByTestId("image-preview-img")).toHaveCount(1);
  await page.screenshot({ path: path.join(ART, "05-closed-fallback.png") });
});

test("从容器 padding 起手拖拽不产生原生选区（#2088）", async ({ page }) => {
  await openStandaloneImage(page);

  const container = page.getByTestId("image-preview");
  await expect(container).toHaveCount(1, { timeout: 5000 });
  const box = (await container.boundingBox())!;

  // 容器 computed user-select 为 none（图片与容器都抑制拖选）。
  const userSelect = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview"]',
    ) as HTMLElement | null;
    const img = document.querySelector(
      '[data-testid="image-preview-img"]',
    ) as HTMLElement | null;
    return {
      container: el ? getComputedStyle(el).userSelect : "",
      img: img ? getComputedStyle(img).userSelect : "",
    };
  });
  expect(userSelect.container).toBe("none");
  expect(userSelect.img).toBe("none");

  // 从容器顶部 padding（box.y + 8）起手，向下拖 60px 越过图片上沿。
  const startX = box.x + box.width / 2;
  const startY = box.y + 8;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX, startY + 60, { steps: 8 });
  await page.mouse.up();

  // 原生选区必须为空（修复前会选中整图，出现蓝色蒙层）。
  const selection = await page.evaluate(
    () => window.getSelection()?.toString() ?? "",
  );
  expect(selection).toBe("");

  // 图片不可被原生拖拽。
  const draggable = await page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="image-preview-img"]',
    ) as HTMLImageElement | null;
    return img?.draggable ?? null;
  });
  expect(draggable).toBe(false);
});
