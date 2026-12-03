import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { makePngDataUrl } from "./helpers/png";

/**
 * #1998 独立图片放大层无级缩放失效：比例到 2000% 但图片封顶在窗口大小。
 *
 * 现象：双击图片文件进独立页签 → 双击内嵌图进放大层 → 滚轮/± 连续放大，
 * 百分比一路涨到 2000%，图片视觉上只放大到窗口大小（~90vw/90vh）就不再变大。
 *
 * 根因（两条，独立成立，任一都会让「百分比与渲染尺寸脱节」）：
 *
 * A. 钳制放开依赖脆弱异步链。`.cm-image-maximize img { max-width:90vw;
 *    max-height:90vh }` 是 1× 适配钳制；放开它的唯一入口是
 *    `img.onload → decode() → requestAnimationFrame` 里的
 *    `img.style.maxWidth = "none"`，且被 `maximizeImg !== img` 守卫。链任一环
 *    失手（守卫竞态 / rAF 被吞 / 错误路径），钳制永不放开；base 测量也在同一
 *    链里，`maximizeApplyTransform` 因 base=0 从不写布局宽高 —— scale 状态与
 *    % 读数照涨，渲染宽高被 max-width 压回 90vw。
 *
 * B. 高度钳制 + object-fit:contain 造成 letterbox。即使链走通、max-width 放开，
 *    `max-height:90vh` 仍在：写 `width=base*scale` 时高度被压回 90vh，
 *    `object-fit:contain` 再把内容按高度等比缩回，渲染宽度 ≠ 布局宽度，
 *    百分比与渲染尺寸依旧脱节。
 *
 * 断言缺口（QG-10）：既有 e2e 只断言 scale 状态与 overflow-x 属性，未断言
 * 「渲染宽度 > 容器 / stage scrollWidth > clientWidth」。本用例断言计算样式。
 *
 * 确定性复现：`page.addInitScript` 把 `window.requestAnimationFrame` 换成
 * 不调度（返回 0，永不回调），确定性打断「测量/放开」链 —— 模拟真机链断在
 * rAF 环（WKWebView 上 rAF 时机与 headless 不同）。这条路径下当前代码必红。
 */

const ART = path.resolve(process.cwd(), ".artifacts/1998");
mkdirSync(ART, { recursive: true });

// 2400×1600：1× 适配视口（90vw/90vh），放大后宽度可超容器宽。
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

/** 确定性打断「测量/放开」链：rAF 不调度（模拟链断在 rAF 环）。 */
async function dropRaf(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).requestAnimationFrame = (
      _cb: FrameRequestCallback,
    ) => 0;
  });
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

interface Geometry {
  imgW: number;
  imgH: number;
  scrollW: number;
  clientW: number;
  scalePct: number;
  maxWidth: string;
}

async function readGeometry(page: Page): Promise<Geometry> {
  return page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="img-maximize"] img',
    ) as HTMLImageElement | null;
    const stage = document.querySelector(
      '[data-testid="img-maximize"] .img-max-stage',
    ) as HTMLElement | null;
    const label = document.querySelector(
      '[data-testid="img-max-scale"]',
    ) as HTMLElement | null;
    if (!img || !stage) {
      return {
        imgW: 0,
        imgH: 0,
        scrollW: 0,
        clientW: 0,
        scalePct: 0,
        maxWidth: "",
      };
    }
    const cs = getComputedStyle(img);
    return {
      imgW: Math.round(img.getBoundingClientRect().width),
      imgH: Math.round(img.getBoundingClientRect().height),
      scrollW: stage.scrollWidth,
      clientW: stage.clientWidth,
      scalePct: label ? parseFloat(label.textContent ?? "100") : 0,
      maxWidth: cs.maxWidth,
    };
  });
}

/** 滚轮连续放大直到百分比读数 ≥ target。 */
async function zoomUntil(page: Page, target: number): Promise<void> {
  const img = page.getByTestId("img-maximize").locator("img");
  const box = (await img.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 60; i++) {
    const g = await readGeometry(page);
    if (g.scalePct >= target) return;
    await page.mouse.wheel(0, -240);
  }
}

test("链断在 rAF 环：放大到 ≥2× 时渲染宽度仍超容器且 stage 可横向滚动", async ({
  page,
}) => {
  await dropRaf(page);
  await openStandaloneImage(page);
  await openViewer(page);

  await zoomUntil(page, 200);

  const g = await readGeometry(page);
  // 状态确实涨到 ≥2×。
  expect(g.scalePct).toBeGreaterThanOrEqual(200);
  // 计算样式：渲染宽度必须真的超容器宽（不是被 max-width 压回窗口）。
  expect(g.imgW).toBeGreaterThan(g.clientW);
  // stage 内容宽度必须真的超可视宽（横向滚动成立）。
  expect(g.scrollW).toBeGreaterThan(g.clientW);
  // 钳制必须已放开（计算 max-width 不再是 90vw）。
  expect(g.maxWidth).not.toContain("vw");
  await page.screenshot({ path: path.join(ART, "01-chain-broken-zoomed.png") });
});

test("正常路径（data URL 同源）：放大到 ≥2× 同样渲染超容器", async ({
  page,
}) => {
  await openStandaloneImage(page);
  await openViewer(page);

  await zoomUntil(page, 200);

  const g = await readGeometry(page);
  expect(g.scalePct).toBeGreaterThanOrEqual(200);
  expect(g.imgW).toBeGreaterThan(g.clientW);
  expect(g.scrollW).toBeGreaterThan(g.clientW);
  await page.screenshot({ path: path.join(ART, "02-clean-zoomed.png") });
});

test("1× 初始态：图片适配视口（不超 90vw/90vh），无横向滚动", async ({
  page,
}) => {
  await dropRaf(page);
  await openStandaloneImage(page);
  await openViewer(page);
  // 等图片加载出 natural 尺寸，1× 适配基准才算得出。
  await page.waitForFunction(() => {
    const img = document.querySelector(
      '[data-testid="img-maximize"] img',
    ) as HTMLImageElement | null;
    return !!img && img.complete && img.naturalWidth > 0;
  });
  // onload 处理器写 1× 适配布局宽高；轮询等它落地（complete 先于 onload 回调
  // 置位，固定 sleep 会偶发读到未适配的 natural 尺寸）。
  await expect
    .poll(async () => (await readGeometry(page)).imgW, { timeout: 3000 })
    .toBeLessThanOrEqual(Math.round((page.viewportSize()?.width ?? 1200) * 0.9) + 1);

  const vp = page.viewportSize() ?? { width: 1200, height: 800 };
  const g = await readGeometry(page);
  expect(g.imgW).toBeLessThanOrEqual(Math.round(vp.width * 0.9) + 1);
  expect(g.imgH).toBeLessThanOrEqual(Math.round(vp.height * 0.9) + 1);
  expect(g.scrollW).toBeLessThanOrEqual(g.clientW + 1);
  await page.screenshot({ path: path.join(ART, "03-fit.png") });
});
