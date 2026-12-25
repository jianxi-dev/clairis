import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { makePngDataUrl } from "../helpers/png";

/**
 * 图片查看器加载无空白（#2948 / viewer-feedback-1221 6.1）。
 *
 * 主规格 R-6：加载期间不得整页空白——同查看器切图时保留上一帧（或占位），
 * 解码完成直接替换，且不得淡入（计算 opacity 恒为 1，无 transition）。
 *
 * 加载时机在 Chromium 里对 asset:// 直载是不透明源，`page.route` 拦不到。
 * 这里把 mock 的 `convertFileSrc` 指到本地 `http://` 代理前缀（复用
 * html-preview-skeleton 的手法），让 `<img>` 走可被 `page.route` 延迟的 http
 * 请求——加载被人为拉长，加载期稳定可测。代理只改 URL 前缀，不动查看器逻辑。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2948");
const PROXY = "http://127.0.0.1:18766";

mkdirSync(ART, { recursive: true });

// 两张不同颜色的真实 PNG（2400×1600），加载后 intrinsic 尺寸确定。
const PNG_A = makePngDataUrl(2400, 1600, [90, 140, 200]);
const PNG_B = makePngDataUrl(2400, 1600, [200, 90, 90]);

const DIR = [
  {
    path: "/Users/test/pic-1.png",
    name: "pic-1.png",
    kind: "image",
    target: "",
  },
  {
    path: "/Users/test/pic-2.png",
    name: "pic-2.png",
    kind: "image",
    target: "",
  },
];

interface BridgeWindow extends Window {
  __biaoyue_openFile__: (p: string, c: string, t: string) => boolean;
  __biaoyue_store__: {
    getState: () => { setScene: (s: string) => void };
  };
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  // convertFileSrc → 本地 http 代理：img.src 变为 http 地址，可被 route 延迟。
  await page.addInitScript((proxy) => {
    const internals = (
      window as unknown as {
        __TAURI_INTERNALS__: { convertFileSrc: (p: string) => string };
      }
    ).__TAURI_INTERNALS__;
    internals.convertFileSrc = (p: string) =>
      `${proxy}/${encodeURIComponent(p)}`;
  }, PROXY);
  // 同目录两图，让上一张/下一张切换控件出现。
  await page.addInitScript(
    (items) => {
      (window as unknown as Record<string, unknown>).__biaoyue_media__ = items;
    },
    DIR as unknown as string,
  );
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
}

async function openImage(page: Page, fileName: string): Promise<void> {
  await page.evaluate((name) => {
    const w = window as unknown as BridgeWindow;
    w.__biaoyue_openFile__(`/Users/test/${name}`, "", name);
    w.__biaoyue_store__.getState().setScene("workspace");
  }, fileName);
}

async function readImgState(page: Page): Promise<{
  src: string;
  currentSrc: string;
  previousSrc: string;
  complete: boolean;
  naturalWidth: number;
  opacity: string;
  transition: string;
  placeholderCount: number;
  visibleImgCount: number;
}> {
  return page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="image-preview-img"]',
    ) as HTMLImageElement | null;
    const previous = document.querySelector(
      '[data-testid="image-preview-previous"]',
    );
    const placeholder = document.querySelector(
      '[data-testid="image-preview-placeholder"]',
    );
    const cs = img ? getComputedStyle(img) : null;
    const visibleImgs = Array.from(
      document.querySelectorAll(
        '[data-testid="image-preview-img"], [data-testid="image-preview-previous"]',
      ),
    ).filter((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden";
    });
    return {
      src: img?.getAttribute("src") ?? "",
      currentSrc: img?.currentSrc ?? "",
      previousSrc: previous?.getAttribute("src") ?? "",
      complete: img?.complete ?? false,
      naturalWidth: img?.naturalWidth ?? 0,
      opacity: cs?.opacity ?? "",
      transition: cs?.transition ?? "",
      placeholderCount: placeholder ? 1 : 0,
      visibleImgCount: visibleImgs.length,
    };
  });
}

test("切图加载期保留上一帧（非空白），就绪后直接替换且无淡入", async ({
  page,
}) => {
  await boot(page);

  // pic-1 立即就绪；pic-2 延迟 2s —— 加载期被稳定拉长。
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("pic-2")) {
      await new Promise((r) => setTimeout(r, 2000));
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: Buffer.from(PNG_B.split(",")[1], "base64"),
      });
      return;
    }
    if (url.includes("pic-1")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: Buffer.from(PNG_A.split(",")[1], "base64"),
      });
      return;
    }
    await route.continue();
  });

  await openImage(page, "pic-1.png");
  const img = page.getByTestId("image-preview-img");
  await img.waitFor({ timeout: 10000, state: "visible" });
  await expect
    .poll(async () => (await readImgState(page)).naturalWidth, {
      timeout: 8000,
    })
    .toBeGreaterThan(0);

  const before = await readImgState(page);
  expect(before.currentSrc).toContain("pic-1");

  // 切到 pic-2：加载被延迟 2s，期间不得空白。
  await page.getByTestId("image-view-next").click();

  // 加载期（点击后立即采样）：上一帧仍可见（非空白）。
  await expect
    .poll(
      async () => {
        const s = await readImgState(page);
        // 上一帧可见：仍有可见 img，或占位节点存在。
        return s.visibleImgCount > 0 || s.placeholderCount > 0;
      },
      { timeout: 3000 },
    )
    .toBe(true);

  const loading = await readImgState(page);
  // 上一帧（pic-1）仍在，或至少有占位；不得整页空白。
  const keepsPrevious =
    loading.currentSrc.includes("pic-1") ||
    loading.previousSrc.includes("pic-1");
  const hasPlaceholder = loading.placeholderCount > 0;
  expect(keepsPrevious || hasPlaceholder).toBe(true);

  await page.screenshot({
    path: path.join(ART, "02-switch-keeps-previous.png"),
  });

  // 就绪后：img 可见、计算 opacity 严格 1、无淡入 transition。
  await expect
    .poll(async () => (await readImgState(page)).currentSrc, { timeout: 8000 })
    .toContain("pic-2");
  await expect(img).toBeVisible();

  const ready = await readImgState(page);
  expect(ready.opacity).toBe("1");
  // 无淡入：transition 不含 opacity 过渡（none 或不声明 opacity）。
  expect(ready.transition).not.toMatch(/opacity/);

  await page.screenshot({
    path: path.join(ART, "03-decode-swaps-no-fade.png"),
  });
});

test("首次打开加载期显示占位（非空白），就绪后占位消失、无淡入", async ({
  page,
}) => {
  await boot(page);

  // 首次打开即延迟：加载期应看到占位而非空白。
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("pic-1")) {
      await new Promise((r) => setTimeout(r, 2000));
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: Buffer.from(PNG_A.split(",")[1], "base64"),
      });
      return;
    }
    await route.continue();
  });

  await openImage(page, "pic-1.png");

  // 加载期：占位可见（非空白）。
  const placeholder = page.getByTestId("image-preview-placeholder");
  await expect(placeholder).toBeVisible({ timeout: 3000 });
  await page.screenshot({
    path: path.join(ART, "01-first-open-placeholder.png"),
  });

  // 就绪后：占位消失，img 可见、opacity 1、无淡入。
  await expect(placeholder).toHaveCount(0, { timeout: 8000 });
  const img = page.getByTestId("image-preview-img");
  await expect(img).toBeVisible();
  await expect
    .poll(async () => (await readImgState(page)).naturalWidth, {
      timeout: 8000,
    })
    .toBeGreaterThan(0);

  const ready = await readImgState(page);
  expect(ready.opacity).toBe("1");
  expect(ready.transition).not.toMatch(/opacity/);
});

test("切图期间旧帧原尺寸保留（无收缩）", async ({ page }) => {
  await boot(page);

  // pic-1 立即就绪；pic-2 延迟 2s —— 加载期被稳定拉长，便于采样旧帧几何。
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("pic-2")) {
      await new Promise((r) => setTimeout(r, 2000));
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: Buffer.from(PNG_B.split(",")[1], "base64"),
      });
      return;
    }
    if (url.includes("pic-1")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: Buffer.from(PNG_A.split(",")[1], "base64"),
      });
      return;
    }
    await route.continue();
  });

  await openImage(page, "pic-1.png");
  const img = page.getByTestId("image-preview-img");
  await img.waitFor({ timeout: 10000, state: "visible" });
  await expect
    .poll(async () => (await readImgState(page)).naturalWidth, {
      timeout: 8000,
    })
    .toBeGreaterThan(0);

  // 切前包装层几何（旧帧 + 旧尺寸的稳定态）。
  const beforeRect = await page.evaluate(() => {
    const box = document.querySelector('[data-testid="image-preview-img"]')
      ?.parentElement as HTMLElement;
    const r = box.getBoundingClientRect();
    return { w: r.width, h: r.height };
  });

  await page.getByTestId("image-view-next").click();

  // 加载期：旧帧仍在，且包装层矩形与切前一致（±2px）—— 不收缩、不塌成占位。
  await expect
    .poll(
      async () => {
        const leaving = page.getByTestId("image-preview-previous");
        const visible = await leaving.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && s.visibility !== "hidden";
        });
        if (!visible) return false;
        const r = await page.evaluate(() => {
          const box = document.querySelector(
            '[data-testid="image-preview-img"]',
          )?.parentElement as HTMLElement;
          const b = box.getBoundingClientRect();
          return { w: b.width, h: b.height };
        });
        return (
          Math.abs(r.w - beforeRect.w) <= 2 && Math.abs(r.h - beforeRect.h) <= 2
        );
      },
      { timeout: 3000, intervals: [30] },
    )
    .toBe(true);

  await page.screenshot({ path: path.join(ART, "05-switch-no-shrink.png") });

  // 就绪后：旧帧撤下，新图可见。
  await expect
    .poll(async () => (await readImgState(page)).currentSrc, { timeout: 8000 })
    .toContain("pic-2");
  await expect(page.getByTestId("image-preview-previous")).toHaveCount(0, {
    timeout: 3000,
  });
  await expect(img).toBeVisible();
});

test("加载失败走既有回退：不残留占位/旧帧假象", async ({ page }) => {
  await boot(page);

  // pic-1 正常；pic-2 返回 404 —— 加载失败。
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("pic-2")) {
      await route.fulfill({
        status: 404,
        contentType: "text/plain",
        body: "no",
      });
      return;
    }
    if (url.includes("pic-1")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: Buffer.from(PNG_A.split(",")[1], "base64"),
      });
      return;
    }
    await route.continue();
  });

  await openImage(page, "pic-1.png");
  await expect
    .poll(async () => (await readImgState(page)).naturalWidth, {
      timeout: 8000,
    })
    .toBeGreaterThan(0);

  await page.getByTestId("image-view-next").click();

  // 失败后：占位不得永久残留（既有错误/回退路径接管）。
  await expect(page.getByTestId("image-preview-placeholder")).toHaveCount(0, {
    timeout: 8000,
  });
  await page.screenshot({ path: path.join(ART, "04-error-fallback.png") });
});
